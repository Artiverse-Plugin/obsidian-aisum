import { en } from './en';
import type { Locale } from './locale';
import type { Messages } from './zh';
import { zh } from './zh';

/** 已注册语言：新增语言 = 新增词典文件 + 在此登记 + locale.ts 联合类型加一项 */
export const LOCALES: Record<Locale, Messages> = { zh, en };

/** 语言选项：label 使用语言原生名称（无需翻译键） */
export const LOCALE_OPTIONS: { value: Locale; label: string }[] = [
	{ value: 'zh', label: '中文' },
	{ value: 'en', label: 'English' },
];
