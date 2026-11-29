import { parseBatchInputs, resolveBvid } from './bilibili';
import { CancelledError, throwIfCancelled } from '../utils/net';
import { describeError } from '../utils/text';

/** 批量队列执行结果 */
export interface BatchQueueResult {
	ok: number;
	total: number;
	failures: { bvid: string; message: string }[];
}

/**
 * 执行批量队列（worker pool，并发度由 concurrency 控制）：单条失败不中断（取消除外），
 * 返回成功数与失败清单。task 抛出 CancelledError 时整体中止并向调用方上抛。
 */
export async function runBatchQueue(
	bvids: string[],
	task: (bvid: string, index: number) => Promise<void>,
	signal?: AbortSignal,
	concurrency = 1,
): Promise<BatchQueueResult> {
	const failures: { bvid: string; message: string }[] = [];
	const total = bvids.length;
	let nextIndex = 0;

	const runWorker = async (): Promise<void> => {
		for (;;) {
			throwIfCancelled(signal);
			const index = nextIndex;
			nextIndex++;
			if (index >= total) return;
			const bvid = bvids[index];
			if (!bvid) continue;
			try {
				await task(bvid, index + 1);
			} catch (error) {
				if (error instanceof CancelledError) throw error;
				failures.push({ bvid, message: describeError(error) });
			}
		}
	};

	const workerCount = Math.max(1, Math.min(Math.floor(concurrency), total || 1));
	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	// 任一 worker 因取消中止时整体上抛；此处兜底在取消后不再返回部分结果
	throwIfCancelled(signal);
	return { ok: total - failures.length, total, failures };
}

/**
 * 解析批量输入为去重后的 BV 号列表（短链/av 号需逐个请求，并发 3 展开）。
 * 保持原语义：任一候选解析失败即整体失败（取消除外）；解析结果保持输入顺序并去重。
 */
export async function resolveBatchBvids(input: string, signal?: AbortSignal): Promise<string[]> {
	const candidates = parseBatchInputs(input);
	const resolved: (string | undefined)[] = Array.from<string | undefined>({ length: candidates.length });
	let nextIndex = 0;
	let firstError: Error | undefined;

	const runWorker = async (): Promise<void> => {
		for (;;) {
			throwIfCancelled(signal);
			const index = nextIndex;
			nextIndex++;
			if (index >= candidates.length) return;
			try {
				resolved[index] = await resolveBvid(candidates[index] ?? '', signal);
			} catch (error) {
				if (error instanceof CancelledError) throw error;
				// 记录首个错误并停止本 worker：其余已发起的请求收敛后整体失败
				firstError ??= error instanceof Error ? error : new Error(describeError(error));
				return;
			}
		}
	};

	const workerCount = Math.max(1, Math.min(3, candidates.length));
	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	throwIfCancelled(signal);
	if (firstError) throw firstError;

	const bvids: string[] = [];
	for (const bvid of resolved) {
		if (bvid && !bvids.includes(bvid)) bvids.push(bvid);
	}
	return bvids;
}
