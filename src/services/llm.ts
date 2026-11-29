import { requestUrl } from 'obsidian';
import { t } from '../i18n';
import type { AiSummarySettings, VideoMeta } from '../types';
import { CancelledError, throwIfCancelled, withCancellation, withRetry, withTimeout } from '../utils/net';
import { pick, safeParseJson } from '../utils/json';
import { describeError, formatDuration, formatUnixDate, renderTemplate, truncate } from '../utils/text';

export interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

/** LLM 调用参数（从设置派生，便于测试连接时覆写） */
export interface ChatParams {
	baseUrl: string;
	apiKey: string;
	model: string;
	temperature: number;
	maxTokens: number;
	timeoutSeconds: number;
}

export class LlmError extends Error {
	/** 是否值得自动重试（网络抖动、限流、服务端临时故障）；认证与参数错误不重试 */
	readonly retryable: boolean;

	constructor(message: string, retryable = false) {
		super(message);
		this.retryable = retryable;
	}
}

/** 长字幕分段的单块字符上限（中文约对应数千 token，适配常见 32k 上下文模型） */
const CHUNK_CHAR_LIMIT = 6000;

/** LLM 请求自动重试次数与退避基数：仅网络抖动 / 429 / 5xx 触发 */
const LLM_MAX_ATTEMPTS = 3;
const LLM_RETRY_BASE_DELAY_MS = 1000;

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

export function toChatParams(settings: AiSummarySettings): ChatParams {
	return {
		baseUrl: settings.apiBaseUrl,
		apiKey: settings.apiKey,
		model: settings.model,
		temperature: settings.temperature,
		maxTokens: settings.maxTokens,
		timeoutSeconds: settings.timeoutSeconds,
	};
}

function normalizeBaseUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}

/** 校验 API 配置完整性，返回首个问题描述；配置完整时返回 null */
export function getConfigError(params: ChatParams): string | null {
	if (!params.baseUrl.trim()) return t('errNoBaseUrl');
	if (!params.apiKey.trim()) return t('errNoApiKey');
	if (!params.model.trim()) return t('errNoModel');
	return null;
}

function assertConfigured(params: ChatParams): void {
	const problem = getConfigError(params);
	if (problem) throw new LlmError(problem);
}

/** 从接口返回体中提取模型回复文本；兼容 content 为分段数组的情况 */
function extractContent(json: unknown): string {
	const raw = pick(json, 'choices.0.message.content');
	if (typeof raw === 'string') return raw.trim();
	if (Array.isArray(raw)) {
		const parts: string[] = [];
		for (const item of raw) {
			const text = pick(item, 'text');
			if (typeof text === 'string') parts.push(text);
		}
		return parts.join('\n').trim();
	}
	return '';
}

function extractServerError(json: unknown, fallback: string): string {
	const message = pick(json, 'error.message');
	if (typeof message === 'string' && message.trim()) return message.trim();
	const message2 = pick(json, 'message');
	if (typeof message2 === 'string' && message2.trim()) return message2.trim();
	return fallback;
}

function mapHttpStatus(status: number, serverMessage: string): string {
	const message = serverMessage ? `${t('errBiliMessageSuffix')}${serverMessage}` : '';
	switch (true) {
		case status === 401 || status === 403:
			return t('errAuth', { status, message });
		case status === 404:
			return t('errNotFound404', { message });
		case status === 429:
			return t('errRateLimit', { message });
		case status >= 500:
			return t('errServer', { status, message });
		default:
			return t('errLlmStatus', { status, message });
	}
}

/** 发送请求并返回原始响应；网络层失败标记为可重试，用户取消原样上抛 */
async function sendRequest(
	params: ChatParams,
	messages: ChatMessage[],
	signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
	const url = `${normalizeBaseUrl(params.baseUrl)}/chat/completions`;
	const body: Record<string, unknown> = {
		model: params.model.trim(),
		messages,
		temperature: Math.min(2, Math.max(0, params.temperature)),
	};
	if (params.maxTokens > 0) {
		body.max_tokens = Math.floor(params.maxTokens);
	}

	try {
		throwIfCancelled(signal);
		const request = requestUrl({
			url,
			method: 'POST',
			headers: {
				Authorization: `Bearer ${params.apiKey.trim()}`,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(body),
			throw: false,
		});
		const response = await withCancellation(
			withTimeout(request, params.timeoutSeconds, t('errTimeout', { seconds: params.timeoutSeconds })),
			signal,
		);
		return { status: response.status, text: response.text };
	} catch (error) {
		if (error instanceof CancelledError) throw error;
		throw new LlmError(`${t('errLlmNetwork')}${t('errBiliMessageSuffix')}${describeError(error)}`, true);
	}
}

/** 调用 OpenAI 兼容 /chat/completions，返回 choices[0].message.content；瞬态失败自动退避重试 */
export async function chatCompletion(
	params: ChatParams,
	messages: ChatMessage[],
	signal?: AbortSignal,
): Promise<string> {
	assertConfigured(params);
	const { status, text: rawText } = await withRetry(
		async () => {
			const response = await sendRequest(params, messages, signal);
			if (response.status < 200 || response.status >= 300) {
				const json = safeParseJson(response.text);
				const serverMessage = json === null ? '' : extractServerError(json, '');
				throw new LlmError(
					mapHttpStatus(response.status, serverMessage),
					response.status === 429 || response.status >= 500,
				);
			}
			return response;
		},
		{
			maxAttempts: LLM_MAX_ATTEMPTS,
			baseDelayMs: LLM_RETRY_BASE_DELAY_MS,
			shouldRetry: (error) => error instanceof LlmError && error.retryable,
		},
	);

	const json = safeParseJson(rawText);
	if (json === null) {
		throw new LlmError(t('errLlmUnparseable', { status, body: truncate(rawText, 200) }));
	}

	const content = extractContent(json);
	if (!content) {
		const serverMessage = extractServerError(json, '');
		throw new LlmError(
			serverMessage ? t('errEmptyContentServer', { message: serverMessage }) : t('errEmptyContent'),
		);
	}
	return content;
}

/** 设置页“测试 API 连接”按钮：发送一个极小请求验证配置 */
export async function testConnection(params: ChatParams): Promise<string> {
	return chatCompletion(params, [
		{ role: 'user', content: t('llmTestUser') },
	]);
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

/** 总结任务的可选参数 */
export interface SummarizeOptions {
	onProgress?: (progress: SummarizeProgress) => void;
	signal?: AbortSignal;
	/** 流式增量回调；仅在最终总结调用时触发（分段提炼过程不回调） */
	onDelta?: (delta: string) => void;
	/** 弹幕采样文本，作为补充材料拼入提示词 */
	danmaku?: string;
}

/** 按是否提供增量回调选择流式或整体调用 */
async function completeOrStream(
	params: ChatParams,
	messages: ChatMessage[],
	onDelta?: (delta: string) => void,
	signal?: AbortSignal,
): Promise<string> {
	return onDelta
		? streamChatCompletion(params, messages, onDelta, signal)
		: chatCompletion(params, messages, signal);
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
		const user = renderTemplate(settings.promptTemplate, {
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
	const user = renderTemplate(settings.promptTemplate, { ...baseVars, subtitle: finalSubtitle });
	const summary = await completeOrStream(
		params,
		[{ role: 'system', content: system }, { role: 'user', content: user }],
		onDelta,
		signal,
	);
	return { summary, chunked: true, chunkCount: chunks.length };
}

/** 解析单个 SSE 事件块的增量文本（导出供单元测试） */
export function extractSseDelta(event: string): string {
	let delta = '';
	for (const line of event.split(/\r?\n/)) {
		if (!line.startsWith('data:')) continue;
		const payload = line.slice(5).trim();
		if (!payload || payload === '[DONE]') continue;
		const json = safeParseJson(payload);
		const piece = pick(json, 'choices.0.delta.content');
		if (typeof piece === 'string') delta += piece;
	}
	return delta;
}

/**
 * 流式调用 OpenAI 兼容 /chat/completions（SSE）。
 * - 首字节前遵守超时与重试；收到首个增量后中途失败不再重试（避免内容重复）
 * - 服务商不支持流式（返回 JSON）时自动回退为整体解析
 */
export async function streamChatCompletion(
	params: ChatParams,
	messages: ChatMessage[],
	onDelta: (delta: string) => void,
	signal?: AbortSignal,
): Promise<string> {
	assertConfigured(params);
	const url = `${normalizeBaseUrl(params.baseUrl)}/chat/completions`;
	const body: Record<string, unknown> = {
		model: params.model.trim(),
		messages,
		temperature: Math.min(2, Math.max(0, params.temperature)),
		stream: true,
	};
	if (params.maxTokens > 0) {
		body.max_tokens = Math.floor(params.maxTokens);
	}

	let received = false;
	return withRetry(
		async () => {
			received = false;
			throwIfCancelled(signal);

			let response: Response;
			try {
				// 超时约束建连与响应头阶段；流式读取阶段由取消信号控制。
				// 此处必须用原生 fetch（requestUrl 不支持 SSE 流式读取）；window.* 保证 popout 窗口正确性
				response = await withTimeout(
					window.fetch(url, {
						method: 'POST',
						headers: {
							Authorization: `Bearer ${params.apiKey.trim()}`,
							'Content-Type': 'application/json',
						},
						body: JSON.stringify(body),
						signal,
					}),
					params.timeoutSeconds,
					t('errTimeout', { seconds: params.timeoutSeconds }),
				);
			} catch (error) {
				if (signal?.aborted) throw new CancelledError();
				if (error instanceof CancelledError) throw error;
				throw new LlmError(`${t('errLlmNetwork')}${t('errBiliMessageSuffix')}${describeError(error)}`, true);
			}

			if (!response.ok) {
				const errorText = await response.text();
				const json = safeParseJson(errorText);
				const serverMessage = json === null ? '' : extractServerError(json, '');
				throw new LlmError(
					mapHttpStatus(response.status, serverMessage),
					response.status === 429 || response.status >= 500,
				);
			}

			const contentType = response.headers.get('content-type') ?? '';
			if (!contentType.includes('text/event-stream')) {
				// 服务商未启用流式：回退为整体 JSON 解析
				const rawText = await response.text();
				const json = safeParseJson(rawText);
				if (json === null) {
					throw new LlmError(t('errLlmUnparseable', { status: response.status, body: truncate(rawText, 200) }));
				}
				const content = extractContent(json);
				if (!content) {
					const serverMessage = extractServerError(json, '');
					throw new LlmError(
						serverMessage ? t('errEmptyContentServer', { message: serverMessage }) : t('errEmptyContent'),
					);
				}
				received = true;
				onDelta(content);
				return content;
			}

			const reader = response.body?.getReader();
			if (!reader) {
				// 环境不支持流读取：回退整体读取
				const rawText = await response.text();
				const json = safeParseJson(rawText);
				const content = json === null ? '' : extractContent(json);
				if (!content) throw new LlmError(t('errEmptyContent'));
				received = true;
				onDelta(content);
				return content;
			}

			let full = '';
			let buffer = '';
			const decoder = new TextDecoder();
			const handleEvent = (event: string): void => {
				const delta = extractSseDelta(event);
				if (delta) {
					full += delta;
					received = true;
					onDelta(delta);
				}
			};
			const eventPattern = /\r?\n\r?\n/g;
			try {
				for (;;) {
					throwIfCancelled(signal);
					const { done, value } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					let match = eventPattern.exec(buffer);
					while (match) {
						handleEvent(buffer.slice(0, match.index));
						buffer = buffer.slice(match.index + match[0].length);
						eventPattern.lastIndex = 0;
						match = eventPattern.exec(buffer);
					}
				}
				if (buffer.trim()) handleEvent(buffer);
			} catch (error) {
				if (signal?.aborted) throw new CancelledError();
				if (error instanceof CancelledError) throw error;
				throw new LlmError(`${t('errLlmNetwork')}${t('errBiliMessageSuffix')}${describeError(error)}`, !received);
			}

			if (!full.trim()) {
				throw new LlmError(t('errEmptyContent'));
			}
			return full;
		},
		{
			maxAttempts: LLM_MAX_ATTEMPTS,
			baseDelayMs: LLM_RETRY_BASE_DELAY_MS,
			// 已收到增量内容后不再重试，避免向用户重复输出
			shouldRetry: (error) => error instanceof LlmError && error.retryable && !received,
		},
	);
}
