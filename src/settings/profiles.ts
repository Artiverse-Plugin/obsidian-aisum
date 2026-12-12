import { Notice } from 'obsidian';
import { t } from '../i18n';
import type AiSummaryPlugin from '../main';
import { DEFAULT_SETTINGS, DEFAULT_PROMPT_TEMPLATE_EN } from '../types';
import type { PromptPreset, ProviderProfile } from '../types';

/** 重渲染回调：1.13+ 声明式模式为 update()，旧版本为 display() */
export type Rerender = () => void;

/** 当前生效档案 */
function activeProfile(plugin: AiSummaryPlugin): ProviderProfile | undefined {
	const settings = plugin.settings;
	return settings.providers.find((profile) => profile.name === settings.activeProvider);
}

/** 编辑写回当前档案（档案为唯一事实来源，顶层字段为镜像） */
export function applyToActiveProfile(plugin: AiSummaryPlugin, apply: (profile: ProviderProfile) => void): void {
	const profile = activeProfile(plugin);
	if (profile) apply(profile);
}

/** 切换档案：把档案值镜像到顶层字段（含采样参数、自定义请求参数与兼容模式）；绑定预设时同步切换提示词预设 */
export function switchProvider(plugin: AiSummaryPlugin, name: string, rerender: Rerender): void {
	const profile = plugin.settings.providers.find((candidate) => candidate.name === name);
	if (!profile) return;
	const settings = plugin.settings;
	settings.activeProvider = profile.name;
	settings.apiBaseUrl = profile.baseUrl;
	settings.apiKey = profile.apiKey;
	settings.model = profile.model;
	settings.temperature = profile.temperature;
	settings.maxTokens = profile.maxTokens;
	settings.timeoutSeconds = profile.timeoutSeconds;
	settings.extraBody = profile.extraBody;
	settings.compatMode = profile.compatMode;
	// 绑定预设存在且仍有效时同步切换；预设被删或未绑定时保持当前预设
	const bound = profile.promptPreset;
	if (typeof bound === 'string' && settings.promptPresets.some((preset) => preset.name === bound)) {
		settings.activePromptPreset = bound;
		const preset = settings.promptPresets.find((candidate) => candidate.name === bound);
		if (preset) settings.promptTemplate = preset.template;
	}
	void plugin.saveSettings();
	rerender();
}

export function addProvider(plugin: AiSummaryPlugin, rerender: Rerender): void {
	const settings = plugin.settings;
	const active = activeProfile(plugin);
	let index = settings.providers.length + 1;
	let name = `${t('profileNewName')} ${index}`;
	while (settings.providers.some((profile) => profile.name === name)) {
		index++;
		name = `${t('profileNewName')} ${index}`;
	}
	const profile: ProviderProfile = active
		? { ...active, name }
			: {
				name,
				baseUrl: '',
				apiKey: '',
				model: '',
				temperature: settings.temperature,
				maxTokens: settings.maxTokens,
				timeoutSeconds: settings.timeoutSeconds,
				extraBody: settings.extraBody,
				compatMode: settings.compatMode,
			};
	settings.providers.push(profile);
	settings.activeProvider = name;
	void plugin.saveSettings();
	rerender();
}

/** 本地模型服务预设（字幕不出本机；密钥留空，本地服务通常不校验） */
const LOCAL_PRESETS: Record<'ollama' | 'lmstudio', { name: string; baseUrl: string; model: string }> = {
	ollama: { name: 'Ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b' },
	lmstudio: { name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', model: 'local-model' },
};

/** 一键新建本地模型档案（Ollama / LM Studio）：密钥留空，字幕不出本机 */
export function createLocalProfile(plugin: AiSummaryPlugin, rerender: Rerender, kind: 'ollama' | 'lmstudio'): void {
	const settings = plugin.settings;
	const preset = LOCAL_PRESETS[kind];
	let index = settings.providers.length + 1;
	let name = preset.name;
	while (settings.providers.some((profile) => profile.name === name)) {
		name = `${preset.name} ${index}`;
		index++;
	}
	const profile: ProviderProfile = {
		name,
		baseUrl: preset.baseUrl,
		apiKey: '',
		model: preset.model,
		temperature: settings.temperature,
		maxTokens: settings.maxTokens,
		timeoutSeconds: settings.timeoutSeconds,
		extraBody: settings.extraBody,
		compatMode: settings.compatMode,
	};
	settings.providers.push(profile);
	settings.activeProvider = name;
	// 本地档案默认镜像到顶层字段（切换时 switchProvider 也会镜像）
	void plugin.saveSettings();
	rerender();
}

export function deleteProvider(plugin: AiSummaryPlugin, rerender: Rerender): void {
	const settings = plugin.settings;
	if (settings.providers.length <= 1) {
		new Notice(t('noticeProfileLast'));
		return;
	}
	settings.providers = settings.providers.filter((profile) => profile.name !== settings.activeProvider);
	const first = settings.providers[0];
	if (first) switchProvider(plugin, first.name, rerender);
}

/** 编辑写回当前提示词预设（预设为唯一事实来源，顶层 promptTemplate 为镜像） */
export function applyToActivePromptPreset(plugin: AiSummaryPlugin, apply: (preset: PromptPreset) => void): void {
	const preset = plugin.settings.promptPresets.find(
		(candidate) => candidate.name === plugin.settings.activePromptPreset,
	);
	if (preset) apply(preset);
}

/** 切换提示词预设：把预设模板镜像到顶层 promptTemplate */
export function switchPromptPreset(plugin: AiSummaryPlugin, name: string, rerender: Rerender): void {
	const preset = plugin.settings.promptPresets.find((candidate) => candidate.name === name);
	if (!preset) return;
	plugin.settings.activePromptPreset = preset.name;
	plugin.settings.promptTemplate = preset.template;
	void plugin.saveSettings();
	rerender();
}

export function addPromptPreset(plugin: AiSummaryPlugin, rerender: Rerender): void {
	const settings = plugin.settings;
	const active = settings.promptPresets.find((preset) => preset.name === settings.activePromptPreset);
	let index = settings.promptPresets.length + 1;
	let name = `${t('presetNewName')} ${index}`;
	while (settings.promptPresets.some((preset) => preset.name === name)) {
		index++;
		name = `${t('presetNewName')} ${index}`;
	}
	const preset: PromptPreset = active
		? { name, template: active.template }
		: { name, template: settings.promptTemplate };
	settings.promptPresets.push(preset);
	settings.activePromptPreset = name;
	settings.promptTemplate = preset.template;
	void plugin.saveSettings();
	rerender();
}

export function deletePromptPreset(plugin: AiSummaryPlugin, rerender: Rerender): void {
	const settings = plugin.settings;
	if (settings.promptPresets.length <= 1) {
		new Notice(t('noticePresetLast'));
		return;
	}
	settings.promptPresets = settings.promptPresets.filter(
		(preset) => preset.name !== settings.activePromptPreset,
	);
	const first = settings.promptPresets[0];
	if (first) switchPromptPreset(plugin, first.name, rerender);
}

/** 将激活预设恢复为内置默认模板（按持久化的界面语言选择内置模板，数据不随界面语言切换而漂移），并同步顶层镜像 */
export function restorePromptPresetDefault(plugin: AiSummaryPlugin, rerender: Rerender): void {
	const builtin = plugin.settings.uiLanguage === 'en' ? DEFAULT_PROMPT_TEMPLATE_EN : DEFAULT_SETTINGS.promptTemplate;
	applyToActivePromptPreset(plugin, (preset) => {
		preset.template = builtin;
	});
	plugin.settings.promptTemplate = builtin;
	void plugin.saveSettings();
	rerender();
}
