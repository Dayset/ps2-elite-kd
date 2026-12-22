// 🧼 Live Pure rank (owner 2026-12-22): server rank + faction rank by Pure,
// moving as kills land. Field order is the All players table sorted by Pure
// descending, ties by character name, adjacent unique ranks; the tracked
// player's own stored row never counts against him; unknown Zerg (no Pure)
// is in no field.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPureFields, pureRankIn, livePure, sortPureField } from "../live-pure-rank.mjs";
import { anchorValue } from "../live-session.mjs";

const rows = [
  { name: "Alpha", slug: "alpha", srv: "osprey", faction: "nc", pure: 1500 },
  { name: "Bravo", slug: "bravo", srv: "osprey", faction: "tr", pure: 1470.5 },
  { name: "JustV6me", slug: "justv6me", srv: "osprey", faction: "nc", pure: 1470.5034842888101 },
  { name: "Charlie", slug: "charlie", srv: "osprey", faction: "nc", pure: 1470.5 },
  { name: "Delta", slug: "delta", srv: "osprey", faction: "vs", pure: 1400 },
  { name: "Echo", slug: "echo", srv: "wainwright", faction: "nc", pure: 2000 },
  { name: "NoZerg", slug: "nozerg", srv: "osprey", faction: "nc", pure: null },
  { name: "NoFac", slug: "nofac", srv: "osprey", faction: null, pure: 1450 },
  { name: "NoSrv", slug: "nosrv", srv: null, faction: "nc", pure: 3000 },
];

test("pure fields: split by server and faction, unknown Pure in no field", () => {
  const f = buildPureFields(rows);
  assert.deepEqual(f.get("osprey").all.map((e) => e.slug),
    ["alpha", "justv6me", "bravo", "charlie", "nofac", "delta"]);
  assert.deepEqual(f.get("osprey").byFaction.get("nc").map((e) => e.slug),
    ["alpha", "justv6me", "charlie"]);
  assert.deepEqual(f.get("wainwright").all.map((e) => e.slug), ["echo"]);
});

test("pure rank at stored Pure reads exactly the table rank", () => {
  const f = buildPureFields(rows).get("osprey");
  assert.equal(pureRankIn(f.all, 1470.5034842888101, "JustV6me", "justv6me"), 2);
  assert.equal(pureRankIn(f.byFaction.get("nc"), 1470.5034842888101, "JustV6me", "justv6me"), 2);
});

test("pure rank crosses stored values as live Pure moves, ties by name", () => {
  const f = buildPureFields(rows).get("osprey");
  // Rise past Alpha: #1 on the server and in NC.
  assert.equal(pureRankIn(f.all, 1500.01, "JustV6me", "justv6me"), 1);
  assert.equal(pureRankIn(f.byFaction.get("nc"), 1500.01, "JustV6me", "justv6me"), 1);
  // Exactly Alpha's Pure: Alpha sorts before JustV6me by name, so still #2.
  assert.equal(pureRankIn(f.all, 1500, "JustV6me", "justv6me"), 2);
  // Fall to the Bravo/Charlie tie at 1470.5: Bravo < Charlie < JustV6me by
  // name, so both sit above him: server #4 (Alpha, Bravo, Charlie), NC #3.
  assert.equal(pureRankIn(f.all, 1470.5, "JustV6me", "justv6me"), 4);
  assert.equal(pureRankIn(f.byFaction.get("nc"), 1470.5, "JustV6me", "justv6me"), 3);
  // Fall below everyone on the server: last, #6 of 6 counted (own row out).
  assert.equal(pureRankIn(f.all, 1000, "JustV6me", "justv6me"), 6);
  assert.equal(pureRankIn(f.all, null, "JustV6me", "justv6me"), null);
  assert.equal(pureRankIn(null, 1470, "JustV6me", "justv6me"), null);
});

test("live Pure: lifetime base with anchored Zerg and G moves per kill", () => {
  // JustV6me stored inputs (2026-12-22 ranks): adjs0 1618.429104, Zerg 12,
  // G 4.123833067704988 -> Pure 1470.5034842888101.
  const life = livePure(1618.429104, 12, 4.123833067704988);
  assert.ok(Math.abs(life - 1470.5034842888101) < 1e-9, `stored Pure ${life}`);
  // 10 kills against a session Zerg of 60 and session G of 20, anchored
  // W=100 like the other session values: Zerg 12 -> 16.36, G 4.12 -> 5.57,
  // Pure falls, so both ranks can only drop or hold.
  const aZerg = anchorValue(12, 60 * 10, 10);
  const aG = anchorValue(4.123833067704988, 20 * 10, 10);
  const after = livePure(1618.429104, aZerg, aG);
  assert.ok(after < life, `Pure falls ${life} -> ${after}`);
  assert.ok(Math.abs(after - 1419.289856632981) < 1e-6, `anchored Pure ${after}`);
  // Unknown Zerg or G: no Pure, never a guessed number.
  assert.equal(livePure(1618.429104, null, 4.12), null);
  assert.equal(livePure(1618.429104, 12, null), null);
});

test("sortPureField: Pure descending, name breaks ties, non-finite dropped", () => {
  const s = sortPureField([
    { name: "Charlie", slug: "c", pure: 100 },
    { name: "alpha", slug: "a", pure: 100 },
    { name: "Bravo", slug: "b", pure: 200 },
    { name: "Ghost", slug: "g", pure: NaN },
  ]);
  assert.deepEqual(s.map((e) => e.slug), ["b", "a", "c"]);
});

test("live wiring: Pure rank in the session row + picker, pin chain bumped", () => {
  const root = new URL("../", import.meta.url);
  const js = readFileSync(new URL("live.mjs", root), "utf8");
  const swap = readFileSync(new URL("scripts/build-live.mjs", root), "utf8");
  const html = readFileSync(new URL("live.html", root), "utf8");
  const en = JSON.parse(readFileSync(new URL("i18n/en.json", root), "utf8"));
  assert.match(js, /from "\.\/live-pure-rank\.mjs\?v=20261222-purerank1"/);
  assert.match(js, /pureFields = buildPureFields\(/);
  assert.match(js, /pureRankIn\(pureField\.all, pureLive, me\.name, pureSlug\)/);
  assert.match(js, /pureRankIn\(facField, pureLive, me\.name, pureSlug\)/);
  for (const src of [swap, html]) {
    assert.match(src, /<input type="checkbox" data-sess="pure" checked>/);
  }
  assert.match(swap, /export const LIVE_JS = "live\.mjs\?v=20261222-purerank1";/);
  assert.match(html, /<script type="module" src="live\.mjs\?v=20261222-purerank1"><\/script>/);
  for (const k of ["live.sessPure", "live.sessPureTip", "live.sessPureTipNone"]) {
    assert.equal(typeof en[k], "string", `${k} is in en.json`);
  }
});
