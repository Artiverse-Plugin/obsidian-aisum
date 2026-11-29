import { describe, expect, it } from 'vitest';
import {
	escapeYaml,
	formatDate,
	formatDateTime,
	formatDuration,
	formatSubtitleTimestamp,
	normalizeOutputDir,
	renderTemplate,
	sanitizeFileName,
	timestampSuffix,
	truncate,
} from './text';

describe('sanitizeFileName', () => {
	it('替换文件系统非法字符', () => {
		expect(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j');
	});
	it('过滤控制字符（含制表符）', () => {
		expect(sanitizeFileName('a\u0000b\u0007c')).toBe('abc');
		expect(sanitizeFileName('a\tb')).toBe('ab');
	});
	it('压缩连续空白', () => {
		expect(sanitizeFileName('a   b   c')).toBe('a b c');
	});
	it('去除首尾点号与空白（Windows 约束）', () => {
		expect(sanitizeFileName('..name..')).toBe('name');
	});
	it('按长度截断并再次修剪尾部点号', () => {
		expect(sanitizeFileName('x'.repeat(20) + '..', 10)).toBe('x'.repeat(10));
	});
	it('空结果回退为 untitled', () => {
		expect(sanitizeFileName('///')).toBe('untitled');
	});
});

describe('escapeYaml', () => {
	it('转义反斜杠与双引号', () => {
		expect(escapeYaml('a\\b"c')).toBe('a\\\\b\\"c');
	});
	it('换行替换为空格并去除首尾空白', () => {
		expect(escapeYaml('a\nb')).toBe('a b');
	});
});

describe('renderTemplate', () => {
	it('替换已知占位符', () => {
		expect(renderTemplate('Hi {{name}}!', { name: 'A' })).toBe('Hi A!');
	});
	it('未知占位符保持原样', () => {
		expect(renderTemplate('Hi {{x}}', {})).toBe('Hi {{x}}');
	});
});

describe('formatDuration', () => {
	it('秒/分/时', () => {
		expect(formatDuration(0)).toBe('00:00');
		expect(formatDuration(59)).toBe('00:59');
		expect(formatDuration(60)).toBe('01:00');
		expect(formatDuration(3661)).toBe('1:01:01');
	});
});

describe('formatSubtitleTimestamp', () => {
	it('mm:ss（超过 1 小时保持分钟累计以维持可排序性）', () => {
		expect(formatSubtitleTimestamp(75)).toBe('01:15');
		expect(formatSubtitleTimestamp(3600)).toBe('60:00');
	});
});

describe('normalizeOutputDir', () => {
	it('去除首尾斜杠与空白，反斜杠转正斜杠', () => {
		expect(normalizeOutputDir(' /AI总结\\ ')).toBe('AI总结');
		expect(normalizeOutputDir('a\\b')).toBe('a/b');
	});
	it('空白目录表示 vault 根目录', () => {
		expect(normalizeOutputDir('  ')).toBe('');
	});
});

describe('formatDate / formatDateTime / timestampSuffix', () => {
	it('按本地时间格式化', () => {
		expect(formatDate(new Date(2024, 0, 15))).toBe('2024-01-15');
		expect(formatDateTime(new Date(2024, 0, 15, 9, 5, 3))).toBe('2024-01-15 09:05:03');
		expect(timestampSuffix(new Date(2024, 0, 15, 9, 5, 3))).toBe('20240115-090503');
	});
});

describe('truncate', () => {
	it('短文本原样，长文本截断加省略号', () => {
		expect(truncate('abc', 5)).toBe('abc');
		expect(truncate('abcdef', 5)).toBe('abcde…');
	});
});
