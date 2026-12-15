// 👿 Sore badge (owner 2026-12-15): top 100 by 👿 Sore %, monthly snapshot,
// ties at the cut included, badge next to the name stacking with 🛖 / 🗿.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { soreSnapshot, soreSnapshotStale, soreCleared, SORE_TOP_N, SORE_SNAPSHOT_DAYS } from "../sore.mjs";
import { applySoreColumn, LITE_COLS } from "../scripts/build-ranks.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const ranksOf = (vals) => ({
  cols: ["name", "slug", "revk"],
  rows: vals.map((v, i) => [`P${i}`, `p${i}`, v]),
});

test("snapshot: top 100 with everyone tied at the cut included", () => {
  assert.equal(SORE_TOP_N, 100);
  // 95 players above 11.5, eight tied at 11.5 (ranks 96-103), rest below.
  const vals = [
    ...Array.from({ length: 95 }, (_, i) => 30 - i * 0.1),
    ...Array(8).fill(11.5),
    ...Array.from({ length: 50 }, () => 5),
    null, null,
  ];
  const snap = soreSnapshot(ranksOf(vals), Date.parse("2026-12-15T22:30:38.818Z"));
  assert.equal(snap.computedAt, "2026-12-15T22:30:38.818Z");
  assert.equal(snap.cut, 11.5);
  assert.equal(snap.measured, 153);
  assert.equal(Object.keys(snap.players).length, 103, "ties included past 100");
  assert.equal(snap.players.p95, 11.5);
  assert.equal(snap.players.p102, 11.5);
  assert.equal(snap.players.p103, undefined, "below the cut stays out");
});

test("snapshot: fewer than 100 measured writes nothing (PlayStation)", () => {
  assert.equal(soreSnapshot(ranksOf(Array(99).fill(9))), null);
  assert.equal(soreSnapshot(ranksOf(Array(300).fill(null))), null);
  assert.equal(soreSnapshot({ cols: ["name", "slug"], rows: [] }), null);
});

test("snapshot staleness: monthly, 30 days", () => {
  assert.equal(SORE_SNAPSHOT_DAYS, 30);
  const t0 = Date.parse("2026-12-15T00:00:00Z");
  const snap = { computedAt: new Date(t0).toISOString() };
  assert.equal(soreSnapshotStale(snap, t0 + 29 * 86400000), false);
  assert.equal(soreSnapshotStale(snap, t0 + 30 * 86400000), true);
  assert.equal(soreSnapshotStale(null, t0), true);
  assert.equal(soreSnapshotStale({}, t0), true);
  assert.equal(soreSnapshotStale({ computedAt: "junk" }, t0), true);
});

test("owner override in reviewed.json", () => {
  const rv = { players: { a: { sore: "cleared" }, b: { statue: "cleared" } } };
  assert.equal(soreCleared(rv, "a"), true);
  assert.equal(soreCleared(rv, "b"), false);
  assert.equal(soreCleared(null, "a"), false);
});

test("build: soreMk column from the snapshot, cleared and absent get nothing", () => {
  const ranks = ranksOf([29.6, 11.5, 11.5, 3.0, null]);
  const snapshot = {
    computedAt: "2026-12-15T22:30:38.818Z", cut: 11.5, measured: 2082,
    players: new Map([["p0", 29.6], ["p1", 11.5], ["p2", 11.5]]),
  };
  const st = applySoreColumn(ranks, { players: { p2: { sore: "cleared" } } }, snapshot);
  const im = ranks.cols.indexOf("soreMk");
  assert.ok(im >= 0);
  assert.ok(ranks.rows.every((r) => r.length === ranks.cols.length));
  assert.deepEqual(ranks.rows.map((r) => r[im]), [1, 1, null, null, null]);
  assert.equal(st.marked, 2);
  assert.equal(st.cut, 11.5);
  assert.equal(st.measured, 2082);
  assert.deepEqual(st.players.map((p) => p.slug), ["p0", "p1"]); // highest first
  assert.ok(LITE_COLS.includes("soreMk"), "lite carries soreMk for the stats table");
  // No snapshot (PS room): column still appended, nobody marks.
  const ps = ranksOf([null, null]);
  const stPs = applySoreColumn(ps, null, { computedAt: null, cut: null, measured: 0, players: new Map() });
  assert.deepEqual(ps.rows.map((r) => r[ps.cols.indexOf("soreMk")]), [null, null]);
  assert.equal(stPs.marked, 0);
});

test("monthly recalculation is wired into the ranks build main", () => {
  const src = read("scripts/build-ranks.mjs");
  assert.match(src, /soreSnapshotStale\(snap\)/, "stale snapshot recalculated in the build");
  assert.match(src, /soreSnapshot\(out\)/, "recalculated from this build's revk values");
  assert.match(src, /"sore-top\.json"/, "snapshot file name");
  assert.ok(fs.existsSync(path.join(root, "scripts/build-sore-top.mjs")), "manual force script exists");
});

test("badge renders next to the name in both tables, documented", () => {
  const rk = read("rankings.mjs");
  assert.ok(rk.includes('from "./sore.mjs?v=20261215-sore1"'), "rankings imports sore.mjs at the new pin");
  assert.ok(rk.includes("r.soreMk ? SORE_MARK"), "rankings label carries 👿");
  assert.ok(rk.includes('class="poop-mark sore-mark"'), "rankings name cell badge");
  const st = read("stats-table.mjs");
  assert.ok(st.includes('payload.cols.indexOf("soreMk")'), "stats table reads soreMk from lite");
  assert.ok(st.includes("soreHtml()"), "stats name cell badge");
  const en = JSON.parse(read("i18n/en.json"));
  assert.match(en["sore.badgeTip"], /top 100 by revenge kills per kill/);
  assert.match(en["cp.soreLong"], /monthly snapshot/);
  assert.match(en["cp.soreLong"], /tied at the cut included/);
  const html = read("columns.html");
  assert.ok(html.includes('<h3 id="sore"'), "columns page explains 👿");
  assert.ok(html.indexOf('id="sore"') > html.indexOf('id="statue"'), "listed after 🗿");
});
