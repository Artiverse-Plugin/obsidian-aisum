import { TFile, type App } from 'obsidian';
import { isTranscriptCompanion } from './markdown';

/** vault 派生的历史条目（来自笔记 frontmatter，跨会话可用） */
export interface HistoryEntry {
	title: string;
	bvid: string;
	path: string;
	/** UP 主（frontmatter author；缺失为空串，供按作者分组） */
	author: string;
	/** 笔记最后修改时间（Unix 毫秒），供面板展示日期 */
	updated: number;
	/** 笔记 frontmatter tokens_total（服务商未返回用量时为 null），供面板汇总 */
	tokensTotal: number | null;
}

/**
 * 从 vault 派生最近总结历史：读取 frontmatter `source: "bilibili"` 且含 `bvid` 的笔记，
 * 按文件修改时间降序。全部命中 metadataCache 索引，无磁盘读取。
 * 伴生字幕文件与总结笔记带相同的 source 与 bvid，不计入历史。
 */
export async function getRecentSummaries(app: App, limit: number): Promise<HistoryEntry[]> {
	const entries: HistoryEntry[] = [];
	for (const file of app.vault.getMarkdownFiles()) {
		if (!(file instanceof TFile)) continue;
		const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!frontmatter || frontmatter.source !== 'bilibili') continue;
		const bvid = typeof frontmatter.bvid === 'string' ? frontmatter.bvid : '';
		if (!bvid) continue;
		if (isTranscriptCompanion(file, frontmatter)) continue;
		const title =
			typeof frontmatter.title === 'string' && frontmatter.title.trim()
				? frontmatter.title.trim()
				: file.basename;
		// tokens_total 为 Dataview 可聚合的数值字段；服务商未返回用量时缺省
		const tokensTotal = typeof frontmatter.tokens_total === 'number' ? frontmatter.tokens_total : null;
		// author 用于按 UP 主分组；缺失为空串（旧笔记可能没有该字段）
		const author = typeof frontmatter.author === 'string' ? frontmatter.author.trim() : '';
		entries.push({ title, bvid, path: file.path, author, updated: file.stat.mtime, tokensTotal });
	}
	entries.sort((a, b) => b.updated - a.updated);
	return entries.slice(0, Math.max(1, limit));
}
