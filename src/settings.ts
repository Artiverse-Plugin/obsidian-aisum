import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import { setLocale, t } from './i18n';
import type AiSummaryPlugin from './main';
import { checkCookieLogin } from './services/bilibili';
import { testConnection, toChatParams } from './services/llm';
import { DEFAULT_SETTINGS } from './types';
import type { ConflictStrategy } from './types';
import { describeError } from './utils/text';

// 示例值以常量形式引用（默认配置与占位提示共用）
const EXAMPLE_BASE_URL = DEFAULT_SETTINGS.apiBaseUrl;
const EXAMPLE_MODEL = DEFAULT_SETTINGS.model;
const EXAMPLE_LANG_PREFS = DEFAULT_SETTINGS.subtitleLangPrefs;
const EXAMPLE_OUTPUT_DIR = DEFAULT_SETTINGS.outputDir;

function toNumberOrNull(value: string): number | null {
	if (value.trim() === '') return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
}

/** 数值范围校验器：空值放行（视为未修改），非法或越界返回错误消息 */
function numberValidator(range: { min?: number; max?: number; integer?: boolean }): (value: string) => string | null {
	return (value) => {
		const trimmed = value.trim();
		if (trimmed === '') return null;
		const parsed = Number(trimmed);
		if (!Number.isFinite(parsed)) return t('validationNumber');
		if (range.integer && !Number.isInteger(parsed)) return t('validationInteger');
		if (range.max !== undefined && parsed > range.max) return t('validationMaxTemplate', { max: range.max });
		if (range.min !== undefined && parsed < range.min) return t('validationMinTemplate', { min: range.min });
		return null;
	};
}

/** 设置项内联错误提示句柄 */
interface ValidationFeedback {
	show(message: string): void;
	clear(): void;
}

/** 为 Setting 控件挂载内联错误提示元素 */
function attachValidationError(setting: Setting): ValidationFeedback {
	const el = setting.controlEl.createDiv({ cls: 'aisum-setting-error' });
	el.hide();
	return {
		show(message: string) {
			el.setText(message);
			el.show();
		},
		clear() {
			el.setText('');
			el.hide();
		},
	};
}

/** 构建带校验的设置项：输入不合法时高亮输入框并内联提示，且不触发保存 */
function addValidatedSetting(
	parent: HTMLElement,
	options: {
		name: string;
		desc: string;
		placeholder?: string;
		value: string;
		inputType?: 'text' | 'number';
		validate?: (value: string) => string | null;
		onValid: (value: string) => Promise<void>;
	},
): Setting {
	let feedback: ValidationFeedback | null = null;
	const setting = new Setting(parent).setName(options.name).setDesc(options.desc);
	setting.addText((text) => {
		if (options.inputType) text.inputEl.type = options.inputType;
		text.setPlaceholder(options.placeholder ?? '').setValue(options.value);
		text.onChange(async (value) => {
			const problem = options.validate?.(value) ?? null;
			text.inputEl.toggleClass('aisum-input-invalid', problem !== null);
			if (problem) {
				feedback ??= attachValidationError(setting);
				feedback.show(problem);
				return;
			}
			feedback?.clear();
			await options.onValid(value);
		});
	});
	return setting;
}

export class AiSummarySettingTab extends PluginSettingTab {
	plugin: AiSummaryPlugin;

	constructor(app: App, plugin: AiSummaryPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		this.renderGeneralSection(containerEl);
		this.renderApiSection(containerEl);
		this.renderSummarySection(containerEl);
		this.renderOutputSection(containerEl);
		this.renderBilibiliSection(containerEl);
	}

	private renderGeneralSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName(t('settingsGeneral')).setHeading();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName(t('settingsUiLanguage'))
			.setDesc(t('settingsUiLanguageDesc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('zh', t('langZh'))
					.addOption('en', t('langEn'))
					.setValue(settings.uiLanguage)
					.onChange(async (value) => {
						this.plugin.settings.uiLanguage = value === 'en' ? 'en' : 'zh';
						setLocale(this.plugin.settings.uiLanguage);
						await this.plugin.saveSettings();
						// 立即以新语言重绘设置页
						this.display();
					}),
			);
	}

	private renderApiSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName(t('settingsApi')).setHeading();
		const settings = this.plugin.settings;

		addValidatedSetting(containerEl, {
			name: t('settingsBaseUrl'),
			desc: t('settingsBaseUrlDesc'),
			placeholder: EXAMPLE_BASE_URL,
			value: settings.apiBaseUrl,
			validate: (value) =>
				value.trim() !== '' && !/^https?:\/\//i.test(value.trim()) ? t('validationUrl') : null,
			onValid: async (value) => {
				this.plugin.settings.apiBaseUrl = value.trim();
				await this.plugin.saveSettings();
			},
		});

		new Setting(containerEl)
			.setName(t('settingsApiKey'))
			.setDesc(t('settingsApiKeyDesc'))
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder(t('settingsApiKeyPlaceholder'))
					.setValue(settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		addValidatedSetting(containerEl, {
			name: t('settingsModel'),
			desc: t('settingsModelDesc'),
			placeholder: EXAMPLE_MODEL,
			value: settings.model,
			onValid: async (value) => {
				this.plugin.settings.model = value.trim();
				await this.plugin.saveSettings();
			},
		});

		addValidatedSetting(containerEl, {
			name: t('settingsTemperature'),
			desc: t('settingsTemperatureDesc'),
			placeholder: '0.3',
			value: String(settings.temperature),
			inputType: 'number',
			validate: numberValidator({ min: 0, max: 2 }),
			onValid: async (value) => {
				const parsed = toNumberOrNull(value);
				if (parsed !== null) {
					this.plugin.settings.temperature = parsed;
					await this.plugin.saveSettings();
				}
			},
		});

		addValidatedSetting(containerEl, {
			name: t('settingsMaxTokens'),
			desc: t('settingsMaxTokensDesc'),
			placeholder: '4096',
			value: String(settings.maxTokens),
			inputType: 'number',
			validate: numberValidator({ min: 0, integer: true }),
			onValid: async (value) => {
				const parsed = toNumberOrNull(value);
				if (parsed !== null) {
					this.plugin.settings.maxTokens = Math.floor(parsed);
					await this.plugin.saveSettings();
				}
			},
		});

		addValidatedSetting(containerEl, {
			name: t('settingsTimeout'),
			desc: t('settingsTimeoutDesc'),
			placeholder: '120',
			value: String(settings.timeoutSeconds),
			inputType: 'number',
			validate: numberValidator({ min: 1, integer: true }),
			onValid: async (value) => {
				const parsed = toNumberOrNull(value);
				if (parsed !== null) {
					this.plugin.settings.timeoutSeconds = Math.floor(parsed);
					await this.plugin.saveSettings();
				}
			},
		});

		new Setting(containerEl)
			.setName(t('settingsStreamOutput'))
			.setDesc(t('settingsStreamOutputDesc'))
			.addToggle((toggle) =>
				toggle.setValue(settings.streamOutput).onChange(async (value) => {
					this.plugin.settings.streamOutput = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName(t('settingsTestApi'))
			.setDesc(t('settingsTestApiDesc'))
			.addButton((button) =>
				button.setButtonText(t('btnTest')).onClick(async () => {
					button.setDisabled(true);
					button.setButtonText(t('btnTesting'));
					try {
						const reply = await testConnection(toChatParams(this.plugin.settings));
						new Notice(t('noticeTestOk', { reply: reply.slice(0, 60) }));
					} catch (error) {
						new Notice(`${t('noticeTestFail')}${error instanceof Error ? error.message : String(error)}`, 8000);
					} finally {
						button.setDisabled(false);
						button.setButtonText(t('btnTest'));
					}
				}),
			);
	}

	private renderSummarySection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName(t('settingsSummary')).setHeading();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName(t('settingsPrompt'))
			.setDesc(t('settingsPromptDesc'))
			.addTextArea((textarea) => {
				textarea.inputEl.setAttr('rows', 12);
				textarea.inputEl.addClass('aisum-setting-textarea');
				textarea
					.setPlaceholder(DEFAULT_SETTINGS.promptTemplate)
					.setValue(settings.promptTemplate)
					.onChange(async (value) => {
						this.plugin.settings.promptTemplate = value;
						await this.plugin.saveSettings();
					});
			});

		addValidatedSetting(containerEl, {
			name: t('settingsSummaryLang'),
			desc: t('settingsSummaryLangDesc'),
			placeholder: '中文',
			value: settings.summaryLanguage,
			onValid: async (value) => {
				this.plugin.settings.summaryLanguage = value.trim();
				await this.plugin.saveSettings();
			},
		});

		addValidatedSetting(containerEl, {
			name: t('settingsSubtitlePrefs'),
			desc: t('settingsSubtitlePrefsDesc'),
			placeholder: EXAMPLE_LANG_PREFS,
			value: settings.subtitleLangPrefs,
			onValid: async (value) => {
				this.plugin.settings.subtitleLangPrefs = value;
				await this.plugin.saveSettings();
			},
		});

		new Setting(containerEl)
			.setName(t('settingsDanmaku'))
			.setDesc(t('settingsDanmakuDesc'))
			.addToggle((toggle) =>
				toggle.setValue(settings.includeDanmaku).onChange(async (value) => {
					this.plugin.settings.includeDanmaku = value;
					await this.plugin.saveSettings();
				}),
			);
	}

	private renderOutputSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName(t('settingsOutput')).setHeading();
		const settings = this.plugin.settings;

		addValidatedSetting(containerEl, {
			name: t('settingsOutputDir'),
			desc: t('settingsOutputDirDesc'),
			placeholder: EXAMPLE_OUTPUT_DIR,
			value: settings.outputDir,
			onValid: async (value) => {
				this.plugin.settings.outputDir = value;
				await this.plugin.saveSettings();
			},
		});

		new Setting(containerEl)
			.setName(t('settingsFrontmatter'))
			.setDesc(t('settingsFrontmatterDesc'))
			.addToggle((toggle) =>
				toggle.setValue(settings.writeFrontmatter).onChange(async (value) => {
					this.plugin.settings.writeFrontmatter = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName(t('settingsEmbedCover'))
			.setDesc(t('settingsEmbedCoverDesc'))
			.addToggle((toggle) =>
				toggle.setValue(settings.embedCover).onChange(async (value) => {
					this.plugin.settings.embedCover = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName(t('settingsAutoSave'))
			.setDesc(t('settingsAutoSaveDesc'))
			.addToggle((toggle) =>
				toggle.setValue(settings.autoSave).onChange(async (value) => {
					this.plugin.settings.autoSave = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName(t('settingsConflict'))
			.setDesc(t('settingsConflictDesc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('timestamp', t('conflictTimestamp'))
					.addOption('overwrite', t('conflictOverwrite'))
					.addOption('ask', t('conflictAsk'))
					.setValue(settings.conflictStrategy)
					.onChange(async (value) => {
						this.plugin.settings.conflictStrategy = value as ConflictStrategy;
						await this.plugin.saveSettings();
					}),
			);
	}

	private renderBilibiliSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName(t('settingsBilibili')).setHeading();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName(t('settingsCookie'))
			.setDesc(t('settingsCookieDesc'))
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder(t('settingsCookiePlaceholder'))
					.setValue(settings.bilibiliCookie)
					.onChange(async (value) => {
						this.plugin.settings.bilibiliCookie = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(t('settingsCheckCookie'))
			.setDesc(t('settingsCheckCookieDesc'))
			.addButton((button) =>
				button.setButtonText(t('btnTest')).onClick(async () => {
					const cookie = this.plugin.settings.bilibiliCookie.trim();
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
}
