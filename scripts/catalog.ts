/**
 * Catalog maintenance.
 *
 *   bun scripts/catalog.ts check [file…] [--base <git-ref>]   validate translations (default: catalog/ko.json)
 *   bun scripts/catalog.ts coverage [--base <git-ref>] [--report out.md] [--pr-report pr.md]
 *   bun scripts/catalog.ts slice --count N --out <dir>         split untranslated strings for translators
 *   bun scripts/catalog.ts merge <file…>                       add `{ en: ko }` maps to catalog/ko.json
 *   bun scripts/catalog.ts bump                                raise the catalog revision
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { SourceFile } from "./extract-omp.ts";

const ROOT = path.join(import.meta.dir, "..");
const OMP_CATALOG = path.join(ROOT, "catalog", "ko.json");
const OMP_SOURCE = path.join(ROOT, "catalog", "source.json");
const GLOSSARY = path.join(ROOT, "catalog", "glossary.json");
/** Extracted strings reviewed and left out: not shown to users, or English on purpose. */
const SKIP = path.join(ROOT, "catalog", "skip.json");

interface SkipFile {
	version: 1;
	/** Extraction false positives, not shown in the UI. */
	strings: string[];
	/** Additional visible labels which should stay in English. */
	keep?: string[];
}

interface OmpCatalog {
	version: 1;
	revision: number;
	strings: Record<string, string>;
	templates: Record<string, string>;
	/** Words translated only inside template placeholders (see omp/catalog.ts). */
	values?: Record<string, string>;
}

function writeOmpCatalog(catalog: OmpCatalog): void {
	writeJson(OMP_CATALOG, {
		version: 1,
		revision: catalog.revision,
		strings: sortRecord(catalog.strings),
		templates: sortRecord(catalog.templates),
		values: sortRecord(catalog.values ?? {}),
	});
}

interface Glossary {
	terms: { en: string; ko: string; also?: string[]; match?: string; note?: string }[];
	keep: string[];
	untranslated: string[];
}

interface Finding {
	level: "error" | "warning";
	en: string;
	ko: string;
	message: string;
}

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const writeJson = (file: string, value: unknown): void => fs.writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`);
const HANGUL = /[\u3131-\u318e\uac00-\ud7a3]/;
const PLACEHOLDER = /\{\d+\}/g;

function sortRecord(record: Record<string, string>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const key of Object.keys(record).sort()) out[key] = record[key]!;
	return out;
}

/** Terminal cells: Hangul, CJK and full-width forms take two. */
export function displayWidth(text: string): number {
	let width = 0;
	for (const char of text) {
		const code = char.codePointAt(0)!;
		width +=
			(code >= 0x1100 && code <= 0x115f) ||
			(code >= 0x2e80 && code <= 0xa4cf) ||
			(code >= 0xac00 && code <= 0xd7a3) ||
			(code >= 0xf900 && code <= 0xfaff) ||
			(code >= 0xff00 && code <= 0xff60) ||
			(code >= 0xffe0 && code <= 0xffe6)
				? 2
				: 1;
	}
	return width;
}

/** Inline code: one backtick each side. A ``` fence named in a sentence opens no span. */
const CODE_SPAN = /(?<!`)`[^`]+`(?!`)/g;

/** Tokens that must survive translation verbatim: code spans, commands, flags, variables, paths, URLs, keys. */
function verbatimTokens(en: string): string[] {
	const tokens = new Set<string>();
	for (const match of en.matchAll(CODE_SPAN)) tokens.add(match[0]);
	if (en.includes("```")) tokens.add("```");
	const outsideCode = en.replace(CODE_SPAN, " ");
	const patterns = [
		/(?<![\w/])\/[a-z][\w-]*(?:\s+[a-z][\w-]*)?/g, // slash commands (the command word only is checked below)
		/(?<=^|[\s("'[])--?[a-z][\w-]*/g, // flags, after a space or an opening bracket ("{0}-level" is not one)
		/\$[A-Z_][A-Z0-9_]*/g, // env vars
		/~\/[\w./-]+/g, // home paths
		/https?:\/\/\S+/g, // URLs
		/\b[\w-]+\.(?:json|ya?ml|md|ts|toml|jsonl|db|sh|lua|luau|css)\b/g, // file names
		/\b(?:Ctrl|Alt|Shift|Cmd|Super|Option)\+[\w+]+/g, // key chords
	];
	for (const pattern of patterns) {
		for (const match of outsideCode.matchAll(pattern)) {
			let token = match[0].replace(/[.,:;)]+$/, "");
			if (token.startsWith("/")) token = token.split(/\s+/)[0]!;
			if (token.length > 1) tokens.add(token);
		}
	}
	return [...tokens];
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkEntry(en: string, ko: string, glossary: Glossary): Finding[] {
	const findings: Finding[] = [];
	const add = (level: Finding["level"], message: string) => findings.push({ level, en, ko, message });
	if (typeof ko !== "string" || ko.trim() === "") {
		add("error", "번역이 비어 있습니다");
		return findings;
	}
	if (ko === en) add("error", "원문과 같습니다. 번역하지 않을 문구는 넣지 않습니다");
	if (glossary.untranslated.includes(en)) add("error", "영어로 두는 값입니다(untranslated 목록). 카탈로그에서 뺍니다");
	if (!HANGUL.test(ko)) add("error", "한글이 없습니다");
	if (ko !== ko.trim()) add("error", "앞뒤 공백이 있습니다. 공백은 실행 시 원문에서 옮겨 붙입니다");

	const enHolders = new Set(en.match(PLACEHOLDER) ?? []);
	const koHolders = new Set(ko.match(PLACEHOLDER) ?? []);
	for (const holder of koHolders) if (!enHolders.has(holder)) add("error", `원문에 없는 자리표시자 ${holder}`);
	for (const holder of enHolders) if (!koHolders.has(holder)) add("warning", `자리표시자 ${holder}를 뺐습니다`);

	for (const token of verbatimTokens(en)) if (!ko.includes(token)) add("error", `그대로 두어야 할 ${token}이(가) 없습니다`);
	for (const term of glossary.keep) {
		if (new RegExp(`(?<![A-Za-z])${escapeRegExp(term)}(?![A-Za-z])`).test(en) && !ko.includes(term))
			add("error", `고유명사 ${term}을(를) 영어로 둡니다`);
	}
	// Glossary terms count in prose only: not inside code spans, commands, flags or setting keys.
	const prose = en
		.replace(CODE_SPAN, " ")
		.replace(/(?<![\w/])\/[a-z][\w-]*/g, " ")
		.replace(/(?<=^|[\s("'[])--?[a-z][\w-]*/g, " ")
		.replace(/\b[a-z][\w-]*(?:\.[A-Za-z][\w-]*)+\b/g, " ");
	for (const term of glossary.terms) {
		const pattern = new RegExp(term.match ?? `\\b${escapeRegExp(term.en)}(?:s|es)?\\b`, "i");
		if (!pattern.test(prose)) continue;
		const wanted = [term.ko, ...(term.also ?? [])];
		if (!wanted.some(word => ko.includes(word))) add("warning", `용어: ${term.en} → ${wanted.join(" / ")}`);
	}

	const body = ko.replace(/[.…!?:)\]"'」]+$/, "");
	if (/요$/.test(body) && !/(필요|중요|요약|개요|주요|불필요|수요|요소|아니요)$/.test(body)) add("error", "해요체입니다. 합니다체로 씁니다");
	if (/[^니]다$/.test(body) && !/(마다|보다)$/.test(body)) add("warning", "해라체로 보입니다. 합니다체로 씁니다");
	if (en.trimEnd().endsWith(".") && !en.trimEnd().endsWith("...") && !/[.…!?]$/.test(ko.trimEnd()))
		add("warning", "원문은 마침표로 끝납니다");
	if (!/[.]$/.test(en.trimEnd()) && /[^.]\.$/.test(ko.trimEnd())) add("warning", "원문에 없는 마침표");
	// Code spans and command syntax (`completion(x...)`, `<command...>`) keep their dots.
	const literalFree = (text: string) => text.replace(CODE_SPAN, " ").replace(/<[^<>\s]+>|\[[^\]\s]+\]/g, " ");
	if (/\.\.\.|…/.test(literalFree(en)) && !ko.includes("…")) add("warning", "말줄임표(…)가 없습니다");
	if (literalFree(ko).includes("...")) add("error", "말줄임표는 … 한 글자로 씁니다");

	const short = en.length <= 24 && !/[.!?]$/.test(en);
	if (short && displayWidth(ko) > displayWidth(en) * 1.6 + 2) add("warning", `짧은 문구인데 폭이 넓어졌습니다 (${displayWidth(en)} → ${displayWidth(ko)}칸)`);
	return findings;
}

function translations(value: unknown, file: string): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some(v => typeof v !== "string"))
		throw new Error(`${file}: 원문과 번역은 문자열이어야 합니다`);
	return value as Record<string, string>;
}

function reviewList(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(k => typeof k === "string");
}

function readReviews(ref?: string): SkipFile {
	const skip = ref ? gitJson<SkipFile>(ref, SKIP) : readJson<SkipFile>(SKIP);
	if (skip.version !== 1 || !reviewList(skip.strings) || (skip.keep !== undefined && !reviewList(skip.keep)))
		throw new Error("skip.json: version은 1, strings와 keep은 문자열 배열이어야 합니다");
	return skip;
}

function readBatch(file: string) {
	const parsed = readJson<Record<string, unknown>>(file);
	if (path.resolve(file) === OMP_CATALOG || (typeof parsed.version === "number" && "strings" in parsed)) {
		const catalog = parsed as unknown as OmpCatalog;
		if (catalog.version !== 1 || !Number.isSafeInteger(catalog.revision) || catalog.revision < 1)
			throw new Error(`${file}: version은 1, revision은 양의 정수여야 합니다`);
		if (catalog.values !== undefined) translations(catalog.values, file);
		return { catalog, entries: { ...translations(catalog.strings, file), ...translations(catalog.templates ?? {}, file) } };
	}
	if (typeof parsed.translations === "object" || Array.isArray(parsed.skip) || Array.isArray(parsed.keep)) {
		const { skip = [], keep = [], translations: map = {} } = parsed;
		if (!reviewList(skip) || !reviewList(keep)) throw new Error(`${file}: skip과 keep은 문자열 배열이어야 합니다`);
		const entries = translations(map, file);
		const keys = new Set(Object.keys(entries).map(normalize));
		for (const list of [skip, keep]) for (const en of list) {
			const key = normalize(en);
			if (keys.has(key)) throw new Error(`${file}: 번역·유지·제외 중복: ${en}`);
			keys.add(key);
		}
		return { entries, skip, keep };
	}
	return { entries: translations(parsed, file) };
}

function gitJson<T>(ref: string, file: string): T {
	const rel = path.relative(ROOT, file).replaceAll("\\", "/");
	const result = Bun.spawnSync(["git", "show", "--end-of-options", `${ref}:${rel}`], { cwd: ROOT });
	if (result.exitCode !== 0) throw new Error(`${ref}:${rel}: ${result.stderr.toString()}`);
	return JSON.parse(result.stdout.toString()) as T;
}

function check(files: string[], base: string | undefined): number {
	const glossary = readJson<Glossary>(GLOSSARY);
	const targets = files.length > 0 ? files : [OMP_CATALOG];
	let errors = 0;
	// Rows of text and keycap nodes cannot reorder the keycaps.
	const rowKeys = new Set(
		fs.existsSync(OMP_SOURCE) ? readJson<SourceFile>(OMP_SOURCE).strings.filter(entry => entry.contexts.includes("row")).map(entry => normalize(entry.en)) : [],
	);
	for (const file of targets) {
		const { entries, catalog } = readBatch(file);
		const findings: Finding[] = [];
		if (catalog) {
			for (const key in catalog.strings)
				if (/\{\d+\}/.test(key)) findings.push({ level: "error", en: key, ko: catalog.strings[key]!, message: "자리표시자가 있으면 templates에 둡니다" });
			for (const key in catalog.templates)
				if (!/\{\d+\}/.test(key)) findings.push({ level: "error", en: key, ko: catalog.templates[key]!, message: "자리표시자가 없으면 strings에 둡니다" });
			for (const key in catalog.values ?? {}) {
				const ko = catalog.values![key]!;
				if (!HANGUL.test(ko)) findings.push({ level: "error", en: key, ko, message: "values: 한글이 없습니다" });
			}
			for (const key in catalog.templates) {
				const literal = key.replace(PLACEHOLDER, " ");
				// A short word is specific enough when brackets pin the value: `on ({0})`, not `{0} on`.
				const bracketed = /^[A-Za-z]{2} [([]\{\d+\}.*[)\]]$/.test(key);
				if (!/[A-Za-z]{3,}/.test(literal) && !bracketed)
					findings.push({ level: "error", en: key, ko: catalog.templates[key]!, message: "세 글자 이상인 영어 낱말이 없는 템플릿은 무엇에나 맞습니다" });
			}
		}
		const seen = new Map<string, string>();
		for (const en in entries) {
			const key = normalize(en);
			if (seen.has(key) && seen.get(key) !== entries[en])
				findings.push({ level: "error", en, ko: entries[en]!, message: "공백과 말줄임표를 정리하면 같은 원문에 다른 번역이 있습니다" });
			seen.set(key, entries[en]!);
			if (rowKeys.has(key)) {
				const order = (entries[en]!.match(/\{\d+\}/g) ?? []).join("");
				const expected = (en.match(/\{\d+\}/g) ?? []).join("");
				if (order !== expected) findings.push({ level: "error", en, ko: entries[en]!, message: "키캡 노드 줄입니다: {n}을 원문 순서대로 두십시오" });
			}
			findings.push(...checkEntry(en, entries[en]!, glossary));
		}
		if (base && catalog) {
			const old = gitJson<OmpCatalog>(base, file);
			if (catalog.revision < old.revision || (catalog.revision === old.revision && JSON.stringify(old) !== JSON.stringify(catalog)))
				findings.push({ level: "error", en: "(revision)", ko: String(catalog.revision), message: `revision을 ${old.revision}보다 올립니다 (bun scripts/catalog.ts bump)` });
		}
		const rel = path.relative(ROOT, file);
		for (const finding of findings) {
			if (finding.level === "error") errors++;
			console.log(`${finding.level === "error" ? "오류" : "경고"} ${rel}: ${finding.message}\n  en: ${JSON.stringify(finding.en)}\n  ko: ${JSON.stringify(finding.ko)}`);
		}
		console.log(`${rel}: 항목 ${Object.keys(entries).length}개, 오류 ${findings.filter(f => f.level === "error").length}, 경고 ${findings.filter(f => f.level === "warning").length}`);
	}
	return errors > 0 ? 1 : 0;
}

/** The runtime's lookup key: trimmed, with a trailing `...` read as `…`. */
const normalize = (text: string): string => text.trim().replace(/\.\.\.$/, "…");

export function classify(source: SourceFile, catalog: Pick<OmpCatalog, "strings" | "templates">, skip: SkipFile, glossary: Pick<Glossary, "keep" | "untranslated">) {
	const translated = new Set([...Object.keys(catalog.strings), ...Object.keys(catalog.templates)].map(normalize));
	const kept = new Set([...glossary.untranslated, ...glossary.keep, ...(skip.keep ?? [])].map(normalize));
	const skipped = new Set(skip.strings.map(normalize));
	const result = { omp: source.omp, total: source.strings.length, translated: 0, kept: 0, skipped: 0, missing: [] as SourceFile["strings"] };
	for (const entry of source.strings) {
		const key = normalize(entry.en);
		if (translated.has(key)) result.translated++;
		else if (kept.has(key)) result.kept++;
		else if (skipped.has(key)) result.skipped++;
		else result.missing.push(entry);
	}
	return result;
}

export interface Coverage {
	omp: string;
	total: number;
	translated: number;
	kept: number;
	skipped: number;
	missing: SourceFile["strings"];
}

export interface Delta {
	added: number;
	removed: number;
	changed: number;
}

function loadCoverage(ref?: string) {
	const read = <T>(file: string) => ref ? gitJson<T>(ref, file) : readJson<T>(file);
	const source = read<SourceFile>(OMP_SOURCE);
	return { source, counts: classify(source, read<OmpCatalog>(OMP_CATALOG), readReviews(ref), read<Glossary>(GLOSSARY)) };
}

/** The extractor sorts files and contexts. A new context (especially `row`) can change translation requirements. */
export function sourceDelta(before: SourceFile, after: SourceFile) {
	const old = new Map(before.strings.map(entry => [entry.en, entry]));
	let added = 0;
	let changed = 0;
	for (const entry of after.strings) {
		const previous = old.get(entry.en);
		if (!previous) added++;
		else if (!isDeepStrictEqual(previous, entry)) changed++;
		old.delete(entry.en);
	}
	return { added, removed: old.size, changed };
}

export function summary(current: Coverage, before?: Coverage, delta?: Delta): string {
	const count = (value: number, old?: number) => old === undefined ? String(value) : `${value} (${value > old ? "+" : ""}${value - old})`;
	const target = current.translated + current.missing.length;
	const rate = target ? `${(current.translated / target * 100).toFixed(1)}%` : "대상 없음";
	const lines = [`## omp ${current.omp}`, ""];
	if (before && delta) lines.push(`omp ${before.omp} 대비 원문 추가 ${delta.added}개, 삭제 ${delta.removed}개, 사용 위치·맥락 변경 ${delta.changed}개`, "");
	lines.push(
		`전체 ${count(current.total, before?.total)} · 번역 ${count(current.translated, before?.translated)} · 원문 유지 ${count(current.kept, before?.kept)} · 비 UI 제외 ${count(current.skipped, before?.skipped)} · 미번역 ${count(current.missing.length, before?.missing.length)}`,
		"", `번역 대상 중 완료: ${current.translated} / ${target} (${rate})`,
	);
	return lines.join("\n");
}

const html = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Keep complete entries and balanced tags, including when the limit falls inside a UTF-8 sequence. */
export function formatReport(header: string, missing: SourceFile["strings"], limit = Infinity): string {
	const byFile = new Map<string, string[]>();
	for (const entry of missing) {
		const file = entry.files[0]!;
		let strings = byFile.get(file);
		if (!strings) byFile.set(file, strings = []);
		strings.push(entry.en);
	}
	const more = "\n나머지 미번역 문구는 `bun scripts/catalog.ts coverage --report coverage.md`로 확인하십시오.\n";
	const close = "\n</details>\n";
	const lines = [`${header}\n`];
	let left = limit - Buffer.byteLength(lines[0]!) - Buffer.byteLength(more);
	for (const file of [...byFile.keys()].sort()) {
		const strings = byFile.get(file)!;
		const open = `\n<details><summary>${html(file)} (${strings.length})</summary>\n\n`;
		left -= Buffer.byteLength(open) + Buffer.byteLength(close);
		let started = false;
		for (const text of strings) {
			const row = `- <code>${html(text).replaceAll("\n", "\\n")}</code>\n`;
			left -= Buffer.byteLength(row);
			if (left < 0) return lines.join("") + (started ? close : "") + more;
			if (!started) lines.push(open);
			started = true;
			lines.push(row);
		}
		lines.push(close);
	}
	return lines.join("");
}

function coverage(base?: string, report?: string, prReport?: string): void {
	const { source, counts } = loadCoverage();
	const before = base ? loadCoverage(base) : undefined;
	const delta = before && sourceDelta(before.source, source);
	const header = summary(counts, before?.counts, delta);
	console.log(header);
	if (report) fs.writeFileSync(report, formatReport(header, counts.missing));
	if (prReport) {
		const help = "번역은 `bun scripts/catalog.ts merge`로 합치십시오. 영어로 둘 화면 문구는 `keep`, 화면에 나오지 않는 문구는 `skip`으로 분류하십시오.";
		fs.writeFileSync(prReport, formatReport(`${header}\n\n${help}`, counts.missing, 60_000));
		if (delta && process.env.GITHUB_OUTPUT)
			fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${delta.added + delta.removed + delta.changed > 0}\n`);
	}
}

function slice(count: number, outDir: string): void {
	const missing = loadCoverage().counts.missing.sort((a, b) => (a.files[0]! < b.files[0]! ? -1 : a.files[0]! > b.files[0]! ? 1 : 0));
	fs.mkdirSync(outDir, { recursive: true });
	const size = Math.ceil(missing.length / count);
	for (let i = 0; i < count; i++) {
		const part = missing.slice(i * size, (i + 1) * size);
		if (part.length === 0) break;
		writeJson(path.join(outDir, `slice-${String(i + 1).padStart(2, "0")}.json`), part);
		console.log(`slice-${String(i + 1).padStart(2, "0")}: ${part.length}개 (${part[0]!.files[0]} … ${part.at(-1)!.files[0]})`);
	}
}

function nextRevision(current: number): number {
	const now = new Date();
	const day = Number(`${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}00`);
	return Math.max(current + 1, day);
}

function merge(files: string[]): void {
	const catalog = readJson<OmpCatalog>(OMP_CATALOG);
	const reviewed = readReviews();
	const skip = new Set(reviewed.strings);
	const keep = new Set(reviewed.keep);
	let added = 0;
	for (const file of files) {
		const batch = readBatch(file);
		for (const en of batch.skip ?? []) {
			keep.delete(en);
			skip.add(en);
		}
		for (const en of batch.keep ?? []) {
			skip.delete(en);
			keep.add(en);
		}
		const entries = batch.entries;
		for (const en in entries) {
			const target = /\{\d+\}/.test(en) ? catalog.templates : catalog.strings;
			if (target[en] === undefined) added++;
			target[en] = entries[en]!;
		}
	}
	catalog.revision = nextRevision(catalog.revision ?? 0);
	writeOmpCatalog(catalog);
	const translated = new Set([...Object.keys(catalog.strings), ...Object.keys(catalog.templates)].map(normalize));
	for (const list of [skip, keep]) for (const en of list) if (translated.has(normalize(en))) list.delete(en);
	writeJson(SKIP, { version: 1, strings: [...skip].sort(), keep: [...keep].sort() });
	console.log(`${added}개 추가, 원문 유지 ${keep.size}개, 제외 ${skip.size}개, revision ${catalog.revision}`);
}

function bump(): void {
	const omp = readJson<OmpCatalog>(OMP_CATALOG);
	omp.revision = nextRevision(omp.revision ?? 0);
	writeOmpCatalog(omp);
	console.log(`omp revision ${omp.revision}`);
}

if (import.meta.main) {
	const [command, ...rest] = process.argv.slice(2);
	const option = (name: string): string | undefined => {
		const index = rest.indexOf(name);
		if (index === -1) return undefined;
		const value = rest[index + 1];
		rest.splice(index, 2);
		return value;
	};
	switch (command) {
		case "check": {
			const base = option("--base");
			process.exit(check(rest, base));
		}
		case "coverage":
			coverage(option("--base"), option("--report"), option("--pr-report"));
			break;
		case "slice":
			slice(Number(option("--count") ?? "8"), option("--out") ?? path.join(ROOT, "work"));
			break;
		case "merge":
			merge(rest);
			break;
		case "bump":
			bump();
			break;
		default:
			console.log(fs.readFileSync(import.meta.path, "utf8").split("\n").slice(1, 10).join("\n"));
			process.exit(command ? 1 : 0);
	}
}
