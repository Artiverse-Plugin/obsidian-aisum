import { describe, expect, it } from 'vitest';
import { buildMarkdown, matchExistingSummaryNames, resolveSummaryTags } from './markdown';
import { DEFAULT_SETTINGS } from '../types';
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
			created: '2025-01-01 00:00:00',
			extraTags: ['我的标签', 'ai-summary'],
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
