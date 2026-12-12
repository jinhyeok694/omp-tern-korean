/**
 * Finds Korean text that wraps or overflows where omp's English does not.
 *
 *   bun scripts/layout-audit.ts capture --control /absolute/path/s.sock --out DIR [--size W,H] [--full]
 *   bun scripts/layout-audit.ts compare <korean-dir> <english-dir> [--json out.json]
 *
 * Use `tern serve --control SOCKET --out SHOTS` with a fresh scratch home, no credentials or other
 * extensions, OMP_SKIP_SETUP=1, OMP_KO_TERN=0 and OMP_KO_UPDATE=0. From the socket's directory:
 *   $env:PI_CODING_AGENT_DIR="$pwd/agent"; omp --offline --no-extensions --no-session --model apex-local/apex-flash-1
 * Use a dedicated agent/models.yml with only that model at http://127.0.0.1:1/v1. For Korean add
 * `-e /absolute/path/omp/index.ts`. Do not share the control socket. Keep DIR/*.tree.json and
 * SHOTS/serve/*.png private. Error capture uses local command validation, never a model prompt.
 *
 * `compare` matches elements by their place in the tree and reports Korean text that
 *   - `wrap`: is taller than the English it replaces (a label pushed onto a second line), or
 *   - `overflow`: sticks out past its parent's right or bottom edge further than the English did.
 * Findings are grouped by element kind, so one fix (a CSS rule, a shorter translation) covers a group.
 * Compare the same viewport sizes and scenarios on the same Tern build.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createCatalog, parseCatalog } from "../omp/catalog.ts";
import { WORD_JOINER } from "../omp/words.ts";

export interface TreeNode {
	tag: string;
	class?: string;
	id?: string;
	text?: string | null;
	title?: string | null;
	rect: [number, number, number, number];
	children?: TreeNode[];
}

interface FlatNode extends TreeNode {
	key: string;
	/** Enclosing elements, nearest first. */
	ancestors: TreeNode[];
}

/**
 * How many enclosing elements an element's box is checked against: its own box (a button, a chip,
 * a row) and the one around it. Further out are scroll views, whose edges cut content on purpose.
 */
const ANCESTOR_DEPTH = 2;

export interface Finding {
	kind: "wrap" | "overflow";
	screen: string;
	group: string;
	text: string;
	english: string;
	/** `wrap`: heights English → Korean. `overflow`: pixels past the parent's edge. */
	detail: string;
}

const HANGUL = /[\uac00-\ud7a3]/;

/** Each element by its place in the tree: tag and first class, numbered among such siblings. */
export function flatten(tree: TreeNode[]): Map<string, FlatNode> {
	const out = new Map<string, FlatNode>();
	const walk = (nodes: TreeNode[] | undefined, parentKey: string, ancestors: TreeNode[]) => {
		const seen = new Map<string, number>();
		for (const node of nodes ?? []) {
			const base = `${node.tag}.${(node.class ?? "").split(/\s+/)[0]}`;
			const index = seen.get(base) ?? 0;
			seen.set(base, index + 1);
			const key = `${parentKey}/${base}[${index}]`;
			out.set(key, { ...node, key, ancestors });
			walk(node.children, key, [node, ...ancestors].slice(0, ANCESTOR_DEPTH));
		}
	};
	walk(tree, "", []);
	return out;
}

/** The element kind a finding belongs to: its last three tree steps without numbering. */
function groupOf(key: string): string {
	return key
		.split("/")
		.slice(-3)
		.map(step => step.replace(/\[\d+\]$/, ""))
		.join(" > ");
}

/** How far `node` sticks out past the right and bottom edges of any of its enclosing elements. */
function overhang(node: FlatNode | undefined): { right: number; bottom: number } {
	let right = 0;
	let bottom = 0;
	if (!node) return { right, bottom };
	const [x, y, w, h] = node.rect;
	for (const ancestor of node.ancestors) {
		const [ax, ay, aw, ah] = ancestor.rect;
		// A zero-size box is no boundary.
		if (aw <= 0 || ah <= 0) continue;
		// Only a box that starts inside and ends outside sticks out; one wholly past the edge is
		// content scrolled out of a scroll container's view.
		if (x < ax + aw) right = Math.max(right, x + w - (ax + aw));
		if (y < ay + ah) bottom = Math.max(bottom, y + h - (ay + ah));
	}
	return { right, bottom };
}

/** Whether `korean` can be the translation of `english` (false when the two runs showed different content). */
export type IsTranslation = (english: string, korean: string) => boolean;

export function compareScreens(screen: string, korean: TreeNode[], english: TreeNode[], isTranslation: IsTranslation): Finding[] {
	const ko = flatten(korean);
	const en = flatten(english);
	const findings: Finding[] = [];
	for (const [key, node] of ko) {
		const text = node.text ?? "";
		if (!HANGUL.test(text)) continue;
		const counterpart = en.get(key);
		// Only the same element showing English: other matches are different content, not a translation.
		if (!counterpart?.text || HANGUL.test(counterpart.text) || !isTranslation(counterpart.text, text)) continue;
		const base = { screen, group: groupOf(key), text, english: counterpart.text };
		const [, , , height] = node.rect;
		const englishHeight = counterpart.rect[3];
		if (height - englishHeight >= 6 && height >= englishHeight * 1.4)
			findings.push({ ...base, kind: "wrap", detail: `${englishHeight.toFixed(1)} → ${height.toFixed(1)}px` });
		const koOver = overhang(node);
		const enOver = overhang(counterpart);
		const right = koOver.right - enOver.right;
		const bottom = koOver.bottom - enOver.bottom;
		if (right > 1 || bottom > 1) findings.push({ ...base, kind: "overflow", detail: `right ${right.toFixed(1)}px, bottom ${bottom.toFixed(1)}px` });
	}
	return findings;
}

function readTree(file: string): TreeNode[] {
	const { tree } = JSON.parse(fs.readFileSync(file, "utf8"));
	if (!Array.isArray(tree) || !tree.length) throw new Error(`Missing element tree: ${file}`);
	return tree;
}

function screenFiles(dir: string): string[] {
	const files = fs.readdirSync(dir);
	if (files.some(file => file.startsWith(".capturing-"))) throw new Error(`Incomplete capture: ${dir}`);
	return files.filter(file => file.endsWith(".tree.json")).sort();
}

export function compareDirs(koreanDir: string, englishDir: string, isTranslation: IsTranslation): Finding[] {
	const korean = screenFiles(koreanDir);
	const english = screenFiles(englishDir);
	if (!korean.length || !english.length) throw new Error("No screens to compare");
	if (korean.length !== english.length || korean.some((name, i) => name !== english[i])) {
		const missing = korean.find(name => !english.includes(name)) ?? english.find(name => !korean.includes(name));
		throw new Error(`Unpaired capture: ${missing}`);
	}
	const findings: Finding[] = [];
	for (const file of korean) {
		const englishFile = path.join(englishDir, file);
		const screen = file.replace(/\.tree\.json$/, "");
		findings.push(...compareScreens(screen, readTree(path.join(koreanDir, file)), readTree(englishFile), isTranslation));
	}
	return findings;
}

/** Checks pairs against this repo's catalog: a string the catalog translates must show that translation. */
function catalogCheck(): IsTranslation {
	const catalog = createCatalog(parseCatalog(fs.readFileSync(path.join(import.meta.dir, "..", "catalog", "ko.json"), "utf8")), false);
	const plain = (text: string) => text.replaceAll(WORD_JOINER, "").replace(/\s+/g, "");
	const latin = (text: string) => new Set((text.match(/[A-Za-z][\w-]+/g) ?? []).map(word => word.toLowerCase()));
	return (english, korean) => {
		const expected = catalog.translate(english);
		if (expected !== undefined) return plain(expected) === plain(korean);
		// No catalog entry for the element's whole text (a line drawn in pieces): a translation keeps
		// the English's names, commands and code, so the Korean holds no Latin word the English lacks.
		const words = latin(english);
		return [...latin(korean)].every(word => words.has(word));
	};
}

// ─── Capture ───────────────────────────────────────────────────────────────

// Reviewed against omp 19.5.1. Never submit a dynamically discovered command: unknown slashes can
// fall through to a model, and some real commands toggle settings, start work or call a model.
const QUICK = ["hotkeys", "model", "agents", "login", "tree", "context", "usage", "perf"] as const;
const FULL = [
	"setup", "resume", "extensions", "debug", "hub", "session", "tools", "dirs", "changelog", "mcp",
	"jobs", "todo", "plugins", "marketplace", "modelpreset", "effort", "skills", "schedule list",
] as const;
// Missing search terms trigger ctx.showError before the registry client is opened.
const ERROR_COMMAND = "skills search";
type Command = (typeof QUICK)[number] | (typeof FULL)[number] | "settings" | typeof ERROR_COMMAND;

type Reply = {
	ok: boolean;
	error?: string;
	tree?: TreeNode[];
	focused?: { id: number; running: string };
	palette?: string | null;
	path?: string;
	png?: string;
	size?: number[];
};

const HEADLESS_PROBE = "webreports .sf-editor";

export function checkReply(line: string, exitCode: number, reply: Reply): Reply {
	// Unlike `stats`, this documented inspection distinguishes serve from a live --control
	// window. Only this precise negative capability is evidence of a headless session.
	if (line === HEADLESS_PROBE) {
		if (exitCode === 1 && reply.ok === false && (reply.error === "a headless session shows no pages" ||
			reply.error === "헤드리스 세션에서는 페이지를 표시하지 않습니다.")) return reply;
		throw new Error("Refusing to control a non-headless Tern window");
	}
	if (exitCode !== 0 || reply.ok !== true) throw new Error(`tern ctl ${line}: ${reply.error ?? exitCode}`);
	return reply;
}

function control(socket: string): (line: string) => Reply {
	if (!path.isAbsolute(socket) || /[\r\n]/.test(socket)) throw new Error("Use an absolute Tern socket path, not a port");
	return line => {
		const result = Bun.spawnSync(["tern", "ctl", "--control", socket, line], { timeout: 25_000 });
		if (!result.stdout.length) throw new Error(`No response to tern ctl ${line} (exit ${result.exitCode})`);
		return checkReply(line, result.exitCode, JSON.parse(result.stdout.toString()));
	};
}

export function assertIsolatedLaunch(running: string, models: string): void {
	// An explicit, private agent directory is essential: `serve` can drop inherited env vars,
	// and --offline alone does NOT hide the user's accounts from /usage or /login.
	const prefix = /^(?:\$env:PI_CODING_AGENT_DIR="\$pwd\/agent"; |PI_CODING_AGENT_DIR="\$PWD\/agent" )omp --offline --no-extensions --no-session --model apex-local\/apex-flash-1(?: -e [\w.:/\\-]+[\\/]omp[\\/]index\.ts)?$/;
	if (!prefix.test(running)) throw new Error("Expected isolated offline omp launch (see layout-audit.ts)");
	const config = Bun.YAML.parse(models) as { providers?: Record<string, { baseUrl?: string; models?: { id: string }[] }> };
	const provider = config?.providers?.["apex-local"];
	if (!provider || Object.keys(config.providers!).length !== 1 || provider.baseUrl !== "http://127.0.0.1:1/v1" ||
		provider.models?.length !== 1 || provider.models[0]?.id !== "apex-flash-1") throw new Error("Expected a loopback-only audit model");
}

function has(node: TreeNode, cls: string): boolean {
	return node.class?.split(" ").includes(cls) ?? false;
}

function elements(tree: TreeNode[], cls: string): TreeNode[] {
	const found: TreeNode[] = [];
	const visit = (node: TreeNode) => {
		if (has(node, cls)) found.push(node);
		node.children?.forEach(visit);
	};
	tree.forEach(visit);
	return found;
}

function text(node: TreeNode): string {
	return node.text ?? node.children?.map(text).join("") ?? "";
}

function dialog(tree: TreeNode[]): TreeNode | undefined {
	return elements(tree, "sf-picker")[0] ?? elements(tree, "sf-window")[0] ??
		elements(tree, "sf-overlay").find(node => !has(node, "at-caret")) ??
		// /debug replaces the dock composer with an inline list, not an overlay.
		elements(elements(tree, "sf-dock"), "sf-list")[0];
}

/** Selector replies include ghost completions; only the full tree separates them from real input. */
export function composerMatches(tree: TreeNode[], expected = ""): boolean {
	const editors = elements(tree, "sf-editor");
	const editor = editors[0];
	if (editors.length !== 1 || !editor || !has(editor, "focused") || dialog(tree) || elements(tree, "tn-pl-scope").length) return false;
	const fields = elements(editors, "sf-ed-text");
	return fields.length === 1 && (fields[0]!.text ?? "") === expected && has(editor, "empty") === !expected;
}

/** Observe the result, not changes in a clock, spinner, or the command's own autocomplete menu. */
function messages(tree: TreeNode[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const node of [...elements(tree, "toast"), ...elements(elements(tree, "sf-main"), "sf-row")]) {
		const value = text(node);
		if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
	}
	return counts;
}

function opened(command: Command, tree: TreeNode[], before: Map<string, number>): boolean {
	const panel = dialog(tree);
	if (panel) {
		if (command === "settings") return has(panel, "sf-prefs");
		if (command === "tree") return has(panel, "lay-tree");
		if (command === "debug") return has(panel, "sf-list");
		if (command === "perf") return text(panel).includes("CPU");
		return command !== ERROR_COMMAND && !!text(panel);
	}
	if (!["usage", "perf", "todo", "plugins", "modelpreset", "effort", "skills", "schedule list", ERROR_COMMAND].includes(command)) return false;
	if (!composerMatches(tree)) return false;
	for (const [message, count] of messages(tree)) {
		if (count <= (before.get(message) ?? 0)) continue;
		if (command === ERROR_COMMAND && !message.includes("/skills search <query>")) continue;
		if (command === "perf" && !message.includes("CPU")) continue;
		return true;
	}
	return false;
}

export function assertShot(reply: Reply, name: string, size: [number, number], started: number): void {
	const { png } = reply;
	if (!png || path.basename(png) !== `${name}.png` || size.some((n, i) => reply.size?.[i] !== n)) {
		throw new Error(`Missing or wrong screenshot: ${name}`);
	}
	const stat = fs.statSync(png);
	if (!stat.isFile() || stat.size < 24 || stat.mtimeMs < started) throw new Error(`Stale or empty screenshot: ${name}`);
}

function capture(socket: string, out: string, size: [number, number], full: boolean): void {
	if (size.some(n => !Number.isSafeInteger(n) || n < 1)) throw new Error("Expected positive integer width,height");
	const ctl = control(socket);
	ctl(HEADLESS_PROBE);
	const pane = ctl("state").focused;
	if (!pane?.running) throw new Error("No running omp pane");
	assertIsolatedLaunch(pane.running, fs.readFileSync(path.join(path.dirname(socket), "agent", "models.yml"), "utf8"));
	const checkPane = () => {
		const state = ctl("state");
		if (state.focused?.id !== pane.id || state.focused.running !== pane.running || state.palette !== null) {
			throw new Error("Lost focus on the isolated omp pane");
		}
	};
	const snapshot = () => {
		const { tree } = ctl("tree");
		if (!Array.isArray(tree) || !tree.length) throw new Error("Missing Tern element tree");
		return tree;
	};
	const until = (what: string, ready: (tree: TreeNode[]) => boolean, timeout = 6000) => {
		const deadline = Date.now() + timeout;
		do {
			const tree = snapshot();
			if (ready(tree)) return tree;
			Bun.sleepSync(80);
		} while (Date.now() < deadline);
		throw new Error(`Did not reach ${what}`);
	};
	const empty = () => until("a single empty focused composer", tree => composerMatches(tree));
	const open = (command: Command) => {
		checkPane();
		const before = messages(empty());
		const line = `/${command}`;
		ctl(`type ${JSON.stringify(line)}`);
		const typed = until(`exact input ${line}`, tree => composerMatches(tree, line));
		// Enter on autocomplete may pick a subcommand instead of executing the typed line.
		if (elements(typed, "at-caret").length) ctl("key Escape");
		checkPane();
		const tree = snapshot();
		if (!composerMatches(tree, line) || elements(tree, "at-caret").length) throw new Error(`Unsafe composer before ${line}`);
		ctl("key Enter");
		return until(`${line} result`, tree => opened(command, tree, before), 12_000);
	};
	const dismiss = (tree: TreeNode[]) => {
		if (dialog(tree)) ctl("key Escape");
		empty();
	};

	const tag = `-${size[0]}x${size[1]}`;
	fs.mkdirSync(out, { recursive: true });
	if (screenFiles(out).some(name => name.endsWith(`${tag}.tree.json`))) throw new Error(`Use a fresh capture directory: ${out}`);
	const marker = path.join(out, `.capturing${tag}`);
	const save = (screen: string, tree: TreeNode[]) => {
		const name = screen + tag;
		const started = Date.now();
		assertShot(ctl(`shot ${name}`), name, size, started);
		fs.writeFileSync(path.join(out, `${name}.tree.json`), JSON.stringify({ tree }), { flag: "wx" });
		console.log(name);
	};
	checkPane();
	empty();
	fs.writeFileSync(marker, "", { flag: "wx" });
	// `size` settles the resize; scale 1 avoids rendering four times the requested pixels.
	ctl(`size ${size[0]} ${size[1]} 1`);
	save("start", empty());

	ctl("palette");
	let tree = until("palette tabs", tree => elements(tree, "tn-pl-scope").length > 0);
	const scopes = elements(tree, "tn-pl-scope");
	const first = scopes.findIndex(tab => has(tab, "on"));
	if (first < 0) throw new Error("No active palette scope");
	for (let i = 0; i < scopes.length; i++) {
		const index = (first + i) % scopes.length;
		if (i) ctl("key Tab");
		tree = until(`palette scope ${index + 1}`, tree => {
			const tabs = elements(tree, "tn-pl-scope");
			return tabs.length === scopes.length && has(tabs[index]!, "on") && text(tabs[index]!) === text(scopes[index]!);
		});
		save(`palette${index + 1}`, tree);
	}
	ctl("key Escape");
	tree = open("settings");
	const pages = elements(tree, "nav-row");
	if (!pages.length) throw new Error("No settings tabs");
	for (let i = 0; i < pages.length; i++) {
		const current = elements(tree, "nav-row")[i];
		if (!current || current.tag !== "button" || current.title !== pages[i]!.title) throw new Error("Settings navigation changed");
		if (!has(current, "on")) {
			const [x, y, w, h] = current.rect;
			const point = `${Math.round(x + w / 2)} ${Math.round(y + h / 2)}`;
			if (!ctl(`pick ${point}`).path?.includes("button.nav-row")) throw new Error(`Settings tab ${i + 1} is not clickable`);
			ctl(`click ${point}`);
			tree = until(`settings tab ${i + 1}`, tree => elements(tree, "nav-row").some((tab, j) => j === i && has(tab, "on")));
		}
		save(`settings${i + 1}`, tree);
	}
	dismiss(tree);
	for (const command of [...QUICK, ...(full ? FULL : []), ERROR_COMMAND] as const) {
		tree = open(command);
		save(command === ERROR_COMMAND ? "error" : command.split(" ")[0]!, tree);
		dismiss(tree);
	}
	fs.unlinkSync(marker);
}

// ─── CLI ───────────────────────────────────────────────────────────────────

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(name);
	return index >= 0 ? process.argv[index + 1] : undefined;
}

if (import.meta.main) {
	const [command, ...rest] = process.argv.slice(2);
	if (command === "capture") {
		const socket = arg("--control");
		const out = arg("--out");
		const size = arg("--size") ?? "1280,800";
		if (!socket || !out || !/^\d+,\d+$/.test(size)) throw new Error("usage: capture --control SOCKET --out DIR [--size W,H] [--full]");
		const [width, height] = size.split(",").map(Number);
		capture(socket, out, [width!, height!], process.argv.includes("--full"));
	} else if (command === "compare") {
		const [koreanDir, englishDir] = rest.filter((item, index) => !item.startsWith("--") && rest[index - 1] !== "--json");
		if (!koreanDir || !englishDir) throw new Error("usage: compare <korean-dir> <english-dir> [--json out.json]");
		const findings = compareDirs(koreanDir, englishDir, catalogCheck());
		const json = arg("--json");
		if (json) fs.writeFileSync(json, `${JSON.stringify(findings, null, "\t")}\n`);
		const groups = new Map<string, Finding[]>();
		for (const finding of findings) {
			const key = `${finding.kind} ${finding.group}`;
			groups.set(key, [...(groups.get(key) ?? []), finding]);
		}
		console.log(`줄바꿈 ${findings.filter(f => f.kind === "wrap").length}건, 튀어나감 ${findings.filter(f => f.kind === "overflow").length}건 (${groups.size}개 묶음)`);
		for (const [key, items] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
			console.log(`\n${key} ×${items.length}`);
			for (const item of items.slice(0, 4)) console.log(`  [${item.screen}] ${item.detail}  ${item.text.slice(0, 80)}  ← ${item.english.slice(0, 60)}`);
		}
	} else {
		console.log("usage: bun scripts/layout-audit.ts capture|compare …");
	}
}
