import { resolveDanmakuSampleLimit } from '../services/danmaku';
import { resolveDistillConcurrency } from '../services/llm';
import { resolveCompatMode } from '../services/openai-client';
import { DEFAULT_SETTINGS } from '../types';
import { ACCENT_COLORS } from '../types';
import type {
	AiSummarySettings,
	ConflictStrategy,
	ModelCompatMode,
	PromptPreset,
	ProviderProfile,
	TranscriptSaveMode,
} from '../types';

/** transcriptSaveMode 的合法取值；存储中出现未知值时回退为默认 */
const TRANSCRIPT_MODES: readonly TranscriptSaveMode[] = ['off', 'appendix', 'file'];
/** conflictStrategy 的合法取值；存储中出现未知值时回退为默认 */
const CONFLICT_STRATEGIES: readonly ConflictStrategy[] = ['timestamp', 'overwrite', 'ask'];

/** 规范化模型兼容模式：未知或缺失（v7 及更早的设置）回退为默认 auto */
function normalizeCompatMode(raw: unknown): ModelCompatMode {
	return typeof raw === 'string' ? (resolveCompatMode(raw) ?? DEFAULT_SETTINGS.compatMode) : DEFAULT_SETTINGS.compatMode;
}

/**
 * 迁移旧版本设置数据到当前结构，并在每次加载时强制执行结构不变量。
 * - v1 → v3：新增字段由默认值兜底
 * - v3 → v4：API 配置迁入 Provider 档案（providers/activeProvider）
 * - v4 → v5：提示词迁入预设（promptPresets/activePromptPreset），新增批量并发度
 * - v5 → v6：采样参数（temperature/maxTokens/timeoutSeconds）迁入档案并镜像
 * - v6 → v7：冲突策略「追加时间戳」与「询问」拆分语义——此前两者都会弹出更新询问，
 *   旧数据中的 timestamp 迁移为 ask，保持升级前的行为；此后用户可自行改选「追加时间戳」（不询问直接另存）
 * - v7 之后新增的设置项均为「默认值兜底 + 取值规范化」，无需递增数据版本
 * - 数值字段规范化，修复旧版本可能保存的非法值
 */
export function migrateSettings(stored: Record<string, unknown>, fromVersion: number): AiSummarySettings {
	const settings: AiSummarySettings = { ...DEFAULT_SETTINGS, ...stored };
	// v6 → v7：见上方说明。v7 起保存的 timestamp 是用户的明确选择，保持不变
	if (fromVersion < 7 && settings.conflictStrategy === 'timestamp') {
		settings.conflictStrategy = 'ask';
	}
	// 冲突策略：未知值回退为默认
	if (!(CONFLICT_STRATEGIES as readonly string[]).includes(settings.conflictStrategy)) {
		settings.conflictStrategy = DEFAULT_SETTINGS.conflictStrategy;
	}
	// 数值字段规范化
	if (!Number.isFinite(settings.temperature)) settings.temperature = DEFAULT_SETTINGS.temperature;
	settings.temperature = Math.min(2, Math.max(0, settings.temperature));
	if (!Number.isInteger(settings.maxTokens) || settings.maxTokens < 0) {
		settings.maxTokens = DEFAULT_SETTINGS.maxTokens;
	}
	if (!Number.isInteger(settings.timeoutSeconds) || settings.timeoutSeconds < 1) {
		settings.timeoutSeconds = DEFAULT_SETTINGS.timeoutSeconds;
	}
	// 批量并发度钳制到 1-3
	if (!Number.isInteger(settings.batchConcurrency) || settings.batchConcurrency < 1 || settings.batchConcurrency > 3) {
		settings.batchConcurrency = DEFAULT_SETTINGS.batchConcurrency;
	}
	// 分段字符上限钳制到 1000-100000
	if (!Number.isInteger(settings.chunkCharLimit) || settings.chunkCharLimit < 1000 || settings.chunkCharLimit > 100000) {
		settings.chunkCharLimit = DEFAULT_SETTINGS.chunkCharLimit;
	}
	// 历史条目数钳制到 1-50
	if (!Number.isInteger(settings.historyLimit) || settings.historyLimit < 1 || settings.historyLimit > 50) {
		settings.historyLimit = DEFAULT_SETTINGS.historyLimit;
	}
	// 分段提炼并发数 / 弹幕采样条数：合法范围由服务层的解析函数统一约束，非法值回退其默认值
	settings.distillConcurrency = resolveDistillConcurrency(settings);
	settings.danmakuSampleLimit = resolveDanmakuSampleLimit(settings.danmakuSampleLimit);
	// 强调色：未知值回退为默认
	if (!(ACCENT_COLORS as readonly string[]).includes(settings.accentColor)) {
		settings.accentColor = DEFAULT_SETTINGS.accentColor;
	}
	// 文本字段：非字符串回退默认；文件名模板不接受空白
	if (typeof settings.extraInstructions !== 'string') settings.extraInstructions = DEFAULT_SETTINGS.extraInstructions;
	if (typeof settings.extraBody !== 'string') settings.extraBody = DEFAULT_SETTINGS.extraBody;
	// 模型兼容模式：未知或缺失回退默认（auto）
	settings.compatMode = normalizeCompatMode(settings.compatMode);
	if (typeof settings.fileNameTemplate !== 'string' || settings.fileNameTemplate.trim() === '') {
		settings.fileNameTemplate = DEFAULT_SETTINGS.fileNameTemplate;
	}
	if (settings.uiLanguage !== 'en') settings.uiLanguage = 'zh';
	// 字幕保存方式规范化：未知值回退为默认
	if (!TRANSCRIPT_MODES.includes(settings.transcriptSaveMode)) {
		settings.transcriptSaveMode = DEFAULT_SETTINGS.transcriptSaveMode;
	}
	migrateProviders(settings);
	migratePromptPresets(settings);
	return settings;
}

/** Provider 档案不变量：至少一个档案、activeProvider 指向存在的档案；旧配置迁移为首个档案 */
function migrateProviders(settings: AiSummarySettings): void {
	// 回退名按持久化的界面语言决定：迁移结果不随执行时的界面语言漂移
	const fallbackName = settings.uiLanguage === 'en' ? 'Default' : '默认';
	if (!Array.isArray(settings.providers)) settings.providers = [];
	settings.providers = settings.providers.filter(
		(profile): profile is ProviderProfile =>
			!!profile && typeof profile === 'object' && typeof profile.name === 'string' && profile.name.trim() !== '',
	);
	// 同名档案去重（手编 data.json 或 Sync 合并可能产生）：镜像/切换逻辑按 name 查找，保留首个
	const seenProfiles = new Set<string>();
	settings.providers = settings.providers.filter((profile) => {
		if (seenProfiles.has(profile.name)) return false;
		seenProfiles.add(profile.name);
		return true;
	});
	if (settings.providers.length === 0) {
		settings.providers = [
			{
				name: fallbackName,
				baseUrl: settings.apiBaseUrl,
				apiKey: settings.apiKey,
				model: settings.model,
				temperature: settings.temperature,
				maxTokens: settings.maxTokens,
				timeoutSeconds: settings.timeoutSeconds,
				extraBody: settings.extraBody,
				compatMode: settings.compatMode,
			},
		];
	}
	if (!settings.providers.some((profile) => profile.name === settings.activeProvider)) {
		const first = settings.providers[0];
		settings.activeProvider = first?.name ?? fallbackName;
	}
	// 回填 v5 及更早档案缺失的采样参数（取当时全局值），并规范化非法值
	for (const profile of settings.providers) {
		if (!Number.isFinite(profile.temperature)) profile.temperature = settings.temperature;
		if (!Number.isInteger(profile.maxTokens) || profile.maxTokens < 0) profile.maxTokens = settings.maxTokens;
		if (!Number.isInteger(profile.timeoutSeconds) || profile.timeoutSeconds < 1) {
			profile.timeoutSeconds = settings.timeoutSeconds;
		}
		// 回填 v6 及更早档案缺失的自定义请求参数（取当时全局值，通常为空）
		if (typeof profile.extraBody !== 'string') profile.extraBody = settings.extraBody;
		// 回填 v7 及更早档案缺失的模型兼容模式（取当时全局值，即 auto）
		profile.compatMode = normalizeCompatMode(profile.compatMode);
	}
}

/** 提示词预设不变量：至少一个预设、activePromptPreset 指向存在的预设；顶层模板为生效预设的镜像 */
function migratePromptPresets(settings: AiSummarySettings): void {
	// 回退名按持久化的界面语言决定（与 migrateProviders 一致）
	const fallbackName = settings.uiLanguage === 'en' ? 'Default' : '默认';
	if (!Array.isArray(settings.promptPresets) || settings.promptPresets.length === 0) {
		settings.promptPresets = [{ name: fallbackName, template: settings.promptTemplate }];
		settings.activePromptPreset = fallbackName;
		return;
	}
	settings.promptPresets = settings.promptPresets.filter(
		(preset): preset is PromptPreset =>
			!!preset &&
			typeof preset === 'object' &&
			typeof preset.name === 'string' &&
			preset.name.trim() !== '' &&
			typeof preset.template === 'string',
	);
	// 同名预设去重：切换逻辑按 name 查找，保留首个
	const seenPresets = new Set<string>();
	settings.promptPresets = settings.promptPresets.filter((preset) => {
		if (seenPresets.has(preset.name)) return false;
		seenPresets.add(preset.name);
		return true;
	});
	if (settings.promptPresets.length === 0) {
		settings.promptPresets = [{ name: fallbackName, template: settings.promptTemplate }];
		settings.activePromptPreset = fallbackName;
		return;
	}
	if (!settings.promptPresets.some((preset) => preset.name === settings.activePromptPreset)) {
		const first = settings.promptPresets[0];
		settings.activePromptPreset = first?.name ?? fallbackName;
	}
	// 顶层模板始终同步为生效预设的模板
	const active = settings.promptPresets.find((preset) => preset.name === settings.activePromptPreset);
	if (active) settings.promptTemplate = active.template;
}
