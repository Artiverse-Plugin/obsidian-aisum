/** Node 测试环境下模拟 Obsidian 渲染器的 window 全局，使 utils/net 的 window.* 定时器可用 */
Object.assign(globalThis, { window: globalThis });
