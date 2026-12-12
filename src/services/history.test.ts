import { describe, expect, it } from 'vitest';
import { getRecentSummaries } from './history';
import { buildMarkdown, buildTranscriptMarkdown } from './markdown';
import { createStubApp } from '../test/mocks/app';
import { DEFAULT_SETTINGS } from '../types';
import type { VideoMeta } from '../types';

const meta: VideoMeta = {
	bvid: 'BV1abcDEFghi',
	title: '标题',
	author: 'UP 主',
	publishDate: 1700000000,
	duration: 600,
	desc: '',
	cover: '',
	url: 'https://www.bilibili.com/video/BV1abcDEFghi/',
	source: 'bilibili',
};

/** 插件写出的一份总结笔记（指定 BV 号与标题） */
function note(bvid: string, title: string): string {
	return buildMarkdown({ ...meta, bvid, title }, '正文', DEFAULT_SETTINGS);
}

/** 0.3.0 及更早写出的伴生字幕文件（没有 transcript 标记） */
function legacyCompanion(): string {
	return buildTranscriptMarkdown(meta, '[00:00] 字幕正文').replace(/^transcript: true\n/m, '');
}

describe('getRecentSummaries', () => {
	it('按最后修改时间降序列出 bilibili 来源且带 BV 号的笔记', async () => {
		const app = createStubApp([
			{ path: 'a/第一篇.md', content: note('BV1aaaaaaaaa', '第一篇') },
			{ path: 'a/第二篇.md', content: note('BV1bbbbbbbbb', '第二篇') },
			{ path: 'a/第三篇.md', content: note('BV1ccccccccc', '第三篇') },
		]);
		// 最早创建的第一篇被再次修改：应排到最前
		const first = app.file('a/第一篇.md');
		if (!first) throw new Error('测试文件缺失');
		await app.vault.modify(first, note('BV1aaaaaaaaa', '第一篇（更新）'));

		const entries = await getRecentSummaries(app.app, 8);
		expect(entries.map((entry) => entry.path)).toEqual(['a/第一篇.md', 'a/第三篇.md', 'a/第二篇.md']);
		expect(entries[0]).toMatchObject({
			title: '第一篇（更新）',
			bvid: 'BV1aaaaaaaaa',
			path: 'a/第一篇.md',
			updated: first.stat.mtime,
		});
	});

	it('frontmatter 没有 title 时用文件名作标题', async () => {
		const app = createStubApp([
			{ path: 'a/无标题.md', content: '---\nsource: "bilibili"\nbvid: "BV1abcDEFghi"\n---\n正文' },
		]);
		await expect(getRecentSummaries(app.app, 8)).resolves.toMatchObject([{ title: '无标题' }]);
	});

	it('排除手动转写笔记、无 BV 号的笔记与伴生字幕文件（含没有标记的旧文件）', async () => {
		const manual = buildMarkdown({ ...meta, bvid: '', source: 'manual' }, '正文', DEFAULT_SETTINGS);
		const app = createStubApp([
			{ path: 'a/总结.md', content: note('BV1abcDEFghi', '总结') },
			{ path: 'a/手动.md', content: manual },
			{ path: 'a/BV1abcDEFghi-transcript.md', content: legacyCompanion() },
			{ path: 'a/BV1zzzzzzzzz-transcript.md', content: buildTranscriptMarkdown(meta, '字幕') },
			{ path: 'a/无BV.md', content: '---\nsource: "bilibili"\ntitle: "无 BV"\n---\n正文' },
		]);
		const entries = await getRecentSummaries(app.app, 8);
		expect(entries.map((entry) => entry.path)).toEqual(['a/总结.md']);
	});

	it('条目数上限生效，且至少返回 1 条', async () => {
		const app = createStubApp([
			{ path: 'a/1.md', content: note('BV1aaaaaaaaa', '一') },
			{ path: 'a/2.md', content: note('BV1bbbbbbbbb', '二') },
		]);
		expect(await getRecentSummaries(app.app, 1)).toHaveLength(1);
		expect(await getRecentSummaries(app.app, 0)).toHaveLength(1);
	});
});

describe('getRecentSummaries（token 用量）', () => {
	it('读取 frontmatter tokens_total 供面板汇总；缺省为 null', async () => {
		const usage = { promptTokens: 100, completionTokens: 50, totalTokens: 150 };
		const app = createStubApp([
			{ path: 'a/带用量.md', content: buildMarkdown({ ...meta, bvid: 'BV1aaaaaaaaa' }, '正文', DEFAULT_SETTINGS, [], { usage }) },
			{ path: 'a/无用量.md', content: note('BV1bbbbbbbbb', '无用量') },
		]);
		const entries = await getRecentSummaries(app.app, 10);
		const withUsage = entries.find((entry) => entry.path === 'a/带用量.md');
		expect(withUsage?.tokensTotal).toBe(150);
		expect(entries.find((entry) => entry.path === 'a/无用量.md')?.tokensTotal).toBeNull();
	});
});
