import { setIcon } from 'obsidian';
import { t } from '../i18n';
import type { SummaryStage } from '../types';

/** 步骤条展示的阶段（按执行顺序）及其文案键 */
const STEP_STAGE_LABELS = [
	{ stage: 'parse', label: 'stepParse' },
	{ stage: 'metadata', label: 'stepMetadata' },
	{ stage: 'subtitle', label: 'stepSubtitle' },
	{ stage: 'summarize', label: 'stepSummarize' },
	{ stage: 'save', label: 'stepSave' },
] as const;

export type StepState = 'pending' | 'active' | 'done' | 'skipped' | 'error' | 'cancelled';

/**
 * 步骤条的阶段记忆：
 * - activeIndex：本轮最近一次「进行中」的步骤下标，-1 表示尚未进入任何步骤
 * - pristine：本轮尚未进入任何步骤
 * - skippedCount：本轮开头被跳过的步骤数（如手动转写直达「总结」时为 3）；
 *   这些步骤位于已走过的步骤之前，后续阶段推进时保持「跳过」而不是变成「已完成」
 */
export interface StepperMemory {
	activeIndex: number;
	pristine: boolean;
	skippedCount: number;
}

const INITIAL_MEMORY: StepperMemory = { activeIndex: -1, pristine: true, skippedCount: 0 };

/** 新一轮任务的初始阶段记忆（页面创建 / 新任务开始时使用） */
export const initialStepperMemory = (): StepperMemory => ({ ...INITIAL_MEMORY });

export interface StepperPlan {
	visible: boolean;
	states: StepState[];
	memory: StepperMemory;
}

const allPending = (): StepState[] => STEP_STAGE_LABELS.map(() => 'pending');

/**
 * 根据阶段计算各步骤的展示状态（纯函数，导出供单元测试）：
 * - 进行中的阶段：本轮开头被跳过的步骤为 skipped，其余已走过的为 done，之后为 pending
 * - success / error / cancelled：最近进行中的步骤标记为对应终态，其后保持 pending
 *   （因此未启用自动保存时，「保存」步骤在成功后仍是 pending）
 * - idle，或本轮尚未进入任何步骤就失败（配置缺失、输入为空等）：不展示
 */
export function planStepper(memory: StepperMemory, stage: SummaryStage): StepperPlan {
	if (stage === 'idle') {
		return { visible: false, states: allPending(), memory: initialStepperMemory() };
	}
	const index = STEP_STAGE_LABELS.findIndex((step) => step.stage === stage);
	if (index >= 0) {
		// 本轮首个阶段直接跳到某一步：之前的步骤记为跳过；向前推进时沿用该计数；
		// 退回到更早的阶段（如批量中下一条目从「元数据」重新开始）则视为新一轮，计数清零
		const skippedCount = memory.pristine ? index : index > memory.activeIndex ? memory.skippedCount : 0;
		return {
			visible: true,
			states: STEP_STAGE_LABELS.map((_, i) =>
				i < skippedCount ? 'skipped' : i < index ? 'done' : i === index ? 'active' : 'pending',
			),
			memory: { activeIndex: index, pristine: false, skippedCount },
		};
	}
	// 终态（success / error / cancelled）：本轮尚未进入任何步骤则无可展示的进度
	if (memory.activeIndex < 0) {
		return { visible: false, states: allPending(), memory: { ...memory } };
	}
	const terminal: StepState = stage === 'success' ? 'done' : stage === 'error' ? 'error' : 'cancelled';
	return {
		visible: true,
		states: STEP_STAGE_LABELS.map((_, i) => {
			if (i < memory.skippedCount) return 'skipped';
			if (i < memory.activeIndex) return 'done';
			return i === memory.activeIndex ? terminal : 'pending';
		}),
		memory: { ...memory },
	};
}

/** 终态图标：进行中与待处理的圆点保持纯样式（进行中的呼吸光环由 CSS 承担） */
const STATE_ICONS: Partial<Record<StepState, string>> = { done: 'check', error: 'x', cancelled: 'minus' };

/** 阶段步骤条：展示 解析 → 元数据 → 字幕 → 总结 → 保存 的进度；状态计算见 planStepper */
export class StageStepper {
	private readonly root: HTMLElement;
	private readonly steps: { el: HTMLElement; marker: HTMLElement }[] = [];
	private memory: StepperMemory = initialStepperMemory();
	private batchMode = false;

	constructor(container: HTMLElement) {
		this.root = container.createEl('ol', { cls: 'aisum-stepper', attr: { 'aria-hidden': 'true' } });
		for (const step of STEP_STAGE_LABELS) {
			const el = this.root.createEl('li', { cls: 'aisum-step' });
			const marker = el.createSpan({ cls: 'aisum-step-marker' });
			el.createSpan({ cls: 'aisum-step-label', text: t(step.label) });
			this.steps.push({ el, marker });
		}
		this.root.hide();
	}

	/** 新任务开始：清空阶段记忆并隐藏，直到首个阶段到来 */
	reset(): void {
		this.set('idle');
	}

	/**
	 * 批量模式下由队列面板展示逐项进度，隐藏步骤条：
	 * 并发条目的阶段会轮流覆盖同一状态，步骤条随之跳动反而干扰阅读。
	 */
	setBatchMode(batch: boolean): void {
		this.batchMode = batch;
		if (batch) this.root.hide();
	}

	set(stage: SummaryStage): void {
		const plan = planStepper(this.memory, stage);
		this.memory = plan.memory;
		this.root.toggle(plan.visible && !this.batchMode);
		this.steps.forEach((step, index) => {
			const state = plan.states[index] ?? 'pending';
			step.el.className = `aisum-step aisum-step-${state}`;
			step.marker.empty();
			const icon = STATE_ICONS[state];
			if (icon) setIcon(step.marker, icon);
		});
	}
}
