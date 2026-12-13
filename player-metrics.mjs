import { t as tr, ready as i18nReady } from "./i18n.mjs";
await i18nReady;
/**
 * Player normalization + per-player table metrics, shared by the main page
 * (app.js stats tables) and build-log.html (red-flag review) so numbers match.
 * DOM-free; Node tests import it too.
 */
import {
  isFiniteNum,
  kpmCurve,
  rfIf,
  adjustedIvi,
  speedAdjustedIvi,
  combatOutput,
  projectedMech,
  curveSlope,
  scaledCurveSlope,
  pressureVolume,
  resolveIvi,
  deathMixLite,
  RF_SOFT,
} from "./math.mjs?v=20261114-ysc1";
import { splitFarm, chopScrims, isScrimRoom, isPenalizedPadder, padderPenalty } from "./padding.mjs?v=20261023-short1";
import { vehicleCutFor, applyVehicleCut, isVehicleCutCleared } from "./vehicle-cut.mjs?v=20261212-hutassist2";
import { OPPONENT_TOP_N, LEGACY_TOP_N, sampleTopN } from "./census-fetch.mjs?v=20261010-sav1";
import { cleanTimes } from "./flairs.mjs?v=20261118-grave1";
import { rfBaseFor, kpmScaleFor } from "./ps-baseline.mjs?v=20261027-z79";

/**
 * Older shared-cache files were scored on the top 50 opponents; new fetches use
 * OPPONENT_TOP_N (200). Mixed until the weekly refresh reaches everyone, so a
 * subtle "◦" after the name says so (ranks.html + stats table).
 */
export const LEGACY_SAMPLE_MARK = "◦";
export const LEGACY_SAMPLE_TIP = tr("sample.legacyTip", "Based on the top {top} opponents (older sample); upgrading to {next} on its next refresh", { top: LEGACY_TOP_N, next: OPPONENT_TOP_N });

/** True when a normalized player (or raw file) uses fewer opponents than OPPONENT_TOP_N. */
export function isLegacySample(p) {
  if (!p) return false;
  const t = +p.top;
  return (Number.isFinite(t) && t > 0 ? t : sampleTopN(p)) < OPPONENT_TOP_N;
}

/**
 * Minimum fights before the opponent-sample metrics (THIN_METRICS: 🏃 Activity,
 * 🦁 Brave, ⚔️ iVi, …) are shown. The user's bar is "about an hour of play"
 * (2026-10-09: "a proper account is at least 100 kills"). That was first coded
 * as 100 KILLS, which also blanked big-sample low-skill players (e.g. 66 kills /
 * 221 deaths): their sample is large, they just die a lot. So the size test is
 * now FIGHTS = kills + deaths (an hour of play for anyone), plus a floor on
 * each side: DEATHS stops a 100+ kill / 1-death sample from blowing up K/D
 * (add1ti0nal 75/2, geiloVS 172/1, 1stFanOfAhorn 98/1 stay blank), KILLS keeps a
 * 0-kill sample from posing as a measurement. Counted over the same opponent
 * rows Activity is built from (rfIf kills / deaths).
 * Display only: red flags (red-flags.mjs) and 🌱 sprouts still read the raw
 * metric values (m.pvs, m.adjs, …), so they work exactly as before.
 */
export const MIN_FIGHTS = Object.freeze({ FIGHTS: 100, KILLS: 5, DEATHS: 5 });

/** The rule in words (column hints, notes). */
export const MIN_FIGHTS_RULE = tr("fights.rule", "at least {fights} kills + deaths combined, with {kills}+ kills and {deaths}+ deaths", { fights: MIN_FIGHTS.FIGHTS, kills: MIN_FIGHTS.KILLS, deaths: MIN_FIGHTS.DEATHS });

/** Hover text for a blanked cell. */
export const MIN_FIGHTS_TIP = tr("fights.tip", "Too few fights to measure (needs {rule})", { rule: MIN_FIGHTS_RULE });

/** Summary of the collapsed note under ✨ Adjusted (icon only, t283u). */
export const THIN_MARK = "⚠️";

/** First line of that note, then one thinPlayerLine per player. */
export const THIN_NOTE_HEAD =
  `Too few fights to measure (needs ${MIN_FIGHTS.FIGHTS}+ fights and ${MIN_FIGHTS.KILLS}+ kills and deaths):`;

/** "tupapacu: 22 kills / 60 deaths" or "xMasterBobx: no fights on record". */
export function thinPlayerLine(name, kills, deaths) {
  const k = +kills || 0;
  const d = +deaths || 0;
  const counts = !k && !d
    ? "no fights on record"
    : `${k} kill${k === 1 ? "" : "s"} / ${d} death${d === 1 ? "" : "s"}`;
  return `${name}: ${counts}`;
}

/**
 * Metrics built from the opponent sample (K/D against the cached rows): all
 * blow up on tiny samples (a 75-kill / 2-death account showed 🦁 Brave 6094,
 * 🛡️ Resist 21, ☠️ K/D 37, ⚔️ iVi 4343). Shown as "—" below MIN_FIGHTS on the
 * main table and ranks.html. Public Census numbers (KD, KPM, Acc, HSR, IvI)
 * are lifetime values and stay as reported.
 */
export const THIN_METRICS = Object.freeze(["adjs", "adj", "rf", "act", "pvs", "rkd", "mech", "coi", "slope", "inflation"]);
const THIN_SET = new Set(THIN_METRICS);

/** Value as shown on the page: NaN for THIN_METRICS when the sample is below MIN_FIGHTS. */
export function shownValue(m, id) {
  if (!m) return NaN;
  if (m.thin && THIN_SET.has(id)) return NaN;
  return m[id];
}

/** True when the sample is big enough for the THIN_METRICS. */
export function enoughFights(kills, deaths, min = MIN_FIGHTS) {
  const k = +kills || 0;
  const d = +deaths || 0;
  return k + d >= min.FIGHTS && k >= min.KILLS && d >= min.DEATHS;
}

/** Raw cache / live / shared player JSON → the shape the charts & tables use. */
/** "[TAG] Name" → "Name": outfit tags are never shown (owner 2026-10-21 —
 * charts, tables and inputs all display the bare name). Same rule as
 * rank-row.mjs bareName; defined locally because rank-row imports this
 * module. Stored files keep the tagged name; only the in-memory display
 * copy is stripped, and identity everywhere is the tag-blind slugKey. */
const bareDisplay = (s) => String(s || "").replace(/^\s*\[[^\]]*\]\s*/, "").trim();

export function normalizePlayer(raw) {
  const p = raw.player || raw;
  const rows = (p.rows || []).map((r) => ({
    name: bareDisplay(r.name || ""),
    kills: +r.kills || 0,
    deaths: +r.deaths || 0,
    kpm: +r.kpm || 0,
  }));
  const normCurve = (c) =>
    c.map((pt) => ({
      kpm: +pt.kpm,
      kd: pt.kd == null || pt.kd !== pt.kd ? NaN : +pt.kd,
      kills: +pt.kills || 0,
      deaths: +pt.deaths || 0,
      n: +pt.n || 0,
    }));
  let rawCurve = p.curve;
  if (!rawCurve || !rawCurve.length) rawCurve = kpmCurve(rows);
  rawCurve = normCurve(rawCurve);
  // Farm victims (padding.mjs) leave the opponent sample for everyone: graph
  // lines and every opponent-based metric use the kept rows only. rawRows /
  // rawCurve keep the original sample (red-flag rules, browser cache).
  const farm = splitFarm(rows);
  const hasFarm = farm.victims.length > 0;
  // PS room (padding.mjs PS_SCRIM): long scrims with real deaths back count as at most CAP kills.
  const chop = isScrimRoom() ? chopScrims(hasFarm ? farm.kept : rows) : null;
  const scrims = chop ? chop.scrims : [];
  const keptRows = scrims.length ? chop.rows : hasFarm ? farm.kept : rows;
  const curve = hasFarm || scrims.length ? normCurve(kpmCurve(keptRows)) : rawCurve;
  return {
    display: bareDisplay(p.display || p.name) || "?",
    cid: p.cid || "",
    global_kd: +p.global_kd || 0,
    global_kpm: +p.global_kpm || 0,
    own_kpm: +p.own_kpm || +p.global_kpm || 0,
    acc: p.acc != null ? +p.acc : null,
    hsr: p.hsr != null ? +p.hsr : null,
    ivi: p.ivi != null ? +p.ivi : null,
    rows: keptRows,
    curve,
    rawRows: rows,
    rawCurve,
    farm: { victims: farm.victims, kills: farm.kills, deaths: farm.deaths, share: farm.share, scrims },
    // Opponents in the sample (missing in older files → 50).
    top: sampleTopN(raw),
    // Honu's site is PC: PlayStation-room players (#55) get no Honu link.
    honu: p.honu || (p.cid && p.room !== "ps" ? `https://wt.honu.pw/c/${p.cid}/killboard` : ""),
    // Census account times (flairs.mjs): { created, last } in seconds, or null.
    times: cleanTimes(p.times),
    // 🪖 / 🚜 lifetime infantry split (infantry.mjs v2), or null.
    infantry: p.infantry && typeof p.infantry === "object" ? p.infantry : null,
    // 🏆 auraxium weapons saved by the refresh bots (weapons-data.mjs packWeapons), or null.
    weapons: p.weapons && typeof p.weapons === "object" ? p.weapons : null,
    source: raw._source || "local",
    // PlayStation room (#55): server name ("Genudine" / "Ceres"); PC players have none.
    ...(p.room === "ps" ? { room: "ps", server: String(p.server || "") } : {}),
  };
}

/** The same player with the ORIGINAL opponent sample (farm victims kept). */
export function rawSampleView(p) {
  if (!p || !p.farm || !((p.farm.victims && p.farm.victims.length) || (p.farm.scrims && p.farm.scrims.length))) return p;
  return { ...p, rows: p.rawRows, curve: p.rawCurve, farm: { victims: [], kills: 0, deaths: 0, share: 0, scrims: [] } };
}

/**
 * One stats-table row (public + adjusted columns) for a normalized player.
 * Numbers use the sample without farm victims. m.raw = the same row on the
 * original sample (only differs when farm victims were excluded): the older
 * red-flag rules and 🌱 sprouts read it so their results don't shift.
 */
/**
 * 🧱 Consistency: K/D against the hardest third of enemy KPM ÷ K/D against the
 * easiest third, capped at 1.0. 1.0 = holds up; low = K/D falls as opposition
 * hardens. Same rule as the ≡ debug badge on the main page.
 */
export function consistencyOf(p) {
  const c = consistencyParts(p);
  return c ? c.value : NaN;
}

/** consistencyOf with its two ends ({ lo, hi, value }: easiest / hardest third K/D, before the shared pace factor that cancels in the ratio), or null. columns.html worked example. */
export function consistencyParts(p) {
  try {
    const kpm = p.own_kpm || p.global_kpm;
    const pf = kpm > 0 ? Math.min(1.0, Math.pow(kpm / 2.0, 2)) : 1;
    const pts = (p.curve || [])
      .filter((pt) => isFiniteNum(pt.kd) && isFiniteNum(pt.kpm) && pt.deaths > 0)
      .map((pt) => ({ x: pt.kpm, kd: pt.kd * pf }))
      .filter((pt) => pt.kd > 0)
      .sort((a, b) => a.x - b.x);
    if (pts.length < 6) return null;
    const n = pts.length;
    const lo = pts.slice(0, Math.floor(n / 3));
    const hi = pts.slice(Math.ceil((2 * n) / 3));
    const avg = (arr) => arr.reduce((s, pt) => s + pt.kd, 0) / arr.length;
    const loAvg = avg(lo), hiAvg = avg(hi);
    if (!(loAvg > 0)) return null;
    return { lo: loAvg / pf, hi: hiAvg / pf, value: Math.max(0, Math.min(1, hiAvg / loAvg)) };
  } catch {
    return null;
  }
}

export function playerMetrics(p) {
  const m = metricsRow(p);
  const rawP = rawSampleView(p);
  m.raw = rawP === p ? m : metricsRow(rawP);
  // 💩 confirmed padder (padding.mjs): −10% adjusted iVi; m.adjsBase = before. m.raw stays unpenalized.
  if (p && isPenalizedPadder(p.display)) {
    if (m.raw === m) m.raw = { ...m };
    m.adjsBase = m.adjs;
    m.adjs = padderPenalty(m.adjs);
    m.poop = true;
  }
  // 🚜 vehicle + MAX cuts (vehicle-cut.mjs, additive): after the 💩 penalty (they stack). m.adjsPreVeh = before this cut.
  const vc = p && p.infantry ? vehicleCutFor(p.infantry) : null;
  if (vc) {
    m.vehShare = vc.veh + vc.max; // vehicle + MAX (build-log)
    m.vehOnly = vc.veh;
    m.maxShare = vc.max;
    m.vehCutVeh = vc.cutVeh;
    m.vehCutMax = vc.cutMax;
    if (vc.cut > 0 && isVehicleCutCleared(p.display)) m.vehCutCleared = true;
    else if (vc.cut > 0 && Number.isFinite(m.adjs)) {
      if (m.raw === m) m.raw = { ...m };
      m.adjsPreVeh = m.adjs;
      m.adjs = applyVehicleCut(m.adjs, vc.cut);
      m.vehCut = vc.cut;
    }
  }
  return m;
}

function metricsRow(p) {
  const m = rfIf(p);
  const ivi = resolveIvi(p);
  const rf = m && isFiniteNum(m.rf) ? m.rf : NaN;
  const act = m && isFiniteNum(m.ifactor) ? m.ifactor : NaN;
  const rkd = m && isFiniteNum(m.rkd) ? m.rkd : NaN;
  const ekpm = m && isFiniteNum(m.avg_opp) ? m.avg_opp : NaN;
  const own = m && isFiniteNum(m.own) ? m.own : (+p.own_kpm || +p.global_kpm || NaN);
  const slope = curveSlope(p);
  const dm = deathMixLite(p);
  const adj = adjustedIvi(ivi, rf, rfBaseFor(p && p.room)); // PS: lower baseline (ps-baseline.mjs, owner t698)
  const ownKpm = p.own_kpm || p.global_kpm;
  const sampleKills = m && isFiniteNum(m.kills) ? m.kills : 0;
  const sampleDeaths = m && isFiniteNum(m.deaths) ? m.deaths : 0;
  const thin = !enoughFights(sampleKills, sampleDeaths);
  // 🦁 Brave: PS measures the slope with enemy KPM × the weekly kill-speed gap and multiplies 🏃 Activity by it
  // (owner t700, Option B; ps-baseline.mjs). PC: gap 1 = unchanged. 📉 Slope / 🏃 Activity columns stay raw.
  const braveScale = kpmScaleFor(p && p.room);
  const braveSlope = braveScale === 1 ? slope : scaledCurveSlope(p, braveScale);
  const pvs = pressureVolume(act * braveScale, braveSlope);
  // 🛡️ Resist / 📊 COI / ⚙️ Mech% shown on the PS scale: measured against the PS base 0.6 ÷ the weekly gap,
  // i.e. raw Resist × gap (owner t717, ps-baseline.mjs). PC: scale 1 = unchanged. rfRaw keeps the measured value.
  const rfScale = RF_SOFT / rfBaseFor(p && p.room);
  const rfShown = rfScale === 1 ? rf : rf * rfScale;
  return {
    p,
    m,
    kd: p.global_kd,
    kpm: p.global_kpm,
    ownKpm,
    acc: p.acc,
    hsr: p.hsr,
    ivi,
    rkd,
    ekpm,
    own,
    rf: rfShown,
    rfRaw: rf,
    rfScale,
    act,
    coi: combatOutput(rfShown),
    mech: projectedMech(rfShown),
    // 🧱 Consistency (0–1): holds up vs hard opposition; main page shows its population percentile.
    cons: consistencyOf(p),
    slope,
    braveScale,
    braveSlope,
    // Unblanked values (build-log shows them; red-flag rules read m.raw).
    pvs,
    // Sample size; below MIN_FIGHTS the page shows THIN_METRICS as "—" (shownValue).
    sampleKills,
    sampleDeaths,
    thin,
    adj,
    // ⚡ ivi: 🎯🎈 ivi adjusted for own kill speed (slow, safe KD counts for less).
    adjs: speedAdjustedIvi(adj, ownKpm),
    kd05: dm.kd05,
    // Farm victims taken out of this sample (padding.mjs); empty for most players.
    farm: p.farm || { victims: [], kills: 0, deaths: 0, share: 0 },
    inflation: dm.inflation,
  };
}
