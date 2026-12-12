/** 网络请求辅助工具：超时、协作式取消与指数退避重试 */
import { t } from '../i18n';

/** 任务被用户取消时抛出的错误；调用方据此区分取消与真实失败 */
export class CancelledError extends Error {
	constructor(message = t('cancelledMsg')) {
		super(message);
		this.name = 'CancelledError';
	}
}

/** 取消信号已中止时抛出 CancelledError；未提供 signal 时为空操作 */
export function throwIfCancelled(signal?: AbortSignal): void {
	if (signal?.aborted) throw new CancelledError();
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => window.setTimeout(resolve, ms));
}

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

/**
 * 与取消信号竞速：signal 中止时立即抛出 CancelledError（底层请求继续完成，但结果被丢弃）。
 * 未提供 signal 时原样返回。
 */
export async function withCancellation<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return promise;
	throwIfCancelled(signal);
	let onAbort: (() => void) | undefined;
	const cancelled = new Promise<never>((_, reject) => {
		onAbort = () => reject(new CancelledError());
		signal.addEventListener('abort', onAbort, { once: true });
	});
	try {
		return await Promise.race([promise, cancelled]);
	} finally {
		// 任务先完成时移除监听，避免向短生命周期 signal 累积监听器
		if (onAbort) signal.removeEventListener('abort', onAbort);
	}
}

/** 错误可携带的建议重试延迟（毫秒），如 429 的 Retry-After；withRetry 取其与指数退避值的较大者 */
export function suggestedRetryDelay(error: unknown): number | undefined {
	if (error instanceof Error) {
		const value = (error as { retryAfterMs?: unknown }).retryAfterMs;
		if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
	}
	return undefined;
}

/** 等待退避延时；提供 signal 时，等待期间被取消则立即结束（用户取消不必等到退避走完） */
function sleepUnlessCancelled(ms: number, signal?: AbortSignal): Promise<void> {
	if (!signal) return sleep(ms);
	return new Promise((resolve, reject) => {
		let timer: number | undefined;
		const onAbort = (): void => {
			if (timer !== undefined) window.clearTimeout(timer);
			reject(new CancelledError());
		};
		if (signal.aborted) {
			onAbort();
			return;
		}
		signal.addEventListener('abort', onAbort, { once: true });
		timer = window.setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
	});
}

/**
 * 指数退避重试：shouldRetry(error) 为 true 且未达次数上限时，
 * 延时 base * 2^(n-1) + 随机抖动 后重试，避免并发重试踩踏；
 * 错误携带建议延迟（retryAfterMs）时取其与退避值的较大者。
 * 提供 signal 时，每次尝试前与退避等待期间都会响应取消（立即以 CancelledError 结束）。
 */
export async function withRetry<T>(
	task: () => Promise<T>,
	options: {
		maxAttempts: number;
		baseDelayMs: number;
		shouldRetry: (error: unknown) => boolean;
		signal?: AbortSignal;
	},
): Promise<T> {
	const maxAttempts = Math.max(1, Math.floor(options.maxAttempts));
	let lastError: unknown;
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		throwIfCancelled(options.signal);
		try {
			return await task();
		} catch (error) {
			lastError = error;
			if (attempt >= maxAttempts || !options.shouldRetry(error)) throw error;
			const backoff = Math.round(options.baseDelayMs * 2 ** (attempt - 1) + Math.random() * 250);
			const suggested = suggestedRetryDelay(error);
			await sleepUnlessCancelled(suggested !== undefined ? Math.max(backoff, suggested) : backoff, options.signal);
		}
	}
	// maxAttempts 已钳制为 ≥1，循环内必然 return 或 throw，此行仅为类型完备
	throw lastError instanceof Error ? lastError : new Error(t('retryFailed'));
}
