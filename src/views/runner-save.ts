/**
 * 保存与复制流程（编排层的一部分，无 DOM）：「已有总结」询问串行化、
 * 保存到 vault（含冲突策略）、保存后打开笔记与伴生字幕文件、复制总结。
 * 从 SummaryRunner 抽出：保存路径的改动（如新增导出格式）不再需要通读整个编排层。
 */
import { t } from '../i18n';
import type { AiSummarySettings, SummaryResult, SummaryStage } from '../types';
import type { SummaryRunnerEvents, SummaryRunnerHost } from './summary-runner';
import { composeSummaryMarkdown, describeError, formatError } from '../utils/text';
import { saveSummaryToFile, saveTranscriptFile } from '../services/markdown';
import type { ExistingSummaryChoice, SaveOutcome } from '../services/markdown';

/** 保存流程依赖的编排层能力（由 SummaryRunner 注入） */
export interface SaveFlowDeps {
	host: SummaryRunnerHost;
	events: SummaryRunnerEvents;
	/** 当前设置（每次使用时读取） */
	settings: () => AiSummarySettings;
	setStage: (stage: SummaryStage, detail?: string) => void;
	/** 「已有总结」询问（已串行化：并发批量中排队等待，避免弹窗叠加；「应用到全部」策略生效） */
	askExistingSummarySerialized: (latestPath: string, count: number) => Promise<ExistingSummaryChoice>;
}

/** 保存总结到 Vault；返回保存结果（用户取消时返回 null） */
export async function saveResultFlow(
	deps: SaveFlowDeps,
	result: SummaryResult,
	options: { openNote?: boolean } = {},
): Promise<SaveOutcome | null> {
	const { host, events } = deps;
	deps.setStage('save');
	try {
		const settings = deps.settings();
		const outcome = await saveSummaryToFile(host.app, settings, result, {
			resolveExistingSummary: (latestPath, count) => deps.askExistingSummarySerialized(latestPath, count),
		});
		if (!outcome) {
			deps.setStage('success', t('statusCancelledSave'));
			host.notify(t('noticeSaveCancelled'));
			return null;
		}
		deps.setStage('success', t('statusSavedTemplate', { path: outcome.path }));
		host.notify(t('noticeSavedTemplate', { path: outcome.path }));
		// 伴生字幕文件：设置为「伴生字幕文件」时随保存写入；失败不影响总结保存本身
		if (settings.transcriptSaveMode === 'file' && result.subtitle.text.trim()) {
			try {
				await saveTranscriptFile(host.app, settings, result.meta, result.subtitle.text);
			} catch (error) {
				host.notify(`${t('noticeTranscriptFail')}${describeError(error)}`, 8000);
			}
		}
		// 批量条目（openNote: false）始终静默；其余按「保存后打开笔记」设置决定
		if ((options.openNote ?? true) && settings.openNoteAfterSave) {
			await host.openNote(outcome.path);
		}
		return outcome;
	} catch (error) {
		events.onError?.(formatError('errSavePrefix', error));
		deps.setStage('error');
		return null;
	}
}

/** 复制总结（标题 + 正文）到剪贴板；失败给出提示并返回 false */
export async function copyResultFlow(deps: SaveFlowDeps, result: SummaryResult): Promise<boolean> {
	try {
		await deps.host.copyToClipboard(composeCopyText(result));
		return true;
	} catch {
		deps.host.notify(t('noticeCopyFail'));
		return false;
	}
}

/** 复制内容的组装（标题 + 正文）；与保存正文共用 composeSummaryMarkdown 保证一致 */
function composeCopyText(result: SummaryResult): string {
	return composeSummaryMarkdown(result.meta.title, result.summary);
}
