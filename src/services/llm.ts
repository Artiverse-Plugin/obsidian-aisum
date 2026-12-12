import { getLocale, t } from '../i18n';
import { DEFAULT_SETTINGS, DEFAULT_PROMPT_TEMPLATE_EN } from '../types';
import type { AiSummarySettings, VideoChapter, VideoMeta } from '../types';
import { CancelledError, throwIfCancelled } from '../utils/net';
import {
	formatDuration,
	formatSubtitleTimestamp,
	formatUnixDate,
	parseSubtitleTimestamp,
	renderTemplate,
} from '../utils/text';
import { chatCompletion, completeOrStream, LlmError, toChatParams } from './openai-client';
import type { ChatParams, TokenUsage } from './openai-client';

/**
 * 解析生效的提示词模板：用户自定义优先；
 * 未自定义（仍等于中文内置默认）时按界面语言选择对应默认模板。
 */
export function resolvePromptTemplate(settings: AiSummarySettings): string {
	if (settings.promptTemplate !== DEFAULT_SETTINGS.promptTemplate) return settings.promptTemplate;
	return getLocale() === 'en' ? DEFAULT_PROMPT_TEMPLATE_EN : DEFAULT_SETTINGS.promptTemplate;
}

/** 分段提炼的默认并发请求数（与设置默认值同源）：加速长字幕总结，同时避免触发服务商限流 */
const DISTILL_CONCURRENCY = DEFAULT_SETTINGS.distillConcurrency;
/** 分段提炼并发数上限（设置页档位与运行时钳制共用） */
export const DISTILL_CONCURRENCY_MAX = 5;
/** 要点压缩的级数上限：模型不压缩时避免无限循环；达到上限后带着现有体积尽力汇总 */
const MERGE_MAX_LEVELS = 3;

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
	/**
	 * distill：逐段提炼字幕（第一级）；merge：压缩上一级的要点；final：分段路径下正在生成最终总结。
	 * 缺省（短字幕的单次总结调用）时不带阶段。
	 */
	phase?: 'distill' | 'merge' | 'final';
}

export interface SummarizeOutcome {
	summary: string;
	chunked: boolean;
	chunkCount: number;
	/** 汇总后的用量统计；服务商未返回 usage 时为 null */
	usage: TokenUsage | null;
	/** 补试后仍提炼失败而被跳过的分段数（仅分段路径；0 表示无缺失） */
	failedChunks: number;
	/** 分段要点合并后仍超出分段上限时，额外进行的压缩级数（0 表示未触发） */
	mergeLevels: number;
	/** 多级压缩后要点仍超出分段上限：已尽力压缩，最终汇总请求仍可能过大 */
	mergeOverflow: boolean;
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

/** 按行边界将字幕文本切分为不超过 limit 字符的块（limit 默认取设置默认值；导出供单元测试） */
export function splitTranscript(text: string, limit = DEFAULT_SETTINGS.chunkCharLimit): string[] {
	const lines = text.split('\n');
	const chunks: string[] = [];
	let current: string[] = [];
	let length = 0;
	/** 结束当前块：块首块尾不带空行（要点之间以空行分隔，否则会切出没有内容的块并虚报进度总数） */
	const flush = (): void => {
		while (current.length > 0 && current[current.length - 1]?.trim() === '') current.pop();
		if (current.length > 0) chunks.push(current.join('\n'));
		current = [];
		length = 0;
	};
	for (const line of lines) {
		if (length + line.length > limit && current.length > 0) flush();
		if (current.length === 0 && line.trim() === '') continue;
		current.push(line);
		length += line.length + 1;
	}
	flush();
	return chunks;
}

/** 字幕行中的时间戳标记：`[mm:ss]` 或 `[h:mm:ss]`（字幕按 “[时间] 内容” 逐行拼接） */
const INLINE_TIMESTAMP = /\[(\d{1,3}:[0-5]\d(?::[0-5]\d)?)\]/;

/**
 * 字幕块覆盖的视频时间范围（秒）：取块内第一行与最后一行出现的时间戳；
 * 块内没有时间戳（如手动粘贴的纯文本）时返回 null（导出供单元测试）。
 */
export function chunkTimeRange(chunk: string): { from: number; to: number } | null {
	let from: number | null = null;
	let to: number | null = null;
	for (const line of chunk.split('\n')) {
		const seconds = parseSubtitleTimestamp(INLINE_TIMESTAMP.exec(line)?.[1] ?? '');
		if (seconds === null) continue;
		if (from === null) from = seconds;
		to = seconds;
	}
	return from === null || to === null ? null : { from, to };
}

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
 * 要点提炼的一轮：受限并发执行，保持分块顺序，同时汇总各块用量。
 * - distill（第一级）：逐块提炼字幕；每块附带它在视频中覆盖的时间范围，让要点带上 [mm:ss] 时间标注
 * - merge（更高级）：把上一级要点合并压缩，直到放得进一次汇总请求
 * 瞬态失败（网络/限流/5xx）的块自动补试一轮，仍失败则跳过并计入 failedCount，
 * 由调用方在 notes 中明确说明缺失；认证/配置类错误（不可重试）直接中止任务。
 */
async function distillChunks(
	params: ChatParams,
	meta: VideoMeta,
	language: string,
	chunks: string[],
	options: {
		phase: 'distill' | 'merge';
		concurrency: number;
		signal?: AbortSignal;
		onProgress?: (progress: SummarizeProgress) => void;
	},
): Promise<{ partials: string[]; failedCount: number; usage: TokenUsage | null }> {
	const { phase, concurrency, signal, onProgress } = options;
	const total = chunks.length;
	const partials: string[] = new Array<string>(total).fill('');
	let usage: TokenUsage | null = null;
	/** 第一级提炼字幕时的时间范围提示（置于该块字幕之前）；没有时间戳的块不提示 */
	const rangeHint = (chunk: string): string => {
		if (phase !== 'distill') return '';
		const range = chunkTimeRange(chunk);
		return range
			? `${t('llmDistillRangeHint', {
				from: formatSubtitleTimestamp(range.from),
				to: formatSubtitleTimestamp(range.to),
			})}\n\n`
			: '';
	};

	const failed = await runChunkPool({
		indexes: chunks.map((_, index) => index),
		concurrency,
		signal,
		run: async (index) => {
			const chunk = chunks[index];
			if (!chunk) return;
			const user = `${rangeHint(chunk)}${t(phase === 'distill' ? 'llmDistillUserTemplate' : 'llmCondenseUserTemplate', {
				title: meta.title,
				index: index + 1,
				total,
				language,
				chunk,
			})}`;
			const result = await chatCompletion(
				params,
				[
					{ role: 'system', content: t(phase === 'distill' ? 'llmSystemDistill' : 'llmSystemCondense') },
					{ role: 'user', content: user },
				],
				signal,
			);
			partials[index] = result.content;
			usage = addUsage(usage, result.usage);
		},
		onProgress: (completed) => onProgress?.({ current: completed, total, phase }),
	});
	return { partials, failedCount: failed.size, usage };
}

/** 各块要点的合并结果：按顺序拼接，跳过空块（提炼失败或模型返回空内容） */
function joinPartials(partials: string[]): string {
	return partials.filter((partial) => partial.trim()).join('\n\n');
}

/**
 * 生成视频总结。短字幕直接套用提示词模板；长字幕先并发逐块提炼要点，再用模板汇总，
 * 避免超出模型上下文。弹幕与视频章节（如提供）作为补充材料拼入最终提示词；
 * 设置中的附加指令追加在模板之后，两条路径一致生效。
 *
 * 汇总请求的体积保护：各段要点合并后若仍超过分段上限（视频很长、分段很多时），
 * 再按级压缩要点，直到放得进一次请求；压缩有级数上限，超出后仍会尽力汇总并在结果中标记。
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

	const limit = Math.max(1, Math.floor(settings.chunkCharLimit));
	const chunks = splitTranscript(trimmed, limit);
	if (chunks.length <= 1) {
		onProgress?.({ current: 1, total: 1 });
		const user = renderPrompt(`${trimmed}${chaptersBlock}${danmakuBlock}`);
		const result = await completeOrStream(
			params,
			[{ role: 'system', content: system }, { role: 'user', content: user }],
			onDelta,
			signal,
		);
		return {
			summary: result.content,
			chunked: false,
			chunkCount: 1,
			usage: result.usage,
			failedChunks: 0,
			mergeLevels: 0,
			mergeOverflow: false,
		};
	}

	const concurrency = resolveDistillConcurrency(settings);
	// 第一级：逐段提炼字幕
	const distill = await distillChunks(params, meta, language, chunks, {
		phase: 'distill',
		concurrency,
		signal,
		onProgress,
	});
	let merged = joinPartials(distill.partials);
	let failedChunks = distill.failedCount;
	let usage = distill.usage;
	let mergeLevels = 0;

	// 更高级：要点合并后仍超过分段上限时继续压缩。上限同样是「单次请求放得下」的尺度，
	// 保证最终汇总请求不会在付完全部分段提炼的费用之后才因超出上下文而失败。
	while (merged.length > limit && mergeLevels < MERGE_MAX_LEVELS) {
		const parts = splitTranscript(merged, limit);
		// 已无法再切小（例如只有一行超长要点）：只能带着现有体积汇总
		if (parts.length <= 1) break;
		throwIfCancelled(signal);
		mergeLevels++;
		const condensed = await distillChunks(params, meta, language, parts, {
			phase: 'merge',
			concurrency,
			signal,
			onProgress,
		});
		// 本级全部失败时保留上一级的要点，不丢已有内容
		const next = joinPartials(condensed.partials);
		if (!next.trim()) {
			mergeLevels--;
			break;
		}
		merged = next;
		failedChunks += condensed.failedCount;
		usage = addUsage(usage, condensed.usage);
	}
	if (!merged.trim()) throw new LlmError(t('errDistillEmpty'));

	throwIfCancelled(signal);
	onProgress?.({ current: 1, total: 1, phase: 'final' });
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
		usage: addUsage(usage, result.usage),
		failedChunks,
		mergeLevels,
		mergeOverflow: merged.length > limit,
	};
}
