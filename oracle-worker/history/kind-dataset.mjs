#!/usr/bin/env node
/**
 * Facility / aerial / pressure alert dataset (#135): compact per-alert timelines from the
 * alert archive, so the non-territory models can be measured offline. Aggregates only
 * (owners, crowd totals, results): no player ids or names.
 *
 * Per alert: key, world, zone, event_id, kind, sub, start_ts, end_ts, dur, winner, final,
 *   own:  facility alerts: the 3 targets' owners per whole minute ("V"|"N"|"T"|"-"), e.g. "VN-"
 *   terr: territory share [VS, NC, TR] (owned facilities, %) every 5 min from minute 0
 *   pop:  zone population [VS, NC, TR, NSO] per whole minute (fights rows, paid plan) or null
 *   caps: captures per faction during the alert [VS, NC, TR]
 *
 *   ORACLE_API=https://ps2-oracle.dayset.workers.dev node oracle-worker/history/kind-dataset.mjs --out oracle/backend/kind_dataset.json
 */
import { writeFileSync } from "node:fs";
import { OTHER_ALERTS } from "../src/engine.js";
import { targetsFor } from "../src/facility.js";

const API = process.env.ORACLE_API || "https://ps2-oracle.dayset.workers.dev";
const OUT = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "oracle/backend/kind_dataset.json";
const L = { VS: "V", NC: "N", TR: "T" };
const FN = { 1: "VS", 2: "NC", 3: "TR" };

const get = async (path) => {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(API + path).catch(() => null);
    if (r && r.ok) return r.json();
    await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error(`fetch failed ${path}`);
};

/** Owners per whole minute 0..last from delta frames: [{fid: owner}] cumulative. */
export function ownersByMinute(frames, last) {
  const out = [], own = {};
  let i = 0;
  for (let m = 0; m <= last; m++) {
    while (i < frames.length && frames[i].t <= m) { Object.assign(own, frames[i].set); i++; }
    out.push({ ...own });
  }
  return out;
}

export function compact(b) {
  const o = OTHER_ALERTS[b.event_id];
  const end = b.end_ts || b.start_ts + b.dur * 60;
  const last = Math.max(0, Math.floor((end - b.start_ts) / 60));
  const mins = ownersByMinute(b.frames || [], last);
  const targets = o.type === "facility" ? targetsFor(b.zone, o.sub) : null;
  const terr = [];
  for (let m = 0; m <= last; m += 5) {
    const c = { VS: 0, NC: 0, TR: 0 }; let n = 0;
    for (const v of Object.values(mins[m] || {})) { n++; if (c[v] != null) c[v]++; }
    terr.push(n ? ["VS", "NC", "TR"].map((f) => Math.round((c[f] / n) * 1000) / 10) : null);
  }
  let pop = null;
  if (Array.isArray(b.fights) && b.fights.length) {
    pop = Array(last + 1).fill(null);
    for (const f of b.fights) { const m = Math.round(f.t); if (m >= 0 && m <= last && f.pop) pop[m] = f.pop; }
  }
  const caps = [0, 0, 0];
  for (const [ts, , , nw] of b.flips || []) if (ts >= b.start_ts && ts <= end) { const k = ["VS", "NC", "TR"].indexOf(FN[nw] || nw); if (k >= 0) caps[k]++; }
  return {
    key: b.key, world: b.world, zone: b.zone, event_id: b.event_id, kind: o.type, sub: o.sub || null,
    start_ts: b.start_ts, end_ts: b.end_ts, dur: b.dur, winner: b.winner, final: b.final, status: b.status,
    own: targets ? mins.map((m) => targets.map(([fid]) => L[m[String(fid)]] || "-").join("")) : null,
    terr, pop, caps,
  };
}

async function main() {
  const keys = [];
  let before = 4e9;
  for (;;) {
    const page = await get(`/archive/list?limit=500&source=worker&before=${before}`);
    const rows = page.alerts || [];
    if (!rows.length) break;
    for (const r of rows) if (OTHER_ALERTS[r.event_id]) keys.push(r.key);
    before = rows[rows.length - 1].start_ts;
    if (rows.length < 500) break;
  }
  const out = [];
  let fail = 0;
  for (let i = 0; i < keys.length; i += 8) {
    const got = await Promise.all(keys.slice(i, i + 8).map((k) => get(`/archive?key=${encodeURIComponent(k)}`).catch(() => null)));
    for (const b of got) { if (!b) { fail++; continue; } try { out.push(compact(b)); } catch { fail++; } }
  }
  out.sort((a, b) => a.start_ts - b.start_ts);
  const by = {};
  for (const a of out) by[a.kind] = (by[a.kind] || 0) + 1;
  writeFileSync(OUT, JSON.stringify({ generated: new Date().toISOString(), counts: by, failed: fail, alerts: out }));
  console.log(`::notice::kind dataset: ${JSON.stringify(by)}, failed ${fail}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.log(`::error::${e.message}`); process.exit(1); });
