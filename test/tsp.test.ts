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
		expect(root.c[3]!.p).toEqual({ text: "닫기", actions: { click: "close" }, facts: { 설정: "닫기", Model: 3 } });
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
		expect(spliced).toBeUndefined(); // "Closed" was sent untranslated, so omp's splice applies to what Tern holds
		const replaced = send(t, [["text", "n", "replace", "Thinking"]], 4);
		expect(decode(replaced!).ops).toEqual([["text", "n", "replace", "생각하는 중"]]);
		const splicedAgain = send(t, [["splice", "n", 8, 0, "…"]], 5);
		expect(decode(splicedAgain!).ops).toEqual([["text", "n", "replace", "Thinking…"]]);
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
