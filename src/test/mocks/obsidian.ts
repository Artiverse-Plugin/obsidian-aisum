/** 单元测试用的 obsidian 模块桩：仅覆盖被测模块在加载期引用的 API，纯函数测试不应真正发起网络请求 */
export function requestUrl(): never {
	throw new Error('单元测试中不应调用 requestUrl');
}

export function normalizePath(path: string): string {
	return path;
}

/** 视图层模块在渲染时调用；被测的纯函数（如步骤条状态计算）不会触及 DOM */
export function setIcon(): void {
	/* 空实现：Node 测试环境没有 DOM */
}

export class TFile {}
export class TFolder {}
