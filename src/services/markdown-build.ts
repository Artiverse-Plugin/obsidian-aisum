/**
 * Markdown 构建（纯函数，无 vault 写入）：frontmatter、正文、文件名与路径规则。
 * 从 markdown.ts 抽出：输出格式的改动（模板、附录、合并策略）集中于此，
 * 保存流程的改动不必通读构建代码。
 */
import { normalizePath, TAbstractFile, TFile, TFolder, type App } from 'obsidian';
import { t } from '../i18n';
import { DEFAULT_FILE_NAME_TEMPLATE } from '../types';
import type { AiSummarySettings, TokenUsage, VideoMeta } from '../types';
import {
	composeSummaryMarkdown,
	escapeYaml,
	formatDate,
	formatDateTime,
	formatDuration,
	formatUnixDate,
	normalizeOutputDir,
	renderTemplate,
	sanitizeFileName,
	timestampSuffix,
} from '../utils/text';

/** 伴生字幕文件的文件名后缀与 frontmatter 标记键 */
const TRANSCRIPT_SUFFIX = '-transcript.md';
const TRANSCRIPT_MARKER = 'transcript';

/**
 * 插件生成正文区域的起止标记（HTML 注释，阅读视图不显示）。
 * 更新已有笔记时只替换标记之间的内容，标记之外的手写内容（批注、心得、链接的笔记）保持原样，
 * 见 mergeIntoExistingNote。导出供单元测试。
 */
export const SUMMARY_START_MARKER = '<!-- aisum:summary-start -->';
export const SUMMARY_END_MARKER = '<!-- aisum:summary-end -->';

/** 插件管理的 frontmatter 键（buildFrontmatter 生成）；更新时其余顶层键视为用户自定义，原文保留 */
const MANAGED_FRONTMATTER_KEYS = new Set([
	'title',
	'source',
	'bvid',
	'author',
	'publish_date',
	'pubdate',
	'duration_seconds',
	'duration',
	'cover',
	'url',
	'created',
	'tokens_total',
	'model',
	'ai_generated',
	'tags',
]);

/**
 * 是否为「伴生字幕文件」。伴生文件与总结笔记带相同的 bvid，但不是总结：
 * 不参与「已有总结」检索（否则「更新最新一份」会写进字幕文件），也不进入历史面板。
 * 新文件带 `transcript: true` 标记；0.3.0 及更早写出的伴生文件没有标记，按文件名后缀识别——
 * 总结笔记带 `ai_generated: true`，标题恰好以 -transcript 结尾也不会被误伤。
 */
export function isTranscriptCompanion(
	file: TFile,
	frontmatter: Record<string, unknown> | null | undefined,
): boolean {
	if (!frontmatter) return false;
	if (frontmatter.transcript === true) return true;
	return frontmatter.ai_generated !== true && file.name.endsWith(TRANSCRIPT_SUFFIX);
}

/** 解析输出目录中的日期变量：{{year}}/{{month}}/{{date}}（如 2026 / 11 / 2026-11-29）；其余内容原样保留（导出供单元测试） */
export function resolveOutputDir(dir: string, now = new Date()): string {
	return normalizeOutputDir(
		renderTemplate(dir, {
			year: String(now.getFullYear()),
			month: String(now.getMonth() + 1).padStart(2, '0'),
			date: formatDate(now),
		}),
	);
}

/** 解析笔记标签：设置中的自定义标签优先；留空按界面语言使用默认标签 */
export function resolveSummaryTags(settings: AiSummarySettings): string[] {
	const custom = settings.noteTags
		.split(',')
		.map((tag) => tag.trim())
		.filter((tag) => tag.length > 0);
	if (custom.length > 0) return custom;
	return ['ai-summary', 'bilibili', t('defaultVideoTag')];
}

/** 文件名模板变量：各值先行清理（标题限 60 字符，与历史命名一致）；日期取保存时刻，{{pubdate}} 为视频发布日期 */
function renderFileNameVars(meta: VideoMeta, now: Date): Record<string, string> {
	return {
		bvid: sanitizeFileName(meta.bvid, 40),
		title: sanitizeFileName(meta.title, 60),
		author: sanitizeFileName(meta.author, 40),
		year: String(now.getFullYear()),
		month: String(now.getMonth() + 1).padStart(2, '0'),
		date: formatDate(now),
		pubdate: meta.publishDate > 0 ? formatUnixDate(meta.publishDate) : '',
	};
}

/**
 * 生成安全的文件名主体。默认模板 {{bvid}}-{{title}} 与历史命名完全一致；
 * 手动转写（无 BV 号）固定用标题命名（模板中的 {{bvid}} 会渲染为空，留下悬空分隔符）；
 * 模板留空或渲染后不含有效字符时回退默认模板（导出供单元测试）。
 */
export function buildBaseName(
	meta: VideoMeta,
	template = DEFAULT_FILE_NAME_TEMPLATE,
	now = new Date(),
): string {
	const title = sanitizeFileName(meta.title, 120);
	if (!meta.bvid) return title;
	const vars = renderFileNameVars(meta, now);
	const render = (value: string): string => sanitizeFileName(renderTemplate(value, vars), 120);
	// sanitizeFileName 对空串返回 'untitled'：视为无效渲染并回退默认模板
	const base = render((template ?? '').trim());
	return base !== 'untitled' ? base : render(DEFAULT_FILE_NAME_TEMPLATE);
}

function withTimestampSuffix(base: string, d: Date): string {
	return `${base}-${timestampSuffix(d)}`;
}

function filePathFor(dir: string, base: string): string {
	const normalizedDir = normalizePath(dir);
	return dir ? `${normalizedDir}/${base}.md` : `${base}.md`;
}

/** 序号上限：同一秒内连续保存可能反复碰撞，超过后按「无法生成唯一名」报错，绝不静默覆盖 */
const PATH_UNIQUE_MAX_SEQ = 100;

/**
 * 生成不冲突的笔记路径：forceTimestamp（明确「另存为新」）时固定用全新时间戳名，
 * 否则在目标名已被占用且非覆盖策略时追加时间戳；同一秒内仍冲突时追加序号。
 * 覆盖策略下 existing 原样返回，由调用方走 modify 分支。
 * （导出供单元测试）
 */
export async function uniqueNotePath(
	app: App,
	dir: string,
	base: string,
	options: { forceTimestamp?: boolean; overwrite?: boolean } = {},
): Promise<{ path: string; existing: TAbstractFile | null }> {
	const overwrite = options.overwrite ?? false;
	// 明确「另存为新」，或同名冲突且非覆盖策略时：使用全新时间戳名
	const basePath = filePathFor(dir, base);
	const baseTaken = app.vault.getAbstractFileByPath(normalizePath(basePath)) !== null;
	const stamp = options.forceTimestamp || (baseTaken && !overwrite) ? withTimestampSuffix(base, new Date()) : base;
	let path = filePathFor(dir, stamp);
	let existing = app.vault.getAbstractFileByPath(normalizePath(path));
	// 序号后缀仅在「目标名已被占用」时追加；覆盖策略下不追加，直接覆盖 existing
	for (let seq = 2; existing && !overwrite && seq < PATH_UNIQUE_MAX_SEQ; seq++) {
		path = filePathFor(dir, `${stamp}-${seq}`);
		existing = app.vault.getAbstractFileByPath(normalizePath(path));
	}
	if (existing && !overwrite) {
		throw new Error(t('errNoUniqueName'));
	}
	return { path, existing };
}

/** 逐段创建输出目录（Vault API，不使用 Node fs）；导出供保存流程复用 */
export async function ensureFolder(app: App, dir: string): Promise<void> {
	if (!dir) return;
	const segments = dir.split('/').filter((segment) => segment.length > 0);
	let current = '';
	for (const segment of segments) {
		current = current ? `${current}/${segment}` : segment;
		const normalized = normalizePath(current);
		const existing = app.vault.getAbstractFileByPath(normalized);
		if (existing instanceof TFolder) continue;
		if (existing) {
			throw new Error(t('errFolderOccupied', { path: normalized }));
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

/** 更新已有笔记时需要保留的旧笔记内容 */
export interface MarkdownPreserve {
	/** 旧笔记的原始创建时间（created 字段保留，不刷新） */
	created?: string;
	/** 旧笔记的自定义标签（并入新标签，去重） */
	extraTags?: string[];
}

/** 构建 YAML frontmatter；所有字符串经转义，防止破坏 YAML 结构 */
function buildFrontmatter(
	meta: VideoMeta,
	settings: AiSummarySettings,
	tags: string[],
	preserve?: MarkdownPreserve,
	usage?: TokenUsage | null,
): string {
	const created = preserve?.created ?? formatDateTime(new Date());
	const lines = [
		'---',
		`title: "${escapeYaml(meta.title)}"`,
		`source: "${meta.source}"`,
		...(meta.bvid ? [`bvid: "${escapeYaml(meta.bvid)}"`] : []),
		`author: "${escapeYaml(meta.author)}"`,
		`publish_date: "${escapeYaml(formatUnixDate(meta.publishDate))}"`,
		// 未加引号的 ISO 日期与数值字段：YAML 解析为 date/number 类型，Dataview 可直接排序与聚合
		...(meta.publishDate > 0 ? [`pubdate: ${formatUnixDate(meta.publishDate)}`] : []),
		...(meta.duration > 0 ? [`duration_seconds: ${Math.max(0, Math.floor(meta.duration))}`] : []),
		`duration: "${escapeYaml(formatDuration(meta.duration))}"`,
		`cover: "${escapeYaml(meta.cover)}"`,
		`url: "${escapeYaml(meta.url)}"`,
		`created: "${escapeYaml(created)}"`,
		// 与 duration_seconds 一致的数值字段：Dataview 可对 token 消耗做排序聚合
		...(usage && usage.totalTokens > 0 ? [`tokens_total: ${Math.max(0, Math.floor(usage.totalTokens))}`] : []),
		`model: "${escapeYaml(settings.model)}"`,
		'ai_generated: true',
		'tags:',
	];
	for (const tag of tags) {
		lines.push(`  - "${escapeYaml(tag)}"`);
	}
	lines.push('---');
	return lines.join('\n');
}

/** buildMarkdown 的可选字段（preserve / transcript / usage 收拢为参数对象） */
export interface MarkdownBuildOptions {
	/** 更新已有笔记时需保留的内容（created 时间、旧标签） */
	preserve?: MarkdownPreserve;
	/** 原始字幕文本：transcriptSaveMode 为 appendix 时写入折叠附录 */
	transcript?: string;
	/** 本次生成的 token 用量：写入 frontmatter tokens_total 供 Dataview 聚合 */
	usage?: TokenUsage | null;
}

/**
 * 组装完整 Markdown 内容；封面可选嵌入，生成说明（字幕分段 / 用量等缺失提示）以引用块写入正文，
 * 原始字幕在「笔记附录」模式下以折叠引用标注附在正文末尾。
 * frontmatter 之后的全部内容包在正文区域标记之间：更新时只替换这一区域。
 */
export function buildMarkdown(
	meta: VideoMeta,
	summary: string,
	settings: AiSummarySettings,
	notes: string[] = [],
	options: MarkdownBuildOptions = {},
): string {
	// 最终标签集 = 设置标签 ∪ 更新时并入的旧笔记标签；frontmatter 与正文共用同一集合
	const tags = [...new Set([...resolveSummaryTags(settings), ...(options.preserve?.extraTags ?? [])])];
	const parts: string[] = [];
	if (settings.writeFrontmatter) {
		parts.push(buildFrontmatter(meta, settings, tags, options.preserve, options.usage));
	}
	const body: string[] = [];
	const cover = meta.cover.trim();
	if (settings.embedCover && cover) {
		body.push(`![${t('coverAlt')}](${cover})`);
	}
	body.push(composeSummaryMarkdown(meta.title, summary));
	// 「笔记写入生成说明」关闭时，分段 / 用量等说明仅在总结页展示，不进入笔记
	if (settings.writeGenerationNotes && notes.length > 0) {
		// 说明属元信息：包进折叠引用，阅读视图默认收起，正文保持紧凑
		const lines: string[] = [`> [!note]- ${t('generationNotesLabel')}`];
		for (const note of notes) {
			lines.push(`> ${t('notePrefix')}${note}`);
		}
		body.push(lines.join('\n'));
	}
	if (options.transcript?.trim() && settings.transcriptSaveMode === 'appendix') {
		body.push(buildTranscriptAppendix(options.transcript));
	}
	body.push(`## ${t('tagsHeading')}`);
	body.push(tags.map((tag) => `#${tag}`).join(' '));
	parts.push([SUMMARY_START_MARKER, ...body, SUMMARY_END_MARKER].join('\n\n'));
	return `${parts.join('\n\n')}\n`;
}

/** 组装折叠字幕附录：引用标注内嵌代码块；围栏长度避开正文中的反引号连击（手动粘贴可能含 ``` 行） */
function buildTranscriptAppendix(transcript: string): string {
	let longestRun = 0;
	for (const match of transcript.matchAll(/`+/g)) {
		longestRun = Math.max(longestRun, match[0].length);
	}
	const fence = '`'.repeat(Math.max(3, longestRun + 1));
	const lineCount = transcript.split('\n').filter((line) => line.trim()).length;
	const lines = [
		`## ${t('transcriptAppendixHeading')}`,
		'',
		`> [!quote]- ${t('transcriptAppendixLabel', { count: lineCount })}`,
		`> ${fence}`,
		...transcript.split('\n').map((line) => `> ${line}`),
		`> ${fence}`,
	];
	return lines.join('\n');
}

/**
 * 从笔记正文中提取「原始字幕」附录的转写文本（对应 buildTranscriptAppendix 的折叠标注格式）。
 * 通过引用标注与代码围栏标记定位，**优先取最后一个** quote 标注（附录总是构建在正文后段，
 * 避免用户正文中自有的折叠引用被误取），不依赖界面语言的标题文案。
 * 围栏长度以实际开栏为准（正文含 ``` 行时构建器会使用更长围栏）。导出供单元测试。
 */
export function extractTranscriptAppendix(content: string): string | null {
	const lines = content.split('\n');
	const calloutPattern = /^>\s*\[!quote\]-\s/;
	let start = -1;
	for (let i = lines.length - 1; i >= 0; i--) {
		if (calloutPattern.test(lines[i] ?? '')) {
			start = i;
			break;
		}
	}
	if (start < 0) return null;
	let openFence: string | null = null;
	let fenceIndex = -1;
	for (let i = start + 1; i < lines.length; i++) {
		const match = /^>\s*(`{3,})\s*$/.exec(lines[i] ?? '');
		if (match?.[1]) {
			openFence = match[1];
			fenceIndex = i;
			break;
		}
	}
	if (!openFence || fenceIndex < 0) return null;
	const closePattern = new RegExp(`^>\\s*${openFence}\\s*$`);
	const collected: string[] = [];
	for (let i = fenceIndex + 1; i < lines.length; i++) {
		const line = lines[i] ?? '';
		if (closePattern.test(line)) {
			return collected.length > 0 ? collected.join('\n') : null;
		}
		collected.push(line.replace(/^>\s?/, ''));
	}
	return collected.length > 0 ? collected.join('\n') : null;
}

/**
 * 拆出 frontmatter（不含首尾的 --- 分隔行）与正文；没有 frontmatter 时 frontmatter 为 null。
 * 正文从结束分隔行之后开始（跳过紧跟的一个空行），与 buildMarkdown 的输出格式可往返。
 */
function splitFrontmatter(content: string): { frontmatter: string | null; body: string } {
	if (!content.startsWith('---\n')) return { frontmatter: null, body: content };
	const end = content.indexOf('\n---', 4);
	const after = end < 0 ? '' : content.slice(end + 4);
	// 结束分隔行之后只能是换行或文件结尾（避免把正文里的「---」横线误当作结束）
	if (end < 0 || (after !== '' && !after.startsWith('\n'))) return { frontmatter: null, body: content };
	const rest = after.slice(1);
	return { frontmatter: content.slice(4, end), body: rest.startsWith('\n') ? rest.slice(1) : rest };
}

/**
 * 从旧笔记的 frontmatter 文本中挑出插件不管理的顶层字段并原样返回：
 * 保留用户书写的 YAML 写法与类型（列表、嵌套对象、不加引号的日期等），不经反序列化再改写。
 * 顶层字段以「行首无缩进的 `键:`」开始，其后的缩进行（列表项、嵌套内容）归属于它；
 * 空行与注释行不保留（导出供单元测试）。
 */
export function extractCustomFrontmatter(frontmatter: string): string {
	const kept: string[] = [];
	let keeping = false;
	for (const line of frontmatter.split('\n')) {
		if (/^[^\s#][^:]*:(\s|$)/.test(line)) {
			const key = line.slice(0, line.indexOf(':')).trim();
			keeping = !MANAGED_FRONTMATTER_KEYS.has(key);
		} else if (line.trim() === '' || /^\s*#/.test(line)) {
			continue;
		}
		if (keeping) kept.push(line);
	}
	return kept.join('\n');
}

/**
 * 把新生成的笔记内容合并进已有笔记（「更新最新一份」）：
 * - frontmatter：以新生成的为准，并入旧笔记里插件不管理的自定义字段（原文保留）
 * - 正文：旧笔记带正文区域标记时，只替换标记之间的内容，标记之外的手写内容原样保留；
 *   0.3.x 及更早生成的笔记没有标记，无法区分手写内容，整篇以新内容覆盖（此后即带标记，再更新就受保护）
 * 导出供单元测试。
 */
export function mergeIntoExistingNote(existing: string, generated: string): string {
	const previous = splitFrontmatter(existing);
	const fresh = splitFrontmatter(generated);
	const customFields = previous.frontmatter ? extractCustomFrontmatter(previous.frontmatter) : '';
	const frontmatter = fresh.frontmatter
		? [fresh.frontmatter, customFields].filter(Boolean).join('\n')
		: customFields;

	const start = previous.body.indexOf(SUMMARY_START_MARKER);
	const end = previous.body.indexOf(SUMMARY_END_MARKER);
	// 旧笔记没有完整的一对标记：整篇覆盖（自定义 frontmatter 字段仍然并入）
	if (start < 0 || end < start) {
		return frontmatter ? `---\n${frontmatter}\n---\n\n${fresh.body}` : fresh.body;
	}
	const sections: string[] = [];
	if (frontmatter) sections.push(`---\n${frontmatter}\n---`);
	// 标记之前、之后的手写内容原样保留
	const before = previous.body.slice(0, start).trim();
	const after = previous.body.slice(end + SUMMARY_END_MARKER.length).trim();
	if (before) sections.push(before);
	sections.push(fresh.body.trim());
	if (after) sections.push(after);
	return `${sections.join('\n\n')}\n`;
}

/** 提取旧笔记正文区域（两个标记之间）的当前总结；无完整标记时返回 null（导出供更新预览与单元测试） */
export function extractSummaryRegion(existing: string): string | null {
	const body = splitFrontmatter(existing).body;
	const start = body.indexOf(SUMMARY_START_MARKER);
	const end = body.indexOf(SUMMARY_END_MARKER);
	if (start < 0 || end < start) return null;
	return body.slice(start + SUMMARY_START_MARKER.length, end).trim();
}

/** 组装伴生字幕文件内容：最小 frontmatter（便于反链与检索）+ 全文字幕（导出供单元测试） */
export function buildTranscriptMarkdown(meta: VideoMeta, transcript: string): string {
	const lines = [
		'---',
		`title: "${escapeYaml(`${meta.title} - ${t('transcriptFileTitleSuffix')}`)}"`,
		`source: "${meta.source}"`,
		...(meta.bvid ? [`bvid: "${escapeYaml(meta.bvid)}"`] : []),
		`url: "${escapeYaml(meta.url)}"`,
		`created: "${escapeYaml(formatDateTime(new Date()))}"`,
		// 伴生文件标记：已有总结检索与历史面板据此排除本文件
		`${TRANSCRIPT_MARKER}: true`,
		'---',
		'',
		`# ${meta.title} - ${t('transcriptFileTitleSuffix')}`,
		'',
		transcript.trim(),
	];
	return `${lines.join('\n')}\n`;
}
