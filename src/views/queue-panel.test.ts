import { describe, expect, it } from 'vitest';
import { BatchQueueState, queueSummaryText } from './queue-panel';
import type { QueuePanelView } from './queue-panel';

describe('queueSummaryText', () => {
	it('无失败项时只显示完成数，有失败项时追加失败数', () => {
		expect(queueSummaryText(2, 0, 5)).toBe('2/5 已完成');
		expect(queueSummaryText(2, 1, 5)).toBe('2/5 已完成 · 失败 1');
	});
});

describe('BatchQueueState', () => {
	const panel: Pick<QueuePanelView, 'render'> = { render: () => undefined };

	it('start 初始化为待处理；set 更新条目；failedBvids 汇总失败项', () => {
		const queue = new BatchQueueState(panel as QueuePanelView);
		expect(queue.list).toEqual([]);
		queue.start(['BV1abcDEFghi', 'BV1xyzWVUTsr']);
		expect(queue.list.map((item) => item.status)).toEqual(['pending', 'pending']);
		queue.set('BV1abcDEFghi', { status: 'failed', message: '网络错误' });
		queue.set('BV1xyzWVUTsr', { status: 'done', title: '标题' });
		expect(queue.find('BV1abcDEFghi')).toMatchObject({ status: 'failed', message: '网络错误' });
		expect(queue.failedBvids()).toEqual(['BV1abcDEFghi']);
		// 未知 BV 号的更新被忽略，不新增条目
		queue.set('BV1unknown00', { status: 'done' });
		expect(queue.list).toHaveLength(2);
	});

	it('bind 重新绑定面板后保留队列条目（页面重建 DOM 时批量进度不丢失）', () => {
		const first: unknown[] = [];
		const second: unknown[] = [];
		const queue = new BatchQueueState({ render: (items) => void first.push(items) } as QueuePanelView);
		queue.start(['BV1abcDEFghi']);
		queue.set('BV1abcDEFghi', { status: 'done', notePath: 'a/b.md' });
		queue.bind({ render: (items) => void second.push(items) } as QueuePanelView);
		expect(second).toHaveLength(1);
		expect(queue.list).toEqual([{ bvid: 'BV1abcDEFghi', status: 'done', notePath: 'a/b.md' }]);
		queue.reset();
		expect(queue.list).toEqual([]);
	});
});
