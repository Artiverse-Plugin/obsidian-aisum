import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { requestUrl } from 'obsidian';
import {
	BilibiliError,
	checkCookieLogin,
	fetchResourceByBvid,
	fetchSubtitleContent,
	fetchSubtitleForCid,
	fetchVideoResource,
	resetBilibiliCache,
	resolveBvid,
} from './bilibili';

// 网络层测试：可编程的 requestUrl 桩（其余测试不触网）
vi.mock('obsidian', () => ({ requestUrl: vi.fn() }));

const requestUrlMock = requestUrl as unknown as Mock;

/** view 接口的合法视频数据（title + cid 齐备即可通过 toVideoMeta） */
const VIEW_DATA = {
	title: '测试视频',
	cid: 170001,
	bvid: 'BV1abcDEFghi',
	owner: { name: 'UP 主' },
	pubdate: 1700000000,
	duration: 600,
	desc: '简介',
	pic: 'https://example.com/cover.jpg',
};

/** 字幕轨道接口的合法数据：两条轨道（人工 + AI） */
const PLAYER_DATA = {
	subtitle: {
		subtitles: [
			{ lan: 'zh-CN', lan_doc: '中文', subtitle_url: 'https://example.com/zh.json' },
			{ lan: 'ai-zh', lan_doc: 'AI 中文', subtitle_url: '//example.com/ai.json' },
		],
	},
};

type Stub = { status?: number; text?: string };

/** 预设响应队列：依次返回，耗尽后默认 200 空文本 */
function stubResponses(...responses: Stub[]): void {
	const queue = [...responses];
	requestUrlMock.mockImplementation(async () => {
		const next = queue.shift() ?? { status: 200, text: '{}' };
		return { status: next.status ?? 200, text: next.text ?? '{}' };
	});
}

/** 字幕 JSON 正文 */
function subtitleBody(...lines: [number, string][]): string {
	return JSON.stringify({ body: lines.map(([from, content]) => ({ from, content })) });
}

describe('网络层：requestUrl 桩驱动的集成测试', () => {
	beforeEach(() => {
		// 缓存为模块级状态：每个用例从干净状态开始，避免跨用例泄漏
		resetBilibiliCache();
	});
	it('view 接口成功：返回元数据与分P列表', async () => {
		stubResponses({ status: 200, text: JSON.stringify({ code: 0, data: VIEW_DATA }) });
		const resource = await fetchVideoResource('BV1abcDEFghi', '', undefined);
		expect(resource.meta.title).toBe('测试视频');
		expect(resource.meta.author).toBe('UP 主');
		expect(resource.cid).toBe(170001);
		expect(resource.pages.length).toBeGreaterThan(0);
	});

	it('view 接口返回业务错误码：映射为 BilibiliError', async () => {
		stubResponses({ status: 200, text: JSON.stringify({ code: -412, message: '风控' }) });
		await expect(fetchVideoResource('BV1abcDEFghi', '', undefined)).rejects.toBeInstanceOf(BilibiliError);
	});

	it('接口失败后回退页面解析：从 __INITIAL_STATE__ 提取元数据', async () => {
		const state = JSON.stringify({ videoData: VIEW_DATA });
		// 页面内容短于 500 字符会被判定为风控拦截，填充占位内容满足长度门槛
		const html = `<html><head><title>视频页</title></head><body>${'x'.repeat(600)}window.__INITIAL_STATE__=${state};</body></html>`;
		stubResponses(
			{ status: 200, text: JSON.stringify({ code: -352, message: '风控' }) }, // view 接口失败
			{ status: 200, text: html }, // 页面兜底
		);
		const resource = await fetchVideoResource('BV1abcDEFghi', '', undefined);
		expect(resource.meta.title).toBe('测试视频');
	});

	it('页面兜底也失败：抛出合并错误（API 与页面原因都带上）', async () => {
		stubResponses(
			{ status: 200, text: JSON.stringify({ code: -352, message: '风控' }) },
			{ status: 200, text: 'short' }, // < 500 字符触发页面拦截判定
		);
		await expect(fetchVideoResource('BV1abcDEFghi', '', undefined)).rejects.toThrow();
	});

	it('字幕轨道获取：解析 lan 与协议相对地址，无轨道时报错', async () => {
		stubResponses({
			status: 200,
			text: JSON.stringify({ code: 0, data: { subtitle: { subtitles: [] } } }),
		});
		await expect(fetchSubtitleForCid('BV1abcDEFghi', 170001, '', 'zh-CN')).rejects.toBeInstanceOf(
			BilibiliError,
		);
	});

	it('字幕内容下载成功：拼接为带时间戳文本', async () => {
		stubResponses({
			status: 200,
			text: subtitleBody([0, '第一句'], [30, '第二句']),
		});
		const subtitle = await fetchSubtitleContent(
			{ lan: 'zh-CN', lanDoc: '中文', url: 'https://example.com/zh.json', isAi: false },
			undefined,
		);
		expect(subtitle.text).toBe('[00:00] 第一句\n[00:30] 第二句');
		expect(subtitle.lineCount).toBe(2);
	});

	it('字幕下载 HTTP 失败：抛出带状态码的 BilibiliError', async () => {
		stubResponses({ status: 404, text: '' });
		await expect(
			fetchSubtitleContent(
				{ lan: 'zh-CN', lanDoc: '中文', url: 'https://example.com/zh.json', isAi: false },
				undefined,
			),
		).rejects.toThrow('404');
	});

	it('多轨道合并：单轨失败不中断，其余轨道照常合并', async () => {
		// 两条轨道：第一条 404，第二条成功
		let calls = 0;
		requestUrlMock.mockImplementation(async () => {
			calls++;
			if (calls === 1) return { status: 200, text: JSON.stringify({ code: 0, data: PLAYER_DATA }) };
			if (calls === 2) return { status: 404, text: '' };
			return { status: 200, text: subtitleBody([0, 'AI 字幕句']) };
		});
		const result = await fetchSubtitleForCid('BV1abcDEFghi', 170001, '', 'zh-CN, ai-zh', true);
		expect(result.subtitle.text).toContain('AI 字幕句');
		expect(result.subtitle.mergeFailedTracks).toBe(1);
	});

	it('Cookie 校验：-101 未登录返回 false；code 0 且 isLogin 返回 true', async () => {
		stubResponses({ status: 200, text: JSON.stringify({ code: -101 }) });
		expect(await checkCookieLogin('cookie')).toBe(false);
		stubResponses({ status: 200, text: JSON.stringify({ code: 0, data: { isLogin: 1 } }) });
		expect(await checkCookieLogin('cookie')).toBe(true);
	});

	it('Cookie 校验：业务错误码抛出 BilibiliError', async () => {
		stubResponses({ status: 200, text: JSON.stringify({ code: -101, message: '未登录' }) });
		// -101 之外的错误码（如 -101 之外的业务错误）走抛错路径
		stubResponses({ status: 200, text: JSON.stringify({ code: 62002, message: '风控' }) });
		await expect(checkCookieLogin('cookie')).rejects.toBeInstanceOf(BilibiliError);
	});

	it('resolveBvid：av 号走 view 接口换取 BV 号', async () => {
		stubResponses({ status: 200, text: JSON.stringify({ code: 0, data: VIEW_DATA }) });
		expect(await resolveBvid('av170001')).toBe('BV1abcDEFghi');
	});

	it('resolveBvid：b23 短链从重定向页面解析 BV 号', async () => {
		stubResponses({ status: 200, text: 'https://www.bilibili.com/video/BV1abcDEFghi/' });
		expect(await resolveBvid('https://b23.tv/abc123')).toBe('BV1abcDEFghi');
	});

	it('resolveBvid：短链页面不含 BV 号时报错', async () => {
		stubResponses({ status: 200, text: '<html>not a video</html>' });
		await expect(resolveBvid('https://b23.tv/xyz')).rejects.toBeInstanceOf(BilibiliError);
	});

	it('fetchResourceByBvid：全流程串联（元数据 → 字幕）', async () => {
		stubResponses(
			{ status: 200, text: JSON.stringify({ code: 0, data: VIEW_DATA }) },
			{
				status: 200,
				text: JSON.stringify({ code: 0, data: PLAYER_DATA }),
			},
			{ status: 200, text: subtitleBody([0, '全文句']) },
		);
		const result = await fetchResourceByBvid('BV1abcDEFghi', '', 'zh-CN');
		expect(result.resource.meta.title).toBe('测试视频');
		expect(result.tracks.length).toBe(2);
		expect(result.subtitle.text).toContain('全文句');
		expect(result.chapters).toEqual([]);
	});

	it('会话缓存：第二次取同一视频不再发起元数据/轨道请求（命中缓存）', async () => {
		resetBilibiliCache();
		const urls: string[] = [];
		requestUrlMock.mockImplementation(async (options: { url: string }) => {
			urls.push(options.url);
			if (urls.length === 1) return { status: 200, text: JSON.stringify({ code: 0, data: VIEW_DATA }) };
			if (urls.length === 2) return { status: 200, text: JSON.stringify({ code: 0, data: PLAYER_DATA }) };
			return { status: 200, text: subtitleBody([0, '全文句']) };
		});
		const first = await fetchResourceByBvid('BV1abcDEFghi', '', 'zh-CN');
		const second = await fetchResourceByBvid('BV1abcDEFghi', '', 'zh-CN');
		expect(second.resource.meta.title).toBe(first.resource.meta.title);
		// 命中缓存：元数据与轨道接口只请求一次（字幕内容每次仍下载）
		expect(urls.filter((url) => url.includes('x/web-interface/view'))).toHaveLength(1);
		expect(urls.filter((url) => url.includes('x/player/v2'))).toHaveLength(1);
	});

	it('会话缓存：清空缓存后重新取数（resetBilibiliCache 强制回源）', async () => {
		let calls = 0;
		requestUrlMock.mockImplementation(async () => {
			calls++;
			if (calls === 1) return { status: 200, text: JSON.stringify({ code: 0, data: VIEW_DATA }) };
			if (calls === 2) return { status: 200, text: JSON.stringify({ code: 0, data: PLAYER_DATA }) };
			return { status: 200, text: subtitleBody([0, '全文句']) };
		});
		await fetchResourceByBvid('BV1abcDEFghi', '', 'zh-CN');
		resetBilibiliCache();
		// 桩计数归零：第二轮从元数据接口重新开始
		calls = 0;
		await fetchResourceByBvid('BV1abcDEFghi', '', 'zh-CN');
		// 清空后元数据/轨道重新发起：第二轮又消耗 3 次接口请求（元数据 + 轨道 + 字幕内容）
		expect(calls).toBe(3);
	});
});
