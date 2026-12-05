import { getLocale, t } from '../i18n';
import type { AiSummarySettings, VideoChapter, VideoMeta } from '../types';
import { DEFAULT_SETTINGS, DEFAULT_PROMPT_TEMPLATE_EN } from '../types';
import { CancelledError, throwIfCancelled } from '../utils/net';
import { formatDuration, formatSubtitleTimestamp, formatUnixDate, renderTemplate } from '../utils/text';
import { ChatParams, chatCompletion, completeOrStream, LlmError, toChatParams, TokenUsage } from './openai-client';

/**
 * 解析生效的提示词模板：用户自定义优先；
 * 未自定义（仍等于中文内置默认）时按界面语言选择对应默认模板。
 */
export function resolvePromptTemplate(settings: AiSummarySettings): string {
	if (settings.promptTemplate !== DEFAULT_SETTINGS.promptTemplate) return settings.promptTemplate;
	return getLocale() === 'en' ? DEFAULT_PROMPT_TEMPLATE_EN : DEFAULT_SETTINGS.promptTemplate;
}

/** 分段字符上限常量已移至 DEFAULT_SETTINGS.chunkCharLimit（可由用户按模型上下文调整） */

/** 分段提炼的默认并发请求数：加速长字幕总结，同时避免触发服务商限流（可由 distillConcurrency 设置调整） */
const DISTILL_CONCURRENCY = 3;
/** 分段提炼并发数上限（设置页档位与运行时钳制共用） */
export const DISTILL_CONCURRENCY_MAX = 5;

/** 生效的分段提炼并发数：设置钳制到 1-5，非法值回退默认（导出供单元测试） */
export function resolveDistillConcurrency(settings: AiSummarySettings): number {
	const value = Math.floor(settings.distillConcurrency);
	return Number.isFinite(value) && value >= 1 && value <= DISTILL_CONCURRENCY_MAX ? value : DISTILL_CONCURRENCY;
}

/**
 * 在渲染后的提示词末尾追加「附加指令」段；设置为空时原样返回。
 * 短字幕与分段汇总两条路径共用，保证附加要求始终送达最终总结（导出供单元测试）。
 */
export function appendExtraInstructions(prompt: string, extraInstructions?: string): string {
	const trimmed = extraInstructions?.trim() ?? '';
	return trimmed ? `${prompt}\n\n${t('extraInstructionsHeader')}\n${trimmed}` : prompt;
}

export interface SummarizeProgress {
	current: number;
	total: number;
}

export interface SummarizeOutcome {
	summary: string;
	chunked: boolean;
	chunkCount: number;
	/** 汇总后的用量统计；服务商未返回 usage 时为 null */
	usage: TokenUsage | null;
	/** 补试后仍提炼失败而被跳过的分段数（仅分段路径；0 表示无缺失） */
	failedChunks: number;
}

/** 累加两段用量统计；任一缺失时取另一段（导出供单元测试） */
export function addUsage(a: TokenUsage | null, b: TokenUsage | null): TokenUsage | null {
	if (!a) return b;
	if (!b) return a;
	return {
		promptTokens: a.promptTokens + b.promptTokens,
		completionTokens: a.completionTokens + b.completionTokens,
		totalTokens: a.totalTokens + b.totalTokens,
	};
}

/** 总结任务的可选参数 */
export interface SummarizeOptions {
	onProgress?: (progress: SummarizeProgress) => void;
	signal?: AbortSignal;
	/** 流式增量回调；仅在最终总结调用时触发（分段提炼过程不回调） */
	onDelta?: (delta: string) => void;
	/** 弹幕采样文本，作为补充材料拼入提示词 */
	danmaku?: string;
	/** UP 主标注的视频章节；提供时拼入提示词作为「章节要点」参考 */
	chapters?: VideoChapter[];
}

/** 按行边界将字幕文本切分为不超过 limit 字符的块（导出供单元测试） */
export function splitTranscript(text: string, limit = 6000): string[] {
	const lines = text.split('\n');
	const chunks: string[] = [];
	let current: string[] = [];
	let length = 0;
	for (const line of lines) {
		if (length + line.length > limit && current.length > 0) {
			chunks.push(current.join('\n'));
			current = [];
			length = 0;
		}
		current.push(line);
		length += line.length + 1;
	}
	if (current.length > 0) chunks.push(current.join('\n'));
	return chunks;
}

/** 分段字符上限常量已移至 DEFAULT_SETTINGS.chunkCharLimit（可由用户按模型上下文调整） */

/** 分段提炼错误的处置：取消与认证/配置类（不可重试）中止任务；瞬态错误记入失败集补试（导出供单元测试） */
export function classifyChunkError(error: unknown): 'fatal' | 'retry' {
	if (error instanceof CancelledError) return 'fatal';
	if (error instanceof LlmError && !error.retryable) return 'fatal';
	return 'retry';
}

/**
 * 受限并发分片执行器：瞬态失败记入失败集并整批补试一轮，fatal 错误（含取消）上抛；
 * 首轮按完成数回调进度，补试轮不推进进度。导出供单元测试。
 */
export async function runChunkPool(options: {
	indexes: number[];
	run: (index: number) => Promise<void>;
	concurrency: number;
	signal?: AbortSignal;
	onProgress?: (completed: number) => void;
}): Promise<Set<number>> {
	const failed = new Set<number>();

	const runPool = async (list: number[], reportProgress: boolean): Promise<void> => {
		let next = 0;
		let completed = 0;
		const worker = async (): Promise<void> => {
			for (;;) {
				throwIfCancelled(options.signal);
				const index = list[next];
				next++;
				if (index === undefined) return;
				try {
					await options.run(index);
				} catch (error) {
					if (classifyChunkError(error) === 'fatal') throw error;
					failed.add(index);
				}
				if (reportProgress) {
					completed++;
					options.onProgress?.(completed);
				}
			}
		};
		await Promise.all(
			Array.from({ length: Math.max(1, Math.min(options.concurrency, list.length)) }, () => worker()),
		);
	};

	await runPool(options.indexes, true);
	if (failed.size > 0) {
		// chatCompletion 内部已有 3 次退避重试，此处只针对失败块再补试一轮
		const retryList = [...failed];
		failed.clear();
		await runPool(retryList, false);
	}
	return failed;
}

/**
 * 逐块提炼字幕要点：受限并发执行，保持分块顺序；同时汇总各块用量。
 * 瞬态失败（网络/限流/5xx）的块自动补试一轮，仍失败则跳过并计入 failedCount，
 * 由调用方在 notes 中明确说明缺失；认证/配置类错误（不可重试）直接中止任务。
 */
async function distillChunks(
	params: ChatParams,
	meta: VideoMeta,
	language: string,
	chunks: string[],
	onProgress?: (progress: SummarizeProgress) => void,
	signal?: AbortSignal,
	concurrency = DISTILL_CONCURRENCY,
): Promise<{ partials: string[]; failedCount: number; usage: TokenUsage | null }> {
	const total = chunks.length;
	const partials: string[] = new Array<string>(total).fill('');
	let usage: TokenUsage | null = null;

	const failed = await runChunkPool({
		indexes: chunks.map((_, index) => index),
		concurrency,
		signal,
		run: async (index) => {
			const chunk = chunks[index];
			if (!chunk) return;
			const user = t('llmDistillUserTemplate', {
				title: meta.title,
				index: index + 1,
				total,
				language,
				chunk,
			});
			const result = await chatCompletion(
				params,
				[{ role: 'system', content: t('llmSystemDistill') }, { role: 'user', content: user }],
				signal,
			);
			partials[index] = result.content;
			usage = addUsage(usage, result.usage);
		},
		onProgress: (completed) => onProgress?.({ current: completed, total }),
	});
	return { partials, failedCount: failed.size, usage };
}

/**
 * 生成视频总结。短字幕直接套用提示词模板；长字幕先并发逐块提炼要点，再用模板汇总，
 * 避免超出模型上下文。弹幕与视频章节（如提供）作为补充材料拼入最终提示词；
 * 设置中的附加指令追加在模板之后，两条路径一致生效。
 */
export async function summarizeVideo(
	settings: AiSummarySettings,
	meta: VideoMeta,
	subtitleText: string,
	options: SummarizeOptions = {},
): Promise<SummarizeOutcome> {
	const { onProgress, signal, onDelta, danmaku, chapters } = options;
	const trimmed = subtitleText.trim();
	if (!trimmed) throw new LlmError(t('errSubtitleEmptyLlm'));
	const params = toChatParams(settings);
	const language = settings.summaryLanguage.trim() || '中文';
	/** 最终总结的统一 system 约束：单块与分段汇总两条路径共用，防止编造信息 */
	const system = t('llmSystemSummary');
	/** 模板公共变量；{{subtitle}} 由各路径分别填充 */
	const baseVars = {
		title: meta.title,
		author: meta.author,
		language,
		url: meta.url,
		bvid: meta.bvid,
		duration: formatDuration(meta.duration),
		pubdate: formatUnixDate(meta.publishDate) || t('unknownDate'),
	};
	/** 渲染提示词模板并追加附加指令 */
	const renderPrompt = (subtitle: string): string =>
		appendExtraInstructions(
			renderTemplate(resolvePromptTemplate(settings), { ...baseVars, subtitle }),
			settings.extraInstructions,
		);
	const danmakuBlock = danmaku?.trim()
		? `\n\n${t('danmakuSectionHeader')}\n${danmaku.trim()}`
		: '';
	const chaptersBlock = chapters?.length
		? `\n\n${t('chaptersSectionHeader')}\n${chapters
				.map(
					(chapter) =>
						`[${formatSubtitleTimestamp(chapter.from)}-${formatSubtitleTimestamp(chapter.to)}] ${chapter.content}`,
				)
				.join('\n')}`
		: '';

	const chunks = splitTranscript(trimmed, Math.max(1, Math.floor(settings.chunkCharLimit)));
	if (chunks.length <= 1) {
		onProgress?.({ current: 1, total: 1 });
		const user = renderPrompt(`${trimmed}${chaptersBlock}${danmakuBlock}`);
		const result = await completeOrStream(
			params,
			[{ role: 'system', content: system }, { role: 'user', content: user }],
			onDelta,
			signal,
		);
		return { summary: result.content, chunked: false, chunkCount: 1, usage: result.usage, failedChunks: 0 };
	}

	const distill = await distillChunks(
		params,
		meta,
		language,
		chunks,
		onProgress,
		signal,
		resolveDistillConcurrency(settings),
	);
	const merged = distill.partials.filter((p) => p.trim()).join('\n\n');
	if (!merged.trim()) throw new LlmError(t('errDistillEmpty'));

	throwIfCancelled(signal);
	onProgress?.({ current: chunks.length + 1, total: chunks.length + 1 });
	const finalSubtitle = `${t('llmChunkedPrefix')}\n\n${merged}${chaptersBlock}${danmakuBlock}`;
	const user = renderPrompt(finalSubtitle);
	const result = await completeOrStream(
		params,
		[{ role: 'system', content: system }, { role: 'user', content: user }],
		onDelta,
		signal,
	);
	return {
		summary: result.content,
		chunked: true,
		chunkCount: chunks.length,
		usage: addUsage(distill.usage, result.usage),
		failedChunks: distill.failedCount,
	};
}
