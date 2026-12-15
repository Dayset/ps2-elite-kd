/**
 * columns.html worked example (t445u): the demo name lives in an input
 * (prefilled YuigahamaYui); typing another cached name swaps every number in
 * the example for that character's. Same data and formulas as the main table:
 * the shared ranks.json row decides "in the cache" (hidden players are not in
 * it) and supplies the final ⚔️ iVi / percentile; the player's own
 * data/players/<slug>.json gives the step-by-step parts via playerMetrics()
 * (💩 padder penalty + 🚜 vehicle / MAX cut included). Text pieces are pure
 * (exampleFacts / exampleCard), so Node tests cover them.
 */
import { t as tr } from "./i18n.mjs";
import { dataFetch } from "./data-cdn.mjs?v=20261215-r2";
import { normalizePlayer, playerMetrics, consistencyParts, MIN_FIGHTS_RULE } from "./player-metrics.mjs?v=20261213-statue1";
import { RF_SOFT, SPEED_BAND_LOW, SPEED_BAND_HIGH, speedSlowFactor, speedAdjustment, SLOPE_FLOOR, SLOPE_EPS } from "./math.mjs?v=20261114-ysc1";
import { rfBaseFor } from "./ps-baseline.mjs?v=20261027-z79";
import { percentileOf, quantile } from "./dist.mjs?v=20261117-sqrt1";
import { slugKey, bareName } from "./rank-row.mjs?v=20261213-statue1";
import { PADDER_PENALTY_REF } from "./padding.mjs?v=20261023-short1";
import { traitPools, zergScore } from "./trait-scores.mjs?v=20261027-z79";
import { zergChargedAdjs, ZERG_CHARGE, zergFresh } from "./zerg-charge.mjs?v=20261029-zadj2";
import { pureIvI } from "./pure-ivi.mjs?v=20261029-purevis1";
import { combinedIvI } from "./combined-ivi.mjs?v=20261110-cmb1";
import { loadLuckData, playerLuck, luckCellHtml } from "./luck-col.mjs?v=20261102-luck5";
import { gScores } from "./g-score.mjs?v=20261108-g2f1";

export const DEMO_NAME = "YuigahamaYui";

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const f = (v, d = 2) => (fin(v) ? v.toFixed(d) : "—");
const r0 = (v) => (fin(v) ? String(Math.round(v)) : "—");
const minus = (s) => String(s).replace(/^-/, "−");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Sorted finite pool of one ranks.json column. */
export function ranksPool(payload, col) {
  const i = payload.cols.indexOf(col);
  return payload.rows.map((r) => r[i]).filter(fin).sort((a, b) => a - b);
}

/** ranks.json row for a typed name (case-insensitive, outfit tag ignored), or null. */
export function findRanksRow(payload, name) {
  const k = slugKey(name);
  if (!k || !payload) return null;
  const i = payload.cols.indexOf("slug");
  const row = payload.rows.find((r) => r[i] === k);
  return row ? Object.fromEntries(payload.cols.map((c, j) => [c, row[j]])) : null;
}

/** 🪳 score of a ranks.json row (PC; null = no score), from the payload's 🎈 / 🤝 pools. */
export function rowZerg(payload, row) {
  if (!payload || !row || !zergFresh(row.zat)) return null; // away for long: no evening-out
  const col = (id) => { const i = payload.cols.indexOf(id); return i >= 0 ? payload.rows.map((r) => r[i]) : []; };
  const z = zergScore(traitPools({ inflation: col("inflation"), apk: col("apk") }), row.inflation, row.apk, row.rvp, row.crp);
  return z ? z.score : null;
}

/**
 * The example player's row, the way the main ✨ Stats table shows it (2026-11-02 columns page pass):
 * one entry per column with the cell text and "better than p% of ranked players" (lower-is-better
 * columns are turned round, so a higher p is always better). 🎲 Luck is filled later from its own file.
 */
export function rowCells(payload, row) {
  if (!payload || !row) return [];
  const pct = (col, v, low = false) => {
    const pool = col === "combinedivi" ? null : ranksPool(payload, col);
    const p = pool && fin(v) ? percentileOf(pool, v) : null;
    return p == null ? null : low ? 99 - p : p;
  };
  const zerg = rowZerg(payload, row);
  const pure = pureIvI(fin(row.adjs0) ? row.adjs0 : row.adjs, zerg);
  // 🌈 G: two-factor product score (K/D × Brave) over the whole cache (g-score.mjs); Infantry is gate-only.
  const gObjs = payload.rows.map((r) => { const o = Object.fromEntries(payload.cols.map((c, j) => [c, r[j]])); return { slug: o.slug, rkd: o.rkd, pvs: o.pvs, inf: o.inf }; });
  const gMap = gScores(gObjs);
  const g = gMap.get(gObjs.find((o) => o.slug === row.slug));
  const combined = combinedIvI(pure, g);
  const consP = pct("cons", row.cons);
  return [
    { id: "adjs", text: fin(row.adjs) ? String(Math.round(row.adjs)) : "—", pct: pct("adjs", row.adjs) },
    { id: "act", text: f(row.act), pct: pct("act", row.act) },
    { id: "pvs", text: f(row.pvs), pct: pct("pvs", row.pvs) },
    { id: "rf", text: f(row.rf), pct: pct("rf", row.rf) },
    { id: "rkd", text: f(row.rkd, 3), pct: pct("rkd", row.rkd) },
    { id: "cons", text: consP == null ? "—" : consP + "%", pct: consP },
    { id: "luck", text: "—", pct: null },
    { id: "apk", text: f(row.apk), pct: pct("apk", row.apk) },
    { id: "zerg", text: zerg == null ? "—" : String(Math.round(zerg)), pct: zerg == null ? null : 99 - Math.round(zerg) },
    { id: "combinedivi", text: combined == null ? "—" : String(Math.round(combined)), pct: null },
    { id: "g", text: g == null ? "—" : g.toFixed(2) + "%", pct: null }, // a share of the whole population, not better or worse
    { id: "inf", text: fin(row.inf) ? row.inf.toFixed(1) + "%" : "—", pct: null }, // a share, not better or worse
  ];
}

/** Every number the worked example shows, from one raw player file (+ population pools, + the row's 🪳 on PC). */
export function exampleFacts(raw, pools = {}, { zerg = null } = {}) {
  const p = normalizePlayer(raw);
  const m = playerMetrics(p);
  const cp = consistencyParts(p);
  const s = m.m || {};
  const own = m.ownKpm;
  // 🪳⚔️ (#84): PC ⚔️ iVi is evened out for 🪳 Zerg as the last step (zerg-charge.mjs).
  const zeOk = p.room !== "ps" && fin(zerg) && fin(m.adjs);
  const preCut = m.adjsBase != null ? m.adjsBase : m.adjsPreVeh != null && !m.poop ? m.adjsPreVeh : m.adjs;
  return {
    name: bareName(p.display) || p.display,
    top: p.top,
    thin: m.thin,
    kd: m.kd, kpm: m.kpm, own, acc: m.acc, hsr: m.hsr, ivi: m.ivi,
    kills: s.kills, deaths: s.deaths, ekpm: m.ekpm, rkd: m.rkd, rf: fin(m.rfRaw) ? m.rfRaw : m.rf,
    rfScale: fin(m.rfScale) ? m.rfScale : 1, rfShown: m.rf, // PS: shown 🛡️ Resist = measured × the weekly gap (owner t717)
    base: rfBaseFor(p.room), // 0.6 (PC) or 0.6 ÷ the PS kill-speed gap (ps-baseline.mjs)
    log2: fin(m.rfRaw) && m.rfRaw > 0 ? Math.log2(m.rfRaw / rfBaseFor(p.room)) : NaN,
    adj: m.adj,
    slowFactor: speedSlowFactor(own),
    speedDelta: speedAdjustment(own, m.adj),
    speed: preCut, // ⚔️ iVi after pace, before 💩 / 🚜
    poop: !!m.poop,
    afterPoop: m.poop ? (m.adjsPreVeh != null ? m.adjsPreVeh : m.adjs) : NaN,
    vehCut: m.vehCut || 0, vehOnly: m.vehOnly, maxShare: m.maxShare, vehCutVeh: m.vehCutVeh, vehCutMax: m.vehCutMax,
    adjsPreZerg: m.adjs,
    zerg: zeOk ? zerg : null,
    adjs: zeOk ? zergChargedAdjs(m.adjs, zerg) : m.adjs,
    pct: pools.adjs ? percentileOf(pools.adjs, zeOk ? zergChargedAdjs(m.adjs, zerg) : m.adjs) : null,
    median: pools.adjs ? quantile(pools.adjs, 0.5) : NaN,
    iviPct: pools.ivi ? percentileOf(pools.ivi, m.ivi) : null,
    act: m.act, slope: m.slope,
    braveScale: fin(m.braveScale) ? m.braveScale : 1, // PS: the weekly kill-speed gap (owner t700), PC 1
    shifted: fin(m.braveSlope) ? Math.max(m.braveSlope - SLOPE_FLOOR + SLOPE_EPS, SLOPE_EPS) : NaN,
    pvs: m.pvs,
    consLo: cp ? cp.lo : NaN, consHi: cp ? cp.hi : NaN, cons: cp ? cp.value : NaN,
    kd05: m.kd05, inflation: m.inflation, coi: m.coi, mech: m.mech,
  };
}

const fmtSigned = (v) => minus(r0(v));

function trackerLook(pct) {
  if (pct == null || pct < 45) return tr("cx.lookLow", "below average");
  if (pct <= 55) return tr("cx.lookMid", "average");
  return tr("cx.lookHigh", "above average");
}
function oppWords(ekpm) {
  if (!fin(ekpm)) return "";
  if (ekpm >= 0.9) return tr("cx.oppVhard", " Very hard opposition.");
  if (ekpm >= 0.6) return tr("cx.oppHard", " Hard opposition.");
  if (ekpm >= 0.42) return tr("cx.oppHarder", " Harder than average opposition.");
  if (ekpm >= 0.3) return tr("cx.oppAvg", " About average opposition.");
  return tr("cx.oppSoft", " Soft opposition.");
}

/** Inner HTML of the example card (same layout as the static page), DOM-free. */
export function exampleCard(x) {
  const shown = fin(x.adjs) ? x.adjs : NaN;
  const own = f(x.own);
  let pace;
  if (x.own < SPEED_BAND_LOW && x.adj > 0) pace = tr("cx.paceSlow", "Slow pace (own KPM {own}, under {low}): × {factor} → ⚔️ iVi <b>{v}</b>", { own, low: SPEED_BAND_LOW, factor: f(x.slowFactor), v: fmtSigned(x.speed) });
  else if (x.own < SPEED_BAND_LOW) pace = tr("cx.paceSlowZero", "Slow pace (own KPM {own}, under {low}), but a rating at or below 0 gets no extra cut → ⚔️ iVi <b>{v}</b>", { own, low: SPEED_BAND_LOW, v: fmtSigned(x.speed) });
  else if (x.own <= SPEED_BAND_HIGH) pace = tr("cx.paceNormal", "Normal pace (own KPM {own}, {low}–{high}): no change → ⚔️ iVi <b>{v}</b>", { own, low: SPEED_BAND_LOW, high: SPEED_BAND_HIGH, v: fmtSigned(x.speed) });
  else pace = tr("cx.paceFast", "Fast pace (own KPM {own}, over {high}): + {delta} → ⚔️ iVi <b>{v}</b>", { own, high: SPEED_BAND_HIGH, delta: r0(x.speedDelta), v: fmtSigned(x.speed) });
  const items = [
    tr("cx.opp", "Their {top} most-fought opponents kill at {ekpm} per minute (a typical player’s opponents: ~0.35).{opp}", { top: x.top, ekpm: f(x.ekpm), opp: oppWords(x.ekpm) }),
    tr("cx.kd", "☠️ K/D against them: {k} ÷ {d} = <b>{v}</b>", { k: x.kills, d: x.deaths, v: f(x.rkd) }),
    tr("cx.resist", "🛡️ Resist: {a} × {b} = <b>{v}</b>", { a: f(x.rkd), b: f(x.ekpm), v: f(x.rf, 3) }),
    ...(x.rfScale > 1 ? [tr("cx.resistPs", "🎮 PlayStation: the 🛡️ Resist, 📊 COI and ⚙️ Mech% columns use {v} × {g} (the weekly PC/PlayStation kill-speed gap) = <b>{s}</b>", { v: f(x.rf, 3), g: (+x.rfScale).toFixed(2), s: f(x.rfShown, 3) })] : []),
    tr("cx.rating", "Rating: 600 × (1 + log₂({rf} ÷ {base})) = <b>{v}</b>", { rf: f(x.rf, 3), base: +(x.base > 0 ? x.base : RF_SOFT).toFixed(3), v: fmtSigned(x.adj) }),
    pace,
  ];
  if (x.poop) items.push(tr("cx.poop", "💩 Confirmed padder: {cut} → ⚔️ iVi <b>{v}</b>", { cut: x.speed > 0 ? "−10%" : `−${Math.round(0.1 * PADDER_PENALTY_REF)}`, v: fmtSigned(x.afterPoop) }));
  if (x.vehCut > 0) {
    const parts = [];
    if (x.vehCutVeh > 0) parts.push(tr("veh.partVehicle", "vehicle kills {p}%: −{c}%", { p: Math.round(x.vehOnly * 100), c: Math.round(x.vehCutVeh * 100) }));
    if (x.vehCutMax > 0) parts.push(tr("veh.partMax", "MAX kills {p}%: −{c}%", { p: Math.round(x.maxShare * 100), c: Math.round(x.vehCutMax * 100) }));
    items.push(tr("cx.veh", '<a href="#vehicle-cut">🚜</a> {parts} → ⚔️ iVi <b>{v}</b>', { parts: parts.join(tr("veh.join", " · ")), v: fmtSigned(x.adjsPreZerg) }));
  }
  if (x.zerg != null) items.push(tr("cx.zerg", '<a href="#zerg-adj">🪳</a> Zerg {z}, evened out to the average crowd (🪳 {c}) → ⚔️ iVi <b>{v}</b>', { z: x.zerg, c: ZERG_CHARGE.CENTER, v: fmtSigned(x.adjs) }));
  const list = items.map((t) => `        <li>${t}</li>`).join("\n");
  return (
    tr("cx.trackers", '<p><b>What trackers show:</b> <span class="st-num">KD {kd} · IvI {ivi}</span>, which looks {look}.</p>', { kd: f(x.kd), ivi: r0(x.ivi), look: trackerLook(x.iviPct) }) +
    "\n      " + tr("cx.sees", "<p><b>What the site sees:</b></p>") +
    `\n      <ol class="st-list st-num">\n${list}\n      </ol>\n      ` +
    tr("cx.result", "<p><b>Result:</b> {v}, better than {pct}% of tracked players (median {median}). The public IvI said {ivi}. Same sample: 🏃 Activity {act} · 🦁 Brave {brave} · ⚡ Const {cons}.</p>", { v: r0(shown), pct: x.pct == null ? "—" : x.pct, median: r0(x.median), ivi: r0(x.ivi), act: f(x.act), brave: f(x.pvs), cons: f(x.cons) }) +
    (x.braveScale > 1 ? "\n      " + tr("cx.bravePs", "<p>🎮 PlayStation 🦁 Brave: enemy kill speeds and 🏃 Activity × {g} (the weekly PC/PlayStation kill-speed gap).</p>", { g: (+x.braveScale).toFixed(2) }) : "")
  );
}

/** Friendly note for a name that isn't in the shared cache. */
export function notCachedHtml(name) {
  const b = bareName(name) || String(name).trim();
  return tr("cx.notCached", "“{name}” isn’t in the shared cache yet. Get their stats on the <a href=\"index.html?names={enc}\">main page</a> (Analyze), then come back here.", { name: esc(b), enc: encodeURIComponent(b) });
}
export const THIN_HTML = (name) => tr("cx.thin", "{name} has too few fights to measure yet (needs {rule}), so the example keeps the previous player.", { name: esc(bareName(name) || name), rule: MIN_FIGHTS_RULE });

// ---- page wiring (browser only) ----
if (typeof document !== "undefined") {
  const $ = (id) => document.getElementById(id);
  const input = $("exName");
  if (input) {
    let ranksP = null;
    const loadRanks = () =>
      (ranksP ||= fetch("data/ranks.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))));
    const fileCache = new Map();
    const loadFile = (slug) => {
      if (!fileCache.has(slug)) fileCache.set(slug, dataFetch(`data/players/${slug}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
      return fileCache.get(slug);
    };
    let pools = null;
    let seq = 0;
    const msg = $("exMsg");
    const say = (html) => { msg.innerHTML = html || ""; msg.hidden = !html; };
    const fit = () => { input.size = Math.max(6, Math.min(32, (input.value || "").length + 1)); };
    function paint(x) {
      $("exCard").innerHTML = exampleCard(x);
    }
    // Example row (main-table look) + the value on every column card.
    function paintRow(payload, row) {
      const cells = rowCells(payload, row);
      const better = (p) => tr("cp.better", "better than {p}% of players", { p });
      for (const c of cells) {
        document.querySelectorAll(`[data-ex="${c.id}"]`).forEach((el) => { el.textContent = c.text; });
        document.querySelectorAll(`[data-ex-pct="${c.id}"]`).forEach((el) => {
          el.hidden = c.pct == null;
          if (c.pct == null) return;
          const bar = el.querySelector("i"), lab = el.querySelector("span");
          if (bar) bar.style.width = Math.max(2, c.pct) + "%";
          if (lab) lab.textContent = better(c.pct);
        });
      }
      document.querySelectorAll("[data-ex-name]").forEach((el) => { el.textContent = row.name; });
      loadLuckData("data/").then((d) => {
        if (!d) return;
        const l = playerLuck(d, row.slug);
        document.querySelectorAll('[data-ex="luck"]').forEach((el) => { el.innerHTML = luckCellHtml(l, d, esc); });
      }).catch(() => {});
    }
    async function show(name) {
      const my = ++seq;
      const typed = String(name || "").trim();
      if (!slugKey(typed)) { say(""); return; }
      let payload;
      try { payload = await loadRanks(); } catch { if (my === seq) say(tr("cx.loadFail", "Could not load the shared cache right now. Please try again later.")); return; }
      if (my !== seq) return;
      pools ||= { adjs: ranksPool(payload, "adjs"), ivi: ranksPool(payload, "ivi") };
      const row = findRanksRow(payload, typed);
      if (!row) { say(notCachedHtml(typed)); return; }
      if (row.thin === 1) { say(THIN_HTML(row.name)); return; }
      const raw = await loadFile(row.slug);
      if (my !== seq) return;
      if (!raw) { say(notCachedHtml(typed)); return; }
      const x = exampleFacts(raw, pools, { zerg: rowZerg(payload, row) });
      // ranks.json is what the main table shows: prefer its final ⚔️ iVi if the file is a newer copy.
      if (fin(row.adjs) && Math.abs(row.adjs - x.adjs) > 0.5) console.warn("columns example: ranks.json vs file iVi differ", row.adjs, x.adjs);
      say("");
      paint(x);
      paintRow(payload, row);
    }
    let t = 0;
    input.addEventListener("input", () => { fit(); clearTimeout(t); t = setTimeout(() => show(input.value), 400); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { clearTimeout(t); show(input.value); } });
    fit();
    // Lazy: the static page already shows the demo numbers; refresh them from the live cache once the page is idle.
    const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 300));
    idle(() => show(input.value || DEMO_NAME));
  }
}
