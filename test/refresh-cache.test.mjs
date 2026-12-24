/**
 * Shared-cache rotation: which names the hourly Action refreshes next.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  pickBatch,
  isOutageError,
  NotFoundError,
  backoffMs,
  newWatchlistNames,
  isPlausibleName,
  opponentRow,
  honuHistoryToStatHistory,
  hasHistory,
  staleCandidates,
  nextStaleAt,
  computeSchedule,
  REFRESH_RUN_GAP_MS,
  isConnectFailure,
  retryable,
  retryCandidates,
  countAssistEvents,
  assistStatsFromBlock,
  chainFromKillTimes,
  pickNewSessions,
  dayWindows,
  mergeAssists,
  updateHonuAssists,
  viaCensusProxy,
  needsSync,
  syncBacklog,
  BACKLOG_FIRST_MAX,
  CACHE_FORMAT,
  SYNC_RETRY_MS,
  REFRESH_AFTER_MS,
} from "../scripts/refresh-cache.mjs";

const index = {
  players: [
    { name: "[A] Old", slug: "old", savedAt: 1000 },
    { name: "Mid", slug: "mid", savedAt: 5000 },
    { name: "New", slug: "new", savedAt: 9000 },
  ],
};

describe("pickBatch (stalest first)", () => {
  it("never-fetched names come first, then oldest savedAt", () => {
    const names = ["New", "Mid", "[A] Old", "Fresh"];
    assert.deepEqual(pickBatch(names, index, { players: {} }, 3), ["Fresh", "[A] Old", "Mid"]);
  });

  it("a recent failed attempt pushes a name to the back", () => {
    const names = ["New", "Mid", "[A] Old", "Typo"];
    const state = { players: { typo: { lastAttemptAt: 10000, fails: 3 }, old: { lastAttemptAt: 9500 } } };
    assert.deepEqual(pickBatch(names, index, state, 2), ["Mid", "New"]);
  });

  it("keeps input order on ties and respects size", () => {
    assert.deepEqual(pickBatch(["b", "a", "c"], { players: [] }, { players: {} }, 2), ["b", "a"]);
    assert.deepEqual(pickBatch(["b"], { players: [] }, { players: {} }, 0), []);
  });

  it("rotates through everyone over successive runs", () => {
    const names = ["a", "b", "c", "d", "e"];
    const idx = { players: [] };
    const state = { players: {} };
    const seen = [];
    let t = 1;
    for (let run = 0; run < 3; run++) {
      for (const n of pickBatch(names, idx, state, 2)) {
        seen.push(n);
        state.players[n] = { lastAttemptAt: t++ };
      }
    }
    assert.deepEqual(seen.slice(0, 5).sort(), names);
  });
});

describe("failure classification", () => {
  it("not-found is not an outage; network/5xx errors are", () => {
    assert.equal(isOutageError(new NotFoundError("Census: no character Xqzz")), false);
    assert.equal(isOutageError(new Error("503 Service Unavailable")), true);
    assert.equal(isOutageError(new TypeError("fetch failed")), true);
  });

  it("backoff honours Retry-After and caps", () => {
    assert.equal(backoffMs(0, "3"), 3000);
    assert.ok(backoffMs(10) <= 15_250);
    assert.ok(backoffMs(0) >= 1000);
  });
});

describe("on-demand names join the watchlist", () => {
  it("dedupes by tag-less slug against the watchlist and itself", () => {
    const existing = ["[RITE] ShloDog", "[12P] BlinderJeck"];
    assert.deepEqual(
      newWatchlistNames(existing, ["[XYZ] shlodog", "[NEW] Fresh", "Fresh", "Other"]),
      ["[NEW] Fresh", "Other"]
    );
  });

  it("rejects implausible names before hitting Census", () => {
    assert.equal(isPlausibleName("[RITE] ShloDog"), true);
    assert.equal(isPlausibleName("ShloDog"), true);
    assert.equal(isPlausibleName("bad name!"), false);
    assert.equal(isPlausibleName("x".repeat(40)), false);
    assert.equal(isPlausibleName("5428010618015189713"), true);
  });
});

describe("opponent rows and retry policy", () => {
  it("opponentRow is null-safe (Honu null/204 character, no outfit)", () => {
    const pair = { otherCharacterID: "5428", kills: 3, deaths: 1 };
    assert.deepEqual(opponentRow(pair, null, null), { name: "5428", kills: 3, deaths: 1, kpm: 0 });
    assert.deepEqual(opponentRow(pair, { name: "Bob", outfitTag: null }, { kpm: 1.5 }), { name: "Bob", kills: 3, deaths: 1, kpm: 1.5 });
    assert.equal(opponentRow(pair, { name: "Bob", outfitTag: "XYZ" }, null).name, "[XYZ] Bob");
    assert.equal(opponentRow(null, undefined, undefined).kills, 0);
  });

  const T = Date.parse("2026-10-07T23:00:00Z");
  it("never retries real not-found, retries other errors at most 3 times, 15 min apart", () => {
    assert.equal(retryable(undefined, T), true);
    assert.equal(retryable({ lastAttemptAt: T - 864e5, fails: 1, lastError: "Census: no character xx" }, T), false);
    assert.equal(retryable({ lastAttemptAt: T - 864e5, fails: 1, lastError: "Honu: empty killboard for 1" }, T), false);
    assert.equal(retryable({ lastAttemptAt: T - 864e5, fails: 1, kind: "notfound", lastError: "?" }, T), false);
    const bug = { lastAttemptAt: T - 3600e3, fails: 1, lastError: "Cannot read properties of null (reading 'outfitTag')" };
    assert.equal(retryable(bug, T), true);
    assert.equal(retryable({ ...bug, lastAttemptAt: T - 60e3 }, T), false);
    assert.equal(retryable({ ...bug, fails: 3, lastError: "The operation was aborted due to timeout" }, T), false);
  });

  it("retryCandidates: transient failures (new or cached), oldest attempt first", () => {
    const state = { players: {
      xrok32: { lastAttemptAt: T - 7200e3, fails: 1, lastOkAt: null, lastError: "Cannot read properties of null (reading 'outfitTag')" },
      shika: { lastAttemptAt: T - 7200e3, fails: 1, lastOkAt: null, lastError: "Honu: empty killboard for 5" },
      tolyano: { lastAttemptAt: T - 9000e3, fails: 1, lastOkAt: null, lastError: "The operation was aborted due to timeout" },
      okafter: { lastAttemptAt: T - 9000e3, fails: 0, lastOkAt: T - 9000e3 },
      threetimes: { lastAttemptAt: T - 9000e3, fails: 3, lastOkAt: null, lastError: "timeout" },
    } };
    assert.deepEqual(retryCandidates({ players: [{ slug: "xrok32" }] }, state, T), ["tolyano", "xrok32"]);
  });
});

describe("Honu history_stats fallback (only when Census lacks stat_history)", () => {
  it("maps Honu history_stats to Census stat_history rows", () => {
    assert.deepEqual(
      honuHistoryToStatHistory([{ type: "kills", allTime: 38716 }, { type: "deaths", allTime: 13857 }, { type: "time", allTime: 954345 }, { type: "battle_rank", allTime: 101 }]),
      [{ stat_name: "kills", all_time: "38716" }, { stat_name: "deaths", all_time: "13857" }, { stat_name: "time", all_time: "954345" }]
    );
    assert.deepEqual(honuHistoryToStatHistory(null).map((r) => r.all_time), ["0", "0", "0"]);
  });
  it("treats Census all-zero lifetime stats as missing, so the fallback runs (#79)", () => {
    const sh = (k, d, t) => ({ stats: { stat_history: [{ stat_name: "kills", all_time: k }, { stat_name: "deaths", all_time: d }, { stat_name: "time", all_time: t }] } });
    assert.equal(hasHistory(sh("38716", "13857", "954345")), true);
    assert.equal(hasHistory(sh("0", "0", "0")), false); // BlastReality's Census answer
    assert.equal(hasHistory(sh("12", "0", "600")), true); // no deaths yet is fine
    assert.equal(hasHistory({ stats: {} }), false);
  });
  it("classifies connect failures (runner can't reach Census)", () => {
    assert.equal(isConnectFailure(new Error("fetch failed (UND_ERR_CONNECT_TIMEOUT) for census.daybreakgames.com")), true);
    assert.equal(isConnectFailure(new Error("503 Service Unavailable for x")), true);
    assert.equal(isConnectFailure(new Error("Census: no character x")), false);
  });
});

describe("weekly refresh + format sync backlog + schedule.json", () => {
  const H = 3600e3;
  const D = 24 * H;
  const NOW = Date.parse("2026-10-09T12:00:00Z");
  const F = CACHE_FORMAT;
  const idx = {
    players: [
      { name: "[A] Fresh", slug: "fresh", savedAt: NOW - 2 * H, fmt: F },
      { name: "Week", slug: "week", savedAt: NOW - 8 * D, fmt: F },
      { name: "SixDays", slug: "sixdays", savedAt: NOW - 6 * D, fmt: F },
      { name: "OldFmt", slug: "oldfmt", savedAt: NOW - 1 * H }, // fresh but old format -> due
      { name: "OlderFmt", slug: "olderfmt", savedAt: NOW - 3 * D },
      { name: "Never", slug: "never", savedAt: null },
      { name: "TriedFmt", slug: "triedfmt", savedAt: NOW - 3 * D }, // failed 1 h ago -> waits SYNC_RETRY_MS
      { name: "Gone", slug: "gone", savedAt: NOW - 30 * D }, // keeps being not found -> weekly
    ],
  };
  const st = { players: {
    triedfmt: { lastAttemptAt: NOW - 1 * H, fails: 1, kind: "transient" },
    gone: { lastAttemptAt: NOW - 2 * D, fails: 4, kind: "notfound" },
  } };
  it("format backlog first (oldest first, regardless of age), then players > 7 days old", () => {
    assert.equal(REFRESH_AFTER_MS, 7 * D);
    assert.deepEqual(staleCandidates(idx, st, NOW), ["Never", "OlderFmt", "OldFmt", "Week"]);
    assert.equal(needsSync({ fmt: F }), false);
    assert.equal(needsSync({}), true);
    assert.equal(syncBacklog(idx), 5);
    // With state: the dead name (notfound, fails >= 3) leaves the backlog —
    // it can never sync, and counting it starved discovery growth (2026-10-21).
    assert.equal(syncBacklog(idx, NOW, st), 4);
    // The backlog-first split only engages above the threshold.
    assert.equal(BACKLOG_FIRST_MAX, 25);
  });
  it("after the backlog clears it is purely weekly", () => {
    const done = { players: idx.players.map((p) => ({ ...p, fmt: F })) };
    assert.deepEqual(staleCandidates(done, {}, NOW), ["Never", "Gone", "Week"]); // fresh-but-old-format ones wait a week now
    assert.equal(syncBacklog(done), 0);
  });
  it("nextStaleAt = earliest due time (sync retry or last touch + 7 d)", () => {
    assert.equal(nextStaleAt({ players: [idx.players[0], idx.players[2]] }, st), NOW - 6 * D + 7 * D);
    assert.equal(nextStaleAt({ players: [idx.players[6]] }, st), NOW - 1 * H + SYNC_RETRY_MS);
    assert.equal(nextStaleAt({ players: [] }, st), null);
  });
  it("tiers: 🪦 players are never due and leave the sync backlog; monthly tier waits 30 days", () => {
    const nowS = Math.floor(Date.now() / 1000);
    const tidx = { players: [
      { name: "Dead", slug: "dead", savedAt: 1, last: nowS - 400 * 86400 },
      { name: "Monthly", slug: "monthly", savedAt: Date.now() - 20 * D, fmt: F, last: nowS - 60 * 86400 },
      { name: "Biweekly", slug: "biweekly", savedAt: Date.now() - 15 * D, fmt: F, last: nowS - 10 * 86400 },
      { name: "Weekly", slug: "weekly", savedAt: Date.now() - 8 * D, fmt: F, last: nowS - 86400 },
    ] };
    assert.deepEqual(staleCandidates(tidx, {}, Date.now()), ["Biweekly", "Weekly"]);
    assert.equal(syncBacklog(tidx), 0);
  });
  it("computeSchedule: growth now, due players in ~1 h, else next due time (deterministic), else idle", () => {
    assert.deepEqual(computeSchedule({ growthLeft: true, now: NOW }), { nextDueAt: new Date(NOW + 30 * 60e3).toISOString(), reason: "growth" });
    assert.equal(computeSchedule({ staleLeft: 5, now: NOW }).nextDueAt, new Date(NOW + REFRESH_RUN_GAP_MS).toISOString());
    assert.deepEqual(computeSchedule({ staleLeft: 5, backlogLeft: 3, now: NOW }), { nextDueAt: new Date(NOW + 40 * 60e3).toISOString(), reason: "format sync (3 left)" });
    assert.equal(computeSchedule({ staleLeft: 5, now: NOW }).reason, "tiered refresh (5 left)");
    // Format sync keeps its pace even with queued new names (they only get leftover time).
    assert.equal(computeSchedule({ growthLeft: true, staleLeft: 5, backlogLeft: 3, now: NOW }).reason, "format sync (3 left)");
    // A due discovery sweep wakes the schedule earlier than the next refresh.
    assert.deepEqual(computeSchedule({ nextStaleAt: NOW + 5 * H, sweepAt: NOW + 1 * H, now: NOW }), { nextDueAt: new Date(NOW + H).toISOString(), reason: "discovery sweep" });
    assert.equal(computeSchedule({ staleLeft: 5, sweepAt: NOW - H, now: NOW }).nextDueAt, new Date(NOW).toISOString());
    const a = computeSchedule({ nextStaleAt: NOW + 5 * H, now: NOW });
    const b = computeSchedule({ nextStaleAt: NOW + 5 * H, now: NOW + 600e3 });
    assert.deepEqual(a, b); // idle runs produce the same file -> no commit
    assert.deepEqual(computeSchedule({ now: NOW }), { nextDueAt: null, reason: "idle" });
    assert.equal(computeSchedule({ growthLeft: true, outageStop: true, now: NOW }).nextDueAt, new Date(NOW + 30 * 60e3).toISOString());
  });
});

describe("assists from Honu exp events", () => {
  const CID = "5429845372577334929";
  const sess = (id, start, end, kills) => ({ id, start, end, kills });
  it("counts only IsAssist exp ids earned by the player", () => {
    const ev = (experienceID, sourceID = CID) => ({ experienceID, sourceID });
    assert.equal(countAssistEvents({ events: [ev(2), ev(3), ev(371), ev(372), ev(1), ev(4), ev(2, "999")] }, CID), 4);
    assert.equal(countAssistEvents(null, CID), 0);
  });
  it("damage share = amount / scoreMult / base, multiplier from kill XP (Honu's method)", () => {
    const ev = (experienceID, amount, sourceID = CID) => ({ experienceID, amount, sourceID });
    const plain = assistStatsFromBlock({ events: [ev(1, 100), ev(278, 150), ev(2, 50), ev(371, 75), ev(372, 300), ev(3, 40), ev(2, 90, "999")] }, CID);
    assert.equal(plain.mult, 1);
    assert.equal(plain.assists, 4); // spawn assist counted, other player's ignored
    assert.equal(plain.shareN, 3); // spawn assist has no damage share
    assert.equal(plain.shareSum, 0.5 + 0.5 + 1);
    // Double XP: kills give 200 -> mult 2, assist 100 XP = 50%.
    const dbl = assistStatsFromBlock({ events: [ev(1, 200), ev(1, 200), ev(2, 100)] }, CID);
    assert.equal(dbl.mult, 2);
    assert.equal(dbl.shareSum, 0.5);
    // x2 event starting mid-session: each assist uses the nearest kill's multiplier.
    const tev = (experienceID, amount, ts) => ({ experienceID, amount, sourceID: CID, timestamp: ts });
    const mid = assistStatsFromBlock({ events: [
      tev(1, 100, "2026-10-06T01:00:00Z"), tev(2, 50, "2026-10-06T01:01:00Z"),
      tev(1, 200, "2026-10-06T02:00:00Z"), tev(2, 100, "2026-10-06T02:01:00Z"),
    ] }, CID);
    assert.equal(mid.shareSum, 1); // 0.5 + 0.5, not 0.5 + 1
    // No kill events: mult 1; an impossible >100% share is halved (Honu heuristic) and capped.
    const odd = assistStatsFromBlock({ events: [ev(2, 160), ev(2, 500)] }, CID);
    assert.equal(odd.shareSum, 0.8 + 1);
  });
  it("chain gaps: histogram bins 0..30 plus overflow, within 2/5/10 counts", () => {
    const t0 = Date.parse("2026-10-06T01:00:00Z");
    // Gaps: 1s, 4s, 9s, 45s, 0s (same second).
    const c = chainFromKillTimes([t0 + 59000, t0, t0 + 1000, t0 + 5000, t0 + 14000, t0 + 14000]);
    assert.equal(c.kills, 6);
    assert.equal(c.gaps, 5);
    assert.deepEqual(c.within, [2, 3, 4]); // <=2: 1s,0s; <=5: +4s; <=10: +9s
    assert.deepEqual(c.hist, { 0: 1, 1: 1, 4: 1, 9: 1, 31: 1 });
    assert.deepEqual(chainFromKillTimes([]), { kills: 0, gaps: 0, within: [0, 0, 0], hist: {} });
    // Kill times come out of the assist block, other players excluded.
    const tev = (experienceID, amount, ts, sourceID = CID) => ({ experienceID, amount, sourceID, timestamp: ts });
    const st = assistStatsFromBlock({ events: [
      tev(1, 100, "2026-10-06T01:00:00Z"), tev(278, 150, "2026-10-06T01:00:03Z"),
      tev(1, 100, "2026-10-06T01:00:04Z", "999"), tev(2, 50, "2026-10-06T01:00:05Z"),
    ] }, CID);
    assert.equal(st.killTimes.length, 2);
  });
  it("mergeAssists: chain totals run forever, session tuple carries within counts", () => {
    const t = Date.parse("2026-10-01T00:00:00Z");
    const chain1 = chainFromKillTimes([t, t + 1000, t + 40000]);
    const a1 = mergeAssists(null, [{ id: 1, assists: 1, kills: 3, seconds: 60, startMs: t, chain: chain1 }]);
    assert.deepEqual(a1.sessions["1"].slice(8), [1, 1, 1]);
    assert.equal(a1.chain.kills, 3);
    assert.equal(a1.chain.gaps, 2);
    assert.deepEqual(a1.chain.h, { 1: 1, 31: 1 });
    // Recounting the same session does not double the histogram.
    const again = mergeAssists(a1, [{ id: 1, assists: 1, kills: 3, seconds: 60, startMs: t, chain: chain1 }]);
    assert.equal(again.chain.gaps, 2);
    // Pruning sessions keeps the running histogram; unmeasured sessions store nulls.
    const a2 = mergeAssists(a1, [{ id: 2, assists: 0, kills: 1, seconds: 60, startMs: t + 86400000 }], { maxKept: 1 });
    assert.deepEqual(Object.keys(a2.sessions), ["2"]);
    assert.deepEqual(a2.sessions["2"].slice(8), [null, null, null]);
    assert.equal(a2.chain.gaps, 2);
    // No chain measured anywhere: field absent, old records unchanged.
    const plain = mergeAssists(null, [{ id: 3, assists: 0, kills: 1, seconds: 60, startMs: t }]);
    assert.equal("chain" in plain, false);
  });
  it("picks finished, kill-ful, uncounted sessions newest first, capped", () => {
    const list = [
      sess(1, "2026-10-01T00:00:00Z", "2026-10-01T01:00:00Z", 5),
      sess(2, "2026-10-02T00:00:00Z", "2026-10-02T01:00:00Z", 0), // no kills
      sess(3, "2026-10-03T00:00:00Z", null, 9), // still online
      sess(4, "2026-10-04T00:00:00Z", "2026-10-04T01:00:00Z", 7),
      sess(5, "2026-10-05T00:00:00Z", "2026-10-05T01:00:00Z", 3), // already counted
      sess(6, "2026-10-06T00:00:00Z", "2026-10-06T01:00:00Z", 1),
      sess(7, "2026-10-07T00:00:00Z", "2026-10-07T01:00:00Z", 2),
    ];
    assert.deepEqual(pickNewSessions(list, { 5: [1, 3, 3600, 0] }, 3).map((x) => x.id), [7, 6, 4]);
    assert.deepEqual(pickNewSessions(null, {}), []);
  });
  it("splits long sessions into <= 24 h windows", () => {
    assert.deepEqual(dayWindows("2026-10-01T00:00:00Z", "2026-10-02T06:00:00Z"), [
      ["2026-10-01T00:00:00.000Z", "2026-10-02T00:00:00.000Z"],
      ["2026-10-02T00:00:00.000Z", "2026-10-02T06:00:00.000Z"],
    ]);
  });
  it("merges incrementally, recomputes totals and prunes oldest", () => {
    const t = Date.parse("2026-10-01T00:00:00Z");
    const a1 = mergeAssists(null, [{ id: 1, assists: 10, kills: 20, seconds: 3600, startMs: t }]);
    const a2 = mergeAssists(a1, [{ id: 2, assists: 5, kills: 5, seconds: 1800, startMs: t + 86400000 }]);
    assert.equal(a2.total, 15);
    assert.equal(a2.kills_counted, 25);
    assert.equal(a2.seconds_counted, 5400);
    assert.equal(a2.sessions_counted, 2);
    assert.equal(a2.first, "2026-10-01T00:00:00.000Z");
    assert.equal(a2.last, "2026-10-02T00:30:00.000Z");
    assert.equal(a2.source, "honu-exp");
    assert.equal(a2.assist_count, 15);
    const a3 = mergeAssists(null, [{ id: 9, assists: 4, kills: 2, seconds: 60, startMs: t, shareSum: 1.5, shareN: 3, mult: 1 }]);
    assert.equal(a3.assist_share_sum, 1.5);
    assert.equal(a3.assist_share_n, 3);
    assert.equal(a3.avg_share, 0.5);
    const pruned = mergeAssists(a2, [], { maxKept: 1 });
    assert.deepEqual(Object.keys(pruned.sessions), ["2"]);
    assert.equal(pruned.total, 5);
    assert.equal(mergeAssists(null, []), null);
  });
  it("updateHonuAssists: 1 list call + <= cap exp calls, only new sessions, never throws", async () => {
    const urls = [];
    const list = [
      sess(11, "2026-10-06T02:46:32Z", "2026-10-06T06:20:43Z", 199),
      sess(12, "2026-10-05T00:00:00Z", "2026-10-05T01:00:00Z", 3),
      sess(13, "2026-10-04T00:00:00Z", "2026-10-04T01:00:00Z", 3),
    ];
    const getJson = async (u) => {
      urls.push(u);
      if (u.endsWith("/sessions")) return list;
      return { events: [{ experienceID: 2, amount: 50, sourceID: CID }, { experienceID: 372, amount: 150, sourceID: CID }] };
    };
    const a = await updateHonuAssists(CID, null, { getJson, cap: 2 });
    assert.equal(urls.length, 3);
    assert.match(urls[0], /^https:\/\/wt\.honu\.pw\/api\/character\/\d+\/sessions$/);
    assert.match(urls[1], /\/api\/exp\/\d+\/period2\?start=.*interestedEvents=2&interestedEvents=3&interestedEvents=371&interestedEvents=372/);
    assert.deepEqual(Object.keys(a.sessions).sort(), ["11", "12"]);
    assert.equal(a.total, 4);
    assert.equal(a.assist_share_sum, 2); // 2 sessions x (0.5 + 0.5)
    assert.equal(a.avg_share, 0.5);
    assert.match(urls[1], /interestedEvents=1&interestedEvents=278&interestedEvents=279/);
    urls.length = 0;
    const b = await updateHonuAssists(CID, a, { getJson, cap: 2 });
    assert.equal(urls.length, 2); // list + the one remaining session
    assert.equal(b.sessions_counted, 3);
    // Errors keep the previous record (or leave the field absent).
    const boom = async () => { throw new Error("429"); };
    assert.equal(await updateHonuAssists(CID, b, { getJson: boom }), b);
    assert.equal(await updateHonuAssists(CID, null, { getJson: boom }), null);
    assert.equal(await updateHonuAssists("bad", null, { getJson: boom }), null);
  });
});

describe("Census proxy routing", () => {
  it("rewrites only Census URLs when a proxy is set", () => {
    const u = "https://census.daybreakgames.com/s:daysetps2legends/get/ps2:v2/character?name.first_lower=a";
    assert.equal(viaCensusProxy(u, ""), u);
    assert.equal(viaCensusProxy(u, "https://w.example.dev"), "https://w.example.dev/census/s:daysetps2legends/get/ps2:v2/character?name.first_lower=a");
    assert.equal(viaCensusProxy("https://wt.honu.pw/api/x", "https://w.example.dev"), "https://wt.honu.pw/api/x");
    assert.equal(viaCensusProxy("https://census.daybreakgames.com.evil.example/x", "https://w.example.dev"), "https://census.daybreakgames.com.evil.example/x");
  });
});
