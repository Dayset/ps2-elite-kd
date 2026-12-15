#!/usr/bin/env node
/**
 * Mirror the repo's data/ and data-ps/ to Cloudflare R2 through the cache Worker (worker/src/data-store.js).
 * Compares git blob ids of HEAD with the last synced manifest (R2 data/_r2/manifest.json), so it needs no git
 * history: uploads new or changed files, deletes files gone from the repo (removed players, #61), then saves
 * the manifest. Resumable: the manifest is saved every 2,000 files and when the time budget runs out.
 *   node scripts/r2-sync.mjs            sync
 *   node scripts/r2-sync.mjs --verify 300   compare 300 random files on R2 with the checkout
 * Env: CENSUS_PROXY_KEY (write key), R2_BASE (default the cache Worker), SYNC_BUDGET_MIN (default 50).
 */
import { execFileSync } from "node:child_process";
import { readFileSync, appendFileSync } from "node:fs";

const BASE = (process.env.R2_BASE || "https://ps2-elite-kd-cache.dayset.workers.dev").replace(/\/$/, "");
const KEY = process.env.CENSUS_PROXY_KEY || "";
const MANIFEST = "data/_r2/manifest.json";
const deadline = Date.now() + (+process.env.SYNC_BUDGET_MIN || 50) * 60e3;
const summary = (s) => { console.log(s); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, s + "\n"); };

function tree() {
  const out = execFileSync("git", ["ls-tree", "-r", "-z", "HEAD", "--", "data", "data-ps"], { maxBuffer: 1 << 28 }).toString();
  const t = new Map();
  for (const line of out.split("\0")) {
    const m = /^100\d{3} blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m && m[2] !== MANIFEST && /^[A-Za-z0-9._\-\/]+$/.test(m[2])) t.set(m[2], m[1]);
  }
  return t;
}

async function req(method, path, body) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(`${BASE}/${path}`, { method, body, headers: KEY ? { "X-Proxy-Key": KEY } : {}, signal: AbortSignal.timeout(60e3) });
      if (r.ok || r.status === 404 || i >= 4 || r.status === 401) return r;
    } catch (e) { if (i >= 4) throw e; }
    await new Promise((s) => setTimeout(s, i * 2000));
  }
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length && Date.now() < deadline) await fn(items[i++]); }));
}

async function sync() {
  if (!KEY) throw new Error("CENSUS_PROXY_KEY is not set");
  const t = tree();
  const r = await req("GET", MANIFEST);
  // Only the R2 route answers with CORS *: before the Worker is deployed with it, write nothing.
  if (r.headers.get("Access-Control-Allow-Origin") !== "*" || r.status >= 500) {
    summary(`⏸️ R2 sync skipped: the cache Worker has no R2 data route yet (GET ${MANIFEST} → ${r.status}). Run "Deploy cache Worker" with deploy ticked first.`);
    return;
  }
  const done = r.ok ? new Map(Object.entries((await r.json()).files || {})) : new Map();
  const put = [...t].filter(([p, sha]) => done.get(p) !== sha).map(([p]) => p);
  const del = [...done.keys()].filter((p) => !t.has(p));
  console.log(`R2 sync: ${t.size} files in the repo, ${put.length} to upload, ${del.length} to delete`);
  let ok = 0, failed = 0, since = 0;
  const save = () => req("PUT", MANIFEST, JSON.stringify({ at: new Date().toISOString(), commit: process.env.GITHUB_SHA || null, files: Object.fromEntries(done) }));
  const step = async (fn) => { await fn(); if (++since >= 2000) { since = 0; await save(); } };
  await pool(del, 16, (p) => step(async () => { const x = await req("DELETE", p); if (x.ok) { done.delete(p); ok++; } else failed++; }));
  await pool(put, 16, (p) => step(async () => {
    const x = await req("PUT", p, readFileSync(p));
    if (x.ok) { done.set(p, t.get(p)); ok++; } else { failed++; if (x.status === 401) throw new Error("R2 write refused (401): CENSUS_PROXY_KEY does not match the Worker"); }
  }));
  const s = await save();
  if (!s.ok) throw new Error(`manifest save failed: ${s.status}`);
  const left = put.length + del.length - ok - failed;
  summary(`📦 R2 sync: ${ok} written/deleted, ${failed} failed, ${left} left for the next run; ${done.size} of ${t.size} repo files on R2.`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `complete=${left === 0 && !failed}\n`);
  if (failed) process.exitCode = 1;
}

async function verify(n) {
  const files = [...tree().keys()];
  const pick = [...new Set(Array.from({ length: Math.min(n, files.length) }, () => files[Math.floor(Math.random() * files.length)]))];
  let same = 0;
  const bad = [];
  await pool(pick, 16, async (p) => {
    const r = await req("GET", p);
    const a = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    if (a && a.equals(readFileSync(p))) same++; else bad.push(`${p} (${r.status})`);
  });
  summary(`🔎 R2 check: ${same} of ${pick.length} random files match the repo byte for byte.${bad.length ? " Different or missing: " + bad.slice(0, 20).join(", ") : ""}`);
  if (bad.length) process.exitCode = 1;
}

const i = process.argv.indexOf("--verify");
await (i > 0 ? verify(+process.argv[i + 1] || 200) : sync());
