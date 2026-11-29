import { TFile, type App } from 'obsidian';

/** vault 派生的历史条目（来自笔记 frontmatter，跨会话可用） */
export interface HistoryEntry {
	title: string;
	bvid: string;
	path: string;
}

/**
 * 从 vault 派生最近总结历史：读取 frontmatter `source: "bilibili"` 且含 `bvid` 的笔记，
 * 按文件修改时间降序。全部命中 metadataCache 索引，无磁盘读取。
 */
export async function getRecentSummaries(app: App, limit: number): Promise<HistoryEntry[]> {
	const entries: (HistoryEntry & { mtime: number })[] = [];
	for (const file of app.vault.getMarkdownFiles()) {
		if (!(file instanceof TFile)) continue;
		const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!frontmatter || frontmatter.source !== 'bilibili') continue;
		const bvid = typeof frontmatter.bvid === 'string' ? frontmatter.bvid : '';
		if (!bvid) continue;
		const title =
			typeof frontmatter.title === 'string' && frontmatter.title.trim()
				? frontmatter.title.trim()
				: file.basename;
		entries.push({ title, bvid, path: file.path, mtime: file.stat.mtime });
	}
	entries.sort((a, b) => b.mtime - a.mtime);
	return entries.slice(0, Math.max(1, limit)).map(({ title, bvid, path }) => ({ title, bvid, path }));
}
