import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { assertIsolatedLaunch, assertShot, checkReply, compareDirs, composerMatches, type TreeNode } from "../scripts/layout-audit.ts";

const launch = '$env:PI_CODING_AGENT_DIR="$pwd/agent"; omp --offline --no-extensions --no-session --model apex-local/apex-flash-1';
const models = `providers:
  apex-local:
    baseUrl: http://127.0.0.1:1/v1
    models:
      - id: apex-flash-1`;

function node(cls: string, text?: string, ...children: TreeNode[]): TreeNode {
	return { tag: "div", class: cls, text, children, rect: [0, 0, 120, 32] };
}

describe("headless layout audit", () => {
	test("a live inspection, an unrelated failure and a failed capture all abort the audit", () => {
		const probe = "webreports .sf-editor";
		expect(() => checkReply(probe, 0, { ok: true })).toThrow(/non-headless/);
		expect(() => checkReply(probe, 1, { ok: false, error: "webreports: expected SELECTOR" })).toThrow(/non-headless/);
		expect(() => checkReply("shot start", 0, { ok: false, error: "write failed" })).toThrow(/write failed/);
		expect(() => checkReply("key Escape", 1, { ok: true })).toThrow(/key Escape/);
	});

	test("offline alone does not isolate credentials or guarantee a loopback route", () => {
		for (const unsafe of [launch.split("; ")[1]!, launch.replace("--no-session ", ""), `${launch} --model other`]) {
			expect(() => assertIsolatedLaunch(unsafe, models)).toThrow(/isolated/);
		}
		expect(() => assertIsolatedLaunch(launch, models.replace("http://127.0.0.1:1", "https://example.com"))).toThrow(/loopback/);
		expect(() => assertIsolatedLaunch(launch, `${models}\n  other: {}`)).toThrow(/loopback/);
	});

	test("refuses ambiguous, hidden and partially filled composers without clearing their drafts", () => {
		const empty = node("sf sf-editor focused empty", undefined, node("sf-ed-text", undefined, node("sf-ed-ph", "Message")));
		const draft = node("sf sf-editor focused", undefined, node("sf-ed-text", "/", node("sf-ed-ghost", "model")));
		expect(composerMatches([empty])).toBe(true);
		for (const tree of [[draft], [empty, draft], [empty, node("sf sf-picker")], [empty, node("tn-pl-scope")]]) {
			expect(composerMatches(tree)).toBe(false);
		}
		expect(composerMatches([draft], "/model")).toBe(false);
		const command = node("sf sf-editor focused", undefined, node("sf-ed-text", "/skills search", node("sf-ed-ghost", "<query>")));
		expect(composerMatches([command], "/skills search")).toBe(true);
		expect(composerMatches([{ ...command, class: "sf sf-editor" }], "/skills search")).toBe(false);
	});

	test("a stale PNG and partial or unpaired captures cannot count as success", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "layout-audit-"));
		try {
			const en = path.join(root, "en");
			fs.mkdirSync(en);
			const png = path.join(root, "start.png");
			fs.writeFileSync(png, Buffer.alloc(64));
			fs.utimesSync(png, 1, 1);
			expect(() => assertShot({ ok: true, png, size: [520, 760] }, "start", [520, 760], Date.now())).toThrow(/Stale/);
			const compare = () => compareDirs(root, en, () => true);
			expect(compare).toThrow(/No screens/);
			const screen = JSON.stringify({ tree: [node("sf sf-text", "label")] });
			fs.writeFileSync(path.join(en, "perf.tree.json"), screen);
			fs.writeFileSync(path.join(root, "tree.tree.json"), screen);
			expect(compare).toThrow(/Unpaired/);
			fs.writeFileSync(path.join(root, ".capturing-520x760"), "");
			expect(compare).toThrow(/Incomplete/);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
