// 🏰 Per-base attacker / defender averages (owner 2026-12-18): stored base rosters + the site's own stats.
import test from "node:test";
import assert from "node:assert/strict";
globalThis.location ??= { search: "", pathname: "/oracle/", href: "https://example.test/oracle/" };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const { rosterSides, addRosters, baseAvg } = await import("../base-sides.mjs");
const { valueIndex } = await import("../scripts/build-base-sides.mjs");
const { sidesLine } = await import("../oracle/js/fights.js");

const V = { a: { ivi: 300, zerg: 40 }, b: { ivi: 100, zerg: null }, c: { ivi: 200, zerg: 20 }, d: null };
const look = (cid) => V[cid] ?? null;
const cap = { t: 100, w: 1, z: 2, f: 300, fn: "Base A", r: "cap", old: "VS", fac: "NC", pl: [["a", "NC", 3, 0, 1], ["b", "TR", 0, 1, 0], ["c", "VS", 1, 2, 0], ["d", "VS", 0, 0, 0], ["e", null, 0, 0, 1]] };
const def = { t: 200, w: 1, z: 2, f: 300, fn: "Base A", r: "def", old: "VS", fac: "VS", pl: [["c", "VS", 2, 0, 1], ["a", "NC", 0, 1, 0]] };

test("defenders = owner before the flip, attackers = everyone else; unknown faction left out", () => {
  const s = rosterSides(cap, look);
  assert.deepEqual(s.att, [V.a, V.b]);
  assert.deepEqual(s.def, [V.c, null]);
  assert.equal(rosterSides({ ...cap, old: null }, look), null);
});

test("sums add up across runs, each row once (upTo < t ≤ until)", () => {
  let st = addRosters(null, [cap, def], look, 150);
  assert.equal(st.upTo, 150);
  assert.deepEqual(st.bases["300"].a, [2, 400, 2, 40, 1]);
  st = addRosters(st, [cap, def], look, 300); // cap is not counted twice
  const e = st.bases["300"];
  assert.equal(e.cap, 1); assert.equal(e.def, 1);
  assert.deepEqual(e.a, [3, 700, 3, 80, 2]);
  assert.deepEqual(e.d, [3, 400, 2, 40, 2]);
  assert.deepEqual(baseAvg(e), { caps: 1, defs: 1, att: { n: 3, per: 1.5, ivi: 233, zerg: 40 }, def: { n: 3, per: 1.5, ivi: 200, zerg: 20 } });
});

test("values come from the site's ranks-lite by name (cid-names)", () => {
  const lite = { cols: ["name", "ivi", "inflation", "apk", "rvp", "crp"], rows: [["Ann", 310, 1.2, 0.3, null, null], ["Bob", 0, 1.1, 0.2, null, null]] };
  const of = valueIndex({ 1: ["Ann"], 2: "Bob" }, lite);
  assert.equal(of("1").ivi, 310);
  assert.equal(of("2").ivi, null, "iVi 0 = unknown");
  assert.equal(of("3"), null);
});

test("map Oracle line: attackers vs defenders, nothing when the base has no data", () => {
  const data = { bases: { 300: addRosters(null, [cap], look, 150).bases["300"] } };
  const html = sidesLine(300, data);
  assert.match(html, /Att 👥2 ⚔️200 🪳40 · Def 👥2 ⚔️200 🪳20/);
  assert.equal(sidesLine(999, data), "");
  assert.equal(sidesLine(300, null), "");
});
