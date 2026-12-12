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
	/** 按 UP 主分组：true 时同作者的条目聚合到一组（组内仍按当前排序） */
	private groupByAuthor = false;
	/** 面板骨架（标题 + 排序切换 + 搜索框 + 汇总行）；首次渲染时建立后不再重建 */
	private readonly listEl: HTMLElement;
	private readonly metaEl: HTMLElement;
	private readonly sortEl: HTMLElement;
	private readonly groupEl: HTMLElement;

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
		// 按 UP 主分组：同作者条目聚合（作者取 frontmatter，缺失归「未知作者」组）
		this.groupEl = head.createEl('button', {
			cls: 'aisum-history-group',
			text: t('historyGroupAuthor'),
			attr: { type: 'button', title: t('historyGroupAuthorTip') },
		});
		this.groupEl.addEventListener('click', () => {
			this.groupByAuthor = !this.groupByAuthor;
			this.groupEl.toggleClass('aisum-history-group-active', this.groupByAuthor);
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
		const sortEntries = (list: HistoryEntry[]): HistoryEntry[] =>
			[...list].sort((a, b) => {
				if (this.sortByTokens) {
					const aTokens = a.tokensTotal ?? -1;
					const bTokens = b.tokensTotal ?? -1;
					return bTokens - aTokens;
				}
				return b.updated - a.updated;
			});
		const list = this.listEl;
		list.empty();
		if (shown.length === 0) {
			this.metaEl.setText(t('historyNoMatch'));
			this.container.show();
			return;
		}
		// 用量汇总：服务商未返回用量的条目按 0 计，仅作参考
		const withUsage = shown.filter((entry) => entry.tokensTotal !== null);
		if (withUsage.length > 0) {
			const total = withUsage.reduce((sum, entry) => sum + (entry.tokensTotal ?? 0), 0);
			this.metaEl.setText(t('historyTokensTemplate', { total: formatCount(total) }));
		} else {
			this.metaEl.setText(t('historyCountTemplate', { count: shown.length }));
		}
		if (this.groupByAuthor) {
			// 按作者分组：组内沿用当前排序；作者缺失归「未知作者」组；组按组内最新条目排序
			const groups = new Map<string, HistoryEntry[]>();
			for (const entry of shown) {
				const key = entry.author.trim() || t('historyUnknownAuthor');
				const group = groups.get(key);
				if (group) group.push(entry);
				else groups.set(key, [entry]);
			}
			const ordered = [...groups.entries()].sort(
				([, a], [, b]) => Math.max(...a.map((entry) => entry.updated)) - Math.max(...b.map((entry) => entry.updated)),
			);
			for (const [author, entries] of ordered) {
				const group = list.createDiv({ cls: 'aisum-history-group' });
				const head = group.createDiv({ cls: 'aisum-history-group-head' });
				head.createSpan({ cls: 'aisum-history-group-name', text: author });
				head.createSpan({ cls: 'aisum-history-group-count', text: t('historyGroupCountTemplate', { count: entries.length }) });
				for (const entry of sortEntries(entries)) this.drawEntry(group, entry);
			}
		} else {
			for (const entry of sortEntries(shown)) this.drawEntry(list, entry);
		}
		this.container.show();
	}

	/** 绘制单条历史条目（标题 + 路径 + 日期 + 用量） */
	private drawEntry(container: HTMLElement, entry: HistoryEntry): void {
		const item = container.createEl('button', {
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
}
