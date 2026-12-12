import { expect, test } from "bun:test";
import { classify, formatReport, sourceDelta, summary } from "../scripts/catalog.ts";
import { checkLocales } from "../scripts/check-tern.ts";
import type { SourceFile, SourceString } from "../scripts/extract-omp.ts";

function source(...texts: string[]): SourceFile {
	const strings: SourceString[] = texts.map(en => ({ en, kind: "exact", contexts: ["label"], files: ["ui.ts"] }));
	return { version: 1, omp: "19.4.3", strings };
}

test("only actual translations count and only missing UI copy reaches translators", () => {
	const data = source("Waiting...", "Open {0}", "Bash", "Git", "Product", "css style", "Next");
	const counts = classify(data, { strings: { "Waiting…": "기다리는 중…" }, templates: { "Open {0}": "{0} 열기" } },
		{ version: 1, strings: ["css style", "Git"], keep: ["Product"] }, { untranslated: ["Bash"], keep: ["Git"] });
	expect(counts).toMatchObject({ total: 7, translated: 2, kept: 3, skipped: 1, missing: [data.strings.at(-1)] });
	expect(summary(counts)).toContain("2 / 3 (66.7%)");
	expect(summary(counts, { ...counts, translated: 1, missing: [] }, { added: 3, removed: 2, changed: 1 })).toContain("미번역 1 (+1)");
});

test("version-only releases are silent; replacement and row-context changes are meaningful even at equal totals", () => {
	const before = source("Hello", "Cancel");
	expect(sourceDelta(before, { ...before, omp: "19.5.1" })).toEqual({ added: 0, removed: 0, changed: 0 });
	const after = source("Hello", "Back");
	after.strings[0]!.contexts.push("row");
	expect(sourceDelta(before, after)).toEqual({ added: 1, removed: 1, changed: 1 });
});

test("bounded PR body does not split multibyte entries, leak raw HTML or leave open tags", () => {
	const data = source("한글 <tag>\n`code`", "길게".repeat(200));
	const body = formatReport("문구", data.strings, 300);
	expect(Buffer.byteLength(body)).toBeLessThanOrEqual(300);
	expect(body).toContain("한글 &lt;tag&gt;\\n`code`</code>\n\n</details>");
	expect(body).not.toContain("길게");
	expect(body).toContain("--report");
	expect(formatReport("문구", data.strings)).toContain("길게".repeat(200));
});

test("Tern keys include Korean manifest overrides and both branches of command toasts", () => {
	const en = { font: { on: "On", off: "Off" } };
	const ko = { manifest: { name: "이름", description: "설명" }, font: { on: "켜짐", off: "꺼짐" } };
	expect(() => checkLocales(en, { ...ko, font: { on: "켜짐" } }, "")).toThrow("ko.json에 없는 키: font.off");
	expect(() => checkLocales(en, { ...ko, font: { ...ko.font, extra: "추가" } }, "")).toThrow("en.json에 없는 키: font.extra");
	expect(() => checkLocales(en, ko, 'i18n.t(if enabled() then "font.on" else "font.disabled")')).toThrow("font.disabled");
});
