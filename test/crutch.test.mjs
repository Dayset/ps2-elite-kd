// 🩼 Crutch (owner 2026-12-23): Tier B broad non-bullet item in top 3 weapons.
import test from "node:test";
import assert from "node:assert/strict";
import { crutchGroup, crutchTop3, crutchCleared } from "../crutch.mjs";
import { applyCrutchColumn, LITE_COLS } from "../scripts/build-ranks.mjs";

const ITEMS = {
  1: ["T9 CARV", "LMG"],
  2: ["HC1 Cougar", "Carbine"],
  3: ["C-4", "Explosive"],
  4: ["Spitfire Auto-Turret", "Infantry Abilities"],
  5: ["Orbital Strike Uplink", "Infantry Abilities"],
  6: ["The Flail", "Infantry Abilities"],
  7: ["MANA Anti-Infantry Turret", "Infantry Weapons"],
  8: ["Spear Anti-Vehicle Phalanx Turret", "Vehicle Weapons"],
  9: ["Frag Grenade", "Grenade"],
  10: ["NC15 Phoenix", "Rocket Launcher"],
  11: ["Carver", "Knife"],
  12: ["Hunter QCX", "Crossbow"],
  13: ["NCM2 Falcon", "AV MAX (Right)"],
  14: ["P2-120 AP", "Prowler Primary Weapon"],
  15: ["Lumine Edge", "Knife"],
  16: ["Prominence VE4", "Carbine"],
  17: ["ANT Top Turret", "ANT Top Turret"],
  18: ["Tank Mine", "Explosive"],
};

test("crutch groups: Tier B items count, bullet guns and vehicle weapons do not", () => {
  assert.equal(crutchGroup("C-4 ARX", "Explosive"), "C-4");
  assert.equal(crutchGroup("Bouncing Betty", "Explosive"), "Mine");
  assert.equal(crutchGroup("Spitfire Auto-Turret", "Infantry Abilities"), "Spitfire");
  assert.equal(crutchGroup("Orbital Strike Uplink", "Infantry Abilities"), "Orbital Strike");
  assert.equal(crutchGroup("The Flail", "Vehicle Weapons"), "Flail");
  assert.equal(crutchGroup("MANA Anti-Vehicle Turret", "Infantry Abilities"), "Stationary turret");
  assert.equal(crutchGroup("Frag Grenade", "Grenade"), "Grenade");
  assert.equal(crutchGroup("Lumine Edge", "Knife"), "Knife"); // knife tier, not a mine
  assert.equal(crutchGroup("Prominence VE4", "Carbine"), null); // bullet gun, substring trap
  assert.equal(crutchGroup("T9 CARV", "LMG"), null);
  assert.equal(crutchGroup("P2-120 AP", "Prowler Primary Weapon"), null);
  assert.equal(crutchGroup("ANT Top Turret", "ANT Top Turret"), null); // vehicle turret
});

test("top 3: place 2 and 3 mark, place 4 and unknown never mark", () => {
  assert.deepEqual(crutchTop3([[1, 9000], [2, 8000], [4, 7000]], ITEMS), { place: 3, group: "Spitfire", name: "Spitfire Auto-Turret", kills: 7000 });
  assert.equal(crutchTop3([[1, 9000], [5, 8000], [2, 7000]], ITEMS).place, 2);
  assert.equal(crutchTop3([[6, 9000], [1, 8000], [2, 7000]], ITEMS).place, 1);
  assert.equal(crutchTop3([[1, 9000], [2, 8000], [14, 7000], [3, 6000]], ITEMS), null);
  assert.equal(crutchTop3([[999, 9000], [1, 8000]], ITEMS), null);
  assert.equal(crutchTop3(null, ITEMS), null);
  assert.equal(crutchTop3([], ITEMS), null);
});

test("owner override in reviewed.json", () => {
  const rv = { players: { a: { crutch: "cleared" }, b: { statue: "cleared" } } };
  assert.equal(crutchCleared(rv, "a"), true);
  assert.equal(crutchCleared(rv, "b"), false);
  assert.equal(crutchCleared(null, "a"), false);
});

test("build: crm column marks top3 crutch, cleared and unknown get nothing", () => {
  const ranks = { cols: ["name", "slug"], rows: [["Kylix", "kylix"], ["Clean", "clean"], ["Cleared", "cleared"], ["Unknown", "unknown"]] };
  const crutchBy = new Map([
    ["kylix", { place: 1, group: "Flail", name: "The Flail", kills: 15812 }],
    ["cleared", { place: 2, group: "C-4", name: "C-4", kills: 5000 }],
  ]);
  const st = applyCrutchColumn(ranks, { players: { cleared: { crutch: "cleared" } } }, crutchBy);
  const ic = ranks.cols.indexOf("crm");
  assert.ok(ic >= 0);
  assert.ok(ranks.rows.every((r) => r.length === ranks.cols.length));
  const by = (slug) => ranks.rows.find((r) => r[1] === slug);
  assert.equal(by("kylix")[ic], 1);
  assert.equal(by("clean")[ic], null);
  assert.equal(by("cleared")[ic], null);
  assert.equal(by("unknown")[ic], null);
  assert.equal(st.marked, 1);
  assert.equal(st.players[0].slug, "kylix");
  assert.ok(LITE_COLS.includes("crm"));
});
