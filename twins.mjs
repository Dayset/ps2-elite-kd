/**
 * 👥 Twins (owner 2026-12-17): debug-only nearest-neighbour alt
 * candidate. Every measured player gets their closest fingerprint
 * twin among measured players, name over similarity percentage.
 * Factors: Chain, ksk, multi, revk, apk, slope, cons, HSR, acc,
 * own KPM, avg IvI, standardized over the measured pool, distance
 * is the combined gap. Similarity reads 100 x exp(-distance/1.5):
 * distance 0.5 about 72%, 1.0 about 51%, 2.0 about 26%, random
 * pairs near 3.9 read about 7%. Tested Dec 17: known tight families
 * pair at 1.0 to 3.0, name-similar elite pairs under 0.8, wide old
 * families scatter. A twin is a candidate for human review, never
 * proof of an alt. Gate: 300+ Honu XP-detail kills, same as Chain.
 * Unknown stays unknown: unmeasured players get a dash and are
 * never counted as anyone's twin.
 */
import { t as tr } from "./i18n.mjs";

export const TWINS_TIP = tr("tip.twins", "Debug: your closest fingerprint twin among measured players, name over similarity. Factors are Chain, kill streak and multiple kill rates, revenge, assists, slope, consistency, headshot rate, accuracy, own KPM and IvI. A twin is an alt candidate for review, never proof. Needs 300+ kills in Honu XP detail; no detail gives a dash.");

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/** Tight-group radius: others closer than this count into the +N group size. */
export const TWIN_GROUP_DISTANCE = 0.8;

/** Distance to similarity percentage, 0 to 100. */
export function twinSimilarity(distance) {
  return fin(distance) ? Math.round(100 * Math.exp(-distance / 1.5) * 10) / 10 : null;
}

/**
 * entries: Map slug -> { name, vec: [numbers] } with equal-length
 * finite vectors. Returns Map slug -> { twin, twinSlug, pct, distance }.
 */
export function twinScores(entries) {
  const all = [...(entries || new Map())].filter(([, v]) => v && Array.isArray(v.vec) && v.vec.length && v.vec.every(fin));
  const out = new Map();
  if (all.length < 2) return out;
  const dim = all[0][1].vec.length;
  const mu = [], sd = [];
  for (let i = 0; i < dim; i++) {
    const col = all.map(([, v]) => v.vec[i]);
    const m = col.reduce((s, x) => s + x, 0) / col.length;
    const s = Math.sqrt(col.reduce((a, x) => a + (x - m) ** 2, 0) / col.length) || 1;
    mu.push(m); sd.push(s);
  }
  const z = all.map(([slug, v]) => [slug, v.name, v.vec.map((x, i) => (x - mu[i]) / sd[i])]);
  for (const [slug, , zv] of z) {
    let best = null;
    let group = 0; // 👥 others within tight distance (owner 2026-12-17: groups of 3, 5, 8)
    for (const [slug2, name2, zv2] of z) {
      if (slug2 === slug) continue;
      let d = 0;
      for (let i = 0; i < dim; i++) d += (zv[i] - zv2[i]) ** 2;
      d = Math.sqrt(d);
      if (d < TWIN_GROUP_DISTANCE) group++;
      if (!best || d < best.distance) best = { twin: name2, twinSlug: slug2, distance: d };
    }
    if (best) out.set(slug, { ...best, pct: twinSimilarity(best.distance), group });
  }
  return out;
}

/** 👥 trailing columns "twin" (name), "twinPct" and "twinGroup" (+N others) on ranks rows. */
export function applyTwinsColumns(ranks, scores) {
  const ix = Object.fromEntries(ranks.cols.map((c, i) => [c, i]));
  ranks.cols.push("twin", "twinPct", "twinGroup"); // 👥 Twins debug (twins.mjs, owner 2026-12-17)
  let measured = 0;
  for (const r of ranks.rows) {
    const v = scores ? scores.get(r[ix.slug]) : null;
    if (v) measured++;
    r.push(v ? v.twin : null, v ? v.pct : null, v ? v.group : null);
  }
  return {
    measured,
    rule: `👥 Twins (debug only): closest fingerprint twin among the ${measured} players with 300+ Honu XP-detail kills in this room, over Chain, ksk, multi, revk, apk, slope, cons, HSR, acc, own KPM and IvI. Similarity is 100 x exp(-distance/1.5). A twin is an alt candidate for review, never proof.`,
  };
}
