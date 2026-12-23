#!/usr/bin/env node
/**
 * 🩼 Crutch exact positives (owner 2026-12-23, crutch.mjs): measure the
 * true top 3 weapons by kills for every ranked player in a room from
 * Census characters_weapon_stat_by_faction weapon_kills, unfiltered, and
 * store only the 🩼 positives in data/crutch-top.json /
 * data-ps/crutch-top.json as { players: { cid: [place, group, weapon,
 * kills] } }. Stored player weapons are auraxium only, so the exact set
 * is far larger than the stored-data set: PC measured 2026-12-23,
 * 6,111 of 25,496 marked, 3,654 of them with crutch kills under the
 * 1,160 auraxium cut. Everyone else is absent, and absent falls back to
 * the stored auraxium rule in build-ranks, never to a mark on its own.
 * The file is rewritten whole each run. About 680 PC Census calls,
 * batch 40, at least 1.2 s apart, split when a response hits the
 * 5,000 row limit. Re-run when the marked set should move; lifetime
 * top 3 moves slowly, so monthly is plenty.
 *
 *   node scripts/build-crutch-top.mjs [--room pc|ps|both]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crutchGroup } from "../crutch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SID = (process.env.CENSUS_SERVICE_ID || "").trim() || "daysetps2legends";
const BATCH = 40;
const GAP_MS = 1200;
const ROOMS = { pc: { dir: "data" }, ps: { dir: "data-ps" } };

const readJson = (f, fb = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fb; } };

let last = 0, calls = 0;
async function getRows(url) {
  for (let i = 0; i < 5; i++) {
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now(); calls++;
    try {
      const res = await fetch(url, { headers: { "User-Agent": "ps2-elite-kd crutch badge (github.com/Dayset/ps2-elite-kd)" }, signal: AbortSignal.timeout(90000) });
      if (res.ok) {
        const j = await res.json();
        if (Array.isArray(j.characters_weapon_stat_by_faction_list)) return j.characters_weapon_stat_by_faction_list;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
  }
  throw new Error("Census unavailable");
}

async function fetchBatch(ns, cids) {
  const url = `https://census.daybreakgames.com/s:${SID}/get/${ns}/characters_weapon_stat_by_faction?character_id=${cids.join(",")}&stat_name=weapon_kills&c:show=character_id,item_id,vehicle_id,value_vs,value_nc,value_tr&c:limit=5000`;
  const rows = await getRows(url);
  if (rows.length >= 5000 && cids.length > 1) {
    const h = cids.length >> 1;
    return [...await fetchBatch(ns, cids.slice(0, h)), ...await fetchBatch(ns, cids.slice(h))];
  }
  return rows;
}

async function buildRoom(room) {
  const { dir } = ROOMS[room];
  const dataDir = path.join(ROOT, dir);
  const ranks = readJson(path.join(dataDir, "ranks.json"));
  const index = readJson(path.join(dataDir, "index.json"));
  const catalog = readJson(path.join(ROOT, "assets/weapons/catalog.json"), { items: {} }).items || {};
  const ix = Object.fromEntries(ranks.cols.map((c, i) => [c, i]));
  const fileBySlug = new Map((index.players || []).map((e) => [e.slug, e.file]));
  const players = [], seenCid = new Set();
  for (const r of ranks.rows) {
    const slug = r[ix.slug], file = fileBySlug.get(slug);
    if (!file) continue;
    const raw = readJson(path.join(dataDir, file));
    const pl = raw && (raw.player || raw);
    if (pl && pl.cid && !seenCid.has(String(pl.cid))) {
      seenCid.add(String(pl.cid));
      players.push({ slug, cid: String(pl.cid), ns: pl.ns || "ps2:v2" });
    }
  }
  const byNs = new Map();
  for (const p of players) { if (!byNs.has(p.ns)) byNs.set(p.ns, []); byNs.get(p.ns).push(p); }
  const out = {};
  let measured = 0;
  for (const [ns, list] of byNs) {
    for (let i = 0; i < list.length; i += BATCH) {
      const batch = list.slice(i, i + BATCH);
      const rows = await fetchBatch(ns, batch.map((p) => p.cid));
      const perByCid = new Map(batch.map((p) => [p.cid, new Map()]));
      for (const r of rows) {
        if (r.item_id === "0") continue;
        const per = perByCid.get(r.character_id);
        if (per) per.set(r.item_id, (per.get(r.item_id) || 0) + (+r.value_vs || 0) + (+r.value_nc || 0) + (+r.value_tr || 0));
      }
      for (const p of batch) {
        measured++;
        const top = [...perByCid.get(p.cid).entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
        for (let k = 0; k < top.length; k++) {
          const e = catalog[String(top[k][0])];
          if (!e) continue;
          const group = crutchGroup(e[0], e[1]);
          if (group) { out[p.cid] = [k + 1, group, e[0], top[k][1]]; break; }
        }
      }
      if ((i / BATCH) % 50 === 0) console.log(room, i + batch.length, "/", list.length, "calls", calls);
    }
  }
  const doc = {
    builtAt: new Date().toISOString(),
    rule: "🩼 Crutch exact positives only (crutch.mjs): Tier B broad non-bullet crutch item in the true top 3 weapons by kills, Census characters_weapon_stat_by_faction weapon_kills unfiltered. Keyed by character id, value [place, group, weapon, kills]. Absent = not marked exact, build-ranks falls back to stored auraxium weapons.",
    measured,
    marked: Object.keys(out).length,
    players: out,
  };
  fs.writeFileSync(path.join(dataDir, "crutch-top.json"), JSON.stringify(doc, null, 1) + "\n");
  console.log(room, "ranked", players.length, "measured", measured, "crutch", doc.marked, "calls", calls);
}

const arg = process.argv.find((a) => a.startsWith("--room="));
const roomArg = arg ? arg.split("=")[1] : (process.argv[process.argv.indexOf("--room") + 1] || "both");
for (const room of roomArg === "both" ? ["pc", "ps"] : [roomArg]) await buildRoom(room);
