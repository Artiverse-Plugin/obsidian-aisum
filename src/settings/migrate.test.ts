import { describe, expect, it } from 'vitest';
import { migrateSettings } from './migrate';
import { DEFAULT_SETTINGS } from '../types';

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
	it('新增设置项：非法取值回退默认，合法值保留', () => {
		const fallback = migrateSettings(
			{
				distillConcurrency: 9,
				danmakuSampleLimit: 1,
				accentColor: 'neon',
				fileNameTemplate: '   ',
				extraInstructions: 42,
			},
			6,
		);
		expect(fallback.distillConcurrency).toBe(3);
		expect(fallback.danmakuSampleLimit).toBe(600);
		expect(fallback.accentColor).toBe('blue');
		expect(fallback.fileNameTemplate).toBe('{{bvid}}-{{title}}');
		expect(fallback.extraInstructions).toBe('');
		expect(fallback.extraBody).toBe('');
		const kept = migrateSettings(
			{
				distillConcurrency: 1,
				danmakuSampleLimit: 2000,
				accentColor: 'teal',
				fileNameTemplate: '{{date}} {{title}}',
				extraInstructions: '控制篇幅',
				extraBody: '{"a":1}',
				linkTimestamps: false,
				showCover: false,
				showHistory: false,
				writeGenerationNotes: false,
				autoCopySummary: true,
			},
			6,
		);
		expect(kept).toMatchObject({
			distillConcurrency: 1,
			danmakuSampleLimit: 2000,
			accentColor: 'teal',
			fileNameTemplate: '{{date}} {{title}}',
			extraInstructions: '控制篇幅',
			extraBody: '{"a":1}',
			linkTimestamps: false,
			showCover: false,
			showHistory: false,
			writeGenerationNotes: false,
			autoCopySummary: true,
		});
	});
	it('v6 及更早档案缺失的自定义请求参数回填为当时全局值', () => {
		const legacy = migrateSettings(
			{
				extraBody: '{"thinking":{"type":"disabled"}}',
				providers: [{ name: 'A', baseUrl: 'https://a', apiKey: 'k', model: 'm' }],
			},
			6,
		);
		expect(legacy.providers[0]?.extraBody).toBe('{"thinking":{"type":"disabled"}}');
		// 全新安装：由顶层配置迁入的默认档案同样带上该字段
		expect(migrateSettings({}, 1).providers[0]?.extraBody).toBe('');
	});
	it('v6 → v7：「追加时间戳」此前与「询问」行为相同，迁移为 ask 以保持升级前的表现', () => {
		expect(migrateSettings({ conflictStrategy: 'timestamp' }, 6).conflictStrategy).toBe('ask');
		// 更早的版本同样迁移；其余策略不受影响
		expect(migrateSettings({ conflictStrategy: 'timestamp' }, 1).conflictStrategy).toBe('ask');
		expect(migrateSettings({ conflictStrategy: 'overwrite' }, 6).conflictStrategy).toBe('overwrite');
		expect(migrateSettings({ conflictStrategy: 'ask' }, 6).conflictStrategy).toBe('ask');
	});
	it('v7 起：「追加时间戳」是用户的明确选择，保持不变', () => {
		expect(migrateSettings({ conflictStrategy: 'timestamp' }, 7).conflictStrategy).toBe('timestamp');
	});
	it('冲突策略未知值回退默认；默认值为 ask', () => {
		expect(DEFAULT_SETTINGS.conflictStrategy).toBe('ask');
		expect(migrateSettings({ conflictStrategy: 'no-such-mode' }, 7).conflictStrategy).toBe('ask');
		expect(migrateSettings({}, 7).conflictStrategy).toBe('ask');
	});
	it('v7 及更早的设置与档案缺少模型兼容模式时回填为 auto；合法值保留，未知值回退默认', () => {
		const legacy = migrateSettings(
			{ providers: [{ name: 'A', baseUrl: 'https://a', apiKey: 'k', model: 'm' }] },
			7,
		);
		expect(legacy.compatMode).toBe('auto');
		expect(legacy.providers[0]?.compatMode).toBe('auto');
		const kept = migrateSettings(
			{
				compatMode: 'reasoning',
				providers: [{ name: 'A', baseUrl: 'https://a', apiKey: 'k', model: 'm', compatMode: 'standard' }],
			},
			7,
		);
		expect(kept.compatMode).toBe('reasoning');
		expect(kept.providers[0]?.compatMode).toBe('standard');
		expect(migrateSettings({ compatMode: 'no-such' }, 7).compatMode).toBe('auto');
	});
});
