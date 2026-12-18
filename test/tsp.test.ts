import { describe, expect, test } from "bun:test";
import { FrameTranslator, translateMessage } from "../omp/tsp.ts";

const KO: Record<string, string> = { Settings: "설정", Close: "닫기", Cancel: "취소", "Start of line": "줄 처음으로", Thinking: "생각하는 중", Read: "읽기" };
const translator = () => new FrameTranslator(text => KO[text]);
const frame = (ops: unknown[], s = 1) => JSON.stringify({ sf: "s1", s, ops });
const send = (t: FrameTranslator, ops: unknown[], s = 1) => translateMessage("f", frame(ops, s), t);

function decode(body: string): { ops: unknown[] } {
	return JSON.parse(body);
}

describe("FrameTranslator", () => {
	test("translates UI copy and leaves conversation, input, keycaps and ids alone", () => {
		const t = translator();
		const out = send(t, [
				[
					"add",
					"root",
					"main",
					null,
					{
						id: "root",
						k: "col",
						c: [
							{ id: "a", k: "text", p: { text: "Settings" } },
							{ id: "b", k: "md", p: { text: "Settings" } },
							{ id: "c", k: "editor", p: { text: "Cancel", placeholder: "Settings" } },
							{ id: "d", k: "button", p: { text: "Close", actions: { click: "close" }, facts: { Settings: "Close", Model: 3 } } },
							{ id: "f", k: "kv", p: { items: [{ k: "Settings", v: "Close" }, { k: [{ t: "Close", s: "muted" }], v: "x" }] } },
							{ id: "g", k: "prefs", p: { rows: [{ id: "r", label: "Close", control: { k: "select", value: "close" } }] } },
							{
								id: "e",
								k: "table",
								p: { rows: [{ id: "Close", cells: { keys: [{ t: "Close", s: "key" }], action: [{ t: "Start of line" }] } }] },
							},
							{ id: "h", k: "tool", p: { name: "Read", status: "done" } },
							{ id: "i", k: "doc", p: { text: "Close" } },
						],
					},
				],
			]);
		expect(out).toBeDefined();
		const [, , , , root] = decode(out!).ops[0] as [string, string, string, null, { c: { p: Record<string, unknown> }[] }];
		expect(root.c[0]!.p.text).toBe("설정");
		expect(root.c[1]!.p.text).toBe("Settings");
		expect(root.c[2]!.p).toEqual({ text: "Cancel", placeholder: "설정" });
		expect(root.c[3]!.p).toEqual({ text: "닫기", actions: { click: "close" }, facts: { Settings: "닫기", Model: 3 } });
		expect(root.c[4]!.p).toEqual({ items: [{ k: "설정", v: "닫기" }, { k: [{ t: "닫기", s: "muted" }], v: "x" }] });
		expect(root.c[5]!.p).toEqual({ rows: [{ id: "r", label: "닫기", control: { k: "select", value: "close" } }] });
		expect(root.c[6]!.p).toEqual({
			rows: [{ id: "Close", cells: { keys: [{ t: "Close", s: "key" }], action: [{ t: "줄 처음으로" }] } }],
		});
		expect(root.c[7]!.p).toEqual({ name: "Read", status: "done" });
		expect(root.c[8]!.p).toEqual({ text: "Close" });
	});

	test("rebuilds later edits of translated text from omp's English", () => {
		const t = translator();
		send(t, [["add", "n", "main", null, { id: "n", k: "text", p: { text: "Close" } }]]);
		const appended = send(t, [["text", "n", "append", "d"]], 2);
		// Tern holds "닫기"; omp's text is now "Closed", which has no translation, so the English is sent whole.
		expect(decode(appended!).ops).toEqual([["text", "n", "replace", "Closed"]]);
		const spliced = send(t, [["splice", "n", 0, 6, "Thinking"]], 3);
		expect(decode(spliced!).ops).toEqual([["text", "n", "replace", "생각하는 중"]]);
		const replaced = send(t, [["text", "n", "replace", "Thinking"]], 4);
		expect(decode(replaced!).ops).toEqual([["text", "n", "replace", "생각하는 중"]]);
		const splicedAgain = send(t, [["splice", "n", 8, 0, "…"]], 5);
		expect(decode(splicedAgain!).ops).toEqual([["text", "n", "replace", "Thinking…"]]);
	});

	test("keeps machine props, dictionary keys, argument spans and action ids out of translation", () => {
		const seen: string[] = [];
		const t = new FrameTranslator(text => { seen.push(text); return KO[text]; });
		const payload = {
			class: "sg-row c1 pick sel", className: "Settings", attrs: { title: "Settings" }, style: { label: "Close" },
			motionKey: "Settings", kind: "Cancel", role: "Read", ref: "Settings", command: "Close", tool: "Read",
			unknown: { label: "Settings", text: "Close" }, name: "Read", path: "Settings", target: [{ t: "Close" }],
			actions: { click: "Settings", menu: ["Close"], swipe: { left: "Close" } },
		};
		const out = send(t, [
			["add", "graph", "main", null, { id: "graph", k: "el", p: payload }],
			["add", "p", "layer", null, { id: "p", k: "picker", p: {
				scopes: [{ id: "Settings", group: "Cancel" }],
				items: [{ id: "Settings", label: "Settings", mono: true, facts: { Close: "Thinking" } }],
				order: ["Settings", { group: "Close", label: "Cancel" }], current: ["Settings"], itemsDel: ["Close"], query: "Read",
				actions: [{ id: "Close", keys: ["Read"], label: "Cancel" }], columns: [{ id: "Close", head: "Thinking" }],
			} }],
			["add", "c", "main", null, { id: "c", k: "card", p: { head: "Settings" }, c: [{ id: "Settings", k: "row" }] }],
		]);
		const ops = decode(out!).ops as [string, string, string, null, { p: unknown }][];
		expect(ops[0]![4].p).toEqual(payload);
		expect(ops[1]![4].p).toEqual({
			scopes: [{ id: "Settings", group: "취소" }],
			items: [{ id: "Settings", label: "Settings", mono: true, facts: { Close: "생각하는 중" } }],
			order: ["Settings", { group: "Close", label: "취소" }], current: ["Settings"], itemsDel: ["Close"], query: "Read",
			actions: [{ id: "Close", keys: ["Read"], label: "취소" }], columns: [{ id: "Close", head: "생각하는 중" }],
		});
		expect(ops[2]![4].p).toEqual({ head: "Settings" });
		expect(new Set(seen)).toEqual(new Set(["Thinking", "Cancel"]));
	});

	test("separates queue actions, preview captions and Wrapped copy from user text", () => {
		const seen: string[] = [];
		const t = new FrameTranslator(text => {
			seen.push(text);
			if (text.startsWith("It started with")) return text.replace("It started with", "시작:");
			return KO[text];
		});
		const quote = "It started with “Settings $& ” on 오늘” on Jan 1 at 9 PM.";
		const nodes = [
			{ id: "queue", k: "row", p: { role: "omp.queue.item", title: "Thinking" }, c: [
				{ id: "draft", k: "text", p: { text: "Settings" } },
				{ id: "edit", k: "row", p: { role: "omp.queue.edit", title: "Close" } },
			] },
			{ id: "preview", k: "overlay", p: { role: "omp.composer.chipPreview", head: "Settings", meta: "Thinking" } },
			{ id: "topic", k: "text", p: { role: "omp.btw.note.topic", spans: [{ t: "Settings" }] } },
			{ id: "inject", k: "card", p: { role: "omp.btw.inject" }, c: [{ id: "body", k: "text", p: { text: "Settings" } }] },
			{ id: "item", k: "el", p: { class: "wr-li" }, c: [{ id: "title", k: "el", p: { class: "tx", text: "Settings" } }] },
			{ id: "copy", k: "el", p: { class: "wr-copy", text: quote } },
		];
		const out = send(t, [["add", "root", "main", null, { id: "root", k: "col", c: nodes }]]);
		const expected = JSON.stringify(nodes).replaceAll('"Thinking"', '"생각하는 중"').replace('"Close"', '"닫기"').replace("It started with", "시작:");
		expect(out).toContain(expected);
		expect(send(t, [["set", "preview", { head: "Settings" }], ["text", "title", "replace", "Settings"], ["set", "draft", { text: "Settings" }]], 2)).toBeUndefined();
		expect(seen.join(" ")).not.toContain("Settings");
	});

	test("separates visible form labels from answers, editor atoms, secrets, code and Eval results", () => {
		const seen: string[] = [];
		const t = new FrameTranslator(text => { seen.push(text); return KO[text]; });
		const spans = [{ t: "Settings" }];
		const payloads = [
			{ k: "input", p: { text: "Settings", prompt: spans, ghost: "Settings", decor: [{ plain: "Settings", richAtom: { type: "secret", id: "Settings" } }] } },
			{ k: "md", p: { text: "Settings", marks: spans } }, { k: "code", p: { text: "Settings", spans } },
			{ k: "diff", p: { hunks: [{ lines: ["Settings"] }] } }, { k: "rows", p: { lines: ["Settings"] } },
			{ k: "json", p: { value: { title: "Settings", text: "Settings" } } },
			{ k: "text", p: { role: "omp.tool.eval.output", text: "Settings" } },
			{ k: "text", p: { role: "omp.tool.eval.status.target", spans } },
			{ k: "table", p: { role: "omp.tool.eval.table", rows: [{ cells: { a: "Settings" } }], cols: [{ head: "Settings" }] } },
			{ k: "text", p: { role: "omp.ask.fold.answer", spans } }, { k: "button", p: { role: "omp.ask.pill", text: "Settings" } },
			{ k: "text", p: { role: "omp.ask.fold.well", spans: [{ t: "Settings", s: "muted" }] } },
			{ k: "text", p: { role: "omp.ask.note", spans: [{ t: "Settings", s: "em" }] } },
			{ k: "text", p: { role: "omp.tool.eval.status.verb", text: "Settings" } },
			{ k: "el", p: { class: "sg-name", text: "Settings" } }, { k: "text", p: { role: "omp.user", text: "Settings" } },
			{ k: "picker", p: { noun: "prompts", items: [{ id: "Settings", label: "Settings" }] } },
			{ k: "col", p: { chatPart: "reply" }, c: [{ k: "text", id: "reply", p: { text: "Settings" } }] },
		];
		const nodes = payloads.map((node, index) => ({ ...node, id: String(index) }));
		expect(send(t, [["add", "body", "main", null, { id: "body", k: "col", c: nodes }]])).toBeUndefined();
		expect(send(t, [["text", "reply", "append", "Settings"], ["set", "8", { rows: [{ cells: { a: spans } }] }], ["set", "9", { spans }]], 2)).toBeUndefined();
		expect(seen).toEqual([]);
		const out = send(t, [["add", "q", "layer", null, { id: "q", k: "questions", p: {
			answers: { label: "Settings" }, options: [{ id: "Settings", label: "Cancel", value: "Settings" }],
			rows: [{ label: "Close", control: { k: "text", secret: true, value: "Settings", placeholder: "Cancel" } }],
		} }], ["add", "status", "main", null, { id: "status", k: "text", p: { role: "omp.tool.eval.status.facts", text: "Thinking" } }]], 3);
		expect(decode(out!).ops).toEqual([["add", "q", "layer", null, { id: "q", k: "questions", p: {
			answers: { label: "Settings" }, options: [{ id: "Settings", label: "취소", value: "Settings" }],
			rows: [{ label: "닫기", control: { k: "text", secret: true, value: "Settings", placeholder: "취소" } }],
		} }], ["add", "status", "main", null, { id: "status", k: "text", p: { role: "omp.tool.eval.status.facts", text: "생각하는 중" } }]]);
		expect(seen).not.toContain("Settings");
	});

	test("moving UI into a reply restores its source and keeps subsequent content edits verbatim", () => {
		const t = translator();
		send(t, [
			["add", "ui", "main", null, { id: "ui", k: "col", c: [{ id: "n", k: "text", p: { text: "Close" } }] }],
			["add", "answer", "main", null, { id: "answer", k: "col", p: { chatPart: "reply" } }],
		]);
		expect(decode(send(t, [["move", "ui", "answer", null]], 2)!).ops).toContainEqual(["set", "n", { text: "Close" }]);
		expect(send(t, [["text", "n", "append", "Settings"]], 3)).toBeUndefined();
		expect(send(t, [["move", "ui", "main", null], ["text", "n", "append", "Close"]], 4)).toBeUndefined();
		expect(decode(send(t, [["text", "n", "replace", "Read"]], 5)!).ops).toEqual([["text", "n", "replace", "읽기"]]);
	});

	test("a renewed main subtree loses its old ids but not moved nodes or sibling regions", () => {
		const t = translator();
		const leaf = (id: string) => ({ id, k: "text", p: { text: "Close" } });
		send(t, [
			["add", "old", "main", null, { id: "old", k: "col", c: [{ id: "nested", k: "col", c: [leaf("gone"), leaf("moved")] }] }],
			["add", "new", "main", null, { id: "new", k: "col" }], ["add", "bar", "dock", null, leaf("bar")],
			["move", "moved", "new", null], ["del", "old"],
		]);
		const gone = ["text", "gone", "append", "d"];
		expect(decode(send(t, [gone, ["text", "moved", "append", "d"], ["text", "bar", "append", "d"]], 2)!).ops).toEqual([
			gone, ["text", "moved", "replace", "Closed"], ["text", "bar", "replace", "Closed"],
		]);
		expect(send(t, [["del", "new"], ["add", "moved", "main", null, { id: "moved", k: "input", p: { text: "Close" } }],
			["text", "moved", "replace", "Thinking"], ["set", "gone", { spans: [{ t: "Close" }] }]], 3)).toBeUndefined();
	});

	test("a covered inline surface survives screen changes and adoption only retains main", () => {
		const t = translator();
		const msg = (verb: string, body: object) => translateMessage(verb, JSON.stringify(body), t);
		const leaf = (id: string, region: string, text: string) => ["add", id, region, null, { id, k: "text", p: { text } }];
		msg("o", { id: "s1", mode: "inline" });
		send(t, [leaf("n", "main", "Close"), leaf("editor", "dock", "Settings"), leaf("popup", "layer", "Read"), ["suspend"]]);
		msg("o", { id: "s2", mode: "screen", inline: true });
		msg("f", { sf: "s2", s: 1, ops: [leaf("n", "main", "Cancel")] });
		expect(decode(msg("f", { sf: "s2", s: 2, ops: [["text", "n", "append", "!"]] })!).ops).toEqual([["text", "n", "replace", "Cancel!"]]);
		msg("x", { id: "s2", keep: false });
		send(t, [["resume"]], 2);
		msg("x", { id: "s1", keep: true });
		msg("o", { id: "s1", adopt: true });
		const dropped = [["text", "editor", "replace", "Cancel"], ["text", "popup", "replace", "Read"]];
		expect(decode(send(t, [...dropped, ["text", "n", "append", "d"]], 3)!).ops).toEqual([...dropped, ["text", "n", "replace", "Closed"]]);
		msg("o", { id: "s1", mode: "inline" });
		expect(send(t, [["text", "n", "replace", "Thinking"]])).toBeUndefined();
	});

	test("large UTF-8 frames keep unrelated content intact and late edits use original offsets", () => {
		const t = translator();
		const source = "Settings 한글 𝄞\n".repeat(8192);
		const code = { id: "code", k: "code", p: { text: source } };
		const out = send(t, [["add", "code", "main", null, code], ["add", "n", "main", null, { id: "n", k: "text", p: { text: "Close" } }]]);
		expect(decode(out!).ops).toEqual([["add", "code", "main", null, code], ["add", "n", "main", null, { id: "n", k: "text", p: { text: "닫기" } }]]);
		t.setTranslate(() => undefined);
		expect(decode(send(t, [["splice", "n", 0, 5, "𝄞Close"]], 2)!).ops).toEqual([["text", "n", "replace", "𝄞Close"]]);
		t.setTranslate(text => KO[text]);
		expect(decode(send(t, [["splice", "n", 0, 2, ""]], 3)!).ops).toEqual([["text", "n", "replace", "닫기"]]);
	});

	test("frames and closes while disabled cannot leak state into a later session", () => {
		const t = translator();
		send(t, [["add", "n", "main", null, { id: "n", k: "text", p: { text: "Settings" } }]]);
		t.setTranslate(() => undefined);
		translateMessage("x", JSON.stringify({ id: "s1" }), t);
		expect(send(t, [["add", "live", "main", null, { id: "live", k: "text", p: { text: "Thi" } }]])).toBeUndefined();
		t.setTranslate(text => KO[text]);
		const stale = ["text", "n", "replace", "Read"];
		expect(decode(send(t, [stale, ["text", "live", "append", "nking"]], 2)!).ops).toEqual([stale, ["text", "live", "replace", "생각하는 중"]]);
	});

	test("passes other verbs, unparsable bodies and unchanged frames through", () => {
		const t = translator();
		expect(translateMessage("o", JSON.stringify({ id: "s1", mode: "inline", title: "Settings" }), t)).toBeUndefined();
		expect(translateMessage("f", "{not json", t)).toBeUndefined();
		expect(send(t, [["add", "x", "main", null, { id: "x", k: "md", p: { text: "Close" } }]])).toBeUndefined();
	});

	test("a closed surface forgets its nodes; a kept one remembers them", () => {
		const t = translator();
		send(t, [["add", "n", "main", null, { id: "n", k: "text", p: { text: "Close" } }]]);
		translateMessage("x", JSON.stringify({ id: "s1", keep: true }), t);
		expect(decode(send(t, [["text", "n", "replace", "Thinking"]], 2)!).ops).toEqual([["text", "n", "replace", "생각하는 중"]]);
		translateMessage("x", JSON.stringify({ id: "s1" }), t);
		// The node's kind is forgotten with the surface, so its text is no longer known to be copy.
		expect(send(t, [["text", "n", "replace", "Thinking"]], 3)).toBeUndefined();
	});
});
