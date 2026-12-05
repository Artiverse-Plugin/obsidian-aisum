import { t } from '../i18n';
import { DEFAULT_SETTINGS } from '../types';
import { bilibiliHeaders, BilibiliError, fetchTextWithRetry } from './bilibili';
import { formatSubtitleTimestamp } from '../utils/text';

/** 弹幕采样上限（与设置默认值同源）：超长视频弹幕可达数万条，按时间均匀采样控制提示词体积 */
export const DANMAKU_SAMPLE_LIMIT = DEFAULT_SETTINGS.danmakuSampleLimit;
/** 采样条数设置项的合法范围（与设置页校验、迁移钳制保持一致） */
export const DANMAKU_SAMPLE_MIN = 50;
export const DANMAKU_SAMPLE_MAX = 2000;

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

/** 生效的弹幕采样条数：设置钳制到合法范围，非法值回退默认（导出供单元测试） */
export function resolveDanmakuSampleLimit(value: number): number {
	return Number.isInteger(value) && value >= DANMAKU_SAMPLE_MIN && value <= DANMAKU_SAMPLE_MAX
		? value
		: DANMAKU_SAMPLE_LIMIT;
}

/**
 * 按时间均匀采样到 limit 条以内（输入需已按时间排序；导出供单元测试）：
 * 不超限时原样返回，超限时按等步长抽取，保持时间分布。
 */
export function sampleDanmaku(
	items: readonly { time: number; text: string }[],
	limit: number,
): { time: number; text: string }[] {
	const cap = Math.max(1, Math.floor(limit));
	if (items.length <= cap) return [...items];
	const step = items.length / cap;
	const sampled: { time: number; text: string }[] = [];
	for (let i = 0; i < cap; i++) {
		const item = items[Math.floor(i * step)];
		if (item) sampled.push(item);
	}
	return sampled;
}

/** 拉取弹幕（Cookie 可选）并按时长均匀采样为带时间戳文本；limit 为采样条数上限 */
export async function fetchDanmaku(
	cid: number,
	cookie: string,
	signal?: AbortSignal,
	limit: number = DANMAKU_SAMPLE_LIMIT,
): Promise<string> {
	const { status, text: xml } = await fetchTextWithRetry(
		`https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`,
		bilibiliHeaders(cookie),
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
	return sampleDanmaku(items, limit).map((item) => `[${formatSubtitleTimestamp(item.time)}] ${item.text}`).join('\n');
}
