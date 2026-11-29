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
 * 顺序执行批量队列：单条失败不中断（取消除外），返回成功数与失败清单。
 * task 抛出 CancelledError 时整体中止并向调用方上抛。
 */
export async function runBatchQueue(
	bvids: string[],
	task: (bvid: string, index: number) => Promise<void>,
	signal?: AbortSignal,
): Promise<BatchQueueResult> {
	const failures: { bvid: string; message: string }[] = [];
	let index = 0;
	for (const bvid of bvids) {
		throwIfCancelled(signal);
		index++;
		try {
			await task(bvid, index);
		} catch (error) {
			if (error instanceof CancelledError) throw error;
			failures.push({ bvid, message: describeError(error) });
		}
	}
	return { ok: bvids.length - failures.length, total: bvids.length, failures };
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
