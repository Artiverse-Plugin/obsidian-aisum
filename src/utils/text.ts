/** 文本与文件名处理工具 */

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

/** 渲染提示词模板中的 {{name}} 占位符，未提供的占位符保持原样 */
export function renderTemplate(template: string, vars: Record<string, string>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
		const value = Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : undefined;
		return value !== undefined ? value : match;
	});
}

/** 截断过长的文本，保留尾部提示 */
export function truncate(text: string, maxLength: number): string {
	if (text.length <= maxLength) return text;
	return `${text.slice(0, maxLength)}…`;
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
