/** 中文文案（键的来源，en.ts 必须提供相同键集） */
export const zh = {
	// 通用
	cancel: '取消',
	cancelledMsg: '任务已取消',
	unknownDate: '未知',
	untitledAuthor: '未知作者',

	// 命令与入口
	ribbonTooltip: '打开 AI 总结',
	cmdOpenView: '打开 AI 总结页面',
	cmdClipboard: '总结剪贴板中的 Bilibili 链接',
	cmdResummarizeNote: '重新总结当前笔记',
	noticeClipboardEmpty: '剪贴板中没有可用的链接',
	noticeClipboardReadFail: '无法读取剪贴板，请手动粘贴',

	// 视图
	viewTitle: 'AI 视频总结',
	viewHint:
		'粘贴 Bilibili 视频链接或 BV 号（可一次粘贴多个链接批量总结），自动获取字幕并生成结构化总结，保存为 Markdown 笔记。',
	btnStart: '开始总结',
	btnCancelTask: '取消总结',
	btnSave: '保存到 vault',
	previewLabel: '生成结果预览',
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
	statusDoneFull: '总结完成',
	statusSavedTemplate: '总结完成，已保存到 {{path}}',
	statusCancelledSave: '总结完成（已取消保存）',
	metaAuthor: '作者',
	metaDuration: '时长',
	metaPublish: '发布',
	metaBvid: 'BV 号',
	metaSubtitle: '字幕',
	metaLink: '链接',
	subtitleInfoTemplate: '{{doc}}（{{count}} 条）',
	subtitleInfoPlainTemplate: '{{count}} 条',
	pageLabel: '分P',
	trackLabel: '轨道',
	chipAiSuffix: '· AI',
	chipCcSuffix: '· CC',
	errEmptyInput: '请输入 Bilibili 视频链接或 BV 号',
	errEmptyInputStatus: '请输入视频链接或 BV 号',
	errConfigPrefix: '请先完成 AI API 配置：',
	errSavePrefix: '保存失败：',
	noticeSavedTemplate: 'AI 总结已保存到 {{path}}',
	noticeSaveCancelled: '已取消保存',
	chunkedNote: '字幕较长（共 {{count}} 段），已分段提炼要点后汇总生成。',
	errPageNoSubtitle: '该分P没有可用字幕（可能尚未生成 CC/AI 字幕）',

	// 批量总结
	batchProgressTemplate: '（{{current}}/{{total}}）',
	batchDone: '批量总结完成：{{ok}}/{{total}} 成功',
	batchFailuresTemplate: '以下视频处理失败：\n{{list}}',

	// 流式输出
	settingsStreamOutput: '流式输出',
	settingsStreamOutputDesc: '总结逐步显示生成内容（需服务商支持流式接口；不支持时自动回退为整体返回）',

	// 弹幕
	statusDanmaku: '获取弹幕…',
	danmakuSectionHeader: '【以下是观众弹幕采样，仅作为观众反应的补充参考，不要当作视频内容或字幕】',
	danmakuFailedNote: '弹幕获取失败，本次总结未包含弹幕信息。',
	errDanmakuRequest: '弹幕获取失败',
	errDanmakuEmpty: '弹幕内容为空（接口结构可能已变更，或视频没有弹幕）',

	// Cookie 检测
	settingsCheckCookie: '测试 Cookie',
	settingsCheckCookieDesc: '校验已配置的 Bilibili Cookie 是否为有效登录态',
	noticeCookieOk: 'Cookie 有效：已登录',
	noticeCookieInvalid: 'Cookie 无效或未登录',
	noticeCookieEmpty: '请先在上方填写 Bilibili Cookie',

	// 会话历史
	historyTitle: '本次会话历史',

	// 批量队列面板
	queueTitle: '批量队列',
	queuePending: '待处理',
	queueRunning: '进行中',
	queueRetryHint: '点击重试',

	// 更新弹窗（批量）
	existingApplyAll: '本批次内不再询问',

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
	profileNewName: '档案',
	defaultProfileName: '默认',
	noticeProfileLast: '至少保留一个档案',

	// 弹窗
	conflictTitle: '文件已存在',
	conflictPrompt: '目标文件已存在，选择保存方式：',
	btnOverwriteSave: '覆盖保存',
	btnTimestampSave: '追加时间戳保存',
	existingTitle: '发现已有总结',
	existingPromptTemplate: '该视频已有 {{count}} 份总结，最新一份：',
	existingOverwriteWarning: '更新将覆盖笔记正文（手写批注会被移除）；原 created 时间与旧标签会保留',
	btnUpdateLatest: '更新最新一份',
	btnNewFile: '另存为新文件',

	// 保存与笔记
	notePrefix: '注意：',
	tagsHeading: '标签',
	coverAlt: '封面',
	errFolderOccupied: '输出目录路径被同名文件占用：{{path}}',
	errNoUniqueName: '无法生成不冲突的保存文件名，请清理输出目录后重试',

	// Bilibili 服务
	errInputEmpty: '请输入 Bilibili 视频链接或 BV 号',
	errB23Resolve: 'b23.tv 短链解析失败',
	errB23NotVideo: '短链未指向 Bilibili 视频页面，无法解析 BV 号',
	errNoBvid: '无法从输入中解析出 BV 号，请粘贴完整的视频链接或纯 BV 号',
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
	llmDistillUserTemplate:
		'以下是视频《{{title}}》字幕的第 {{index}}/{{total}} 部分。请用{{language}}提炼该部分要点：每条一行，以“- ”开头，保留关键数据、名词与结论。\n\n{{chunk}}',
	llmChunkedPrefix:
		'【字幕较长，以下是对其按顺序分段提炼后的要点汇总，请基于这些要点生成最终总结】',
	llmTestUser: '请只回复两个字：成功',

	// 设置页
	settingsGeneral: '通用',
	settingsUiLanguage: '界面语言',
	settingsUiLanguageDesc: '切换设置页与总结页面的文案；命令名称等需重启 Obsidian 后完全生效',
	settingsApi: 'API 服务',
	settingsBaseUrl: 'API base URL',
	settingsBaseUrlDesc: 'OpenAI 兼容接口地址，可填写任意兼容服务商的地址',
	settingsApiKey: 'API 密钥',
	settingsApiKeyDesc: '仅保存在本地 data.json，不会上传或在日志中输出',
	settingsApiKeyPlaceholder: '在此粘贴 API 密钥',
	settingsModel: '模型',
	settingsModelDesc: '模型名称，需与服务商提供的模型 ID 一致',
	settingsTemperature: 'Temperature',
	settingsTemperatureDesc: '采样温度，0-2，默认 0.3',
	settingsMaxTokens: 'Max tokens',
	settingsMaxTokensDesc: '单次回复最大 token 数，0 表示不限制',
	settingsTimeout: 'Timeout（秒）',
	settingsTimeoutDesc: '单次 AI 请求超时时间',
	settingsTestApi: '测试 API 连接',
	settingsTestApiDesc: '发送一个极小请求验证 API 地址、密钥与模型配置',
	btnTest: '测试',
	btnTesting: '测试中…',
	noticeTestOk: 'API 连接成功，模型回复：{{reply}}',
	noticeTestFail: 'API 连接失败：',
	settingsSummary: '总结设置',
	settingsPrompt: '总结提示词模板',
	settingsPromptDesc:
		'支持占位符：{{title}} 视频标题、{{author}} 作者、{{language}} 语言、{{subtitle}} 字幕内容、{{url}} 视频链接、{{bvid}} BV 号、{{duration}} 时长、{{pubdate}} 发布日期',
	settingsSummaryLang: '总结语言',
	settingsSummaryLangDesc: '生成总结使用的语言',
	settingsSubtitlePrefs: '字幕语言优先级',
	settingsSubtitlePrefsDesc: '逗号分隔的语言代码，按优先级匹配；留空则使用第一条可用字幕',
	settingsDanmaku: '弹幕辅助总结',
	settingsDanmakuDesc: '拉取视频弹幕采样后作为补充材料提供给模型（实验性；弹幕仅作观众反应参考，不当作视频内容）',
	settingsOutput: '输出',
	settingsOutputDir: '输出目录',
	settingsOutputDirDesc: '相对 vault 根目录，不存在时自动创建；留空保存到根目录',
	settingsFrontmatter: '写入 frontmatter',
	settingsFrontmatterDesc: '在笔记开头写入视频元数据（标题、链接、作者等）',
	settingsEmbedCover: '嵌入封面图',
	settingsEmbedCoverDesc: '在笔记标题下方嵌入视频封面（远程图片，阅读视图需联网加载）',
	settingsAutoSave: '自动保存',
	settingsAutoSaveDesc: '总结完成后自动保存到 vault；关闭后需手动点击“保存到 vault”',
	settingsOpenAfterSave: '保存后打开笔记',
	settingsOpenAfterSaveDesc: '保存成功后在新标签页打开笔记；批量总结期间始终不打开，避免刷出大量标签页',
	settingsConflict: '文件冲突策略',
	settingsConflictDesc: '目标文件已存在时的处理方式',
	conflictOverwrite: '覆盖',
	conflictTimestamp: '追加时间戳',
	conflictAsk: '询问',
	settingsBilibili: 'Bilibili',
	settingsCookie: 'Bilibili cookie（可选）',
	settingsCookieDesc:
		'粘贴浏览器请求头中的 cookie 字符串，用于获取 AI 字幕等需要登录态的内容；仅保存在本地，不配置也可使用',
	settingsCookiePlaceholder: '粘贴浏览器中的 cookie 请求头内容',

	// 输入校验
	validationNumber: '请输入有效数字',
	validationInteger: '请输入整数',
	validationMaxTemplate: '不能大于 {{max}}',
	validationMinTemplate: '不能小于 {{min}}',
	validationUrl: '应以 http:// 或 https:// 开头（通常以 /v1 结尾）',
};

export type Messages = typeof zh;
