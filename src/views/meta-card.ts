import { t } from '../i18n';
import type { SubtitleResult, SubtitleTrack, VideoMeta, VideoPage } from '../types';
import { formatDuration, formatUnixDate, truncate } from '../utils/text';

export interface MetaCardCallbacks {
	onPageSelect: (page: VideoPage) => void;
	onTrackSelect: (track: SubtitleTrack) => void;
}

/** 视频元数据卡片：信息行 + 分P / 字幕轨道切换条（多于一项时展示，iOS 分段控件风格） */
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
	): void {
		const container = this.container;
		container.empty();
		container.createEl('h3', { text: meta.title });
		const grid = container.createDiv({ cls: 'aisum-meta-grid' });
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
		addRow(t('metaAuthor'), meta.author);
		// 手动转写模式下部分字段缺失，按条件渲染
		if (meta.duration > 0) addRow(t('metaDuration'), formatDuration(meta.duration));
		if (meta.publishDate > 0) {
			addRow(t('metaPublish'), formatUnixDate(meta.publishDate) || t('unknownDate'));
		}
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
			(track) => track.lan === subtitle.trackLan,
			(track) => (track.isAi ? `${track.lanDoc} ${t('chipAiSuffix')}` : `${track.lanDoc} ${t('chipCcSuffix')}`),
			this.callbacks.onTrackSelect,
		);
	}

	/** 通用 chip 行：仅在多于一项时展示 */
	private renderChips<T>(
		container: HTMLElement,
		items: T[],
		label: string,
		isActive: (item: T) => boolean,
		chipText: (item: T) => string,
		onClick: (item: T) => void,
	): void {
		if (items.length <= 1) return;
		const row = container.createDiv({ cls: 'aisum-track-row' });
		row.createSpan({ cls: 'aisum-track-label', text: label });
		for (const item of items) {
			const chip = row.createEl('button', {
				cls: 'aisum-track-chip' + (isActive(item) ? ' aisum-track-chip-active' : ''),
				text: chipText(item),
				attr: { type: 'button' },
			});
			chip.addEventListener('click', () => onClick(item));
		}
	}
}
