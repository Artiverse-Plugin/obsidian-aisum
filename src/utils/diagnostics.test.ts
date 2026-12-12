import { beforeEach, describe, expect, it } from 'vitest';
import { clearErrors, getErrors, recordError } from './diagnostics';

describe('diagnostics', () => {
	beforeEach(() => {
		clearErrors();
	});

	it('记录错误并按时间顺序读取（最新在后）', () => {
		recordError('第一次错误');
		recordError('第二次错误');
		const errors = getErrors();
		expect(errors).toHaveLength(2);
		expect(errors[0]?.message).toBe('第一次错误');
		expect(errors[1]?.message).toBe('第二次错误');
		expect(errors[1]?.time).toBeGreaterThanOrEqual(errors[0]?.time ?? 0);
	});

	it('getErrors 返回副本：调用方改动不影响缓冲', () => {
		recordError('原始错误');
		const first = getErrors();
		first.pop();
		expect(getErrors()).toHaveLength(1);
	});

	it('超出容量（50 条）时淘汰最旧记录', () => {
		for (let index = 0; index < 60; index++) recordError(`错误 ${index}`);
		const errors = getErrors();
		expect(errors).toHaveLength(50);
		expect(errors[0]?.message).toBe('错误 10');
		expect(errors.at(-1)?.message).toBe('错误 59');
	});

	it('清空后仅记录新错误', () => {
		recordError('旧错误');
		clearErrors();
		expect(getErrors()).toEqual([]);
		recordError('新错误');
		expect(getErrors()).toHaveLength(1);
		expect(getErrors()[0]?.message).toBe('新错误');
	});
});
