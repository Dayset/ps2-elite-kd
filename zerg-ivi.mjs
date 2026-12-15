// Zerg iVi (owner 2026-12-15): debug-only column that sorts Zerg and
// iVi together, to answer "who is highest Zerg and highest iVi at the
// same time". Built exactly like G (g-score.mjs), which sorts high K/D
// and low Brave together as a product of rank shares:
//
//   Zerg iVi = (1 - zergRank/N) x (1 - iviRank/N) x 100
//
// the share of scored players you beat on Zerg and on iVi at once.
// Ranks run 1 = highest on each side, N = players with both a Zerg
// score and an iVi. A top iVi with a low Zerg scores low, and a Zerg
// 99 with a weak iVi scores low too. Only a player high on both tops
// it. On the 2026-12-15 snapshot EUTigerLark tops PC at 98.57%
// (Zerg 95, rank 89; iVi 2005, rank 167, of 17,877 scored).
// Volt1geur has more iVi (2097, rank 113) but less Zerg (85, rank
// 685) and reads 95.56%. Median sits near 17.6%, like G. Unknown
// Zerg stays unknown: no score, never counted as a known low Zerg.
// Each room ranks its own players. Tied values get adjacent ranks
// (stable sort), same as G. Pure: rows are plain { adjs, zerg }.

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Population-wide Zerg iVi for every row with both values:
 * a Map row -> score (0 to 100, read as a percent).
 */
export function zergIvIScores(rows) {
  const all = (Array.isArray(rows) ? rows : []).filter((r) => r && fin(r.adjs) && fin(r.zerg));
  const out = new Map();
  const n = all.length;
  if (!n) return out;
  const rankBy = (key) => {
    const sorted = all.slice().sort((a, b) => b[key] - a[key]);
    const m = new Map();
    sorted.forEach((r, i) => m.set(r, i + 1));
    return m;
  };
  const zergRank = rankBy("zerg");
  const iviRank = rankBy("adjs");
  for (const r of all) {
    out.set(r, ((1 - zergRank.get(r) / n) * (1 - iviRank.get(r) / n)) * 100);
  }
  return out;
}
