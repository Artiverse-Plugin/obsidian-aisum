import { describe, expect, it } from 'vitest';
import { splitTranscript } from './llm';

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
