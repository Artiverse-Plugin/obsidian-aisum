import { Setting } from 'obsidian';
import type { AbstractTextComponent } from 'obsidian';
import { t } from '../i18n';

export function toNumberOrNull(value: string): number | null {
	if (value.trim() === '') return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
}

/** 数值范围校验器：空值放行（视为未修改），非法或越界返回错误消息 */
export function numberValidator(range: {
	min?: number;
	max?: number;
	integer?: boolean;
}): (value: string) => string | null {
	return (value) => {
		const trimmed = value.trim();
		if (trimmed === '') return null;
		const parsed = Number(trimmed);
		if (!Number.isFinite(parsed)) return t('validationNumber');
		if (range.integer && !Number.isInteger(parsed)) return t('validationInteger');
		if (range.max !== undefined && parsed > range.max) return t('validationMaxTemplate', { max: range.max });
		if (range.min !== undefined && parsed < range.min) return t('validationMinTemplate', { min: range.min });
		return null;
	};
}

/** 设置项内联错误提示句柄 */
export interface ValidationFeedback {
	show(message: string): void;
	clear(): void;
}

/** 为 Setting 控件挂载内联错误提示元素 */
function attachValidationError(setting: Setting): ValidationFeedback {
	const el = setting.controlEl.createDiv({ cls: 'aisum-setting-error' });
	el.hide();
	return {
		show(message: string) {
			el.setText(message);
			el.show();
		},
		clear() {
			el.setText('');
			el.hide();
		},
	};
}

export interface ValidatedSettingOptions {
	name: string;
	desc: string;
	placeholder?: string;
	value: string;
	inputType?: 'text' | 'number';
	/** 多行文本（附加指令、JSON 等较长内容）：渲染为 textarea */
	multiline?: boolean;
	/** textarea 的初始行数（仅 multiline 时生效） */
	rows?: number;
	/** 附加到输入框的 class（如等宽字体） */
	inputClass?: string;
	validate?: (value: string) => string | null;
	onValid: (value: string) => Promise<void>;
}

/** 单行与多行输入组件的公共形态：两者的赋值 / 占位 / 变更接口一致 */
type TextField = AbstractTextComponent<HTMLInputElement> | AbstractTextComponent<HTMLTextAreaElement>;

/** 填充一个已创建的 Setting：名称 + 说明 + （可选）带内联校验的输入框 */
export function populateValidatedSetting(setting: Setting, options: ValidatedSettingOptions): Setting {
	let feedback: ValidationFeedback | null = null;
	setting.setName(options.name).setDesc(options.desc);
	const populate = (component: TextField): void => {
		// inputType 仅用于单行输入（textarea 的 type 为只读的固定值）
		if (options.inputType) (component.inputEl as HTMLInputElement).type = options.inputType;
		if (options.inputClass) component.inputEl.addClass(options.inputClass);
		if (options.rows !== undefined) component.inputEl.setAttr('rows', options.rows);
		component.setPlaceholder(options.placeholder ?? '').setValue(options.value);
		component.onChange(async (value) => {
			const problem = options.validate?.(value) ?? null;
			component.inputEl.toggleClass('aisum-input-invalid', problem !== null);
			if (problem) {
				feedback ??= attachValidationError(setting);
				feedback.show(problem);
				return;
			}
			feedback?.clear();
			await options.onValid(value);
		});
	};
	if (options.multiline) setting.addTextArea(populate);
	else setting.addText(populate);
	return setting;
}
