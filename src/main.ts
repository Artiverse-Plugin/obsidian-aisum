import { Plugin, type WorkspaceLeaf } from 'obsidian';
import { AiSummarySettingTab } from './settings';
import { SummaryView } from './views/SummaryView';
import { DEFAULT_SETTINGS, VIEW_TYPE_AI_SUMMARY } from './types';
import type { AiSummarySettings } from './types';

/** 设置保存防抖间隔（毫秒）：合并设置页连续输入产生的多次磁盘写入 */
const SETTINGS_SAVE_DEBOUNCE_MS = 500;

export default class AiSummaryPlugin extends Plugin {
	settings: AiSummarySettings = { ...DEFAULT_SETTINGS };
	private saveTimer: number | null = null;

	async onload() {
		await this.loadSettings();

		this.registerView(VIEW_TYPE_AI_SUMMARY, (leaf: WorkspaceLeaf) => new SummaryView(leaf, this));

		this.addRibbonIcon('sparkles', '打开 AI 总结', () => {
			void this.activateSummaryView();
		});

		this.addCommand({
			id: 'open-ai-summary',
			name: '打开 AI 总结页面',
			callback: () => {
				void this.activateSummaryView();
			},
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
			void this.saveData(this.settings);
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

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<AiSummarySettings>,
		);
	}

	/** 保存设置：防抖合并短时间内的连续修改，减少磁盘写入 */
	async saveSettings(): Promise<void> {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.saveData(this.settings);
		}, SETTINGS_SAVE_DEBOUNCE_MS);
	}
}
