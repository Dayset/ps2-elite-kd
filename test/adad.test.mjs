// Ideal ADAD calculator (the "🎯 ADAD calculator" tab of weapon-compare.html since 2026-12-01; weapon-adad.html
// forwards there): the free-still-shot formula, the cost of strafing, the attachments, and the current Census
// derivation. No network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  SHOTS, RECOVERY_RATE, TARGET_D, COST_DISTANCES, nStill, simulate, simulatePlain, resetInfo,
  paramsFor, deriveCurrent, spreadD, hitChance, burstHitAvg, costSummary, costCurve, COST_MAX_D, pctNum, fmt, fmtT,
  ATT_KEYS, ATT_EFFECTS, applyAttachments,
} from "../weapon-adad.mjs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const recoil = JSON.parse(read("../assets/weapons/recoil.json"));
const catalog = JSON.parse(read("../assets/weapons/catalog.json"));
// the calculator's label row for a weapon ({ n, f, c }, the shape of the 2018 Toolbox rows it was built on) and its id
const idOf = (n) => { const k = Object.keys(catalog.items).find((id) => catalog.items[id][0] === n); return k ? +k : null; };
const label = (n) => ({ n, f: "", c: "" });
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

test("nStill: the artifact's formula, floor with the exact-landing rule", () => {
  assert.equal(nStill(0.1, 0.3, 0.05), 4, "TRAC-5 ADS, Iridar's Example 3");
  assert.equal(nStill(0.15, 0.4, 0.06), 4, "Naginata ADS");
  assert.equal(nStill(3, 4.5, 0.12), 12, "Naginata hipfire");
  assert.equal(nStill(0.1, 0.25, 0.05), 3, "NS-11C ADS: the sheet computes 3, not the article's 5");
  assert.equal(nStill(0.1, 0.3, 0.05), 4, "landing exactly on the moving minimum counts as free");
  assert.equal(nStill(0.1, 0.3, 0), Infinity, "bloom 0: every still shot is free");
  assert.equal(nStill(0.3, 0.3, 0.05), 0, "moving minimum at the still minimum: strafe at once");
  assert.equal(nStill(0.4, 0.3, 0.05), 0, "moving minimum below the still minimum: strafe at once");
  assert.equal(nStill(null, 0.3, 0.05), null, "missing still minimum");
  assert.equal(nStill(0.1, null, 0.05), null, "missing moving minimum");
  assert.equal(nStill(0.1, 0.3, null), null, "missing bloom");
});

test("simulate: the Naginata's 10-round ideal burst ends at 0.76 deg, strafing from shot 5", () => {
  const plan = simulate(0.15, 0.4, 0.06, 4, SHOTS);
  assert.equal(plan.length, 10);
  assert.deepEqual(plan.map((r) => r.moving), [false, false, false, false, true, true, true, true, true, true]);
  near(plan[3].cof, 0.39, 1e-9, "shot 4, still");
  near(plan[4].cof, 0.46, 1e-9, "shot 5, switch lifts the cone to the moving floor first");
  near(plan[9].cof, 0.76, 1e-9, "shot 10, ideal rhythm");
  near(simulatePlain(0.15, 0.06, SHOTS)[9], 0.75, 1e-9, "still throughout");
  near(simulatePlain(0.4, 0.06, SHOTS)[9], 1.0, 1e-9, "moving throughout");
  assert.equal(RECOVERY_RATE, 20, "CoF recovery is 20 deg/s");
});

test("spreadD / hitChance: the cone is the full angle, the target a 0.5 m torso circle", () => {
  assert.equal(TARGET_D, 0.5, "the torso circle is 0.5 m across");
  assert.deepEqual(COST_DISTANCES, [35, 60], "the panel shows 35 m and 60 m");
  near(spreadD(0.15, 200), 0.5236, 0.0001, "0.15 deg at 200 m spreads 0.52 m — Dorf's Naginata anchor");
  near(spreadD(3, 8), 0.419, 0.001, "GD-22S hipfire standing at 8 m: 0.42 m, as the sage guide shows");
  assert.equal(hitChance(0.03, 35), 1, "the GD-22S's 0.03 deg ADS cone at 35 m cannot miss the torso");
  near(hitChance(0.15, 200), 0.9119, 0.0001, "the Naginata's first shot at 200 m");
  near(hitChance(1.0, 60), 0.228, 0.001, "a 1 deg cone at 60 m");
  assert.equal(hitChance(0, 60), 1, "a zero cone always hits");
});

test("costSummary: the acceptance numbers — miss % and DPS loss of full movement vs the ideal rhythm", () => {
  // { still, move, bloom, nFree } per gun; expected fractions (miss = 1 - avg hit).
  const guns = {
    "NSX Naginata": [0.15, 0.4, 0.06, 4, { 35: [0, 0.038, 0.038, 0], 60: [0.1457, 0.4171, 0.3177, 0.0103] }],
    "GD-22S": [0.03, 0.35, 0.06, 5, { 35: [0, 0.0182, 0.0182, 0], 60: [0.0534, 0.3539, 0.3174, 0.0117] }],
    "TRAC-5": [0.1, 0.3, 0.05, 4, { 35: [0, 0, 0, 0], 60: [0.0335, 0.2291, 0.2024, 0] }],
  };
  for (const [name, [still, move, bloom, n, want]] of Object.entries(guns)) {
    const rows = costSummary(still, move, bloom, n, SHOTS);
    assert.deepEqual(rows.map((r) => r.dist), [35, 60], `${name}: both distances`);
    for (const r of rows) {
      const [missIdeal, missMoving, lossMoving, lossIdeal] = want[r.dist];
      near(1 - r.ideal, missIdeal, 0.0005, `${name} @${r.dist} m ideal miss`);
      near(1 - r.moving, missMoving, 0.0005, `${name} @${r.dist} m moving miss`);
      near(r.lossMoving, lossMoving, 0.0005, `${name} @${r.dist} m DPS loss, moving vs ideal`);
      near(r.lossIdeal, lossIdeal, 0.0005, `${name} @${r.dist} m cost of the ideal rhythm vs standing still`);
    }
  }
});

test("costSummary: the ideal rhythm costs almost nothing vs standing still — the movement is nearly free", () => {
  for (const [still, move, bloom, n] of [[0.15, 0.4, 0.06, 4], [0.03, 0.35, 0.06, 5], [0.1, 0.3, 0.05, 4]]) {
    const r60 = costSummary(still, move, bloom, n, SHOTS).find((r) => r.dist === 60);
    assert.ok(r60.lossIdeal >= 0 && r60.lossIdeal <= 0.012, `ideal vs still at 60 m is 0–1.2% (got ${(r60.lossIdeal * 100).toFixed(1)}%)`);
  }
});

test("burstHitAvg edges: bloom 0 and zero free shots", () => {
  assert.equal(burstHitAvg(0.4, 1.0, 0, Infinity, SHOTS, 60, "ideal"), 1, "bloom 0: the ideal rhythm fires all 10 from the still cone");
  assert.equal(burstHitAvg(0.4, 1.0, 0, Infinity, SHOTS, 60, "still"), 1, "bloom 0: still throughout is the same burst");
  near(burstHitAvg(0.4, 1.0, 0, Infinity, SHOTS, 60, "moving"), 0.228, 0.001, "bloom 0: moving fires all 10 from the moving cone");
  const zero = costSummary(0.1, 0.3, 0.05, 0, SHOTS);
  for (const r of zero) assert.equal(r.lossMoving, 0, `no free shots: the ideal rhythm IS moving, so the loss is 0 at ${r.dist} m`);
  assert.equal(pctNum(0.3177), "31.8", "one-decimal percent, bare number");
  assert.equal(pctNum(null), "—", "null loss prints a dash, never NaN");
});

test("costCurve: one point per metre, and it agrees with costSummary at 35 m and 60 m", () => {
  const rows = costCurve(0.15, 0.4, 0.06, 4, SHOTS);
  assert.equal(rows.length, COST_MAX_D);
  assert.equal(rows[0].dist, 1);
  assert.equal(rows[COST_MAX_D - 1].dist, COST_MAX_D);
  const sum = costSummary(0.15, 0.4, 0.06, 4, SHOTS);
  for (const s of sum) {
    const r = rows[s.dist - 1];
    near(r.ideal, s.ideal, 1e-12, `ideal hits at ${s.dist} m`);
    near(r.moving, s.moving, 1e-12, `moving hits at ${s.dist} m`);
    near(r.lossMoving, s.lossMoving, 1e-12, `strafing loss at ${s.dist} m`);
    near(r.lossIdeal, s.lossIdeal, 1e-12, `ideal-rhythm cost at ${s.dist} m`);
  }
  assert.ok(rows.every((r) => r.ideal >= r.moving - 1e-12), "the ideal rhythm never hits less than moving the whole burst");
  assert.ok(rows.every((r) => r.still >= r.ideal - 1e-12), "standing still never hits less than the ideal rhythm");
  assert.ok(rows.every((r) => r.lossMoving >= 0 && r.lossMoving <= 1 && r.lossIdeal >= 0 && r.lossIdeal <= 1), "losses are fractions, never NaN");
  assert.equal(rows[0].lossMoving, 0, "at 1 m everything hits: no loss");
});

test("resetInfo: one refire of delay, then 20 deg/s; a known still max clamps first", () => {
  const nag = resetInfo({ still: 0.15, endCof: 0.76, maxCof: null, refireMs: 60000 / 659 });
  near(nag.refireMs, 91.05, 0.01, "Naginata refire from RPM");
  near(nag.totalMs, 121.55, 0.01, "91.05 + (0.76-0.15)/20 s");
  assert.equal(nag.clamped, false);
  const clamped = resetInfo({ still: 0.15, endCof: 0.76, maxCof: 0.6, refireMs: 60000 / 659 });
  assert.equal(clamped.clamped, true);
  near(clamped.totalMs, 113.55, 0.01, "clamped to 0.6 first: 91.05 + (0.6-0.15)/20 s");
  const trac = resetInfo({ still: 0.1, endCof: 0.6, maxCof: null, refireMs: 60000 / 750 });
  near(trac.totalMs, 105, 0.01, "TRAC-5 full reset is 105 ms");
  assert.equal(resetInfo({ still: 0.1, endCof: 0.6, maxCof: null, refireMs: null }), null, "no refire, no reset");
});

test("fmt / fmtT match the artifact's display", () => {
  assert.equal(fmt(0.15), "0.15");
  assert.equal(fmt(1 / 3), "0.333");
  assert.equal(fmt(null), "—");
  assert.equal(fmtT(91), "91 ms");
  assert.equal(fmtT(1210), "1.21 s");
});

test("deriveCurrent: the Census snapshot reproduces the three hand-checked weapons", () => {
  const nag = deriveCurrent(label("NSX Naginata"), recoil, idOf("NSX Naginata"));
  assert.equal(idOf("NSX Naginata"), 804249);
  assert.deepEqual(nag.as, [0.15, 0.4, 0.6], "ADS still / moving / still max");
  assert.deepEqual(nag.hs, [3, 4.5, 4.25]);
  assert.deepEqual(nag.ac, [0.15, 0.35, 0.4]);
  assert.deepEqual(nag.hc, [2.25, 4, 3.75]);
  assert.equal(nag.ba, 0.06);
  assert.equal(nag.bh, 0.12);
  assert.equal(nag.refireMs, 91);
  assert.equal(nag.rpm, 659);
  const nagP = paramsFor(nag, "ads", "stand");
  assert.equal(nStill(nagP.still, nagP.move, nagP.bloom), 4);

  const trac = deriveCurrent(label("TRAC-5"), recoil, idOf("TRAC-5"));
  assert.equal(idOf("TRAC-5"), 43);
  assert.deepEqual([trac.as[0], trac.as[1], trac.ba], [0.1, 0.3, 0.05]);
  assert.deepEqual([trac.hs[0], trac.hs[1], trac.bh], [1.5, 2, 0.1]);
  assert.equal(trac.refireMs, 80);
  assert.equal(trac.rpm, 750);

  const ns11c = deriveCurrent(label("NS-11C"), recoil, 75005);
  assert.deepEqual([ns11c.as[0], ns11c.as[1], ns11c.ba], [0.1, 0.25, 0.05], "current Census computes 3, like the sheet");
  assert.equal(ns11c.refireMs, 92);
  const p = paramsFor(ns11c, "ads", "stand");
  assert.equal(nStill(p.still, p.move, p.bloom), 3);
});

test("deriveCurrent: bloom is the fire mode's cof_recoil, 0 included; the Mauler blooms today", () => {
  const jack = deriveCurrent(label("NC05 Jackhammer"), recoil, idOf("NC05 Jackhammer"));
  assert.equal(jack.ba, 0, "Jackhammer: ADS bloom 0");
  assert.equal(jack.bh, 0, "Jackhammer: hip bloom 0");
  const jackAdsFm = String(recoil.weapons[String(idOf("NC05 Jackhammer"))][3]);
  assert.equal(recoil.fm2[jackAdsFm].cof_recoil, 0, "the snapshot stores cof_recoil 0 explicitly (all 599 fm2 entries carry it)");
  const jackP = paramsFor(jack, "ads", "stand");
  assert.equal(nStill(jackP.still, jackP.move, jackP.bloom), Infinity, "no bloom: every still shot is free");
  const mauler = deriveCurrent(label("Mauler S6"), recoil, idOf("Mauler S6"));
  assert.deepEqual([mauler.ba, mauler.bh], [0.15, 0.3], "current Census: the Mauler blooms (the 2018 sheet had it at 0/0)");
  assert.deepEqual(mauler.as, [0.15, 0.15, 3]);
  assert.deepEqual(mauler.hs, [0.15, 0.15, 7]);
  const maulerP = paramsFor(mauler, "ads", "stand");
  assert.equal(nStill(maulerP.still, maulerP.move, maulerP.bloom), 0, "still and moving minima equal: strafing costs nothing");
});

test("deriveCurrent: weapons with no usable Census data come back null (dashes, never invented numbers)", () => {
  assert.equal(deriveCurrent(label("ML-7"), recoil, 85), null, "rocket launchers have no recoil entry");
  for (const n of ["NS-AM7 Archer", "NSX Fujin", "MANA Anti-Personnel Turret"]) assert.equal(deriveCurrent(label(n), recoil, idOf(n)), null, n);
  assert.equal(deriveCurrent(label("Equinox VE2 Burst"), recoil, null), null, "no item id, nothing derived");
  const showdown = deriveCurrent(label("NS-44L Showdown"), recoil, idOf("NS-44L Showdown"));
  assert.ok(showdown, "hipfire side still derives");
  assert.deepEqual(showdown.as, [null, null, null], "no ADS fire mode in the snapshot");
  assert.equal(showdown.ba, null);
  assert.notEqual(showdown.bh, null, "hip bloom present");
});

test("paramsFor: one stance and posture of a record, refire from RPM when the record has none", () => {
  const nag = { as: [0.15, 0.4], ac: [0.15, 0.35], hs: [3, 4.5], hc: [2.25, 4], ba: 0.06, bh: 0.12, rpm: 659 };
  assert.deepEqual(paramsFor(nag, "ads", "stand"), { still: 0.15, move: 0.4, max: null, bloom: 0.06, rpm: 659, refireMs: 60000 / 659 });
  assert.deepEqual(paramsFor(nag, "ads", "crouch"), { still: 0.15, move: 0.35, max: null, bloom: 0.06, rpm: 659, refireMs: 60000 / 659 });
  assert.deepEqual(paramsFor(nag, "hip", "stand"), { still: 3, move: 4.5, max: null, bloom: 0.12, rpm: 659, refireMs: 60000 / 659 });
  assert.equal(paramsFor(null, "ads", "stand"), null);
});

test("applyAttachments: the acceptance numbers — Blitz hip 10 → 6 → 11, GD-22S ADS 5 → 6, hip 6 → 10", () => {
  const n = (p, stance, active) => nStill(...Object.values(applyAttachments(p, stance, new Set(active))).slice(0, 3));
  // Blitz GD-10 hipfire: still 1.0, moving 1.5, bloom 0.05 — base 10 free shots.
  const blitzHip = { still: 1.0, move: 1.5, bloom: 0.05 };
  assert.equal(n(blitzHip, "hip", []), 10, "Blitz hip, base");
  const laser = applyAttachments(blitzHip, "hip", new Set(["Laser Sight"]));
  near(laser.still, 0.67, 1e-9, "laser: still min ×0.67");
  near(laser.move, 1.005, 1e-9, "laser: moving min ×0.67 too");
  assert.equal(n(blitzHip, "hip", ["Laser Sight"]), 6, "Blitz hip with a Laser Sight: floor(0.335 / 0.05) = 6");
  const comp = applyAttachments(blitzHip, "hip", new Set(["Compensator"]));
  near(comp.still, 1.15, 1e-9, "compensator: still min ×1.15");
  near(comp.move, 1.725, 1e-9, "compensator: moving min ×1.15 too");
  assert.equal(n(blitzHip, "hip", ["Compensator"]), 11, "Blitz hip with a Compensator: floor(0.575 / 0.05) = 11");
  assert.equal(n(blitzHip, "hip", ["Laser Sight", "Compensator"]), 7, "both: the factors multiply (0.67 × 1.15), floor(0.38525 / 0.05) = 7");
  assert.equal(n(blitzHip, "hip", ["Heavy Barrel"]), 10, "a Heavy Barrel does nothing to hipfire");
  // Blitz ADS: the cone is flat 0.3° standing and moving — strafe from shot 1, attachments or not.
  const blitzAds = { still: 0.3, move: 0.3, bloom: 0.05 };
  assert.equal(n(blitzAds, "ads", []), 0, "Blitz ADS, base");
  assert.equal(n(blitzAds, "ads", ["Laser Sight", "Compensator", "Heavy Barrel"]), 0, "Blitz ADS stays 0 with any of them");
  // GD-22S ADS: still 0.03, moving 0.35, bloom 0.06 — base 5 free shots.
  const gdAds = { still: 0.03, move: 0.35, bloom: 0.06 };
  assert.equal(n(gdAds, "ads", []), 5, "GD-22S ADS, base");
  const heavy = applyAttachments(gdAds, "ads", new Set(["Heavy Barrel"]));
  near(heavy.bloom, 0.048, 1e-9, "heavy barrel: ADS bloom ×0.8");
  assert.equal(heavy.still, 0.03, "the heavy barrel leaves the minima alone");
  assert.equal(n(gdAds, "ads", ["Heavy Barrel"]), 6, "GD-22S ADS with a Heavy Barrel: floor(0.32 / 0.048) = 6");
  assert.equal(n(gdAds, "ads", ["Laser Sight"]), 5, "a laser does nothing to ADS");
  // GD-22S hipfire: still 3.0, moving 3.75, bloom 0.12 — base 6 free shots.
  const gdHip = { still: 3.0, move: 3.75, bloom: 0.12 };
  assert.equal(n(gdHip, "hip", []), 6, "GD-22S hip, base");
  const short = applyAttachments(gdHip, "hip", new Set(["Short Barrel"]));
  near(short.bloom, 0.072, 1e-9, "short barrel: hip bloom ×0.6");
  assert.equal(n(gdHip, "hip", ["Short Barrel"]), 10, "GD-22S hip with a Short Barrel: floor(0.75 / 0.072) = 10");
  assert.equal(n(gdHip, "hip", ["Heavy Barrel"]), 6, "a heavy barrel does nothing to hipfire");
  // Nulls pass through; an unknown name in the set is inert.
  assert.deepEqual(applyAttachments({ still: null, move: 0.3, bloom: 0.05 }, "hip", new Set(["Laser Sight"])), { still: null, move: 0.201, bloom: 0.05 });
  assert.deepEqual(applyAttachments({ still: 0.1, move: 0.3, bloom: 0.05 }, "ads", new Set(["Forward Grip"])), { still: 0.1, move: 0.3, bloom: 0.05 });
  assert.equal(applyAttachments(null, "ads", new Set()), null);
});

test("applyAttachments: Weighted Receiver zeroes the ADS cone, Stabilizing Rotor cuts both blooms, Heavy Magazine raises the hip cone", () => {
  const ads = applyAttachments({ still: 0.15, move: 0.4, bloom: 0.06 }, "ads", new Set(["Weighted Receiver"]));
  assert.deepEqual([ads.still, ads.move, ads.bloom], [0, 0, 0.06]);
  assert.equal(nStill(ads.still, ads.move, ads.bloom), 0, "no cone to grow out of: strafe from shot 1");
  assert.deepEqual(applyAttachments({ still: 0.15, move: 0.4, bloom: 0.06 }, "hip", new Set(["Weighted Receiver"])), { still: 0.15, move: 0.4, bloom: 0.06 }, "hipfire is untouched");
  const rotor = new Set(["Stabilizing Rotor"]);
  near(applyAttachments({ still: 1, move: 1.5, bloom: 0.1 }, "ads", rotor).bloom, 0.075, 1e-9, "rotor: ADS bloom ×0.75");
  near(applyAttachments({ still: 1, move: 1.5, bloom: 0.1 }, "hip", rotor).bloom, 0.075, 1e-9, "rotor: hip bloom ×0.75");
  const mag = applyAttachments({ still: 1, move: 1.5, bloom: 0.1 }, "hip", new Set(["Heavy Magazine"]));
  near(mag.still, 1.2, 1e-9); near(mag.move, 1.8, 1e-9);
  assert.deepEqual(applyAttachments({ still: null, move: 0.3, bloom: 0.05 }, "ads", new Set(["Weighted Receiver"])), { still: null, move: 0, bloom: 0.05 }, "a null passes through");
});


test("the calculator is a tab of weapon-compare.html that follows the page (weapon-adad.html only forwards there)", () => {
  const html = read("../weapon-compare.html"), mjs = read("../weapon-adad.mjs"), page = read("../weapon-compare.mjs");
  assert.match(read("../weapon-adad.html"), /weapon-compare\.html[^"]*#adad/, "the old page forwards");
  assert.match(html, /weapon-adad\.css\?v=/);
  assert.match(page, /import\("\.\/weapon-adad\.mjs\?v=[^"]+"\)/, "loaded when its tab is first shown");
  assert.match(page, /renderAdad\(\{/, "the page hands it the weapon, aim, stance, range and attachments");
  for (const id of ["wcAdad", "nBig", "nWhat", "nMeta", "nFormula", "inStill", "inMove", "inBloom", "inRpm", "inMax", "resetBox", "chart", "costChart", "costLegend", "costAt"]) assert.match(html, new RegExp(`id="${id}"`), id);
  // no second set of controls, no table, no 2018 version: the page's bar, loadout and range drive it
  for (const gone of ["btnAds", "btnHip", "btnStand", "btnCrouch", "attRow", "costDist", "costModeLoss", "adadVerHist", "wtable", "shotTable", "adadTbl"]) assert.doesNotMatch(html, new RegExp(`id="${gone}"`), gone);
  assert.doesNotMatch(mjs, /adad-2018\.json|adad-item-ids\.json|adad-images\.json/);
  assert.ok(!fs.existsSync(new URL("../assets/weapons/adad-2018.json", import.meta.url)));
  assert.match(read("../NOTICE"), /weapon-adad\.html/);
});

test("the attachments the calculator applies are the page loadout's cone and bloom parts", () => {
  assert.deepEqual(ATT_KEYS, ["Laser Sight", "Compensator", "Heavy Barrel", "Short Barrel", "Hybrid Laser", "Weighted Receiver", "Stabilizing Rotor", "Heavy Magazine"]);
  assert.deepEqual(ATT_EFFECTS["Laser Sight"], { hipMinCof: 0.67 }, "the laser factor is weapon-sim.mjs's");
  assert.deepEqual(ATT_EFFECTS["Weighted Receiver"], { adsZeroCof: 1 });
  assert.match(read("../weapon-adad.mjs"), /\.map\(canon\)\.filter\(\(n\) => ATT_KEYS\.includes\(n\)\)/, "a Muzzle Brake counts as a Compensator (weapon-sim canon)");
});
