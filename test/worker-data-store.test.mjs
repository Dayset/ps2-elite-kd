// Player data on R2 (worker/src/data-store.js): public reads, key-only writes, safe paths.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/worker.js";
import { bindData, siteFetch } from "../worker/src/data-store.js";

function fakeR2() {
  const m = new Map();
  let n = 0;
  const wrap = (k, v, body) => ({
    httpEtag: `"${v.etag}"`, etag: v.etag,
    writeHttpMetadata(h) { if (v.type) h.set("Content-Type", v.type); },
    ...(body ? { body: v.text } : {}),
  });
  return {
    m,
    async get(k, o = {}) {
      const v = m.get(k);
      if (!v) return null;
      const inm = o.onlyIf && o.onlyIf.get && o.onlyIf.get("If-None-Match");
      return wrap(k, v, !(inm && inm === `"${v.etag}"`));
    },
    async put(k, body, o = {}) {
      const text = typeof body === "string" ? body : await new Response(body).text();
      const h = o.onlyIf && o.onlyIf.get ? o.onlyIf : null, cur = m.get(k);
      if (h && h.get("If-Match") && (!cur || h.get("If-Match") !== `"${cur.etag}"`)) return null;
      if (h && h.get("If-None-Match") === "*" && cur) return null;
      const v = { text, etag: `e${++n}`, type: o.httpMetadata && o.httpMetadata.contentType };
      m.set(k, v);
      return wrap(k, v, false);
    },
    async delete(k) { m.delete(k); },
  };
}

const env = () => ({ DATA: fakeR2(), CENSUS_PROXY_KEY: "k" });
const call = (e, path, init = {}) => worker.fetch(new Request("https://w.test" + path, init), e, { waitUntil() {} });

test("PUT needs the key; GET is public with CORS and revalidates", async () => {
  const e = env();
  assert.equal((await call(e, "/data/players/abc.json", { method: "PUT", body: "{}" })).status, 401);
  assert.equal((await call(e, "/data/players/abc.json", { method: "PUT", body: '{"a":1}', headers: { "X-Proxy-Key": "k" } })).status, 200);
  const r = await call(e, "/data/players/abc.json", { headers: { Origin: "https://elsewhere.example" } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(r.headers.get("Content-Type"), /json/);
  assert.equal(await r.text(), '{"a":1}');
  const r2 = await call(e, "/data/players/abc.json", { headers: { "If-None-Match": r.headers.get("ETag") } });
  assert.equal(r2.status, 304);
});

test("missing file is 404, DELETE needs the key, PS paths work", async () => {
  const e = env();
  assert.equal((await call(e, "/data-ps/players/us-1.json")).status, 404);
  await call(e, "/data-ps/players/us-1.json", { method: "PUT", body: "{}", headers: { "X-Proxy-Key": "k" } });
  assert.equal((await call(e, "/data-ps/players/us-1.json", { method: "DELETE" })).status, 401);
  assert.equal((await call(e, "/data-ps/players/us-1.json", { method: "DELETE", headers: { "X-Proxy-Key": "k" } })).status, 204);
  assert.equal(e.DATA.m.size, 0);
});

test("paths outside data/ and data-ps/ never reach R2", async () => {
  const e = env();
  for (const p of ["/data/../plan.json", "/datax/a.json", "/data//a.json", "/data/"]) {
    const r = await call(e, p, { method: "PUT", body: "x", headers: { "X-Proxy-Key": "k" } });
    assert.notEqual(r.status, 200, p);
  }
  assert.equal(e.DATA.m.size, 0);
});

test("conditional PUT (sync manifest) and module type", async () => {
  const e = env(), k = { "X-Proxy-Key": "k" };
  const a = await call(e, "/data/_r2/manifest.json", { method: "PUT", body: "{}", headers: { ...k, "If-None-Match": "*" } });
  assert.equal(a.status, 200);
  assert.equal((await call(e, "/data/_r2/manifest.json", { method: "PUT", body: "{}", headers: { ...k, "If-None-Match": "*" } })).status, 412);
  const tag = a.headers.get("ETag");
  assert.equal((await call(e, "/data/_r2/manifest.json", { method: "PUT", body: '{"a":1}', headers: { ...k, "If-Match": tag } })).status, 200);
  assert.equal((await call(e, "/data/_r2/manifest.json", { method: "PUT", body: '{"a":2}', headers: { ...k, "If-Match": tag } })).status, 412);
  await call(e, "/data/ghost-model.mjs", { method: "PUT", body: "export const a = 1;", headers: k });
  assert.match((await call(e, "/data/ghost-model.mjs")).headers.get("Content-Type"), /text\/javascript/);
});

test("the Worker's own site reads come from R2, Pages as fallback", async () => {
  const e = env();
  await e.DATA.put("data-ps/schedule.json", '{"nextDueAt":null}', {});
  bindData(e);
  const seen = [];
  const fb = async (u) => { seen.push(u); return new Response("{}", { status: 200 }); };
  const r = await siteFetch("https://dayset.github.io/ps2-elite-kd/data-ps/schedule.json?t=1", {}, fb);
  assert.deepEqual(await r.json(), { nextDueAt: null });
  await siteFetch("https://dayset.github.io/ps2-elite-kd/data/missing.json", {}, fb);
  await siteFetch("https://example.com/data/x.json", {}, fb);
  assert.deepEqual(seen, ["https://dayset.github.io/ps2-elite-kd/data/missing.json", "https://example.com/data/x.json"]);
});

test("bot guard: outside reads need the site's Origin, no crawler UA, and stay under the per-IP limit", async () => {
  let n = 0;
  const e = { ...env(), DATA_LIMIT: { limit: async () => ({ success: ++n <= 2 }) } };
  await call(e, "/data/names.json", { method: "PUT", body: "{}", headers: { "X-Proxy-Key": "k" } });
  const ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/140";
  const ext = (h) => call(e, "/data/names.json", { headers: { "CF-Connecting-IP": "203.0.113.9", "User-Agent": ua, ...h } });
  assert.equal((await ext({})).status, 403);
  assert.equal((await ext({ Origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await ext({ Origin: "https://dayset.github.io", "User-Agent": "Mozilla/5.0 (compatible; GPTBot/1.2)" })).status, 403);
  assert.equal(n, 0); // refused before the limiter and R2
  assert.equal((await ext({ Origin: "https://dayset.github.io" })).status, 200);
  assert.equal((await ext({ Origin: "https://dayset.github.io" })).status, 200);
  const r = await ext({ Origin: "https://dayset.github.io" });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("Retry-After"), "60");
  assert.equal((await ext({ "X-Proxy-Key": "k", "User-Agent": "node" })).status, 200); // jobs
  assert.equal((await call(e, "/data/names.json")).status, 200); // oracle service binding (no CF-Connecting-IP)
  const robots = await call(e, "/robots.txt");
  assert.match(await robots.text(), /Disallow: \//);
});
