import { setIcon } from 'obsidian';
import { t } from '../i18n';

/** SummaryView 的交互回调 */
export interface SummaryDomHandlers {
	/** 主按钮：未运行时开始总结，运行中为取消 */
	onRun: () => void;
	/** 保存按钮 */
	onSave: () => void;
	/** Anki 导出按钮 */
	onAnki: () => void;
	/** 输入框回车 */
	onInputEnter: () => void;
}

/**
 * “AI 总结”视图的 DOM 结构与元素持有。
 * 元素随视图关闭由 contentEl.empty() 销毁，其上的监听器随之释放，无需全局清理。
 */
export class SummaryDom {
	readonly inputEl: HTMLInputElement;
	readonly runButtonEl: HTMLButtonElement;
	readonly saveButtonEl: HTMLButtonElement;
	readonly ankiButtonEl: HTMLButtonElement;
	readonly statusEl: HTMLElement;
	readonly errorEl: HTMLElement;
	readonly metaEl: HTMLElement;
	readonly previewEl: HTMLElement;
	readonly queueEl: HTMLElement;
	readonly historyEl: HTMLElement;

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

		// 输入卡片
		const card = wrap.createDiv({ cls: 'aisum-card aisum-card-input' });
		const inputRow = card.createDiv({ cls: 'aisum-input-row' });
		this.inputEl = inputRow.createEl('input', {
			type: 'text',
			cls: 'aisum-input',
			placeholder: 'https://www.bilibili.com/video/BV…',
		});
		this.inputEl.spellcheck = false;
		this.inputEl.addEventListener('keydown', (evt: KeyboardEvent) => {
			if (evt.key === 'Enter') handlers.onInputEnter();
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
}
