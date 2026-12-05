import { describe, expect, it } from 'vitest';
import {
	DANMAKU_SAMPLE_LIMIT,
	parseDanmakuXml,
	resolveDanmakuSampleLimit,
	sampleDanmaku,
} from './danmaku';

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

describe('sampleDanmaku', () => {
	const items = Array.from({ length: 10 }, (_, index) => ({ time: index, text: `d${index}` }));
	it('不超限时原样返回（返回副本，不改动入参）', () => {
		const sampled = sampleDanmaku(items, 10);
		expect(sampled).toEqual(items);
		expect(sampled).not.toBe(items);
	});
	it('超限时按等步长采样到上限，保持时间顺序与分布', () => {
		const sampled = sampleDanmaku(items, 4);
		expect(sampled.map((item) => item.time)).toEqual([0, 2, 5, 7]);
		expect(sampleDanmaku(items, 1)).toHaveLength(1);
	});
	it('上限非法（0 / 负数 / 小数）时至少保留 1 条', () => {
		expect(sampleDanmaku(items, 0)).toHaveLength(1);
		expect(sampleDanmaku(items, -3)).toHaveLength(1);
		expect(sampleDanmaku(items, 2.9)).toHaveLength(2);
	});
});

describe('resolveDanmakuSampleLimit', () => {
	it('合法范围（50-2000）原样生效，非法值回退默认 600', () => {
		expect(resolveDanmakuSampleLimit(50)).toBe(50);
		expect(resolveDanmakuSampleLimit(2000)).toBe(2000);
		expect(resolveDanmakuSampleLimit(10)).toBe(DANMAKU_SAMPLE_LIMIT);
		expect(resolveDanmakuSampleLimit(5000)).toBe(DANMAKU_SAMPLE_LIMIT);
		expect(resolveDanmakuSampleLimit(100.5)).toBe(DANMAKU_SAMPLE_LIMIT);
	});
});
