// 🗿 Statue (owner 2026-12-13): objective avoidance badge, stacks with 🛖 / 🚜.
import test from "node:test";
import assert from "node:assert/strict";
import { statueMarked, statueCleared, STATUE_RATE_MAX, STATUE_HOURS_MIN } from "../statue.mjs";
import { applyHutColumn, LITE_COLS } from "../scripts/build-ranks.mjs";

test("statue rule: under 0.5 captures/hour over 100+ hours, unknown never marks", () => {
  assert.equal(STATUE_RATE_MAX, 0.5);
  assert.equal(STATUE_HOURS_MIN, 100);
  assert.equal(statueMarked(0.21, 6380), true); // LapinFonce shape
  assert.equal(statueMarked(0.49, 100), true);
  assert.equal(statueMarked(0.5, 5000), false); // at the cut is not under it
  assert.equal(statueMarked(0.1, 99), false); // too few hours for the rate to mean anything
  assert.equal(statueMarked(null, 5000), false);
  assert.equal(statueMarked(0.1, null), false);
  assert.equal(statueMarked(undefined, undefined), false);
});

test("owner override in reviewed.json", () => {
  const rv = { players: { a: { statue: "cleared" }, b: { hut: "cleared" } } };
  assert.equal(statueCleared(rv, "a"), true);
  assert.equal(statueCleared(rv, "b"), false);
  assert.equal(statueCleared(null, "a"), false);
});

test("build: stm column stacks with hutMk, cleared and unknown get nothing", () => {
  const cols = ["name", "slug", "act", "kpm", "kd", "acc", "inf", "adjs", "ivi", "apk", "hsr"];
  const pop = Array.from({ length: 100 }, (_, i) => [`P${i}`, `p${i}`, (i + 1) / 100, (i + 1) / 100, 1, i + 1, 90, i, 100 - i, 0.3, 20]);
  // CamperStatue earns 🛖 by Diff damping and 🗿 by capture rate: both marks stand.
  pop.push(["CamperStatue", "camperstatue", 0.05, 0.02, 1, 5, 99, 200, -5, 0.3, 20]);
  pop.push(["StatueOnly", "statueonly", 0.9, 0.9, 1, 50, 20, 50, 50, 0.3, 20]); // vehicle-main shape, no 🛖
  pop.push(["ClearedStatue", "clearedstatue", 0.9, 0.9, 1, 50, 20, 50, 50, 0.3, 20]);
  const ranks = { cols: cols.slice(), rows: pop };
  const statueBy = new Map([["camperstatue", [0.21, 6380]], ["statueonly", [0.4, 900]], ["clearedstatue", [0.3, 900]], ["p0", [0.9, 900]]]);
  statueBy.measured = 24863;
  const st = applyHutColumn(ranks, { players: { clearedstatue: { statue: "cleared" } } }, { statueBy });
  const im = ranks.cols.indexOf("hutMk"), is = ranks.cols.indexOf("stm");
  assert.ok(is === im + 1);
  assert.ok(ranks.rows.every((r) => r.length === ranks.cols.length));
  const by = (slug) => ranks.rows.find((r) => r[1] === slug);
  assert.equal(by("camperstatue")[im], 1);
  assert.equal(by("camperstatue")[is], 1);
  assert.equal(by("statueonly")[is], 1);
  assert.equal(by("clearedstatue")[is], null);
  assert.equal(by("p0")[is], null); // measured but over the cut
  assert.equal(by("p1")[is], null); // unknown rate never marks
  assert.equal(st.statue.marked, 2);
  assert.equal(st.statue.measured, 24863);
  assert.equal(st.statue.withHut, 1);
  assert.deepEqual(st.statue.players.map((p) => p.slug), ["camperstatue", "statueonly"]); // lowest rate first
  assert.ok(LITE_COLS.includes("stm"));
});
