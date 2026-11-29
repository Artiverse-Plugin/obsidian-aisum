import { t } from '../i18n';
import { BilibiliError, fetchTextWithRetry } from './bilibili';
import { formatSubtitleTimestamp } from '../utils/text';

/** 弹幕采样上限：超长视频弹幕可达数万条，按时间均匀采样控制提示词体积 */
const DANMAKU_SAMPLE_LIMIT = 600;

/** 解码 XML 基本实体（弹幕文本常用） */
function decodeXmlEntities(text: string): string {
	return text
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, '&');
}

/** 解析弹幕 XML 中的 <d> 条目（导出供单元测试） */
export function parseDanmakuXml(xml: string): { time: number; text: string }[] {
	const items: { time: number; text: string }[] = [];
	const pattern = /<d p="([^"]*)">([\s\S]*?)<\/d>/g;
	let match = pattern.exec(xml);
	while (match) {
		const text = decodeXmlEntities((match[2] ?? '').trim());
		if (text) {
			const time = Number((match[1] ?? '').split(',')[0] ?? 0);
			items.push({ time: Number.isFinite(time) ? time : 0, text });
		}
		match = pattern.exec(xml);
	}
	return items;
}

/** 拉取弹幕（Cookie 可选）并按时长均匀采样为带时间戳文本 */
export async function fetchDanmaku(cid: number, cookie: string, signal?: AbortSignal): Promise<string> {
	const { status, text: xml } = await fetchTextWithRetry(
		`https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`,
		bilibiliDanmakuHeaders(cookie),
		t('errDanmakuRequest'),
		signal,
	);
	if (status < 200 || status >= 300) {
		throw new BilibiliError(`${t('errDanmakuRequest')}（HTTP ${status}）`);
	}
	const items = parseDanmakuXml(xml);
	if (items.length === 0) {
		throw new BilibiliError(t('errDanmakuEmpty'));
	}
	items.sort((a, b) => a.time - b.time);
	const sampled: { time: number; text: string }[] = [];
	if (items.length <= DANMAKU_SAMPLE_LIMIT) {
		sampled.push(...items);
	} else {
		const step = items.length / DANMAKU_SAMPLE_LIMIT;
		for (let i = 0; i < DANMAKU_SAMPLE_LIMIT; i++) {
			const item = items[Math.floor(i * step)];
			if (item) sampled.push(item);
		}
	}
	return sampled.map((item) => `[${formatSubtitleTimestamp(item.time)}] ${item.text}`).join('\n');
}

function bilibiliDanmakuHeaders(cookie: string): Record<string, string> {
	const headers: Record<string, string> = {
		Referer: 'https://www.bilibili.com/',
		Origin: 'https://www.bilibili.com',
	};
	const trimmed = cookie.trim();
	if (trimmed) headers.Cookie = trimmed;
	return headers;
}
