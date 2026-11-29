import { requestUrl } from 'obsidian';
import type { AiSummarySettings, VideoMeta } from '../types';
import { CancelledError, throwIfCancelled, withCancellation, withRetry, withTimeout } from '../utils/net';
import { pick, safeParseJson } from '../utils/json';
import { describeError, renderTemplate, truncate } from '../utils/text';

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
	if (!params.baseUrl.trim()) return '未配置 API Base URL，请在插件设置中填写';
	if (!params.apiKey.trim()) return '未配置 API Key，请在插件设置中填写';
	if (!params.model.trim()) return '未配置 Model，请在插件设置中填写';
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
	switch (true) {
		case status === 401 || status === 403:
			return `认证失败（${status}）：API Key 无效或无权限${serverMessage ? `：${serverMessage}` : ''}`;
		case status === 404:
			return `接口不存在（404）：请检查 API Base URL 是否正确（通常应以 /v1 结尾）${serverMessage ? `：${serverMessage}` : ''}`;
		case status === 429:
			return `请求过于频繁或额度不足（429）${serverMessage ? `：${serverMessage}` : ''}`;
		case status >= 500:
			return `AI 服务端错误（${status}），请稍后重试${serverMessage ? `：${serverMessage}` : ''}`;
		default:
			return `AI 接口返回错误状态 ${status}${serverMessage ? `：${serverMessage}` : ''}`;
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
			withTimeout(
				request,
				params.timeoutSeconds,
				`请求超时（${params.timeoutSeconds} 秒），可在设置中调大 Timeout`,
			),
			signal,
		);
		return { status: response.status, text: response.text };
	} catch (error) {
		if (error instanceof CancelledError) throw error;
		throw new LlmError(`AI 接口网络请求失败：${describeError(error)}`, true);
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
		throw new LlmError(`AI 接口返回了无法解析的内容（HTTP ${status}）：${truncate(rawText, 200)}`);
	}

	const content = extractContent(json);
	if (!content) {
		const serverMessage = extractServerError(json, '');
		throw new LlmError(
			serverMessage
				? `模型返回内容为空：${serverMessage}`
				: '模型返回内容为空，请检查模型名称是否正确',
		);
	}
	return content;
}

/** 设置页“测试 API 连接”按钮：发送一个极小请求验证配置 */
export async function testConnection(params: ChatParams): Promise<string> {
	return chatCompletion(params, [
		{ role: 'user', content: '请只回复两个字：成功' },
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

/** 逐块提炼字幕要点 */
async function distillChunks(
	params: ChatParams,
	meta: VideoMeta,
	language: string,
	chunks: string[],
	onProgress?: (progress: SummarizeProgress) => void,
	signal?: AbortSignal,
): Promise<string[]> {
	const system =
		'你是视频字幕要点提取助手。只基于提供的字幕内容提炼要点，不要编造信息，不要添加主观评价。';
	const partials: string[] = [];
	const total = chunks.length;
	for (let i = 0; i < total; i++) {
		throwIfCancelled(signal);
		const chunk = chunks[i];
		if (!chunk) continue;
		onProgress?.({ current: i + 1, total });
		const user =
			`以下是视频《${meta.title}》字幕的第 ${i + 1}/${total} 部分。` +
			`请用${language}提炼该部分要点：每条一行，以“- ”开头，保留关键数据、名词与结论。\n\n${chunk}`;
		partials.push(await chatCompletion(params, [{ role: 'system', content: system }, { role: 'user', content: user }], signal));
	}
	return partials;
}

/**
 * 生成视频总结。短字幕直接套用提示词模板；长字幕先逐块提炼要点，再用模板汇总，
 * 避免超出模型上下文。
 */
export async function summarizeVideo(
	settings: AiSummarySettings,
	meta: VideoMeta,
	subtitleText: string,
	onProgress?: (progress: SummarizeProgress) => void,
	signal?: AbortSignal,
): Promise<SummarizeOutcome> {
	const trimmed = subtitleText.trim();
	if (!trimmed) throw new LlmError('字幕内容为空，无法总结');
	const params = toChatParams(settings);
	const language = settings.summaryLanguage.trim() || '中文';
	/** 最终总结的统一 system 约束：单块与分段汇总两条路径共用，防止编造信息 */
	const system =
		'你是专业的视频内容总结助手。只基于提供的资料进行总结，不要编造信息；资料不足时明确标注“（字幕中未提及）”。';

	const chunks = splitTranscript(trimmed);
	if (chunks.length <= 1) {
		onProgress?.({ current: 1, total: 1 });
		const user = renderTemplate(settings.promptTemplate, {
			title: meta.title,
			author: meta.author,
			language,
			subtitle: trimmed,
		});
		const summary = await chatCompletion(params, [
			{ role: 'system', content: system },
			{ role: 'user', content: user },
		], signal);
		return { summary, chunked: false, chunkCount: 1 };
	}

	const partials = await distillChunks(params, meta, language, chunks, onProgress, signal);
	const merged = partials.filter((p) => p.trim()).join('\n\n');
	if (!merged.trim()) throw new LlmError('分段提炼结果为空，无法汇总');

	throwIfCancelled(signal);
	onProgress?.({ current: chunks.length + 1, total: chunks.length + 1 });
	const finalSubtitle =
		`【字幕较长，以下是对其按顺序分段提炼后的要点汇总，请基于这些要点生成最终总结】\n\n${merged}`;
	const user = renderTemplate(settings.promptTemplate, {
		title: meta.title,
		author: meta.author,
		language,
		subtitle: finalSubtitle,
	});
	const summary = await chatCompletion(params, [
		{ role: 'system', content: system },
		{ role: 'user', content: user },
	], signal);
	return { summary, chunked: true, chunkCount: chunks.length };
}
