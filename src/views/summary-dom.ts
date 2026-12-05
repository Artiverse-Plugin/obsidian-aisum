import { setIcon } from 'obsidian';
import { t } from '../i18n';
import type { AccentColor, SummaryResult, SummaryStage, TokenUsage } from '../types';
import { StageStepper } from './stepper';

export type SummaryMode = 'video' | 'manual';

/** SummaryView 的交互回调 */
export interface SummaryDomHandlers {
	/** 主按钮：未运行时开始总结，运行中为取消 */
	onRun: () => void;
	onSave: () => void;
	onAnki: () => void;
	/** 「编辑字幕」：把已获取的字幕转入手动转写模式以便裁剪后重新总结 */
	onEditTranscript: () => void;
	/** 用户手动编辑转写文本（清除「编辑字幕」带入的来源视频关联） */
	onTranscriptEdit: () => void;
	/** 输入框回车 */
	onInputEnter: () => void;
	/** 模式切换（视频链接 / 手动转写） */
	onModeChange: (mode: SummaryMode) => void;
	/** 复制总结 Markdown 到剪贴板 */
	onCopy: () => void;
	/** 打开最近一次保存的笔记 */
	onOpenNote: () => void;
	/** 页头右上角按钮：展开 / 收起快捷设置 */
	onToggleQuickSettings: () => void;
}

/** 结果卡片各工具按钮是否可用（由视图按「有结果且未运行」及各自的进行中状态决定） */
export interface ResultToolState {
	copy: boolean;
	save: boolean;
	anki: boolean;
	edit: boolean;
	open: boolean;
}

/** 千分位格式化 token 数（页面统计条用；笔记正文沿用原始数字） */
function formatCount(value: number): string {
	return value.toLocaleString();
}

/** 图标 + 文字的胶囊按钮；窄容器下仅保留图标，title / aria-label 始终提供完整名称 */
function createToolButton(
	parent: HTMLElement,
	options: { icon: string; label: string; cls?: string; onClick: () => void },
): HTMLButtonElement {
	const button = parent.createEl('button', {
		cls: options.cls ? `aisum-tool ${options.cls}` : 'aisum-tool',
		attr: { type: 'button', title: options.label, 'aria-label': options.label },
	});
	setIcon(button.createSpan({ cls: 'aisum-tool-icon' }), options.icon);
	button.createSpan({ cls: 'aisum-tool-label', text: options.label });
	button.addEventListener('click', options.onClick);
	return button;
}

/**
 * “AI 总结”视图的 DOM 结构与元素持有。
 * 元素随视图关闭由 contentEl.empty() 销毁，其上的监听器随之释放，无需全局清理。
 */
export class SummaryDom {
	readonly inputEl: HTMLInputElement;
	readonly transcriptEl: HTMLTextAreaElement;
	readonly manualTitleEl: HTMLInputElement;
	readonly manualUrlEl: HTMLInputElement;
	readonly runButtonEl: HTMLButtonElement;
	readonly statusEl: HTMLElement;
	readonly errorEl: HTMLElement;
	readonly metaEl: HTMLElement;
	/** 结果正文的渲染 / 流式输出区（仅内容；外层卡片为 resultEl） */
	readonly previewEl: HTMLElement;
	readonly queueEl: HTMLElement;
	readonly historyEl: HTMLElement;
	/** 快捷设置面板容器（内容与展开状态由视图管理） */
	readonly quickSettingsEl: HTMLElement;
	readonly stepper: StageStepper;

	private readonly resultEl: HTMLElement;
	private readonly resultSubEl: HTMLElement;
	private readonly resultFootEl: HTMLElement;
	private readonly settingsButtonEl: HTMLButtonElement;
	private readonly copyButtonEl: HTMLButtonElement;
	private readonly saveButtonEl: HTMLButtonElement;
	private readonly ankiButtonEl: HTMLButtonElement;
	private readonly editTranscriptButtonEl: HTMLButtonElement;
	private readonly openNoteButtonEl: HTMLButtonElement;
	private readonly inputRow: HTMLElement;
	private readonly manualFields: HTMLElement;
	private readonly modeVideoChip: HTMLButtonElement;
	private readonly modeManualChip: HTMLButtonElement;
	private readonly containerEl: HTMLElement;
	private accentClass = '';

	constructor(container: HTMLElement, handlers: SummaryDomHandlers, accent: AccentColor) {
		this.containerEl = container;
		container.empty();
		container.addClass('aisum-root');
		this.setAccent(accent);

		const wrap = container.createDiv({ cls: 'aisum-wrap' });

		// 页头：iOS 应用图标式圆角方块 + 标题 + 副标题；右侧为快捷设置入口
		const hero = wrap.createDiv({ cls: 'aisum-hero' });
		const heroIcon = hero.createDiv({ cls: 'aisum-hero-icon' });
		setIcon(heroIcon, 'sparkles');
		const heroText = hero.createDiv({ cls: 'aisum-hero-text' });
		heroText.createEl('h2', { text: t('viewTitle'), cls: 'aisum-hero-title' });
		heroText.createDiv({ cls: 'aisum-hint', text: t('viewHint') });
		this.settingsButtonEl = hero.createEl('button', {
			cls: 'aisum-icon-btn',
			attr: { type: 'button', title: t('quickSettingsTitle'), 'aria-label': t('quickSettingsTitle'), 'aria-expanded': 'false' },
		});
		setIcon(this.settingsButtonEl, 'settings');
		this.settingsButtonEl.addEventListener('click', () => handlers.onToggleQuickSettings());

		// 快捷设置：默认折叠，点击页头按钮展开
		this.quickSettingsEl = wrap.createDiv({ cls: 'aisum-card aisum-quick-settings' });
		this.quickSettingsEl.hide();

		// 输入卡片：分段式模式切换 + 视频输入（与主按钮同行）/ 手动转写字段
		const card = wrap.createDiv({ cls: 'aisum-card aisum-card-input' });
		const modeRow = card.createDiv({ cls: 'aisum-segmented', attr: { role: 'tablist' } });
		this.modeVideoChip = modeRow.createEl('button', {
			cls: 'aisum-segment aisum-segment-active',
			text: t('modeVideo'),
			attr: { type: 'button', role: 'tab' },
		});
		this.modeVideoChip.addEventListener('click', () => handlers.onModeChange('video'));
		this.modeManualChip = modeRow.createEl('button', {
			cls: 'aisum-segment',
			text: t('modeManual'),
			attr: { type: 'button', role: 'tab' },
		});
		this.modeManualChip.addEventListener('click', () => handlers.onModeChange('manual'));

		this.inputRow = card.createDiv({ cls: 'aisum-input-row' });
		this.inputEl = this.inputRow.createEl('input', {
			type: 'text',
			cls: 'aisum-input',
			placeholder: 'https://www.bilibili.com/video/BV…',
			attr: { 'aria-label': t('modeVideo') },
		});
		this.inputEl.spellcheck = false;
		this.inputEl.addEventListener('keydown', (evt: KeyboardEvent) => {
			if (evt.key === 'Enter') handlers.onInputEnter();
		});
		// 主按钮初始与输入框同行；手动模式下随 setMode 移到转写字段之后
		this.runButtonEl = this.inputRow.createEl('button', {
			text: t('btnStart'),
			cls: 'aisum-btn aisum-btn-primary aisum-btn-run',
			attr: { type: 'button' },
		});
		this.runButtonEl.addEventListener('click', () => handlers.onRun());

		this.manualFields = card.createDiv({ cls: 'aisum-manual-fields' });
		this.manualFields.hide();
		this.transcriptEl = this.manualFields.createEl('textarea', {
			cls: 'aisum-manual-transcript',
			placeholder: t('manualTranscriptPlaceholder'),
			attr: { rows: '8' },
		});
		this.transcriptEl.spellcheck = false;
		// 手动编辑转写文本时通知视图（「编辑字幕」程序化填值不触发 input 事件）
		this.transcriptEl.addEventListener('input', () => handlers.onTranscriptEdit());
		this.manualTitleEl = this.manualFields.createEl('input', {
			type: 'text',
			cls: 'aisum-manual-field',
			placeholder: t('manualTitlePlaceholder'),
		});
		this.manualUrlEl = this.manualFields.createEl('input', {
			type: 'text',
			cls: 'aisum-manual-field',
			placeholder: t('manualUrlPlaceholder'),
		});

		// 阶段步骤条 + 状态胶囊 + 错误提示
		this.stepper = new StageStepper(wrap);
		this.statusEl = wrap.createDiv({ cls: 'aisum-status aisum-status-idle' });
		this.errorEl = wrap.createDiv({ cls: 'aisum-error' });
		this.errorEl.hide();

		this.metaEl = wrap.createDiv({ cls: 'aisum-card aisum-meta' });
		this.metaEl.hide();

		// 结果卡片：标题行（含工具栏）+ 正文 + 页脚（生成说明与统计）
		this.resultEl = wrap.createDiv({ cls: 'aisum-card aisum-result' });
		this.resultEl.hide();
		const resultHead = this.resultEl.createDiv({ cls: 'aisum-result-head' });
		const resultTitle = resultHead.createDiv({ cls: 'aisum-result-heading' });
		resultTitle.createEl('h3', { text: t('previewLabel'), cls: 'aisum-result-title' });
		this.resultSubEl = resultTitle.createDiv({ cls: 'aisum-result-sub' });
		this.resultSubEl.hide();
		const tools = resultHead.createDiv({ cls: 'aisum-result-tools' });
		this.copyButtonEl = createToolButton(tools, { icon: 'copy', label: t('btnCopy'), onClick: () => handlers.onCopy() });
		this.saveButtonEl = createToolButton(tools, {
			icon: 'save',
			label: t('btnSave'),
			cls: 'aisum-tool-accent',
			onClick: () => handlers.onSave(),
		});
		this.ankiButtonEl = createToolButton(tools, {
			icon: 'layers',
			label: t('btnAnki'),
			onClick: () => handlers.onAnki(),
		});
		this.editTranscriptButtonEl = createToolButton(tools, {
			icon: 'file-edit',
			label: t('btnEditTranscript'),
			onClick: () => handlers.onEditTranscript(),
		});
		this.openNoteButtonEl = createToolButton(tools, {
			icon: 'arrow-up-right',
			label: t('btnOpenNote'),
			onClick: () => handlers.onOpenNote(),
		});
		// markdown-rendered：沿用 Obsidian 的 Markdown 排版规则（标题层级、列表、表格等）
		this.previewEl = this.resultEl.createDiv({ cls: 'aisum-preview markdown-rendered' });
		this.resultFootEl = this.resultEl.createDiv({ cls: 'aisum-result-foot' });
		this.resultFootEl.hide();
		this.setToolsEnabled({ copy: false, save: false, anki: false, edit: false, open: false });

		this.queueEl = wrap.createDiv({ cls: 'aisum-card aisum-queue' });
		this.queueEl.hide();
		this.historyEl = wrap.createDiv({ cls: 'aisum-card aisum-history' });
		this.historyEl.hide();
	}

	/** 应用强调色：以 class 切换 CSS 变量组（明暗两套取值由样式表定义） */
	setAccent(accent: AccentColor): void {
		// removeClass('') 会抛 DOMException：首次调用时没有旧 class 可移除
		if (this.accentClass) this.containerEl.removeClass(this.accentClass);
		this.accentClass = `aisum-accent-${accent}`;
		this.containerEl.addClass(this.accentClass);
	}

	/** 切换输入模式：视频链接 / 手动转写（切换单输入框与转写字段的可见性） */
	setMode(mode: SummaryMode): void {
		const manual = mode === 'manual';
		this.modeVideoChip.toggleClass('aisum-segment-active', !manual);
		this.modeManualChip.toggleClass('aisum-segment-active', manual);
		this.inputRow.toggle(!manual);
		this.manualFields.toggle(manual);
		// 主按钮随模式移动：视频模式与输入框同行，手动模式置于转写字段之后（移动节点保留监听器）
		(manual ? this.manualFields : this.inputRow).appendChild(this.runButtonEl);
	}

	/** 展开或收起快捷设置面板，并同步页头按钮的选中态 */
	toggleQuickSettings(open: boolean): void {
		this.quickSettingsEl.toggle(open);
		this.settingsButtonEl.toggleClass('aisum-icon-btn-active', open);
		this.settingsButtonEl.setAttribute('aria-expanded', String(open));
	}

	/** 运行中锁定全部输入控件与模式切换 */
	setInputsDisabled(disabled: boolean): void {
		this.inputEl.disabled = disabled;
		this.transcriptEl.disabled = disabled;
		this.manualTitleEl.disabled = disabled;
		this.manualUrlEl.disabled = disabled;
		this.modeVideoChip.disabled = disabled;
		this.modeManualChip.disabled = disabled;
	}

	/** 绘制状态胶囊并同步步骤条 */
	setStatus(stage: SummaryStage, text: string): void {
		this.statusEl.className = `aisum-status aisum-status-${stage}`;
		this.statusEl.empty();
		const dot = this.statusEl.createSpan({ cls: 'aisum-status-dot' });
		const icon = stage === 'success' ? 'check' : stage === 'error' ? 'x' : stage === 'cancelled' ? 'minus' : null;
		if (icon) setIcon(dot, icon);
		this.statusEl.createSpan({ cls: 'aisum-status-text', text });
		this.stepper.set(stage);
	}

	showError(message: string): void {
		this.errorEl.empty();
		setIcon(this.errorEl.createSpan({ cls: 'aisum-error-icon' }), 'alert-circle');
		this.errorEl.createSpan({ cls: 'aisum-error-text', text: message });
		this.errorEl.show();
	}

	clearError(): void {
		this.errorEl.setText('');
		this.errorEl.hide();
	}

	/** 新任务开始：隐藏上一轮的结果卡片并清空内容 */
	hideResult(): void {
		this.resultEl.hide();
		this.previewEl.empty();
		this.resultFootEl.empty();
		this.resultFootEl.hide();
		this.resultSubEl.hide();
	}

	/** 进入流式输出：卡片立即可见，正文以纯文本逐段追加 */
	showStreaming(): void {
		this.resultEl.show();
		this.resultFootEl.hide();
		this.previewEl.empty();
		this.previewEl.addClass('aisum-streaming');
	}

	/** 流式结束（或取消）后移除流式样式 */
	endStreaming(): void {
		this.previewEl.removeClass('aisum-streaming');
	}

	/** 展示结果卡片（正文由视图通过 MarkdownRenderer 渲染进 previewEl） */
	showResult(model?: string): void {
		this.endStreaming();
		this.resultEl.show();
		if (model) {
			this.resultSubEl.setText(t('resultModelTemplate', { model }));
			this.resultSubEl.show();
		} else {
			this.resultSubEl.hide();
		}
	}

	/** 结果页脚：生成说明（与笔记中的「注意」一致）+ 用量 / 分段 / 字幕行数统计 */
	renderResultFoot(result: SummaryResult): void {
		const foot = this.resultFootEl;
		foot.empty();
		for (const note of result.notes) {
			foot.createDiv({ cls: 'aisum-result-note', text: note });
		}
		const stats: string[] = [];
		if (result.usage && result.usage.totalTokens > 0) {
			const usage: TokenUsage = result.usage;
			stats.push(
				t('statTokensTemplate', {
					total: formatCount(usage.totalTokens),
					prompt: formatCount(usage.promptTokens),
					completion: formatCount(usage.completionTokens),
				}),
			);
		}
		const chunks = result.chunkCount ?? 1;
		if (chunks > 1) stats.push(t('statChunksTemplate', { count: chunks }));
		stats.push(t('statLinesTemplate', { count: result.subtitle.lineCount }));
		const chips = foot.createDiv({ cls: 'aisum-result-stats' });
		for (const stat of stats) chips.createSpan({ cls: 'aisum-stat', text: stat });
		foot.show();
	}

	setToolsEnabled(state: ResultToolState): void {
		this.copyButtonEl.disabled = !state.copy;
		this.saveButtonEl.disabled = !state.save;
		this.ankiButtonEl.disabled = !state.anki;
		this.editTranscriptButtonEl.disabled = !state.edit;
		this.openNoteButtonEl.disabled = !state.open;
	}
}
