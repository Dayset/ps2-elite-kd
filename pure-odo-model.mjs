// 🧼 Pure odometer (pure-odo.html, owner 2026-12-22): the tracked player's
// Pure rank as plain odometer numbers, server rank and faction rank, on a
// separate page like the 🪳 Zerg meter. Pure helpers, no DOM, no network:
// pure-odo.mjs feeds them. The rank math is the live page's, reused, never
// reimplemented: live Pure from the lifetime iVi base with the anchored
// session 🪳 Zerg and anchored exact 🌈 G (live-session.mjs, W=100), ranked
// in the stored Pure field of his server and faction (live-pure-rank.mjs).
import { sessionKd, sessionApk, sessionInflation, sessionBrave, sessionZerg, sessionG, anchoredG, anchorValue } from "./live-session.mjs?v=20261222-sessiong1";
import { buildPureFields, pureRankIn, livePure } from "./live-pure-rank.mjs?v=20261222-purerank1";
import { percentileOf } from "./dist.mjs?v=20261117-sqrt1";
import { odoStep } from "./zerg-meter-motion.mjs?v=20261218-zm13";

export { buildPureFields };

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * The two ranks for one session state, exactly as live.mjs renderSessVals
 * computes the 🧼 Pure session value. cached is the tracked player's
 * ranks.json row with zerg, gExact, srv and faction filled in; pools are
 * the population rkd / pvs pools; sessTp is the traitPools object; fights
 * are the session fights { cid, iv, kpm, won }. Before the first kill the
 * live Pure is the stored Pure, so both ranks read exactly as the All
 * players table. A death moves the ranks through the session K/D, Brave
 * slope and Inflation (the fight joins sessFights); with no kill yet the
 * anchors hold the lifetime values, so the numbers hold too, the same as
 * the live page. Other players stay at stored Pure.
 */
export function computePureRanks({ cached, name, slug, pureFields, pools, sessTp, kills, deaths, assists, fights, minutes }) {
  const c = cached || null;
  const lifeZerg = c && fin(c.zerg) ? c.zerg : null;
  const lifeG = c && fin(c.gExact) ? c.gExact : null;
  const kd = sessionKd(kills, deaths);
  const apk = sessionApk(assists, kills);
  const infl = sessionInflation(c && c.adjs, fights);
  const brave = sessionBrave(kills, deaths, minutes, fights);
  const zerg = sessionZerg(sessTp, infl, apk);
  const kdPct = kd != null && pools && pools.rkd ? percentileOf(pools.rkd, kd) / 100 : null;
  const bravePct = brave != null && pools && pools.pvs ? percentileOf(pools.pvs, brave) / 100 : null;
  const g = sessionG(kdPct, bravePct);
  const started = kills >= 1;
  const aZerg = started && lifeZerg != null ? anchorValue(lifeZerg, zerg != null ? zerg * kills : 0, kills) : null;
  const aG = anchoredG(lifeG, g, kills);
  const pure = c ? livePure(fin(c.adjs0) ? c.adjs0 : c.adjs, aZerg != null ? aZerg : lifeZerg, aG) : null;
  const field = pureFields && c && c.srv ? pureFields.get(c.srv) : null;
  const facField = field && c && c.faction ? field.byFaction.get(c.faction) : null;
  return {
    pure,
    srvRank: field ? pureRankIn(field.all, pure, name, slug) : null,
    facRank: facField ? pureRankIn(facField, pure, name, slug) : null,
    anchoredZerg: aZerg,
    anchoredG: aG,
    sessionZerg: zerg,
    sessionG: g,
  };
}

/**
 * Layout options from the address bar (owner 2026-12-22): ?size= scales
 * the font (1 = default, 0.6 = 60%), ?gap= sets the spacing between the
 * two rank rows in vh (2 = default, smaller = tighter). Invalid values
 * fall back to the defaults; valid values clamp to a sane range so a
 * typo cannot make the numbers vanish or explode. params is anything
 * with a get(name) returning a string or null (URLSearchParams).
 */
export function parseLayoutOptions(params) {
  const num = (name) => {
    const raw = params && typeof params.get === "function" ? params.get(name) : null;
    if (raw == null || String(raw).trim() === "") return null;
    const v = Number(raw);
    return Number.isFinite(v) ? v : null;
  };
  const size = num("size");
  const gap = num("gap");
  return {
    scale: size != null && size > 0 ? Math.min(2, Math.max(0.2, size)) : 1,
    gapVh: gap != null && gap >= 0 ? Math.min(10, gap) : 2,
  };
}

/** A rank as odometer digits ("313"), or null when there is no rank yet. */
export function rankDigits(rank) {
  if (!Number.isInteger(rank) || rank < 1) return null;
  return String(rank);
}

/**
 * Wheel plan for one odometer going from prev rank to next rank. Wheels
 * are keyed by place (0 = ones, 1 = tens, ...), listed highest first.
 * Each wheel: { place, from, to, step } where from is the previous digit
 * at that place (null for a wheel that appears, e.g. #97 to #100 gains a
 * hundreds wheel) and step is the signed digit-steps the wheel rolls, in
 * the direction the number moved (odoStep: a rise 9 to 0 is +1, a fall 0
 * to 9 is -1, never the long way round). A wheel that disappears (#313
 * to #99 loses the hundreds wheel) is simply not in the plan. The end
 * state is exact by construction: (from + step) mod 10 === to on every
 * wheel that existed, and a new wheel snaps straight to its digit.
 * Null when next is not a rank; prev may be null (first reading, snap).
 */
export function wheelPlan(prev, next) {
  const digits = rankDigits(next);
  if (digits == null) return null;
  const prevDigits = rankDigits(prev);
  const increasing = prevDigits != null && next > prev;
  const wheels = [];
  for (let i = 0; i < digits.length; i++) {
    const place = digits.length - 1 - i;
    const to = Number(digits[i]);
    const from = prevDigits != null && place < prevDigits.length
      ? Number(prevDigits[prevDigits.length - 1 - place]) : null;
    wheels.push({ place, from, to, step: from == null ? 0 : odoStep(from, to, increasing) });
  }
  return { digits, increasing, wheels };
}
