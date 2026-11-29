import { getLocale } from '../i18n';
import { DEFAULT_SETTINGS } from '../types';
import type { AiSummarySettings, ProviderProfile } from '../types';

/**
 * 迁移旧版本设置数据到当前结构，并在每次加载时强制执行结构不变量。
 * - v1 → v3：新增字段由默认值兜底
 * - v3 → v4：API 配置迁入 Provider 档案（providers/activeProvider）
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
	if (settings.uiLanguage !== 'en') settings.uiLanguage = 'zh';
	migrateProviders(settings);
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
