import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SummaryRunner } from './summary-runner';
import type { SummaryRunnerEvents, SummaryRunnerHost } from './summary-runner';
import { fetchResourceByBvid, fetchSubtitleContent, fetchSubtitleForCid } from '../services/bilibili';
import type { VideoResource } from '../services/bilibili';
import { fetchDanmaku } from '../services/danmaku';
import { summarizeVideo } from '../services/llm';
import { buildMarkdown } from '../services/markdown';
import { CancelledError } from '../utils/net';
import { createStubApp } from '../test/mocks/app';
import { t } from '../i18n';
import { DEFAULT_SETTINGS } from '../types';
import type { AiSummarySettings, SubtitleResult, SummaryStage, VideoChapter, VideoMeta } from '../types';

// 编排层不触网：只替换各服务的网络入口；保存走真实的 saveSummaryToFile + App 桩
vi.mock('../services/bilibili', async (importOriginal) => ({
	...(await importOriginal<typeof import('../services/bilibili')>()),
	fetchResourceByBvid: vi.fn(),
	fetchSubtitleForCid: vi.fn(),
	fetchSubtitleContent: vi.fn(),
}));
vi.mock('../services/danmaku', async (importOriginal) => ({
	...(await importOriginal<typeof import('../services/danmaku')>()),
	fetchDanmaku: vi.fn(),
}));
vi.mock('../services/llm', async (importOriginal) => ({
	...(await importOriginal<typeof import('../services/llm')>()),
	summarizeVideo: vi.fn(),
}));

const fetchResourceMock = vi.mocked(fetchResourceByBvid);
const fetchForCidMock = vi.mocked(fetchSubtitleForCid);
const fetchContentMock = vi.mocked(fetchSubtitleContent);
const fetchDanmakuMock = vi.mocked(fetchDanmaku);
const summarizeMock = vi.mocked(summarizeVideo);

const A = 'BV1aaaaaaaaa';
const B = 'BV1bbbbbbbbb';
const C = 'BV1ccccccccc';

function videoMeta(bvid: string): VideoMeta {
	return {
		bvid,
		title: `视频 ${bvid}`,
		author: 'UP 主',
		publishDate: 0,
		duration: 600,
		desc: '',
		cover: '',
		url: `https://www.bilibili.com/video/${bvid}/`,
		source: 'bilibili',
	};
}

function subtitle(label: string, trackLan = 'zh-CN'): SubtitleResult {
	return { text: `[00:00] ${label} 的字幕`, trackLan, trackDoc: trackLan, lineCount: 1 };
}

/** 一个视频条目已获取好的资源：cid 各不相同，便于分辨弹幕等按 cid 请求的数据 */
function fetched(bvid: string, chapters: VideoChapter[] = []): Awaited<ReturnType<typeof fetchResourceByBvid>> {
	const meta = videoMeta(bvid);
	const cid = bvid === A ? 11 : bvid === B ? 22 : 33;
	const resource: VideoResource = { meta, cid, pages: [{ cid, page: 1, title: meta.title, duration: 600 }] };
	return {
		resource,
		subtitle: subtitle(bvid),
		tracks: [
			{ lan: 'zh-CN', lanDoc: '中文（中国）', url: `https://example.com/${bvid}-zh.json`, isAi: false },
			{ lan: 'en', lanDoc: '英语', url: `https://example.com/${bvid}-en.json`, isAi: false },
		],
		chapters,
	};
}

const notePath = (bvid: string): string => `AI总结/${bvid}-视频 ${bvid}.md`;

const videoRequest = (input: string) => ({ mode: 'video' as const, input, transcript: '', title: '', url: '', sourceMeta: null });

const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/** 阶段序列（合并连续重复项：同一阶段内的进度更新会重复上报） */
function stageSeq(stages: { stage: SummaryStage }[]): SummaryStage[] {
	return stages.map((item) => item.stage).filter((stage, index, all) => index === 0 || all[index - 1] !== stage);
}

/** 建一个编排层并记录它发出的事件，便于断言 */
function harness(settings: Partial<AiSummarySettings> = {}, existing: VideoMeta[] = []) {
	const existingNotes = existing.map((meta) => ({
		path: notePath(meta.bvid),
		content: buildMarkdown(meta, '旧正文', DEFAULT_SETTINGS),
	}));
	const app = createStubApp(existingNotes);
	const stages: { stage: SummaryStage; detail?: string }[] = [];
	const results: string[] = [];
	const errors: (string | null)[] = [];
	const busy: boolean[] = [];
	const stream: string[] = [];
	const batchModes: boolean[] = [];
	const events: SummaryRunnerEvents = {
		onStage: (stage, detail) => void stages.push({ stage, detail }),
		onBusy: (value) => void busy.push(value),
		onError: (message) => void errors.push(message),
		onResult: (result) => void results.push(result.meta.bvid),
		onStreamStart: () => void stream.push('start'),
		onStreamEnd: () => void stream.push('end'),
		onBatchMode: (value) => void batchModes.push(value),
		onHistoryStale: vi.fn(),
	};
	const ask = vi.fn<SummaryRunnerHost['askExistingSummary']>(async () => ({ choice: 'new', applyAll: false }));
	// 默认设置没有 API 密钥：编排层会在配置检查处停下，这里补上测试用的配置（单个用例可再覆盖）
	const host: SummaryRunnerHost = {
		app: app.app,
		settings: () => ({ ...DEFAULT_SETTINGS, apiKey: 'test-key', model: 'test-model', ...settings }),
		askExistingSummary: ask,
		notify: vi.fn(),
		copyToClipboard: vi.fn(async () => undefined),
		openNote: vi.fn(async () => undefined),
	};
	const runner = new SummaryRunner(host, events);
	return { runner, host, ask, notify: host.notify, app, events, stages, results, errors, busy, stream, batchModes };
}

beforeEach(() => {
	vi.resetAllMocks();
	// 与真实实现一致：资源获取会先上报「元数据」「字幕」两个阶段
	fetchResourceMock.mockImplementation(async (bvid, _cookie, _prefs, onStage) => {
		onStage?.('metadata');
		onStage?.('subtitle');
		return fetched(bvid);
	});
	fetchDanmakuMock.mockImplementation(async (cid) => `弹幕 ${cid}`);
	// 与真实实现一致：进入总结即上报一次进度（单次调用没有分段）
	summarizeMock.mockImplementation(async (_settings, meta, _text, options) => {
		options?.onProgress?.({ current: 1, total: 1 });
		return {
			summary: `# ${meta.title}\n\n## 一句话摘要\n关于 ${meta.bvid} 的总结`,
			chunked: false,
			chunkCount: 1,
			usage: null,
			failedChunks: 0,
			mergeLevels: 0,
			mergeOverflow: false,
		};
	});
});

describe('SummaryRunner：单视频与手动转写', () => {
	it('单视频：解析 → 元数据 → 字幕 → 总结 → 保存，结果与展示上下文属于同一视频', async () => {
		const h = harness();
		await h.runner.run(videoRequest(A));

		// 总结完成后先显示「总结完成」，保存时进入「保存」，保存后显示「总结完成，已保存到…」
		expect(stageSeq(h.stages)).toEqual(['parse', 'metadata', 'subtitle', 'summarize', 'success', 'save', 'success']);
		expect(h.busy).toEqual([true, false]);
		// 任务开始时清除上一次的错误
		expect(h.errors).toEqual([null]);
		expect(h.results).toEqual([A]);
		expect(h.runner.result?.summary).toContain(A);
		expect(h.runner.context).toMatchObject({ meta: { bvid: A }, activePageCid: 11, danmaku: null });
		expect(h.runner.savedPath).toBe(notePath(A));
		expect(h.app.file(notePath(A))?.content).toContain(`关于 ${A} 的总结`);
		expect(h.host.openNote).toHaveBeenCalledWith(notePath(A));
		expect(h.runner.busy).toBe(false);
	});

	it('长字幕：总结开始前给出成本预估通知（分段数 + 预估调用次数）', async () => {
		const long = fetched(A);
		// 默认 chunkCharLimit 6000：生成约 48000 字符的长字幕 → 8 段 > 5，触发预估通知
		long.subtitle = {
			...long.subtitle,
			text: Array.from({ length: 3000 }, (_, index) => `[00:${String(index % 60).padStart(2, '0')}] 第 ${index} 句长字幕内容`).join('\n'),
		};
		fetchResourceMock.mockImplementation(async () => long);
		const h = harness();
		await h.runner.run(videoRequest(A));
		// 长字幕触发预估通知（保存成功另有一次通知，按内容筛选）
		const calls = (h.host.notify as unknown as { mock: { calls: [string, number?][] } }).mock.calls;
		const message = calls.find(([text]) => /分 \d+ 段提炼要点并汇总/.test(text))?.[0] ?? '';
		expect(message).toMatch(/分 \d+ 段提炼要点并汇总/);
		const segments = Number(/分 (\d+) 段/.exec(message)?.[1]);
		expect(message).toContain(`${segments + 1} 次模型调用`);
	});

	it('带 ?p= 的链接：把分P序号交给资源获取，并采用返回资源的 cid 与链接', async () => {
		const multi = fetched(A);
		multi.resource = {
			...multi.resource,
			cid: 13,
			pages: [
				{ cid: 11, page: 1, title: '第一P', duration: 300 },
				{ cid: 13, page: 2, title: '第二P', duration: 300 },
			],
			meta: { ...multi.resource.meta, url: `https://www.bilibili.com/video/${A}/?p=2` },
		};
		fetchResourceMock.mockImplementation(async () => multi);
		const h = harness();
		await h.runner.run(videoRequest(`https://www.bilibili.com/video/${A}?p=2`));
		expect(fetchResourceMock).toHaveBeenCalledWith(A, '', 'zh-CN, ai-zh, en', expect.anything(), expect.any(AbortSignal), 2, false);
		expect(h.runner.result?.meta.url).toBe(`https://www.bilibili.com/video/${A}/?p=2`);
		expect(h.runner.context).toMatchObject({ activePageCid: 13, page: { page: 2 } });
	});

	it('手动转写：用页面字段构造元数据，不请求 Bilibili', async () => {
		const h = harness();
		await h.runner.run({
			mode: 'manual',
			input: '',
			transcript: '[00:00] 大家好',
			title: '',
			url: 'https://example.com/x',
			sourceMeta: null,
		});
		expect(fetchResourceMock).not.toHaveBeenCalled();
		expect(h.runner.result?.meta).toMatchObject({
			source: 'manual',
			bvid: '',
			title: t('manualDefaultTitle'),
			url: 'https://example.com/x',
		});
		expect(stageSeq(h.stages)).toEqual(['summarize', 'success', 'save', 'success']);
	});

	it('手动转写缺少文本：进入任务后报告错误并复位忙碌态', async () => {
		const h = harness();
		await h.runner.run({ mode: 'manual', input: '', transcript: '  ', title: '', url: '', sourceMeta: null });
		expect(h.errors.at(-1)).toBe(t('errEmptyTranscript'));
		expect(h.stages.at(-1)).toEqual({ stage: 'error', detail: t('errEmptyTranscript') });
		expect(h.busy).toEqual([true, false]);
	});

	it('API 配置缺失：不启动任务，直接给出错误', async () => {
		const h = harness({ apiKey: '' });
		await h.runner.run(videoRequest(A));
		expect(h.busy).toEqual([]);
		expect(h.errors).toEqual([`${t('errConfigPrefix')}${t('errNoApiKey')}`]);
		expect(h.runner.currentStage).toBe('error');
		expect(fetchResourceMock).not.toHaveBeenCalled();
	});

	it('关闭自动保存：不写笔记、不打开；手动保存后才写入并打开', async () => {
		const h = harness({ autoSave: false });
		await h.runner.run(videoRequest(A));
		expect(h.runner.savedPath).toBeNull();
		expect(h.app.vault.files.size).toBe(0);
		expect(h.host.openNote).not.toHaveBeenCalled();
		expect(h.stages.map((item) => item.stage)).not.toContain('save');

		await h.runner.saveCurrent();
		expect(h.runner.savedPath).toBe(notePath(A));
		expect(h.host.openNote).toHaveBeenCalledWith(notePath(A));
	});

	it('流式输出：开始与结束时各通知一次，增量原样转发；并发批量中不启用流式', async () => {
		const deltas: string[] = [];
		const h = harness();
		h.events.onDelta = (delta) => void deltas.push(delta);
		summarizeMock.mockImplementation(async (_settings, _meta, _text, options) => {
			options?.onDelta?.('第一段');
			options?.onDelta?.('第二段');
			return { summary: '全文', chunked: false, chunkCount: 1, usage: null, failedChunks: 0, mergeLevels: 0, mergeOverflow: false };
		});
		await h.runner.run(videoRequest(A));
		expect(deltas).toEqual(['第一段', '第二段']);
		expect(h.stream).toEqual(['start', 'end']);

		const batch = harness({ batchConcurrency: 2 });
		await batch.runner.run(videoRequest(`${A} ${B}`));
		expect(batch.stream).toEqual(['end', 'end']);
	});

	it('生成说明随结果写入笔记：多级压缩、仍超出、分段失败都有对应说明', async () => {
		const h = harness();
		const stageDetails: (string | undefined)[] = [];
		h.events.onStage = (stage, detail) => void (stage === 'summarize' ? stageDetails.push(detail) : undefined);
		summarizeMock.mockImplementation(async (_settings, _meta, _text, options) => {
			options?.onProgress?.({ current: 1, total: 3, phase: 'distill' });
			options?.onProgress?.({ current: 2, total: 4, phase: 'merge' });
			options?.onProgress?.({ current: 1, total: 1, phase: 'final' });
			return {
				summary: '总结',
				chunked: true,
				chunkCount: 6,
				usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
				failedChunks: 1,
				mergeLevels: 2,
				mergeOverflow: true,
			};
		});
		await h.runner.run(videoRequest(A));
		expect(stageDetails).toEqual([
			t('statusSegmentTemplate', { current: 1, total: 3 }),
			t('statusMergeTemplate', { current: 2, total: 4 }),
			t('statusFinalizing'),
		]);
		const note = h.app.file(notePath(A))?.content ?? '';
		for (const expected of [
			t('chunkedNote', { count: 6 }),
			t('mergeNote', { count: 6, levels: 2 }),
			t('mergeOverflowNote'),
			t('chunkFailedNote', { count: 1 }),
			t('usageNote', { prompt: 100, completion: 50, total: 150 }),
		]) {
			expect(note).toContain(expected);
		}
	});

	it('弹幕获取失败：写入说明，总结照常进行', async () => {
		fetchDanmakuMock.mockImplementation(async () => {
			throw new Error('弹幕接口异常');
		});
		const h = harness({ includeDanmaku: true });
		await h.runner.run(videoRequest(A));
		expect(summarizeMock.mock.calls[0]?.[3]).toMatchObject({ danmaku: undefined });
		expect(h.app.file(notePath(A))?.content).toContain(t('danmakuFailedNote'));
	});
});

describe('SummaryRunner：分P与字幕轨道切换', () => {
	async function runMultiPartVideo(): Promise<ReturnType<typeof harness>> {
		const multi = fetched(A);
		multi.resource = {
			...multi.resource,
			pages: [
				{ cid: 11, page: 1, title: '第一P', duration: 300 },
				{ cid: 13, page: 2, title: '第二P', duration: 300 },
			],
		};
		fetchResourceMock.mockImplementation(async () => multi);
		const h = harness();
		await h.runner.run(videoRequest(A));
		return h;
	}

	it('切换分P：按该分P的 cid 重新获取轨道与看点，链接落到新分P', async () => {
		const h = await runMultiPartVideo();
		const chapters: VideoChapter[] = [{ from: 0, to: 30, content: '第二P的看点' }];
		fetchForCidMock.mockImplementation(async () => ({
			tracks: [{ lan: 'zh-CN', lanDoc: '中文（中国）', url: 'https://example.com/p2-zh.json', isAi: false }],
			chapters,
			subtitle: subtitle('第二P'),
		}));
		const secondPage = h.runner.context?.pages[1];
		if (!secondPage) throw new Error('测试素材缺少第二P');
		await h.runner.switchPage(secondPage);

		expect(fetchForCidMock).toHaveBeenCalledWith(A, 13, '', 'zh-CN, ai-zh, en', false, expect.anything(), null);
		expect(h.runner.result?.meta.url).toBe(`https://www.bilibili.com/video/${A}/?p=2`);
		expect(h.runner.context).toMatchObject({ activePageCid: 13, page: { page: 2 }, chapters });
		expect(summarizeMock.mock.calls.at(-1)?.[3]).toMatchObject({ chapters });
		expect(h.results).toHaveLength(2);
	});

	it('切换字幕轨道：复用已取到的弹幕与看点，不重新请求', async () => {
		const chapters: VideoChapter[] = [{ from: 0, to: 30, content: '看点' }];
		fetchResourceMock.mockImplementation(async (bvid) => fetched(bvid, chapters));
		fetchContentMock.mockImplementation(async (track) => subtitle('英文轨道', track.lan));
		const h = harness({ includeDanmaku: true });
		await h.runner.run(videoRequest(A));
		expect(fetchDanmakuMock).toHaveBeenCalledTimes(1);
		expect(summarizeMock.mock.calls[0]?.[3]).toMatchObject({ danmaku: '弹幕 11', chapters });

		const english = h.runner.context?.tracks.find((track) => track.lan === 'en');
		if (!english) throw new Error('测试素材缺少英文轨道');
		await h.runner.switchTrack(english);
		expect(fetchDanmakuMock).toHaveBeenCalledTimes(1);
		expect(summarizeMock.mock.calls.at(-1)?.[3]).toMatchObject({ danmaku: '弹幕 11', chapters });
		expect(h.runner.result?.subtitle.trackLan).toBe('en');
	});

	it('合并模式下勾选轨道：按勾选轨道重新合并总结（chip 多选交互入口）', async () => {
		const chapters: VideoChapter[] = [{ from: 0, to: 30, content: '看点' }];
		fetchResourceMock.mockImplementation(async (bvid, _cookie, _prefs, _stage, _signal, _page, merge) => {
			const base = fetched(bvid, chapters);
			if (!merge) return base;
			return {
				...base,
				subtitle: {
					text: '[00:00] 合并的正文',
					trackLan: 'zh-CN+en',
					trackDoc: '中文（中国） / 英语',
					lineCount: 1,
				},
			};
		});
		const h = harness({ subtitleMergeMode: 'merge' });
		fetchForCidMock.mockImplementation(async (_bvid, _cid, _cookie, _prefs, _merge, _signal, selectedLans) => ({
			tracks: h.runner.context?.tracks ?? [],
			chapters,
			subtitle: {
				text: '[00:00] 选定轨道的正文',
				trackLan: (selectedLans ?? []).join('+'),
				trackDoc: '选定',
				lineCount: 1,
			},
		}));
		await h.runner.run(videoRequest(A));
		expect(h.runner.result?.subtitle.trackLan).toBe('zh-CN+en');

		// 勾选英文轨道：只按勾选的轨道重新合并总结
		await h.runner.toggleTrackMerged('en');
		expect(summarizeMock).toHaveBeenCalledTimes(2);
		expect(h.runner.result?.subtitle.trackLan).toBe('en');
		expect(fetchForCidMock).toHaveBeenLastCalledWith(A, 11, '', 'zh-CN, ai-zh, en', true, expect.anything(), ['en']);
	});

	it('运行中或没有结果时，切换操作被忽略；当前分P / 当前轨道不重复总结', async () => {
		const h = await runMultiPartVideo();
		const firstPage = h.runner.context?.pages[0];
		const currentTrack = h.runner.context?.tracks[0];
		if (!firstPage || !currentTrack) throw new Error('测试素材不完整');
		await h.runner.switchPage(firstPage);
		await h.runner.switchTrack(currentTrack);
		expect(summarizeMock).toHaveBeenCalledTimes(1);

		const idle = harness();
		await idle.runner.switchPage({ cid: 9, page: 2, title: '第二P', duration: 1 });
		await idle.runner.switchTrack({ lan: 'en', lanDoc: '英文', url: 'u', isAi: false });
		expect(fetchContentMock).not.toHaveBeenCalled();
	});
});

describe('SummaryRunner：批量', () => {
	it('顺序批量：逐条处理，每条保存自己的笔记，批量期间不打开笔记', async () => {
		const h = harness();
		await h.runner.run(videoRequest(`${A} ${B}`));
		expect(h.results).toEqual([A, B]);
		expect(h.runner.queue.list.map((item) => item.status)).toEqual(['done', 'done']);
		expect(h.runner.queue.list.map((item) => item.notePath)).toEqual([notePath(A), notePath(B)]);
		expect(h.host.openNote).not.toHaveBeenCalled();
		expect(h.events.onHistoryStale).toHaveBeenCalledTimes(1);
		expect(h.stages.at(-1)).toEqual({ stage: 'success', detail: t('batchDone', { ok: 2, total: 2 }) });
	});

	it('批量之后再总结单个视频：退出批量模式（步骤条恢复展示）', async () => {
		const h = harness();
		await h.runner.run(videoRequest(`${A} ${B}`));
		expect(h.batchModes).toEqual([false, true]);
		await h.runner.run(videoRequest(A));
		expect(h.batchModes).toEqual([false, true, false]);
		expect(h.runner.queue.list).toEqual([]);
	});

	it('并发批量 + 弹幕辅助：每个条目的总结使用自己的看点与弹幕，互不串位', async () => {
		const chaptersOf = (bvid: string): VideoChapter[] => [{ from: 0, to: 30, content: `${bvid} 的看点` }];
		// B 的元数据晚 5ms 到达，正好落在 A 的弹幕请求等待期间——把条目数据放在共享字段上的实现会在这里被覆盖
		fetchResourceMock.mockImplementation(async (bvid) => {
			if (bvid === B) await wait(5);
			return fetched(bvid, chaptersOf(bvid));
		});
		fetchDanmakuMock.mockImplementation(async (cid) => {
			await wait(20);
			return `弹幕 ${cid}`;
		});
		const h = harness({ batchConcurrency: 2, includeDanmaku: true });
		await h.runner.run(videoRequest(`${A} ${B}`));

		expect(h.results).toHaveLength(2);
		expect(summarizeMock).toHaveBeenCalledTimes(2);
		for (const call of summarizeMock.mock.calls) {
			const bvid = call[1].bvid;
			expect(call[3]).toMatchObject({ chapters: chaptersOf(bvid), danmaku: `弹幕 ${bvid === A ? 11 : 22}` });
		}
		// 批量结束后：展示的结果与上下文属于同一个条目，「打开笔记」的目标也是它的笔记
		const shown = h.runner.result;
		if (!shown) throw new Error('批量结束后应有展示结果');
		expect(h.runner.context?.meta.bvid).toBe(shown.meta.bvid);
		expect(h.runner.savedPath).toBe(notePath(shown.meta.bvid));
		expect(h.runner.queue.list.map((item) => item.status)).toEqual(['done', 'done']);
	});

	it('并发批量中较早完成的条目较晚才保存完成：「打开笔记」的目标仍是预览所示的结果', async () => {
		// A 已有旧总结：它的保存要等「已有总结」询问关闭；B 没有旧总结，完成后立即保存
		const h = harness({ batchConcurrency: 2 }, [videoMeta(A)]);
		summarizeMock.mockImplementation(async (_settings, meta) => {
			if (meta.bvid === B) await wait(5);
			return {
				summary: `关于 ${meta.bvid} 的总结`,
				chunked: false,
				chunkCount: 1,
				usage: null,
				failedChunks: 0,
				mergeLevels: 0,
				mergeOverflow: false,
			};
		});
		let releaseAsk: () => void = () => undefined;
		const askGate = new Promise<void>((resolve) => {
			releaseAsk = resolve;
		});
		h.ask.mockImplementation(async () => {
			await askGate;
			return { choice: 'new', applyAll: false };
		});
		const running = h.runner.run(videoRequest(`${A} ${B}`));
		// A 的总结先完成、正等待询问；B 随后完成并已保存
		await wait(20);
		expect(h.ask).toHaveBeenCalledTimes(1);
		expect(h.runner.result?.meta.bvid).toBe(B);
		expect(h.runner.savedPath).toBe(notePath(B));
		// A 的保存这时才完成：不应把「打开笔记」的目标改成 A 的新笔记
		releaseAsk();
		await running;
		expect(h.runner.result?.meta.bvid).toBe(B);
		expect(h.runner.savedPath).toBe(notePath(B));
	});

	it('单条失败不中断队列：失败原因写入队列条目，结束后给出失败清单', async () => {
		const h = harness();
		summarizeMock.mockImplementation(async (_settings, meta) => {
			if (meta.bvid === B) throw new Error('模型拒绝了请求');
			return {
				summary: `关于 ${meta.bvid} 的总结`,
				chunked: false,
				chunkCount: 1,
				usage: null,
				failedChunks: 0,
				mergeLevels: 0,
				mergeOverflow: false,
			};
		});
		await h.runner.run(videoRequest(`${A} ${B} ${C}`));
		expect(h.runner.queue.list.map((item) => item.status)).toEqual(['done', 'failed', 'done']);
		expect(h.runner.queue.find(B)).toMatchObject({ status: 'failed', message: '模型拒绝了请求' });
		// 部分失败沿用既有行为：只要有一条成功就以「完成」收尾，失败清单另行展示
		expect(h.stages.at(-1)).toEqual({ stage: 'success', detail: t('batchDone', { ok: 2, total: 3 }) });
		expect(h.errors.at(-1)).toContain(`${B}${t('messageSuffix')}模型拒绝了请求`);
		expect(h.app.file(notePath(A))?.content).toContain(A);
		expect(h.app.file(notePath(C))?.content).toContain(C);
		expect(h.app.vault.files.has(notePath(B))).toBe(false);
	});

	it('「应用到全部」：批量中首次选择后，其余条目不再询问', async () => {
		const h = harness({}, [videoMeta(A), videoMeta(B)]);
		h.ask.mockImplementation(async () => ({ choice: 'new', applyAll: true }));
		await h.runner.run(videoRequest(`${A} ${B}`));
		expect(h.ask).toHaveBeenCalledTimes(1);
		// 旧笔记原样保留，两次总结都另存为新文件
		expect(h.app.file(notePath(A))?.content).toContain('旧正文');
		expect(h.app.file(notePath(B))?.content).toContain('旧正文');
		expect(h.app.vault.files.size).toBe(4);
	});

	it('不在批量中时不提供「应用到全部」；选择更新则覆盖最新一份', async () => {
		const h = harness({}, [videoMeta(A)]);
		h.ask.mockImplementation(async () => ({ choice: 'update', applyAll: true }));
		await h.runner.run(videoRequest(A));
		expect(h.ask).toHaveBeenCalledWith(notePath(A), 1, expect.any(String), false);
		expect(h.app.vault.files.size).toBe(1);
		expect(h.app.file(notePath(A))?.content).not.toContain('旧正文');
	});

	it('重试全部失败项：逐条重试，成功的条目记录保存路径，再失败的保留原因', async () => {
		const h = harness();
		summarizeMock.mockImplementation(async (_settings, meta) => {
			if (meta.bvid !== A) throw new Error('暂时失败');
			return {
				summary: `关于 ${meta.bvid} 的总结`,
				chunked: false,
				chunkCount: 1,
				usage: null,
				failedChunks: 0,
				mergeLevels: 0,
				mergeOverflow: false,
			};
		});
		await h.runner.run(videoRequest(`${A} ${B} ${C}`));
		// B 恢复正常，C 继续失败
		summarizeMock.mockImplementation(async (_settings, meta) => {
			if (meta.bvid === C) throw new Error('仍然失败');
			return {
				summary: `关于 ${meta.bvid} 的总结`,
				chunked: false,
				chunkCount: 1,
				usage: null,
				failedChunks: 0,
				mergeLevels: 0,
				mergeOverflow: false,
			};
		});
		await h.runner.retryAllFailed();
		expect(h.runner.queue.list.map((item) => item.status)).toEqual(['done', 'done', 'failed']);
		expect(h.runner.queue.find(B)?.notePath).toBe(notePath(B));
		expect(h.runner.queue.find(C)?.message).toBe('仍然失败');
		expect(h.stages.at(-1)).toEqual({ stage: 'error', detail: t('batchDone', { ok: 1, total: 2 }) });
	});
});

describe('SummaryRunner：取消', () => {
	it('取消进行中的任务：状态为「已取消」，不显示错误', async () => {
		const streamEnded: number[] = [];
		const h = harness();
		h.events.onStreamEnd = () => void streamEnded.push(1);
		summarizeMock.mockImplementation(
			(_settings, _meta, _text, options) =>
				new Promise((_resolve, reject) => {
					options?.signal?.addEventListener('abort', () => reject(new CancelledError()), { once: true });
				}),
		);
		const running = h.runner.run(videoRequest(A));
		await wait(1);
		h.runner.cancel();
		await running;
		expect(h.runner.currentStage).toBe('cancelled');
		expect(h.runner.busy).toBe(false);
		// 流式以取消收尾：通知视图移除流式样式；取消不算错误
		expect(streamEnded).toHaveLength(1);
		expect(h.errors).toEqual([null]);
		expect(h.runner.result).toBeNull();
	});
});
