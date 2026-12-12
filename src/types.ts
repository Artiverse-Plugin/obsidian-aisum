import type { Locale } from './i18n/locale';

/**
 * 文件冲突策略：检测到同视频已有总结时的处理方式。
 * overwrite 直接更新最新一份；ask 弹窗选择更新 / 另存 / 取消；timestamp 不询问，直接另存为新文件。
 */
export type ConflictStrategy = 'timestamp' | 'overwrite' | 'ask';

/** 原始字幕保存方式：不保存 / 笔记末尾折叠附录 / 输出目录伴生 .md 文件 */
export type TranscriptSaveMode = 'off' | 'appendix' | 'file';

/** 多字幕轨道合并模式：关闭单轨道选取 / 按时间轴对齐去重合并 */
export type SubtitleMergeMode = 'off' | 'merge';

/** 是否启用多轨道合并（判定逻辑单点维护，避免各处重复 === 'merge'） */
export function isMergeMode(mode: SubtitleMergeMode): boolean {
	return mode === 'merge';
}

/**
 * 模型兼容模式（按 API 档案配置）。
 * auto 按模型名判断（o 系 / gpt-5 系按推理模型处理）；standard 始终按常规模型发送参数；
 * reasoning 始终按推理模型处理：省略 temperature，输出上限用 max_completion_tokens。
 */
export type ModelCompatMode = 'auto' | 'standard' | 'reasoning';

/** 总结页强调色：跟随 Obsidian 主题强调色，或固定为 iOS 系统色板中与状态色不冲突的色相 */
export const ACCENT_COLORS = ['auto', 'blue', 'indigo', 'purple', 'teal'] as const;
export type AccentColor = (typeof ACCENT_COLORS)[number];

/** 默认文件名模板：与历史命名 {bvid}-{title} 一致 */
export const DEFAULT_FILE_NAME_TEMPLATE = '{{bvid}}-{{title}}';

/** Bilibili 视频看点（UP 主标注的章节时间轴），用于辅助「章节要点」对齐 */
export interface VideoChapter {
	/** 起始秒（可能带小数） */
	from: number;
	/** 结束秒 */
	to: number;
	/** 章节标题 */
	content: string;
}

/** 默认提示词模板：占位符在运行时替换为实际内容 */
export const DEFAULT_PROMPT_TEMPLATE = `你是一名专业的视频内容总结助手。请严格基于下方提供的视频元数据与字幕内容进行总结：
- 不要编造字幕中不存在的信息；信息不足时，在对应部分标注"（字幕中未提及）"。
- 保留字幕中出现的关键数据、名词和结论。
- 使用 {{language}} 输出，遵循下方要求的 Markdown 结构。

视频标题：{{title}}
视频作者：{{author}}

字幕内容：
{{subtitle}}

请按以下结构输出（只输出 Markdown 正文，不要输出任何额外解释或代码块包裹）：
# {{title}}
## 一句话摘要
## 核心观点
- 以要点列表呈现，每条一句话
## 详细总结
## 章节要点
- 若字幕没有明确章节结构，可按内容逻辑分段，不要编造时间戳
## 关键概念
- 术语：解释
## 金句/引用
## 行动建议`;

/** English default prompt template: used when the interface language is English and the user has not customized the template */
export const DEFAULT_PROMPT_TEMPLATE_EN = `You are a professional video content summarizer. Summarize strictly based on the video metadata and subtitle content provided below:
- Do not invent information that is absent from the subtitles; when information is insufficient, mark it "(not mentioned in the subtitles)".
- Keep the key figures, terms and conclusions that appear in the subtitles.
- Write in {{language}}, following the Markdown structure below.

Video title: {{title}}
Video author: {{author}}

Subtitle content:
{{subtitle}}

Follow this structure for the output (Markdown body only, no extra explanations or code fences):
# {{title}}
## One-line summary
## Key points
- bullet list, one point per line
## Detailed summary
## Chapter notes
- If the subtitles have no explicit chapter structure, segment by content logic; do not invent timestamps
## Key concepts
- Term: explanation
## Quotes
## Action items`;

export interface AiSummarySettings {
	/** OpenAI 兼容 API 地址，例如 https://api.openai.com/v1 */
	apiBaseUrl: string;
	apiKey: string;
	model: string;
	/** 0-2；<=0 时请求中省略该参数 */
	temperature: number;
	/** 单次回复最大 token 数；<=0 时请求中省略该参数 */
	maxTokens: number;
	/** 单次请求超时（秒） */
	timeoutSeconds: number;
	/** 总结提示词模板，支持占位符 {{title}} {{author}} {{language}} {{subtitle}} */
	promptTemplate: string;
	/** 输出目录，相对于 Vault 根目录，为空表示根目录 */
	outputDir: string;
	/** 总结输出语言，例如“中文” */
	summaryLanguage: string;
	/** 字幕语言优先级，逗号分隔，例如 “zh-CN, ai-zh, en” */
	subtitleLangPrefs: string;
	/** 多字幕轨道合并：开启后按语言优先级选取多条轨道，按时间轴对齐去重后合并总结 */
	subtitleMergeMode: SubtitleMergeMode;
	/** 是否写入 YAML frontmatter */
	writeFrontmatter: boolean;
	/** 同名文件冲突策略 */
	conflictStrategy: ConflictStrategy;
	/** 原始字幕保存方式：不保存 / 笔记附录 / 伴生文件 */
	transcriptSaveMode: TranscriptSaveMode;
	/** 总结完成后自动保存到 Vault */
	autoSave: boolean;
	/** 保存成功后自动在新标签页打开笔记；批量总结期间始终不打开，避免刷屏标签页 */
	openNoteAfterSave: boolean;
	/** 可选 Bilibili Cookie（用于获取 AI 字幕等登录态内容），仅存本地 */
	bilibiliCookie: string;
	/** 界面语言 */
	uiLanguage: Locale;
	/** 是否在笔记标题下方嵌入视频封面（远程图片） */
	embedCover: boolean;
	/** 流式输出总结（服务商不支持时自动回退为整体返回） */
	streamOutput: boolean;
	/** 是否拉取弹幕采样作为辅助材料（实验性） */
	includeDanmaku: boolean;
	/** 笔记标签（逗号分隔）；留空时按界面语言使用默认标签 */
	noteTags: string;
	/** API 供应商档案列表（至少一项；apiBaseUrl/apiKey/model 为当前档案的镜像） */
	providers: ProviderProfile[];
	/** 当前生效档案的名称 */
	activeProvider: string;
	/** 提示词模板预设列表（至少一项；promptTemplate 为当前预设的镜像） */
	promptPresets: PromptPreset[];
	/** 当前生效提示词预设的名称 */
	activePromptPreset: string;
	/** 批量总结并发度（1-3）；1 为顺序处理 */
	batchConcurrency: number;
	/** 长字幕分段的单块字符上限（1000-100000）；模型上下文更大时可调高 */
	chunkCharLimit: number;
	/** 总结页「最近总结」面板显示的条目数（1-50） */
	historyLimit: number;
	/** Anki 导出解析的章节关键词（逗号分隔）；留空使用「关键概念/Key concepts」 */
	ankiCardSections: string;
	/** 总结页强调色 */
	accentColor: AccentColor;
	/** 总结页视频信息卡片显示封面缩略图（远程图片） */
	showCover: boolean;
	/** 总结页显示「最近总结」面板 */
	showHistory: boolean;
	/** 附加指令：追加在提示词模板之后的补充要求，留空则不追加 */
	extraInstructions: string;
	/** 长字幕分段提炼的并发请求数（1-5）；容易被服务商限流时调低 */
	distillConcurrency: number;
	/** 弹幕辅助总结的采样条数上限（50-2000） */
	danmakuSampleLimit: number;
	/** 将总结中行首的时间戳转换为视频跳转链接 */
	linkTimestamps: boolean;
	/** 将生成说明（分段 / token 用量 / 弹幕失败等）写入笔记正文；关闭后仅在总结页展示 */
	writeGenerationNotes: boolean;
	/** 总结生成后自动复制总结 Markdown 到剪贴板 */
	autoCopySummary: boolean;
	/** 笔记文件名模板，占位符见 buildBaseName；手动转写没有 BV 号，固定用标题命名 */
	fileNameTemplate: string;
	/** 当前档案自定义请求参数（JSON 对象文本）的镜像 */
	extraBody: string;
	/** 当前档案模型兼容模式的镜像 */
	compatMode: ModelCompatMode;
}

/** 一套 API 供应商配置（切换时镜像到顶层同名字段） */
export interface ProviderProfile {
	name: string;
	baseUrl: string;
	apiKey: string;
	model: string;
	/** 该档案的采样参数；v5 及更早档案缺省时由迁移回填为当时的全局值 */
	temperature: number;
	maxTokens: number;
	timeoutSeconds: number;
	/** 追加到每次请求体的服务商专有参数（JSON 对象文本）；v6 及更早档案缺省时由迁移回填为空 */
	extraBody: string;
	/** 该档案的模型兼容模式；v7 及更早档案缺省时由迁移回填为 auto */
	compatMode: ModelCompatMode;
	/**
	 * 切换到该档案时同步切换的提示词预设名（null/缺省 = 不绑定，保持当前预设）。
	 * 既有档案缺省为不绑定，升级不改变现有行为（无需递增数据版本）。
	 */
	promptPreset?: string | null;
}

/** 一套提示词模板预设（切换时模板镜像到顶层 promptTemplate） */
export interface PromptPreset {
	name: string;
	template: string;
}

export const VIEW_TYPE_AI_SUMMARY = 'ai-summary-view';

/** 总结任务的阶段，用于页面状态展示 */
export type SummaryStage =
	| 'idle'
	| 'parse'
	| 'metadata'
	| 'subtitle'
	| 'summarize'
	| 'save'
	| 'success'
	| 'cancelled'
	| 'error';

/** 多P视频的单个分P */
export interface VideoPage {
	/** 分P序号（从 1 开始） */
	page: number;
	/** 该分P的 cid（字幕接口参数） */
	cid: number;
	/** 分P标题 */
	title: string;
	/** 该分P的时长（秒）；接口未返回时为 0 */
	duration: number;
}

/** Bilibili 视频元数据（手动转写模式下为合成元数据，source 为 manual） */
export interface VideoMeta {
	bvid: string;
	title: string;
	author: string;
	/** 发布时间，Unix 秒 */
	publishDate: number;
	/** 视频时长（秒） */
	duration: number;
	desc: string;
	cover: string;
	url: string;
	/** 内容来源：bilibili 抓取 / 手动粘贴转写 */
	source: 'bilibili' | 'manual';
}

/** 一条字幕轨道 */
export interface SubtitleTrack {
	lan: string;
	lanDoc: string;
	url: string;
	isAi: boolean;
}

/** 拼接后的字幕文本及来源信息 */
export interface SubtitleResult {
	/** 形如 “[mm:ss] 内容” 的纯文本，按时间排序 */
	text: string;
	trackLan: string;
	trackDoc: string;
	lineCount: number;
	/** 合并多轨道时下载失败的轨道数（仅合并路径；0 表示无缺失） */
	mergeFailedTracks?: number;
}

/** 一次调用的用量统计（服务商未返回 usage 时为 null） */
export interface TokenUsage {
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
}

export interface SummaryResult {
	meta: VideoMeta;
	subtitle: SubtitleResult;
	/** 最终 Markdown 正文（不含 frontmatter） */
	summary: string;
	/** 生成方式说明，例如“字幕较长，已分段总结后汇总” */
	notes: string[];
	/** 本次生成的 token 用量；写入 frontmatter `tokens_total` 供 Dataview 聚合，服务商未返回时缺省 */
	usage?: TokenUsage | null;
	/** 字幕切分的段数；未分段（或未经分段流水线）时缺省 */
	chunkCount?: number;
}

export const DEFAULT_SETTINGS: AiSummarySettings = {
	apiBaseUrl: 'https://api.openai.com/v1',
	apiKey: '',
	model: 'gpt-4o-mini',
	temperature: 0.3,
	maxTokens: 4096,
	timeoutSeconds: 120,
	promptTemplate: DEFAULT_PROMPT_TEMPLATE,
	outputDir: 'AI总结',
	summaryLanguage: '中文',
		subtitleLangPrefs: 'zh-CN, ai-zh, en',
		subtitleMergeMode: 'off',
	writeFrontmatter: true,
	// 默认「询问」：检测到同视频已有总结时弹窗选择更新或另存（与拆分策略语义之前的表现一致）
	conflictStrategy: 'ask',
	transcriptSaveMode: 'off',
	autoSave: true,
	openNoteAfterSave: true,
	bilibiliCookie: '',
	uiLanguage: 'zh',
	embedCover: false,
	streamOutput: true,
	includeDanmaku: false,
	noteTags: '',
	providers: [],
	activeProvider: '',
	promptPresets: [],
	activePromptPreset: '',
	batchConcurrency: 1,
	// 中文约对应数千 token，适配常见 32k 上下文模型
	chunkCharLimit: 6000,
	historyLimit: 8,
	ankiCardSections: '',
	accentColor: 'blue',
	showCover: true,
	showHistory: true,
	extraInstructions: '',
	distillConcurrency: 3,
	danmakuSampleLimit: 600,
	linkTimestamps: true,
	writeGenerationNotes: true,
	autoCopySummary: false,
	fileNameTemplate: DEFAULT_FILE_NAME_TEMPLATE,
	extraBody: '',
	compatMode: 'auto',
};
