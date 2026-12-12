import { t } from '../i18n';
import type { SubtitleResult, SubtitleTrack, VideoMeta, VideoPage } from '../types';
import { formatDuration, formatUnixDate, truncate } from '../utils/text';

export interface MetaCardCallbacks {
	onPageSelect: (page: VideoPage) => void;
	onTrackSelect: (track: SubtitleTrack) => void;
	/** 合并模式：点击轨道 chip 切换参与/排除（多选；按点击顺序合并） */
	onTrackToggle?: (lan: string) => void;
}

export interface MetaCardOptions {
	/** 是否显示封面缩略图（远程图片；总结页「显示视频封面」设置） */
	showCover: boolean;
	/** 字幕轨道合并模式：轨道 chip 变为多选切换（单轨道模式保持点击切换） */
	mergeMode: boolean;
	/** 合并模式下参与合并的轨道（lan 列表，chip 高亮） */
	selectedLans?: string[];
}

/** 视频元数据卡片：封面 + 标题 + 概要行 + 信息行，末尾为分P / 字幕轨道切换条（多于一项时展示） */
export class MetaCardView {
	private readonly container: HTMLElement;
	private readonly callbacks: MetaCardCallbacks;

	constructor(container: HTMLElement, callbacks: MetaCardCallbacks) {
		this.container = container;
		this.callbacks = callbacks;
	}

	render(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		tracks: SubtitleTrack[],
		pages: VideoPage[],
		activePageCid: number | null,
		options: MetaCardOptions = { showCover: true, mergeMode: false },
	): void {
		const container = this.container;
		container.empty();
		const head = container.createDiv({ cls: 'aisum-meta-head' });
		const cover = meta.cover.trim();
		if (cover && options.showCover) {
			// 封面来自 Bilibili 图片 CDN：no-referrer 规避防盗链；加载失败（离线 / 受限网络）时移除占位避免破图
			const image = head.createEl('img', {
				cls: 'aisum-meta-cover',
				attr: { src: cover, alt: t('coverAlt'), loading: 'lazy', referrerpolicy: 'no-referrer' },
			});
			image.addEventListener('error', () => image.remove(), { once: true });
		}
		const body = head.createDiv({ cls: 'aisum-meta-body' });

		// 标题：有视频链接时可直接跳转到视频页
		if (meta.url) {
			body.createEl('a', {
				cls: 'aisum-meta-title external-link',
				text: meta.title,
				attr: { href: meta.url, target: '_blank', rel: 'noopener noreferrer' },
			});
		} else {
			body.createEl('h3', { cls: 'aisum-meta-title', text: meta.title });
		}

		// 概要行：作者 · 时长 · 发布（手动转写模式下部分字段缺失，按条件拼接）
		const overview = [meta.author];
		if (meta.duration > 0) overview.push(formatDuration(meta.duration));
		if (meta.publishDate > 0) overview.push(formatUnixDate(meta.publishDate) || t('unknownDate'));
		body.createDiv({ cls: 'aisum-meta-overview', text: overview.join(' · ') });

		const grid = body.createDiv({ cls: 'aisum-meta-grid' });
		const addRow = (label: string, value: string, href?: string): void => {
			const row = grid.createDiv({ cls: 'aisum-meta-row' });
			row.createSpan({ cls: 'aisum-meta-label', text: label });
			if (href) {
				row.createEl('a', {
					cls: 'aisum-meta-value external-link',
					text: value,
					attr: { href, target: '_blank', rel: 'noopener noreferrer' },
				});
			} else {
				row.createSpan({ cls: 'aisum-meta-value', text: value });
			}
		};
		if (meta.bvid) addRow(t('metaBvid'), meta.bvid);
		addRow(
			t('metaSubtitle'),
			subtitle.trackDoc
				? t('subtitleInfoTemplate', { doc: subtitle.trackDoc, count: subtitle.lineCount })
				: t('subtitleInfoPlainTemplate', { count: subtitle.lineCount }),
		);
		if (meta.url) addRow(t('metaLink'), meta.url, meta.url);
		container.show();

		this.renderChips(
			container,
			pages,
			t('pageLabel'),
			(page) => page.cid === activePageCid,
			(page) => `P${page.page} ${truncate(page.title, 16)}`,
			this.callbacks.onPageSelect,
		);
		this.renderChips(
			container,
			tracks,
			t('trackLabel'),
			// 合并模式（trackLan 形如 "zh-CN+en"）：参与合并的轨道高亮；单轨道时精确匹配
			(track) => subtitle.trackLan.split('+').includes(track.lan),
			(track) => (track.isAi ? `${track.lanDoc} ${t('chipAiSuffix')}` : `${track.lanDoc} ${t('chipCcSuffix')}`),
			(track) => this.callbacks.onTrackSelect(track),
			options.mergeMode
				? (track) => options.selectedLans?.includes(track.lan) ?? false
				: undefined,
			options.mergeMode
				? (track) => this.callbacks.onTrackToggle?.(track.lan)
				: undefined,
		);
	}

	/** 通用 chip 行：仅在多于一项时展示；mergeActive / mergeClick 为合并模式的多选覆盖 */
	private renderChips<T>(
		container: HTMLElement,
		items: T[],
		label: string,
		isActive: (item: T) => boolean,
		chipText: (item: T) => string,
		onClick: (item: T) => void,
		mergeActive?: (item: T) => boolean,
		mergeClick?: (item: T) => void,
	): void {
		if (items.length <= 1) return;
		const row = container.createDiv({ cls: 'aisum-track-row' });
		row.createSpan({ cls: 'aisum-track-label', text: label });
		for (const item of items) {
			const active = mergeActive ? mergeActive(item) : isActive(item);
			const chip = row.createEl('button', {
				cls: 'aisum-track-chip' + (active ? ' aisum-track-chip-active' : ''),
				text: chipText(item),
				attr: { type: 'button' },
			});
			chip.addEventListener('click', () => (mergeClick ? mergeClick(item) : onClick(item)));
		}
	}
}
