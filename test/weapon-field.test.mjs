import test from "node:test";
import assert from "node:assert/strict";
import { fieldScores, trials } from "../weapon-field.mjs";
import { simParams, simulate, rng, slotOf } from "../weapon-sim.mjs";
import { classResult } from "../weapon-compare.mjs";
import { toProfile } from "../replay/weapons.mjs";

const p = toProfile([600, 30, 1950, 167, 125, 10, 90, 2, 1, "auto"]);
const fm = {
  fire_refire_ms: 100, cof_recoil: .1, recoil_magnitude_min: .5, recoil_magnitude_max: .5,
  recoil_first_shot_modifier: 2, recoil_horizontal_min: .15, recoil_horizontal_max: .25,
  recoil_horizontal_tolerance: .4, recoil_recovery_rate: 20,
};
const states = [0, 1, 2, 5].map(id => ({ player_state_id: id, cof_min: id >= 2 ? .4 : .1, cof_max: 3 }));
const gun = {
  w: { p, name: "Test", cat: "Assault Rifle" },
  rec: { fm, states, adsFm: fm, adsStates: states },
  desc: {}, slots: { barrel: ["Compensator"], rail: ["Forward Grip","Laser Sight","Darklight Flashlight"] },
};

test("recoil and distance determine hits without an input accuracy", () => {
  const P = simParams(p, fm, states, { comp: .5, aimY: .12 });
  assert.equal(P.acc, undefined);
  const run = (params, range) => trials(params, 6, range, 1000, 81, 137);
  const far = run(P, 60);
  assert.ok(far.hit < run(P, 10).hit);
  assert.ok(far.hit < run({ ...P, vMin: 0, vMax: 0, hMin: 0, hMax: 0 }, 60).hit);
  assert.ok(run({ ...P, aimY: .45 }, 10).head > run(P, 10).head);
  assert.deepEqual(far, run(P, 60));
});

test("per-pellet tally agrees with traced impacts, including misses", () => {
  const P = simParams({ ...p, pellets: 6 }, fm, states, { aimY: .12 });
  const tally = { total: 0, hits: 0, heads: 0 };
  const { shots } = simulate(P, { burst: 2, distance: 30, hp: 2000, tally,
    tracking: { radius: .4, random: rng(81) } }, rng(42), true);
  assert.equal(tally.total, shots.length);
  assert.equal(tally.hits, shots.filter(s => s.zone).length);
  assert.equal(tally.heads, shots.filter(s => s.zone === "head").length);
  assert.ok(tally.hits < tally.total);
});

test("failed trials cannot produce a fast time or a false headshot percentage", () => {
  const P = simParams(p, fm, states, { aimX: 100, aimY: 100 });
  const result = trials(P, 1, 10, 1000, 9, 1);
  assert.equal(result.ms, Infinity);
  assert.equal(result.head, null);
  assert.equal(result.success, 0);
});

test("recommendations use legal slots, improve on stock and support moving-only practice", () => {
  const rows = fieldScores(gun, [10,30,60], 1000, false, true);
  assert.ok(rows.some(row => row.names.length));
  for (const row of rows) {
    assert.match(row.stance, /Move$/);
    assert.ok(!row.names.includes("Darklight Flashlight"));
    assert.equal(new Set(row.names.map(slotOf)).size, row.names.length);
    if (row.names.length) assert.ok(row.ms * 1.03 < row.stock);
    assert.equal(row.without.length, row.names.length);
    assert.ok(row.without.every(t => t >= row.ms));
  }
  const [unmodified] = fieldScores({ ...gun, slots: {} }, [30], 1000, true);
  assert.deepEqual(unmodified.names, []);
  assert.equal(unmodified.ms, unmodified.stock);
});

test("variant counts are stable across ranges even when unrelated guns tie", () => {
  for (const time of [300, 500]) {
    const rows = [300, 300, time].map((ms,id) => ({ w: { id, raw: "same", group: id === 2 ? 1 : 0 }, ms }));
    assert.equal(classResult(rows, 2).count, 2);
    assert.equal(classResult(rows, 2).rank, time === 300 ? 1 : 2);
  }
});
