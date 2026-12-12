import { t } from '../i18n';
import type { HistoryEntry } from '../services/history';
import { formatCount, formatShortDateTime, truncate } from '../utils/text';

/**
 * 最近总结面板（最新在最上）：标题 + 路径两行式条目，右侧为最后修改时间与 token 用量；
 * 顶部搜索框按标题 / BV 号 / 路径过滤，条目点击交给回调处理。
 * 结构（搜索框）在首次渲染时建立，列表区随搜索词与数据重绘——重建搜索框会丢失输入焦点。
 */
export class HistoryPanelView {
	private readonly container: HTMLElement;
	private readonly onOpen: (entry: HistoryEntry) => void;
	/** 全量条目（渲染时按搜索词过滤） */
	private entries: HistoryEntry[] = [];
	/** 搜索词（标题 / BV 号 子串匹配） */
	private query = '';
	/** 排序：false 按修改时间降序（默认），true 按 token 用量降序 */
	private sortByTokens = false;
	/** 面板骨架（标题 + 排序切换 + 搜索框 + 汇总行）；首次渲染时建立后不再重建 */
	private readonly listEl: HTMLElement;
	private readonly metaEl: HTMLElement;
	private readonly sortEl: HTMLElement;

	constructor(container: HTMLElement, onOpen: (entry: HistoryEntry) => void) {
		this.container = container;
		this.onOpen = onOpen;
		const head = container.createDiv({ cls: 'aisum-panel-head' });
		head.createEl('h3', { text: t('historyTitle') });
		this.sortEl = head.createEl('button', {
			cls: 'aisum-history-sort',
			text: t('historySortTime'),
			attr: { type: 'button', title: t('historySortTokens') },
		});
		this.sortEl.addEventListener('click', () => {
			this.sortByTokens = !this.sortByTokens;
			this.sortEl.setText(this.sortByTokens ? t('historySortTokens') : t('historySortTime'));
			this.drawList();
		});
		const search = head.createEl('input', {
			cls: 'aisum-history-search',
			attr: { type: 'text', placeholder: t('historySearchPlaceholder'), 'aria-label': t('historySearchPlaceholder') },
		});
		search.addEventListener('input', () => {
			this.query = search.value.trim().toLowerCase();
			this.drawList();
		});
		this.metaEl = head.createSpan({ cls: 'aisum-panel-meta' });
		this.listEl = container.createDiv({ cls: 'aisum-history-list' });
	}

	render(entries: HistoryEntry[]): void {
		this.entries = entries;
		this.drawList();
	}

	/** 按当前搜索词过滤条目并重绘列表区与汇总行 */
	private drawList(): void {
		const shown = this.query
			? this.entries.filter(
					(entry) =>
						entry.title.toLowerCase().includes(this.query) || entry.bvid.toLowerCase().includes(this.query),
				)
			: this.entries;
		// 排序：按用量时用量未返回的条目沉底，其余按用量降序；默认按修改时间降序
		const sorted = [...shown].sort((a, b) => {
			if (this.sortByTokens) {
				const aTokens = a.tokensTotal ?? -1;
				const bTokens = b.tokensTotal ?? -1;
				return bTokens - aTokens;
			}
			return b.updated - a.updated;
		});
		const list = this.listEl;
		list.empty();
		if (sorted.length === 0) {
			this.metaEl.setText(t('historyNoMatch'));
			this.container.show();
			return;
		}
		// 用量汇总：服务商未返回用量的条目按 0 计，仅作参考
		const withUsage = sorted.filter((entry) => entry.tokensTotal !== null);
		if (withUsage.length > 0) {
			const total = withUsage.reduce((sum, entry) => sum + (entry.tokensTotal ?? 0), 0);
			this.metaEl.setText(t('historyTokensTemplate', { total: formatCount(total) }));
		} else {
			this.metaEl.setText(t('historyCountTemplate', { count: sorted.length }));
		}
		for (const entry of sorted) {
			const item = list.createEl('button', {
				cls: 'aisum-history-item',
				attr: { type: 'button', title: entry.path },
			});
			const text = item.createDiv({ cls: 'aisum-history-item-text' });
			text.createSpan({ cls: 'aisum-history-item-title', text: truncate(entry.title, 40) });
			text.createSpan({ cls: 'aisum-history-item-hint', text: entry.path });
			const side = item.createSpan({ cls: 'aisum-history-item-side' });
			side.createSpan({ cls: 'aisum-history-item-date', text: formatShortDateTime(new Date(entry.updated)) });
			if (entry.tokensTotal !== null) {
				side.createSpan({ cls: 'aisum-history-item-tokens', text: formatCount(entry.tokensTotal) });
			}
			item.addEventListener('click', () => this.onOpen(entry));
		}
		this.container.show();
	}
}
