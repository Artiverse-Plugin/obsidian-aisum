import { ItemView, MarkdownRenderer, Notice, TFile, type WorkspaceLeaf } from 'obsidian';
import { t } from '../i18n';
import type AiSummaryPlugin from '../main';
import { buildAnkiCsv, parseAnkiCards } from '../services/anki';
import {
	BilibiliError,
	fetchResourceByBvid,
	fetchSubtitleContent,
	fetchSubtitleTracks,
	parsePageParam,
	pickSubtitleTrack,
} from '../services/bilibili';
import { fetchDanmaku } from '../services/danmaku';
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
import { describeError, linkifyTimestamps } from '../utils/text';
import { HistoryPanelView } from './history-panel';
import type { HistoryEntry } from '../services/history';
import { MetaCardView } from './meta-card';
import { QueuePanelView } from './queue-panel';
import type { QueueItem } from './queue-panel';
import { SummaryDom } from './summary-dom';
import type { SummaryMode } from './summary-dom';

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

/** 流式预览的刷新间隔（毫秒）：避免每个增量都触发 DOM 更新 */
const STREAM_RENDER_INTERVAL_MS = 200;

/** “AI 总结”独立页面视图：负责流程编排与状态呈现，DOM 结构与卡片由组件承担 */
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
	/** 当前视频的弹幕采样文本（禁用或获取失败时为 null） */
	private danmakuText: string | null = null;
	/** 当前分P的视频看点（UP 主标注章节）；随获取更新，供「章节要点」对齐 */
	private chapters: VideoChapter[] = [];
	/** 「编辑字幕」转入手动模式时的来源视频元数据；用户重新编辑转写文本后清空 */
	private manualSourceMeta: VideoMeta | null = null;
	/** 语言切换注销句柄（视图关闭时注销） */
	private unregisterLocaleChange?: () => void;
	/** 并发批量中串行化「已有总结」询问：前一次弹窗关闭后才弹出下一次，避免弹窗叠加 */
	private existingSummaryAsk: Promise<void> = Promise.resolve();
	/** 当前批量的队列状态（批量进行与结束后展示，可重试失败项） */
	private queueItems: QueueItem[] = [];
	/** 「应用到全部」策略：批量中首次选择后不再询问；新任务开始时重置 */
	private existingSummaryPolicy: ExistingSummaryChoice | null = null;
	/** 当前是否处于批量任务（决定更新弹窗是否提供「应用到全部」） */
	private isBatchRun = false;
	/** 输入模式：视频链接 / 手动转写 */
	private manualMode = false;
	/** 流式预览缓冲 */
	private streamBuffer = '';
	private lastStreamRenderAt = 0;

	private dom!: SummaryDom;
	private metaCard!: MetaCardView;
	private historyPanel!: HistoryPanelView;
	private queuePanel!: QueuePanelView;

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
	}

	async onClose(): Promise<void> {
		this.unregisterLocaleChange?.();
		this.contentEl.empty();
	}

	private render(): void {
		this.dom = new SummaryDom(this.contentEl, {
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
		});
		this.metaCard = new MetaCardView(this.dom.metaEl, {
			onPageSelect: (page) => void this.switchPage(page),
			onTrackSelect: (track) => void this.switchTrack(track),
		});
		this.historyPanel = new HistoryPanelView(this.dom.historyEl, (entry) => void this.openHistoryEntry(entry));
		this.queuePanel = new QueuePanelView(
			this.dom.queueEl,
			(bvid) => void this.retryQueueItem(bvid),
			(bvids) => void this.retryAllFailed(bvids),
		);
		this.setStatus('idle');
	}

	/** 语言切换后重建静态文案并恢复当前状态展示（结果/元数据卡片/队列/历史） */
	private refreshLocale(): void {
		this.render();
		if (this.running) {
			this.setBusy(true);
		} else if (this.lastResult) {
			this.setStatus('success', t('statusDoneFull'));
			this.metaCard.render(this.lastResult.meta, this.lastResult.subtitle, this.tracks, this.pages, this.activePageCid);
			this.dom.saveButtonEl.disabled = false;
			this.dom.ankiButtonEl.disabled = false;
			this.dom.editTranscriptButtonEl.disabled = false;
			void this.renderPreview();
		}
		this.queuePanel.render(this.queueItems);
		void this.refreshHistory();
	}

	private setStatus(stage: SummaryStage, detail?: string): void {
		const base = stage === 'idle' ? t('statusIdle') : statusLabel(stage);
		const text = stage !== 'idle' && detail ? `${base} ${detail}` : base;
		this.dom.statusEl.className = `aisum-status aisum-status-${stage}`;
		this.dom.statusEl.empty();
		this.dom.statusEl.createSpan({ cls: 'aisum-status-dot' });
		this.dom.statusEl.createSpan({ text });
	}

	private showError(message: string): void {
		this.dom.errorEl.setText(message);
		this.dom.errorEl.show();
	}

	private clearError(): void {
		this.dom.errorEl.setText('');
		this.dom.errorEl.hide();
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
	}

	private async renderPreview(): Promise<void> {
		if (!this.lastResult) return;
		this.dom.previewEl.empty();
		const markdown = `# ${this.lastResult.meta.title}\n\n${this.lastResult.summary}`;
		await MarkdownRenderer.render(this.app, markdown, this.dom.previewEl, '', this);
		this.dom.previewEl.show();
	}

	/** 创建流式预览处理器：节流刷新原始文本，结束后由 renderPreview 渲染为 Markdown */
	private createStreamHandler(): (delta: string) => void {
		this.streamBuffer = '';
		this.dom.previewEl.empty();
		this.dom.previewEl.show();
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
		this.setBusy(true);
		this.clearError();
		this.dom.saveButtonEl.disabled = true;
		this.dom.editTranscriptButtonEl.disabled = true;
		try {
			await fn(controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
			this.dom.saveButtonEl.disabled = !this.lastResult;
			this.dom.editTranscriptButtonEl.disabled = !this.lastResult;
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
		this.danmakuText = null;
		this.chapters = [];
		this.existingSummaryPolicy = null;
		this.isBatchRun = false;
		this.queueItems = [];
		this.queuePanel.render(this.queueItems);
		this.dom.metaEl.hide();
		this.dom.metaEl.empty();
		this.dom.previewEl.hide();
		this.dom.previewEl.empty();
		this.dom.ankiButtonEl.disabled = true;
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
				this.queueItems = bvids.map((bvid) => ({ bvid, status: 'pending' as const }));
				this.queuePanel.render(this.queueItems);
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
		this.setStatus('summarize');
		this.renderMeta(meta, subtitle, [], [], null);
		await this.summarizeAndFinish(meta, subtitle, notes, signal);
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
		this.tracks = tracks;
		this.chapters = chapters;
		this.pages = resource.pages;
		this.activePageCid = resource.cid;
		this.renderMeta(resource.meta, subtitle, tracks, resource.pages, resource.cid);
		await this.fetchDanmakuFor(resource.cid, notes, signal);
		await this.summarizeAndFinish(resource.meta, subtitle, notes, signal);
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
					this.setQueueItem(bvid, { status: 'running' });
					await this.runBatchItem(
						bvid,
						t('batchProgressTemplate', { current: index, total: bvids.length }),
						signal,
					);
					this.setQueueItem(bvid, { status: 'done' });
				} catch (error) {
					if (error instanceof CancelledError) throw error;
					this.setQueueItem(bvid, { status: 'failed', message: describeError(error) });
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
		this.tracks = tracks;
		this.chapters = chapters;
		this.pages = resource.pages;
		this.activePageCid = resource.cid;
		this.setQueueItem(bvid, { title: resource.meta.title });
		this.renderMeta(resource.meta, subtitle, tracks, resource.pages, resource.cid);
		await this.fetchDanmakuFor(resource.cid, notes, signal);
		// 批量条目自动保存时不打开笔记，避免一次批量刷出大量标签页
		await this.summarizeAndFinish(resource.meta, subtitle, notes, signal, { openNote: false });
	}

	/** 更新批量队列单项状态并刷新面板 */
	private setQueueItem(bvid: string, patch: Partial<QueueItem>): void {
		const item = this.queueItems.find((candidate) => candidate.bvid === bvid);
		if (!item) return;
		Object.assign(item, patch);
		this.queuePanel.render(this.queueItems);
	}

	/** 重试批量中失败的一项（「应用到全部」策略同样生效） */
	private async retryQueueItem(bvid: string): Promise<void> {
		if (this.running) return;
		await this.runTask(async (signal) => {
			try {
				this.setQueueItem(bvid, { status: 'running' });
				await this.runBatchItem(bvid, undefined, signal);
				this.setQueueItem(bvid, { status: 'done' });
				this.setStatus('success', t('statusDoneFull'));
			} catch (error) {
				this.setQueueItem(bvid, { status: 'failed', message: describeError(error) });
				throw error;
			}
		});
		void this.refreshHistory();
	}

	/** 重试批量中全部失败项：共享取消控制器，单条再失败不中断其余重试 */
	private async retryAllFailed(bvids: string[]): Promise<void> {
		if (this.running || bvids.length === 0) return;
		await this.runTask(async (signal) => {
			let ok = 0;
			for (const bvid of bvids) {
				throwIfCancelled(signal);
				try {
					this.setQueueItem(bvid, { status: 'running' });
					await this.runBatchItem(bvid, undefined, signal);
					this.setQueueItem(bvid, { status: 'done' });
					ok++;
				} catch (error) {
					this.setQueueItem(bvid, { status: 'failed', message: describeError(error) });
					if (error instanceof CancelledError) throw error;
					// 单条再失败不中断其余重试；状态与原因已更新到队列面板
				}
			}
			this.setStatus(ok === bvids.length ? 'success' : 'error', t('batchDone', { ok, total: bvids.length }));
		});
		void this.refreshHistory();
	}

	/** 按设置拉取弹幕采样；失败只追加提示，不中断总结流程 */
	private async fetchDanmakuFor(cid: number, notes: string[], signal?: AbortSignal): Promise<void> {
		const settings = this.plugin.settings;
		this.danmakuText = null;
		if (!settings.includeDanmaku) return;
		try {
			this.setStatus('subtitle', t('statusDanmaku'));
			this.danmakuText = await fetchDanmaku(cid, settings.bilibiliCookie, signal);
		} catch (error) {
			if (error instanceof CancelledError) throw error;
			notes.push(t('danmakuFailedNote'));
		}
	}

	private renderMeta(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		tracks: SubtitleTrack[],
		pages: VideoPage[],
		activePageCid: number | null,
	): void {
		this.metaCard.render(meta, subtitle, tracks, pages, activePageCid);
	}

	/** 切换分P：重新获取该分P的字幕轨道与看点并重新总结 */
	private async switchPage(page: VideoPage): Promise<void> {
		if (this.running || !this.lastResult) return;
		if (page.cid === this.activePageCid) return;
		const meta = this.lastResult.meta;
		const settings = this.plugin.settings;
		const notes: string[] = [];
		await this.runTask(async (signal) => {
			this.setStatus('subtitle');
			const { tracks, chapters } = await fetchSubtitleTracks(meta.bvid, page.cid, settings.bilibiliCookie, signal);
			if (tracks.length === 0) {
				throw new BilibiliError(t('errPageNoSubtitle'));
			}
			const picked = pickSubtitleTrack(tracks, settings.subtitleLangPrefs);
			if (!picked) {
				throw new BilibiliError(t('errTrackPick'));
			}
			this.tracks = tracks;
			this.chapters = chapters;
			this.activePageCid = page.cid;
			const subtitle = await fetchSubtitleContent(picked, signal);
			this.renderMeta(meta, subtitle, tracks, this.pages, this.activePageCid);
			await this.fetchDanmakuFor(page.cid, notes, signal);
			await this.summarizeAndFinish(meta, subtitle, notes, signal);
		});
	}

	/** 切换字幕轨道：复用已获取的元数据与看点，重新下载字幕并重新总结 */
	private async switchTrack(track: SubtitleTrack): Promise<void> {
		if (this.running || !this.lastResult) return;
		if (track.lan === this.lastResult.subtitle.trackLan) return;
		const meta = this.lastResult.meta;
		const notes: string[] = [];
		await this.runTask(async (signal) => {
			this.setStatus('subtitle');
			const subtitle = await fetchSubtitleContent(track, signal);
			this.renderMeta(meta, subtitle, this.tracks, this.pages, this.activePageCid);
			await this.summarizeAndFinish(meta, subtitle, notes, signal);
		});
	}

	/**
	 * 总结阶段共用流程：生成（流式可选）→ 时间戳链接化 → 预览 → 状态 →（自动）保存 → 历史。
	 * options.openNote 为 false 时（批量条目）自动保存不打开笔记。
	 * 并发批量（并发度 >1）中不使用流式预览：多个任务的增量会互相交错混入同一预览区。
	 */
	private async summarizeAndFinish(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		notes: string[],
		signal?: AbortSignal,
		options?: { openNote?: boolean },
	): Promise<void> {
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
			danmaku: this.danmakuText ?? undefined,
			chapters: this.chapters,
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

		const result: SummaryResult = {
			meta,
			subtitle,
			// 手动转写无视频链接时跳过时间戳链接化
			summary: meta.url ? linkifyTimestamps(outcome.summary, meta.url, meta.duration) : outcome.summary,
			notes,
			usage: outcome.usage,
		};
		this.lastResult = result;
		await this.renderPreview();
		this.dom.saveButtonEl.disabled = false;
		this.dom.ankiButtonEl.disabled = false;
		this.setStatus('success', t('statusDoneFull'));

		if (settings.autoSave) {
			await this.save({ openNote: options?.openNote, result });
		}
		// 批量路径在队列结束后统一刷新历史，避免每条完成都全库扫描
		if (!this.isBatchRun) {
			void this.refreshHistory();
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
		this.dom.saveButtonEl.disabled = true;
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
			this.dom.saveButtonEl.disabled = false;
		}
	}

	/** 从 vault 派生并渲染最近总结历史（跨会话可用；条目数由设置控制） */
	private async refreshHistory(): Promise<void> {
		try {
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
		this.dom.ankiButtonEl.disabled = true;
		try {
			const cards = parseAnkiCards(this.lastResult.summary);
			if (cards.length === 0) {
				new Notice(t('noticeAnkiEmpty'));
				return;
			}
			const path = await saveAnkiCsv(this.app, this.plugin.settings, this.lastResult.meta, buildAnkiCsv(cards));
			new Notice(t('noticeAnkiSaved', { path }));
		} catch (error) {
			new Notice(`${t('errAnkiPrefix')}${describeError(error)}`, 8000);
		} finally {
			this.dom.ankiButtonEl.disabled = !this.lastResult || this.running;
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
