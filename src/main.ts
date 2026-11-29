import { Notice, Plugin, type WorkspaceLeaf } from 'obsidian';
import { setLocale, t } from './i18n';
import { AiSummarySettingTab } from './settings';
import { SummaryView } from './views/SummaryView';
import { DEFAULT_SETTINGS, VIEW_TYPE_AI_SUMMARY } from './types';
import type { AiSummarySettings } from './types';

/** 设置保存防抖间隔（毫秒）：合并设置页连续输入产生的多次磁盘写入 */
const SETTINGS_SAVE_DEBOUNCE_MS = 500;

/** 当前设置数据版本；数据结构不兼容变更时递增并在 migrateSettings 中补充迁移逻辑 */
const SETTINGS_DATA_VERSION = 3;

/**
 * 迁移旧版本设置数据到当前结构。
 * v1 → v2 仅新增字段（默认值兜底），并规范化可能损坏的数值；
 * 后续不兼容变更在此按 fromVersion 逐步迁移。
 */
function migrateSettings(stored: Record<string, unknown>, fromVersion: number): AiSummarySettings {
	void fromVersion;
	const settings: AiSummarySettings = { ...DEFAULT_SETTINGS, ...stored };
	// 数值字段规范化
	if (!Number.isFinite(settings.temperature)) settings.temperature = DEFAULT_SETTINGS.temperature;
	settings.temperature = Math.min(2, Math.max(0, settings.temperature));
	if (!Number.isInteger(settings.maxTokens) || settings.maxTokens < 0) {
		settings.maxTokens = DEFAULT_SETTINGS.maxTokens;
	}
	if (!Number.isInteger(settings.timeoutSeconds) || settings.timeoutSeconds < 1) {
		settings.timeoutSeconds = DEFAULT_SETTINGS.timeoutSeconds;
	}
	if (settings.uiLanguage !== 'en') settings.uiLanguage = 'zh';
	return settings;
}

export default class AiSummaryPlugin extends Plugin {
	settings: AiSummarySettings = { ...DEFAULT_SETTINGS };
	private saveTimer: number | null = null;

	async onload() {
		await this.loadSettings();
		setLocale(this.settings.uiLanguage);

		this.registerView(VIEW_TYPE_AI_SUMMARY, (leaf: WorkspaceLeaf) => new SummaryView(leaf, this));

		this.addRibbonIcon('sparkles', t('ribbonTooltip'), () => {
			void this.activateSummaryView();
		});

		this.addCommand({
			id: 'open-ai-summary',
			name: t('cmdOpenView'),
			callback: () => {
				void this.activateSummaryView();
			},
		});

		this.addCommand({
			id: 'summarize-from-clipboard',
			name: t('cmdClipboard'),
			callback: async () => {
				let text = '';
				try {
					text = await navigator.clipboard.readText();
				} catch {
					// 无权限或不支持读取时按空处理，打开页面后手动粘贴
					new Notice(t('noticeClipboardReadFail'));
				}
				if (!text.trim()) {
					new Notice(t('noticeClipboardEmpty'));
				}
				await this.openSummaryWithInput(text);
			},
		});

		// 外部入口：obsidian://bilibili-aisum?input=<视频链接或 BV 号>
		// 可配合浏览器书签脚本（bookmarklet）一键把当前页送入总结
		this.registerObsidianProtocolHandler('bilibili-aisum', (params) => {
			void this.openSummaryWithInput(params.input ?? params.url ?? params.bv ?? '');
		});

		this.addSettingTab(new AiSummarySettingTab(this.app, this));
	}

	onunload() {
		// 视图随插件卸载由 Obsidian 自动清理，不手动 detach leaves
		// （detach 会把 leaf 重置到默认位置，影响用户布局）
		// 冲刷防抖窗口内尚未落盘的设置修改，避免丢失
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
			void this.saveData({ ...this.settings, version: SETTINGS_DATA_VERSION });
		}
	}

	/** 打开或聚焦“AI 总结”视图 */
	async activateSummaryView(): Promise<void> {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(VIEW_TYPE_AI_SUMMARY)[0];
		if (existing) {
			void workspace.revealLeaf(existing);
			return;
		}
		const leaf = workspace.getLeaf(true);
		await leaf.setViewState({ type: VIEW_TYPE_AI_SUMMARY, active: true });
	}

	/** 打开总结视图；提供输入时自动开始总结 */
	async openSummaryWithInput(input: string): Promise<void> {
		await this.activateSummaryView();
		const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_SUMMARY)[0]?.view;
		if (view instanceof SummaryView) view.runWithInput(input);
	}

	/** Obsidian Sync 等外部修改 data.json 时重读设置，避免内存态覆盖外部变更 */
	async onExternalSettingsChange(): Promise<void> {
		await this.loadSettings();
		setLocale(this.settings.uiLanguage);
	}

	async loadSettings() {
		const stored = (await this.loadData()) as (Record<string, unknown> & Partial<AiSummarySettings>) | null;
		const storedVersion = typeof stored?.version === 'number' ? stored.version : 1;
		const storedRecord: Record<string, unknown> = { ...(stored ?? {}) };
		// version 字段由保存层写入与管理，不进入运行时设置对象
		delete storedRecord.version;
		this.settings = migrateSettings(storedRecord, storedVersion);
	}

	/** 保存设置：防抖合并短时间内的连续修改，减少磁盘写入；写入时附带数据版本号 */
	async saveSettings(): Promise<void> {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.saveData({ ...this.settings, version: SETTINGS_DATA_VERSION });
		}, SETTINGS_SAVE_DEBOUNCE_MS);
	}
}
