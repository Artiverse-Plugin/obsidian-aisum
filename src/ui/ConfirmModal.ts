import { Modal, type App } from 'obsidian';
import { t } from '../i18n';
import type { ExistingSummaryChoice } from '../services/markdown';

/** 已有总结询问弹窗：更新最新一份 / 另存为新文件 / 取消 */
export class ExistingSummaryModal extends Modal {
	private readonly latestPath: string;
	private readonly count: number;
	private readonly onChoice: (choice: ExistingSummaryChoice) => void;
	private settled = false;

	constructor(
		app: App,
		latestPath: string,
		count: number,
		onChoice: (choice: ExistingSummaryChoice) => void,
	) {
		super(app);
		this.latestPath = latestPath;
		this.count = count;
		this.onChoice = onChoice;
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
		const buttons = this.contentEl.createDiv({ cls: 'aisum-conflict-buttons' });
		const add = (text: string, cls: string, choice: ExistingSummaryChoice, isCta = false): void => {
			const button = buttons.createEl('button', { text, cls });
			if (isCta) button.addClass('mod-cta');
			button.addEventListener('click', () => {
				this.settled = true;
				this.close();
				this.onChoice(choice);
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
			this.onChoice('cancel');
		}
	}
}

/** 把 ExistingSummaryModal 包装为可用于 saveSummaryToFile 的询问回调 */
export function askExistingSummary(
	app: App,
	latestPath: string,
	count: number,
): Promise<ExistingSummaryChoice> {
	return new Promise((resolve) => {
		new ExistingSummaryModal(app, latestPath, count, resolve).open();
	});
}
