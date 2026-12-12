/**
 * 设置行的构建器（仅依赖插件设置，不触碰设置页实例状态）。
 * 与 rows-tab.ts（需要设置页实例方法的重建/模型列表）分离：纯设置行的改动不必加载设置页类。
 */
import { Notice, type Setting } from 'obsidian';
import { t } from '../i18n';
import { DEFAULT_SETTINGS } from '../types';
import { checkCookieLogin } from '../services/bilibili';
import { resolvePromptTemplate } from '../services/llm';
import { describeError } from '../utils/text';
import type { AiSummarySettingTab } from './index';
import { applyToActiveProfile, applyToActivePromptPreset } from './profiles';
import { numberRow } from './builders';
import { numberValidator } from './helpers';

// 示例值以常量形式引用（默认配置与占位提示共用）
const EXAMPLE_BASE_URL = DEFAULT_SETTINGS.apiBaseUrl;
export const EXAMPLE_MODEL = DEFAULT_SETTINGS.model;
const EXAMPLE_LANG_PREFS = DEFAULT_SETTINGS.subtitleLangPrefs;
const EXAMPLE_OUTPUT_DIR = DEFAULT_SETTINGS.outputDir;

export const buildTemperature = numberRow({
	nameKey: 'settingsTemperature',
	descKey: 'settingsTemperatureDesc',
	placeholder: '0.3',
	read: (settings) => settings.temperature,
	validate: numberValidator({ min: 0, max: 2 }),
	// 采样参数随当前档案保存，顶层字段为镜像
	apply: (tab, value) => {
		applyToActiveProfile(tab.plugin, (profile) => {
			profile.temperature = value;
		});
		tab.plugin.settings.temperature = value;
	},
});

export const buildMaxTokens = numberRow({
	nameKey: 'settingsMaxTokens',
	descKey: 'settingsMaxTokensDesc',
	placeholder: '4096',
	read: (settings) => settings.maxTokens,
	validate: numberValidator({ min: 0, integer: true }),
	apply: (tab, value) => {
		applyToActiveProfile(tab.plugin, (profile) => {
			profile.maxTokens = Math.floor(value);
		});
		tab.plugin.settings.maxTokens = Math.floor(value);
	},
});

export const buildTimeout = numberRow({
	nameKey: 'settingsTimeout',
	descKey: 'settingsTimeoutDesc',
	placeholder: '120',
	read: (settings) => settings.timeoutSeconds,
	validate: numberValidator({ min: 1, integer: true }),
	apply: (tab, value) => {
		applyToActiveProfile(tab.plugin, (profile) => {
			profile.timeoutSeconds = Math.floor(value);
		});
		tab.plugin.settings.timeoutSeconds = Math.floor(value);
	},
});

export const buildChunkCharLimit = numberRow({
	nameKey: 'settingsChunkCharLimit',
	descKey: 'settingsChunkCharLimitDesc',
	placeholder: '6000',
	read: (settings) => settings.chunkCharLimit,
	validate: numberValidator({ min: 1000, max: 100000, integer: true }),
	apply: (tab, value) => {
		tab.plugin.settings.chunkCharLimit = Math.floor(value);
	},
});

export const buildHistoryLimit = numberRow({
	nameKey: 'settingsHistoryLimit',
	descKey: 'settingsHistoryLimitDesc',
	placeholder: '8',
	read: (settings) => settings.historyLimit,
	validate: numberValidator({ min: 1, max: 50, integer: true }),
	apply: (tab, value) => {
		tab.plugin.settings.historyLimit = Math.floor(value);
	},
});

export function buildBaseUrl(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsBaseUrl')).setDesc(t('settingsBaseUrlDesc'));
	setting.addText((text) => {
		text.setPlaceholder(EXAMPLE_BASE_URL).setValue(tab.plugin.settings.apiBaseUrl);
		text.onChange(async (value) => {
			// 与旧版内联校验一致：非法地址不落盘
			const problem = value.trim() !== '' && !/^https?:\/\//i.test(value.trim()) ? t('validationUrl') : null;
			if (problem) return;
			applyToActiveProfile(tab.plugin, (profile) => {
				profile.baseUrl = value.trim();
			});
			tab.plugin.settings.apiBaseUrl = value.trim();
			await tab.plugin.saveSettings();
		});
	});
}

export function buildApiKey(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsApiKey')).setDesc(t('settingsApiKeyDesc'));
	setting.addText((text) => {
		text.inputEl.type = 'password';
		text.setPlaceholder(t('settingsApiKeyPlaceholder')).setValue(tab.plugin.settings.apiKey);
		text.onChange(async (value) => {
			applyToActiveProfile(tab.plugin, (profile) => {
				profile.apiKey = value.trim();
			});
			tab.plugin.settings.apiKey = value.trim();
			await tab.plugin.saveSettings();
		});
	});
}

export function buildStreamOutput(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsStreamOutput')).setDesc(t('settingsStreamOutputDesc'));
	setting.addToggle((toggle) =>
		toggle.setValue(tab.plugin.settings.streamOutput).onChange(async (value) => {
			tab.plugin.settings.streamOutput = value;
			await tab.plugin.saveSettings();
		}),
	);
}

export function buildPrompt(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsPrompt')).setDesc(t('settingsPromptDesc'));
	setting.addTextArea((textarea) => {
		textarea.inputEl.setAttr('rows', 12);
		textarea.inputEl.addClass('aisum-setting-textarea');
		textarea
			.setPlaceholder(resolvePromptTemplate(tab.plugin.settings))
			.setValue(tab.plugin.settings.promptTemplate)
			.onChange(async (value) => {
				// 模板编辑写回当前预设（预设为唯一事实来源，顶层字段为镜像）
				applyToActivePromptPreset(tab.plugin, (preset) => {
					preset.template = value;
				});
				tab.plugin.settings.promptTemplate = value;
				await tab.plugin.saveSettings();
			});
	});
}

export function buildOutputDir(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsOutputDir')).setDesc(t('settingsOutputDirDesc'));
	setting.addText((text) => {
		text.setPlaceholder(EXAMPLE_OUTPUT_DIR).setValue(tab.plugin.settings.outputDir);
		text.onChange(async (value) => {
			tab.plugin.settings.outputDir = value;
			await tab.plugin.saveSettings();
		});
	});
}

export function buildNoteTags(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsNoteTags')).setDesc(t('settingsNoteTagsDesc'));
	setting.addText((text) => {
		text.setPlaceholder(`ai-summary, bilibili, ${t('defaultVideoTag')}`).setValue(tab.plugin.settings.noteTags);
		text.onChange(async (value) => {
			tab.plugin.settings.noteTags = value;
			await tab.plugin.saveSettings();
		});
	});
}

export function buildSummaryLang(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsSummaryLang')).setDesc(t('settingsSummaryLangDesc'));
	setting.addText((text) => {
		text.setPlaceholder('中文').setValue(tab.plugin.settings.summaryLanguage);
		text.onChange(async (value) => {
			tab.plugin.settings.summaryLanguage = value.trim();
			await tab.plugin.saveSettings();
		});
	});
}

export function buildSubtitlePrefs(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsSubtitlePrefs')).setDesc(t('settingsSubtitlePrefsDesc'));
	setting.addText((text) => {
		text.setPlaceholder(EXAMPLE_LANG_PREFS).setValue(tab.plugin.settings.subtitleLangPrefs);
		text.onChange(async (value) => {
			tab.plugin.settings.subtitleLangPrefs = value;
			await tab.plugin.saveSettings();
		});
	});
}

export function buildCookie(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsCookie')).setDesc(t('settingsCookieDesc'));
	setting.addText((text) => {
		text.inputEl.type = 'password';
		text.setPlaceholder(t('settingsCookiePlaceholder')).setValue(tab.plugin.settings.bilibiliCookie);
		text.onChange(async (value) => {
			tab.plugin.settings.bilibiliCookie = value.trim();
			await tab.plugin.saveSettings();
		});
	});
}

export function buildAnkiSections(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsAnkiSections')).setDesc(t('settingsAnkiSectionsDesc'));
	setting.addText((text) => {
		text.setPlaceholder('Key concepts').setValue(tab.plugin.settings.ankiCardSections);
		text.onChange(async (value) => {
			tab.plugin.settings.ankiCardSections = value;
			await tab.plugin.saveSettings();
		});
	});
}

export function buildCheckCookie(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsCheckCookie')).setDesc(t('settingsCheckCookieDesc'));
	setting.addButton((button) =>
		button.setButtonText(t('btnTest')).onClick(async () => {
			const cookie = tab.plugin.settings.bilibiliCookie.trim();
			if (!cookie) {
				new Notice(t('noticeCookieEmpty'));
				return;
			}
			button.setDisabled(true);
			button.setButtonText(t('btnTesting'));
			try {
				const loggedIn = await checkCookieLogin(cookie);
				new Notice(loggedIn ? t('noticeCookieOk') : t('noticeCookieInvalid'), 8000);
			} catch (error) {
				new Notice(`${t('noticeTestFail')}${describeError(error)}`, 8000);
			} finally {
				button.setDisabled(false);
				button.setButtonText(t('btnTest'));
			}
		}),
	);
}
