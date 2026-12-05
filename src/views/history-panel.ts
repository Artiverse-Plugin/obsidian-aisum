import { t } from '../i18n';
import type { HistoryEntry } from '../services/history';
import { formatShortDateTime, truncate } from '../utils/text';

/** 最近总结面板（最新在最上）：标题 + 路径两行式条目，右侧为最后修改时间；条目点击交给回调处理 */
export class HistoryPanelView {
	private readonly container: HTMLElement;
	private readonly onOpen: (entry: HistoryEntry) => void;

	constructor(container: HTMLElement, onOpen: (entry: HistoryEntry) => void) {
		this.container = container;
		this.onOpen = onOpen;
	}

	render(entries: HistoryEntry[]): void {
		if (entries.length === 0) {
			this.container.hide();
			return;
		}
		const container = this.container;
		container.empty();
		const head = container.createDiv({ cls: 'aisum-panel-head' });
		head.createEl('h3', { text: t('historyTitle') });
		head.createSpan({ cls: 'aisum-panel-meta', text: t('historyCountTemplate', { count: entries.length }) });
		for (const entry of entries) {
			const item = container.createEl('button', {
				cls: 'aisum-history-item',
				attr: { type: 'button', title: entry.path },
			});
			const text = item.createDiv({ cls: 'aisum-history-item-text' });
			text.createSpan({ cls: 'aisum-history-item-title', text: truncate(entry.title, 40) });
			text.createSpan({ cls: 'aisum-history-item-hint', text: entry.path });
			item.createSpan({ cls: 'aisum-history-item-date', text: formatShortDateTime(new Date(entry.updated)) });
			item.addEventListener('click', () => this.onOpen(entry));
		}
		container.show();
	}
}
