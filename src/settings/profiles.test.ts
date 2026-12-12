import { describe, expect, it } from 'vitest';
import type AiSummaryPlugin from '../main';
import { DEFAULT_SETTINGS } from '../types';
import type { AiSummarySettings, ProviderProfile, PromptPreset } from '../types';
import {
	addProvider,
	addPromptPreset,
	applyToActiveProfile,
	applyToActivePromptPreset,
	deletePromptPreset,
	deleteProvider,
	restorePromptPresetDefault,
	switchPromptPreset,
	switchProvider,
} from './profiles';

/** 最小插件桩：仅提供 profiles 逻辑所需的 settings 与 saveSettings */
function stubPlugin(settings: AiSummarySettings): AiSummaryPlugin {
	return { settings, saveSettings: async () => undefined } as unknown as AiSummaryPlugin;
}

function settings(): AiSummarySettings {
	return structuredClone(DEFAULT_SETTINGS);
}

/** 完整档案（temperature 等齐备） */
function profile(name: string, overrides: Partial<ProviderProfile> = {}): ProviderProfile {
	return {
		name,
		baseUrl: 'https://a',
		apiKey: 'ka',
		model: 'ma',
		temperature: 0.3,
		maxTokens: 100,
		timeoutSeconds: 30,
		extraBody: '',
		compatMode: 'auto',
		...overrides,
	};
}

describe('档案 / 预设管理', () => {
	it('切换档案：镜像全部字段到顶层（采样参数、兼容模式、自定义参数）', () => {
		const plugin = stubPlugin(settings());
		plugin.settings.providers = [profile('A'), profile('B', { baseUrl: 'https://b', apiKey: 'kb', model: 'mb', temperature: 0.9, maxTokens: 200, timeoutSeconds: 60, compatMode: 'standard' })];
		switchProvider(plugin, 'B', () => undefined);
		expect(plugin.settings.activeProvider).toBe('B');
		expect(plugin.settings.apiBaseUrl).toBe('https://b');
		expect(plugin.settings.apiKey).toBe('kb');
		expect(plugin.settings.model).toBe('mb');
		expect(plugin.settings.temperature).toBe(0.9);
		expect(plugin.settings.maxTokens).toBe(200);
		expect(plugin.settings.timeoutSeconds).toBe(60);
		expect(plugin.settings.compatMode).toBe('standard');
	});

	it('切换档案：绑定预设存在且有效时同步切换提示词预设；预设失效时保持当前', () => {
		const plugin = stubPlugin(settings());
		plugin.settings.providers = [profile('A', { promptPreset: 'P1' })];
		plugin.settings.promptPresets = [{ name: 'P1', template: '模板一' }];
		switchProvider(plugin, 'A', () => undefined);
		expect(plugin.settings.activePromptPreset).toBe('P1');
		expect(plugin.settings.promptTemplate).toBe('模板一');
		// 预设被删除后切换：保持当前预设不报错
		plugin.settings.promptPresets = [];
		switchProvider(plugin, 'A', () => undefined);
		expect(plugin.settings.activePromptPreset).toBe('P1');
	});

	it('新建档案：复制当前档案值与命名去重，并设为激活', () => {
		const plugin = stubPlugin(settings());
		plugin.settings.providers = [profile('默认')];
		plugin.settings.activeProvider = '默认';
		addProvider(plugin, () => undefined);
		expect(plugin.settings.providers).toHaveLength(2);
		expect(plugin.settings.activeProvider).toBe('档案 2');
		const second = plugin.settings.providers[1]!;
		expect(second).toMatchObject({ baseUrl: 'https://a', temperature: 0.3 });
		// 同名冲突时序号递增
		second.name = '档案 2';
		addProvider(plugin, () => undefined);
		expect(plugin.settings.providers[2]!.name).toBe('档案 3');
	});

	it('删除档案：最后一个不可删；删除当前后切换到剩余第一个', () => {
		const plugin = stubPlugin(settings());
		plugin.settings.providers = [profile('A'), profile('B')];
		plugin.settings.activeProvider = 'B';
		deleteProvider(plugin, () => undefined);
		expect(plugin.settings.providers).toHaveLength(1);
		expect(plugin.settings.activeProvider).toBe('A');
		// 只剩一个时删除被拦截（Notice 由 Obsidian 桩输出，测试只验证状态不变）
		deleteProvider(plugin, () => undefined);
		expect(plugin.settings.providers).toHaveLength(1);
	});

	it('切换 / 新建 / 删除提示词预设：模板镜像与最后一个保护', () => {
		const plugin = stubPlugin(settings());
		plugin.settings.promptPresets = [{ name: '默认', template: '模板一' }];
		plugin.settings.activePromptPreset = '默认';
		addPromptPreset(plugin, () => undefined);
		expect(plugin.settings.activePromptPreset).toBe('预设 2');
		expect(plugin.settings.promptTemplate).toBe('模板一');
		switchPromptPreset(plugin, '默认', () => undefined);
		expect(plugin.settings.promptTemplate).toBe('模板一');
		deletePromptPreset(plugin, () => undefined);
		expect(plugin.settings.promptPresets).toHaveLength(1);
		// 最后一个不可删
		deletePromptPreset(plugin, () => undefined);
		expect(plugin.settings.promptPresets).toHaveLength(1);
	});

	it('恢复内置默认模板：按当前界面语言选择内置模板并同步镜像', () => {
		const plugin = stubPlugin(settings());
		const preset: PromptPreset = { name: '默认', template: '旧模板' };
		plugin.settings.promptPresets = [preset];
		plugin.settings.activePromptPreset = '默认';
		restorePromptPresetDefault(plugin, () => undefined);
		expect(plugin.settings.promptTemplate).toBe(DEFAULT_SETTINGS.promptTemplate);
		expect(plugin.settings.promptPresets[0]!.template).toBe(DEFAULT_SETTINGS.promptTemplate);
	});

	it('applyToActiveProfile / applyToActivePromptPreset：写回当前档案与预设（唯一事实来源）', () => {
		const plugin = stubPlugin(settings());
		plugin.settings.providers = [profile('A')];
		plugin.settings.activeProvider = 'A';
		plugin.settings.promptPresets = [{ name: 'P1', template: '模板一' }];
		plugin.settings.activePromptPreset = 'P1';
		applyToActiveProfile(plugin, (p) => {
			p.temperature = 0.7;
		});
		expect(plugin.settings.providers[0]!.temperature).toBe(0.7);
		applyToActivePromptPreset(plugin, (preset) => {
			preset.template = '改写后的模板';
		});
		expect(plugin.settings.promptPresets[0]!.template).toBe('改写后的模板');
	});
});
