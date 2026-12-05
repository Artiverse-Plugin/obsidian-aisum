import { setIcon } from 'obsidian';
import { t } from '../i18n';

export type QueueItemStatus = 'pending' | 'running' | 'done' | 'failed';

export interface QueueItem {
	bvid: string;
	/** 元数据获取后补充的视频标题 */
	title?: string;
	status: QueueItemStatus;
	/** 失败原因（仅 failed） */
	message?: string;
	/** 保存成功后的笔记路径（done 项可点击打开） */
	notePath?: string;
}

/** 队列概览文案：「x/总数 已完成」，存在失败项时追加「失败 n」（导出供单元测试） */
export function queueSummaryText(done: number, failed: number, total: number): string {
	const summary = t('queueSummaryTemplate', { done, total });
	return failed > 0 ? `${summary} · ${t('queueFailedCount', { count: failed })}` : summary;
}

/** 批量队列面板：进度条 + 逐项状态 + 失败项重试入口（单条 / 聚合重试全部失败项） */
export class QueuePanelView {
	private readonly container: HTMLElement;
	private readonly onRetry: (bvid: string) => void;
	private readonly onRetryAll: () => void;
	private readonly onOpenNote: (path: string) => void;

	constructor(
		container: HTMLElement,
		onRetry: (bvid: string) => void,
		onRetryAll: () => void,
		onOpenNote: (path: string) => void,
	) {
		this.container = container;
		this.onRetry = onRetry;
		this.onRetryAll = onRetryAll;
		this.onOpenNote = onOpenNote;
	}

	render(items: readonly QueueItem[]): void {
		if (items.length === 0) {
			this.container.hide();
			return;
		}
		const container = this.container;
		container.empty();

		const done = items.filter((item) => item.status === 'done').length;
		const failedItems = items.filter((item) => item.status === 'failed');
		// 进度按「已处理」计：成功与失败都算走完队列
		const processed = done + failedItems.length;

		const head = container.createDiv({ cls: 'aisum-panel-head' });
		head.createEl('h3', { text: t('queueTitle') });
		head.createSpan({ cls: 'aisum-panel-meta', text: queueSummaryText(done, failedItems.length, items.length) });
		const progress = container.createDiv({
			cls: 'aisum-progress',
			attr: {
				role: 'progressbar',
				'aria-valuemin': '0',
				'aria-valuemax': String(items.length),
				'aria-valuenow': String(processed),
			},
		});
		progress.createSpan({ cls: 'aisum-progress-fill' }).style.width = `${Math.round((processed / items.length) * 100)}%`;

		const list = container.createDiv({ cls: 'aisum-queue-list' });
		for (const item of items) {
			const row = list.createDiv({ cls: 'aisum-queue-item' });
			const marker = row.createSpan({ cls: `aisum-queue-marker aisum-queue-marker-${item.status}` });
			if (item.status === 'done') setIcon(marker, 'check');
			else if (item.status === 'failed') setIcon(marker, 'x');
			// 标题超长时以省略号截断，完整内容放在 title 中悬停查看
			const title = item.title?.trim() || item.bvid;
			row.createSpan({ cls: 'aisum-queue-item-title', text: title, attr: { title } });
			if (item.status === 'failed') {
				// 失败项：真实按钮承载重试交互（a11y），完整错误信息放在 title
				const retry = row.createEl('button', {
					cls: 'aisum-queue-item-status aisum-queue-item-failed aisum-queue-item-retry',
					text: `${t('statusFailed')} · ${t('queueRetryHint')}`,
					attr: { type: 'button', title: item.message ?? '' },
				});
				retry.addEventListener('click', () => this.onRetry(item.bvid));
			} else if (item.status === 'done' && item.notePath) {
				// 已保存条目：点击打开对应笔记
				const open = row.createEl('button', {
					cls: 'aisum-queue-item-status aisum-queue-item-done aisum-queue-item-open',
					text: t('statusDone'),
					attr: { type: 'button', title: item.notePath },
				});
				open.addEventListener('click', () => this.onOpenNote(item.notePath ?? ''));
			} else {
				row.createSpan({
					cls: `aisum-queue-item-status aisum-queue-item-${item.status}`,
					text: t(item.status === 'pending' ? 'queuePending' : item.status === 'running' ? 'queueRunning' : 'statusDone'),
				});
			}
		}
		// 多于一个失败项时提供聚合重试入口（单个失败用行内按钮即可）
		if (failedItems.length > 1) {
			const retryAll = container.createEl('button', {
				cls: 'aisum-btn aisum-btn-secondary aisum-queue-retry-all',
				text: t('queueRetryAll', { count: failedItems.length }),
				attr: { type: 'button' },
			});
			retryAll.addEventListener('click', () => this.onRetryAll());
		}
		container.show();
	}
}

/**
 * 批量队列状态机：条目列表与状态流转，渲染委托给 QueuePanelView。
 * 从 SummaryView 抽出，使批量状态管理独立于页面编排（导出供视图使用）。
 */
export class BatchQueueState {
	private items: QueueItem[] = [];

	constructor(private panel: QueuePanelView) {}

	/** 页面重建 DOM 后重新绑定面板（保留队列条目，语言切换时批量进度不丢失） */
	bind(panel: QueuePanelView): void {
		this.panel = panel;
		this.render();
	}

	get list(): readonly QueueItem[] {
		return this.items;
	}

	/** 以候选列表初始化队列（批量解析完成后调用） */
	start(bvids: string[]): void {
		this.items = bvids.map((bvid) => ({ bvid, status: 'pending' as const }));
		this.render();
	}

	find(bvid: string): QueueItem | undefined {
		return this.items.find((item) => item.bvid === bvid);
	}

	/** 更新条目并刷新面板 */
	set(bvid: string, patch: Partial<Omit<QueueItem, 'bvid'>>): void {
		const item = this.find(bvid);
		if (!item) return;
		Object.assign(item, patch);
		this.render();
	}

	/** 当前全部失败项的 BV 号 */
	failedBvids(): string[] {
		return this.items.filter((item) => item.status === 'failed').map((item) => item.bvid);
	}

	/** 清空队列（新任务开始时调用） */
	reset(): void {
		this.items = [];
		this.render();
	}

	private render(): void {
		this.panel.render(this.items);
	}
}
