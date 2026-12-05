import { Setting } from 'obsidian';
import { t } from '../i18n';
import type { Messages } from '../i18n/zh';
import type { AiSummarySettings } from '../types';
import { populateValidatedSetting, toNumberOrNull } from './helpers';
import type { AiSummarySettingTab } from './index';

/**
 * 设置行构建器：声明式渲染（1.13+）为每行创建 Setting 后调用，控件由构建器填充。
 * 各分区注册表（index.ts / rows-extra.ts）共用同一批工厂，避免双份 UI 逻辑漂移。
 */
export type RowBuilder = (setting: Setting, tab: AiSummarySettingTab) => void;

/** 布尔开关行构建器工厂 */
export function toggleRow(
	read: (settings: AiSummarySettings) => boolean,
	apply: (settings: AiSummarySettings, value: boolean) => void,
): RowBuilder {
	return (setting, tab) => {
		setting.addToggle((toggle) =>
			toggle.setValue(read(tab.plugin.settings)).onChange(async (value) => {
				apply(tab.plugin.settings, value);
				await tab.plugin.saveSettings();
			}),
		);
	};
}

export interface DropdownOptionSpec {
	value: string;
	label: string;
}

/**
 * 下拉行构建器工厂。选项可传静态数组或惰性函数：
 * 含翻译文案的选项必须用函数形式——模块加载早于 setLocale，数组字面量里的 t() 会把加载期语言固化下来。
 */
export function dropdownRow(
	options: DropdownOptionSpec[] | (() => DropdownOptionSpec[]),
	read: (settings: AiSummarySettings) => string,
	apply: (settings: AiSummarySettings, value: string) => void,
): RowBuilder {
	return (setting, tab) => {
		setting.addDropdown((dropdown) => {
			for (const option of typeof options === 'function' ? options() : options) {
				dropdown.addOption(option.value, option.label);
			}
			dropdown
				.setValue(read(tab.plugin.settings))
				.onChange(async (value) => {
					apply(tab.plugin.settings, value);
					await tab.plugin.saveSettings();
				});
		});
	};
}

export interface NumberRowOptions {
	nameKey: keyof Messages;
	descKey: keyof Messages;
	placeholder: string;
	read: (settings: AiSummarySettings) => number;
	validate: (value: string) => string | null;
	apply: (tab: AiSummarySettingTab, value: number) => void;
}

/** 数值输入行构建器工厂：占位符 + 范围校验 + 落盘（非法值红框内联提示） */
export function numberRow(options: NumberRowOptions): RowBuilder {
	return (setting, tab) => {
		populateValidatedSetting(setting, {
			name: t(options.nameKey),
			desc: t(options.descKey),
			placeholder: options.placeholder,
			value: String(options.read(tab.plugin.settings)),
			inputType: 'number',
			validate: options.validate,
			onValid: async (value) => {
				const parsed = toNumberOrNull(value);
				if (parsed !== null) {
					options.apply(tab, parsed);
					await tab.plugin.saveSettings();
				}
			},
		});
	};
}
