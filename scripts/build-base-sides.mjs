#!/usr/bin/env node
/**
 * 🏰 Per-base attacker / defender averages (base-sides.mjs) → data/base-sides.json.
 *
 *   CENSUS_PROXY_KEY=… node scripts/build-base-sides.mjs [--file rows.json]
 *
 * Adds the base rosters stored since the last run (cache Worker rosters.js, GET /live/rosters,
 * proxy key; kept 30 days there) to the saved sums, with each player's ⚔️ iVi and 🪳 Zerg from
 * the site's own data/ranks-lite.json (names from data/cid-names.json). No other source.
 * Rows from the last 10 minutes wait for the next run (they may still be settling).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { traitPools, zergScore } from "../trait-scores.mjs";
import { addRosters, baseAvg } from "../base-sides.mjs";

const API = process.env.CACHE_URL || "https://ps2-elite-kd-cache.dayset.workers.dev";
const OUT = new URL("../data/base-sides.json", import.meta.url);
const LAG_S = 600;
const readJson = (u, d = null) => { try { return JSON.parse(readFileSync(u, "utf8")); } catch { return d; } };
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

/** cid → { ivi, zerg } from the site's files (null when the player isn't ranked). */
export function valueIndex(cidNames, lite) {
  const ci = (c) => lite.cols.indexOf(c);
  const col = (c) => (ci(c) >= 0 ? lite.rows.map((r) => r[ci(c)]) : []);
  const tp = traitPools({ ivi: col("ivi"), inflation: col("inflation"), apk: col("apk") });
  const at = (r, c) => (ci(c) >= 0 ? r[ci(c)] : null);
  const byName = new Map(lite.rows.map((r) => {
    const z = zergScore(tp, at(r, "inflation"), at(r, "apk"), at(r, "rvp"), at(r, "crp"));
    const ivi = +at(r, "ivi");
    return [String(at(r, "name")).toLowerCase(), { ivi: ivi > 0 ? ivi : null, zerg: z ? z.score : null }];
  }));
  return (cid) => { const v = cidNames[cid]; const n = Array.isArray(v) ? v[0] : v; return n ? byName.get(String(n).toLowerCase()) || null : null; };
}

async function rosters(since) {
  const f = arg("--file");
  if (f) return readJson(f, {}).rows || [];
  const out = [];
  for (let i = 0; i < 100; i++) {
    const r = await fetch(`${API}/live/rosters?since=${since}&limit=2000`, { headers: { "X-Proxy-Key": process.env.CENSUS_PROXY_KEY || "" } });
    if (!r.ok) throw new Error(`rosters ${r.status}`);
    const j = await r.json();
    out.push(...j.rows);
    if (j.rows.length < 2000) break;
    since = j.rows[j.rows.length - 1].t + 1;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const store = readJson(OUT, null);
  const until = Math.floor(Date.now() / 1000) - LAG_S;
  const rows = await rosters((store && store.upTo ? store.upTo : 0) + 1);
  const look = valueIndex(readJson(new URL("../data/cid-names.json", import.meta.url), {}), readJson(new URL("../data/ranks-lite.json", import.meta.url), { cols: [], rows: [] }));
  const out = addRosters(store, rows, look, until);
  out.updatedAt = new Date().toISOString();
  writeFileSync(OUT, JSON.stringify(out) + "\n");
  // The 6 busiest bases per continent in the log: att / def = players per fight, average ⚔️ iVi / 🪳 Zerg.
  for (const [z, zn] of Object.entries({ 2: "Indar", 4: "Hossin", 6: "Amerish", 8: "Esamir", 344: "Oshur" })) {
    const top = Object.values(out.bases).filter((e) => e.z === +z).map((e) => [e.fn, baseAvg(e)]).sort((x, y) => y[1].caps + y[1].defs - x[1].caps - x[1].defs).slice(0, 6);
    for (const [fn, a] of top) console.log(`${zn} | ${fn} | ${a.caps} caps, ${a.defs} defs | att ${a.att.per} players iVi ${a.att.ivi} Zerg ${a.att.zerg} | def ${a.def.per} players iVi ${a.def.ivi} Zerg ${a.def.zerg}`);
  }
  console.log(`::notice title=base sides::${rows.length} roster rows read, ${Object.keys(out.bases).length} bases saved (up to ${new Date(out.upTo * 1000).toISOString()})`);
}
