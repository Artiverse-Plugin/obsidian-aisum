import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type AiSummaryPlugin from './main';
import { testConnection, toChatParams } from './services/llm';
import { describeError, truncate } from './utils/text';
import { DEFAULT_SETTINGS } from './types';
import type { ConflictStrategy } from './types';

// 示例值以常量形式引用（默认配置与占位提示共用）
const EXAMPLE_BASE_URL = DEFAULT_SETTINGS.apiBaseUrl;
const EXAMPLE_MODEL = DEFAULT_SETTINGS.model;
const EXAMPLE_LANG_PREFS = DEFAULT_SETTINGS.subtitleLangPrefs;

function toNumberOrNull(value: string): number | null {
	if (value.trim() === '') return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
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
		this.renderApiSection(containerEl);
		this.renderSummarySection(containerEl);
		this.renderOutputSection(containerEl);
		this.renderBilibiliSection(containerEl);
	}

	private renderApiSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('API 服务').setHeading();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName('API base URL')
			.setDesc('OpenAI 兼容接口地址，可填写任意兼容服务商的地址')
			.addText((text) =>
				text
					.setPlaceholder(EXAMPLE_BASE_URL)
					.setValue(settings.apiBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.apiBaseUrl = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('API 密钥')
			.setDesc('仅保存在本地 data.json，不会上传或在日志中输出')
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder('在此粘贴 API 密钥')
					.setValue(settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('模型')
			.setDesc('模型名称，需与服务商提供的模型 ID 一致')
			.addText((text) =>
				text
					.setPlaceholder(EXAMPLE_MODEL)
					.setValue(settings.model)
					.onChange(async (value) => {
						this.plugin.settings.model = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Temperature')
			.setDesc('采样温度，0-2，默认 0.3')
			.addText((text) => {
				text.inputEl.type = 'number';
				text
					.setPlaceholder('0.3')
					.setValue(String(settings.temperature))
					.onChange(async (value) => {
						const parsed = toNumberOrNull(value);
						if (parsed !== null) {
							this.plugin.settings.temperature = parsed;
							await this.plugin.saveSettings();
						}
					});
			});

		new Setting(containerEl)
			.setName('Max tokens')
			.setDesc('单次回复最大 token 数，0 表示不限制')
			.addText((text) => {
				text.inputEl.type = 'number';
				text
					.setPlaceholder('4096')
					.setValue(String(settings.maxTokens))
					.onChange(async (value) => {
						const parsed = toNumberOrNull(value);
						if (parsed !== null) {
							this.plugin.settings.maxTokens = Math.floor(parsed);
							await this.plugin.saveSettings();
						}
					});
			});

		new Setting(containerEl)
			.setName('Timeout（秒）')
			.setDesc('单次 AI 请求超时时间')
			.addText((text) => {
				text.inputEl.type = 'number';
				text
					.setPlaceholder('120')
					.setValue(String(settings.timeoutSeconds))
					.onChange(async (value) => {
						const parsed = toNumberOrNull(value);
						if (parsed !== null && parsed > 0) {
							this.plugin.settings.timeoutSeconds = Math.floor(parsed);
							await this.plugin.saveSettings();
						}
					});
			});

		new Setting(containerEl)
			.setName('测试 API 连接')
			.setDesc('发送一个极小请求验证 API 地址、密钥与模型配置')
			.addButton((button) =>
				button.setButtonText('测试').onClick(async () => {
					button.setDisabled(true);
					button.setButtonText('测试中…');
					try {
						const reply = await testConnection(toChatParams(this.plugin.settings));
						new Notice(`API 连接成功，模型回复：${truncate(reply, 60)}`);
					} catch (error) {
						new Notice(`API 连接失败：${describeError(error)}`, 8000);
					} finally {
						button.setDisabled(false);
						button.setButtonText('测试');
					}
				}),
			);
	}

	private renderSummarySection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('总结设置').setHeading();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName('总结提示词模板')
			.setDesc(
				'支持占位符：{{title}} 视频标题、{{author}} 作者、{{language}} 语言、{{subtitle}} 字幕内容',
			)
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

		new Setting(containerEl)
			.setName('总结语言')
			.setDesc('生成总结使用的语言')
			.addText((text) =>
				text
					.setPlaceholder('中文')
					.setValue(settings.summaryLanguage)
					.onChange(async (value) => {
						this.plugin.settings.summaryLanguage = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('字幕语言优先级')
			.setDesc('逗号分隔的语言代码，按优先级匹配；留空则使用第一条可用字幕')
			.addText((text) =>
				text
					.setPlaceholder(EXAMPLE_LANG_PREFS)
					.setValue(settings.subtitleLangPrefs)
					.onChange(async (value) => {
						this.plugin.settings.subtitleLangPrefs = value;
						await this.plugin.saveSettings();
					}),
			);
	}

	private renderOutputSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('输出').setHeading();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName('输出目录')
			.setDesc('相对 vault 根目录，不存在时自动创建；留空保存到根目录')
			.addText((text) =>
				text
					.setPlaceholder('AI总结')
					.setValue(settings.outputDir)
					.onChange(async (value) => {
						this.plugin.settings.outputDir = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('写入 frontmatter')
			.setDesc('在笔记开头写入视频元数据（标题、链接、作者等）')
			.addToggle((toggle) =>
				toggle.setValue(settings.writeFrontmatter).onChange(async (value) => {
					this.plugin.settings.writeFrontmatter = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('自动保存')
			.setDesc('总结完成后自动保存到 vault；关闭后需手动点击“保存到 vault”')
			.addToggle((toggle) =>
				toggle.setValue(settings.autoSave).onChange(async (value) => {
					this.plugin.settings.autoSave = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('文件冲突策略')
			.setDesc('目标文件已存在时的处理方式')
			.addDropdown((dropdown) =>
				dropdown
					.addOption('timestamp', '追加时间戳')
					.addOption('overwrite', '覆盖')
					.addOption('ask', '询问')
					.setValue(settings.conflictStrategy)
					.onChange(async (value) => {
						this.plugin.settings.conflictStrategy = value as ConflictStrategy;
						await this.plugin.saveSettings();
					}),
			);
	}

	private renderBilibiliSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('Bilibili').setHeading();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName('Bilibili cookie（可选）')
			.setDesc(
				'粘贴浏览器请求头中的 cookie 字符串，用于获取 AI 字幕等需要登录态的内容；仅保存在本地，不配置也可使用',
			)
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder('粘贴浏览器中的 cookie 请求头内容')
					.setValue(settings.bilibiliCookie)
					.onChange(async (value) => {
						this.plugin.settings.bilibiliCookie = value.trim();
						await this.plugin.saveSettings();
					});
			});
	}
}
