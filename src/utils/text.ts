/** 文本与文件名处理工具 */

import { t } from '../i18n';
import type { Messages } from '../i18n/zh';

/**
 * 组装「前缀 + 错误详情」的用户可见错误文案：前缀键取自 Messages（如 errSavePrefix），
 * 详情由 describeError 统一转换。各错误展示点共用，避免前缀格式分散漂移。
 */
export function formatError(prefixKey: keyof Messages, error: unknown): string {
	return `${t(prefixKey)}${describeError(error)}`;
}

/**
 * 清理文件名：替换非法字符、去除控制字符与首尾空白点号、防止路径穿越。
 * 只返回安全的单个文件名片段（不含目录分隔符）。
 */
export function sanitizeFileName(input: string, maxLength = 80): string {
	// 控制字符用字符码过滤，避免在正则中书写控制字符范围
	const withoutControl = Array.from(input)
		.filter((ch) => {
			const code = ch.codePointAt(0);
			return code === undefined || code >= 0x20;
		})
		.join('');
	const replaced = withoutControl
		.replace(/[\\/:*?"<>|]/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/^\.+/, '')
		.trim();
	const truncated = replaced.length > maxLength ? replaced.slice(0, maxLength) : replaced;
	// 再次修剪，防止截断后结尾残留点号或空格（Windows 不允许）
	const cleaned = truncated.replace(/[.\s]+$/, '').trim();
	return cleaned || 'untitled';
}

/** 规范化设置中的输出目录：去除首尾斜杠与空白，返回空字符串表示 Vault 根目录 */
export function normalizeOutputDir(dir: string): string {
	return dir.trim().replace(/^[/\\]+|[/\\]+$/g, '').replace(/\\/g, '/');
}

/** 秒 → “h:mm:ss” 或 “mm:ss” */
export function formatDuration(totalSeconds: number): string {
	const s = Math.max(0, Math.floor(totalSeconds));
	const hours = Math.floor(s / 3600);
	const minutes = Math.floor((s % 3600) / 60);
	const seconds = s % 60;
	const mm = String(minutes).padStart(2, '0');
	const ss = String(seconds).padStart(2, '0');
	return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Unix 秒 → 本地 “YYYY-MM-DD” */
export function formatUnixDate(unixSeconds: number): string {
	if (!(unixSeconds > 0)) return '';
	const d = new Date(unixSeconds * 1000);
	return formatDate(d);
}

export function formatDate(d: Date): string {
	const yyyy = d.getFullYear();
	const mm = String(d.getMonth() + 1).padStart(2, '0');
	const dd = String(d.getDate()).padStart(2, '0');
	return `${yyyy}-${mm}-${dd}`;
}

/** 本地 “YYYY-MM-DD HH:mm:ss” */
export function formatDateTime(d: Date): string {
	const hh = String(d.getHours()).padStart(2, '0');
	const mi = String(d.getMinutes()).padStart(2, '0');
	const ss = String(d.getSeconds()).padStart(2, '0');
	return `${formatDate(d)} ${hh}:${mi}:${ss}`;
}

/** 本地 “YYYY-MM-DD HH:mm”（历史面板等紧凑日期展示）；无效日期返回空串 */
export function formatShortDateTime(d: Date): string {
	if (Number.isNaN(d.getTime())) return '';
	return `${formatDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 组装「一级标题 + 总结正文」：提示词模板要求模型以 `# 标题` 开头，
 * 正文首个非空行已是同名一级标题时不再重复添加，避免笔记与预览出现两个相同的 H1。
 */
export function composeSummaryMarkdown(title: string, summary: string): string {
	const body = summary.trim();
	const firstLine = body.split('\n').find((line) => line.trim() !== '') ?? '';
	const heading = /^#\s+(.+?)\s*$/.exec(firstLine);
	if (heading?.[1]?.trim() === title.trim()) return body;
	return `# ${title.trim()}\n\n${body}`;
}

/** 千分位格式化 token 数（页面统计与历史汇总用；笔记正文沿用原始数字） */
export function formatCount(value: number): string {
	return value.toLocaleString();
}

/** 文件冲突时间戳后缀：YYYYMMDD-HHmmss */
export function timestampSuffix(d: Date): string {
	const hh = String(d.getHours()).padStart(2, '0');
	const mi = String(d.getMinutes()).padStart(2, '0');
	const ss = String(d.getSeconds()).padStart(2, '0');
	return `${formatDate(d).replace(/-/g, '')}-${hh}${mi}${ss}`;
}

/** 秒 → “mm:ss”（用于字幕时间戳，超过 1 小时同样使用 mm:ss 以保持可排序性） */
export function formatSubtitleTimestamp(totalSeconds: number): string {
	const s = Math.max(0, Math.floor(totalSeconds));
	const minutes = Math.floor(s / 60);
	const seconds = s % 60;
	return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * 将值安全地写入 YAML（双引号标量）：转义反斜杠与双引号、去掉换行。
 */
export function escapeYaml(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

/** 渲染模板中的 {{name}} 占位符，未提供的占位符保持原样；数值自动转为字符串 */
export function renderTemplate(template: string, vars: Record<string, string | number>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
		const value = Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : undefined;
		return value !== undefined ? String(value) : match;
	});
}

/** 截断过长的文本，保留尾部提示 */
export function truncate(text: string, maxLength: number): string {
	if (text.length <= maxLength) return text;
	return `${text.slice(0, maxLength)}…`;
}

/** 解析 “mm:ss” 或 “h:mm:ss” 为秒；格式不符返回 null */
export function parseSubtitleTimestamp(value: string): number | null {
	const match = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
	if (!match) return null;
	const first = Number(match[1] ?? 0);
	const second = Number(match[2] ?? 0);
	// 两段是「分:秒」，三段是「时:分:秒」
	return match[3] === undefined ? first * 60 + second : first * 3600 + second * 60 + Number(match[3]);
}

/**
 * 将行首（允许列表 / 标题前缀）的 mm:ss 或 h:mm:ss 时间戳转换为 Bilibili 跳转链接。
 * 仅处理行首形式，避免误伤正文中的比例等数字；超出视频时长的时间戳不转换；
 * 围栏代码块内的行不转换（代码里的 12:30 不是时间戳）。
 * 分钟位支持三位数：formatSubtitleTimestamp 对 >99:59 的长视频输出如 100:30。
 * videoUrl 已带查询参数（如分P链接 ?p=2）时以 & 连接 t 参数。
 */
export function linkifyTimestamps(text: string, videoUrl: string, durationSeconds: number): string {
	const separator = videoUrl.includes('?') ? '&' : '?';
	// 逐行处理并跟踪围栏代码块：开栏记下标记，遇到同类且不短于它的围栏即闭合
	const linePattern = /^(\s*(?:[-*]\s*|#{1,6}\s*)?)(\d{1,3}:[0-5]\d(?::[0-5]\d)?)(?=\s|$|[^0-9:])/;
	let fence: string | null = null;
	const lines = text.split('\n').map((line) => {
		const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
		if (marker) {
			if (fence === null) fence = marker;
			else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
			return line;
		}
		if (fence !== null) return line;
		return line.replace(linePattern, (match, prefix: string, timestamp: string) => {
			const seconds = parseSubtitleTimestamp(timestamp);
			if (seconds === null) return match;
			if (durationSeconds > 0 && seconds > durationSeconds + 5) return match;
			return `${prefix}[${timestamp}](${videoUrl}${separator}t=${seconds})`;
		});
	});
	return lines.join('\n');
}

/** 统一将 unknown 错误转为可展示消息 */
export function describeError(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === 'string') return error;
	try {
		return JSON.stringify(error);
	} catch {
		return String(error);
	}
}
