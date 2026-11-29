import { renderTemplate } from '../utils/text';
import { en } from './en';
import type { Locale } from './locale';
import { zh } from './zh';

export type { Locale };

let locale: Locale = 'zh';

export function setLocale(next: Locale): void {
	locale = next;
}

export function getLocale(): Locale {
	return locale;
}

/** 按当前界面语言取文案；支持 {{name}} 占位符替换，未提供的占位符保持原样 */
export function t(key: keyof typeof zh, params?: Record<string, string | number>): string {
	const template = (locale === 'en' ? en : zh)[key];
	return renderTemplate(template, params ?? {});
}
