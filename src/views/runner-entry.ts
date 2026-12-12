/**
 * 入口流程（编排层的一部分，无 DOM）：手动转写与单视频两条入口的条目组装。
 * 从 SummaryRunner 抽出：入口的改动（如新增输入形态）不必通读整个编排层。
 */
import { t } from '../i18n';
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
import type { SaveOutcome } from '../services/markdown';

/** 入口流程依赖的编排层能力（由 SummaryRunner 注入） */
export interface EntryFlowDeps {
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

/** 手动转写流程：跳过 Bilibili 抓取，直接对粘贴的文本生成总结 */
export async function runManualFlow(
	deps: EntryFlowDeps,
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
	deps: EntryFlowDeps,
	bvid: string,
	signal?: AbortSignal,
	pageNumber?: number,
): Promise<void> {
	const settings = deps.settings();
	const { resource, subtitle, tracks, chapters } = await fetchResourceByBvid(
		bvid,
		settings.bilibiliCookie,
		settings.subtitleLangPrefs,
		(stage) => deps.setStage(stage),
		signal,
		pageNumber,
		settings.subtitleMergeMode === 'merge',
	);
	const notes: string[] = [];
	const context = deps.contextForResource(resource, tracks, chapters);
	deps.events.onMeta?.(context, subtitle);
	context.danmaku = await deps.fetchDanmaku(resource.cid, notes, signal);
	await deps.summarizeAndFinish(context, subtitle, notes, signal);
}
