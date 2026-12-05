import { describe, expect, it } from 'vitest';
import type { SummaryStage } from '../types';
import { initialStepperMemory, planStepper } from './stepper';
import type { StepperPlan } from './stepper';

/** 从初始记忆依次经历各阶段，返回最终的步骤条方案 */
function run(stages: SummaryStage[]): StepperPlan {
	return stages.reduce((plan, stage) => planStepper(plan.memory, stage), planStepper(initialStepperMemory(), 'idle'));
}

describe('planStepper', () => {
	it('视频流程：各阶段依次进行，之前的步骤为已完成，之后的为待处理', () => {
		expect(run(['parse']).states).toEqual(['active', 'pending', 'pending', 'pending', 'pending']);
		expect(run(['parse', 'metadata', 'subtitle']).states).toEqual(['done', 'done', 'active', 'pending', 'pending']);
		expect(run(['parse', 'metadata']).visible).toBe(true);
	});
	it('自动保存成功的完整流程：全部完成并保持展示', () => {
		const plan = run(['parse', 'metadata', 'subtitle', 'summarize', 'save', 'success']);
		expect(plan.states).toEqual(['done', 'done', 'done', 'done', 'done']);
		expect(plan.visible).toBe(true);
	});
	it('未启用自动保存时成功：「保存」步骤保持待处理', () => {
		expect(run(['parse', 'metadata', 'subtitle', 'summarize', 'success']).states).toEqual([
			'done',
			'done',
			'done',
			'done',
			'pending',
		]);
	});
	it('手动转写直达「总结」：之前的步骤标记为跳过，终态沿用该展示', () => {
		expect(run(['summarize']).states).toEqual(['skipped', 'skipped', 'skipped', 'active', 'pending']);
		expect(run(['summarize', 'success']).states).toEqual(['skipped', 'skipped', 'skipped', 'done', 'pending']);
		expect(run(['summarize', 'error']).states).toEqual(['skipped', 'skipped', 'skipped', 'error', 'pending']);
	});
	it('切换字幕轨道从「字幕」开始：解析与元数据为跳过，总结与保存照常进行', () => {
		expect(run(['subtitle', 'summarize', 'save', 'success']).states).toEqual([
			'skipped',
			'skipped',
			'done',
			'done',
			'done',
		]);
	});
	it('失败 / 取消：进行中的步骤标记终态，其后保持待处理', () => {
		expect(run(['parse', 'metadata', 'error']).states).toEqual(['done', 'error', 'pending', 'pending', 'pending']);
		expect(run(['parse', 'subtitle', 'cancelled']).states).toEqual([
			'done',
			'done',
			'cancelled',
			'pending',
			'pending',
		]);
	});
	it('尚未进入任何步骤就失败（配置缺失 / 输入为空）时不展示', () => {
		expect(planStepper(initialStepperMemory(), 'error').visible).toBe(false);
		expect(planStepper(initialStepperMemory(), 'success').visible).toBe(false);
		expect(planStepper(initialStepperMemory(), 'cancelled').visible).toBe(false);
	});
	it('成功后手动再保存：步骤条回到「保存」阶段，之前步骤保持已完成', () => {
		const plan = run(['parse', 'metadata', 'subtitle', 'summarize', 'success', 'save']);
		expect(plan.states).toEqual(['done', 'done', 'done', 'done', 'active']);
	});
	it('idle 归零记忆并隐藏，新一轮从空白开始', () => {
		const plan = planStepper(run(['parse', 'metadata', 'error']).memory, 'idle');
		expect(plan.visible).toBe(false);
		expect(plan.memory).toEqual(initialStepperMemory());
		// 归零后直接进入「总结」应视为跳过了前三个步骤
		expect(planStepper(plan.memory, 'summarize').states).toEqual([
			'skipped',
			'skipped',
			'skipped',
			'active',
			'pending',
		]);
	});
});
