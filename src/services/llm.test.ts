import { describe, expect, it } from 'vitest';
import { addUsage, classifyChunkError, runChunkPool, splitTranscript } from './llm';
import { LlmError } from './openai-client';
import { CancelledError } from '../utils/net';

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

describe('classifyChunkError', () => {
	it('取消与认证/配置类错误判为 fatal，瞬态错误判为 retry', () => {
		expect(classifyChunkError(new CancelledError())).toBe('fatal');
		expect(classifyChunkError(new LlmError('认证失败', false))).toBe('fatal');
		expect(classifyChunkError(new LlmError('网络错误', true, true))).toBe('retry');
		expect(classifyChunkError(new LlmError('限流', true))).toBe('retry');
		expect(classifyChunkError(new Error('其他错误'))).toBe('retry');
	});
});

describe('runChunkPool', () => {
	it('受限并发完成全部索引并保持进度计数', async () => {
		const executed: number[] = [];
		const progress: number[] = [];
		const failed = await runChunkPool({
			indexes: [0, 1, 2, 3],
			concurrency: 2,
			run: async (index) => {
				await new Promise((resolve) => window.setTimeout(resolve, index === 0 ? 25 : 1));
				executed.push(index);
			},
			onProgress: (completed) => progress.push(completed),
		});
		expect([...executed].sort()).toEqual([0, 1, 2, 3]);
		expect(failed.size).toBe(0);
		expect(progress).toEqual([1, 2, 3, 4]);
	});
	it('瞬态失败记录并补试一轮，补试成功后失败集清空', async () => {
		const attempts = new Map<number, number>();
		const failed = await runChunkPool({
			indexes: [0, 1],
			concurrency: 2,
			run: async (index) => {
				const count = (attempts.get(index) ?? 0) + 1;
				attempts.set(index, count);
				if (index === 1 && count === 1) throw new LlmError('限流', true);
			},
		});
		expect(failed.size).toBe(0);
		expect(attempts.get(1)).toBe(2);
	});
	it('fatal 错误立即上抛', async () => {
		await expect(
			runChunkPool({
				indexes: [0, 1],
				concurrency: 2,
				run: async (index) => {
					if (index === 0) throw new LlmError('认证失败', false);
				},
			}),
		).rejects.toThrow('认证失败');
	});
	it('取消信号中止并上抛', async () => {
		const controller = new AbortController();
		await expect(
			runChunkPool({
				indexes: [0, 1],
				concurrency: 1,
				signal: controller.signal,
				run: async () => {
					controller.abort();
				},
			}),
		).rejects.toThrow(CancelledError);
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
