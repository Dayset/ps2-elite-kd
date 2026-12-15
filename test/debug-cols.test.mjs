// Debug column grouping (owner 2026-12-15): with debug on, similar columns
// sit together in both tables, 🪳 Zerg with 🪳⚔️ Zerg iVi, 🪖 Infantry with
// 🪖⚔️ Low-Inf iVi, and so on. Debug off keeps the visible order untouched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeDebugCols, DEBUG_AFTER } from "../debug-cols.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const cols = (...ids) => ids.map((id) => ({ id }));
const ids = (list) => list.map((c) => c.id);

const VISIBLE = cols("adjs", "act", "pvs", "rf", "rkd", "cons", "luck", "apk", "zerg", "combinedivi", "g", "inf");
const DEBUG = cols("pureivi", "zergivi", "lowinfivi", "mech", "adj", "ekpm", "own", "coi", "slope", "inflation", "diff", "revk");

test("grouped order: every debug column next to its kin", () => {
  assert.deepEqual(ids(mergeDebugCols(VISIBLE, DEBUG)), [
    "adjs", "adj", "diff", // ⚔️ iVi family
    "act",
    "pvs", "slope", "ekpm", "own", // 🦁 Brave family + pace pair
    "rf", "coi", // 🛡️ Resist family
    "rkd", "cons", "luck",
    "apk", "revk", // Honu session pair
    "zerg", "zergivi", "inflation", // 🪳 Zerg family
    "combinedivi", "pureivi", // 🧼 Pure family
    "g",
    "inf", "lowinfivi", "mech", // 🪖 Infantry family
  ]);
});

test("stats table adds adjs0 at the head of the iVi family", () => {
  const merged = ids(mergeDebugCols(VISIBLE, [...DEBUG, { id: "adjs0" }]));
  assert.deepEqual(merged.slice(0, 4), ["adjs", "adjs0", "adj", "diff"]);
});

test("visible order is untouched when debug columns are absent", () => {
  assert.deepEqual(ids(mergeDebugCols(VISIBLE, [])), ids(VISIBLE));
  // PS room: no 🧼 Pure anchor, so pureivi trails instead of vanishing.
  const psVisible = VISIBLE.filter((c) => c.id !== "combinedivi");
  const merged = ids(mergeDebugCols(psVisible, DEBUG));
  assert.equal(merged[merged.length - 1], "pureivi");
  assert.equal(merged.length, psVisible.length + DEBUG.length);
});

test("anchors name visible columns only", () => {
  const visibleIds = new Set(ids(VISIBLE));
  for (const [id, anchor] of Object.entries(DEBUG_AFTER)) {
    assert.ok(visibleIds.has(anchor), `${id} anchors to visible ${anchor}`);
    assert.ok(!visibleIds.has(id), `${id} is a debug column`);
  }
});

test("both tables merge through debug-cols at the new pin", () => {
  const rk = read("rankings.mjs");
  assert.ok(rk.includes('from "./debug-cols.mjs?v=20261215-dbgorder1"'), "rankings imports debug-cols");
  assert.ok(rk.includes("mergeDebugCols(visibleCols(), debugCols())"), "rankings groups debug columns");
  const st = read("stats-table.mjs");
  assert.ok(st.includes('from "./debug-cols.mjs?v=20261215-dbgorder1"'), "stats table imports debug-cols");
  assert.ok(st.includes("mergeDebugCols(adjVisibleCols, adjDebugCols)"), "stats table groups debug columns");
});
