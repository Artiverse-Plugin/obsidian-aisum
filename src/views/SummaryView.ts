import { ItemView, MarkdownRenderer, Notice, setIcon, TFile, type WorkspaceLeaf } from 'obsidian';
import type AiSummaryPlugin from '../main';
import { fetchBilibiliResource, fetchSubtitleContent } from '../services/bilibili';
import { getConfigError, summarizeVideo, toChatParams } from '../services/llm';
import { saveSummaryToFile } from '../services/markdown';
import { askConflictChoice } from '../ui/ConfirmModal';
import { VIEW_TYPE_AI_SUMMARY } from '../types';
import type { SubtitleResult, SummaryResult, SummaryStage, SubtitleTrack, VideoMeta } from '../types';
import { CancelledError } from '../utils/net';
import { describeError, formatDuration, formatUnixDate } from '../utils/text';

const STAGE_LABELS: Record<Exclude<SummaryStage, 'idle'>, string> = {
	parse: '解析输入…',
	metadata: '获取视频元数据…',
	subtitle: '获取字幕…',
	summarize: '总结中…',
	save: '保存中…',
	success: '完成',
	cancelled: '已取消',
	error: '失败',
};

/** “AI 总结”独立页面视图 */
export class SummaryView extends ItemView {
	private readonly plugin: AiSummaryPlugin;
	private running = false;
	private lastResult: SummaryResult | null = null;
	/** 当前任务取消控制器；运行中点击“取消总结”时触发 */
	private abortController: AbortController | null = null;
	/** 最近一次获取的字幕轨道列表，供页面内切换 */
	private tracks: SubtitleTrack[] = [];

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
			// 运行中主按钮变为“取消总结”
			if (this.running) {
				this.abortController?.abort();
				return;
			}
			void this.run();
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
		// 运行中主按钮可点击（作为取消按钮），输入框锁定
		this.runButtonEl.disabled = false;
		this.runButtonEl.setText(busy ? '取消总结' : '开始总结');
		this.runButtonEl.toggleClass('aisum-btn-cancel', busy);
		this.inputEl.disabled = busy;
	}

	private renderMeta(meta: VideoMeta, subtitle: SubtitleResult, tracks: SubtitleTrack[]): void {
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
		this.renderTrackChips(container, subtitle, tracks);
	}

	/** 字幕轨道切换条：存在多条轨道时展示，点击切换并重新总结 */
	private renderTrackChips(container: HTMLElement, subtitle: SubtitleResult, tracks: SubtitleTrack[]): void {
		if (tracks.length <= 1) return;
		const row = container.createDiv({ cls: 'aisum-track-row' });
		row.createSpan({ cls: 'aisum-track-label', text: '轨道' });
		for (const track of tracks) {
			const chip = row.createEl('button', {
				cls:
					'aisum-track-chip' +
					(track.lan === subtitle.trackLan ? ' aisum-track-chip-active' : ''),
				text: track.isAi ? `${track.lanDoc} · AI` : `${track.lanDoc} · CC`,
			});
			chip.addEventListener('click', () => void this.switchTrack(track));
		}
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

		const controller = new AbortController();
		this.abortController = controller;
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
			const { resource, subtitle, tracks } = await fetchBilibiliResource(
				input,
				settings.bilibiliCookie,
				settings.subtitleLangPrefs,
				(stage) => this.setStatus(stage),
				controller.signal,
			);
			this.tracks = tracks;
			this.renderMeta(resource.meta, subtitle, tracks);
			await this.summarizeAndFinish(resource.meta, subtitle, notes, controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
		}
	}

	/** 切换字幕轨道：复用已获取的元数据，重新下载字幕并重新总结 */
	private async switchTrack(track: SubtitleTrack): Promise<void> {
		if (this.running || !this.lastResult) return;
		const meta = this.lastResult.meta;
		const notes: string[] = [];
		const controller = new AbortController();
		this.abortController = controller;
		this.setBusy(true);
		this.clearError();
		this.saveButtonEl.disabled = true;

		try {
			this.setStatus('subtitle');
			const subtitle = await fetchSubtitleContent(track, controller.signal);
			this.renderMeta(meta, subtitle, this.tracks);
			await this.summarizeAndFinish(meta, subtitle, notes, controller.signal);
		} catch (error) {
			this.handleTaskError(error);
		} finally {
			this.setBusy(false);
			this.abortController = null;
			// 失败时恢复旧结果的保存入口
			this.saveButtonEl.disabled = !this.lastResult;
		}
	}

	/** 总结阶段共用流程：生成 → 预览 → 状态 →（自动）保存 */
	private async summarizeAndFinish(
		meta: VideoMeta,
		subtitle: SubtitleResult,
		notes: string[],
		signal?: AbortSignal,
	): Promise<void> {
		const settings = this.plugin.settings;
		const outcome = await summarizeVideo(settings, meta, subtitle.text, (progress) => {
			this.setStatus(
				'summarize',
				progress.total > 1 ? `（分段 ${progress.current}/${progress.total}）` : undefined,
			);
		}, signal);
		if (outcome.chunked) {
			notes.push(`字幕较长（共 ${outcome.chunkCount} 段），已分段提炼要点后汇总生成。`);
		}

		this.lastResult = { meta, subtitle, summary: outcome.summary, notes };
		await this.renderPreview();
		this.saveButtonEl.disabled = false;
		this.setStatus('success', '总结完成');

		if (settings.autoSave) {
			await this.save();
		}
	}

	/** 统一处理 run/switchTrack 的失败：取消视为中性状态，其余展示错误 */
	private handleTaskError(error: unknown): void {
		if (error instanceof CancelledError) {
			this.setStatus('cancelled');
			return;
		}
		this.showError(describeError(error));
		this.setStatus('error');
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
