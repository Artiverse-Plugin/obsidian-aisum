/**
 * Markdown 保存流程（vault 写入）：「已有总结」检索、冲突策略、保存与伴生文件。
 * 纯构建函数见 markdown-build.ts；本模块只负责写 vault。
 */
import { normalizePath, TAbstractFile, TFile, TFolder, type App } from 'obsidian';
import type { AiSummarySettings, SummaryResult, VideoMeta } from '../types';
import {
	buildBaseName,
	buildMarkdown,
	buildTranscriptMarkdown,
	ensureFolder,
	isTranscriptCompanion,
	mergeIntoExistingNote,
	resolveOutputDir,
	uniqueNotePath,
} from './markdown-build';

/** 检测到同视频已有总结时的选择：更新最新一份 / 另存为新文件 / 取消 */
export type ExistingSummaryChoice = 'update' | 'new' | 'cancel';

export interface SaveOptions {
	/** 检测到同视频已有总结时的交互：参数为最新一份的路径与总数；未提供时按策略静默处理 */
	resolveExistingSummary?: (latestPath: string, count: number) => Promise<ExistingSummaryChoice>;
}

export interface SaveOutcome {
	path: string;
	action: 'created' | 'overwritten';
}

/** 同视频总结文件的时间戳变体后缀（不含 base 后的连字符）：YYYYMMDD-HHmmss(-序号) */
const SUMMARY_SUFFIX_PATTERN = /^([0-9]{8}-[0-9]{6}(-\d+)?)$/;

/**
 * 匹配同视频已有总结的文件名：精确 base.md 或 base-时间戳(-序号).md 变体。
 * 返回按生成时间降序（最新在前）：时间戳变体按后缀比较，无后缀的 base.md 视为最早。
 * 导出供单元测试。
 */
export function matchExistingSummaryNames(names: string[], base: string): string[] {
	const prefix = `${base}-`;
	const exactName = `${base}.md`;
	const matched = names.filter((name) => {
		if (!name.endsWith('.md')) return false;
		if (name === exactName) return true;
		if (!name.startsWith(prefix)) return false;
		return SUMMARY_SUFFIX_PATTERN.test(name.slice(prefix.length, -3));
	});
	// 后缀键降序；base.md（无后缀，必然最早创建）排在最后
	return matched.sort((a, b) => {
		const keyA = a === exactName ? '' : a.slice(prefix.length, -3);
		const keyB = b === exactName ? '' : b.slice(prefix.length, -3);
		// 相等键必须返回 0：非法比较器（永不返回 0）在引擎排序行为变化时会错序「最新一份」
		return keyA < keyB ? 1 : keyA > keyB ? -1 : 0;
	});
}

/**
 * 「已有总结」检索索引：bvid → 该视频的总结文件（按 mtime 降序，最新在前）。
 * 批量并发保存会多次检索同一批视频，全量扫描按「App 实例 + 指纹」变化才重建——
 * 指纹（文件数 + mtime 总和）只遍历文件列表（无缓存读取），同一 App 内的任意写入
 * （本插件保存或 Obsidian Sync 等外部修改）都会改变 mtime 或文件数，自动失效；
 * App 实例变化（vault 重载等）则整体重建。
 */
const existingSummaryIndex = new Map<string, TFile[]>();
let existingSummaryApp: App | null = null;
let existingSummaryFingerprint = '';

/** 计算 vault 指纹：文件数、路径集合哈希与 mtime 总和 / 最大值；任何写入都会使其变化。
 * 路径集合哈希消除「文件数 + mtime 总和」碰撞窗口（如 Sync 同时写入多文件且 mtime 相同秒级粒度）。 */
function vaultFingerprint(app: App): string {
	let total = 0;
	let maxMtime = 0;
	let pathHash = 0;
	const files = app.vault.getMarkdownFiles();
	for (const file of files) {
		total += file.stat.mtime;
		maxMtime = Math.max(maxMtime, file.stat.mtime);
		// 简单 FNV-1a 变体：路径字符码累加，足以区分不同文件集合
		for (let i = 0; i < file.path.length; i++) pathHash = (pathHash * 31 + file.path.charCodeAt(i)) | 0;
	}
	return `${files.length}:${pathHash}:${total}:${maxMtime}`;
}

/** 全量重建检索索引：一次遍历建立全部 bvid 的条目（伴生字幕文件排除），并记录新指纹 */
function rebuildExistingSummaryIndex(app: App, fingerprint: string): void {
	if (existingSummaryApp !== app) {
		// vault 重载：清空旧实例的条目，避免残留
		existingSummaryIndex.clear();
	}
	const byBvid = new Map<string, TFile[]>();
	for (const file of app.vault.getMarkdownFiles()) {
		const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!frontmatter || typeof frontmatter.bvid !== 'string' || !frontmatter.bvid) continue;
		if (isTranscriptCompanion(file, frontmatter)) continue;
		const list = byBvid.get(frontmatter.bvid);
		if (list) list.push(file);
		else byBvid.set(frontmatter.bvid, [file]);
	}
	for (const [bvid, files] of byBvid) {
		files.sort((a, b) => b.stat.mtime - a.stat.mtime);
		existingSummaryIndex.set(bvid, files);
	}
	existingSummaryApp = app;
	existingSummaryFingerprint = fingerprint;
}

/**
 * 查找同视频已有总结，按最后修改时间降序（最新在前）。
 * 主检索：metadataCache 按 frontmatter bvid 全 vault 匹配（索引缓存，App 实例或指纹变化时重建）；
 * 兜底：输出目录内按文件名匹配（覆盖无 frontmatter 的旧笔记），仅在主检索零命中时启用——
 * 主检索已找到本视频的总结时不再扫描目录，避免把用户手写的同名笔记卷入冲突询问。
 * 伴生字幕文件与总结笔记带相同的 bvid，两路检索都会排除。
 */
async function findExistingSummaries(app: App, meta: VideoMeta, dir: string, base: string): Promise<TFile[]> {
	const fingerprint = vaultFingerprint(app);
	if (existingSummaryApp !== app || fingerprint !== existingSummaryFingerprint) {
		rebuildExistingSummaryIndex(app, fingerprint);
	}
	const byPath = new Map<string, TFile>();
	for (const file of existingSummaryIndex.get(meta.bvid) ?? []) {
		byPath.set(file.path, file);
	}
	if (byPath.size === 0) {
		const folder = dir ? app.vault.getAbstractFileByPath(normalizePath(dir)) : app.vault.getRoot();
		if (folder instanceof TFolder) {
			for (const child of folder.children) {
				if (!(child instanceof TFile) || matchExistingSummaryNames([child.name], base).length === 0) continue;
				if (isTranscriptCompanion(child, app.metadataCache.getFileCache(child)?.frontmatter)) continue;
				byPath.set(child.path, child);
			}
		}
	}
	const files = [...byPath.values()];
	files.sort((a, b) => b.stat.mtime - a.stat.mtime);
	return files;
}

/** 从旧笔记 frontmatter 提取更新时需保留的内容（原 created 时间与自定义标签） */
function buildPreserve(app: App, target: TFile): { created?: string; extraTags?: string[] } {
	const frontmatter = app.metadataCache.getFileCache(target)?.frontmatter;
	return {
		created: typeof frontmatter?.created === 'string' ? frontmatter.created : undefined,
		extraTags: Array.isArray(frontmatter?.tags)
			? (frontmatter.tags as unknown[]).filter((tag): tag is string => typeof tag === 'string')
			: [],
	};
}

/**
 * 保存总结到 Vault。
 * - 目录不存在时逐级创建
 * - 检测到同视频已有总结时按冲突策略处理：覆盖 = 直接更新最新一份；询问 = 交由 resolveExistingSummary 决定；
 *   追加时间戳 = 不询问，直接另存为新文件
 * - 更新已有笔记时只替换插件生成的正文区域，保留标记之外的手写内容与自定义 frontmatter 字段（见 mergeIntoExistingNote）
 * - 新建路径的同名冲突：覆盖 / 追加时间戳（时间戳仍冲突时追加序号，绝不静默覆盖）
 * - 返回 null 表示用户选择取消
 */
export async function saveSummaryToFile(
	app: App,
	settings: AiSummarySettings,
	result: SummaryResult,
	options: SaveOptions = {},
): Promise<SaveOutcome | null> {
	const dir = resolveOutputDir(settings.outputDir);
	await ensureFolder(app, dir);

	const base = buildBaseName(result.meta, settings.fileNameTemplate);
	// 字幕文本交由 buildMarkdown 按「原始字幕保存」设置决定是否写入附录；伴生文件模式在保存成功后由调用方另行写入
	const transcript = result.subtitle.text;

	// 检测同视频已有总结（vault 级），提供更新入口，避免重复笔记堆积
	const existingFiles = await findExistingSummaries(app, result.meta, dir, base);
	const newest = existingFiles[0];
	let pickedNew = false;
	if (newest) {
		let choice: ExistingSummaryChoice;
		if (settings.conflictStrategy === 'overwrite') {
			choice = 'update';
		} else if (settings.conflictStrategy === 'ask' && options.resolveExistingSummary) {
			choice = await options.resolveExistingSummary(normalizePath(newest.path), existingFiles.length);
		} else {
			// 追加时间戳（或「询问」但没有可用的询问入口）：不覆盖已有笔记，另存为新文件
			choice = 'new';
		}
		if (choice === 'cancel') return null;
		if (choice === 'update') {
			const generated = buildMarkdown(
				result.meta,
				result.summary,
				settings,
				result.notes,
				{ preserve: buildPreserve(app, newest), transcript, usage: result.usage },
			);
			// 只替换插件生成的正文区域、并入自定义 frontmatter 字段：标记之外的手写内容保持原样
			const content = mergeIntoExistingNote(await app.vault.read(newest), generated);
			await app.vault.modify(newest, content);
			return { path: normalizePath(newest.path), action: 'overwritten' };
		}
		pickedNew = true;
	}

	let path: string;
	let existing: TAbstractFile | null;
	if (pickedNew) {
		// 明确选择“另存为新文件”：无论策略如何都用全新时间戳名，避免覆盖
		({ path, existing } = await uniqueNotePath(app, dir, base, { forceTimestamp: true }));
	} else {
		({ path, existing } = await uniqueNotePath(app, dir, base, {
			overwrite: settings.conflictStrategy === 'overwrite',
		}));
		// 覆盖策略且同名文件存在：existing 保留，走下方 modify 分支
	}

	const content = buildMarkdown(
		result.meta,
		result.summary,
		settings,
		result.notes,
		{
			preserve: existing instanceof TFile ? buildPreserve(app, existing) : undefined,
			transcript,
			usage: result.usage,
		},
	);
	if (existing instanceof TFile) {
		await app.vault.modify(existing, content);
		return { path: normalizePath(path), action: 'overwritten' };
	}
	await app.vault.create(normalizePath(path), content);
	return { path: normalizePath(path), action: 'created' };
}

/** 笔记路径 → 伴生文件路径（同目录、同名主体）：按实际扩展名剥离，不假设 .md */
function siblingPath(notePath: string, suffix: string): string {
	const slash = Math.max(notePath.lastIndexOf('/'), notePath.lastIndexOf('\\'));
	const base = slash >= 0 ? notePath.slice(slash + 1) : notePath;
	const dot = base.lastIndexOf('.');
	const stem = dot > 0 ? base.slice(0, dot) : base;
	const dir = slash >= 0 ? notePath.slice(0, slash + 1) : '';
	return `${dir}${stem}${suffix}`;
}

/**
 * 保存 Anki 导入用 CSV（与总结同目录、同文件名主体；同名直接覆盖——CSV 为可再生成的派生数据）。
 * notePath 为总结笔记的路径：提供时 CSV 跟随该笔记。输出目录或文件名模板含日期变量时，
 * 按导出时刻重新解析会落到别的目录或名字，与笔记对不上；未提供（笔记尚未保存）时按当前设置推导。
 */
export async function saveAnkiCsv(
	app: App,
	settings: AiSummarySettings,
	meta: VideoMeta,
	csv: string,
	notePath?: string,
): Promise<string> {
	let path: string;
	if (notePath) {
		// 笔记已存在，其目录无需创建；按实际扩展名剥离后接 -anki.csv
		path = siblingPath(notePath, '-anki.csv');
	} else {
		const dir = resolveOutputDir(settings.outputDir);
		await ensureFolder(app, dir);
		const base = buildBaseName(meta, settings.fileNameTemplate);
		path = dir ? `${normalizePath(dir)}/${base}-anki.csv` : `${base}-anki.csv`;
	}
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) {
		await app.vault.modify(existing, csv);
		return path;
	}
	await app.vault.create(path, csv);
	return path;
}

/** 保存伴生字幕 .md 文件（与总结同目录、同文件名主体；同名直接覆盖——字幕为可重新获取的派生数据） */
export async function saveTranscriptFile(
	app: App,
	settings: AiSummarySettings,
	meta: VideoMeta,
	transcript: string,
): Promise<string> {
	const dir = resolveOutputDir(settings.outputDir);
	await ensureFolder(app, dir);
	const base = buildBaseName(meta, settings.fileNameTemplate);
	const path = dir ? `${normalizePath(dir)}/${base}-transcript.md` : `${base}-transcript.md`;
	const existing = app.vault.getAbstractFileByPath(path);
	const content = buildTranscriptMarkdown(meta, transcript);
	if (existing instanceof TFile) {
		await app.vault.modify(existing, content);
		return path;
	}
	await app.vault.create(path, content);
	return path;
}
