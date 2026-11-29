import { describe, expect, it } from 'vitest';
import {
	extractJsonAfterMarker,
	parseB23Code,
	parseBatchInputs,
	parseBvidFromInput,
	parseDanmakuXml,
	pickSubtitleTrack,
	toVideoMeta,
} from './bilibili';
import type { SubtitleTrack } from '../types';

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
			{ cid: 42, page: 1, title: '第一P' },
			{ cid: 99, page: 2, title: '第二P' },
		]);
	});
	it('无 pages 字段时回退为单分P', () => {
		const resource = toVideoMeta({ title: 'T', cid: 7 }, 'BV1abcDEFghi');
		expect(resource?.pages).toEqual([{ cid: 7, page: 1, title: 'T' }]);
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
	it('无匹配时原样返回单个输入', () => {
		expect(parseBatchInputs('随便一段文字')).toEqual(['随便一段文字']);
	});
	it('空输入返回空数组', () => {
		expect(parseBatchInputs('   ')).toEqual([]);
	});
});

describe('parseDanmakuXml', () => {
	it('解析时间与文本并解码 XML 实体，跳过空条目', () => {
		const xml = '<i><d p="12.5,1,25,0,0,0,0">A&amp;B&lt;C</d><d p="65,1">正常</d><d p="30,1"></d></i>';
		expect(parseDanmakuXml(xml)).toEqual([
			{ time: 12.5, text: 'A&B<C' },
			{ time: 65, text: '正常' },
		]);
	});
	it('无条目返回空数组', () => {
		expect(parseDanmakuXml('<i></i>')).toEqual([]);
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
