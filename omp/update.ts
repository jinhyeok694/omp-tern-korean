/** Daily catalog refresh. The bundled catalog and the newest valid download are both revision floors. */
import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { CatalogFile } from "./catalog.ts";

export const DEFAULT_CATALOG_URL = "https://raw.githubusercontent.com/jinhyeok694/omp-tern-korean/main/catalog/ko.json";
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;

interface Meta {
	source: string;
	digest: string | null;
	previous?: string;
	revision: number;
	etag?: string;
	checkedAt: number;
}

export interface UpdateOptions {
	url: string;
	cacheDir: string;
	/** Revision in use now; a download replaces it only when newer. */
	currentRevision: number;
	intervalMs?: number;
	now?: number;
	fetch?: typeof fetch;
}

export type UpdateResult =
	| { status: "recent" }
	| { status: "not-modified" }
	| { status: "older"; revision: number }
	| { status: "updated"; catalog: CatalogFile }
	| { status: "failed"; error: string };

const catalogFile = (cacheDir: string): string => path.join(cacheDir, "ko.json");
const metaFile = (cacheDir: string): string => path.join(cacheDir, "meta.json");
const digest = (text: string): string => createHash("sha256").update(text).digest("hex");
const entityTag = (value: string | null): string | undefined => value && /^(?:W\/)?"[!#-~\x80-\xff]*"$/.test(value) ? value : undefined;

/** Unlike the bundled catalog, a download must not silently drop malformed entries and pin a bad revision. */
function parseDownload(text: string): CatalogFile {
	const catalog: CatalogFile = JSON.parse(text);
	if (catalog?.version !== 1 || !Number.isSafeInteger(catalog.revision) || catalog.revision < 1) throw new Error("invalid catalog revision");
	for (const key of ["strings", "templates", "values"] as const) {
		const entries = catalog[key];
		if (key !== "strings" && entries === undefined) continue;
		if (!entries || typeof entries !== "object" || Array.isArray(entries)) throw new Error(`invalid catalog ${key}`);
		let empty = true;
		for (const name in entries) {
			if (!name || !entries[name] || typeof entries[name] !== "string") throw new Error(`invalid catalog ${key}`);
			empty = false;
		}
		if (key === "strings" && empty) throw new Error("empty catalog");
	}
	return catalog;
}

function readText(file: string): string | undefined {
	try {
		return fs.readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		return undefined;
	}
}

/** Old or damaged metadata cannot suppress a check or supply an unrelated validator. */
type StoredMeta = Meta & { checksum: string };

function readMeta(cacheDir: string): StoredMeta | undefined {
	try {
		const text = readText(metaFile(cacheDir));
		if (!text) return undefined;
		const record = JSON.parse(text);
		const { checksum, ...meta } = record;
		return digest(JSON.stringify(meta)) === checksum ? record : undefined;
	} catch {
		return undefined;
	}
}

interface Cache {
	catalog?: CatalogFile;
	digest?: string;
	meta?: StoredMeta;
	damaged?: boolean;
}

function readCache(cacheDir: string, needCatalog = true): Cache {
	const text = readText(catalogFile(cacheDir));
	const meta = readMeta(cacheDir);
	// A check against the bundled version alone can be recent, but never has an ETag.
	if (text === undefined) return meta?.digest === null ? { meta } : { damaged: !!meta };
	const hash = digest(text);
	// The previous file is still valid between the two atomic renames, even after an interrupted write.
	if (meta && hash !== meta.digest && hash !== meta.previous) return { damaged: true };
	// Startup already loaded the catalog. A matching checksum suffices for the daily request decision.
	if (!needCatalog && meta?.digest === hash) return { digest: hash, meta };
	try {
		return { catalog: parseDownload(text), digest: hash, meta: meta?.digest === hash ? meta : undefined };
	} catch {
		return { damaged: true };
	}
}

/** The downloaded catalog, or undefined when there is none or it is unreadable. */
export function readCachedCatalog(cacheDir: string): CatalogFile | undefined {
	try {
		return readCache(cacheDir).catalog;
	} catch {
		return undefined;
	}
}

function writeAtomic(file: string, text: string): void {
	const temporary = `${file}.${randomUUID()}.tmp`;
	const fd = fs.openSync(temporary, "wx");
	try {
		try {
			fs.writeFileSync(fd, text);
		} finally {
			fs.closeSync(fd);
		}
		fs.renameSync(temporary, file);
	} catch (error) {
		fs.rmSync(temporary, { force: true });
		throw error;
	}
}

/** Bun's SQLite VFS gives us an OS-backed cross-process lock, released even if omp is killed.
 * The lock file stores no data. Hold it only across the synchronous disk compare-and-publish. */
function publish(cacheDir: string, commit: () => UpdateResult | undefined): UpdateResult | undefined {
	fs.mkdirSync(cacheDir, { recursive: true });
	const lock = new Database(path.join(cacheDir, "update.sqlite"));
	try {
		lock.run("PRAGMA busy_timeout = 2000");
		lock.run("BEGIN IMMEDIATE");
		return commit();
	} finally {
		lock.close();
	}
}

export async function checkForUpdate(options: UpdateOptions): Promise<UpdateResult> {
	const { cacheDir, currentRevision, url } = options;
	const now = options.now ?? Date.now();
	const source = digest(url);
	try {
		const before = readCache(cacheDir, false);
		const meta = before.meta?.source === source ? before.meta : undefined;
		if (meta && (before.digest || meta.revision === currentRevision)) {
			const elapsed = now - meta.checkedAt;
			if (elapsed >= 0 && elapsed < (options.intervalMs ?? CHECK_INTERVAL_MS)) return { status: "recent" };
		}
		let validator = before.digest && meta?.etag;
		for (;;) {
			const response = await (options.fetch ?? fetch)(url, {
				headers: validator ? { "If-None-Match": validator } : {},
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
			let download: { catalog: CatalogFile; text: string; digest: string; etag?: string } | undefined;
			if (response.status === 200) {
				const text = await response.text();
				download = { catalog: parseDownload(text), text, digest: digest(text), etag: entityTag(response.headers.get("etag")) };
			} else if (response.status !== 304 || !validator) {
				return { status: "failed", error: `HTTP ${response.status}` };
			}
			const result = publish(cacheDir, () => {
				const latest = readCache(cacheDir);
				if (!download && latest.digest !== before.digest) {
					if (latest.catalog && latest.catalog.revision > currentRevision) return { status: "updated", catalog: latest.catalog };
					return undefined;
				}
				const priorRevision = before.digest ? before.meta?.revision ?? before.catalog?.revision ?? 0 : 0;
				const floor = Math.max(currentRevision, priorRevision, latest.catalog?.revision ?? 0);
				const newer = download && download.catalog.revision > floor;
				const repair = latest.damaged && download?.catalog.revision === floor;
				const replacement = newer || repair ? download : undefined;
				// A late response cannot change the validator or check time of a different snapshot.
				if (replacement || (latest.digest === before.digest && latest.meta?.checksum === before.meta?.checksum)) {
					const hash = replacement?.digest ?? latest.digest ?? null;
					const next: Meta = {
						source,
						digest: hash,
						previous: replacement ? latest.digest : undefined,
						revision: replacement?.catalog.revision ?? latest.catalog?.revision ?? currentRevision,
						etag: download && download.digest === hash ? download.etag : validator,
						checkedAt: now,
					};
					// If either write fails, the previous catalog stays usable without the new validator.
					writeAtomic(metaFile(cacheDir), JSON.stringify({ ...next, checksum: digest(JSON.stringify(next)) }));
					if (replacement) writeAtomic(catalogFile(cacheDir), replacement.text);
				}
				if (!download) return { status: "not-modified" };
				return newer ? { status: "updated", catalog: download.catalog } : { status: "older", revision: download.catalog.revision };
			});
			if (result) return result;
			// The local copy disappeared while a conditional request was in flight. Fetch the bytes once.
			validator = undefined;
		}
	} catch (err) {
		return { status: "failed", error: err instanceof Error ? err.message : String(err) };
	}
}
