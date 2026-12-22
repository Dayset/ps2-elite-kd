// 🧼 Pure odometer (pure-odo.html, owner 2026-12-22): separate page like
// the 🪳 Zerg meter, server rank and faction rank as odometer numbers.
// The wheels must land exactly on the true rank every event, including
// digit-count crossings, and the rank math is the live page's reused.
// test-select-reaches: pure-odo.mjs pure-odo.html pure-odo-model.mjs
// test-select: imports only
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computePureRanks, buildPureFields, wheelPlan, rankDigits, parseLayoutOptions } from "../pure-odo-model.mjs";
import { traitPools } from "../trait-scores.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("wheel plan lands exactly on the rank, both directions", () => {
  for (const [prev, next] of [[313, 311], [311, 360], [360, 97], [97, 100], [100, 99], [99, 1000], [1000, 999], [1, 7437], [7437, 1], [313, 313]]) {
    const plan = wheelPlan(prev, next);
    assert.equal(plan.digits, String(next), `${prev} to ${next} digits`);
    assert.equal(plan.wheels.length, String(next).length, `${prev} to ${next} wheel count`);
    for (const w of plan.wheels) {
      assert.equal(w.to, Number(String(next)[String(next).length - 1 - w.place]), `${prev} to ${next} place ${w.place} digit`);
      if (w.from != null) {
        assert.equal(((w.from + w.step) % 10 + 10) % 10, w.to, `${prev} to ${next} place ${w.place} end state`);
        assert.ok(Math.abs(w.step) <= 9, "never the long way round");
        if (next > prev) assert.ok(w.step >= 0, "number rose, wheels roll forward");
        if (next < prev) assert.ok(w.step <= 0, "number fell, wheels roll back");
      } else {
        assert.equal(w.step, 0, "a new wheel snaps to its digit");
      }
    }
  }
});

test("digit-count crossings: #97 to #100 gains a wheel, #313 to #99 drops one", () => {
  const up = wheelPlan(97, 100);
  assert.deepEqual(up.wheels.map((w) => [w.place, w.from, w.to]), [[2, null, 1], [1, 9, 0], [0, 7, 0]]);
  const down = wheelPlan(313, 99);
  assert.deepEqual(down.wheels.map((w) => [w.place, w.from, w.to]), [[1, 1, 9], [0, 3, 9]]);
  // First reading snaps; no rank, no plan (wheels hold their reading).
  assert.deepEqual(wheelPlan(null, 313).wheels.map((w) => w.from), [null, null, null]);
  assert.equal(wheelPlan(313, null), null);
  assert.equal(wheelPlan(313, 0), null);
  assert.equal(rankDigits(97), "97");
  assert.equal(rankDigits(null), null);
  assert.equal(rankDigits(3.5), null);
});

// A small field around JustV6me's stored inputs (2026-12-22: adjs0
// 1618.429104, Zerg 12, G 4.123833067704988, Pure 1470.5034842888101).
const cached = {
  name: "JustV6me", slug: "justv6me", srv: "osprey", faction: "nc",
  adjs: 1618.429104, adjs0: 1618.429104, zerg: 12, gExact: 4.123833067704988, apk: 0.309,
};
const fields = buildPureFields([
  { name: "Alpha", slug: "alpha", srv: "osprey", faction: "nc", pure: 1500 },
  { name: "JustV6me", slug: "justv6me", srv: "osprey", faction: "nc", pure: 1470.5034842888101 },
  { name: "Bravo", slug: "bravo", srv: "osprey", faction: "tr", pure: 1400 },
  { name: "Charlie", slug: "charlie", srv: "osprey", faction: "nc", pure: 1300 },
]);
const base = {
  cached, name: "JustV6me", slug: "justv6me", pureFields: fields,
  pools: { rkd: [0.5, 1, 1.5, 2, 2.44, 3], pvs: [0.1, 0.5, 1, 2, 4.98, 8] },
  sessTp: null, kills: 0, deaths: 0, assists: 0, fights: [], minutes: 0,
};

test("rest ranks read exactly as the stored table, before any fight", () => {
  const r = computePureRanks(base);
  assert.ok(Math.abs(r.pure - 1470.5034842888101) < 1e-9, `stored Pure ${r.pure}`);
  assert.equal(r.srvRank, 2);
  assert.equal(r.facRank, 2);
});

test("a death before the first kill holds the anchors, like the live page", () => {
  const r = computePureRanks({ ...base, deaths: 1, fights: [{ cid: "1", iv: 900, kpm: 1.2, won: false }], minutes: 1 });
  assert.equal(r.srvRank, 2);
  assert.equal(r.facRank, 2);
  assert.ok(Math.abs(r.pure - 1470.5034842888101) < 1e-9);
});

test("kills and deaths move Pure through the anchored session values", () => {
  // 50 kills and 50 deaths against weak enemies with many assists:
  // session Inflation and apk push session Zerg to 80, anchored Zerg
  // 12 to 34.67, Pure falls across Bravo's stored 1400, server rank
  // worsens #2 to #3, faction rank holds #2 (Charlie at 1300).
  const sessTp = traitPools({
    adjs: [100, 500, 1000, 1618, 2500], ivi: [100, 500, 1000, 1618, 2500],
    inflation: [0.5, 0.8, 1, 1.5, 3, 5], apk: [0.05, 0.15, 0.309, 0.5, 0.8],
  });
  const fights = [];
  for (let i = 0; i < 50; i++) fights.push({ cid: `k${i}`, iv: 300, kpm: 0.3 + (i % 10) * 0.3, won: true });
  for (let i = 0; i < 50; i++) fights.push({ cid: `d${i}`, iv: 300, kpm: 0.3 + (i % 10) * 0.3, won: false });
  const r = computePureRanks({ ...base, sessTp, kills: 50, deaths: 50, assists: 40, fights, minutes: 54.1 });
  assert.ok(Math.abs(r.pure - 1311.1281460261662) < 1e-6, `Pure falls ${r.pure}`);
  assert.equal(r.srvRank, 3);
  assert.equal(r.facRank, 2);
  assert.ok(Number.isFinite(r.anchoredG), "anchored G computed");
});

test("page wiring: separate page, reused formulas, pin chain, fallback", () => {
  const html = read("pure-odo.html");
  const js = read("pure-odo.mjs");
  const model = read("pure-odo-model.mjs");
  assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin" \/>/);
  assert.match(html, /pure-odo\.mjs\?v=20261222-pureodo2/);
  assert.match(js, /from "\.\/pure-odo-model\.mjs\?v=20261222-pureodo2"/);
  // Faction on top, both rows in one shared grid so the first digits
  // align whatever the label length or digit count (owner 2026-12-22).
  assert.ok(html.indexOf('id="poFacRow"') < html.indexOf('id="poSrvRow"'), "faction row above server row");
  assert.match(html, /\.po-rows \{ display: grid; grid-template-columns: auto auto auto;/);
  assert.match(html, /row-gap: calc\(var\(--po-gap, 2\) \* 1vh\)/);
  assert.match(js, /parseLayoutOptions\(params\)/);
  assert.match(js, /from "\.\/live-pure-rank\.mjs\?v=20261222-purerank1"/);
  assert.match(model, /from "\.\/live-session\.mjs\?v=20261222-sessiong1"/);
  assert.match(model, /from "\.\/live-pure-rank\.mjs\?v=20261222-purerank1"/);
  // Same live feed as the live page: Death plus the assist XP ids.
  assert.match(js, /classifyDeath\(j\.payload, me\.cid\)/);
  assert.match(js, /DPS_ASSIST_XP/);
  // Reduced motion snaps to the final digits; data-value is final at once.
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /el\.dataset\.value = plan\.digits/);
  // Character parameter follows the overlay convention.
  assert.match(js, /params\.get\("names"\)/);
});

test("layout options: smaller size and gap, invalid falls back", () => {
  const p = (s) => new URLSearchParams(s);
  assert.deepEqual(parseLayoutOptions(p("")), { scale: 1, gapVh: 2 });
  assert.deepEqual(parseLayoutOptions(p("size=0.6&gap=0.5")), { scale: 0.6, gapVh: 0.5 });
  assert.deepEqual(parseLayoutOptions(p("size=0&gap=-1")), { scale: 1, gapVh: 2 });
  assert.deepEqual(parseLayoutOptions(p("size=abc&gap=xyz")), { scale: 1, gapVh: 2 });
  assert.deepEqual(parseLayoutOptions(p("size=&gap=")), { scale: 1, gapVh: 2 });
  assert.deepEqual(parseLayoutOptions(p("size=99&gap=99")), { scale: 2, gapVh: 10 });
  assert.deepEqual(parseLayoutOptions(p("size=0.01&gap=0")), { scale: 0.2, gapVh: 0 });
  assert.deepEqual(parseLayoutOptions(null), { scale: 1, gapVh: 2 });
});
