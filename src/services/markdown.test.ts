import { describe, expect, it } from 'vitest';
import {
	buildBaseName,
	buildMarkdown,
	buildTranscriptMarkdown,
	extractTranscriptAppendix,
	matchExistingSummaryNames,
	resolveOutputDir,
	resolveSummaryTags,
} from './markdown';
import { DEFAULT_FILE_NAME_TEMPLATE, DEFAULT_SETTINGS } from '../types';
import type { AiSummarySettings, VideoMeta } from '../types';

const meta: VideoMeta = {
	bvid: 'BV1abcDEFghi',
	title: '测试视频',
	author: 'UP 主',
	publishDate: 1700000000,
	duration: 3661,
	desc: 'd',
	cover: 'https://img.example.com/a.jpg',
	url: 'https://www.bilibili.com/video/BV1abcDEFghi/',
	source: 'bilibili',
};

const settings: AiSummarySettings = { ...DEFAULT_SETTINGS };

describe('buildMarkdown', () => {
	it('frontmatter 含元数据与 Dataview 友好的数值/日期字段', () => {
		const md = buildMarkdown(meta, '总结正文', settings);
		expect(md).toContain('title: "测试视频"');
		expect(md).toContain('bvid: "BV1abcDEFghi"');
		expect(md).toContain('publish_date: "');
		expect(md).toMatch(/pubdate: \d{4}-\d{2}-\d{2}/);
		expect(md).toContain('duration_seconds: 3661');
		expect(md).toContain('duration: "1:01:01"');
		expect(md).toContain('cover: "https://img.example.com/a.jpg"');
		expect(md).toContain('# 测试视频');
		expect(md).toContain('总结正文');
		for (const tag of resolveSummaryTags(settings)) {
			expect(md).toContain(`#${tag}`);
		}
	});
	it('自定义标签设置生效（逗号分隔并去空白）', () => {
		const md = buildMarkdown(meta, '正文', { ...settings, noteTags: 'a, b , c' });
		expect(md).toContain('#a #b #c');
	});
	it('更新保留场景：created 覆盖、旧标签并入去重', () => {
		const md = buildMarkdown(meta, '正文', settings, [], {
			preserve: {
				created: '2025-01-01 00:00:00',
				extraTags: ['我的标签', 'ai-summary'],
			},
		});
		expect(md).toContain('created: "2025-01-01 00:00:00"');
		expect(md).toContain('#我的标签');
		expect(md).toContain('#ai-summary');
		expect(md.match(/#ai-summary/g)).toHaveLength(1);
	});
	it('关闭 frontmatter 时直接输出正文', () => {
		const md = buildMarkdown(meta, '正文', { ...settings, writeFrontmatter: false });
		expect(md.startsWith('# 测试视频')).toBe(true);
		expect(md).not.toContain('---');
	});
	it('限制说明以引用块写入正文', () => {
		const md = buildMarkdown(meta, '正文', settings, ['字幕较长']);
		expect(md).toContain('> 注意：字幕较长');
	});
	it('开启嵌入封面时在标题下方插入封面图', () => {
		const md = buildMarkdown(meta, '正文', { ...settings, embedCover: true, writeFrontmatter: false });
		expect(md).toContain('![封面](https://img.example.com/a.jpg)');
	});
	it('封面为空时不嵌入', () => {
		const md = buildMarkdown({ ...meta, cover: '' }, '正文', {
			...settings,
			embedCover: true,
			writeFrontmatter: false,
		});
		expect(md).not.toContain('![');
	});
});

describe('buildMarkdown 字幕附录', () => {
	const transcript = '[00:00] 第一句\n[00:05] 第二句';
	it('附录模式：折叠引用标注内嵌字幕全文，且位于标签区之前', () => {
		const md = buildMarkdown(meta, '正文', { ...settings, transcriptSaveMode: 'appendix' }, [], { transcript });
		expect(md).toContain('## 原始字幕');
		expect(md).toContain('> [!quote]- 字幕全文（共 2 行，点击展开）');
		expect(md).toContain('> [00:05] 第二句');
		expect(md.indexOf('原始字幕')).toBeLessThan(md.indexOf('## 标签'));
	});
	it('关闭模式与未传字幕时不含附录', () => {
		const mdOff = buildMarkdown(meta, '正文', { ...settings, transcriptSaveMode: 'off' }, [], { transcript });
		expect(mdOff).not.toContain('原始字幕');
		const mdNone = buildMarkdown(meta, '正文', { ...settings, transcriptSaveMode: 'appendix' });
		expect(mdNone).not.toContain('原始字幕');
	});
	it('字幕含 ``` 行时使用更长的围栏避免破坏结构', () => {
		const md = buildMarkdown(
			meta,
			'正文',
			{ ...settings, transcriptSaveMode: 'appendix' },
			[],
			{ transcript: '[00:00] 前\n```\n[00:05] 后' },
		);
		expect(md).toContain('> ````');
	});
});

describe('resolveOutputDir', () => {
	const now = new Date(2026, 10, 29); // 2026-11-29 本地时间
	it('解析日期变量并保留普通路径', () => {
		expect(resolveOutputDir('AI总结/{{year}}/{{month}}', now)).toBe('AI总结/2026/11');
		expect(resolveOutputDir('{{date}}/笔记', now)).toBe('2026-11-29/笔记');
		expect(resolveOutputDir('AI总结', now)).toBe('AI总结');
	});
	it('未知占位符原样保留，首尾斜杠规范化', () => {
		expect(resolveOutputDir('/{{title}}/{{month}}/', now)).toBe('{{title}}/11');
	});
});

describe('buildMarkdown tokens_total', () => {
	it('有用量时 frontmatter 写入 tokens_total 数值字段', () => {
		const md = buildMarkdown(
			meta,
			'正文',
			settings,
			[],
			{ usage: { promptTokens: 100, completionTokens: 23, totalTokens: 123 } },
		);
		expect(md).toContain('tokens_total: 123');
	});
	it('无用量时不写入该字段', () => {
		const mdNone = buildMarkdown(meta, '正文', settings);
		expect(mdNone).not.toContain('tokens_total');
		const mdZero = buildMarkdown(
			meta,
			'正文',
			settings,
			[],
			{ usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } },
		);
		expect(mdZero).not.toContain('tokens_total');
	});
});

describe('extractTranscriptAppendix', () => {
	it('与 buildMarkdown 附录格式往返一致', () => {
		const md = buildMarkdown(
			meta,
			'正文',
			{ ...settings, transcriptSaveMode: 'appendix' },
			[],
			{ transcript: '[00:00] 第一句\n[00:05] 第二句' },
		);
		expect(extractTranscriptAppendix(md)).toBe('[00:00] 第一句\n[00:05] 第二句');
	});
	it('字幕含 ``` 行时构建器使用更长围栏，提取仍正确', () => {
		const md = buildMarkdown(
			meta,
			'正文',
			{ ...settings, transcriptSaveMode: 'appendix' },
			[],
			{ transcript: '[00:00] 前\n```\n[00:05] 后' },
		);
		expect(extractTranscriptAppendix(md)).toBe('[00:00] 前\n```\n[00:05] 后');
	});
	it('用户正文中自有的 quote 标注不干扰：优先取最后的附录', () => {
		const md = [
			'> [!quote]- 用户自己的引用',
			'> 该行没有围栏结构',
			'',
			buildTranscriptAppendixText(),
		].join('\n');
		expect(extractTranscriptAppendix(md)).toBe('[00:00] 附录字幕');
	});

	it('无附录、无围栏或空附录返回 null', () => {
		expect(extractTranscriptAppendix('# 普通笔记\n\n正文')).toBeNull();
		expect(extractTranscriptAppendix('> [!quote]- 只有标注行')).toBeNull();
	});
});

function buildTranscriptAppendixText(): string {
	return buildMarkdown(
		meta,
		'正文',
		{ ...settings, transcriptSaveMode: 'appendix' },
		[],
		{ transcript: '[00:00] 附录字幕' },
	);
}

describe('buildTranscriptMarkdown', () => {
	it('生成带最小 frontmatter 的伴生字幕文件', () => {
		const md = buildTranscriptMarkdown(meta, '[00:00] 第一句\n');
		expect(md).toContain('title: "测试视频 - 字幕"');
		expect(md).toContain('bvid: "BV1abcDEFghi"');
		expect(md).toContain('# 测试视频 - 字幕');
		expect(md).toContain('[00:00] 第一句');
	});
});

describe('matchExistingSummaryNames', () => {
	const base = 'BV1abcDEFghi-标题';
	it('匹配精确名与时间戳变体，最新在前、base.md 视为最旧', () => {
		const names = [
			`${base}-20250101-090000.md`,
			`${base}.md`,
			`${base}-20250102-100000-2.md`,
			'other.md',
			`${base}-notes.md`,
			`${base}-20250101.txt`,
		];
		expect(matchExistingSummaryNames(names, base)).toEqual([
			`${base}-20250102-100000-2.md`,
			`${base}-20250101-090000.md`,
			`${base}.md`,
		]);
	});
	it('无匹配返回空数组', () => {
		expect(matchExistingSummaryNames(['x.md', `${base}-随机.md`], base)).toEqual([]);
	});
});

describe('buildBaseName（文件名模板）', () => {
	const now = new Date(2026, 11, 5, 10, 20, 30); // 2026-12-05 本地时间
	it('默认模板与历史命名 {bvid}-{title} 完全一致', () => {
		expect(DEFAULT_FILE_NAME_TEMPLATE).toBe('{{bvid}}-{{title}}');
		expect(buildBaseName(meta)).toBe('BV1abcDEFghi-测试视频');
		expect(buildBaseName(meta, DEFAULT_FILE_NAME_TEMPLATE, now)).toBe('BV1abcDEFghi-测试视频');
	});
	it('自定义模板渲染各占位符：保存日期取保存时刻，pubdate 为视频发布日期', () => {
		expect(buildBaseName(meta, '{{date}} {{author}} - {{title}}', now)).toBe('2026-12-05 UP 主 - 测试视频');
		expect(buildBaseName(meta, '{{year}}-{{month}}-{{bvid}}', now)).toBe('2026-12-BV1abcDEFghi');
		expect(buildBaseName(meta, '{{bvid}}-{{pubdate}}', now)).toMatch(/^BV1abcDEFghi-\d{4}-\d{2}-\d{2}$/);
		// 无发布日期时 pubdate 为空，不留下占位符
		expect(buildBaseName({ ...meta, publishDate: 0 }, '{{bvid}}-{{pubdate}}', now)).toBe('BV1abcDEFghi-');
	});
	it('模板中的路径分隔符被替换：文件名模板不能借 / \\ 创建子目录', () => {
		expect(buildBaseName(meta, '{{year}}/{{month}}', now)).toBe('2026 12');
		expect(buildBaseName(meta, String.raw`{{bvid}}\{{title}}`, now)).toBe('BV1abcDEFghi 测试视频');
	});
	it('变量中的非法字符被清理，且不允许路径穿越', () => {
		expect(buildBaseName({ ...meta, title: 'a/b\\c:d*e?f"g<h>i|j' }, '{{title}}')).toBe('a b c d e f g h i j');
		expect(buildBaseName({ ...meta, title: '../../etc/passwd' }, '{{title}}')).toBe('etc passwd');
	});
	it('模板留空或渲染后无有效字符时回退默认模板', () => {
		expect(buildBaseName(meta, '', now)).toBe('BV1abcDEFghi-测试视频');
		expect(buildBaseName(meta, '   ', now)).toBe('BV1abcDEFghi-测试视频');
		expect(buildBaseName(meta, '???', now)).toBe('BV1abcDEFghi-测试视频');
	});
	it('手动转写没有 BV 号：忽略模板，固定用标题命名', () => {
		const manual: VideoMeta = { ...meta, bvid: '' };
		expect(buildBaseName(manual, '{{date}} {{bvid}}', now)).toBe('测试视频');
	});
	it('标题在文件名中截断到 60 字符，整体不超过 120', () => {
		const long = { ...meta, title: '标题'.repeat(80) };
		expect(buildBaseName(long)).toBe(`BV1abcDEFghi-${'标题'.repeat(30)}`);
	});
});

describe('buildMarkdown 标题与生成说明', () => {
	it('总结正文已以同名一级标题开头时不重复输出标题', () => {
		const md = buildMarkdown(meta, '# 测试视频\n\n## 一句话摘要', { ...settings, writeFrontmatter: false });
		expect(md.startsWith('# 测试视频\n\n## 一句话摘要')).toBe(true);
		expect(md.match(/# 测试视频/g)).toHaveLength(1);
	});
	it('关闭「笔记写入生成说明」后说明不进入笔记，正文不受影响', () => {
		const md = buildMarkdown(meta, '正文', { ...settings, writeGenerationNotes: false }, ['字幕较长', '用量说明']);
		expect(md).not.toContain('> 注意：');
		expect(md).toContain('正文');
	});
});
