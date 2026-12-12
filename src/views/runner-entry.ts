/**
 * 入口流程（编排层的一部分，无 DOM）：手动转写与单视频两条入口的条目组装。
 * 从 SummaryRunner 抽出：入口的改动（如新增输入形态）不必通读整个编排层。
 */
import { t } from '../i18n';
import { isMergeMode } from '../types';
import type {
	AiSummarySettings,
	SubtitleResult,
	SummaryStage,
	SubtitleTrack,
	VideoChapter,
	VideoMeta,
} from '../types';
import type { RunContext } from './summary-runner';
import type { SummaryRunnerEvents } from './summary-runner';
import { fetchResourceByBvid } from '../services/bilibili';
import type { VideoResource } from '../services/bilibili';
import type { BatchQueueState } from '../services/queue';
import type { SaveOutcome } from '../services/markdown';

/** 流程依赖的编排层能力（由 SummaryRunner 注入；批量流程附加 queueState） */
export interface RunnerDeps {
	settings: () => AiSummarySettings;
	events: SummaryRunnerEvents;
	setStage: (stage: SummaryStage, detail?: string) => void;
	/** 拉取条目弹幕（失败写 notes，不中断流程） */
	fetchDanmaku: (cid: number, notes: string[], signal?: AbortSignal) => Promise<string | null>;
	/** 由已获取的资源组装条目上下文 */
	contextForResource: (resource: VideoResource, tracks: SubtitleTrack[], chapters: VideoChapter[]) => RunContext;
	/** 生成总结并走保存收尾 */
	summarizeAndFinish: (
		context: RunContext,
		subtitle: SubtitleResult,
		notes: string[],
		signal?: AbortSignal,
		options?: { openNote?: boolean },
	) => Promise<SaveOutcome | null>;
}

/** 批量流程依赖：单视频流程的全部能力 + 队列状态（批量条目状态流转用） */
export type BatchFlowDeps = RunnerDeps & { queueState: BatchQueueState };

/** 条目资源获取：批量 / 单视频走 fetchResourceByBvid（含 resource）；分P切换走 fetchSubtitleForCid（仅 cid） */
export type ItemFetcher = (signal?: AbortSignal) => Promise<{
	resource?: VideoResource;
	tracks: SubtitleTrack[];
	chapters: VideoChapter[];
	subtitle: SubtitleResult;
}>;

/**
 * 视频条目的公共序列：取资源 → 组装上下文 → 展示元数据 → 弹幕 → 总结收尾。
 * 单视频、批量单条、分P切换共用此序列（fetch 差异经 fetcher 注入），
 * 避免三处复制粘贴导致行为漂移。
 */
export async function processVideoItem(
	deps: RunnerDeps,
	options: {
		fetcher: ItemFetcher;
		context?: RunContext;
		/** 弹幕请求的目标 cid（预构建上下文且 fetcher 不返回 resource 时） */
		danmakuCid?: number;
		/** 跳过弹幕获取：预构建上下文已带弹幕采样（轨道切换复用已取数据） */
		skipDanmaku?: boolean;
		/** 更新队列条目标题（批量条目用） */
		onItemMeta?: (meta: VideoMeta) => void;
		/** 条目展示的进度详情（如「批量 2/5」） */
		progress?: string;
		/** 自动保存后是否打开笔记（批量恒为 false） */
		openNote?: boolean;
	},
	signal?: AbortSignal,
): Promise<SaveOutcome | null> {
	const fetched = await options.fetcher(signal);
	const { resource, tracks, chapters, subtitle } = fetched;
	// 条目数据只放进本地上下文：并发批量中其他条目也在跑，写共享字段会互相覆盖
	const notes: string[] = [];
	// 预构建上下文（分P切换）时沿用其元数据与分P设定，仅回填本次获取的轨道与章节
	const context = options.context ?? deps.contextForResource(resource!, tracks, chapters);
	if (options.context !== undefined) {
		context.tracks = tracks;
		context.chapters = chapters;
	}
	if (resource) options.onItemMeta?.(resource.meta);
	deps.events.onMeta?.(context, subtitle);
	if (!options.skipDanmaku) {
		context.danmaku = await deps.fetchDanmaku(options.danmakuCid ?? resource!.cid, notes, signal);
	}
	return await deps.summarizeAndFinish(context, subtitle, notes, signal, { openNote: options.openNote });
}

/** 手动转写流程：跳过 Bilibili 抓取，直接对粘贴的文本生成总结 */
export async function runManualFlow(
	deps: RunnerDeps,
	request: { transcript: string; title: string; url: string; sourceMeta: VideoMeta | null },
	signal: AbortSignal,
): Promise<void> {
	const transcript = request.transcript.trim();
	if (!transcript) {
		deps.events.onError?.(t('errEmptyTranscript'));
		deps.setStage('error', t('errEmptyTranscript'));
		return;
	}
	// 「编辑字幕」转入时保留来源视频的元数据与 bvid：总结仍归属原视频（可更新同一笔记）
	const source = request.sourceMeta;
	const meta: VideoMeta = {
		bvid: source?.bvid ?? '',
		title: request.title.trim() || source?.title || t('manualDefaultTitle'),
		author: source?.author ?? t('untitledAuthor'),
		publishDate: source?.publishDate ?? 0,
		duration: source?.duration ?? 0,
		desc: source?.desc ?? '',
		cover: source?.cover ?? '',
		url: request.url.trim(),
		source: source ? 'bilibili' : 'manual',
	};
	const subtitle: SubtitleResult = {
		text: transcript,
		trackLan: 'manual',
		trackDoc: t('manualTrackDoc'),
		lineCount: transcript.split('\n').filter((line) => line.trim()).length,
	};
	const context: RunContext = {
		meta,
		page: null,
		tracks: [],
		pages: [],
		activePageCid: null,
		chapters: [],
		danmaku: null,
		mergeMode: false,
		selectedTracks: null,
	};
	deps.setStage('summarize');
	deps.events.onMeta?.(context, subtitle);
	await deps.summarizeAndFinish(context, subtitle, [], signal);
}

/** 单视频全流程；pageNumber 为输入 URL 中 ?p= 指定的分P */
export async function runSingleFlow(
	deps: RunnerDeps,
	bvid: string,
	signal?: AbortSignal,
	pageNumber?: number,
): Promise<void> {
	const settings = deps.settings();
	await processVideoItem(
		deps,
		{
			fetcher: async () =>
				fetchResourceByBvid(
					bvid,
					settings.bilibiliCookie,
					settings.subtitleLangPrefs,
					(stage) => deps.setStage(stage),
					signal,
					pageNumber,
					isMergeMode(settings.subtitleMergeMode),
				),
		},
		signal,
	);
}
