/**
 * ⛓ Chain (owner 2026-12-16): debug-only chainkill score from Honu XP
 * detail. Two stored markers, ranked together the G way:
 *   ksk   = Kill Streak XP ticks per kill (exp id 8, session-stats s_ksk)
 *   multi = Multiple Kill XP ticks per kill (exp id 25, s_multi)
 *   chain = (1 - kskRank/N) x (1 - multiRank/N) x 100
 * the share of measured players beaten on both at once. Brief look
 * 2026-12-16: ksk separates average from pro hard (ShloDog 0.163, pros
 * 0.52-0.66), multi alone is contaminated by explosives, support and
 * vehicle play, so neither ranks alone. Gate: 300+ XP-detail kills.
 * Unknown stays unknown: no XP detail or under the gate gives a dash,
 * never a zero, and the player is not counted in N. Each room ranks its
 * own measured players. The inter-kill histogram collected in the
 * assists pass (refresh-cache chain) is the future replacement input;
 * this column reads the markers that already exist.
 */
import { t as tr } from "./i18n.mjs";

export const CHAIN_MIN_XP_KILLS = 300;
export const CHAIN_TIP = tr("tip.chain", "Debug: chainkilling, Kill Streak XP per kill and Multiple Kill XP per kill ranked together, like G: the share of measured players you beat on both at once. Needs 300+ kills in Honu XP detail; no detail gives a dash.");

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * entries: Map slug -> { ksk, multi }. Returns Map slug -> chain score
 * (0 to 100, read as a percent). Tied values get adjacent ranks.
 */
export function chainScores(entries) {
  const all = [...(entries || new Map())].filter(([, v]) => v && fin(v.ksk) && fin(v.multi));
  const out = new Map();
  const n = all.length;
  if (!n) return out;
  const rankBy = (key) => {
    const sorted = all.slice().sort((a, b) => b[1][key] - a[1][key] || a[0].localeCompare(b[0]));
    const m = new Map();
    sorted.forEach(([slug], i) => m.set(slug, i + 1));
    return m;
  };
  const kskRank = rankBy("ksk");
  const multiRank = rankBy("multi");
  for (const [slug] of all) {
    out.set(slug, Math.round((1 - kskRank.get(slug) / n) * (1 - multiRank.get(slug) / n) * 10000) / 100);
  }
  return out;
}

/** ⛓ trailing column "chain" on ranks rows; null where unmeasured. */
export function applyChainColumn(ranks, scores) {
  const ix = Object.fromEntries(ranks.cols.map((c, i) => [c, i]));
  ranks.cols.push("chain"); // ⛓ Chain debug score (chain.mjs, owner 2026-12-16)
  let measured = 0;
  for (const r of ranks.rows) {
    const v = scores ? scores.get(r[ix.slug]) : null;
    if (fin(v)) measured++;
    r.push(fin(v) ? v : null);
  }
  return {
    measured,
    minXpKills: CHAIN_MIN_XP_KILLS,
    rule: `⛓ Chain (debug only): Kill Streak XP per kill and Multiple Kill XP per kill ranked together the G way, (1 - ksk rank/N) x (1 - multi rank/N) x 100 over the ${measured} players with ${CHAIN_MIN_XP_KILLS}+ Honu XP-detail kills in this room. No XP detail or under the gate gives a dash, never a zero.`,
  };
}
