// ⚔️+ iVi combo (owner 2026-12-15): the general form of the Zerg iVi
// preset. Lowest 🪖 Infantry + highest iVi as its own debug column
// (🪖⚔️ Low-Inf iVi), plus the global debug option "include iVi in column
// sorts": sorting by any column ranks by that column (clicked direction)
// and highest ⚔️ iVi together, G-style, in Rankings and ✨ Stats.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { iviComboScores, zergIvIScores, lowInfIvIScores } from "../ivi-combo.mjs";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("iviComboScores asc: lowest column + highest iVi, unknown stays out", () => {
  const rows = [
    { name: "both", adjs: 2000, inf: 10 },
    { name: "iviOnly", adjs: 2800, inf: 95 },
    { name: "lowOnly", adjs: 900, inf: 2 },
    { name: "mid", adjs: 500, inf: 50 },
    { name: "unknown", adjs: 3000, inf: null },
    { name: "noIvi", adjs: null, inf: 5 },
  ];
  const s = iviComboScores(rows, "inf", "asc");
  assert.equal(s.size, 4, "only rows with both values are scored");
  assert.ok(!s.has(rows[4]) && !s.has(rows[5]), "unknown never counted as known");
  // N=4: both is low-Infantry rank 2, iVi rank 2: (1-2/4)(1-2/4)x100 = 25.
  assert.equal(s.get(rows[0]), 25);
  assert.ok(s.get(rows[0]) > s.get(rows[1]), "top iVi alone does not top it");
  assert.ok(s.get(rows[0]) > s.get(rows[2]), "lowest Infantry alone does not top it");
  for (const v of s.values()) assert.ok(v >= 0 && v < 100, `in range: ${v}`);
  // Direction flips the winner: highest Infantry + highest iVi is iviOnly.
  const d = iviComboScores(rows, "inf", "desc");
  assert.equal(d.get(rows[1]), 56.25);
  assert.ok(d.get(rows[1]) > d.get(rows[0]), "desc picks the other end");
  assert.equal(iviComboScores([], "inf", "asc").size, 0);
  assert.equal(iviComboScores(null, "inf", "asc").size, 0);
  assert.equal(iviComboScores(rows, "nope", "asc").size, 0, "unknown column scores nobody");
});

test("presets are the generic combo at their column and direction", () => {
  const rows = [
    { adjs: 2000, zerg: 95, inf: 10 },
    { adjs: 2800, zerg: 5, inf: 95 },
    { adjs: 900, zerg: 99, inf: 2 },
    { adjs: 500, zerg: 50, inf: 50 },
  ];
  assert.deepEqual([...zergIvIScores(rows)], [...iviComboScores(rows, "zerg", "desc")]);
  assert.deepEqual([...lowInfIvIScores(rows)], [...iviComboScores(rows, "inf", "asc")]);
});

test("rankings: Low-Inf iVi debug preset + global combo sort wiring", () => {
  const src = read("rankings.mjs");
  const vis = src.slice(src.indexOf("const VISIBLE = ["), src.indexOf("const DEBUG = ["));
  assert.ok(!vis.includes('id: "lowinfivi"'), "not a visible column");
  const dbg = src.slice(src.indexOf("const DEBUG = ["), src.indexOf("const PUBLIC = ["));
  assert.ok(dbg.indexOf('id: "zergivi"') < dbg.indexOf('id: "lowinfivi"'), "after Zerg iVi");
  assert.ok(dbg.indexOf('id: "lowinfivi"') < dbg.indexOf('id: "mech"'), "before Mech");
  const block = dbg.slice(dbg.indexOf('id: "lowinfivi"'), dbg.indexOf('{ id: "mech"'));
  assert.ok(block.includes('tr("col.lowinfivi"') && block.includes('tr("tip.lowinfivi"'), "i18n keys");
  assert.ok(block.includes("pct: true"), "reads as a percent, like G");
  assert.ok(src.includes('from "./ivi-combo.mjs?v=20261215-ivicombo1"'), "imports the module");
  assert.ok(src.includes("const iScores = lowInfIvIScores(rows);"), "population score at load");
  assert.ok(src.includes('["diff", "zerg", "pureivi", "zergivi", "lowinfivi"]'), "pool for positions and pct");
  assert.ok(src.includes("lowinfivi: 17"), "fixed column width set");
  // Global option: footer toggle, debug-only, presets/name/iVi never partners.
  assert.ok(src.includes('const LS_SORT_IVI = "ps2-elite-kd-sort-ivi"'), "persisted flag");
  assert.ok(src.includes('new Set(["name", "adjs", "zergivi", "lowinfivi", "ivicombo"])'), "no-partner set");
  assert.ok(src.includes("const comboActive = () => showDebug && sortWithIvi"), "debug-only");
  assert.ok(src.includes('$("sortIviToggle")'), "hears the footer checkbox");
  assert.ok(src.includes("iviComboScores(data.rows, sortKey, sortDir)"), "combo off the sorted column + direction");
  assert.ok(src.includes('id: "ivicombo"') && src.includes("noSort: true"), "combo % column explains the order");
  assert.ok(src.includes('" +⚔️"'), "partner header carries the mark");
  assert.ok(src.includes("!comboActive() && !(removeRanks"), "no band separators under combo order");
  assert.ok(src.includes('tr("rank.notCombo"'), "no combo value = no rank number");
});

test("stats table: Low-Inf iVi debug preset + global combo sort wiring", () => {
  const src = read("stats-table.mjs");
  const vis = src.slice(src.indexOf("const adjVisibleCols = ["), src.indexOf("const adjDebugCols"));
  assert.ok(!vis.includes('id: "lowinfivi"'), "not a visible column");
  const dbg = src.slice(src.indexOf("const adjDebugCols"), src.indexOf("let adjCols ="));
  assert.ok(dbg.indexOf('id: "zergivi"') < dbg.indexOf('id: "lowinfivi"'), "after Zerg iVi");
  assert.ok(dbg.indexOf('id: "lowinfivi"') < dbg.indexOf('id: "mech"'), "before Mech");
  const block = dbg.slice(dbg.indexOf('id: "lowinfivi"'), dbg.indexOf('{ id: "mech"'));
  assert.ok(block.includes("lowInfIviBySlug"), "lookup by slug, like G");
  assert.ok(block.includes('tr("col.lowinfivi"') && block.includes('tr("tip.lowinfivi"'), "same i18n keys as rankings");
  assert.ok(src.includes('from "./ivi-combo.mjs?v=20261215-ivicombo1"'), "imports the module");
  assert.ok(src.includes("const iScores = lowInfIvIScores(comboPop);"), "computed in the G load");
  // Global option over the payload population; Luck has no population column.
  assert.ok(src.includes("comboPop = payload.rows.map"), "population built from the payload");
  assert.ok(src.includes('"luck"') && src.includes("COMBO_NO_PARTNER"), "Luck stays a plain sort here");
  assert.ok(src.includes("const comboActiveFor = (state) =>"), "per-table combo state");
  assert.ok(src.includes("$.showDebugCols && readSortWithIvi()"), "debug-only");
  assert.ok(src.includes("iviComboScores(comboPop, state.key, state.dir)"), "combo off the sorted column + direction");
  assert.ok(src.includes("comboColFor(statsSortState.adjusted, adjCols)"), "combo % column in ✨ Adjusted");
  assert.ok(src.includes("comboColFor(statsSortState.public, publicCols)"), "combo % column in 📊 Public");
  assert.ok(src.includes('" +⚔️"'), "partner header carries the mark");
});

test("footer option on both pages, persisted by app.js, rests disabled without debug", () => {
  for (const page of ["index.html", "live.html"]) {
    const html = read(page);
    assert.ok(html.includes('id="sortIviToggle"'), `${page}: checkbox`);
    assert.ok(html.indexOf('id="debugColsToggle"') < html.indexOf('id="sortIviToggle"'), `${page}: under the debug toggle`);
    assert.ok(html.includes('data-i18n="foot.sortIvi"'), `${page}: label is an i18n key`);
    assert.match(html, /app\.js\?v=20261215-ivicombo1/, `${page}: app pin bumped`);
  }
  const app = read("app.js");
  assert.ok(app.includes('sortIviToggle: document.getElementById("sortIviToggle")'), "els entry");
  assert.ok(app.includes('const LS_SORT_IVI = "ps2-elite-kd-sort-ivi"'), "same persisted flag as the tables");
  assert.ok(app.includes("els.sortIviToggle.disabled = !showDebugCols"), "disabled while debug is off");
  assert.ok(app.includes("syncSortIviToggle();"), "debug flip re-syncs it");
});

test("columns page, docs and i18n document the preset and the global option", () => {
  const html = read("columns.html");
  assert.ok(html.indexOf('id="debug"') < html.indexOf("Low-Inf iVi"), "inside the debug box");
  assert.ok(html.includes('data-i18n="cp.dbgLowInfIvi"'), "preset entry is an i18n key");
  assert.ok(html.includes('data-i18n="cp.dbgSortIvi"'), "global option entry is an i18n key");
  const en = JSON.parse(read("i18n/en.json"));
  for (const k of ["col.lowinfivi", "tip.lowinfivi", "cp.dbgLowInfIvi", "cp.dbgSortIvi", "foot.sortIvi", "foot.sortIviTitle", "tip.ivicombo", "combo.lowest", "combo.highest", "rank.notCombo"]) {
    assert.ok(en[k], `en key ${k}`);
  }
  assert.match(en["tip.lowinfivi"], /like G/);
  assert.match(en["foot.sortIviTitle"], /Infantry ▲/);
  const docs = read("docs/metrics.md");
  assert.ok(docs.includes("Low-Inf iVi") && docs.includes("include iVi in column sorts"), "metrics doc covers both");
});
