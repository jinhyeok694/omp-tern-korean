/** Translate omp's native UI before TspConnection encodes and chunks a frame. */
import {
	copyKey,
	firstSpanStyle,
	isObject,
	isSpan,
	isVerbatimSpan,
	type JsonObject,
	maskRow,
	maskSpans,
	placeholder,
	rebuildSpans,
	showPlaceholders,
	splitRowKorean,
} from "./sequence.ts";

type Json = null | boolean | number | string | Json[] | JsonObject;
export type Translate = (text: string) => string | undefined;
/** Called for UI copy only, with placeholders shown as `{n}`. */
export type Observe = (before: string, after: string) => void;

// TSP's copy fields, not a blacklist of all possible command, id, style and payload fields.
// In particular, strings in `order`, `actions.menu`, etc. are ids; only their objects have labels.
const TEXT_KINDS = new Set(["text", "shimmer", "badge", "button", "menu", "toast", "el"]);
const COPY = new Set([
	"title", "aria", "label", "header", "detail", "disabled", "placeholder", "subtitle", "message", "empty",
	"warning", "defaultLabel", "lead", "sub", "summary", "xLabel", "yLabel", "total", "contextLabel",
]);
const RECORDS = new Set([
	"items", "itemsAdd", "order", "rows", "cols", "columns", "actions", "menu", "hold", "tools", "confirm",
	"scopes", "tabs", "strip", "level", "steps", "badges", "chips", "pages", "sections", "control", "options",
	"nodes", "children", "parts", "series", "points", "stats", "questions", "choices",
]);
const HISTORY_NOUNS = new Set(["prompts", "sessions", "turns", "blocks", "entries"]);
const DATA_ROLES = new Set([
	"user", "assistant", "omp.user", "omp.user.synthetic", "omp.user.collab", "omp.assistant", "omp.assistant.rewound",
	"omp.recap", "omp.btw.note.topic", "omp.btw.inject", "omp.composer.chip", "omp.advisor.note", "omp.login.answer", "omp.login.code",
	"omp.ask.fold.answer", "omp.ask.fold.note", "omp.ask.pill", "omp.ask.table", "omp.tool.answer", "omp.tool.answer.note",
	"omp.tool.eval.table", "omp.tool.eval.status.verb", "omp.tool.eval.status.target", "omp.tool.eval.status.items", "omp.tool.eval.status.error",
	"omp.tool.eval.status.preview", "omp.run.caption", "omp.tray.peek.task", "omp.reads.image", "omp.app.git.path",
]);

/** Keep only editable copy, not the frame, other props, terminal output or editor contents. */
class NodeState {
	kids?: Set<NodeState>;
	p?: JsonObject;
	role?: string;
	chat?: boolean;
	secret?: boolean;
	history?: boolean;
	elementClass?: string;
	answer?: boolean;
	translated?: boolean;
	hidden?: boolean;
	unknownText?: boolean;
	/** Present while a whole-row translation is shown; lists its extra text nodes. */
	created?: string[];

	constructor(readonly id: string, readonly k: string, public parent?: NodeState) {}

	context(props: JsonObject): void {
		if ("role" in props) this.role = typeof props.role === "string" ? props.role : undefined;
		if ("chatPart" in props) this.chat = props.chatPart === "prompt" || props.chatPart === "reply" || props.chatPart === "thought";
		if ("secret" in props) this.secret = props.secret === true;
		if ("hidden" in props) this.hidden = props.hidden === true;
		if ("spans" in props || "role" in props) {
			const first = Array.isArray(props.spans) ? props.spans[0] : undefined;
			// Draft wells use dim for a placeholder, muted for a preset value. Swipe notes are em.
			this.answer = isObject(first) && ((this.role === "omp.ask.fold.well" && first.s !== "dim") ||
				(this.role === "omp.ask.note" && first.s === "em"));
		}
		if (this.k === "picker" && "noun" in props) this.history = HISTORY_NOUNS.has(props.noun as string);
		if (this.k === "el" && "class" in props) this.elementClass = typeof props.class === "string" ? props.class : undefined;
	}

	/** A text child can carry a reply, code or a typed answer without having a special node kind. */
	get data(): boolean {
		if (this.answer) return true;
		if (this.elementClass) {
			if (/\bsg-(?:row|name|last)\b/.test(this.elementClass)) return true;
			// Wrapped list rows contain quoted prompts or session titles, not labels.
			if (this.parent?.elementClass === "wr-li" && /^tx(?: |$)/.test(this.elementClass)) return true;
			if (this.parent?.elementClass === "wr-m" && this.elementClass === "lab" &&
				this.parent.parent?.parent?.elementClass?.startsWith("wr-card projects")) return true;
		}
		
		for (let node: NodeState | undefined = this; node; node = node.parent) {
			if (node.secret && node.k !== "input" && node.k !== "editor") return true;
			const role = node.role;
			if (role === "omp.queue.edit") break;
			if (role === "omp.queue.item" && (node !== this || node.k !== "row")) return true;
			if (role && (DATA_ROLES.has(role) || /\.(?:command|input|output|result|secret)$/.test(role))) {
				// Error cards and inline actions inside a turn are omp's own UI.
				if (node !== this && (role.startsWith("omp.assistant") || role.startsWith("omp.user")) && this.role) continue;
				return true;
			}
			if (node.chat && (node === this || !this.role)) return true;
			if (node !== this && (role === "omp.error" || role === "omp.thinking" || role === "omp.assistant.request")) break;
		}
		return false;
	}

	remember(props: JsonObject): void {
		if (!TEXT_KINDS.has(this.k)) return;
		if (this.data) {
			if ("text" in props) this.unknownText = true;
			return;
		}
		if ("text" in props) {
			this.unknownText = false;
			(this.p ??= {}).text = props.text!;
		}
		if ("spans" in props) (this.p ??= {}).spans = props.spans!;
		if ("hidden" in props) (this.p ??= {}).hidden = props.hidden!;
	}
}

type Surface = Map<string, NodeState>;

function attach(node: NodeState, parent: NodeState | undefined, before?: Json): void {
	node.parent = parent;
	if (!parent) return;
	const kids = parent.kids ??= new Set();
	// Only rows need sibling order. Large transcript columns support constant-time add/del.
	if (parent.k === "row" && typeof before === "string") {
		const order = [...kids];
		const index = order.findIndex(kid => kid.id === before);
		if (index !== -1) {
			order.splice(index, 0, node);
			parent.kids = new Set(order);
			return;
		}
	}
	kids.add(node);
}

function forget(memory: Surface, node: NodeState): void {
	if (node.kids) for (const kid of node.kids) forget(memory, kid);
	memory.delete(node.id);
}

/** Map without copying a large, unchanged array (picker catalogues, tables, frame subtrees). */
function rewrite<T>(items: T[], visit: (item: T) => T): T[] {
	let out: T[] | undefined;
	for (let i = 0; i < items.length; i++) {
		const item = items[i]!;
		const next = visit(item);
		if (next !== item) (out ??= items.slice())[i] = next;
	}
	return out ?? items;
}

export class FrameTranslator {
	readonly #surfaces = new Map<string, Surface>();
	readonly #dirty = new Set<NodeState>();
	#translate: Translate;
	readonly #observe?: Observe;
	#ops: Json[] = [];

	constructor(translate: Translate, observe?: Observe) {
		this.#translate = translate;
		this.#observe = observe;
	}

	setTranslate(translate: Translate): void {
		this.#translate = translate;
	}

	closeSurface(sf: string, keep = false): void {
		const memory = this.#surfaces.get(sf);
		if (!memory) return;
		if (keep) {
			// x keep:true leaves only main adoptable. dock and layer are recreated on resume.
			for (const id of ["dock", "layer"]) {
				const region = memory.get(id);
				if (region) {
					region.parent?.kids?.delete(region);
					forget(memory, region);
				}
			}
			if (memory.size) return;
		}
		this.#surfaces.delete(sf);
	}

	#report(before: string, after: string): void {
		this.#observe?.(showPlaceholders(before), showPlaceholders(after));
	}

	#text(text: string, report = true): string {
		const shown = this.#translate(text) ?? text;
		if (report) this.#report(text, shown);
		return shown;
	}

	#nodeText(node: NodeState, text: string): string {
		// Wrapped interpolates the original prompt in one string. Mask it before any
		// catalog lookup, diagnostic capture or word joining, then restore it verbatim.
		if (node.elementClass === "wr-copy" && text.includes("“")) {
			const start = text.indexOf("“") + 1;
			const end = text.lastIndexOf("”");
			if (end < start) return text;
			const slot = placeholder(0);
			const masked = text.slice(0, start) + slot + text.slice(end);
			const shown = this.#text(masked);
			return shown.indexOf(slot) >= 0 && shown.indexOf(slot) === shown.lastIndexOf(slot)
				? shown.replace(slot, () => text.slice(start, end)) : text;
		}
		if (node.elementClass === "wr-unit" && text.startsWith("in ")) {
			const label = this.#text("Project");
			return label === "Project" ? text : label + ": " + text.slice(3);
		}
		return this.#text(text);
	}

	#span(span: JsonObject, report: boolean, error = false): JsonObject {
		if (isVerbatimSpan(span) && !(error && span.s === "mono" && span.href === undefined)) return span;
		const t = this.#text(span.t as string, report);
		return t === span.t ? span : { ...span, t };
	}

	#spans(spans: JsonObject[]): JsonObject[] {
		const masked = spans.length > 1 ? maskSpans(spans, false) : undefined;
		if (!masked || masked.copySpans === 0 || (masked.groups.length === 0 && masked.copySpans < 2)) {
			return rewrite(spans, span => this.#span(span, true));
		}
		const whole = (): JsonObject[] | undefined => {
			let used = masked;
			let korean = this.#translate(used.masked);
			if (korean === undefined && spans.some(span => typeof span.s === "string" && /\bcode\b/.test(span.s))) {
				const withCode = maskSpans(spans, true);
				if (!withCode?.code) return undefined;
				used = withCode;
				korean = this.#translate(used.masked);
			}
			if (korean === undefined || korean === used.masked) return undefined;
			const rebuilt = rebuildSpans(korean, used);
			if (rebuilt) this.#report(used.masked, korean);
			return rebuilt;
		};
		const preferWhole = masked.groups.length > 0 || masked.uniformStyle;
		if (preferWhole) {
			const rebuilt = whole();
			if (rebuilt) return rebuilt;
		}
		const each = rewrite(spans, span => this.#span(span, false));
		// Differently styled pieces keep their emphasis unless a piece stays English.
		if (!preferWhole && each.some((span, i) => span === spans[i] && /[A-Za-z]{2}/.test(span.t as string))) {
			const rebuilt = whole();
			if (rebuilt) return rebuilt;
		}
		if (this.#observe) this.#report(masked.masked, each === spans ? masked.masked : maskSpans(each, false)?.masked ?? masked.masked);
		return each;
	}

	#copy(value: Json): Json {
		if (typeof value === "string") return this.#text(value);
		if (Array.isArray(value) && value.every(isSpan)) return this.#spans(value as JsonObject[]);
		return value;
	}

	#field(node: NodeState, props: JsonObject, name: string, raw: Json, container: string): Json {
		if (raw === null || typeof raw === "number" || typeof raw === "boolean") return raw;
		const root = container === "";
		if (name === "text") {
			if (root ? !TEXT_KINDS.has(node.k) : !["badges", "chips", "confirm"].includes(container)) return raw;
			const shown = root && typeof raw === "string" ? this.#nodeText(node, raw) : this.#copy(raw);
			if (root) node.translated = shown !== raw;
			return shown;
		}
		if (name === "spans" && root && (node.k === "text" || node.k === "shimmer" || node.k === "seg")) {
			if (node.role === "omp.error.message" && Array.isArray(raw)) {
				return rewrite(raw, span => isSpan(span) ? this.#span(span as JsonObject, true, true) : span);
			}
			return this.#copy(raw);
		}
		if (name === "hovercard" && isObject(raw)) return this.#node(undefined, raw, node);
		if (name === "head") {
			if (root && node.role === "omp.composer.chipPreview") return raw;
			// A fold may point to a child by wire id, not by display text.
			if (root && typeof raw === "string" && (node.k === "card" || node.k === "section") &&
				(raw.startsWith(`${node.id}/`) || node.kids && [...node.kids].some(kid => kid.id === raw))) return raw;
			return this.#copy(raw);
		}
		if (name === "hint") return typeof raw === "string" ? this.#text(raw) : raw;
		if ((name === "k" || name === "v") && (container === "items" || container === "rows") && "v" in props && props.secret !== true) return this.#copy(raw);
		if (name === "cells" || name === "facts" || name === "labels") {
			if (!isObject(raw)) return raw;
			// Dictionary keys are column ids (including `action` and `keys`), not copy.
			let out: JsonObject | undefined;
			for (const id in raw) {
				const value = this.#copy(raw[id]!);
				if (value !== raw[id]) (out ??= { ...raw })[id] = value;
			}
			return out ?? raw;
		}
		if (name === "meta" && root && node.k === "overlay") return this.#copy(raw);
		if (name === "meta" || name === "note") {
			if (node.k !== "card" && node.k !== "tool") return raw;
			if (Array.isArray(raw) && node.k === "tool") return rewrite(raw, part => this.#copy(part));
			return this.#copy(raw);
		}
		// A scope's group is a visible sidebar heading. order[].group is an opaque key.
		if (name === "group" && (container === "scopes" || container === "pages")) return this.#copy(raw);
		if (name === "label" && (props.mono === true || (root && node.k === "row"))) return raw;
		if ((container === "items" || container === "itemsAdd") && (node.history || props.node || props.secret === true) &&
			(name === "label" || name === "detail" || name === "title")) return raw;
		if (node.k === "item" && node.role?.startsWith("omp.ask.")) {
			// Choice labels and details can include the typed “other” answer or a note.
			if (name === "detail" || (name === "label" && Array.isArray(raw) && raw.length > 1)) return raw;
			// Ask uses the trailing span slot for its recommendation badge, not the selection id.
			if (name === "value" && Array.isArray(raw) && (node.role === "omp.ask.option" || node.role === "omp.ask.check")) return this.#copy(raw);
		}
		if (name === "subtitle" && node.history) return raw;
		if (COPY.has(name)) return this.#copy(raw);
		if (node.k === "chart" && (name === "rows" || name === "tips") && Array.isArray(raw)) {
			return rewrite(raw, item => Array.isArray(item) ? rewrite(item, tip => this.#copy(tip)) : this.#copy(item));
		}
		if (!RECORDS.has(name)) return raw;
		if (Array.isArray(raw)) return rewrite(raw, item => isObject(item) ? this.#props(node, item, name) : item);
		return isObject(raw) ? this.#props(node, raw, name) : raw;
	}

	#props(node: NodeState, props: JsonObject, container = "", deferText = false): JsonObject {
		if (!container && node.data) return props;
		let out: JsonObject | undefined;
		for (const name in props) {
			if (deferText && (name === "text" || name === "spans")) continue;
			const value = this.#field(node, props, name, props[name]!, container);
			if (value !== props[name]) (out ??= { ...props })[name] = value;
		}
		return out ?? props;
	}

	#node(memory: Surface | undefined, raw: JsonObject, parent?: NodeState, before?: Json, inRow = false): JsonObject {
		if (typeof raw.k !== "string") return raw;
		const id = typeof raw.id === "string" ? raw.id : "";
		const node = new NodeState(id, raw.k, parent);
		if (memory && id) {
			const previous = memory.get(id);
			if (previous) this.#remove(memory, previous);
			memory.set(id, node);
			attach(node, parent, before);
		}
		if (isObject(raw.p)) {
			node.context(raw.p);
			if (memory) node.remember(raw.p);
		}
		let c = raw.c;
		if (Array.isArray(c)) {
			const row = !!memory && node.k === "row" && c.every(item => isObject(item) && typeof item.id === "string" && typeof item.k === "string");
			c = rewrite(c, child => isObject(child) ? this.#node(memory, child, node, undefined, row) : child);
			if (row) c = this.#draw(node, c) ?? c;
		}
		const defer = inRow && node.k === "text";
		const p = isObject(raw.p) ? this.#props(node, raw.p, "", defer) : raw.p;
		if (p === raw.p && c === raw.c) return raw;
		const out = { ...raw };
		if (p !== raw.p) out.p = p!;
		if (c !== raw.c) out.c = c!;
		return out;
	}

	// A whole-row redraw always uses omp's current text and style, never our previous Korean.
	#draw(row: NodeState, inline?: Json[], edit?: NodeState, rest?: JsonObject, restore = false): Json[] | undefined {
		if (!row.kids) return undefined;
		const kids = [...row.kids];
		const line = !restore && !row.data ? maskRow(kids) : undefined;
		const korean = line && this.#translate(line.masked);
		const segments = line && korean && korean !== line.masked ? splitRowKorean(korean, line) : undefined;
		if (!segments && !row.created && !inline) return undefined;
		if (row.created) for (const id of row.created) this.#ops.push(["del", id]);
		row.created = undefined;
		let result: Json[] | undefined;
		const set = (index: number, props: JsonObject) => {
			const kid = kids[index]!;
			if (inline) {
				const child = inline[index] as JsonObject;
				(result ??= inline.slice())[index] = { ...child, p: { ...(child.p as JsonObject), ...props } };
			} else {
				this.#ops.push(["set", kid.id, kid === edit ? { ...rest, ...props } : props]);
			}
		};
		if (!line || !segments || !korean) {
			kids.forEach((kid, i) => {
				if (kid.k !== "text" || !kid.p) return;
				const props = this.#props(kid, kid.p);
				if (inline && props === kid.p) return;
				set(i, inline ? props : { hidden: false, ...props });
			});
			return result;
		}
		this.#report(line.masked, korean);
		row.created = [];
		const inserts: [number, JsonObject][] = [];
		line.gaps.forEach((gap, i) => {
			const segment = segments[i]!;
			gap.forEach((index, position) => {
				const kid = kids[index]!;
				const text = position === 0 ? segment : "";
				const key = copyKey(kid.p);
				const props: JsonObject = { [key]: Array.isArray(kid.p![key]) ? [{ ...firstSpanStyle(kid), t: text }] : text };
				if (!inline || !text) props.hidden = !text;
				set(index, props);
			});
			if (gap.length || !segment) return;
			// omp escapes ~ in key segments; its own collision suffixes are numeric.
			const id = `${row.id}~ko${i}`;
			const before = line.groups[i]?.[0] ?? line.to;
			const child = { id, k: "text", p: { spans: [{ ...line.style, t: segment }] } };
			row.created!.push(id);
			if (inline) inserts.push([before, child]);
			else this.#ops.push(["add", id, row.id, kids[before]?.id ?? null, child]);
		});
		for (let i = inserts.length - 1; i >= 0; i--) {
			const [index, child] = inserts[i]!;
			(result ??= inline!.slice()).splice(index, 0, child);
		}
		return result;
	}

	#invalidate(row?: NodeState): void {
		if (row?.k !== "row") return;
		if (row.created) this.#draw(row, undefined, undefined, undefined, true);
		this.#dirty.add(row);
	}

	#remove(memory: Surface, node: NodeState): void {
		this.#invalidate(node.parent);
		node.parent?.kids?.delete(node);
		forget(memory, node);
	}

	/** A reused subtree may move from UI into a reply or an answer without receiving new text. */
	#protect(node: NodeState): void {
		if (node.data) {
			if (node.created) this.#draw(node, undefined, undefined, undefined, true);
			if (node.p) {
				this.#ops.push(["set", node.id, node.p]);
				node.unknownText = true;
				node.translated = false;
				node.p = undefined;
			}
		}
		if (node.kids) for (const kid of node.kids) this.#protect(kid);
	}

	#set(node: NodeState, props: JsonObject, op: Json[]): Json[] | undefined {
		const row = node.parent?.k === "row" ? node.parent : undefined;
		const data = node.data;
		node.context(props);
		if (node.data !== data) {
			this.#invalidate(row);
			this.#invalidate(node);
			if (!data) this.#protect(node);
		}
		node.remember(props);
		if (row && node.k !== "text" && "hidden" in props) this.#invalidate(row);
		if (row && node.k === "text" && !node.data && ("spans" in props || "text" in props || "hidden" in props)) {
			if (row.created) {
				const { text: _text, spans: _spans, hidden: _hidden, ...rest } = props;
				this.#draw(row, undefined, node, this.#props(node, rest));
				return undefined;
			}
			this.#dirty.add(row);
		}
		const next = this.#props(node, props);
		return next === props ? op : ["set", node.id, next];
	}

	#flushRows(memory: Surface): void {
		for (const row of this.#dirty) if (memory.get(row.id) === row) this.#draw(row);
		this.#dirty.clear();
	}

	#op(memory: Surface, op: Json[]): Json[] | undefined {
		const [name, id, arg, mode, value] = op;
		if (typeof id !== "string") return op;
		const node = memory.get(id);
		if (name === "add" || name === "move") {
			if (typeof arg !== "string") return op;
			let parent = memory.get(arg);
			if (!parent && (arg === "main" || arg === "dock" || arg === "layer")) {
				parent = new NodeState(arg, "col");
				memory.set(arg, parent);
			}
			this.#invalidate(parent);
			if (name === "move") {
				if (node) {
					this.#invalidate(node.parent);
					node.parent?.kids?.delete(node);
					attach(node, parent, mode);
					if (node.data) this.#protect(node);
				}
				return op;
			}
			if (!isObject(value)) return op;
			const next = this.#node(memory, value, parent, mode);
			return next === value ? op : [name, id, arg, mode!, next];
		}
		if (!node) return op;
		switch (name) {
			case "del":
				this.#remove(memory, node);
				break;
			case "settle":
				if (this.#dirty.size) this.#flushRows(memory);
				// omp re-describes a settled block with del + add if it ever changes.
				if (node.kids) for (const kid of node.kids) forget(memory, kid);
				node.kids = undefined;
				node.p = undefined;
				node.created = undefined;
				break;
			case "set":
				if (isObject(arg)) return this.#set(node, arg, op);
				break;
			case "text":
			case "splice": {
				if (!TEXT_KINDS.has(node.k)) break;
				if (node.data) {
					node.unknownText = true;
					break;
				}
				const current = node.p?.text ?? "";
				let text: string;
				if (name === "text" && arg === "replace" && typeof mode === "string") text = mode;
				else if (node.unknownText || typeof current !== "string") break;
				else if (name === "text" && arg === "append" && typeof mode === "string") text = current + mode;
				else if (name === "splice" && typeof arg === "number" && typeof mode === "number" && typeof value === "string") {
					text = current.slice(0, arg) + value + current.slice(arg + mode);
				} else break;
				const row = node.parent?.k === "row" ? node.parent : undefined;
				node.unknownText = false;
				(node.p ??= {}).text = text;
				if (row?.created) {
					this.#draw(row);
					return undefined;
				}
				if (row) this.#dirty.add(row);
				const shown = this.#nodeText(node, text);
				const rebuild = shown !== text || (node.translated && arg !== "replace");
				node.translated = shown !== text;
				return rebuild ? ["text", id, "replace", shown] : op;
			}
		}
		return op;
	}

	/** Return undefined to reuse the original frame. Disabled translation still tracks every op. */
	frame(body: JsonObject): JsonObject | undefined {
		if (typeof body.sf !== "string" || !Array.isArray(body.ops)) return undefined;
		let memory = this.#surfaces.get(body.sf);
		if (!memory) this.#surfaces.set(body.sf, memory = new Map());
		let changed = false;
		try {
			for (const op of body.ops) {
				const next = Array.isArray(op) ? this.#op(memory, op) : op;
				if (next !== op) changed = true;
				if (next !== undefined) this.#ops.push(next);
			}
			this.#flushRows(memory);
			if (!memory.size) this.#surfaces.delete(body.sf);
			return changed || this.#ops.length !== body.ops.length ? { ...body, ops: this.#ops } : undefined;
		} finally {
			this.#dirty.clear();
			this.#ops = [];
		}
	}
}

/** A fresh open resets the document. An adopt, suspend or resume must preserve it. */
export function translateMessage(verb: string, body: string, translator: FrameTranslator): string | undefined {
	if (verb !== "f" && verb !== "x" && verb !== "o") return undefined;
	let parsed: Json;
	try {
		parsed = JSON.parse(body) as Json;
	} catch {
		return undefined;
	}
	if (!isObject(parsed)) return undefined;
	if (verb !== "f") {
		if (typeof parsed.id === "string" && (verb === "x" || parsed.adopt !== true)) {
			translator.closeSurface(parsed.id, verb === "x" && parsed.keep === true);
		}
		return undefined;
	}
	const translated = translator.frame(parsed);
	return translated ? JSON.stringify(translated) : undefined;
}
