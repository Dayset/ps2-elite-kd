// Zerg iVi (owner 2026-12-15): debug-only column, Zerg and iVi sorted
// together the G way: (1 - zergRank/N) x (1 - iviRank/N) x 100, the
// share of scored players beaten on both at once. Sorting by it finds
// who is highest Zerg and highest iVi at the same time. On the
// 2026-12-15 snapshot EUTigerLark tops PC at 98.57% (Zerg 95, iVi
// 2005); Volt1geur has more iVi (2097) but less Zerg (85), 95.56%.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { zergIvIScores } from "../ivi-combo.mjs";
import { traitPools, zergScore } from "../trait-scores.mjs";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("zergIvIScores: G-style rank-share product, unknown Zerg stays out", () => {
  const rows = [
    { name: "both", adjs: 2000, zerg: 95 },
    { name: "iviOnly", adjs: 2800, zerg: 5 },
    { name: "zergOnly", adjs: 900, zerg: 99 },
    { name: "mid", adjs: 500, zerg: 50 },
    { name: "unknown", adjs: 3000, zerg: null },
    { name: "noIvi", adjs: null, zerg: 90 },
  ];
  const s = zergIvIScores(rows);
  assert.equal(s.size, 4, "only rows with both values are scored");
  assert.ok(!s.has(rows[4]) && !s.has(rows[5]), "unknown never counted as known");
  // N=4: both is Zerg rank 2, iVi rank 2: (1-2/4)(1-2/4)x100 = 25.
  assert.equal(s.get(rows[0]), 25);
  assert.ok(s.get(rows[0]) > s.get(rows[1]), "top iVi alone does not top it");
  assert.ok(s.get(rows[0]) > s.get(rows[2]), "top Zerg alone does not top it");
  for (const v of s.values()) assert.ok(v >= 0 && v < 100, `in range: ${v}`);
  assert.equal(zergIvIScores([]).size, 0);
  assert.equal(zergIvIScores(null).size, 0);
});

test("on the checked-in snapshot: the top Zerg iVi player is high on both, in both rooms", () => {
  for (const file of ["data/ranks.json", "data-ps/ranks.json"]) {
    const payload = JSON.parse(read(file));
    const idx = Object.fromEntries(payload.cols.map((c, i) => [c, i]));
    const rows = payload.rows.map((r) => ({
      name: r[idx.name], adjs: r[idx.adjs], ivi: r[idx.ivi],
      inflation: r[idx.inflation], apk: r[idx.apk], rvp: r[idx.rvp], crp: r[idx.crp],
    }));
    const tp = traitPools({
      adjs: rows.map((r) => r.adjs), ivi: rows.map((r) => r.ivi),
      inflation: rows.map((r) => r.inflation), apk: rows.map((r) => r.apk),
    });
    for (const r of rows) {
      const z = zergScore(tp, r.inflation, r.apk, r.rvp, r.crp);
      r.zerg = z ? z.score : null;
    }
    const scores = zergIvIScores(rows);
    for (const r of rows) r.zergivi = scores.get(r) ?? null;
    const scored = rows.filter((r) => r.zergivi != null);
    assert.ok(scored.length > 1000, `${file}: scored ${scored.length}`);
    const top = scored.slice().sort((a, b) => b.zergivi - a.zergivi)[0];
    assert.ok(top.zerg >= 75, `${file}: top ${top.name} Zerg ${top.zerg}`);
    assert.ok(top.adjs >= 1200, `${file}: top ${top.name} iVi ${top.adjs}`);
    assert.ok(top.zergivi > 80, `${file}: top ${top.name} reads ${top.zergivi}`);
    for (const r of scored) {
      if (r.zerg < 50 || r.adjs < 1000) assert.ok(r.zergivi < top.zergivi, `${file}: ${r.name}`);
    }
    const vals = scored.map((r) => r.zergivi).sort((a, b) => a - b);
    const median = vals[Math.floor(vals.length / 2)];
    assert.ok(median > 10 && median < 25, `${file}: median ${median}, G-like`);
  }
});

test("rankings: zergivi is a debug column after Pure, computed at load with a pool", () => {
  const src = read("rankings.mjs");
  const vis = src.slice(src.indexOf("const VISIBLE = ["), src.indexOf("const DEBUG = ["));
  assert.ok(!vis.includes('id: "zergivi"'), "not a visible column");
  const dbg = src.slice(src.indexOf("const DEBUG = ["), src.indexOf("const PUBLIC = ["));
  assert.ok(dbg.indexOf('id: "pureivi"') < dbg.indexOf('id: "zergivi"'), "after Pure");
  assert.ok(dbg.indexOf('id: "zergivi"') < dbg.indexOf('id: "mech"'), "before Mech");
  const block = dbg.slice(dbg.indexOf('id: "zergivi"'), dbg.indexOf('{ id: "mech"'));
  assert.ok(block.includes('tr("col.zergivi"') && block.includes('tr("tip.zergivi"'), "i18n keys");
  assert.ok(block.includes("pct: true"), "reads as a percent, like G");
  assert.ok(src.includes('from "./ivi-combo.mjs?v=20261215-ivicombo1"'), "imports the module");
  assert.ok(src.includes("const zScores = zergIvIScores(rows);"), "population score at load");
  assert.ok(src.includes('["diff", "zerg", "pureivi", "zergivi", "lowinfivi"]'), "pool for positions and pct");
  assert.ok(src.includes("zergivi: 14"), "fixed column width set");
});

test("stats table: zergivi is a debug column from the same load as G", () => {
  const src = read("stats-table.mjs");
  const vis = src.slice(src.indexOf("const adjVisibleCols = ["), src.indexOf("const adjDebugCols"));
  assert.ok(!vis.includes('id: "zergivi"'), "not a visible column");
  const dbg = src.slice(src.indexOf("const adjDebugCols"), src.indexOf("let adjCols ="));
  assert.ok(dbg.indexOf('id: "pureivi"') < dbg.indexOf('id: "zergivi"'), "after Pure");
  assert.ok(dbg.indexOf('id: "zergivi"') < dbg.indexOf('id: "mech"'), "before Mech");
  const block = dbg.slice(dbg.indexOf('id: "zergivi"'), dbg.indexOf('{ id: "mech"'));
  assert.ok(block.includes("zergIviBySlug"), "lookup by slug, like G");
  assert.ok(block.includes('tr("col.zergivi"') && block.includes('tr("tip.zergivi"'), "same i18n keys as rankings");
  assert.ok(src.includes('from "./ivi-combo.mjs?v=20261215-ivicombo1"'), "imports the module");
  assert.ok(src.includes("const zScores = zergIvIScores(comboPop);"), "computed in the G load");
});

test("pin chain: ivi-combo at 20261215-ivicombo1, rankings and app links bumped", () => {
  assert.match(read("shared-index.mjs"), /rankings\.mjs\?v=20261215-dbgorder1/);
  assert.match(read("app.js"), /shared-index\.mjs\?v=20261215-dbgorder1/);
  assert.match(read("app.js"), /stats-table\.mjs\?v=20261215-dbgorder1/);
  assert.match(read("index.html"), /app\.js\?v=20261215-dbgorder1/);
  assert.match(read("live.html"), /app\.js\?v=20261215-dbgorder1/);
});

test("columns page and i18n document the debug column", () => {
  const html = read("columns.html");
  assert.ok(html.indexOf('id="debug"') < html.indexOf("Zerg iVi"), "inside the debug box");
  assert.ok(html.includes('data-i18n="cp.dbgZergIvi"'), "debug entry is an i18n key");
  const en = JSON.parse(read("i18n/en.json"));
  assert.ok(en["col.zergivi"] && en["tip.zergivi"] && en["cp.dbgZergIvi"], "en keys present");
  assert.match(en["tip.zergivi"], /like G/);
});
