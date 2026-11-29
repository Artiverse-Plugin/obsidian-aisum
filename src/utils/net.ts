/** 网络请求辅助工具 */

/**
 * 为 Promise 增加超时限制。
 * 注意：requestUrl 不支持 AbortSignal，超时后底层连接可能仍会完成，
 * 但调用方会立即收到错误并可以继续执行。
 */
export function withTimeout<T>(
	promise: Promise<T>,
	timeoutSeconds: number,
	message: string,
): Promise<T> {
	if (!(timeoutSeconds > 0)) return promise;
	let timer: number | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = window.setTimeout(() => reject(new Error(message)), timeoutSeconds * 1000);
	});
	return Promise.race([promise, timeout]).finally(() => {
		if (timer !== undefined) window.clearTimeout(timer);
	});
}
