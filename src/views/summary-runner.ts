/**
 * 总结页的流程编排层（无 DOM）：取字幕 → 总结 → 保存，以及批量队列、分P / 字幕轨道切换与失败重试。
 * 视图（SummaryView）只负责收集页面输入、把事件渲染到 DOM；需要界面的交互
 * （「已有总结」弹窗、提示、剪贴板、打开笔记）经宿主回调注入，因此本模块可以在 Node 测试环境里用桩完整跑通。
 * 批量流程见 runner-batch.ts，保存与复制流程见 runner-save.ts。
 */
import type { App } from 'obsidian';
import { t } from '../i18n';
import { isMergeMode } from '../types';
import type {
	AiSummarySettings,
	SubtitleResult,
	SummaryResult,
	SummaryStage,
	SubtitleTrack,
	VideoChapter,
	VideoMeta,
	VideoPage,
} from '../types';
import { CancelledError } from '../utils/net';
import { describeError, formatError } from '../utils/text';
import { fetchSubtitleContent, fetchSubtitleForCid, parsePageParam, withPageMeta } from '../services/bilibili';
import type { VideoResource } from '../services/bilibili';
import { fetchDanmaku, resolveDanmakuSampleLimit } from '../services/danmaku';
import { getConfigError, toChatParams } from '../services/openai-client';
import { BatchQueueState, resolveBatchBvids } from '../services/queue';
import type { QueueItem } from '../services/queue';
import type { SaveOutcome, ExistingSummaryChoice } from '../services/markdown';
import type { ExistingSummaryAnswer } from '../ui/ConfirmModal';
import { processVideoItem, runManualFlow, runSingleFlow, type RunnerDeps } from './runner-entry';
import { copyResultFlow, saveResultFlow } from './runner-save';
import type { SaveFlowDeps } from './runner-save';
import { retryAllFailedFlow, retryQueueItemFlow, runBatchFlow } from './runner-batch';
import type { BatchFlowDeps } from './runner-entry';
import { summarizeAndFinishFlow } from './runner-finish';
import type { FinishFlowDeps } from './runner-finish';
import type { SummaryMode } from './summary-dom';

/**
 * 一次总结任务的条目上下文：视频元数据、分P、字幕轨道、看点随具体条目显式传递。
 * 不放在编排层的共享字段上——并发批量的多个条目共用字段会互相覆盖
 * （例如弹幕请求等待期间，另一条目的看点会写进来，被本条目的总结读走）。
 */
export interface RunContext {
	/** 视频元数据（多P视频已按分P调整链接，见 withPageMeta） */
	meta: VideoMeta;
	/** 当前总结的分P（单P视频与手动转写为 null） */
	page: VideoPage | null;
	tracks: SubtitleTrack[];
	pages: VideoPage[];
	/** 当前分P的 cid（元数据卡片高亮；手动转写为 null） */
	activePageCid: number | null;
	chapters: VideoChapter[];
	/** 本条目使用的弹幕采样文本（未启用或获取失败为 null）；同一视频换字幕轨道时复用 */
	danmaku: string | null;
	/** 字幕轨道合并模式开启（设置项；决定轨道 chip 是否多选交互） */
	mergeMode: boolean;
	/** 合并模式下用户手动勾选的轨道（lan 列表，按勾选顺序）；null 表示按语言优先级自动选轨 */
	selectedTracks: string[] | null;
}

/** 启动一次总结的输入（视图从页面控件收集后传入） */
export interface RunRequest {
	mode: SummaryMode;
	/** 视频模式：链接 / BV 号（可多个，一次批量总结） */
	input: string;
	/** 手动模式：粘贴的转写文本与可选的标题、链接 */
	transcript: string;
	title: string;
	url: string;
	/** 「编辑字幕」转入手动模式时的来源视频元数据：总结仍归属原视频 */
	sourceMeta: VideoMeta | null;
}

/** 编排层依赖的外部能力：vault 访问与需要界面的交互 */
export interface SummaryRunnerHost {
	app: App;
	/** 当前设置（每次使用时读取） */
	settings: () => AiSummarySettings;
	/** 「已有总结」询问（视图用弹窗实现）；allowApplyAll 为真时可返回「应用到全部」 */
	askExistingSummary: (latestPath: string, count: number, newSummary: string, allowApplyAll: boolean) => Promise<ExistingSummaryAnswer>;
	/** 用户提示（Notice） */
	notify: (message: string, timeout?: number) => void;
	/** 把总结 Markdown 写入剪贴板；不可用时抛错 */
	copyToClipboard: (text: string) => Promise<void>;
	/** 在新标签页打开笔记 */
	openNote: (path: string) => Promise<void>;
	/** 跨会话恢复的队列条目（插件 data.json 持久化）；为空表示无历史队列 */
	persistedQueue?: readonly QueueItem[];
	/** 队列变化时的持久化回调（写入插件 data.json，跨会话续跑） */
	onQueuePersist?: (items: readonly QueueItem[]) => void;
}

/** 编排层向视图发出的事件；视图据此更新页面，不参与流程决策 */
export interface SummaryRunnerEvents {
	/** 阶段与状态详情变化 */
	onStage?: (stage: SummaryStage, detail?: string) => void;
	/** 任务开始 / 结束（运行中输入控件锁定、主按钮变为取消） */
	onBusy?: (busy: boolean) => void;
	/** 显示错误信息；传 null 表示清除 */
	onError?: (message: string | null) => void;
	/** 新任务开始：清空上一轮的结果展示 */
	onReset?: () => void;
	/** 取到条目的元数据与字幕：展示元信息卡片 */
	onMeta?: (context: RunContext, subtitle: SubtitleResult) => void;
	/** 产生了新的总结结果：展示预览 */
	onResult?: (result: SummaryResult) => void;
	/** 流式输出的开始、增量与结束（总结完成、失败或取消时都会结束） */
	onStreamStart?: () => void;
	onDelta?: (delta: string) => void;
	onStreamEnd?: () => void;
	/** 队列条目变化：重绘队列面板 */
	onQueue?: (items: readonly QueueItem[]) => void;
	/** 批量模式开关：批量进度由队列面板展示，步骤条让位 */
	onBatchMode?: (batch: boolean) => void;
	/** 一次任务外壳开始：步骤条从空白开始 */
	onTaskStart?: () => void;
	/** 有笔记写入：历史面板需要刷新 */
	onHistoryStale?: () => void;
}

export class SummaryRunner {
	private readonly host: SummaryRunnerHost;
	private readonly events: SummaryRunnerEvents;
	private readonly queueState: BatchQueueState;
	private running = false;
	private abortController: AbortController | null = null;
	private lastResult: SummaryResult | null = null;
	/** 当前展示结果对应的条目上下文（随结果一起切换），供分P / 轨道切换使用 */
	private displayed: RunContext | null = null;
	/** 最近一次保存的笔记路径（「打开笔记」使用）；只有保存的是当前展示的结果时才更新 */
	private lastSavedPath: string | null = null;
	private stage: SummaryStage = 'idle';
	private stageDetail = '';
	/** 并发批量中串行化「已有总结」询问：前一次弹窗关闭后才弹出下一次，避免弹窗叠加 */
	private existingSummaryAsk: Promise<void> = Promise.resolve();
	/** 「应用到全部」策略：批量中首次选择后不再询问；新任务开始时重置 */
	private existingSummaryPolicy: ExistingSummaryChoice | null = null;
	/** 当前是否处于批量任务（决定更新询问是否提供「应用到全部」、是否禁用流式预览） */
	private isBatchRun = false;

	constructor(host: SummaryRunnerHost, events: SummaryRunnerEvents = {}) {
		this.host = host;
		this.events = events;
		this.queueState = new BatchQueueState((items) => {
			this.events.onQueue?.(items);
			// 持久化供跨会话续跑：running 状态在恢复时回退为 pending，不落盘中间态
			host.onQueuePersist?.(items.filter((item) => item.status !== 'running'));
		});
		// 跨会话恢复的队列：done 保留笔记路径、failed 保留原因，运行中的任务回退为待处理
		if (host.persistedQueue && host.persistedQueue.length > 0) {
			this.queueState.restore(host.persistedQueue);
		}
	}

	get busy(): boolean {
		return this.running;
	}

	/** 当前展示的总结结果（新任务开始时清空） */
	get result(): SummaryResult | null {
		return this.lastResult;
	}

	/** 当前展示结果对应的条目上下文；没有结果时为 null */
	get context(): RunContext | null {
		return this.displayed;
	}

	/** 最近一次保存的笔记路径 */
	get savedPath(): string | null {
		return this.lastSavedPath;
	}

	get currentStage(): SummaryStage {
		return this.stage;
	}

	get currentStageDetail(): string {
		return this.stageDetail;
	}

	/** 批量队列状态 */
	get queue(): BatchQueueState {
		return this.queueState;
	}

	/** 当前是否处于批量任务（批量期间步骤条让位给队列面板） */
	get batchRun(): boolean {
		return this.isBatchRun;
	}

	/** 取消进行中的任务 */
	cancel(): void {
		this.abortController?.abort();
	}

	/**
	 * 外部（Sync 等）修改了持久化队列：空闲时同步队列状态（运行中不打断，
	 * 任务结束后由下一次保存自然收敛）。不重建编排层——展示结果等状态得以延续。
	 */
	syncPersistedQueue(items: readonly QueueItem[]): void {
		if (this.running) return;
		this.queueState.restore(items);
	}

	/** 恢复上次未完成的批量队列（跨会话续跑）：重跑待处理项；运行中或队列为空时为无操作 */
	async resumePersistedQueue(): Promise<void> {
		if (this.running) return;
		const pending = this.queueState.list.filter((item) => item.status === 'pending');
		if (pending.length === 0) return;
		await this.runTask(async (signal) => {
			this.isBatchRun = true;
			this.events.onBatchMode?.(true);
			await runBatchFlow(this.createBatchDeps(), pending.map((item) => item.bvid), signal);
			// 恢复完成后清空持久化队列，避免下次启动再次恢复
			this.host.onQueuePersist?.([]);
		});
	}

	/** 主入口：视频链接（支持多链接批量）或手动转写 → AI 总结 →（自动）保存 */
	async run(request: RunRequest): Promise<void> {
		const configProblem = getConfigError(toChatParams(this.settings()));
		if (configProblem) {
			this.events.onError?.(formatError('errConfigPrefix', configProblem));
			this.setStage('error');
			return;
		}

		// 新任务的起始状态：清空上次结果与队列
		this.lastResult = null;
		this.displayed = null;
		this.lastSavedPath = null;
		this.existingSummaryPolicy = null;
		this.isBatchRun = false;
		this.queueState.reset();
		this.events.onReset?.();
		this.events.onBatchMode?.(false);

		await this.runTask(async (signal) => {
			if (request.mode === 'manual') {
				await this.runManual(request, signal);
				return;
			}
			const input = request.input.trim();
			if (!input) {
				this.events.onError?.(t('errEmptyInput'));
				this.setStage('error', t('errEmptyInputStatus'));
				return;
			}
			this.setStage('parse');
			// 提取全部候选（BV 号 / 短链 / av 号）并展开去重；多于一个时进入批量模式
			const bvids = await resolveBatchBvids(input, signal);
			if (bvids.length > 1) {
				this.isBatchRun = true;
				this.events.onBatchMode?.(true);
				this.queueState.start(bvids);
				await runBatchFlow(this.createBatchDeps(), bvids, signal);
			} else {
				const bvid = bvids[0] ?? input;
				// 单视频流程保留 URL 中的 ?p=N 分P意图；批量流程按 BV 号组织队列，不解析分P
				const pageNumber = parsePageParam(input) ?? undefined;
				await this.runSingle(bvid, signal, pageNumber);
			}
		});
	}

	/** 切换分P：重新获取该分P的字幕轨道与看点并重新总结 */
	async switchPage(page: VideoPage): Promise<void> {
		const source = this.lastResult?.meta;
		const pages = this.displayed?.pages;
		if (this.running || !source || !pages) return;
		if (page.cid === this.displayed?.activePageCid) return;
		const settings = this.settings();
		await this.runTask(async (signal) => {
			this.setStage('subtitle');
			// 勾选轨道沿用当前展示结果的设定（分P切换不重置用户的手动选择）
			const selectedTracks = this.displayed?.selectedTracks ?? null;
			// 链接按新分P重建（落到该分P而不是 P1）；可对已调整过的元数据重复调用
			const context: RunContext = {
				meta: withPageMeta(source, page),
				page,
				tracks: [],
				pages,
				activePageCid: page.cid,
				chapters: [],
				danmaku: null,
				mergeMode: isMergeMode(settings.subtitleMergeMode),
				selectedTracks,
			};
			await processVideoItem(
				this.createRunnerDeps(),
				{
					context,
					danmakuCid: page.cid,
					fetcher: async () =>
						fetchSubtitleForCid(
							source.bvid,
							page.cid,
							settings.bilibiliCookie,
							settings.subtitleLangPrefs,
							isMergeMode(settings.subtitleMergeMode),
							signal,
							selectedTracks,
						),
				},
				signal,
			);
		});
	}

	/**
	 * 切换字幕轨道（单轨道模式）：复用已获取的元数据、弹幕采样与看点，
	 * 重新下载字幕并重新总结；点击当前轨道为无操作。
	 * 合并模式下的轨道 chip 交互见 toggleTrackMerged。
	 */
	async switchTrack(track: SubtitleTrack): Promise<void> {
		const shown = this.displayed;
		if (this.running || !this.lastResult || !shown) return;
		if (shown.mergeMode) return;
		if (this.lastResult.subtitle.trackLan === track.lan) return;
		// 同一视频换轨道：复用当前展示结果已取到的弹幕采样，不重新请求
		const context: RunContext = { ...shown };
		await this.runTask(async (signal) => {
			this.setStage('subtitle');
			const subtitle = await fetchSubtitleContent(track, signal);
			this.events.onMeta?.(context, subtitle);
			await this.summarizeAndFinish(context, subtitle, [], signal);
		});
	}

	/**
	 * 合并模式下勾选 / 取消轨道（chip 多选交互）：按点击顺序维护参与合并的轨道，
	 * 取消全部则回退为按语言优先级自动选轨；重新获取合并字幕并重新总结。
	 * 运行中或没有结果时忽略。
	 */
	async toggleTrackMerged(lan: string): Promise<void> {
		const shown = this.displayed;
		if (this.running || !this.lastResult || !shown || !shown.mergeMode) return;
		// 合并模式只出现在 bilibili 条目（必有 cid）；无 cid 的条目直接短路，不做无效请求
		const cid = shown.activePageCid;
		if (!cid) return;
		const current = shown.selectedTracks ?? null;
		const next = current && current.includes(lan)
			? current.filter((item) => item !== lan)
			: [...(current ?? []), lan];
		// 取消全部：回退自动选轨
		const selectedTracks = next.length > 0 ? next : null;
		if ((current ?? null) === selectedTracks) return;
		const context: RunContext = { ...shown, selectedTracks };
		await this.runTask(async (signal) => {
			this.setStage('subtitle');
			await processVideoItem(
				this.createRunnerDeps(),
				{
					context,
					danmakuCid: cid,
					skipDanmaku: true,
					fetcher: async () =>
						fetchSubtitleForCid(
							shown.meta.bvid,
							cid,
							this.settings().bilibiliCookie,
							this.settings().subtitleLangPrefs,
							true,
							signal,
							selectedTracks,
						),
				},
				signal,
			);
		});
	}

	/** 重试批量中失败的一项（「应用到全部」策略同样生效） */
	async retryQueueItem(bvid: string): Promise<void> {
		if (this.running) return;
		await this.runTask(async (signal) => {
			// 单条重试回归单视频流程，步骤条恢复展示；单条失败状态已更新到队列面板
			await retryQueueItemFlow(this.createBatchDeps(), bvid, signal);
		});
		this.events.onHistoryStale?.();
	}

	/** 重试批量中全部失败项：共享取消控制器，单条再失败不中断其余重试 */
	async retryAllFailed(): Promise<void> {
		if (this.running) return;
		await this.runTask(async (signal) => {
			await retryAllFailedFlow(this.createBatchDeps(), signal);
		});
		this.events.onHistoryStale?.();
	}

	/** 手动保存当前展示的结果（结果卡片工具栏的「保存到 vault」）；返回保存结果 */
	async saveCurrent(): Promise<SaveOutcome | null> {
		if (!this.lastResult || this.running) return null;
		return this.save(this.lastResult, {});
	}

	/** 复制当前展示的结果（标题 + 正文）到剪贴板；失败给出提示并返回 false */
	async copyCurrent(): Promise<boolean> {
		const result = this.lastResult;
		if (!result) return false;
		return copyResultFlow(this.createSaveDeps(), result);
	}

	private settings(): AiSummarySettings {
		return this.host.settings();
	}

	/** 批量流程依赖注入：单视频的全部能力 + 队列状态 */
	private createBatchDeps(): BatchFlowDeps {
		return { ...this.createRunnerDeps(), queueState: this.queueState };
	}

	/** 保存流程依赖注入 */
	private createSaveDeps(): SaveFlowDeps {
		return {
			host: this.host,
			events: this.events,
			settings: () => this.settings(),
			setStage: (stage, detail) => this.setStage(stage, detail),
			askExistingSummarySerialized: (latestPath, count) => this.askExistingSummarySerialized(latestPath, count),
		};
	}

	/** 统一任务外壳：接管取消控制器、忙碌态与错误处理；fn 通过 signal 感知取消 */
	private async runTask(fn: (signal: AbortSignal) => Promise<void>): Promise<void> {
		const controller = new AbortController();
		this.abortController = controller;
		this.events.onTaskStart?.();
		this.setBusy(true);
		this.events.onError?.(null);
		try {
			await fn(controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
		}
	}

	private setBusy(busy: boolean): void {
		this.running = busy;
		this.events.onBusy?.(busy);
	}

	private setStage(stage: SummaryStage, detail?: string): void {
		this.stage = stage;
		this.stageDetail = detail ?? '';
		this.events.onStage?.(stage, detail);
	}

	/** 统一处理任务的失败：取消视为中性状态，其余展示错误 */
	private handleTaskError(error: unknown): void {
		// 流式中途中止：通知视图移除闪烁光标，保留已生成的部分文本
		this.events.onStreamEnd?.();
		if (error instanceof CancelledError) {
			this.setStage('cancelled');
			return;
		}
		this.events.onError?.(describeError(error));
		this.setStage('error');
	}

	/** 手动转写流程：跳过 Bilibili 抓取，直接对粘贴的文本生成总结 */
	private async runManual(request: RunRequest, signal: AbortSignal): Promise<void> {
		await runManualFlow(
			this.createRunnerDeps(),
			{ transcript: request.transcript, title: request.title, url: request.url, sourceMeta: request.sourceMeta },
			signal,
		);
	}

	/** 单视频全流程；pageNumber 为输入 URL 中 ?p= 指定的分P */
	private async runSingle(bvid: string, signal?: AbortSignal, pageNumber?: number): Promise<void> {
		await runSingleFlow(this.createRunnerDeps(), bvid, signal, pageNumber);
	}

	/** 流程依赖注入：单视频、批量与分P切换共用（批量附加 queueState） */
	private createRunnerDeps(): RunnerDeps {
		return {
			settings: () => this.settings(),
			events: this.events,
			setStage: (stage, detail) => this.setStage(stage, detail),
			fetchDanmaku: (cid, notes, signal) => this.fetchDanmaku(cid, notes, signal),
			contextForResource: (resource, tracks, chapters) => this.contextForResource(resource, tracks, chapters),
			summarizeAndFinish: (context, subtitle, notes, signal, options) =>
				this.summarizeAndFinish(context, subtitle, notes, signal, options),
		};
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
			danmaku: null,
			mergeMode: this.settings().subtitleMergeMode === 'merge',
			selectedTracks: null,
		};
	}

	/**
	 * 按设置拉取弹幕采样；返回采样文本（未启用或获取失败为 null）。
	 * 失败把说明写进 notes，不中断总结流程。
	 */
	private async fetchDanmaku(cid: number, notes: string[], signal?: AbortSignal): Promise<string | null> {
		const settings = this.settings();
		if (!settings.includeDanmaku) return null;
		try {
			this.setStage('subtitle', t('statusDanmaku'));
			return await fetchDanmaku(cid, settings.bilibiliCookie, signal, resolveDanmakuSampleLimit(settings.danmakuSampleLimit));
		} catch (error) {
			if (error instanceof CancelledError) throw error;
			notes.push(t('danmakuFailedNote'));
			return null;
		}
	}

	/**
	 * 总结阶段共用流程（收尾逻辑见 runner-finish.ts）：生成（流式可选）→ 时间戳链接化（可选）
	 * → 结果事件 → 状态 →（自动）保存 → 历史。context（含弹幕）与 notes 属于本次总结的条目；
	 * 展示状态随结果一起切换。options.openNote 为 false 时（批量条目）自动保存不打开笔记。
	 * 并发批量（并发度 >1）中不使用流式预览：多个任务的增量会互相交错混入同一预览区。
	 */
	private async summarizeAndFinish(
		context: RunContext,
		subtitle: SubtitleResult,
		notes: string[],
		signal?: AbortSignal,
		options: { openNote?: boolean } = {},
	): Promise<SaveOutcome | null> {
		return summarizeAndFinishFlow(this.createFinishDeps(), context, subtitle, notes, signal, options);
	}

	/** 总结收尾流程依赖注入 */
	private createFinishDeps(): FinishFlowDeps {
		return {
			settings: () => this.settings(),
			effectiveConcurrency: () => this.effectiveConcurrency(),
			isBatchRun: () => this.isBatchRun,
		setStage: (stage, detail) => this.setStage(stage, detail),
		notify: (message) => this.host.notify(message),
		events: this.events,
			createStreamHandler: () => this.createStreamHandler(),
			save: (result, options) => this.save(result, options),
			copyResult: (result) => copyResultFlow(this.createSaveDeps(), result),
			// 结果就绪：记录展示状态（结果引用、条目上下文、保存路径复位）
			presentResult: (result, context) => {
				this.lastResult = result;
				this.lastSavedPath = null;
				this.displayed = context;
			},
		};
	}

	/** 创建流式输出回调：开始时通知视图进入流式展示，增量原样转发（节流由视图负责） */
	private createStreamHandler(): (delta: string) => void {
		this.events.onStreamStart?.();
		return (delta) => this.events.onDelta?.(delta);
	}

	/**
	 * 保存总结到 Vault（检测已有总结并按设置的冲突策略处理）；返回保存结果。
	 * options.openNote 为 false 时不自动打开笔记（批量条目）；其余场景受「保存后打开笔记」设置控制。
	 */
	private async save(result: SummaryResult, options: { openNote?: boolean }): Promise<SaveOutcome | null> {
		const outcome = await saveResultFlow(this.createSaveDeps(), result, options);
		if (outcome && result === this.lastResult) this.lastSavedPath = outcome.path;
		return outcome;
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
			const answer = await this.host.askExistingSummary(
				latestPath,
				count,
				// 更新前预览：本次生成的总结正文（弹窗与旧笔记正文区域对比）
				this.lastResult?.summary ?? '',
				this.isBatchRun,
			);
			if (answer.applyAll) this.existingSummaryPolicy = answer.choice;
			return answer.choice;
		} finally {
			resolveCurrent();
		}
	}

	/** 生效的批量并发度（设置钳制到 ≥1） */
	private effectiveConcurrency(): number {
		return Math.max(1, Math.floor(this.settings().batchConcurrency || 1));
	}
}
