export interface AnkiCard {
	front: string;
	back: string;
}

/** Anki 卡片数量上限：防止异常提示词输出导致卡片爆炸 */
export const ANKI_CARD_LIMIT = 50;

/** 默认解析的章节关键词（与内置中英模板的「关键概念」标题对应） */
export const DEFAULT_ANKI_SECTIONS = ['关键概念', 'key concepts'] as const;

/** 章节关键词中的正则元字符转义 */
function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 解析设置中的章节关键词（逗号分隔）；留空使用默认（关键概念 / Key concepts）。
 * 导出供单元测试。
 */
export function resolveAnkiSections(raw: string): string[] {
	const sections = raw
		.split(',')
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
	return sections.length > 0 ? sections : [...DEFAULT_ANKI_SECTIONS];
}

/**
 * 从总结正文解析 Anki 问答卡：定位任一命中 sections 关键词的章节标题，
 * 逐条列表项按第一个冒号（中文或英文）拆分为正面/背面。
 * 按 front 去重且不超过数量上限（导出供单元测试）。
 */
export function parseAnkiCards(summary: string, sections: readonly string[] = DEFAULT_ANKI_SECTIONS): AnkiCard[] {
	const sectionPatterns = sections.map((section) => new RegExp(escapeRegExp(section), 'i'));
	const isTargetSection = (heading: string): boolean => sectionPatterns.some((pattern) => pattern.test(heading));
	const cards: AnkiCard[] = [];
	const seen = new Set<string>();
	let inSection = false;
	for (const rawLine of summary.split('\n')) {
		const line = rawLine.trim();
		const isHeading = /^#{1,6}\s/.test(line);
		if (isHeading) {
			if (inSection) break;
			inSection = isTargetSection(line);
			continue;
		}
		if (!inSection) continue;
		const bullet = /^[-*]\s*(.+)$/.exec(line);
		if (!bullet?.[1]) continue;
		const content = bullet[1];
		const separatorIndex = content.search(/[：:]/);
		if (separatorIndex < 0) continue;
		const front = content.slice(0, separatorIndex).trim();
		const back = content.slice(separatorIndex + 1).trim();
		if (front && back && !seen.has(front)) {
			seen.add(front);
			cards.push({ front, back });
			if (cards.length >= ANKI_CARD_LIMIT) break;
		}
	}
	return cards;
}

/**
 * 构建 Anki 可导入 CSV：Pipe 分隔 + 导入指令头（Anki 2.1.55+），
 * 内容中的竖线与换行会被替换，避免破坏行结构。
 */
export function buildAnkiCsv(cards: AnkiCard[]): string {
	const sanitize = (text: string): string => text.replace(/\|/g, '｜').replace(/\r?\n/g, ' ');
	const lines = ['#separator:Pipe', '#html:false'];
	for (const card of cards) {
		lines.push(`${sanitize(card.front)}|${sanitize(card.back)}`);
	}
	return `${lines.join('\n')}\n`;
}
