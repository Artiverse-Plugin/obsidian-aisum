import { describe, expect, it } from 'vitest';
import { extractSseDelta, getConfigError } from './openai-client';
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
