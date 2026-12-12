import { describe, expect, it } from 'vitest';
import { queueSummaryText } from './queue-panel';
import { BatchQueueState } from '../services/queue';

describe('queueSummaryText', () => {
	it('无失败项时只显示完成数，有失败项时追加失败数', () => {
		expect(queueSummaryText(2, 0, 5)).toBe('2/5 已完成');
		expect(queueSummaryText(2, 1, 5)).toBe('2/5 已完成 · 失败 1');
	});
});

describe('BatchQueueState', () => {
	it('start 初始化为待处理；set 更新条目并通知；failedBvids 汇总失败项', () => {
		const changes: unknown[][] = [];
		const queue = new BatchQueueState((items) => void changes.push([...items]));
		expect(queue.list).toEqual([]);
		queue.start(['BV1abcDEFghi', 'BV1xyzWVUTsr']);
		expect(queue.list.map((item) => item.status)).toEqual(['pending', 'pending']);
		queue.set('BV1abcDEFghi', { status: 'failed', message: '网络错误' });
		queue.set('BV1xyzWVUTsr', { status: 'done', title: '标题' });
		expect(queue.find('BV1abcDEFghi')).toMatchObject({ status: 'failed', message: '网络错误' });
		expect(queue.failedBvids()).toEqual(['BV1abcDEFghi']);
		// 未知 BV 号的更新被忽略，不新增条目也不通知
		const before = changes.length;
		queue.set('BV1unknown00', { status: 'done' });
		expect(queue.list).toHaveLength(2);
		expect(changes).toHaveLength(before);
		// 每次变化都把最新条目交给回调（页面重建 DOM 后语言切换时批量进度不丢失）
		expect(changes.at(-1)).toEqual([
			{ bvid: 'BV1abcDEFghi', status: 'failed', message: '网络错误' },
			{ bvid: 'BV1xyzWVUTsr', status: 'done', title: '标题' },
		]);
		queue.reset();
		expect(queue.list).toEqual([]);
	});
});
