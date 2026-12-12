import { requestUrl } from 'obsidian';
import { t } from '../i18n';
import type { SubtitleResult, SubtitleTrack, VideoChapter, VideoMeta, VideoPage } from '../types';
import { asArray, asNumber, asRecord, asString, pick, safeParseJson } from '../utils/json';
import { CancelledError, throwIfCancelled, withCancellation, withRetry } from '../utils/net';
import { describeError, formatSubtitleTimestamp } from '../utils/text';

export class BilibiliError extends Error {}

/** 视频元数据、用于字幕接口的 cid 及分P列表 */
export interface VideoResource {
	meta: VideoMeta;
	cid: number;
	/** 分P列表（单P视频为单元素，page=1） */
	pages: VideoPage[];
}

const BVID_PATTERN = /BV[0-9A-Za-z]{10}/;
const B23_PATTERN = /b23\.tv\/([0-9A-Za-z]+)/i;
const AID_PATTERN = /\bav(\d+)\b/i;
/** 批量提取用的全局变体：由上方单一正则派生，避免两处模式漂移；matchAll 内部克隆正则，不共享 lastIndex */
const BVID_PATTERN_GLOBAL = new RegExp(BVID_PATTERN.source, 'g');
const B23_PATTERN_GLOBAL = new RegExp(B23_PATTERN.source, 'gi');
const AID_PATTERN_GLOBAL = new RegExp(AID_PATTERN.source, 'gi');

/** 网络级失败自动重试次数与退避基数（仅网络层错误；风控/业务错误码不自动重试） */
const REQUEST_MAX_ATTEMPTS = 3;
const REQUEST_RETRY_BASE_DELAY_MS = 800;

/** Bilibili 请求头：固定 Referer/Origin，Cookie 可选（导出供 danmaku 等同域服务复用） */
export function bilibiliHeaders(cookie: string): Record<string, string> {
	const headers: Record<string, string> = {
		Referer: 'https://www.bilibili.com/',
		Origin: 'https://www.bilibili.com',
	};
	const trimmed = cookie.trim();
	if (trimmed) headers.Cookie = trimmed;
	return headers;
}

/** 从输入中直接解析 BV 号（支持完整 URL、带 query 参数的 URL、纯 BV 号） */
export function parseBvidFromInput(input: string): string | null {
	const match = BVID_PATTERN.exec(input);
	return match ? match[0] : null;
}

/** 从输入中解析 b23.tv 短链代码 */
export function parseB23Code(input: string): string | null {
	const match = B23_PATTERN.exec(input);
	return match ? (match[1] ?? null) : null;
}

/** 从输入中解析分P参数（URL 中的 ?p=N 或 &p=N）；无参数或值非法时返回 null（导出供单元测试） */
export function parsePageParam(input: string): number | null {
	const match = /[?&]p=(\d+)/.exec(input);
	if (!match) return null;
	const page = Number(match[1]);
	return page >= 1 ? page : null;
}

/** 从输入中解析 av 号（如 av170001 或 /video/av170001，大小写不敏感）；无匹配返回 null（导出供单元测试） */
export function parseAidFromInput(input: string): number | null {
	const match = AID_PATTERN.exec(input);
	if (!match) return null;
	const aid = Number(match[1]);
	return aid > 0 ? aid : null;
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

/** 将 Bilibili API 业务错误码转换为用户可读消息（导出供单元测试） */
export function mapApiError(code: number, message: string): string {
	if (code === -412 || code === -352) {
		return t('errRiskControl');
	}
	if (code === -404 || code === 62002) {
		return t('errVideoNotFound');
	}
	if (code === 62012) {
		return t('errVideoPrivate');
	}
	if (code === -400) {
		return `${t('errBiliBadRequest', { message: '' })}${message ? `${t('messageSuffix')}${message}` : ''}`;
	}
	return t('errBiliGeneric', {
		code,
		message: message ? `${t('messageSuffix')}${message}` : '',
	});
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

/** 从接口数据中提取分P列表；无 pages 字段时回退为以主 cid 构成的单分P（时长取整视频时长） */
function extractPages(
	record: Record<string, unknown>,
	fallbackCid: number,
	fallbackTitle: string,
	fallbackDuration: number,
): VideoPage[] {
	const pages: VideoPage[] = [];
	for (const rawPage of asArray(record.pages)) {
		const pageRecord = asRecord(rawPage);
		const pageCid = asNumber(pageRecord?.cid);
		if (pageCid <= 0) continue;
		const pageNo = asNumber(pageRecord?.page) || pages.length + 1;
		pages.push({
			cid: pageCid,
			page: pageNo,
			title: asString(pageRecord?.part).trim() || `P${pageNo}`,
			duration: asNumber(pageRecord?.duration),
		});
	}
	if (pages.length === 0) {
		pages.push({ cid: fallbackCid, page: 1, title: fallbackTitle, duration: fallbackDuration });
	}
	return pages;
}

/** 视频页面链接：P2 及以后带 ?p=N，P1 不带参数（与历史写法一致） */
export function videoUrlForPage(bvid: string, page: number): string {
	const base = `https://www.bilibili.com/video/${bvid}/`;
	return page > 1 ? `${base}?p=${page}` : base;
}

/**
 * 按分P调整元数据中的视频链接：笔记链接与时间戳跳转链接都落到被总结的分P，而不是总落到 P1。
 * 链接由 BV 号与分P序号重建，可对已调整过的元数据重复调用（页面内来回切换分P）。
 */
export function withPageMeta(meta: VideoMeta, page: VideoPage | undefined): VideoMeta {
	if (!page || !meta.bvid) return meta;
	return { ...meta, url: videoUrlForPage(meta.bvid, page.page) };
}

/** 把接口/页面数据中的视频字段归一化为 VideoMeta；解析失败返回 null（导出供单元测试） */
export function toVideoMeta(raw: unknown, bvid: string): VideoResource | null {
	const record = asRecord(raw);
	if (!record) return null;
	const title = asString(record.title).trim();
	const cid = asNumber(record.cid);
	if (!title || cid <= 0) return null;
	const owner = asRecord(record.owner);
	const effectiveBvid = asString(record.bvid) || bvid;
	const duration = asNumber(record.duration);
	const meta: VideoMeta = {
		bvid: effectiveBvid,
		title,
		author: asString(owner?.name).trim() || t('untitledAuthor'),
		publishDate: asNumber(record.pubdate),
		duration,
		desc: asString(record.desc).trim(),
		cover: asString(record.pic),
		url: videoUrlForPage(effectiveBvid, 1),
		source: 'bilibili',
	};
	return { meta, cid, pages: extractPages(record, cid, title, duration) };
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

/**
 * 从视频页面 HTML 中的 window.__INITIAL_STATE__ 提取 JSON（花括号配对，感知字符串转义）。
 * 导出供单元测试。
 */
export function extractJsonAfterMarker(html: string, marker: string): string | null {
	const start = html.indexOf(marker);
	if (start < 0) return null;
	const objectStart = start + marker.length;
	if (html.charAt(objectStart) !== '{') return null;
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = objectStart; i < html.length; i++) {
		const ch = html.charAt(i);
		if (inString) {
			if (escaped) escaped = false;
			else if (ch === '\\') escaped = true;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') inString = true;
		else if (ch === '{') depth++;
		else if (ch === '}') {
			depth--;
			if (depth === 0) return html.slice(objectStart, i + 1);
		}
	}
	return null;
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

/** 获取视频元数据：先走公开接口，失败时尝试页面解析兜底 */
export async function fetchVideoResource(bvid: string, cookie: string, signal?: AbortSignal): Promise<VideoResource> {
	try {
		return await fetchVideoResourceByApi(bvid, cookie, signal);
	} catch (apiError) {
		throwIfCancelled(signal);
		try {
			return await fetchVideoResourceByPage(bvid, cookie, signal);
		} catch (pageError) {
			if (pageError instanceof CancelledError) throw pageError;
			throw new BilibiliError(
				t('errBiliBothFailed', { api: describeError(apiError), page: describeError(pageError) }),
			);
		}
	}
}

/**
 * 从接口数据中提取视频看点（UP 主标注的章节时间轴）；
 * 字段缺失、结构变更或条目不完整时返回空数组，调用方据此省略章节材料（导出供单元测试）。
 */
export function extractChapters(data: unknown): VideoChapter[] {
	const chapters: VideoChapter[] = [];
	for (const raw of asArray(pick(data, 'view_points'))) {
		const record = asRecord(raw);
		const from = asNumber(record?.from);
		const to = asNumber(record?.to);
		const content = asString(record?.content).trim();
		if (!content || from < 0 || to <= from) continue;
		chapters.push({ from, to, content });
	}
	return chapters;
}

/** 通过 x/player/v2 接口获取字幕轨道列表与视频看点（同一响应，无额外请求） */
export async function fetchSubtitleTracks(
	bvid: string,
	cid: number,
	cookie: string,
	signal?: AbortSignal,
): Promise<{ tracks: SubtitleTrack[]; chapters: VideoChapter[] }> {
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
	return { tracks, chapters: extractChapters(envelope.data) };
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

/** 解析字幕 JSON 为按时间排序的行列表（导出供合并与单元测试） */
export function parseSubtitleLines(json: unknown): { from: number; content: string }[] {
	const rawLines = asArray(pick(json, 'body'));
	const lines: { from: number; content: string }[] = [];
	for (const raw of rawLines) {
		const record = asRecord(raw);
		const content = asString(record?.content).trim();
		if (!content) continue;
		lines.push({ from: asNumber(record?.from), content });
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

/** 合并去重的时间窗口（秒）：时间接近且内容相同的行视为重复（AI 字幕与人工字幕常重叠） */
const MERGE_DUP_WINDOW_SECONDS = 2;

/**
 * 多轨道按时间轴对齐合并：各轨道行先按「时间 + 轨道优先级」排序，
 * 时间接近（窗口内）且内容相同的行去重；内容不同时都保留（如中英对照）。
 * 轨道优先级即语言优先级——主轨道的行先落位，导出供单元测试。
 */
export function mergeSubtitleLines(
	all: { from: number; content: string; order: number }[],
	windowSeconds = MERGE_DUP_WINDOW_SECONDS,
): string[] {
	const sorted = [...all].sort((a, b) => a.from - b.from || a.order - b.order);
	const out: { from: number; content: string }[] = [];
	for (const line of sorted) {
		const prev = out[out.length - 1];
		if (prev && Math.abs(line.from - prev.from) <= windowSeconds && line.content === prev.content) continue;
		out.push(line);
	}
	return out.map((line) => `[${formatSubtitleTimestamp(line.from)}] ${line.content}`);
}

/** 按语言优先级选出多条轨道用于合并（主轨道在前；导出供单元测试） */
export function pickSubtitleTracksForMerge(tracks: SubtitleTrack[], langPrefs: string): SubtitleTrack[] {
	if (tracks.length === 0) return [];
	const prefs = langPrefs
		.split(',')
		.map((item) => item.trim().toLowerCase())
		.filter((item) => item.length > 0);
	const picked: SubtitleTrack[] = [];
	const seen = new Set<string>();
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

/** 下载并按时间轴合并多条字幕轨道；返回合并文本与来源轨道信息 */
export async function fetchMergedSubtitleContent(
	tracks: SubtitleTrack[],
	langPrefs: string,
	signal?: AbortSignal,
): Promise<SubtitleResult> {
	const picked = pickSubtitleTracksForMerge(tracks, langPrefs);
	if (picked.length === 0) {
		throw new BilibiliError(t('errTrackPick'));
	}
	const all: { from: number; content: string; order: number }[] = [];
	let failed = 0;
	for (const [order, track] of picked.entries()) {
		try {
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
			for (const line of parseSubtitleLines(json)) all.push({ ...line, order });
		} catch (error) {
			if (error instanceof CancelledError) throw error;
			// 单轨失败（如 404）不中断合并：其余轨道照常合并
			failed++;
		}
	}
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
): Promise<{ tracks: SubtitleTrack[]; chapters: VideoChapter[]; subtitle: SubtitleResult }> {
	throwIfCancelled(signal);
	const { tracks, chapters } = await fetchSubtitleTracks(bvid, cid, cookie, signal);
	if (tracks.length === 0) {
		throw new BilibiliError(t('errNoSubtitle'));
	}
	const picked = pickSubtitleTrack(tracks, langPrefs);
	let subtitle: SubtitleResult;
	if (merge && tracks.length > 1) {
		subtitle = await fetchMergedSubtitleContent(tracks, langPrefs, signal);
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

/**
 * 从输入中提取全部候选：BV 号优先，其次 b23.tv 短链，最后 av 号（归一为小写）；无匹配时原样返回单个输入。
 * b23 短链里内嵌的 av 号（如 b23.tv/av170001）只按短链处理，不重复计入。
 */
export function parseBatchInputs(input: string): string[] {
	const bvids = Array.from(input.matchAll(BVID_PATTERN_GLOBAL), (m) => m[0]);
	const codes = Array.from(input.matchAll(B23_PATTERN_GLOBAL), (m) => m[1] ?? '').filter(
		(code) => code.length > 0,
	);
	const aids = Array.from(input.replace(B23_PATTERN_GLOBAL, '').matchAll(AID_PATTERN_GLOBAL), (m) => `av${m[1] ?? ''}`);
	const seen = new Set<string>();
	const result: string[] = [];
	for (const item of [...bvids, ...codes.map((code) => `https://b23.tv/${code}`), ...aids]) {
		if (!seen.has(item)) {
			seen.add(item);
			result.push(item);
		}
	}
	if (result.length === 0) {
		const trimmed = input.trim();
		return trimmed ? [trimmed] : [];
	}
	return result;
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
