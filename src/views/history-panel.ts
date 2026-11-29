import { t } from '../i18n';
import type { HistoryEntry } from '../services/history';
import { truncate } from '../utils/text';

/** 会话历史面板（最新在最上）；条目点击交给回调处理。数据来自 vault 派生，跨会话可用 */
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
		container.createEl('h3', { text: t('historyTitle') });
		for (const entry of entries) {
			const item = container.createEl('button', { cls: 'aisum-history-item', attr: { type: 'button' } });
			item.createSpan({ cls: 'aisum-history-item-title', text: truncate(entry.title, 40) });
			item.createSpan({ cls: 'aisum-history-item-hint', text: entry.path });
			item.addEventListener('click', () => this.onOpen(entry));
		}
		container.show();
	}
}
