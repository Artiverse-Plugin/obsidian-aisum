import { getLocale, t } from '../i18n';
import type { AiSummarySettings, VideoMeta } from '../types';
import { DEFAULT_SETTINGS, DEFAULT_PROMPT_TEMPLATE_EN } from '../types';
import { throwIfCancelled } from '../utils/net';
import { formatDuration, formatUnixDate, renderTemplate } from '../utils/text';
import { ChatParams, chatCompletion, completeOrStream, LlmError, toChatParams } from './openai-client';

/**
 * 解析生效的提示词模板：用户自定义优先；
 * 未自定义（仍等于中文内置默认）时按界面语言选择对应默认模板。
 */
export function resolvePromptTemplate(settings: AiSummarySettings): string {
	if (settings.promptTemplate !== DEFAULT_SETTINGS.promptTemplate) return settings.promptTemplate;
	return getLocale() === 'en' ? DEFAULT_PROMPT_TEMPLATE_EN : DEFAULT_SETTINGS.promptTemplate;
}

/** 长字幕分段的单块字符上限（中文约对应数千 token，适配常见 32k 上下文模型） */
const CHUNK_CHAR_LIMIT = 6000;

/** 分段提炼的并发请求数：加速长字幕总结，同时避免触发服务商限流 */
const DISTILL_CONCURRENCY = 3;

export interface SummarizeProgress {
	current: number;
	total: number;
}

export interface SummarizeOutcome {
	summary: string;
	chunked: boolean;
	chunkCount: number;
}

/** 总结任务的可选参数 */
export interface SummarizeOptions {
	onProgress?: (progress: SummarizeProgress) => void;
	signal?: AbortSignal;
	/** 流式增量回调；仅在最终总结调用时触发（分段提炼过程不回调） */
	onDelta?: (delta: string) => void;
	/** 弹幕采样文本，作为补充材料拼入提示词 */
	danmaku?: string;
}

/** 按行边界将字幕文本切分为不超过 limit 字符的块 */
export function splitTranscript(text: string, limit = CHUNK_CHAR_LIMIT): string[] {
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

/** 逐块提炼字幕要点：受限并发执行，保持分块顺序 */
async function distillChunks(
	params: ChatParams,
	meta: VideoMeta,
	language: string,
	chunks: string[],
	onProgress?: (progress: SummarizeProgress) => void,
	signal?: AbortSignal,
): Promise<string[]> {
	const total = chunks.length;
	const partials: string[] = new Array<string>(total).fill('');
	let nextIndex = 0;
	let completed = 0;

	const runWorker = async (): Promise<void> => {
		for (;;) {
			throwIfCancelled(signal);
			const index = nextIndex;
			nextIndex++;
			if (index >= total) return;
			const chunk = chunks[index];
			if (!chunk) {
				completed++;
				onProgress?.({ current: completed, total });
				continue;
			}
			const user = t('llmDistillUserTemplate', {
				title: meta.title,
				index: index + 1,
				total,
				language,
				chunk,
			});
			partials[index] = await chatCompletion(
				params,
				[{ role: 'system', content: t('llmSystemDistill') }, { role: 'user', content: user }],
				signal,
			);
			completed++;
			onProgress?.({ current: completed, total });
		}
	};

	const workerCount = Math.min(DISTILL_CONCURRENCY, total);
	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	return partials;
}

/**
 * 生成视频总结。短字幕直接套用提示词模板；长字幕先并发逐块提炼要点，再用模板汇总，
 * 避免超出模型上下文。弹幕（如提供）作为补充材料拼入最终提示词。
 */
export async function summarizeVideo(
	settings: AiSummarySettings,
	meta: VideoMeta,
	subtitleText: string,
	options: SummarizeOptions = {},
): Promise<SummarizeOutcome> {
	const { onProgress, signal, onDelta, danmaku } = options;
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
	const danmakuBlock = danmaku?.trim()
		? `\n\n${t('danmakuSectionHeader')}\n${danmaku.trim()}`
		: '';

	const chunks = splitTranscript(trimmed);
	if (chunks.length <= 1) {
		onProgress?.({ current: 1, total: 1 });
		const user = renderTemplate(resolvePromptTemplate(settings), {
			...baseVars,
			subtitle: `${trimmed}${danmakuBlock}`,
		});
		const summary = await completeOrStream(
			params,
			[{ role: 'system', content: system }, { role: 'user', content: user }],
			onDelta,
			signal,
		);
		return { summary, chunked: false, chunkCount: 1 };
	}

	const partials = await distillChunks(params, meta, language, chunks, onProgress, signal);
	const merged = partials.filter((p) => p.trim()).join('\n\n');
	if (!merged.trim()) throw new LlmError(t('errDistillEmpty'));

	throwIfCancelled(signal);
	onProgress?.({ current: chunks.length + 1, total: chunks.length + 1 });
	const finalSubtitle = `${t('llmChunkedPrefix')}\n\n${merged}${danmakuBlock}`;
	const user = renderTemplate(resolvePromptTemplate(settings), { ...baseVars, subtitle: finalSubtitle });
	const summary = await completeOrStream(
		params,
		[{ role: 'system', content: system }, { role: 'user', content: user }],
		onDelta,
		signal,
	);
	return { summary, chunked: true, chunkCount: chunks.length };
}
