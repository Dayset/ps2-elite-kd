// 🥔 Potato and 🥦 Vegetable (owner 2026-12-23): cannot aim marks, infantry mains only.
import test from "node:test";
import assert from "node:assert/strict";
import { potatoMarked, vegetableMarked, aimCleared, AIM_CUTS } from "../aim-marks.mjs";
import { applyAimColumns, LITE_COLS } from "../scripts/build-ranks.mjs";

test("potato: low acc, HSR and KPM together, infantry main only", () => {
  assert.equal(potatoMarked({ acc: 12, hsr: 10, kpm: 0.12, inf: 90 }), true);
  assert.equal(potatoMarked({ acc: 12, hsr: 10, kpm: 0.3, inf: 90 }), false); // kills fast, not potato
  assert.equal(potatoMarked({ acc: 20, hsr: 10, kpm: 0.12, inf: 90 }), false);
  assert.equal(potatoMarked({ acc: 8, hsr: 5, kpm: 0.1, inf: 20 }), false); // vehicle main, different shitter
  assert.equal(potatoMarked({ acc: null, hsr: 10, kpm: 0.12, inf: 90 }), false);
});

test("vegetable: bottom 10% acc and HSR, no KPM condition, infantry main only", () => {
  assert.equal(vegetableMarked({ acc: 11, hsr: 9, inf: 85 }), true);
  assert.equal(vegetableMarked({ acc: 11, hsr: 15, inf: 85 }), false);
  assert.equal(vegetableMarked({ acc: 9, hsr: 6, inf: 10 }), false); // vehicle main excluded
  assert.equal(vegetableMarked({ acc: 11, hsr: null, inf: 85 }), false);
});

test("per room cuts, never carried across", () => {
  assert.notDeepEqual(AIM_CUTS.pc, AIM_CUTS.ps);
  assert.equal(potatoMarked({ acc: 14.2, hsr: 10, kpm: 0.12, inf: 90 }, "pc"), false);
  assert.equal(potatoMarked({ acc: 14.2, hsr: 10, kpm: 0.12, inf: 90 }, "ps"), true);
});

test("owner overrides", () => {
  const rv = { players: { a: { potato: "cleared" }, b: { vegetable: "cleared" } } };
  assert.equal(aimCleared(rv, "a", "potato"), true);
  assert.equal(aimCleared(rv, "a", "vegetable"), false);
  assert.equal(aimCleared(rv, "b", "vegetable"), true);
});

test("build: ptm and vgm columns, vehicle main and cleared get nothing", () => {
  const ranks = {
    cols: ["name", "slug", "acc", "hsr", "kpm", "inf"],
    rows: [
      ["PotatoVeg", "potatoveg", 11, 9, 0.12, 90],
      ["PotatoOnly", "potatoonly", 13.5, 12.5, 0.15, 90],
      ["VehicleMain", "vehiclemain", 8, 5, 0.1, 10],
      ["Cleared", "cleared", 11, 9, 0.12, 90],
      ["Clean", "clean", 28, 35, 0.6, 90],
    ],
  };
  const st = applyAimColumns(ranks, { players: { cleared: { potato: "cleared", vegetable: "cleared" } } }, "pc");
  const ip = ranks.cols.indexOf("ptm"), iv = ranks.cols.indexOf("vgm");
  assert.ok(ip >= 0 && iv === ip + 1);
  assert.ok(ranks.rows.every((r) => r.length === ranks.cols.length));
  const by = (slug) => ranks.rows.find((r) => r[1] === slug);
  assert.equal(by("potatoveg")[ip], 1);
  assert.equal(by("potatoveg")[iv], 1);
  assert.equal(by("potatoonly")[ip], 1);
  assert.equal(by("potatoonly")[iv], null);
  assert.equal(by("vehiclemain")[ip], null);
  assert.equal(by("vehiclemain")[iv], null);
  assert.equal(by("cleared")[ip], null);
  assert.equal(by("clean")[ip], null);
  assert.equal(st.potato.marked, 2);
  assert.equal(st.vegetable.marked, 1);
  assert.ok(LITE_COLS.includes("ptm") && LITE_COLS.includes("vgm"));
});
