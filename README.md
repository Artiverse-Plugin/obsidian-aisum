# Bilibili AI Summary（Obsidian 插件）

> 🌐 English documentation: [README-en.md](README-en.md)

输入 Bilibili 视频链接或 BV 号，插件自动获取视频元数据与字幕，调用你配置的 OpenAI 兼容 API 生成结构化 AI 总结，并保存为 Markdown 笔记到你的 vault，作为知识库文件使用。

> 本项目基于 [obsidian-sample-plugin](https://github.com/obsidianmd/obsidian-sample-plugin) 二次开发，TypeScript + esbuild 构建。

## 功能

- Ribbon 图标与命令“打开 AI 总结页面”，独立 `ItemView` 页面（view type: `ai-summary-view`）
- 输入支持：完整视频 URL（含 query 参数）、`b23.tv` 短链、纯 BV 号、`av` 号
- 手动转写兜底：切换「手动转写」模式，粘贴字幕/转写文本即可生成同样结构的总结笔记（无字幕视频、播客讲稿均可）
- 编辑字幕重总结：一键把已获取的字幕转入手动转写模式，裁剪片头片尾/广告段后重新总结（保留原视频归属，可更新同一笔记）
- 多套 API 档案：维护多组「地址 + 密钥 + 模型 + 采样参数」在设置页快速切换（密钥仅存本地）
- 提示词多预设：维护多套提示词模板在设置页快速切换，模板编辑仅作用于当前预设
- 模型列表拉取：一键从服务商获取可用模型 ID（`/models`），下拉选择并保留手动输入回退
- 批量总结：一次粘贴多个链接，按队列顺序或并发（1-3 可调）处理；队列面板逐项显示状态，失败项可单条或一键全部重试，可随时取消；批量保存不自动打开笔记，避免刷屏标签页
- 自动获取视频标题、作者、发布时间、时长、封面等元数据
- 多P视频支持：检测到多个分P时可在页面内一键切换并重新总结；链接中的 `?p=N` 参数自动定位对应分P（分P不存在时明确报错）
- 自动获取字幕（CC 字幕 / AI 字幕），按时间顺序拼接为 `[mm:ss] 内容` 纯文本；多轨道时可在页面内切换
- 长字幕自动分段：并发逐块提炼要点（3 路），再汇总生成最终总结，避免超出模型上下文；个别分段重试后仍失败时自动跳过并在笔记中注明缺失
- 流式输出：总结内容逐步显示（服务商不支持流式时自动回退为整体返回；流式无数据超时自动中断；流式请求被跨域拦截时自动回退为整体请求）
- 参数兼容：新版 OpenAI 推理模型（o 系 / gpt-5 系）自动改用 `max_completion_tokens` 参数
- 弹幕辅助总结（实验性，默认关闭）：弹幕按时间均匀采样后作为观众反应的补充参考
- 视频看点注入：自动读取 UP 主标注的章节时间轴（随字幕接口一并返回、无额外请求），作为「章节要点」的对齐参考；无章节视频自动省略
- 原始字幕保存（可选）：折叠附录写入笔记末尾，或在输出目录生成伴生字幕 .md 文件，便于检索与二次加工
- Token 用量统计：生成后的笔记会注明本次消耗的 tokens（含分段提炼的累计；非流式总是可用，流式取决于服务商是否返回 usage），并在 frontmatter 写入 `tokens_total` 数值字段（Dataview 可聚合）
- 历史记录：从 vault 派生最近总结列表（跨会话可用），一键打开笔记或重新总结
- 生成结构化 Markdown：一句话摘要 / 核心观点 / 详细总结 / 章节要点 / 关键概念 / 金句 / 行动建议
- 章节要点中的时间戳自动转换为可点击的视频跳转链接（`?t=秒`）
- 一键导出 Anki 问答卡：从「关键概念」章节生成 Pipe 分隔 CSV（Anki 2.1.55+ 可导入）
- 可写入 YAML frontmatter（标题、来源、BV 号、作者、发布时间、时长、链接、模型等），并提供 `pubdate` / `duration_seconds` 数值字段供 Dataview 排序聚合
- 可选在笔记标题下方嵌入视频封面
- 笔记标签可自定义（留空按界面语言使用默认标签）；界面语言为英文时内置英文默认提示词
- 已有总结检测：全 vault 按 BV 号识别同视频旧总结（不限于输出目录），可更新最新一份；更新保留原 created 时间与旧标签（手写批注会被覆盖，弹窗有明确提示）；批量场景可「应用到全部」避免重复询问
- 快速入口命令：「重新总结当前笔记」（含 BV 号的笔记，或带「原始字幕」附录的手动笔记可用）
- 文件名安全处理（非法字符替换、长度限制、防路径穿越），输出目录自动创建
- 同名文件冲突策略：追加时间戳 / 覆盖 / 询问
- “测试 API 连接”一键验证配置
- 界面语言可切换（中文 / English），切换后打开中的总结页即时刷新；支持 Obsidian Sync 场景的外部设置变更自动重读
- 快速入口：命令“总结剪贴板中的 Bilibili 链接”，以及 `obsidian://bilibili-aisum?input=<链接或BV号>` 协议链接（可配合浏览器书签脚本）
- 失败时给出明确错误（无字幕、需登录 Cookie、风控、接口异常等），不伪造内容；网络抖动 / 限流 / 服务端临时故障自动重试

## 安装

### 开发/手动安装

1. 构建产物：在本仓库执行 `npm install && npm run build`
2. 将 `main.js`、`manifest.json`、`styles.css` 复制到你的 vault：
   ```
   <Vault>/.obsidian/plugins/bilibili-ai-summary/
   ```
3. 重启 Obsidian，在 **Settings → Community plugins** 中启用 **Bilibili AI Summary**

> 要求 Obsidian **1.13.0** 或更高版本（设置页使用声明式设置 API 并接入全局设置搜索）。

## 配置

插件设置页包含以下配置（保存在本地 `data.json`，已加入 `.gitignore`）：

| 配置项 | 默认值 | 说明 |
|---|---|---|
| 界面语言 | `中文` | 设置页与总结页的文案语言；命令名称等需重启 Obsidian 后完全生效 |
| API 档案 | `默认` | 多套「地址 + 密钥 + 模型 + 采样参数」配置快速切换；相关字段编辑仅作用于当前档案 |
| API base URL | `https://api.openai.com/v1` | OpenAI 兼容接口地址 |
| API 密钥 | 空 | UI 中掩码显示，仅存本地 |
| 模型 | `gpt-4o-mini` | 需与服务商提供的模型 ID 一致 |
| Temperature | `0.3` | 采样温度，0-2 |
| Max tokens | `4096` | 单次回复最大 token 数，0 表示不限制 |
| Timeout（秒） | `120` | 单次 AI 请求超时 |
| 分段字符上限 | `6000` | 长字幕按行边界切分的单块字符上限（1000-100000） |
| 总结提示词模板 | 内置模板 | 支持 `{{title}}`、`{{author}}`、`{{language}}`、`{{subtitle}}`、`{{url}}`、`{{bvid}}`、`{{duration}}`、`{{pubdate}}` 占位符 |
| 提示词预设 | `默认` | 多套提示词模板快速切换；模板编辑仅作用于当前预设 |
| 总结语言 | `中文` | 生成总结使用的语言 |
| 字幕语言优先级 | `zh-CN, ai-zh, en` | 逗号分隔，按优先级匹配；留空使用第一条可用字幕 |
| 输出目录 | `AI总结` | 相对 vault 根目录，自动创建；留空保存到根目录 |
| 写入 frontmatter | 开启 | 笔记开头写入视频元数据 |
| 嵌入封面图 | 关闭 | 在笔记标题下方嵌入远程封面图（阅读视图需联网加载） |
| 原始字幕保存 | 不保存 | 不保存 / 笔记折叠附录 / 输出目录伴生字幕文件 |
| 笔记标签 | 空 | 逗号分隔的自定义标签；留空按界面语言使用默认（`ai-summary, bilibili, 视频笔记`） |
| 自动保存 | 开启 | 总结完成后自动保存 |
| 保存后打开笔记 | 开启 | 保存成功后在新标签页打开笔记；批量总结期间始终不打开 |
| 文件冲突策略 | 追加时间戳 | 覆盖 / 追加时间戳 / 询问 |
| 批量并发数 | 1 | 批量总结同时处理的视频数（1-3，默认顺序处理） |
| 历史记录条数 | 8 | 总结页「最近总结」面板显示的条目数（1-50） |
| Bilibili cookie | 空 | 可选；用于获取 AI 字幕等登录态内容，支持一键测试有效性 |
| 流式输出 | 开启 | 总结逐步显示生成内容 |
| 弹幕辅助总结 | 关闭 | 弹幕采样作为补充材料提供给模型（实验性） |

隐私说明：

- **API 密钥与 Bilibili cookie 仅保存在你本地 vault 的 `data.json` 中**，不会输出到日志，也不会随仓库提交（`data.json` 已被 `.gitignore` 排除）。
- 插件不收集任何遥测数据。

## 使用方式

1. 在插件设置中填入 API base URL、API 密钥、模型，可点击 **测试** 验证连通性
2. 点击左侧 Ribbon 的 ✨ 图标，或执行命令 **打开 AI 总结页面**；也可执行命令 **总结剪贴板中的 Bilibili 链接** 一键总结复制好的链接
3. 粘贴 Bilibili 视频链接（如 `https://www.bilibili.com/video/BV1xx411c7mD?p=1`）、`b23.tv` 短链或纯 BV 号；可一次粘贴多个链接批量总结；无字幕内容可切换「手动转写」模式直接粘贴文本
4. 点击 **开始总结**，页面会依次显示：解析输入 → 获取视频元数据 → 获取字幕 → 总结中（长字幕会显示分段进度）；运行中可点击 **取消总结** 随时中止
5. 完成后页面展示视频元数据与 Markdown 预览；多P视频与多字幕轨道会出现切换条，点击即按新的分P / 轨道重新总结
6. 开启自动保存时会直接写入 vault（检测到同视频已有总结时会询问更新或另存），否则点击 **保存到 vault**；是否自动打开笔记由「保存后打开笔记」设置决定（批量总结期间始终不打开）
7. 保存成功后自动在新标签页打开生成的笔记

外部入口：在任意页面打开 `obsidian://bilibili-aisum?input=<视频链接或 BV 号>`（URL 编码），例如浏览器书签脚本：

```javascript
javascript:location.href='obsidian://bilibili-aisum?input='+encodeURIComponent(location.href)
```

### 生成的笔记结构

```markdown
---
title: "视频标题"
source: "bilibili"
bvid: "BV1xx411c7mD"
author: "UP 主"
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

# 视频标题

（AI 生成的正文：一句话摘要 / 核心观点 / 详细总结 / 章节要点 / 关键概念 / 金句/引用 / 行动建议）

> 注意：（如字幕较长分段生成，会在此注明）

## 标签

#ai-summary #bilibili #视频笔记
```

## 外部服务披露

使用本插件会向以下服务发起网络请求：

1. **Bilibili 公开接口**（`api.bilibili.com`、`www.bilibili.com`）：获取视频元数据与字幕；如配置了 cookie，会随请求发送该 cookie 用于登录态
2. **你配置的 AI API 服务商**：视频标题、作者与字幕文本会发送给该服务用于生成总结

除上述之外，插件不会将任何数据发送到其他地方。

## 已知限制

- **字幕依赖**：总结完全基于视频字幕与元数据。视频没有 CC 字幕、AI 字幕需要登录态、或被风控时，会明确报错而不是生成低质量内容
- **接口风险**：Bilibili 无公开官方 API，接口随时可能变更或触发风控（-412/-352）；配置 cookie 可提高成功率
- **时长限制**：超长视频字幕会被分段提炼后汇总，细节损失在所难免；字幕时间戳仅保留原始数据，不做章节对齐
- **并发批量**：并发 >1 时预览区不流式刷新（多任务增量会互相交错），自动改用整体请求；批量保存始终不自动打开笔记
- **弹幕辅助总结**：实验性功能；弹幕接口为非官方历史接口，若返回结构变化会自动降级为不含弹幕的总结
- **移动端**：未使用 Node/Electron 专属 API；桌面端已充分使用，移动端验证清单见 [docs/testing-checklist.md](docs/testing-checklist.md)
- 总结质量取决于模型与字幕质量，请自行核对关键信息

## 开发

```bash
npm install        # 安装依赖
npm run dev        # watch 模式开发
npm run build      # TypeScript 检查 + esbuild 生产构建
npm test           # vitest 单元测试
npm run lint       # ESLint（含 obsidianmd 规则）
```

### 新增界面语言

1. `src/i18n/locale.ts`：`Locale` 联合类型加入语言代码
2. 复制 `src/i18n/en.ts` 为新词典文件（如 `ja.ts`）并翻译，键集必须与 `zh.ts` 完全一致
3. `src/i18n/registry.ts`：在 `LOCALES` 与 `LOCALE_OPTIONS` 登记（label 用语言原生名称）

设置页语言下拉会自动出现新选项。

### 目录结构

```
src/
  main.ts                  # 插件入口：生命周期、视图注册、Ribbon、命令、协议入口、设置迁移
  types.ts                 # 设置与数据类型、默认配置、默认提示词模板
  i18n/                    # 界面文案（zh / en）与 t() 取词
  settings/                # 设置页（index，声明式渲染 + 全局搜索定义）、档案/预设管理（profiles）、迁移（migrate）、校验组件（helpers）
  views/                   # 总结页：编排层 + DOM/元数据卡片/历史/队列面板组件
  services/bilibili.ts     # BV/av 解析、元数据（接口 + 页面兜底）、字幕与看点获取、Cookie 校验
  services/danmaku.ts      # 弹幕拉取、XML 解析与采样
  services/openai-client.ts# OpenAI 兼容客户端：整体调用、SSE 流式、错误映射、重试（含 Retry-After）
  services/llm.ts          # 总结流水线：分段提炼（并发 + 容错）、提示词组装
  services/queue.ts        # 批量队列（可调并发）、输入解析（并发展开）
  services/markdown.ts     # Markdown 组装、已有总结检测（vault 级）、冲突策略、字幕附录/伴生文件、保存
  ui/ConfirmModal.ts       # 已有总结询问弹窗
  utils/                   # 文本、JSON 容错、超时/取消/重试（含建议延迟）工具
```

## 许可

基于原 sample plugin 的许可（0-BSD），详见 [LICENSE](LICENSE)。
