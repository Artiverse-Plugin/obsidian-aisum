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

/** 解析批量输入为去重后的 BV 号列表（短链逐个展开；解析失败视为整体失败并上抛） */
export async function resolveBatchBvids(input: string, signal?: AbortSignal): Promise<string[]> {
	const candidates = parseBatchInputs(input);
	const bvids: string[] = [];
	for (const candidate of candidates) {
		throwIfCancelled(signal);
		const bvid = await resolveBvid(candidate, signal);
		if (!bvids.includes(bvid)) bvids.push(bvid);
	}
	throwIfCancelled(signal);
	return bvids;
}
