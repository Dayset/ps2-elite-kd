// Live session values (owner 2026-11-08): raw, no rounding, session-scoped —
// ☠️ K/D, 🪖 Infantry, 🤝 Assists, 🪳 Zerg, 🌈 G — same treatment as 🎲 luck.
import test from "node:test";
import assert from "node:assert/strict";
import { traitPools } from "../trait-scores.mjs";
import { gScores } from "../g-score.mjs";
import { percentileOf } from "../dist.mjs";
import { pressureVolume, curveSlope } from "../math.mjs";
import {
  SESS_MIN_KILLS, SESS_ANCHOR_W, sessionReady, sessionKd, isFootWeapon, sessionInf,
  sessionApk, sessionInflation, quantile, sessionBrave, sessionBraveRows, sessionZerg,
  sessionG, anchoredG, sessText, anchorValue,
} from "../live-session.mjs";

// Catalog stub: items[id] = [name, category, ?, image].
const cat = {
  items: {
    1: ["Orion VS54", "LMG", "", "img1"],
    2: ["M20 Basilisk", "Vehicle Weapons", "", "img2"],
    3: ["Mercenary", "Carbine", "", "img3"],
    4: ["Quasar VM1", "AI MAX (Left)", "", "img4"],
    5: ["MANA Anti-Infantry Turret", "Infantry Abilities", "", "img5"],
    6: ["Glaive IPC", "Infantry Abilities", "", "img6"],
    7: ["Unlisted", "", "", "img7"],
  },
};

test("sessionReady: floor is 10 kills", () => {
  assert.equal(sessionReady(9), false);
  assert.equal(sessionReady(10), true);
  assert.equal(sessionReady(SESS_MIN_KILLS), true);
});

test("sessionKd: kills ÷ deaths, ∞ with no deaths, null with no kills", () => {
  assert.equal(sessionKd(20, 10), 2);
  assert.equal(sessionKd(5, 0), Infinity);
  assert.equal(sessionKd(0, 0), null);
  assert.equal(sessionKd(0, 5), null);
});

test("isFootWeapon: vehicle category, MAX, MANA, Glaive, unknown", () => {
  assert.equal(isFootWeapon(cat, "1"), true); // LMG
  assert.equal(isFootWeapon(cat, "2"), false); // Vehicle Weapons
  assert.equal(isFootWeapon(cat, "3"), true); // Carbine
  assert.equal(isFootWeapon(cat, "4"), true); // MAX counts as foot
  assert.equal(isFootWeapon(cat, "5"), false); // MANA turret
  assert.equal(isFootWeapon(cat, "6"), false); // Glaive
  assert.equal(isFootWeapon(cat, "7"), null); // empty category
  assert.equal(isFootWeapon(cat, "999"), null); // unlisted
  assert.equal(isFootWeapon(cat, null), null);
  assert.equal(isFootWeapon(null, "1"), null);
});

test("sessionInf: foot share over classified kills only", () => {
  const r = sessionInf(["1", "2", "3", "4", "999", null], cat);
  assert.equal(r.foot, 3);
  assert.equal(r.total, 4);
  assert.ok(Math.abs(r.share - 0.75) < 1e-12, `share ${r.share}`);
  assert.equal(sessionInf(["999", null], cat), null);
  assert.equal(sessionInf([], cat), null);
  assert.equal(sessionInf(["1"], null), null);
});

test("sessionApk: assists ÷ kills", () => {
  assert.equal(sessionApk(6, 10), 0.6);
  assert.equal(sessionApk(0, 10), 0);
  assert.equal(sessionApk(3, 0), null);
});

test("sessionInflation: my iVi ÷ mean opponent iVi", () => {
  const fights = [{ iv: 200 }, { iv: 200 }, { iv: null }, { iv: -5 }];
  assert.equal(sessionInflation(400, fights), 2);
  assert.equal(sessionInflation(400, [{ iv: null }]), null);
  assert.equal(sessionInflation(null, fights), null);
  assert.equal(sessionInflation(400, []), null);
});

test("quantile: linear interpolation, single value", () => {
  assert.ok(Math.abs(quantile([1, 2, 3, 4], 0.9) - 3.7) < 1e-12);
  assert.equal(quantile([5], 0.9), 5);
  assert.equal(quantile([], 0.9), null);
});

test("sessionBraveRows: per-opponent kills/deaths at the opponent own KPM, unknown KPM joins no row", () => {
  const fights = [
    { cid: "a", kpm: 1.5, won: true }, { cid: "a", kpm: 1.5, won: false },
    { cid: "b", kpm: 0.4, won: true },
    { cid: "c", kpm: null, won: false }, { cid: null, kpm: 2, won: true },
  ];
  assert.deepEqual(sessionBraveRows(fights), [
    { kpm: 1.5, kills: 1, deaths: 1 },
    { kpm: 0.4, kills: 1, deaths: 0 },
  ]);
  assert.deepEqual(sessionBraveRows([]), []);
  assert.deepEqual(sessionBraveRows(null), []);
});

test("sessionBrave: lifetime Brave formula on session fights (like-for-like, owner 2026-12-22)", () => {
  // Fights against a spread of opponent KPMs, dying more to the fast ones.
  const fights = [];
  for (let i = 0; i < 40; i++) {
    const kpm = 0.2 + (i % 10) * 0.2;
    fights.push({ cid: `opp${i % 10}`, kpm, won: i % 3 !== 0 });
  }
  const kills = fights.filter((f) => f.won).length;
  const deaths = fights.length - kills;
  const b = sessionBrave(kills, deaths, 20, fights);
  // Exactly pressureVolume(session K/D x session KPM, curveSlope(session rows)).
  const want = pressureVolume((kills / deaths) * (kills / 20), curveSlope({ rows: sessionBraveRows(fights) }));
  assert.ok(Number.isFinite(b) && Math.abs(b - want) < 1e-12, `brave ${b} want ${want}`);
  assert.equal(sessionBrave(kills, 0, 20, fights), null); // no deaths: K/D not finite yet
  assert.equal(sessionBrave(0, deaths, 20, fights), null);
  assert.equal(sessionBrave(kills, deaths, 0, fights), null);
  assert.equal(sessionBrave(kills, deaths, 20, []), null); // no slope yet
  assert.equal(sessionBrave(kills, deaths, 20, [{ cid: "x", kpm: null, won: false }]), null);
});

test("sessionZerg: lower of the two percentiles, null on missing inputs", () => {
  // 100-player pools: inflation 1..2 (percentile of 1.5 ≈ 50), apk 0..1 (0.6 ≈ 60) → min ≈ 50.
  const tp = traitPools({
    inflation: Array.from({ length: 100 }, (_, i) => 1 + i / 99),
    apk: Array.from({ length: 100 }, (_, i) => i / 99),
  });
  const z = sessionZerg(tp, 1.5, 0.6);
  assert.ok(Number.isFinite(z) && z >= 0 && z <= 99, `zerg ${z}`);
  assert.ok(Math.abs(z - 50) < 3, `zerg ${z}`);
  assert.equal(sessionZerg(tp, null, 0.6), null);
  assert.equal(sessionZerg(tp, 1.5, null), null);
});

test("sessionG: (share beaten on K/D) x (share beaten on low Brave) x 100, high Brave lowers G", () => {
  // Owner 2026-12-22: the Brave factor was bravePct (inverted) since
  // 2026-11-08. bravePct is the share of the pool strictly below your
  // Brave, so the beaten-on-low-Brave share is 1 - bravePct.
  assert.ok(Math.abs(sessionG(0.9, 0.8) - 18) < 1e-12);
  assert.ok(Math.abs(sessionG(0.9, 0.05) - 85.5) < 1e-12);
  assert.ok(sessionG(0.9, 0.95) < sessionG(0.9, 0.05), "higher Brave, lower G");
  assert.ok(Math.abs(sessionG(1, 0) - 100) < 1e-12);
  assert.ok(Math.abs(sessionG(0, 0.5) - 0) < 1e-12);
  assert.equal(sessionG(null, 0.8), null);
  assert.equal(sessionG(0.9, 1.2), null);
});

test("sessionG on lifetime values reproduces the lifetime G (gScores) within the percentile flooring", () => {
  // Deterministic population at ranks-build scale, Brave spread wider than K/D.
  const rows = [];
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 20000; i++) {
    rows.push({ rkd: 0.3 + rnd() * 3.5, pvs: 0.05 + rnd() * rnd() * 8, inf: 90 });
  }
  const truth = gScores(rows);
  const rkdPool = rows.map((r) => r.rkd).sort((a, b) => a - b);
  const pvsPool = rows.map((r) => r.pvs).filter(Number.isFinite).sort((a, b) => a - b);
  let mae = 0, n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (const r of rows) {
    if (!Number.isFinite(r.pvs)) continue;
    const got = sessionG(percentileOf(rkdPool, r.rkd) / 100, percentileOf(pvsPool, r.pvs) / 100);
    const want = truth.get(r);
    mae += Math.abs(got - want); n++;
    sx += got; sy += want; sxx += got * got; syy += want * want; sxy += got * want;
  }
  mae /= n;
  const corr = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  // Real ranks build 2026-12-22: MAE 0.29, correlation 0.9994 (the old
  // inverted factor: MAE 24.66, correlation -0.18).
  assert.ok(mae < 1, `MAE ${mae}`);
  assert.ok(corr > 0.99, `correlation ${corr}`);
});

test("anchoredG: exact lifetime G at rest, holds on null session G, blends when present", () => {
  assert.equal(anchoredG(4.123833067704988, null, 0), 4.123833067704988); // rest: stored value exactly
  assert.equal(anchoredG(4.12, null, 50), 4.12); // no slope yet: hold, never decay toward 0
  assert.equal(anchoredG(4.12, 10.34, 0), 4.12); // before the first kill
  const blend = anchoredG(4.12, 10.34, 66);
  assert.ok(Math.abs(blend - (100 * 4.12 + 10.34 * 66) / 166) < 1e-12, `blend ${blend}`);
  assert.equal(anchoredG(null, 10, 10), null);
  assert.equal(anchoredG(NaN, 10, 10), null);
});

test("sessText: raw shortest-round-trip string, ∞ stays ∞", () => {
  assert.equal(sessText(2.4000000000000004), "2.4000000000000004");
  assert.equal(sessText(0.6000000000000001), "0.6000000000000001");
  assert.equal(sessText(Infinity), "∞");
  assert.equal(sessText(null), "–");
});

test("anchorValue: lifetime counts as W observations, first session observation moves it ~1/(W+1)", () => {
  assert.equal(SESS_ANCHOR_W, 100);
  // K/D: lifetime 2.0, session 10 kills / 0 deaths → (100×2 + 10)/100 = 2.1 (finite — no ∞).
  assert.ok(Math.abs(anchorValue(2, 10, 0) - 2.1) < 1e-12);
  // K/D: lifetime 2.0, session 10 kills / 10 deaths → (200 + 10)/110 ≈ 1.909.
  assert.ok(Math.abs(anchorValue(2, 10, 10) - 210 / 110) < 1e-12);
  // Infantry share: lifetime 0.9, session 3 foot of 4 → (90 + 3)/104 ≈ 0.894.
  assert.ok(Math.abs(anchorValue(0.9, 3, 4) - 93 / 104) < 1e-12);
  // As the session grows the anchor washes out: 100 session deaths at K/D 1 → (200 + 100)/200 = 1.5.
  assert.ok(Math.abs(anchorValue(2, 100, 100) - 1.5) < 1e-12);
  assert.equal(anchorValue(null, 10, 10), null);
  assert.equal(anchorValue(2, 10, -1), null);
});
