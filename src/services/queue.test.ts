import { describe, expect, it } from 'vitest';
import { CancelledError } from '../utils/net';
import { runBatchQueue } from './queue';

describe('runBatchQueue', () => {
	it('顺序执行全部任务并返回成功数', async () => {
		const executed: string[] = [];
		const result = await runBatchQueue(
			['a', 'b', 'c'],
			async (bvid, index) => {
				executed.push(`${index}:${bvid}`);
			},
		);
		expect(executed).toEqual(['1:a', '2:b', '3:c']);
		expect(result).toEqual({ ok: 3, total: 3, failures: [] });
	});
	it('单条失败不中断队列，失败项带原因', async () => {
		const result = await runBatchQueue(
			['a', 'b', 'c'],
			async (bvid) => {
				if (bvid === 'b') throw new Error('boom');
			},
		);
		expect(result.ok).toBe(2);
		expect(result.total).toBe(3);
		expect(result.failures).toEqual([{ bvid: 'b', message: 'boom' }]);
	});
	it('取消立即中止并上抛 CancelledError', async () => {
		const controller = new AbortController();
		const executed: string[] = [];
		await expect(
			runBatchQueue(
				['a', 'b', 'c'],
				async (bvid) => {
					executed.push(bvid);
					if (bvid === 'a') controller.abort();
				},
				controller.signal,
			),
		).rejects.toThrow(CancelledError);
		expect(executed).toEqual(['a']);
	});
	it('空队列为零成功零失败', async () => {
		const result = await runBatchQueue([], async () => undefined);
		expect(result).toEqual({ ok: 0, total: 0, failures: [] });
	});
	it('并发 2 时全部任务仍被处理且互不重复', async () => {
		const executed: string[] = [];
		const result = await runBatchQueue(
			['a', 'b', 'c', 'd'],
			async (bvid) => {
				// 首任务耗时更长，验证后续任务确实并发推进
				await new Promise((resolve) => window.setTimeout(resolve, bvid === 'a' ? 25 : 1));
				executed.push(bvid);
			},
			undefined,
			2,
		);
		expect([...executed].sort()).toEqual(['a', 'b', 'c', 'd']);
		expect(result.ok).toBe(4);
		expect(result.failures).toEqual([]);
	});
	it('并发下失败收集完整', async () => {
		const result = await runBatchQueue(
			['a', 'b', 'c'],
			async (bvid) => {
				if (bvid !== 'a') throw new Error('boom');
			},
			undefined,
			3,
		);
		expect(result.ok).toBe(1);
		expect(result.failures.map((failure) => failure.bvid).sort()).toEqual(['b', 'c']);
	});
});
