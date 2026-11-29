import { describe, expect, it } from 'vitest';
import { extractSseDelta, getConfigError, splitTranscript } from './llm';
import type { ChatParams } from './llm';

describe('splitTranscript', () => {
	it('不超限的文本为单块', () => {
		expect(splitTranscript('a\nb\nc', 100)).toEqual(['a\nb\nc']);
	});
	it('超限时按行边界切块', () => {
		expect(splitTranscript('aaa\nbbb\nccc\nddd', 8)).toEqual(['aaa\nbbb', 'ccc\nddd']);
	});
	it('单行超过限制时独立成块，不中断行内容', () => {
		const chunks = splitTranscript('aaaaaaaaaa\nb', 5);
		expect(chunks).toEqual(['aaaaaaaaaa', 'b']);
	});
});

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
