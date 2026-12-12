import { describe, expect, it, vi } from 'vitest';
import {
	buildBaseName,
	buildMarkdown,
	buildTranscriptMarkdown,
	extractCustomFrontmatter,
	extractTranscriptAppendix,
	isTranscriptCompanion,
	matchExistingSummaryNames,
	mergeIntoExistingNote,
	resolveOutputDir,
	resolveSummaryTags,
	saveAnkiCsv,
	saveSummaryToFile,
	uniqueNotePath,
	SUMMARY_END_MARKER,
	SUMMARY_START_MARKER,
} from './markdown';
import type { ExistingSummaryChoice } from './markdown';
import { createStubApp } from '../test/mocks/app';
import { DEFAULT_FILE_NAME_TEMPLATE, DEFAULT_SETTINGS } from '../types';
import type { AiSummarySettings, SummaryResult, VideoMeta } from '../types';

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
	it('关闭 frontmatter 时直接输出正文（正文包在区域标记之间）', () => {
		const md = buildMarkdown(meta, '正文', { ...settings, writeFrontmatter: false });
		expect(md.startsWith(`${SUMMARY_START_MARKER}\n\n# 测试视频`)).toBe(true);
		expect(md.trimEnd().endsWith(SUMMARY_END_MARKER)).toBe(true);
		expect(md).not.toContain('\n---\n');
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
	it('生成带最小 frontmatter 与伴生文件标记的伴生字幕文件', () => {
		const md = buildTranscriptMarkdown(meta, '[00:00] 第一句\n');
		expect(md).toContain('title: "测试视频 - 字幕"');
		expect(md).toContain('bvid: "BV1abcDEFghi"');
		expect(md).toContain('transcript: true');
		expect(md).toContain('# 测试视频 - 字幕');
		expect(md).toContain('[00:00] 第一句');
	});
});

describe('saveSummaryToFile', () => {
	const notePath = 'AI总结/BV1abcDEFghi-测试视频.md';
	const companionPath = 'AI总结/BV1abcDEFghi-测试视频-transcript.md';

	function result(summary = '## 一句话摘要\n新正文'): SummaryResult {
		return {
			meta,
			subtitle: { text: '[00:00] 第一句', trackLan: 'zh-CN', trackDoc: '中文（中国）', lineCount: 1 },
			summary,
			notes: [],
			usage: null,
			chunkCount: 1,
		};
	}

	/** 插件写出的「旧总结」笔记：带指定的 created 时间与自定义标签 */
	function oldNote(extraTags: string[] = []): string {
		return buildMarkdown(meta, '旧正文', settings, [], {
			preserve: { created: '2025-01-01 00:00:00', extraTags },
		});
	}

	const neverAsk = vi.fn(async (): Promise<ExistingSummaryChoice> => {
		throw new Error('不应弹出询问');
	});

	it('首次保存：创建输出目录与笔记', async () => {
		const app = createStubApp();
		const outcome = await saveSummaryToFile(app.app, settings, result(), { resolveExistingSummary: neverAsk });
		expect(outcome).toEqual({ path: notePath, action: 'created' });
		expect(app.file(notePath)?.content).toContain('新正文');
		expect(neverAsk).not.toHaveBeenCalled();
	});

	it('「询问」：同视频已有总结时弹出询问，选择更新则覆盖最新一份并保留 created 与旧标签', async () => {
		const app = createStubApp([{ path: notePath, content: oldNote(['我的标签']) }]);
		const ask = vi.fn(async (): Promise<ExistingSummaryChoice> => 'update');
		const outcome = await saveSummaryToFile(
			app.app,
			{ ...settings, conflictStrategy: 'ask' },
			result(),
			{ resolveExistingSummary: ask },
		);
		expect(ask).toHaveBeenCalledWith(notePath, 1);
		expect(outcome).toEqual({ path: notePath, action: 'overwritten' });
		const content = app.file(notePath)?.content ?? '';
		expect(content).toContain('新正文');
		expect(content).not.toContain('旧正文');
		expect(content).toContain('created: "2025-01-01 00:00:00"');
		expect(content).toContain('#我的标签');
	});

	it('「询问」：取消返回 null，笔记保持原样', async () => {
		const app = createStubApp([{ path: notePath, content: oldNote() }]);
		const outcome = await saveSummaryToFile(
			app.app,
			{ ...settings, conflictStrategy: 'ask' },
			result(),
			{ resolveExistingSummary: async () => 'cancel' },
		);
		expect(outcome).toBeNull();
		expect(app.file(notePath)?.content).toContain('旧正文');
	});

	it('「覆盖」：不询问，直接更新最新一份', async () => {
		const app = createStubApp([{ path: notePath, content: oldNote() }]);
		const outcome = await saveSummaryToFile(
			app.app,
			{ ...settings, conflictStrategy: 'overwrite' },
			result(),
			{ resolveExistingSummary: neverAsk },
		);
		expect(neverAsk).not.toHaveBeenCalled();
		expect(outcome).toEqual({ path: notePath, action: 'overwritten' });
		expect(app.file(notePath)?.content).toContain('新正文');
	});

	it('「追加时间戳」：不询问，直接另存为带时间戳的新文件，旧笔记保持原样', async () => {
		const app = createStubApp([{ path: notePath, content: oldNote() }]);
		const outcome = await saveSummaryToFile(
			app.app,
			{ ...settings, conflictStrategy: 'timestamp' },
			result(),
			{ resolveExistingSummary: neverAsk },
		);
		expect(neverAsk).not.toHaveBeenCalled();
		expect(outcome?.action).toBe('created');
		expect(outcome?.path).toMatch(/^AI总结\/BV1abcDEFghi-测试视频-\d{8}-\d{6}(-\d+)?\.md$/);
		expect(app.file(outcome?.path ?? '')?.content).toContain('新正文');
		expect(app.file(notePath)?.content).toContain('旧正文');
	});

	it('文件名模板变更后，仍按 frontmatter bvid 找到旧笔记并更新', async () => {
		const legacyPath = 'AI总结/旧名字.md';
		const app = createStubApp([{ path: legacyPath, content: oldNote() }]);
		const outcome = await saveSummaryToFile(
			app.app,
			{ ...settings, conflictStrategy: 'overwrite' },
			result(),
			{ resolveExistingSummary: neverAsk },
		);
		expect(outcome).toEqual({ path: legacyPath, action: 'overwritten' });
	});

	it('伴生字幕文件不计入已有总结：更新落到总结笔记，而不是更新的 *-transcript.md', async () => {
		// 0.3.0 写出的伴生文件没有标记：frontmatter 同样带 bvid，且比总结笔记更新（保存顺序在后）
		const legacyApp = createStubApp([
			{ path: notePath, content: oldNote() },
			{ path: companionPath, content: legacyCompanionText() },
		]);
		const legacyOutcome = await saveSummaryToFile(
			legacyApp.app,
			{ ...settings, conflictStrategy: 'overwrite' },
			result(),
			{ resolveExistingSummary: neverAsk },
		);
		expect(legacyOutcome).toEqual({ path: notePath, action: 'overwritten' });
		expect(legacyApp.file(notePath)?.content).toContain('新正文');
		expect(legacyApp.file(companionPath)?.content).toContain('字幕正文');

		// 新版写出的伴生文件带 transcript 标记，同样排除：「询问」策略下报给弹窗的只有总结笔记
		const markedApp = createStubApp([
			{ path: notePath, content: oldNote() },
			{ path: companionPath, content: buildTranscriptMarkdown(meta, '[00:00] 字幕正文') },
		]);
		const ask = vi.fn(async (): Promise<ExistingSummaryChoice> => 'update');
		const markedOutcome = await saveSummaryToFile(
			markedApp.app,
			{ ...settings, conflictStrategy: 'ask' },
			result(),
			{ resolveExistingSummary: ask },
		);
		expect(ask).toHaveBeenCalledWith(notePath, 1);
		expect(markedOutcome).toEqual({ path: notePath, action: 'overwritten' });
		expect(markedApp.file(companionPath)?.content).toContain('字幕正文');
	});

	it('标题以 -transcript 结尾的总结笔记（带 ai_generated）不会被当成伴生文件', async () => {
		const titled: VideoMeta = { ...meta, title: 'Foo-transcript' };
		const path = 'AI总结/BV1abcDEFghi-Foo-transcript.md';
		const app = createStubApp([{ path, content: buildMarkdown(titled, '旧正文', settings) }]);
		const outcome = await saveSummaryToFile(
			app.app,
			{ ...settings, conflictStrategy: 'overwrite' },
			{ ...result(), meta: titled },
			{ resolveExistingSummary: neverAsk },
		);
		expect(outcome).toEqual({ path, action: 'overwritten' });
		expect(app.file(path)?.content).toContain('新正文');
	});

	it('输出目录路径被同名文件占用时报错', async () => {
		const app = createStubApp([{ path: 'AI总结', content: '占用' }]);
		await expect(
			saveSummaryToFile(app.app, settings, result(), { resolveExistingSummary: neverAsk }),
		).rejects.toThrow('被同名文件占用');
	});

	it('时间戳文件名在同一秒内冲突时追加序号', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 11, 5, 10, 20, 30));
		try {
			const stamp = 'BV1abcDEFghi-测试视频-20261205-102030';
			const app = createStubApp([
				{ path: notePath, content: oldNote() },
				{ path: `AI总结/${stamp}.md`, content: '已存在' },
			]);
			const outcome = await saveSummaryToFile(
				app.app,
				{ ...settings, conflictStrategy: 'timestamp' },
				result(),
				{ resolveExistingSummary: neverAsk },
			);
			expect(outcome?.path).toBe(`AI总结/${stamp}-2.md`);
		} finally {
			vi.useRealTimers();
		}
	});

	it('更新已有笔记：保留标记之外的手写批注与自定义 frontmatter 字段，只替换插件正文', async () => {
		// 0.3.x 及更早生成的笔记：没有正文区域标记，还带着用户后来加的自定义属性
		const legacyNote = oldNote()
			.replace(`${SUMMARY_START_MARKER}\n\n`, '')
			.replace(`\n\n${SUMMARY_END_MARKER}`, '')
			.replace('created: "2025-01-01 00:00:00"', 'created: "2025-01-01 00:00:00"\ncssclasses: legacy-card');
		const app = createStubApp([{ path: notePath, content: legacyNote }]);
		const overwrite = { ...settings, conflictStrategy: 'overwrite' as const };

		// 首次更新：无法区分手写内容，整篇覆盖；自定义属性保留，笔记从此带上标记
		await saveSummaryToFile(app.app, overwrite, result('## 一句话摘要\n第二次的正文'), { resolveExistingSummary: neverAsk });
		const first = app.file(notePath)?.content ?? '';
		expect(first).toContain('第二次的正文');
		expect(first).not.toContain('旧正文');
		expect(first).toContain('cssclasses: legacy-card');
		expect(first).toContain(SUMMARY_START_MARKER);

		// 用户在标记之外写下批注，并给 frontmatter 加自定义属性
		const annotated = `${first}\n## 我的想法\n\n这是我的批注\n`.replace(
			'created: "2025-01-01 00:00:00"',
			'created: "2025-01-01 00:00:00"\naliases:\n  - "我的别名"',
		);
		const file = app.file(notePath);
		if (!file) throw new Error('测试文件缺失');
		await app.vault.modify(file, annotated);

		// 再次更新：只替换插件正文，手写批注与自定义属性都在
		await saveSummaryToFile(app.app, overwrite, result('## 一句话摘要\n第三次的正文'), { resolveExistingSummary: neverAsk });
		const updated = app.file(notePath)?.content ?? '';
		expect(updated).toContain('第三次的正文');
		expect(updated).not.toContain('第二次的正文');
		expect(updated).toContain('## 我的想法\n\n这是我的批注');
		expect(updated).toContain('cssclasses: legacy-card');
		expect(updated).toContain('aliases:\n  - "我的别名"');
		expect(updated).toContain('created: "2025-01-01 00:00:00"');
		expect(updated.split(SUMMARY_START_MARKER)).toHaveLength(2);
	});
});

describe('isTranscriptCompanion', () => {
	it('带 transcript 标记的是伴生文件；无标记的旧文件按文件名后缀识别；总结笔记与无 frontmatter 的文件不是', () => {
		const app = createStubApp([
			{ path: 'a/X-transcript.md', content: buildTranscriptMarkdown(meta, '字幕') },
			{ path: 'a/Y-transcript.md', content: legacyCompanionText() },
			{ path: 'a/Z-transcript.md', content: buildMarkdown({ ...meta, title: 'Z-transcript' }, '正文', settings) },
			{ path: 'b/W-transcript.md', content: '# 没有 frontmatter' },
			{ path: 'c/V.md', content: buildTranscriptMarkdown(meta, '字幕') },
		]);
		const isCompanion = (path: string): boolean => {
			const file = app.file(path);
			if (!file) throw new Error(`测试文件缺失：${path}`);
			return isTranscriptCompanion(file, app.metadataCache.getFileCache(file)?.frontmatter);
		};
		expect(isCompanion('a/X-transcript.md')).toBe(true);
		expect(isCompanion('a/Y-transcript.md')).toBe(true);
		// 总结笔记带 ai_generated: true，即使标题恰好以 -transcript 结尾也不算
		expect(isCompanion('a/Z-transcript.md')).toBe(false);
		// 没有 frontmatter 的同名文件不算（伴生文件总是带 frontmatter）
		expect(isCompanion('b/W-transcript.md')).toBe(false);
		// 带标记的文件不看文件名
		expect(isCompanion('c/V.md')).toBe(true);
	});
});

/** 0.3.0 及更早写出的伴生字幕文件（没有 transcript 标记） */
function legacyCompanionText(): string {
	return buildTranscriptMarkdown(meta, '[00:00] 字幕正文').replace(/^transcript: true\n/m, '');
}

describe('extractCustomFrontmatter', () => {
	it('只保留插件不管理的顶层字段并保持原文；插件字段、空行与注释不保留', () => {
		const frontmatter = [
			'title: "视频"',
			'bvid: "BV1abcDEFghi"',
			'aliases:',
			'  - "别名一"',
			'  - 别名二',
			'# 一条注释',
			'cssclasses: note-card',
			'reviewed: 2026-01-05',
			'tags:',
			'  - "ai-summary"',
			'up: "[[某个人]]"',
		].join('\n');
		expect(extractCustomFrontmatter(frontmatter)).toBe(
			[
				'aliases:',
				'  - "别名一"',
				'  - 别名二',
				'cssclasses: note-card',
				'reviewed: 2026-01-05',
				'up: "[[某个人]]"',
			].join('\n'),
		);
		expect(extractCustomFrontmatter('title: "只有插件字段"')).toBe('');
	});
});

describe('mergeIntoExistingNote', () => {
	const generated = buildMarkdown(meta, '新正文', settings);

	it('旧笔记带正文区域标记：只替换标记之间的正文，标记之外的手写内容与自定义 frontmatter 字段保留', () => {
		const existing = [
			'---',
			'title: "旧标题"',
			'bvid: "BV1abcDEFghi"',
			'aliases:',
			'  - "我的别名"',
			'created: "2025-01-01 00:00:00"',
			'tags:',
			'  - "我的标签"',
			'---',
			'',
			'> [!note]- 我写在正文前面的笔记',
			'> 这段不是插件生成的',
			'',
			SUMMARY_START_MARKER,
			'',
			'# 旧正文',
			'',
			SUMMARY_END_MARKER,
			'',
			'## 我的想法',
			'这里是我手写的批注',
		].join('\n');
		const merged = mergeIntoExistingNote(existing, generated);
		// 标记之前、之后的手写内容原样保留
		expect(merged).toContain('> [!note]- 我写在正文前面的笔记\n> 这段不是插件生成的');
		expect(merged).toContain('## 我的想法\n这里是我手写的批注');
		// 正文区域换成了新生成的内容
		expect(merged).not.toContain('# 旧正文');
		expect(merged).toContain('新正文');
		// frontmatter：插件字段以新生成的为准，自定义字段原文保留
		expect(merged).toContain('title: "测试视频"');
		expect(merged).not.toContain('title: "旧标题"');
		expect(merged).toContain('aliases:\n  - "我的别名"');
		// 以换行结尾，且只有一对标记
		expect(merged.endsWith('\n')).toBe(true);
		expect(merged.split(SUMMARY_START_MARKER)).toHaveLength(2);
		expect(merged.split(SUMMARY_END_MARKER)).toHaveLength(2);
	});

	it('0.3.x 及更早的笔记没有标记：整篇覆盖，但自定义 frontmatter 字段并入，此后笔记带标记', () => {
		const legacy = ['---', 'title: "旧标题"', 'cssclasses: legacy-card', '---', '', '# 旧正文', '', '## 我手写的批注'].join(
			'\n',
		);
		const merged = mergeIntoExistingNote(legacy, generated);
		expect(merged).not.toContain('我手写的批注');
		expect(merged).not.toContain('# 旧正文');
		expect(merged).toContain(SUMMARY_START_MARKER);
		// 与直接生成的内容只差并入的自定义字段（接在 frontmatter 末尾）
		expect(merged).toBe(generated.replace('\n---\n', '\ncssclasses: legacy-card\n---\n'));
	});

	it('标记缺失或顺序颠倒时按整篇覆盖处理', () => {
		const reversed = `${SUMMARY_END_MARKER}\n\n# 旧正文\n\n${SUMMARY_START_MARKER}\n\n手写`;
		expect(mergeIntoExistingNote(reversed, generated)).toBe(generated);
		expect(mergeIntoExistingNote(`${SUMMARY_START_MARKER}\n\n# 旧正文`, generated)).toBe(generated);
	});
});

describe('saveAnkiCsv', () => {
	const csv = '#separator:Pipe\n#html:false\n正面|背面\n';
	it('提供笔记路径时 CSV 跟随笔记的目录与文件名', async () => {
		const app = createStubApp([{ path: '归档/2026/自定义名字.md', content: '# 笔记' }]);
		const path = await saveAnkiCsv(
			app.app,
			{ ...settings, outputDir: 'AI总结' },
			meta,
			csv,
			'归档/2026/自定义名字.md',
		);
		expect(path).toBe('归档/2026/自定义名字-anki.csv');
		expect(app.file(path)?.content).toBe(csv);
	});
	it('未提供笔记路径时按输出目录与文件名模板推导，并创建目录', async () => {
		const app = createStubApp();
		const path = await saveAnkiCsv(app.app, settings, meta, csv);
		expect(path).toBe('AI总结/BV1abcDEFghi-测试视频-anki.csv');
		expect(app.file(path)?.content).toBe(csv);
	});
	it('同名文件直接覆盖（CSV 为可衍生成的数据）', async () => {
		const app = createStubApp([{ path: 'X-anki.csv', content: '旧内容' }]);
		const path = await saveAnkiCsv(app.app, settings, meta, csv, 'X.md');
		expect(path).toBe('X-anki.csv');
		expect(app.file(path)?.content).toBe(csv);
	});
	it('非 .md 扩展名的笔记（.markdown）：按实际扩展名剥离，CSV 仍落在同目录同名主体', async () => {
		const app = createStubApp([{ path: '归档/2026/名字.markdown', content: '# 笔记' }]);
		const path = await saveAnkiCsv(
			app.app,
			{ ...settings, outputDir: 'AI总结' },
			meta,
			csv,
			'归档/2026/名字.markdown',
		);
		expect(path).toBe('归档/2026/名字-anki.csv');
		expect(app.file(path)?.content).toBe(csv);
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
	it('相等后缀键时比较器返回 0（保持稳定顺序，不依赖引擎排序实现）', () => {
		const suffix = `${base}-20250101-090000.md`;
		const names = [`${base}.md`, suffix, suffix, `${base}-20250102-100000.md`];
		expect(matchExistingSummaryNames(names, base)).toEqual([
			`${base}-20250102-100000.md`,
			suffix,
			suffix,
			`${base}.md`,
		]);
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
		expect(md.startsWith(`${SUMMARY_START_MARKER}\n\n# 测试视频\n\n## 一句话摘要`)).toBe(true);
		expect(md.match(/# 测试视频/g)).toHaveLength(1);
	});
	it('关闭「笔记写入生成说明」后说明不进入笔记，正文不受影响', () => {
		const md = buildMarkdown(meta, '正文', { ...settings, writeGenerationNotes: false }, ['字幕较长', '用量说明']);
		expect(md).not.toContain('> 注意：');
		expect(md).toContain('正文');
	});
});

describe('uniqueNotePath', () => {
	it('目标名空闲时直接使用；覆盖策略下占用同名也保留 existing', async () => {
		const app = createStubApp();
		const free = await uniqueNotePath(app.app, 'AI总结', '新笔记');
		expect(free).toEqual({ path: 'AI总结/新笔记.md', existing: null });
		const occupied = createStubApp([{ path: 'AI总结/新笔记.md', content: '旧' }]);
		const overwrite = await uniqueNotePath(occupied.app, 'AI总结', '新笔记', { overwrite: true });
		expect(overwrite.existing).not.toBeNull();
		expect(overwrite.path).toBe('AI总结/新笔记.md');
	});

	it('占用时追加时间戳；同一秒仍冲突时追加序号，绝不静默覆盖', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));
		try {
			const app = createStubApp([
				{ path: 'AI总结/新笔记.md', content: 'A' },
				{ path: 'AI总结/新笔记-20260101-000000.md', content: 'B' },
				{ path: 'AI总结/新笔记-20260101-000000-2.md', content: 'C' },
			]);
			const outcome = await uniqueNotePath(app.app, 'AI总结', '新笔记');
			expect(outcome.existing).toBeNull();
			expect(outcome.path).toBe('AI总结/新笔记-20260101-000000-3.md');
		} finally {
			vi.useRealTimers();
		}
	});

	it('明确「另存为新」时固定使用全新时间戳名', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));
		try {
			const app = createStubApp([{ path: 'AI总结/新笔记.md', content: 'A' }]);
			const outcome = await uniqueNotePath(app.app, 'AI总结', '新笔记', { forceTimestamp: true });
			expect(outcome.existing).toBeNull();
			expect(outcome.path).toBe('AI总结/新笔记-20260101-000000.md');
		} finally {
			vi.useRealTimers();
		}
	});

	it('序号上限内仍冲突时报错，不覆盖', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));
		try {
			const paths = ['AI总结/新笔记.md', 'AI总结/新笔记-20260101-000000.md'];
			for (let seq = 2; seq < 100; seq++) paths.push(`AI总结/新笔记-20260101-000000-${seq}.md`);
			const app = createStubApp(paths.map((path) => ({ path, content: '占位' })));
			await expect(uniqueNotePath(app.app, 'AI总结', '新笔记')).rejects.toThrow();
		} finally {
			vi.useRealTimers();
		}
	});
});
