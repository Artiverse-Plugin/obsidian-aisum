import { Setting } from 'obsidian';
import { t } from '../i18n';
import type { Messages } from '../i18n/zh';
import { DANMAKU_SAMPLE_MAX, DANMAKU_SAMPLE_MIN } from '../services/danmaku';
import { DISTILL_CONCURRENCY_MAX } from '../services/llm';
import { resolveCompatMode, validateExtraBody } from '../services/openai-client';
import { ACCENT_COLORS, DEFAULT_FILE_NAME_TEMPLATE } from '../types';
import type { AccentColor } from '../types';
import { clearErrors, getErrors } from '../utils/diagnostics';
import { formatShortDateTime, truncate } from '../utils/text';
import { dropdownRow, numberRow, toggleRow } from './builders';
import { numberValidator, populateValidatedSetting } from './helpers';
import type { AiSummarySettingTab } from './index';
import { applyToActiveProfile } from './profiles';

const ACCENT_LABEL_KEYS: Record<AccentColor, keyof Messages> = {
	auto: 'accentAuto',
	blue: 'accentBlue',
	indigo: 'accentIndigo',
	purple: 'accentPurple',
	teal: 'accentTeal',
};

/** 分段提炼并发度的可选档位：1 为顺序，其余为并发请求数（上限由 llm.ts 的常量统一约束） */
const DISTILL_CONCURRENCY_OPTIONS = Array.from({ length: DISTILL_CONCURRENCY_MAX }, (_, index) => String(index + 1));

/** 强调色：选项文案随界面语言变化，以惰性函数提供 */
export const buildAccentColor = dropdownRow(
	() => ACCENT_COLORS.map((value) => ({ value, label: t(ACCENT_LABEL_KEYS[value]) })),
	(settings) => settings.accentColor,
	(settings, value) => {
		if ((ACCENT_COLORS as readonly string[]).includes(value)) settings.accentColor = value as AccentColor;
	},
);

/** 总结页视频信息卡片是否显示封面缩略图 */
export const buildShowCover = toggleRow(
	(settings) => settings.showCover,
	(settings, value) => {
		settings.showCover = value;
	},
);

/** 总结页是否显示「最近总结」面板 */
export const buildShowHistory = toggleRow(
	(settings) => settings.showHistory,
	(settings, value) => {
		settings.showHistory = value;
	},
);

/** 行首时间戳是否转换为视频跳转链接 */
export const buildLinkTimestamps = toggleRow(
	(settings) => settings.linkTimestamps,
	(settings, value) => {
		settings.linkTimestamps = value;
	},
);

/** 分段 / token 用量等生成说明是否写入笔记正文 */
export const buildWriteGenerationNotes = toggleRow(
	(settings) => settings.writeGenerationNotes,
	(settings, value) => {
		settings.writeGenerationNotes = value;
	},
);

/** 总结生成后自动复制到剪贴板 */
export const buildAutoCopySummary = toggleRow(
	(settings) => settings.autoCopySummary,
	(settings, value) => {
		settings.autoCopySummary = value;
	},
);

/** 分段提炼并发数（1-5）；非法下拉值不落盘 */
export const buildDistillConcurrency = dropdownRow(
	() =>
		DISTILL_CONCURRENCY_OPTIONS.map((value) => ({
			value,
			label: value === '1' ? t('distillSequential') : value,
		})),
	(settings) => String(settings.distillConcurrency),
	(settings, value) => {
		const parsed = Number(value);
		if (Number.isInteger(parsed) && parsed >= 1 && parsed <= DISTILL_CONCURRENCY_MAX) {
			settings.distillConcurrency = parsed;
		}
	},
);

/** 弹幕采样条数（50-2000） */
export const buildDanmakuSampleLimit = numberRow({
	nameKey: 'settingsDanmakuLimit',
	descKey: 'settingsDanmakuLimitDesc',
	placeholder: '600',
	read: (settings) => settings.danmakuSampleLimit,
	validate: numberValidator({ min: DANMAKU_SAMPLE_MIN, max: DANMAKU_SAMPLE_MAX, integer: true }),
	apply: (tab, value) => {
		tab.plugin.settings.danmakuSampleLimit = Math.floor(value);
	},
});

/** 附加指令：多行文本，无需校验（留空即不追加） */
export function buildExtraInstructions(setting: Setting, tab: AiSummarySettingTab): void {
	populateValidatedSetting(setting, {
		name: t('settingsExtraInstructions'),
		desc: t('settingsExtraInstructionsDesc'),
		placeholder: t('settingsExtraInstructionsPlaceholder'),
		value: tab.plugin.settings.extraInstructions,
		multiline: true,
		rows: 4,
		inputClass: 'aisum-setting-textarea-sm',
		onValid: async (value) => {
			tab.plugin.settings.extraInstructions = value;
			await tab.plugin.saveSettings();
		},
	});
}

/** 文件名模板：不接受空白（空模板会让命名失去意义，迁移层同样以默认模板兜底） */
export function buildFileNameTemplate(setting: Setting, tab: AiSummarySettingTab): void {
	populateValidatedSetting(setting, {
		name: t('settingsFileNameTemplate'),
		desc: t('settingsFileNameTemplateDesc'),
		placeholder: DEFAULT_FILE_NAME_TEMPLATE,
		value: tab.plugin.settings.fileNameTemplate,
		validate: (value) => (value.trim() === '' ? t('validationFileNameTemplate') : null),
		onValid: async (value) => {
			tab.plugin.settings.fileNameTemplate = value.trim();
			await tab.plugin.saveSettings();
		},
	});
}

/** 模型兼容模式：随当前档案保存；非法下拉值不落盘 */
export function buildCompatMode(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsCompatMode')).setDesc(t('settingsCompatModeDesc'));
	setting.addDropdown((dropdown) => {
		dropdown
			.addOption('auto', t('compatAuto'))
			.addOption('standard', t('compatStandard'))
			.addOption('reasoning', t('compatReasoning'))
			.setValue(tab.plugin.settings.compatMode)
			.onChange(async (value) => {
				const mode = resolveCompatMode(value);
				if (!mode) return;
				applyToActiveProfile(tab.plugin, (profile) => {
					profile.compatMode = mode;
				});
				tab.plugin.settings.compatMode = mode;
				await tab.plugin.saveSettings();
			});
	});
}

/** 自定义请求参数（JSON）：随当前档案保存；非法 JSON / 保留字段不落盘并内联提示 */
export function buildExtraBody(setting: Setting, tab: AiSummarySettingTab): void {
	populateValidatedSetting(setting, {
		name: t('settingsExtraBody'),
		desc: t('settingsExtraBodyDesc'),
		placeholder: '{"thinking": {"type": "disabled"}}',
		value: tab.plugin.settings.extraBody,
		multiline: true,
		rows: 4,
		inputClass: 'aisum-setting-code',
		validate: validateExtraBody,
		onValid: async (value) => {
			applyToActiveProfile(tab.plugin, (profile) => {
				profile.extraBody = value.trim();
			});
			tab.plugin.settings.extraBody = value.trim();
			await tab.plugin.saveSettings();
		},
	});
}

/** 最近错误诊断（本地内存缓冲，不落盘）：展示最近一条错误与总数，清空后重绘 */
export function buildDiagnostics(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsDiagnostics')).setDesc(t('settingsDiagnosticsDesc'));
	setting.addExtraButton((button) =>
		button.setIcon('x').setTooltip(t('diagnosticsClear')).onClick(() => {
			clearErrors();
			tab.rerender();
		}),
	);
	const render = (): string => {
		const errors = getErrors();
		if (errors.length === 0) return t('diagnosticsEmpty');
		const latest = errors[errors.length - 1]!;
		return t('diagnosticsLatestTemplate', {
			time: formatShortDateTime(new Date(latest.time)),
			count: errors.length,
			message: truncate(latest.message, 120),
		});
	};
	setting.addText((text) => {
		text.setDisabled(true).setPlaceholder(t('diagnosticsEmpty')).setValue(render());
	});
}
