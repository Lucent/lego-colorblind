import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";

/* The real server with fresh cached color and set lists, and a stand-in
   for Rebrickable that echoes the address it was asked for. */
const PORT = 18081, base = `http://localhost:${PORT}`;
const FAKE = `globalThis.fetch = async (url, { headers } = {}) => {
	const u = new URL(url);
	if (headers?.Authorization !== "key k") return new Response("", { status: 401 });
	if (!u.pathname.endsWith("/parts/")) return Response.json({ set_num: u.pathname });
	const page = Number(u.searchParams.get("page") ?? 1);
	return Response.json({ next: page < 3 ? u.origin + u.pathname + "?page=" + (page + 1) : null,
		results: [{ element_id: String(page), quantity: 1, is_spare: false, part: { part_num: "3001", name: "Brick" }, color: { id: page } }] });
};`;
let app, cache;

before(async () => {
	cache = await mkdtemp(path.join(tmpdir(), "lego-"));
	await writeFile(path.join(cache, "colors.json"), "{}");
	await writeFile(path.join(cache, "sets.json"), "[]");
	app = spawn(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(FAKE), "server/server.mjs"],
		{ env: { PORT, CACHE_DIR: cache, REBRICKABLE_API_KEY: "k" } });
	await once(app.stdout, "data");
});
after(async () => { app.kill(); await rm(cache, { recursive: true }); });

test("a set is fetched from its own address, all pages of parts included", async () => {
	assert.equal((await (await fetch(base + "/api/set/10497-1")).json()).set_num, "/api/v3/lego/sets/10497-1/");
	const { results } = await (await fetch(base + "/api/set/10497-1/parts")).json();
	assert.deepEqual(results.map(r => r.color.id), [1, 2, 3]);
});

test("a set number can't lead to another Rebrickable address", async () => {
	for (const set of ["%2e%2e", "...", ".x", "a%2Fb"])
		assert.equal((await fetch(`${base}/api/set/${set}`)).status, 404, set);
	const raw = await new Promise((ok, no) => import("node:http").then(h => h.get({ port: PORT, path: "/api/set/../parts" }, r => { r.resume(); ok(r.statusCode); }).on("error", no)));
	assert.equal(raw, 404);
});

test("static files stay inside public", async () => {
	assert.equal((await fetch(base + "/")).status, 200);
	assert.equal((await fetch(base + "/..%2fserver/server.mjs")).status, 404);
});
