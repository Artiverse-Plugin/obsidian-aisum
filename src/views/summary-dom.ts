import { setIcon } from 'obsidian';
import { t } from '../i18n';

export type SummaryMode = 'video' | 'manual';

/** SummaryView 的交互回调 */
export interface SummaryDomHandlers {
	/** 主按钮：未运行时开始总结，运行中为取消 */
	onRun: () => void;
	/** 保存按钮 */
	onSave: () => void;
	/** Anki 导出按钮 */
	onAnki: () => void;
	/** 「编辑字幕」：把已获取的字幕转入手动转写模式以便裁剪后重新总结 */
	onEditTranscript: () => void;
	/** 用户手动编辑转写文本（清除「编辑字幕」带入的来源视频关联） */
	onTranscriptEdit: () => void;
	/** 输入框回车 */
	onInputEnter: () => void;
	/** 模式切换（视频链接 / 手动转写） */
	onModeChange: (mode: SummaryMode) => void;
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
	readonly saveButtonEl: HTMLButtonElement;
	readonly ankiButtonEl: HTMLButtonElement;
	readonly editTranscriptButtonEl: HTMLButtonElement;
	readonly statusEl: HTMLElement;
	readonly errorEl: HTMLElement;
	readonly metaEl: HTMLElement;
	readonly previewEl: HTMLElement;
	readonly queueEl: HTMLElement;
	readonly historyEl: HTMLElement;

	private readonly inputRow: HTMLElement;
	private readonly manualFields: HTMLElement;
	private readonly modeVideoChip: HTMLButtonElement;
	private readonly modeManualChip: HTMLButtonElement;

	constructor(container: HTMLElement, handlers: SummaryDomHandlers) {
		container.empty();
		container.addClass('aisum-root');

		const wrap = container.createDiv({ cls: 'aisum-wrap' });

		// 页头：iOS 应用图标式圆角方块 + 大标题 + 副标题
		const hero = wrap.createDiv({ cls: 'aisum-hero' });
		const heroIcon = hero.createDiv({ cls: 'aisum-hero-icon' });
		setIcon(heroIcon, 'sparkles');
		const heroText = hero.createDiv({ cls: 'aisum-hero-text' });
		heroText.createEl('h2', { text: t('viewTitle'), cls: 'aisum-hero-title' });
		heroText.createDiv({ cls: 'aisum-hint', text: t('viewHint') });

		// 输入卡片：模式切换 + 视频输入 / 手动转写字段
		const card = wrap.createDiv({ cls: 'aisum-card aisum-card-input' });
		const modeRow = card.createDiv({ cls: 'aisum-mode-row' });
		this.modeVideoChip = modeRow.createEl('button', {
			cls: 'aisum-track-chip aisum-mode-chip-active',
			text: t('modeVideo'),
			attr: { type: 'button' },
		});
		this.modeVideoChip.addEventListener('click', () => handlers.onModeChange('video'));
		this.modeManualChip = modeRow.createEl('button', {
			cls: 'aisum-track-chip',
			text: t('modeManual'),
			attr: { type: 'button' },
		});
		this.modeManualChip.addEventListener('click', () => handlers.onModeChange('manual'));

		this.inputRow = card.createDiv({ cls: 'aisum-input-row' });
		this.inputEl = this.inputRow.createEl('input', {
			type: 'text',
			cls: 'aisum-input',
			placeholder: 'https://www.bilibili.com/video/BV…',
		});
		this.inputEl.spellcheck = false;
		this.inputEl.addEventListener('keydown', (evt: KeyboardEvent) => {
			if (evt.key === 'Enter') handlers.onInputEnter();
		});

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

		const buttonRow = card.createDiv({ cls: 'aisum-button-row' });
		this.runButtonEl = buttonRow.createEl('button', {
			text: t('btnStart'),
			cls: 'aisum-btn aisum-btn-primary mod-cta',
			attr: { type: 'button' },
		});
		this.runButtonEl.addEventListener('click', () => handlers.onRun());
		this.saveButtonEl = buttonRow.createEl('button', {
			text: t('btnSave'),
			cls: 'aisum-btn aisum-btn-secondary',
			attr: { type: 'button' },
		});
		this.saveButtonEl.disabled = true;
		this.saveButtonEl.addEventListener('click', () => handlers.onSave());
		this.ankiButtonEl = buttonRow.createEl('button', {
			text: t('btnAnki'),
			cls: 'aisum-btn aisum-btn-secondary',
			attr: { type: 'button' },
		});
		this.ankiButtonEl.disabled = true;
		this.ankiButtonEl.addEventListener('click', () => handlers.onAnki());
		this.editTranscriptButtonEl = buttonRow.createEl('button', {
			text: t('btnEditTranscript'),
			cls: 'aisum-btn aisum-btn-secondary',
			attr: { type: 'button' },
		});
		this.editTranscriptButtonEl.disabled = true;
		this.editTranscriptButtonEl.addEventListener('click', () => handlers.onEditTranscript());

		this.statusEl = wrap.createDiv({ cls: 'aisum-status aisum-status-idle' });
		this.errorEl = wrap.createDiv({ cls: 'aisum-error' });
		this.errorEl.hide();
		this.metaEl = wrap.createDiv({ cls: 'aisum-card aisum-meta' });
		this.metaEl.hide();

		wrap.createDiv({ cls: 'aisum-preview-label', text: t('previewLabel') });
		this.previewEl = wrap.createDiv({ cls: 'aisum-card aisum-preview' });
		this.previewEl.hide();
		this.queueEl = wrap.createDiv({ cls: 'aisum-card aisum-queue' });
		this.queueEl.hide();
		this.historyEl = wrap.createDiv({ cls: 'aisum-card aisum-history' });
		this.historyEl.hide();
	}

	/** 切换输入模式：视频链接 / 手动转写（切换单输入框与转写字段的可见性） */
	setMode(mode: SummaryMode): void {
		const manual = mode === 'manual';
		this.modeVideoChip.toggleClass('aisum-mode-chip-active', !manual);
		this.modeManualChip.toggleClass('aisum-mode-chip-active', manual);
		this.inputRow.hide();
		this.manualFields.hide();
		(manual ? this.manualFields : this.inputRow).show();
	}

	/** 运行中锁定全部输入控件 */
	setInputsDisabled(disabled: boolean): void {
		this.inputEl.disabled = disabled;
		this.transcriptEl.disabled = disabled;
		this.manualTitleEl.disabled = disabled;
		this.manualUrlEl.disabled = disabled;
	}
}
