// 🛖 safe-spot Diff damping (owner t504u / t505u): data-derived cuts, soft gates, damping, owner override.
import test from "node:test";
import assert from "node:assert/strict";
import { hutCuts, hutParts, hutFactor, hutDamp, hutCleared, hutAssistCuts, hutAssistMarked, hutWeaponCuts, hutWeaponMarked, deathsPerMin, hutActMult, playMinutes, HUT_ACT_MULT, HUT_ACT_MULT_TOP, HUT_MARK_MIN } from "../hut.mjs";
import { traitPools, aimGap } from "../trait-scores.mjs";
import { applyHutColumn, LITE_COLS } from "../scripts/build-ranks.mjs";

// 100 players: act 0.01…1.00, dpm 0.01…1.00 (kpm = dpm × kd with kd 1), acc 1…100.
const pop = Array.from({ length: 100 }, (_, i) => ({ act: (i + 1) / 100, kpm: (i + 1) / 100, kd: 1, acc: i + 1, inf: 90 }));
const cuts = hutCuts(pop);

test("cuts come from the population", () => {
  assert.equal(cuts.actMedian, 0.505);
  assert.ok(Math.abs(cuts.actCut - 0.505 * HUT_ACT_MULT) < 1e-12);
  assert.equal(cuts.dpmLo, 0.11); // value at the p10 position
  assert.equal(cuts.dpmHi, 0.21);
  assert.equal(cuts.accLo, 50.5);
  assert.equal(cuts.accHi, 61);
  assert.deepEqual([cuts.infLo, cuts.infHi], [75, 85]);
  assert.ok(Math.abs(deathsPerMin(0.6, 3) - 0.2) < 1e-12);
  assert.ok(Number.isNaN(deathsPerMin(0.6, 0)));
});

test("full gate: factor = (Activity ÷ cut)²; Activity at the cut → no change", () => {
  const p = { act: cuts.actCut / 2, kpm: 0.05, kd: 1, acc: 10, inf: 95 };
  assert.ok(Math.abs(hutFactor(p, cuts) - 0.25) < 1e-12);
  assert.equal(hutFactor({ ...p, act: cuts.actCut }, cuts), null);
  assert.equal(hutFactor({ ...p, act: 5 }, cuts), null);
});

test("soft ramps: halfway through each band halves the weight; outside a band → no change", () => {
  const base = { act: 0, kpm: 0.05, kd: 1, acc: 10, inf: 95 };
  assert.equal(hutParts(base, cuts).w, 1);
  const midDpm = hutParts({ ...base, kpm: (cuts.dpmLo + cuts.dpmHi) / 2 }, cuts);
  assert.ok(Math.abs(midDpm.wDpm - 0.5) < 1e-9);
  assert.ok(Math.abs(midDpm.m - 0.5) < 1e-9); // a = 0 → m = 1 − w
  assert.ok(Math.abs(hutParts({ ...base, inf: 80 }, cuts).wInf - 0.5) < 1e-9);
  assert.ok(Math.abs(hutParts({ ...base, acc: (cuts.accLo + cuts.accHi) / 2 }, cuts).wAcc - 0.5) < 1e-9);
  assert.equal(hutFactor({ ...base, kpm: cuts.dpmHi }, cuts), null);
  assert.equal(hutFactor({ ...base, inf: 75 }, cuts), null);
  assert.equal(hutFactor({ ...base, acc: cuts.accHi }, cuts), null);
  // No cliff: a tiny step past the deaths/min p10 cut barely moves the factor.
  const a = hutFactor({ ...base, kpm: cuts.dpmLo }, cuts), b = hutFactor({ ...base, kpm: cuts.dpmLo + 1e-6 }, cuts);
  assert.ok(Math.abs(a - b) < 1e-3);
  assert.equal(hutParts({ ...base, acc: null }, cuts), null);
});

test("damping touches positive Diff only", () => {
  assert.equal(hutDamp(40, 0.25), 10);
  assert.equal(hutDamp(-40, 0.25), -40);
  assert.equal(hutDamp(40, null), 40);
  const tp = traitPools({ adjs: [1, 2, 3, 4], ivi: [4, 3, 2, 1] });
  const g = aimGap(tp, 4, 1, 0.5);
  assert.equal(g.raw, 75);
  assert.equal(g.score, 38);
  assert.equal(g.hut, 0.5);
  assert.equal(aimGap(tp, 1, 4, 0.5).score, -75);
  assert.equal(aimGap(tp, 4, 1).score, 75);
});

test("owner override in reviewed.json", () => {
  const rv = { players: { a: { hut: "cleared" }, b: { decision: "padding" } } };
  assert.equal(hutCleared(rv, "a"), true);
  assert.equal(hutCleared(rv, "b"), false);
  assert.equal(hutCleared(null, "a"), false);
});

test("build: trailing hut / hutMk columns, status list, cleared player gets nothing", () => {
  const cols = ["name", "slug", "act", "kpm", "kd", "acc", "inf", "adjs", "ivi"];
  const rows = pop.map((p, i) => [`P${i}`, `p${i}`, p.act, p.kpm, p.kd, p.acc, p.inf, i, 100 - i]);
  // Two campers: high iVi, low IvI, slow, rarely die, poor aim, all infantry.
  rows.push(["Camper", "camper", 0.05, 0.02, 1, 5, 99, 200, -5], ["Cleared", "cleared", 0.05, 0.02, 1, 5, 99, 200, -5]);
  const ranks = { cols: cols.slice(), rows };
  const st = applyHutColumn(ranks, { players: { cleared: { hut: "cleared" } } });
  const ih = ranks.cols.indexOf("hut"), im = ranks.cols.indexOf("hutMk");
  assert.ok(ih > 0 && im === ih + 1);
  assert.ok(ranks.rows.every((r) => r.length === ranks.cols.length));
  const camper = ranks.rows.find((r) => r[1] === "camper"), cleared = ranks.rows.find((r) => r[1] === "cleared");
  assert.ok(camper[ih] >= 0 && camper[ih] < 0.05);
  assert.equal(camper[im], 1);
  assert.equal(cleared[ih], null);
  assert.equal(cleared[im], null);
  const c = st.players.find((p) => p.slug === "camper");
  assert.ok(c.diffRaw - c.diff >= HUT_MARK_MIN && c.marked);
  assert.equal(st.cleared.length, 1);
  assert.equal(st.cleared[0].slug, "cleared");
  assert.ok(st.players.every((p) => p.slug !== "cleared"));
  assert.ok(st.reduced === undefined && st.marked === st.players.length && st.players.every((p) => p.marked)); // only 🛖 listed (t512u)
  assert.ok(LITE_COLS.includes("hut") && LITE_COLS.includes("hutMk"));
});

test("Activity cut scales with ⚔️ iVi percentile (owner t507u): ×1.333 at 0 → ×8 at 100", () => {
  assert.equal(hutActMult(0), HUT_ACT_MULT);
  assert.ok(Math.abs(hutActMult(100) - HUT_ACT_MULT_TOP) < 1e-12);
  assert.ok(Math.abs(hutActMult(50) - (HUT_ACT_MULT + HUT_ACT_MULT_TOP) / 2) < 1e-12);
  assert.equal(hutActMult(null), HUT_ACT_MULT);
  assert.ok(Math.abs(hutActMult(150) - HUT_ACT_MULT_TOP) < 1e-12);
  const p = { act: cuts.actMedian * 2, kpm: 0.05, kd: 1, acc: 10, inf: 95 };
  assert.equal(hutFactor({ ...p, iviPct: 10 }, cuts), null); // weak player: low cut, Activity ×2 is above it
  const top = hutParts({ ...p, iviPct: 100 }, cuts);
  assert.ok(Math.abs(top.cut - cuts.actMedian * HUT_ACT_MULT_TOP) < 1e-12);
  assert.ok(Math.abs(top.m - (2 / HUT_ACT_MULT_TOP) ** 2) < 1e-9);
  // Someone who dies often is never touched, whatever the iVi.
  assert.equal(hutFactor({ ...p, kpm: 1, iviPct: 100 }, cuts), null);
});

test("experience ramp (owner t508u): new accounts keep the low cut, veterans get the full iVi-scaled cut", () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ act: (i + 1) / 100, kpm: (i + 1) / 100, kd: 1, acc: i + 1, inf: 90, playMin: (i + 1) * 100 }));
  const c = hutCuts(rows);
  assert.equal(c.expLo, 600); // p5
  assert.equal(c.expHi, 2600); // p25
  assert.ok(Math.abs(hutActMult(100, 0) - HUT_ACT_MULT) < 1e-12);
  assert.ok(Math.abs(hutActMult(100, 0.5) - (HUT_ACT_MULT + HUT_ACT_MULT_TOP) / 2) < 1e-12);
  const p = { act: c.actMedian * 2, kpm: 0.05, kd: 1, acc: 10, inf: 95, iviPct: 100 };
  assert.equal(hutFactor({ ...p, playMin: 100 }, c), null); // brand-new: cut ×1.333, Activity ×2 is above it
  assert.equal(hutParts({ ...p, playMin: null }, c).exp, 0); // unknown play time → gentle end
  const vet = hutParts({ ...p, playMin: 99999 }, c);
  assert.equal(vet.exp, 1);
  assert.ok(Math.abs(vet.cut - c.actMedian * HUT_ACT_MULT_TOP) < 1e-12);
  assert.ok(Math.abs(hutParts({ ...p, playMin: 1600 }, c).exp - 0.5) < 1e-9);
  assert.equal(playMinutes(600, 0.5), 1200);
  assert.ok(Number.isNaN(playMinutes(0, 0.5)));
});

test("assist recipe (owner 2026-12-12): low activity + many assists + weak aim, no survivability gate", () => {
  assert.equal(HUT_MARK_MIN, 5);
  // 100 players: act 0.01…1.00, apk 0.01…1.00, acc 1…100 → cuts act 0.06, apk 0.86, acc 41.
  const rows = Array.from({ length: 100 }, (_, i) => ({ act: (i + 1) / 100, apk: (i + 1) / 100, acc: i + 1, inf: 90 }));
  const c = hutAssistCuts(rows);
  assert.equal(c.actCut, 0.06);
  assert.equal(c.apkCut, 0.86);
  assert.equal(c.accCut, 41);
  const nik = { act: 0.014, apk: 0.67, acc: 11.8, inf: 74.4 }; // NikFury69 shape, scaled to this pop below
  assert.equal(hutAssistMarked({ ...nik, apk: 0.9 }, c), true);
  assert.equal(hutAssistMarked({ ...nik, apk: null }, c), false); // unknown assists never mark
  assert.equal(hutAssistMarked({ ...nik, apk: 0.9, inf: 59 }, c), false); // vehicle-heavy stays out
  assert.equal(hutAssistMarked({ ...nik, apk: 0.9, act: 0.5 }, c), false); // median activity is not the recipe
  assert.equal(hutAssistMarked(null, c), false);
});

test("build: assist-recipe player is 🛖 with no factor and a negative Diff; cleared assist player gets nothing", () => {
  const cols = ["name", "slug", "act", "kpm", "kd", "acc", "inf", "apk", "adjs", "ivi"];
  const rows = pop.map((p, i) => [`P${i}`, `p${i}`, p.act, p.kpm, p.kd, p.acc, p.inf, (i + 1) / 100, i, 100 - i]);
  // Dies constantly (dpm 0.28), Diff negative, but activity p~1, assists top, aim weak.
  rows.push(["NikLike", "niklike", 0.01, 0.075, 0.27, 11.8, 74.4, 0.99, -900, 100]);
  rows.push(["NikCleared", "nikcleared", 0.01, 0.075, 0.27, 11.8, 74.4, 0.99, -900, 100]);
  rows.push(["NikUnknown", "nikunknown", 0.01, 0.075, 0.27, 11.8, 74.4, null, -900, 100]);
  const ranks = { cols: cols.slice(), rows };
  const st = applyHutColumn(ranks, { players: { nikcleared: { hut: "cleared" } } });
  const ih = ranks.cols.indexOf("hut"), im = ranks.cols.indexOf("hutMk");
  const nik = ranks.rows.find((r) => r[1] === "niklike");
  assert.equal(nik[ih], null); // no damping factor: infantry gate and negative Diff
  assert.equal(nik[im], 1); // badge from the assist recipe alone
  assert.equal(ranks.rows.find((r) => r[1] === "nikcleared")[im], null);
  assert.equal(ranks.rows.find((r) => r[1] === "nikunknown")[im], null);
  const listed = st.players.find((p) => p.slug === "niklike");
  assert.ok(listed.assist && listed.assistOnly && listed.marked);
  assert.ok(st.assistOnly >= 1 && st.cuts.assist.apkCut > 0);
  assert.match(st.rule, /assist recipe/);
});

test("weapon recipe (owner 2026-12-12): safe-weapon share + Diff + weak aim, ufoxxxxufo shape", () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ acc: 10 + i / 5, hsr: 5 + i / 3 }));
  const c = hutWeaponCuts(rows);
  const ufo = { safeShare: 0.51, footKills: 15793, diffRaw: 43, acc: 20.3, hsr: 9.5, inf: 65.4 };
  assert.equal(hutWeaponMarked(ufo, c), true);
  assert.equal(hutWeaponMarked({ ...ufo, safeShare: null }, c), false); // unknown weapon share never marks
  assert.equal(hutWeaponMarked({ ...ufo, safeShare: 0.39 }, c), false); // under 40% safe weapons
  assert.equal(hutWeaponMarked({ ...ufo, footKills: 999 }, c), false); // lifetime sample too small
  assert.equal(hutWeaponMarked({ ...ufo, diffRaw: 5 }, c), false); // legit sniper: Diff low
  assert.equal(hutWeaponMarked({ ...ufo, hsr: 45 }, c), false); // legit sniper: headshots high
  assert.equal(hutWeaponMarked({ ...ufo, inf: 49 }, c), false); // vehicle main stays out
  assert.equal(hutWeaponMarked(null, c), false);
});

test("build: weapon-recipe player is 🛖 badge-only; cleared and unknown-share players get nothing", () => {
  const cols = ["name", "slug", "act", "kpm", "kd", "acc", "hsr", "inf", "apk", "adjs", "ivi"];
  const rows = pop.map((p, i) => [`P${i}`, `p${i}`, p.act, p.kpm, p.kd, p.acc, 10 + (i % 30), p.inf, 0.3, i, 100 - i]);
  // Median activity and assists, Diff far positive, weak headshots, 51% safe weapons.
  rows.push(["UfoLike", "ufolike", 0.28, 0.24, 1.5, 20.3, 9.5, 65.4, 0.48, 1000, 1]);
  rows.push(["UfoCleared", "ufocleared", 0.28, 0.24, 1.5, 20.3, 9.5, 65.4, 0.48, 1000, 1]);
  rows.push(["UfoUnknown", "ufounknown", 0.28, 0.24, 1.5, 20.3, 9.5, 65.4, 0.48, 1000, 1]);
  const ranks = { cols: cols.slice(), rows };
  const safeBy = new Map([["ufolike", [0.51, 15793]], ["ufocleared", [0.51, 15793]]]);
  const st = applyHutColumn(ranks, { players: { ufocleared: { hut: "cleared" } } }, { safeBy });
  const im = ranks.cols.indexOf("hutMk");
  assert.equal(ranks.rows.find((r) => r[1] === "ufolike")[im], 1);
  assert.equal(ranks.rows.find((r) => r[1] === "ufocleared")[im], null);
  assert.equal(ranks.rows.find((r) => r[1] === "ufounknown")[im], null); // unknown share never marks
  const listed = st.players.find((p) => p.slug === "ufolike");
  assert.ok(listed.weapon && listed.marked && listed.safeShare === 0.51);
  assert.ok(st.weaponMarked >= 1 && st.cuts.weapon.measured === 2);
  assert.match(st.rule, /weapon recipe/);
});
