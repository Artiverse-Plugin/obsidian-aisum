/** 单元测试用的 obsidian 模块桩：仅覆盖被测模块在加载期引用的 API，纯函数测试不应真正发起网络请求 */
export function requestUrl(): never {
	throw new Error('单元测试中不应调用 requestUrl');
}

export function normalizePath(path: string): string {
	return path;
}

export class TFile {}
export class TFolder {}
