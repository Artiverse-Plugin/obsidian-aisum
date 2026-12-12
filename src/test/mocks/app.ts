/**
 * 单元测试用的 App 桩：内存 vault + frontmatter 缓存。
 * 只实现「保存总结 / 已有总结检索 / 历史面板」依赖的最小接口（vault 与 metadataCache）；
 * TFile / TFolder 取自 obsidian 模块桩，与被测代码中的 instanceof 判断指向同一个类。
 */
import { TFile, TFolder, type App } from 'obsidian';

export interface StubFileInit {
	path: string;
	content?: string;
	/** 文件最后修改时间（Unix 毫秒）；缺省按写入先后递增，便于构造「最新一份」 */
	mtime?: number;
}

/** 桩文件：真实环境中正文在磁盘，这里直接挂在文件对象上 */
export interface StubFile extends TFile {
	content: string;
}

function baseName(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1);
}

/** 去掉扩展名的文件名主体（与 TFile.basename 语义一致） */
function stripExtension(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(0, dot) : name;
}

function unquote(value: string): string {
	return value.replace(/^"|"$/g, '');
}

/**
 * 极简 frontmatter 解析，只覆盖本插件写出的形态：
 * `key: "文本"` / 数值 / 布尔，以及 `key:` 下的 `  - "项"` 列表。无 frontmatter 返回 null。
 */
export function parseStubFrontmatter(content: string): Record<string, unknown> | null {
	if (!content.startsWith('---\n')) return null;
	const end = content.indexOf('\n---', 4);
	if (end < 0) return null;
	const result: Record<string, unknown> = {};
	let list: string[] | null = null;
	for (const line of content.slice(4, end).split('\n')) {
		const item = /^\s+-\s*(.*)$/.exec(line);
		if (item?.[1] !== undefined && list) {
			list.push(unquote(item[1]));
			continue;
		}
		const entry = /^([A-Za-z_]\w*):\s*(.*)$/.exec(line);
		if (!entry?.[1]) continue;
		const raw = entry[2] ?? '';
		if (raw === '') {
			list = [];
			result[entry[1]] = list;
			continue;
		}
		list = null;
		result[entry[1]] = /^-?\d+(\.\d+)?$/.test(raw)
			? Number(raw)
			: raw === 'true'
				? true
				: raw === 'false'
					? false
					: unquote(raw);
	}
	return result;
}

class StubVault {
	/** 路径 → 文件（保持插入顺序） */
	readonly files = new Map<string, StubFile>();
	private readonly folders = new Map<string, TFolder>();
	private clock = 1_700_000_000_000;

	constructor(inits: StubFileInit[]) {
		for (const init of inits) this.add(init);
	}

	/** 直接放入文件（已存在则整体替换），用于布置测试初始状态 */
	add(init: StubFileInit): StubFile {
		const name = baseName(init.path);
		const dot = name.lastIndexOf('.');
		const mtime = init.mtime ?? this.next();
		// 先补齐 TFile 的字段，再以 StubFile 视图使用（多出的 content 即正文）
		const file: StubFile = Object.assign(new TFile(), {
			path: init.path,
			name,
			basename: stripExtension(name),
			extension: dot > 0 ? name.slice(dot + 1) : '',
			stat: { ctime: mtime, mtime, size: (init.content ?? '').length },
			content: init.content ?? '',
		});
		this.files.set(init.path, file);
		return file;
	}

	private next(): number {
		this.clock += 1000;
		return this.clock;
	}

	async create(path: string, content: string): Promise<StubFile> {
		if (this.files.has(path) || this.folders.has(path)) {
			throw new Error(`file already exists: ${path}`);
		}
		return this.add({ path, content });
	}

	async modify(file: TFile, content: string): Promise<void> {
		const target = file as StubFile;
		if (!this.files.has(target.path)) throw new Error(`file not found: ${target.path}`);
		target.content = content;
		target.stat = { ...target.stat, mtime: this.next(), size: content.length };
	}

	async read(file: TFile): Promise<string> {
		const target = file as StubFile;
		if (!this.files.has(target.path)) throw new Error(`file not found: ${target.path}`);
		return target.content;
	}

	getMarkdownFiles(): TFile[] {
		return [...this.files.values()].filter((file) => file.extension === 'md');
	}

	getAbstractFileByPath(path: string): TFile | TFolder | null {
		return this.files.get(path) ?? this.folders.get(path) ?? null;
	}

	getRoot(): TFolder {
		return this.folder('');
	}

	async createFolder(path: string): Promise<TFolder> {
		if (this.files.has(path)) throw new Error(`file already exists: ${path}`);
		return this.folder(path);
	}

	/** 取得（必要时创建）目录节点；children 动态反映其中的直接子文件 */
	private folder(path: string): TFolder {
		const existing = this.folders.get(path);
		if (existing) return existing;
		const created = Object.assign(new TFolder(), { path, name: baseName(path), parent: null });
		Object.defineProperty(created, 'children', {
			get: () => {
				const prefix = path ? `${path}/` : '';
				return this.getMarkdownFiles().filter((file) => {
					if (!file.path.startsWith(prefix)) return false;
					const rest = file.path.slice(prefix.length);
					return rest.length > 0 && !rest.includes('/');
				});
			},
		});
		this.folders.set(path, created);
		return created;
	}
}

class StubMetadataCache {
	constructor(private readonly vault: StubVault) {}

	getFileCache(file: TFile): { frontmatter: Record<string, unknown> | null } | null {
		const stub = file as StubFile;
		if (!this.vault.files.has(stub.path)) return null;
		return { frontmatter: parseStubFrontmatter(stub.content) };
	}
}

export class StubApp {
	readonly vault: StubVault;
	readonly metadataCache: StubMetadataCache;

	constructor(files: StubFileInit[] = []) {
		this.vault = new StubVault(files);
		this.metadataCache = new StubMetadataCache(this.vault);
	}

	/** 传给被测代码的 App 视图（桩只实现了用到的接口） */
	get app(): App {
		return this as unknown as App;
	}

	file(path: string): StubFile | undefined {
		return this.vault.files.get(path);
	}
}

/** 创建带初始文件的 App 桩 */
export function createStubApp(files: StubFileInit[] = []): StubApp {
	return new StubApp(files);
}
