/**
 * Bilibili 输入解析与响应归一化（纯函数，无网络）。
 * 从 bilibili.ts 抽出：链接解析、元数据归一化、章节提取等纯逻辑集中于此，
 * 网络层（bilibili.ts）只负责请求；解析规则的改动不必通读网络代码。
 */
import { t } from '../i18n';
import type { VideoChapter, VideoMeta, VideoPage } from '../types';
import { asArray, asNumber, asRecord, asString, pick } from '../utils/json';

const BVID_PATTERN = /BV[0-9A-Za-z]{10}/;
const B23_PATTERN = /b23\.tv\/([0-9A-Za-z]+)/i;
const AID_PATTERN = /\bav(\d+)\b/i;
/** 批量提取用的全局变体：由上方单一正则派生，避免两处模式漂移；matchAll 内部克隆正则，不共享 lastIndex */
const BVID_PATTERN_GLOBAL = new RegExp(BVID_PATTERN.source, 'g');
const B23_PATTERN_GLOBAL = new RegExp(B23_PATTERN.source, 'gi');
const AID_PATTERN_GLOBAL = new RegExp(AID_PATTERN.source, 'gi');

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

/** 把接口/页面数据中的视频字段归一化为 VideoResource；解析失败返回 null（导出供单元测试） */
export function toVideoMeta(raw: unknown, bvid: string): { meta: VideoMeta; cid: number; pages: VideoPage[] } | null {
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

/**
 * 协议入口输入归一化：多个链接可用空格、换行或 + 分隔（URL query 中 + 会被解码为空格，
 * 此处同时防御未解码的 + 字面量）；BV 号 / 短链 / av 号由 parseBatchInputs 混排提取。
 */
export function normalizeProtocolInput(input: string): string {
	return input.replace(/\+/g, ' ').trim();
}
