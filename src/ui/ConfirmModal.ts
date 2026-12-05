import { Modal, Setting, type App } from 'obsidian';
import { t } from '../i18n';
import type { ExistingSummaryChoice } from '../services/markdown';
import type { AccentColor } from '../types';

/** 已有总结询问结果；applyAll 仅在批量场景可勾选（取消不参与应用全部） */
export interface ExistingSummaryAnswer {
	choice: ExistingSummaryChoice;
	applyAll: boolean;
}

/** 已有总结询问弹窗：更新最新一份 / 另存为新文件 / 取消；批量场景提供「本批次内不再询问」 */
export class ExistingSummaryModal extends Modal {
	private readonly latestPath: string;
	private readonly count: number;
	private readonly allowApplyAll: boolean;
	private readonly accent: AccentColor;
	private readonly onAnswer: (answer: ExistingSummaryAnswer) => void;
	private applyAll = false;
	private settled = false;

	constructor(
		app: App,
		latestPath: string,
		count: number,
		allowApplyAll: boolean,
		onAnswer: (answer: ExistingSummaryAnswer) => void,
		accent: AccentColor = 'blue',
	) {
		super(app);
		this.latestPath = latestPath;
		this.count = count;
		this.allowApplyAll = allowApplyAll;
		this.onAnswer = onAnswer;
		this.accent = accent;
	}

	onOpen(): void {
		this.titleEl.setText(t('existingTitle'));
		this.contentEl.createDiv({
			text: t('existingPromptTemplate', { count: this.count }),
		});
		this.contentEl.createDiv({
			cls: 'aisum-conflict-path',
			text: this.latestPath,
		});
		this.contentEl.createDiv({
			cls: 'aisum-existing-warning',
			text: t('existingOverwriteWarning'),
		});
		if (this.allowApplyAll) {
			new Setting(this.contentEl)
				.setName(t('existingApplyAll'))
				.addToggle((toggle) =>
					toggle.setValue(this.applyAll).onChange((value) => {
						this.applyAll = value;
					}),
				);
		}
		// 按钮沿用总结页的强调色（与页面保持同一套强调色变量组）
		const buttons = this.contentEl.createDiv({ cls: `aisum-conflict-buttons aisum-accent-${this.accent}` });
		const add = (text: string, cls: string, choice: ExistingSummaryChoice, isCta = false): void => {
			const button = buttons.createEl('button', { text, cls });
			if (isCta) button.addClass('mod-cta');
			button.addEventListener('click', () => {
				this.settled = true;
				this.close();
				// 取消不参与「应用到全部」
				this.onAnswer({ choice, applyAll: choice === 'cancel' ? false : this.applyAll });
			});
		};
		add(t('btnUpdateLatest'), 'aisum-existing-update', 'update', true);
		add(t('btnNewFile'), 'aisum-existing-new', 'new');
		add(t('cancel'), 'aisum-existing-cancel', 'cancel');
	}

	onClose(): void {
		this.contentEl.empty();
		// 通过 Esc 等方式关闭时视为取消，保证等待中的保存流程能正常结束
		if (!this.settled) {
			this.settled = true;
			this.onAnswer({ choice: 'cancel', applyAll: false });
		}
	}
}

/** 把 ExistingSummaryModal 包装为可用于 saveSummaryToFile 的询问回调 */
export function askExistingSummary(
	app: App,
	latestPath: string,
	count: number,
	options?: { allowApplyAll?: boolean; accent?: AccentColor },
): Promise<ExistingSummaryAnswer> {
	return new Promise((resolve) => {
		new ExistingSummaryModal(
			app,
			latestPath,
			count,
			options?.allowApplyAll ?? false,
			resolve,
			options?.accent ?? 'blue',
		).open();
	});
}
