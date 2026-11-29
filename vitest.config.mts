import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** 单元测试配置：obsidian 模块替换为桩实现，并在 Node 环境注入 window 全局 */
export default defineConfig({
	resolve: {
		alias: {
			obsidian: fileURLToPath(new URL('./src/test/mocks/obsidian.ts', import.meta.url)),
		},
	},
	test: {
		environment: 'node',
		setupFiles: ['src/test/setup.ts'],
		include: ['src/**/*.test.ts'],
	},
});
