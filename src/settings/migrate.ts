import { getLocale } from '../i18n';
import { DEFAULT_SETTINGS } from '../types';
import type { AiSummarySettings, PromptPreset, ProviderProfile, TranscriptSaveMode } from '../types';

/** transcriptSaveMode 的合法取值；存储中出现未知值时回退为默认 */
const TRANSCRIPT_MODES: readonly TranscriptSaveMode[] = ['off', 'appendix', 'file'];

/**
 * 迁移旧版本设置数据到当前结构，并在每次加载时强制执行结构不变量。
 * - v1 → v3：新增字段由默认值兜底
 * - v3 → v4：API 配置迁入 Provider 档案（providers/activeProvider）
 * - v4 → v5：提示词迁入预设（promptPresets/activePromptPreset），新增批量并发度
 * - 数值字段规范化，修复旧版本可能保存的非法值
 */
export function migrateSettings(stored: Record<string, unknown>, fromVersion: number): AiSummarySettings {
	void fromVersion;
	const settings: AiSummarySettings = { ...DEFAULT_SETTINGS, ...stored };
	// 数值字段规范化
	if (!Number.isFinite(settings.temperature)) settings.temperature = DEFAULT_SETTINGS.temperature;
	settings.temperature = Math.min(2, Math.max(0, settings.temperature));
	if (!Number.isInteger(settings.maxTokens) || settings.maxTokens < 0) {
		settings.maxTokens = DEFAULT_SETTINGS.maxTokens;
	}
	if (!Number.isInteger(settings.timeoutSeconds) || settings.timeoutSeconds < 1) {
		settings.timeoutSeconds = DEFAULT_SETTINGS.timeoutSeconds;
	}
	// 批量并发度钳制到 1-3
	if (!Number.isInteger(settings.batchConcurrency) || settings.batchConcurrency < 1 || settings.batchConcurrency > 3) {
		settings.batchConcurrency = DEFAULT_SETTINGS.batchConcurrency;
	}
	if (settings.uiLanguage !== 'en') settings.uiLanguage = 'zh';
	// 字幕保存方式规范化：未知值回退为默认
	if (!TRANSCRIPT_MODES.includes(settings.transcriptSaveMode)) {
		settings.transcriptSaveMode = DEFAULT_SETTINGS.transcriptSaveMode;
	}
	migrateProviders(settings);
	migratePromptPresets(settings);
	return settings;
}

/** Provider 档案不变量：至少一个档案、activeProvider 指向存在的档案；旧配置迁移为首个档案 */
function migrateProviders(settings: AiSummarySettings): void {
	const fallbackName = getLocale() === 'en' ? 'Default' : '默认';
	if (!Array.isArray(settings.providers) || settings.providers.length === 0) {
		const profile: ProviderProfile = {
			name: fallbackName,
			baseUrl: settings.apiBaseUrl,
			apiKey: settings.apiKey,
			model: settings.model,
		};
		settings.providers = [profile];
		settings.activeProvider = profile.name;
		return;
	}
	settings.providers = settings.providers.filter(
		(profile): profile is ProviderProfile =>
			!!profile && typeof profile === 'object' && typeof profile.name === 'string' && profile.name.trim() !== '',
	);
	if (settings.providers.length === 0) {
		const profile: ProviderProfile = {
			name: fallbackName,
			baseUrl: settings.apiBaseUrl,
			apiKey: settings.apiKey,
			model: settings.model,
		};
		settings.providers = [profile];
		settings.activeProvider = profile.name;
		return;
	}
	if (!settings.providers.some((profile) => profile.name === settings.activeProvider)) {
		const first = settings.providers[0];
		settings.activeProvider = first?.name ?? fallbackName;
	}
}

/** 提示词预设不变量：至少一个预设、activePromptPreset 指向存在的预设；顶层模板为生效预设的镜像 */
function migratePromptPresets(settings: AiSummarySettings): void {
	const fallbackName = getLocale() === 'en' ? 'Default' : '默认';
	if (!Array.isArray(settings.promptPresets) || settings.promptPresets.length === 0) {
		settings.promptPresets = [{ name: fallbackName, template: settings.promptTemplate }];
		settings.activePromptPreset = fallbackName;
		return;
	}
	settings.promptPresets = settings.promptPresets.filter(
		(preset): preset is PromptPreset =>
			!!preset &&
			typeof preset === 'object' &&
			typeof preset.name === 'string' &&
			preset.name.trim() !== '' &&
			typeof preset.template === 'string',
	);
	if (settings.promptPresets.length === 0) {
		settings.promptPresets = [{ name: fallbackName, template: settings.promptTemplate }];
		settings.activePromptPreset = fallbackName;
		return;
	}
	if (!settings.promptPresets.some((preset) => preset.name === settings.activePromptPreset)) {
		const first = settings.promptPresets[0];
		settings.activePromptPreset = first?.name ?? fallbackName;
	}
	// 顶层模板始终同步为生效预设的模板
	const active = settings.promptPresets.find((preset) => preset.name === settings.activePromptPreset);
	if (active) settings.promptTemplate = active.template;
}
