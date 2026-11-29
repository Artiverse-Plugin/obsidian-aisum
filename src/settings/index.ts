import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import { setLocale, t } from '../i18n';
import { LOCALE_OPTIONS } from '../i18n/registry';
import type AiSummaryPlugin from '../main';
import { checkCookieLogin } from '../services/bilibili';
import { resolvePromptTemplate } from '../services/llm';
import { testConnection, toChatParams } from '../services/openai-client';
import { DEFAULT_SETTINGS } from '../types';
import type { ConflictStrategy, ProviderProfile, TranscriptSaveMode } from '../types';
import { describeError } from '../utils/text';
import { addValidatedSetting, numberValidator, toNumberOrNull } from './helpers';

// 示例值以常量形式引用（默认配置与占位提示共用）
const EXAMPLE_BASE_URL = DEFAULT_SETTINGS.apiBaseUrl;
const EXAMPLE_MODEL = DEFAULT_SETTINGS.model;
const EXAMPLE_LANG_PREFS = DEFAULT_SETTINGS.subtitleLangPrefs;
const EXAMPLE_OUTPUT_DIR = DEFAULT_SETTINGS.outputDir;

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
			.addDropdown((dropdown) => {
				for (const option of LOCALE_OPTIONS) {
					dropdown.addOption(option.value, option.label);
				}
				return dropdown
					.setValue(settings.uiLanguage)
					.onChange(async (value) => {
						this.plugin.settings.uiLanguage = value === 'en' ? 'en' : 'zh';
						setLocale(this.plugin.settings.uiLanguage);
						await this.plugin.saveSettings();
						// 立即以新语言重绘设置页
						this.display();
					});
			});
	}

	private renderApiSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName(t('settingsApi')).setHeading();
		const settings = this.plugin.settings;

		// 档案管理：切换 / 新建 / 删除（字段编辑仅作用于当前档案）
		new Setting(containerEl)
			.setName(t('settingsActiveProvider'))
			.setDesc(t('settingsProvidersDesc'))
			.addDropdown((dropdown) => {
				for (const profile of settings.providers) {
					dropdown.addOption(profile.name, profile.name);
				}
				dropdown.setValue(settings.activeProvider).onChange(async (name) => {
					this.switchProvider(name);
				});
			})
			.addExtraButton((button) =>
				button.setIcon('plus').setTooltip(t('profileNew')).onClick(() => this.addProvider()),
			)
			.addExtraButton((button) =>
				button.setIcon('trash').setTooltip(t('profileDelete')).onClick(() => this.deleteProvider()),
			);

		addValidatedSetting(containerEl, {
			name: t('settingsBaseUrl'),
			desc: t('settingsBaseUrlDesc'),
			placeholder: EXAMPLE_BASE_URL,
			value: settings.apiBaseUrl,
			validate: (value) =>
				value.trim() !== '' && !/^https?:\/\//i.test(value.trim()) ? t('validationUrl') : null,
			onValid: async (value) => {
				this.applyToActiveProfile((profile) => {
					profile.baseUrl = value.trim();
				});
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
						this.applyToActiveProfile((profile) => {
							profile.apiKey = value.trim();
						});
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
				this.applyToActiveProfile((profile) => {
					profile.model = value.trim();
				});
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
						new Notice(`${t('noticeTestFail')}${describeError(error)}`, 8000);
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
					.setPlaceholder(resolvePromptTemplate(this.plugin.settings))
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

		addValidatedSetting(containerEl, {
			name: t('settingsNoteTags'),
			desc: t('settingsNoteTagsDesc'),
			placeholder: `ai-summary, bilibili, ${t('defaultVideoTag')}`,
			value: settings.noteTags,
			onValid: async (value) => {
				this.plugin.settings.noteTags = value;
				await this.plugin.saveSettings();
			},
		});

		new Setting(containerEl)
			.setName(t('settingsTranscript'))
			.setDesc(t('settingsTranscriptDesc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('off', t('transcriptOff'))
					.addOption('appendix', t('transcriptAppendix'))
					.addOption('file', t('transcriptFile'))
					.setValue(settings.transcriptSaveMode)
					.onChange(async (value) => {
						this.plugin.settings.transcriptSaveMode = value as TranscriptSaveMode;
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
			.setName(t('settingsOpenAfterSave'))
			.setDesc(t('settingsOpenAfterSaveDesc'))
			.addToggle((toggle) =>
				toggle.setValue(settings.openNoteAfterSave).onChange(async (value) => {
					this.plugin.settings.openNoteAfterSave = value;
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

	/** 当前生效档案 */
	private activeProfile(): ProviderProfile | undefined {
		const settings = this.plugin.settings;
		return settings.providers.find((profile) => profile.name === settings.activeProvider);
	}

	/** 编辑写回当前档案（档案为唯一事实来源，顶层字段为镜像） */
	private applyToActiveProfile(apply: (profile: ProviderProfile) => void): void {
		const profile = this.activeProfile();
		if (profile) apply(profile);
	}

	/** 切换档案：把档案值镜像到顶层字段 */
	private switchProvider(name: string): void {
		const profile = this.plugin.settings.providers.find((candidate) => candidate.name === name);
		if (!profile) return;
		const settings = this.plugin.settings;
		settings.activeProvider = profile.name;
		settings.apiBaseUrl = profile.baseUrl;
		settings.apiKey = profile.apiKey;
		settings.model = profile.model;
		void this.plugin.saveSettings();
		this.display();
	}

	private addProvider(): void {
		const settings = this.plugin.settings;
		const active = this.activeProfile();
		let index = settings.providers.length + 1;
		let name = `${t('profileNewName')} ${index}`;
		while (settings.providers.some((profile) => profile.name === name)) {
			index++;
			name = `${t('profileNewName')} ${index}`;
		}
		const profile: ProviderProfile = active
			? { ...active, name }
			: { name, baseUrl: '', apiKey: '', model: '' };
		settings.providers.push(profile);
		settings.activeProvider = name;
		void this.plugin.saveSettings();
		this.display();
	}

	private deleteProvider(): void {
		const settings = this.plugin.settings;
		if (settings.providers.length <= 1) {
			new Notice(t('noticeProfileLast'));
			return;
		}
		settings.providers = settings.providers.filter(
			(profile) => profile.name !== settings.activeProvider,
		);
		const first = settings.providers[0];
		if (first) this.switchProvider(first.name);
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
