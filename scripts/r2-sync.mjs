#!/usr/bin/env node
/**
 * The player database (data/, data-ps/) lives on Cloudflare R2 behind the cache Worker
 * (worker/src/data-store.js); this moves it between R2 and a job's working tree.
 * data/_r2/manifest.json on R2 maps every path to its git blob id, so only changed files move.
 *   node scripts/r2-sync.mjs --pull [paths…]   make the working tree match R2 under paths (default data data-ps)
 *                                               and remember that state in .git/r2-base.json
 *   node scripts/r2-sync.mjs --push <prefix>    upload what the job changed under prefix since --pull and delete
 *                                               what it removed; files other jobs changed meanwhile are kept
 *   node scripts/r2-sync.mjs --put <files…>     upload these files as they are (edits committed to git by hand)
 * Env: CENSUS_PROXY_KEY (write key; reads are public), R2_BASE (default the cache Worker).
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const BASE = (process.env.R2_BASE || "https://ps2-elite-kd-cache.dayset.workers.dev").replace(/\/$/, "");
const KEY = process.env.CENSUS_PROXY_KEY || "";
const MANIFEST = "data/_r2/manifest.json";
const STATE = ".git/r2-base.json";
const SAFE = /^data(-ps)?\/[A-Za-z0-9._\-\/]+$/;
const log = (s) => { console.log(s); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, s + "\n"); };
const sha = (buf) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
const under = (p, prefixes) => prefixes.some((x) => p === x || p.startsWith(x.replace(/\/?$/, "/")));

async function req(method, path, body, headers = {}) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(`${BASE}/${path}`, { method, body, headers: { ...(KEY ? { "X-Proxy-Key": KEY } : {}), ...headers }, signal: AbortSignal.timeout(60e3) });
      if (r.status < 500 || i >= 4) return r;
    } catch (e) { if (i >= 4) throw e; }
    await new Promise((s) => setTimeout(s, i * 2000));
  }
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function manifest(maybeMissing = false) {
  const r = await req("GET", MANIFEST);
  if (maybeMissing && r.status === 404 && r.headers.get("Access-Control-Allow-Origin") === "*") return { etag: null, files: {} };
  if (!r.ok || r.headers.get("Access-Control-Allow-Origin") !== "*") throw new Error(`R2 manifest unreadable (${r.status})`);
  // Cloudflare marks the ETag weak (W/) when it compresses the reply; If-Match needs the strong one.
  return { etag: (r.headers.get("ETag") || "").replace(/^W\//, "") || null, files: (await r.json()).files || {} };
}

/** Files under prefixes in the working tree → blob id. */
function local(prefixes) {
  const t = new Map();
  const walk = (p) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) walk(join(p, f)); return; }
    if (SAFE.test(p) && p !== MANIFEST) t.set(p, sha(readFileSync(p)));
  };
  for (const p of prefixes) walk(p.replace(/\/$/, ""));
  return t;
}

async function pull(scope) {
  const remote = Object.entries((await manifest()).files).filter(([p]) => under(p, scope));
  const have = local(scope);
  const want = new Set(remote.map(([p]) => p));
  const get = remote.filter(([p, s]) => have.get(p) !== s).map(([p]) => p);
  const gone = [...have.keys()].filter((p) => !want.has(p));
  for (const p of gone) { rmSync(p); have.delete(p); }
  let failed = 0;
  await pool(get, 32, async (p) => {
    const r = await req("GET", p);
    if (!r.ok) { failed++; console.log(`::warning::${p}: ${r.status}`); return; }
    const buf = Buffer.from(await r.arrayBuffer());
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, buf);
    have.set(p, sha(buf)); // the bytes we got, even if a job changed the file after the manifest was read
  });
  writeFileSync(STATE, JSON.stringify({ scope, files: Object.fromEntries(have) }));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `downloaded=${get.length}\n`);
  log(`📥 R2 pull (${scope.join(", ")}): ${get.length} downloaded, ${gone.length} removed, ${have.size} files.`);
  if (failed) throw new Error(`${failed} downloads failed`);
}

/** Upload / delete, then record them in the manifest without losing other jobs' entries (If-Match). */
async function write(put, del, label) {
  if (!KEY) throw new Error("CENSUS_PROXY_KEY is not set");
  const done = new Map();
  await pool(put, 16, async ([p, s]) => {
    const r = await req("PUT", p, readFileSync(p));
    if (!r.ok) throw new Error(`upload ${p}: ${r.status}`);
    done.set(p, s);
  });
  await pool(del, 16, async (p) => {
    const r = await req("DELETE", p);
    if (!r.ok && r.status !== 404) throw new Error(`delete ${p}: ${r.status}`);
    done.set(p, null);
  });
  for (let i = 1; ; i++) {
    const m = await manifest(true);
    for (const [p, s] of done) { if (s) m.files[p] = s; else delete m.files[p]; }
    const r = await req("PUT", MANIFEST, JSON.stringify({ at: new Date().toISOString(), by: label, files: m.files }), m.etag ? { "If-Match": m.etag } : { "If-None-Match": "*" });
    if (r.ok) break;
    if (r.status !== 412 || i >= 10) throw new Error(`manifest update failed: ${r.status}`);
    await new Promise((s) => setTimeout(s, 500 + Math.random() * 2000));
  }
  log(`📤 R2 push (${label}): ${put.length} uploaded, ${del.length} deleted.`);
}

async function push(prefix) {
  if (!existsSync(STATE)) throw new Error("this job never pulled the data from R2 (scripts/r2-sync.mjs --pull); refusing to push");
  const base = JSON.parse(readFileSync(STATE, "utf8"));
  if (!under(prefix, base.scope)) throw new Error(`${prefix} is outside the pulled paths (${base.scope.join(", ")})`);
  const now = local([prefix]);
  const put = [...now].filter(([p, s]) => base.files[p] !== s);
  const del = Object.keys(base.files).filter((p) => under(p, [prefix]) && !now.has(p));
  if (!put.length && !del.length) return console.log(`No ${prefix} changes for R2.`);
  await write(put, del, `${process.env.GITHUB_WORKFLOW || "local"} #${process.env.GITHUB_RUN_ID || "-"}`);
  for (const [p, s] of put) base.files[p] = s;
  for (const p of del) delete base.files[p];
  writeFileSync(STATE, JSON.stringify(base));
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "--pull") await pull(args.length ? args : ["data", "data-ps"]);
else if (mode === "--push") await push(args[0] || "data/");
else if (mode === "--put") await write(args.filter((p) => SAFE.test(p) && existsSync(p)).map((p) => [p, sha(readFileSync(p))]), [], "edit in git");
else { console.error("usage: r2-sync.mjs --pull [paths…] | --push <prefix> | --put <files…>"); process.exit(2); }
