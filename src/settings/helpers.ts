import { Setting } from 'obsidian';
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
	validate?: (value: string) => string | null;
	onValid: (value: string) => Promise<void>;
}

/** 填充一个已创建的 Setting（声明式 render 回调与命令式 display 共用同一构建逻辑） */
export function populateValidatedSetting(setting: Setting, options: ValidatedSettingOptions): Setting {
	let feedback: ValidationFeedback | null = null;
	setting.setName(options.name).setDesc(options.desc);
	setting.addText((text) => {
		if (options.inputType) text.inputEl.type = options.inputType;
		text.setPlaceholder(options.placeholder ?? '').setValue(options.value);
		text.onChange(async (value) => {
			const problem = options.validate?.(value) ?? null;
			text.inputEl.toggleClass('aisum-input-invalid', problem !== null);
			if (problem) {
				feedback ??= attachValidationError(setting);
				feedback.show(problem);
				return;
			}
			feedback?.clear();
			await options.onValid(value);
		});
	});
	return setting;
}

/** 构建带校验的设置项：输入不合法时高亮输入框并内联提示，且不触发保存 */
export function addValidatedSetting(parent: HTMLElement, options: ValidatedSettingOptions): Setting {
	return populateValidatedSetting(new Setting(parent), options);
}
