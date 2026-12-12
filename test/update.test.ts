import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkForUpdate, readCachedCatalog } from "../omp/update.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-ko-update-"));
	dirs.push(dir);
	return dir;
};

const catalogBody = (revision: number) => JSON.stringify({ version: 1, revision, strings: { Close: "닫기" }, templates: {} });

/** A fetch double serving one body with an ETag and honouring If-None-Match; records request headers. */
function server(body: string, etag = '"v1"') {
	const seen: Record<string, string>[] = [];
	const fake = (async (_url: string, init?: RequestInit) => {
		const headers = (init?.headers ?? {}) as Record<string, string>;
		seen.push(headers);
		if (headers["If-None-Match"] === etag) return new Response(null, { status: 304 });
		return new Response(body, { status: 200, headers: { etag } });
	}) as unknown as typeof fetch;
	return { fetch: fake, seen };
}

describe("checkForUpdate", () => {
	test("downloads a newer catalog, caches it, then revalidates with the ETag after the interval", async () => {
		const cacheDir = tempDir();
		const remote = server(catalogBody(10));
		const first = await checkForUpdate({ url: "u", cacheDir, currentRevision: 5, now: 1000, fetch: remote.fetch });
		expect(first.status).toBe("updated");
		expect(readCachedCatalog(cacheDir)?.revision).toBe(10);
		expect(remote.seen[0]).toEqual({});

		const recent = await checkForUpdate({ url: "u", cacheDir, currentRevision: 10, now: 2000, fetch: remote.fetch });
		expect(recent.status).toBe("recent");
		expect(remote.seen.length).toBe(1);

		const day = 24 * 60 * 60 * 1000;
		const later = await checkForUpdate({ url: "u", cacheDir, currentRevision: 10, now: 1000 + day, fetch: remote.fetch });
		expect(later.status).toBe("not-modified");
		expect(remote.seen[1]).toEqual({ "If-None-Match": '"v1"' });
	});

	test("an older download cannot populate an empty cache, but the daily interval still applies", async () => {
		const cacheDir = tempDir();
		const remote = server(catalogBody(10));
		const options = { url: "u", cacheDir, currentRevision: 20, fetch: remote.fetch };
		expect(await checkForUpdate(options)).toEqual({ status: "older", revision: 10 });
		expect(readCachedCatalog(cacheDir)).toBeUndefined();
		expect((await checkForUpdate(options)).status).toBe("recent");
		await checkForUpdate({ ...options, intervalMs: 0 });
		expect(remote.seen[1]).toEqual({});
	});

	test("keeps the newest bytes and validator across a restart even with a stale or newer session", async () => {
		const cacheDir = tempDir();
		const options = { cacheDir, url: "u", intervalMs: 0, currentRevision: 1 };
		const latest = server(catalogBody(20), '"latest"');
		await checkForUpdate({ ...options, fetch: latest.fetch });
		for (const [currentRevision, revision] of [[1, 10], [30, 25], [20, 20]] as const) {
			const other = server(catalogBody(revision).replace("닫기", "다른 문구"), '"other"');
			const result = await checkForUpdate({ ...options, currentRevision, fetch: other.fetch });
			expect(result).toEqual({ status: "older", revision });
		}
		const child = Bun.spawnSync([process.execPath, "-e", `
			import { readCachedCatalog } from ${JSON.stringify(import.meta.resolve("../omp/update.ts"))};
			console.log(JSON.stringify(readCachedCatalog(${JSON.stringify(cacheDir)})));
		`]);
		expect(child.exitCode).toBe(0);
		expect(JSON.parse(child.stdout.toString())).toMatchObject({ revision: 20, strings: { Close: "닫기" } });
		expect((await checkForUpdate({ ...options, currentRevision: 20, fetch: latest.fetch })).status).toBe("not-modified");
		expect(latest.seen[1]).toEqual({ "If-None-Match": '"latest"' });
	});

	test("a new source gets neither the old URL's validator nor its check interval", async () => {
		const cacheDir = tempDir();
		const options = { cacheDir, currentRevision: 1 };
		await checkForUpdate({ ...options, url: "first", fetch: server(catalogBody(10)).fetch });
		const next = server(catalogBody(11));
		expect((await checkForUpdate({ ...options, url: "second", fetch: next.fetch })).status).toBe("updated");
		expect(next.seen[0]).toEqual({});
	});

	test("corrupt or modified bytes bypass both freshness and conditional requests", async () => {
		for (const damaged of ["partial", catalogBody(10).replace("닫기", "변경"), catalogBody(999)]) {
			const cacheDir = tempDir();
			const remote = server(catalogBody(10));
			const options = { cacheDir, url: "u", currentRevision: 1, fetch: remote.fetch };
			await checkForUpdate(options);
			fs.writeFileSync(path.join(cacheDir, "ko.json"), damaged);
			expect(readCachedCatalog(cacheDir)).toBeUndefined();
			expect((await checkForUpdate(options)).status).toBe("updated");
			expect(remote.seen[1]).toEqual({});
			expect(readCachedCatalog(cacheDir)?.strings.Close).toBe("닫기");
		}
	});

	test("damaged metadata never hides a valid catalog or blocks a fresh download", async () => {
		const cacheDir = tempDir();
		const file = path.join(cacheDir, "meta.json");
		const options = { cacheDir, url: "u", currentRevision: 1, now: 1000 };
		await checkForUpdate({ ...options, fetch: server(catalogBody(10)).fetch });
		const original = JSON.parse(fs.readFileSync(file, "utf8"));
		for (const damaged of ["partial", JSON.stringify({ ...original, etag: '"wrong"' }), JSON.stringify({ etag: "*", checkedAt: 5000 })]) {
			fs.writeFileSync(file, damaged);
			expect(readCachedCatalog(cacheDir)?.revision).toBe(10);
			const remote = server(catalogBody(10));
			expect((await checkForUpdate({ ...options, fetch: remote.fetch })).status).toBe("older");
			expect(remote.seen[0]).toEqual({});
		}
	});

	test("an automatic response finishing after a manual update cannot roll back content or metadata", async () => {
		for (const response of [new Response(catalogBody(11), { headers: { etag: '"old"' } }), new Response(null, { status: 304 })]) {
			const cacheDir = tempDir();
			const options = { cacheDir, url: "u", currentRevision: 10 };
			await checkForUpdate({ ...options, currentRevision: 1, now: 0, fetch: server(catalogBody(10)).fetch });
			const delayed = Promise.withResolvers<Response>();
			const automatic = checkForUpdate({ ...options, now: 100_000_000, fetch: (() => delayed.promise) as unknown as typeof fetch });
			const remote = server(catalogBody(12), '"new"');
			const manual = { ...options, intervalMs: 0, now: 100_000_001, fetch: remote.fetch };
			expect((await checkForUpdate(manual)).status).toBe("updated");
			delayed.resolve(response);
			const last = await automatic;
			if (last.status === "updated") expect(last.catalog.revision).toBe(12);
			expect(readCachedCatalog(cacheDir)?.revision).toBe(12);
			expect((await checkForUpdate({ ...manual, currentRevision: 12 })).status).toBe("not-modified");
			expect(remote.seen[1]).toEqual({ "If-None-Match": '"new"' });
		}
	});

	test("independent sessions finishing together publish the largest revision with its own ETag", async () => {
		const cacheDir = tempDir();
		const options = { url: "u", cacheDir, currentRevision: 1, intervalMs: 0 };
		const sessions = [20, 18, 19].map(revision => Bun.spawn([process.execPath, "-e", `
			import { checkForUpdate } from ${JSON.stringify(import.meta.resolve("../omp/update.ts"))};
			const result = await checkForUpdate({ ...${JSON.stringify(options)}, fetch: async () => {
				console.log("ready");
				await Bun.stdin.text();
				return new Response(${JSON.stringify(catalogBody(revision))}, { headers: { etag: '"v${revision}"' } });
			} });
			if (result.status === "failed") throw new Error(result.error);
		`], { stdin: "pipe", stdout: "pipe" }));
		try {
			await Promise.all(sessions.map(child => child.stdout.getReader().read()));
		} finally {
			for (const child of sessions) child.stdin.end();
		}
		expect(await Promise.all(sessions.map(child => child.exited))).toEqual([0, 0, 0]);
		expect(readCachedCatalog(cacheDir)?.revision).toBe(20);
		const remote = server(catalogBody(20), '"v20"');
		expect((await checkForUpdate({ ...options, currentRevision: 20, fetch: remote.fetch })).status).toBe("not-modified");
		expect(remote.seen[0]).toEqual({ "If-None-Match": '"v20"' });
	});

	test("a 304 whose body disappeared triggers one unconditional repair, even at the active revision", async () => {
		const cacheDir = tempDir();
		const remote = server(catalogBody(10));
		const options = { url: "u", cacheDir, currentRevision: 1, intervalMs: 0 };
		await checkForUpdate({ ...options, fetch: remote.fetch });
		const loseBody = (async (url: string, init: RequestInit) => {
			const response = await remote.fetch(url, init);
			if (response.status === 304) fs.rmSync(path.join(cacheDir, "ko.json"));
			return response;
		}) as unknown as typeof fetch;
		await checkForUpdate({ ...options, currentRevision: 10, fetch: loseBody });
		expect(remote.seen).toEqual([{}, { "If-None-Match": '"v1"' }, {}]);
		expect(readCachedCatalog(cacheDir)?.revision).toBe(10);
	});

	test("a failed metadata replacement leaves the previous download readable and no temporary files", async () => {
		const cacheDir = tempDir();
		const options = { cacheDir, url: "u", currentRevision: 1, intervalMs: 0 };
		await checkForUpdate({ ...options, fetch: server(catalogBody(10)).fetch });
		const file = path.join(cacheDir, "meta.json");
		fs.rmSync(file);
		fs.mkdirSync(file);
		expect((await checkForUpdate({ ...options, fetch: server(catalogBody(11)).fetch })).status).toBe("failed");
		expect(readCachedCatalog(cacheDir)?.revision).toBe(10);
		expect(fs.readdirSync(cacheDir).filter(name => name.endsWith(".tmp"))).toEqual([]);
		fs.rmdirSync(file);
		expect((await checkForUpdate({ ...options, fetch: server(catalogBody(11)).fetch })).status).toBe("updated");
	});

	test("an interruption between metadata and catalog publication keeps the previous body without using the new ETag", async () => {
		const cacheDir = tempDir();
		const options = { url: "u", cacheDir, currentRevision: 1 };
		await checkForUpdate({ ...options, fetch: server(catalogBody(10)).fetch });
		const remote = server(catalogBody(11), '"v2"');
		await checkForUpdate({ ...options, intervalMs: 0, fetch: remote.fetch });
		fs.writeFileSync(path.join(cacheDir, "ko.json"), catalogBody(10));
		expect(readCachedCatalog(cacheDir)?.revision).toBe(10);
		expect((await checkForUpdate({ ...options, fetch: remote.fetch })).status).toBe("updated");
		expect(remote.seen[1]).toEqual({});
		expect(readCachedCatalog(cacheDir)?.revision).toBe(11);
	});

	test("invalid revisions, malformed translations and an unsolicited 304 never replace or validate the cache", async () => {
		const cacheDir = tempDir();
		const options = { url: "u", cacheDir, currentRevision: 1, intervalMs: 0 };
		await checkForUpdate({ ...options, fetch: server(catalogBody(10), "*").fetch });
		for (const body of [catalogBody(10.5), catalogBody(1e20), catalogBody(11).replace('"닫기"', "42"), catalogBody(11).replace("{}", "[]")]) {
			const remote = server(body);
			expect((await checkForUpdate({ ...options, fetch: remote.fetch })).status).toBe("failed");
			expect(remote.seen[0]).toEqual({});
		}
		const noBody = (async () => new Response(null, { status: 304 })) as unknown as typeof fetch;
		expect((await checkForUpdate({ ...options, fetch: noBody })).status).toBe("failed");
		expect(readCachedCatalog(cacheDir)?.revision).toBe(10);
	});

	test("fails without touching the cache on errors and invalid bodies", async () => {
		const cacheDir = tempDir();
		const broken = await checkForUpdate({ url: "u", cacheDir, currentRevision: 0, fetch: server("not json").fetch });
		expect(broken.status).toBe("failed");
		const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
		expect((await checkForUpdate({ url: "u", cacheDir, currentRevision: 0, fetch: down })).status).toBe("failed");
		expect(readCachedCatalog(cacheDir)).toBeUndefined();
	});

	test("does not send If-None-Match when the cached catalog is gone", async () => {
		const cacheDir = tempDir();
		const remote = server(catalogBody(3));
		await checkForUpdate({ url: "u", cacheDir, currentRevision: 0, now: 0, fetch: remote.fetch });
		fs.rmSync(path.join(cacheDir, "ko.json"));
		const again = await checkForUpdate({ url: "u", cacheDir, currentRevision: 0, now: 1, fetch: remote.fetch });
		expect(remote.seen[1]).toEqual({});
		expect(again.status).toBe("updated");
	});
});
