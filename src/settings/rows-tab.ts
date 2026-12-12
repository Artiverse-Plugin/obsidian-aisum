/**
 * 设置行的构建器（依赖设置页实例状态：模型列表缓存与整页重绘）。
 * 与 rows-core.ts（纯设置行）分离：模型列表拉取/切换等交互逻辑集中在此，改动不必触碰纯设置行。
 */
import { Notice, type Setting } from 'obsidian';
import { t } from '../i18n';
import { LOCALE_OPTIONS } from '../i18n/registry';
import { formatError } from '../utils/text';
import { testConnection, toChatParams } from '../services/openai-client';
import {
	addPromptPreset,
	addProvider,
	createLocalProfile,
	deletePromptPreset,
	deleteProvider,
	restorePromptPresetDefault,
	switchPromptPreset,
	switchProvider,
	applyToActiveProfile,
} from './profiles';
import { EXAMPLE_MODEL } from './rows-core';
import type { AiSummarySettingTab } from './index';

export function buildUiLanguage(setting: Setting, tab: AiSummarySettingTab): void {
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

export function buildProviderManager(setting: Setting, tab: AiSummarySettingTab): void {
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
	// 本地模型一键建档：字幕不出本机（密钥留空，本地服务通常不校验）
	setting.addExtraButton((button) =>
		button.setIcon('server').setTooltip(t('profileLocalOllama')).onClick(() => {
			createLocalProfile(tab.plugin, () => tab.rerender(), 'ollama');
		}),
	);
	setting.addExtraButton((button) =>
		button.setIcon('server').setTooltip(t('profileLocalLmstudio')).onClick(() => {
			createLocalProfile(tab.plugin, () => tab.rerender(), 'lmstudio');
		}),
	);
	setting.addExtraButton((button) =>
		button.setIcon('trash').setTooltip(t('profileDelete')).onClick(() => {
			tab.clearModelChoices();
			deleteProvider(tab.plugin, () => tab.rerender());
		}),
	);
	// 预设绑定：切换到该档案时同步切换提示词预设；「不绑定」保持当前预设
	setting.addDropdown((dropdown) => {
		dropdown.addOption('', t('profilePresetNone'));
		for (const preset of tab.plugin.settings.promptPresets) {
			dropdown.addOption(preset.name, preset.name);
		}
		const active = tab.plugin.settings.providers.find(
			(profile) => profile.name === tab.plugin.settings.activeProvider,
		);
		dropdown.setValue(active?.promptPreset ?? '').onChange((value) => {
			applyToActiveProfile(tab.plugin, (profile) => {
				profile.promptPreset = value === '' ? null : value;
			});
			void tab.plugin.saveSettings();
		});
	});
}

export function buildModel(setting: Setting, tab: AiSummarySettingTab): void {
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
			const model = value.trim();
			applyToActiveProfile(tab.plugin, (profile) => {
				profile.model = model;
			});
			tab.plugin.settings.model = model;
			await tab.plugin.saveSettings();
		});
	});
	setting.addExtraButton((button) =>
		button.setIcon('list').setTooltip(t('settingsFetchModels')).onClick(() => {
			void tab.fetchModelChoices();
		}),
	);
}
export function buildTestApi(setting: Setting, tab: AiSummarySettingTab): void {
	setting.setName(t('settingsTestApi')).setDesc(t('settingsTestApiDesc'));
	setting.addButton((button) =>
		button.setButtonText(t('btnTest')).onClick(async () => {
			button.setDisabled(true);
			button.setButtonText(t('btnTesting'));
			try {
				const reply = await testConnection(toChatParams(tab.plugin.settings));
				new Notice(t('noticeTestOk', { reply: reply.slice(0, 60) }));
			} catch (error) {
				new Notice(formatError('noticeTestFail', error), 8000);
			} finally {
				button.setDisabled(false);
				button.setButtonText(t('btnTest'));
			}
		}),
	);
}

export function buildPromptPresetManager(setting: Setting, tab: AiSummarySettingTab): void {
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
