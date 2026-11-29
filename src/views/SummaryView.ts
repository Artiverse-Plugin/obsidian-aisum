import { ItemView, MarkdownRenderer, Notice, setIcon, TFile, type WorkspaceLeaf } from 'obsidian';
import type AiSummaryPlugin from '../main';
import { fetchBilibiliResource } from '../services/bilibili';
import { getConfigError, summarizeVideo, toChatParams } from '../services/llm';
import { saveSummaryToFile } from '../services/markdown';
import { askConflictChoice } from '../ui/ConfirmModal';
import { VIEW_TYPE_AI_SUMMARY } from '../types';
import type { SummaryResult, SubtitleResult, SummaryStage, VideoMeta } from '../types';
import { describeError, formatDuration, formatUnixDate } from '../utils/text';

const STAGE_LABELS: Record<Exclude<SummaryStage, 'idle'>, string> = {
	parse: '解析输入…',
	metadata: '获取视频元数据…',
	subtitle: '获取字幕…',
	summarize: '总结中…',
	save: '保存中…',
	success: '完成',
	error: '失败',
};

/** “AI 总结”独立页面视图 */
export class SummaryView extends ItemView {
	private readonly plugin: AiSummaryPlugin;
	private running = false;
	private lastResult: SummaryResult | null = null;

	private inputEl!: HTMLInputElement;
	private runButtonEl!: HTMLButtonElement;
	private saveButtonEl!: HTMLButtonElement;
	private statusEl!: HTMLElement;
	private errorEl!: HTMLElement;
	private metaEl!: HTMLElement;
	private previewEl!: HTMLElement;

	constructor(leaf: WorkspaceLeaf, plugin: AiSummaryPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_AI_SUMMARY;
	}

	getDisplayText(): string {
		return 'AI 总结';
	}

	getIcon(): string {
		return 'sparkles';
	}

	async onOpen(): Promise<void> {
		this.render();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	private render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass('aisum-root');

		const wrap = root.createDiv({ cls: 'aisum-wrap' });

		// 页头：iOS 应用图标式圆角方块 + 大标题 + 副标题
		const hero = wrap.createDiv({ cls: 'aisum-hero' });
		const heroIcon = hero.createDiv({ cls: 'aisum-hero-icon' });
		setIcon(heroIcon, 'sparkles');
		const heroText = hero.createDiv({ cls: 'aisum-hero-text' });
		heroText.createEl('h2', { text: 'AI 视频总结', cls: 'aisum-hero-title' });
		heroText.createDiv({
			cls: 'aisum-hint',
			text: '粘贴 Bilibili 视频链接或 BV 号，自动获取字幕并生成结构化总结，保存为 Markdown 笔记。',
		});

		// 输入卡片
		const card = wrap.createDiv({ cls: 'aisum-card aisum-card-input' });
		const inputRow = card.createDiv({ cls: 'aisum-input-row' });
		this.inputEl = inputRow.createEl('input', {
			type: 'text',
			cls: 'aisum-input',
			placeholder: 'https://www.bilibili.com/video/BV… 或 BV 号',
		});
		this.inputEl.spellcheck = false;
		this.registerDomEvent(this.inputEl, 'keydown', (evt: KeyboardEvent) => {
			if (evt.key === 'Enter' && !this.running) {
				void this.run();
			}
		});

		const buttonRow = card.createDiv({ cls: 'aisum-button-row' });
		this.runButtonEl = buttonRow.createEl('button', {
			text: '开始总结',
			cls: 'aisum-btn aisum-btn-primary mod-cta',
		});
		this.registerDomEvent(this.runButtonEl, 'click', () => {
			if (!this.running) void this.run();
		});
		this.saveButtonEl = buttonRow.createEl('button', {
			text: '保存到 vault',
			cls: 'aisum-btn aisum-btn-secondary',
		});
		this.saveButtonEl.disabled = true;
		this.registerDomEvent(this.saveButtonEl, 'click', () => {
			if (this.lastResult && !this.running) void this.save();
		});

		this.statusEl = wrap.createDiv({ cls: 'aisum-status aisum-status-idle' });
		this.setStatus('idle');
		this.errorEl = wrap.createDiv({ cls: 'aisum-error' });
		this.errorEl.hide();
		this.metaEl = wrap.createDiv({ cls: 'aisum-card aisum-meta' });
		this.metaEl.hide();

		wrap.createDiv({ cls: 'aisum-preview-label', text: '生成结果预览' });
		this.previewEl = wrap.createDiv({ cls: 'aisum-card aisum-preview' });
		this.previewEl.hide();
	}

	private setStatus(stage: SummaryStage, detail?: string): void {
		const base = STAGE_LABELS[stage as Exclude<SummaryStage, 'idle'>] ?? '';
		const text = stage === 'idle' ? '待输入' : detail ? `${base}${base ? ' ' : ''}${detail}` : base;
		this.statusEl.className = `aisum-status aisum-status-${stage}`;
		this.statusEl.empty();
		this.statusEl.createSpan({ cls: 'aisum-status-dot' });
		this.statusEl.createSpan({ text });
	}

	private showError(message: string): void {
		this.errorEl.setText(message);
		this.errorEl.show();
	}

	private clearError(): void {
		this.errorEl.setText('');
		this.errorEl.hide();
	}

	private setBusy(busy: boolean): void {
		this.running = busy;
		this.runButtonEl.disabled = busy;
		this.inputEl.disabled = busy;
	}

	private renderMeta(meta: VideoMeta, subtitle: SubtitleResult): void {
		const container = this.metaEl;
		container.empty();
		container.createEl('h3', { text: meta.title });
		const grid = container.createDiv({ cls: 'aisum-meta-grid' });
		const addRow = (label: string, value: string, href?: string): void => {
			const row = grid.createDiv({ cls: 'aisum-meta-row' });
			row.createSpan({ cls: 'aisum-meta-label', text: label });
			if (href) {
				row.createEl('a', {
					cls: 'aisum-meta-value external-link',
					text: value,
					attr: { href, target: '_blank', rel: 'noopener noreferrer' },
				});
			} else {
				row.createSpan({ cls: 'aisum-meta-value', text: value });
			}
		};
		addRow('作者', meta.author);
		addRow('时长', formatDuration(meta.duration));
		addRow('发布', formatUnixDate(meta.publishDate) || '未知');
		addRow('BV 号', meta.bvid);
		addRow(
			'字幕',
			subtitle.trackDoc
				? `${subtitle.trackDoc}（${subtitle.lineCount} 条）`
				: `${subtitle.lineCount} 条`,
		);
		addRow('链接', meta.url, meta.url);
		container.show();
	}

	private async renderPreview(): Promise<void> {
		if (!this.lastResult) return;
		this.previewEl.empty();
		const markdown = `# ${this.lastResult.meta.title}\n\n${this.lastResult.summary}`;
		await MarkdownRenderer.render(this.app, markdown, this.previewEl, '', this);
		this.previewEl.show();
	}

	/** 主流程：解析输入 → 元数据 → 字幕 → AI 总结 →（自动）保存 */
	private async run(): Promise<void> {
		const input = this.inputEl.value.trim();
		if (!input) {
			this.showError('请输入 Bilibili 视频链接或 BV 号');
			this.setStatus('error', '请输入视频链接或 BV 号');
			return;
		}
		const settings = this.plugin.settings;
		const configProblem = getConfigError(toChatParams(settings));
		if (configProblem) {
			this.showError(`请先完成 AI API 配置：${configProblem}`);
			this.setStatus('error');
			return;
		}

		this.setBusy(true);
		this.lastResult = null;
		this.clearError();
		this.metaEl.hide();
		this.metaEl.empty();
		this.previewEl.hide();
		this.previewEl.empty();
		this.saveButtonEl.disabled = true;
		const notes: string[] = [];

		try {
			const { resource, subtitle } = await fetchBilibiliResource(
				input,
				settings.bilibiliCookie,
				settings.subtitleLangPrefs,
				(stage) => this.setStatus(stage),
			);
			this.renderMeta(resource.meta, subtitle);

			const outcome = await summarizeVideo(settings, resource.meta, subtitle.text, (progress) => {
				this.setStatus(
					'summarize',
					progress.total > 1 ? `（分段 ${progress.current}/${progress.total}）` : undefined,
				);
			});
			if (outcome.chunked) {
				notes.push(`字幕较长（共 ${outcome.chunkCount} 段），已分段提炼要点后汇总生成。`);
			}

			this.lastResult = { meta: resource.meta, subtitle, summary: outcome.summary, notes };
			await this.renderPreview();
			this.saveButtonEl.disabled = false;
			this.setStatus('success', '总结完成');

			if (settings.autoSave) {
				await this.save();
			}
		} catch (error) {
			this.showError(describeError(error));
			this.setStatus('error');
		} finally {
			this.setBusy(false);
		}
	}

	/** 保存当前总结到 Vault（按设置的冲突策略处理） */
	private async save(): Promise<void> {
		if (!this.lastResult) return;
		this.saveButtonEl.disabled = true;
		try {
			this.setStatus('save');
			const settings = this.plugin.settings;
			const outcome = await saveSummaryToFile(this.app, settings, this.lastResult, {
				resolveConflict: settings.conflictStrategy === 'ask' ? askConflictChoice(this.app) : undefined,
			});
			if (!outcome) {
				this.setStatus('success', '总结完成（已取消保存）');
				new Notice('已取消保存');
				return;
			}
			this.setStatus('success', `总结完成，已保存到 ${outcome.path}`);
			new Notice(`AI 总结已保存到 ${outcome.path}`);
			const file = this.app.vault.getAbstractFileByPath(outcome.path);
			if (file instanceof TFile) {
				await this.app.workspace.getLeaf('tab').openFile(file);
			}
		} catch (error) {
			this.showError(`保存失败：${describeError(error)}`);
			this.setStatus('error');
		} finally {
			this.saveButtonEl.disabled = false;
		}
	}
}
