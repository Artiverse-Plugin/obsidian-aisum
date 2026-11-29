import { describe, expect, it } from 'vitest';
import { parseDanmakuXml } from './danmaku';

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
