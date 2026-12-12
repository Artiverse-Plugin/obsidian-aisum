import { describe, expect, it, vi } from 'vitest';
import { CancelledError } from './net';
import { runPool } from './concurrency';

describe('runPool', () => {
	it('并发执行全部条目，完成数回调递增', async () => {
		const executed: number[] = [];
		const progress: number[] = [];
		await runPool(
			[1, 2, 3, 4],
			async (item) => {
				executed.push(item);
			},
			2,
			{ onProgress: (completed) => progress.push(completed) },
		);
		expect(executed.sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
		expect(progress).toEqual([1, 2, 3, 4]);
	});

	it('并发度钳制：不超过条目数、不低于 1', async () => {
		const running: number[] = [];
		let peak = 0;
		await runPool(
			[1, 2],
			async (item) => {
				running.push(item);
				peak = Math.max(peak, running.length);
				await new Promise((resolve) => window.setTimeout(resolve, 10));
				running.pop();
			},
			10,
		);
		expect(peak).toBe(2);
	});

	it('onItemError 返回 collected：失败条目记入集合，其余继续', async () => {
		const collected: number[] = [];
		await runPool(
			[1, 2, 3],
			async (item) => {
				if (item === 2) throw new Error('boom');
			},
			1,
			{
				onItemError: (error, item) => {
					expect(error).toBeInstanceOf(Error);
					collected.push(item);
					return 'collected';
				},
			},
		);
		expect(collected).toEqual([2]);
	});

	it('onItemError 返回 fatal：上抛并中止整池', async () => {
		await expect(
			runPool(
				[1, 2, 3],
				async (item) => {
					if (item === 2) throw new Error('fatal boom');
				},
				1,
				{
					onItemError: (error) => {
						expect(error).toBeInstanceOf(Error);
						return 'fatal';
					},
				},
			),
		).rejects.toThrow('fatal boom');
	});

	it('未提供 onItemError：任何失败上抛（全或无语义）', async () => {
		await expect(
			runPool([1, 2], async () => {
				throw new Error('boom');
			}, 1),
		).rejects.toThrow('boom');
	});

	it('取消：抛出 CancelledError', async () => {
		const controller = new AbortController();
		await expect(
			runPool(
				[1, 2, 3],
				async () => {
					controller.abort();
				},
				1,
				{ signal: controller.signal },
			),
		).rejects.toBeInstanceOf(CancelledError);
	});

	it('空条目列表：直接完成', async () => {
		const task = vi.fn();
		await runPool([], task, 3);
		expect(task).not.toHaveBeenCalled();
	});
});
