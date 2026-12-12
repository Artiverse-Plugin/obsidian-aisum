import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	addUsage,
	appendExtraInstructions,
	chunkTimeRange,
	classifyChunkError,
	resolveDistillConcurrency,
	runChunkPool,
	splitTranscript,
	summarizeVideo,
} from './llm';
import type { SummarizeProgress } from './llm';
import { chatCompletion, completeOrStream, LlmError } from './openai-client';
import type { ChatMessage, LlmResult } from './openai-client';
import { CancelledError } from '../utils/net';
import { formatSubtitleTimestamp } from '../utils/text';
import { t } from '../i18n';
import { DEFAULT_SETTINGS } from '../types';
import type { AiSummarySettings, VideoMeta } from '../types';

// summarizeVideo 的主流程测试需要可控的模型调用：只替换两个网络入口，其余（如 LlmError）保持原样
vi.mock('./openai-client', async (importOriginal) => ({
	...(await importOriginal<typeof import('./openai-client')>()),
	chatCompletion: vi.fn(),
	completeOrStream: vi.fn(),
}));

const chatMock = vi.mocked(chatCompletion);
const streamMock = vi.mocked(completeOrStream);

describe('resolveDistillConcurrency', () => {
	it('合法设置（1-5）原样生效，非法值回退默认 3', () => {
		expect(resolveDistillConcurrency({ ...DEFAULT_SETTINGS, distillConcurrency: 1 })).toBe(1);
		expect(resolveDistillConcurrency({ ...DEFAULT_SETTINGS, distillConcurrency: 5 })).toBe(5);
		expect(resolveDistillConcurrency({ ...DEFAULT_SETTINGS, distillConcurrency: 9 })).toBe(3);
		expect(resolveDistillConcurrency({ ...DEFAULT_SETTINGS, distillConcurrency: 0 })).toBe(3);
	});
});

describe('appendExtraInstructions', () => {
	it('附加指令为空时提示词原样返回', () => {
		expect(appendExtraInstructions('模板内容', '')).toBe('模板内容');
		expect(appendExtraInstructions('模板内容', undefined)).toBe('模板内容');
	});
	it('有附加指令时在末尾追加附加要求段（指令首尾空白被修剪）', () => {
		expect(appendExtraInstructions('模板内容', '  控制在 500 字以内  ')).toBe(
			`模板内容\n\n${t('extraInstructionsHeader')}\n控制在 500 字以内`,
		);
	});
});

describe('splitTranscript', () => {
	it('不超限的文本为单块', () => {
		expect(splitTranscript('a\nb\nc', 100)).toEqual(['a\nb\nc']);
	});
	it('超限时按行边界切块', () => {
		expect(splitTranscript('aaa\nbbb\nccc\nddd', 8)).toEqual(['aaa\nbbb', 'ccc\nddd']);
	});
	it('单行超过限制时独立成块，不中断行内容', () => {
		const chunks = splitTranscript('aaaaaaaaaa\nb', 5);
		expect(chunks).toEqual(['aaaaaaaaaa', 'b']);
	});
	it('以空行分隔的要点：块首块尾不带空行，不会切出没有内容的块', () => {
		// 要点合并结果形如「要点\n\n要点」：每行 6 字符，上限 8
		expect(splitTranscript('aaaaaa\n\nbbbbbb', 8)).toEqual(['aaaaaa', 'bbbbbb']);
		expect(splitTranscript('\n\naaaaaa\n', 8)).toEqual(['aaaaaa']);
		// 块内部的空行（如手动转写的段落间隔）保留
		expect(splitTranscript('a\n\nb', 8)).toEqual(['a\n\nb']);
	});
});

describe('classifyChunkError', () => {
	it('取消与认证/配置类错误判为 fatal，瞬态错误判为 retry', () => {
		expect(classifyChunkError(new CancelledError())).toBe('fatal');
		expect(classifyChunkError(new LlmError('认证失败', false))).toBe('fatal');
		expect(classifyChunkError(new LlmError('网络错误', true, true))).toBe('retry');
		expect(classifyChunkError(new LlmError('限流', true))).toBe('retry');
		expect(classifyChunkError(new Error('其他错误'))).toBe('retry');
	});
});

describe('runChunkPool', () => {
	it('受限并发完成全部索引并保持进度计数', async () => {
		const executed: number[] = [];
		const progress: number[] = [];
		const failed = await runChunkPool({
			indexes: [0, 1, 2, 3],
			concurrency: 2,
			run: async (index) => {
				await new Promise((resolve) => window.setTimeout(resolve, index === 0 ? 25 : 1));
				executed.push(index);
			},
			onProgress: (completed) => progress.push(completed),
		});
		expect([...executed].sort()).toEqual([0, 1, 2, 3]);
		expect(failed.size).toBe(0);
		expect(progress).toEqual([1, 2, 3, 4]);
	});
	it('瞬态失败记录并补试一轮，补试成功后失败集清空', async () => {
		const attempts = new Map<number, number>();
		const failed = await runChunkPool({
			indexes: [0, 1],
			concurrency: 2,
			run: async (index) => {
				const count = (attempts.get(index) ?? 0) + 1;
				attempts.set(index, count);
				if (index === 1 && count === 1) throw new LlmError('限流', true);
			},
		});
		expect(failed.size).toBe(0);
		expect(attempts.get(1)).toBe(2);
	});
	it('fatal 错误立即上抛', async () => {
		await expect(
			runChunkPool({
				indexes: [0, 1],
				concurrency: 2,
				run: async (index) => {
					if (index === 0) throw new LlmError('认证失败', false);
				},
			}),
		).rejects.toThrow('认证失败');
	});
	it('取消信号中止并上抛', async () => {
		const controller = new AbortController();
		await expect(
			runChunkPool({
				indexes: [0, 1],
				concurrency: 1,
				signal: controller.signal,
				run: async () => {
					controller.abort();
				},
			}),
		).rejects.toThrow(CancelledError);
	});
});

describe('addUsage', () => {
	it('累加两段用量', () => {
		expect(
			addUsage(
				{ promptTokens: 10, completionTokens: 5, totalTokens: 15 },
				{ promptTokens: 1, completionTokens: 2, totalTokens: 3 },
			),
		).toEqual({ promptTokens: 11, completionTokens: 7, totalTokens: 18 });
	});
	it('任一缺失时取另一段', () => {
		const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };
		expect(addUsage(usage, null)).toEqual(usage);
		expect(addUsage(null, usage)).toEqual(usage);
		expect(addUsage(null, null)).toBeNull();
	});
});

describe('chunkTimeRange', () => {
	it('取块内第一行与最后一行出现的时间戳；没有时间戳时返回 null', () => {
		expect(chunkTimeRange('[00:05] 甲\n[00:10] 乙\n[01:00] 丙')).toEqual({ from: 5, to: 60 });
		expect(chunkTimeRange('[1:02:03] 甲\n[1:03:00] 乙')).toEqual({ from: 3723, to: 3780 });
		expect(chunkTimeRange('没有时间戳的纯文本\n第二行')).toBeNull();
	});
});

describe('summarizeVideo', () => {
	const meta: VideoMeta = {
		bvid: 'BV1abcDEFghi',
		title: '长视频',
		author: 'UP 主',
		publishDate: 0,
		duration: 3600,
		desc: '',
		cover: '',
		url: 'https://www.bilibili.com/video/BV1abcDEFghi/',
		source: 'bilibili',
	};
	/** 单段字幕上限 300 字符：下面的字幕每行 87 字符，每 3 行一段 */
	const settings: AiSummarySettings = { ...DEFAULT_SETTINGS, chunkCharLimit: 300, distillConcurrency: 2 };

	/** 带时间戳的字幕：共 count 行，每行 5 秒 */
	function subtitle(count: number): string {
		return Array.from({ length: count }, (_, index) => `[${formatSubtitleTimestamp(index * 5)}] ${'内容'.repeat(40)}`).join(
			'\n',
		);
	}

	function reply(content: string, tokens: number): LlmResult {
		return { content, usage: { promptTokens: tokens, completionTokens: 1, totalTokens: tokens + 1 } };
	}

	/** 一次模型调用的 system / user 文本与该块的首个时间戳 */
	function partsOf(messages: ChatMessage[]): { system: string; user: string; stamp: string } {
		const system = messages[0]?.content ?? '';
		const user = messages[1]?.content ?? '';
		return { system, user, stamp: /\[(\d+:\d+)\]/.exec(user)?.[1] ?? '' };
	}

	const finalResult = reply('# 长视频\n\n## 一句话摘要\n最终总结', 100);

	beforeEach(() => {
		chatMock.mockReset();
		streamMock.mockReset();
		streamMock.mockResolvedValue(finalResult);
	});

	it('短字幕：只调用一次最终总结，不分段', async () => {
		const progress: SummarizeProgress[] = [];
		const outcome = await summarizeVideo(settings, meta, subtitle(2), { onProgress: (event) => progress.push(event) });
		expect(chatMock).not.toHaveBeenCalled();
		expect(streamMock).toHaveBeenCalledTimes(1);
		expect(outcome).toEqual({
			summary: finalResult.content,
			chunked: false,
			chunkCount: 1,
			usage: finalResult.usage,
			failedChunks: 0,
			mergeLevels: 0,
			mergeOverflow: false,
		});
		// 最终提示词直接带入字幕全文
		expect(partsOf(streamMock.mock.calls[0]?.[1] ?? []).user).toContain('[00:00] 内容内容');
	});

	it('长字幕：逐段提炼（每段带时间范围提示）后汇总；最终提示词包含各段要点', async () => {
		const progress: SummarizeProgress[] = [];
		chatMock.mockImplementation(async (_params, messages) => reply(`- [${partsOf(messages).stamp}] 要点`, 15));
		const outcome = await summarizeVideo(settings, meta, subtitle(12), { onProgress: (event) => progress.push(event) });

		expect(chatMock).toHaveBeenCalledTimes(4);
		const distilled = chatMock.mock.calls.map((call) => partsOf(call[1]));
		// 第一段的提炼提示词：时间范围提示置于该段字幕之前
		expect(distilled[0]?.system).toBe(t('llmSystemDistill'));
		expect(distilled[0]?.user.startsWith(`${t('llmDistillRangeHint', { from: '00:00', to: '00:10' })}\n\n`)).toBe(true);
		expect(distilled.map((item) => item.stamp)).toEqual(['00:00', '00:15', '00:30', '00:45']);

		expect(streamMock).toHaveBeenCalledTimes(1);
		const finalPrompt = partsOf(streamMock.mock.calls[0]?.[1] ?? []).user;
		expect(finalPrompt).toContain(t('llmChunkedPrefix'));
		for (const stamp of ['00:00', '00:15', '00:30', '00:45']) expect(finalPrompt).toContain(`- [${stamp}] 要点`);

		expect(outcome).toMatchObject({ chunked: true, chunkCount: 4, failedChunks: 0, mergeLevels: 0, mergeOverflow: false });
		// 用量 = 4 段提炼 + 最终总结
		expect(outcome.usage?.totalTokens).toBe(4 * 16 + 101);
		// 进度：只报告分段提炼（每段一次），最终总结调用不显示分段进度
		expect(progress.filter((event) => event.phase === 'distill' && event.total === 4)).toHaveLength(4);
	});

	it('没有时间戳的字幕（手动转写）：提炼提示词不附加时间范围提示', async () => {
		chatMock.mockImplementation(async () => reply('- 要点', 1));
		await summarizeVideo(settings, meta, Array.from({ length: 12 }, (_, index) => `第${index}行 ${'内容'.repeat(40)}`).join('\n'));
		for (const call of chatMock.mock.calls) expect(call[1][1]?.content ?? '').not.toContain(t('llmDistillRangeHint', { from: '', to: '' }).slice(0, 8));
	});

	it('要点合并后超出分段上限：再压缩一级，直到放得进一次汇总请求', async () => {
		const progress: SummarizeProgress[] = [];
		chatMock.mockImplementation(async (_params, messages) => {
			const { system, stamp } = partsOf(messages);
			// 提炼结果很长（每段约 500 字符）；压缩结果很短
			return system === t('llmSystemCondense') ? reply(`- [${stamp}] 压缩后的要点`, 7) : reply(`- [${stamp}] ${'要点'.repeat(240)}`, 15);
		});
		const outcome = await summarizeVideo(settings, meta, subtitle(12), { onProgress: (event) => progress.push(event) });

		const condenseCalls = chatMock.mock.calls.filter((call) => partsOf(call[1]).system === t('llmSystemCondense'));
		expect(chatMock).toHaveBeenCalledTimes(8);
		expect(condenseCalls).toHaveLength(4);
		expect(outcome).toMatchObject({ chunked: true, chunkCount: 4, mergeLevels: 1, mergeOverflow: false });
		// 最终提示词用的是压缩后的要点，不再包含冗长的初稿
		const finalPrompt = partsOf(streamMock.mock.calls[0]?.[1] ?? []).user;
		expect(finalPrompt).toContain('压缩后的要点');
		expect(finalPrompt).not.toContain('要点要点');
		expect(outcome.usage?.totalTokens).toBe(4 * 16 + 4 * 8 + 101);
		// 进度按阶段报告：先 4 段提炼，再 4 段压缩
		expect(progress.filter((event) => event.phase === 'distill').map((event) => event.total)).toEqual([4, 4, 4, 4]);
		expect(progress.filter((event) => event.phase === 'merge').map((event) => event.total)).toEqual([4, 4, 4, 4]);
	});

	it('压缩有级数上限：模型不压缩时最多三级，并在结果中标记仍超出', async () => {
		chatMock.mockImplementation(async (_params, messages) => reply(`- [${partsOf(messages).stamp}] ${'要点'.repeat(240)}`, 15));
		const outcome = await summarizeVideo(settings, meta, subtitle(12));
		// 4 段提炼 + 3 级压缩 × 4 段
		expect(chatMock).toHaveBeenCalledTimes(16);
		expect(streamMock).toHaveBeenCalledTimes(1);
		expect(outcome).toMatchObject({ mergeLevels: 3, mergeOverflow: true });
	});

	it('某段提炼持续失败：跳过该段、计入 failedChunks，其余照常汇总', async () => {
		chatMock.mockImplementation(async (_params, messages) => {
			const { stamp } = partsOf(messages);
			if (stamp === '00:15') throw new LlmError('限流', true);
			return reply(`- [${stamp}] 要点`, 15);
		});
		const outcome = await summarizeVideo(settings, meta, subtitle(12));
		// 4 段各调用一次，失败的那段再多一次补试
		expect(chatMock).toHaveBeenCalledTimes(5);
		expect(outcome.failedChunks).toBe(1);
		const finalPrompt = partsOf(streamMock.mock.calls[0]?.[1] ?? []).user;
		expect(finalPrompt).toContain('- [00:00] 要点');
		expect(finalPrompt).not.toContain('[00:15]');
	});
});
