/** 容错 JSON 访问工具，用于解析第三方接口返回，避免接口变更导致崩溃 */

export function asRecord(value: unknown): Record<string, unknown> | null {
	if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	return null;
}

export function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

export function asNumber(value: unknown): number {
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
		return Number(value);
	}
	return 0;
}

/** 安全解析 JSON，失败返回 null */
export function safeParseJson(text: string): unknown {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return null;
	}
}

/** 读取对象属性（支持点号路径与数字下标，如 "choices.0.message.content"） */
export function pick(value: unknown, path: string): unknown {
	let current: unknown = value;
	for (const key of path.split('.')) {
		const array = asArray(current);
		if (array.length > 0 && /^\d+$/.test(key)) {
			current = array[Number(key)];
			continue;
		}
		const record = asRecord(current);
		if (!record) return undefined;
		current = record[key];
	}
	return current;
}
