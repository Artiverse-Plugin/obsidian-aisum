import { t } from '../i18n';
import { truncate } from '../utils/text';

export interface HistoryEntry {
	title: string;
	bvid: string;
	/** 已保存笔记的 vault 路径；未保存时缺失 */
	path?: string;
}

/** 会话历史面板（最新在最上）；条目点击交给回调处理 */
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
		for (const entry of [...entries].reverse()) {
			const item = container.createEl('button', { cls: 'aisum-history-item', attr: { type: 'button' } });
			item.createSpan({ cls: 'aisum-history-item-title', text: truncate(entry.title, 40) });
			item.createSpan({ cls: 'aisum-history-item-hint', text: entry.path ?? t('historyRerun') });
			item.addEventListener('click', () => this.onOpen(entry));
		}
		container.show();
	}
}
