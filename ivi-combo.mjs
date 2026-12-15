// ⚔️+ iVi combo (owner 2026-12-15): sort any column TOGETHER with ⚔️ iVi,
// the G way (g-score.mjs). One debug mechanism behind every "X and iVi at
// once" question instead of a new column per question:
//
//   combo = (1 - columnRank/N) x (1 - iviRank/N) x 100
//
// the share of scored players you beat on the column (in the chosen
// direction) and on iVi (always highest) at once. Ranks run 1 = best on
// each side, N = players with both values. dir "desc" = highest column +
// highest iVi (🪳 Zerg ▼, the first preset); dir "asc" = lowest column +
// highest iVi (🪖 Infantry ▲, the second preset: vehicle/MAX mains who
// still rate elite on foot). A top iVi with a middling column scores low,
// and an extreme column with a weak iVi scores low too. Only a player
// extreme on both tops it. Median sits near 17-18%, like G.
//
// Unknown stays unknown: a row missing the column or the iVi gets no
// score and is never counted as a known extreme. Each room ranks its own
// players (the caller passes one room's rows). Tied values get adjacent
// ranks (stable sort), same as G. Pure: rows are plain objects carrying
// `adjs` (the displayed ⚔️ iVi) plus the partner column under its own id.

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Population-wide combo for every row with both values: a Map row -> score
 * (0 to 100, read as a percent). `key` is the partner column id, `dir` the
 * partner direction that counts as best ("desc" highest, "asc" lowest);
 * iVi is always highest. Anything but "asc" reads as "desc".
 */
export function iviComboScores(rows, key, dir = "desc") {
  const all = (Array.isArray(rows) ? rows : []).filter((r) => r && fin(r.adjs) && fin(r[key]));
  const out = new Map();
  const n = all.length;
  if (!n) return out;
  const rankBy = (k, asc) => {
    const sorted = all.slice().sort((a, b) => (asc ? a[k] - b[k] : b[k] - a[k]));
    const m = new Map();
    sorted.forEach((r, i) => m.set(r, i + 1));
    return m;
  };
  const colRank = rankBy(key, dir === "asc");
  const iviRank = rankBy("adjs", false);
  for (const r of all) {
    out.set(r, ((1 - colRank.get(r) / n) * (1 - iviRank.get(r) / n)) * 100);
  }
  return out;
}

/** 🪳⚔️ Zerg iVi preset: highest Zerg + highest iVi (2026-12-15). */
export function zergIvIScores(rows) {
  return iviComboScores(rows, "zerg", "desc");
}

/** 🪖⚔️ Low-Inf iVi preset: lowest Infantry + highest iVi (2026-12-15). */
export function lowInfIvIScores(rows) {
  return iviComboScores(rows, "inf", "asc");
}
