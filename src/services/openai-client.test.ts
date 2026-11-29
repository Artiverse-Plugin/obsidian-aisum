import { describe, expect, it } from 'vitest';
import { applyMaxTokens, extractSseDelta, getConfigError } from './openai-client';
import type { ChatParams } from './openai-client';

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
