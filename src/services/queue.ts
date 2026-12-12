import { parseBatchInputs, resolveBvid } from './bilibili';
import { CancelledError, throwIfCancelled } from '../utils/net';
import { describeError } from '../utils/text';

export type QueueItemStatus = 'pending' | 'running' | 'done' | 'failed';

export interface QueueItem {
	bvid: string;
	/** 元数据获取后补充的视频标题 */
	title?: string;
	status: QueueItemStatus;
	/** 失败原因（仅 failed） */
	message?: string;
	/** 保存成功后的笔记路径（done 项可点击打开） */
	notePath?: string;
}

/**
 * 批量队列状态机：条目列表与状态流转。不依赖 DOM——条目变化时回调 onChange，
 * 由队列面板据此重绘（导出供编排层与单元测试使用）。
 */
export class BatchQueueState {
	private items: QueueItem[] = [];

	constructor(private readonly onChange: (items: readonly QueueItem[]) => void) {}

	get list(): readonly QueueItem[] {
		return this.items;
	}

	/** 以候选列表初始化队列（批量解析完成后调用） */
	start(bvids: string[]): void {
		this.items = bvids.map((bvid) => ({ bvid, status: 'pending' as const }));
		this.render();
	}

	find(bvid: string): QueueItem | undefined {
		return this.items.find((item) => item.bvid === bvid);
	}

	/** 更新条目并通知变化 */
	set(bvid: string, patch: Partial<Omit<QueueItem, 'bvid'>>): void {
		const item = this.find(bvid);
		if (!item) return;
		Object.assign(item, patch);
		this.render();
	}

	/** 当前全部失败项的 BV 号 */
	failedBvids(): string[] {
		return this.items.filter((item) => item.status === 'failed').map((item) => item.bvid);
	}

	/** 清空队列（新任务开始时调用） */
	reset(): void {
		this.items = [];
		this.render();
	}

	/**
	 * 从持久化数据恢复队列（跨会话续跑）：running 视为中断回退为 pending，
	 * 其余状态原样保留（done 项可点击打开笔记，failed 项可重试）；非法条目丢弃。
	 */
	restore(items: readonly QueueItem[]): void {
		this.items = items
			.filter(
				(item): item is QueueItem =>
					!!item &&
					typeof item === 'object' &&
					typeof item.bvid === 'string' &&
					item.bvid.trim() !== '' &&
					(item.status === 'pending' || item.status === 'running' || item.status === 'done' || item.status === 'failed'),
			)
			.map((item) => ({ ...item, status: item.status === 'running' ? ('pending' as const) : item.status }));
		this.render();
	}

	private render(): void {
		this.onChange(this.items);
	}
}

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
