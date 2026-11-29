import type { Messages } from './zh';

/** English messages; every key must mirror zh.ts (enforced by the Messages type) */
export const en: Messages = {
	// Common
	cancel: 'Cancel',
	cancelledMsg: 'Task cancelled',
	unknownDate: 'Unknown',
	untitledAuthor: 'Unknown author',

	// Commands & entries
	ribbonTooltip: 'Open AI Summary',
	cmdOpenView: 'Open AI summary view',
	cmdClipboard: 'Summarize Bilibili link from clipboard',
	cmdResummarizeNote: 'Re-summarize the current note',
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
	previewLabel: 'Result preview',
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
	statusDoneFull: 'Summary ready',
	statusSavedTemplate: 'Summary ready, saved to {{path}}',
	statusCancelledSave: 'Summary ready (save cancelled)',
	metaAuthor: 'Author',
	metaDuration: 'Duration',
	metaPublish: 'Published',
	metaBvid: 'BV id',
	metaSubtitle: 'Subtitles',
	metaLink: 'Link',
	subtitleInfoTemplate: '{{doc}} ({{count}} lines)',
	subtitleInfoPlainTemplate: '{{count}} lines',
	pageLabel: 'Parts',
	trackLabel: 'Tracks',
	chipAiSuffix: '· AI',
	chipCcSuffix: '· CC',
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
	errPageNoSubtitle: 'No subtitles available for this part (CC/AI subtitles may not exist yet)',

	// Batch summarization
	batchProgressTemplate: '({{current}}/{{total}})',
	batchDone: 'Batch complete: {{ok}}/{{total}} succeeded',
	batchFailuresTemplate: 'The following videos failed:\n{{list}}',

	// Streaming output
	settingsStreamOutput: 'Streaming output',
	settingsStreamOutputDesc:
		'Show the summary as it is generated (requires a streaming-capable provider; falls back to a single response automatically)',

	// Danmaku
	statusDanmaku: 'Fetching danmaku…',
	danmakuSectionHeader:
		'[Below is a sample of viewer danmaku (bullet comments). Use it only as supplementary context about viewer reactions; do not treat it as video content or subtitles]',
	chaptersSectionHeader:
		'[Below is the uploader-provided video chapter timeline; you may align the chapter notes section with it directly. When it conflicts with the subtitles, follow the subtitles]',
	danmakuFailedNote: 'Failed to fetch danmaku; this summary does not include danmaku information.',
	errDanmakuRequest: 'Failed to fetch danmaku',
	errDanmakuEmpty: 'Danmaku content is empty (the API structure may have changed, or the video has none)',

	// Cookie check
	settingsCheckCookie: 'Test cookie',
	settingsCheckCookieDesc: 'Verify whether the configured Bilibili cookie is a valid login',
	noticeCookieOk: 'Cookie is valid: logged in',
	noticeCookieInvalid: 'Cookie is invalid or not logged in',
	noticeCookieEmpty: 'Fill in the Bilibili cookie above first',

	// Session history
	historyTitle: 'Session history',

	// Batch queue panel
	queueTitle: 'Batch queue',
	queuePending: 'Pending',
	queueRunning: 'Running',
	queueRetryHint: 'Click to retry',
	queueRetryAll: 'Retry all failed ({{count}})',

	// Existing-summary modal (batch)
	existingApplyAll: "Don't ask again for the rest of this batch",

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
	profileNewName: 'Profile',
	defaultProfileName: 'Default',
	noticeProfileLast: 'Keep at least one profile',

	// Modals
	conflictTitle: 'File already exists',
	conflictPrompt: 'The target file exists. Choose how to save:',
	btnOverwriteSave: 'Overwrite',
	btnTimestampSave: 'Save with timestamp',
	existingTitle: 'Existing summary found',
	existingPromptTemplate: 'This video already has {{count}} summaries. Latest:',
	existingOverwriteWarning:
		'Updating overwrites the note body (handwritten annotations are removed); the original created time and old tags are preserved',
	btnUpdateLatest: 'Update the latest one',
	btnNewFile: 'Save as a new file',

	// Save & note
	notePrefix: 'Note: ',
	transcriptAppendixHeading: 'Raw transcript',
	transcriptAppendixLabel: 'Full transcript ({{count}} lines, click to expand)',
	transcriptFileTitleSuffix: 'Transcript',
	noticeTranscriptFail: 'Failed to save the transcript file: ',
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
	llmDistillUserTemplate:
		'Below is part {{index}}/{{total}} of the subtitles for the video "{{title}}". Extract key points for this part in {{language}}: one point per line starting with "- ", keeping key figures, terms and conclusions.\n\n{{chunk}}',
	llmChunkedPrefix:
		'[The subtitle is long; below are its key points distilled in order. Generate the final summary based on them]',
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
	settingsApiKeyDesc: 'Stored only in local data.json; never uploaded or logged',
	settingsApiKeyPlaceholder: 'Paste your API key here',
	settingsModel: 'Model',
	settingsModelDesc: 'Model ID as provided by your provider',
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
	settingsPrompt: 'Summary prompt template',
	settingsPromptDesc:
		'Supported placeholders: {{title}} video title, {{author}} author, {{language}} language, {{subtitle}} subtitle content, {{url}} video link, {{bvid}} BV id, {{duration}} duration, {{pubdate}} publish date',
	settingsSummaryLang: 'Summary language',
	settingsSummaryLangDesc: 'Language for the generated summary',
	settingsSubtitlePrefs: 'Subtitle language priority',
	settingsSubtitlePrefsDesc:
		'Comma-separated language codes by priority; empty = first available track',
	settingsDanmaku: 'Danmaku-assisted summary',
	settingsDanmakuDesc:
		'Fetch a sample of video danmaku and provide it to the model as supplementary material (experimental; danmaku is treated as viewer reactions only)',
	settingsOutput: 'Output',
	settingsOutputDir: 'Output folder',
	settingsOutputDirDesc:
		'Relative to the vault root; created if missing; supports date variables {{year}}/{{month}}/{{date}}; empty = vault root',
	settingsFrontmatter: 'Write frontmatter',
	settingsFrontmatterDesc: 'Write video metadata (title, link, author…) at the top of the note',
	settingsEmbedCover: 'Embed cover image',
	settingsEmbedCoverDesc:
		'Embed the video cover under the note title (remote image; loads online in reading view)',
	settingsAutoSave: 'Auto save',
	settingsAutoSaveDesc:
		'Save to the vault automatically when done; otherwise use "Save to vault"',
	settingsOpenAfterSave: 'Open note after save',
	settingsOpenAfterSaveDesc:
		'Open the saved note in a new tab; always skipped during batch runs to avoid flooding tabs',
	settingsConflict: 'File conflict strategy',
	settingsConflictDesc: 'How to handle when the target file already exists',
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
	settingsHistoryLimit: 'History entries',
	settingsHistoryLimitDesc: 'Number of recent summaries shown in the history panel (1-50)',
	batchConcurrencySequential: '1 (sequential)',
	settingsBilibili: 'Bilibili',
	settingsCookie: 'Bilibili cookie (optional)',
	settingsCookieDesc:
		'Paste the cookie header from your browser to access login-only content such as AI subtitles; stored locally only, optional',
	settingsCookiePlaceholder: 'Paste the cookie header from your browser',

	// Input validation
	validationNumber: 'Enter a valid number',
	validationInteger: 'Enter an integer',
	validationMaxTemplate: 'Must be at most {{max}}',
	validationMinTemplate: 'Must be at least {{min}}',
	validationUrl: 'Should start with http:// or https:// (usually ends with /v1)',
};
