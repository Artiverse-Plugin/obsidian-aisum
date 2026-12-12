/**
 * 总结收尾流程（编排层的一部分，无 DOM）：生成 → 时间戳链接化 → 结果事件 →（自动）保存 → 历史。
 * 从 SummaryRunner 抽出：生成参数组装与结果组装的改动不必通读整个编排层。
 */
import { t } from '../i18n';
import type { AiSummarySettings, SummaryResult, SummaryStage, SubtitleResult } from '../types';
import type { RunContext } from './summary-runner';
import { linkifyTimestamps } from '../utils/text';
import { splitTranscript, summarizeVideo } from '../services/llm';
import type { SaveOutcome } from '../services/markdown';

/** 总结收尾流程依赖的编排层能力（由 SummaryRunner 注入） */
export interface FinishFlowDeps {
	settings: () => AiSummarySettings;
	/** 当前批量并发度（决定是否禁用流式预览） */
	effectiveConcurrency: () => number;
	/** 是否处于批量任务（批量期间禁用流式预览） */
	isBatchRun: () => boolean;
	setStage: (stage: SummaryStage, detail?: string) => void;
	/** 提示条（成本预估等一次性告知） */
	notify: (message: string) => void;
	events: {
		onResult?: (result: SummaryResult) => void;
		onStreamStart?: () => void;
		onDelta?: (delta: string) => void;
		onStreamEnd?: () => void;
		onHistoryStale?: () => void;
	};
	createStreamHandler: () => (delta: string) => void;
	save: (result: SummaryResult, options: { openNote?: boolean }) => Promise<SaveOutcome | null>;
	copyResult: (result: SummaryResult) => Promise<boolean>;
	/** 结果就绪：编排层记录展示状态（结果引用、条目上下文、保存路径复位） */
	presentResult: (result: SummaryResult, context: RunContext) => void;
}

/**
 * 生成总结并走保存收尾；context（含弹幕）与 notes 属于本次总结的条目；
 * 展示状态随结果一起切换。options.openNote 为 false 时（批量条目）自动保存不打开笔记。
 * 并发批量（并发度 >1）中不使用流式预览：多个任务的增量会互相交错混入同一预览区。
 */
export async function summarizeAndFinishFlow(
	deps: FinishFlowDeps,
	context: RunContext,
	subtitle: SubtitleResult,
	notes: string[],
	signal?: AbortSignal,
	options: { openNote?: boolean } = {},
): Promise<SaveOutcome | null> {
	const { meta, page } = context;
	const settings = deps.settings();
	// 长字幕成本预估：预估分段数明显大于 1 时，提前告知本次将发起的模型调用次数
	// （分段提炼 estimatedChunks 次 + 汇总 1 次；要点合并后仍超限时还会叠加压缩调用）
	const estimatedChunks = splitTranscript(subtitle.text, settings.chunkCharLimit).length;
	if (estimatedChunks > 5) {
		deps.notify(t('costEstimateTemplate', { calls: estimatedChunks + 1, chunks: estimatedChunks }));
	}
	const useStreamPreview = settings.streamOutput && !(deps.isBatchRun() && deps.effectiveConcurrency() > 1);
	const outcome = await summarizeVideo(settings, meta, subtitle.text, {
		onProgress: (progress) => {
			// 进入总结调用即显示「总结中…」；有分段 / 压缩时附带进度详情
			deps.setStage('summarize', progressDetail(progress));
		},
		signal,
		onDelta: useStreamPreview ? deps.createStreamHandler() : undefined,
		danmaku: context.danmaku ?? undefined,
		chapters: context.chapters,
	});
	if (outcome.chunked) {
		notes.push(t('chunkedNote', { count: outcome.chunkCount }));
	}
	if (outcome.mergeLevels > 0) {
		notes.push(t('mergeNote', { count: outcome.chunkCount, levels: outcome.mergeLevels }));
	}
	if (outcome.mergeOverflow) {
		notes.push(t('mergeOverflowNote'));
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
	// 合并多轨道时部分轨道下载失败：如实说明跳过的轨道数
	if (subtitle.mergeFailedTracks) {
		notes.push(t('mergeFailedTrackNote', { count: subtitle.mergeFailedTracks }));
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
	// 流式输出到此结束（视图移除流式样式后再渲染结果）；未启用流式时为空操作
	deps.events.onStreamEnd?.();
	deps.presentResult(result, context);
	deps.events.onResult?.(result);
	deps.setStage('success', t('statusDoneFull'));

	// 自动复制：失败只提示，不影响后续保存
	if (settings.autoCopySummary) await deps.copyResult(result);

	const saveOutcome = settings.autoSave ? await deps.save(result, { openNote: options.openNote }) : null;
	// 批量路径在队列结束后统一刷新历史，避免每条完成都全库扫描
	if (!deps.isBatchRun()) {
		deps.events.onHistoryStale?.();
	}
	return saveOutcome;
}

/** 总结阶段的进度详情：分段提炼 / 要点压缩显示 i/n，汇总生成显示固定文案，单次调用没有详情 */
function progressDetail(progress: { current: number; total: number; phase?: 'distill' | 'merge' | 'final' }): string | undefined {
	if (progress.phase === 'final') return t('statusFinalizing');
	if (progress.total <= 1) return undefined;
	const params = { current: progress.current, total: progress.total };
	return progress.phase === 'merge' ? t('statusMergeTemplate', params) : t('statusSegmentTemplate', params);
}
