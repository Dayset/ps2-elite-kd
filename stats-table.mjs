/**
 * The ✨ Stats table (public + adjusted views, sorting, debug columns, the consistency pool) and the name cells with
 * their marks (💩 🌾 🛖 🐣 † …) (#66: moved out of app.js unchanged).
 */
import { playMinutes, HUT_TIP, HUT_MARK, hutMarkOf } from "./hut.mjs?v=20261213-statue1";
import { STATUE_MARK, STATUE_TIP } from "./statue.mjs?v=20261213-statue1";
import { SORE_MARK, SORE_TIP } from "./sore.mjs?v=20261215-sore1";
import { CRUTCH_MARK, CRUTCH_TIP } from "./crutch.mjs?v=20261223-crutch1";
import { POTATO_MARK, POTATO_TIP, VEGETABLE_MARK, VEGETABLE_TIP } from "./aim-marks.mjs?v=20261223-aim1";
import { mergeDebugCols } from "./debug-cols.mjs?v=20261217-twins2";
import { slugKey, escapeHtml, fmtNum } from "./app-util.mjs?v=20261217-sec2";
import { newbieFactor, newPlayerHours } from "./newbie-diff.mjs?v=20261023-nbh1";
import { isFiniteNum } from "./math.mjs?v=20261114-ysc1";
import { traitPools, aimGap, zergScore } from "./trait-scores.mjs?v=20261027-z79";
import { zergEstimate } from "./zerg-revive.mjs?v=20261024-crowd1";
import { zergChargedAdjs, zergFresh } from "./zerg-charge.mjs?v=20261029-zadj2";
import { pureIvI } from "./pure-ivi.mjs?v=20261029-purevis1";
import { iviComboScores, zergIvIScores, lowInfIvIScores } from "./ivi-combo.mjs?v=20261215-ivicombo1";
import { infMedian } from "./tractor.mjs?v=20261024-trac1";
import { mountWeapons } from "./weapons.mjs?v=20261217-sec1";
import { mountKillFeed } from "./kill-feed.mjs?v=20261108-neg2";
import { mountScrims } from "./scrims-panel.mjs?v=20261103-ps1";
import { mountOldTabs } from "./old-tabs.mjs?v=20261028-duel1";
import { mountDuels } from "./duels-panel.mjs?v=20261108-neg2";
import { playerLuck, loadLuckData, luckPoints, luckCellHtml, luckHint, luckLabel } from "./luck-col.mjs?v=20261102-luck5";
import { keepSortedColumnVisible } from "./sort-scroll.mjs?v=20261020-wide1";
import { PS_SERVERS, censusNsBase, roomLsKey } from "./rooms.mjs?v=20261022-ps1";
import { CENSUS_SERVICE_ID } from "./config.mjs?v=20261010-sav1";
import { t as tr } from "./i18n.mjs";
import { AIMGAP_HINT, ZERG_HINT, ZERG_MISSING, zergCellTip, zergEstHtml, AIMGAP_MISSING, fmtSigned, aimGapCellTip, diffValueHtml } from "./trait-tips.mjs?v=20261024-crowd1";
import { INF_HINT, INF_PENDING_TIP, infTip } from "./infantry.mjs?v=20261213-statue1";
import { gScores } from "./g-score.mjs?v=20261108-g2f1";
import { combinedIvI } from "./combined-ivi.mjs?v=20261110-cmb1";
import { THIN_MARK, THIN_NOTE_HEAD, playerMetrics, shownValue, THIN_METRICS, thinPlayerLine, isLegacySample, LEGACY_SAMPLE_TIP, LEGACY_SAMPLE_MARK } from "./player-metrics.mjs?v=20261213-statue1";
import { compareByCharName, columnRef, honuProfileUrl, pctFromRef, pctTitle, fmtPctFromRef } from "./analyze-run.mjs?v=20261101-bg1";
import { dotSlot } from "./online-status.mjs?v=20261118-grave1";
import { vehicleCutTip } from "./vehicle-cut.mjs?v=20261213-statue1";
import { percentileOf } from "./dist.mjs?v=20261117-sqrt1";
import { isTouchUi, showHeadTip } from "./head-tip.mjs?v=20261025-loc1";
import { statMark, isPenalizedPadder, POOP_TIP, POOP_MARK, markNote } from "./padding.mjs?v=20261023-short1";
import { autoMarksHtml } from "./auto-marks.mjs?v=20261213-statue1";
import { tierOf, IVI_TIERS, BELOW_TIER } from "./tiers.mjs?v=20261108-neg2";
import { hiddenList, isConfirmedCheater as isOorHit } from "./hidden.mjs?v=20261025-oor1";
import { PADDING_MARK, PADDING_MARK_TIP, ADJUSTED_MARK, ADJUSTED_MARK_TIP } from "./padding.mjs?v=20261023-short1";

/**
 * $ = app.js state and functions this part uses, as live getters (and setters for state it changes), so app.js
 * stays the one owner: CENSUS, CENSUS_BASES, IS_PS, LIVE_MODE, LS_DEBUG_COLS, ROOM, censusJson, confirmedPadders, els, hutBySlug, hutMarked, hutOf, isSavedName, lastStatsList, liteSlugs, loadRanksLite, nameTokens, nbdBySlug, nbdCutsLite, nbhBySlug, refreshOnlineRoom, rvpBySlug, seriesColor, serverTagHtml, showDebugCols, thinCellTip, vdfBySlug.
 */
/** #86: the player in a stats list (renderStatsTable's list of players) whose display / name matches, or null. */
export function findPlayerByDisplay(list, display) {
  const k = slugKey(display);
  if (!k || !Array.isArray(list)) return null;
  return list.find((p) => p && slugKey(p.display || p.name) === k) || null;
}

export function createStatsTable($) {
  /* Per-table sort state: key "name" | col index, dir "asc"|"desc" */
  const statsSortState = {
    public: { key: "ivi", dir: "desc" },
    adjusted: { key: "adjs", dir: "desc" },
  };

  /* Older debug columns in the Adjusted table: hidden unless the footer box is ticked. */
  function readShowDebugCols() {
    try {
      return localStorage.getItem($.LS_DEBUG_COLS) === "1";
    } catch (_) {
      return false;
    }
  }

  /** "Why some cells show —" note: collapsed by default; remembered only while the page is open. */
  let thinNoteOpen = false;

  /** 📊 Public section open/closed, kept across re-sorts / re-renders (t339u: sorting collapsed it). */
  let publicStatsOpen = false;

  // 🧱 Const percentile: population pool from the shared ranks.json (one fetch, cached).
  let consPool = null;

  let consPoolLoad = null;

  // 🤝 Assists per kill (t385u): shared value by slug + population pool from ranks.json.
  let apkBySlug = null;

  let apkPool = null;

  // 👿 Sore (owner 2026-11-11): revenge % by slug from ranks-lite.json, same load as 🤝.
  let revkBySlug = null;
  let revkPool = null; // sorted measured values, for the percentile display (top = 100%).
  let chainBySlug = null; // ⛓ Chain debug score by slug from ranks-lite.json (chain.mjs).
  let twinBySlug = null; // 👥 Twins: slug → { twin, pct } from ranks-lite.json (twins.mjs).

  // 🪖 Infantry (% of lifetime kills with infantry weapons): value + MAX / vehicle % by slug, pool for the percentile.
  let infBySlug = null;
  // 🎲 vs expected per player (owner t849u): debug column only, loaded the first time the debug box is on.
  // 🎲 Luck (luck-col.mjs): fetched once the table is on screen, then the table redraws.
  let luckData = null, luckWait = false;
  function loadLuck() {
    if (luckData !== null || luckWait) return;
    luckWait = true;
    const go = () => loadLuckData($.DATA).then((d) => {
      luckWait = false;
      if (d === null) return; // network blip: the next render tries again
      luckData = d;
      if (luckData && $.lastStatsList && $.lastStatsList.length) renderStatsTable($.lastStatsList);
    });
    if (typeof requestIdleCallback === "function") requestIdleCallback(go, { timeout: 1500 }); else setTimeout(go, 200);
  }
  const luckOf = (r) => (luckData && r && r.p ? playerLuck(luckData, slugKey(r.p.display)) : null);

  // 🌈 G (owner 2026-11-08): two-factor product score from the full ranks
  // payload (ranks-lite has no rkd/pvs). Lazy, once, then the table redraws.
  let gBySlug = null, gLoad = null;
  let zergIviBySlug = null; // filled by the same full-payload load as G
  let lowInfIviBySlug = null; // 🪖⚔️ preset, same load
  // ⚔️+ global debug option (owner 2026-12-15, footer "include iVi in column
  // sorts", app.js persists it): sorting by a column ranks the selected
  // players by that column (clicked direction) + highest ⚔️ iVi together,
  // G-style over the whole room population (ivi-combo.mjs), exactly like the
  // Rankings table. comboPop is that population, built in the G load below:
  // payload columns plus the computed ones (🪳, 🌈, 🔀, 🧘, 🧼, presets).
  // 🎲 Luck has no population column in the payload, so it stays a plain
  // sort here (Rankings, which joins the Luck file, does combine it).
  const LS_SORT_IVI = "ps2-elite-kd-sort-ivi";
  let comboPop = null; // [{ slug, adjs, <partner id>: value, … }]
  let comboPartners = new Set();
  const comboCache = new Map(); // "key:dir" -> Map slug -> combo %
  const COMBO_NO_PARTNER = new Set(["name", "adjs", "zergivi", "lowinfivi", "ivicombo", "luck"]);
  function readSortWithIvi() {
    const el = typeof document !== "undefined" && document.getElementById("sortIviToggle");
    if (el) return !!el.checked;
    try { return localStorage.getItem(LS_SORT_IVI) === "1"; } catch (_) { return false; }
  }
  const comboActiveFor = (state) =>
    !!($.showDebugCols && readSortWithIvi() && state && !COMBO_NO_PARTNER.has(state.key) && comboPop && comboPartners.has(state.key));
  function comboMapFor(state) {
    const sig = state.key + ":" + state.dir;
    if (!comboCache.has(sig)) {
      const scores = iviComboScores(comboPop, state.key, state.dir);
      comboCache.set(sig, new Map(comboPop.filter((o) => scores.has(o)).map((o) => [o.slug, scores.get(o)])));
    }
    return comboCache.get(sig);
  }
  const comboOfRow = (state, r) => (r && r.p ? comboMapFor(state).get(slugKey(r.p.display)) : undefined);
  function comboColFor(state, cols) {
    const partner = cols.find((c) => c.id === state.key);
    const label = partner ? partner.label : state.key;
    const dirWord = state.dir === "asc" ? tr("combo.lowest", "lowest") : tr("combo.highest", "highest");
    return {
      id: "ivicombo", label: `⚔️+${label}${state.dir === "asc" ? "▲" : "▼"}`, digits: 2, gCell: true, noSort: true,
      hint: tr("tip.ivicombo", "Debug combo: {dir} {col} and highest ⚔️ iVi sorted together, like G: the share of scored players beaten on both at once. The table is in this order while “include iVi in column sorts” (footer) is on.", { dir: dirWord, col: label }),
      fn: (r) => comboOfRow(state, r),
    };
  }
  function loadG() {
    if (gBySlug !== null || gLoad) return gLoad;
    if (!$.loadRanksPayload) return null;
    gLoad = $.loadRanksPayload().then((payload) => {
      if (!payload || !Array.isArray(payload.cols) || !Array.isArray(payload.rows)) return;
      const i = Object.fromEntries(payload.cols.map((c, k) => [c, k]));
      if (i.rkd == null || i.pvs == null || i.inf == null || i.slug == null) return;
      const objs = payload.rows.map((row) => ({ slug: row[i.slug], rkd: row[i.rkd], pvs: row[i.pvs], inf: row[i.inf] }));
      const scores = gScores(objs);
      gBySlug = new Map(objs.filter((o) => scores.has(o)).map((o) => [o.slug, scores.get(o)]));
      // Combo presets + ⚔️+ population (ivi-combo.mjs): same payload, Zerg
      // recomputed per row the Rankings way, then the G-style rank-share
      // products over scored rows. comboPop carries every partner column the
      // global sort option can combine with iVi: payload columns as-is, the
      // computed columns (🪳 Zerg, 🌈 G, 🔀 Diff, 🧘 Pure, 🧼 Pure, presets)
      // rebuilt the Rankings way. 🧘/🧼 stay PC-only (null on PS).
      if (i.adjs != null && i.inflation != null && i.apk != null) {
        const colOf = (id) => (i[id] != null ? payload.rows.map((row) => row[i[id]]) : []);
        const tp = traitPools({ adjs: colOf("adjs"), ivi: colOf("ivi"), inflation: colOf("inflation"), apk: colOf("apk") });
        const at = (row, id) => (i[id] != null ? row[i[id]] : null);
        const PAYLOAD_PARTNERS = ["act", "pvs", "rf", "rkd", "cons", "apk", "inf", "mech", "adj", "ekpm", "own", "coi", "slope", "inflation", "revk", "kd", "kpm", "ownKpm", "acc", "hsr", "ivi", "adjs0"];
        comboPop = payload.rows.map((row) => {
          const z = zergScore(tp, row[i.inflation], row[i.apk], at(row, "rvp"), at(row, "crp"));
          const gap = aimGap(tp, row[i.adjs], at(row, "ivi"), at(row, "hut"), at(row, "vdf"), at(row, "nbd"));
          const o = { slug: row[i.slug], adjs: row[i.adjs], zerg: z ? z.score : null, diff: gap ? gap.score : null, g: gBySlug ? gBySlug.get(row[i.slug]) ?? null : null };
          for (const id of PAYLOAD_PARTNERS) if (i[id] != null) o[id] = row[i[id]];
          o.pureivi = $.IS_PS ? null : pureIvI(isFiniteNum(at(row, "adjs0")) ? at(row, "adjs0") : row[i.adjs], o.zerg);
          o.combinedivi = combinedIvI(o.pureivi, o.g);
          return o;
        });
        const zScores = zergIvIScores(comboPop);
        zergIviBySlug = new Map(comboPop.filter((o) => zScores.has(o)).map((o) => [o.slug, zScores.get(o)]));
        const iScores = lowInfIvIScores(comboPop);
        lowInfIviBySlug = new Map(comboPop.filter((o) => iScores.has(o)).map((o) => [o.slug, iScores.get(o)]));
        for (const o of comboPop) {
          o.zergivi = zScores.get(o) ?? null;
          o.lowinfivi = iScores.get(o) ?? null;
        }
        comboPartners = new Set(comboPop.length ? Object.keys(comboPop[0]).filter((k) => k !== "slug" && k !== "adjs") : []);
        if ($.IS_PS) { comboPartners.delete("pureivi"); comboPartners.delete("combinedivi"); } // all-null on PS
        comboCache.clear();
      }
      if ($.lastStatsList && $.lastStatsList.length) renderStatsTable($.lastStatsList);
    }).catch(() => { gLoad = null; });
    return gLoad;
  }

  let infPool = null;

  let infMed = null;
  let tracCuts = null; // owner t622u: 🚜 cuts from the build (ranks-lite "tracCuts")

  const playMinOf = (p) => (p ? playMinutes(p.infantry && p.infantry.kills, p.global_kpm) : NaN);

  const inBuild = (display) => !!($.liteSlugs && display && $.liteSlugs.has(slugKey(display)));

  const nbdOf = (display, p = null) => {
    if (!display) return null;
    if ($.nbdBySlug && inBuild(display)) return $.nbdBySlug.get(slugKey(display)) ?? null;
    if (p && $.nbdCutsLite && $.liteSlugs) { const f = newbieFactor(playMinOf(p), $.nbdCutsLite); return f != null ? Math.round(f * 1000) / 1000 : null; }
    return null;
  };

  const nbhOf = (display, p = null) => {
    if (!display) return null;
    if ($.nbhBySlug && inBuild(display)) return $.nbhBySlug.get(slugKey(display)) ?? null;
    if (p && $.nbdCutsLite && $.liteSlugs) return newPlayerHours(playMinOf(p), $.nbdCutsLite);
    return null;
  };

  const vdfOf = (display) => ($.vdfBySlug && display ? $.vdfBySlug.get(slugKey(display)) ?? null : null);

  const rvpOf = (display) => ($.rvpBySlug && display ? $.rvpBySlug.get(slugKey(display)) ?? null : null);
  const crpOf = (display) => ($.crpBySlug && display ? $.crpBySlug.get(slugKey(display)) ?? null : null); // 🪳 crowd-score percentile

  // 🧘 Pure graph lookup (owner 2026-10-29): the stats row's own 🪳 + 🧘‍♂️ Pure iVi
  // values, recomputed with the same calls the columns use — so the graph and
  // the table can never disagree. null = unknown 🪳 (never a 0): the graph
  // omits such players outright instead of drawing them as if clean.
  const rowCache = new WeakMap(); // player object → playerMetrics row (same object the table builds from)
  const metricsOf = (p) => { let r = rowCache.get(p); if (!r) { r = playerMetrics(p); rowCache.set(p, r); } return r; };
  function pureGraphFor(display) {
    if (!display || $.IS_PS) return null;
    // #86: lastStatsList holds PLAYERS (renderStatsTable's list), not stats rows — find the player, then build its row.
    const p = findPlayerByDisplay($.lastStatsList, display);
    if (!p) return null;
    const row = metricsOf(p);
    const z = traitP && row.p ? zergScore(traitP, shownValue(row, "inflation"), apkBySlug && apkBySlug.get(slugKey(row.p.display)), rvpOf(row.p.display), crpOf(row.p.display)) : null;
    const a = shownValue(row, "adjs");
    if (!isFiniteNum(a)) return null;
    const v = z ? pureIvI(a, z.score) : null;
    return { pure: v == null ? null : v, zerg: z ? z.score : null };
  }

  // 🤥😤 Impostor–DieHard + 🪳 Zerg (owner 2026-10-21, trait-scores.mjs): rounded
  // ⚔️ iVi / IvI / 🎈 Inflation / 🤝 Assists pools from the same lite payload
  // (Rankings builds the same pools from ranks.json, so both show the same score).
  let traitP = null;

  let aimGapScores = null;

  let zergScores = null;

  let zatBySlug = null; // 🪳⚔️ slug → day of the newest 🤝 session (ranks-lite "zat")

  const aimGapPool = () => aimGapScores;

  const zergPool = () => zergScores;

  // ⚔️ iVi evened out for 🪳 Zerg (#84, zerg-charge.mjs; ranks.json stores the same value, "adjs0" = before).
  // PC only; no 🪳 (or before ranks-lite loads) → the plain value. Thin samples stay NaN ("—").
  /** ⚔️ iVi cell hover part: "🪳 31: 1,234 → 1,226 …" when the 🪳 evening-out moved the value by ≥ 0.5. */
  const zergAdjTip = (r) => {
    const a = shownValue(r, "adjs"), b = zAdjs(r);
    if (!isFiniteNum(a) || !isFiniteNum(b) || Math.abs(b - a) < 0.5) return "";
    const z = zergScore(traitP, shownValue(r, "inflation"), apkBySlug && apkBySlug.get(slugKey(r.p.display)), rvpOf(r.p.display), crpOf(r.p.display));
    return tr("adjs.zergTip", "🪳 Zerg {z}: {a} → {b}, evened out to the average crowd (🪳 26.8), measured on 100,000+ duel pairs. Low 🪳 goes up, high 🪳 down; details under “What the columns mean”", { z: z ? z.score : "—", a: Math.round(a).toLocaleString(), b: Math.round(b).toLocaleString() });
  };
  const zAdjs = (r) => {
    const a = shownValue(r, "adjs");
    if ($.IS_PS || !traitP || !r || !r.p || !isFiniteNum(a)) return a;
    if (!zergFresh(zatBySlug && zatBySlug.get(slugKey(r.p.display)))) return a; // away for long: plain iVi until fresh 🤝 sessions
    const z = zergScore(traitP, shownValue(r, "inflation"), apkBySlug && apkBySlug.get(slugKey(r.p.display)), rvpOf(r.p.display), crpOf(r.p.display));
    const v = z ? zergChargedAdjs(a, z.score) : null;
    return v == null ? a : v;
  };

  function loadConsPool() {
    if (consPoolLoad) return consPoolLoad;
    consPoolLoad = $.loadRanksLite()
      .then((payload) => {
        const i = payload && Array.isArray(payload.cols) ? payload.cols.indexOf("cons") : -1;
        if (i < 0 || !Array.isArray(payload.rows)) return;
        consPool = payload.rows.map((row) => row[i]).filter(isFiniteNum).sort((a, b) => a - b);
        const ai = payload.cols.indexOf("apk");
        const si = payload.cols.indexOf("slug");
        if (ai >= 0 && si >= 0) {
          apkBySlug = new Map();
          for (const row of payload.rows) if (isFiniteNum(row[ai])) apkBySlug.set(row[si], row[ai]);
          apkPool = [...apkBySlug.values()].sort((a, b) => a - b);
        }
        const ri = payload.cols.indexOf("revk"); // 👿 Sore: revenge % (ranks-lite carries it next to 🤝)
        if (ri >= 0 && si >= 0) {
          revkBySlug = new Map();
          for (const row of payload.rows) if (isFiniteNum(row[ri])) revkBySlug.set(row[si], row[ri]);
          revkPool = [...revkBySlug.values()].sort((a, b) => a - b);
        }
        const chi = payload.cols.indexOf("chain"); // ⛓ Chain debug score (ranks-lite, chain.mjs)
        if (chi >= 0 && si >= 0) {
          chainBySlug = new Map();
          for (const row of payload.rows) if (isFiniteNum(row[chi])) chainBySlug.set(row[si], row[chi]);
        }
        const twi = payload.cols.indexOf("twin"); // 👥 Twins name + similarity (ranks-lite, twins.mjs)
        const twp = payload.cols.indexOf("twinPct");
        const twg = payload.cols.indexOf("twinGroup");
        if (twi >= 0 && twp >= 0 && si >= 0) {
          twinBySlug = new Map();
          for (const row of payload.rows) if (row[twi] && isFiniteNum(row[twp])) twinBySlug.set(row[si], { twin: row[twi], pct: row[twp], group: twg >= 0 ? row[twg] : null });
        }
        const zi = payload.cols.indexOf("zat"); // 🪳⚔️ freshness (#84)
        if (zi >= 0 && si >= 0) { zatBySlug = new Map(); for (const row of payload.rows) if (isFiniteNum(row[zi])) zatBySlug.set(row[si], row[zi]); }
        const ii = payload.cols.indexOf("inf");
        if (ii >= 0 && si >= 0) {
          const mi = payload.cols.indexOf("infMax");
          const vi = payload.cols.indexOf("infVeh");
          const ti = payload.cols.indexOf("trc"); // 🚜 name mark (1 / 0) from the build
          tracCuts = payload.tracCuts || null;
          infBySlug = new Map();
          for (const row of payload.rows) if (isFiniteNum(row[ii])) infBySlug.set(row[si], { inf: row[ii], max: mi >= 0 ? row[mi] : null, veh: vi >= 0 ? row[vi] : null, trc: ti >= 0 ? row[ti] : null });
          infPool = [...infBySlug.values()].map((e) => e.inf).sort((a, b) => a - b);
          infMed = infMedian(infPool); // owner t590u: median infantry % (the 🚜 mark itself uses the build cuts, t622u)
        }
        const hi = payload.cols.indexOf("hut");
        if (hi >= 0 && si >= 0) {
          $.hutBySlug = new Map();
          const mi = payload.cols.indexOf("hutMk");
          const sti = payload.cols.indexOf("stm"); // 🗿 Statue (statue.mjs, owner 2026-12-13)
          const soi = payload.cols.indexOf("soreMk"); // 👿 Sore badge (sore.mjs, owner 2026-12-15)
          const cri = payload.cols.indexOf("crm"); // 🩼 Crutch badge (crutch.mjs, owner 2026-12-23)
          const pti = payload.cols.indexOf("ptm"); // 🥔 Potato (aim-marks.mjs, owner 2026-12-23)
          const vgi = payload.cols.indexOf("vgm"); // 🥦 Vegetable (aim-marks.mjs, owner 2026-12-23)
          for (const row of payload.rows) { const mk = mi >= 0 && (row[mi] === 1 || row[mi] === 2) ? row[mi] : 0; const stm = sti >= 0 && row[sti] === 1 ? 1 : 0; const soreMk = soi >= 0 && row[soi] === 1 ? 1 : 0; const crm = cri >= 0 && row[cri] === 1 ? 1 : 0; const ptm = pti >= 0 && row[pti] === 1 ? 1 : 0; const vgm = vgi >= 0 && row[vgi] === 1 ? 1 : 0; if (isFiniteNum(row[hi]) || mk || stm || soreMk || crm || ptm || vgm) $.hutBySlug.set(row[si], { f: isFiniteNum(row[hi]) ? row[hi] : null, mk, stm, soreMk, crm, ptm, vgm }); } // 1 = 🛖, 2 = ⛑️ (owner t781u); assist-recipe 🛖 has no factor (2026-12-12)
        }
        if (si >= 0) $.liteSlugs = new Set(payload.rows.map((row) => row[si]));
        const nc = payload.nbdCuts;
        $.nbdCutsLite = nc && isFiniteNum(nc.lo) && isFiniteNum(nc.hi) && isFiniteNum(nc.nw) ? nc : null;
        for (const [id, set] of [["vdf", (m) => { $.vdfBySlug = m; }], ["rvp", (m) => { $.rvpBySlug = m; }], ["crp", (m) => { $.crpBySlug = m; }], ["nbd", (m) => { $.nbdBySlug = m; }], ["nbh", (m) => { $.nbhBySlug = m; }]]) {
          const k = payload.cols.indexOf(id);
          if (k < 0 || si < 0) continue;
          const m = new Map();
          for (const row of payload.rows) if (isFiniteNum(row[k])) m.set(row[si], row[k]);
          set(m);
        }
        const colOf = (id) => { const k = payload.cols.indexOf(id); return k >= 0 ? payload.rows.map((row) => row[k]) : []; };
        traitP = traitPools({ adjs: colOf("adjs"), ivi: colOf("ivi"), inflation: colOf("inflation"), apk: apkBySlug ? [...apkBySlug.values()] : [] });
        {
          const A = colOf("adjs"), I = colOf("ivi"), F = colOf("inflation"), K = colOf("apk"), H = colOf("hut"), V = colOf("vdf"), P = colOf("rvp"), C = colOf("crp"), N = colOf("nbd");
          const g = [], z = [];
          for (let k = 0; k < payload.rows.length; k++) {
            const a = aimGap(traitP, A[k], I[k], H[k], V[k], N[k]); if (a) g.push(a.score);
            const q = zergScore(traitP, F[k], K[k], P[k], C[k]); if (q) z.push(q.score);
          }
          aimGapScores = g.sort((x, y) => x - y);
          zergScores = z.sort((x, y) => x - y);
        }
        if ($.lastStatsList) renderStatsTable($.lastStatsList);
      })
      .catch(() => {});
    return consPoolLoad;
  }

  /**
   * Startup with names whose graph draws by itself (link / restored / typed early):
   * keep room for the ✨ Stats table so the graph below doesn't jump down when the
   * table appears (2026-10-19). Released when the table renders (or after 8 s).
   */
  function reserveStatsSpace() {
    const sc = document.getElementById("statsCarousel");
    if (!sc || $.LIVE_MODE) return;
    // Names that need a live fetch (or none): nothing will draw by itself, give the room back.
    if (!$.nameTokens.length || !$.nameTokens.every($.isSavedName)) { releaseStatsSpace(); return; }
    const phone = typeof matchMedia === "function" && matchMedia("(max-width: 600px)").matches;
    sc.classList.add("sc-reserve");
    sc.style.minHeight = Math.round(30 + $.nameTokens.length * (phone ? 41 : 27) + 2) + "px";
    setTimeout(releaseStatsSpace, 8000);
  }

  function releaseStatsSpace() {
    const sc = document.getElementById("statsCarousel");
    if (!sc || !sc.classList.contains("sc-reserve")) return;
    sc.classList.remove("sc-reserve");
    sc.style.minHeight = "";
  }

  /* 🏆 Auraxium weapons (weapons.mjs): shown for exactly one player on the page. */
  let weaponsPanel = null;

  /* ⚔️ Latest 100 kills & deaths (kill-feed.mjs): same rule, sits above the weapons. */
  let killFeedPanel = null;
  const censusBaseOf = (p) => {
    if (!$.IS_PS) return $.CENSUS;
    const s = Object.values(PS_SERVERS).find((x) => x.name === p.server);
    return s ? censusNsBase(s.ns, CENSUS_SERVICE_ID) : $.CENSUS_BASES[0];
  };

  /* Opponent ⚔️ iVi in the kill feed: ONLY files the page already loads for this room
   * (ranks-lite.json at start, ranks.json for Rankings, hidden.json) — no Census / Honu call. */
  function killFeedRatings(cb) {
    const fin = (v) => typeof v === "number" && Number.isFinite(v);
    const tierLabel = (id) => { const t = [...IVI_TIERS, BELOW_TIER].find((x) => x.id === id); return t ? tr("tier." + id, t.label) : ""; };
    const hiddenP = fetch(`${$.DATA}hidden.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => hiddenList(j));
    const build = (d, hidden) => {
      if (!d || !Array.isArray(d.cols) || !Array.isArray(d.rows)) return null;
      const ix = (k) => d.cols.indexOf(k);
      const iS = ix("slug"), iN = ix("name"), iA = ix("adjs"), iM = ix("mark");
      if (iA < 0) return null;
      const pool = d.rows.map((r) => r[iA]).filter(fin).sort((a, b) => a - b);
      const by = new Map();
      for (const r of d.rows) {
        const k = slugKey(iS >= 0 && r[iS] ? r[iS] : r[iN]);
        if (k && !by.has(k)) by.set(k, r);
      }
      return (name) => {
        const k = slugKey(name);
        if (!k) return null;
        const hit = hidden && hidden.match({ slug: k, name });
        if (hit && isOorHit(hit)) return { oor: true, oorTip: tr("oor.tip", "OOR: stats out of the possible range, excluded after review") };
        const r = by.get(k);
        if (!r || !fin(r[iA])) return null;
        const mk = iM >= 0 ? r[iM] : "";
        const tier = tierOf(r[iA], pool);
        return {
          adjs: r[iA], tier, tierLabel: tierLabel(tier),
          mark: mk === "padding" ? PADDING_MARK : mk === "adjusted" ? ADJUSTED_MARK : "",
          markTip: mk === "padding" ? PADDING_MARK_TIP : mk === "adjusted" ? ADJUSTED_MARK_TIP : "",
          poop: isPenalizedPadder(k), poopTip: POOP_TIP,
        };
      };
    };
    let full = false;
    Promise.all([Promise.resolve().then(() => $.loadRanksLite()).catch(() => null), hiddenP]).then(([d, h]) => {
      const fn = !full && build(d, h);
      if (fn) cb(fn);
    });
    // ranks.json (with the * / † marks) is the same shared load the Rankings section makes.
    if ($.loadRanksPayload) Promise.all([Promise.resolve().then(() => $.loadRanksPayload()).catch(() => null), hiddenP]).then(([d, h]) => {
      const fn = build(d, h);
      if (fn) { full = true; cb(fn); }
    });
  }

  /* 🥊 Scrims tab (scrims-panel.mjs): PlayStation room only, one player. */
  let scrimsPanel = null;
  const psKeyOf = (p) => {
    if (p && /^(us|eu)-\d+$/.test(String(p.key || ""))) return p.key;
    const s = Object.values(PS_SERVERS).find((x) => x.name === (p && p.server));
    return s ? `${s.key}-${p.cid}` : "";
  };
  let roomNamesP = null;
  /** key → "[TAG] Name" from the room's own names.json (PS rows: [name, savedAt, file, slug]). */
  const roomNames = () => roomNamesP || (roomNamesP = fetch(`${$.DATA}names.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    const m = new Map();
    for (const row of (j && j.players) || []) {
      const f = Array.isArray(row) && /players\/((?:us|eu)-\d+)\.json$/.exec(String(row[2] || ""));
      if (f) m.set(f[1], String(row[0] || ""));
    }
    return m;
  }));

  /* 🤺 Duels tab (duels-panel.mjs): one player vs the crowd, two players head-to-head (both rooms). */
  let duelsPanel = null;
  const DUEL_API = "https://ps2-elite-kd-cache.dayset.workers.dev"; // same Worker as share-add.mjs /add

  /* 🗂️ One row of tabs over kill feed / weapons / Census table (old-tabs.mjs). */
  const ensureOldTabs = () => { if (typeof document !== "undefined") mountOldTabs(document.getElementById("oldTabs")); };

  function syncWeapons(list) {
    ensureOldTabs();
    // Displayed list, not the field: un-analyzed tokens must not hide one-player panels on a stale re-render.
    const shownList = list && list.length > 1 ? [] : list || [];
    if (!killFeedPanel) {
      killFeedPanel = mountKillFeed(document.getElementById("killFeedSection"), {
        getJson: (u) => $.censusJson(u),
        baseOf: censusBaseOf,
        addName: (name, anchor) => { if ($.toggleNameInField) $.toggleNameInField(name, anchor); },
        ratings: killFeedRatings,
        scrims: () => $.IS_PS, // 🥊 PlayStation: fold scrims into one row each
      });
    }
    killFeedPanel.setPlayers($.LIVE_MODE ? [] : shownList); // not on the LIVE page
    if (!scrimsPanel) {
      scrimsPanel = mountScrims(document.getElementById("scrimsSection"), {
        getJson: (u) => $.censusJson(u),
        fetchJson: (u) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)),
        baseOf: censusBaseOf,
        keyOf: psKeyOf,
        dataDir: $.DATA,
        addName: (name, anchor) => { if ($.toggleNameInField) $.toggleNameInField(name, anchor); },
        sortScroll: keepSortedColumnVisible,
        catalog: () => fetch("assets/weapons/catalog.json", { cache: "force-cache" }).then((r) => (r.ok ? r.json() : null)),
        knownNames: roomNames,
      });
    }
    scrimsPanel.setPlayers($.IS_PS && !$.LIVE_MODE ? shownList : null); // PS: one player's scrims, else the room's top list
    if (!duelsPanel) {
      duelsPanel = mountDuels(document.getElementById("duelsSection"), {
        getJson: (u) => $.censusJson(u),
        baseOf: censusBaseOf,
        addName: (name, anchor) => { if ($.toggleNameInField) $.toggleNameInField(name, anchor); },
        sortScroll: keepSortedColumnVisible,
        dataDir: $.DATA,
        isPS: $.IS_PS,
        catalog: () => fetch("assets/weapons/catalog.json", { cache: "force-cache" }).then((r) => (r.ok ? r.json() : null)),
        // #83 pair cache on the cache Worker: kept for every device; any failure → the panel reads Census itself.
        pairApi: ({ ns, p, q, want, seen }) => fetch(`${DUEL_API}/duels/pair?${new URLSearchParams({ ns, p, q, want: String(want), seen: String(seen || 0) })}`, { signal: AbortSignal.timeout(45e3) })
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`pair ${r.status}`)))),
      });
    }
    duelsPanel.setPlayers($.LIVE_MODE ? [] : list || []); // 🤺 one player: vs the crowd; two: head-to-head
    if (!weaponsPanel) {
      weaponsPanel = mountWeapons(document.getElementById("weaponsSection"), {
        getJson: (u) => $.censusJson(u),
        baseOf: censusBaseOf,
        sortScroll: keepSortedColumnVisible,
        // "Fetch fresh data" loaded this player live → weapons are fetched live once too.
        isFresh: (p) => String(p.source || "").startsWith("live"),
        lsKey: (cid) => roomLsKey(`ps2-elite-kd-weapons:${cid}`, $.ROOM),
      });
    }
    weaponsPanel.setPlayers(shownList);
  }

  function renderStatsTable(list) {
    ensureOldTabs();
    loadConsPool();
    syncWeapons(list);
    if (!$.els.stats) return;
    if (list.length) requestAnimationFrame(releaseStatsSpace);
    $.lastStatsList = list;
    // #86: the 🪳 pools arrive after the analysis draw; every table render re-syncs the graph's 💀 / 🧘 bar.
    if ($.syncChartModeUi) $.syncChartModeUi();
    if (!list.length) {
      $.els.stats.innerHTML = "";
      if ($.els.statsPublic) $.els.statsPublic.innerHTML = "";
      return;
    }

    loadLuck(); // 🎲 Luck: after the first paint (idle), not before it
    loadG(); // 🌈 G: lazy full-payload score, table redraws when it lands
    // Same per-player metrics as build-log.html red flags (player-metrics.mjs).
    const metrics = list.map((p) => playerMetrics(p));

    let publicCols = [
      { id: "kd", label: "KD", hint: tr("tip.kd", "Overall kill/death ratio from Census / Honu."), fn: (r) => r.kd, digits: 2 },
      { id: "kpm", label: "KPM", hint: tr("tip.kpm", "Overall kills per minute."), fn: (r) => r.kpm, digits: 2 },
      { id: "ownKpm", label: tr("col.ownKpm", "own KPM"), hint: tr("tip.ownKpm", "Your own weapon pace (kills per minute with your weapons)."), fn: (r) => r.ownKpm, digits: 2 },
      { id: "acc", label: tr("col.acc", "Acc %"), hint: tr("tip.acc", "Hit accuracy percentage."), fn: (r) => r.acc, digits: 1 },
      { id: "hsr", label: "HSR %", hint: tr("tip.hsr", "Headshot rate percentage."), fn: (r) => r.hsr, digits: 1 },
      { id: "ivi", label: "IvI", hint: tr("tip.ivi", "Infantry vs Infantry score from Census / Honu."), fn: (r) => r.ivi, digits: 0 },
    ];

    // Column order is fixed (sort only reorders rows). Visible by default:
    const adjVisibleCols = [
      { id: "adjs", label: "⚔️ iVi", hint: tr("tip.adjs", "Rating vs the ~200 players you fight most. Stronger foes count more; fast kills add, slow safe play costs."), fn: (r) => zAdjs(r), digits: 0, thinTip: true },
      { id: "act", label: "🏃 Activity", hint: tr("tip.act", "How much winning combat you put out: K/D vs your usual foes × how fast you kill."), fn: (r) => r.act, digits: 2 },
      { id: "pvs", label: "🦁 Brave", hint: tr("tip.pvs", "Stays high if you keep fighting well against the fastest-killing enemies you meet."), fn: (r) => r.pvs, digits: 2 },
      { id: "rf", label: "🛡️ Resist", hint: tr("tip.rf", "How well you hold up vs strong players: K/D vs your usual foes, scaled by how fast they kill."), fn: (r) => r.rf, digits: 2 },
      { id: "rkd", label: "☠️ K/D", hint: tr("tip.rkd", "K/D against the ~200 players you fight most, not your whole lifetime."), fn: (r) => r.rkd, digits: 3 },
      { id: "cons", label: "⚡ Const", hint: tr("tip.cons", "K/D kept vs your strongest third of foes, compared with the weakest: 1.00 = holds, 0.50 = halves."), fn: (r) => r.cons, digits: 2, pctileCell: true },
      // 🎲 Luck (owner t850u): signed % vs what ⚔️ iVi predicts, right after ⚡ Const; numbers + meaning on hover.
      { id: "luck", label: luckLabel(), hint: luckHint(), digits: 1, luckCell: true, fn: (r) => luckPoints(luckOf(r)) },
      { id: "apk", label: tr("col.assists", "🤝 Assists"), hint: tr("tip.apk", "Assists per kill in recent Honu sessions: how often you help teammates get kills."), fn: (r) => (apkBySlug && r.p ? apkBySlug.get(slugKey(r.p.display)) : undefined), digits: 2, apkCell: true, pctDir: "low", pctLowPhrase: "more assists" },
      // 🪳 Zerg (owner t480u): lower of the 🎈 Inflation and 🤝 Assists percentiles; lower is better (like 🤝: reversed grey %).
      // Short hover (owner t9); 🪳 revive details in columns.html#zerg.
      { id: "zerg", label: tr("col.zerg", "🪳 Zerg"), hint: tr("tip.zerg", ZERG_HINT), digits: 0, zergCell: true, pctDir: "low",
        fn: (r) => { const z = traitP && r.p ? zergScore(traitP, shownValue(r, "inflation"), apkBySlug && apkBySlug.get(slugKey(r.p.display)), rvpOf(r.p.display), crpOf(r.p.display)) : null; return z ? z.score : NaN; } },
      // 🧼 Combined (owner 2026-11-10, public since 2026-11-10): 🧘 Pure iVi × (1 − 🌈 G) —
      // both discounts at once. Same Pure value as the 🧘 Pure iVi column (plain adjs +
      // uncentered 🪳 charge), never the displayed (🪳-evened) ⚔️ iVi, or 🪳 gets charged
      // twice. Eyfia: Pure 921 × (1 − 9.1%) → 838. Took 🧘 Pure iVi's visible slot.
      { id: "combinedivi", label: tr("col.combinedivi", "🧼 Pure"), hint: tr("tip.combinedivi", "Your true ability as a solo player, cleaned of both inflations: 🧘 Pure iVi × (1 − 🌈 G). The 🪳 crowd charge and the G cheese charge, stacked — 🪳 and G are near-independent, so each sin is docked once. G is a rank share, not a cheating probability — a chosen rate, not a measurement. Eyfia: Pure 921 × (1 − 9.1%) → 838."), digits: 0,
        fn: (r) => { if ($.IS_PS) return NaN; const a = shownValue(r, "adjs"); if (!isFiniteNum(a)) return NaN; const z = traitP && r.p ? zergScore(traitP, shownValue(r, "inflation"), apkBySlug && apkBySlug.get(slugKey(r.p.display)), rvpOf(r.p.display), crpOf(r.p.display)) : null; const v = z ? pureIvI(a, z.score) : null; const c = combinedIvI(v, gBySlug && r.p ? gBySlug.get(slugKey(r.p.display)) : undefined); return c == null ? NaN : c; } },
      // 🌈 G (owner 2026-11-08): one value per player — the share of all cached
      // players beaten on K/D + Brave at once. Most sit at 10–23% (median 17.21%).
      { id: "g", label: tr("col.g", "🌈 G"), hint: tr("tip.g", "Share of all cached players you beat on K/D and Brave at once: (1 − K/D rank) × (1 − Brave rank). Most players sit at 10–23% (median 17.21%); the cheesiest near 99.7%."), fn: (r) => (gBySlug && r.p ? gBySlug.get(slugKey(r.p.display)) : undefined), digits: 2, gCell: true },
      { id: "inf", label: tr("col.infantry", "🪖 Infantry"), hint: tr("tip.inf", INF_HINT), fn: (r) => { const e = infBySlug && r.p ? infBySlug.get(slugKey(r.p.display)) : undefined; return e ? e.inf : undefined; }, digits: 1, infCell: true },
    ];
    // Older debug columns: only when "show older debug stats" (footer) is ticked,
    // grouped next to their visible kin (debug-cols.mjs, owner 2026-12-15).
    const adjDebugCols = [
      // 🧘‍♂️ Pure iVi (owner 2026-10-29; visible until 2026-11-10, then debug): the uncentered
      // 🪳 charge on the plain ⚔️ iVi — your true solo ability, separate from Claude's #84
      // evening-out. The combined column took its visible slot. PC only; missing 🪳 → "—".
      { id: "pureivi", label: tr("col.pureivi", "🧘‍♂️ Pure iVi"), hint: tr("tip.pureivi", "Your true ability as a solo player: plain ⚔️ iVi with the uncentered 🪳 charge, adjs × (1 − 0.00436 × 🪳). High 🪳 drops hard — monitor column next to the evened-out ⚔️ iVi. After the slash, the same score before the 🚜 vehicle/MAX cuts and before any 🪳 charge."), digits: 0, thinTip: true, preVehCell: true,
        fn: (r) => { if ($.IS_PS) return NaN; const a = shownValue(r, "adjs"); if (!isFiniteNum(a)) return NaN; const z = traitP && r.p ? zergScore(traitP, shownValue(r, "inflation"), apkBySlug && apkBySlug.get(slugKey(r.p.display)), rvpOf(r.p.display), crpOf(r.p.display)) : null; const v = z ? pureIvI(a, z.score) : null; return v == null ? NaN : v; } },
      // Zerg iVi (owner 2026-12-15): debug-only, Zerg and iVi sorted together
      // the G way (ivi-combo.mjs): share of scored players beaten on both at
      // once, from the same full-payload load as G. Both rooms; missing
      // Zerg gives "-".
      { id: "zergivi", label: tr("col.zergivi", "🪳⚔️ Zerg iVi"), hint: tr("tip.zergivi", "Debug: Zerg and iVi sorted together, like G: the share of scored players you beat on Zerg and on iVi at once. Sorting by it finds who is highest on both. EUTigerLark reads 98.57%."), digits: 2, gCell: true,
        fn: (r) => (zergIviBySlug && r.p ? zergIviBySlug.get(slugKey(r.p.display)) : undefined) },
      // Low-Inf iVi (owner 2026-12-15): lowest 🪖 Infantry + highest iVi,
      // same G way, same load. Both rooms; missing Infantry gives "—".
      { id: "lowinfivi", label: tr("col.lowinfivi", "🪖⚔️ Low-Inf iVi"), hint: tr("tip.lowinfivi", "Debug: lowest 🪖 Infantry and highest ⚔️ iVi sorted together, like G: the share of scored players you beat on low Infantry and on iVi at once. Sorting by it finds vehicle / MAX mains who still rate elite on foot. No Infantry score gives a dash."), digits: 2, gCell: true,
        fn: (r) => (lowInfIviBySlug && r.p ? lowInfIviBySlug.get(slugKey(r.p.display)) : undefined) },
      { id: "mech", label: "⚙️ Mech%", hint: "Estimated share of your fights that are vehicle or mech play, projected from 🛡️ Resist rather than measured from shooting.", fn: (r) => r.mech, digits: 1 },
      { id: "adj", label: "🎯🎈 ivi", hint: "Opposition-weighted IvI before the kill-speed adjustment: public IvI adjusted by 🛡️ Resist so soft-farm padding is tempered. The 🎈 is a reminder that this score is still inflated (slow, safe play is not penalised here — see ⚔️ iVi).", fn: (r) => r.adj, digits: 0 },
      { id: "ekpm", label: "eKPM", hint: "Average enemy weapon KPM faced (how hard the opposition shoots).", fn: (r) => r.ekpm, digits: 2 },
      { id: "own", label: "own KPM", hint: "Your weapon pace used on the elite K/D curve and for the ⚔️ iVi speed adjustment.", fn: (r) => r.own, digits: 2 },
      { id: "coi", label: "📊 COI", hint: "Combat Output Index derived from 🛡️ Resist.", fn: (r) => r.coi, digits: 2 },
      { id: "slope", label: "📉 Slope", hint: "Overall graph angle: death-weighted K/D vs enemy KPM across the full curve — negative means K/D falls as opposition hardens (feeds 🦁 Brave).", fn: (r) => r.slope, digits: 2 },
      // t345u: 🎈 Inflation rarely shows anything meaningful → older stats only.
      { id: "inflation", label: "🎈 Inflation", hint: "Global KD ÷ KD at ≥0.5 enemy KPM — how much soft opposition inflates your KD (avg planetman ~0.35).", fn: (r) => r.inflation, digits: 2, pctDir: "low", pctRefFloor: 1.0 },
      // owner 2026-10-28: 🔀 Diff moved to debug-only (low value currently); the public column is gone, so the debug column returns.
      // 🤥😤 Impostor–DieHard (owner t484u): ⚔️ iVi percentile − IvI percentile, −99…+99; neither side is better.
      // Short hover (owner t9: 2–3 lines); 🛖 / 🚜 / 🐣 details live in columns.html#diff.
      { id: "diff", label: tr("col.diff", "🔀 Diff"), hint: tr("tip.diff", AIMGAP_HINT), digits: 0, aimGapCell: true,
        fn: (r) => { const g = traitP ? aimGap(traitP, zAdjs(r), r.ivi, r.p ? $.hutOf(r.p.display) : null, r.p ? vdfOf(r.p.display) : null, r.p ? nbdOf(r.p.display, r.p) : null) : null; return g ? g.score : NaN; } },
      // ⚔️ iVi before the 🪳 Zerg evening-out (#84): the plain adjusted iVi, for comparison with the ⚔️ iVi column.
      { id: "adjs0", label: tr("col.adjs0", "⚔️ iVi before 🪳"), hint: tr("tip.adjs0", "⚔️ iVi before it was evened out for 🪳 Zerg. The ⚔️ iVi column is the evened-out value."), digits: 0, thinTip: true,
        fn: (r) => shownValue(r, "adjs") },
      // 👿 Sore (owner 2026-11-11): revenge kills per kill in recent Honu sessions, as a
      // percentage (Revenge Kill XP tick, exp id 11) — from ranks-lite.json, same load as 🤝.
      // "—" without XP detail (needs 100 kills in Honu sessions, same rule as 🤝).
      { id: "revk", label: tr("col.sore", "👿 Sore %"), hint: tr("tip.sore", "Share of measured players you beat on revenge kills, as a percentage: the top player reads 100%, a player with no revenge kills reads 0% (Revenge Kill XP tick). Higher = you avenge your deaths more often; it runs with lower K/D, since revenge needs a death first."), fn: (r) => (revkBySlug && r.p ? revkBySlug.get(slugKey(r.p.display)) : undefined), digits: 1, soreCell: true },
      // ⛓ Chain (owner 2026-12-16): debug-only chainkill score (chain.mjs),
      // from ranks-lite.json. Dash under 300 XP-detail kills.
      { id: "chain", label: tr("col.chain", "⛓ Chain"), hint: tr("tip.chain", "Debug: chainkilling, Kill Streak XP per kill and Multiple Kill XP per kill ranked together, like G: the share of measured players you beat on both at once. Needs 300+ kills in Honu XP detail; no detail gives a dash."), fn: (r) => (chainBySlug && r.p ? chainBySlug.get(slugKey(r.p.display)) : undefined), digits: 2, gCell: true },
      // 👥 Twins (owner 2026-12-17): closest fingerprint twin (twins.mjs),
      // name over similarity %, from ranks-lite.json.
      { id: "twinPct", label: tr("col.twins", "👥 Twins"), hint: tr("tip.twins", "Debug: your closest fingerprint twin among measured players, name over similarity. Factors are Chain, kill streak and multiple kill rates, revenge, assists, slope, consistency, headshot rate, accuracy, own KPM and IvI. A twin is an alt candidate for review, never proof. Needs 300+ kills in Honu XP detail; no detail gives a dash."), fn: (r) => (twinBySlug && r.p ? (twinBySlug.get(slugKey(r.p.display)) || {}).pct : undefined), digits: 1, twinsCell: true },
    ];
    // Opponent-sample metrics: "—" below MIN_FIGHTS (player-metrics.mjs), so they
    // also drop out of sorting and the % column references.
    for (const c of adjVisibleCols.concat(adjDebugCols)) {
      if (!THIN_METRICS.includes(c.id) || c.thinTip) continue;
      c.thinTip = true;
      c.fn = (r) => shownValue(r, c.id);
    }
    let adjCols = $.showDebugCols ? mergeDebugCols(adjVisibleCols, adjDebugCols) : adjVisibleCols; // debug grouped next to kin (debug-cols.mjs, owner 2026-12-15)
    // Sorting by a hidden debug column falls back to the default (⚔️ iVi high→low).
    if (statsSortState.adjusted.key !== "name" && !adjCols.some((c) => c.id === statsSortState.adjusted.key)) {
      statsSortState.adjusted.key = "adjs";
      statsSortState.adjusted.dir = "desc";
    }

    // ⚔️+ combo active for a table: its combo % column rides at the end so
    // the order reads (not a sort of its own). Before the payload lands the
    // sort stays plain; the G load redraws and the combo takes over.
    if (comboActiveFor(statsSortState.adjusted)) adjCols = adjCols.concat(comboColFor(statsSortState.adjusted, adjCols));
    if (comboActiveFor(statsSortState.public)) publicCols = publicCols.concat(comboColFor(statsSortState.public, publicCols));

    function sortRows(rows, cols, state) {
      const key = state.key;
      const dir = state.dir === "asc" ? 1 : -1;
      const sorted = rows.slice();
      // ⚔️+ combo: highest combo first (state.dir picks the partner side);
      // no combo value (not in the population / missing column) goes last.
      if (comboActiveFor(state)) {
        const map = comboMapFor(state);
        const val = (r) => (r.p ? map.get(slugKey(r.p.display)) : undefined);
        sorted.sort((a, b) => {
          const av = val(a), bv = val(b);
          const aOk = isFiniteNum(av), bOk = isFiniteNum(bv);
          if (aOk && bOk) return av !== bv ? bv - av : compareByCharName(a.p.display, b.p.display);
          if (aOk) return -1;
          if (bOk) return 1;
          return compareByCharName(a.p.display, b.p.display);
        });
        return sorted;
      }
      sorted.sort((a, b) => {
        if (key === "name") {
          // Character name only: "[TAG] " and marks/flairs ignored, natural, case-insensitive.
          return compareByCharName(a.p.display, b.p.display) * (state.dir === "asc" ? 1 : -1);
        }
        // Numeric: default desc means higher first when dir==="desc"
        const col = cols.find((c) => c.id === key);
        const getter = col ? col.fn : (r) => zAdjs(r);
        const av = getter(a);
        const bv = getter(b);
        const aOk = isFiniteNum(av);
        const bOk = isFiniteNum(bv);
        if (aOk && bOk) {
          if (av === bv) return 0;
          return av < bv ? -dir : dir;
        }
        if (aOk) return -1;
        if (bOk) return 1;
        return 0;
      });
      return sorted;
    }

    function sortIndicator(active, dir) {
      if (!active) return `<span class="sort-ind" aria-hidden="true"></span>`;
      const arrow = dir === "asc" ? "▲" : "▼";
      return `<span class="sort-ind active" aria-hidden="true">${arrow}</span>`;
    }

    function metricHead(cols, tableId, state) {
      const nameActive = state.key === "name";
      const nameHint = tr("stats.nameHint", "Player name — number matches the graph series color. Click to sort A–Z.");
      const nameTh =
        `<th class="stats-name sortable${nameActive ? " sorted" : ""}" ` +
        `data-table="${tableId}" data-sort="name" scope="col" role="columnheader" ` +
        `aria-sort="${nameActive ? (state.dir === "asc" ? "ascending" : "descending") : "none"}" ` +
        `title="${escapeHtml(nameHint)}">${tr("rk.player", "Player")}${sortIndicator(nameActive, state.dir)}</th>`;
      // Both tables: the series number gets its own pinned # column (phones),
      // in line with the positions tables (📊 Public too since 2026-12-15, so it lines up with ✨).
      const numTh = `<th class="stats-num" scope="col">#</th>`;
      const rest = cols
        .map((c) => {
          if (c.noSort) { // ⚔️+ combo %: explains the order, not a sort of its own
            return `<th scope="col" title="${escapeHtml(c.hint || c.label)}">${escapeHtml(c.label)}</th>`;
          }
          const active = state.key === c.id;
          const aria = active
            ? state.dir === "asc"
              ? "ascending"
              : "descending"
            : "none";
          const tip = c.hint || c.label;
          return (
            `<th class="sortable${active ? " sorted" : ""}" ` +
            `data-table="${tableId}" data-sort="${escapeHtml(c.id)}" scope="col" ` +
            `role="columnheader" aria-sort="${aria}" ` +
            `title="${escapeHtml(tip)}">${escapeHtml(c.label)}${active && comboActiveFor(state) ? " +⚔️" : ""}` +
            `${sortIndicator(active, state.dir)}</th>`
          );
        })
        .join("");
      return numTh + nameTh + rest;
    }

    function playerRows(cols, ordered) {
      // Column references over every analysed player (not just the visible order).
      const colRefs = new Map(
        cols.map((c) => [
          c.id,
          columnRef(metrics.map((r) => c.fn(r)), c.pctDir || "high", { floor: c.pctRefFloor ?? null }),
        ])
      );
      return ordered
        .map((row) => {
          // Series index matches graph legend/color order (stable with list, not sort order)
          let i = list.indexOf(row.p);
          if (i < 0) {
            i = list.findIndex(
              (p) =>
                p === row.p ||
                (p &&
                  row.p &&
                  String(p.display || "").toLowerCase() ===
                    String(row.p.display || "").toLowerCase())
            );
          }
          if (i < 0) i = 0;
          const col = $.seriesColor(i);
          const vals = cols
            .map((c) => {
              const v = c.fn(row);
              // ⚔️ iVi: true value, negatives included (owner 2026-11-08); sort keeps true value so they stay lowest.
              // 🚜 vehicle / MAX cut on ⚔️ iVi (vehicle-cut.mjs): no visible mark (owner), reason in the cell's hover.
              const vc = c.id === "adjs" ? [row.vehCut > 0 ? vehicleCutTip(row.vehOnly * 100, row.maxShare * 100, row.vehCut * 100) : "", zergAdjTip(row)].filter(Boolean).join(". ") : "";
              // Opponent-sample metrics below MIN_FIGHTS: "—" with the reason on hover.
              if (c.thinTip && row.thin && !isFiniteNum(v)) {
                return `<td class="thin-sample" title="${escapeHtml($.thinCellTip(row))}">—</td>`;
              }
              // Small dimmed % = gap to the column reference (none on the reference cell):
              // "−28%" below the highest value, or "+35%" above the lowest for pctDir "low".
              const dir = c.pctDir || "high";
              const ref = colRefs.get(c.id);
              const p = pctFromRef(v, ref, dir);
              const pct =
                p == null
                  ? ""
                  : `<span class="pct" title="${escapeHtml(pctTitle(p, fmtNum(ref, c.digits), dir, c.pctLowPhrase))}">` +
                    `${fmtPctFromRef(p, dir)}</span>`;
              // Below the floor (🎈 Inflation < 1.0): no %, just say why on hover.
              const floor = c.pctRefFloor;
              const tdTitle =
                p == null && floor != null && isFiniteNum(v) && v < floor
                  ? ` title="${escapeHtml(`Below ${fmtNum(floor, c.digits)} = no inflation`)}"`
                  : vc
                    ? ` title="${escapeHtml(vc)}"`
                    : "";
              // 🧱 Const: main value is the population percentile ("19%"); the dimmed gap to the highest value still applies.
              // 🤝 Assists: plain number, percentile + meaning on hover, plus the dimmed % gap above the lowest — lower is better, counted from the lowest (Dayset 2026-10-19).
              if (c.apkCell) {
                if (!isFiniteNum(v)) return `<td title="${tr("stats.notEnough", "Not enough recent sessions (needs 100 kills in Honu sessions)")}">—</td>`;
                const pl = apkPool ? percentileOf(apkPool, v) : null;
                const rel = pl == null ? "" : pl >= 50 ? tr("rk.apkTop", " — top {n}%", { n: Math.max(1, 100 - pl) }) : tr("rk.apkBottom", " — bottom {n}%", { n: Math.max(1, pl) });
                return `<td title="${escapeHtml(tr("apk.tip", "Assists per kill: {v}{rel}. Helps damage enemies that teammates finish.", { v: fmtNum(v, 2), rel }))}">${fmtNum(v, 2)}${pct}</td>`;
              }
              // 🪖 Infantry: plain "%" value, one colour; percentile + MAX / vehicle share on hover, dimmed % gap like 🤝.
              if (c.infCell) {
                if (!isFiniteNum(v)) return `<td title="${escapeHtml(INF_PENDING_TIP)}">—</td>`;
                const e = infBySlug && row.p ? infBySlug.get(slugKey(row.p.display)) : null;
                const pl = infPool ? percentileOf(infPool, v) : null;
                return `<td title="${escapeHtml(infTip(v, e && e.max, e && e.veh, pl))}">${fmtNum(v, 1)}%${pct}</td>`;
              }
              // 🪳 Zerg: plain 0–99 score, one colour; percentile + both parts on hover, reversed grey % like 🤝 (lower is better).
              if (c.zergCell) {
                if (!isFiniteNum(v)) {
                  // "~N" estimate (zerg-revive.mjs zergEstimate): no Zerg score, display only — never sorted, pooled or marked.
                  const est = row.p ? zergEstimate(rvpOf(row.p.display), crpOf(row.p.display)) : null;
                  return isFiniteNum(est) ? zergEstHtml(est, escapeHtml) : `<td title="${escapeHtml(tr("zerg.missing", ZERG_MISSING))}">—</td>`;
                }
                const z = zergScore(traitP, shownValue(row, "inflation"), apkBySlug && apkBySlug.get(slugKey(row.p.display)), rvpOf(row.p.display), crpOf(row.p.display));
                // Grey tag in points (a % of a 0–99 score explodes near 0): "+25" above the column's lowest, like 🤝's "+35%".
                const low = Math.min(...metrics.map((m) => c.fn(m)).filter(isFiniteNum));
                const up = isFiniteNum(low) && v > low ? v - low : null;
                const zTag = up == null ? "" : `<span class="pct" title="${escapeHtml(tr("pct.morePts", "{n} points more {phrase} than the column's lowest ({ref})", { n: up, phrase: tr("pct.phraseZerg", "zerg"), ref: low }))}">+${up}</span>`;
                return `<td title="${escapeHtml(zergCellTip(v, z, zergPool()))}">${v}${zTag}</td>`;
              }
              // 🤥😤 Impostor–DieHard: signed score; neutral grey gap in points to the column top; side + both percentiles on hover.
              if (c.aimGapCell) {
                if (!isFiniteNum(v)) return `<td title="${escapeHtml(tr("diff.missing", AIMGAP_MISSING))}">—</td>`;
                const g = aimGap(traitP, zAdjs(row), row.ivi, row.p ? $.hutOf(row.p.display) : null, row.p ? vdfOf(row.p.display) : null, row.p ? nbdOf(row.p.display, row.p) : null);
                const top = Math.max(...metrics.map((m) => c.fn(m)).filter(isFiniteNum));
                const gap = isFiniteNum(top) && v < top ? top - v : null;
                const gTag = gap == null ? "" : `<span class="pct" title="${escapeHtml(tr("pct.belowPts", "{n} points below the column top ({ref})", { n: gap, ref: fmtSigned(top) }))}">−${gap}</span>`;
                const ve = infBySlug && row.p ? infBySlug.get(slugKey(row.p.display)) : null;
                return `<td title="${escapeHtml(aimGapCellTip(v, g, aimGapPool(), ve ? ve.veh : null))}">${diffValueHtml(v)}${gTag}</td>`;
              }
              // 🎲 Luck: "+9%" coloured by verdict band; verdict + numbers on hover (luck-col.mjs).
              if (c.luckCell) return luckCellHtml(luckOf(row), luckData, escapeHtml);
              // 👥 Twins: twin name over similarity % (twins.mjs).
              if (c.twinsCell) {
                const t = twinBySlug && row.p ? twinBySlug.get(slugKey(row.p.display)) : null;
                if (!t || !isFiniteNum(v)) return `<td>—</td>`;
                return `<td title="${escapeHtml(c.hint)}"><span class="twin-name">${escapeHtml(t.twin)}</span><br><span class="pct">${fmtNum(v, 1)}%${t.group > 1 ? ` +${t.group}` : ""}</span></td>`;
              }
              // 🌈 G: one value, already a percentage — no dimmed gap tag trailing it.
              if (c.gCell) {
                if (!isFiniteNum(v)) return `<td>—</td>`;
                return `<td title="${escapeHtml(c.hint)}">${fmtNum(v, 2)}%</td>`;
              }
              // 👿 Sore: population percentile as a percentage (owner 2026-11-11) — the top
              // value reads 100%, 0 reads 0%; the raw revenge % rides on hover. The number
              // IS the percentile now, so no dimmed gap tag trails it (unlike the other columns).
              if (c.soreCell) {
                if (!isFiniteNum(v)) return `<td>—</td>`;
                const p = sorePct(revkPool || [], v);
                if (p == null) return `<td title="${escapeHtml(c.hint)}">${fmtNum(v, 1)}%</td>`;
                return `<td title="${escapeHtml(tr("sore.tip", "Revenge kills per kill: {v}% of kills — you avenge more often than {p}% of measured players.", { v: fmtNum(v, 1), p }))}">${p}%</td>`;
              }
              if (c.pctileCell) {
                const pctl = isFiniteNum(v) && consPool ? percentileOf(consPool, v) : null;
                const txt = pctl == null ? "—" : `${pctl}%`;
                return `<td title="${tr("stats.pctile", "Population percentile: higher than {n}% of cached players", { n: pctl ?? "—" })}">${txt}${pct}</td>`;
              }
              // 🧘 second value, side by side: pre-vehicle/pre-🪳 value after a slash in the same column
              // (owner 2026-10-31); the −% gap tag is dropped here so the pair reads clean.
              // playerMetrics carries adjsPreVeh when cut, else the plain pre-🪳 value.
              if (c.preVehCell && isFiniteNum(v)) {
                const pre = isFiniteNum(row.adjsPreVeh) ? row.adjsPreVeh : shownValue(row, "adjs");
                if (isFiniteNum(pre)) return `<td${tdTitle}>${fmtNum(v, c.digits)}/<span class="preveh">${fmtNum(pre, 0)}</span></td>`;
              }
              return `<td${tdTitle}>${fmtNum(v, c.digits)}${pct}</td>`;
            })
            .join("");
          const num = i + 1;
          const numCell = `<td class="stats-num" style="color:${col}" aria-label="${tr("stats.series", "Series {n}", { n: num })}">${num}.</td>`;
          return (
            `<tr>${numCell}<th scope="row" class="stats-name" style="color:${col}">` +
            dotSlot(row.p.cid) +
            `${nameSpanHtml(row.p.display, farmTitle(row.p), "", $.IS_PS ? "" : honuProfileUrl(row.p.cid))}${$.serverTagHtml(row.p)}${padMarkHtml(row.p)}${autoMarkHtml(row)}${legacySampleHtml(row.p)}</th>${vals}</tr>`
          );
        })
        .join("");
    }

    // One collapsed "⚠️" line under ✨ Adjusted (t283u): opens to the rule, then
    // one line per player without stats. Nothing on the names themselves.
    const thinRows = metrics.filter((r) => r.thin);
    const thinBlock = thinRows.length
      ? `<details class="stats-thin-note fold-note"${thinNoteOpen ? " open" : ""}>` +
        `<summary title="Why some cells show —" aria-label="Why some cells show —">${THIN_MARK}</summary>` +
        `<p>${escapeHtml(THIN_NOTE_HEAD)}` +
        thinRows.map((r) => `<br />${escapeHtml(thinPlayerLine(r.p.display, r.sampleKills, r.sampleDeaths))}`).join("") +
        `</p></details>`
      : "";

    // The ♿ "What … means" explanation fold that used to sit here is gone
    // (owner 2026-10-23: too many of them). Marks keep their short hovers;
    // the full explanations live on columns.html.

    const pubSorted = sortRows(metrics, publicCols, statsSortState.public);
    const adjSorted = sortRows(metrics, adjCols, statsSortState.adjusted);

    // 📊 Census / Fisu / Honu style (#statsPublic, folded) is the first 🗂️ tab above the
    // ✨ skill table (owner t747u + tabs follow-up; it used to be in the footer); ✨ has no title line.
    const publicHtml = `
      <details class="stats-section stats-public"${publicStatsOpen ? " open" : ""}>
        <summary>${tr("stats.publicHead", "📊 Census / Fisu / Honu style")}</summary>
        <div class="stats-table-wrap" tabindex="0">
          <table class="stats-table stats-table-transposed" data-stats-table="public">
            <thead><tr>${metricHead(publicCols, "public", statsSortState.public)}</tr></thead>
            <tbody>${playerRows(publicCols, pubSorted)}</tbody>
          </table>
        </div>
      </details>`;
    if ($.els.statsPublic) $.els.statsPublic.innerHTML = publicHtml;
    $.els.stats.innerHTML = ($.els.statsPublic ? "" : publicHtml) + `
      <div class="stats-section stats-adjusted">
        <div class="stats-table-wrap" tabindex="0">
          <table class="stats-table stats-table-transposed" data-stats-table="adjusted">
            <thead><tr>${metricHead(adjCols, "adjusted", statsSortState.adjusted)}</tr></thead>
            <tbody>${playerRows(adjCols, adjSorted)}</tbody>
          </table>
        </div>
        ${thinBlock}
      </div>
    `;

    // 🟢/🔴 online dots: paint from cache now, fetch stale ids from Census.
    $.refreshOnlineRoom([$.els.stats, $.els.statsPublic]);
    // Keep the ⚠️ note open/closed across re-sorts (starts collapsed each page load).
    const thinDet = $.els.stats.querySelector("details.stats-thin-note");
    if (thinDet) thinDet.addEventListener("toggle", () => { thinNoteOpen = thinDet.open; });
    const statsRoots = [$.els.stats, $.els.statsPublic].filter(Boolean);
    const inStats = (sel) => statsRoots.map((r) => r.querySelector(sel)).find(Boolean) || null;
    const pubDet = inStats("details.stats-public");
    if (pubDet) pubDet.addEventListener("toggle", () => { publicStatsOpen = pubDet.open; });

    statsRoots.flatMap((r) => [...r.querySelectorAll("th.sortable")]).forEach((th) => {
      th.tabIndex = 0;
      th.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        th.click();
      });
      th.addEventListener("click", (ev) => {
        // A header inside a <details> must never toggle it (t339u).
        ev.stopPropagation();
        const tableId = th.getAttribute("data-table");
        const key = th.getAttribute("data-sort");
        if (!tableId || !key || !statsSortState[tableId]) return;
        const state = statsSortState[tableId];
        if (state.key === key) {
          state.dir = state.dir === "asc" ? "desc" : "asc";
        } else {
          state.key = key;
          // Name defaults A→Z; numeric defaults high→low
          state.dir = key === "name" ? "asc" : "desc";
        }
        // t329u: the re-render resets the table's horizontal scroll; restore it
        // and keep the sorted column in view (no vertical page jump).
        const wrap = th.closest(".stats-table-wrap");
        const prevLeft = wrap ? wrap.scrollLeft : 0;
        renderStatsTable(list);
        const tbl = inStats(`table[data-stats-table="${tableId}"]`);
        const newTh = tbl && [...tbl.querySelectorAll("th.sortable")].find((h) => h.getAttribute("data-sort") === key);
        if (newTh) keepSortedColumnVisible(newTh.closest(".stats-table-wrap"), newTh, prevLeft);
        if (newTh && ev.detail === 0) newTh.focus({ preventScroll: true });
        // Phones have no hover: show the column's description for 5 s after a tap.
        if (newTh && isTouchUi()) showHeadTip(newTh.getAttribute("title"), newTh);
      });
    });
  }

  /** Truncatable player name (.nm, ~18ch cap) with the full name in title / data-full. */
  function nameSpan(name, { title = true } = {}) {
    const span = document.createElement("span");
    span.className = "nm";
    span.textContent = name;
    // Chips already carry a title naming the full name ("Remove X" / "… add X").
    if (title) span.title = name;
    span.setAttribute("data-full", name);
    return span;
  }

  /** Altered-stats mark (padding.mjs statMark): "*" padding, "†" adjusted, or none. */
  function isConfirmedPadder(p) {
    return !!p && $.confirmedPadders.has(slugKey(p.display));
  }

  /**
   * 👿 Sore percentile (owner 2026-11-11): share of the pool strictly below,
   * over n−1 instead of n — the top value reads 100%, 0 reads 0%. (The site's
   * percentileOf divides by n, so its top reads 99.)
   */
  function sorePct(pool, v) {
    if (!pool || pool.length < 2 || !isFiniteNum(v)) return null;
    let below = 0;
    for (const x of pool) if (x < v) below++;
    return Math.round((below / (pool.length - 1)) * 100);
  }

  function playerMark(p) {
    return statMark(p && p.farm, undefined, { confirmed: isConfirmedPadder(p) });
  }

  /** Mark after the name (tooltip explains); "" when the stats weren't altered. */
  function padMarkHtml(p) {
    const mk = playerMark(p);
    const poop = (p && isPenalizedPadder(p.display) ? poopHtml() : "") + (p && $.hutMarked(p.display) ? hutHtml($.hutMarked(p.display)) : "") + (p && $.statueMarked && $.statueMarked(p.display) ? statueHtml() : "") + (p && $.soreMarked && $.soreMarked(p.display) ? soreHtml() : "") + (p && $.crutchMarked && $.crutchMarked(p.display) ? crutchHtml() : "") + (p && $.potatoMarked && $.potatoMarked(p.display) ? potatoHtml() : "") + (p && $.vegetableMarked && $.vegetableMarked(p.display) ? vegetableHtml() : "");
    if (!mk.mark) return poop;
    return `<span class="pad-mark mark-${mk.kind}" title="${escapeHtml(mk.tip)}">${mk.mark}</span>${poop}`;
  }

  /** 🪳 Zerg confirmed / 🐣 newbie-softened Diff next to the name (auto-marks.mjs; owner t504u: auto changes marked by the name). */
  function autoMarkHtml(row) {
    if (!traitP || !row || !row.p) return "";
    const d = row.p.display;
    const g = aimGap(traitP, zAdjs(row), row.ivi, $.hutOf(d), vdfOf(d), nbdOf(d, row.p));
    const z = zergScore(traitP, shownValue(row, "inflation"), apkBySlug && apkBySlug.get(slugKey(d)), rvpOf(d), crpOf(d));
    const ie = infBySlug && infBySlug.get(slugKey(d)); // owner t622u: 🚜 by the name from the build's rule (tractor.mjs)
    // 🪦 suppression (live-online): a fresh live lookup carries row.p.online
    // (loader.mjs); cached/shared players have none, so their 🪦 is hidden
    // later by online-status paint() once the batch fetch says online.
    return autoMarksHtml(g, z, row.p.times || null, Date.now(), nbhOf(d, row.p), ie ? { inf: ie.inf, trc: ie.trc, cuts: tracCuts } : null, row.p.online === true);
  }

  /** 🛖 safe-spot player (hut.mjs HUT_TIP): positive 🔀 Diff damped; next to the name, never in the Diff cell (owner t504u). */
  function hutHtml(mk) {
    const m = hutMarkOf(mk) || { mark: HUT_MARK, tip: HUT_TIP }; // ⛑️ for Heavy support players (owner t781u)
    return `<span class="poop-mark hut-mark" title="${escapeHtml(m.tip)}" aria-label="${escapeHtml(m.tip)}">${m.mark}</span>`;
  }

  /** 🗿 Statue (statue.mjs): objective avoidance, stacks after 🛖 (owner 2026-12-13). */
  function statueHtml() {
    return `<span class="poop-mark statue-mark" title="${escapeHtml(STATUE_TIP)}" aria-label="${escapeHtml(STATUE_TIP)}">${STATUE_MARK}</span>`;
  }

  /** 👿 Sore badge (sore.mjs): monthly top-100 snapshot, stacks after 🗿 (owner 2026-12-15). */
  function soreHtml() {
    return `<span class="poop-mark sore-mark" title="${escapeHtml(SORE_TIP)}" aria-label="${escapeHtml(SORE_TIP)}">${SORE_MARK}</span>`;
  }

  /** 🩼 Crutch badge (crutch.mjs): Tier B crutch item in top 3 weapons, stacks after 👿 (owner 2026-12-23). */
  function crutchHtml() {
    return `<span class="poop-mark crutch-mark" title="${escapeHtml(CRUTCH_TIP)}" aria-label="${escapeHtml(CRUTCH_TIP)}">${CRUTCH_MARK}</span>`;
  }

  /** 🥔 Potato (aim-marks.mjs): low acc, HSR and KPM, infantry main only, stacks after 🩼 (owner 2026-12-23). */
  function potatoHtml() {
    return `<span class="poop-mark potato-mark" title="${escapeHtml(POTATO_TIP)}" aria-label="${escapeHtml(POTATO_TIP)}">${POTATO_MARK}</span>`;
  }

  /** 🥦 Vegetable (aim-marks.mjs): bottom 10% acc and HSR, infantry main only, stacks after 🥔 (owner 2026-12-23). */
  function vegetableHtml() {
    return `<span class="poop-mark vegetable-mark" title="${escapeHtml(VEGETABLE_TIP)}" aria-label="${escapeHtml(VEGETABLE_TIP)}">${VEGETABLE_MARK}</span>`;
  }

  /** 💩 confirmed padder (padding.mjs POOP_TIP): −10% adjusted iVi; owner override in data/reviewed.json. */
  function poopHtml() {
    return `<span class="poop-mark" title="${escapeHtml(POOP_TIP)}" aria-label="${escapeHtml(POOP_TIP)}">${POOP_MARK}</span>`;
  }

  /** Subtle "◦" after the name when the sample is the older top-50 one. */
  // 🎬 Solo replay link hidden for now (owner 2026-11-07, whole replay system
  // to be redesigned): the replayLinkHtml helper was removed with its call
  // site above. The replay/ page stays, and the replay.open key stays in
  // i18n/en.json, so this is a one-commit revert.
  function legacySampleHtml(p) {
    if (!isLegacySample(p)) return "";
    return `<span class="sample-legacy" title="${escapeHtml(LEGACY_SAMPLE_TIP)}">${LEGACY_SAMPLE_MARK}</span>`;
  }

  /** Name cell title: adds the farm note when farm accounts were excluded. */
  function farmTitle(p) {
    const note = p && markNote(p.farm, { confirmed: isConfirmedPadder(p) });
    return note ? ` — ${note}` : "";
  }

  function nameSpanHtml(name, extraTitle = "", desc = "", profileUrl = "") {
    const n = escapeHtml(name);
    const d = desc ? ` data-desc="${escapeHtml(desc)}"` : "";
    const pf = profileUrl ? ` data-profile="${escapeHtml(profileUrl)}"` : "";
    return `<span class="nm" data-full="${n}"${d}${pf} title="${n}${escapeHtml(extraTitle)}">${n}</span>`;
  }

  function sourceLabel(src) {
    if (!src) return tr("src.unknown", "unknown");
    if (src.startsWith("shared:") || src.startsWith("local:")) {
      return tr("src.shared", "shared cache ({d})", { d: src.split(":").slice(1).join(":") });
    }
    if (src === "cache:localStorage") return tr("src.browser", "browser cache");
    if (src.startsWith("live:")) return tr("src.live", "live Honu/Census");
    return src;
  }
  return { readShowDebugCols, loadConsPool, reserveStatsSpace, releaseStatsSpace, syncWeapons, renderStatsTable, pureGraphFor, nameSpan, isConfirmedPadder, playerMark, padMarkHtml, autoMarkHtml, hutHtml, poopHtml, legacySampleHtml, farmTitle, nameSpanHtml, sourceLabel };
}
