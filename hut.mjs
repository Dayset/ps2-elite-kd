/**
 * 🛖 Safe-spot damping of 🔀 Diff (owner t500u–t504u, 2026-10-22). DOM-free.
 *
 * Some players almost never leave the spawn room / safe spots: they rarely die,
 * play at a slow pace and aim poorly, yet their ⚔️ iVi percentile beats their
 * IvI percentile by a lot, so 🔀 Diff shows them as 😤 DieHard. Their positive
 * Diff likely comes from safe positions, not from beating their aim.
 *
 * Gradual, no yes/no cliff (owner t504u + t505u). Every cut comes from the
 * live ranks.json population at build time, so it tracks the data:
 *   a = (🏃 Activity ÷ cut)², Activity ≥ cut → no change. The cut scales with the
 *   player's ⚔️ iVi percentile p (owner t507u): cut = median(Activity) ×
 *   (1.333 + (8 − 1.333) × p / 100 × e), straight line, so weak players get a low cut
 *   (×1.333) and the top of the board up to ×8. e = experience ramp (owner t508u):
 *   estimated play time (lifetime kills ÷ lifetime KPM, minutes) 0 at/below p5 →
 *   1 at/above p25 (p10→p50 let a 22 h camper slip out), so new accounts stay near ×1.333 and veterans get the full
 *   iVi-scaled cut. Missing play time → e = 0 (the gentle end).
 *   w = w_dpm × w_inf × w_acc, each a 0…1 linear ramp:
 *     deaths/min (KPM ÷ K/D): 1 at/below p10 → 0 at/above p20
 *     🪖 Infantry %:          0 at/below 75 → 1 at/above 85
 *     accuracy:               1 at/below the median → 0 at/above p60
 *   factor m = 1 − w × (1 − a); positive Diff × m (rounded). Negative Diff untouched.
 * 🛖 next to the name only where it matters: Diff reduced by ≥ HUT_MARK_MIN points
 * (owner 2026-12-12: lowered 10 → 5, PietyKill's 6-point cut was invisible).
 *
 * Second recipe, same 🛖 (owner 2026-12-12, NikFury69): the damping gates above
 * confound skill with position. A really bad safe-spot player dies often and has
 * no positive Diff to damp, so w_dpm and the Diff-drop badge both read him as
 * fighting outside. The assist recipe has no survivability or Diff gate at all:
 * 🏃 Activity at/below p5, 🤝 assists/kill at/above p85, accuracy at/below p40
 * and 🪖 infantry at least 60%, cuts from this room's population. Unknown 🤝
 * assists (no Honu sessions) never mark. It badges only; no Diff change.
 *
 * Third recipe, same 🛖 (owner 2026-12-12, ufoxxxxufo): the weapon recipe.
 * His activity and assists read median, but 51% of his foot kills are sniper /
 * scout rifle, mines, C-4 and rockets (infantry.mjs SAFE_WEAPON_ITEMS), with
 * Diff +43 and headshot rate p12: the kills come from safe spots, not fights.
 * Badge only, no Diff change: safe-weapon share of foot kills at least 40%
 * over at least 1,000 foot kills, raw Diff at least +20, accuracy at/below
 * p60, headshot rate at/below p40, 🪖 infantry at least 50%. The Diff and
 * aim gates keep legit sniper mains out (their IvI is high, Diff low or
 * negative, headshot rate high). Unknown weapon share never marks: it is
 * measured at refresh (infantry v3) or by scripts/build-safe-share.mjs.
 * Owner override (human wins): data/reviewed.json "hut": "cleared" on the
 * player's entry removes the gate (no 🛖, no damping anywhere).
 * build-ranks.mjs stores m in the trailing ranks.json / ranks-lite.json column
 * "hut" (null = no reduction) and 1 in "hutMk" when 🛖 shows; trait-scores.mjs
 * aimGap() applies m.
 */
import { t as tr } from "./i18n.mjs";

export const HUT_MARK = "🛖";
export const HUT_ACT_MULT = 1.333; // Activity cut multiplier at ⚔️ iVi percentile 0
export const HUT_ACT_MULT_TOP = 8; // … rising in a straight line to this at percentile 100 (owner t507u)
export const HUT_EXP_BAND = [0.05, 0.25]; // experience ramp on estimated play time: 0 at/below p10 → 1 at/above p50 (owner t508u)
/** Activity-cut multiplier for a ⚔️ iVi percentile (0–100) and experience e (0–1); missing → the low end. */
export function hutActMult(iviPct, exp = 1) {
  const p = typeof iviPct === "number" && Number.isFinite(iviPct) ? Math.min(100, Math.max(0, iviPct)) : 0;
  const e = typeof exp === "number" && Number.isFinite(exp) ? Math.min(1, Math.max(0, exp)) : 0;
  return HUT_ACT_MULT + (HUT_ACT_MULT_TOP - HUT_ACT_MULT) * p / 100 * e;
}
/** Estimated lifetime play minutes from lifetime kills and lifetime KPM (NaN when unknown). */
export function playMinutes(kills, kpm) {
  return fin(kills) && fin(kpm) && kpm > 0 && kills > 0 ? kills / kpm : NaN;
}
// Soft gates (owner t505u): each fades 1 → 0 across a data-derived band.
export const HUT_DPM_BAND = [0.1, 0.2]; // deaths/min: full weight at/below p10, none at/above p20
export const HUT_INF_BAND = [75, 85]; // 🪖 infantry %: none at/below 75, full at/above 85
export const HUT_ACC_BAND = [0.5, 0.6]; // accuracy: full at/below the median, none at/above p60
export const HUT_MARK_MIN = 5; // 🛖 shown when Diff drops by at least this many points (owner 2026-12-12: was 10)
// Short hover on the 🛖 mark (owner t511u); the full meaning lives in HUT_EXPLAIN ("♿ What … means" under ✨ Stats, columns.html#hut).
export const HUT_TIP = tr("hut.tip", "🛖 Spawn Room Warrior");
export const HUT_EXPLAIN = tr("hut.explain", "🛖 Spawn Room Warrior: safe-spot pattern, either rarely dies with a high ⚔️ iVi for the aim, very low activity with many assists and weak aim, or most foot kills from sniper and scout rifles, mines, C-4 and rockets. Likely plays from safe spots, so the 🔀 Diff is lowered where it was positive.");
// ⛑️ instead of 🛖 (owner t781u: "get rid of spawn room warrior icon if it's combat squad pocket med/engi/support
// (replace spawnroom warrior with ⛑️) because same safe activity but outside of the spawnroom"): a 🛖 player who is
// (or whose linked account is) a ⛑️ Heavy support player (pocket duo, steady squad or general medic; data/heavysupport.json)
// gets ⛑️. Same 🔀 Diff damping. build-ranks stores hutMk = 2 for these (1 = 🛖).
export const HUT_HS_MARK = "⛑️";
export const HUT_HS_TIP = tr("hut.hsTip", "⛑️ Squad support: safe play outside the spawn room");
/** Mark and hover text for a hutMk value: 1 → 🛖, 2 → ⛑️, anything else → null. */
export function hutMarkOf(mk) {
  if (mk === 2) return { mark: HUT_HS_MARK, tip: HUT_HS_TIP };
  if (mk === 1 || mk === true) return { mark: HUT_MARK, tip: HUT_TIP };
  return null;
}
/** Owner override: reviewed.json "heavySupport": "cleared" keeps 🛖 (no ⛑️ swap). */
export function hutHsCleared(reviewed, slug) {
  const e = reviewed && reviewed.players && reviewed.players[slug];
  return !!e && (e.heavySupport === "cleared" || e.heavySupport === false);
}
export const HUT_DIFF_NOTE = tr("hut.diffNote", "🛖 players (safe-spot pattern): a positive Diff is reduced.");

const fin = (v) => typeof v === "number" && Number.isFinite(v);
function median(sorted) {
  const n = sorted.length;
  if (!n) return NaN;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}
/** Deaths per minute from lifetime KPM and K/D (NaN when either is missing or K/D ≤ 0). */
export function deathsPerMin(kpm, kd) {
  return fin(kpm) && fin(kd) && kd > 0 ? kpm / kd : NaN;
}

const at = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : NaN);

/**
 * Cuts from the population: rows = [{ act, kpm, kd, acc }…].
 * → { actMedian, actCut, dpmLo, dpmHi, accLo, accHi, infLo, infHi, n }.
 */
export function hutCuts(rows) {
  const act = [], dpm = [], acc = [], play = [];
  for (const r of rows || []) {
    if (fin(r.playMin)) play.push(r.playMin);
    if (fin(r.act)) act.push(r.act);
    const d = deathsPerMin(r.kpm, r.kd);
    if (fin(d)) dpm.push(d);
    if (fin(r.acc)) acc.push(r.acc);
  }
  act.sort((a, b) => a - b); dpm.sort((a, b) => a - b); acc.sort((a, b) => a - b); play.sort((a, b) => a - b);
  const actMedian = median(act);
  return {
    actMedian,
    actCut: actMedian * HUT_ACT_MULT,
    dpmLo: at(dpm, HUT_DPM_BAND[0]), dpmHi: at(dpm, HUT_DPM_BAND[1]),
    accLo: median(acc), accHi: at(acc, HUT_ACC_BAND[1]),
    infLo: HUT_INF_BAND[0], infHi: HUT_INF_BAND[1],
    expLo: at(play, HUT_EXP_BAND[0]), expHi: at(play, HUT_EXP_BAND[1]),
    n: { act: act.length, dpm: dpm.length, acc: acc.length, play: play.length },
  };
}

/** Linear ramp: 1 at/below lo, 0 at/above hi (lo ≥ hi → hard step at lo). */
function down(v, lo, hi) {
  if (v <= lo) return 1;
  if (v >= hi) return 0;
  return (hi - v) / (hi - lo);
}

/**
 * Parts for one player { act, kpm, kd, acc, inf, iviPct, playMin }: { exp, cut, a, wDpm, wInf, wAcc, w, m }.
 * playMin undefined (no experience data passed at all) → e = 1; null / NaN → e = 0.
 * or null when a stat is missing or the cuts aren't usable. m = 1 means no change.
 */
export function hutParts(r, cuts) {
  if (!r || !cuts || ![cuts.actCut, cuts.dpmLo, cuts.dpmHi, cuts.accLo, cuts.accHi].every(fin) || cuts.actCut <= 0) return null;
  const d = deathsPerMin(r.kpm, r.kd);
  if (!fin(r.act) || !fin(d) || !fin(r.acc) || !fin(r.inf)) return null;
  const exp = r.playMin === undefined ? 1 : fin(r.playMin) && fin(cuts.expLo) && fin(cuts.expHi) ? 1 - down(r.playMin, cuts.expLo, cuts.expHi) : 0;
  const cut = fin(cuts.actMedian) && cuts.actMedian > 0 ? cuts.actMedian * hutActMult(r.iviPct, exp) : cuts.actCut;
  const a = r.act >= cut ? 1 : (Math.max(0, r.act) / cut) ** 2;
  const wDpm = down(d, cuts.dpmLo, cuts.dpmHi);
  const wInf = 1 - down(r.inf, cuts.infLo, cuts.infHi);
  const wAcc = down(r.acc, cuts.accLo, cuts.accHi);
  const w = wDpm * wInf * wAcc;
  return { exp, cut, a, wDpm, wInf, wAcc, w, m: 1 - w * (1 - a) };
}

/** Damping factor m (0…1) for positive Diff, or null when there is no reduction. */
export function hutFactor(r, cuts) {
  const p = hutParts(r, cuts);
  return p && p.m < 1 ? p.m : null;
}

// Assist recipe (owner 2026-12-12): badge-only, no survivability / Diff gate.
export const HUT_ASSIST_ACT_Q = 0.05; // 🏃 Activity at/below p5
export const HUT_ASSIST_APK_Q = 0.85; // 🤝 assists/kill at/above p85
export const HUT_ASSIST_ACC_Q = 0.4; // accuracy at/below p40
export const HUT_ASSIST_INF_MIN = 60; // 🪖 infantry % at least this (vehicle-heavy stays out)
/** Assist-recipe cuts from the population: rows = [{ act, apk, acc }…]. */
export function hutAssistCuts(rows) {
  const act = [], apk = [], acc = [];
  for (const r of rows || []) {
    if (fin(r.act)) act.push(r.act);
    if (fin(r.apk)) apk.push(r.apk);
    if (fin(r.acc)) acc.push(r.acc);
  }
  act.sort((a, b) => a - b); apk.sort((a, b) => a - b); acc.sort((a, b) => a - b);
  return {
    actCut: at(act, HUT_ASSIST_ACT_Q), apkCut: at(apk, HUT_ASSIST_APK_Q), accCut: at(acc, HUT_ASSIST_ACC_Q),
    infMin: HUT_ASSIST_INF_MIN, n: { act: act.length, apk: apk.length, acc: acc.length },
  };
}
/** True when { act, apk, acc, inf } matches the assist recipe; any missing stat → false. */
export function hutAssistMarked(r, cuts) {
  if (!r || !cuts || ![cuts.actCut, cuts.apkCut, cuts.accCut].every(fin)) return false;
  return fin(r.act) && fin(r.apk) && fin(r.acc) && fin(r.inf)
    && r.act <= cuts.actCut && r.apk >= cuts.apkCut && r.acc <= cuts.accCut && r.inf >= cuts.infMin;
}

// Weapon recipe (owner 2026-12-12): badge-only, safe-weapon share of foot kills.
export const HUT_WEAPON_SHARE_MIN = 0.4; // safe-spot weapons at least 40% of foot kills
export const HUT_WEAPON_FOOT_MIN = 1000; // over at least this many foot kills (lifetime sample)
export const HUT_WEAPON_DIFF_MIN = 20; // raw 🔀 Diff at least +20 (legit snipers sit low or negative)
export const HUT_WEAPON_ACC_Q = 0.6; // accuracy at/below p60
export const HUT_WEAPON_HSR_Q = 0.4; // headshot rate at/below p40
export const HUT_WEAPON_INF_MIN = 50; // 🪖 infantry % at least this (vehicle mains stay out)
/** Weapon-recipe cuts from the population: rows = [{ acc, hsr }…]. */
export function hutWeaponCuts(rows) {
  const acc = [], hsr = [];
  for (const r of rows || []) {
    if (fin(r.acc)) acc.push(r.acc);
    if (fin(r.hsr)) hsr.push(r.hsr);
  }
  acc.sort((a, b) => a - b); hsr.sort((a, b) => a - b);
  return {
    accCut: at(acc, HUT_WEAPON_ACC_Q), hsrCut: at(hsr, HUT_WEAPON_HSR_Q),
    shareMin: HUT_WEAPON_SHARE_MIN, footMin: HUT_WEAPON_FOOT_MIN,
    diffMin: HUT_WEAPON_DIFF_MIN, infMin: HUT_WEAPON_INF_MIN,
    n: { acc: acc.length, hsr: hsr.length },
  };
}
/** True when { safeShare, footKills, diffRaw, acc, hsr, inf } matches the weapon recipe; any missing stat → false. */
export function hutWeaponMarked(r, cuts) {
  if (!r || !cuts || ![cuts.accCut, cuts.hsrCut].every(fin)) return false;
  return fin(r.safeShare) && fin(r.footKills) && fin(r.diffRaw) && fin(r.acc) && fin(r.hsr) && fin(r.inf)
    && r.safeShare >= cuts.shareMin && r.footKills >= cuts.footMin && r.diffRaw >= cuts.diffMin
    && r.acc <= cuts.accCut && r.hsr <= cuts.hsrCut && r.inf >= cuts.infMin;
}

/** Diff after damping: positive scores × factor (rounded); everything else unchanged. */
export function hutDamp(score, factor) {
  if (!fin(score) || !fin(factor) || score <= 0) return score;
  return Math.round(score * factor);
}

/** reviewed.json entry clears 🛖 ("hut": "cleared", or false). */
export function hutCleared(reviewed, slug) {
  const e = reviewed && reviewed.players && reviewed.players[slug];
  return !!e && (e.hut === "cleared" || e.hut === false);
}
