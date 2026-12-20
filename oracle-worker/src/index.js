/**
 * ps2-oracle: PS2MapOracle collector + odds engine + settlement, on Cloudflare.
 *
 * Every minute (cron):
 *  1. Census REST: map ownership for each tracked world (one call per world,
 *     all five continents), plus world_event METAGAME and FACILITY rows.
 *  2. Store in D1 (snap / flip: idempotent INSERT OR IGNORE; metagame: upsert of corrected scores).
 *  3. Rebuild every territory alert from the METAGAME rows: live alerts get a
 *     fresh state (push_live contract) + a win-history tick + benchmark slices;
 *     ended alerts settle from Census's own final scores at +0/+5/+10 min,
 *     with sudden death (events 236-240) deciding draws.
 *
 * No LLM, no paste step: the state the UI reads is the state the engine wrote.
 * Read API (CORS *): /health /live /alert?key= /history /locate?name=
 * Key API (X-Oracle-Key): /export, POST /commander, GET /privacy/list
 * Self-service removal (Bearer, #61): GET /privacy/me, POST /privacy/remove, POST /privacy/restore
 */
import {
  WORLDS, ZONES, WORLD_NAMES, ZONE_NAMES, TERRITORY_ALERTS, SUDDEN_DEATH, OTHER_ALERTS, knownEvent, FACS, alertKind,
  buildState, forecast, liveZone, territory, sliceMinutes, brier, scoreWinner, popAdjusted,
} from "./engine.js";
import { binGetter, hasTree, regionMap, latticeFor, captureModel, resistanceModel, heatModel } from "./models.js";
import { runCommander, ownership, applyElimination } from "./commander.js";
import { handleAuth, CHALLENGE_KEEP_S, ensureAuthTables } from "./auth.js";
import { handleVote, settleStatements } from "./vote.js";
import { handleVotelog, votelogTick } from "./votelog.js";
import { handlePrivacy } from "./privacy.js";
import { namePlayers, viaCache, SITE, DATA_TTL_MS } from "./players.js";
import { cutAwareSnap } from "./cut.js";
import { facilityState, evenWin, usualWin, AERIAL_USUAL } from "./facility.js";
import { focusPlan } from "./focus.js";
import { mixPlan, underwayCheck } from "./modes.js";
import { heatPlan } from "./heatmode.js";
import { cutAwareDefends } from "./defend.js";
import { liveHeat } from "./heat.js";
import { handleLocate } from "./locate.js";
import { computePockets } from "./pockets.js";
import { liveActivity, fightsOf, fightRow, ensureFightTable, PUBLIC_SPAWNS } from "./fights.js";
import { liveChances, livePf } from "./capture-live.js";
import { CAPTURE_LIVE } from "./capture-live.gen.js";
import { PlanSwitch } from "./plan.js";

// 🔀 paid | free (plan.js, plan.json or the PLAN variable): free = no live fights call, no fight rows.
const planSw = new PlanSwitch();
import { alertFrames, archiveAlert, nextToArchive, putBundle, validBundle } from "./archive.js";
export { AuthWatcher } from "./auth-watcher.js";
import { isEarly, endedEarlyS, silenceVerdict, SILENT_FROM_S, DECIDE_BY_S } from "./interrupt.js";
import { parseWorldStates, serverStatus, holdFinals, serversHint, STEAM_NEWS_URL, pickSchedule, schedDue, schedHint, PATCH_NEWS_URL, patchFlags, patchDue, patchHint } from "./maintenance.js";
import { readJsonCapped, safeEqual } from "./body.js";

const CENSUS = "https://census.daybreakgames.com";
const UA = "ps2-elite-kd-oracle/1.0 (+https://github.com/Dayset/ps2-elite-kd; contact: github.com/Dayset)";
const FINAL = ["settled", "canceled", "unresolved", "interrupted"];
const WINDOW_S = 8 * 3600; // how far back alerts are rebuilt from METAGAME rows
/** A territory alert's ended row must add up to at least this much (% of regions). Healthy rows sum to 90.6–100
 *  (45 of 45 territory alerts, 180 days); a corrupt feed sums to 57 (#67). Meltdowns sum low by design: exempt. */
export const FINAL_MIN_SUM = 85;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Oracle-Key",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Cache-Control": "public, max-age=15",
      ...extra,
    },
  });

// ---------------------------------------------------------------- Census

// Per-call time limits, from a 2026-10-26 probe of live Census (322 map calls, 108 event calls):
// map/ p95 5.7 s, p99 11 s; world_event p95 10.5 s, p99 13.9 s. One slow world used to hold the
// whole cycle (and every alert's commander) for up to 20 s. A map call cut at 8 s (~3% of calls)
// falls back to that world's last stored snapshot; a cut event call (~3%) is picked up next minute
// (the event query reaches back far enough). Worst case wait drops from 20 s to 12 s.
// 2026-12-01 audit: 10-25 % of live-alert minutes still ran on an older map (Nov 27-30: snapshot rows
// vs ticks, spread over every hour, not outages). Every cycle call is now hedged (censusHedged): a
// call with no answer after CENSUS_HEDGE_MS, or one that failed sooner, gets one identical backup and
// the first answer wins. The map limit is 11 s so the backup has time; the cycle still waits at most
// CENSUS_EVENT_MS. Subrequests are free on Workers.
export const CENSUS_MAP_MS = 11000, CENSUS_EVENT_MS = 12000, CENSUS_HEDGE_MS = 3000;
/** A world map equal to its latest stored row is stored again only after this many seconds (snapshot dedupe). */
export const SNAP_KEEP_S = 240;

/** census() with one backup request; the first good answer wins, both stop `ms` after the start. */
export function censusHedged(sid, path, ms, hedgeMs = CENSUS_HEDGE_MS, call = census) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    let started = 0, open = 0, done = false, timer = null;
    const start = () => {
      clearTimeout(timer);
      started++; open++;
      call(sid, path, Math.max(1000, ms - (Date.now() - t0))).then(
        (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
        (e) => {
          open--;
          if (done) return;
          if (started < 2 && ms - (Date.now() - t0) > 1000) start();
          else if (!open) { done = true; reject(e); }
        });
    };
    start();
    timer = setTimeout(() => { if (!done && started < 2) start(); }, hedgeMs);
  });
}

async function census(sid, path, ms = 20000) {
  const res = await fetch(`${CENSUS}/s:${sid}/get/ps2:v2/${path}`, {
    headers: { "User-Agent": UA }, signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw new Error(`census ${res.status} ${path.split("?")[0]}`);
  const j = await res.json();
  if (j.error || j.errorCode) throw new Error(`census error ${j.error || j.errorCode} ${path.split("?")[0]}`);
  return j;
}

export function parseMap(j) {
  const zones = {};
  for (const m of j.map_list || []) {
    const z = String(m.ZoneId);
    const rows = (m.Regions && m.Regions.Row) || [];
    const fz = {};
    for (const r of rows) if (r.RowData) fz[r.RowData.RegionId] = String(r.RowData.FactionId);
    if (rows.length) zones[z] = fz;
  }
  return zones;
}

const num = (x) => (x === undefined || x === null || x === "" ? null : +x);

export function parseMetagame(j) {
  return (j.world_event_list || [])
    .filter((e) => e.event_type === "MetagameEvent")
    .map((e) => ({
      world: +e.world_id, zone: +e.zone_id, instance_id: +e.instance_id, event_id: +e.metagame_event_id,
      state: e.metagame_event_state_name, ts: +e.timestamp,
      vs: num(e.faction_vs), nc: num(e.faction_nc), tr: num(e.faction_tr),
    }))
    .filter((e) => TERRITORY_ALERTS[e.event_id] || SUDDEN_DEATH[e.event_id] || OTHER_ALERTS[e.event_id]);
}

/** Metagame ids in this poll that no table knows (#114: a patch added alerts and we missed them for 3 days). */
export function unknownEvents(j) {
  const out = {};
  for (const e of (j && j.world_event_list) || []) {
    if (e.event_type !== "MetagameEvent" || knownEvent(+e.metagame_event_id)) continue;
    const k = +e.metagame_event_id;
    (out[k] ||= { event_id: k, zones: [] });
    const wz = `${+e.world_id}-${+e.zone_id}`;
    if (!out[k].zones.includes(wz)) out[k].zones.push(wz);
    out[k].last_ts = Math.max(out[k].last_ts || 0, +e.timestamp || 0);
  }
  return Object.values(out);
}


export function parseFlips(j) {
  return (j.world_event_list || [])
    .filter((e) => e.event_type === "FacilityControl" && e.faction_old !== e.faction_new)
    .map((e) => ({
      world: +e.world_id, zone: +e.zone_id, facility: +e.facility_id, ts: +e.timestamp,
      old: +e.faction_old, new: +e.faction_new, held: num(e.duration_held), outfit: e.outfit_id || null,
    }));
}

// ---------------------------------------------------------------- D1 helpers

async function latestSnap(db, world, atOrBefore) {
  const r = await db.prepare("SELECT ts, zones FROM snap WHERE world=? AND ts<=? ORDER BY ts DESC LIMIT 1").bind(world, atOrBefore).first();
  return r ? { ts: r.ts, zones: JSON.parse(r.zones) } : null;
}

/** One statement for any number of rows (D1 free plan: 50 queries per invocation). */
function bulkInsert(db, table, cols, rows, onConflict = null) {
  const sel = cols.map((c) => `json_extract(value,'$.${c}')`).join(", ");
  // onConflict: an upsert clause instead of OR IGNORE ("WHERE true" keeps SQLite's
  // INSERT … SELECT … ON CONFLICT parse unambiguous).
  const sql = onConflict
    ? `INSERT INTO ${table} (${cols.join(", ")}) SELECT ${sel} FROM json_each(?) WHERE true ${onConflict}`
    : `INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) SELECT ${sel} FROM json_each(?)`;
  return db.prepare(sql)
    .bind(JSON.stringify(rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])))));
}

async function setMeta(db, k, v) {
  await db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, JSON.stringify(v)).run();
}

async function getMeta(db, k) {
  const r = await db.prepare("SELECT v FROM meta WHERE k=?").bind(k).first();
  return r ? JSON.parse(r.v) : null;
}

// ---------------------------------------------------------------- cycle

/** Group METAGAME rows into alert instances keyed world-zone-instance. */
/**
 * Live-state input guard -> list of reasons (empty = clean).
 *   neutral_heavy:<owned%>  under 90 % of regions owned (Census map gone neutral);
 *                           not checked for Meltdowns, which lock most of the map by design,
 *                           nor for aerial / pressure (points races: territory cannot change the result, #117)
 *   map_frozen              zone map identical to 10+ min ago while 2+ captures happened
 *   map_stale               no fresh map for 5+ min
 *   one_faction:<FAC>       one faction holds >= ONE_FACTION_PCT of the territory (#114: Indar 100 % NC
 *                           for a whole 90-min alert right after a Dome Domination lock). The trees never
 *                           saw such a map, so the alert is treated as decided: commander held, voting
 *                           paused, kept out of the benchmark. Not for Meltdowns (locked map by design).
 */
export const ONE_FACTION_PCT = 98;
export const DEGENERATE_BY_MIN = 10;
/** Kinds whose result depends on the territory map, so a neutral-heavy map matters (#117). */
export const neutralMatters = (kind) => kind !== "meltdown" && kind !== "aerial" && kind !== "pressure";

export function dataSuspect(zNow, nowTs, s10, zone, flipsIn10, now, kind = "territory", tMin = 0, dur = Infinity) {
  const out = [];
  const terr = territory(zNow);
  const owned = terr.VS + terr.NC + terr.TR;
  if (neutralMatters(kind) && owned < 90) out.push(`neutral_heavy:${owned.toFixed(1)}`);
  const z10 = s10 && s10.zones[String(zone)];
  if (z10 && now - s10.ts <= 900 && flipsIn10 >= 2 && JSON.stringify(z10) === JSON.stringify(zNow)) out.push("map_frozen");
  if (now - nowTs > 300) out.push("map_stale");
  // Not in the last minute or after the clock: the winner's continent lock at the end is normal (1-6-49454 at t 90.4).
  if (kind === "territory" && tMin < dur - 1) { const top = FACS.find((f) => terr[f] >= ONE_FACTION_PCT); if (top) out.push(`one_faction:${top}`); }
  return out;
}

const sliceOf = (w, t, draw = null) => ({ VS: w.VS.pct / 100, NC: w.NC.pct / 100, TR: w.TR.pct / 100, ...(draw != null ? { draw: draw / 100 } : {}), t: Math.round(t * 10) / 10 }); // draw: facility alerts only (a tie is its own outcome)

/** Sum of an ended row's own region scores (VS + NC + TR, % of regions). */
export function finalSum(final) { return FACS.reduce((s, f) => s + (+final[f] || 0), 0); }

/** Alert kind: "territory" | "meltdown" | (#114) "facility" | "aerial" | "pressure". */
export const kindOf = (eventId) => (OTHER_ALERTS[eventId] ? OTHER_ALERTS[eventId].type : alertKind(eventId));
/** Alert length in minutes (Maximum Pressure not measured yet: 30 until an end row says otherwise). */
export const durOf = (eventId) => TERRITORY_ALERTS[eventId] || (OTHER_ALERTS[eventId] && (OTHER_ALERTS[eventId].dur || 30)) || null;

export function groupAlerts(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!TERRITORY_ALERTS[r.event_id] && !OTHER_ALERTS[r.event_id]) continue;
    const key = `${r.world}-${r.zone}-${r.instance_id}`;
    const a = by.get(key) || { key, world: r.world, zone: r.zone, instance_id: r.instance_id, event_id: r.event_id };
    if (r.state === "started") a.start = r;
    else if (r.state === "ended" || r.state === "canceled") a.end = r;
    by.set(key, a);
  }
  return [...by.values()].filter((a) => a.start);
}

/** Sudden-death instance on the same world+zone that began at this alert's end. */
export function findSuddenDeath(rows, a, endTs) {
  const sd = rows.filter((r) => SUDDEN_DEATH[r.event_id] && r.zone === a.zone && r.world === a.world);
  const start = sd.find((r) => r.state === "started" && r.ts >= endTs - 120 && r.ts <= endTs + 600);
  if (!start) return null;
  const end = sd.find((r) => r.instance_id === start.instance_id && (r.state === "ended" || r.state === "canceled"));
  return { start, end: end || null };
}

/** Daily retention (PRIVACY.md, #61). Exported for tests. */
export function pruneStatements(db, now) {
  return [
    db.prepare("DELETE FROM snap WHERE ts < ?").bind(now - 30 * 86400),
    db.prepare("DELETE FROM flip WHERE ts < ?").bind(now - 90 * 86400),
    db.prepare("DELETE FROM tick WHERE ts < ?").bind(now - 90 * 86400),
    db.prepare("DELETE FROM fight WHERE ts < ?").bind(now - 90 * 86400), // ⚔️ per-base fight totals, like the ticks
    db.prepare("DELETE FROM pop WHERE ts < ?").bind(now - 30 * 86400),
    db.prepare("DELETE FROM challenge WHERE created < ?").bind(now - CHALLENGE_KEEP_S),
    // #82: one-time QR links (code hash only) and claim attempts (keyed IP hash), a day like the challenges.
    db.prepare("DELETE FROM link WHERE created < ?").bind(now - CHALLENGE_KEEP_S),
    db.prepare("DELETE FROM link_try WHERE ts < ?").bind(now - CHALLENGE_KEEP_S),
  ];
}

export async function runCycle(env, nowMs = Date.now()) {
  const db = env.DB;
  const sid = (env.CENSUS_SERVICE_ID || "daysetps2legends").replace(/^s:/, "");
  const now = Math.floor(nowMs / 1000);
  const t0 = Date.now();
  const report = { ts: now, worlds: {}, errors: [] };

  // 1) Census, all in parallel.
  const worldIds = WORLDS.join(",");
  const [maps, mg, fac, ws, prevCycle, schedMeta] = await Promise.all([
    Promise.allSettled(WORLDS.map((w) => censusHedged(sid, `map/?world_id=${w}&zone_ids=${ZONES.join(",")}`, CENSUS_MAP_MS))),
    censusHedged(sid, `world_event/?world_id=${worldIds}&type=METAGAME&c:limit=60`, CENSUS_EVENT_MS).catch((e) => e),
    censusHedged(sid, `world_event/?world_id=${worldIds}&type=FACILITY&c:limit=250`, CENSUS_EVENT_MS).catch((e) => e),
    // Maintenance check (t721u): world up/locked, one small call.
    censusHedged(sid, `world/?world_id=${worldIds}&c:show=world_id,state`, CENSUS_MAP_MS).catch((e) => e),
    getMeta(db, "last_cycle").catch(() => null),
    getMeta(db, "maint_sched").catch(() => null),
  ]);
  // Server verdict first, so a down world's frozen/failed map is neither stored nor counted as our delay.
  const flipsNow = fac instanceof Error ? [] : parseFlips(fac);
  const lastFlip = {};
  for (const f of flipsNow) if (!(lastFlip[f.world] >= f.ts)) lastFlip[f.world] = f.ts;
  const mapOk = {};
  maps.forEach((r, i) => { if (r.status === "fulfilled" && Object.keys(parseMap(r.value)).length) mapOk[WORLDS[i]] = true; });
  const states = ws instanceof Error ? null : parseWorldStates(ws);
  const servers = serverStatus(WORLDS, prevCycle && prevCycle.servers, states, mapOk, lastFlip, now);
  report.servers = servers;
  if (ws instanceof Error) report.notes = [`world state: ${ws.message}`];
  // Announced maintenance window (t723u): Daybreak's Steam post, read at most every 30 min
  // (10 min while a server is down). A failed read keeps the last real answer.
  let sched = schedMeta;
  if (schedDue(schedMeta, servers, now)) {
    try {
      const r = await fetch(STEAM_NEWS_URL, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      sched = { checked: now, sched: pickSchedule(await r.json(), now) };
    } catch (e) {
      sched = { checked: now, sched: (schedMeta && schedMeta.sched) || null, err: String((e && e.message) || e).slice(0, 120) };
      (report.notes ||= []).push(`schedule: ${sched.err}`);
    }
    await setMeta(db, "maint_sched", sched).catch(() => {});
  }
  report.sched = schedHint(sched, now);
  // #114: after maintenance (and every 6 h) read the patch notes in full and flag alert / lattice /
  // capture changes. Own meta row; a failed read keeps the last answer.
  const patchMeta = await getMeta(db, "patch_watch").catch(() => null);
  let patch = patchMeta;
  if (patchDue(patchMeta, servers, now)) {
    try {
      const r = await fetch(PATCH_NEWS_URL, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      patch = { checked: now, flags: patchFlags(await r.json(), now).slice(0, 3) };
    } catch (e) {
      patch = { checked: now, flags: (patchMeta && patchMeta.flags) || [], err: String((e && e.message) || e).slice(0, 120) };
      (report.notes ||= []).push(`patch notes: ${patch.err}`);
    }
    await setMeta(db, "patch_watch", patch).catch(() => {});
  }
  report.patch = patchHint(patch, now);

  // 2) Store.
  const stmts = [];
  const fresh = {};
  const snapRows = [];
  maps.forEach((r, i) => {
    const w = WORLDS[i];
    if (servers[w].down) { report.worlds[w] = `down (${servers[w].state || "maintenance"})`; return; }
    if (r.status !== "fulfilled") { report.worlds[w] = "error"; report.errors.push(`map w${w}: ${r.reason && r.reason.message}`); return; }
    const zones = parseMap(r.value);
    const n = Object.keys(zones).length;
    report.worlds[w] = n ? `ok ${n} zones` : "dark";
    if (!n) return;
    fresh[w] = { ts: now, zones };
    snapRows.push({ world: w, ts: now, zones: JSON.stringify(zones) });
  });
  if (snapRows.length) {
    // 2026-12-01 audit: 70-89 % of minutes repeat the world's previous map, and snapshots were 457 of the
    // database's 552 MB (over the free plan's 500 MB, which the fallback needs). A map equal to the world's
    // latest row is stored again only after SNAP_KEEP_S, so "latest row at or before t" reads keep working;
    // how fresh the latest map is comes from servers[w].last_ok (seenAt).
    stmts.push(db.prepare(`INSERT OR IGNORE INTO snap (world, ts, zones)
      SELECT json_extract(j.value,'$.world'), json_extract(j.value,'$.ts'), json_extract(j.value,'$.zones') FROM json_each(?1) AS j
      WHERE NOT (COALESCE((SELECT MAX(ts) FROM snap WHERE world = json_extract(j.value,'$.world')), 0) > json_extract(j.value,'$.ts') - ?2
        AND (SELECT zones FROM snap WHERE world = json_extract(j.value,'$.world') ORDER BY ts DESC LIMIT 1) = json_extract(j.value,'$.zones'))`)
      .bind(JSON.stringify(snapRows), SNAP_KEEP_S));
  }
  let mgRows = [];
  if (mg instanceof Error) report.errors.push(`metagame: ${mg.message}`);
  else {
    mgRows = parseMetagame(mg);
    // #26: Census may correct an ended row later (scores filled in or changed): take the
    // new scores. Alerts already settled are skipped by the cycle, so they never change.
    // Only rows whose scores changed are written: the same ~60 rows rewritten every minute were ~70 % of
    // all D1 row writes (2026-12-01 audit; the free plan allows 100k a day).
    if (mgRows.length) stmts.push(bulkInsert(db, "metagame", ["world", "zone", "instance_id", "event_id", "state", "ts", "vs", "nc", "tr"], mgRows,
      "ON CONFLICT(world, instance_id, state, event_id) DO UPDATE SET vs=excluded.vs, nc=excluded.nc, tr=excluded.tr WHERE excluded.vs IS NOT NULL AND (metagame.vs IS NOT excluded.vs OR metagame.nc IS NOT excluded.nc OR metagame.tr IS NOT excluded.tr)"));
  }
  if (fac instanceof Error) report.errors.push(`facility: ${fac.message}`);
  else {
    const flips = flipsNow;
    report.flips = flips.length;
    if (flips.length) stmts.push(bulkInsert(db, "flip", ["world", "zone", "facility", "ts", "old", "new", "held", "outfit"], flips));
  }
  if (stmts.length) await db.batch(stmts);

  // 3) Alerts from stored METAGAME rows (not just this poll's 60).
  const all = (await db.prepare("SELECT * FROM metagame WHERE ts > ? ORDER BY ts").bind(now - WINDOW_S).all()).results || [];
  const known = new Map(((await db.prepare("SELECT key, status, checks, flags FROM alert WHERE start_ts > ?").bind(now - WINDOW_S).all()).results || []).map((r) => [r.key, r]));
  // D1 row reads are the free plan's scarce budget (5M/day for the account): every per-minute
  // query here must use an index. Open benchmarks only matter for alerts this cycle rebuilds.
  const benchRows = new Map(((await db.prepare("SELECT b.key, b.slices FROM alert a JOIN bench b ON b.key = a.key WHERE a.start_ts > ? AND b.settled_ts IS NULL")
    .bind(now - 2 * WINDOW_S).all()).results || []).map((r) => [r.key, JSON.parse(r.slices)]));
  const out = [];
  const ticks = [], benchUp = [], benchSettle = [], fightRows = [];
  // ⚔️ Live fights (#78, paid plan): one call per world with a live alert, to the cache Worker's live map.
  const actCache = {};
  let planP = null;
  const activityFor = (w) => (actCache[w] ||= (planP ||= planSw.get(env)).then((plan) => (plan === "paid" ? liveActivity(env, w) : null)));
  const snap15 = {};
  // Population comes from Honu via the oracle-honu Actions job (/honu/ingest):
  // Honu's API is not reachable from Cloudflare's network. Use it while fresh.
  const popFor = (world, zone) => db.prepare("SELECT ts, vs, nc, tr, ns FROM pop WHERE world=? AND zone=? AND ts>? ORDER BY ts DESC LIMIT 1")
    .bind(world, zone, now - POP_MAX_AGE_S).first();
  let live = 0, settled = 0;
  // Input guard (corrupt Census map windows: many facilities neutral, or the map
  // frozen while capture events keep arriving). Flips per zone over 10 min, one query.
  // world/zone IN lists let the (world, zone, ts) index answer this; a filter on ts alone scanned every stored flip each minute.
  const flips10 = new Map((((await db.prepare(`SELECT world, zone, COUNT(*) AS n FROM flip WHERE world IN (${WORLDS.join(",")}) AND zone IN (${ZONES.join(",")}) AND ts > ? GROUP BY world, zone`)
    .bind(now - 600).all()).results) || [])
    .map((r) => [`${r.world}-${r.zone}`, r.n]));
  const snap10 = {};

  for (const a of groupAlerts(all)) {
    const prev = known.get(a.key);
    // #114: an early-won facility / score-race alert taken for a crash before the fix gets settled again.
    if (prev && FINAL.includes(prev.status) && !(OTHER_ALERTS[a.event_id] && prev.status === "interrupted" && prev.flags && !prev.flags.includes('"server_down"') && !prev.flags.includes("interrupted:server_down"))) continue;
    const dur = durOf(a.event_id);
    const startTs = a.start.ts;
    const other = OTHER_ALERTS[a.event_id] || null; // #114: facility / aerial / pressure alerts
    const base = { key: a.key, world: a.world, zone: a.zone, instance_id: a.instance_id, event_id: a.event_id, start_ts: startTs, dur, kind: kindOf(a.event_id) };

    if (!a.end) {
      // Maintenance: never give up on an alert while its server is down or just back (t721u).
      if (now > startTs + dur * 60 + 1800 && !holdFinals(servers, a.world, now)) {
        // No end row ever came and the server was down meanwhile: cut short by the server (t818s2880).
        const pf = prev && prev.flags ? JSON.parse(prev.flags) : [];
        if (pf.includes("maintenance_hold") || pf.includes("server_down")) { out.push({ ...base, status: "interrupted", checks: 3, flags: ["interrupted:server_down", "no_end_row"] }); continue; }
        out.push({ ...base, status: "unresolved" }); continue;
      }
      if (now > startTs + dur * 60 + 1800) { out.push({ ...base, status: "settling", flags: ["maintenance_hold"] }); continue; }
      if (now > startTs + dur * 60 + 300) { out.push({ ...base, status: "settling" }); continue; }
      // Server down mid-alert (t818s2880): freeze. No new odds, no odds minutes, no benchmark
      // slices until it is back; the last state stays on the page and voting closes (odds_stale).
      if (servers[a.world] && servers[a.world].down) { out.push({ ...base, status: "live", flags: ["server_down"] }); (report.frozen ||= []).push(a.key); continue; }
      // Live alert: compute the state.
      if (!hasTree(a.zone)) continue;
      // No fresh map this minute: the latest row, as fresh as the last good map (an unchanged map is not stored again).
      const last = fresh[a.world] ? null : await latestSnap(db, a.world, now);
      const snapNow = fresh[a.world] || (last && servers[a.world] && servers[a.world].last_ok > last.ts ? { ...last, ts: servers[a.world].last_ok } : last);
      const zNow = snapNow && snapNow.zones[String(a.zone)];
      if (!zNow) { out.push({ ...base, status: "live" }); continue; }
      if (!(a.world in snap15)) snap15[a.world] = await latestSnap(db, a.world, now - 900);
      const s15 = snap15[a.world];
      const z15 = s15 && s15.zones[String(a.zone)];
      const state = buildState({
        getBin: binGetter(a.zone), world: a.world, zone: a.zone, eventId: a.event_id, instanceId: a.instance_id,
        startTs, dur, now, snapNow: zNow, snap15: z15 || null, regionMap: regionMap(a.zone),
        cutSnap: (sn) => cutAwareSnap(sn, a.zone).snap,
      });
      if (other) {
        // #114: not a territory race. The map, owners and momentum stay; the odds come from the
        // alert's own model (facility.js) and the territory-only parts go.
        for (const k of ["second", "calls", "hints", "win_raw", "win_v0", "cut_aware", "zone"]) delete state[k];
        state.alert.kind = other.type;
        if (other.type === "facility") {
          const fs = facilityState({ zone: a.zone, sub: other.sub, owners: state.owners, t: (now - startTs) / 60, dur, adj: (latticeFor(a.zone) || {}).adj || null });
          if (fs) { state.win = fs.win; state.facility = fs; } else { state.win = evenWin(); state.model = "even"; }
        } else if (other.type === "aerial") { state.win = usualWin(a.world); state.model = "usual"; state.usual = { n: (AERIAL_USUAL[a.world] || AERIAL_USUAL.all).n }; // #135: no live score; the server's usual rates
        } else { state.win = evenWin(); state.model = "even"; }
        state.leader = FACS.reduce((m, f) => (state.win[f].pct > state.win[m].pct ? f : m), "VS");
      }
      if (!(a.world in snap10)) snap10[a.world] = await latestSnap(db, a.world, now - 600);
      const suspect = dataSuspect(zNow, snapNow.ts, snap10[a.world], a.zone, flips10.get(`${a.world}-${a.zone}`) || 0, now, base.kind, (now - startTs) / 60, dur);
      if (suspect.length) { state.suspect = suspect; (report.suspect ||= {})[a.key] = suspect; }
      // #114: a one-faction map is decided, not a forecast. The header shows the holder at 100 %
      // (elimination law: never a probability the position has already decided); the tree's
      // guess stays in win_tree. Sticky flag: the alert never enters the benchmark.
      const prevFlags = prev && prev.flags ? JSON.parse(prev.flags) : [];
      const oneFac = suspect.find((x) => x.startsWith("one_faction:"));
      // Sticky (out of the benchmark) only when the alert STARTED that way; a late lock (e.g. a map
      // frozen by a server going down, 10-2-46537 at t 77.5) is shown as decided but still scored.
      // The game's own start row counts too (10-2-46594 started VS 0 / NC 100 / TR 0), so a deploy or
      // outage that misses the first minutes still catches it.
      const startOne = FACS.some((f) => +a.start[f.toLowerCase()] >= ONE_FACTION_PCT);
      const degenerate = (!!oneFac && ((now - startTs) / 60 <= DEGENERATE_BY_MIN || startOne)) || prevFlags.includes("degenerate");
      if (oneFac) {
        const top = oneFac.split(":")[1];
        state.win_tree = state.win;
        state.win = Object.fromEntries(FACS.map((f) => [f, { ...state.win[f], pct: f === top ? 100 : 0 }]));
        state.decided = top;
        delete state.win_popadj;
      }
      // Bases cut off from their warpgate (the game stops scoring them). Logged as the
      // "_cut" benchmark variant; the live odds switch only if the rescan backs it.
      const kindNow = base.kind;
      const cutNow = kindNow === "territory" ? cutAwareSnap(zNow, a.zone) : null;
      if (cutNow && cutNow.cut.length) state.cut = cutNow.cut.map((c) => ({ fid: c.fid, name: c.name, fac: c.fac }));
      const p = await popFor(a.world, a.zone);
      if (p) {
        state.pop = { VS: p.vs, NC: p.nc, TR: p.tr };
        state.pop_ns = p.ns;
        state.pop_source = "honu";
        state.pop_age_s = now - p.ts;
        if (!other) state.win_popadj = popAdjusted(state.win, state.pop, state.t);
      }
      // ⚔️ Per-base fight totals: shown and stored for the #78 backtest; the odds don't read them.
      const act = await activityFor(a.world);
      const fx = fightsOf(act, a.zone, state.owners);
      if (fx) {
        try { await namePlayers(env, fx.bases); } catch { for (const b of fx.bases) delete b.top; } // 👥 ids → names + iVi
        // ⚔️ Alert skill (#89): per-faction median ⚔️ iVi of this alert's placed players
        // (cache Worker aggregates, from the 5-min live map; shown only, not in the odds).
        const sk = act && act.zones && act.zones[a.zone] ? act.zones[a.zone].skill : null;
        if (sk && Object.keys(sk).length) state.alertSkill = sk;
        state.fights = fx.bases;
        state.fights_live = fx.live;
        state.fights_at = fx.at; // ⚔️ snapshot time (s): killAgo / convAgo count back from here
        if (fx.pop) state.pop_live = fx.pop;
        state.caps = fx.caps; // 🏴 capture tags (shown only, not in the odds)
        state.spawn_map = fx.spawns; // 🚐 live spawn points per base and faction: Solo orders attack only where there is one (#87)
        fightRows.push({ key: a.key, ts: now, t: Math.round(((now - startTs) / 60) * 10) / 10, data: JSON.stringify(fightRow(fx)) });
      }
      out.push({ ...base, status: "live", state, ...(degenerate ? { flags: ["degenerate"] } : {}) });
      live++;
      (report.live_keys ||= []).push(a.key);
      ticks.push({ key: a.key, ts: now, t: Math.round(((now - startTs) / 60) * 10) / 10, terr: JSON.stringify(state.territory),
        win: JSON.stringify(Object.fromEntries(FACS.map((f) => [f, state.win[f].pct]))) });
      // Benchmark slices: t0 only if first seen within 5 min of start (honest t0),
      // then each checkpoint once.
      const t = (now - startTs) / 60;
      const slices = benchRows.get(a.key) || {};
      let changed = false;
      for (const [label, m] of Object.entries(sliceMinutes(dur))) {
        if (slices[label] || t < m) continue;
        if (label === "t0") {
          if (t > 5) continue;
          if (other) { slices.t0 = sliceOf(state.win, t, state.facility ? state.facility.draw.pct : null); changed = true; continue; }
          const f0 = forecast({ getBin: binGetter(a.zone), kind: alertKind(a.event_id), snapNow: zNow, snap15: null, t: Math.max(t, 0), dur, zeroMomentum: true });
          slices.t0 = sliceOf(f0.win, t);
          if (f0.winRaw) { slices.t0_raw = sliceOf(f0.winRaw, t); slices.t0_v0 = sliceOf(f0.winV0, t); }
          const pa = state.pop_source ? popAdjusted(f0.win, state.pop, Math.max(t, 0)) : null;
          if (pa) slices.t0_pop = sliceOf(pa, t);
        } else if (t <= m + 5) {
          slices[label] = sliceOf(state.win_tree || state.win, t, state.facility ? state.facility.draw.pct : null); // #114: the tree's own number, not the one-faction override
          if (cutNow) {
            const c15 = z15 ? cutAwareSnap(z15, a.zone) : null;
            const fc = cutNow.cut.length || (c15 && c15.cut.length)
              ? forecast({ getBin: binGetter(a.zone), kind: kindNow, snapNow: cutNow.snap, snap15: c15 ? c15.snap : null, t, dur }).win : state.win_tree || state.win;
            slices[label + "_cut"] = sliceOf(fc, t);
          }
          if (state.win_raw) { slices[label + "_raw"] = sliceOf(state.win_raw, t); slices[label + "_v0"] = sliceOf(state.win_v0, t); }
          const pa = state.win_popadj;
          if (pa) slices[label + "_pop"] = sliceOf(pa, t);
        } else continue;
        changed = true;
      }
      if (changed && !degenerate) benchUp.push({ key: a.key, dur, slices: JSON.stringify(slices) });
      continue;
    }

    // Ended or canceled.
    const endTs = a.end.ts;
    // An alert that ended at/after its server went down (shutdown end): hold it until the
    // server is back and settled for BACK_GRACE_S, then the normal checks run (t721u).
    const sv = servers[a.world];
    const downFrom = sv && (sv.since || sv.down_from);
    if (holdFinals(servers, a.world, now) && downFrom && endTs >= downFrom - 600) {
      out.push({ ...base, status: "settling", end_ts: endTs, checks: 0, flags: ["maintenance_hold"] }); continue;
    }
    if (a.end.state === "canceled") { out.push({ ...base, status: "canceled", end_ts: endTs }); continue; }
    const final = { VS: a.end.vs, NC: a.end.nc, TR: a.end.tr };
    const finalOk = FACS.every((f) => final[f] !== null && final[f] !== undefined && Number.isFinite(+final[f]));
    // Cut short by a server crash / shutdown (t818s2880, thresholds in interrupt.js): ended 3+ min
    // early AND the server was seen down around the end or went silent right after it.
    // #114: facility (all 3 held) and score-race (10,000 points) alerts end early by design: not a crash.
    const earlyS = !other && isEarly(startTs, dur, endTs) ? endedEarlyS(startTs, dur, endTs) : 0;
    let earlyNote = null;
    if (earlyS) {
      const pf = prev && prev.flags ? JSON.parse(prev.flags) : [];
      const earlyFlag = `ended_early:${Math.round(earlyS / 60)}`;
      let why = pf.includes("maintenance_hold") || (sv && sv.down_from && endTs >= sv.down_from - 600 && (!sv.back || endTs <= sv.back)) ? "server_down" : null;
      if (!why && !pf.includes(earlyFlag)) {
        const fl = (await db.prepare(`SELECT world, ts FROM flip WHERE world IN (${WORLDS.join(",")}) AND zone IN (${ZONES.join(",")}) AND ts > ? AND ts <= ?`)
          .bind(endTs - SILENT_FROM_S, endTs + DECIDE_BY_S).all()).results || [];
        const v = silenceVerdict(fl.filter((r) => r.world === a.world).map((r) => r.ts), fl.filter((r) => r.world !== a.world).map((r) => r.ts), endTs, now);
        if (v === "wait") { out.push({ ...base, status: "settling", end_ts: endTs, checks: 0, flags: pf }); continue; }
        if (v === "silent") why = "server_silent";
        else earlyNote = [earlyFlag, ...(v === "unknown" ? ["silence_unknown"] : [])];   // server kept running: settles as normal
      }
      if (why) {
        out.push({ ...base, status: "interrupted", end_ts: endTs, checks: 3, final: finalOk ? final : null,
          flags: [...pf.filter((f) => f !== earlyFlag), `interrupted:${why}`, earlyFlag] });
        continue;
      }
    }
    // #67: finite scores are not enough. An ended row that sums far below 100 % is corrupt (frozen neutral regions):
    // hold the alert (no winner, votes given back), never settle on it and never fall back to a snapshot.
    const finalCorrupt = finalOk && base.kind === "territory" && finalSum(final) < FINAL_MIN_SUM;
    const checks = Math.min(3, 1 + Math.floor(Math.max(0, now - endTs) / 300));
    const flags = prev && prev.flags ? JSON.parse(prev.flags) : [];
    for (const f of earlyNote || []) if (!flags.includes(f)) flags.push(f);
    if (other) for (let i = flags.length - 1; i >= 0; i--) if (flags[i].startsWith("interrupted:")) flags.splice(i, 1);
    if (finalCorrupt && !flags.some((f) => f.startsWith("final_corrupt"))) flags.push(`final_corrupt:${finalSum(final).toFixed(1)}`);
    // Cross-check: our own last pre-end snapshot (never a post-end one).
    if (!flags.includes("checked") && other) flags.push("checked"); // facility counts / race points: no territory cross-check
    if (!flags.includes("checked")) {
      const pre = await latestSnap(db, a.world, endTs);
      const z = pre && pre.zones[String(a.zone)];
      if (z) {
        const terr = territory(z);
        const owned = terr.VS + terr.NC + terr.TR;
        if (neutralMatters(base.kind) && owned < 90) flags.push(`neutral_heavy:${owned.toFixed(1)}`);
        const sw = scoreWinner(terr);
        if (finalOk && sw !== scoreWinner(final)) flags.push(`snapshot_winner_${sw}`);
        if (endTs - pre.ts > 600) flags.push("snapshot_stale");
        flags.push("checked");
      }
    }
    // A corrupt map window AND a disagreeing snapshot: keep Census's winner on the
    // record, but give every vote back (we can't be sure who really won).
    if (flags.some((f) => f.startsWith("neutral_heavy")) && flags.some((f) => f.startsWith("snapshot_winner_")) && !flags.includes("votes_void")) flags.push("votes_void");
    // #135: an alert that ran well past its scheduled length (46685: 36.6 of 30 min) is logged so overruns show up in the data.
    if (endTs - startTs > dur * 60 + 60 && !flags.some((f) => f.startsWith("overrun:"))) flags.push(`overrun:${((endTs - startTs) / 60).toFixed(1)}`);
    const rec = { ...base, end_ts: endTs, final: finalOk ? final : null, checks, flags };
    // #77: a territory draw goes to Sudden Death (15 min kill race) straight away; show it as
    // such from its start row instead of "settling" on the frozen territory end for 10 minutes.
    if (checks < 3) { const sd0 = other ? null : findSuddenDeath(all, a, endTs); out.push({ ...rec, status: sd0 && !sd0.end ? "sudden_death" : "settling" }); continue; }
    // Census ended row without scores: fall back to our last pre-end snapshot when
    // it is clean (fresh, not neutral-heavy); otherwise unresolved (votes given back).
    const finalWinner = async () => {
      if (finalCorrupt) return null;
      if (finalOk) return { winner: scoreWinner(final), basis: "census_final" };
      if (!flags.includes("final_missing")) flags.push("final_missing");
      if (other) return null; // no snapshot fallback for non-territory scores
      const pre = await latestSnap(db, a.world, endTs);
      const z = pre && pre.zones[String(a.zone)];
      if (!z || endTs - pre.ts > 600) return null;
      const terr = territory(z);
      if (base.kind === "meltdown" ? liveZone(z).active < 3 : terr.VS + terr.NC + terr.TR < 90) return null;
      const w = scoreWinner(terr);
      return w === "draw" ? null : { winner: w, basis: "snapshot" };
    };
    const sd = other ? null : findSuddenDeath(all, a, endTs);
    let winner = null, basis = null;
    if (sd) {
      if (sd.end && sd.end.state === "ended") {
        const sdFinal = { VS: sd.end.vs, NC: sd.end.nc, TR: sd.end.tr };
        // the same corrupt-row hold for the sudden-death row (#67)
        if (base.kind !== "meltdown" && finalSum(sdFinal) < FINAL_MIN_SUM) {
          flags.push(`final_corrupt_sd:${finalSum(sdFinal).toFixed(1)}`);
          out.push({ ...rec, status: "unresolved" }); continue;
        }
        winner = scoreWinner(sdFinal); basis = "sudden_death";
      }
      else if (sd.end) {
        flags.push("sudden_death_canceled");
        const fw = await finalWinner();
        if (!fw) { out.push({ ...rec, status: "unresolved" }); continue; }
        ({ winner, basis } = fw);
      }
      else if (now > sd.start.ts + 45 * 60 && !holdFinals(servers, a.world, now)) { out.push({ ...rec, status: "unresolved" }); continue; }
      else { out.push({ ...rec, status: "sudden_death" }); continue; }
    } else {
      const fw = await finalWinner();
      if (!fw) { out.push({ ...rec, status: finalOk && !finalCorrupt ? "settling" : "unresolved" }); continue; }
      ({ winner, basis } = fw);
      if (winner === "draw" && now < endTs + 1200) { out.push({ ...rec, status: "settling" }); continue; }
    }
    out.push({ ...rec, status: "settled", winner, basis });
    settled++;
    const slices = benchRows.get(a.key);
    if (slices && flags.includes("degenerate")) {
      // #114: decided-at-start map, outside what the trees know: closed without a score.
      benchSettle.push(db.prepare("UPDATE bench SET winner=?, brier=NULL, settled_ts=? WHERE key=?").bind(winner, now, a.key));
    } else if (slices) {
      const b = {};
      if (FACS.includes(winner) || winner === "draw") for (const [k, p] of Object.entries(slices)) if (winner !== "draw" || p.draw != null) b[k] = Math.round(brier(p, winner) * 10000) / 10000;
      benchSettle.push(db.prepare("UPDATE bench SET winner=?, brier=?, settled_ts=? WHERE key=?").bind(winner, JSON.stringify(b), now, a.key));
    }
  }

  // 4) Write: alert upserts (only rows that changed), ticks, benchmark — one batch.
  // #114: "degenerate" survives every status change (settling rows build their own flags).
  for (const r of out) {
    const p = known.get(r.key);
    if (p && p.flags && p.flags.includes('"degenerate"') && !(r.flags || []).includes("degenerate")) r.flags = [...(r.flags || []), "degenerate"];
  }
  const changedRows = out.filter((r) => {
    const p = known.get(r.key);
    return !p || r.status === "live" || p.status !== r.status || (r.checks || 0) !== p.checks;
  }).map((r) => ({
    key: r.key, world: r.world, zone: r.zone, instance_id: r.instance_id, event_id: r.event_id, start_ts: r.start_ts, dur: r.dur,
    status: r.status, end_ts: r.end_ts || null, checks: r.checks || 0, winner: r.winner || null, basis: r.basis || null,
    final: r.final ? JSON.stringify(r.final) : null, flags: r.flags ? JSON.stringify(r.flags) : null,
    state: r.state ? JSON.stringify(r.state) : null, updated: now,
  }));
  const writes = [];
  if (changedRows.length) {
    const cols = ["key", "world", "zone", "instance_id", "event_id", "start_ts", "dur", "status", "end_ts", "checks", "winner", "basis", "final", "flags", "state", "updated"];
    writes.push(db.prepare(`INSERT INTO alert (${cols.join(", ")})
      SELECT ${cols.map((c) => `json_extract(value,'$.${c}')`).join(", ")} FROM json_each(?) WHERE true
      ON CONFLICT(key) DO UPDATE SET status=excluded.status, end_ts=excluded.end_ts, checks=excluded.checks,
        winner=excluded.winner, basis=excluded.basis, final=excluded.final, flags=excluded.flags,
        state=COALESCE(excluded.state, alert.state), updated=excluded.updated`).bind(JSON.stringify(changedRows)));
  }
  if (ticks.length) writes.push(bulkInsert(db, "tick", ["key", "ts", "t", "terr", "win"], ticks));
  if (fightRows.length) {
    try { await ensureFightTable(db); writes.push(bulkInsert(db, "fight", ["key", "ts", "t", "data"], fightRows)); report.fights = fightRows.length; }
    catch (e) { planSw.check(e); report.errors.push(`fight table: ${String(e && e.message).slice(0, 80)}`); }
  }
  if (benchUp.length) {
    writes.push(db.prepare(`INSERT INTO bench (key, dur, slices)
      SELECT json_extract(value,'$.key'), json_extract(value,'$.dur'), json_extract(value,'$.slices') FROM json_each(?) WHERE true
      ON CONFLICT(key) DO UPDATE SET slices=excluded.slices`).bind(JSON.stringify(benchUp)));
  }
  writes.push(...benchSettle);
  if (writes.length) await db.batch(writes);
  report.written = changedRows.length;

  // 4c) Settle votes on alerts that reached a final status (BonusCheques only).
  const toSettle = ((await db.prepare(`SELECT DISTINCT a.key, a.status, a.winner, a.flags FROM vote v JOIN alert a ON a.key = v.key
    WHERE v.status = 'open' AND a.status IN ('settled','canceled','unresolved','interrupted')`).all()).results) || [];
  if (toSettle.length) { await db.batch(settleStatements(db, toSettle, now)); report.votes_settled = toSettle.length; }

  // 4d) Public vote log: commit settlements, root finished days, stamp them with OpenTimestamps (votelog.js).
  try { report.votelog = await votelogTick(db, now); } catch (e) { report.votelog_error = String(e && e.message).slice(0, 200); }

  // 5) Daily pruning at 04:07 UTC: raw snapshots 30 days, flips 90 days,
  //    sign-in challenges (character + keyed IP hash) 1 day (#61, PRIVACY.md).
  const d = new Date(nowMs);
  if (d.getUTCHours() === 4 && d.getUTCMinutes() === 7) {
    await ensureAuthTables(db); // the link tables may not exist yet if nobody signed in since the deploy
    await ensureFightTable(db); // ⚔️ same for the fight table (no live alert since the deploy)
    await db.batch(pruneStatements(db, now));
  }

  report.metagame = mgRows.length;
  if (!(mg instanceof Error)) {
    const unk = unknownEvents(mg);
    if (unk.length) report.unknown_events = unk;
  }
  report.live = live;
  report.settled = settled;
  report.ms = Date.now() - t0;
  await setMeta(db, "last_cycle", report);
  // Errors from a world that is down for maintenance are not our delay (t721u).
  if (!report.errors.some((e) => !WORLDS.some((w) => servers[w].down && e.startsWith(`map w${w}:`)))) await setMeta(db, "last_ok", now);
  return report;
}

// ---------------------------------------------------------------- commander

const FAC_NAME = { 1: "VS", 2: "NC", 3: "TR" };

/**
 * AI Commander for one live alert (port of commander_live.py --json), stored in
 * alert.commander. Runs in its own invocation (see fanOutCommander) so its CPU
 * never counts against the odds/settlement cycle.
 */
export const AHEAD_CLOCK_MIN = 4;

/** 🏰 data/base-sides.json "bases" (Base sides job, base-sides.mjs) for the live capture chance, read at most every DATA_TTL_MS; null when unreachable. */
let sides = null, sidesAt = 0;
async function baseSidesOf(env, now = Date.now()) {
  if (now - sidesAt < DATA_TTL_MS) return sides;
  sidesAt = now;
  try { const r = await viaCache(env)(SITE + "base-sides.json", { signal: AbortSignal.timeout(3000) }); if (r.ok) sides = (await r.json()).bases || null; } catch {}
  return sides;
}

export async function commanderFor(env, key, nowMs = Date.now()) {
  const db = env.DB;
  const now = Math.floor(nowMs / 1000);
  const a = await db.prepare("SELECT key, world, zone, event_id, start_ts, dur, status, json_extract(state, '$.suspect') AS suspect, json_extract(state, '$.win') AS win, json_extract(state, '$.fights') AS fights, json_extract(state, '$.fights_live') AS fights_live, json_extract(state, '$.fights_at') AS fights_at, json_extract(state, '$.spawn_map') AS spawn_map FROM alert WHERE key=?").bind(key).first();
  if (!a || a.status !== "live") return { key, skipped: "not live" };
  if (OTHER_ALERTS[a.event_id]) return { key, skipped: "own orders in state" }; // #114: facility orders come with the state
  // Corrupt map window: keep the last good orders instead of computing from bad data.
  if (a.suspect && JSON.parse(a.suspect).length) return { key, skipped: "data suspect" };
  const lattice = latticeFor(a.zone);
  const r2f = regionMap(a.zone);
  if (!lattice || !r2f || !hasTree(a.zone)) return { key, skipped: "no lattice" };
  const [sNow, s15, fl] = await Promise.all([
    latestSnap(db, a.world, now), latestSnap(db, a.world, now - 900),
    db.prepare("SELECT ts, old, new, facility FROM flip WHERE world=? AND zone=? AND ts>=? ORDER BY ts").bind(a.world, a.zone, a.start_ts - 600).all(),
  ]);
  const meltdown = alertKind(a.event_id) === "meltdown";
  // Meltdowns: only the live zone exists for the commander (locked neutral regions dropped).
  const live = (z) => (z && meltdown ? liveZone(z).snap : z);
  const zNow = live(sNow && sNow.zones[String(a.zone)]);
  if (!zNow) return { key, skipped: "no snapshot" };
  const z15 = live(s15 && s15.zones[String(a.zone)]);
  const flips = ((fl && fl.results) || [])
    .map((r) => [r.ts, FAC_NAME[r.new], FAC_NAME[r.old], String(r.facility)])
    .filter((x) => x[1] && x[2] && x[1] !== x[2])
    .sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0) || (x[3] < y[3] ? -1 : x[3] > y[3] ? 1 : 0));
  const t0 = Date.now();
  const cmd = runCommander({
    world: a.world, zone: a.zone, startTs: a.start_ts, t: (now - a.start_ts) / 60, dur: a.dur,
    own: ownership(zNow, r2f), own15: z15 ? ownership(z15, r2f) : null, flips,
    lattice, pf: captureModel(a.zone), res: resistanceModel(a.zone), getBin: binGetter(a.zone),
  });
  if (!cmd) return { key, skipped: "empty ownership" };
  applyElimination(cmd);
  if (meltdown && a.win) {
    // Show the header's (cautious) Meltdown odds; the commander's own tree value stays in win_pct_raw.
    const w = JSON.parse(a.win);
    for (const f of FACS) if (cmd.factions[f] && w[f]) cmd.factions[f].win_pct = w[f].pct;
  }
  // Focus: one clear move per faction, up to two captures ahead, scored the way the game scores (cuts).
  try {
    const terrNow = territory(zNow), terr15 = z15 ? territory(z15) : terrNow;
    const pf = captureModel(a.zone);
    const own = ownership(zNow, r2f), holds = {};
    // Predicted heat: chance each front-line base changes hands in the next 10 min (src/heat.js).
    const heatMap = liveHeat({ model: heatModel(), own, lattice, flips, nowTs: Math.trunc(now), pf });
    const heat = (fid) => heatMap.get(String(fid)) || 0;
    // 🥶 pockets: our bases behind a chokepoint under attack (src/pockets.js). Not on Meltdowns (no cut rule there).
    const pk = meltdown ? { pockets: {}, frozen: null } : computePockets({ own, lattice, flips, nowTs: Math.trunc(now) });
    // 🎯 Live capture chance (#87, src/capture-live.js): the fitted map model, plus the ⚔️ fights rows
    // while the PC stream is live and fresh. Territory alerts only; without a fitted model the fixed chance.
    const tNow = Math.max(0, (now - a.start_ts) / 60);
    const fightsList = a.fights ? JSON.parse(a.fights) : null;
    const fightsFresh = !!a.fights_live && Number.isFinite(+a.fights_at) && now - +a.fights_at <= 300;
    const history = meltdown || !CAPTURE_LIVE.basemap ? null : await baseSidesOf(env);
    const capLive = meltdown ? null : liveChances({ model: CAPTURE_LIVE, own, lattice, flips, nowTs: Math.trunc(now), t: tNow, dur: a.dur, pf, fights: fightsList, fightsLive: fightsFresh, history });
    cmd.capture_live = capLive ? { variant: capLive.variant, fitted: CAPTURE_LIVE.fitted || null, pairs: capLive.p.size } : null;
    const focusArgs = {
      own, lattice, getBin: binGetter(a.zone), t: tNow, dur: a.dur,
      mom: Object.fromEntries(FACS.map((f) => [f, terrNow[f] - terr15[f]])),
      header: a.win ? JSON.parse(a.win) : null,
      pf: livePf(capLive, pf),
      nFac: meltdown ? Object.keys(zNow).length : undefined, noCuts: meltdown, holds, heat, frozen: pk.frozen,
    };
    // 🚐 Spawns (#87, owner 2026-10-31): live Sunderers / routers per base and faction from the PC stream.
    const spawnMap = fightsFresh && a.spawn_map ? JSON.parse(a.spawn_map) : null;
    const hasSpawns = !!(spawnMap && Object.keys(spawnMap).length);
    cmd.focus = focusPlan(focusArgs);
    // "Big squad" mode on the page: the same plan with the alert clock moved AHEAD_CLOCK_MIN on
    // (data age ~1 min + 3 min lookahead; same bases, no guessed flips). Backtest on 57 past alerts
    // (2026-10-26): attack came true 33.2% vs 31.9% for the plain plan. Same invocation, same row.
    try {
      cmd.focus_ahead = focusPlan({ ...focusArgs, t: focusArgs.t + AHEAD_CLOCK_MIN, holds: {} });
      cmd.ahead_min = AHEAD_CLOCK_MIN - 1;
    } catch { /* plain plan still stands */ }
    // Both modes (owner t691u): ATTACK orders from the plan aimed ahead, DEFEND orders from the
    // plan for now, only when the enemy took a base next to it (or it changed hands) in the last
    // UNDERWAY_MIN minutes. Backtest on the same 57 alerts (2026-10-26, CHANGELOG): attack came
    // true 30.8% Big / 28.9% Solo (was 33.2 / 30.5); defends on bases under attack held 70.0% /
    // 70.7% (old plans on those same bases: 67.5 / 67.7); switching unchanged.
    try {
      const atk = focusPlan({ ...focusArgs, t: focusArgs.t + AHEAD_CLOCK_MIN, holds: {}, only: "attack" });
      const dfn = focusPlan({ ...focusArgs, holds: {}, only: "defend" });
      const underway = underwayCheck({ own, lattice, flips, nowTs: Math.trunc(now) });
      cmd.focus_mix = mixPlan(atk, dfn, underway);
      // 🚐 Solo (owner 2026-10-31): a lone player can only reach an attack through a public spawn,
      // so Solo attacks only bases where our faction has a live Sunderer or router (squad beacons,
      // Valkyries and Galaxies need a squad). Defends need none (the base's own spawn room).
      // No spawn data (stream off, governor dropped spawn XP): Solo uses the plain mix.
      if (hasSpawns) {
        const gate = (f, fid) => { const q = spawnMap[String(fid)] && spawnMap[String(fid)][f]; return !!(q && PUBLIC_SPAWNS.some((k) => q[k] > 0)); };
        const atkS = focusPlan({ ...focusArgs, t: focusArgs.t + AHEAD_CLOCK_MIN, holds: {}, only: "attack", allowAttack: gate });
        cmd.focus_solo = mixPlan(atkS, dfn, underway);
        for (const f of FACS) if (cmd.focus_solo[f] && cmd.focus_solo[f].quiet && cmd.focus_mix[f] && !cmd.focus_mix[f].quiet) cmd.focus_solo[f].nospawn = true;
      }
    } catch { /* older plans still stand */ }
    // 🔥 Heat mode (owner t692u): no alert math, just the hottest fight per faction (src/heatmode.js).
    // Same flips, same row: no extra reads or writes. Hottest pick still had a fight at or next to
    // it 5 min after it was heard 39.6% of the time (random front-line base: 32.5%), 57 alerts.
    try { cmd.focus_heat = heatPlan({ own, lattice, flips, nowTs: Math.trunc(now) }); } catch { /* other plans still stand */ }
    // 🚐 Every attack order carries the attacker's live spawn options at its target ({su, ro, be, ga, sv, de}).
    if (hasSpawns) {
      const fidOfName = new Map(Object.entries(lattice.names).map(([fid, n]) => [n, fid]));
      const mark = (plan) => { for (const f of FACS) { const p = plan && plan[f]; if (!p) continue;
        for (const x of [p.focus, ...(p.backups || [])]) { if (!x || !["take", "plan", "spoil", "push"].includes(x.kind)) continue;
          const fid = fidOfName.get(x.bases && x.bases[0]); const q = fid != null && spawnMap[String(fid)] && spawnMap[String(fid)][f]; x.spawn = q || null; } } };
      for (const k of ["focus", "focus_ahead", "focus_mix", "focus_solo", "focus_heat"]) mark(cmd[k]);
    }
    // "All moves" defend list on the same cut-aware win drop as the focus (#63).
    for (const f of FACS) for (const p of pk.pockets[f] || []) { const h = holds[f] && holds[f].get(p.cp_fid); p.hold_drop = h ? Math.round(Math.max(0, h.loss) * 10) / 10 : null; }
    cmd.pockets = pk.pockets;
    const def = cutAwareDefends({ holds, own, lattice, flips, nowTs: Math.trunc(now), res: resistanceModel(a.zone), heat });
    for (const f of FACS) if (cmd.factions[f] && def[f]) cmd.factions[f].defend = def[f];
    // Attack list: same order rule (value first, predicted heat between equal ones); rows carry pheat (%).
    const fidOf = new Map(Object.entries(lattice.names).map(([fid, n]) => [n, fid]));
    for (const f of FACS) {
      const x = cmd.factions[f]; if (!x) continue;
      // Warpgates can't be captured: never an order.
      if (x.attack) x.attack = x.attack.filter((r) => !/warpgate/i.test(r.name || ""));
      if (x.defend) x.defend = x.defend.filter((r) => !/warpgate/i.test(r.name || ""));
      for (const r of [...(x.attack || []), ...(x.defend || [])]) r.pheat = Math.round(heat(fidOf.get(r.name)) * 100);
      (x.attack || []).sort((u, v) => (Math.abs((v.win_gain || 0) - (u.win_gain || 0)) >= 0.5 ? (v.win_gain || 0) - (u.win_gain || 0) : 0) || ((v.cut_severs || 0) - (u.cut_severs || 0)) || v.pheat - u.pheat);
    }
  } catch (e) { cmd.focus_error = String(e && e.message || e).slice(0, 200); }
  cmd.source = "worker";
  await db.prepare("UPDATE alert SET commander=?, commander_ts=? WHERE key=? AND status='live'").bind(JSON.stringify(cmd), now, key).run();
  return { key, ok: true, ms: Date.now() - t0, flips: flips.length };
}

/** One separate Worker invocation per key via the SELF service binding (inline without one). */
async function fanOut(env, path, fn, keys, nowMs) {
  if (!keys || !keys.length) return [];
  if (!env.SELF) return Promise.all(keys.map((k) => fn(env, k, nowMs).catch((e) => ({ key: k, error: String(e && e.message || e) }))));
  return Promise.all(keys.map(async (k) => {
    try {
      const r = await env.SELF.fetch(new Request(`https://ps2-oracle/internal/${path}`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Oracle-Key": env.ORACLE_KEY || "" }, body: JSON.stringify({ key: k }),
      }));
      return r.ok ? await r.json() : { key: k, error: `status ${r.status}` };
    } catch (e) { return { key: k, error: String(e && e.message || e) }; }
  }));
}
export const fanOutCommander = (env, keys, nowMs = Date.now()) => fanOut(env, "commander", commanderFor, keys, nowMs);
export const fanOutArchive = (env, keys, nowMs = Date.now()) => fanOut(env, "archive", archiveAlert, keys, nowMs);

// ---------------------------------------------------------------- Honu bridge

const POP_MAX_AGE_S = 15 * 60;       // population older than this is not used
const RADAR_RECHECK_S = 3 * 86400;   // PS2 Radar answers are reused for 3 days
const REPORT_RETRY_S = 240, REPORT_MAX_ATTEMPTS = 12, REPORT_WINDOW_S = 6 * 3600;

/** Work for the oracle-honu Actions job: live zones needing population, settled alerts needing reports. */
export async function honuQueue(db, now) {
  const live = ((await db.prepare("SELECT key, world, zone FROM alert WHERE status='live'").all()).results) || [];
  const reports = ((await db.prepare(
    `SELECT a.key, a.world, a.zone, a.instance_id, a.start_ts, a.end_ts, a.dur FROM alert a LEFT JOIN report r ON r.key = a.key
     WHERE a.status IN ('settled','interrupted') AND a.end_ts > ? AND (r.key IS NULL OR (r.status != 'ok' AND r.attempts < ? AND r.ts < ?))
     ORDER BY a.end_ts DESC LIMIT 5`).bind(now - REPORT_WINDOW_S, REPORT_MAX_ATTEMPTS, now - REPORT_RETRY_S).all()).results) || [];
  return { pop: live, reports };
}

/**
 * Results from the oracle-honu job:
 *   pop:     [{world, zone, vs, nc, tr, ns}]                (Honu population/{world}/zones)
 *   reports: [{key, status: ok|pending|error, report?, err?}] (outliers.js output)
 *   radar:   [{cid, entry}]                                   (radar.mjs radarEntry)
 */
export async function honuIngest(db, body, now) {
  const writes = [];
  const pop = (Array.isArray(body.pop) ? body.pop : []).filter((p) => Number.isInteger(+p.world) && Number.isInteger(+p.zone))
    .map((p) => ({ world: +p.world, zone: +p.zone, ts: now, vs: +p.vs || 0, nc: +p.nc || 0, tr: +p.tr || 0, ns: +p.ns || 0 }));
  if (pop.length) writes.push(bulkInsert(db, "pop", ["world", "zone", "ts", "vs", "nc", "tr", "ns"], pop));
  let reports = 0;
  for (const r of (Array.isArray(body.reports) ? body.reports : []).slice(0, 20)) {
    if (!r || typeof r.key !== "string") continue;
    const rep = r.status === "ok" && r.report && typeof r.report === "object" ? r.report : null;
    const status = rep ? "ok" : r.status === "error" ? "error" : "pending";
    writes.push(db.prepare(
      `INSERT INTO report (key, status, attempts, ts, players, flagged, confirmed, faction, outliers, err) VALUES (?,?,1,?,?,?,?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET status=excluded.status, attempts=report.attempts+1, ts=excluded.ts, players=excluded.players,
         flagged=excluded.flagged, confirmed=excluded.confirmed, faction=excluded.faction, outliers=excluded.outliers, err=excluded.err`)
      .bind(r.key, status, now, rep ? +rep.players || 0 : null, rep ? +rep.flagged || 0 : null, rep ? +rep.confirmed || 0 : null,
        rep ? JSON.stringify(rep.faction || null) : null, rep ? JSON.stringify((rep.outliers || []).slice(0, 20)) : null,
        rep ? null : String(r.err || "").slice(0, 300)));
    reports++;
  }
  let radar = 0;
  for (const x of (Array.isArray(body.radar) ? body.radar : []).slice(0, 50)) {
    if (!x || !/^\d{5,25}$/.test(String(x.cid)) || !x.entry) continue;
    writes.push(db.prepare("INSERT INTO radar (cid, ts, entry) VALUES (?,?,?) ON CONFLICT(cid) DO UPDATE SET ts=excluded.ts, entry=excluded.entry")
      .bind(String(x.cid), now, JSON.stringify(x.entry)));
    radar++;
  }
  if (writes.length) await db.batch(writes);
  await setMeta(db, "last_honu", { ts: now, pop: pop.length, reports, radar, errors: Array.isArray(body.errors) ? body.errors.slice(0, 10) : [] });
  return { ok: true, pop: pop.length, reports, radar };
}

// ---------------------------------------------------------------- API

const parseRow = (r) => ({
  key: r.key, world: r.world, world_name: WORLD_NAMES[r.world] || String(r.world),
  zone: r.zone, zone_name: ZONE_NAMES[r.zone] || String(r.zone),
  instance_id: r.instance_id, event_id: r.event_id, kind: kindOf(r.event_id), start_ts: r.start_ts, dur: r.dur,
  status: r.status, end_ts: r.end_ts, checks: r.checks, winner: r.winner, basis: r.basis,
  final: r.final ? JSON.parse(r.final) : null,
  flags: r.flags ? JSON.parse(r.flags).filter((f) => f !== "checked") : [],
  state: r.state ? JSON.parse(r.state) : null,
  commander: r.commander ? JSON.parse(r.commander) : null, commander_ts: r.commander_ts || null,
  report: r.r_status ? { status: r.r_status, players: r.r_players, flagged: r.r_flagged, confirmed: r.r_confirmed,
    faction: r.r_faction ? JSON.parse(r.r_faction) : null } : null,
});
const REPORT_COLS = "r.status AS r_status, r.players AS r_players, r.flagged AS r_flagged, r.confirmed AS r_confirmed, r.faction AS r_faction";

function authed(request, env) {
  const key = typeof env.ORACLE_KEY === "string" ? env.ORACLE_KEY : "";
  return !!key && safeEqual(request.headers.get("X-Oracle-Key") || "", key);
}

async function handle(request, env) {
  const url = new URL(request.url);
  const db = env.DB;
  const now = Math.floor(Date.now() / 1000);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Oracle-Key",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Max-Age": "86400" } });
  }
  if (url.pathname.startsWith("/auth/")) return handleAuth(request, env, url, json, now);
  if (url.pathname.startsWith("/vote/")) return handleVote(request, env, url, json, now);
  if (url.pathname === "/votelog" || url.pathname.startsWith("/votelog/")) return handleVotelog(request, env, url);
  if (url.pathname.startsWith("/privacy/")) return handlePrivacy(request, env, url, json, now, authed);

  if (url.pathname === "/" || url.pathname === "/health") {
    await planSw.get(env); // a fresh isolate would otherwise report the default "free"
    const last = await getMeta(db, "last_cycle");
    const lastOk = await getMeta(db, "last_ok");
    const ageS = last ? now - last.ts : null;
    const lastCmd = await getMeta(db, "last_commander");
    const lastHonu = await getMeta(db, "last_honu");
    return json({ ok: ageS !== null && ageS < 180, service: "ps2-oracle", now, plan: planSw.state(), servers: last ? serversHint(last.servers) : null, sched: last ? last.sched || null : null, last_cycle_age_s: ageS, last_ok_age_s: lastOk ? now - lastOk : null, last_cycle: last, last_commander: lastCmd, last_honu: lastHonu }, 200, { "Cache-Control": "no-store" });
  }

  // Manual kick + diagnostics, key only (security 2026-12-17): runs one
  // cycle now unless one ran in the last 50 s.
  if (url.pathname === "/cycle") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403, { "Cache-Control": "no-store" });
    const last = await getMeta(db, "last_cycle");
    if (last && now - last.ts < 50) return json({ skipped: "recent cycle", age_s: now - last.ts, last_cycle: last }, 429, { "Cache-Control": "no-store" });
    const t = Date.now();
    try {
      const report = await runCycle(env, Date.now());
      const commander = await fanOutCommander(env, report.live_keys);
      return json({ ran: true, wall_ms: Date.now() - t, report, commander }, 200, { "Cache-Control": "no-store" });
    } catch (e) {
      return json({ ran: false, error: "cycle_failed" }, 500, { "Cache-Control": "no-store" });
    }
  }

  if (url.pathname === "/crash") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403, { "Cache-Control": "no-store" });
    return json({ last_crash: await getMeta(db, "last_crash"), cron_seen: await getMeta(db, "cron_seen") }, 200, { "Cache-Control": "no-store" });
  }

  if (url.pathname === "/locate") return handleLocate(request, env, url, json, now);

  if (url.pathname === "/live") {
    const [res, last, lastOk, lastCmd] = await Promise.all([
      db.prepare(`SELECT a.*, ${REPORT_COLS} FROM alert a LEFT JOIN report r ON r.key = a.key WHERE a.status IN ('live','settling','sudden_death') OR (a.end_ts IS NOT NULL AND a.end_ts > ?) ORDER BY a.start_ts DESC`).bind(now - 3 * 3600).all(),
      getMeta(db, "last_cycle"), getMeta(db, "last_ok"), getMeta(db, "last_commander"),
    ]);
    const rows = (res && res.results) || [];
    // Cycle hint: lets the page fetch right after the next cycle lands (and drop its /health poll).
    const cycle = last ? { ts: last.ts, ms: last.ms ?? null, age_s: now - last.ts, ok_age_s: lastOk ? now - lastOk : null,
      errors: (last.errors || []).length, commander_ts: lastCmd ? lastCmd.ts : null, servers: serversHint(last.servers), sched: last.sched || null,
      other: last.other || null, patch: last.patch || null } : null;
    return json({ now, worlds: WORLD_NAMES, alerts: rows.map(parseRow), cycle });
  }

  if (url.pathname === "/alert/frames") {
    // Map replay for the "Win chance over time" scrub: base owners minute by minute
    // (stored map snapshots, kept 30 days). First frame is complete, later frames
    // carry only the bases that changed ({fid: "VS"|"NC"|"TR"|null}).
    const key = url.searchParams.get("key") || "";
    const a = await db.prepare("SELECT world, zone, start_ts, dur, status, end_ts FROM alert WHERE key=?").bind(key).first();
    if (!a) return json({ error: "not_found" }, 404);
    const frames = await alertFrames(db, a);
    const final = a.status !== "live" && a.status !== "settling" && a.status !== "sudden_death";
    return json({ key, start_ts: a.start_ts, dur: a.dur, frames }, 200, { "Cache-Control": final ? "public, max-age=86400" : "no-store" });
  }

  if (url.pathname === "/alert") {
    const key = url.searchParams.get("key") || "";
    const r = await db.prepare(`SELECT a.*, ${REPORT_COLS} FROM alert a LEFT JOIN report r ON r.key = a.key WHERE a.key=?`).bind(key).first();
    if (!r) return json({ error: "not_found" }, 404);
    const rep = await db.prepare("SELECT outliers FROM report WHERE key=? AND status='ok'").bind(key).first();
    const ticks = ((await db.prepare("SELECT ts, t, terr, win FROM tick WHERE key=? ORDER BY ts").bind(key).all()).results || [])
      .map((x) => ({ ts: x.ts, t: x.t, terr: JSON.parse(x.terr), win: JSON.parse(x.win) }));
    const bench = await db.prepare("SELECT * FROM bench WHERE key=?").bind(key).first();
    return json({ alert: parseRow(r), ticks, bench: bench ? { slices: JSON.parse(bench.slices), brier: bench.brier ? JSON.parse(bench.brier) : null } : null,
      outliers: rep && rep.outliers ? JSON.parse(rep.outliers) : null });
  }

  if (url.pathname === "/history") {
    const days = Math.min(30, Math.max(1, +url.searchParams.get("days") || 7));
    const rows = (await db.prepare(`SELECT a.key, a.world, a.zone, a.instance_id, a.event_id, a.start_ts, a.dur, a.status, a.end_ts, a.checks, a.winner, a.basis, a.final, a.flags, NULL AS state, NULL AS commander, ${REPORT_COLS} FROM alert a LEFT JOIN report r ON r.key = a.key WHERE a.start_ts > ? AND a.status IN ('settled','canceled','unresolved','interrupted') ORDER BY a.start_ts DESC`).bind(now - days * 86400).all()).results || [];
    // #114: decided-at-start alerts never count (their bench row is closed with brier NULL; the
    // flag test also drops one scored before the guard existed).
    const bench = (await db.prepare(`SELECT b.key, b.dur, b.slices, b.winner, b.brier, a.event_id FROM bench b LEFT JOIN alert a ON a.key = b.key
      WHERE b.settled_ts IS NOT NULL AND b.brier IS NOT NULL AND COALESCE(a.flags, '') NOT LIKE '%"degenerate"%'`).all()).results || [];
    const agg = {};
    for (const b of bench) {
      const br = JSON.parse(b.brier);
      for (const [k, v] of Object.entries(br)) {
        // #114: facility / aerial / pressure alerts are their own pools, never mixed into the territory ones.
        const pool = OTHER_ALERTS[b.event_id] ? OTHER_ALERTS[b.event_id].type : `${b.dur}`;
        const g = (agg[pool] ||= {});
        const s = (g[k] ||= { n: 0, sum: 0 });
        s.n++; s.sum += v;
      }
    }
    const summary = {};
    for (const [dur, g] of Object.entries(agg)) summary[dur] = Object.fromEntries(Object.entries(g).map(([k, s]) => [k, { n: s.n, brier: Math.round((s.sum / s.n) * 10000) / 10000 }]));
    return json({ now, alerts: rows.map(parseRow), benchmark: summary, uniform: 0.2222 });
  }

  if (url.pathname === "/export") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const world = +url.searchParams.get("world");
    const zone = +url.searchParams.get("zone");
    const since = +url.searchParams.get("since") || now - 3 * 3600;
    const snaps = ((await db.prepare("SELECT ts, zones FROM snap WHERE world=? AND ts>=? ORDER BY ts").bind(world, since - 1800).all()).results || [])
      .map((r) => ({ ts: r.ts, facilities: JSON.parse(r.zones)[String(zone)] || null })).filter((r) => r.facilities);
    const metagame = (await db.prepare("SELECT * FROM metagame WHERE world=? AND ts>=? ORDER BY ts").bind(world, since - 6 * 3600).all()).results || [];
    const flips = (await db.prepare("SELECT * FROM flip WHERE world=? AND zone=? AND ts>=? ORDER BY ts").bind(world, zone, since - 1800).all()).results || [];
    return json({ world, zone, snaps, metagame, flips }, 200, { "Cache-Control": "no-store" });
  }

  if (url.pathname === "/internal/archive" && request.method === "POST") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const body = (await readJsonCapped(request, 16384)).body;
    if (!body || typeof body.key !== "string") return json({ error: "bad_request" }, 400);
    return json(await archiveAlert(env, body.key), 200, { "Cache-Control": "no-store" });
  }

  // ---- Archive (second D1 database): finished alerts kept for good ----
  if (url.pathname === "/archive" && env.ARCHIVE) {
    const r = await env.ARCHIVE.prepare("SELECT data FROM alert_archive WHERE key=?").bind(url.searchParams.get("key") || "").first();
    if (!r) return json({ error: "not_found" }, 404);
    return new Response(r.data, { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400" } });
  }
  if (url.pathname === "/archive/list" && env.ARCHIVE) {
    const before = +url.searchParams.get("before") || 4e9;
    const limit = Math.min(500, Math.max(1, +url.searchParams.get("limit") || 200));
    const src = url.searchParams.get("source");
    const rows = (await env.ARCHIVE.prepare(`SELECT key, source, world, zone, instance_id, event_id, start_ts, dur, winner, basis, bytes FROM alert_archive
      WHERE start_ts < ? ${src ? "AND source = ?" : ""} ORDER BY start_ts DESC LIMIT ?`).bind(...(src ? [before, src, limit] : [before, limit])).all()).results || [];
    // Totals read every row of the archive (D1 row reads are the free plan's scarce budget): first page only.
    const tot = url.searchParams.has("before") ? null
      : await env.ARCHIVE.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bytes),0) AS bytes FROM alert_archive").first();
    return json({ total: tot ? tot.n : null, total_bytes: tot ? tot.bytes : null, alerts: rows }, 200, { "Cache-Control": "public, max-age=60" });
  }
  if (url.pathname === "/archive/ingest" && request.method === "POST" && env.ARCHIVE) {
    // Backfill (e.g. PS2Alerts history) from a GitHub Actions job; never overwrites the Worker's own bundles.
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const capped = await readJsonCapped(request, 8 * 1024 * 1024);
    if (capped.tooLarge) return json({ error: "body_too_large" }, 413);
    const body = capped.body;
    const list = Array.isArray(body && body.bundles) ? body.bundles.slice(0, 20) : [];
    const res = [];
    for (const b of list) {
      if (!validBundle(b)) { res.push({ key: b && b.key, error: "invalid" }); continue; }
      const own = await env.ARCHIVE.prepare("SELECT source FROM alert_archive WHERE key=?").bind(b.key).first();
      if (own && own.source === "worker") { res.push({ key: b.key, skipped: "worker bundle exists" }); continue; }
      res.push({ key: b.key, ok: true, bytes: await putBundle(env.ARCHIVE, b, now) });
    }
    return json({ results: res }, 200, { "Cache-Control": "no-store" });
  }

  if (url.pathname === "/internal/commander" && request.method === "POST") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const body = (await readJsonCapped(request, 16384)).body;
    if (!body || typeof body.key !== "string") return json({ error: "bad_request" }, 400);
    return json(await commanderFor(env, body.key), 200, { "Cache-Control": "no-store" });
  }

  // ---- Honu bridge (Honu's API answers GitHub Actions, not Cloudflare's network) ----
  if (url.pathname === "/honu/pending") {
    const q = await honuQueue(db, now);
    return json({ pending: q.pop.length + q.reports.length > 0, pop: q.pop.length, reports: q.reports.length }, 200, { "Cache-Control": "no-store" });
  }
  if (url.pathname === "/honu/queue") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const q = await honuQueue(db, now);
    return json({ now, ...q }, 200, { "Cache-Control": "no-store" });
  }
  if (url.pathname === "/honu/radar") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const cids = (url.searchParams.get("cids") || "").split(",").filter((c) => /^\d{5,25}$/.test(c)).slice(0, 50);
    const out = {};
    for (const cid of cids) {
      const r = await db.prepare("SELECT ts, entry FROM radar WHERE cid=? AND ts>?").bind(cid, now - RADAR_RECHECK_S).first();
      if (r) out[cid] = JSON.parse(r.entry);
    }
    const dayStart = now - (now % 86400);
    const looked = await db.prepare("SELECT COUNT(*) AS n FROM radar WHERE ts>=?").bind(dayStart).first();
    return json({ radar: out, looked_today: (looked && looked.n) || 0 }, 200, { "Cache-Control": "no-store" });
  }
  if (url.pathname === "/honu/ingest" && request.method === "POST") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const capped = await readJsonCapped(request, 2 * 1024 * 1024);
    if (capped.tooLarge) return json({ error: "body_too_large" }, 413);
    const body = capped.body;
    if (!body || typeof body !== "object") return json({ error: "bad_request" }, 400);
    return json(await honuIngest(db, body, now), 200, { "Cache-Control": "no-store" });
  }

  if (url.pathname === "/commander" && request.method === "POST") {
    if (!authed(request, env)) return json({ error: "forbidden" }, 403);
    const capped = await readJsonCapped(request, 256 * 1024);
    if (capped.tooLarge) return json({ error: "body_too_large" }, 413);
    const body = capped.body;
    if (!body || typeof body.key !== "string" || !body.commander || typeof body.commander !== "object") return json({ error: "bad_request" }, 400);
    const s = JSON.stringify(body.commander);
    if (s.length > 200000) return json({ error: "too_large" }, 413);
    const r = await db.prepare("UPDATE alert SET commander=?, commander_ts=? WHERE key=? AND status='live'").bind(s, now, body.key).run();
    return json({ ok: true, updated: r.meta.changes }, 200, { "Cache-Control": "no-store" });
  }

  return json({ error: "not_found" }, 404);
}

export default {
  async scheduled(event, env, ctx) {
    // Breadcrumb before any work: tells a cron that never fires apart from one that dies mid-run.
    try { await setMeta(env.DB, "cron_seen", { ts: Math.floor(Date.now() / 1000), cron: event.cron }); } catch {}
    ctx.waitUntil(runCycle(env, event.scheduledTime || Date.now()).then(async (rep) => {
      const res = await fanOutCommander(env, rep.live_keys);
      if (res.length) await setMeta(env.DB, "last_commander", { ts: Math.floor(Date.now() / 1000), results: res });
      // Archive one finished alert per minute (own invocation; catches up on its own).
      if (env.ARCHIVE) {
        // Recent alerts only (index range); once a day at 04:07 UTC, everything, to catch stragglers.
        const t = new Date(event.scheduledTime || Date.now());
        const all = t.getUTCHours() === 4 && t.getUTCMinutes() === 7;
        const k = await nextToArchive(env.DB, all ? 0 : Math.floor(t.getTime() / 1000) - 2 * 86400);
        if (k) await setMeta(env.DB, "last_archive", { ts: Math.floor(Date.now() / 1000), result: (await fanOutArchive(env, [k]))[0] });
      }
    }).catch(async (e) => {
      planSw.check(e); // 🔀 a free-tier limit (card gone, account back on free): stop the paid extras at once
      try { await setMeta(env.DB, "last_crash", { ts: Math.floor(Date.now() / 1000), error: String(e && e.stack || e) }); } catch {}
    }));
  },
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch (e) { planSw.check(e); return json({ error: "internal", detail: String(e && e.message || e) }, 500); }
  },
};
