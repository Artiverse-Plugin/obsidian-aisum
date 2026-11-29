import { describe, expect, it } from 'vitest';
import { addUsage, splitTranscript } from './llm';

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

describe('addUsage', () => {
	it('累加两段用量', () => {
		expect(
			addUsage(
				{ promptTokens: 10, completionTokens: 5, totalTokens: 15 },
				{ promptTokens: 1, completionTokens: 2, totalTokens: 3 },
			),
		).toEqual({ promptTokens: 11, completionTokens: 7, totalTokens: 18 });
	});
	it('任一缺失时取另一段', () => {
		const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };
		expect(addUsage(usage, null)).toEqual(usage);
		expect(addUsage(null, usage)).toEqual(usage);
		expect(addUsage(null, null)).toBeNull();
	});
});
