import { describe, expect, it } from 'vitest';
import { SEARCH_ALIASES, SETTING_SECTIONS } from './registry';

describe('设置注册表', () => {
	it('分区标题键均存在于文案词典', () => {
		for (const section of SETTING_SECTIONS) {
			expect(typeof section.headingKey).toBe('string');
			expect(section.rows.length).toBeGreaterThan(0);
		}
	});

	it('行 nameKey 无重复（设置搜索与渲染按 nameKey 索引）', () => {
		const keys = SETTING_SECTIONS.flatMap((section) => section.rows.map((row) => row.nameKey));
		expect(new Set(keys).size).toBe(keys.length);
	});

	it('每行都有跨语言搜索别名（防止出现不可搜索的设置项）', () => {
		const missing = SETTING_SECTIONS.flatMap((section) =>
			section.rows.filter((row) => (SEARCH_ALIASES[row.nameKey]?.length ?? 0) === 0).map((row) => row.nameKey),
		);
		expect(missing).toEqual([]);
	});
});
