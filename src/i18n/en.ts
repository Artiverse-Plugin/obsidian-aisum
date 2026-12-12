import type { Messages } from './zh';

/** English messages; every key must mirror zh.ts (enforced by the Messages type) */
export const en: Messages = {
	// Common
	cancel: 'Cancel',
	cancelledMsg: 'Task cancelled',
	unknownDate: 'Unknown',
	untitledAuthor: 'Unknown author',
	/** Runtime default and settings placeholder when summary language is empty */
	summaryLanguageDefault: '中文',
	/** Placeholder for Anki section keywords when empty */
	ankiSectionsPlaceholder: 'Key concepts',
	/** Default placeholder for note tags (with default tag param) */
	defaultNoteTags: 'ai-summary, bilibili, {{tag}}',
	/** Unreachable fallback text of the retry helper */
	retryFailed: 'Retry failed',

	// Commands & entries
	ribbonTooltip: 'Open AI Summary',
	cmdOpenView: 'Open AI summary view',
	cmdClipboard: 'Summarize Bilibili link from clipboard',
	cmdResummarizeNote: 'Re-summarize the current note',
	cmdLinksInNote: 'Batch-summarize video links in the current note',
	noticeNoLinksInNote: 'No video links found in the current note',
	noticeClipboardEmpty: 'No usable link found in the clipboard',
	noticeClipboardReadFail: 'Could not read the clipboard; paste the link manually',

	// View
	viewTitle: 'AI Video Summary',
	viewHint:
		'Paste one or more Bilibili video links or BV ids; the plugin fetches subtitles, generates structured summaries in batches and saves them as Markdown notes.',
	btnStart: 'Summarize',
	btnCancelTask: 'Cancel',
	btnSave: 'Save to vault',
	btnEditTranscript: 'Edit transcript',
	btnCopy: 'Copy',
	btnOpenNote: 'Open note',
	previewLabel: 'Result',
	resultModelTemplate: 'Model {{model}}',
	noticeCopied: 'Summary copied to the clipboard',
	noticeCopyFail: 'Copy failed: the clipboard is not accessible',
	statusIdle: 'Idle',
	statusParse: 'Parsing input…',
	statusMetadata: 'Fetching video metadata…',
	statusSubtitle: 'Fetching subtitles…',
	statusSummarize: 'Summarizing…',
	statusSave: 'Saving…',
	statusDone: 'Done',
	statusCancelled: 'Cancelled',
	statusFailed: 'Failed',
	statusSegmentTemplate: '(segment {{current}}/{{total}})',
	statusMergeTemplate: '(condensing key points {{current}}/{{total}})',
	statusFinalizing: '(writing the final summary)',
	costEstimateTemplate: 'Long transcript: this run will distill {{chunks}} segments and summarize them, about {{calls}} model calls (one per segment plus the final summary)',
	statusDoneFull: 'Summary ready',
	statusSavedTemplate: 'Summary ready, saved to {{path}}',
	statusCancelledSave: 'Summary ready (save cancelled)',
	metaBvid: 'BV id',
	metaSubtitle: 'Subtitles',
	metaLink: 'Link',
	subtitleInfoTemplate: '{{doc}} ({{count}} lines)',
	subtitleInfoPlainTemplate: '{{count}} lines',
	pageLabel: 'Parts',
	trackLabel: 'Tracks',
	chipAiSuffix: '· AI',
	chipCcSuffix: '· CC',

	// Stage stepper
	stepParse: 'Parse',
	stepMetadata: 'Metadata',
	stepSubtitle: 'Subtitles',
	stepSummarize: 'Summarize',
	stepSave: 'Save',

	// Result footer stats
	statTokensTemplate: 'Tokens {{total}} (input {{prompt}} / output {{completion}})',
	statChunksTemplate: '{{count}} subtitle segments',
	statLinesTemplate: '{{count}} subtitle lines',

	// Quick settings (inside the summary view)
	quickSettingsTitle: 'Quick settings',
	btnOpenSettings: 'Open full settings',
	noticeOpenSettingsFail:
		'The settings page cannot be opened directly here; open Settings → Community plugins manually',
	errEmptyInput: 'Enter a Bilibili video link or BV id',
	errEmptyInputStatus: 'Enter a video link or BV id',
	errConfigPrefix: 'Complete the AI API configuration: ',
	errSavePrefix: 'Save failed: ',
	noticeSavedTemplate: 'AI summary saved to {{path}}',
	noticeSaveCancelled: 'Save cancelled',
	chunkedNote:
		'The subtitle is long ({{count}} segments); key points were distilled per segment and merged into the final summary.',
	usageNote:
		'Token usage for this summary: {{prompt}} input / {{completion}} output, {{total}} total',
	chunkFailedNote:
		'{{count}} subtitle segment(s) failed to distill even after retries and were skipped; the summary may be missing their content.',
	mergeNote:
		'The subtitle is very long ({{count}} segments): the distilled key points still exceeded the single-request limit, so they were condensed {{levels}} more time(s) before the final summary; expect more detail loss.',
	mergeOverflowNote:
		'The content is extremely long: the key points still exceed the segment limit after multiple condensing passes, so the final summary may be incomplete; raise "Segment char limit" in the settings.',

	// Batch summarization
	batchProgressTemplate: '({{current}}/{{total}})',
	batchDone: 'Batch complete: {{ok}}/{{total}} succeeded',
	batchFailuresTemplate: 'The following videos failed:\n{{list}}',

	// Streaming output
	settingsStreamOutput: 'Streaming output',
	settingsStreamOutputDesc:
		'Show the summary as it is generated (requires a streaming-capable provider; falls back to a single response automatically)',

	// Custom request body
	settingsExtraBody: 'Custom request parameters',
	settingsExtraBodyDesc:
		'A JSON object sent with every request (provider-specific parameters such as thinking or top_p); cannot override model, messages, stream, stream_options or the sampling parameters; saved per profile',

	// Danmaku
	statusDanmaku: 'Fetching danmaku…',
	danmakuSectionHeader:
		'[Below is a sample of viewer danmaku (bullet comments). Use it only as supplementary context about viewer reactions; do not treat it as video content or subtitles]',
	chaptersSectionHeader:
		'[Below is the uploader-provided video chapter timeline; you may align the chapter notes section with it directly. When it conflicts with the subtitles, follow the subtitles]',
	danmakuFailedNote: 'Failed to fetch danmaku; this summary does not include danmaku information.',
	mergeFailedTrackNote: '{{count}} subtitle track(s) failed to download during merge and were skipped.',
	errDanmakuRequest: 'Failed to fetch danmaku',
	errDanmakuEmpty: 'Danmaku content is empty (the API structure may have changed, or the video has none)',

	// Cookie check
	settingsCheckCookie: 'Test cookie',
	settingsCheckCookieDesc: 'Verify whether the configured Bilibili cookie is a valid login',
	noticeCookieOk: 'Cookie is valid: logged in',
	noticeCookieInvalid: 'Cookie is invalid or not logged in',
	noticeCookieEmpty: 'Fill in the Bilibili cookie above first',

	// Session history → Recent summaries
	historyTitle: 'Recent summaries',
	historyCountTemplate: '{{count}} entries',
	historySearchPlaceholder: 'Search title or BV',
	historySortTime: 'Sort by time',
	historySortTokens: 'Sort by usage',
	historyGroupAuthor: 'Group by author',
	historyGroupAuthorTip: 'Aggregate summaries of the same uploader into groups (author from note frontmatter)',
	historyGroupCountTemplate: '{{count}} entries',
	historyUnknownAuthor: 'Unknown author',
	historyTokensTemplate: '{{total}} tokens',
	historyNoMatch: 'No matching entries',

	// Batch queue panel
	queueTitle: 'Batch queue',
	queueSummaryTemplate: '{{done}}/{{total}} done',
	queueFailedCount: '{{count}} failed',
	queuePending: 'Pending',
	queueRunning: 'Running',
	queueRetryHint: 'Click to retry',
	queueRetryAll: 'Retry all failed ({{count}})',
	queueResume: 'Resume queue: continue the {{count}} unfinished item(s) from last time',

	// LLM extra instructions
	extraInstructionsHeader: 'Additional requirements (satisfy these as well within the structure above):',

	// Existing-summary modal (batch)
	existingApplyAll: "Don't ask again for the rest of this batch",
	existingPreviewOldLabel: 'Current summary (before update)',
	existingPreviewNewLabel: 'New summary (after update)',
	existingPreviewNoMarker: 'The old note has no plugin-generated region markers: updating overwrites the whole note and handwritten content is lost (after the update it carries markers, later updates only replace the region)',

	// Streaming
	errStreamIdleTimeout:
		'No data from the streaming response for {{seconds}} s; the connection was closed. Retry later or raise the Timeout in the settings',

	// Note tags
	settingsNoteTags: 'Note tags',
	settingsNoteTagsDesc: 'Comma-separated; empty = defaults based on the interface language',
	defaultVideoTag: 'video-note',

	// Anki export
	btnAnki: 'Export Anki',
	noticeAnkiSaved: 'Anki cards exported to {{path}} (Pipe-separated; import from Anki)',
	noticeAnkiEmpty: 'No "Key concepts" section found in the summary; nothing to export',
	errAnkiPrefix: 'Anki export failed: ',

	// Manual transcript mode
	modeVideo: 'Video link',
	modeManual: 'Manual transcript',
	manualTranscriptPlaceholder: 'Paste subtitles / transcript (timestamp lines supported)…',
	manualTitlePlaceholder: 'Title (optional, defaults to "Manual transcript summary")',
	manualUrlPlaceholder: 'Video link (optional, for timestamp jumps)',
	manualDefaultTitle: 'Manual transcript summary',
	manualTrackDoc: 'Manual transcript',
	errEmptyTranscript: 'Paste a subtitle or transcript first',

	// Provider profiles
	settingsActiveProvider: 'API profile',
	settingsProvidersDesc:
		'Maintain multiple API configurations for quick switching; editing the fields below only affects the active profile',
	profileNew: 'New profile',
	profileDelete: 'Delete active profile',
	profileLocalOllama: 'New Ollama local profile (transcripts stay on this machine)',
	profileLocalLmstudio: 'New LM Studio local profile (transcripts stay on this machine)',
	profilePresetNone: 'Unbound (keep current preset)',
	profileNewName: 'Profile',
	noticeProfileLast: 'Keep at least one profile',

	// Modal (existing-summary prompt)
	existingTitle: 'Existing summary found',
	existingPromptTemplate: 'This video already has {{count}} summaries. Latest:',
	existingOverwriteWarning:
		'Updating only replaces the plugin-generated body: handwritten content outside the markers and custom frontmatter fields are preserved. Notes generated by 0.3.x or earlier have no markers and are overwritten whole. The original created time and old tags are always kept',
	btnUpdateLatest: 'Update the latest one',
	btnNewFile: 'Save as a new file',

	// Save & note
	notePrefix: 'Note: ',
	generationNotesLabel: 'Generation notes',
	transcriptAppendixHeading: 'Raw transcript',
	transcriptAppendixLabel: 'Full transcript ({{count}} lines, click to expand)',
	transcriptFileTitleSuffix: 'Transcript',
	noticeTranscriptFail: 'Failed to save the transcript file: ',
	noticeNoteMissing: 'Note missing or moved: {{path}}',
	tagsHeading: 'Tags',
	coverAlt: 'Cover',
	errFolderOccupied: 'The output folder path is occupied by a file with the same name: {{path}}',
	errNoUniqueName: 'Could not generate a conflict-free file name; clean up the output folder and retry',

	// Bilibili service
	errInputEmpty: 'Enter a Bilibili video link or BV id',
	errB23Resolve: 'Failed to resolve the b23.tv short link',
	errB23NotVideo: 'The short link does not point to a Bilibili video page; cannot parse a BV id',
	errNoBvid: 'Could not parse a BV id; paste a full video link or a plain BV id',
	errNoTranscriptAppendix:
		'No "Raw transcript" appendix in this note; set "Save raw transcript" to "Appendix in note (collapsed)" and re-summarize to enable this entry',
	errBiliNetwork: 'Bilibili network request failed',
	errBiliPageRequest: 'Failed to request the video page',
	errSubtitleDownload: 'Failed to download subtitle content',
	errBiliUnparseable: 'Bilibili returned unparseable content (HTTP {{status}})',
	errBiliHttp: 'Bilibili request failed (HTTP {{status}})',
	errRiskControl:
		'Blocked by Bilibili risk control. Retry later, or configure a Bilibili cookie in the settings and try again',
	errVideoNotFound: 'The video does not exist or has been removed',
	errVideoPrivate: 'The video is visible only to its uploader',
	errBiliBadRequest: 'Bilibili request error{{message}}',
	errBiliGeneric: 'Bilibili API error (code={{code}}){{message}}',
	messageSuffix: ': ',
	errMetaParseApi: 'Could not parse video metadata from the API response; its structure may have changed',
	errBiliPageBlocked: 'The video page returned abnormal content; it may be blocked by risk control',
	errMetaParsePage: 'Could not parse video metadata from the page; its structure may have changed',
	errBiliBothFailed: '{{api}}; the page fallback also failed: {{page}}',
	errNoSubtitle:
		'No usable subtitles. Possible reasons: the video has no CC subtitles; AI subtitles require a logged-in cookie (configure one in the settings and retry); or the API returned no subtitle list.',
	errTrackPick: 'Failed to pick a subtitle track; the API data looks abnormal',
	errSubtitleEmpty: 'Subtitle content is empty (the API structure may have changed, or subtitles are not generated yet)',
	errPageNotFound: 'Requested page not found: P{{page}} (this video has {{total}} pages)',

	// LLM service
	errNoBaseUrl: 'API base URL is not configured; set it in the plugin settings',
	errNoApiKey: 'API key is not configured; set it in the plugin settings',
	errNoModel: 'Model is not configured; set it in the plugin settings',
	errModelsEmpty: 'The provider returned no models',
	errLlmNetwork: 'AI API network request failed',
	errTimeout: 'Request timed out after {{seconds}} s; increase the timeout in the settings',
	errAuth: 'Authentication failed ({{status}}): invalid API key or no permission{{message}}',
	errNotFound404:
		'Endpoint not found (404): check the API base URL (usually ends with /v1){{message}}',
	errRateLimit: 'Rate limited or quota exceeded (429){{message}}',
	errServer: 'AI server error ({{status}}); retry later{{message}}',
	errLlmStatus: 'AI API returned status {{status}}{{message}}',
	errLlmUnparseable: 'AI API returned unparseable content (HTTP {{status}}): {{body}}',
	errEmptyContentServer: 'Model returned empty content: {{message}}',
	errEmptyContent: 'Model returned empty content; check the model name',
	errSubtitleEmptyLlm: 'Subtitle is empty; nothing to summarize',
	errDistillEmpty: 'Distilled segments are empty; cannot merge',
	llmSystemSummary:
		'You are a professional video summary assistant. Summarize only from the provided material, never invent information, and mark missing parts with "(not mentioned in subtitles)".',
	llmSystemDistill:
		'You are a subtitle key-point extractor. Extract key points only from the provided subtitles without inventing information or adding opinions.',
	llmSystemCondense:
		'You are a key-point condensing assistant. Merge and compress the given key points: combine duplicates and drop minor details while keeping key figures, terms, conclusions and the [mm:ss] time tags; never invent information or add opinions.',
	llmDistillUserTemplate:
		'Below is part {{index}}/{{total}} of the subtitles for the video "{{title}}". Extract key points for this part in {{language}}: one point per line starting with "- ", keeping key figures, terms and conclusions.\n\n{{chunk}}',
	llmDistillRangeHint:
		'This part covers {{from}} to {{to}} of the video. Tag each key point with the time it appears, in [mm:ss] format, taken from the subtitle lines; do not guess.',
	llmCondenseUserTemplate:
		'Below is part {{index}}/{{total}} of the distilled key points for the video "{{title}}" (already condensed once, with [mm:ss] time tags). Compress them further in {{language}}: one point per line starting with "- ", keeping each point\'s original time tag.\n\n{{chunk}}',
	llmChunkedPrefix:
		'[The subtitle is long; below are its key points distilled in order. Each [mm:ss] marks when that point appears in the video — use these time tags directly in the chapter notes and do not invent other timestamps. Generate the final summary based on them]',
	llmTestUser: 'Reply with exactly: OK',

	// Settings
	settingsGeneral: 'General',
	settingsUiLanguage: 'Interface language',
	settingsUiLanguageDesc:
		'Switch the wording of the settings and summary views; command names take full effect after restarting Obsidian',
	settingsApi: 'API service',
	settingsBaseUrl: 'API base URL',
	settingsBaseUrlDesc: 'Address of an OpenAI-compatible endpoint from any provider',
	settingsApiKey: 'API key',
	settingsApiKeyDesc:
		'Stored only in local data.json; never uploaded anywhere except your configured API provider, and never logged. Note: with sync tools such as Obsidian Sync enabled, data.json may be synced to your other devices',
	settingsApiKeyPlaceholder: 'Paste your API key here',
	settingsModel: 'Model',
	settingsModelDesc: 'Model ID as provided by your provider',
	settingsCompatMode: 'Model compatibility mode',
	settingsCompatModeDesc:
		'Some models reject temperature or require max_completion_tokens for the output limit. Auto: decide by model name (o-series / gpt-5 are treated as reasoning models) and adjust automatically when the provider answers 400 that a parameter is unsupported, then retry; you can also set it manually; saved per profile',
	compatAuto: 'Auto (by model name)',
	compatStandard: 'Standard (send temperature and max_tokens)',
	compatReasoning: 'Reasoning model (omit temperature, use max_completion_tokens)',
	settingsFetchModels: 'Fetch model list',
	settingsModelChoicesDesc:
		'Fetched {{count}} models from the provider; the button on the right switches back to manual input',
	btnManualModel: 'Switch to manual model ID input',
	noticeModelsFail: 'Failed to fetch the model list: ',
	settingsTemperature: 'Temperature',
	settingsTemperatureDesc: 'Sampling temperature, 0-2, default 0.3; saved per profile',
	settingsMaxTokens: 'Max tokens',
	settingsMaxTokensDesc: 'Max tokens per reply; 0 means no limit; saved per profile',
	settingsTimeout: 'Timeout (seconds)',
	settingsTimeoutDesc: 'Per-request AI timeout; saved per profile',
	settingsTestApi: 'Test API connection',
	settingsTestApiDesc: 'Send a minimal request to verify the base URL, key and model',
	btnTest: 'Test',
	btnTesting: 'Testing…',
	noticeTestOk: 'API connection OK. Model replied: {{reply}}',
	noticeTestFail: 'API connection failed: ',
	settingsSummary: 'Summary settings',
	settingsActivePreset: 'Prompt presets',
	settingsPresetsDesc:
		'Switch between multiple prompt templates; editing the template below only applies to the active preset',
	presetNew: 'New preset',
	presetDelete: 'Delete preset',
	presetNewName: 'Preset',
	noticePresetLast: 'Keep at least one prompt preset',
	presetRestoreDefault: 'Restore built-in default template',
	settingsPrompt: 'Summary prompt template',
	settingsPromptDesc:
		'Supported placeholders: {{title}} video title, {{author}} author, {{language}} language, {{subtitle}} subtitle content, {{url}} video link, {{bvid}} BV id, {{duration}} duration, {{pubdate}} publish date',
	settingsExtraInstructions: 'Additional instructions',
	settingsExtraInstructionsDesc:
		'Extra requirements appended after the prompt template (e.g. "keep it under 500 words", "compare in a table") without editing the template; empty = nothing appended',
	settingsExtraInstructionsPlaceholder: 'e.g. Keep the summary under 500 words; present key comparisons as a table',
	settingsSummaryLang: 'Summary language',
	settingsSummaryLangDesc: 'Language for the generated summary',
	settingsSubtitlePrefs: 'Subtitle language priority',
	settingsSubtitleMerge: 'Subtitle track merging',
	settingsSubtitleMergeDesc:
		'When enabled, picks multiple tracks by language priority and merges them (deduped by timeline) for summarization; AI and human tracks are often complementary',
	subtitleMergeOff: 'Off (single track)',
	subtitleMergeOn: 'Merge tracks',
	settingsSubtitlePrefsDesc:
		'Comma-separated language codes by priority; empty = first available track',
	settingsDanmaku: 'Danmaku-assisted summary',
	settingsDanmakuDesc:
		'Fetch a sample of video danmaku and provide it to the model as supplementary material (experimental; danmaku is treated as viewer reactions only)',
	settingsDanmakuLimit: 'Danmaku sample size',
	settingsDanmakuLimitDesc:
		'Maximum number of danmaku provided when danmaku-assisted summary is on (50-2000); more items cost more tokens',
	settingsOutput: 'Output',
	settingsOutputDir: 'Output folder',
	settingsOutputDirDesc:
		'Relative to the vault root; created if missing; supports date variables {{year}}/{{month}}/{{date}}; empty = vault root',
	settingsFileNameTemplate: 'File name template',
	settingsFileNameTemplateDesc:
		'How note file names are built; supports {{bvid}}, {{title}}, {{author}}, {{year}}, {{month}}, {{date}} (save date) and {{pubdate}} (publish date). Manual transcripts have no BV id and always use the title',
	settingsFrontmatter: 'Write frontmatter',
	settingsFrontmatterDesc: 'Write video metadata (title, link, author…) at the top of the note',
	settingsEmbedCover: 'Embed cover image',
	settingsEmbedCoverDesc:
		'Embed the video cover under the note title (remote image; loads online in reading view)',
	settingsWriteNotes: 'Write generation notes',
	settingsWriteNotesDesc:
		'Write notes about chunking and token usage into the note body; when off, they are only shown in the summary view',
	settingsAutoSave: 'Auto save',
	settingsAutoSaveDesc:
		'Save to the vault automatically when done; otherwise use "Save to vault"',
	settingsOpenAfterSave: 'Open note after save',
	settingsOpenAfterSaveDesc:
		'Open the saved note in a new tab; always skipped during batch runs to avoid flooding tabs',
	settingsConflict: 'File conflict strategy',
	settingsConflictDesc:
		'When an existing summary of the same video is found: Overwrite updates the latest note directly; Ask prompts you to update or save as new; Append timestamp saves a new file without asking',
	conflictOverwrite: 'Overwrite',
	conflictTimestamp: 'Append timestamp',
	conflictAsk: 'Ask',
	settingsTranscript: 'Save raw transcript',
	settingsTranscriptDesc:
		'What to do with the raw subtitle text when saving: keep nothing / append a collapsed appendix to the note / write a companion transcript file in the output folder',
	transcriptOff: 'Off',
	transcriptAppendix: 'Appendix in note (collapsed)',
	transcriptFile: 'Companion transcript file',
	settingsBatchConcurrency: 'Batch concurrency',
	settingsBatchConcurrencyDesc:
		'How many videos to process at once during batch summarization; higher is faster but more likely to hit provider rate limits',
	settingsChunkCharLimit: 'Segment char limit',
	settingsChunkCharLimitDesc:
		'Max characters per chunk when splitting long subtitles by line boundaries; raise it for larger-context models (1000-100000)',
	settingsDistillConcurrency: 'Distill concurrency',
	settingsDistillConcurrencyDesc:
		'How many requests run at once when distilling long subtitles (1-5); lower it if your provider rate-limits often',
	distillSequential: '1 (sequential)',
	settingsLinkTimestamps: 'Timestamp jump links',
	settingsLinkTimestampsDesc:
		'Convert line-leading timestamps in the summary into clickable video jump links; off keeps plain-text timestamps',
	settingsAutoCopy: 'Auto-copy summary',
	settingsAutoCopyDesc:
		'Copy the summary Markdown to the clipboard once generated, ready to paste into other apps',
	settingsHistoryLimit: 'History entries',
	settingsHistoryLimitDesc: 'Number of recent summaries shown in the history panel (1-50)',
	settingsAnkiSections: 'Anki card sections',
	settingsAnkiSectionsDesc:
		'Heading keywords (comma-separated) to parse Q/A cards from when exporting to Anki; empty = "Key concepts"',
	batchConcurrencySequential: '1 (sequential)',
	settingsPage: 'Summary page',
	settingsAccent: 'Accent color',
	settingsAccentDesc:
		'Theme color for buttons, progress and selected states on the summary page; "Follow theme" uses the accent color from Obsidian’s appearance settings',
	accentAuto: 'Follow Obsidian theme',
	accentBlue: 'Blue',
	accentIndigo: 'Indigo',
	accentPurple: 'Purple',
	accentTeal: 'Teal',
	settingsShowCover: 'Show video cover',
	settingsShowCoverDesc:
		'Show a cover thumbnail in the video info card on the summary page (remote image loaded from the Bilibili image CDN)',
	settingsShowHistory: 'Show recent summaries panel',
	settingsShowHistoryDesc:
		'List recent summary notes at the bottom of the summary page; click to open or re-summarize. The number of entries is set under "History entries"',
	settingsDiagnostics: 'Recent errors',
	settingsDiagnosticsDesc:
		'Latest error and total count (in-memory only, not saved or sent; clearing keeps only new errors)',
	diagnosticsEmpty: 'No errors recorded',
	diagnosticsClear: 'Clear error log',
	diagnosticsLatestTemplate: '{{count}} entries · latest {{time}} · {{message}}',
	settingsBilibili: 'Bilibili',
	settingsCookie: 'Bilibili cookie (optional)',
	settingsCookieDesc:
		'Paste the cookie header from your browser to access login-only content such as AI subtitles; stored only in local data.json (may be synced when a sync tool is enabled), optional',
	settingsCookiePlaceholder: 'Paste the cookie header from your browser',

	// Input validation
	validationNumber: 'Enter a valid number',
	validationInteger: 'Enter an integer',
	validationMaxTemplate: 'Must be at most {{max}}',
	validationMinTemplate: 'Must be at least {{min}}',
	validationUrl: 'Should start with http:// or https:// (usually ends with /v1)',
	validationExtraBody: 'Enter a valid JSON object, e.g. {"thinking": {"type": "disabled"}}',
	validationExtraBodyReserved: 'Cannot override plugin-managed fields: {{keys}}',
	validationFileNameTemplate: 'The file name template cannot be empty',
};
