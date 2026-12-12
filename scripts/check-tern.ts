import { readFileSync } from "node:fs";
import { join } from "node:path";

function localeKeys(locale: unknown, keys: Set<string>, prefix = ""): void {
	if (!locale || typeof locale !== "object" || Array.isArray(locale)) throw new Error(`잘못된 번역 묶음: ${prefix}`);
	for (const [key, value] of Object.entries(locale)) {
		const name = prefix + key;
		if (typeof value !== "string") localeKeys(value, keys, `${name}.`);
		else {
			if (!value.trim()) throw new Error(`비어 있는 번역: ${name}`);
			keys.add(name);
		}
	}
}

export function checkLocales(english: unknown, korean: unknown, window: string): void {
	// English manifest copy lives in plugin.toml, rather than locales/en.json.
	const en = new Set(["manifest.name", "manifest.description"]);
	const ko = new Set<string>();
	localeKeys(english, en);
	localeKeys(korean, ko);
	for (const key of en) if (!ko.has(key)) throw new Error(`ko.json에 없는 키: ${key}`);
	for (const key of ko) if (!en.has(key)) throw new Error(`en.json에 없는 키: ${key}`);
	// The Luau commands use literal keys, including `if … then "font.on" else "font.off"`.
	for (const call of window.matchAll(/\bi18n\.t\s*\((?:[^()]|\([^()]*\))*\)/g)) {
		for (const [, key] of call[0].matchAll(/["']([^"']+)["']/g)) {
			if (!en.has(key!)) throw new Error(`window.luau에서 찾을 수 없는 키 참조: ${key}`);
		}
	}
}

if (import.meta.main) {
	const root = join(import.meta.dir, "..", "tern-plugin");
	const manifest = Bun.TOML.parse(readFileSync(join(root, "plugin.toml"), "utf8")) as Record<string, unknown>;
	if (manifest.default_locale !== "en" || !manifest.name || !manifest.description || typeof manifest.window !== "string")
		throw new Error("plugin.toml의 영어 기본 정보와 window를 확인하십시오");
	checkLocales(
		JSON.parse(readFileSync(join(root, "locales", "en.json"), "utf8")),
		JSON.parse(readFileSync(join(root, "locales", "ko.json"), "utf8")),
		readFileSync(join(root, manifest.window), "utf8"),
	);
	console.log("Tern: en / ko 번역 키 일치");
}
