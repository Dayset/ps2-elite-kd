// ps2-oracle Worker: full alert lifecycle against a real SQLite D1 stand-in and
// a fake Census. Covers: map/metagame/flip storage, live state + ticks +
// benchmark slices, settlement from Census final scores at +10 min, sudden
// death deciding a draw, the snapshot cross-check flag, and the read API.
// Needs node:sqlite (Node >= 22.5); skipped otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let sqlite = null;
try { sqlite = await import("node:sqlite"); } catch {}
const skip = !sqlite && "node:sqlite unavailable (needs Node >= 22.5)";

const SCHEMA = readFileSync(new URL("../oracle-worker/schema.sql", import.meta.url), "utf8");

const ARCHIVE_SCHEMA = readFileSync(new URL("../oracle-worker/archive-schema.sql", import.meta.url), "utf8");

function fakeD1(schema = SCHEMA) {
  const db = new sqlite.DatabaseSync(":memory:");
  db.exec(schema);
  let queries = 0;
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async first() { queries++; return db.prepare(sql).get(...args) ?? null; },
    async all() { queries++; return { results: db.prepare(sql).all(...args) }; },
    async run() { queries++; const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    _exec() { queries++; const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return {
    raw: db,
    get queries() { return queries; },
    reset() { queries = 0; },
    prepare: (sql) => stmt(sql),
    async batch(list) { db.exec("BEGIN"); try { const r = list.map((s) => s._exec()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
  };
}

// Hossin regions from the real model so owners/territory are realistic.
const R2F = JSON.parse(readFileSync(new URL("../oracle/backend/hossin_region_to_facility.json", import.meta.url), "utf8"));
const REGIONS = Object.keys(R2F);

function mapJson(shares) {
  // shares: {1: n VS, 2: n NC, 3: n TR}, rest neutral
  const rows = [];
  let i = 0;
  for (const [fac, n] of Object.entries(shares)) for (let k = 0; k < n; k++) rows.push({ RowData: { RegionId: REGIONS[i++], FactionId: fac } });
  while (i < REGIONS.length) rows.push({ RowData: { RegionId: REGIONS[i++], FactionId: "0" } });
  return { map_list: [{ ZoneId: "4", Regions: { Row: rows } }], returned: 1 };
}

function installCensus(state) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    let body;
    if (u.includes("/map/")) {
      const w = +new URL(u).searchParams.get("world_id");
      body = w === 1 ? mapJson(state.map) : { map_list: [], returned: 0 };
    } else if (u.includes("type=METAGAME")) {
      body = { world_event_list: state.metagame, returned: state.metagame.length };
    } else if (u.includes("type=FACILITY")) {
      body = { world_event_list: state.flips, returned: state.flips.length };
    } else if (u.includes("wt.honu.pw/api/realtime-alert")) {
      body = state.realtime || [];
    } else if (u.includes("/participants")) {
      if (!state.participants) return new Response("not finished", { status: 400 });
      body = state.participants;
    } else if (u.includes("ps2radar.com/api/v1/players/")) {
      state.radarCalls = (state.radarCalls || 0) + 1;
      if (u.endsWith("/5428010618035300002")) return new Response("{}", { status: 404 });
      body = { player: { name: "Ace", character_id: "5428010618035300001", classification: { tier: "suspect", label: "Suspect" }, model: { tier: "blatant", blatant: true, sus_score: 91 } } };
    } else if (u.includes("wt.honu.pw/api/population/")) {
      // Honu: camelCase list; zoneID may carry instance bits above 16.
      body = state.honu ? [{ worldID: 1, zoneID: (3 << 16) | 4, timestamp: "2026-10-18T06:00:00Z", total: 300, vs: 150, nc: 90, tr: 50, ns: 10 },
        { worldID: 1, zoneID: 2, total: 5, vs: 1, nc: 2, tr: 2, ns: 0 }] : [];
      if (state.honuDown) return new Response("down", { status: 503 });
    } else throw new Error("unexpected " + u);
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

const mg = (instance, event, stateName, ts, vs = 30, nc = 30, tr = 30, world = 1, zone = 4) => ({
  event_type: "MetagameEvent", world_id: String(world), zone_id: String(zone), instance_id: String(instance),
  metagame_event_id: String(event), metagame_event_state_name: stateName, timestamp: String(ts),
  faction_vs: String(vs), faction_nc: String(nc), faction_tr: String(tr),
});

test("full alert lifecycle: live → settling → settled from Census final scores", { skip }, async () => {
  const { runCycle, honuIngest, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB, ORACLE_KEY: "k" };
  const T0 = 1_792_300_000;
  // Population arrives from the oracle-honu Actions job via /honu/ingest.
  const feedPop = (ts) => honuIngest(DB, { pop: [{ world: 1, zone: 4, vs: 150, nc: 90, tr: 50, ns: 10 }] }, ts);
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [], flips: [], honu: true };
  installCensus(census);

  // Pre-alert minute (for 15-min momentum), then the alert starts.
  await runCycle(env, (T0 - 1200) * 1000);
  census.metagame = [mg(500, 153, "started", T0)];
  census.flips = [{ event_type: "FacilityControl", world_id: "1", zone_id: "4", facility_id: "261000", faction_old: "2", faction_new: "1", duration_held: "300", timestamp: String(T0 + 30), outfit_id: "1" },
    { event_type: "FacilityControl", world_id: "1", zone_id: "4", facility_id: "262000", faction_old: "3", faction_new: "3", timestamp: String(T0 + 40) }];
  await feedPop(T0 + 30);
  DB.reset();
  let rep = await runCycle(env, (T0 + 60) * 1000);
  assert.equal(rep.live, 1, JSON.stringify(rep));
  assert.ok(DB.queries <= 50, `D1 queries per run: ${DB.queries}`);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM flip").get().n, 1, "defense (old==new) is not a flip");

  // Mid-alert: VS surges.
  census.map = { 1: 50, 2: 20, 3: 18 };
  for (const m of [15, 30, 31, 60]) { await feedPop(T0 + m * 60 - 120); await runCycle(env, (T0 + m * 60) * 1000); }
  const live = await (await worker.fetch(new Request("https://x/live"), env)).json();
  assert.equal(live.alerts.length, 1);
  const a = live.alerts[0];
  assert.equal(a.key, "1-4-500");
  assert.equal(a.world_name, "Osprey");
  assert.equal(a.status, "live");
  assert.equal(a.state.leader, "VS");
  assert.ok(a.state.win.VS.pct > 50, JSON.stringify(a.state.win));
  assert.equal(Object.keys(a.state.owners).length, 88);
  const bench = JSON.parse(DB.raw.prepare("SELECT slices FROM bench").get().slices);
  assert.deepEqual(Object.keys(bench).sort(), ["t0", "t0_pop", "t30", "t30_cut", "t30_pop", "t60", "t60_cut"], "pop blend logged until t60, where its weight hits 0; cut-aware variant at the checkpoints");
  assert.deepEqual(a.state.pop, { VS: 150, NC: 90, TR: 50 }, "Honu zone id masked to 4");
  assert.equal(a.state.pop_source, "honu");
  assert.equal(a.kind, "territory");
  assert.ok(DB.raw.prepare("SELECT COUNT(*) n FROM pop").get().n >= 4);

  // A voter backed TR with 100 BonusCheques for 250 back (credited by the cycle when it settles).
  DB.raw.prepare("INSERT INTO wallet (cid, balance, created, last_auto_at) VALUES ('5428010618035300777', 900, 0, 0)").run();
  DB.raw.prepare(`INSERT INTO vote (id, cid, key, outcome, amount, fee, net, potential, pct, progress, placed_ts, status)
    VALUES ('b1', '5428010618035300777', '1-4-500', 'TR', 100, 0, 100, 250, 40, 0.3, ?, 'open')`).run(T0 + 1800);

  // Ends; Census final says TR (snapshot says VS → flagged, Census wins).
  const END = T0 + 90 * 60;
  census.metagame.push(mg(500, 153, "ended", END, 32.9, 31.8, 35.3));
  await runCycle(env, (END + 60) * 1000);
  let row = DB.raw.prepare("SELECT status, checks, winner FROM alert").get();
  assert.deepEqual({ ...row }, { status: "settling", checks: 1, winner: null });
  await runCycle(env, (END + 330) * 1000);
  assert.equal(DB.raw.prepare("SELECT checks FROM alert").get().checks, 2);
  await runCycle(env, (END + 630) * 1000);
  row = DB.raw.prepare("SELECT status, checks, winner, basis, flags FROM alert").get();
  assert.equal(row.status, "settled");
  assert.equal(row.checks, 3);
  assert.equal(row.winner, "TR");
  assert.equal(row.basis, "census_final");
  assert.ok(JSON.parse(row.flags).includes("snapshot_winner_VS"), row.flags);
  const b = DB.raw.prepare("SELECT winner, brier FROM bench").get();
  assert.equal(b.winner, "TR");
  assert.ok(JSON.parse(b.brier).t60 > 0.2, "VS-favoured prediction scores badly when TR wins");

  assert.deepEqual({ ...DB.raw.prepare("SELECT status, reward, credited FROM vote WHERE id='b1'").get() }, { status: "won", reward: 250, credited: 1 });
  assert.equal(DB.raw.prepare("SELECT balance FROM wallet").get().balance, 1150, "paid once by the cycle");

  // Settled alerts are final: a later run does not touch them.
  await runCycle(env, (END + 900) * 1000);
  assert.equal(DB.raw.prepare("SELECT winner FROM alert").get().winner, "TR");
  assert.equal(DB.raw.prepare("SELECT balance FROM wallet").get().balance, 1150, "credited once");

  // /history keeps the last 7 days of the real clock: read it "just after" this test alert
  // (the fixed T0 fell out of the window on 2026-10-25 and blocked Worker deploys).
  const realNow = Date.now;
  Date.now = () => (END + 900) * 1000;
  let hist;
  try { hist = await (await worker.fetch(new Request("https://x/history"), env)).json(); } finally { Date.now = realNow; }
  assert.equal(hist.alerts[0].winner, "TR");
  assert.ok(hist.benchmark["90"].t60.n === 1);
  const one = await (await worker.fetch(new Request("https://x/alert?key=1-4-500"), env)).json();
  assert.ok(one.ticks.length >= 4);
});

test("a draw waits for sudden death and settles on its kills", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB };
  const T0 = 1_792_400_000;
  const END = T0 + 45 * 60;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [mg(600, 177, "started", T0), mg(600, 177, "ended", END, 12, 12, 9)], flips: [] };
  installCensus(census);
  await runCycle(env, (END + 660) * 1000);
  assert.equal(DB.raw.prepare("SELECT status FROM alert").get().status, "settling", "draw holds");
  census.metagame.push(mg(601, 237, "started", END + 5));
  await runCycle(env, (END + 720) * 1000);
  assert.equal(DB.raw.prepare("SELECT status FROM alert").get().status, "sudden_death");
  census.metagame.push(mg(601, 237, "ended", END + 905, 234, 397, 419));
  await runCycle(env, (END + 960) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, basis FROM alert").get();
  assert.deepEqual({ ...row }, { status: "settled", winner: "TR", basis: "sudden_death" });
});

test("#77: sudden death shows at once, not 'settling' for the first 10 minutes", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_974_056, END = T0 + 90 * 60 + 1;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [mg(49412, 151, "started", T0), mg(49412, 151, "ended", END, 36.86, 36.86, 25.88), mg(49413, 239, "started", END + 4)], flips: [] };
  installCensus(census);
  await runCycle({ DB }, (END + 120) * 1000);
  assert.equal(DB.raw.prepare("SELECT status FROM alert WHERE instance_id=49412").get().status, "sudden_death");
});

test("Census outage: errors are reported, nothing throws, health turns unhealthy", { skip }, async () => {
  const { runCycle, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB };
  globalThis.fetch = async () => new Response("bad gateway", { status: 502 });
  const rep = await runCycle(env, Date.now());
  assert.ok(rep.errors.length >= 5, JSON.stringify(rep.errors));   // 3 worlds + metagame + facility
  const h = await (await worker.fetch(new Request("https://x/health"), env)).json();
  assert.equal(h.ok, true, "a cycle that ran is fresh");
  assert.equal(h.last_ok_age_s, null, "but it never succeeded");
});

test("key-protected endpoints refuse without the key", { skip }, async () => {
  const { default: worker } = await import("../oracle-worker/src/index.js");
  const env = { DB: fakeD1(), ORACLE_KEY: "secret" };
  assert.equal((await worker.fetch(new Request("https://x/export?world=1&zone=4"), env)).status, 403);
  const r = await worker.fetch(new Request("https://x/commander", { method: "POST", body: "{}", headers: { "X-Oracle-Key": "nope" } }), env);
  assert.equal(r.status, 403);
  assert.equal((await worker.fetch(new Request("https://x/export?world=1&zone=4", { headers: { "X-Oracle-Key": "secret" } }), env)).status, 200);
});

test("Outfit Wars is ignored; Meltdown alerts are labelled; no population means no pop blend", { skip }, async () => {
  const { runCycle, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB };
  const T0 = 1_792_500_000;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, flips: [],
    metagame: [mg(700, 227, "started", T0), mg(701, 177, "started", T0)] };
  installCensus(census);
  const rep = await runCycle(env, (T0 + 600) * 1000);
  assert.equal(rep.live, 1, "only the Meltdown alert is live");
  assert.deepEqual(rep.errors, []);
  const live = await (await worker.fetch(new Request("https://x/live"), env)).json();
  assert.equal(live.alerts.length, 1);
  assert.equal(live.alerts[0].kind, "meltdown");
  assert.equal(live.alerts[0].state.alert.kind, "meltdown");
  assert.equal(live.alerts[0].state.win_popadj, null);
});

test("sudden death on another continent does not decide this draw", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB };
  const T0 = 1_792_600_000, END = T0 + 45 * 60;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, flips: [],
    metagame: [mg(800, 177, "started", T0), mg(800, 177, "ended", END, 12, 12, 9),
      mg(801, 238, "started", END + 5, 0, 0, 0, 1, 6), mg(801, 238, "ended", END + 905, 1, 2, 3, 1, 6)] };
  installCensus(census);
  await runCycle(env, (END + 1300) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, basis FROM alert").get();
  assert.deepEqual({ ...row }, { status: "settled", winner: "draw", basis: "census_final" });
});

test("commander runs per live alert, inline and through the SELF binding", { skip }, async () => {
  const { runCycle, fanOutCommander, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB, ORACLE_KEY: "k" };
  // Anchored to the real clock: the internal endpoint computes "now" itself.
  const T0 = Math.floor(Date.now() / 1000) - 21 * 60 - 5;
  const census = { map: { 1: 40, 2: 30, 3: 18 }, metagame: [mg(900, 153, "started", T0)], honu: true,
    flips: [{ event_type: "FacilityControl", world_id: "1", zone_id: "4", facility_id: "261000", faction_old: "2", faction_new: "1", timestamp: String(T0 + 20 * 60) }] };
  installCensus(census);
  await runCycle(env, (T0 + 300) * 1000);
  const rep = await runCycle(env, (T0 + 21 * 60) * 1000);
  assert.deepEqual(rep.live_keys, ["1-4-900"]);
  const [inline] = await fanOutCommander(env, rep.live_keys, (T0 + 21 * 60) * 1000);
  assert.equal(inline.ok, true, JSON.stringify(inline));
  let row = DB.raw.prepare("SELECT commander, commander_ts FROM alert").get();
  const cmd = JSON.parse(row.commander);
  assert.deepEqual(Object.keys(cmd.factions).sort(), ["NC", "TR", "VS"]);
  assert.equal(cmd.source, "worker");
  assert.ok(cmd.fight_up && typeof cmd.fight_up.text === "string");
  assert.ok(!cmd.focus_error, cmd.focus_error);
  assert.deepEqual(Object.keys(cmd.focus).sort(), ["NC", "TR", "VS"], "focus plan per faction");
  for (const f of ["VS", "NC", "TR"]) assert.ok(cmd.focus[f].quiet || cmd.focus[f].focus.text, JSON.stringify(cmd.focus[f]));
  // Big squad mode (t665u): the same plan 3 min ahead, in the same row (no extra request or write).
  assert.deepEqual(Object.keys(cmd.focus_ahead).sort(), ["NC", "TR", "VS"], "3-min-ahead plan per faction");
  assert.equal(cmd.ahead_min, 3);
  // Through a SELF binding: the internal endpoint requires the key.
  const self = { fetch: (req) => worker.fetch(req, env) };
  const viaSelf = await fanOutCommander({ ...env, SELF: self }, rep.live_keys);
  assert.equal(viaSelf[0].ok, true, JSON.stringify(viaSelf));
  const noKey = await fanOutCommander({ ...env, SELF: self, ORACLE_KEY: "" }, rep.live_keys);
  assert.match(noKey[0].error, /403/);
  const live = await (await worker.fetch(new Request("https://x/live"), env)).json();
  assert.ok(live.alerts[0].commander.factions.VS);
  // Cycle hint: the page times its next fetch from it and drops the /health poll (t665u).
  assert.ok(live.cycle && live.cycle.ts > 0 && live.cycle.age_s >= 0, JSON.stringify(live.cycle));
});

test("Honu bridge: queue -> oracle-honu job -> ingest (population, outlier report, PS2 Radar cache)", { skip }, async () => {
  const { runCycle, default: worker } = await import("../oracle-worker/src/index.js");
  const { runHonuJob } = await import("../oracle-worker/honu-job.mjs");
  const DB = fakeD1();
  const env = { DB, ORACLE_KEY: "k" };
  const NOW = Math.floor(Date.now() / 1000);       // ingest stamps real time; keep the cycle near it
  const T0 = NOW - 20 * 60, END = T0 + 90 * 60;
  const census = { map: { 1: 40, 2: 30, 3: 18 }, flips: [], metagame: [mg(950, 153, "started", T0)] };
  installCensus(census);
  // Fake Honu / Radar for the job; the oracle API is the real Worker.
  const calls = { honu: [], radar: 0 };
  const job = async (participants) => runHonuJob({
    api: "https://oracle", key: "k", log: () => {}, gapMs: { honu: 0, radar: 0 },
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith("https://oracle/")) return worker.fetch(new Request(u, init), env);
      if (u.includes("wt.honu.pw/api/population/1/zones")) { calls.honu.push("pop");
        return new Response(JSON.stringify([{ worldID: 1, zoneID: (3 << 16) | 4, vs: 150, nc: 90, tr: 50, ns: 10 }, { worldID: 1, zoneID: 2, vs: 1, nc: 1, tr: 1 }])); }
      if (u.includes("/alerts/time/block")) { calls.honu.push("block");
        // Same instance id on another continent first (Wainwright 46374, 2026-10-23): must be skipped.
        const t = new Date(T0 * 1000).toISOString();
        return new Response(JSON.stringify({ alerts: [{ id: 7, worldID: 1, zoneID: 6, instanceID: 950, timestamp: t }, { id: 8, worldID: 1, zoneID: (3 << 16) | 4, instanceID: 950, timestamp: t }] })); }
      if (u.includes("/participants")) { calls.honu.push("participants"); assert.match(u, /\/alerts\/8\/participants/);
        return participants ? new Response(JSON.stringify(participants)) : new Response("not finished", { status: 400 }); }
      if (u.includes("ps2radar.com")) { calls.radar++;
        if (u.endsWith("/5428010618035300002")) return new Response("{}", { status: 404 });
        return new Response(JSON.stringify({ player: { name: "Ace", character_id: "5428010618035300001", classification: { tier: "suspect" }, model: { tier: "blatant", blatant: true, sus_score: 91 } } })); }
      throw new Error("unexpected " + u);
    },
  });
  await runCycle(env, NOW * 1000);
  let pend = await (await worker.fetch(new Request("https://x/honu/pending"), env)).json();
  assert.deepEqual(pend, { pending: true, pop: 1, reports: 0 });
  assert.equal((await worker.fetch(new Request("https://x/honu/queue"), env)).status, 403, "queue needs the key");
  await job(null);
  await runCycle(env, (NOW + 60) * 1000);
  let live = await (await worker.fetch(new Request("https://x/live"), env)).json();
  assert.deepEqual(live.alerts[0].state.pop, { VS: 150, NC: 90, TR: 50 }, "zone id masked, population used");
  assert.ok(live.alerts[0].state.win_popadj);

  // Alert ends and settles; the job is asked for its report.
  census.metagame.push(mg(950, 153, "ended", END, 40, 35, 25));
  await runCycle(env, (END + 660) * 1000);
  pend = await (await worker.fetch(new Request("https://x/honu/pending"), env)).json();
  assert.equal(pend.reports, 1);
  await job(null);                                          // Honu not ready yet
  let row = DB.raw.prepare("SELECT status, attempts, err FROM report").get();
  assert.deepEqual({ ...row }, { status: "pending", attempts: 1, err: "honu 400" });
  pend = await (await worker.fetch(new Request("https://x/honu/pending"), env)).json();
  assert.equal(pend.reports, 0, "not retried within 4 minutes");
  DB.raw.prepare("UPDATE report SET ts = ts - 300").run();   // 5 minutes later
  const participants = {
    // Tiers since 28256afc: early KD>=6 & KPM>=3, confirmed KD>=6 & KPM>=4. Ace: KD 15, KPM 4.0 (confirmed); Bee: KD 6, KPM 3.0 (early).
    entries: [{ characterID: "5428010618035300001", kills: 300, deaths: 20, secondsOnline: 4500 }, { characterID: "5428010618035300002", kills: 120, deaths: 20, secondsOnline: 2400 },
      { characterID: "5428010618035300003", kills: 40, deaths: 40, secondsOnline: 3000 }],
    characters: [{ id: "5428010618035300001", name: "Ace", factionID: 1 }, { id: "5428010618035300002", name: "Bee", factionID: 2 }, { id: "5428010618035300003", name: "Cee", factionID: 3 }],
  };
  await job(participants);
  row = DB.raw.prepare("SELECT status, flagged, confirmed FROM report").get();
  assert.deepEqual({ ...row }, { status: "ok", flagged: 2, confirmed: 1 });
  assert.equal(calls.radar, 2);
  const one = await (await worker.fetch(new Request("https://x/alert?key=1-4-950"), env)).json();
  assert.equal(one.alert.report.faction.VS.kd, 15);
  assert.equal(one.outliers[0].radar.modelTier, "blatant");
  assert.equal(one.outliers[1].radar.stored, false);
  const hist = await (await worker.fetch(new Request("https://x/history"), env)).json();
  assert.equal(hist.alerts[0].report.confirmed, 1);
  // Done: nothing left in the queue; Radar answers are cached for the next alert.
  pend = await (await worker.fetch(new Request("https://x/honu/pending"), env)).json();
  assert.deepEqual(pend, { pending: false, pop: 0, reports: 0 });
  const radarRows = DB.raw.prepare("SELECT COUNT(*) n FROM radar").get().n;
  assert.equal(radarRows, 2);
});

// ---- Review 2026-10-18: settlement fallbacks and corrupt-input guards ----

const noScores = (m) => ({ ...m, faction_vs: "", faction_nc: "", faction_tr: "" });
const voteRow = (DB, id, key, outcome, amount, fee, ts) => {
  DB.raw.prepare("INSERT OR IGNORE INTO wallet (cid, balance, created, last_auto_at) VALUES ('5428010618035300888', 500, 0, 0)").run();
  DB.raw.prepare(`INSERT INTO vote (id, cid, key, outcome, amount, fee, net, potential, pct, progress, placed_ts, status)
    VALUES (?, '5428010618035300888', ?, ?, ?, ?, ?, 300, 30, 0.6, ?, 'open')`).run(id, key, outcome, amount, fee, amount - fee, ts);
};

test("Census ended row without scores: settle from the clean pre-end snapshot", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_500_000, END = T0 + 90 * 60;
  const census = { map: { 1: 40, 2: 28, 3: 20 }, metagame: [mg(700, 153, "started", T0)], flips: [] };
  installCensus(census);
  await runCycle({ DB }, (END - 60) * 1000);
  census.metagame.push(noScores(mg(700, 153, "ended", END)));
  await runCycle({ DB }, (END + 660) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, basis, final, flags FROM alert").get();
  assert.equal(row.status, "settled");
  assert.equal(row.winner, "VS");
  assert.equal(row.basis, "snapshot");
  assert.equal(row.final, null);
  assert.ok(JSON.parse(row.flags).includes("final_missing"));
});

test("#26: Census corrects the ended row before +10 min: settle on the corrected scores; settled alerts never change", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_600_000, END = T0 + 90 * 60;
  const census = { map: { 1: 40, 2: 28, 3: 20 }, metagame: [mg(710, 153, "started", T0)], flips: [] };
  installCensus(census);
  await runCycle({ DB }, (END - 60) * 1000);
  // The ended row first arrives with empty scores…
  census.metagame.push(noScores(mg(710, 153, "ended", END)));
  await runCycle({ DB }, (END + 60) * 1000);
  assert.notEqual(DB.raw.prepare("SELECT status FROM alert").get().status, "settled");
  // …then Census fills them in (TR wins, unlike the VS-leaning map).
  census.metagame[1] = mg(710, 153, "ended", END, 30, 25, 45);
  DB.reset();
  await runCycle({ DB }, (END + 300) * 1000);
  assert.ok(DB.queries <= 50, `D1 queries per run: ${DB.queries}`);
  assert.deepEqual({ ...DB.raw.prepare("SELECT vs, nc, tr FROM metagame WHERE state='ended'").get() }, { vs: 30, nc: 25, tr: 45 });
  await runCycle({ DB }, (END + 660) * 1000);
  let row = DB.raw.prepare("SELECT status, winner, basis, final FROM alert").get();
  assert.equal(row.status, "settled");
  assert.equal(row.winner, "TR");
  assert.equal(row.basis, "census_final");
  assert.deepEqual(JSON.parse(row.final), { VS: 30, NC: 25, TR: 45 });
  // A later "correction" after settlement updates the raw row but not the settled alert.
  census.metagame[1] = mg(710, 153, "ended", END, 50, 25, 25);
  await runCycle({ DB }, (END + 900) * 1000);
  row = DB.raw.prepare("SELECT status, winner, basis, final FROM alert").get();
  assert.equal(row.winner, "TR");
  assert.deepEqual(JSON.parse(row.final), { VS: 30, NC: 25, TR: 45 });
  // Empty scores never overwrite real ones.
  census.metagame[1] = noScores(mg(710, 153, "ended", END));
  await runCycle({ DB }, (END + 960) * 1000);
  assert.equal(DB.raw.prepare("SELECT vs FROM metagame WHERE state='ended'").get().vs, 50);
});

test("no scores and a neutral-heavy snapshot: unresolved, votes given back in full", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_510_000, END = T0 + 90 * 60;
  const census = { map: { 1: 30, 2: 20, 3: 10 }, metagame: [mg(710, 153, "started", T0)], flips: [] };
  installCensus(census);
  await runCycle({ DB }, (END - 60) * 1000);
  voteRow(DB, "v1", "1-4-710", "VS", 100, 5, END - 1800);
  census.metagame.push(noScores(mg(710, 153, "ended", END)));
  await runCycle({ DB }, (END + 660) * 1000);
  assert.equal(DB.raw.prepare("SELECT status FROM alert").get().status, "unresolved");
  const b = DB.raw.prepare("SELECT status, reward, credited FROM vote").get();
  assert.deepEqual({ ...b }, { status: "void", reward: 100, credited: 1 }, "amount back, fee included");
  assert.equal(DB.raw.prepare("SELECT balance FROM wallet").get().balance, 600);
});

test("#67: an ended row whose scores sum far below 100 % is held: no winner, votes given back, no snapshot fallback", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_530_000, END = T0 + 90 * 60;
  // our clean pre-end map says VS (95 % owned), Census's broken ended row says TR and sums to 57 %
  const census = { map: { 1: 50, 2: 30, 3: 15 }, metagame: [mg(730, 153, "started", T0)], flips: [] };
  installCensus(census);
  await runCycle({ DB }, (END - 60) * 1000);
  voteRow(DB, "c1", "1-4-730", "VS", 100, 5, END - 1800);
  census.metagame.push(mg(730, 153, "ended", END, 12, 20, 25));
  await runCycle({ DB }, (END + 660) * 1000);
  await runCycle({ DB }, (END + 900) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, basis, flags FROM alert").get();
  assert.equal(row.status, "unresolved");
  assert.equal(row.winner, null);
  assert.equal(row.basis, null);
  assert.ok(JSON.parse(row.flags).some((f) => f.startsWith("final_corrupt:57")), row.flags);
  assert.deepEqual({ ...DB.raw.prepare("SELECT status, reward, credited FROM vote").get() }, { status: "void", reward: 100, credited: 1 });
});

test("#67: a Meltdown whose ended row sums low (locked map by design) still settles on Census's scores", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_540_000, END = T0 + 45 * 60;
  const census = { map: { 1: 10, 2: 10, 3: 10 }, metagame: [mg(740, 176, "started", T0)], flips: [] };
  installCensus(census);
  await runCycle({ DB }, (END - 60) * 1000);
  census.metagame.push(mg(740, 176, "ended", END, 12, 12, 16));   // sums to 40 %
  await runCycle({ DB }, (END + 660) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, basis, flags FROM alert").get();
  assert.equal(row.status, "settled", row.flags);
  assert.equal(row.basis, "census_final");
  assert.equal(row.winner, "TR");
  assert.ok(!JSON.parse(row.flags).some((f) => f.startsWith("final_corrupt")));
});

test("corrupt map that disagrees with Census: Census winner recorded, votes given back", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_520_000, END = T0 + 90 * 60;
  const census = { map: { 1: 35, 2: 15, 3: 10 }, metagame: [mg(720, 153, "started", T0)], flips: [] };   // 68 % owned, VS ahead
  installCensus(census);
  await runCycle({ DB }, (END - 60) * 1000);
  voteRow(DB, "w1", "1-4-720", "TR", 100, 0, END - 1800);
  census.metagame.push(mg(720, 153, "ended", END, 30, 31, 39));                                       // Census: TR
  await runCycle({ DB }, (END + 660) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, flags FROM alert").get();
  assert.equal(row.status, "settled");
  assert.equal(row.winner, "TR");
  const flags = JSON.parse(row.flags);
  assert.ok(flags.includes("votes_void") && flags.some((f) => f.startsWith("neutral_heavy")) && flags.includes("snapshot_winner_VS"), row.flags);
  assert.equal(DB.raw.prepare("SELECT status FROM vote").get().status, "void", "even the TR voter just gets the amount back");
  assert.equal(DB.raw.prepare("SELECT balance FROM wallet").get().balance, 600);
});

/** The Worker's HTTP handlers read the wall clock; pin it to the simulated cycle time (fixtures are dated). */
async function atTime(ms, fn) {
  const real = Date.now;
  Date.now = () => ms;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

test("live guard: neutral-heavy map marks the state suspect, pauses voting, holds the commander", { skip }, async () => {
  const { runCycle, commanderFor, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_530_000;
  const census = { map: { 1: 30, 2: 20, 3: 10 }, metagame: [mg(730, 153, "started", T0)], flips: [] };
  installCensus(census);
  const now = T0 + 20 * 60;
  await runCycle({ DB }, now * 1000);
  const st = JSON.parse(DB.raw.prepare("SELECT state FROM alert").get().state);
  assert.deepEqual(st.suspect, ["neutral_heavy:68.2"]);
  const q = await atTime(now * 1000, async () => (await worker.fetch(new Request("https://x/vote/quote?key=1-4-730"), { DB })).json());
  assert.equal(q.open, false);
  assert.equal(q.reason, "data_suspect", JSON.stringify(q));
  assert.equal((await commanderFor({ DB }, "1-4-730", now * 1000)).skipped, "data suspect");
});

test("dataSuspect: frozen map while captures keep arriving; stale map", async () => {
  const { dataSuspect } = await import("../oracle-worker/src/index.js");
  const z = { 1: "1", 2: "2", 3: "3" };
  const now = 1_792_540_000;
  assert.deepEqual(dataSuspect(z, now, { ts: now - 600, zones: { 4: { ...z } } }, 4, 3, now), ["map_frozen"]);
  assert.deepEqual(dataSuspect(z, now, { ts: now - 600, zones: { 4: { ...z } } }, 4, 0, now), [], "a quiet continent is not frozen");
  assert.deepEqual(dataSuspect(z, now, { ts: now - 600, zones: { 4: { ...z, 3: "1" } } }, 4, 3, now), []);
  assert.deepEqual(dataSuspect(z, now - 400, null, 4, 0, now), ["map_stale"]);
});

test("commander win_pct follows the elimination override (matches the header odds)", async () => {
  const { applyElimination } = await import("../oracle-worker/src/commander.js");
  const cmd = { factions: { VS: { win_pct: 70, eliminated: false }, NC: { win_pct: 20, eliminated: true }, TR: { win_pct: 10, eliminated: true } } };
  applyElimination(cmd);
  assert.deepEqual(Object.fromEntries(Object.entries(cmd.factions).map(([f, x]) => [f, [x.win_pct, x.win_pct_raw]])), { VS: [100, 70], NC: [0, 20], TR: [0, 10] });
  const two = { factions: { VS: { win_pct: 50, eliminated: false }, NC: { win_pct: 30, eliminated: false }, TR: { win_pct: 20, eliminated: true } } };
  applyElimination(two);
  assert.deepEqual([two.factions.VS.win_pct, two.factions.NC.win_pct, two.factions.TR.win_pct], [62.5, 37.5, 0]);
});

test("Meltdown: live zone odds, no false broken-map flag, voting open, settles and pays from Census's ~35 % scores", { skip }, async () => {
  const { runCycle, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_550_000, END = T0 + 45 * 60;
  const census = { map: { 1: 20, 2: 10, 3: 5 }, metagame: [mg(900, 177, "started", T0)], flips: [] };   // 35 live regions, rest locked
  installCensus(census);
  await runCycle({ DB }, (T0 + 60) * 1000);
  let st = JSON.parse(DB.raw.prepare("SELECT state FROM alert").get().state);
  assert.equal(st.suspect, undefined, "a Meltdown is mostly neutral by design, not a broken map");
  assert.equal(st.alert.kind, "meltdown");
  assert.equal(st.zone.active, 35);
  assert.ok(Math.abs(st.territory.VS + st.territory.NC + st.territory.TR - 100) < 0.5, JSON.stringify(st.territory));
  assert.ok(st.win_raw && st.win_v0);
  const q = await atTime((T0 + 60) * 1000, async () => (await worker.fetch(new Request("https://x/vote/quote?key=1-4-900"), { DB })).json());
  assert.equal(q.open, true, JSON.stringify(q));
  for (const m of [15, 30]) await runCycle({ DB }, (T0 + m * 60) * 1000);
  const slices = JSON.parse(DB.raw.prepare("SELECT slices FROM bench").get().slices);
  for (const k of ["t0", "t0_raw", "t0_v0", "t15", "t15_raw", "t15_v0", "t30", "t30_raw", "t30_v0"]) assert.ok(slices[k], `slice ${k}: ${Object.keys(slices)}`);
  voteRow(DB, "m1", "1-4-900", "VS", 100, 0, T0 + 600);
  census.metagame.push(mg(900, 177, "ended", END, 20.0, 11.8, 5.9));                                // Census: share of the whole map
  await runCycle({ DB }, (END - 30) * 1000);
  await runCycle({ DB }, (END + 660) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, flags FROM alert").get();
  assert.equal(row.status, "settled");
  assert.equal(row.winner, "VS");
  assert.ok(!/neutral_heavy|votes_void/.test(row.flags), row.flags);
  assert.equal(DB.raw.prepare("SELECT status FROM vote").get().status, "won");
});

test("map replay frames: full first frame, then only the bases that changed, minute-stamped", { skip }, async () => {
  const { runCycle, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const T0 = 1_792_560_000;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [mg(950, 153, "started", T0)], flips: [] };
  installCensus(census);
  await runCycle({ DB }, (T0 + 60) * 1000);
  await runCycle({ DB }, (T0 + 120) * 1000);                       // no change -> no frame
  census.map = { 1: 32, 2: 28, 3: 28 };                            // two bases go VS
  await runCycle({ DB }, (T0 + 180) * 1000);
  const j = await (await worker.fetch(new Request("https://x/alert/frames?key=1-4-950"), { DB })).json();
  assert.equal(j.frames.length, 2, JSON.stringify(j.frames.map((f) => [f.t, Object.keys(f.set).length])));
  assert.equal(j.frames[0].t, 1);
  assert.equal(Object.keys(j.frames[0].set).length, 88, "first frame has every base");
  assert.equal(j.frames[1].t, 3);
  assert.deepEqual(Object.values(j.frames[1].set), ["VS", "VS"]);
  assert.equal((await worker.fetch(new Request("https://x/alert/frames?key=nope"), { DB })).status, 404);
});

test("archive: finished alerts are bundled into the archive database once, readable and listable; backfill can't overwrite them", { skip }, async () => {
  const { runCycle, default: worker } = await import("../oracle-worker/src/index.js");
  const { archiveAlert, nextToArchive } = await import("../oracle-worker/src/archive.js");
  const DB = fakeD1(), ARCHIVE = fakeD1(ARCHIVE_SCHEMA);
  const env = { DB, ARCHIVE, ORACLE_KEY: "k" };
  const T0 = 1_792_600_000, END = T0 + 90 * 60;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [mg(960, 153, "started", T0)], flips: [] };
  installCensus(census);
  await runCycle(env, (T0 + 60) * 1000);
  assert.equal(await nextToArchive(DB), null, "live alerts are not archived");
  census.map = { 1: 34, 2: 28, 3: 26 };
  await runCycle(env, (T0 + 30 * 60) * 1000);
  census.metagame.push(mg(960, 153, "ended", END, 38, 32, 30));
  await runCycle(env, (END - 30) * 1000);
  await runCycle(env, (END + 660) * 1000);
  assert.equal(DB.raw.prepare("SELECT status FROM alert").get().status, "settled");
  assert.equal(await nextToArchive(DB), "1-4-960");
  const r = await archiveAlert(env, "1-4-960", (END + 700) * 1000);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.frames >= 2 && r.ticks >= 2, JSON.stringify(r));
  assert.equal(await nextToArchive(DB), null, "archived once");
  const b = await (await worker.fetch(new Request("https://x/archive?key=1-4-960"), env)).json();
  assert.equal(b.v, 1);
  assert.equal(b.winner, "VS");
  assert.equal(Object.keys(b.frames[0].set).length, 88);
  assert.deepEqual(b.final, { VS: 38, NC: 32, TR: 30 });
  assert.ok(b.bench && b.bench.slices.t30, "benchmark slices kept");
  assert.ok(b.bench.slices.t30_cut, "cut-aware slice logged next to the standard one");
  const l = await (await worker.fetch(new Request("https://x/archive/list"), env)).json();
  assert.equal(l.total, 1);
  assert.equal(l.alerts[0].key, "1-4-960");
  assert.equal((await worker.fetch(new Request("https://x/archive?key=nope"), env)).status, 404);
  // Backfill: needs the key, rejects bad bundles, never replaces the Worker's own bundle.
  const post = (body, key = "k") => worker.fetch(new Request("https://x/archive/ingest", { method: "POST", headers: { "X-Oracle-Key": key, "Content-Type": "application/json" }, body: JSON.stringify(body) }), env);
  assert.equal((await post({ bundles: [] }, "bad")).status, 403);
  const ext = { v: 1, key: "1-4-12", source: "ps2alerts", world: 1, zone: 4, instance_id: 12, start_ts: T0 - 86400 * 90, dur: 90, winner: "TR", frames: [] };
  const res = (await (await post({ bundles: [ext, { ...ext, key: "1-4-960" }, { ...ext, key: "1-4-13", winner: "purple" }] })).json()).results;
  assert.deepEqual(res.map((x) => x.ok || x.skipped || x.error), [true, "worker bundle exists", "invalid"]);
  assert.equal(JSON.parse(ARCHIVE.raw.prepare("SELECT data FROM alert_archive WHERE key='1-4-960'").get().data).source, "worker");
  const l2 = await (await worker.fetch(new Request("https://x/archive/list?source=ps2alerts"), env)).json();
  assert.deepEqual(l2.alerts.map((x) => x.key), ["1-4-12"]);
});

// ---- D1 row-read budget (2026-10-19: the account hit the free plan's 5M rows/day) ----
// Every SELECT the per-minute cron issues must reach growing tables through an index:
// a full SCAN of flip / snap / tick / bench / alert / pop / metagame runs 1,440 times a day.
test("cron cycle + archive pick: no full scans of growing tables", { skip }, async () => {
  const { runCycle, commanderFor } = await import("../oracle-worker/src/index.js");
  const { nextToArchive } = await import("../oracle-worker/src/archive.js");
  const DB = fakeD1();
  const seen = new Set();
  const prep = DB.prepare;
  DB.prepare = (sql) => { if (/^\s*(SELECT|WITH)/i.test(sql)) seen.add(sql); return prep(sql); };
  const env = { DB, ORACLE_KEY: "k" };
  const T0 = 1_792_300_000;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [], flips: [] };
  installCensus(census);
  await runCycle(env, (T0 - 1200) * 1000);
  census.metagame = [mg(700, 153, "started", T0)];
  census.flips = [{ event_type: "FacilityControl", world_id: "1", zone_id: "4", facility_id: "261000", faction_old: "2", faction_new: "1", duration_held: "300", timestamp: String(T0 + 30), outfit_id: "1" }];
  for (const m of [1, 15, 31]) await runCycle(env, (T0 + m * 60) * 1000);
  await commanderFor(env, "1-4-700", (T0 + 31 * 60) * 1000);
  census.metagame.push(mg(700, 153, "ended", T0 + 5400, 32.9, 31.8, 35.3));
  for (const s of [60, 660]) await runCycle(env, (T0 + 5400 + s) * 1000);
  await nextToArchive(DB, T0 - 2 * 86400);
  const GROWING = /^SCAN (flip|snap|tick|bench|alert|pop|metagame)\b/;
  const bad = [];
  for (const sql of seen) {
    for (const r of DB.raw.prepare("EXPLAIN QUERY PLAN " + sql).all()) if (GROWING.test(r.detail)) bad.push(`${r.detail}  <-  ${sql.replace(/\s+/g, " ").slice(0, 140)}`);
  }
  assert.ok(seen.size >= 8, `recorded ${seen.size} queries`);
  assert.deepEqual(bad, []);
});

test("#114: one-faction map is decided, kept out of the benchmark; facility alerts and unknown ids are reported", { skip }, async () => {
  const { runCycle, dataSuspect, default: worker } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB, ORACLE_KEY: "k" };
  const T0 = 1_793_900_000;
  const census = { map: { 2: REGIONS.length }, metagame: [], flips: [] };
  installCensus(census);
  await runCycle(env, (T0 - 1200) * 1000);
  // A Dome Domination on Hossin just ended, a territory alert starts on the locked map,
  // an Aerial Anomalies runs on world 10 and Census sends an id nobody knows.
  census.metagame = [mg(600, 10, "started", T0 - 2760, 0, 0, 0), mg(600, 10, "ended", T0 - 60, 0, 3, 0),
    mg(601, 153, "started", T0, 0, 100, 0), mg(602, 229, "started", T0 - 300, 0, 0, 0, 10, 4), mg(603, 999, "started", T0, 0, 0, 0)];
  let rep = await runCycle(env, (T0 + 60) * 1000);
  assert.deepEqual(rep.suspect["1-4-601"], ["one_faction:NC"]);
  // #114 follow-up: the other alert types are alerts too (own odds, own benchmark pool).
  const other = Object.fromEntries(DB.raw.prepare("SELECT key, status FROM alert WHERE key IN ('1-4-600','10-4-602')").all().map((r) => [r.key, r.status]));
  assert.deepEqual(other, { "1-4-600": "settling", "10-4-602": "live" });
  assert.deepEqual(rep.unknown_events.map((e) => e.event_id), [999]);
  let row = DB.raw.prepare("SELECT flags, state FROM alert WHERE key='1-4-601'").get();
  assert.deepEqual(JSON.parse(row.flags), ["degenerate"]);
  const st = JSON.parse(row.state);
  assert.equal(st.decided, "NC");
  assert.deepEqual([st.win.VS.pct, st.win.NC.pct, st.win.TR.pct], [0, 100, 0]);
  assert.ok(st.win_tree, "tree guess kept for reference");
  for (const m of [15, 30, 60]) await runCycle(env, (T0 + m * 60) * 1000);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM bench WHERE key='1-4-601'").get().n, 0, "no benchmark slices for a decided alert");
  // Ends with NC 100: settles, never scored.
  census.metagame.push(mg(601, 153, "ended", T0 + 5400, 0, 100, 0));
  for (const s of [60, 330, 630, 960]) await runCycle(env, (T0 + 5400 + s) * 1000);
  row = DB.raw.prepare("SELECT status, winner, flags FROM alert WHERE key='1-4-601'").get();
  assert.equal(row.status, "settled"); assert.equal(row.winner, "NC");
  assert.ok(JSON.parse(row.flags).includes("degenerate"), "flag survives settling");
  const hist = await (await worker.fetch(new Request("https://x/history"), env)).json();
  assert.deepEqual(hist.benchmark, {});
  // A healthy 30/30/28 map never trips the new flag; Meltdowns are exempt.
  assert.deepEqual(dataSuspect({ ...Object.fromEntries(REGIONS.slice(0, 5).map((r) => [r, 2])) }, T0, null, 4, 0, T0, "meltdown").filter((x) => x.startsWith("one_faction")), []);
});

test("#114: the winner's continent lock at the end and a late lock are not 'decided at start'", { skip }, async () => {
  const { runCycle, dataSuspect } = await import("../oracle-worker/src/index.js");
  const all = Object.fromEntries(REGIONS.map((r) => [r, 1]));
  // End lock (t 90.4 of 90): never flagged.
  assert.deepEqual(dataSuspect(all, 100, null, 4, 0, 100, "territory", 90.4, 90), []);
  assert.deepEqual(dataSuspect(all, 100, null, 4, 0, 100, "territory", 89.2, 90), []);
  assert.deepEqual(dataSuspect(all, 100, null, 4, 0, 100, "territory", 40, 90), ["one_faction:VS"]);
  // Late lock mid-alert: shown, but the alert stays in the benchmark.
  const DB = fakeD1();
  const env = { DB };
  const T0 = 1_794_000_000;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [], flips: [] };
  installCensus(census);
  await runCycle(env, (T0 - 1200) * 1000);
  census.metagame = [mg(700, 153, "started", T0)];
  await runCycle(env, (T0 + 60) * 1000);
  census.map = { 1: REGIONS.length };
  const rep = await runCycle(env, (T0 + 40 * 60) * 1000);
  assert.deepEqual(rep.suspect["1-4-700"], ["one_faction:VS"]);
  assert.equal(DB.raw.prepare("SELECT flags FROM alert WHERE key='1-4-700'").get().flags, null);
  // First seen late, but the game's start row was already one-faction: decided at start.
  census.metagame.push(mg(701, 153, "started", T0 - 1500, 0, 100, 0));
  await runCycle(env, (T0 + 41 * 60) * 1000);
  assert.deepEqual(JSON.parse(DB.raw.prepare("SELECT flags FROM alert WHERE key='1-4-701'").get().flags), ["degenerate"]);
});

test("#114: a Dome Domination runs as an alert: facility odds and orders, benchmark in its own pool, settles on the facility count", { skip }, async () => {
  const { runCycle, default: worker } = await import("../oracle-worker/src/index.js");
  const R2F_ = JSON.parse(readFileSync(new URL("../oracle/backend/hossin_region_to_facility.json", import.meta.url), "utf8"));
  const F2R = Object.fromEntries(Object.entries(R2F_).map(([r, f]) => [String(f), r]));
  const DB = fakeD1();
  const env = { DB };
  const T0 = 1_794_100_000;
  // Hossin biolabs Acan 302000, Bitol 303000, Zotz 304000: NC holds two, TR one.
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [], flips: [] };
  installCensus(census);
  const base = (globalThis.fetch);
  globalThis.fetch = async (url) => {
    const r = await base(url);
    if (!String(url).includes("/map/")) return r;
    const j = await r.json();
    for (const row of j.map_list[0] ? j.map_list[0].Regions.Row : []) {
      const fid = R2F_[row.RowData.RegionId];
      if (fid == 302000 || fid == 303000) row.RowData.FactionId = "2";
      if (fid == 304000) row.RowData.FactionId = "3";
    }
    return new Response(JSON.stringify(j), { status: 200 });
  };
  assert.ok(F2R["302000"] && F2R["304000"]);
  await runCycle(env, (T0 - 1200) * 1000);
  census.metagame = [mg(800, 16, "started", T0, 0, 2, 1)];
  await runCycle(env, (T0 + 60) * 1000);
  let row = DB.raw.prepare("SELECT kind, state FROM (SELECT 'x' kind, state FROM alert WHERE key='1-4-800')").get();
  const st = JSON.parse(row.state);
  assert.equal(st.alert.kind, "facility");
  assert.deepEqual(st.facility.count, { VS: 0, NC: 2, TR: 1 });
  assert.ok(st.win.NC.pct > 50 && st.win.NC.pct > st.win.TR.pct && st.win.TR.pct > st.win.VS.pct, JSON.stringify(st.win));
  assert.equal(st.second, undefined);
  assert.ok(Object.values(st.facility.orders).some(Boolean), "at least one faction has an order");
  for (const m of [15, 30]) await runCycle(env, (T0 + m * 60) * 1000);
  const bench = JSON.parse(DB.raw.prepare("SELECT slices FROM bench WHERE key='1-4-800'").get().slices);
  assert.deepEqual(Object.keys(bench).sort(), ["t0", "t15", "t30"]);
  census.metagame.push(mg(800, 16, "ended", T0 + 2700, 0, 2, 1));
  for (const s of [60, 330, 630]) await runCycle(env, (T0 + 2700 + s) * 1000);
  row = DB.raw.prepare("SELECT status, winner FROM alert WHERE key='1-4-800'").get();
  assert.deepEqual({ ...row }, { status: "settled", winner: "NC" });
  const hist = await (await worker.fetch(new Request("https://x/history"), env)).json();
  assert.deepEqual(Object.keys(hist.benchmark), ["facility"], "own pool, not the 45-min one");
  const live = await (await worker.fetch(new Request("https://x/alert?key=1-4-800"), env)).json();
  assert.equal(live.alert.kind, "facility");
});

test("#114: an Aerial Anomalies that ends early at 10,000 points settles (not a crash)", { skip }, async () => {
  const { runCycle } = await import("../oracle-worker/src/index.js");
  const DB = fakeD1();
  const env = { DB };
  const T0 = 1_794_200_000;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [], flips: [] };
  installCensus(census);
  await runCycle(env, (T0 - 1200) * 1000);
  census.metagame = [mg(900, 231, "started", T0, 0, 0, 0, 1, 8), mg(900, 231, "ended", T0 + 940, 140, 10000, 258, 1, 8)];
  for (const s of [960, 1260, 1560, 1900]) await runCycle(env, (T0 + s) * 1000);
  const row = DB.raw.prepare("SELECT status, winner, flags FROM alert WHERE key='1-8-900'").get();
  assert.deepEqual([row.status, row.winner], ["settled", "NC"], row.flags);
  // A row marked interrupted by the old rule is settled again.
  DB.raw.prepare("UPDATE alert SET status='interrupted', winner=NULL, flags='[\"interrupted:server_silent\",\"ended_early:14\"]' WHERE key='1-8-900'").run();
  await runCycle(env, (T0 + 2000) * 1000);
  assert.equal(DB.raw.prepare("SELECT status FROM alert WHERE key='1-8-900'").get().status, "settled");
});

test("2026-12-01 audit: hedged Census calls, unchanged maps and metagame rows are not rewritten", { skip }, async () => {
  const { runCycle, censusHedged } = await import("../oracle-worker/src/index.js");
  // Hedge: a slow first call gets one backup, the first answer wins; a fast failure retries once.
  let n = 0;
  const slow = (sid, path, ms) => (++n === 1 ? new Promise((r) => setTimeout(() => r("first"), 300)) : Promise.resolve("backup"));
  assert.equal(await censusHedged("s", "p", 2000, 50, slow), "backup");
  n = 0;
  const flaky = () => (++n === 1 ? Promise.reject(new Error("502")) : Promise.resolve("ok"));
  assert.equal(await censusHedged("s", "p", 2000, 1000, flaky), "ok");
  await assert.rejects(censusHedged("s", "p", 2000, 10, () => Promise.reject(new Error("down"))), /down/);
  // Dedupe: same map for 3 minutes = 1 row; changed map or SNAP_KEEP_S later = new row; metagame rows written once.
  const DB = fakeD1();
  const T0 = 1_792_560_000;
  const census = { map: { 1: 30, 2: 30, 3: 28 }, metagame: [mg(951, 153, "started", T0)], flips: [] };
  installCensus(census);
  let writes = 0;
  const batch = DB.batch;
  DB.batch = async (list) => { const r = await batch(list); writes += r.reduce((s, x) => s + ((x && x.meta && x.meta.changes) || 0), 0); return r; };
  for (const m of [1, 2, 3]) await runCycle({ DB }, (T0 + m * 60) * 1000);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM snap").get().n, 1);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM metagame").get().n, 1);
  await runCycle({ DB }, (T0 + 5 * 60) * 1000);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM snap").get().n, 2, "kept again after SNAP_KEEP_S");
  census.map = { 1: 32, 2: 28, 3: 28 };
  await runCycle({ DB }, (T0 + 6 * 60) * 1000);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM snap").get().n, 3, "a change is stored at once");
  assert.ok(writes > 0);
});
