import { normalizePath, TFile, TFolder, type App } from 'obsidian';
import type { AiSummarySettings, SummaryResult, VideoMeta } from '../types';
import {
	escapeYaml,
	formatDateTime,
	formatDuration,
	formatUnixDate,
	normalizeOutputDir,
	sanitizeFileName,
	timestampSuffix,
} from '../utils/text';

export type ConflictChoice = 'overwrite' | 'timestamp' | 'cancel';

export interface SaveOptions {
	/** 冲突策略为“询问”时，由调用方提供询问交互（参数为目标文件路径）；未提供时回退为追加时间戳 */
	resolveConflict?: (targetPath: string) => Promise<ConflictChoice>;
}

export interface SaveOutcome {
	path: string;
	action: 'created' | 'overwritten';
}

export const SUMMARY_TAGS = ['ai-summary', 'bilibili', '视频笔记'];

/** 生成安全的文件名主体：{bvid}-{sanitized_title} */
function buildBaseName(meta: VideoMeta): string {
	const title = sanitizeFileName(meta.title, 60);
	return sanitizeFileName(`${meta.bvid}-${title}`, 120);
}

function withTimestampSuffix(base: string, d: Date): string {
	return `${base}-${timestampSuffix(d)}`;
}

function filePathFor(dir: string, base: string): string {
	const normalizedDir = normalizePath(dir);
	return dir ? `${normalizedDir}/${base}.md` : `${base}.md`;
}

/** 逐段创建输出目录（Vault API，不使用 Node fs） */
async function ensureFolder(app: App, dir: string): Promise<void> {
	if (!dir) return;
	const segments = dir.split('/').filter((segment) => segment.length > 0);
	let current = '';
	for (const segment of segments) {
		current = current ? `${current}/${segment}` : segment;
		const normalized = normalizePath(current);
		const existing = app.vault.getAbstractFileByPath(normalized);
		if (existing instanceof TFolder) continue;
		if (existing) {
			throw new Error(`输出目录路径被同名文件占用：${normalized}`);
		}
		try {
			await app.vault.createFolder(normalized);
		} catch (error) {
			// 竞态或已存在：再确认一次，若目录仍不存在则抛出原始错误
			if (!(app.vault.getAbstractFileByPath(normalized) instanceof TFolder)) {
				throw error;
			}
		}
	}
}

/** 构建 YAML frontmatter；所有字符串经转义，防止破坏 YAML 结构 */
function buildFrontmatter(meta: VideoMeta, settings: AiSummarySettings): string {
	const lines = [
		'---',
		`title: "${escapeYaml(meta.title)}"`,
		'source: "bilibili"',
		`bvid: "${escapeYaml(meta.bvid)}"`,
		`author: "${escapeYaml(meta.author)}"`,
		`publish_date: "${escapeYaml(formatUnixDate(meta.publishDate))}"`,
		// 未加引号的 ISO 日期与数值字段：YAML 解析为 date/number 类型，Dataview 可直接排序与聚合
		...(meta.publishDate > 0 ? [`pubdate: ${formatUnixDate(meta.publishDate)}`] : []),
		...(meta.duration > 0 ? [`duration_seconds: ${Math.max(0, Math.floor(meta.duration))}`] : []),
		`duration: "${escapeYaml(formatDuration(meta.duration))}"`,
		`url: "${escapeYaml(meta.url)}"`,
		`created: "${escapeYaml(formatDateTime(new Date()))}"`,
		`model: "${escapeYaml(settings.model)}"`,
		'ai_generated: true',
		'tags:',
	];
	for (const tag of SUMMARY_TAGS) {
		lines.push(`  - "${escapeYaml(tag)}"`);
	}
	lines.push('---');
	return lines.join('\n');
}

/** 组装完整 Markdown 内容；字幕缺失等限制说明以引用块写入正文 */
export function buildMarkdown(
	meta: VideoMeta,
	summary: string,
	settings: AiSummarySettings,
	notes: string[] = [],
): string {
	const parts: string[] = [];
	if (settings.writeFrontmatter) {
		parts.push(buildFrontmatter(meta, settings));
	}
	parts.push(`# ${meta.title}`);
	parts.push(summary.trim());
	for (const note of notes) {
		parts.push(`> 注意：${note}`);
	}
	parts.push('## 标签');
	parts.push(SUMMARY_TAGS.map((tag) => `#${tag}`).join(' '));
	return `${parts.join('\n\n')}\n`;
}

/**
 * 保存总结到 Vault。
 * - 目录不存在时逐级创建
 * - 冲突策略：追加时间戳 / 覆盖 / 询问（询问需提供 resolveConflict）
 * - 返回 null 表示用户选择取消
 */
export async function saveSummaryToFile(
	app: App,
	settings: AiSummarySettings,
	result: SummaryResult,
	options: SaveOptions = {},
): Promise<SaveOutcome | null> {
	const dir = normalizeOutputDir(settings.outputDir);
	await ensureFolder(app, dir);

	const base = buildBaseName(result.meta);
	let path = filePathFor(dir, base);
	let existing = app.vault.getAbstractFileByPath(normalizePath(path));

	if (existing) {
		let choice: ConflictChoice;
		if (settings.conflictStrategy === 'overwrite') {
			choice = 'overwrite';
		} else if (settings.conflictStrategy === 'timestamp') {
			choice = 'timestamp';
		} else if (options.resolveConflict) {
			choice = await options.resolveConflict(path);
		} else {
			choice = 'timestamp';
		}
		if (choice === 'cancel') return null;
		if (choice === 'timestamp') {
			const stamp = withTimestampSuffix(base, new Date());
			path = filePathFor(dir, stamp);
			existing = app.vault.getAbstractFileByPath(normalizePath(path));
			// 同一秒内连续保存可能再次碰撞：追加序号，确保不覆盖已有笔记
			for (let seq = 2; existing && seq < 100; seq++) {
				path = filePathFor(dir, `${stamp}-${seq}`);
				existing = app.vault.getAbstractFileByPath(normalizePath(path));
			}
			if (existing) {
				throw new Error('无法生成不冲突的保存文件名，请清理输出目录后重试');
			}
		}
	}

	const content = buildMarkdown(result.meta, result.summary, settings, result.notes);
	if (existing instanceof TFile) {
		await app.vault.modify(existing, content);
		return { path: normalizePath(path), action: 'overwritten' };
	}
	await app.vault.create(normalizePath(path), content);
	return { path: normalizePath(path), action: 'created' };
}
