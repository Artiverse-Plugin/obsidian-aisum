import { Modal, type App } from 'obsidian';
import type { ConflictChoice } from '../services/markdown';

/** 文件冲突询问弹窗：覆盖 / 追加时间戳 / 取消 */
export class ConflictModal extends Modal {
	private readonly targetPath: string;
	private readonly onChoice: (choice: ConflictChoice) => void;
	private settled = false;

	constructor(app: App, targetPath: string, onChoice: (choice: ConflictChoice) => void) {
		super(app);
		this.targetPath = targetPath;
		this.onChoice = onChoice;
	}

	onOpen(): void {
		this.titleEl.setText('文件已存在');
		this.contentEl.createDiv({
			text: '目标文件已存在，选择保存方式：',
		});
		this.contentEl.createDiv({
			cls: 'aisum-conflict-path',
			text: this.targetPath,
		});
		const buttons = this.contentEl.createDiv({ cls: 'aisum-conflict-buttons' });
		const add = (text: string, cls: string, choice: ConflictChoice, isCta = false): void => {
			const button = buttons.createEl('button', { text, cls });
			if (isCta) button.addClass('mod-cta');
			button.addEventListener('click', () => {
				this.settled = true;
				this.close();
				this.onChoice(choice);
			});
		};
		add('覆盖保存', 'aisum-conflict-overwrite', 'overwrite');
		add('追加时间戳保存', 'aisum-conflict-timestamp', 'timestamp', true);
		add('取消', 'aisum-conflict-cancel', 'cancel');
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

/** 把 ConflictModal 包装为可用于 saveSummaryToFile 的询问回调 */
export function askConflictChoice(app: App): (targetPath: string) => Promise<ConflictChoice> {
	return (targetPath: string) =>
		new Promise<ConflictChoice>((resolve) => {
			new ConflictModal(app, targetPath, resolve).open();
		});
}
