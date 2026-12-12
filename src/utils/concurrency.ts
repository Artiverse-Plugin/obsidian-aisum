import { throwIfCancelled } from './net';

export interface RunPoolOptions<T> {
	signal?: AbortSignal;
	/** 每完成一条回调（用于进度展示） */
	onProgress?: (completed: number) => void;
	/**
	 * 单条失败处置：'fatal'（含取消）上抛并中止整池；'collected' 记入失败继续其余条目。
	 * 未提供时任何失败都上抛（全或无语义）。
	 */
	onItemError?: (error: unknown, item: T, index: number) => 'fatal' | 'collected';
}

/**
 * 受限并发执行器：共享索引 + N 个 worker 抢占条目（导出供单元测试）。
 * 取代此前散落在 llm / bilibili / queue 三处的重复 worker-pool，
 * 取消检查、并发钳制与失败分类只在此一处维护。
 */
export async function runPool<T>(
	items: readonly T[],
	run: (item: T, index: number) => Promise<void>,
	concurrency: number,
	options: RunPoolOptions<T> = {},
): Promise<void> {
	const { signal, onProgress, onItemError } = options;
	let next = 0;
	let completed = 0;
	const worker = async (): Promise<void> => {
		for (;;) {
			throwIfCancelled(signal);
			const index = next;
			next++;
			const item = items[index];
			if (item === undefined) return;
			try {
				await run(item, index);
			} catch (error) {
				if (onItemError) {
					if (onItemError(error, item, index) === 'fatal') throw error;
				} else {
					throw error;
				}
			}
			completed++;
			onProgress?.(completed);
		}
	};
	const workerCount = Math.max(1, Math.min(Math.floor(concurrency), items.length || 1));
	await Promise.all(Array.from({ length: workerCount }, () => worker()));
}
