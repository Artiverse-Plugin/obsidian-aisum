/**
 * 本地错误诊断（纯内存环形缓冲，不落盘、不上传）：记录最近发生的错误，
 * 供设置页「最近错误」诊断面板查看——把静默失败变为可排查。
 */
export interface DiagnosticsEntry {
	/** 发生时间（Unix 毫秒） */
	time: number;
	/** 错误文案 */
	message: string;
}

const ERROR_BUFFER_CAPACITY = 50;
const entries: DiagnosticsEntry[] = [];

/** 记录一条错误（超出容量时淘汰最旧；导出供单元测试） */
export function recordError(message: string): void {
	entries.push({ time: Date.now(), message });
	if (entries.length > ERROR_BUFFER_CAPACITY) entries.shift();
}

/** 读取全部记录（最新在后；返回副本，调用方改动不影响缓冲） */
export function getErrors(): DiagnosticsEntry[] {
	return entries.map((entry) => ({ ...entry }));
}

/** 清空记录（导出供单元测试） */
export function clearErrors(): void {
	entries.length = 0;
}
