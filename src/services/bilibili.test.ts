import { describe, expect, it } from 'vitest';
import {
	applyRequestedPage,
	extractChapters,
	extractJsonAfterMarker,
	mapApiError,
	parseAidFromInput,
	parseB23Code,
	parseBatchInputs,
	normalizeProtocolInput,
	parseBvidFromInput,
	parsePageParam,
	pickSubtitleTrack,
	pickSubtitleTracksForMerge,
	mergeSubtitleLines,
	parseSubtitleLines,
	toVideoMeta,
	videoUrlForPage,
	withPageMeta,
} from './bilibili';
import type { VideoResource } from './bilibili';
import type { SubtitleTrack, VideoMeta, VideoPage } from '../types';

function track(lan: string, isAi = false): SubtitleTrack {
	return { lan, lanDoc: lan, url: `https://example.com/${lan}.json`, isAi };
}

describe('parseBvidFromInput', () => {
	it('从 URL、纯 BV 号与混合文本中提取', () => {
		expect(parseBvidFromInput('https://www.bilibili.com/video/BV1abcDEFghi/?p=1')).toBe('BV1abcDEFghi');
		expect(parseBvidFromInput('BV1abcDEFghi')).toBe('BV1abcDEFghi');
		expect(parseBvidFromInput('看看这个 BV1abcDEFghi 视频')).toBe('BV1abcDEFghi');
	});
	it('无 BV 号返回 null', () => {
		expect(parseBvidFromInput('https://example.com/x')).toBeNull();
		expect(parseBvidFromInput('')).toBeNull();
	});
});

describe('parseB23Code', () => {
	it('解析短链代码', () => {
		expect(parseB23Code('https://b23.tv/abc123')).toBe('abc123');
		expect(parseB23Code('b23.tv/xyz')).toBe('xyz');
	});
	it('非短链返回 null', () => {
		expect(parseB23Code('https://www.bilibili.com/video/BV1abcDEFghi')).toBeNull();
	});
});

describe('parsePageParam', () => {
	it('解析 URL 中的 ?p= / &p= 参数', () => {
		expect(parsePageParam('https://www.bilibili.com/video/BV1abcDEFghi?p=3')).toBe(3);
		expect(parsePageParam('https://www.bilibili.com/video/BV1abcDEFghi/?spm=x&p=12&t=1')).toBe(12);
		expect(parsePageParam('https://b23.tv/BV1abcDEFghi?p=1')).toBe(1);
	});
	it('无参数、非法值或形近参数返回 null', () => {
		expect(parsePageParam('BV1abcDEFghi')).toBeNull();
		expect(parsePageParam('https://www.bilibili.com/video/BV1abcDEFghi/')).toBeNull();
		expect(parsePageParam('https://www.bilibili.com/video/BV1abcDEFghi?page=3')).toBeNull();
		expect(parsePageParam('https://www.bilibili.com/video/BV1abcDEFghi?p=0')).toBeNull();
		expect(parsePageParam('https://www.bilibili.com/video/BV1abcDEFghi?p=')).toBeNull();
	});
});

describe('parseAidFromInput', () => {
	it('解析 av 号（大小写与 URL 形式）', () => {
		expect(parseAidFromInput('av170001')).toBe(170001);
		expect(parseAidFromInput('AV170001')).toBe(170001);
		expect(parseAidFromInput('https://www.bilibili.com/video/av170001/?p=2')).toBe(170001);
		expect(parseAidFromInput('https://b23.tv/av170001')).toBe(170001);
	});
	it('BV 号内嵌 av 字样与普通文本不误匹配', () => {
		// BV 号内 "av" 前是词字符、后非数字，均不构成边界
		expect(parseAidFromInput('BV1av1234567')).toBeNull();
		expect(parseAidFromInput('BV1avDxEFGhi')).toBeNull();
		expect(parseAidFromInput('随便聊聊 av 是什么')).toBeNull();
		expect(parseAidFromInput('')).toBeNull();
	});
});

describe('applyRequestedPage', () => {
	function multiPageResource(): VideoResource {
		const raw = {
			bvid: 'BV1abcDEFghi',
			title: '标题',
			cid: 42,
			duration: 600,
			pages: [
				{ cid: 42, page: 1, part: '第一P', duration: 300 },
				{ cid: 99, page: 2, part: '第二P', duration: 200 },
				// 接口未返回时长的分P：时长为 0
				{ cid: 55, page: 3, part: '第三P' },
			],
		};
		const resource = toVideoMeta(raw, 'BV1abcDEFghi');
		if (!resource) throw new Error('fixture 解析失败');
		return resource;
	}
	it('未提供分P参数时保持主 cid，链接不带分P参数', () => {
		expect(applyRequestedPage(multiPageResource()).cid).toBe(42);
		const resource = applyRequestedPage(multiPageResource(), undefined);
		expect(resource.cid).toBe(42);
		expect(resource.meta.url).toBe('https://www.bilibili.com/video/BV1abcDEFghi/');
	});
	it('指定分P时切换到对应 cid，链接随分P；整视频时长不变', () => {
		const third = applyRequestedPage(multiPageResource(), 3);
		expect(third.cid).toBe(55);
		expect(third.pages.find((page) => page.cid === 55)?.duration).toBe(0);
		// P2 及以后带 ?p=N：时间戳跳转链接与笔记链接落到被总结的分P
		expect(applyRequestedPage(multiPageResource(), 2).meta.url).toBe(
			'https://www.bilibili.com/video/BV1abcDEFghi/?p=2',
		);
		// P1 保持不带参数的原链接；meta.duration 始终是整视频时长
		const first = applyRequestedPage(multiPageResource(), 1);
		expect(first.meta.url).toBe('https://www.bilibili.com/video/BV1abcDEFghi/');
		expect(first.meta.duration).toBe(600);
	});
	it('分P不存在时抛出明确错误（不静默回退 P1）', () => {
		expect(() => applyRequestedPage(multiPageResource(), 5)).toThrow(/P5/);
	});
	it('非法分P值（0/负数）按未提供处理', () => {
		expect(() => applyRequestedPage(multiPageResource(), 0)).not.toThrow();
	});
	it('单P视频指定不存在的分P同样报错', () => {
		const single = toVideoMeta({ title: 'T', cid: 7 }, 'BV1abcDEFghi');
		if (!single) throw new Error('fixture 解析失败');
		expect(() => applyRequestedPage(single, 2)).toThrow(/P2/);
	});
});

describe('withPageMeta / videoUrlForPage', () => {
	const base: VideoMeta = {
		bvid: 'BV1abcDEFghi',
		title: '标题',
		author: 'UP 主',
		publishDate: 0,
		duration: 600,
		desc: '',
		cover: '',
		url: videoUrlForPage('BV1abcDEFghi', 1),
		source: 'bilibili',
	};
	it('P2 及以后链接带 ?p=N；P1 恢复为不带参数的原链接；其余字段不变', () => {
		const second: VideoPage = { cid: 99, page: 2, title: '第二P', duration: 200 };
		const adjusted = withPageMeta(base, second);
		expect(adjusted.url).toBe('https://www.bilibili.com/video/BV1abcDEFghi/?p=2');
		expect({ ...adjusted, url: base.url }).toEqual(base);
		// 可对已调整过的元数据重复调用（页面内来回切换分P）
		const first: VideoPage = { cid: 42, page: 1, title: '第一P', duration: 300 };
		expect(withPageMeta(adjusted, first).url).toBe('https://www.bilibili.com/video/BV1abcDEFghi/');
	});
	it('没有 BV 号（手动转写）或没有分P时保持原链接', () => {
		const manual: VideoMeta = { ...base, bvid: '', url: 'https://example.com/x', source: 'manual' };
		const page: VideoPage = { cid: 1, page: 2, title: 't', duration: 1 };
		expect(withPageMeta(manual, page).url).toBe('https://example.com/x');
		expect(withPageMeta(base, undefined)).toBe(base);
	});
});

describe('extractChapters', () => {
	it('提取合法看点条目', () => {
		const chapters = extractChapters({
			view_points: [
				{ from: 0, to: 30, content: '开场' },
				{ from: 30.5, to: 60, content: '正文' },
			],
		});
		expect(chapters).toEqual([
			{ from: 0, to: 30, content: '开场' },
			{ from: 30.5, to: 60, content: '正文' },
		]);
	});
	it('缺失标题或非法时间的条目跳过；无字段/空数据返回空数组', () => {
		expect(
			extractChapters({
				view_points: [
					{ from: 10, to: 5, content: '时间倒置' },
					{ from: 0, to: 10, content: '  ' },
					{ content: '缺时间' },
				],
			}),
		).toEqual([]);
		expect(extractChapters({})).toEqual([]);
		expect(extractChapters(null)).toEqual([]);
	});
});

describe('pickSubtitleTrack', () => {
	const tracks = [track('en'), track('ai-zh', true), track('zh-CN')];
	it('精确匹配优先级最高的语言', () => {
		expect(pickSubtitleTrack(tracks, 'zh-CN, ai-zh')?.lan).toBe('zh-CN');
	});
	it('前缀匹配回退', () => {
		expect(pickSubtitleTrack(tracks, 'zh')?.lan).toBe('zh-CN');
	});
	it('无匹配时回退第一条可用轨道', () => {
		expect(pickSubtitleTrack(tracks, 'fr, de')?.lan).toBe('en');
	});
	it('空偏好与空列表', () => {
		expect(pickSubtitleTrack(tracks, '')?.lan).toBe('en');
		expect(pickSubtitleTrack([], 'zh-CN')).toBeNull();
	});
});

describe('toVideoMeta', () => {
	const raw = {
		bvid: 'BV1abcDEFghi',
		title: '标题',
		cid: 42,
		owner: { name: 'UP 主' },
		pubdate: 1700000000,
		duration: 615,
		desc: ' 描述 ',
		pic: 'https://img.example.com/a.jpg',
	};
	it('归一化字段并构造页面链接', () => {
		const resource = toVideoMeta(raw, 'BV1fallback0');
		expect(resource?.meta.title).toBe('标题');
		expect(resource?.meta.author).toBe('UP 主');
		expect(resource?.meta.desc).toBe('描述');
		expect(resource?.meta.duration).toBe(615);
		expect(resource?.meta.cover).toBe('https://img.example.com/a.jpg');
		expect(resource?.cid).toBe(42);
		expect(resource?.meta.url).toBe('https://www.bilibili.com/video/BV1abcDEFghi/');
	});
	it('缺失标题或 cid 时返回 null', () => {
		expect(toVideoMeta({ ...raw, title: '' }, 'x')).toBeNull();
		expect(toVideoMeta({ ...raw, cid: 0 }, 'x')).toBeNull();
		expect(toVideoMeta(null, 'x')).toBeNull();
	});
	it('提取多P列表', () => {
		const resource = toVideoMeta(
			{ ...raw, pages: [{ cid: 42, page: 1, part: '第一P' }, { cid: 99, page: 2, part: '第二P' }] },
			'BV1abcDEFghi',
		);
		expect(resource?.pages).toEqual([
			{ cid: 42, page: 1, title: '第一P', duration: 0 },
			{ cid: 99, page: 2, title: '第二P', duration: 0 },
		]);
	});
	it('分P列表带各自的时长；无 pages 字段时单分P 的时长取整视频时长', () => {
		const resource = toVideoMeta(
			{
				...raw,
				pages: [
					{ cid: 42, page: 1, part: '第一P', duration: 300 },
					{ cid: 99, page: 2, part: '第二P', duration: 315 },
				],
			},
			'BV1abcDEFghi',
		);
		expect(resource?.pages.map((page) => page.duration)).toEqual([300, 315]);
		expect(toVideoMeta(raw, 'BV1abcDEFghi')?.pages).toEqual([{ cid: 42, page: 1, title: '标题', duration: 615 }]);
	});
	it('无 pages 字段时回退为单分P', () => {
		const resource = toVideoMeta({ title: 'T', cid: 7 }, 'BV1abcDEFghi');
		expect(resource?.pages).toEqual([{ cid: 7, page: 1, title: 'T', duration: 0 }]);
	});
	it('缺省字段有合理回退', () => {
		const resource = toVideoMeta({ title: 'T', cid: 1 }, 'BV1abcDEFghi');
		expect(resource?.meta.author).toBe('未知作者');
		expect(resource?.meta.bvid).toBe('BV1abcDEFghi');
		expect(resource?.meta.url).toBe('https://www.bilibili.com/video/BV1abcDEFghi/');
	});
});

describe('parseBatchInputs', () => {
	it('提取多个 BV 号并去重', () => {
		expect(parseBatchInputs('BV1abcDEFghi 和 BV1abcDEFghi 还有 BV1xyzWVUTsr')).toEqual([
			'BV1abcDEFghi',
			'BV1xyzWVUTsr',
		]);
	});
	it('提取 b23 短链（大小写不敏感）', () => {
		expect(parseBatchInputs('https://b23.tv/abc123 https://B23.TV/xyz789')).toEqual([
			'https://b23.tv/abc123',
			'https://b23.tv/xyz789',
		]);
	});
	it('提取 av 号（大小写不敏感，归一为小写），排在 BV 号与短链之后', () => {
		expect(parseBatchInputs('av170001 与 AV170002')).toEqual(['av170001', 'av170002']);
		expect(parseBatchInputs('av170001 https://www.bilibili.com/video/av170002/ BV1abcDEFghi')).toEqual([
			'BV1abcDEFghi',
			'av170001',
			'av170002',
		]);
	});
	it('短链里内嵌的 av 号只按短链处理；普通单词里的 av 不误匹配', () => {
		expect(parseBatchInputs('https://b23.tv/av170001')).toEqual(['https://b23.tv/av170001']);
		expect(parseBatchInputs('java8 和 AV170001')).toEqual(['av170001']);
	});
	it('无匹配时原样返回单个输入', () => {
		expect(parseBatchInputs('随便一段文字')).toEqual(['随便一段文字']);
	});
	it('空输入返回空数组', () => {
		expect(parseBatchInputs('   ')).toEqual([]);
	});
});

describe('normalizeProtocolInput', () => {
	it('+ 分隔的多个链接归一化为空格分隔', () => {
		expect(normalizeProtocolInput('BV1abcDEFghi+BV1xyzWVUTsr')).toBe('BV1abcDEFghi BV1xyzWVUTsr');
	});
	it('去除首尾空白，空输入返回空串', () => {
		expect(normalizeProtocolInput('  BV1abcDEFghi \n')).toBe('BV1abcDEFghi');
		expect(normalizeProtocolInput('')).toBe('');
	});
});

describe('mapApiError', () => {
	it('风控码提示配置 Cookie', () => {
		expect(mapApiError(-412, '')).toContain('风控');
		expect(mapApiError(-352, '')).toContain('风控');
	});
	it('视频不存在与仅自己可见', () => {
		expect(mapApiError(-404, '')).toContain('不存在');
		expect(mapApiError(62002, '')).toContain('不存在');
		expect(mapApiError(62012, '')).toContain('UP 主');
	});
	it('请求错误附带服务端消息', () => {
		expect(mapApiError(-400, 'bad params')).toContain('bad params');
	});
	it('未知错误码透传', () => {
		expect(mapApiError(12345, '')).toContain('12345');
	});
});

describe('extractJsonAfterMarker', () => {
	it('按花括号配对提取 JSON，忽略字符串内的花括号', () => {
		const html = 'x=1;window.__INITIAL_STATE__={"a":{"b":"}{"},"c":1};tail';
		expect(extractJsonAfterMarker(html, 'window.__INITIAL_STATE__=')).toBe(
			'{"a":{"b":"}{"},"c":1}',
		);
	});
	it('处理字符串内的转义引号与反斜杠', () => {
		const html = 'window.__INITIAL_STATE__={"a":"he said \\"hi\\" \\\\ {"}';
		expect(extractJsonAfterMarker(html, 'window.__INITIAL_STATE__=')).toBe(
			'{"a":"he said \\"hi\\" \\\\ {"}',
		);
	});
	it('无标记、非对象开头或不完整 JSON 返回 null', () => {
		expect(extractJsonAfterMarker('nothing here', 'm=')).toBeNull();
		expect(extractJsonAfterMarker('m=[1,2]', 'm=')).toBeNull();
		expect(extractJsonAfterMarker('m={"a":', 'm=')).toBeNull();
	});
});

describe('parseSubtitleLines', () => {
	it('过滤空行、按时间排序（导出供合并路径复用）', () => {
		const lines = parseSubtitleLines({
			body: [
				{ from: 30, content: '  ' },
				{ from: 5, content: '第一句' },
				{ from: 12, content: '第二句' },
			],
		});
		expect(lines).toEqual([
			{ from: 5, content: '第一句' },
			{ from: 12, content: '第二句' },
		]);
	});
	it('非对象 / 空 body 返回空数组', () => {
		expect(parseSubtitleLines(null)).toEqual([]);
		expect(parseSubtitleLines({ body: [] })).toEqual([]);
	});
	it('时间戳缺失 / 非法时跳过该行；0 是合法时间保留', () => {
		const lines = parseSubtitleLines({
			body: [
				{ content: '无时间戳' },
				{ from: 'abc', content: '非法时间戳' },
				{ from: 0, content: '视频开头' },
				{ from: '12', content: '数字字符串' },
			],
		});
		expect(lines).toEqual([
			{ from: 0, content: '视频开头' },
			{ from: 12, content: '数字字符串' },
		]);
	});
});

describe('pickSubtitleTracksForMerge', () => {
	it('按语言优先级选轨道，主轨道在前，其余轨道补充在后', () => {
		const tracks = [track('zh-CN'), track('en'), track('ai-zh')];
		const picked = pickSubtitleTracksForMerge(tracks, 'en, zh-CN');
		expect(picked.map((item) => item.lan)).toEqual(['en', 'zh-CN', 'ai-zh']);
	});
	it('空轨道列表返回空数组', () => {
		expect(pickSubtitleTracksForMerge([], 'zh-CN')).toEqual([]);
	});
});

describe('mergeSubtitleLines', () => {
	it('时间接近且内容相同的行去重（AI 与人工字幕重叠）', () => {
		const out = mergeSubtitleLines([
			{ from: 10, content: '同一句', order: 0 },
			{ from: 11, content: '同一句', order: 1 },
			{ from: 20, content: '另一句', order: 2 },
		]);
		expect(out).toEqual(['[00:10] 同一句', '[00:20] 另一句']);
	});
	it('时间接近但内容不同都保留（中英对照）', () => {
		const out = mergeSubtitleLines([
			{ from: 10, content: '同一句', order: 0 },
			{ from: 11, content: 'same line', order: 1 },
		]);
		expect(out).toEqual(['[00:10] 同一句', '[00:11] same line']);
	});
	it('跨轨道按时间排序输出', () => {
		const out = mergeSubtitleLines([
			{ from: 30, content: 'B', order: 1 },
			{ from: 5, content: 'A', order: 0 },
		]);
		expect(out).toEqual(['[00:05] A', '[00:30] B']);
	});
	it('交错字幕：同内容隔行重复（中间夹不同内容行、时间差在窗口内）也能去重', () => {
		const out = mergeSubtitleLines([
			{ from: 10, content: '同一句', order: 0 },
			{ from: 11, content: '另一句', order: 0 },
			{ from: 12, content: '同一句', order: 1 },
		]);
		expect(out).toEqual(['[00:10] 同一句', '[00:11] 另一句']);
	});
});
