/**
 * 批量总结流程（编排层的一部分，无 DOM）：批量队列驱动、单条任务与失败重试。
 * 从 SummaryRunner 抽出：批量逻辑自成一体，依赖经 BatchFlowDeps 注入，
 * 与单视频流程解耦后，批量路径的改动不再需要通读整个编排层。
 */
import { t } from '../i18n';
import type {
	AiSummarySettings,
	SummaryStage,
	SubtitleResult,
	VideoChapter,
	SubtitleTrack,
} from '../types';
import type { RunContext } from './summary-runner';
import type { SummaryRunnerEvents } from './summary-runner';
import { CancelledError, throwIfCancelled } from '../utils/net';
import { describeError } from '../utils/text';
import { fetchResourceByBvid } from '../services/bilibili';
import type { VideoResource } from '../services/bilibili';
import { BatchQueueState, runBatchQueue } from '../services/queue';
import type { SaveOutcome } from '../services/markdown';

/** 批量流程依赖的编排层能力（由 SummaryRunner 注入） */
export interface BatchFlowDeps {
	settings: () => AiSummarySettings;
	queueState: BatchQueueState;
	events: SummaryRunnerEvents;
	setStage: (stage: SummaryStage, detail?: string) => void;
	/** 拉取条目弹幕（失败写 notes，不中断流程） */
	fetchDanmaku: (cid: number, notes: string[], signal?: AbortSignal) => Promise<string | null>;
	/** 由已获取的资源组装条目上下文 */
	contextForResource: (resource: VideoResource, tracks: SubtitleTrack[], chapters: VideoChapter[]) => RunContext;
	/** 生成总结并走保存收尾（批量条目 openNote 恒为 false） */
	summarizeAndFinish: (
		context: RunContext,
		subtitle: SubtitleResult,
		notes: string[],
		signal?: AbortSignal,
		options?: { openNote?: boolean },
	) => Promise<SaveOutcome | null>;
}

/** 批量模式：按设置的并发度处理多个视频，单条失败不中断队列 */
export async function runBatchFlow(
	deps: BatchFlowDeps,
	bvids: string[],
	signal: AbortSignal,
): Promise<void> {
	// 并发度在批量开始时读取，任务中途修改设置不影响本批
	const concurrency = Math.max(1, Math.floor(deps.settings().batchConcurrency || 1));
	const result = await runBatchQueue(
		bvids,
		async (bvid, index) => {
			try {
				deps.queueState.set(bvid, { status: 'running' });
				await runBatchItemFlow(deps, bvid, t('batchProgressTemplate', { current: index, total: bvids.length }), signal);
				deps.queueState.set(bvid, { status: 'done' });
			} catch (error) {
				if (error instanceof CancelledError) throw error;
				deps.queueState.set(bvid, { status: 'failed', message: describeError(error) });
				throw error;
			}
		},
		signal,
		concurrency,
	);

	deps.setStage(result.ok === 0 ? 'error' : 'success', t('batchDone', { ok: result.ok, total: result.total }));
	if (result.failures.length > 0) {
		deps.events.onError?.(
			t('batchFailuresTemplate', {
				list: result.failures
					.map((failure) => `${failure.bvid}${t('messageSuffix')}${failure.message}`)
					.join('\n'),
			}),
		);
	}
	deps.events.onHistoryStale?.();
}

/** 批量单条任务：获取资源 → 弹幕 → 总结（自动保存）；条目数据只放本地上下文，并发中互不覆盖 */
export async function runBatchItemFlow(
	deps: BatchFlowDeps,
	bvid: string,
	progress: string | undefined,
	signal?: AbortSignal,
): Promise<void> {
	const settings = deps.settings();
	const { resource, subtitle, tracks, chapters } = await fetchResourceByBvid(
		bvid,
		settings.bilibiliCookie,
		settings.subtitleLangPrefs,
		(stage) => deps.setStage(stage, progress),
		signal,
		undefined,
		settings.subtitleMergeMode === 'merge',
	);
	// 条目数据只放进本地上下文：并发批量中其他条目也在跑，写共享字段会互相覆盖
	const notes: string[] = [];
	const context = deps.contextForResource(resource, tracks, chapters);
	deps.queueState.set(bvid, { title: resource.meta.title });
	deps.events.onMeta?.(context, subtitle);
	context.danmaku = await deps.fetchDanmaku(resource.cid, notes, signal);
	// 批量条目自动保存时不打开笔记，避免一次批量刷出大量标签页；保存路径记入队列条目供点击打开
	const outcome = await deps.summarizeAndFinish(context, subtitle, notes, signal, { openNote: false });
	if (outcome) {
		deps.queueState.set(bvid, { notePath: outcome.path });
	}
}

/** 重试批量中失败的一项（「应用到全部」策略同样生效）；返回是否重试成功 */
export async function retryQueueItemFlow(
	deps: BatchFlowDeps,
	bvid: string,
	signal: AbortSignal,
): Promise<boolean> {
	deps.events.onBatchMode?.(false);
	try {
		deps.queueState.set(bvid, { status: 'running' });
		await runBatchItemFlow(deps, bvid, undefined, signal);
		deps.queueState.set(bvid, { status: 'done' });
		deps.setStage('success', t('statusDoneFull'));
		return true;
	} catch (error) {
		deps.queueState.set(bvid, { status: 'failed', message: describeError(error) });
		throw error;
	}
}

/** 重试批量中全部失败项：共享取消控制器，单条再失败不中断其余重试 */
export async function retryAllFailedFlow(deps: BatchFlowDeps, signal: AbortSignal): Promise<void> {
	const bvids = deps.queueState.failedBvids();
	if (bvids.length === 0) return;
	let ok = 0;
	// 逐条重试按顺序进行，步骤条可如实反映当前条目的阶段
	deps.events.onBatchMode?.(false);
	for (const bvid of bvids) {
		throwIfCancelled(signal);
		try {
			deps.queueState.set(bvid, { status: 'running' });
			await runBatchItemFlow(deps, bvid, undefined, signal);
			deps.queueState.set(bvid, { status: 'done' });
			ok++;
		} catch (error) {
			deps.queueState.set(bvid, { status: 'failed', message: describeError(error) });
			if (error instanceof CancelledError) throw error;
			// 单条再失败不中断其余重试；状态与原因已更新到队列面板
		}
	}
	deps.setStage(ok === bvids.length ? 'success' : 'error', t('batchDone', { ok, total: bvids.length }));
}
