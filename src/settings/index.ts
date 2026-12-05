import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import { t } from '../i18n';
import { LOCALE_OPTIONS } from '../i18n/registry';
import type { Messages } from '../i18n/zh';
import type AiSummaryPlugin from '../main';
import { checkCookieLogin } from '../services/bilibili';
import { resolvePromptTemplate } from '../services/llm';
import { fetchModels, testConnection, toChatParams } from '../services/openai-client';
import { DEFAULT_SETTINGS } from '../types';
import type { ConflictStrategy, TranscriptSaveMode } from '../types';
import { describeError } from '../utils/text';
import { dropdownRow, numberRow, toggleRow } from './builders';
import type { RowBuilder } from './builders';
import { numberValidator } from './helpers';
import {
	addPromptPreset,
	addProvider,
	applyToActiveProfile,
	applyToActivePromptPreset,
	deletePromptPreset,
	deleteProvider,
	restorePromptPresetDefault,
	switchPromptPreset,
	switchProvider,
} from './profiles';
import {
	buildAccentColor,
	buildAutoCopySummary,
	buildDanmakuSampleLimit,
	buildDistillConcurrency,
	buildExtraBody,
	buildExtraInstructions,
	buildFileNameTemplate,
	buildLinkTimestamps,
	buildShowCover,
	buildShowHistory,
	buildWriteGenerationNotes,
} from './rows-extra';

// 示例值以常量形式引用（默认配置与占位提示共用）
const EXAMPLE_BASE_URL = DEFAULT_SETTINGS.apiBaseUrl;
const EXAMPLE_MODEL = DEFAULT_SETTINGS.model;
const EXAMPLE_LANG_PREFS = DEFAULT_SETTINGS.subtitleLangPrefs;
const EXAMPLE_OUTPUT_DIR = DEFAULT_SETTINGS.outputDir;

const buildTemperature = numberRow({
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

const buildMaxTokens = numberRow({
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

const buildTimeout = numberRow({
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

const buildChunkCharLimit = numberRow({
	nameKey: 'settingsChunkCharLimit',
	descKey: 'settingsChunkCharLimitDesc',
	placeholder: '6000',
	read: (settings) => settings.chunkCharLimit,
	validate: numberValidator({ min: 1000, max: 100000, integer: true }),
	apply: (tab, value) => {
		tab.plugin.settings.chunkCharLimit = Math.floor(value);
	},
});

const buildHistoryLimit = numberRow({
	nameKey: 'settingsHistoryLimit',
	descKey: 'settingsHistoryLimitDesc',
	placeholder: '8',
	read: (settings) => settings.historyLimit,
	validate: numberValidator({ min: 1, max: 50, integer: true }),
	apply: (tab, value) => {
		tab.plugin.settings.historyLimit = Math.floor(value);
	},
});

function buildUiLanguage(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsUiLanguage')).setDesc(t('settingsUiLanguageDesc'));
	setting.addDropdown((dropdown) => {
		for (const option of LOCALE_OPTIONS) {
			dropdown.addOption(option.value, option.label);
		}
		dropdown.setValue(tab.plugin.settings.uiLanguage).onChange((value) => {
			// 保存 + 通知打开中的视图刷新静态文案（applyUiLanguage 统一处理）
			tab.plugin.applyUiLanguage(value === 'en' ? 'en' : 'zh');
			// 立即以新语言重绘设置页
			tab.rerender();
		});
	});
}

function buildProviderManager(setting: Setting, tab: AiSummarySettingTab): void {
	const settings = tab.plugin.settings;
	setting.setName(t('settingsActiveProvider')).setDesc(t('settingsProvidersDesc'));
	setting.addDropdown((dropdown) => {
		for (const profile of settings.providers) {
			dropdown.addOption(profile.name, profile.name);
		}
		dropdown.setValue(settings.activeProvider).onChange((name) => {
			// 模型列表按服务商地址拉取，切换档案后失效
			tab.clearModelChoices();
			switchProvider(tab.plugin, name, () => tab.rerender());
		});
	});
	setting.addExtraButton((button) =>
		button.setIcon('plus').setTooltip(t('profileNew')).onClick(() => {
			// 新档案复制当前档案（地址不变），已拉取的模型列表仍有效
			addProvider(tab.plugin, () => tab.rerender());
		}),
	);
	setting.addExtraButton((button) =>
		button.setIcon('trash').setTooltip(t('profileDelete')).onClick(() => {
			tab.clearModelChoices();
			deleteProvider(tab.plugin, () => tab.rerender());
		}),
	);
}

function buildBaseUrl(setting: Setting, tab: AiSummarySettingTab): void {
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

function buildApiKey(setting: Setting, tab: AiSummarySettingTab): void {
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

function buildModel(setting: Setting, tab: AiSummarySettingTab): void {
	const settings = tab.plugin.settings;
	if (tab.modelChoices) {
		const choices = tab.modelChoices;
		setting.setName(t('settingsModel')).setDesc(t('settingsModelChoicesDesc', { count: choices.length }));
		setting.addDropdown((dropdown) => {
			for (const model of choices) {
				dropdown.addOption(model, model);
			}
			const current = settings.model.trim();
			// 当前值不在列表中时追加为选项，避免丢失手工配置
			if (current && !choices.includes(current)) {
				dropdown.addOption(current, current);
			}
			dropdown.setValue(current).onChange(async (value) => {
				applyToActiveProfile(tab.plugin, (profile) => {
					profile.model = value.trim();
				});
				tab.plugin.settings.model = value.trim();
				await tab.plugin.saveSettings();
			});
		});
		setting.addExtraButton((button) =>
			button.setIcon('edit').setTooltip(t('btnManualModel')).onClick(() => {
				tab.clearModelChoices();
				tab.rerender();
			}),
		);
		return;
	}
	setting.setName(t('settingsModel')).setDesc(t('settingsModelDesc'));
	setting.addText((text) => {
		text.setPlaceholder(EXAMPLE_MODEL).setValue(settings.model);
		text.onChange(async (value) => {
			applyToActiveProfile(tab.plugin, (profile) => {
				profile.model = value.trim();
			});
			tab.plugin.settings.model = value.trim();
			await tab.plugin.saveSettings();
		});
	});
	setting.addExtraButton((button) =>
		button.setIcon('list').setTooltip(t('settingsFetchModels')).onClick(() => {
			void tab.fetchModelChoices();
		}),
	);
}

function buildStreamOutput(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsStreamOutput')).setDesc(t('settingsStreamOutputDesc'));
	setting.addToggle((toggle) =>
		toggle.setValue(tab.plugin.settings.streamOutput).onChange(async (value) => {
			tab.plugin.settings.streamOutput = value;
			await tab.plugin.saveSettings();
		}),
	);
}

function buildTestApi(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsTestApi')).setDesc(t('settingsTestApiDesc'));
	setting.addButton((button) =>
		button.setButtonText(t('btnTest')).onClick(async () => {
			button.setDisabled(true);
			button.setButtonText(t('btnTesting'));
			try {
				const reply = await testConnection(toChatParams(tab.plugin.settings));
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

function buildPromptPresetManager(setting: Setting, tab: AiSummarySettingTab): void {
	const settings = tab.plugin.settings;
	setting.setName(t('settingsActivePreset')).setDesc(t('settingsPresetsDesc'));
	setting.addDropdown((dropdown) => {
		for (const preset of settings.promptPresets) {
			dropdown.addOption(preset.name, preset.name);
		}
		dropdown.setValue(settings.activePromptPreset).onChange((name) => {
			switchPromptPreset(tab.plugin, name, () => tab.rerender());
		});
	});
	setting.addExtraButton((button) =>
		button.setIcon('plus').setTooltip(t('presetNew')).onClick(() => {
			addPromptPreset(tab.plugin, () => tab.rerender());
		}),
	);
	setting.addExtraButton((button) =>
		button.setIcon('trash').setTooltip(t('presetDelete')).onClick(() => {
			deletePromptPreset(tab.plugin, () => tab.rerender());
		}),
	);
	setting.addExtraButton((button) =>
		button.setIcon('rotate-ccw').setTooltip(t('presetRestoreDefault')).onClick(() => {
			restorePromptPresetDefault(tab.plugin, () => tab.rerender());
		}),
	);
}

function buildPrompt(setting: Setting, tab: AiSummarySettingTab): void {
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

function buildOutputDir(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsOutputDir')).setDesc(t('settingsOutputDirDesc'));
	setting.addText((text) => {
		text.setPlaceholder(EXAMPLE_OUTPUT_DIR).setValue(tab.plugin.settings.outputDir);
		text.onChange(async (value) => {
			tab.plugin.settings.outputDir = value;
			await tab.plugin.saveSettings();
		});
	});
}

function buildNoteTags(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsNoteTags')).setDesc(t('settingsNoteTagsDesc'));
	setting.addText((text) => {
		text.setPlaceholder(`ai-summary, bilibili, ${t('defaultVideoTag')}`).setValue(tab.plugin.settings.noteTags);
		text.onChange(async (value) => {
			tab.plugin.settings.noteTags = value;
			await tab.plugin.saveSettings();
		});
	});
}

function buildSummaryLang(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsSummaryLang')).setDesc(t('settingsSummaryLangDesc'));
	setting.addText((text) => {
		text.setPlaceholder('中文').setValue(tab.plugin.settings.summaryLanguage);
		text.onChange(async (value) => {
			tab.plugin.settings.summaryLanguage = value.trim();
			await tab.plugin.saveSettings();
		});
	});
}

function buildSubtitlePrefs(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsSubtitlePrefs')).setDesc(t('settingsSubtitlePrefsDesc'));
	setting.addText((text) => {
		text.setPlaceholder(EXAMPLE_LANG_PREFS).setValue(tab.plugin.settings.subtitleLangPrefs);
		text.onChange(async (value) => {
			tab.plugin.settings.subtitleLangPrefs = value;
			await tab.plugin.saveSettings();
		});
	});
}

function buildCookie(setting: Setting, tab: AiSummarySettingTab): void {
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

function buildAnkiSections(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsAnkiSections')).setDesc(t('settingsAnkiSectionsDesc'));
	setting.addText((text) => {
		text.setPlaceholder('Key concepts').setValue(tab.plugin.settings.ankiCardSections);
		text.onChange(async (value) => {
			tab.plugin.settings.ankiCardSections = value;
			await tab.plugin.saveSettings();
		});
	});
}

function buildCheckCookie(setting: Setting, tab: AiSummarySettingTab): void {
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

/**
 * 跨语言搜索关键词：声明式设置搜索对 name/desc 索引之外，另收录本词表的关键词，
 * 使中文界面下可搜英文词、英文界面下可搜中文词。键为行 nameKey。
 */
const SEARCH_ALIASES: Partial<Record<keyof Messages, string[]>> = {
	settingsUiLanguage: ['language', '语言'],
	settingsActiveProvider: ['profile', '档案', 'provider'],
	settingsBaseUrl: ['url', '地址', 'endpoint'],
	settingsApiKey: ['key', '密钥', 'secret'],
	settingsModel: ['model', '模型'],
	settingsTemperature: ['temperature', '温度', 'sampling'],
	settingsMaxTokens: ['token', '令牌', 'max'],
	settingsTimeout: ['timeout', '超时', '超时时间'],
	settingsExtraBody: ['json', 'extra body', '请求参数', '自定义参数', 'thinking'],
	settingsStreamOutput: ['stream', '流式', '流式输出'],
	settingsTestApi: ['test', '测试', '连接', 'connection'],
	settingsActivePreset: ['preset', '预设', 'profile'],
	settingsPrompt: ['prompt', '提示词', '模板', 'template'],
	settingsExtraInstructions: ['instructions', '附加指令', '补充要求'],
	settingsSummaryLang: ['language', '语言'],
	settingsSubtitlePrefs: ['subtitle', '字幕'],
	settingsDanmaku: ['danmaku', '弹幕'],
	settingsDanmakuLimit: ['danmaku', '弹幕', '采样', 'sample', 'limit'],
	settingsChunkCharLimit: ['chunk', '分段', 'limit', '上限'],
	settingsDistillConcurrency: ['concurrency', '并发', 'distill', '分段提炼'],
	settingsLinkTimestamps: ['timestamp', '时间戳', '链接', 'link'],
	settingsOutputDir: ['folder', '目录', 'folder path'],
	settingsFileNameTemplate: ['filename', '文件名', 'template', '模板'],
	settingsFrontmatter: ['frontmatter', '元数据', 'metadata'],
	settingsEmbedCover: ['cover', '封面'],
	settingsNoteTags: ['tag', '标签'],
	settingsTranscript: ['transcript', '字幕', 'subtitle', '字幕文本'],
	settingsWriteNotes: ['notes', '说明', '用量', 'usage'],
	settingsAutoSave: ['auto save', '自动保存'],
	settingsOpenAfterSave: ['open', '打开', 'open note'],
	settingsAutoCopy: ['copy', '复制', 'clipboard', '剪贴板'],
	settingsConflict: ['conflict', '冲突', '重名'],
	settingsBatchConcurrency: ['concurrency', '并发', 'batch'],
	settingsHistoryLimit: ['history', '历史', 'recent'],
	settingsAnkiSections: ['anki', 'anki card', '卡片', 'sections', '章节'],
	settingsAccent: ['accent', '强调色', '主题色', 'color', '颜色'],
	settingsShowCover: ['cover', '封面', '缩略图'],
	settingsShowHistory: ['history', '历史', '最近总结', 'recent', 'panel', '面板'],
	settingsCookie: ['cookie', '登录', 'bilibili'],
	settingsCheckCookie: ['cookie', '登录', '校验'],
};

/** 设置分区与行注册表：声明式渲染（1.13+）按此逐行创建 Setting，控件交给各行的构建器填充 */
const SETTING_SECTIONS: {
	headingKey: keyof Messages;
	rows: { nameKey: keyof Messages; descKey: keyof Messages; build: RowBuilder }[];
}[] = [
	{
		headingKey: 'settingsGeneral',
		rows: [{ nameKey: 'settingsUiLanguage', descKey: 'settingsUiLanguageDesc', build: buildUiLanguage }],
	},
	{
		headingKey: 'settingsApi',
		rows: [
			{ nameKey: 'settingsActiveProvider', descKey: 'settingsProvidersDesc', build: buildProviderManager },
			{ nameKey: 'settingsBaseUrl', descKey: 'settingsBaseUrlDesc', build: buildBaseUrl },
			{ nameKey: 'settingsApiKey', descKey: 'settingsApiKeyDesc', build: buildApiKey },
			{ nameKey: 'settingsModel', descKey: 'settingsModelDesc', build: buildModel },
			{ nameKey: 'settingsTemperature', descKey: 'settingsTemperatureDesc', build: buildTemperature },
			{ nameKey: 'settingsMaxTokens', descKey: 'settingsMaxTokensDesc', build: buildMaxTokens },
			{ nameKey: 'settingsTimeout', descKey: 'settingsTimeoutDesc', build: buildTimeout },
			{ nameKey: 'settingsExtraBody', descKey: 'settingsExtraBodyDesc', build: buildExtraBody },
			{ nameKey: 'settingsStreamOutput', descKey: 'settingsStreamOutputDesc', build: buildStreamOutput },
			{ nameKey: 'settingsTestApi', descKey: 'settingsTestApiDesc', build: buildTestApi },
		],
	},
	{
		headingKey: 'settingsSummary',
		rows: [
			{ nameKey: 'settingsActivePreset', descKey: 'settingsPresetsDesc', build: buildPromptPresetManager },
			{ nameKey: 'settingsPrompt', descKey: 'settingsPromptDesc', build: buildPrompt },
			{ nameKey: 'settingsExtraInstructions', descKey: 'settingsExtraInstructionsDesc', build: buildExtraInstructions },
			{ nameKey: 'settingsSummaryLang', descKey: 'settingsSummaryLangDesc', build: buildSummaryLang },
			{ nameKey: 'settingsSubtitlePrefs', descKey: 'settingsSubtitlePrefsDesc', build: buildSubtitlePrefs },
			{
				nameKey: 'settingsDanmaku',
				descKey: 'settingsDanmakuDesc',
				build: toggleRow(
					(settings) => settings.includeDanmaku,
					(settings, value) => {
						settings.includeDanmaku = value;
					},
				),
			},
			{ nameKey: 'settingsDanmakuLimit', descKey: 'settingsDanmakuLimitDesc', build: buildDanmakuSampleLimit },
			{ nameKey: 'settingsChunkCharLimit', descKey: 'settingsChunkCharLimitDesc', build: buildChunkCharLimit },
			{ nameKey: 'settingsDistillConcurrency', descKey: 'settingsDistillConcurrencyDesc', build: buildDistillConcurrency },
			{ nameKey: 'settingsLinkTimestamps', descKey: 'settingsLinkTimestampsDesc', build: buildLinkTimestamps },
			{ nameKey: 'settingsAutoCopy', descKey: 'settingsAutoCopyDesc', build: buildAutoCopySummary },
		],
	},
	{
		headingKey: 'settingsOutput',
		rows: [
			{ nameKey: 'settingsOutputDir', descKey: 'settingsOutputDirDesc', build: buildOutputDir },
			{ nameKey: 'settingsFileNameTemplate', descKey: 'settingsFileNameTemplateDesc', build: buildFileNameTemplate },
			{
				nameKey: 'settingsFrontmatter',
				descKey: 'settingsFrontmatterDesc',
				build: toggleRow(
					(settings) => settings.writeFrontmatter,
					(settings, value) => {
						settings.writeFrontmatter = value;
					},
				),
			},
			{
				nameKey: 'settingsEmbedCover',
				descKey: 'settingsEmbedCoverDesc',
				build: toggleRow(
					(settings) => settings.embedCover,
					(settings, value) => {
						settings.embedCover = value;
					},
				),
			},
			{ nameKey: 'settingsNoteTags', descKey: 'settingsNoteTagsDesc', build: buildNoteTags },
			{
				nameKey: 'settingsTranscript',
				descKey: 'settingsTranscriptDesc',
				build: dropdownRow(
					() => [
						{ value: 'off', label: t('transcriptOff') },
						{ value: 'appendix', label: t('transcriptAppendix') },
						{ value: 'file', label: t('transcriptFile') },
					],
					(settings) => settings.transcriptSaveMode,
					(settings, value) => {
						settings.transcriptSaveMode = value as TranscriptSaveMode;
					},
				),
			},
			{ nameKey: 'settingsWriteNotes', descKey: 'settingsWriteNotesDesc', build: buildWriteGenerationNotes },
			{
				nameKey: 'settingsAutoSave',
				descKey: 'settingsAutoSaveDesc',
				build: toggleRow(
					(settings) => settings.autoSave,
					(settings, value) => {
						settings.autoSave = value;
					},
				),
			},
			{
				nameKey: 'settingsOpenAfterSave',
				descKey: 'settingsOpenAfterSaveDesc',
				build: toggleRow(
					(settings) => settings.openNoteAfterSave,
					(settings, value) => {
						settings.openNoteAfterSave = value;
					},
				),
			},
			{
				nameKey: 'settingsConflict',
				descKey: 'settingsConflictDesc',
				build: dropdownRow(
					() => [
						{ value: 'timestamp', label: t('conflictTimestamp') },
						{ value: 'overwrite', label: t('conflictOverwrite') },
						{ value: 'ask', label: t('conflictAsk') },
					],
					(settings) => settings.conflictStrategy,
					(settings, value) => {
						settings.conflictStrategy = value as ConflictStrategy;
					},
				),
			},
			{
				nameKey: 'settingsBatchConcurrency',
				descKey: 'settingsBatchConcurrencyDesc',
				build: dropdownRow(
					() => [
						{ value: '1', label: t('batchConcurrencySequential') },
						{ value: '2', label: '2' },
						{ value: '3', label: '3' },
					],
					(settings) => String(settings.batchConcurrency),
					(settings, value) => {
						const parsed = Number(value);
						if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 3) {
							settings.batchConcurrency = parsed;
						}
					},
				),
			},
			{ nameKey: 'settingsHistoryLimit', descKey: 'settingsHistoryLimitDesc', build: buildHistoryLimit },
			{ nameKey: 'settingsAnkiSections', descKey: 'settingsAnkiSectionsDesc', build: buildAnkiSections },
		],
	},
	{
		headingKey: 'settingsPage',
		rows: [
			{ nameKey: 'settingsAccent', descKey: 'settingsAccentDesc', build: buildAccentColor },
			{ nameKey: 'settingsShowCover', descKey: 'settingsShowCoverDesc', build: buildShowCover },
			{ nameKey: 'settingsShowHistory', descKey: 'settingsShowHistoryDesc', build: buildShowHistory },
		],
	},
	{
		headingKey: 'settingsBilibili',
		rows: [
			{ nameKey: 'settingsCookie', descKey: 'settingsCookieDesc', build: buildCookie },
			{ nameKey: 'settingsCheckCookie', descKey: 'settingsCheckCookieDesc', build: buildCheckCookie },
		],
	},
];

export class AiSummarySettingTab extends PluginSettingTab {
	plugin: AiSummaryPlugin;
	/** 已拉取的模型列表（非空时模型行渲染为下拉选择；可切回手动输入） */
	modelChoices: string[] | null = null;

	constructor(app: App, plugin: AiSummaryPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	/**
	 * 1.13+ 声明式设置定义：行内 name/desc 供设置搜索索引，控件由同一批构建器填充。
	 * minAppVersion 已提升至 1.13.0，本页完全采用声明式渲染（display() 兜底已移除）。
	 */
	getSettingDefinitions(): SettingDefinitionItem[] {
		return SETTING_SECTIONS.map((section) => ({
			type: 'group' as const,
			heading: t(section.headingKey),
			items: section.rows.map((row) => ({
				name: t(row.nameKey),
				desc: t(row.descKey),
				aliases: SEARCH_ALIASES[row.nameKey],
				render: (setting: Setting) => {
					row.build(setting, this);
				},
			})),
		}));
	}

	/** 重建声明式渲染与设置搜索索引（语言切换、档案/预设切换、模型列表拉取后调用） */
	rerender(): void {
		this.update();
	}

	clearModelChoices(): void {
		this.modelChoices = null;
	}

	/** 拉取服务商模型列表并切换为下拉选择；失败时提示原因 */
	async fetchModelChoices(): Promise<void> {
		try {
			this.modelChoices = await fetchModels(toChatParams(this.plugin.settings));
		} catch (error) {
			new Notice(`${t('noticeModelsFail')}${describeError(error)}`, 8000);
			return;
		}
		this.rerender();
	}
}
