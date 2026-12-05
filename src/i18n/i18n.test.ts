/**
 * 文案词典一致性检查（各语言键集 / 占位符 / 未引用的键）。
 * 通过 Node 内置模块读取源码文件，只在 vitest（Node 环境）下运行，不进入插件产物；
 * 因此该文件登记在 ESLint 忽略清单中（同 src/test/setup.ts）。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOCALES } from './registry';
import type { Messages } from './zh';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 读取 src 下（词典目录之外）的全部非测试 TypeScript 源码，用于检查文案键是否被引用 */
function readSourceFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) {
			if (path === srcRoot || entry !== 'i18n') readSourceFiles(path, out);
		} else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
			out.push(readFileSync(path, 'utf8'));
		}
	}
	return out;
}

/** 文案中的 {{name}} 占位符集合（排序去重） */
function placeholders(message: string): string[] {
	return [...new Set([...message.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1] ?? ''))].sort();
}

describe('文案词典', () => {
	const keys = Object.keys(LOCALES.zh) as (keyof Messages)[];
	const locales = Object.entries(LOCALES);

	it('各语言的键集一致', () => {
		for (const [locale, messages] of locales) {
			expect(Object.keys(messages).sort(), locale).toEqual([...keys].sort());
		}
	});

	it('同一文案键在各语言中的占位符一致（避免某种语言漏掉插值）', () => {
		for (const key of keys) {
			const expected = placeholders(LOCALES.zh[key]);
			for (const [locale, messages] of locales) {
				expect(placeholders(messages[key]), `${locale}:${key}`).toEqual(expected);
			}
		}
	});

	it('每个文案键都被词典以外的源码引用（删除功能时同步清理文案）', () => {
		const source = readSourceFiles(srcRoot).join('\n');
		const unused = keys.filter((key) => !new RegExp(`(^|[^A-Za-z0-9_])${key}(?![A-Za-z0-9_])`).test(source));
		expect(unused).toEqual([]);
	});
});
