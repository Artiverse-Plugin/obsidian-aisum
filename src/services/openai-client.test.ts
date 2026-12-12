import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { requestUrl } from 'obsidian';
import {
	applyMaxTokens,
	buildChatBody,
	chatCompletion,
	compatAdjustmentForError,
	extractSseDelta,
	extractSseUsage,
	extractUsage,
	fetchModels,
	getConfigError,
	isReasoningModel,
	parseExtraBody,
	parseModelsResponse,
	parseRetryAfterHeader,
	resetCompatCache,
	resolveCompatMode,
	resolveCompatState,
	streamChatCompletion,
	toChatParams,
	validateExtraBody,
} from './openai-client';
import type { ChatMessage, ChatParams } from './openai-client';
import { DEFAULT_SETTINGS } from '../types';

// 流式回退测试需要可控的 requestUrl：替换为可编程 mock（其余测试不触网）
vi.mock('obsidian', () => ({ requestUrl: vi.fn() }));

const requestUrlMock = requestUrl as unknown as Mock;
/** 流式实现内部调用 window.fetch；测试环境（setup.ts）中 window 即 globalThis，直接替换其 fetch */
type FetchStub = (url: string | URL | Request, init?: { body?: string }) => Promise<Response>;
const originalFetch = window.fetch.bind(window);

function stubFetch(impl: FetchStub): void {
	(window as unknown as { fetch: unknown }).fetch = vi.fn(impl);
}

afterEach(() => {
	(window as unknown as { fetch: unknown }).fetch = originalFetch;
	// reset 而非 clear：清除 mockResolvedValue 实现，避免跨测试泄漏
	vi.resetAllMocks();
	// 兼容调整是会话内的记忆：每个测试从干净状态开始
	resetCompatCache();
});

function mockRequestUrl(status: number, text: string): void {
	requestUrlMock.mockResolvedValue({ status, text });
}

/** 构造正常结束的 SSE Response（Node 全局 Response/ReadableStream） */
function sseResponse(events: string[]): Response {
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const event of events) controller.enqueue(encoder.encode(event));
			controller.close();
		},
	});
	return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** 构造先发出一个事件、下次读取时中途出错的 SSE Response（pull 时机保证事件先送达） */
function failingStreamResponse(firstEvent: string): Response {
	const encoder = new TextEncoder();
	let sent = false;
	const stream = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (!sent) {
				sent = true;
				controller.enqueue(encoder.encode(firstEvent));
				return;
			}
			controller.error(new Error('stream aborted'));
		},
	});
	return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

describe('getConfigError', () => {
	const base: ChatParams = {
		baseUrl: 'https://api.example.com/v1',
		apiKey: 'k',
		model: 'm',
		temperature: 0,
		maxTokens: 0,
		timeoutSeconds: 30,
	};
	it('配置完整时返回 null', () => {
		expect(getConfigError(base)).toBeNull();
	});
	it('逐项报告缺失配置', () => {
		expect(getConfigError({ ...base, baseUrl: ' ' })).toContain('Base URL');
		expect(getConfigError({ ...base, apiKey: '' })).toContain('API Key');
		expect(getConfigError({ ...base, model: '' })).toContain('Model');
	});
});

describe('extractSseDelta', () => {
	it('解析 data 行的增量文本', () => {
		expect(extractSseDelta('data: {"choices":[{"delta":{"content":"你"}}]}')).toBe('你');
	});
	it('多行事件累计增量', () => {
		const event =
			'data: {"choices":[{"delta":{"content":"a"}}]}\ndata: {"choices":[{"delta":{"content":"b"}}]}';
		expect(extractSseDelta(event)).toBe('ab');
	});
	it('兼容 CRLF 并忽略 [DONE] 与非 data 行', () => {
		const event = 'data: {"choices":[{"delta":{"content":"x"}}]}\r\ndata: [DONE]\r\n: keep-alive';
		expect(extractSseDelta(event)).toBe('x');
	});
	it('非 JSON payload 返回空', () => {
		expect(extractSseDelta('data: not-json')).toBe('');
	});
});

describe('applyMaxTokens', () => {
	it('常规模型使用 max_tokens', () => {
		const body: Record<string, unknown> = {};
		applyMaxTokens(body, 4096, 'gpt-4o-mini');
		expect(body.max_tokens).toBe(4096);
		expect(body.max_completion_tokens).toBeUndefined();
	});
	it('o 系列与 gpt-5 系模型使用 max_completion_tokens', () => {
		for (const model of ['o1', 'o3-mini', 'O4-MINI', 'gpt-5', 'gpt-5-mini']) {
			const body: Record<string, unknown> = {};
			applyMaxTokens(body, 2048, model);
			expect(body.max_completion_tokens).toBe(2048);
			expect(body.max_tokens).toBeUndefined();
		}
	});
	it('maxTokens 非正数时不写入任何参数', () => {
		const body: Record<string, unknown> = {};
		applyMaxTokens(body, 0, 'gpt-4o-mini');
		expect(body.max_tokens).toBeUndefined();
		expect(body.max_completion_tokens).toBeUndefined();
	});
});

describe('buildChatBody / isReasoningModel', () => {
	const base: ChatParams = {
		baseUrl: 'https://api.example.com/v1',
		apiKey: 'k',
		model: 'gpt-4o-mini',
		temperature: 0.3,
		maxTokens: 4096,
		timeoutSeconds: 5,
	};
	const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
	it('常规模型携带 temperature 与 max_tokens', () => {
		const body = buildChatBody(base, messages);
		expect(body.temperature).toBe(0.3);
		expect(body.max_tokens).toBe(4096);
		expect(body.max_completion_tokens).toBeUndefined();
		expect(body.stream).toBeUndefined();
	});
	it('推理模型省略 temperature 且使用 max_completion_tokens', () => {
		for (const model of ['o1', 'o3-mini', 'gpt-5', 'gpt-5-mini']) {
			const body = buildChatBody({ ...base, model }, messages);
			expect(body.temperature).toBeUndefined();
			expect(body.max_completion_tokens).toBe(4096);
			expect(body.max_tokens).toBeUndefined();
		}
	});
	it('isReasoningModel 边界', () => {
		expect(isReasoningModel('o1')).toBe(true);
		expect(isReasoningModel(' o3-mini ')).toBe(true);
		expect(isReasoningModel('gpt-5-mini')).toBe(true);
		expect(isReasoningModel('gpt-4o-mini')).toBe(false);
		expect(isReasoningModel('openai/gpt-4.1')).toBe(false);
	});
	it('maxTokens ≤0 时不写入上限参数', () => {
		const body = buildChatBody({ ...base, maxTokens: 0 }, messages);
		expect(body.max_tokens).toBeUndefined();
		expect(body.max_completion_tokens).toBeUndefined();
	});
	it('流式选项按需写入', () => {
		expect(buildChatBody(base, messages, { stream: true }).stream).toBe(true);
		expect(buildChatBody(base, messages, { stream: true }).stream_options).toBeUndefined();
		expect(buildChatBody(base, messages, { stream: true, includeStreamOptions: true }).stream_options).toEqual({
			include_usage: true,
		});
	});
});

describe('自定义请求参数', () => {
	const base: ChatParams = {
		baseUrl: 'https://api.example.com/v1',
		apiKey: 'k',
		model: 'gpt-4o-mini',
		temperature: 0.3,
		maxTokens: 4096,
		timeoutSeconds: 5,
	};
	const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
	it('validateExtraBody：空白合法，非法 JSON / 非对象 / 含保留字段给出提示', () => {
		expect(validateExtraBody('')).toBeNull();
		expect(validateExtraBody('   ')).toBeNull();
		expect(validateExtraBody('{"thinking":{"type":"disabled"}}')).toBeNull();
		expect(validateExtraBody('{oops')).not.toBeNull();
		expect(validateExtraBody('[1,2]')).not.toBeNull();
		expect(validateExtraBody('{"stream":false}')).toContain('stream');
		expect(validateExtraBody('{"model":"x","temperature":1}')).toContain('model');
		expect(validateExtraBody('{"model":"x","temperature":1}')).toContain('temperature');
	});
	it('parseExtraBody：合法返回对象，空白或非法返回空对象', () => {
		expect(parseExtraBody('{"thinking":{"type":"disabled"},"top_p":0.9}')).toEqual({
			thinking: { type: 'disabled' },
			top_p: 0.9,
		});
		expect(parseExtraBody('')).toEqual({});
		expect(parseExtraBody(undefined)).toEqual({});
		expect(parseExtraBody('{oops')).toEqual({});
		expect(parseExtraBody('{"stream":true}')).toEqual({});
	});
	it('buildChatBody 合并自定义参数，且不改变客户端管理的字段', () => {
		const body = buildChatBody(
			{ ...base, extraBody: { thinking: { type: 'disabled' }, top_p: 0.9 } },
			messages,
		);
		expect(body.thinking).toEqual({ type: 'disabled' });
		expect(body.top_p).toBe(0.9);
		expect(body.model).toBe('gpt-4o-mini');
		expect(body.temperature).toBe(0.3);
		expect(body.max_tokens).toBe(4096);
	});
	it('未配置自定义参数时请求体不变', () => {
		expect(buildChatBody(base, messages)).toEqual(buildChatBody({ ...base, extraBody: {} }, messages));
	});
	it('toChatParams 从设置解析自定义参数；非法值降级为空对象', () => {
		const settings = { ...DEFAULT_SETTINGS, extraBody: '{"top_k":1}' };
		expect(toChatParams(settings).extraBody).toEqual({ top_k: 1 });
		expect(toChatParams({ ...settings, extraBody: 'not json' }).extraBody).toEqual({});
		expect(toChatParams({ ...settings, extraBody: '' }).extraBody).toEqual({});
	});
});

describe('extractUsage / extractSseUsage', () => {
	it('提取 usage 字段；total 缺失时按输入+输出求和', () => {
		expect(extractUsage({ usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })).toEqual({
			promptTokens: 10,
			completionTokens: 5,
			totalTokens: 15,
		});
		expect(extractUsage({ usage: { prompt_tokens: 10, completion_tokens: 5 } })).toEqual({
			promptTokens: 10,
			completionTokens: 5,
			totalTokens: 15,
		});
	});
	it('无 usage、空 usage 或结构异常时返回 null', () => {
		expect(extractUsage({})).toBeNull();
		expect(extractUsage({ usage: {} })).toBeNull();
		expect(extractUsage(null)).toBeNull();
	});
	it('从 SSE 事件中提取 usage', () => {
		expect(
			extractSseUsage(
				'data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}\n\ndata: [DONE]',
			),
		).toEqual({ promptTokens: 1, completionTokens: 2, totalTokens: 3 });
		expect(extractSseUsage('data: {"choices":[{"delta":{"content":"x"}}]}')).toBeNull();
	});
});

describe('streamChatCompletion', () => {
	const streamParams: ChatParams = {
		baseUrl: 'https://api.example.com/v1',
		apiKey: 'k',
		model: 'gpt-4o-mini',
		temperature: 0.3,
		maxTokens: 4096,
		timeoutSeconds: 5,
	};
	const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];

	it('fetch 传输层失败（如 CORS）时回退为 requestUrl 整体请求', async () => {
		stubFetch(async () => {
			throw new TypeError('Failed to fetch');
		});
		mockRequestUrl(
			200,
			JSON.stringify({
				choices: [{ message: { content: '回退成功' } }],
				usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
			}),
		);
		const deltas: string[] = [];
		const result = await streamChatCompletion(streamParams, messages, (delta) => deltas.push(delta));
		expect(result.content).toBe('回退成功');
		expect(result.usage?.totalTokens).toBe(5);
		expect(deltas).toEqual(['回退成功']);
	}, 15000);

	it('服务商拒绝 stream_options 时去除该参数重试，并从 SSE 最终块读取用量', async () => {
		const bodies: string[] = [];
		stubFetch(async (_url, init) => {
			bodies.push(init?.body ?? '');
			if (bodies.length === 1) {
				return new Response(JSON.stringify({ error: { message: 'Unknown field: stream_options' } }), {
					status: 400,
					headers: { 'content-type': 'application/json' },
				});
			}
			return sseResponse([
				'data: {"choices":[{"delta":{"content":"OK"}}]}\n\n',
				'data: {"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n',
				'data: [DONE]\n\n',
			]);
		});
		const result = await streamChatCompletion(streamParams, messages, () => undefined);
		expect(result.content).toBe('OK');
		expect(result.usage?.totalTokens).toBe(15);
		expect(bodies).toHaveLength(2);
		expect((JSON.parse(bodies[0] ?? '{}') as Record<string, unknown>).stream_options).toBeDefined();
		expect((JSON.parse(bodies[1] ?? '{}') as Record<string, unknown>).stream_options).toBeUndefined();
	}, 15000);

	it('HTTP 认证错误不触发回退', async () => {
		stubFetch(async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }));
		await expect(streamChatCompletion(streamParams, messages, () => undefined)).rejects.toThrow();
		expect(requestUrlMock).not.toHaveBeenCalled();
	});

	it('已收到增量后的中途失败不回退（避免内容重复）', async () => {
		stubFetch(async () => failingStreamResponse('data: {"choices":[{"delta":{"content":"部分"}}]}\n\n'));
		await expect(streamChatCompletion(streamParams, messages, () => undefined)).rejects.toThrow();
		expect(requestUrlMock).not.toHaveBeenCalled();
	});
});

describe('parseRetryAfterHeader', () => {
	const now = 1700000000000;
	it('秒数形式转换为毫秒', () => {
		expect(parseRetryAfterHeader('2', now)).toBe(2000);
		expect(parseRetryAfterHeader(' 0 ', now)).toBe(0);
	});
	it('HTTP 日期形式取与当前时间的差值，过期为 0', () => {
		expect(parseRetryAfterHeader(new Date(now + 5000).toUTCString(), now)).toBe(5000);
		expect(parseRetryAfterHeader(new Date(now - 5000).toUTCString(), now)).toBe(0);
	});
	it('无效值返回 undefined', () => {
		expect(parseRetryAfterHeader(null, now)).toBeUndefined();
		expect(parseRetryAfterHeader('abc', now)).toBeUndefined();
	});
});

describe('parseModelsResponse / fetchModels', () => {
	const modelsParams: ChatParams = {
		baseUrl: 'https://api.example.com/v1',
		apiKey: 'k',
		model: 'gpt-4o-mini',
		temperature: 0.3,
		maxTokens: 4096,
		timeoutSeconds: 5,
	};
	it('解析 OpenAI 标准结构并去重排序', () => {
		expect(
			parseModelsResponse({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }, { extra: 1 }] }),
		).toEqual(['a-model', 'b-model']);
	});
	it('兼容裸数组与字符串项', () => {
		expect(parseModelsResponse(['z', 'a', 'm'])).toEqual(['a', 'm', 'z']);
		expect(parseModelsResponse({ data: ['x', { id: 'y' }] })).toEqual(['x', 'y']);
	});
	it('空数据返回空数组', () => {
		expect(parseModelsResponse({})).toEqual([]);
		expect(parseModelsResponse(null)).toEqual([]);
	});
	it('fetchModels：HTTP 错误上抛且不重试', async () => {
		mockRequestUrl(401, JSON.stringify({ error: { message: 'bad key' } }));
		await expect(fetchModels(modelsParams)).rejects.toThrow();
		expect(requestUrlMock).toHaveBeenCalledTimes(1);
	});
	it('fetchModels：空列表抛出明确错误', async () => {
		mockRequestUrl(200, JSON.stringify({ data: [] }));
		await expect(fetchModels(modelsParams)).rejects.toThrow();
	});
	it('fetchModels：正常返回去重排序后的模型列表', async () => {
		mockRequestUrl(200, JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] }));
		await expect(fetchModels(modelsParams)).resolves.toEqual(['a', 'b']);
	});
	it('fetchModels：模型留空也能拉取（拉取列表的目的正是选择模型）', async () => {
		mockRequestUrl(200, JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] }));
		await expect(fetchModels({ ...modelsParams, model: ' ' })).resolves.toEqual(['a', 'b']);
		expect(requestUrlMock).toHaveBeenCalledTimes(1);
	});
	it('fetchModels：地址或密钥缺失时明确报错且不发请求', async () => {
		await expect(fetchModels({ ...modelsParams, apiKey: ' ' })).rejects.toThrow('API Key');
		await expect(fetchModels({ ...modelsParams, baseUrl: '' })).rejects.toThrow('Base URL');
		expect(requestUrlMock).not.toHaveBeenCalled();
	});
});

describe('模型兼容模式', () => {
	const params: ChatParams = {
		baseUrl: 'https://api.example.com/v1',
		apiKey: 'k',
		model: 'deepseek-reasoner',
		temperature: 0.3,
		maxTokens: 4096,
		timeoutSeconds: 5,
	};
	const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];

	it('resolveCompatMode：合法值原样返回，未知值返回 null', () => {
		expect(resolveCompatMode('auto')).toBe('auto');
		expect(resolveCompatMode('standard')).toBe('standard');
		expect(resolveCompatMode('reasoning')).toBe('reasoning');
		expect(resolveCompatMode('no-such')).toBeNull();
	});

	it('auto 按模型名判断；standard / reasoning 手动指定，覆盖模型名判断', () => {
		// 模型名不在 o 系 / gpt-5 的命名规律内：auto 按常规模型处理
		expect(resolveCompatState({ ...params, compatMode: 'auto' })).toEqual({
			omitTemperature: false,
			maxTokensField: 'max_tokens',
		});
		expect(resolveCompatState(params)).toMatchObject({ omitTemperature: false });
		expect(resolveCompatState({ ...params, compatMode: 'reasoning' })).toEqual({
			omitTemperature: true,
			maxTokensField: 'max_completion_tokens',
		});
		// 模型名符合推理模型命名，但档案指定为标准：按标准发送
		expect(resolveCompatState({ ...params, model: 'gpt-5-mini', compatMode: 'standard' })).toEqual({
			omitTemperature: false,
			maxTokensField: 'max_tokens',
		});
		expect(resolveCompatState({ ...params, model: 'o3-mini' })).toEqual({
			omitTemperature: true,
			maxTokensField: 'max_completion_tokens',
		});
	});

	it('buildChatBody 按兼容模式构造请求体；toChatParams 带上兼容模式', () => {
		const reasoning = buildChatBody({ ...params, compatMode: 'reasoning' }, messages);
		expect(reasoning).not.toHaveProperty('temperature');
		expect(reasoning).toHaveProperty('max_completion_tokens', 4096);
		const standard = buildChatBody({ ...params, model: 'gpt-5', compatMode: 'standard' }, messages);
		expect(standard).toHaveProperty('temperature', 0.3);
		expect(standard).toHaveProperty('max_tokens', 4096);
		expect(toChatParams({ ...DEFAULT_SETTINGS, compatMode: 'standard' }).compatMode).toBe('standard');
	});

	it('compatAdjustmentForError：只调整本次确实发送了的参数', () => {
		expect(compatAdjustmentForError({ temperature: 0.3, max_tokens: 10 }, "Unsupported value: 'temperature'")).toEqual({
			omitTemperature: true,
		});
		// 没发送 temperature 时，报错里提到它也不调整
		expect(compatAdjustmentForError({ max_tokens: 10 }, 'temperature is unsupported')).toBeNull();
		// 发送 max_tokens，服务商要求改用 max_completion_tokens
		expect(
			compatAdjustmentForError({ max_tokens: 10 }, "max_tokens is not supported with this model. Use 'max_completion_tokens' instead."),
		).toEqual({ maxTokensField: 'max_completion_tokens' });
		// 发送 max_completion_tokens，服务商不认识它
		expect(
			compatAdjustmentForError({ max_completion_tokens: 10 }, 'Unrecognized request argument supplied: max_completion_tokens'),
		).toEqual({ maxTokensField: 'max_tokens' });
		expect(compatAdjustmentForError({ temperature: 0.3, max_tokens: 10 }, 'messages: field required')).toBeNull();
	});
});

describe('chatCompletion 的 400 自动调整', () => {
	const params: ChatParams = {
		baseUrl: 'https://api.example.com/v1',
		apiKey: 'k',
		// 模型名不在推理模型的命名规律内：首次请求会带上 temperature 与 max_tokens
		model: 'deepseek-reasoner',
		temperature: 0.3,
		maxTokens: 4096,
		timeoutSeconds: 5,
	};
	const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
	/** 预设响应：text 缺省时按 OpenAI 错误结构 { error: { message } } 生成 */
	type StubResponse = { status: number; message?: string; text?: string };
	const ok: StubResponse = { status: 200, text: JSON.stringify({ choices: [{ message: { content: '成功' } }] }) };
	/** 记录每次请求体，并按顺序给出预设响应（预设用完后一律返回成功） */
	function respondWith(...responses: StubResponse[]): Record<string, unknown>[] {
		const bodies: Record<string, unknown>[] = [];
		requestUrlMock.mockImplementation(async (options: { body: string }) => {
			bodies.push(JSON.parse(options.body) as Record<string, unknown>);
			const next = responses[bodies.length - 1] ?? ok;
			return {
				status: next.status,
				text: next.text ?? JSON.stringify({ error: { message: next.message ?? '' } }),
			};
		});
		return bodies;
	}

	beforeEach(() => {
		// withRetry 的退避等待用计时器：用假计时器快进，避免每个用例真实等待数秒
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	/** 执行调用并快进重试之间的退避等待 */
	async function run(): Promise<string> {
		const pending = chatCompletion(params, messages);
		await vi.advanceTimersByTimeAsync(10_000);
		return (await pending).content;
	}

	it('服务商 400 指出 temperature 不受支持：去掉后重试成功，并在会话内记住', async () => {
		const bodies = respondWith(
			{ status: 400, message: "Unsupported value: 'temperature' does not support 0.3 with this model." },
			ok,
		);
		expect(await run()).toBe('成功');
		expect(bodies).toHaveLength(2);
		expect(bodies[0]).toHaveProperty('temperature', 0.3);
		expect(bodies[1]).not.toHaveProperty('temperature');
		// 同一「接口 + 模型」的下一次调用直接不带 temperature，不再先失败一次
		expect(await run()).toBe('成功');
		expect(bodies).toHaveLength(3);
		expect(bodies[2]).not.toHaveProperty('temperature');
	});

	it('学到的调整超过有效期后按基准模式重新探测（TTL 过期）', async () => {
		const bodies = respondWith(
			{ status: 400, message: "Unsupported value: 'temperature' does not support 0.3 with this model." },
			ok,
		);
		expect(await run()).toBe('成功');
		// 快进超过 TTL：学到的调整视为过期，下一次调用重新带上 temperature
		await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);
		expect(await run()).toBe('成功');
		expect(bodies).toHaveLength(3);
		expect(bodies[2]).toHaveProperty('temperature', 0.3);
	});

	it('max_tokens 不受支持：改用 max_completion_tokens 后重试', async () => {
		const bodies = respondWith({
			status: 400,
			message: "max_tokens is not supported with this model. Use 'max_completion_tokens' instead.",
		});
		await expect(run()).resolves.toBe('成功');
		expect(bodies[1]).not.toHaveProperty('max_tokens');
		expect(bodies[1]).toHaveProperty('max_completion_tokens', 4096);
	});

	it('max_completion_tokens 不被识别：改用 max_tokens 后重试', async () => {
		// 直接以推理模式发送 max_completion_tokens，服务商不认识该字段
		const reasoningParams = { ...params, compatMode: 'reasoning' as const };
		const bodies: Record<string, unknown>[] = [];
		requestUrlMock.mockImplementation(async (options: { body: string }) => {
			bodies.push(JSON.parse(options.body) as Record<string, unknown>);
			return bodies.length === 1
				? { status: 400, text: JSON.stringify({ error: { message: 'Unrecognized request argument supplied: max_completion_tokens' } }) }
				: ok;
		});
		const pending = chatCompletion(reasoningParams, messages);
		await vi.advanceTimersByTimeAsync(10_000);
		expect((await pending).content).toBe('成功');
		expect(bodies[1]).not.toHaveProperty('max_completion_tokens');
		expect(bodies[1]).toHaveProperty('max_tokens', 4096);
	});

	it('与已发送参数无关的 400 不重试，错误原样上抛', async () => {
		respondWith({ status: 400, message: 'messages: field required' });
		const pending = chatCompletion(params, messages);
		const assertion = expect(pending).rejects.toThrow('messages: field required');
		await vi.advanceTimersByTimeAsync(10_000);
		await assertion;
		expect(requestUrlMock).toHaveBeenCalledTimes(1);
	});
});
