import { describe, expect, it, vi } from 'vitest';
import { CancelledError } from '../utils/net';
import { BatchQueueState, resolveBatchBvids, runBatchQueue } from './queue';
import { resolveBvid } from './bilibili';

vi.mock('./bilibili', async (importOriginal) => ({
	...(await importOriginal<typeof import('./bilibili')>()),
	resolveBvid: vi.fn(),
}));

const resolveBvidMock = vi.mocked(resolveBvid);

describe('resolveBatchBvids', () => {
	it('并发展开候选并保持输入顺序去重', async () => {
		resolveBvidMock.mockImplementation(async (input: string) => `BV_${input}`);
		const bvids = await resolveBatchBvids('BV1abcDEFghi BV1xyzWVUTsr BV1abcDEFghi BV1qrsTUVwxy');
		expect(bvids).toEqual(['BV_BV1abcDEFghi', 'BV_BV1xyzWVUTsr', 'BV_BV1qrsTUVwxy']);
	});
	it('任一候选解析失败即整体失败', async () => {
		resolveBvidMock.mockImplementation(async (input: string) => {
			if (input === 'BV1badEFGHij') throw new Error('无法解析');
			return `BV_${input}`;
		});
		await expect(resolveBatchBvids('BV1abcDEFghi BV1badEFGHij BV1qrsTUVwxy')).rejects.toThrow('无法解析');
	});
	it('取消信号中止并上抛', async () => {
		const controller = new AbortController();
		resolveBvidMock.mockImplementation(async () => {
			controller.abort();
			return 'BV_x';
		});
		await expect(resolveBatchBvids('BV1abcDEFghi BV1xyzWVUTsr', controller.signal)).rejects.toThrow(CancelledError);
	});
	it('空输入返回空数组', async () => {
		await expect(resolveBatchBvids('   ')).resolves.toEqual([]);
	});
});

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

describe('BatchQueueState.restore（跨会话恢复）', () => {
	it('running 回退为 pending，其余状态原样保留', () => {
		const state = new BatchQueueState(() => undefined);
		state.restore([
			{ bvid: 'a', status: 'pending' },
			{ bvid: 'b', status: 'running' },
			{ bvid: 'c', status: 'done', notePath: 'AI总结/c.md' },
			{ bvid: 'd', status: 'failed', message: '失败原因' },
		]);
		expect(state.list.map((item) => item.status)).toEqual(['pending', 'pending', 'done', 'failed']);
		expect(state.list[2]?.notePath).toBe('AI总结/c.md');
		expect(state.list[3]?.message).toBe('失败原因');
	});

	it('非法条目（空 bvid / 未知状态）被丢弃', () => {
		const state = new BatchQueueState(() => undefined);
		state.restore([
			{ bvid: '', status: 'pending' },
			{ bvid: 'a', status: 'bogus' as never },
			{ bvid: 'b', status: 'pending' },
		]);
		expect(state.list.map((item) => item.bvid)).toEqual(['b']);
	});

	it('恢复后 failedBvids 可供重试入口使用', () => {
		const state = new BatchQueueState(() => undefined);
		state.restore([
			{ bvid: 'a', status: 'done' },
			{ bvid: 'b', status: 'failed', message: 'x' },
		]);
		expect(state.failedBvids()).toEqual(['b']);
	});
});
