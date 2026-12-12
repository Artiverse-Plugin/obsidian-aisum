/**
 * Bilibili 网络层：请求、重试与响应解析的编排。
 * 纯解析函数（链接解析 / 元数据归一化 / 章节提取等）见 bilibili-parse.ts，
 * 本文件再导出它们保持既有导入路径不变。
 */
import { requestUrl } from 'obsidian';
import { t } from '../i18n';
import type { SubtitleResult, SubtitleTrack, VideoChapter, VideoMeta, VideoPage } from '../types';
import { CancelledError, throwIfCancelled, withCancellation, withRetry } from '../utils/net';
import { runPool } from '../utils/concurrency';
import { asArray, asNumber, asRecord, asString, pick, safeParseJson } from '../utils/json';
import { describeError, formatSubtitleTimestamp } from '../utils/text';
import {
	bilibiliHeaders,
	extractChapters,
	extractJsonAfterMarker,
	mapApiError,
	normalizeProtocolInput,
	parseAidFromInput,
	parseBatchInputs,
	parseB23Code,
	parseBvidFromInput,
	parsePageParam,
	toVideoMeta,
	videoUrlForPage,
	withPageMeta,
} from './bilibili-parse';

export {
	bilibiliHeaders,
	extractChapters,
	extractJsonAfterMarker,
	mapApiError,
	normalizeProtocolInput,
	parseAidFromInput,
	parseBatchInputs,
	parseB23Code,
	parseBvidFromInput,
	parsePageParam,
	toVideoMeta,
	videoUrlForPage,
	withPageMeta,
};

export class BilibiliError extends Error {}

/** 视频元数据、用于字幕接口的 cid 及分P列表 */
export interface VideoResource {
	meta: VideoMeta;
	cid: number;
	/** 分P列表（单P视频为单元素，page=1） */
	pages: VideoPage[];
}

/** 网络级失败自动重试次数与退避基数（仅网络层错误；风控/业务错误码不自动重试） */
const REQUEST_MAX_ATTEMPTS = 3;
const REQUEST_RETRY_BASE_DELAY_MS = 800;

/** 视频元数据 / 字幕轨道的会话内缓存有效期（毫秒）：B 站元数据稳定，短窗缓存可显著降低重复请求与风控暴露 */
const CACHE_TTL_MS = 30 * 60 * 1000;

interface CacheEntry<T> {
	value: T;
	expiresAt: number;
}

/** 会话内 LRU 缓存（容量小、命中即提升）：键 → 值 + 过期时间；用于重复总结同一视频时省去元数据/轨道请求 */
const resourceCache = new Map<string, CacheEntry<VideoResource>>();
const tracksCache = new Map<string, CacheEntry<{ tracks: SubtitleTrack[]; chapters: VideoChapter[] }>>();

/** 读取未过期的缓存条目（导出供单元测试） */
export function lookupCache<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
	const entry = cache.get(key);
	if (!entry) return null;
	if (Date.now() > entry.expiresAt) {
		cache.delete(key);
		return null;
	}
	// LRU：命中提升到末尾，容量淘汰时先出最旧
	cache.delete(key);
	cache.set(key, entry);
	return entry.value;
}

/** 写入缓存并按容量淘汰最旧条目（导出供单元测试） */
export function putCache<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T, capacity = 8): void {
	cache.delete(key);
	cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
	if (cache.size > capacity) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
}

/** 清空会话内 B 站数据缓存（导出供单元测试） */
export function resetBilibiliCache(): void {
	resourceCache.clear();
	tracksCache.clear();
}

/**
 * GET 请求并返回 { status, text }；网络级失败自动指数退避重试。
 * requestUrl 传 throw: false 时仅网络层错误会抛出（HTTP 错误状态由调用方按业务处理）。
 * 导出供 danmaku 等同域服务复用。
 */
export async function fetchTextWithRetry(
	url: string,
	headers: Record<string, string>,
	errorLabel: string,
	signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
	try {
		const response = await withRetry(
			async () => {
				throwIfCancelled(signal);
				return withCancellation(requestUrl({ url, method: 'GET', headers, throw: false }), signal);
			},
			{
				maxAttempts: REQUEST_MAX_ATTEMPTS,
				baseDelayMs: REQUEST_RETRY_BASE_DELAY_MS,
				shouldRetry: (error) => !(error instanceof CancelledError),
				// 退避等待期间被取消时立即结束，不必等到退避延时走完
				signal,
			},
		);
		return { status: response.status, text: response.text };
	} catch (error) {
		if (error instanceof CancelledError) throw error;
		throw new BilibiliError(`${errorLabel}${describeError(error)}`);
	}
}

interface ApiEnvelope {
	code: number;
	message: string;
	data: unknown;
}

/** 请求 Bilibili JSON API，解析顶层 { code, message, data } 信封 */
async function getApiEnvelope(url: string, cookie: string, signal?: AbortSignal): Promise<ApiEnvelope> {
	const { status, text: rawText } = await fetchTextWithRetry(
		url,
		bilibiliHeaders(cookie),
		t('errBiliNetwork'),
		signal,
	);

	const json = safeParseJson(rawText);
	if (json === null) {
		throw new BilibiliError(t('errBiliUnparseable', { status }));
	}
	const record = asRecord(json);
	const code = asNumber(record?.code);
	const message = asString(record?.message);
	if (status < 200 || status >= 300) {
		if (code !== 0) throw new BilibiliError(mapApiError(code, message));
		throw new BilibiliError(t('errBiliHttp', { status }));
	}
	if (code !== 0) {
		throw new BilibiliError(mapApiError(code, message));
	}
	return { code, message, data: record?.data };
}

/** 展开短链并解析 BV 号：requestUrl 会跟随重定向到最终页面 */
async function resolveB23Code(code: string, signal?: AbortSignal): Promise<string> {
	const { text: html } = await fetchTextWithRetry(
		`https://b23.tv/${code}`,
		{ Referer: 'https://www.bilibili.com/' },
		t('errB23Resolve'),
		signal,
	);
	const bvid = parseBvidFromInput(html);
	if (!bvid) {
		throw new BilibiliError(t('errB23NotVideo'));
	}
	return bvid;
}

/** 通过 av 号调用 view 接口换取 BV 号（接口响应同时携带 bvid 字段） */
async function resolveBvidByAid(aid: number, signal?: AbortSignal): Promise<string> {
	const envelope = await getApiEnvelope(
		`https://api.bilibili.com/x/web-interface/view?aid=${aid}`,
		'',
		signal,
	);
	const resource = toVideoMeta(envelope.data, '');
	if (!resource) {
		throw new BilibiliError(t('errMetaParseApi'));
	}
	return resource.meta.bvid;
}

/**
 * 解析用户输入为 BV 号。
 * 支持：完整视频 URL（含 query 参数）、b23.tv 短链、纯 BV 号、av 号（av170001 或 /video/av170001）。
 */
export async function resolveBvid(input: string, signal?: AbortSignal): Promise<string> {
	const trimmed = input.trim();
	if (!trimmed) throw new BilibiliError(t('errInputEmpty'));

	const direct = parseBvidFromInput(trimmed);
	if (direct) return direct;

	// av 号先于 b23 短链检查：b23.tv/av170001 可直接走接口换取 BV 号，省去整页抓取
	const aid = parseAidFromInput(trimmed);
	if (aid) return resolveBvidByAid(aid, signal);

	const code = parseB23Code(trimmed);
	if (code) return resolveB23Code(code, signal);

	throw new BilibiliError(t('errNoBvid'));
}

/** 通过 x/web-interface/view 接口获取视频元数据 */
async function fetchVideoResourceByApi(bvid: string, cookie: string, signal?: AbortSignal): Promise<VideoResource> {
	const envelope = await getApiEnvelope(
		`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`,
		cookie,
		signal,
	);
	const resource = toVideoMeta(envelope.data, bvid);
	if (resource) return resource;
	throw new BilibiliError(t('errMetaParseApi'));
}

/** 页面解析兜底：view 接口失败时（如风控、接口变更）从视频页 HTML 提取元数据 */
async function fetchVideoResourceByPage(bvid: string, cookie: string, signal?: AbortSignal): Promise<VideoResource> {
	const { status, text: html } = await fetchTextWithRetry(
		`https://www.bilibili.com/video/${bvid}/`,
		bilibiliHeaders(cookie),
		t('errBiliPageRequest'),
		signal,
	);
	if (status < 200 || status >= 300) {
		throw new BilibiliError(`${t('errBiliPageRequest')}（HTTP ${status}）`);
	}
	if (html.length < 500) {
		throw new BilibiliError(t('errBiliPageBlocked'));
	}
	const stateJson = extractJsonAfterMarker(html, 'window.__INITIAL_STATE__=');
	const parsed = stateJson ? safeParseJson(stateJson) : null;
	const videoData = pick(parsed, 'videoData');
	const resource = toVideoMeta(videoData, bvid);
	if (resource) return resource;
	throw new BilibiliError(t('errMetaParsePage'));
}

/** 获取视频元数据：先走公开接口，失败时尝试页面解析兜底；会话内短窗缓存（元数据为公开数据，与 cookie 无关） */
export async function fetchVideoResource(bvid: string, cookie: string, signal?: AbortSignal): Promise<VideoResource> {
	const cached = lookupCache(resourceCache, bvid);
	if (cached) return cached;
	try {
		const resource = await fetchVideoResourceByApi(bvid, cookie, signal);
		putCache(resourceCache, bvid, resource);
		return resource;
	} catch (apiError) {
		throwIfCancelled(signal);
		try {
			const resource = await fetchVideoResourceByPage(bvid, cookie, signal);
			putCache(resourceCache, bvid, resource);
			return resource;
		} catch (pageError) {
			if (pageError instanceof CancelledError) throw pageError;
			throw new BilibiliError(
				t('errBiliBothFailed', { api: describeError(apiError), page: describeError(pageError) }),
			);
		}
	}
}

/** 通过 x/player/v2 接口获取字幕轨道列表与视频看点（同一响应，无额外请求）；会话内短窗缓存（cookie 影响 AI 轨道可见性，随键区分） */
export async function fetchSubtitleTracks(
	bvid: string,
	cid: number,
	cookie: string,
	signal?: AbortSignal,
): Promise<{ tracks: SubtitleTrack[]; chapters: VideoChapter[] }> {
	const cacheKey = `${bvid}:${cid}:${cookie ? 1 : 0}`;
	const cached = lookupCache(tracksCache, cacheKey);
	if (cached) return cached;
	const envelope = await getApiEnvelope(
		`https://api.bilibili.com/x/player/v2?bvid=${bvid}&cid=${cid}`,
		cookie,
		signal,
	);
	const rawTracks = asArray(pick(envelope.data, 'subtitle.subtitles'));
	const tracks: SubtitleTrack[] = [];
	for (const raw of rawTracks) {
		const record = asRecord(raw);
		const url = asString(record?.subtitle_url);
		const lan = asString(record?.lan);
		if (!url || !lan) continue;
		tracks.push({
			lan,
			lanDoc: asString(record?.lan_doc) || lan,
			url: url.startsWith('//') ? `https:${url}` : url,
			isAi: lan.startsWith('ai'),
		});
	}
	const result = { tracks, chapters: extractChapters(envelope.data) };
	putCache(tracksCache, cacheKey, result);
	return result;
}

/** 按设置中的语言优先级挑选字幕轨道；无匹配时回退到第一条可用轨道 */
export function pickSubtitleTrack(tracks: SubtitleTrack[], langPrefs: string): SubtitleTrack | null {
	if (tracks.length === 0) return null;
	const prefs = langPrefs
		.split(',')
		.map((item) => item.trim().toLowerCase())
		.filter((item) => item.length > 0);
	for (const pref of prefs) {
		const exact = tracks.find((track) => track.lan.toLowerCase() === pref);
		if (exact) return exact;
	}
	for (const pref of prefs) {
		const prefixMatch = tracks.find(
			(track) => track.lan.toLowerCase().startsWith(pref) || pref.startsWith(track.lan.toLowerCase()),
		);
		if (prefixMatch) return prefixMatch;
	}
	return tracks[0] ?? null;
}

/** 字幕行时间戳：缺失 / 非法（非有限数值或数字字符串）返回 null；0 是合法值（视频开头） */
function subtitleFrom(raw: unknown): number | null {
	if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
	if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) return Number(raw);
	return null;
}

/** 解析字幕 JSON 为按时间排序的行列表（导出供合并与单元测试） */
export function parseSubtitleLines(json: unknown): { from: number; content: string }[] {
	const rawLines = asArray(pick(json, 'body'));
	const lines: { from: number; content: string }[] = [];
	for (const raw of rawLines) {
		const record = asRecord(raw);
		const content = asString(record?.content).trim();
		if (!content) continue;
		// 时间戳缺失 / 非法：跳过该行而非静默置 0，避免 [00:00] 污染合并排序与时间提示
		const from = subtitleFrom(record?.from);
		if (from === null) continue;
		lines.push({ from, content });
	}
	lines.sort((a, b) => a.from - b.from);
	return lines;
}

/** 由解析行构造字幕结果（导出供合并路径复用） */
export function buildSubtitleResult(lines: { from: number; content: string }[], track: SubtitleTrack): SubtitleResult {
	const text = lines.map((line) => `[${formatSubtitleTimestamp(line.from)}] ${line.content}`).join('\n');
	return {
		text,
		trackLan: track.lan,
		trackDoc: track.lanDoc,
		lineCount: lines.length,
	};
}

/** 下载字幕 JSON 并拼接为带时间戳的纯文本，轨道来源信息在构造时一并填入 */
export async function fetchSubtitleContent(track: SubtitleTrack, signal?: AbortSignal): Promise<SubtitleResult> {
	// 字幕托管在 B 站 CDN，补充 Referer 防止防盗链校验
	const { status, text: rawText } = await fetchTextWithRetry(
		track.url,
		{ Referer: 'https://www.bilibili.com/' },
		t('errSubtitleDownload'),
		signal,
	);
	if (status < 200 || status >= 300) {
		throw new BilibiliError(`${t('errSubtitleDownload')}（HTTP ${status}）`);
	}
	const json = safeParseJson(rawText);
	const lines = parseSubtitleLines(json);
	if (lines.length === 0) {
		throw new BilibiliError(t('errSubtitleEmpty'));
	}
	return buildSubtitleResult(lines, track);
}

/** 合并去重的时间窗口（秒）：时间接近且内容相同的行视为重复（AI 字幕与人工字幕常重叠） */
const MERGE_DUP_WINDOW_SECONDS = 2;

/**
 * 多轨道按时间轴对齐合并：各轨道行先按「时间 + 轨道优先级」排序，
 * 与该内容上一次输出时间相比——窗口内同内容的行去重（AI 与人工字幕常逐句交错或慢半拍，
 * 仅比较相邻行会漏掉隔行的重复），不同内容的行都保留（如中英对照）。
 * 轨道优先级即语言优先级——主轨道的行先落位。导出供单元测试。
 */
export function mergeSubtitleLines(
	all: { from: number; content: string; order: number }[],
	windowSeconds = MERGE_DUP_WINDOW_SECONDS,
): string[] {
	const sorted = [...all].sort((a, b) => a.from - b.from || a.order - b.order);
	const out: { from: number; content: string }[] = [];
	/** 内容 → 该内容上一次输出的时间：交错轨道的重复行隔行出现也能命中 */
	const lastEmitByContent = new Map<string, number>();
	for (const line of sorted) {
		const last = lastEmitByContent.get(line.content);
		if (last !== undefined && Math.abs(line.from - last) <= windowSeconds) continue;
		out.push(line);
		lastEmitByContent.set(line.content, line.from);
	}
	return out.map((line) => `[${formatSubtitleTimestamp(line.from)}] ${line.content}`);
}

/** 按语言优先级选出多条轨道用于合并（主轨道在前；导出供单元测试）。
 * selectedLans 提供时按用户勾选的轨道顺序选用（手动勾选覆盖自动规则），否则按语言优先级。
 */
export function pickSubtitleTracksForMerge(
	tracks: SubtitleTrack[],
	langPrefs: string,
	selectedLans?: string[] | null,
): SubtitleTrack[] {
	if (tracks.length === 0) return [];
	const picked: SubtitleTrack[] = [];
	const seen = new Set<string>();
	if (selectedLans && selectedLans.length > 0) {
		// 手动勾选：按用户顺序选用勾选的轨道
		for (const lan of selectedLans) {
			const match = tracks.find((track) => track.lan === lan);
			if (match && !seen.has(match.lan)) {
				seen.add(match.lan);
				picked.push(match);
			}
		}
		return picked;
	}
	const prefs = langPrefs
		.split(',')
		.map((item) => item.trim().toLowerCase())
		.filter((item) => item.length > 0);
	// 先按偏好顺序精确匹配
	for (const pref of prefs) {
		const match = tracks.find((track) => track.lan.toLowerCase() === pref);
		if (match && !seen.has(match.lan)) {
			seen.add(match.lan);
			picked.push(match);
		}
	}
	// 再补充其余轨道（未在偏好中列出的语言也并入，保证不丢内容）
	for (const track of tracks) {
		if (!seen.has(track.lan)) {
			seen.add(track.lan);
			picked.push(track);
		}
	}
	return picked;
}

/** 下载并按时间轴合并多条字幕轨道；返回合并文本与来源轨道信息。
 * selectedLans 提供时按用户勾选的轨道合并（手动勾选覆盖自动规则）。
 */
export async function fetchMergedSubtitleContent(
	tracks: SubtitleTrack[],
	langPrefs: string,
	signal?: AbortSignal,
	selectedLans?: string[] | null,
): Promise<SubtitleResult> {
	const picked = pickSubtitleTracksForMerge(tracks, langPrefs, selectedLans);
	if (picked.length === 0) {
		throw new BilibiliError(t('errTrackPick'));
	}
	const all: { from: number; content: string; order: number }[] = [];
	let failed = 0;
	// 受限并发下载（轨道通常 2-5 条，并发后取字幕阶段近乎并行）；单轨失败不中断合并
	await runPool(
		picked,
		async (track, index) => {
			const { status, text: rawText } = await fetchTextWithRetry(
				track.url,
				{ Referer: 'https://www.bilibili.com/' },
				t('errSubtitleDownload'),
				signal,
			);
			if (status < 200 || status >= 300) {
				throw new BilibiliError(`${t('errSubtitleDownload')}（HTTP ${status}）`);
			}
			const json = safeParseJson(rawText);
			for (const line of parseSubtitleLines(json)) all.push({ ...line, order: index });
		},
		Math.max(1, Math.min(3, picked.length)),
		{
			signal,
			onItemError: (error) => {
				// 取消立即中止整池；单轨失败（如 404）不中断合并：其余轨道照常合并
				if (error instanceof CancelledError) return 'fatal';
				failed++;
				return 'collected';
			},
		},
	);
	if (all.length === 0) {
		throw new BilibiliError(t('errSubtitleEmpty'));
	}
	const lans = picked.map((track) => track.lan).join('+');
	const docs = picked.map((track) => track.lanDoc).join(' / ');
	return {
		text: mergeSubtitleLines(all).join('\n'),
		trackLan: lans,
		trackDoc: docs,
		lineCount: all.length,
		mergeFailedTracks: failed,
	};
}

/**
 * 定位输入 URL 中 ?p= 指定的分P：切换用于字幕接口的 cid，并把视频链接调整为该分P。
 * 未提供或非法时保持主 cid（P1）。
 */
export function applyRequestedPage(resource: VideoResource, pageNumber?: number): VideoResource {
	if (!pageNumber || pageNumber < 1) return resource;
	const target = resource.pages.find((page) => page.page === pageNumber);
	if (!target) {
		throw new BilibiliError(t('errPageNotFound', { page: pageNumber, total: resource.pages.length }));
	}
	return { ...resource, cid: target.cid, meta: withPageMeta(resource.meta, target) };
}

/**
 * 获取字幕轨道列表 + 看点 + 选定字幕内容（单视频、分P切换、批量共用）。
 * merge 为 true 且存在多条轨道时按时间轴合并多轨道（AI 与人工字幕常互补），
 * 否则按语言优先级选单轨道；无轨道或选不出轨道时报错。
 */
export async function fetchSubtitleForCid(
	bvid: string,
	cid: number,
	cookie: string,
	langPrefs: string,
	merge?: boolean,
	signal?: AbortSignal,
	selectedLans?: string[] | null,
): Promise<{ tracks: SubtitleTrack[]; chapters: VideoChapter[]; subtitle: SubtitleResult }> {
	throwIfCancelled(signal);
	const { tracks, chapters } = await fetchSubtitleTracks(bvid, cid, cookie, signal);
	if (tracks.length === 0) {
		throw new BilibiliError(t('errNoSubtitle'));
	}
	const picked = pickSubtitleTrack(tracks, langPrefs);
	let subtitle: SubtitleResult;
	if (merge && tracks.length > 1) {
		subtitle = await fetchMergedSubtitleContent(tracks, langPrefs, signal, selectedLans);
	} else {
		if (!picked) {
			throw new BilibiliError(t('errTrackPick'));
		}
		subtitle = await fetchSubtitleContent(picked, signal);
	}
	return { tracks, chapters, subtitle };
}

/**
 * 按 BV 号获取视频 + 字幕轨道列表 + 选定字幕内容 + 视频看点（批量/单视频共用）。
 * 返回的 resource.meta 已按分P调整链接；pageNumber 仅单视频流程传入（批量队列按 BV 号组织，始终取 P1）。
 * merge 为 true 且存在多条轨道时按时间轴合并多轨道（其余情况选单轨道）。
 */
export async function fetchResourceByBvid(
	bvid: string,
	cookie: string,
	langPrefs: string,
	onStage?: (stage: 'metadata' | 'subtitle') => void,
	signal?: AbortSignal,
	pageNumber?: number,
	merge?: boolean,
): Promise<{ resource: VideoResource; subtitle: SubtitleResult; tracks: SubtitleTrack[]; chapters: VideoChapter[] }> {
	onStage?.('metadata');
	const fetched = await fetchVideoResource(bvid, cookie, signal);
	const resource = applyRequestedPage(fetched, pageNumber);

	onStage?.('subtitle');
	const { tracks, chapters, subtitle } = await fetchSubtitleForCid(
		resource.meta.bvid,
		resource.cid,
		cookie,
		langPrefs,
		merge,
		signal,
	);
	return { resource, subtitle, tracks, chapters };
}

/** 校验 Bilibili Cookie 登录态（nav 接口；-101 表示未登录） */
export async function checkCookieLogin(cookie: string, signal?: AbortSignal): Promise<boolean> {
	const { status, text: rawText } = await fetchTextWithRetry(
		'https://api.bilibili.com/x/web-interface/nav',
		bilibiliHeaders(cookie),
		t('errBiliNetwork'),
		signal,
	);
	if (status < 200 || status >= 300) {
		throw new BilibiliError(t('errBiliHttp', { status }));
	}
	const json = safeParseJson(rawText);
	const code = asNumber(pick(json, 'code'));
	if (code === -101) return false;
	if (code !== 0) {
		throw new BilibiliError(mapApiError(code, asString(pick(json, 'message'))));
	}
	const isLogin = pick(json, 'data.isLogin');
	return isLogin === 1 || isLogin === true;
}
