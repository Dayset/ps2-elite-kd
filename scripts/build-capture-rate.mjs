#!/usr/bin/env node
/**
 * 🗿 Statue capture rates (owner 2026-12-13, statue.mjs): measure lifetime
 * facility captures per lifetime hour (Census characters_stat_history
 * facility_capture + time) for every ranked player in a room, and store
 * only the 🗿 positives in data/capture-rate.json /
 * data-ps/capture-rate.json as { players: { slug: [rate, hours] } }.
 * Everyone else is absent, and absent never marks. The file is rewritten
 * whole each run, so a player whose rate climbs back over the cut drops
 * out. About 126 PC + 15 PS Census calls, batch 200, at least 1.2 s apart.
 * Re-run when the marked set should move; rates are lifetime, so monthly
 * is plenty.
 *
 *   node scripts/build-capture-rate.mjs [--room pc|ps|both]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { statueMarked, STATUE_RATE_MAX, STATUE_HOURS_MIN } from "../statue.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SID = (process.env.CENSUS_SERVICE_ID || "").trim() || "daysetps2legends";
const BATCH = 200;
const GAP_MS = 1200;
const ROOMS = { pc: { dir: "data" }, ps: { dir: "data-ps" } };

const readJson = (f, fb = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fb; } };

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
        if (Array.isArray(j.characters_stat_history_list)) return j.characters_stat_history_list;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
  }
  throw new Error("Census unavailable");
}

async function buildRoom(room) {
  const { dir } = ROOMS[room];
  const dataDir = path.join(ROOT, dir);
  const ranks = readJson(path.join(dataDir, "ranks.json"));
  const index = readJson(path.join(dataDir, "index.json"));
  const ix = Object.fromEntries(ranks.cols.map((c, i) => [c, i]));
  const fileBySlug = new Map((index.players || []).map((e) => [e.slug, e.file]));
  const players = [];
  for (const r of ranks.rows) {
    const slug = r[ix.slug], file = fileBySlug.get(slug);
    if (!file) continue;
    const raw = readJson(path.join(dataDir, file));
    const pl = raw && (raw.player || raw);
    if (pl && pl.cid) players.push({ slug, cid: String(pl.cid), ns: pl.ns || "ps2:v2" });
  }
  const byNs = new Map();
  for (const p of players) { if (!byNs.has(p.ns)) byNs.set(p.ns, []); byNs.get(p.ns).push(p); }
  const stats = new Map();
  let calls = 0;
  for (const [ns, list] of byNs) {
    for (let i = 0; i < list.length; i += BATCH) {
      const batch = list.slice(i, i + BATCH);
      const url = `https://census.daybreakgames.com/s:${SID}/get/${ns}/characters_stat_history?character_id=${batch.map((p) => p.cid).join(",")}&stat_name=facility_capture,time&c:show=character_id,stat_name,all_time&c:limit=5000`;
      const rows = await getJson(url);
      calls++;
      for (const r of rows) {
        if (!stats.has(r.character_id)) stats.set(r.character_id, {});
        stats.get(r.character_id)[r.stat_name] = +r.all_time || 0;
      }
    }
  }
  const out = {};
  let measured = 0;
  for (const p of players) {
    const s = stats.get(p.cid);
    if (!s || s.facility_capture == null || !s.time) continue;
    measured++;
    const hours = s.time / 3600;
    const rate = s.facility_capture / hours;
    if (statueMarked(rate, hours)) out[p.slug] = [Math.round(rate * 1000) / 1000, Math.round(hours)];
  }
  const doc = {
    builtAt: new Date().toISOString(),
    rule: `🗿 Statue positives only (statue.mjs): lifetime facility captures per lifetime hour under ${STATUE_RATE_MAX} over at least ${STATUE_HOURS_MIN} hours, Census characters_stat_history. Absent = not marked or not measured; absent never marks.`,
    measured,
    players: out,
  };
  fs.writeFileSync(path.join(dataDir, "capture-rate.json"), JSON.stringify(doc, null, 1) + "\n");
  console.log(room, "ranked", players.length, "measured", measured, "statue", Object.keys(out).length, "calls", calls);
}

const arg = process.argv.find((a) => a.startsWith("--room="));
const roomArg = arg ? arg.split("=")[1] : (process.argv[process.argv.indexOf("--room") + 1] || "both");
for (const room of roomArg === "both" ? ["pc", "ps"] : [roomArg]) await buildRoom(room);
