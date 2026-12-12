import { App, Notice, PluginSettingTab, type Setting, type SettingDefinitionItem } from 'obsidian';
import type AiSummaryPlugin from '../main';
import { t } from '../i18n';
import { fetchModels, toChatParams } from '../services/openai-client';
import { describeError } from '../utils/text';
import { SETTING_SECTIONS, SEARCH_ALIASES } from './registry';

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
