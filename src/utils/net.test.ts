import { describe, expect, it } from 'vitest';
import {
	CancelledError,
	suggestedRetryDelay,
	throwIfCancelled,
	withCancellation,
	withRetry,
	withTimeout,
} from './net';

describe('withTimeout', () => {
	it('及时完成时返回结果', async () => {
		await expect(withTimeout(Promise.resolve('ok'), 1, '超时')).resolves.toBe('ok');
	});
	it('超时后以给定消息拒绝', async () => {
		const pending = new Promise<string>(() => undefined);
		await expect(withTimeout(pending, 0.02, '太慢了')).rejects.toThrow('太慢了');
	});
	it('timeoutSeconds 非正数时不加限制', async () => {
		const pending = new Promise<string>((resolve) => {
			window.setTimeout(() => resolve('done'), 5);
		});
		await expect(withTimeout(pending, 0, 'x')).resolves.toBe('done');
	});
});

describe('throwIfCancelled', () => {
	it('未中止或未提供 signal 时静默通过', () => {
		expect(() => throwIfCancelled(new AbortController().signal)).not.toThrow();
		expect(() => throwIfCancelled(undefined)).not.toThrow();
	});
	it('已中止时抛出 CancelledError', () => {
		const controller = new AbortController();
		controller.abort();
		expect(() => throwIfCancelled(controller.signal)).toThrow(CancelledError);
	});
});

describe('withCancellation', () => {
	it('未取消时返回结果', async () => {
		await expect(
			withCancellation(Promise.resolve('ok'), new AbortController().signal),
		).resolves.toBe('ok');
	});
	it('未提供 signal 时原样返回', async () => {
		await expect(withCancellation(Promise.resolve(1))).resolves.toBe(1);
	});
	it('已完成取消的 signal 立即抛出', async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(
			withCancellation(Promise.resolve('x'), controller.signal),
		).rejects.toThrow(CancelledError);
	});
	it('进行中取消时立即拒绝', async () => {
		const controller = new AbortController();
		const slow = new Promise<string>((resolve) => {
			window.setTimeout(() => resolve('late'), 50);
		});
		const raced = withCancellation(slow, controller.signal);
		window.setTimeout(() => controller.abort(), 5);
		await expect(raced).rejects.toThrow(CancelledError);
	});
});

describe('withRetry', () => {
	it('可重试错误后最终成功', async () => {
		let calls = 0;
		const result = await withRetry(
			async () => {
				calls++;
				if (calls < 3) throw new Error('transient');
				return 'ok';
			},
			{ maxAttempts: 3, baseDelayMs: 1, shouldRetry: () => true },
		);
		expect(result).toBe('ok');
		expect(calls).toBe(3);
	});
	it('suggestedRetryDelay 仅在正数数值时生效', () => {
		const err = new Error('x') as Error & { retryAfterMs?: unknown };
		expect(suggestedRetryDelay(err)).toBeUndefined();
		err.retryAfterMs = 100;
		expect(suggestedRetryDelay(err)).toBe(100);
		err.retryAfterMs = -5;
		expect(suggestedRetryDelay(err)).toBeUndefined();
		expect(suggestedRetryDelay(new Error('plain'))).toBeUndefined();
	});
	it('错误携带 retryAfterMs 时取建议延迟与退避的较大者', async () => {
		const error = new Error('rate limited') as Error & { retryAfterMs?: number };
		error.retryAfterMs = 60;
		let calls = 0;
		const start = Date.now();
		await expect(
			withRetry(
				async () => {
					calls++;
					throw error;
				},
				{ maxAttempts: 2, baseDelayMs: 5, shouldRetry: () => true },
			),
		).rejects.toThrow('rate limited');
		// 首次重试至少等待建议的 60ms（同量级退避仅 ~5ms）
		expect(Date.now() - start).toBeGreaterThanOrEqual(55);
		expect(calls).toBe(2);
	});
	it('不可重试错误立即上抛', async () => {
		let calls = 0;
		await expect(
			withRetry(
				async () => {
					calls++;
					throw new Error('fatal');
				},
				{ maxAttempts: 3, baseDelayMs: 1, shouldRetry: () => false },
			),
		).rejects.toThrow('fatal');
		expect(calls).toBe(1);
	});
	it('重试耗尽后抛出最后一次错误', async () => {
		let calls = 0;
		await expect(
			withRetry(
				async () => {
					calls++;
					throw new Error(`fail-${calls}`);
				},
				{ maxAttempts: 2, baseDelayMs: 1, shouldRetry: () => true },
			),
		).rejects.toThrow('fail-2');
		expect(calls).toBe(2);
	});
	it('maxAttempts 钳制为至少 1', async () => {
		await expect(
			withRetry(async () => 'ok', { maxAttempts: 0, baseDelayMs: 1, shouldRetry: () => true }),
		).resolves.toBe('ok');
	});
	it('退避等待期间取消：立即以 CancelledError 结束，不再重试', async () => {
		const controller = new AbortController();
		let calls = 0;
		const started = Date.now();
		const pending = withRetry(
			async () => {
				calls++;
				throw new Error('transient');
			},
			// 退避长达 60 秒：不响应取消的话，测试会一直挂着
			{ maxAttempts: 3, baseDelayMs: 60_000, shouldRetry: () => true, signal: controller.signal },
		);
		window.setTimeout(() => controller.abort(), 5);
		await expect(pending).rejects.toThrow(CancelledError);
		expect(calls).toBe(1);
		expect(Date.now() - started).toBeLessThan(30_000);
	});
	it('开始前已取消：不发起任何尝试', async () => {
		const controller = new AbortController();
		controller.abort();
		let calls = 0;
		await expect(
			withRetry(
				async () => {
					calls++;
					return 'x';
				},
				{ maxAttempts: 3, baseDelayMs: 1, shouldRetry: () => true, signal: controller.signal },
			),
		).rejects.toThrow(CancelledError);
		expect(calls).toBe(0);
	});
	it('未取消时 signal 不影响正常的退避重试', async () => {
		let calls = 0;
		await expect(
			withRetry(
				async () => {
					calls++;
					throw new Error('transient');
				},
				{ maxAttempts: 2, baseDelayMs: 1, shouldRetry: () => true, signal: new AbortController().signal },
			),
		).rejects.toThrow('transient');
		expect(calls).toBe(2);
	});
});
