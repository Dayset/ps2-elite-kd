#!/usr/bin/env node
/**
 * 🛖 Weapon-recipe shares (owner 2026-12-12, ufoxxxxufo): measure the
 * safe-spot weapon share of foot kills (infantry.mjs SAFE_WEAPON_ITEMS:
 * sniper/scout rifles, explosives, rockets, anti-materiel rifles) for the
 * candidate pool only, and store it compactly in data/safe-share.json /
 * data-ps/safe-share.json as { players: { slug: [safeShare, footKills] } }.
 *
 * Candidates are the players who could match the weapon recipe (hut.mjs)
 * except for the share itself: raw 🔀 Diff ≥ HUT_WEAPON_DIFF_MIN, accuracy
 * at/below p60, headshot rate at/below p40, 🪖 infantry ≥ HUT_WEAPON_INF_MIN,
 * cuts from that room's ranks.json. Everyone else can never mark by this
 * recipe, so their weapons are never fetched. About 1.9k PC + 0.2k PS
 * players, ONE kills-only Census call per 25 characters, ≥ 1.2 s between
 * calls. build-ranks.mjs reads the file; a player-file infantry v3 summary
 * (normal refresh) overrides the stored share, so this file is a bootstrap
 * that matters less as refreshes land. Re-run when the candidate pool has
 * moved on; old entries are kept (a lifetime share stays roughly true).
 *
 *   node scripts/build-safe-share.mjs [--room pc|ps|both] [--limit 500]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { infantryKillsUrl, summarizeInfantryKills } from "../infantry.mjs";
import { hutWeaponCuts, HUT_WEAPON_DIFF_MIN, HUT_WEAPON_INF_MIN } from "../hut.mjs";
import { traitPools, aimGap } from "../trait-scores.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SID = (process.env.CENSUS_SERVICE_ID || "").trim() || "daysetps2legends";
const BATCH = 25;
const LIMIT_ROWS = 5000;
const GAP_MS = 1200;
const ROOMS = { pc: { dir: "data", ns: "ps2:v2" }, ps: { dir: "data-ps", ns: null } }; // PS: per-player ns (ps2ps4us / ps2ps4eu)

const readJson = (f, fb = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fb; } };

/** Candidate slugs for one room from its ranks.json (weapon recipe minus the share). */
export function safeShareCandidates(ranks) {
  const ix = Object.fromEntries(ranks.cols.map((c, i) => [c, i]));
  const get = (r, k) => (ix[k] != null ? r[ix[k]] : null);
  const feat = ranks.rows.map((r) => ({ acc: get(r, "acc"), hsr: get(r, "hsr") }));
  const cuts = hutWeaponCuts(feat);
  const tp = traitPools({ adjs: ranks.rows.map((r) => get(r, "adjs")), ivi: ranks.rows.map((r) => get(r, "ivi")) });
  const out = [];
  for (const r of ranks.rows) {
    const g = aimGap(tp, get(r, "adjs"), get(r, "ivi"));
    const acc = get(r, "acc"), hsr = get(r, "hsr"), inf = get(r, "inf");
    if (!g || g.raw < HUT_WEAPON_DIFF_MIN) continue;
    if (!Number.isFinite(acc) || acc > cuts.accCut) continue;
    if (!Number.isFinite(hsr) || hsr > cuts.hsrCut) continue;
    if (!Number.isFinite(inf) || inf < HUT_WEAPON_INF_MIN) continue;
    out.push(get(r, "slug"));
  }
  return out;
}

let last = 0;
async function getJson(url) {
  for (let i = 0; i < 5; i++) {
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (res.ok) {
        const j = await res.json();
        if (Array.isArray(j.characters_weapon_stat_by_faction_list)) return j.characters_weapon_stat_by_faction_list;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
  }
  throw new Error("Census unavailable");
}

/** cid → [safeShare, footKills] for a batch (splits when a page comes back full). */
async function fetchBatch(base, cids, stats) {
  const rows = await getJson(infantryKillsUrl(base, cids));
  stats.calls++;
  if (rows.length >= LIMIT_ROWS && cids.length > 1) {
    const h = Math.ceil(cids.length / 2);
    return { ...(await fetchBatch(base, cids.slice(0, h), stats)), ...(await fetchBatch(base, cids.slice(h), stats)) };
  }
  const by = new Map(cids.map((c) => [c, []]));
  for (const r of rows) if (by.has(r.character_id)) by.get(r.character_id).push(r);
  const out = {};
  for (const [c, list] of by) {
    const s = summarizeInfantryKills(list);
    if (s && s.footKills > 0) out[c] = [Math.round(s.safeShare * 10000) / 10000, s.footKills];
  }
  return out;
}

async function buildRoom(room, limit) {
  const { dir, ns: roomNs } = ROOMS[room];
  const dataDir = path.join(ROOT, dir);
  const ranks = readJson(path.join(dataDir, "ranks.json"));
  const index = readJson(path.join(dataDir, "index.json"), { players: [] });
  const fileBySlug = new Map((index.players || []).map((e) => [e.slug, e.file]));
  let slugs = safeShareCandidates(ranks);
  if (Number.isFinite(limit)) slugs = slugs.slice(0, limit);
  // slug → { cid, ns } from the player files (PS carries its Census namespace).
  const todo = [];
  for (const slug of slugs) {
    const file = fileBySlug.get(slug);
    if (!file) continue;
    const raw = readJson(path.join(dataDir, file));
    const pl = raw && (raw.player || raw);
    if (pl && /^\d{16,}$/.test(String(pl.cid || ""))) todo.push({ slug, cid: String(pl.cid), ns: roomNs || pl.ns });
  }
  const byNs = new Map();
  for (const t of todo) {
    if (!t.ns) continue;
    if (!byNs.has(t.ns)) byNs.set(t.ns, []);
    byNs.get(t.ns).push(t);
  }
  const stats = { calls: 0 };
  const measured = {};
  for (const [ns, list] of byNs) {
    const base = `https://census.daybreakgames.com/s:${SID}/get/${ns}/`;
    for (let i = 0; i < list.length; i += BATCH) {
      const batch = list.slice(i, i + BATCH);
      const got = await fetchBatch(base, batch.map((t) => t.cid), stats);
      for (const t of batch) if (got[t.cid]) measured[t.slug] = got[t.cid];
      console.log(`${room} ${ns}: ${Math.min(i + BATCH, list.length)}/${list.length}`);
    }
  }
  const outFile = path.join(dataDir, "safe-share.json");
  const prev = readJson(outFile, { players: {} });
  const players = { ...(prev.players || {}), ...measured };
  const sorted = Object.fromEntries(Object.entries(players).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(outFile, JSON.stringify({
    builtAt: new Date().toISOString(),
    rule: "🛖 weapon recipe (owner 2026-12-12): safeShare = foot kills with safe-spot weapons (sniper/scout rifles, explosives, rockets, anti-materiel rifles) over foot kills, for the candidate pool (raw Diff, accuracy, headshot and infantry gates in hut.mjs). Player-file infantry v3 overrides this at build time.",
    players: sorted,
  }, null, 1) + "\n");
  console.log(`${room}: ${slugs.length} candidates, ${Object.keys(measured).length} measured in ${stats.calls} Census call(s), ${Object.keys(sorted).length} stored in ${dir}/safe-share.json`);
}

async function main() {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const room = arg("--room") || "both";
  const limit = +arg("--limit") || Infinity;
  for (const r of room === "both" ? ["pc", "ps"] : [room]) await buildRoom(r, limit);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
