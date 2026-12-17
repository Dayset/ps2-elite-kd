/**
 * 👥 Twins debug column (owner 2026-12-17): closest fingerprint twin
 * for every measured player, name over similarity %, debug only.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { twinScores, twinSimilarity, applyTwinsColumns } from "../twins.mjs";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("twin scores", () => {
  it("nearest neighbour wins, similarity falls with distance", () => {
    const scores = twinScores(new Map([
      ["a", { name: "A", vec: [50, 0.5, 0.05] }],
      ["b", { name: "B", vec: [51, 0.51, 0.049] }],
      ["c", { name: "C", vec: [5, 0.1, 0.005] }],
    ]));
    assert.equal(scores.get("a").twin, "B");
    assert.equal(scores.get("b").twin, "A");
    assert.ok(scores.get("a").pct > scores.get("c").pct);
    assert.equal(twinSimilarity(0), 100);
    assert.ok(twinSimilarity(0.5) > 70 && twinSimilarity(0.5) < 75);
    assert.equal(twinScores(new Map()).size, 0);
  });
  it("applyTwinsColumns appends twin and twinPct, null unmeasured", () => {
    const ranks = { cols: ["name", "slug"], rows: [["A", "a"], ["B", "b"]] };
    const out = applyTwinsColumns(ranks, new Map([["a", { twin: "B", pct: 72.5, group: 4 }]]));
    assert.deepEqual(ranks.cols, ["name", "slug", "twin", "twinPct", "twinGroup"]);
    assert.deepEqual(ranks.rows, [["A", "a", "B", 72.5, 4], ["B", "b", null, null, null]]);
    assert.equal(out.measured, 1);
  });
});

describe("twins wiring", () => {
  it("build gates on Chain pool and carries twin in lite", () => {
    const src = read("scripts/build-ranks.mjs");
    assert.match(src, /applyTwinsColumns\(ranks, twinScores\(twinEntries\)\)/);
    assert.ok(src.includes('"chain", "twin", "twinPct", "twinGroup", "inf"'), "LITE_COLS carries twin after chain");
  });
  it("debug only in both tables, name over percentage", () => {
    const rk = read("rankings.mjs");
    assert.ok(rk.indexOf('id: "twinPct"') > rk.indexOf("const DEBUG = ["), "twins in Rankings DEBUG");
    assert.match(rk, /twin-name/);
    const st = read("stats-table.mjs");
    assert.ok(st.indexOf('id: "twinPct"') > st.indexOf("const adjDebugCols = ["), "twins in Stats debug");
    assert.match(st, /payload\.cols\.indexOf\("twin"\)/);
    assert.match(read("debug-cols.mjs"), /twinPct: "adjs"/);
  });
});
