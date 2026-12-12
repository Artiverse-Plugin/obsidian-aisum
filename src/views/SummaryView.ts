import { ItemView, MarkdownRenderer, Notice, TFile, type WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type AiSummaryPlugin from '../main';
import { buildAnkiCsv, parseAnkiCards, resolveAnkiSections } from '../services/anki';
import { extractSummaryRegion, saveAnkiCsv } from '../services/markdown';
import { getRecentSummaries } from '../services/history';
import type { HistoryEntry } from '../services/history';
import { askExistingSummary } from '../ui/ConfirmModal';
import { DEFAULT_SETTINGS, VIEW_TYPE_AI_SUMMARY } from '../types';
import type { SubtitleResult, SummaryResult, SummaryStage, SubtitleTrack, VideoMeta, VideoPage } from '../types';
import { composeSummaryMarkdown, formatError } from '../utils/text';
import { recordError } from '../utils/diagnostics';
import { HistoryPanelView } from './history-panel';
import { MetaCardView } from './meta-card';
import { QueuePanelView } from './queue-panel';
import { QuickSettingsView } from './quick-settings';
import { SummaryRunner } from './summary-runner';
import type { SummaryRunnerEvents, SummaryRunnerHost } from './summary-runner';
import { SummaryDom } from './summary-dom';
import type { ResultToolState, SummaryMode } from './summary-dom';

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

/** 元信息卡片的条目标识：用于判断卡片当前展示的是否就是这个结果 */
function metaCardKey(meta: VideoMeta, subtitle: SubtitleResult): string {
	return `${meta.bvid}\n${meta.title}\n${meta.url}\n${subtitle.trackLan}`;
}

/** 流式预览的刷新间隔（毫秒）：避免每个增量都触发 DOM 更新 */
const STREAM_RENDER_INTERVAL_MS = 200;

/** 历史面板刷新的防抖间隔（毫秒）：合并保存、语言切换等连续触发的全库扫描 */
const HISTORY_REFRESH_DEBOUNCE_MS = 300;

/**
 * “AI 总结”独立页面视图：只负责页面结构、事件绑定与状态呈现。
 * 流程编排（取字幕 → 总结 → 保存、批量、分P / 轨道切换、重试）在 SummaryRunner——它不依赖 DOM，
 * 需要界面的交互经宿主回调注入；本类把页面输入交给编排层，并把编排层的事件渲染到 DOM。
 */
export class SummaryView extends ItemView {
	private readonly plugin: AiSummaryPlugin;
	private runner!: SummaryRunner;
	/** 「编辑字幕」转入手动模式时的来源视频元数据；用户重新编辑转写文本后清空 */
	private manualSourceMeta: VideoMeta | null = null;
	/** 输入模式：视频链接 / 手动转写 */
	private manualMode = false;
	/** 语言切换 / 设置变更注销句柄（视图关闭时注销） */
	private unregisterLocaleChange?: () => void;
	private unregisterSettingsChange?: () => void;
	/** 队列被外部修改（Sync 等）的注销句柄 */
	private unregisterQueueExternalChange?: () => void;
	/** 当前展示的错误信息（页面重建后恢复展示） */
	private shownError: string | null = null;
	/** 流式预览状态：进行中标志、缓冲与节流计时 */
	private streaming = false;
	private streamBuffer = '';
	private lastStreamRenderAt = 0;
	/** 元信息卡片当前展示的条目标识：结果展示时若卡片已被其他条目替换（并发批量），按结果重绘 */
	private renderedCardKey = '';
	/** 预览渲染的串行化与「最新一次」标识：并发批量中多个条目几乎同时完成时，只渲染最新结果且两次渲染不交错 */
	private previewSeq = 0;
	private previewRender: Promise<void> = Promise.resolve();
	/** 各工具按钮自身的进行中状态（复制 / 手动保存 / 导出期间临时禁用对应按钮） */
	private copying = false;
	private saving = false;
	private exporting = false;
	/** 快捷设置面板是否展开（页面重建后恢复） */
	private quickSettingsExpanded = false;
	/** 已应用到页面的外观设置：仅在取值变化时重绘对应区域 */
	private appliedAccent = 'blue';
	private appliedShowCover = true;
	private appliedShowHistory = true;

	private dom!: SummaryDom;
	private metaCard!: MetaCardView;
	private historyPanel!: HistoryPanelView;
	private queuePanel: QueuePanelView | null = null;
	private quickSettings!: QuickSettingsView;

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
		// 同一视图实例可能被再次打开：编排层只建一次，进行中的任务与已有结果得以延续
		this.runner ??= new SummaryRunner(this.createHost(), this.createEvents());
		this.render();
		this.scheduleHistoryRefresh();
		// 语言切换后重建静态文案并恢复结果展示；视图关闭时注销监听
		this.unregisterLocaleChange = this.plugin.onLocaleChange(() => this.refreshLocale());
		// 外观类设置（强调色 / 封面 / 历史面板）修改后即时生效，无需重开页面
		this.unregisterSettingsChange = this.plugin.onSettingsChange(() => this.refreshAppearance());
		// 队列被 Sync 等外部修改：空闲时同步编排层队列状态（不重建编排层，展示结果得以延续）
		this.unregisterQueueExternalChange = this.plugin.onQueueExternalChange(() => {
			if (!this.runner.busy) this.runner.syncPersistedQueue(this.plugin.persistedQueue);
		});
	}

	async onClose(): Promise<void> {
		// 关闭页面即终止进行中的总结：避免编排层继续消耗 API 额度、
		// 并向已脱离容器的 DOM 树派发事件（取消会触发 cancelled 终态）
		this.runner.cancel();
		this.unregisterLocaleChange?.();
		this.unregisterSettingsChange?.();
		this.unregisterQueueExternalChange?.();
		if (this.historyRefreshTimer !== null) {
			window.clearTimeout(this.historyRefreshTimer);
			this.historyRefreshTimer = null;
		}
		this.contentEl.empty();
		this.queuePanel = null;
	}

	/** 编排层需要的外部能力：设置读取与四项界面交互 */
	private createHost(): SummaryRunnerHost {
		return {
			app: this.app,
			settings: () => this.plugin.settings,
			// 跨会话队列：data.json 持久化的条目在编排层构造时恢复
			persistedQueue: this.plugin.persistedQueue,
			onQueuePersist: (items) => this.plugin.persistQueue(items),
			askExistingSummary: async (latestPath, count, newSummary, allowApplyAll) => {
				// 更新前预览：读取旧笔记正文区域的当前总结（无区域标记时为 null，弹窗提示整篇覆盖）
				let oldSummary: string | null = null;
				const file = this.app.vault.getAbstractFileByPath(latestPath);
				if (file instanceof TFile) {
					try {
						oldSummary = extractSummaryRegion(await this.app.vault.cachedRead(file));
					} catch {
						// 读取失败不阻断询问：预览退化为无标记提示
					}
				}
				return askExistingSummary(this.app, latestPath, count, newSummary, {
					allowApplyAll,
					accent: this.plugin.settings.accentColor,
					oldSummary,
				});
			},
			notify: (message, timeout) => {
				if (timeout === undefined) new Notice(message);
				else new Notice(message, timeout);
			},
			copyToClipboard: async (text) => navigator.clipboard.writeText(text),
			openNote: async (path) => this.openSavedNote(path),
		};
	}

	/** 编排层的事件 → 页面更新 */
	private createEvents(): SummaryRunnerEvents {
		return {
			onStage: (stage, detail) => this.setStatus(stage, detail),
			onBusy: (busy) => this.setBusy(busy),
			onError: (message) => (message === null ? this.clearError() : this.showError(message)),
			onReset: () => {
				// 新任务开始：隐藏上一轮的元数据与预览
				this.renderedCardKey = '';
				this.dom.metaEl.hide();
				this.dom.metaEl.empty();
				this.dom.hideResult();
				this.syncResultTools();
			},
			onMeta: (context, subtitle) =>
				this.renderMeta(
					context.meta,
					subtitle,
					context.tracks,
					context.pages,
					context.activePageCid,
					{ mergeMode: context.mergeMode, selectedLans: context.selectedTracks ?? undefined },
				),
			onResult: (result) => this.handleResult(result),
			onStreamStart: () => {
				this.streaming = true;
				this.streamBuffer = '';
				// 重置节流计时，让首个增量立即上屏
				this.lastStreamRenderAt = 0;
				this.dom.showStreaming();
			},
			onDelta: (delta) => this.handleStreamDelta(delta),
			onStreamEnd: () => {
				this.streaming = false;
				// 移除闪烁光标；取消时保留已生成的部分文本
				this.dom.endStreaming();
			},
			onQueue: (items) => this.queuePanel?.render(items),
			onBatchMode: (batch) => this.dom.stepper.setBatchMode(batch),
			onTaskStart: () => this.dom.stepper.reset(),
			onHistoryStale: () => this.scheduleHistoryRefresh(),
		};
	}

	private render(): void {
		// 重建 DOM 前保留用户已输入的内容（语言切换时不丢失草稿）
		const draft = this.dom
			? {
					input: this.dom.inputEl.value,
					transcript: this.dom.transcriptEl.value,
					title: this.dom.manualTitleEl.value,
					url: this.dom.manualUrlEl.value,
				}
			: null;
		const accent = this.plugin.settings.accentColor;
		this.appliedAccent = accent;
		// 外观的「已应用值」按当前设置同步：视图打开（或语言切换重建）时，页面的初始呈现才与设置一致
		this.appliedShowCover = this.plugin.settings.showCover;
		this.appliedShowHistory = this.plugin.settings.showHistory;
		// DOM 重建后元信息卡片为空，之后由 showResult 按当前结果重绘
		this.renderedCardKey = '';
		this.dom = new SummaryDom(
			this.contentEl,
			{
				onRun: () => {
					// 主按钮：未运行时开始总结，运行中为取消
					if (this.runner.busy) {
						this.runner.cancel();
						return;
					}
					this.startRun();
				},
				onSave: () => void this.saveFromToolbar(),
				onAnki: () => void this.exportAnki(),
				onEditTranscript: () => this.transferToManual(),
				onTranscriptEdit: () => {
					// 用户重新编辑转写文本后，不再关联来源视频（避免错误更新他人笔记）
					this.manualSourceMeta = null;
				},
				onModeChange: (mode) => this.setMode(mode),
				onInputEnter: () => this.startRun(),
				onCopy: () => void this.copySummary(),
				onOpenNote: () => {
					const path = this.runner.savedPath;
					if (path) void this.openSavedNote(path);
				},
				onToggleQuickSettings: () => this.toggleQuickSettings(),
			},
			accent,
		);
		// 页面重建后恢复：批量模式（步骤条继续让位给队列面板）、流式预览、错误提示
		this.dom.stepper.setBatchMode(this.runner.batchRun);
		if (this.streaming) {
			this.dom.showStreaming();
			this.dom.previewEl.setText(this.streamBuffer);
		}
		if (this.shownError) this.dom.showError(this.shownError);
		this.quickSettings = new QuickSettingsView(this.dom.quickSettingsEl, this.plugin);
		if (draft) {
			this.dom.inputEl.value = draft.input;
			this.dom.transcriptEl.value = draft.transcript;
			this.dom.manualTitleEl.value = draft.title;
			this.dom.manualUrlEl.value = draft.url;
		}
		this.metaCard = new MetaCardView(this.dom.metaEl, {
			onPageSelect: (page) => void this.runner.switchPage(page),
			onTrackSelect: (track) => void this.runner.switchTrack(track),
			// 合并模式：chip 多选切换参与合并的轨道
			onTrackToggle: (lan) => void this.runner.toggleTrackMerged(lan),
		});
		this.historyPanel = new HistoryPanelView(this.dom.historyEl, (entry) => void this.openHistoryEntry(entry));
		this.queuePanel = new QueuePanelView(
			this.dom.queueEl,
			(bvid) => void this.runner.retryQueueItem(bvid),
			() => void this.runner.retryAllFailed(),
			(path) => void this.openSavedNote(path),
			() => void this.runner.resumePersistedQueue(),
		);
		// 队列状态由编排层持有（批量进度不因页面重建丢失）：把当前条目重绘到新的面板容器
		this.queuePanel.render(this.runner.queue.list);
		this.setMode(this.manualMode ? 'manual' : 'video');
		this.syncResultTools();
		if (this.quickSettingsExpanded) this.toggleQuickSettings();
	}

	/** 语言切换后重建静态文案并恢复当前状态展示（结果 / 元数据卡片 / 队列 / 历史） */
	private refreshLocale(): void {
		this.render();
		if (this.runner.busy) this.setBusy(true);
		if (this.runner.currentStage !== 'idle') this.setStatus(this.runner.currentStage, this.runner.currentStageDetail);
		if (!this.runner.busy && this.runner.result) void this.showResult();
		this.scheduleHistoryRefresh();
	}

	/** 外观类设置变更后同步页面：仅在取值变化时重绘对应区域，并刷新展开中的快捷设置 */
	private refreshAppearance(): void {
		const settings = this.plugin.settings;
		if (settings.accentColor !== this.appliedAccent) {
			this.appliedAccent = settings.accentColor;
			this.dom.setAccent(settings.accentColor);
		}
		if (settings.showCover !== this.appliedShowCover) {
			this.appliedShowCover = settings.showCover;
			const result = this.runner.result;
			const context = this.runner.context;
			if (result && context) {
				this.renderMeta(result.meta, result.subtitle, context.tracks, context.pages, context.activePageCid, {
					mergeMode: context.mergeMode,
					selectedLans: context.selectedTracks ?? undefined,
				});
			}
		}
		if (settings.showHistory !== this.appliedShowHistory) {
			this.appliedShowHistory = settings.showHistory;
			this.scheduleHistoryRefresh();
		}
		this.quickSettings.refresh();
	}

	/** 页头按钮：展开 / 收起快捷设置面板 */
	private toggleQuickSettings(): void {
		this.quickSettingsExpanded = this.quickSettings.toggle();
		this.dom.toggleQuickSettings(this.quickSettingsExpanded);
	}

	private setStatus(stage: SummaryStage, detail?: string): void {
		const base = stage === 'idle' ? t('statusIdle') : statusLabel(stage);
		// 进行中：阶段名 + 进度详情（如「总结中… (2/5)」）；
		// 终态：有详情时直接展示详情（「总结完成，已保存到…」），避免出现「完成 总结完成…」的叠字
		const terminal = stage === 'success' || stage === 'error' || stage === 'cancelled';
		const text = detail ? (terminal ? detail : `${base} ${detail}`) : base;
		this.dom.setStatus(stage, text);
	}

	private showError(message: string): void {
		this.shownError = message;
		// 记录到本地诊断缓冲（设置页「最近错误」可查看；不落盘、不上传）
		recordError(message);
		this.dom.showError(message);
	}

	private clearError(): void {
		this.shownError = null;
		this.dom.clearError();
	}

	/** 切换输入模式：视频链接 / 手动转写 */
	private setMode(mode: SummaryMode): void {
		this.manualMode = mode === 'manual';
		this.dom.setMode(mode);
	}

	private setBusy(busy: boolean): void {
		// 运行中主按钮可点击（作为取消按钮），输入控件锁定
		this.dom.runButtonEl.disabled = false;
		this.dom.runButtonEl.setText(busy ? t('btnCancelTask') : t('btnStart'));
		this.dom.runButtonEl.toggleClass('aisum-btn-cancel', busy);
		this.dom.setInputsDisabled(busy);
		this.syncResultTools();
	}

	/** 结果卡片工具按钮的可用态：有结果且未运行时可用，各自的进行中状态单独禁用 */
	private syncResultTools(): void {
		const ready = !!this.runner.result && !this.runner.busy;
		const state: ResultToolState = {
			copy: ready && !this.copying,
			save: ready && !this.saving,
			anki: ready && !this.exporting,
			edit: ready,
			open: ready && !!this.runner.savedPath,
		};
		this.dom.setToolsEnabled(state);
	}

	/**
	 * 渲染结果预览（元信息卡片由 renderMeta 单独负责）。
	 * 多次请求串行执行且只渲染最新一次：并发批量中各条目几乎同时完成时，
	 * 两次 Markdown 渲染不会交错混入同一预览区，预览始终对应编排层的当前结果。
	 */
	private renderPreview(): Promise<void> {
		const seq = ++this.previewSeq;
		const task = this.previewRender.then(async () => {
			const result = this.runner.result;
			if (seq !== this.previewSeq || !result) return;
			this.dom.showResult(this.plugin.settings.model.trim());
			this.dom.previewEl.empty();
			const markdown = composeSummaryMarkdown(result.meta.title, result.summary);
			await MarkdownRenderer.render(this.app, markdown, this.dom.previewEl, '', this);
			this.dom.renderResultFoot(result);
			this.syncResultTools();
		});
		// 失败不阻断后续渲染请求；错误仍向调用方上抛
		this.previewRender = task.catch(() => undefined);
		return task;
	}

	/** 有结果时的完整展示：视频信息卡片 + 渲染预览 + 工具按钮 */
	private async showResult(): Promise<void> {
		const result = this.runner.result;
		const context = this.runner.context;
		if (!result || !context) return;
		this.renderMeta(result.meta, result.subtitle, context.tracks, context.pages, context.activePageCid, {
			mergeMode: context.mergeMode,
			selectedLans: context.selectedTracks ?? undefined,
		});
		this.syncResultTools();
		await this.renderPreview();
	}

	/** 流式增量：节流刷新原始文本，结束后由 renderPreview 渲染为 Markdown */
	private handleStreamDelta(delta: string): void {
		this.streamBuffer += delta;
		const now = Date.now();
		if (now - this.lastStreamRenderAt >= STREAM_RENDER_INTERVAL_MS) {
			this.lastStreamRenderAt = now;
			this.dom.previewEl.setText(this.streamBuffer);
		}
	}

	/** 新结果到达：卡片与结果不属于同一条目时（并发批量）按结果重绘，然后渲染预览 */
	private handleResult(result: SummaryResult): void {
		const context = this.runner.context;
		if (!context) return;
		if (this.renderedCardKey !== metaCardKey(result.meta, result.subtitle)) {
			this.renderMeta(result.meta, result.subtitle, context.tracks, context.pages, context.activePageCid, {
					mergeMode: context.mergeMode,
					selectedLans: context.selectedTracks ?? undefined,
				});
		}
		void this.renderPreview();
	}

	/** 从页面控件收集输入并交给编排层 */
	private startRun(): void {
		if (this.runner.busy) return;
		void this.runner.run({
			mode: this.manualMode ? 'manual' : 'video',
			input: this.dom.inputEl.value,
			transcript: this.dom.transcriptEl.value,
			title: this.dom.manualTitleEl.value,
			url: this.dom.manualUrlEl.value,
			sourceMeta: this.manualSourceMeta,
		});
	}

	private renderMeta(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		tracks: SubtitleTrack[],
		pages: VideoPage[],
		activePageCid: number | null,
		options: { mergeMode?: boolean; selectedLans?: string[] } = {},
	): void {
		this.renderedCardKey = metaCardKey(meta, subtitle);
		this.metaCard.render(meta, subtitle, tracks, pages, activePageCid, {
			showCover: this.appliedShowCover,
			mergeMode: options.mergeMode ?? false,
			selectedLans: options.selectedLans,
		});
	}

	/** 打开笔记（文件可能已被移动/删除：给出提示） */
	private async openSavedNote(path: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			await this.app.workspace.getLeaf('tab').openFile(file);
			return;
		}
		new Notice(t('noticeNoteMissing', { path }));
	}

	/** 结果卡片工具栏「保存到 vault」：手动保存当前展示的结果 */
	private async saveFromToolbar(): Promise<void> {
		if (!this.runner.result || this.runner.busy || this.saving) return;
		this.saving = true;
		this.syncResultTools();
		try {
			await this.runner.saveCurrent();
		} finally {
			this.saving = false;
			this.syncResultTools();
		}
	}

	/** 结果卡片「复制」按钮：复制总结 Markdown，成功给出提示 */
	private async copySummary(): Promise<void> {
		if (!this.runner.result || this.runner.busy || this.copying) return;
		this.copying = true;
		this.syncResultTools();
		try {
			// 复制失败由编排层提示
			if (await this.runner.copyCurrent()) new Notice(t('noticeCopied'));
		} finally {
			this.copying = false;
			this.syncResultTools();
		}
	}

	/** 历史刷新的防抖计时：连续操作（保存、语言切换、设置变更）合并为一次全库扫描 */
	private historyRefreshTimer: number | null = null;

	/** 防抖调度历史刷新：窗口内的多次触发只执行最后一次 */
	private scheduleHistoryRefresh(): void {
		if (this.historyRefreshTimer !== null) window.clearTimeout(this.historyRefreshTimer);
		this.historyRefreshTimer = window.setTimeout(() => {
			this.historyRefreshTimer = null;
			void this.refreshHistory();
		}, HISTORY_REFRESH_DEBOUNCE_MS);
	}

	/** 从 vault 派生并渲染最近总结历史（跨会话可用；条目数与是否显示由设置控制） */
	private async refreshHistory(): Promise<void> {
		// 视图已关闭：不再向已脱离容器的面板渲染
		if (!this.contentEl.isConnected) return;
		try {
			if (!this.plugin.settings.showHistory) {
				this.historyPanel.render([]);
				return;
			}
			// 迁移层保证 historyLimit 为 1-50 的整数；此处仅防御直接构造视图的极端场景
			const limit = Math.max(1, Math.floor(this.plugin.settings.historyLimit ?? DEFAULT_SETTINGS.historyLimit));
			this.historyPanel.render(await getRecentSummaries(this.app, limit));
		} catch {
			// 历史加载失败不影响主流程
		}
	}

	private async openHistoryEntry(entry: HistoryEntry): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(entry.path);
		if (file instanceof TFile) {
			await this.app.workspace.getLeaf('tab').openFile(file);
			return;
		}
		// 文件已被移动/删除：切回视频模式重新填入并总结
		if (!this.runner.busy) {
			this.setMode('video');
			this.dom.inputEl.value = entry.bvid;
			this.startRun();
		}
	}

	/** 将当前总结的关键概念导出为 Anki 可导入 CSV */
	private async exportAnki(): Promise<void> {
		const result = this.runner.result;
		if (!result || this.runner.busy || this.exporting) return;
		this.exporting = true;
		this.syncResultTools();
		try {
			const sections = resolveAnkiSections(this.plugin.settings.ankiCardSections);
			const cards = parseAnkiCards(result.summary, sections);
			if (cards.length === 0) {
				new Notice(t('noticeAnkiEmpty'));
				return;
			}
			// 笔记已保存时 CSV 跟随笔记的目录与文件名（输出目录或文件名模板含日期变量时，按导出时刻重新解析会对不上）
			const path = await saveAnkiCsv(
				this.app,
				this.plugin.settings,
				result.meta,
				buildAnkiCsv(cards),
				this.runner.savedPath ?? undefined,
			);
			new Notice(t('noticeAnkiSaved', { path }));
		} catch (error) {
			new Notice(formatError('errAnkiPrefix', error), 8000);
		} finally {
			this.exporting = false;
			this.syncResultTools();
		}
	}

	/** 外部入口（协议链接 / 命令）调用：预填输入并立即开始总结 */
	runWithInput(input: string): void {
		const trimmed = input.trim();
		if (!trimmed) return;
		// 外部输入始终是视频链接 / BV 号：即使页面停在手动转写模式也先切回视频模式，避免输入被手动分支忽略
		this.setMode('video');
		this.dom.inputEl.value = trimmed;
		this.startRun();
	}

	/** 外部入口：以手动转写模式预填转写文本并立即总结（无来源视频时保持手动归属） */
	runWithManualTranscript(transcript: string, source?: { title?: string; url?: string }): void {
		this.setMode('manual');
		this.dom.transcriptEl.value = transcript;
		this.dom.manualTitleEl.value = source?.title ?? '';
		this.dom.manualUrlEl.value = source?.url ?? '';
		this.startRun();
	}

	/** 「编辑字幕」：把已获取的字幕转入手动转写模式，可裁剪片头片尾/广告段后重新总结 */
	private transferToManual(): void {
		const result = this.runner.result;
		if (this.runner.busy || !result) return;
		this.manualSourceMeta = result.meta;
		this.setMode('manual');
		this.dom.transcriptEl.value = result.subtitle.text;
		this.dom.manualTitleEl.value = result.meta.title;
		this.dom.manualUrlEl.value = result.meta.url;
	}
}
