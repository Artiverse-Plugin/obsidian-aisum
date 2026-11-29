import { describe, expect, it } from 'vitest';
import { migrateSettings } from './migrate';

describe('migrateSettings', () => {
	it('v1 旧配置（无档案）迁入默认档案', () => {
		const settings = migrateSettings(
			{ apiBaseUrl: 'https://a.example.com/v1', apiKey: 'k', model: 'm1' },
			1,
		);
		expect(settings.providers).toHaveLength(1);
		expect(settings.providers[0]).toMatchObject({
			name: '默认',
			baseUrl: 'https://a.example.com/v1',
			apiKey: 'k',
			model: 'm1',
		});
		expect(settings.activeProvider).toBe('默认');
	});
	it('已有档案时保留，失效的 activeProvider 回退到第一个', () => {
		const settings = migrateSettings(
			{
				providers: [
					{ name: 'A', baseUrl: 'https://a', apiKey: 'ka', model: 'ma' },
					{ name: 'B', baseUrl: 'https://b', apiKey: 'kb', model: 'mb' },
				],
				activeProvider: '不存在',
			},
			4,
		);
		expect(settings.providers).toHaveLength(2);
		expect(settings.activeProvider).toBe('A');
	});
	it('非法数值字段被规范化', () => {
		const settings = migrateSettings({ temperature: 9, maxTokens: -5, timeoutSeconds: 0.5 }, 3);
		expect(settings.temperature).toBe(2);
		expect(settings.maxTokens).toBe(4096);
		expect(settings.timeoutSeconds).toBe(120);
	});
	it('transcriptSaveMode 未知值回退为默认，合法值保留', () => {
		const fallback = migrateSettings({ transcriptSaveMode: 'unknown' }, 4);
		expect(fallback.transcriptSaveMode).toBe('off');
		const valid = migrateSettings({ transcriptSaveMode: 'file' }, 4);
		expect(valid.transcriptSaveMode).toBe('file');
	});
	it('v4 旧配置迁入默认提示词预设，模板保持原值', () => {
		const settings = migrateSettings({ promptTemplate: '自定义模板' }, 4);
		expect(settings.promptPresets).toEqual([{ name: '默认', template: '自定义模板' }]);
		expect(settings.activePromptPreset).toBe('默认');
		expect(settings.promptTemplate).toBe('自定义模板');
	});
	it('batchConcurrency 钳制到 1-3', () => {
		expect(migrateSettings({ batchConcurrency: 9 }, 4).batchConcurrency).toBe(1);
		expect(migrateSettings({ batchConcurrency: 0.5 }, 4).batchConcurrency).toBe(1);
		expect(migrateSettings({ batchConcurrency: 3 }, 4).batchConcurrency).toBe(3);
	});
	it('同名档案与预设去重保留首个', () => {
		const settings = migrateSettings(
			{
				providers: [
					{ name: 'A', baseUrl: 'https://first', apiKey: 'k1', model: 'm1', temperature: 0.1, maxTokens: 100, timeoutSeconds: 30 },
					{ name: 'A', baseUrl: 'https://second', apiKey: 'k2', model: 'm2', temperature: 0.2, maxTokens: 200, timeoutSeconds: 60 },
				],
				promptPresets: [
					{ name: 'P', template: 'first' },
					{ name: 'P', template: 'second' },
				],
			},
			6,
		);
		expect(settings.providers).toHaveLength(1);
		expect(settings.providers[0]?.baseUrl).toBe('https://first');
		expect(settings.promptPresets).toHaveLength(1);
		expect(settings.promptPresets[0]?.template).toBe('first');
	});
});
