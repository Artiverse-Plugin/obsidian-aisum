import { ItemView, MarkdownRenderer, Notice, TFile, type WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type AiSummaryPlugin from '../main';
import { buildAnkiCsv, parseAnkiCards, resolveAnkiSections } from '../services/anki';
import {
	BilibiliError,
	fetchResourceByBvid,
	fetchSubtitleContent,
	fetchSubtitleTracks,
	parsePageParam,
	pickSubtitleTrack,
	withPageMeta,
} from '../services/bilibili';
import type { VideoResource } from '../services/bilibili';
import { fetchDanmaku, resolveDanmakuSampleLimit } from '../services/danmaku';
import { summarizeVideo } from '../services/llm';
import { getConfigError, toChatParams } from '../services/openai-client';
import { saveAnkiCsv, saveSummaryToFile, saveTranscriptFile } from '../services/markdown';
import type { ExistingSummaryChoice, SaveOutcome } from '../services/markdown';
import { resolveBatchBvids, runBatchQueue } from '../services/queue';
import { getRecentSummaries } from '../services/history';
import { askExistingSummary } from '../ui/ConfirmModal';
import { VIEW_TYPE_AI_SUMMARY } from '../types';
import type {
	SubtitleResult,
	SummaryResult,
	SummaryStage,
	SubtitleTrack,
	VideoChapter,
	VideoMeta,
	VideoPage,
} from '../types';
import { CancelledError, throwIfCancelled } from '../utils/net';
import { composeSummaryMarkdown, describeError, linkifyTimestamps } from '../utils/text';
import { HistoryPanelView } from './history-panel';
import type { HistoryEntry } from '../services/history';
import { MetaCardView } from './meta-card';
import { BatchQueueState, QueuePanelView } from './queue-panel';
import { QuickSettingsView } from './quick-settings';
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

/**
 * 一次总结任务的条目上下文：视频元数据、分P、字幕轨道、看点随具体条目显式传递。
 * 不放在视图实例字段上——并发批量的多个条目共用实例字段会互相覆盖
 * （例如弹幕请求等待期间，另一条目的看点会写进实例字段，被本条目的总结读走）。
 */
interface RunContext {
	/** 视频元数据（多P视频已按分P调整链接，见 withPageMeta） */
	meta: VideoMeta;
	/** 当前总结的分P（单P视频与手动转写为 null） */
	page: VideoPage | null;
	tracks: SubtitleTrack[];
	pages: VideoPage[];
	/** 当前分P的 cid（元数据卡片高亮；手动转写为 null） */
	activePageCid: number | null;
	chapters: VideoChapter[];
}

/** 元信息卡片的条目标识：用于判断卡片当前展示的是否就是这个结果 */
function metaCardKey(meta: VideoMeta, subtitle: SubtitleResult): string {
	return `${meta.bvid}\n${meta.title}\n${meta.url}\n${subtitle.trackLan}`;
}

/** 流式预览的刷新间隔（毫秒）：避免每个增量都触发 DOM 更新 */
const STREAM_RENDER_INTERVAL_MS = 200;

/** “AI 总结”独立页面视图：负责流程编排与状态呈现，DOM 结构与卡片由组件承担 */
export class SummaryView extends ItemView {
	private readonly plugin: AiSummaryPlugin;
	private running = false;
	private lastResult: SummaryResult | null = null;
	/** 当前任务取消控制器；运行中点击“取消总结”时触发 */
	private abortController: AbortController | null = null;
	/**
	 * 当前展示结果对应的字幕轨道 / 分P / 看点：随结果一起更新（见 summarizeAndFinish），供页面内切换使用。
	 * 进行中条目的数据走 RunContext 显式传递，不写这些字段——并发批量的多个条目会互相覆盖
	 */
	private tracks: SubtitleTrack[] = [];
	private pages: VideoPage[] = [];
	private activePageCid: number | null = null;
	private chapters: VideoChapter[] = [];
	/** 当前展示结果所用的弹幕采样文本（未启用或获取失败为 null）：同一视频换字幕轨道时复用 */
	private danmakuText: string | null = null;
	/** 元信息卡片当前展示的条目标识：结果展示时若卡片已被其他条目替换（并发批量），按结果重绘 */
	private renderedCardKey = '';
	/** 预览渲染的串行化与「最新一次」标识：并发批量中多个条目几乎同时完成时，只渲染最新结果且两次渲染不交错 */
	private previewSeq = 0;
	private previewRender: Promise<void> = Promise.resolve();
	/** 「编辑字幕」转入手动模式时的来源视频元数据；用户重新编辑转写文本后清空 */
	private manualSourceMeta: VideoMeta | null = null;
	/** 语言切换 / 设置变更注销句柄（视图关闭时注销） */
	private unregisterLocaleChange?: () => void;
	private unregisterSettingsChange?: () => void;
	/** 并发批量中串行化「已有总结」询问：前一次弹窗关闭后才弹出下一次，避免弹窗叠加 */
	private existingSummaryAsk: Promise<void> = Promise.resolve();
	/** 「应用到全部」策略：批量中首次选择后不再询问；新任务开始时重置 */
	private existingSummaryPolicy: ExistingSummaryChoice | null = null;
	/** 当前是否处于批量任务（决定更新弹窗是否提供「应用到全部」） */
	private isBatchRun = false;
	/** 输入模式：视频链接 / 手动转写 */
	private manualMode = false;
	/** 流式预览缓冲 */
	private streamBuffer = '';
	private lastStreamRenderAt = 0;
	/** 当前阶段与详情文案（页面重建后恢复展示） */
	private stage: SummaryStage = 'idle';
	private statusDetail = '';
	/** 最近一次保存成功的笔记路径（「打开笔记」按钮使用）；新结果到来时清空 */
	private lastSavedPath: string | null = null;
	/** 各工具按钮自身的进行中状态（复制 / 保存 / 导出期间临时禁用对应按钮） */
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
	private queuePanel!: QueuePanelView;
	/** 批量队列状态机（条目列表与状态流转，渲染委托给 queuePanel）；跨页面重建保留 */
	private queue!: BatchQueueState;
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
		this.render();
		void this.refreshHistory();
		// 语言切换后重建静态文案并恢复结果展示；视图关闭时注销监听
		this.unregisterLocaleChange = this.plugin.onLocaleChange(() => this.refreshLocale());
		// 外观类设置（强调色 / 封面 / 历史面板）修改后即时生效，无需重开页面
		this.unregisterSettingsChange = this.plugin.onSettingsChange(() => this.refreshAppearance());
	}

	async onClose(): Promise<void> {
		this.unregisterLocaleChange?.();
		this.unregisterSettingsChange?.();
		this.contentEl.empty();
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
					if (this.running) {
						this.abortController?.abort();
						return;
					}
					void this.run();
				},
				onSave: () => {
					if (this.lastResult && !this.running) void this.save();
				},
				onAnki: () => {
					if (this.lastResult && !this.running) void this.exportAnki();
				},
				onEditTranscript: () => this.transferToManual(),
				onTranscriptEdit: () => {
					// 用户重新编辑转写文本后，不再关联来源视频（避免错误更新他人笔记）
					this.manualSourceMeta = null;
				},
				onModeChange: (mode) => this.setMode(mode),
				onInputEnter: () => {
					if (!this.running) void this.run();
				},
				onCopy: () => void this.copySummary(),
				onOpenNote: () => {
					if (this.lastSavedPath) void this.openSavedNote(this.lastSavedPath);
				},
				onToggleQuickSettings: () => this.toggleQuickSettings(),
			},
			accent,
		);
		this.quickSettings = new QuickSettingsView(this.dom.quickSettingsEl, this.plugin);
		if (draft) {
			this.dom.inputEl.value = draft.input;
			this.dom.transcriptEl.value = draft.transcript;
			this.dom.manualTitleEl.value = draft.title;
			this.dom.manualUrlEl.value = draft.url;
		}
		this.metaCard = new MetaCardView(this.dom.metaEl, {
			onPageSelect: (page) => void this.switchPage(page),
			onTrackSelect: (track) => void this.switchTrack(track),
		});
		this.historyPanel = new HistoryPanelView(this.dom.historyEl, (entry) => void this.openHistoryEntry(entry));
		this.queuePanel = new QueuePanelView(
			this.dom.queueEl,
			(bvid) => void this.retryQueueItem(bvid),
			() => void this.retryAllFailed(),
			(path) => void this.openSavedNote(path),
		);
		// 队列状态机跨重建保留（批量进度不因语言切换丢失），仅重新绑定到新的面板容器
		if (this.queue) this.queue.bind(this.queuePanel);
		else this.queue = new BatchQueueState(this.queuePanel);
		this.setMode(this.manualMode ? 'manual' : 'video');
		this.syncResultTools();
		if (this.quickSettingsExpanded) this.toggleQuickSettings();
	}

	/** 语言切换后重建静态文案并恢复当前状态展示（结果 / 元数据卡片 / 队列 / 历史） */
	private refreshLocale(): void {
		this.render();
		if (this.running) {
			this.setBusy(true);
			this.setStatus(this.stage, this.statusDetail);
		} else if (this.lastResult) {
			void this.showResult();
			this.setStatus(
				'success',
				this.lastSavedPath ? t('statusSavedTemplate', { path: this.lastSavedPath }) : t('statusDoneFull'),
			);
		}
		void this.refreshHistory();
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
			if (this.lastResult) {
				const { meta, subtitle } = this.lastResult;
				this.renderMeta(meta, subtitle, this.tracks, this.pages, this.activePageCid);
			}
		}
		if (settings.showHistory !== this.appliedShowHistory) {
			this.appliedShowHistory = settings.showHistory;
			void this.refreshHistory();
		}
		this.quickSettings.refresh();
	}

	/** 页头按钮：展开 / 收起快捷设置面板 */
	private toggleQuickSettings(): void {
		this.quickSettingsExpanded = this.quickSettings.toggle();
		this.dom.toggleQuickSettings(this.quickSettingsExpanded);
	}

	private setStatus(stage: SummaryStage, detail?: string): void {
		this.stage = stage;
		this.statusDetail = detail ?? '';
		const base = stage === 'idle' ? t('statusIdle') : statusLabel(stage);
		// 进行中：阶段名 + 进度详情（如「总结中… (2/5)」）；
		// 终态：有详情时直接展示详情（「总结完成，已保存到…」），避免出现「完成 总结完成…」的叠字
		const terminal = stage === 'success' || stage === 'error' || stage === 'cancelled';
		const text = detail ? (terminal ? detail : `${base} ${detail}`) : base;
		this.dom.setStatus(stage, text);
	}

	private showError(message: string): void {
		this.dom.showError(message);
	}

	private clearError(): void {
		this.dom.clearError();
	}

	/** 切换输入模式：视频链接 / 手动转写 */
	private setMode(mode: SummaryMode): void {
		this.manualMode = mode === 'manual';
		this.dom.setMode(mode);
	}

	private setBusy(busy: boolean): void {
		this.running = busy;
		// 运行中主按钮可点击（作为取消按钮），输入控件锁定
		this.dom.runButtonEl.disabled = false;
		this.dom.runButtonEl.setText(busy ? t('btnCancelTask') : t('btnStart'));
		this.dom.runButtonEl.toggleClass('aisum-btn-cancel', busy);
		this.dom.setInputsDisabled(busy);
		this.syncResultTools();
	}

	/** 结果卡片工具按钮的可用态：有结果且未运行时可用，各自的进行中状态单独禁用 */
	private syncResultTools(): void {
		const ready = !!this.lastResult && !this.running;
		const state: ResultToolState = {
			copy: ready && !this.copying,
			save: ready && !this.saving,
			anki: ready && !this.exporting,
			edit: ready,
			open: ready && !!this.lastSavedPath,
		};
		this.dom.setToolsEnabled(state);
	}

	/**
	 * 渲染结果预览（元信息卡片由 renderMeta 单独负责）。
	 * 多次请求串行执行且只渲染最新一次：并发批量中各条目几乎同时完成时，
	 * 两次 Markdown 渲染不会交错混入同一预览区，预览始终对应 this.lastResult。
	 */
	private renderPreview(): Promise<void> {
		const seq = ++this.previewSeq;
		const task = this.previewRender.then(async () => {
			const result = this.lastResult;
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
		if (!this.lastResult) return;
		const { meta, subtitle } = this.lastResult;
		this.renderMeta(meta, subtitle, this.tracks, this.pages, this.activePageCid);
		this.syncResultTools();
		await this.renderPreview();
	}

	/** 创建流式预览处理器：节流刷新原始文本，结束后由 renderPreview 渲染为 Markdown */
	private createStreamHandler(): (delta: string) => void {
		this.streamBuffer = '';
		// 重置节流计时，让首个增量立即上屏
		this.lastStreamRenderAt = 0;
		this.dom.showStreaming();
		return (delta) => {
			this.streamBuffer += delta;
			const now = Date.now();
			if (now - this.lastStreamRenderAt >= STREAM_RENDER_INTERVAL_MS) {
				this.lastStreamRenderAt = now;
				this.dom.previewEl.setText(this.streamBuffer);
			}
		};
	}

	/** 统一任务外壳：接管取消控制器、忙碌态与错误处理；fn 通过 signal 感知取消 */
	private async runTask(fn: (signal: AbortSignal) => Promise<void>): Promise<void> {
		const controller = new AbortController();
		this.abortController = controller;
		// 新任务从空白的阶段步骤条开始
		this.dom.stepper.reset();
		this.setBusy(true);
		this.clearError();
		try {
			await fn(controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
			this.syncResultTools();
		}
	}

	/** 主流程：视频链接（支持多链接批量）/ 手动转写 → AI 总结 →（自动）保存 */
	private async run(): Promise<void> {
		const settings = this.plugin.settings;
		const configProblem = getConfigError(toChatParams(settings));
		if (configProblem) {
			this.showError(`${t('errConfigPrefix')}${configProblem}`);
			this.setStatus('error');
			return;
		}

		// 新任务的起始状态：清空上次结果与队列，隐藏上一轮的元数据与预览
		this.lastResult = null;
		this.lastSavedPath = null;
		this.existingSummaryPolicy = null;
		this.isBatchRun = false;
		this.queue.reset();
		this.renderedCardKey = '';
		this.dom.metaEl.hide();
		this.dom.metaEl.empty();
		this.dom.hideResult();
		this.syncResultTools();
		const notes: string[] = [];

		await this.runTask(async (signal) => {
			if (this.manualMode) {
				await this.runManual(signal, notes);
				return;
			}
			const input = this.dom.inputEl.value.trim();
			if (!input) {
				this.showError(t('errEmptyInput'));
				this.setStatus('error', t('errEmptyInputStatus'));
				return;
			}
			this.setStatus('parse');
			// 提取全部候选（BV 号 / 短链）并展开去重；多于一个时进入批量模式
			const bvids = await resolveBatchBvids(input, signal);
			if (bvids.length > 1) {
				this.isBatchRun = true;
				// 批量进度由队列面板展示，步骤条让位
				this.dom.stepper.setBatchMode(true);
				this.queue.start(bvids);
				await this.runBatch(bvids, signal);
			} else {
				const bvid = bvids[0] ?? input;
				// 单视频流程保留 URL 中的 ?p=N 分P意图；批量流程按 BV 号组织队列，不解析分P
				const pageNumber = parsePageParam(input) ?? undefined;
				await this.runSingle(bvid, notes, signal, pageNumber);
			}
		});
	}

	/** 手动转写流程：跳过 Bilibili 抓取，直接对粘贴的文本生成总结 */
	private async runManual(signal: AbortSignal, notes: string[]): Promise<void> {
		const transcript = this.dom.transcriptEl.value.trim();
		if (!transcript) {
			this.showError(t('errEmptyTranscript'));
			this.setStatus('error', t('errEmptyTranscript'));
			return;
		}
		// 「编辑字幕」转入时保留来源视频的元数据与 bvid：总结仍归属原视频（可更新同一笔记）
		const source = this.manualSourceMeta;
		const meta: VideoMeta = {
			bvid: source?.bvid ?? '',
			title: this.dom.manualTitleEl.value.trim() || source?.title || t('manualDefaultTitle'),
			author: source?.author ?? t('untitledAuthor'),
			publishDate: source?.publishDate ?? 0,
			duration: source?.duration ?? 0,
			desc: source?.desc ?? '',
			cover: source?.cover ?? '',
			url: this.dom.manualUrlEl.value.trim(),
			source: source ? 'bilibili' : 'manual',
		};
		const subtitle: SubtitleResult = {
			text: transcript,
			trackLan: 'manual',
			trackDoc: t('manualTrackDoc'),
			lineCount: transcript.split('\n').filter((line) => line.trim()).length,
		};
		const context: RunContext = { meta, page: null, tracks: [], pages: [], activePageCid: null, chapters: [] };
		this.setStatus('summarize');
		this.renderMeta(meta, subtitle, [], [], null);
		await this.summarizeAndFinish(context, subtitle, null, notes, signal);
	}

	/** 单视频全流程；pageNumber 为输入 URL 中 ?p= 指定的分P */
	private async runSingle(bvid: string, notes: string[], signal?: AbortSignal, pageNumber?: number): Promise<void> {
		const settings = this.plugin.settings;
		const { resource, subtitle, tracks, chapters } = await fetchResourceByBvid(
			bvid,
			settings.bilibiliCookie,
			settings.subtitleLangPrefs,
			(stage) => this.setStatus(stage),
			signal,
			pageNumber,
		);
		const context = this.contextForResource(resource, tracks, chapters);
		this.renderMeta(resource.meta, subtitle, tracks, resource.pages, resource.cid);
		const danmaku = await this.fetchDanmaku(resource.cid, notes, signal);
		await this.summarizeAndFinish(context, subtitle, danmaku, notes, signal);
	}

	/** 由已获取的资源组装条目上下文（当前分P取 resource.cid 对应的那一项；单P视频同样有 P1） */
	private contextForResource(resource: VideoResource, tracks: SubtitleTrack[], chapters: VideoChapter[]): RunContext {
		return {
			meta: resource.meta,
			page: resource.pages.find((page) => page.cid === resource.cid) ?? null,
			tracks,
			pages: resource.pages,
			activePageCid: resource.cid,
			chapters,
		};
	}

	/** 生效的批量并发度（设置钳制到 ≥1） */
	private effectiveConcurrency(): number {
		return Math.max(1, Math.floor(this.plugin.settings.batchConcurrency || 1));
	}

	/** 批量模式：按设置的并发度处理多个视频，单条失败不中断队列 */
	private async runBatch(bvids: string[], signal: AbortSignal): Promise<void> {
		// 并发度在批量开始时读取，任务中途修改设置不影响本批
		const concurrency = this.effectiveConcurrency();
		const result = await runBatchQueue(
			bvids,
			async (bvid, index) => {
				try {
					this.queue.set(bvid, { status: 'running' });
					await this.runBatchItem(
						bvid,
						t('batchProgressTemplate', { current: index, total: bvids.length }),
						signal,
					);
					this.queue.set(bvid, { status: 'done' });
				} catch (error) {
					if (error instanceof CancelledError) throw error;
					this.queue.set(bvid, { status: 'failed', message: describeError(error) });
					throw error;
				}
			},
			signal,
			concurrency,
		);

		if (result.ok === 0) {
			this.setStatus('error', t('batchDone', { ok: result.ok, total: result.total }));
		} else {
			this.setStatus('success', t('batchDone', { ok: result.ok, total: result.total }));
		}
		if (result.failures.length > 0) {
			this.showError(
				t('batchFailuresTemplate', {
					list: result.failures
						.map((failure) => `${failure.bvid}${t('messageSuffix')}${failure.message}`)
						.join('\n'),
				}),
			);
		}
		void this.refreshHistory();
	}

	/** 批量单条任务：获取资源 → 弹幕 → 总结（自动保存） */
	private async runBatchItem(bvid: string, progress: string | undefined, signal?: AbortSignal): Promise<void> {
		const settings = this.plugin.settings;
		const notes: string[] = [];
		const { resource, subtitle, tracks, chapters } = await fetchResourceByBvid(
			bvid,
			settings.bilibiliCookie,
			settings.subtitleLangPrefs,
			(stage) => this.setStatus(stage, progress),
			signal,
		);
		// 条目数据只放进本地上下文：并发批量中其他条目也在跑，写实例字段会互相覆盖
		const context = this.contextForResource(resource, tracks, chapters);
		this.queue.set(bvid, { title: resource.meta.title });
		this.renderMeta(resource.meta, subtitle, tracks, resource.pages, resource.cid);
		const danmaku = await this.fetchDanmaku(resource.cid, notes, signal);
		// 批量条目自动保存时不打开笔记，避免一次批量刷出大量标签页；保存路径记入队列条目供点击打开
		const outcome = await this.summarizeAndFinish(context, subtitle, danmaku, notes, signal, {
			openNote: false,
		});
		if (outcome) {
			this.queue.set(bvid, { notePath: outcome.path });
		}
	}

	/** 打开队列条目保存的笔记（文件可能已被移动/删除：给出提示） */
	private async openSavedNote(path: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			await this.app.workspace.getLeaf('tab').openFile(file);
			return;
		}
		new Notice(t('noticeNoteMissing', { path }));
	}

	/** 重试批量中失败的一项（「应用到全部」策略同样生效） */
	private async retryQueueItem(bvid: string): Promise<void> {
		if (this.running) return;
		await this.runTask(async (signal) => {
			// 单条重试回归单视频流程，步骤条恢复展示
			this.dom.stepper.setBatchMode(false);
			try {
				this.queue.set(bvid, { status: 'running' });
				await this.runBatchItem(bvid, undefined, signal);
				this.queue.set(bvid, { status: 'done' });
				this.setStatus('success', t('statusDoneFull'));
			} catch (error) {
				this.queue.set(bvid, { status: 'failed', message: describeError(error) });
				throw error;
			}
		});
		void this.refreshHistory();
	}

	/** 重试批量中全部失败项：共享取消控制器，单条再失败不中断其余重试 */
	private async retryAllFailed(): Promise<void> {
		if (this.running) return;
		const bvids = this.queue.failedBvids();
		if (bvids.length === 0) return;
		await this.runTask(async (signal) => {
			let ok = 0;
			// 逐条重试按顺序进行，步骤条可如实反映当前条目的阶段
			this.dom.stepper.setBatchMode(false);
			for (const bvid of bvids) {
				throwIfCancelled(signal);
				try {
					this.queue.set(bvid, { status: 'running' });
					await this.runBatchItem(bvid, undefined, signal);
					this.queue.set(bvid, { status: 'done' });
					ok++;
				} catch (error) {
					this.queue.set(bvid, { status: 'failed', message: describeError(error) });
					if (error instanceof CancelledError) throw error;
					// 单条再失败不中断其余重试；状态与原因已更新到队列面板
				}
			}
			this.setStatus(ok === bvids.length ? 'success' : 'error', t('batchDone', { ok, total: bvids.length }));
		});
		void this.refreshHistory();
	}

	/**
	 * 按设置拉取弹幕采样；返回采样文本（未启用或获取失败为 null）。
	 * 失败只追加提示，不中断总结流程。结果交给调用方的条目上下文，不写实例字段。
	 */
	private async fetchDanmaku(cid: number, notes: string[], signal?: AbortSignal): Promise<string | null> {
		const settings = this.plugin.settings;
		if (!settings.includeDanmaku) return null;
		try {
			this.setStatus('subtitle', t('statusDanmaku'));
			return await fetchDanmaku(
				cid,
				settings.bilibiliCookie,
				signal,
				resolveDanmakuSampleLimit(settings.danmakuSampleLimit),
			);
		} catch (error) {
			if (error instanceof CancelledError) throw error;
			notes.push(t('danmakuFailedNote'));
			return null;
		}
	}

	private renderMeta(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		tracks: SubtitleTrack[],
		pages: VideoPage[],
		activePageCid: number | null,
	): void {
		this.renderedCardKey = metaCardKey(meta, subtitle);
		this.metaCard.render(meta, subtitle, tracks, pages, activePageCid, { showCover: this.appliedShowCover });
	}

	/** 切换分P：重新获取该分P的字幕轨道与看点并重新总结 */
	private async switchPage(page: VideoPage): Promise<void> {
		if (this.running || !this.lastResult) return;
		if (page.cid === this.activePageCid) return;
		// 展示状态与结果同步更新（见 summarizeAndFinish）：这里的元数据与分P列表即当前结果对应的
		const source = this.lastResult.meta;
		const pages = this.pages;
		const settings = this.plugin.settings;
		const notes: string[] = [];
		await this.runTask(async (signal) => {
			this.setStatus('subtitle');
			const { tracks, chapters } = await fetchSubtitleTracks(source.bvid, page.cid, settings.bilibiliCookie, signal);
			if (tracks.length === 0) {
				throw new BilibiliError(t('errPageNoSubtitle'));
			}
			const picked = pickSubtitleTrack(tracks, settings.subtitleLangPrefs);
			if (!picked) {
				throw new BilibiliError(t('errTrackPick'));
			}
			const subtitle = await fetchSubtitleContent(picked, signal);
			// 链接按新分P重建（落到该分P而不是 P1）；可对已调整过的元数据重复调用
			const context: RunContext = {
				meta: withPageMeta(source, page),
				page,
				tracks,
				pages,
				activePageCid: page.cid,
				chapters,
			};
			this.renderMeta(context.meta, subtitle, tracks, pages, page.cid);
			const danmaku = await this.fetchDanmaku(page.cid, notes, signal);
			await this.summarizeAndFinish(context, subtitle, danmaku, notes, signal);
		});
	}

	/** 切换字幕轨道：复用已获取的元数据与看点，重新下载字幕并重新总结 */
	private async switchTrack(track: SubtitleTrack): Promise<void> {
		if (this.running || !this.lastResult) return;
		if (track.lan === this.lastResult.subtitle.trackLan) return;
		// 轨道 / 分P / 看点取当前展示结果对应的那一份（随结果同步更新，与卡片上的切换条一致）
		const context: RunContext = {
			meta: this.lastResult.meta,
			page: this.pages.find((page) => page.cid === this.activePageCid) ?? null,
			tracks: this.tracks,
			pages: this.pages,
			activePageCid: this.activePageCid,
			chapters: this.chapters,
		};
		const notes: string[] = [];
		// 同一视频换轨道：复用当前展示结果已取到的弹幕采样，不重新请求
		const danmaku = this.danmakuText;
		await this.runTask(async (signal) => {
			this.setStatus('subtitle');
			const subtitle = await fetchSubtitleContent(track, signal);
			this.renderMeta(context.meta, subtitle, context.tracks, context.pages, context.activePageCid);
			await this.summarizeAndFinish(context, subtitle, danmaku, notes, signal);
		});
	}

	/**
	 * 总结阶段共用流程：生成（流式可选）→ 时间戳链接化（可选）→ 预览 → 状态 →（自动）保存 → 历史。
	 * context 与 danmaku 属于本次总结的条目；展示状态（轨道 / 分P / 看点）随结果一起切换。
	 * options.openNote 为 false 时（批量条目）自动保存不打开笔记。
	 * 并发批量（并发度 >1）中不使用流式预览：多个任务的增量会互相交错混入同一预览区。
	 */
	private async summarizeAndFinish(
		context: RunContext,
		subtitle: SubtitleResult,
		danmaku: string | null,
		notes: string[],
		signal?: AbortSignal,
		options?: { openNote?: boolean },
	): Promise<SaveOutcome | null> {
		const { meta, page } = context;
		const settings = this.plugin.settings;
		const useStreamPreview = settings.streamOutput && !(this.isBatchRun && this.effectiveConcurrency() > 1);
		const outcome = await summarizeVideo(settings, meta, subtitle.text, {
			onProgress: (progress) => {
				this.setStatus(
					'summarize',
					progress.total > 1
						? t('statusSegmentTemplate', { current: progress.current, total: progress.total })
						: undefined,
				);
			},
			signal,
			onDelta: useStreamPreview ? this.createStreamHandler() : undefined,
			danmaku: danmaku ?? undefined,
			chapters: context.chapters,
		});
		if (outcome.chunked) {
			notes.push(t('chunkedNote', { count: outcome.chunkCount }));
		}
		if (outcome.failedChunks > 0) {
			notes.push(t('chunkFailedNote', { count: outcome.failedChunks }));
		}
		if (outcome.usage) {
			notes.push(
				t('usageNote', {
					prompt: outcome.usage.promptTokens,
					completion: outcome.usage.completionTokens,
					total: outcome.usage.totalTokens,
				}),
			);
		}

		// 时间戳跳转链接：超出被总结内容时长的时间戳不转换。多P视频按该分P自身的时长过滤，
		// 接口未返回分P时长时退回整视频时长（meta.duration 始终是整视频时长）
		const durationLimit = page && page.duration > 0 ? page.duration : meta.duration;
		const result: SummaryResult = {
			meta,
			subtitle,
			// 「时间戳跳转链接」关闭，或手动转写无视频链接时跳过时间戳链接化
			summary:
				meta.url && settings.linkTimestamps
					? linkifyTimestamps(outcome.summary, meta.url, durationLimit)
					: outcome.summary,
			notes,
			usage: outcome.usage,
			chunkCount: outcome.chunkCount,
		};
		this.lastResult = result;
		this.lastSavedPath = null;
		// 展示状态随结果一起切换：轨道 / 分P 切换条、看点与弹幕都对应这一个条目。
		// 并发批量中卡片此时可能显示其他条目——与结果不一致时按结果重绘，保证切换条属于结果所示的视频
		this.tracks = context.tracks;
		this.pages = context.pages;
		this.activePageCid = context.activePageCid;
		this.chapters = context.chapters;
		this.danmakuText = danmaku;
		if (this.renderedCardKey !== metaCardKey(meta, subtitle)) {
			this.renderMeta(meta, subtitle, context.tracks, context.pages, context.activePageCid);
		}
		await this.renderPreview();
		this.setStatus('success', t('statusDoneFull'));

		// 自动复制：失败只提示，不影响后续保存
		if (settings.autoCopySummary) await this.writeSummaryToClipboard(result);

		const saveOutcome = settings.autoSave
			? await this.save({ openNote: options?.openNote, result })
			: null;
		// 批量路径在队列结束后统一刷新历史，避免每条完成都全库扫描
		if (!this.isBatchRun) {
			void this.refreshHistory();
		}
		return saveOutcome;
	}

	/** 统一处理 run/switchPage/switchTrack 的失败：取消视为中性状态，其余展示错误 */
	private handleTaskError(error: unknown): void {
		// 流式中途中止：移除闪烁光标，保留已生成的部分文本
		this.dom.endStreaming();
		if (error instanceof CancelledError) {
			this.setStatus('cancelled');
			return;
		}
		this.showError(describeError(error));
		this.setStatus('error');
	}

	/**
	 * 串行化包装的「已有总结」询问：并发批量中排队等待前一次弹窗关闭后再弹出；
	 * 等待期间其他并发询问设置的「应用到全部」策略在本轮弹出前即短路。
	 */
	private async askExistingSummarySerialized(latestPath: string, count: number): Promise<ExistingSummaryChoice> {
		const previous = this.existingSummaryAsk;
		let resolveCurrent: () => void = () => undefined;
		this.existingSummaryAsk = new Promise((resolve) => {
			resolveCurrent = resolve;
		});
		await previous;
		try {
			if (this.existingSummaryPolicy !== null) return this.existingSummaryPolicy;
			const answer = await askExistingSummary(this.app, latestPath, count, {
				allowApplyAll: this.isBatchRun,
				accent: this.plugin.settings.accentColor,
			});
			if (answer.applyAll) this.existingSummaryPolicy = answer.choice;
			return answer.choice;
		} finally {
			resolveCurrent();
		}
	}

	/**
	 * 保存当前总结到 Vault（检测已有总结并按设置的冲突策略处理）；返回保存结果。
	 * options.openNote 为 false 时不自动打开笔记（批量条目）；其余场景受「保存后打开笔记」设置控制。
	 * options.result 供并发批量条目传入自己的结果，避免共享 lastResult 串位。
	 */
	private async save(options: { openNote?: boolean; result?: SummaryResult } = {}): Promise<SaveOutcome | null> {
		const result = options.result ?? this.lastResult;
		if (!result) return null;
		this.saving = true;
		this.syncResultTools();
		try {
			this.setStatus('save');
			const settings = this.plugin.settings;
			const outcome = await saveSummaryToFile(this.app, settings, result, {
				resolveExistingSummary: (latestPath, count) => this.askExistingSummarySerialized(latestPath, count),
			});
			if (!outcome) {
				this.setStatus('success', t('statusCancelledSave'));
				new Notice(t('noticeSaveCancelled'));
				return null;
			}
			// 「打开笔记」与 Anki 导出都以当前展示的结果为准：保存的是其他条目时（并发批量）不更新目标路径
			if (result === this.lastResult) this.lastSavedPath = outcome.path;
			this.setStatus('success', t('statusSavedTemplate', { path: outcome.path }));
			new Notice(t('noticeSavedTemplate', { path: outcome.path }));
			// 伴生字幕文件：设置为「伴生字幕文件」时随保存写入；失败不影响总结保存本身
			if (this.plugin.settings.transcriptSaveMode === 'file' && result.subtitle.text.trim()) {
				try {
					await saveTranscriptFile(this.app, this.plugin.settings, result.meta, result.subtitle.text);
				} catch (error) {
					new Notice(`${t('noticeTranscriptFail')}${describeError(error)}`, 8000);
				}
			}
			const file = this.app.vault.getAbstractFileByPath(outcome.path);
			// 批量条目（openNote: false）始终静默；其余按「保存后打开笔记」设置决定
			if (file instanceof TFile && (options.openNote ?? true) && this.plugin.settings.openNoteAfterSave) {
				await this.app.workspace.getLeaf('tab').openFile(file);
			}
			return outcome;
		} catch (error) {
			this.showError(`${t('errSavePrefix')}${describeError(error)}`);
			this.setStatus('error');
			return null;
		} finally {
			this.saving = false;
			this.syncResultTools();
		}
	}

	/** 把总结（标题 + 正文）写入剪贴板；失败给出提示并返回 false */
	private async writeSummaryToClipboard(result: SummaryResult): Promise<boolean> {
		try {
			await navigator.clipboard.writeText(composeSummaryMarkdown(result.meta.title, result.summary));
			return true;
		} catch {
			new Notice(t('noticeCopyFail'));
			return false;
		}
	}

	/** 结果卡片「复制」按钮：复制总结 Markdown，成功给出提示 */
	private async copySummary(): Promise<void> {
		const result = this.lastResult;
		if (!result || this.running || this.copying) return;
		this.copying = true;
		this.syncResultTools();
		try {
			if (await this.writeSummaryToClipboard(result)) new Notice(t('noticeCopied'));
		} finally {
			this.copying = false;
			this.syncResultTools();
		}
	}

	/** 从 vault 派生并渲染最近总结历史（跨会话可用；条目数与是否显示由设置控制） */
	private async refreshHistory(): Promise<void> {
		try {
			if (!this.plugin.settings.showHistory) {
				this.historyPanel.render([]);
				return;
			}
			const limit = Math.max(1, Math.floor(this.plugin.settings.historyLimit || 8));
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
		// 文件已被移动/删除：重新填入并总结
		if (!this.running) {
			this.dom.inputEl.value = entry.bvid;
			void this.run();
		}
	}

	/** 将当前总结的关键概念导出为 Anki 可导入 CSV */
	private async exportAnki(): Promise<void> {
		if (!this.lastResult || this.running) return;
		this.exporting = true;
		this.syncResultTools();
		try {
			const sections = resolveAnkiSections(this.plugin.settings.ankiCardSections);
			const cards = parseAnkiCards(this.lastResult.summary, sections);
			if (cards.length === 0) {
				new Notice(t('noticeAnkiEmpty'));
				return;
			}
			// 笔记已保存时 CSV 跟随笔记的目录与文件名（输出目录或文件名模板含日期变量时，按导出时刻重新解析会对不上）
			const path = await saveAnkiCsv(
				this.app,
				this.plugin.settings,
				this.lastResult.meta,
				buildAnkiCsv(cards),
				this.lastSavedPath ?? undefined,
			);
			new Notice(t('noticeAnkiSaved', { path }));
		} catch (error) {
			new Notice(`${t('errAnkiPrefix')}${describeError(error)}`, 8000);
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
		if (!this.running) void this.run();
	}

	/** 外部入口：以手动转写模式预填转写文本并立即总结（无来源视频时保持手动归属） */
	runWithManualTranscript(transcript: string, source?: { title?: string; url?: string }): void {
		this.setMode('manual');
		this.dom.transcriptEl.value = transcript;
		this.dom.manualTitleEl.value = source?.title ?? '';
		this.dom.manualUrlEl.value = source?.url ?? '';
		if (!this.running) void this.run();
	}

	/** 「编辑字幕」：把已获取的字幕转入手动转写模式，可裁剪片头片尾/广告段后重新总结 */
	private transferToManual(): void {
		if (this.running || !this.lastResult) return;
		this.manualSourceMeta = this.lastResult.meta;
		this.setMode('manual');
		this.dom.transcriptEl.value = this.lastResult.subtitle.text;
		this.dom.manualTitleEl.value = this.lastResult.meta.title;
		this.dom.manualUrlEl.value = this.lastResult.meta.url;
	}
}
