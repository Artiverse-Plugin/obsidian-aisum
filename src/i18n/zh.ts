/** 中文文案（键的来源，en.ts 必须提供相同键集） */
export const zh = {
	// 通用
	cancel: '取消',
	cancelledMsg: '任务已取消',
	unknownDate: '未知',
	untitledAuthor: '未知作者',
	/** 总结语言留空时的运行时默认与设置页占位提示 */
	summaryLanguageDefault: '中文',
	/** Anki 章节关键词留空时的占位提示 */
	ankiSectionsPlaceholder: 'Key concepts',
	/** 笔记标签留空时的默认占位（含默认标签参数） */
	defaultNoteTags: 'ai-summary, bilibili, {{tag}}',
	/** 重试工具的不可达兜底文案 */
	retryFailed: '重试失败',

	// 命令与入口
	ribbonTooltip: '打开 AI 总结',
	cmdOpenView: '打开 AI 总结页面',
	cmdClipboard: '总结剪贴板中的 Bilibili 链接',
	cmdResummarizeNote: '重新总结当前笔记',
	cmdLinksInNote: '批量总结当前笔记中的视频链接',
	noticeNoLinksInNote: '当前笔记正文中没有找到视频链接',
	noticeClipboardEmpty: '剪贴板中没有可用的链接',
	noticeClipboardReadFail: '无法读取剪贴板，请手动粘贴',

	// 视图
	viewTitle: 'AI 视频总结',
	viewHint:
		'粘贴 Bilibili 视频链接或 BV 号（可一次粘贴多个链接批量总结），自动获取字幕并生成结构化总结，保存为 Markdown 笔记。',
	btnStart: '开始总结',
	btnCancelTask: '取消总结',
	btnSave: '保存到 vault',
	btnEditTranscript: '编辑字幕',
	btnCopy: '复制',
	btnOpenNote: '打开笔记',
	previewLabel: '生成结果',
	resultModelTemplate: '模型 {{model}}',
	noticeCopied: '总结已复制到剪贴板',
	noticeCopyFail: '复制失败：无法访问剪贴板',
	statusIdle: '待输入',
	statusParse: '解析输入…',
	statusMetadata: '获取视频元数据…',
	statusSubtitle: '获取字幕…',
	statusSummarize: '总结中…',
	statusSave: '保存中…',
	statusDone: '完成',
	statusCancelled: '已取消',
	statusFailed: '失败',
	statusSegmentTemplate: '（分段 {{current}}/{{total}}）',
	statusMergeTemplate: '（要点压缩 {{current}}/{{total}}）',
	statusFinalizing: '（汇总生成中）',
	costEstimateTemplate: '字幕较长：本次将分 {{chunks}} 段提炼要点并汇总，约 {{calls}} 次模型调用（每段提炼 + 汇总）',
	statusDoneFull: '总结完成',
	statusSavedTemplate: '总结完成，已保存到 {{path}}',
	statusCancelledSave: '总结完成（已取消保存）',
	metaBvid: 'BV 号',
	metaSubtitle: '字幕',
	metaLink: '链接',
	subtitleInfoTemplate: '{{doc}}（{{count}} 条）',
	subtitleInfoPlainTemplate: '{{count}} 条',
	pageLabel: '分P',
	trackLabel: '轨道',
	chipAiSuffix: '· AI',
	chipCcSuffix: '· CC',

	// 阶段步骤条
	stepParse: '解析',
	stepMetadata: '元数据',
	stepSubtitle: '字幕',
	stepSummarize: '总结',
	stepSave: '保存',

	// 结果卡片页脚统计
	statTokensTemplate: 'Tokens {{total}}（输入 {{prompt}} / 输出 {{completion}}）',
	statChunksTemplate: '字幕分 {{count}} 段',
	statLinesTemplate: '字幕 {{count}} 行',

	// 快捷设置（总结页内）
	quickSettingsTitle: '快捷设置',
	btnOpenSettings: '打开完整设置',
	noticeOpenSettingsFail: '当前环境无法直接打开设置页，请前往 设置 → 第三方插件 手动打开',
	errEmptyInput: '请输入 Bilibili 视频链接或 BV 号',
	errEmptyInputStatus: '请输入视频链接或 BV 号',
	errConfigPrefix: '请先完成 AI API 配置：',
	errSavePrefix: '保存失败：',
	noticeSavedTemplate: 'AI 总结已保存到 {{path}}',
	noticeSaveCancelled: '已取消保存',
	chunkedNote: '字幕较长（共 {{count}} 段），已分段提炼要点后汇总生成。',
	usageNote: '本次生成消耗 tokens：输入 {{prompt}} / 输出 {{completion}}，合计 {{total}}',
	chunkFailedNote:
		'有 {{count}} 段字幕提炼失败（重试后仍未成功），已跳过；总结可能缺少对应部分的内容。',
	mergeNote:
		'字幕很长（共 {{count}} 段）：分段要点合并后仍超出单次请求上限，又经过 {{levels}} 级压缩后才汇总，细节损失会更明显。',
	mergeOverflowNote:
		'内容极长：要点经过多级压缩后仍超出分段上限，最终总结可能不完整；可在设置中调大「分段字符上限」。',

	// 批量总结
	batchProgressTemplate: '（{{current}}/{{total}}）',
	batchDone: '批量总结完成：{{ok}}/{{total}} 成功',
	batchFailuresTemplate: '以下视频处理失败：\n{{list}}',

	// 流式输出
	settingsStreamOutput: '流式输出',
	settingsStreamOutputDesc: '总结逐步显示生成内容（需服务商支持流式接口；不支持时自动回退为整体返回）',

	// 自定义请求参数
	settingsExtraBody: '自定义请求参数',
	settingsExtraBodyDesc:
		'JSON 对象，随每次请求一并发送给服务商（如 thinking、top_p 等服务商专有参数）；不能覆盖 model、messages、stream、stream_options 与采样参数；随当前档案保存',

	// 弹幕
	statusDanmaku: '获取弹幕…',
	danmakuSectionHeader: '【以下是观众弹幕采样，仅作为观众反应的补充参考，不要当作视频内容或字幕】',
	chaptersSectionHeader: '【以下是 UP 主标注的视频章节时间轴，可在「章节要点」中直接对齐使用；与字幕内容冲突时以字幕为准】',
	danmakuFailedNote: '弹幕获取失败，本次总结未包含弹幕信息。',
	mergeFailedTrackNote: '合并字幕时 {{count}} 条轨道下载失败已跳过。',
	errDanmakuRequest: '弹幕获取失败',
	errDanmakuEmpty: '弹幕内容为空（接口结构可能已变更，或视频没有弹幕）',

	// Cookie 检测
	settingsCheckCookie: '测试 Cookie',
	settingsCheckCookieDesc: '校验已配置的 Bilibili Cookie 是否为有效登录态',
	noticeCookieOk: 'Cookie 有效：已登录',
	noticeCookieInvalid: 'Cookie 无效或未登录',
	noticeCookieEmpty: '请先在上方填写 Bilibili Cookie',

	// 批量队列面板
	queueTitle: '批量队列',
	queueSummaryTemplate: '{{done}}/{{total}} 已完成',
	queueFailedCount: '失败 {{count}}',
	queuePending: '待处理',
	queueRunning: '进行中',
	queueRetryHint: '点击重试',
	queueRetryAll: '重试全部失败项（{{count}}）',
	queueResume: '恢复队列：继续上次未完成的 {{count}} 项',

	// LLM 附加指令
	extraInstructionsHeader: '附加要求（在上述结构中一并满足）：',

	// 更新弹窗（批量）
	existingApplyAll: '本批次内不再询问',
	existingPreviewOldLabel: '当前总结（更新前）',
	existingPreviewNewLabel: '新总结（更新后）',
	existingPreviewNoMarker: '旧笔记没有插件生成的正文区域标记：更新将整篇覆盖，手写内容会丢失（更新后即带标记，之后的更新只替换正文区域）',

	// 流式
	errStreamIdleTimeout: '流式响应超过 {{seconds}} 秒无数据，连接已中断。可稍后重试或在设置中调大 Timeout',

	// 笔记标签
	settingsNoteTags: '笔记标签',
	settingsNoteTagsDesc: '逗号分隔；留空时按界面语言使用默认标签',
	defaultVideoTag: '视频笔记',

	// Anki 导出
	btnAnki: '导出 Anki',
	noticeAnkiSaved: 'Anki 卡片已导出到 {{path}}（分隔符 Pipe，可在 Anki 导入）',
	noticeAnkiEmpty: '未在总结中找到「关键概念」内容，无法生成卡片',
	errAnkiPrefix: 'Anki 导出失败：',

	// 最近总结面板
	historyTitle: '最近总结',
	historyCountTemplate: '共 {{count}} 条',
	historySearchPlaceholder: '搜索标题或 BV 号',
	historySortTime: '按时间排序',
	historySortTokens: '按用量排序',
	historyTokensTemplate: '{{total}} tokens',
	historyNoMatch: '无匹配条目',

	// 手动转写模式
	modeVideo: '视频链接',
	modeManual: '手动转写',
	manualTranscriptPlaceholder: '粘贴字幕 / 转写文本（支持时间戳行）…',
	manualTitlePlaceholder: '标题（可选，默认「手动转写总结」）',
	manualUrlPlaceholder: '视频链接（可选，用于时间戳跳转）',
	manualDefaultTitle: '手动转写总结',
	manualTrackDoc: '手动转写',
	errEmptyTranscript: '请粘贴字幕或转写文本',

	// Provider 档案
	settingsActiveProvider: 'API 档案',
	settingsProvidersDesc: '维护多套 API 配置快速切换；下方字段编辑仅作用于当前档案',
	profileNew: '新建档案',
	profileDelete: '删除当前档案',
	profileLocalOllama: '新建 Ollama 本地档案（字幕不出本机）',
	profileLocalLmstudio: '新建 LM Studio 本地档案（字幕不出本机）',
	profilePresetNone: '不绑定（保持当前预设）',
	profileNewName: '档案',
	noticeProfileLast: '至少保留一个档案',

	// 弹窗（已有总结询问）
	existingTitle: '发现已有总结',
	existingPromptTemplate: '该视频已有 {{count}} 份总结，最新一份：',
	existingOverwriteWarning:
		'更新只替换插件生成的正文，标记之外的手写内容与自定义属性会保留；0.3.x 及更早生成的笔记没有标记，更新时整篇覆盖。原 created 时间与旧标签始终保留',
	btnUpdateLatest: '更新最新一份',
	btnNewFile: '另存为新文件',

	// 保存与笔记
	notePrefix: '注意：',
	generationNotesLabel: '生成说明',
	transcriptAppendixHeading: '原始字幕',
	transcriptAppendixLabel: '字幕全文（共 {{count}} 行，点击展开）',
	transcriptFileTitleSuffix: '字幕',
	noticeTranscriptFail: '字幕文件保存失败：',
	noticeNoteMissing: '笔记不存在或已被移动：{{path}}',
	tagsHeading: '标签',
	coverAlt: '封面',
	errFolderOccupied: '输出目录路径被同名文件占用：{{path}}',
	errNoUniqueName: '无法生成不冲突的保存文件名，请清理输出目录后重试',

	// Bilibili 服务
	errInputEmpty: '请输入 Bilibili 视频链接或 BV 号',
	errB23Resolve: 'b23.tv 短链解析失败',
	errB23NotVideo: '短链未指向 Bilibili 视频页面，无法解析 BV 号',
	errNoBvid: '无法从输入中解析出 BV 号，请粘贴完整的视频链接或纯 BV 号',
	errNoTranscriptAppendix:
		'当前笔记没有可用的「原始字幕」附录；将「原始字幕保存」设为「笔记附录（折叠）」并重新总结后即可使用此入口',
	errBiliNetwork: 'Bilibili 网络请求失败',
	errBiliPageRequest: '视频页面请求失败',
	errSubtitleDownload: '字幕内容下载失败',
	errBiliUnparseable: 'Bilibili 接口返回了无法解析的内容（HTTP {{status}}）',
	errBiliHttp: 'Bilibili 接口请求失败（HTTP {{status}}）',
	errRiskControl: '触发 Bilibili 风控，请求被拦截。请稍后重试，或在设置中配置 Bilibili Cookie 后再试',
	errVideoNotFound: '视频不存在或已被删除',
	errVideoPrivate: '视频仅 UP 主自己可见，无法获取',
	errBiliBadRequest: 'Bilibili 接口请求错误{{message}}',
	errBiliGeneric: 'Bilibili 接口返回错误（code={{code}}）{{message}}',
	messageSuffix: '：',
	errMetaParseApi: '无法从 Bilibili 接口返回中解析视频元数据，接口结构可能已变更',
	errBiliPageBlocked: '视频页面返回内容异常，可能被风控拦截',
	errMetaParsePage: '无法从视频页面解析视频元数据，页面结构可能已变更',
	errBiliBothFailed: '{{api}}；页面解析兜底也失败：{{page}}',
	errNoSubtitle:
		'未找到可用字幕。可能原因：视频没有 CC 字幕；AI 字幕需要登录态（可在设置中配置 Bilibili Cookie 后重试）；或接口未返回字幕列表。',
	errTrackPick: '字幕轨道选择失败，接口返回数据异常',
	errSubtitleEmpty: '字幕内容为空（接口结构可能已变更或字幕尚未生成）',
	errPageNotFound: '未找到指定的分P：P{{page}}（该视频共 {{total}} 个分P）',

	// LLM 服务
	errNoBaseUrl: '未配置 API Base URL，请在插件设置中填写',
	errNoApiKey: '未配置 API Key，请在插件设置中填写',
	errNoModel: '未配置 Model，请在插件设置中填写',
	errModelsEmpty: '服务商未返回任何模型',
	errLlmNetwork: 'AI 接口网络请求失败',
	errTimeout: '请求超时（{{seconds}} 秒），可在设置中调大 Timeout',
	errAuth: '认证失败（{{status}}）：API Key 无效或无权限{{message}}',
	errNotFound404: '接口不存在（404）：请检查 API Base URL 是否正确（通常应以 /v1 结尾）{{message}}',
	errRateLimit: '请求过于频繁或额度不足（429）{{message}}',
	errServer: 'AI 服务端错误（{{status}}），请稍后重试{{message}}',
	errLlmStatus: 'AI 接口返回错误状态 {{status}}{{message}}',
	errLlmUnparseable: 'AI 接口返回了无法解析的内容（HTTP {{status}}）：{{body}}',
	errEmptyContentServer: '模型返回内容为空：{{message}}',
	errEmptyContent: '模型返回内容为空，请检查模型名称是否正确',
	errSubtitleEmptyLlm: '字幕内容为空，无法总结',
	errDistillEmpty: '分段提炼结果为空，无法汇总',
	llmSystemSummary:
		'你是专业的视频内容总结助手。只基于提供的资料进行总结，不要编造信息；资料不足时明确标注“（字幕中未提及）”。',
	llmSystemDistill: '你是视频字幕要点提取助手。只基于提供的字幕内容提炼要点，不要编造信息，不要添加主观评价。',
	llmSystemCondense:
		'你是视频字幕要点的压缩助手。把给出的要点合并压缩：合并重复内容、去掉次要细节，保留关键数据、名词、结论与 [mm:ss] 时间标注；不要编造信息，不要添加主观评价。',
	llmDistillUserTemplate:
		'以下是视频《{{title}}》字幕的第 {{index}}/{{total}} 部分。请用{{language}}提炼该部分要点：每条一行，以“- ”开头，保留关键数据、名词与结论。\n\n{{chunk}}',
	llmDistillRangeHint:
		'这一部分对应视频中的 {{from}} 到 {{to}}。请为每条要点标注它在视频中出现的时间，格式为 [mm:ss]，直接取用字幕行里的时间戳，不要推测。',
	llmCondenseUserTemplate:
		'以下是视频《{{title}}》字幕要点的第 {{index}}/{{total}} 部分（它们已经是提炼后的要点，带有 [mm:ss] 时间标注）。请用{{language}}把它们压缩为更少的要点：每条一行，以“- ”开头，保留各要点原有的时间标注。\n\n{{chunk}}',
	llmChunkedPrefix:
		'【字幕较长，以下是按时间顺序分段提炼后的要点汇总；其中 [mm:ss] 是该要点在视频中的出现时间，「章节要点」可直接采用这些时间标注，不要编造其他时间戳。请基于这些要点生成最终总结】',
	llmTestUser: '请只回复两个字：成功',

	// 设置页
	settingsGeneral: '通用',
	settingsUiLanguage: '界面语言',
	settingsUiLanguageDesc: '切换设置页与总结页面的文案；命令名称等需重启 Obsidian 后完全生效',
	settingsApi: 'API 服务',
	settingsBaseUrl: 'API base URL',
	settingsBaseUrlDesc: 'OpenAI 兼容接口地址，可填写任意兼容服务商的地址',
	settingsApiKey: 'API 密钥',
	settingsApiKeyDesc:
		'仅保存在本地 data.json，除发送给你配置的 API 服务商外不会上传，也不写入日志。注意：开启 Obsidian Sync 等同步工具时，data.json 可能被同步到其他设备',
	settingsApiKeyPlaceholder: '在此粘贴 API 密钥',
	settingsModel: '模型',
	settingsModelDesc: '模型名称，需与服务商提供的模型 ID 一致',
	settingsCompatMode: '模型兼容模式',
	settingsCompatModeDesc:
		'部分模型拒绝 temperature，或要求用 max_completion_tokens 表示输出上限。自动：按模型名判断（o 系 / gpt-5 系按推理模型处理），服务商返回 400 指出参数不受支持时自动调整并重试；也可手动指定；随当前档案保存',
	compatAuto: '自动（按模型名判断）',
	compatStandard: '标准（发送 temperature 与 max_tokens）',
	compatReasoning: '推理模型（省略 temperature，用 max_completion_tokens）',
	settingsFetchModels: '获取模型列表',
	settingsModelChoicesDesc: '从服务商获取到 {{count}} 个模型；右侧按钮切回手动输入',
	btnManualModel: '切换为手动输入模型 ID',
	noticeModelsFail: '获取模型列表失败：',
	settingsTemperature: 'Temperature',
	settingsTemperatureDesc: '采样温度，0-2，默认 0.3；随当前档案保存',
	settingsMaxTokens: 'Max tokens',
	settingsMaxTokensDesc: '单次回复最大 token 数，0 表示不限制；随当前档案保存',
	settingsTimeout: 'Timeout（秒）',
	settingsTimeoutDesc: '单次 AI 请求超时时间；随当前档案保存',
	settingsTestApi: '测试 API 连接',
	settingsTestApiDesc: '发送一个极小请求验证 API 地址、密钥与模型配置',
	btnTest: '测试',
	btnTesting: '测试中…',
	noticeTestOk: 'API 连接成功，模型回复：{{reply}}',
	noticeTestFail: 'API 连接失败：',
	settingsSummary: '总结设置',
	settingsActivePreset: '提示词预设',
	settingsPresetsDesc: '多套提示词模板快速切换；下方模板编辑仅作用于当前预设',
	presetNew: '新建预设',
	presetDelete: '删除预设',
	presetNewName: '预设',
	noticePresetLast: '至少保留一个提示词预设',
	presetRestoreDefault: '恢复内置默认模板',
	settingsPrompt: '总结提示词模板',
	settingsPromptDesc:
		'支持占位符：{{title}} 视频标题、{{author}} 作者、{{language}} 语言、{{subtitle}} 字幕内容、{{url}} 视频链接、{{bvid}} BV 号、{{duration}} 时长、{{pubdate}} 发布日期',
	settingsExtraInstructions: '附加指令',
	settingsExtraInstructionsDesc:
		'追加在提示词模板之后的补充要求（如“控制在 500 字以内”“用表格对比”），无需改动模板；留空则不追加',
	settingsExtraInstructionsPlaceholder: '例如：总结控制在 500 字以内；关键对比用表格呈现',
	settingsSummaryLang: '总结语言',
	settingsSummaryLangDesc: '生成总结使用的语言',
	settingsSubtitlePrefs: '字幕语言优先级',
	settingsSubtitleMerge: '字幕轨道合并',
	settingsSubtitleMergeDesc: '开启后按语言优先级选取多条轨道，按时间轴对齐去重后合并总结（AI 字幕与人工字幕常互补）',
	subtitleMergeOff: '关闭（单轨道）',
	subtitleMergeOn: '合并多轨道',
	settingsSubtitlePrefsDesc: '逗号分隔的语言代码，按优先级匹配；留空则使用第一条可用字幕',
	settingsDanmaku: '弹幕辅助总结',
	settingsDanmakuDesc: '拉取视频弹幕采样后作为补充材料提供给模型（实验性；弹幕仅作观众反应参考，不当作视频内容）',
	settingsDanmakuLimit: '弹幕采样条数',
	settingsDanmakuLimitDesc: '弹幕辅助总结时提供的弹幕上限（50-2000）；条数越多，消耗的 token 越多',
	settingsOutput: '输出',
	settingsOutputDir: '输出目录',
	settingsOutputDirDesc: '相对 vault 根目录，不存在时自动创建；支持日期变量 {{year}}/{{month}}/{{date}}；留空保存到根目录',
	settingsFileNameTemplate: '文件名模板',
	settingsFileNameTemplateDesc:
		'笔记文件名的组成；支持 {{bvid}}、{{title}}、{{author}}、{{year}}、{{month}}、{{date}}（保存日期）、{{pubdate}}（发布日期）。手动转写没有 BV 号，固定用标题命名',
	settingsFrontmatter: '写入 frontmatter',
	settingsFrontmatterDesc: '在笔记开头写入视频元数据（标题、链接、作者等）',
	settingsEmbedCover: '嵌入封面图',
	settingsEmbedCoverDesc: '在笔记标题下方嵌入视频封面（远程图片，阅读视图需联网加载）',
	settingsWriteNotes: '笔记写入生成说明',
	settingsWriteNotesDesc: '将分段情况、token 用量等说明写入笔记正文；关闭后这些信息仅在总结页展示',
	settingsAutoSave: '自动保存',
	settingsAutoSaveDesc: '总结完成后自动保存到 vault；关闭后需手动点击“保存到 vault”',
	settingsOpenAfterSave: '保存后打开笔记',
	settingsOpenAfterSaveDesc: '保存成功后在新标签页打开笔记；批量总结期间始终不打开，避免刷出大量标签页',
	settingsConflict: '文件冲突策略',
	settingsConflictDesc:
		'检测到同视频已有总结时：覆盖 = 直接更新最新一份；询问 = 弹窗选择更新或另存；追加时间戳 = 不询问，直接另存为新文件',
	conflictOverwrite: '覆盖',
	conflictTimestamp: '追加时间戳',
	conflictAsk: '询问',
	settingsTranscript: '原始字幕保存',
	settingsTranscriptDesc: '总结保存时如何处置原始字幕文本：不保存 / 作为折叠附录写入笔记 / 在输出目录生成伴生字幕文件',
	transcriptOff: '不保存',
	transcriptAppendix: '笔记附录（折叠）',
	transcriptFile: '伴生字幕文件',
	settingsBatchConcurrency: '批量并发数',
	settingsBatchConcurrencyDesc: '批量总结时同时处理的视频数；并发越高越快，但更易触发服务商限流',
	settingsChunkCharLimit: '分段字符上限',
	settingsChunkCharLimitDesc: '长字幕按行边界切分的单块字符上限；模型上下文更大时可调高（1000-100000）',
	settingsDistillConcurrency: '分段提炼并发数',
	settingsDistillConcurrencyDesc: '长字幕分段提炼时同时发起的请求数（1-5）；容易被服务商限流时调低',
	distillSequential: '1（顺序处理）',
	settingsLinkTimestamps: '时间戳跳转链接',
	settingsLinkTimestampsDesc: '将总结中行首的时间戳转换为可点击的视频跳转链接；关闭则保留纯文本时间戳',
	settingsAutoCopy: '自动复制总结',
	settingsAutoCopyDesc: '总结生成后自动将总结 Markdown 复制到剪贴板，便于粘贴到其他应用',
	settingsHistoryLimit: '历史记录条数',
	settingsHistoryLimitDesc: '总结页「最近总结」面板显示的条目数（1-50）',
	settingsAnkiSections: 'Anki 卡片章节',
	settingsAnkiSectionsDesc: '导出 Anki 时解析问答卡的章节标题关键词（逗号分隔）；留空使用「关键概念 / Key concepts」',
	batchConcurrencySequential: '1（顺序处理）',
	settingsPage: '总结页面',
	settingsAccent: '强调色',
	settingsAccentDesc: '总结页按钮、进度与选中态使用的主题色；“跟随主题”使用 Obsidian 外观设置中的强调色',
	accentAuto: '跟随 Obsidian 主题',
	accentBlue: '蓝色',
	accentIndigo: '靛蓝',
	accentPurple: '紫色',
	accentTeal: '青色',
	settingsShowCover: '显示视频封面',
	settingsShowCoverDesc: '总结页的视频信息卡片显示封面缩略图（远程图片，从 Bilibili 图片 CDN 加载）',
	settingsShowHistory: '显示最近总结面板',
	settingsShowHistoryDesc: '在总结页底部列出最近的总结笔记，点击可打开或重新总结；条目数见「历史记录条数」',
	settingsBilibili: 'Bilibili',
	settingsCookie: 'Bilibili cookie（可选）',
	settingsCookieDesc:
		'粘贴浏览器请求头中的 cookie 字符串，用于获取 AI 字幕等需要登录态的内容；仅保存在本地 data.json（开启同步工具时可能被同步），不配置也可使用',
	settingsCookiePlaceholder: '粘贴浏览器中的 cookie 请求头内容',

	// 输入校验
	validationNumber: '请输入有效数字',
	validationInteger: '请输入整数',
	validationMaxTemplate: '不能大于 {{max}}',
	validationMinTemplate: '不能小于 {{min}}',
	validationUrl: '应以 http:// 或 https:// 开头（通常以 /v1 结尾）',
	validationExtraBody: '请输入合法的 JSON 对象，例如 {"thinking": {"type": "disabled"}}',
	validationExtraBodyReserved: '不能覆盖由插件管理的字段：{{keys}}',
	validationFileNameTemplate: '文件名模板不能为空',
};

export type Messages = typeof zh;
