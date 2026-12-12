import { describe, expect, it } from 'vitest';
import {
	composeSummaryMarkdown,
	escapeYaml,
	formatDate,
	formatDateTime,
	formatDuration,
	formatError,
	formatShortDateTime,
	formatSubtitleTimestamp,
	linkifyTimestamps,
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

describe('linkifyTimestamps', () => {
	const url = 'https://www.bilibili.com/video/BV1abcDEFghi/';
	it('列表行首的 mm:ss 转为跳转链接', () => {
		expect(linkifyTimestamps('- 01:20 要点一', url, 600)).toBe(
			'- [01:20](https://www.bilibili.com/video/BV1abcDEFghi/?t=80) 要点一',
		);
	});
	it('标题行的 h:mm:ss 正确换算秒数', () => {
		expect(linkifyTimestamps('## 1:02:03 章节', url, 4000)).toBe(
			'## [1:02:03](https://www.bilibili.com/video/BV1abcDEFghi/?t=3723) 章节',
		);
	});
	it('行中时间戳与超出时长的时间戳不转换', () => {
		expect(linkifyTimestamps('按比例 1:20 混合', url, 600)).toBe('按比例 1:20 混合');
		expect(linkifyTimestamps('- 99:00 超出时长', url, 600)).toBe('- 99:00 超出时长');
	});
	it('durationSeconds 非正数时不做时长过滤', () => {
		expect(linkifyTimestamps('- 10:00 x', url, 0)).toBe(
			'- [10:00](https://www.bilibili.com/video/BV1abcDEFghi/?t=600) x',
		);
	});
	it('三位分钟（>99:59 长视频）同样转换', () => {
		expect(linkifyTimestamps('- 100:30 章节要点', url, 7000)).toBe(
			'- [100:30](https://www.bilibili.com/video/BV1abcDEFghi/?t=6030) 章节要点',
		);
		expect(linkifyTimestamps('- 100:30 超出时长', url, 6000)).toBe('- 100:30 超出时长');
	});
	it('四位分钟数不误匹配', () => {
		expect(linkifyTimestamps('- 1234:56 比例数值', url, 999999)).toBe('- 1234:56 比例数值');
	});
	it('已带其他前缀的行保持原样', () => {
		expect(linkifyTimestamps('引用：01:20 出现', url, 600)).toBe('引用：01:20 出现');
	});
	it('围栏代码块内的行不转换，围栏外照常转换', () => {
		const text = ['## 章节', '- 01:20 要点', '```text', '12:30 代码里的时间', '```', '- 02:00 之后'].join('\n');
		expect(linkifyTimestamps(text, url, 600)).toBe(
			[
				'## 章节',
				'- [01:20](https://www.bilibili.com/video/BV1abcDEFghi/?t=80) 要点',
				'```text',
				'12:30 代码里的时间',
				'```',
				'- [02:00](https://www.bilibili.com/video/BV1abcDEFghi/?t=120) 之后',
			].join('\n'),
		);
		// 波浪线围栏同理；更长的闭合围栏也能闭合
		expect(linkifyTimestamps('~~~\n03:00 代码\n~~~~\n- 03:00 外', url, 600)).toBe(
			['~~~', '03:00 代码', '~~~~', '- [03:00](https://www.bilibili.com/video/BV1abcDEFghi/?t=180) 外'].join('\n'),
		);
	});
	it('视频链接已带查询参数（分P链接）时以 & 连接跳转时间', () => {
		expect(linkifyTimestamps('- 01:20 要点', 'https://www.bilibili.com/video/BV1abcDEFghi/?p=2', 600)).toBe(
			'- [01:20](https://www.bilibili.com/video/BV1abcDEFghi/?p=2&t=80) 要点',
		);
	});
});

describe('formatShortDateTime', () => {
	it('按本地时间输出到分钟；无效日期返回空串', () => {
		expect(formatShortDateTime(new Date(2024, 0, 15, 9, 5, 3))).toBe('2024-01-15 09:05');
		expect(formatShortDateTime(new Date(Number.NaN))).toBe('');
	});
});

describe('formatError', () => {
	it('Error 实例：前缀 + 消息', () => {
		expect(formatError('errSavePrefix', new Error('磁盘写入失败'))).toBe('保存失败：磁盘写入失败');
	});
	it('字符串与未知值：统一转为可展示文本', () => {
		expect(formatError('errSavePrefix', '网络中断')).toBe('保存失败：网络中断');
		expect(formatError('errSavePrefix', { code: 500 })).toBe('保存失败：{"code":500}');
	});
});

describe('composeSummaryMarkdown', () => {
	it('正文未以标题开头时补一级标题', () => {
		expect(composeSummaryMarkdown('标题', '## 一句话摘要\n正文')).toBe('# 标题\n\n## 一句话摘要\n正文');
	});
	it('正文已以同名一级标题开头时不重复添加（容忍首部空行与标题两侧空白）', () => {
		expect(composeSummaryMarkdown('标题', '# 标题\n## 一句话摘要')).toBe('# 标题\n## 一句话摘要');
		expect(composeSummaryMarkdown('标题', '\n\n#  标题  \n正文')).toBe('#  标题  \n正文');
	});
	it('一级标题文字不同，或首个标题并非一级标题时照常补标题', () => {
		expect(composeSummaryMarkdown('标题', '# 另一个标题\n正文')).toBe('# 标题\n\n# 另一个标题\n正文');
		expect(composeSummaryMarkdown('标题', '## 标题\n正文')).toBe('# 标题\n\n## 标题\n正文');
	});
});
