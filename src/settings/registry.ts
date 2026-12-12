/**
 * 设置分区的声明式注册表：分区标题、行与各行的构建器。
 * 与设置页类分离：增删设置行只改本文件，设置页类保持精简。
 */
import { t } from '../i18n';
import type { Messages } from '../i18n/zh';
import type { ConflictStrategy, TranscriptSaveMode } from '../types';
import { dropdownRow, toggleRow } from './builders';
import type { RowBuilder } from './builders';
import {
	buildAccentColor,
	buildAutoCopySummary,
	buildCompatMode,
	buildDanmakuSampleLimit,
	buildDiagnostics,
	buildDistillConcurrency,
	buildExtraBody,
	buildExtraInstructions,
	buildFileNameTemplate,
	buildLinkTimestamps,
	buildShowCover,
	buildShowHistory,
	buildWriteGenerationNotes,
} from './rows-extra';
import {
	buildAnkiSections,
	buildApiKey,
	buildBaseUrl,
	buildCheckCookie,
	buildChunkCharLimit,
	buildCookie,
	buildHistoryLimit,
	buildMaxTokens,
	buildNoteTags,
	buildOutputDir,
	buildPrompt,
	buildStreamOutput,
	buildSubtitlePrefs,
	buildSummaryLang,
	buildTemperature,
	buildTimeout,
} from './rows-core';
import {
	buildModel,
	buildPromptPresetManager,
	buildProviderManager,
	buildTestApi,
	buildUiLanguage,
} from './rows-tab';

/**
 * 跨语言搜索关键词：声明式设置搜索对 name/desc 索引之外，另收录本词表的关键词，
 * 使中文界面下可搜英文词、英文界面下可搜中文词。键为行 nameKey。
 */
export const SEARCH_ALIASES: Partial<Record<keyof Messages, string[]>> = {
	settingsUiLanguage: ['language', '语言'],
	settingsActiveProvider: ['profile', '档案', 'provider'],
	settingsBaseUrl: ['url', '地址', 'endpoint'],
	settingsApiKey: ['key', '密钥', 'secret'],
	settingsModel: ['model', '模型'],
	settingsCompatMode: ['compat', '兼容', 'reasoning', '推理', 'temperature', 'max_tokens', 'max_completion_tokens'],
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
	settingsSubtitleMerge: ['merge', '合并', '多轨道', '轨道'],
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
	settingsDiagnostics: ['diagnostics', '诊断', '错误', 'error', '日志'],
	settingsCookie: ['cookie', '登录', 'bilibili'],
	settingsCheckCookie: ['cookie', '登录', '校验'],
};

/** 设置分区与行注册表：声明式渲染（1.13+）按此逐行创建 Setting，控件交给各行的构建器填充 */
export const SETTING_SECTIONS: {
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
			{ nameKey: 'settingsCompatMode', descKey: 'settingsCompatModeDesc', build: buildCompatMode },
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
				nameKey: 'settingsSubtitleMerge',
				descKey: 'settingsSubtitleMergeDesc',
				build: dropdownRow(
					() => [
						{ value: 'off', label: t('subtitleMergeOff') },
						{ value: 'merge', label: t('subtitleMergeOn') },
					],
					(settings) => settings.subtitleMergeMode,
					(settings, value) => {
						settings.subtitleMergeMode = value === 'merge' ? 'merge' : 'off';
					},
				),
			},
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
			{ nameKey: 'settingsDiagnostics', descKey: 'settingsDiagnosticsDesc', build: buildDiagnostics },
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
