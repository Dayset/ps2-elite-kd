/**
 * The Ideal ADAD calculator: the "🎯 ADAD calculator" tab of the weapons page (weapon-compare.html; weapon-adad.html
 * only forwards there). Iridar's CoF stance rule as a calculator: fire the first n shots standing still, then strafe,
 * because once the cone reaches the moving minimum, moving costs nothing.
 * Free still shots = floor((moving min - still min) / bloom).
 *
 * Owner 2026-12-01 ("too much text, too much unnecessary data, make it dense"): the calculator follows the page —
 * its weapon (the tools menu), aim and stance (the settings bar), range (the cost graph's marker; a click on the graph
 * sets the page range) and attachments (the table's Attachments group) — and reads today's Census numbers from the
 * page's recoil.json. Gone: the 2018 Toolbox version and its three data files, the all-weapons table (the class
 * ranking has the free shots of every weapon now), the worked-burst table, the notes and the paragraphs.
 * Pure maths is exported for tests; renderAdad() is the DOM part.
 */
import { t as tr, currentLang } from "./i18n.mjs";
import { ATTACHMENTS, canon } from "./weapon-sim.mjs?v=20261112-pellet1";

export const RECOVERY_RATE = 20; // deg/s: CoF recovery after one refire of delay
export const SHOTS = 10;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (v, d = 0) => Number(v).toLocaleString(currentLang(), { maximumFractionDigits: d, minimumFractionDigits: d });

/** 3-decimal display, like the artifact's fmt; null/NaN -> an em dash. */
export function fmt(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return "—";
  return (Math.round(x * 1000) / 1000).toString();
}

/** Milliseconds -> "91 ms" / "1.21 s". */
export function fmtT(ms) {
  if (ms >= 1000) return (ms / 1000).toFixed(2).replace(/0$/, "") + " s";
  return Math.round(ms) + " ms";
}

/** Free still shots: floor((move-still)/bloom); null = not computable, Infinity = bloom 0 (no bloom). */
export function nStill(still, move, bloom) {
  if (still === null || move === null || bloom === null || still === undefined || move === undefined || bloom === undefined) return null;
  if (bloom === 0) return Infinity;
  const d = (move - still) / bloom;
  if (d <= 0) return 0;
  return Math.floor(d + 1e-9);
}

/** CoF after each shot of the ideal rhythm: still until the free shots run out, then moving. */
export function simulate(still, move, bloom, nFree, shots) {
  let cof = still;
  const out = [];
  let moving = false;
  for (let i = 1; i <= shots; i++) {
    if (!moving && nFree !== Infinity && i > nFree) { moving = true; if (cof < move) cof = move; }
    cof += bloom;
    out.push({ shot: i, moving, cof });
  }
  return out;
}

/** CoF after each shot when moving (or standing still) the whole burst. */
export function simulatePlain(start, bloom, shots) {
  let cof = start;
  const out = [];
  for (let i = 1; i <= shots; i++) { cof += bloom; out.push(cof); }
  return out;
}

/** Reset timing after the burst: recovery starts after one refire, then the cone
 *  shrinks at 20 deg/s down to the still minimum. A known still maximum clamps
 *  the bloomed cone instantly before recovery. Null when refire is unknown. */
export function resetInfo({ still, endCof, maxCof, refireMs }) {
  if (still === null || endCof === null || refireMs === null || refireMs === undefined || !(refireMs > 0)) return null;
  const clamped = maxCof !== null && maxCof !== undefined && endCof > maxCof;
  const from = clamped ? maxCof : endCof;
  const recoverMs = Math.max(0, (from - still) / RECOVERY_RATE) * 1000;
  return { refireMs, recoverMs, totalMs: refireMs + recoverMs, clamped, from };
}

/** One stance+posture pair from a normalized weapon record:
 *  { still, move, bloom, max, rpm, refireMs }. The 2018 rows carry [still, move]
 *  pairs and no max (the Toolbox stores no maximum CoF); current rows carry
 *  [still, move, max] and a Census refireMs. A 2018 row's stored rf is the
 *  Toolbox's rounded refire and is not used: like the artifact, refire is
 *  derived from RPM (60000 / RPM). */
export function paramsFor(row, stance, posture) {
  if (!row) return null;
  const pair = stance === "ads" ? (posture === "stand" ? row.as : row.ac) : (posture === "stand" ? row.hs : row.hc);
  const bloom = stance === "ads" ? row.ba : row.bh;
  if (!pair) return null;
  return {
    still: pair[0] ?? null, move: pair[1] ?? null, max: pair[2] ?? null,
    bloom: bloom ?? null, rpm: row.rpm ?? null,
    refireMs: row.refireMs ?? (row.rpm ? 60000 / row.rpm : null),
  };
}

/** The calculator's record for one weapon, derived from the Census snapshot
 *  (recoil.json) by item id; row2018 only carries labels ({ n, f, c }, the shape
 *  of Iridar's 2018 Toolbox rows the calculator was first built on). Returns
 *  [still, move, max] pairs plus refireMs, or null when the item has no usable
 *  fire-mode data (the calculator then shows dashes, never invented numbers).
 *  Stances: still = Standing (0) / Crouching (1), moving = Running (2) /
 *  CrouchWalking (5); bloom = the fire mode's cof_recoil. Every fm2 entry in
 *  the snapshot carries cof_recoil (0 where the weapon does not bloom, e.g.
 *  the Jackhammer); the ?? 0 below only guards older snapshots. */
export function deriveCurrent(row2018, recoil, itemId) {
  if (!row2018 || !itemId || !recoil || !recoil.weapons) return null;
  const w = recoil.weapons[String(itemId)];
  if (!w) return null;
  const [hipFm, hipPsg, , adsFm, adsPsg] = w;
  const mode = (fm, psg) => {
    const f = recoil.fm2?.[String(fm)];
    const g = recoil.groups?.[String(psg)];
    if (!f || !Array.isArray(g)) return null;
    const byState = new Map(g.map((r) => [r.player_state_id, r]));
    const stand = byState.get(0), crouch = byState.get(1), run = byState.get(2), crouchWalk = byState.get(5);
    if (!stand || !run) return null;
    return {
      stand: [stand.cof_min ?? null, run.cof_min ?? null, stand.cof_max ?? null],
      crouch: [crouch?.cof_min ?? null, crouchWalk?.cof_min ?? null, crouch?.cof_max ?? null],
      bloom: f.cof_recoil ?? 0,
      refireMs: f.fire_refire_ms ?? null,
    };
  };
  const hip = mode(hipFm, hipPsg), ads = mode(adsFm, adsPsg);
  if (!hip && !ads) return null;
  const refireMs = ads?.refireMs ?? hip?.refireMs ?? null;
  return {
    n: row2018.n, f: row2018.f, c: row2018.c,
    rpm: refireMs ? Math.round(60000 / refireMs) : row2018.rpm, refireMs,
    hc: hip?.crouch ?? [null, null, null], hs: hip?.stand ?? [null, null, null], bh: hip?.bloom ?? null,
    ac: ads?.crouch ?? [null, null, null], as: ads?.stand ?? [null, null, null], ba: ads?.bloom ?? null,
  };
}

/* ---------- attachments that change the cone or the bloom ---------- */
/** Every attachment in the site's weapon model (weapon-sim.mjs ATTACHMENTS, the
 *  single source for the factors) that changes the cone or the bloom: Laser
 *  Sight, Hybrid Laser and Compensator (hip cone), Heavy Magazine (hip cone),
 *  Heavy Barrel (ADS bloom), Short Barrel (hip bloom), Stabilizing Rotor (both
 *  blooms) and Weighted Receiver (ADS cone 0). Census names that weapon-sim
 *  treats as the same part (Muzzle Brake = Compensator ...) count as it. */
const ADAD_FX = ["hipMinCof", "hipBloom", "adsBloom", "adsZeroCof"];
export const ATT_KEYS = ["Laser Sight", "Compensator", "Heavy Barrel", "Short Barrel", "Hybrid Laser", "Weighted Receiver", "Stabilizing Rotor", "Heavy Magazine"];
export const ATT_EFFECTS = Object.freeze(Object.fromEntries(ATT_KEYS.map((k) => [k, Object.fromEntries(ADAD_FX.filter((fx) => ATTACHMENTS[k]?.[fx] !== undefined).map((fx) => [fx, ATTACHMENTS[k][fx]]))])));

/** Modified (still, move, bloom) for one stance under the active
 *  attachments. p = { still, move, bloom } (nulls pass through unchanged);
 *  active = a Set of attachment names. Hip: the cone minima and the bloom
 *  scale; ADS: the bloom scales, and a Weighted Receiver sets both minima to 0;
 *  factors multiply when two parts apply. Pure. */
export function applyAttachments(p, stance, active) {
  if (!p) return p;
  let { still, move, bloom } = p;
  const fx = (key) => [...(active || [])].reduce((m, n) => m * (ATT_EFFECTS[n]?.[key] ?? 1), 1);
  const has = (key) => [...(active || [])].some((n) => ATT_EFFECTS[n]?.[key]);
  const mul = (v, f) => (v === null || v === undefined ? v : v * f);
  if (stance === "hip") {
    const minMul = fx("hipMinCof");
    still = mul(still, minMul); move = mul(move, minMul); bloom = mul(bloom, fx("hipBloom"));
  } else if (stance === "ads") {
    bloom = mul(bloom, fx("adsBloom"));
    if (has("adsZeroCof")) { still = mul(still, 0); move = mul(move, 0); }
  }
  return { ...p, still, move, bloom };
}

/* ---------- "What it costs": the same burst counted in hits ---------- */
export const TARGET_D = 0.5; // m: the torso circle's diameter
export const COST_DISTANCES = [35, 60]; // m: the two distances the panel shows

/** Spread diameter in metres for a full cone angle CoF at distance d. */
export function spreadD(cofDeg, distM) {
  return 2 * distM * Math.tan((cofDeg * Math.PI) / 360);
}

/** Hit chance of one shot fired from cone C at distance d, against a 0.5 m
 *  torso circle: the share of the spread disk the target covers. */
export function hitChance(cofDeg, distM) {
  const d = spreadD(cofDeg, distM);
  if (!(d > 0)) return 1;
  return Math.min(1, (TARGET_D / d) ** 2);
}

/** Average hit chance of a burst. Rhythm: 'ideal' (the first nFree shots
 *  standing still, then the cone rises to the moving minimum), 'moving'
 *  (strafe from shot 1), 'still' (stand still throughout). Shot i fires
 *  from the cone after i-1 shots of bloom. */
export function burstHitAvg(still, move, bloom, nFree, shots, distM, rhythm) {
  let cof = rhythm === "moving" ? move : still;
  let sum = 0;
  for (let i = 1; i <= shots; i++) {
    if (rhythm === "ideal" && nFree !== Infinity && i > nFree && cof < move) cof = move;
    sum += hitChance(cof, distM);
    cof += bloom;
  }
  return sum / shots;
}

/** Miss and DPS-loss summary for both cost distances. lossMoving = 1 -
 *  (moving hits / ideal hits); lossIdeal = 1 - (ideal hits / still hits).
 *  Damage is proportional to hits at the same RPM, so the loss is a DPS
 *  loss too. Null when the denominator is 0 (a gun that hits nothing — no
 *  such gun, but the guard keeps the panel from printing NaN). */
export function costSummary(still, move, bloom, nFree, shots) {
  return COST_DISTANCES.map((dist) => {
    const ideal = burstHitAvg(still, move, bloom, nFree, shots, dist, "ideal");
    const moving = burstHitAvg(still, move, bloom, nFree, shots, dist, "moving");
    const stl = burstHitAvg(still, move, bloom, nFree, shots, dist, "still");
    return {
      dist, ideal, moving, still: stl,
      lossMoving: ideal > 0 ? 1 - moving / ideal : null,
      lossIdeal: stl > 0 ? 1 - ideal / stl : null,
    };
  });
}

/** One-decimal percent as a bare number ("3.8"), or an em dash when null. */
export function pctNum(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return "—";
  return (x * 100).toFixed(1);
}

/** The cost at every whole metre from 1 to COST_MAX_D: hits per burst for the
 *  three rhythms and the two losses (strafing the whole burst vs the ideal
 *  rhythm, the ideal rhythm vs standing still). Pure; feeds the graph. */
export const COST_MAX_D = 100;
export function costCurve(still, move, bloom, nFree, shots, maxD = COST_MAX_D) {
  const out = [];
  for (let dist = 1; dist <= maxD; dist++) {
    const ideal = burstHitAvg(still, move, bloom, nFree, shots, dist, "ideal");
    const moving = burstHitAvg(still, move, bloom, nFree, shots, dist, "moving");
    const stl = burstHitAvg(still, move, bloom, nFree, shots, dist, "still");
    out.push({
      dist, ideal, moving, still: stl,
      lossMoving: ideal > 0 ? 1 - moving / ideal : 0,
      lossIdeal: stl > 0 ? 1 - ideal / stl : 0,
    });
  }
  return out;
}

/* ---------- the calculator in the weapons page's ADAD tab (DOM) ---------- */
let wired = false;
let ctx = null;          // the page's last renderAdad() call: weapon, recoil, stance, posture, atts, range, setRange
let baseKey = "";        // weapon | stance | posture the five inputs were last filled from

const numIn = (id) => { const v = parseFloat($(id).value); return Number.isNaN(v) ? null : v; };
const setIn = (id, v) => { $(id).value = v === null || v === undefined || Number.isNaN(v) ? "" : fmt(v); };

/** Draw the calculator for the page's weapon, aim (stance), stance (posture), range and attachments. The five inputs
 *  start at the weapon's Census numbers; a hand edit stays until the weapon, the aim or the stance changes. The
 *  attachments that change the cone or the bloom (ATT_EFFECTS) are applied on top of the inputs. */
export function renderAdad(c) {
  ctx = c;
  if (!wired) wire();
  const w = c.weapon;
  const key = w ? [w.id, c.stance, c.posture, c.recoil ? 1 : 0].join("|") : "";
  if (key !== baseKey) {
    baseKey = key;
    const rec = w && c.recoil ? deriveCurrent({ n: w.name, f: w.fac, c: w.cat }, c.recoil, w.id) : null;
    const p = paramsFor(rec, c.stance, c.posture);
    setIn("inStill", p?.still); setIn("inMove", p?.move); setIn("inBloom", p?.bloom); setIn("inMax", p?.max);
    $("inRpm").value = p?.rpm ?? "";
  }
  compute();
}

function wire() {
  wired = true;
  ["inStill", "inMove", "inBloom", "inRpm", "inMax"].forEach((id) => $(id).addEventListener("input", compute));
  // a click on the cost graph sets the page range (every number on the page follows it)
  $("costChart").addEventListener("click", (e) => {
    const svg = e.target.closest("svg"); if (!svg || !ctx) return;
    const box = svg.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * COST_VB.W; // pointer in viewBox units
    ctx.setRange(Math.max(1, Math.min(COST_MAX_D, Math.round(((px - COST_VB.PL) / (COST_VB.W - COST_VB.PL - COST_VB.PR)) * COST_MAX_D))));
  });
}

function compute() {
  if (!ctx) return;
  const { weapon: w, stance } = ctx;
  const active = new Set((ctx.atts || []).map(canon).filter((n) => ATT_KEYS.includes(n)));
  const p = applyAttachments({ still: numIn("inStill"), move: numIn("inMove"), bloom: numIn("inBloom") }, stance, active);
  const { still, move, bloom } = p;
  const rpm = numIn("inRpm"), maxC = numIn("inMax");
  $("nMeta").textContent = [w ? w.name : "", stance === "hip" ? tr("wc.sim.hip", "Hip fire") : tr("wc.sim.ads", "Aiming down sights"),
    ctx.posture === "crouch" ? tr("adad.crouch", "crouching") : tr("adad.stand", "standing"), ...active].filter(Boolean).join(" · ");
  if (still === null || move === null || bloom === null) {
    $("nBig").textContent = "–";
    $("nWhat").textContent = w ? tr("adad.v.empty", "No cone numbers for this weapon: type them in.") : "";
    for (const id of ["nFormula", "chart", "costChart", "costLegend", "costAt", "resetBox"]) $(id).innerHTML = "";
    return;
  }
  const n = nStill(still, move, bloom);
  const refire = rpm ? 60000 / rpm : null;
  $("nBig").textContent = n === Infinity ? "∞" : String(n);
  $("nWhat").textContent = n === Infinity ? tr("adad.v.inf", "no bloom: every still shot is free")
    : n === 0 ? tr("adad.v.zero", "free shots: strafe from the first shot")
      : tr("adad.v.n", "free shots: fire them standing still, then strafe") + (refire ? " · " + tr("adad.v.time", "≈ {time} still", { time: fmtT(n * refire) }) : "");
  // the formula is maths, the same in every language
  $("nFormula").innerHTML = n === Infinity ? `bloom = <b>0</b>`
    : `floor((${fmt(move)} − ${fmt(still)}) ÷ ${fmt(bloom)}) = ${n > 0 ? `floor(${fmt((move - still) / bloom)}) = ` : ""}<b>${n}</b>`;

  // cone growth: CoF after each shot, ideal rhythm vs moving the whole burst
  const plan = simulate(still, move, bloom, n, SHOTS);
  const allMove = simulatePlain(move, bloom, SHOTS);
  const series = [{ cls: "ideal", pts: [still, ...plan.map((r) => r.cof)] }, { cls: "move", pts: [move, ...allMove] }];
  const peak = Math.max(...series.flatMap((s) => s.pts)) || 1;
  const top = peak * 1.08;
  const W = 520, H = 150, PL = 42, PR = 12, PT = 8, PB = 24;
  const x = (i) => PL + (i / SHOTS) * (W - PL - PR);
  const y = (v) => PT + (1 - v / top) * (H - PT - PB);
  const line = (pts) => pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const grid = [0, 0.5, 1].map((f) => `<line x1="${PL}" y1="${y(peak * f).toFixed(1)}" x2="${W - PR}" y2="${y(peak * f).toFixed(1)}" class="grid"/><text x="${PL - 6}" y="${(y(peak * f) + 4).toFixed(1)}" class="ax-t" text-anchor="end">${fmt(peak * f)}°</text>`).join("");
  const ticks = Array.from({ length: SHOTS + 1 }, (_, i) => i).filter((i) => i % 2 === 0)
    .map((i) => `<text x="${x(i).toFixed(1)}" y="${H - 7}" class="ax-t" text-anchor="middle">${i}</text>`).join("");
  const floors = [[still, "floor-still"], [move, "floor-move"]].filter(([v]) => v > 0 && v <= top)
    .map(([v, c]) => `<line x1="${PL}" y1="${y(v).toFixed(1)}" x2="${W - PR}" y2="${y(v).toFixed(1)}" class="${c}"/>`).join("");
  const marks = series.map((s) => s.pts.slice(1).map((v, i) => `<rect x="${(x(i + 1) - 2.5).toFixed(1)}" y="${(y(v) - 2.5).toFixed(1)}" width="5" height="5" class="dot-${s.cls}"/>`).join("")).join("");
  $("chart").innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tr("adad.chart.h", "Cone growth"))}">${grid}${floors}`
    + `<line x1="${PL}" y1="${H - PB}" x2="${W - PR}" y2="${H - PB}" class="ax"/>`
    + series.map((s) => `<path d="${line(s.pts)}" class="line-${s.cls}" fill="none"/>`).join("") + marks + ticks + `</svg>`;
  const info = resetInfo({ still, endCof: plan[SHOTS - 1].cof, maxCof: maxC, refireMs: refire });
  $("resetBox").textContent = info ? tr("adad.reset2", "Full cone reset ≈ {total}: one refire ({refire}), then 20°/s", { total: fmtT(info.totalMs), refire: fmtT(info.refireMs) }) : "";

  renderCost(still, move, bloom, n);
}

/** The cost graph's frame (viewBox units), shared with the click handler. */
const COST_VB = { W: 520, H: 160, PL: 44, PR: 12, PT: 8, PB: 24 };

/** What strafing costs, over distance (1–100 m): the damage lost by strafing the whole burst vs the ideal rhythm,
 *  and by the ideal rhythm vs standing still, with a marker at the page range and the hits per burst there. */
function renderCost(still, move, bloom, n) {
  const rows = costCurve(still, move, bloom, n, SHOTS);
  const { W, H, PL, PR, PT, PB } = COST_VB;
  const series = [{ cls: "move", v: (r) => r.lossMoving * 100 }, { cls: "ideal", v: (r) => r.lossIdeal * 100 }];
  const peak = Math.max(10, Math.ceil(Math.max(...rows.map((r) => Math.max(r.lossMoving, r.lossIdeal) * 100)) / 10) * 10);
  const x = (d) => PL + (d / COST_MAX_D) * (W - PL - PR);
  const y = (v) => PT + (1 - v / peak) * (H - PT - PB);
  const path = (f) => rows.map((r, i) => `${i ? "L" : "M"}${x(r.dist).toFixed(1)},${y(f(r)).toFixed(1)}`).join(" ");
  const grid = [0, 0.5, 1].map((f) => `<line x1="${PL}" y1="${y(peak * f).toFixed(1)}" x2="${W - PR}" y2="${y(peak * f).toFixed(1)}" class="grid"/><text x="${PL - 6}" y="${(y(peak * f) + 4).toFixed(1)}" class="ax-t" text-anchor="end">${fmt(peak * f)}%</text>`).join("");
  const ticks = [0, 20, 40, 60, 80, 100].map((d) => `<text x="${x(d).toFixed(1)}" y="${H - 7}" class="ax-t" text-anchor="${d === 100 ? "end" : "middle"}">${d}${d === 100 ? " m" : ""}</text>`).join("");
  const dist = Math.max(1, Math.min(COST_MAX_D, Math.round(ctx.range || 1)));
  const cur = rows[dist - 1];
  const marks = series.map((s) => `<rect x="${(x(dist) - 3).toFixed(1)}" y="${(y(s.v(cur)) - 3).toFixed(1)}" width="6" height="6" class="dot-${s.cls}"/>`).join("");
  $("costChart").innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tr("adad.cost.h", "What strafing costs"))}">`
    + grid + `<line x1="${PL}" y1="${H - PB}" x2="${W - PR}" y2="${H - PB}" class="ax"/>`
    + series.map((s) => `<path d="${path(s.v)}" class="line-${s.cls}" fill="none"/>`).join("")
    + `<line x1="${x(dist).toFixed(1)}" y1="${PT}" x2="${x(dist).toFixed(1)}" y2="${H - PB}" class="cursor"/>` + marks + ticks + `</svg>`;
  const sw = (c, label) => `<span><span class="sw" style="background:var(--${c})"></span>${esc(label)}</span>`;
  $("costLegend").innerHTML = sw("adad-move", tr("adad.cost.legend.moving", "Damage lost strafing all along, vs the ideal rhythm")) + sw("accent", tr("adad.cost.legend.ideal", "Ideal rhythm vs standing still"));
  const card = (label, v) => `<div class="final"><div class="t">${esc(label)}</div><div class="v">${nf(v * SHOTS, 1)}<small> / ${SHOTS}</small></div><div class="s">${esc(tr("adad.cost.col.miss", "Miss"))} ${pctNum(1 - v)}%</div></div>`;
  $("costAt").innerHTML = `<div class="final-h">${esc(tr("adad.cost.at", "Hits per 10-round burst at {m} m", { m: nf(dist) }))}</div>`
    + card(tr("adad.final.ideal", "Ideal rhythm"), cur.ideal) + card(tr("adad.final.moving", "Moving throughout"), cur.moving) + card(tr("adad.final.still", "Still throughout"), cur.still);
}
