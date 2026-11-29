import { renderTemplate } from '../utils/text';
import type { Locale } from './locale';
import { LOCALES } from './registry';
import type { Messages } from './zh';

export type { Locale };

let locale: Locale = 'zh';

export function setLocale(next: Locale): void {
	locale = next;
}

export function getLocale(): Locale {
	return locale;
}

/** 按当前界面语言取文案；支持 {{name}} 占位符替换，未提供的占位符保持原样 */
export function t(key: keyof Messages, params?: Record<string, string | number>): string {
	return renderTemplate(LOCALES[locale][key], params ?? {});
}
