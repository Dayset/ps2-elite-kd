/**
 * ⛓ Chain debug column (owner 2026-12-16): ksk + multi combined
 * percentile from Honu XP detail, 300+ XP kills gate, debug only in
 * both tables, grouped next to 🤝 Assists.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { chainScores, applyChainColumn, CHAIN_MIN_XP_KILLS } from "../chain.mjs";
import { sessionMetrics } from "../session-stats.mjs";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("chain scores", () => {
  it("ranks ksk and multi together the G way", () => {
    const scores = chainScores(new Map([
      ["top", { ksk: 0.65, multi: 0.06 }],
      ["mid", { ksk: 0.45, multi: 0.03 }],
      ["low", { ksk: 0.16, multi: 0.01 }],
      ["one-sided", { ksk: 0.66, multi: 0.005 }],
    ]));
    assert.ok(scores.get("top") > scores.get("mid"));
    assert.ok(scores.get("mid") > scores.get("low"));
    // Extreme on one side only scores below the balanced top.
    assert.ok(scores.get("one-sided") < scores.get("top"));
    assert.equal(chainScores(new Map()).size, 0);
    assert.equal(chainScores(new Map([["x", { ksk: null, multi: 0.03 }]])).size, 0);
  });
  it("applyChainColumn appends chain, null where unmeasured", () => {
    const ranks = { cols: ["name", "slug"], rows: [["A", "a"], ["B", "b"]] };
    const out = applyChainColumn(ranks, new Map([["a", 91.3]]));
    assert.deepEqual(ranks.cols, ["name", "slug", "chain"]);
    assert.deepEqual(ranks.rows, [["A", "a", 91.3], ["B", "b", null]]);
    assert.equal(out.measured, 1);
    assert.equal(out.minXpKills, CHAIN_MIN_XP_KILLS);
  });
  it("s_multi counts Multiple Kill XP per kill", () => {
    const xp = {
      source: "honu-exp-all",
      sessions: { 1: { s: 1, sec: 3600, k: 100, d: 20, g: { 1: [100, 10000], 8: [50, 500], 25: [4, 100] }, r: {} } },
    };
    const sm = sessionMetrics({ xp });
    assert.equal(sm.values.s_ksk, 0.5);
    assert.equal(sm.values.s_multi, 0.04);
  });
});

describe("chain wiring", () => {
  it("build-ranks gates at 300 XP kills and carries chain in lite", () => {
    const src = read("scripts/build-ranks.mjs");
    assert.match(src, /sm\.xpKills >= CHAIN_MIN_XP_KILLS/);
    assert.match(src, /applyChainColumn\(ranks, chainScoreMap\)/);
    assert.ok(src.includes('"apk", "revk", "chain", "twin", "twinPct", "twinGroup", "inf"'), "LITE_COLS carries chain after revk");
  });
  it("debug only in both tables, grouped next to Assists", () => {
    const rk = read("rankings.mjs");
    assert.ok(rk.indexOf('id: "chain"') > rk.indexOf("const DEBUG = ["), "chain in Rankings DEBUG");
    assert.ok(!rk.slice(rk.indexOf("const VISIBLE = ["), rk.indexOf("const DEBUG = [")).includes('id: "chain"'), "not visible");
    const st = read("stats-table.mjs");
    assert.ok(st.indexOf('id: "chain"') > st.indexOf("const adjDebugCols = ["), "chain in Stats debug");
    assert.match(st, /payload\.cols\.indexOf\("chain"\)/);
    assert.match(read("debug-cols.mjs"), /chain: "apk"/);
  });
});
