import { ItemView, MarkdownRenderer, Notice, setIcon, TFile, type WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type AiSummaryPlugin from '../main';
import {
	BilibiliError,
	fetchBilibiliResource,
	fetchSubtitleContent,
	fetchSubtitleTracks,
	pickSubtitleTrack,
} from '../services/bilibili';
import { getConfigError, summarizeVideo, toChatParams } from '../services/llm';
import { saveSummaryToFile } from '../services/markdown';
import { askExistingSummary } from '../ui/ConfirmModal';
import { VIEW_TYPE_AI_SUMMARY } from '../types';
import type {
	SubtitleResult,
	SummaryResult,
	SummaryStage,
	SubtitleTrack,
	VideoMeta,
	VideoPage,
} from '../types';
import { CancelledError } from '../utils/net';
import { describeError, formatDuration, formatUnixDate, linkifyTimestamps, truncate } from '../utils/text';

/** 各阶段状态文案（每次调用读取，保证语言切换后生效） */
function statusLabel(stage: Exclude<SummaryStage, 'idle'>): string {
	switch (stage) {
		case 'parse':
			return t('statusParse');
		case 'metadata':
			return t('statusMetadata');
		case 'subtitle':
			return t('statusSubtitle');
		case 'summarize':
			return t('statusSummarize');
		case 'save':
			return t('statusSave');
		case 'success':
			return t('statusDone');
		case 'cancelled':
			return t('statusCancelled');
		case 'error':
			return t('statusFailed');
	}
}

/** “AI 总结”独立页面视图 */
export class SummaryView extends ItemView {
	private readonly plugin: AiSummaryPlugin;
	private running = false;
	private lastResult: SummaryResult | null = null;
	/** 当前任务取消控制器；运行中点击“取消总结”时触发 */
	private abortController: AbortController | null = null;
	/** 最近一次获取的字幕轨道列表，供页面内切换 */
	private tracks: SubtitleTrack[] = [];
	/** 最近一次获取的分P列表与当前分P（按 cid 标识） */
	private pages: VideoPage[] = [];
	private activePageCid: number | null = null;

	private inputEl!: HTMLInputElement;
	private runButtonEl!: HTMLButtonElement;
	private saveButtonEl!: HTMLButtonElement;
	private statusEl!: HTMLElement;
	private errorEl!: HTMLElement;
	private metaEl!: HTMLElement;
	private previewEl!: HTMLElement;

	constructor(leaf: WorkspaceLeaf, plugin: AiSummaryPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_AI_SUMMARY;
	}

	getDisplayText(): string {
		return t('viewTitle');
	}

	getIcon(): string {
		return 'sparkles';
	}

	async onOpen(): Promise<void> {
		this.render();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	private render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass('aisum-root');

		const wrap = root.createDiv({ cls: 'aisum-wrap' });

		// 页头：iOS 应用图标式圆角方块 + 大标题 + 副标题
		const hero = wrap.createDiv({ cls: 'aisum-hero' });
		const heroIcon = hero.createDiv({ cls: 'aisum-hero-icon' });
		setIcon(heroIcon, 'sparkles');
		const heroText = hero.createDiv({ cls: 'aisum-hero-text' });
		heroText.createEl('h2', { text: t('viewTitle'), cls: 'aisum-hero-title' });
		heroText.createDiv({ cls: 'aisum-hint', text: t('viewHint') });

		// 输入卡片
		const card = wrap.createDiv({ cls: 'aisum-card aisum-card-input' });
		const inputRow = card.createDiv({ cls: 'aisum-input-row' });
		this.inputEl = inputRow.createEl('input', {
			type: 'text',
			cls: 'aisum-input',
			placeholder: 'https://www.bilibili.com/video/BV…',
		});
		this.inputEl.spellcheck = false;
		this.registerDomEvent(this.inputEl, 'keydown', (evt: KeyboardEvent) => {
			if (evt.key === 'Enter' && !this.running) {
				void this.run();
			}
		});

		const buttonRow = card.createDiv({ cls: 'aisum-button-row' });
		this.runButtonEl = buttonRow.createEl('button', {
			text: t('btnStart'),
			cls: 'aisum-btn aisum-btn-primary mod-cta',
		});
		this.registerDomEvent(this.runButtonEl, 'click', () => {
			// 运行中主按钮变为“取消总结”
			if (this.running) {
				this.abortController?.abort();
				return;
			}
			void this.run();
		});
		this.saveButtonEl = buttonRow.createEl('button', {
			text: t('btnSave'),
			cls: 'aisum-btn aisum-btn-secondary',
		});
		this.saveButtonEl.disabled = true;
		this.registerDomEvent(this.saveButtonEl, 'click', () => {
			if (this.lastResult && !this.running) void this.save();
		});

		this.statusEl = wrap.createDiv({ cls: 'aisum-status aisum-status-idle' });
		this.setStatus('idle');
		this.errorEl = wrap.createDiv({ cls: 'aisum-error' });
		this.errorEl.hide();
		this.metaEl = wrap.createDiv({ cls: 'aisum-card aisum-meta' });
		this.metaEl.hide();

		wrap.createDiv({ cls: 'aisum-preview-label', text: t('previewLabel') });
		this.previewEl = wrap.createDiv({ cls: 'aisum-card aisum-preview' });
		this.previewEl.hide();
	}

	private setStatus(stage: SummaryStage, detail?: string): void {
		const base = stage === 'idle' ? t('statusIdle') : statusLabel(stage);
		const text = stage !== 'idle' && detail ? `${base} ${detail}` : base;
		this.statusEl.className = `aisum-status aisum-status-${stage}`;
		this.statusEl.empty();
		this.statusEl.createSpan({ cls: 'aisum-status-dot' });
		this.statusEl.createSpan({ text });
	}

	private showError(message: string): void {
		this.errorEl.setText(message);
		this.errorEl.show();
	}

	private clearError(): void {
		this.errorEl.setText('');
		this.errorEl.hide();
	}

	private setBusy(busy: boolean): void {
		this.running = busy;
		// 运行中主按钮可点击（作为取消按钮），输入框锁定
		this.runButtonEl.disabled = false;
		this.runButtonEl.setText(busy ? t('btnCancelTask') : t('btnStart'));
		this.runButtonEl.toggleClass('aisum-btn-cancel', busy);
		this.inputEl.disabled = busy;
	}

	private renderMeta(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		tracks: SubtitleTrack[],
		pages: VideoPage[],
		activePageCid: number | null,
	): void {
		const container = this.metaEl;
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
		addRow(t('metaDuration'), formatDuration(meta.duration));
		addRow(t('metaPublish'), formatUnixDate(meta.publishDate) || t('unknownDate'));
		addRow(t('metaBvid'), meta.bvid);
		addRow(
			t('metaSubtitle'),
			subtitle.trackDoc
				? t('subtitleInfoTemplate', { doc: subtitle.trackDoc, count: subtitle.lineCount })
				: t('subtitleInfoPlainTemplate', { count: subtitle.lineCount }),
		);
		addRow(t('metaLink'), meta.url, meta.url);
		container.show();

		// 分P切换（多P视频）与字幕轨道切换（多轨道）
		this.renderChips(container, pages, t('pageLabel'), (page) => page.cid === activePageCid, (page) => `P${page.page} ${truncate(page.title, 16)}`, (page) => void this.switchPage(page));
		this.renderChips(
			container,
			tracks,
			t('trackLabel'),
			(track) => track.lan === subtitle.trackLan,
			(track) => (track.isAi ? `${track.lanDoc} ${t('chipAiSuffix')}` : `${track.lanDoc} ${t('chipCcSuffix')}`),
			(track) => void this.switchTrack(track),
		);
	}

	/** 通用 chip 行：仅在多于一项时展示（iOS 分段控件风格） */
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
			});
			chip.addEventListener('click', () => onClick(item));
		}
	}

	private async renderPreview(): Promise<void> {
		if (!this.lastResult) return;
		this.previewEl.empty();
		const markdown = `# ${this.lastResult.meta.title}\n\n${this.lastResult.summary}`;
		await MarkdownRenderer.render(this.app, markdown, this.previewEl, '', this);
		this.previewEl.show();
	}

	/** 主流程：解析输入 → 元数据 → 字幕 → AI 总结 →（自动）保存 */
	private async run(): Promise<void> {
		const input = this.inputEl.value.trim();
		if (!input) {
			this.showError(t('errEmptyInput'));
			this.setStatus('error', t('errEmptyInputStatus'));
			return;
		}
		const settings = this.plugin.settings;
		const configProblem = getConfigError(toChatParams(settings));
		if (configProblem) {
			this.showError(`${t('errConfigPrefix')}${configProblem}`);
			this.setStatus('error');
			return;
		}

		const controller = new AbortController();
		this.abortController = controller;
		this.setBusy(true);
		this.lastResult = null;
		this.clearError();
		this.metaEl.hide();
		this.metaEl.empty();
		this.previewEl.hide();
		this.previewEl.empty();
		this.saveButtonEl.disabled = true;
		const notes: string[] = [];

		try {
			const { resource, subtitle, tracks } = await fetchBilibiliResource(
				input,
				settings.bilibiliCookie,
				settings.subtitleLangPrefs,
				(stage) => this.setStatus(stage),
				controller.signal,
			);
			this.tracks = tracks;
			this.pages = resource.pages;
			this.activePageCid = resource.cid;
			this.renderMeta(resource.meta, subtitle, tracks, resource.pages, resource.cid);
			await this.summarizeAndFinish(resource.meta, subtitle, notes, controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
		}
	}

	/** 切换分P：重新获取该分P的字幕轨道并重新总结 */
	private async switchPage(page: VideoPage): Promise<void> {
		if (this.running || !this.lastResult) return;
		if (page.cid === this.activePageCid) return;
		const meta = this.lastResult.meta;
		const settings = this.plugin.settings;
		const notes: string[] = [];
		const controller = new AbortController();
		this.abortController = controller;
		this.setBusy(true);
		this.clearError();
		this.saveButtonEl.disabled = true;

		try {
			this.setStatus('subtitle');
			const tracks = await fetchSubtitleTracks(meta.bvid, page.cid, settings.bilibiliCookie, controller.signal);
			if (tracks.length === 0) {
				throw new BilibiliError(t('errPageNoSubtitle'));
			}
			const picked = pickSubtitleTrack(tracks, settings.subtitleLangPrefs);
			if (!picked) {
				throw new BilibiliError(t('errTrackPick'));
			}
			this.tracks = tracks;
			this.activePageCid = page.cid;
			const subtitle = await fetchSubtitleContent(picked, controller.signal);
			this.renderMeta(meta, subtitle, tracks, this.pages, this.activePageCid);
			await this.summarizeAndFinish(meta, subtitle, notes, controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
			this.saveButtonEl.disabled = !this.lastResult;
		}
	}

	/** 切换字幕轨道：复用已获取的元数据，重新下载字幕并重新总结 */
	private async switchTrack(track: SubtitleTrack): Promise<void> {
		if (this.running || !this.lastResult) return;
		if (track.lan === this.lastResult.subtitle.trackLan) return;
		const meta = this.lastResult.meta;
		const notes: string[] = [];
		const controller = new AbortController();
		this.abortController = controller;
		this.setBusy(true);
		this.clearError();
		this.saveButtonEl.disabled = true;

		try {
			this.setStatus('subtitle');
			const subtitle = await fetchSubtitleContent(track, controller.signal);
			this.renderMeta(meta, subtitle, this.tracks, this.pages, this.activePageCid);
			await this.summarizeAndFinish(meta, subtitle, notes, controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
			this.saveButtonEl.disabled = !this.lastResult;
		}
	}

	/** 总结阶段共用流程：生成 → 时间戳链接化 → 预览 → 状态 →（自动）保存 */
	private async summarizeAndFinish(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		notes: string[],
		signal?: AbortSignal,
	): Promise<void> {
		const settings = this.plugin.settings;
		const outcome = await summarizeVideo(settings, meta, subtitle.text, (progress) => {
			this.setStatus(
				'summarize',
				progress.total > 1
					? t('statusSegmentTemplate', { current: progress.current, total: progress.total })
					: undefined,
			);
		}, signal);
		if (outcome.chunked) {
			notes.push(t('chunkedNote', { count: outcome.chunkCount }));
		}

		this.lastResult = {
			meta,
			subtitle,
			summary: linkifyTimestamps(outcome.summary, meta.url, meta.duration),
			notes,
		};
		await this.renderPreview();
		this.saveButtonEl.disabled = false;
		this.setStatus('success', t('statusDoneFull'));

		if (settings.autoSave) {
			await this.save();
		}
	}

	/** 统一处理 run/switchPage/switchTrack 的失败：取消视为中性状态，其余展示错误 */
	private handleTaskError(error: unknown): void {
		if (error instanceof CancelledError) {
			this.setStatus('cancelled');
			return;
		}
		this.showError(describeError(error));
		this.setStatus('error');
	}

	/** 保存当前总结到 Vault（检测已有总结并按设置的冲突策略处理） */
	private async save(): Promise<void> {
		if (!this.lastResult) return;
		this.saveButtonEl.disabled = true;
		try {
			this.setStatus('save');
			const settings = this.plugin.settings;
			const outcome = await saveSummaryToFile(this.app, settings, this.lastResult, {
				resolveExistingSummary: (latestPath, count) => askExistingSummary(this.app, latestPath, count),
			});
			if (!outcome) {
				this.setStatus('success', t('statusCancelledSave'));
				new Notice(t('noticeSaveCancelled'));
				return;
			}
			this.setStatus('success', t('statusSavedTemplate', { path: outcome.path }));
			new Notice(t('noticeSavedTemplate', { path: outcome.path }));
			const file = this.app.vault.getAbstractFileByPath(outcome.path);
			if (file instanceof TFile) {
				await this.app.workspace.getLeaf('tab').openFile(file);
			}
		} catch (error) {
			this.showError(`${t('errSavePrefix')}${describeError(error)}`);
			this.setStatus('error');
		} finally {
			this.saveButtonEl.disabled = false;
		}
	}

	/** 外部入口（协议链接 / 命令）调用：预填输入并立即开始总结 */
	runWithInput(input: string): void {
		const trimmed = input.trim();
		if (!trimmed) return;
		this.inputEl.value = trimmed;
		if (!this.running) void this.run();
	}
}
