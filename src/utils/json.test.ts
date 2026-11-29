import { describe, expect, it } from 'vitest';
import { asArray, asNumber, asRecord, asString, pick, safeParseJson } from './json';

describe('asRecord', () => {
	it('对象原样返回', () => {
		const value = { a: 1 };
		expect(asRecord(value)).toBe(value);
	});
	it('数组、null 与原始类型返回 null', () => {
		expect(asRecord([1])).toBeNull();
		expect(asRecord(null)).toBeNull();
		expect(asRecord('x')).toBeNull();
	});
});

describe('asArray', () => {
	it('数组原样返回，其他返回空数组', () => {
		const value = [1, 2];
		expect(asArray(value)).toBe(value);
		expect(asArray('x')).toEqual([]);
		expect(asArray(null)).toEqual([]);
	});
});

describe('asNumber', () => {
	it('数字与数字字符串正常转换', () => {
		expect(asNumber(42)).toBe(42);
		expect(asNumber('3.5')).toBe(3.5);
	});
	it('非法输入返回 0', () => {
		expect(asNumber('abc')).toBe(0);
		expect(asNumber('')).toBe(0);
		expect(asNumber(NaN)).toBe(0);
		expect(asNumber(Infinity)).toBe(0);
		expect(asNumber(null)).toBe(0);
	});
});

describe('asString', () => {
	it('字符串原样返回，其他返回空串', () => {
		expect(asString('x')).toBe('x');
		expect(asString(5)).toBe('');
		expect(asString(null)).toBe('');
	});
});

describe('safeParseJson', () => {
	it('合法 JSON 正常解析', () => {
		expect(safeParseJson('{"a":1}')).toEqual({ a: 1 });
	});
	it('非法 JSON 返回 null', () => {
		expect(safeParseJson('{bad')).toBeNull();
	});
});

describe('pick', () => {
	const value = { choices: [{ message: { content: 'hi' } }] };
	it('支持点号路径与数字下标', () => {
		expect(pick(value, 'choices.0.message.content')).toBe('hi');
	});
	it('路径缺失返回 undefined', () => {
		expect(pick(value, 'choices.0.missing')).toBeUndefined();
		expect(pick(value, 'a.b.c')).toBeUndefined();
	});
	it('穿过原始类型返回 undefined', () => {
		expect(pick({ a: 1 }, 'a.b')).toBeUndefined();
	});
});
