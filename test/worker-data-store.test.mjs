// Player data on R2 (worker/src/data-store.js): public reads, key-only writes, safe paths.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/worker.js";

function fakeR2() {
  const m = new Map();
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
      const v = { text, etag: `e${text.length}`, type: o.httpMetadata && o.httpMetadata.contentType };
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
