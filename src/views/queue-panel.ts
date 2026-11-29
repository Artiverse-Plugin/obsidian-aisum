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

/** 批量队列面板：逐项状态与失败项重试入口 */
export class QueuePanelView {
	private readonly container: HTMLElement;
	private readonly onRetry: (bvid: string) => void;

	constructor(container: HTMLElement, onRetry: (bvid: string) => void) {
		this.container = container;
		this.onRetry = onRetry;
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
			const status = row.createSpan({
				cls: `aisum-queue-item-status aisum-queue-item-${item.status}`,
				text: t(statusKey),
			});
			if (item.status === 'failed') {
				status.addClass('aisum-queue-item-retry');
				if (item.message) status.setAttr('title', item.message);
				status.addEventListener('click', () => this.onRetry(item.bvid));
			}
		}
		container.show();
	}
}
