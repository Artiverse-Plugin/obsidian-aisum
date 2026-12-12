# Bilibili AI Summary (Obsidian Plugin)

> 🌐 中文文档：[README.md](README.md)

Paste a Bilibili video link or BV id and the plugin automatically fetches video metadata and subtitles, calls your configured OpenAI-compatible API to generate a structured AI summary, and saves it as a Markdown note in your vault for knowledge-base use.

> This project is based on [obsidian-sample-plugin](https://github.com/obsidianmd/obsidian-sample-plugin), built with TypeScript + esbuild.

## Features

- Ribbon icon and "Open AI summary view" command; dedicated `ItemView` page (view type: `ai-summary-view`)
- Input support: full video URLs (with query params), `b23.tv` short links, plain BV ids, `av` ids
- Manual transcript fallback: switch to "Manual transcript" mode and paste a transcript to produce the same structured summary note (works for subtitle-less videos, podcasts and lectures)
- Edit-transcript re-summarize: one click moves the fetched subtitles into manual mode so you can trim intros/outros/ad segments and re-summarize (keeps the original video attribution and can update the same note)
- Quick settings on the summary page: the gear button in the page header switches API profile / prompt preset / danmaku / auto save in place and links to the full settings; appearance changes apply to open summary views instantly
- Multiple API profiles: maintain several "URL + key + model + sampling params" sets and switch in the settings (keys stored locally only)
- Multiple prompt presets: maintain several prompt templates and switch in the settings; template edits only apply to the active preset
- Additional instructions: extra requirements appended after the prompt template (e.g. "keep it under 500 words", "compare in a table") without editing the template itself
- Model list fetching: fetch available model IDs from the provider (`/models`) in one click; pick from a dropdown with manual input as fallback
- Custom request parameters: a JSON object per API profile sent with every request (provider-specific parameters such as `thinking` or `top_p`); cannot override the model, messages, streaming or sampling parameters
- Batch summarization: paste multiple links at once (BV ids, short links and `av` ids can be mixed); they are processed sequentially or with adjustable concurrency (1-3), a queue panel shows per-item status and overall progress, failed items can retry individually or all at once, and you can cancel anytime. Notes saved during a batch are not opened automatically, avoiding a flood of tabs
- Automatic video metadata: title, author, publish date, duration, cover, etc.
- Multi-part (multi-P) videos: when multiple parts are detected, switch parts in-page and re-summarize with one click; the `?p=N` parameter in the link selects that part automatically (a clear error is shown if the part does not exist); the note link and the timestamp jump links both point at the summarized part
- Automatic subtitles (CC / AI subtitles) joined in chronological order as `[mm:ss] content` plain text; switch tracks in-page when multiple tracks exist
- Long-subtitle chunking: key points distilled concurrently (concurrency adjustable, 1-5), then merged into the final summary to stay within model context; each chunk is tagged with the time range it covers, so key points carry `[mm:ss]` time tags and chapter notes of long videos line up with real timestamps; when the distilled key points still exceed the single-request limit they are condensed in additional levels (with a level cap), and the condensing is disclosed in the note; segments that still fail after retries are skipped and disclosed in the note
- Streaming output: watch the summary as it is generated (falls back to a single response automatically if the provider doesn't support streaming; the connection is closed on streaming idle timeout; falls back to a single request when streaming is blocked by cross-origin policy)
- Video chapters (view points): the uploader-provided chapter timeline is fetched together with subtitles (no extra request) and provided to the model for the chapter notes section; omitted for videos without chapters
- Raw transcript saving (optional): append a collapsed appendix to the note, or write a companion transcript .md file in the output folder for retrieval and further processing
- File name template: customize note file names with `{{bvid}}`, `{{title}}`, `{{author}}`, `{{year}}`, `{{month}}`, `{{date}}` (save date) and `{{pubdate}}` (publish date)
- Token usage tracking: the generated note records the tokens consumed (accumulated across distill segments; always available without streaming, and in streaming mode it depends on the provider returning usage), also written to frontmatter as the numeric `tokens_total` field (aggregatable in Dataview)
- Optional generation notes: the chunking / token-usage notes can be kept out of the note and shown only in the footer of the result card on the summary page (with usage / segment / subtitle-line stats)
- Model compatibility: a compatibility mode per API profile. Auto (default) identifies reasoning models by name (o-series / gpt-5: omits `temperature`, uses `max_completion_tokens` for the output limit) and, when the provider answers 400 that a parameter is unsupported, adjusts automatically and retries — later calls to the same endpoint and model send the adjusted parameters right away; you can also set Standard or Reasoning manually
- Danmaku-assisted summary (experimental, off by default): danmaku sampled evenly over time as supplementary viewer-reaction context; the sample size is adjustable (50-2000)
- History: recent summaries derived from the vault (available across sessions); open a note or re-summarize with one click; the panel can be hidden
- Structured Markdown output: one-line summary / key points / detailed summary / chapter notes / key concepts / quotes / action items
- Timestamps in chapter notes are automatically converted into clickable video jump links (`?t=seconds`); can be turned off to keep plain-text timestamps; timestamps inside code blocks are left alone
- One-click Anki export: builds a Pipe-separated CSV from the "Key concepts" section (importable in Anki 2.1.55+); the section keywords are configurable (e.g. parse "Action items" instead); once the note is saved, the CSV is placed next to it with the same base name
- Optional YAML frontmatter (title, source, BV id, author, publish date, duration, link, model, etc.) plus `pubdate` / `duration_seconds` numeric fields for Dataview sorting and aggregation
- Optional cover image embedded under the note title
- Summary page appearance: stage stepper, video info card with cover thumbnail, result card toolbar (copy / save / export Anki / edit transcript / open note), optional auto-copy to the clipboard; the accent color follows the Obsidian theme or a fixed hue, and narrow sidebars switch to a compact layout automatically
- Custom note tags (empty = defaults based on the interface language); an English default prompt template is used when the interface language is English
- Existing-summary detection: finds previous summaries for the same video vault-wide by BV id (not limited to the output folder); updating only replaces the plugin-generated body region — handwritten content outside the markers and custom frontmatter fields are preserved, as are the original created time and old tags. Notes generated by 0.3.x or earlier have no markers, so the first update overwrites them whole (stated in the dialog); afterwards they are protected. "Apply to all" during batch runs; companion transcript files are not counted as existing summaries
- Quick-entry command: "Re-summarize the current note" (available for notes with a BV id, or manual notes with a "Raw transcript" appendix)
- Safe file names (illegal character replacement, length limits, path-traversal protection); output folders created automatically
- File conflict strategy (when an existing summary of the same video is found): Overwrite updates the latest note directly; Ask prompts you to update or save as new; Append timestamp saves a new file without asking
- "Test API connection" one-click configuration check
- Interface language switchable (中文 / English) with instant refresh of open summary views; external settings changes (e.g. Obsidian Sync) are re-read automatically
- Quick entries: "Summarize Bilibili link from clipboard" command, and the `obsidian://bilibili-aisum?input=<link or BV id>` protocol URL (works with browser bookmarklets)
- Clear errors on failure (no subtitles, login-required cookie, risk control, API changes, etc.) — it never fabricates content; transient network errors / rate limits / server faults are retried automatically, and cancelling works during retry waits too

## Installation

### Development / manual install

1. Build the artifacts: run `npm install && npm run build` in this repository
2. Copy `main.js`, `manifest.json`, `styles.css` into your vault:
   ```
   <Vault>/.obsidian/plugins/bilibili-ai-summary/
   ```
3. Restart Obsidian and enable **Bilibili AI Summary** in **Settings → Community plugins**

> Requires Obsidian **1.13.0** or later (the settings tab uses the declarative settings API and is wired into global settings search).

## Configuration

The settings tab contains the following options (stored in local `data.json`, which is git-ignored):

| Option | Default | Description |
|---|---|---|
| Interface language | `中文` (Chinese) | Wording of the settings and summary views; command names take full effect after restarting Obsidian |
| API profile | `Default` | Maintain several "URL + key + model + sampling params" sets for quick switching; edits to the related fields only affect the active profile |
| API base URL | `https://api.openai.com/v1` | Address of an OpenAI-compatible endpoint |
| API key | empty | Masked in the UI; stored in `data.json` (sync tools may carry this file away — see the privacy notes) |
| Model | `gpt-4o-mini` | Must match the model ID provided by your provider |
| Model compatibility mode | auto | Auto: identify reasoning models by name (o-series / gpt-5 omit `temperature` and use `max_completion_tokens`) and adjust automatically when the provider answers 400 that a parameter is unsupported, then retry; Standard / Reasoning: set manually; saved per profile |
| Temperature | `0.3` | Sampling temperature, 0-2 |
| Max tokens | `4096` | Max tokens per reply; 0 means no limit |
| Timeout (seconds) | `120` | Per-request AI timeout |
| Custom request parameters | empty | A JSON object of provider-specific parameters (e.g. thinking, top_p) sent with every request; cannot override model, messages, stream, stream_options or the sampling parameters; saved per profile |
| Segment char limit | `6000` | Max characters per chunk when splitting long subtitles by line boundaries (1000-100000) |
| Summary prompt template | built-in | Supports the `{{title}}`, `{{author}}`, `{{language}}`, `{{subtitle}}`, `{{url}}`, `{{bvid}}`, `{{duration}}`, `{{pubdate}}` placeholders |
| Prompt presets | `Default` | Switch between multiple prompt templates; template edits only apply to the active preset |
| Additional instructions | empty | Extra requirements appended after the prompt template (e.g. "keep it under 500 words"); empty = nothing appended |
| Summary language | `中文` (Chinese) | Language for the generated summary |
| Subtitle language priority | `zh-CN, ai-zh, en` | Comma-separated codes matched by priority; empty = first available track |
| Distill concurrency | `3` | How many distill requests run at once for long subtitles (1-5); lower it if your provider rate-limits often |
| Timestamp jump links | on | Convert line-leading timestamps into clickable video jump links; off keeps plain-text timestamps |
| Auto-copy summary | off | Copy the summary Markdown to the clipboard once generated |
| Output folder | `AI总结` | Relative to the vault root, created automatically; supports date variables {{year}}/{{month}}/{{date}}; empty = vault root |
| File name template | `{{bvid}}-{{title}}` | How note file names are built; supports `{{bvid}}`, `{{title}}`, `{{author}}`, `{{year}}`, `{{month}}`, `{{date}}`, `{{pubdate}}`. Manual transcripts have no BV id and always use the title |
| Write frontmatter | on | Write video metadata at the top of the note |
| Embed cover image | off | Embed the remote cover under the note title (loads online in reading view) |
| Save raw transcript | off | Off / collapsed appendix in note / companion transcript file in output folder |
| Write generation notes | on | Write the chunking / token-usage notes into the note body; when off they are only shown on the summary page |
| Note tags | empty | Comma-separated custom tags; empty = defaults based on the interface language (`ai-summary, bilibili, 视频笔记`) |
| Auto save | on | Save to the vault automatically when the summary is ready |
| Open note after save | on | Open the saved note in a new tab; always skipped during batch runs |
| File conflict strategy | ask | When an existing summary of the same video is found: Overwrite updates the latest note directly; Ask prompts you to update or save as new; Append timestamp saves a new file without asking. In 0.3.0 and earlier, "append timestamp" also prompted; after upgrading that setting is migrated to "ask" and nothing changes in practice |
| Batch concurrency | 1 | How many videos to process at once during batch summarization (1-3, sequential by default) |
| History entries | 8 | Number of recent summaries shown in the history panel (1-50) |
| Anki card sections | empty | Heading keywords (comma-separated) to parse Q/A cards from when exporting to Anki; empty = "Key concepts" |
| Accent color | blue | Theme color for buttons, progress and selected states on the summary page; "Follow Obsidian theme" or indigo / purple / teal |
| Show video cover | on | Show a cover thumbnail in the video info card on the summary page (remote image loaded from the Bilibili image CDN) |
| Show recent summaries panel | on | List recent summary notes at the bottom of the summary page; click to open or re-summarize |
| Bilibili cookie | empty | Optional; for login-only content such as AI subtitles, with a one-click validity test |
| Streaming output | on | Show the summary as it is generated |
| Danmaku-assisted summary | off | Provide sampled danmaku to the model as supplementary material (experimental) |
| Danmaku sample size | `600` | Maximum number of danmaku provided when danmaku-assisted summary is on (50-2000); more items cost more tokens |

Privacy notes:

- **The API key and Bilibili cookie are stored in `data.json` inside your vault** (`.obsidian/plugins/bilibili-ai-summary/data.json`): the plugin never logs them and never uploads them anywhere except to the AI provider you configured (the key) and to Bilibili (the cookie). `data.json` is git-ignored and never committed.
- **Beware of sync tools carrying this file away**: `data.json` lives in the `.obsidian` configuration folder. When Obsidian Sync's configuration sync or another sync tool (Git, Syncthing, …) is enabled, the key and cookie leave this device along with your configuration and reach your other devices or a remote. If that is not what you want, exclude this folder in the sync tool (Obsidian Sync excludes by folder only).
- The plugin collects no telemetry.

## Usage

1. Fill in the API base URL, API key and model in the settings; click **Test** to verify connectivity
2. Click the ✨ ribbon icon or run the **Open AI summary view** command; you can also run **Summarize Bilibili link from clipboard** to summarize a copied link in one step
3. Paste a Bilibili video link (e.g. `https://www.bilibili.com/video/BV1xx411c7mD?p=1`), a `b23.tv` short link or a plain BV id; paste multiple links at once for batch summarization; subtitle-less content can be summarized via the "Manual transcript" mode
4. Click **Summarize**; the stage stepper lights up through parse → metadata → subtitles → summarize → save, and the status pill shows the current progress (long subtitles show segment progress). Click **Cancel** to abort anytime
5. When finished, the page shows the video info card (cover thumbnail + part / subtitle-track switch bars) and the result card; for multi-part videos and multiple subtitle tracks, click a chip to re-summarize with the new part / track
6. With auto save on, the note is written to the vault directly (with the default strategy, an existing summary for the same video triggers a prompt to update it or save as a new file; see "File conflict strategy" for all three behaviours); otherwise click **Save to vault** in the result card toolbar. Whether the note opens automatically follows the "Open note after save" setting (always skipped during batch runs)
7. The toolbar also offers **Copy** (summary Markdown), **Export Anki** and **Edit transcript**, plus **Open note** once a note has been saved; the footer of the result card shows the generation notes and usage stats
8. Click the gear button in the page header to open quick settings: switch API profile, prompt preset, danmaku and auto save in place, or jump to the full settings

External entry: open `obsidian://bilibili-aisum?input=<video link or BV id>` (URL-encoded) from anywhere, e.g. a browser bookmarklet:

```javascript
javascript:location.href='obsidian://bilibili-aisum?input='+encodeURIComponent(location.href)
```

### Generated note structure

```markdown
---
title: "Video title"
source: "bilibili"
bvid: "BV1xx411c7mD"
author: "Uploader"
publish_date: "2024-01-01"
pubdate: 2024-01-01
duration_seconds: 754
duration: "12:34"
cover: "https://i0.hdslb.com/bfs/archive/xxx.jpg"
url: "https://www.bilibili.com/video/BV1xx411c7mD/"
created: "2026-11-28 21:00:00"
tokens_total: 12345
model: "gpt-4o-mini"
ai_generated: true
tags:
  - "ai-summary"
  - "bilibili"
  - "视频笔记"
---

<!-- aisum:summary-start -->

# Video title

(AI-generated body: one-line summary / key points / detailed summary / chapter notes / key concepts / quotes / action items)

> Note: (if the subtitle was long and generated in segments, it is noted here)

## Tags

#ai-summary #bilibili #视频笔记

<!-- aisum:summary-end -->
```

Everything between the two `aisum:summary` comment markers (after the frontmatter) is the plugin-generated body region — the comments are hidden in reading view. When you re-summarize and choose "update the latest one", only that region is replaced: handwritten annotations outside it, and custom frontmatter fields you added yourself (aliases, cssclasses, custom properties), are kept.

## External service disclosure

Using this plugin makes network requests to the following services:

1. **Bilibili public APIs** (`api.bilibili.com`, `www.bilibili.com`): fetch video metadata and subtitles; if a cookie is configured it is sent with those requests for login state
2. **Bilibili image CDN**: loads the cover thumbnail shown in the summary page's video info card (turn off "Show video cover" to disable)
3. **Your configured AI API provider**: the video title, author and subtitle text are sent there to generate the summary

Other than the above, the plugin sends no data anywhere else.

## Known limitations

- **Subtitle dependency**: summaries are based entirely on subtitles and metadata. When a video has no CC subtitles, AI subtitles require a login cookie, or risk control kicks in, the plugin reports a clear error instead of producing low-quality content
- **API risk**: Bilibili has no official public API; endpoints may change or trigger risk control (-412/-352) at any time. Configuring a cookie improves success rates
- **Duration limits**: very long subtitles are distilled in segments and merged; when the distilled key points still exceed the single-request limit they are condensed in additional levels, so some detail loss is inevitable (the note discloses the level count). Chapter times come from the time tags on the distilled key points and may still deviate if the model ignores them
- **Concurrent batches**: with concurrency >1 the preview pane does not stream (increments from parallel tasks would interleave); requests fall back to single-response mode automatically
- **Danmaku-assisted summary**: experimental; the danmaku API is an unofficial legacy endpoint. If its structure changes, the summary automatically degrades to exclude danmaku
- **Mobile**: no Node/Electron-specific APIs are used; the desktop experience is well exercised — see [docs/testing-checklist.md](docs/testing-checklist.md) for the mobile verification checklist
- Summary quality depends on the model and subtitle quality; verify key information yourself

## Development

```bash
npm install        # install dependencies
npm run dev        # watch-mode development
npm run build      # TypeScript check + esbuild production build
npm test           # vitest unit tests
npm run lint       # ESLint (incl. obsidianmd rules)
```

### Adding an interface language

1. `src/i18n/locale.ts`: add the language code to the `Locale` union
2. Copy `src/i18n/en.ts` to a new dictionary file (e.g. `ja.ts`) and translate it — the key set must exactly match `zh.ts`
3. `src/i18n/registry.ts`: register the dictionary in `LOCALES` and `LOCALE_OPTIONS` (labels use the language's native name)

The new language then appears automatically in the settings dropdown.

### Project layout

```
src/
  main.ts                  # Plugin entry: lifecycle, view registration, ribbon, commands, protocol entry, settings migration
  types.ts                 # Settings & domain types, defaults, default prompt template
  i18n/                    # UI messages (zh / en) and the t() lookup
  settings/                # Settings tab: declarative rendering + search definitions (index), shared row builders (builders), newer setting rows (rows-extra), profile/preset management (profiles), migration (migrate), validation components (helpers)
  views/                   # Summary view: view (SummaryView, rendering and event binding only), flow orchestration layer (summary-runner, no DOM, unit-testable), DOM skeleton (summary-dom), stage stepper (stepper), quick settings (quick-settings), and the metadata-card / history / queue-panel components
  services/bilibili.ts     # BV/av parsing, metadata (API + page fallback), subtitle & chapter fetching, cookie check
  services/danmaku.ts      # Danmaku fetching, XML parsing and sampling
  services/openai-client.ts# OpenAI-compatible client: single calls, SSE streaming, error mapping, retries (incl. Retry-After)
  services/llm.ts          # Summarization pipeline: segmented distillation (concurrent + fault-tolerant), prompt assembly
  services/queue.ts        # Batch queue execution (adjustable concurrency), input parsing (parallel expansion), queue state machine
  services/markdown.ts     # Markdown assembly, vault-wide existing-summary detection, conflict strategy, transcript appendix/companion file, saving
  ui/ConfirmModal.ts       # Existing-summary prompt modal
  utils/                   # Text, fault-tolerant JSON, timeout/cancel/retry (incl. suggested delay) utilities
  test/                    # Unit-test scaffolding: obsidian module stub, App stub (in-memory vault + frontmatter cache), test environment setup
```

## License

Based on the original sample plugin license (0-BSD); see [LICENSE](LICENSE).
