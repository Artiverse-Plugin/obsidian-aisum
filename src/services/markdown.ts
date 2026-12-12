/**
 * Markdown 保存服务的统一入口（门面）：构建见 markdown-build.ts，vault 写入见 markdown-save.ts。
 * 既有导入路径保持不变；新增代码按职责直接引用对应模块。
 */
export type { ExistingSummaryChoice, SaveOptions, SaveOutcome } from './markdown-save';
export {
	saveAnkiCsv,
	saveSummaryToFile,
	saveTranscriptFile,
	matchExistingSummaryNames,
} from './markdown-save';
export {
	buildBaseName,
	buildMarkdown,
	buildTranscriptMarkdown,
	extractCustomFrontmatter,
	extractSummaryRegion,
	extractTranscriptAppendix,
	isTranscriptCompanion,
	mergeIntoExistingNote,
	resolveOutputDir,
	resolveSummaryTags,
	SUMMARY_END_MARKER,
	SUMMARY_START_MARKER,
	uniqueNotePath,
} from './markdown-build';
