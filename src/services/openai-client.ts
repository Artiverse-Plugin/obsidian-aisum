import { requestUrl } from 'obsidian';
import { t } from '../i18n';
import type { AiSummarySettings, ModelCompatMode, TokenUsage } from '../types';
import { CancelledError, throwIfCancelled, withCancellation, withRetry, withTimeout } from '../utils/net';
import { asArray, asNumber, asRecord, asString, pick, safeParseJson } from '../utils/json';
import { describeError, truncate } from '../utils/text';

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
	/** 追加到请求体的服务商专有参数（解析时已剔除保留字段）；未配置时为空对象 */
	extraBody?: Record<string, unknown>;
	/** 模型兼容模式（见 ModelCompatMode）；未提供时按 auto 处理 */
	compatMode?: ModelCompatMode;
}

/** 一次调用的用量统计：类型定义自 types 导入（数据形状归 types.ts 所有），此处原样再导出保持既有引用路径 */
export type { TokenUsage };

/** 一次调用的完整结果：回复文本 + 可选用量统计 */
export interface LlmResult {
	content: string;
	usage: TokenUsage | null;
}

export class LlmError extends Error {
	/** 是否值得自动重试（网络抖动、限流、服务端临时故障，以及已据报错调整了参数的 400）；认证与其余参数错误不重试 */
	readonly retryable: boolean;
	/** 是否为传输层网络错误（CORS、断网、超时）；区别于 HTTP 状态错误，用于流式回退判断 */
	readonly network: boolean;
	/** 服务商建议的重试延迟（毫秒，来自 429 Retry-After）；withRetry 取其与指数退避值的较大者 */
	readonly retryAfterMs?: number;

	constructor(message: string, retryable = false, network = false, retryAfterMs?: number) {
		super(message);
		this.retryable = retryable;
		this.network = network;
		this.retryAfterMs = retryAfterMs;
	}
}

/** LLM 请求自动重试次数与退避基数：仅网络抖动 / 429 / 5xx 触发 */
const LLM_MAX_ATTEMPTS = 3;
const LLM_RETRY_BASE_DELAY_MS = 1000;

/**
 * 自定义请求参数不允许覆盖的保留字段：model / messages / stream 由客户端管理（覆盖会破坏调用与流式回退），
 * 采样参数有独立设置项。
 */
const RESERVED_BODY_KEYS = [
	'model',
	'messages',
	'stream',
	'stream_options',
	'temperature',
	'max_tokens',
	'max_completion_tokens',
];

/**
 * 校验自定义请求参数文本：空白视为未配置；返回首个问题描述（非法 JSON / 非对象 / 含保留字段），
 * 合法时返回 null（导出供单元测试）。
 */
export function validateExtraBody(raw?: string): string | null {
	const trimmed = raw?.trim() ?? '';
	if (!trimmed) return null;
	const json = asRecord(safeParseJson(trimmed));
	if (!json) return t('validationExtraBody');
	const reserved = RESERVED_BODY_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(json, key));
	return reserved.length > 0 ? t('validationExtraBodyReserved', { keys: reserved.join(', ') }) : null;
}

/**
 * 解析自定义请求参数为可合并的对象：空白，或非法（设置页已拦截非法值落盘）时返回空对象，
 * 保证请求体始终可发（导出供单元测试）。
 */
export function parseExtraBody(raw?: string): Record<string, unknown> {
	const trimmed = raw?.trim() ?? '';
	if (!trimmed || validateExtraBody(trimmed) !== null) return {};
	return { ...(asRecord(safeParseJson(trimmed)) as Record<string, unknown>) };
}

export function toChatParams(settings: AiSummarySettings): ChatParams {
	return {
		baseUrl: settings.apiBaseUrl,
		apiKey: settings.apiKey,
		model: settings.model,
		temperature: settings.temperature,
		maxTokens: settings.maxTokens,
		timeoutSeconds: settings.timeoutSeconds,
		extraBody: parseExtraBody(settings.extraBody),
		compatMode: settings.compatMode,
	};
}

const COMPAT_MODES: readonly ModelCompatMode[] = ['auto', 'standard', 'reasoning'];

/** 解析设置中的模型兼容模式；未知值返回 null（导出供设置页与单元测试） */
export function resolveCompatMode(raw: string): ModelCompatMode | null {
	return (COMPAT_MODES as readonly string[]).includes(raw) ? (raw as ModelCompatMode) : null;
}

/** 新版 OpenAI 推理模型（o 系列 / gpt-5 系）：不支持自定义 temperature，max_tokens 需用 max_completion_tokens（导出供单元测试） */
export function isReasoningModel(model: string): boolean {
	return /^(o[1-9]\b|o[1-9]-|gpt-5)/i.test(model.trim());
}

/**
 * 会话内记住的兼容调整，按「接口地址 + 模型」区分：服务商以 400 指出某参数不受支持后，
 * 同一组合的后续请求直接按调整后的参数发送，不必每次调用都先失败一次。
 * 记录带时间戳，超过 TTL 视为过期（避免长期运行后服务商行为变化导致陈旧调整持续生效）。
 */
interface LearnedCompat {
	omitTemperature?: boolean;
	maxTokensField?: 'max_tokens' | 'max_completion_tokens';
	learnedAt?: number;
}

/** 兼容调整的会话内有效期（毫秒）：超过后按基准模式重新探测 */
const LEARNED_COMPAT_TTL_MS = 10 * 60 * 1000;

const learnedCompat = new Map<string, LearnedCompat>();

function compatCacheKey(params: ChatParams): string {
	return `${normalizeBaseUrl(params.baseUrl)}|${params.model.trim().toLowerCase()}`;
}

/** 读取仍未过期的兼容调整记录（导出供单元测试） */
export function lookupLearnedCompat(params: ChatParams): LearnedCompat | null {
	const learned = learnedCompat.get(compatCacheKey(params));
	if (!learned) return null;
	if (learned.learnedAt !== undefined && Date.now() - learned.learnedAt > LEARNED_COMPAT_TTL_MS) {
		return null;
	}
	return learned;
}

/** 清空会话内的兼容调整记录（导出供单元测试） */
export function resetCompatCache(): void {
	learnedCompat.clear();
}

/** 一次请求实际采用的兼容处理 */
export interface CompatState {
	/** 省略 temperature（推理模型拒绝自定义采样温度，由服务端按固定采样执行） */
	omitTemperature: boolean;
	/** 输出上限使用的字段 */
	maxTokensField: 'max_tokens' | 'max_completion_tokens';
}

/**
 * 解析一次请求的兼容处理：按档案的兼容模式（auto 按模型名判断）得到基准，
 * 再叠加会话内从服务商 400 报错学到的调整（导出供单元测试）。
 */
export function resolveCompatState(params: ChatParams): CompatState {
	const byName = params.compatMode === undefined || params.compatMode === 'auto';
	const reasoning = params.compatMode === 'reasoning' || (byName && isReasoningModel(params.model));
	const state: CompatState = {
		omitTemperature: reasoning,
		maxTokensField: reasoning ? 'max_completion_tokens' : 'max_tokens',
	};
	const learned = lookupLearnedCompat(params);
	if (learned?.omitTemperature) state.omitTemperature = true;
	if (learned?.maxTokensField) state.maxTokensField = learned.maxTokensField;
	return state;
}

/**
 * 根据服务商 400 报错推断需要调整的请求参数：只调整本次确实发送了的参数，
 * 无需调整或无法识别时返回 null（导出供单元测试）。
 */
export function compatAdjustmentForError(
	body: Record<string, unknown>,
	serverMessage: string,
): Partial<LearnedCompat> | null {
	const lower = serverMessage.toLowerCase();
	if ('temperature' in body && lower.includes('temperature')) return { omitTemperature: true };
	// 每条规则都以「本次确实发送了该参数」为前提：改用另一字段的报错里两个名字往往同时出现
	if ('max_completion_tokens' in body && lower.includes('max_completion_tokens')) {
		return { maxTokensField: 'max_tokens' };
	}
	if ('max_tokens' in body && lower.includes('max_tokens')) {
		return { maxTokensField: 'max_completion_tokens' };
	}
	return null;
}

/** 记录服务商 400 报错对应的兼容调整；报错与已发送的参数无关时返回 false */
function learnCompat(params: ChatParams, body: Record<string, unknown>, serverMessage: string): boolean {
	const adjustment = compatAdjustmentForError(body, serverMessage);
	if (!adjustment) return false;
	const key = compatCacheKey(params);
	const previous = lookupLearnedCompat(params);
	learnedCompat.set(key, { ...previous, ...adjustment, learnedAt: Date.now() });
	return true;
}

/** 写入输出上限；推理模型要求 max_completion_tokens，其余沿用 max_tokens 以兼容大多数服务商 */
export function applyMaxTokens(
	body: Record<string, unknown>,
	maxTokens: number,
	model: string,
	field: 'max_tokens' | 'max_completion_tokens' = isReasoningModel(model) ? 'max_completion_tokens' : 'max_tokens',
): void {
	const normalized = Math.floor(maxTokens);
	if (normalized <= 0) return;
	body[field] = normalized;
}

/**
 * 构造 /chat/completions 请求体：
 * - 兼容处理见 resolveCompatState：推理模型（o 系/gpt-5，或档案指定）拒绝自定义 temperature（请求 400），
 *   省略后由服务端按固定采样执行，输出上限改用 max_completion_tokens
 * - maxTokens ≤0 时省略上限参数
 * - stream 时附带 stream_options 以获取用量（服务商明确拒绝该参数时由调用方去除后重试）
 * - 末尾合并自定义请求参数（解析时已剔除保留字段，不会覆盖以上内容）
 * （导出供单元测试）
 */
export function buildChatBody(
	params: ChatParams,
	messages: ChatMessage[],
	options: { stream?: boolean; includeStreamOptions?: boolean } = {},
): Record<string, unknown> {
	const body: Record<string, unknown> = {
		model: params.model.trim(),
		messages,
	};
	const compat = resolveCompatState(params);
	if (!compat.omitTemperature) {
		body.temperature = Math.min(2, Math.max(0, params.temperature));
	}
	applyMaxTokens(body, params.maxTokens, params.model, compat.maxTokensField);
	if (options.stream) {
		body.stream = true;
		if (options.includeStreamOptions) body.stream_options = { include_usage: true };
	}
	Object.assign(body, params.extraBody);
	return body;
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

/** 从响应体中提取 usage 用量统计；字段缺失、全为 0 或结构变化时返回 null（导出供单元测试） */
export function extractUsage(json: unknown): TokenUsage | null {
	const usage = asRecord(asRecord(json)?.usage);
	if (!usage) return null;
	const prompt = asNumber(usage.prompt_tokens);
	const completion = asNumber(usage.completion_tokens);
	const total = asNumber(usage.total_tokens) || prompt + completion;
	if (prompt <= 0 && completion <= 0 && total <= 0) return null;
	return { promptTokens: prompt, completionTokens: completion, totalTokens: total };
}

function extractServerError(json: unknown, fallback: string): string {
	const message = pick(json, 'error.message');
	if (typeof message === 'string' && message.trim()) return message.trim();
	const message2 = pick(json, 'message');
	if (typeof message2 === 'string' && message2.trim()) return message2.trim();
	return fallback;
}

function mapHttpStatus(status: number, serverMessage: string): string {
	const message = serverMessage ? `${t('messageSuffix')}${serverMessage}` : '';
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

/** 解析 Retry-After 响应头（秒数或 HTTP 日期）为毫秒；无法解析返回 undefined（导出供单元测试） */
export function parseRetryAfterHeader(value: string | null | undefined, now = Date.now()): number | undefined {
	const trimmed = value?.trim();
	if (!trimmed) return undefined;
	const seconds = Number(trimmed);
	if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
	const timestamp = Date.parse(trimmed);
	if (!Number.isNaN(timestamp)) return Math.max(0, timestamp - now);
	return undefined;
}

/** 大小写不敏感地读取请求响应头（requestUrl 返回的 headers 键大小写因服务商而异） */
function getHeader(headers: Record<string, string> | undefined, name: string): string | undefined {
	if (!headers) return undefined;
	const direct = headers[name];
	if (direct !== undefined) return direct;
	const lower = name.toLowerCase();
	for (const [key, headerValue] of Object.entries(headers)) {
		if (key.toLowerCase() === lower) return headerValue;
	}
	return undefined;
}

/**
 * 解析整体 JSON 响应并提取回复文本与用量（整体调用与流式回退路径共用）：
 * 响应体不可解析或内容为空时抛错；内容为空时优先展示服务商消息，便于定位原因。
 */
function parseCompletionResponse(text: string, status: number): LlmResult {
	const json = safeParseJson(text);
	if (json === null) {
		throw new LlmError(t('errLlmUnparseable', { status, body: truncate(text, 200) }));
	}
	const content = extractContent(json);
	if (!content) {
		const serverMessage = extractServerError(json, '');
		throw new LlmError(
			serverMessage ? t('errEmptyContentServer', { message: serverMessage }) : t('errEmptyContent'),
		);
	}
	return { content, usage: extractUsage(json) };
}

/** 发送请求并返回原始响应；网络层失败标记为可重试的传输层错误，用户取消原样上抛 */
async function sendRequest(
	params: ChatParams,
	body: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
	const url = `${normalizeBaseUrl(params.baseUrl)}/chat/completions`;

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
		return { status: response.status, text: response.text, headers: response.headers };
	} catch (error) {
		if (error instanceof CancelledError) throw error;
		throw new LlmError(`${t('errLlmNetwork')}${t('messageSuffix')}${describeError(error)}`, true, true);
	}
}

/**
 * 调用 OpenAI 兼容 /chat/completions，返回回复文本与 usage 用量；瞬态失败自动退避重试。
 * 服务商以 400 指出 temperature / 输出上限字段不受支持时，调整参数后重试（见 learnCompat）。
 */
export async function chatCompletion(
	params: ChatParams,
	messages: ChatMessage[],
	signal?: AbortSignal,
): Promise<LlmResult> {
	assertConfigured(params);
	const { status, text: rawText } = await withRetry(
		async () => {
			// 每次尝试重新构造请求体：上一次尝试可能已根据 400 报错记下兼容调整
			const body = buildChatBody(params, messages);
			const response = await sendRequest(params, body, signal);
			if (response.status < 200 || response.status >= 300) {
				const json = safeParseJson(response.text);
				const serverMessage = json === null ? '' : extractServerError(json, '');
				// 429 时尊重服务商的 Retry-After 建议（与指数退避取较大者）
				const retryAfterMs =
					response.status === 429
						? parseRetryAfterHeader(getHeader(response.headers, 'Retry-After'))
						: undefined;
				const compatAdjusted = response.status === 400 && learnCompat(params, body, serverMessage);
				throw new LlmError(
					mapHttpStatus(response.status, serverMessage),
					response.status === 429 || response.status >= 500 || compatAdjusted,
					false,
					retryAfterMs,
				);
			}
			return response;
		},
		{
			maxAttempts: LLM_MAX_ATTEMPTS,
			baseDelayMs: LLM_RETRY_BASE_DELAY_MS,
			shouldRetry: (error) => error instanceof LlmError && error.retryable,
			signal,
		},
	);

	return parseCompletionResponse(rawText, status);
}

interface SseEventParts {
	delta: string;
	usage: TokenUsage | null;
}

/** 解析单个 SSE 事件块：增量文本与 usage 用量（部分服务商随最终块附赠 usage） */
function parseSseEvent(event: string): SseEventParts {
	let delta = '';
	let usage: TokenUsage | null = null;
	for (const line of event.split(/\r?\n/)) {
		if (!line.startsWith('data:')) continue;
		const payload = line.slice(5).trim();
		if (!payload || payload === '[DONE]') continue;
		const json = safeParseJson(payload);
		const piece = pick(json, 'choices.0.delta.content');
		if (typeof piece === 'string') delta += piece;
		if (!usage) usage = extractUsage(json);
	}
	return { delta, usage };
}

/** 解析单个 SSE 事件块的增量文本（导出供单元测试） */
export function extractSseDelta(event: string): string {
	return parseSseEvent(event).delta;
}

/** 从单个 SSE 事件块中提取 usage 用量统计（导出供单元测试） */
export function extractSseUsage(event: string): TokenUsage | null {
	return parseSseEvent(event).usage;
}

/**
 * 流式调用 OpenAI 兼容 /chat/completions（SSE）。
 * - 首字节前遵守超时与重试；收到首个增量后中途失败不再重试（避免内容重复）
 * - 服务商不支持流式（返回 JSON）时自动回退为整体解析
 * - 传输层网络失败（CORS 拒绝、断网等）且未收到任何增量时，回退为 requestUrl 整体请求（仅失去流式预览）
 * - 请求附带 stream_options 以获取用量统计；服务商明确拒绝该参数时自动去除并重试
 */
export async function streamChatCompletion(
	params: ChatParams,
	messages: ChatMessage[],
	onDelta: (delta: string) => void,
	signal?: AbortSignal,
): Promise<LlmResult> {
	assertConfigured(params);
	const url = `${normalizeBaseUrl(params.baseUrl)}/chat/completions`;

	let received = false;
	let allowStreamOptions = true;
	try {
		return await withRetry(
			async () => {
				received = false;
				throwIfCancelled(signal);

				const body = buildChatBody(params, messages, {
					stream: true,
					includeStreamOptions: allowStreamOptions,
				});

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
					throw new LlmError(`${t('errLlmNetwork')}${t('messageSuffix')}${describeError(error)}`, true, true);
				}

				if (!response.ok) {
					const errorText = await response.text();
					const json = safeParseJson(errorText);
					const serverMessage = json === null ? '' : extractServerError(json, '');
					// 部分服务商不认识 stream_options：去掉该参数后重试
					const unsupportedStreamOptions = response.status === 400 && serverMessage.includes('stream_options');
					if (unsupportedStreamOptions) allowStreamOptions = false;
					// 服务商以 400 指出 temperature / 输出上限字段不受支持：记下兼容调整后重试（下次尝试重新构造请求体）
					const compatAdjusted = response.status === 400 && learnCompat(params, body, serverMessage);
					const retryAfterMs =
						response.status === 429 ? parseRetryAfterHeader(response.headers.get('Retry-After')) : undefined;
					throw new LlmError(
						mapHttpStatus(response.status, serverMessage),
						unsupportedStreamOptions ||
							compatAdjusted ||
							response.status === 429 ||
							response.status >= 500,
						false,
						retryAfterMs,
					);
				}

				const contentType = response.headers.get('content-type') ?? '';
				if (!contentType.includes('text/event-stream')) {
					// 服务商未启用流式：回退为整体 JSON 解析
					const result = parseCompletionResponse(await response.text(), response.status);
					received = true;
					onDelta(result.content);
					return result;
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
					return { content, usage: extractUsage(json) };
				}

				let full = '';
				let usage: TokenUsage | null = null;
				let buffer = '';
				const decoder = new TextDecoder();
				const handleEvent = (event: string): void => {
					const { delta, usage: eventUsage } = parseSseEvent(event);
					if (delta) {
						full += delta;
						received = true;
						onDelta(delta);
					}
					if (eventUsage) usage = eventUsage;
				};
				const eventPattern = /\r?\n\r?\n/g;

				// 流式空闲超时：超过 timeoutSeconds 无新数据视为连接停滞（同一设置项约束建连与空闲两个阶段）
				const idleMs = Math.max(1, params.timeoutSeconds) * 1000;
				let idleTimer: number | undefined;
				let idleReject: ((error: LlmError) => void) | undefined;
				const idlePromise = new Promise<never>((_, reject) => {
					idleReject = reject;
				});
				const resetIdle = (): void => {
					if (idleTimer !== undefined) window.clearTimeout(idleTimer);
					idleTimer = window.setTimeout(() => {
						idleTimer = undefined;
						idleReject?.(new LlmError(t('errStreamIdleTimeout', { seconds: params.timeoutSeconds }), true));
					}, idleMs);
				};
				const readLoop = async (): Promise<void> => {
					for (;;) {
						throwIfCancelled(signal);
						const { done, value } = await reader.read();
						resetIdle();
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
				};

				try {
					resetIdle();
					await Promise.race([readLoop(), idlePromise]);
				} catch (error) {
					if (idleTimer !== undefined) window.clearTimeout(idleTimer);
					void reader.cancel().catch(() => undefined);
					if (signal?.aborted) throw new CancelledError();
					if (error instanceof CancelledError) throw error;
					if (error instanceof LlmError) throw error;
					throw new LlmError(`${t('errLlmNetwork')}${t('messageSuffix')}${describeError(error)}`, !received, true);
				}
				if (idleTimer !== undefined) window.clearTimeout(idleTimer);

				if (!full.trim()) {
					throw new LlmError(t('errEmptyContent'));
				}
				return { content: full, usage };
			},
				{
					maxAttempts: LLM_MAX_ATTEMPTS,
					baseDelayMs: LLM_RETRY_BASE_DELAY_MS,
					// 已收到增量内容后不再重试，避免向用户重复输出
					shouldRetry: (error) => error instanceof LlmError && error.retryable && !received,
					signal,
				},
		);
	} catch (error) {
		// 原生 fetch 受 CORS 约束（Obsidian 渲染进程跨域请求），部分自建/中转端点会直接拒绝。
		// 尚未收到任何增量且为传输层网络错误时，回退为 requestUrl 整体请求（不受 CORS 限制），仅失去流式预览
		if (!(error instanceof LlmError) || !error.network || received) throw error;
		const result = await chatCompletion(params, messages, signal);
		if (result.content) onDelta(result.content);
		return result;
	}
}

/** 按是否提供增量回调选择流式或整体调用 */
export async function completeOrStream(
	params: ChatParams,
	messages: ChatMessage[],
	onDelta?: (delta: string) => void,
	signal?: AbortSignal,
): Promise<LlmResult> {
	return onDelta
		? streamChatCompletion(params, messages, onDelta, signal)
		: chatCompletion(params, messages, signal);
}

/** 设置页“测试 API 连接”按钮：发送一个极小请求验证配置，返回模型回复文本 */
export async function testConnection(params: ChatParams): Promise<string> {
	const result = await chatCompletion(params, [
		{ role: 'user', content: t('llmTestUser') },
	]);
	return result.content;
}

/** 解析 /models 响应为去重排序的模型 ID 列表（兼容 {data:[{id}]} 与裸数组两种结构；导出供单元测试） */
export function parseModelsResponse(json: unknown): string[] {
	const data = asArray(pick(json, 'data'));
	const items = data.length > 0 ? data : asArray(json);
	const ids: string[] = [];
	for (const item of items) {
		const id = typeof item === 'string' ? item : asString(asRecord(item)?.id);
		const trimmed = id.trim();
		if (trimmed) ids.push(trimmed);
	}
	return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

/** /models 只依赖地址与密钥：拉取列表的目的正是选择模型，模型留空时不应拦截 */
function assertModelsConfigured(params: ChatParams): void {
	if (!params.baseUrl.trim()) throw new LlmError(t('errNoBaseUrl'));
	if (!params.apiKey.trim()) throw new LlmError(t('errNoApiKey'));
}

/** 拉取服务商模型列表（GET /models，OpenAI 兼容）；失败或列表为空时抛错 */
export async function fetchModels(params: ChatParams, signal?: AbortSignal): Promise<string[]> {
	assertModelsConfigured(params);
	const url = `${normalizeBaseUrl(params.baseUrl)}/models`;
	try {
		throwIfCancelled(signal);
		const response = await withCancellation(
			withTimeout(
				requestUrl({
					url,
					method: 'GET',
					headers: { Authorization: `Bearer ${params.apiKey.trim()}` },
					throw: false,
				}),
				params.timeoutSeconds,
				t('errTimeout', { seconds: params.timeoutSeconds }),
			),
			signal,
		);
		if (response.status < 200 || response.status >= 300) {
			const json = safeParseJson(response.text);
			throw new LlmError(mapHttpStatus(response.status, json === null ? '' : extractServerError(json, '')));
		}
		const models = parseModelsResponse(safeParseJson(response.text));
		if (models.length === 0) throw new LlmError(t('errModelsEmpty'));
		return models;
	} catch (error) {
		if (error instanceof CancelledError || error instanceof LlmError) throw error;
		throw new LlmError(`${t('errLlmNetwork')}${t('messageSuffix')}${describeError(error)}`, true);
	}
}
