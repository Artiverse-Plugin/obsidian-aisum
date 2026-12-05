import { Notice, Setting, type App } from 'obsidian';
import { t } from '../i18n';
import type AiSummaryPlugin from '../main';
import { switchPromptPreset, switchProvider } from '../settings/profiles';

/** Obsidian 设置弹窗的最小结构：app.setting 未进入公开类型定义，运行时探测后再调用 */
interface SettingModalLike {
	open?: () => void;
	openTabById?: (id: string) => void;
}

/** 打开 Obsidian 设置并定位到指定插件的设置页；环境不支持时给出提示 */
export function openPluginSettings(app: App, pluginId: string): void {
	const setting = (app as unknown as { setting?: SettingModalLike }).setting;
	if (typeof setting?.open !== 'function' || typeof setting.openTabById !== 'function') {
		new Notice(t('noticeOpenSettingsFail'));
		return;
	}
	setting.open();
	setting.openTabById(pluginId);
}

/**
 * 总结页快捷设置：高频选项就地切换（档案 / 预设 / 弹幕 / 自动保存），完整设置一键直达。
 * 面板内容由视图在展开时绘制，并在设置变更时经 refresh() 重绘。
 */
export class QuickSettingsView {
	private expanded = false;

	constructor(
		private readonly container: HTMLElement,
		private readonly plugin: AiSummaryPlugin,
	) {}

	get isExpanded(): boolean {
		return this.expanded;
	}

	/** 切换展开状态；展开时（重新）绘制内容。返回新的展开状态 */
	toggle(): boolean {
		this.expanded = !this.expanded;
		if (this.expanded) this.render();
		return this.expanded;
	}

	/** 展开状态下按当前设置重绘（设置在本面板之外被修改时调用）；折叠时为空操作 */
	refresh(): void {
		if (this.expanded) this.render();
	}

	private render(): void {
		const container = this.container;
		const plugin = this.plugin;
		const settings = plugin.settings;
		// 档案 / 预设切换会触发设置变更通知，面板由 refresh() 统一重绘，此处无需再回调
		const noop = (): void => undefined;
		container.empty();
		container.createEl('h3', { cls: 'aisum-panel-title', text: t('quickSettingsTitle') });
		new Setting(container)
			.setName(t('settingsActiveProvider'))
			.addDropdown((dropdown) => {
				for (const profile of settings.providers) dropdown.addOption(profile.name, profile.name);
				dropdown.setValue(settings.activeProvider).onChange((name) => switchProvider(plugin, name, noop));
			});
		new Setting(container)
			.setName(t('settingsActivePreset'))
			.addDropdown((dropdown) => {
				for (const preset of settings.promptPresets) dropdown.addOption(preset.name, preset.name);
				dropdown.setValue(settings.activePromptPreset).onChange((name) => switchPromptPreset(plugin, name, noop));
			});
		new Setting(container)
			.setName(t('settingsDanmaku'))
			.addToggle((toggle) =>
				toggle.setValue(settings.includeDanmaku).onChange(async (value) => {
					plugin.settings.includeDanmaku = value;
					await plugin.saveSettings();
				}),
			);
		new Setting(container)
			.setName(t('settingsAutoSave'))
			.addToggle((toggle) =>
				toggle.setValue(settings.autoSave).onChange(async (value) => {
					plugin.settings.autoSave = value;
					await plugin.saveSettings();
				}),
			);
		const open = container
			.createDiv({ cls: 'aisum-quick-settings-footer' })
			.createEl('button', { cls: 'aisum-btn aisum-btn-secondary', text: t('btnOpenSettings'), attr: { type: 'button' } });
		open.addEventListener('click', () => openPluginSettings(plugin.app, plugin.manifest.id));
	}
}
