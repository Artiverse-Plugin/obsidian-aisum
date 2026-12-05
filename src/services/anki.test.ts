import { describe, expect, it } from 'vitest';
import { DEFAULT_ANKI_SECTIONS, buildAnkiCsv, parseAnkiCards, resolveAnkiSections } from './anki';

describe('parseAnkiCards', () => {
	it('解析中文「关键概念」章节的列表项', () => {
		const summary = [
			'## 一句话摘要',
			'- 摘要内容',
			'## 关键概念',
			'- Transformer：基于自注意力机制的模型架构',
			'- 注意力机制：让模型动态关注输入的不同部分',
			'## 金句',
		].join('\n');
		expect(parseAnkiCards(summary)).toEqual([
			{ front: 'Transformer', back: '基于自注意力机制的模型架构' },
			{ front: '注意力机制', back: '让模型动态关注输入的不同部分' },
		]);
	});
	it('解析英文 Key concepts 章节（大小写不敏感）', () => {
		const summary = '## key CONCEPTS\n- attention: dynamic weighting of inputs';
		expect(parseAnkiCards(summary)).toEqual([{ front: 'attention', back: 'dynamic weighting of inputs' }]);
	});
	it('章节后的其他标题终止采集', () => {
		const summary = '## 关键概念\n- A：B\n## 详细总结\n- C：D';
		expect(parseAnkiCards(summary)).toEqual([{ front: 'A', back: 'B' }]);
	});
	it('缺少冒号分隔的行跳过；无章节返回空', () => {
		expect(parseAnkiCards('## 关键概念\n- 无法拆分的一行\n- ok：yes')).toEqual([{ front: 'ok', back: 'yes' }]);
		expect(parseAnkiCards('没有章节')).toEqual([]);
	});
	it('按 front 去重且不超过数量上限', () => {
		const lines = ['## 关键概念'];
		for (let i = 0; i < 60; i++) {
			lines.push(`- t${i}：b${i}`);
		}
		lines.push('- t0：重复项');
		const cards = parseAnkiCards(lines.join('\n'));
		expect(cards).toHaveLength(50);
		expect(cards[0]).toEqual({ front: 't0', back: 'b0' });
	});
	it('自定义章节关键词解析（关键词中的正则元字符被转义）', () => {
		const summary = [
			'## 关键概念',
			'- A：B',
			'## 行动建议（带括号）',
			'- 复盘：每天回顾当天内容',
			'## 金句',
		].join('\n');
		const cards = parseAnkiCards(summary, ['行动建议（带括号）']);
		expect(cards).toEqual([{ front: '复盘', back: '每天回顾当天内容' }]);
	});
});

describe('resolveAnkiSections', () => {
	it('解析逗号分隔关键词并去空白', () => {
		expect(resolveAnkiSections(' 关键概念 , 行动建议 ')).toEqual(['关键概念', '行动建议']);
	});
	it('留空回退为默认章节', () => {
		expect(resolveAnkiSections('  ')).toEqual([...DEFAULT_ANKI_SECTIONS]);
		expect(resolveAnkiSections('')).toEqual([...DEFAULT_ANKI_SECTIONS]);
	});
});

describe('buildAnkiCsv', () => {
	it('输出导入指令头与 Pipe 分隔行', () => {
		const csv = buildAnkiCsv([
			{ front: '术语', back: '解释' },
			{ front: 'a|b', back: 'x\ny' },
		]);
		expect(csv).toBe('#separator:Pipe\n#html:false\n术语|解释\na｜b|x y\n');
	});
});
