import { t } from '../i18n';

export type QueueItemStatus = 'pending' | 'running' | 'done' | 'failed';

export interface QueueItem {
	bvid: string;
	/** 元数据获取后补充的视频标题 */
	title?: string;
	status: QueueItemStatus;
	/** 失败原因（仅 failed） */
	message?: string;
}

/** 批量队列面板：逐项状态与失败项重试入口（单条 / 聚合重试全部失败项） */
export class QueuePanelView {
	private readonly container: HTMLElement;
	private readonly onRetry: (bvid: string) => void;
	private readonly onRetryAll: (bvids: string[]) => void;

	constructor(
		container: HTMLElement,
		onRetry: (bvid: string) => void,
		onRetryAll: (bvids: string[]) => void,
	) {
		this.container = container;
		this.onRetry = onRetry;
		this.onRetryAll = onRetryAll;
	}

	render(items: QueueItem[]): void {
		if (items.length === 0) {
			this.container.hide();
			return;
		}
		const container = this.container;
		container.empty();
		container.createEl('h3', { text: t('queueTitle') });
		const list = container.createDiv({ cls: 'aisum-queue-list' });
		for (const item of items) {
			const row = list.createDiv({ cls: 'aisum-queue-item' });
			row.createSpan({ cls: 'aisum-queue-item-title', text: item.title?.trim() || item.bvid });
			const statusKey =
				item.status === 'pending'
					? 'queuePending'
					: item.status === 'running'
						? 'queueRunning'
						: item.status === 'done'
							? 'statusDone'
							: 'statusFailed';
			if (item.status === 'failed') {
				// 失败项：真实按钮承载重试交互（a11y），完整错误信息放在 title
				const retry = row.createEl('button', {
					cls: 'aisum-queue-item-status aisum-queue-item-failed aisum-queue-item-retry',
					text: `${t('statusFailed')} · ${t('queueRetryHint')}`,
					attr: { type: 'button', title: item.message ?? '' },
				});
				retry.addEventListener('click', () => this.onRetry(item.bvid));
			} else {
				row.createSpan({
					cls: `aisum-queue-item-status aisum-queue-item-${item.status}`,
					text: t(statusKey),
				});
			}
		}
		// 多于一个失败项时提供聚合重试入口（单个失败用行内按钮即可）
		const failedItems = items.filter((item) => item.status === 'failed');
		if (failedItems.length > 1) {
			const retryAll = container.createEl('button', {
				cls: 'aisum-btn aisum-btn-secondary aisum-queue-retry-all',
				text: t('queueRetryAll', { count: failedItems.length }),
				attr: { type: 'button' },
			});
			retryAll.addEventListener('click', () => this.onRetryAll(failedItems.map((item) => item.bvid)));
		}
		container.show();
	}
}
