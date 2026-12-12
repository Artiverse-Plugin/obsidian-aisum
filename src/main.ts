import { Notice, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import { setLocale, t } from './i18n';
import type { Locale } from './i18n/locale';
import { AiSummarySettingTab } from './settings';
import { migrateSettings } from './settings/migrate';
import { extractTranscriptAppendix } from './services/markdown';
import {
	normalizeProtocolInput,
	parseAidFromInput,
	parseBatchInputs,
	parseB23Code,
	parseBvidFromInput,
} from './services/bilibili';
import { SummaryView } from './views/SummaryView';
import { DEFAULT_SETTINGS, VIEW_TYPE_AI_SUMMARY } from './types';
import type { AiSummarySettings } from './types';
import type { QueueItem } from './services/queue';

/** 设置保存防抖间隔（毫秒）：合并设置页连续输入产生的多次磁盘写入 */
const SETTINGS_SAVE_DEBOUNCE_MS = 500;

/** 当前设置数据版本；数据结构不兼容变更时递增并在 migrateSettings 中补充迁移逻辑（v7：冲突策略语义拆分） */
const SETTINGS_DATA_VERSION = 7;

export default class AiSummaryPlugin extends Plugin {
	settings: AiSummarySettings = { ...DEFAULT_SETTINGS };
	private saveTimer: number | null = null;
	/** 批量队列持久化条目（跨会话续跑；随 data.json 的 queue 键保存） */
	private queueItems: QueueItem[] = [];
	/** 设置页实例引用：外部设置变更时同步重渲染 */
	private settingsTab?: AiSummarySettingTab;
	/** 语言切换监听：总结视图注册重建回调，切换后即时刷新静态文案 */
	private localeChangeListeners = new Set<() => void>();
	/** 设置变更监听：总结视图注册回调，外观类设置（强调色 / 封面 / 面板）修改后即时生效 */
	private settingsChangeListeners = new Set<() => void>();
	/** 队列被外部修改（Sync 等）的监听：总结视图注册回调，空闲时重建编排层以同步队列 */
	private queueExternalListeners = new Set<() => void>();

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
					// 无权限或不支持读取时打开页面，用户可手动粘贴
					new Notice(t('noticeClipboardReadFail'));
					await this.activateSummaryView();
					return;
				}
				if (!text.trim()) {
					new Notice(t('noticeClipboardEmpty'));
					await this.activateSummaryView();
					return;
				}
				// 剪贴板含视频链接（BV/b23/av）时走视频流程；纯文本按转写预填手动模式
				if (parseBvidFromInput(text) || parseB23Code(text) || parseAidFromInput(text)) {
					await this.openSummaryWithInput(text);
					return;
				}
				await this.activateSummaryView();
				const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_SUMMARY)[0]?.view;
				if (view instanceof SummaryView) {
					view.runWithManualTranscript(text);
				}
			},
		});

		// 重新总结当前笔记：正文含多个视频链接时批量重跑；含 BV 号的笔记按链接重跑；
		// 手动笔记从「原始字幕」附录提取转写重跑
		this.addCommand({
			id: 'resummarize-active-note',
			name: t('cmdResummarizeNote'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile || activeFile.extension !== 'md') return false;
				// 资格判定走 metadataCache（同步）；正文链接提取与附录提取在执行时进行
				const frontmatter = this.app.metadataCache.getFileCache(activeFile)?.frontmatter;
				if (frontmatter?.bvid || frontmatter?.source === 'manual') return true;
				// 无 frontmatter 标记的笔记：正文可能仍收藏了多个视频链接（批量重跑由执行时判定）
				if (checking) return true;
				void this.resummarizeActiveNote(activeFile);
				return true;
			},
		});

		// 从当前笔记正文中提取全部视频链接（BV / b23 短链 / av 号），批量总结
		this.addCommand({
			id: 'summarize-links-in-note',
			name: t('cmdLinksInNote'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile || activeFile.extension !== 'md') return false;
				if (checking) return true;
				void this.summarizeLinksInNote(activeFile);
				return true;
			},
		});

		// 外部入口：obsidian://bilibili-aisum?input=<视频链接或 BV 号>
		// 可配合浏览器书签脚本（bookmarklet）一键把当前页送入总结
		this.registerObsidianProtocolHandler('bilibili-aisum', (params) => {
			void this.openSummaryWithInput(normalizeProtocolInput(params.input ?? params.url ?? params.bv ?? ''));
		});

		this.settingsTab = new AiSummarySettingTab(this.app, this);
		this.addSettingTab(this.settingsTab);
	}

	onunload() {
		// 视图随插件卸载由 Obsidian 自动清理，不手动 detach leaves
		// （detach 会把 leaf 重置到默认位置，影响用户布局）
		// 冲刷防抖窗口内尚未落盘的设置修改，避免丢失。
		// Plugin 契约要求 onunload(): void 且 Obsidian 不会等待返回值，故此处只能发起写入：
		// 插件停用/重载时渲染进程存活、写入会完成；恰逢应用整体退出则无法保证，属已知限制
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
			void this.saveData({ ...this.settings, version: SETTINGS_DATA_VERSION, queue: this.queueItems });
		}
		// 卸载后不再向视图派发通知：清空三个监听器集合，
		// 避免视图未走 onClose（重载路径）时其回调闭包长期持有已销毁的视图与插件引用
		this.localeChangeListeners.clear();
		this.settingsChangeListeners.clear();
		this.queueExternalListeners.clear();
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

	/** 重新总结当前笔记：BV 号笔记按链接重跑；手动笔记从附录提取转写重跑；其余笔记按正文链接批量重跑 */
	private async resummarizeActiveNote(file: TFile): Promise<void> {
		const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const bvid = typeof frontmatter?.bvid === 'string' ? frontmatter.bvid : '';
		if (bvid) {
			await this.openSummaryWithInput(bvid);
			return;
		}
		if (frontmatter?.source === 'manual') {
			await this.resummarizeFromNote(file);
			return;
		}
		// 无 frontmatter 标记的笔记：正文可能收藏了多个视频链接，批量重跑
		const links = parseBatchInputs(await this.app.vault.cachedRead(file)).join('\n');
		if (!links) {
			new Notice(t('noticeNoLinksInNote'));
			return;
		}
		await this.openSummaryWithInput(links);
	}

	/** 从当前笔记正文中提取全部视频链接（BV / b23 短链 / av 号），交给批量总结 */
	private async summarizeLinksInNote(file: TFile): Promise<void> {
		const content = await this.app.vault.cachedRead(file);
		const links = parseBatchInputs(content).join('\n');
		if (!links) {
			new Notice(t('noticeNoLinksInNote'));
			return;
		}
		await this.openSummaryWithInput(links);
	}

	/** Obsidian Sync 等外部修改 data.json 时重读设置，避免内存态覆盖外部变更 */
	async onExternalSettingsChange(): Promise<void> {
		await this.loadSettings();
		setLocale(this.settings.uiLanguage);
		// 设置页打开中（DOM 已挂载）时同步重渲染，避免基于旧值编辑覆盖同步结果
		if (this.settingsTab?.containerEl.isConnected) {
			this.settingsTab.rerender();
		}
		this.notifyLocaleChange();
		this.notifySettingsChange();
		// 队列条目也可能被外部修改：通知视图重建编排层（运行中则等任务结束后再同步）
		this.notifyQueueExternalChange();
	}

	/** 应用界面语言并通知打开中的视图刷新静态文案 */
	applyUiLanguage(locale: Locale): void {
		this.settings.uiLanguage = locale;
		setLocale(locale);
		void this.saveSettings();
		this.notifyLocaleChange();
	}

	/** 语言切换监听注册；返回注销函数 */
	onLocaleChange(listener: () => void): () => void {
		this.localeChangeListeners.add(listener);
		return () => {
			this.localeChangeListeners.delete(listener);
		};
	}

	/** 设置变更监听注册；返回注销函数 */
	onSettingsChange(listener: () => void): () => void {
		this.settingsChangeListeners.add(listener);
		return () => {
			this.settingsChangeListeners.delete(listener);
		};
	}

	/** 队列被外部修改（Sync 等）的监听注册；返回注销函数 */
	onQueueExternalChange(listener: () => void): () => void {
		this.queueExternalListeners.add(listener);
		return () => {
			this.queueExternalListeners.delete(listener);
		};
	}

	private notifyLocaleChange(): void {
		for (const listener of [...this.localeChangeListeners]) listener();
	}

	private notifySettingsChange(): void {
		for (const listener of [...this.settingsChangeListeners]) listener();
	}

	private notifyQueueExternalChange(): void {
		for (const listener of [...this.queueExternalListeners]) listener();
	}

	/** 从手动笔记的「原始字幕」附录提取转写，预填手动模式并立即重新总结 */
	private async resummarizeFromNote(file: TFile): Promise<void> {
		const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const content = await this.app.vault.cachedRead(file);
		const transcript = extractTranscriptAppendix(content);
		if (!transcript) {
			new Notice(t('errNoTranscriptAppendix'));
			return;
		}
		await this.activateSummaryView();
		const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_AI_SUMMARY)[0]?.view;
		if (view instanceof SummaryView) {
			view.runWithManualTranscript(transcript, {
				title:
					typeof frontmatter?.title === 'string' && frontmatter.title.trim()
						? frontmatter.title
						: file.basename,
				url: typeof frontmatter?.url === 'string' ? frontmatter.url : '',
			});
		}
	}

	async loadSettings() {
		const stored = (await this.loadData()) as (Record<string, unknown> & Partial<AiSummarySettings>) | null;
		const storedVersion = typeof stored?.version === 'number' ? stored.version : 1;
		const storedRecord: Record<string, unknown> = { ...(stored ?? {}) };
		// version 字段由保存层写入与管理，不进入运行时设置对象
		delete storedRecord.version;
		// 批量队列随 data.json 保存（跨会话续跑）；非法条目由队列状态机恢复时过滤
		this.queueItems = Array.isArray(stored?.queue) ? (stored.queue as QueueItem[]) : [];
		this.settings = migrateSettings(storedRecord, storedVersion);
	}

	/** 队列持久化条目（视图构造编排层时注入，恢复跨会话队列） */
	get persistedQueue(): readonly QueueItem[] {
		return this.queueItems;
	}

	/** 队列变化：更新内存条目并随下一次设置写入落盘（防抖由 saveSettings 统一管理） */
	persistQueue(items: readonly QueueItem[]): void {
		this.queueItems = [...items];
		void this.saveSettings();
	}

	/** 保存设置：防抖合并短时间内的连续修改，减少磁盘写入；写入时附带数据版本号 */
	async saveSettings(): Promise<void> {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.saveData({ ...this.settings, version: SETTINGS_DATA_VERSION, queue: this.queueItems });
		}, SETTINGS_SAVE_DEBOUNCE_MS);
		// 内存态此刻已更新即可通知：监听方只读取设置，不依赖磁盘落盘（落盘由上方防抖合并）
		this.notifySettingsChange();
	}
}
