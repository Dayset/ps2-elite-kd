/**
 * weapon-compare.html: the one weapons page. Data: assets/weapons/catalog.json (names, categories, factions,
 * images), profiles.json (fire profiles), cadence.json (bursts, wind-up) and recoil.json (cones, recoil,
 * attachments), all built from Census by scripts/build-weapon-catalog.mjs. The maths is in weapons-model.mjs
 * (exact time to kill), weapon-stats.mjs (table rows), weapon-traits.mjs (how far each way of firing still hits,
 * the class race) and weapon-sim.mjs (recoil simulator, run in weapon-sim-worker.mjs so the page never freezes).
 * This file reads the controls and draws plain HTML and SVG (no chart library). Every visible text goes through tr().
 *
 * Quick compare calculates one distance. Detailed stats shares the picker and settings, and also
 * computes range curves, class standings, attachment effects and recoil. Deep links keep their
 * original assumptions, including the old guide's ?n= and ?c= shortcuts.
 *
 * Speed (owner 2026-11-06): controls only mark what is stale and draw once per animation frame; curves are cached;
 * the simulator runs in a worker that drops stale work. One loadout per weapon (attachments in the table's
 * Attachments group) feeds every number on the page; one aim rule everywhere (headshot rate = share of shots aimed
 * at the head, the rest at the chest).
 */
import { t as tr, currentLang, ready } from "./i18n.mjs";
import { paletteColor } from "./palette.mjs";
import { toProfile } from "./replay/weapons.mjs";
import {
  HP_PRESETS, effectiveRpm, ttkDistribution, quantileMs, rangeAxis, ttkCurve, winnerStrip, slowerPct, withCadence,
  FPS_LIMIT, fpsFireRateDrop, withFpsLimit, deepBands, minShots, hitDamage,
} from "./weapons-model.mjs?v=20261219-quick1";
import { METRICS, GROUPS, GROUP_EN, NO_BLOOM, statValues, bestOf, rank, classBests, rowAllSame, freeShots } from "./weapon-stats.mjs?v=20261219-field1";
import {
  simParams, compareBursts, burstAnalysis, deepTimings, sprayPattern, attEffects, SLOTS, slotOf, canon, TARGET, STANCES,
  stylesFor, loadoutEffects, loadoutProfile, loadoutRec, pelletConeOf,
} from "./weapon-sim.mjs?v=20261219-field1";
import { verdict, rangeShares, classStanding, slugOf, SLUG_ALIAS } from "./weapon-traits.mjs?v=20261201-dense1";

export const MAX_WEAPONS = 4;
export const MAX_RANGE = 500;        // hard cap (the 500 m option); the chart shows 100 / 200 / 500, see viewMax()
export const DEFAULTS = Object.freeze({ acc: 100, hsr: 100, range: 20, hp: 1000 });
export const SIM_RUNS = 300;
export const GHOST_SPRAYS = 4;       // extra sprays drawn faintly behind the main one, each with its own random numbers
/** The FPS menu: off, then these frame rates (a link with another rate adds it). */
export const FPS_STEPS = Object.freeze([30, 45, 60, 75, 90, 120, 144, 165, 240]);
/** The seven ways to fire, in the graph's fixed order (aim first, then hip; the air last of each). */
export const WAYS = Object.freeze(["adsStill", "adsCrouch", "adsMove", "adsAir", "hipStill", "hipMove", "hipAir"]);
/** The class race: every weapon of a type, stock, all body hits, 1,000 health (the old guide's numbers). */
export const RACE = Object.freeze({ acc: 1, hsr: 0, hp: 1000 });
export const NEAR = 0.1;             // "within 10 % of the fastest"
const DEFAULT_IDS = [4, 14, 20];          // NC1 Gauss Rifle, T1 Cycler, Pulsar VS1
const MODE_EN = { auto: "Automatic", semi: "Semi-auto", burst: "Burst", bolt: "Bolt action" };
const WAY_EN = { adsStill: "Aim, standing", adsCrouch: "Aim, crouched", adsMove: "Aim, moving", adsAir: "Aim, jumping", hipStill: "Hip, standing", hipMove: "Hip, moving", hipAir: "Hip, jumping" };
const FACTION = { 0: "NS", 1: "VS", 2: "NC", 3: "TR" };
const OPEN_KEY = "ps2-elite-kd-wc-open";
const DIFF_KEY = "ps2-elite-kd-wc-diff";   // "0" = show the rows that are the same for every chosen weapon
const FOLLOW_KEY = "ps2-elite-kd-wc-deep-follow";   // "1" = the burst tables follow the page headshot rate instead of chest aim
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (v, d = 0) => Number(v).toLocaleString(currentLang(), { maximumFractionDigits: d, minimumFractionDigits: d });
const fmtMs = (v) => (v == null ? tr("wc.never", "no kill") : tr("wc.ms", "{ms} ms", { ms: nf(v) }));
const fmtM = (v) => tr("wc.m", "{m} m", { m: nf(v) });
const fmtReach = (v) => (v == null ? "–" : v > 999 ? "999+ m" : fmtM(v));
const pct = (x) => nf(Math.round(x * 100));

/** Parse ?w=4,14&acc=60&hsr=10&hp=500&r=20&fps=60 (pure, tested). `fps` present = the FPS limit is on.
 *  The old guide's links: ?n=<slug> (one weapon) and ?c=<type> (the class ranking on that type). */
export function parseState(search, known = () => true) {
  const q = new URLSearchParams(search);
  const num = (k, lo, hi, d) => { const v = Number(q.get(k)); return q.has(k) && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  const ids = (q.get("w") || "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0 && known(n));
  const hp = num("hp", 100, 3000, DEFAULTS.hp);
  return {
    ids: [...new Set(ids)].slice(0, MAX_WEAPONS),
    acc: Math.round(num("acc", 10, 100, DEFAULTS.acc)),
    hsr: Math.round(num("hsr", 0, 100, DEFAULTS.hsr)),
    range: Math.round(num("r", 0, MAX_RANGE, DEFAULTS.range)),
    hp: Math.round(hp),
    far: q.get("max") === "500",
    fps: Math.round(num("fps", FPS_LIMIT.min, FPS_LIMIT.max, FPS_LIMIT.def)),
    fpsOn: q.has("fps"),
    hasW: q.has("w"),
    att: parseAtt(q, [...new Set(ids)].slice(0, MAX_WEAPONS)),
    slug: (q.get("n") || "").trim().toLowerCase(),
    cls: (q.get("c") || "").trim(),
  };
}

// attachments per weapon in the link: a<itemId>=Name,Name (at most one per slot, so three)
function parseAtt(q, ids) {
  const out = {};
  for (const [k, v] of q) {
    const m = /^a(\d+)$/.exec(k);
    if (!m || !ids.includes(+m[1])) continue;
    const names = v.split(",").map((x) => x.trim()).filter((x) => x && slotOf(x)).slice(0, 3); // security: a link may only name real attachment slots
    if (names.length) out[+m[1]] = names;
  }
  return out;
}
/** Attachment names of one weapon from either form: a list, or { slot: name }. */
export const attList = (a) => (Array.isArray(a) ? a : Object.values(a || {})).filter(Boolean);

function hasDetailedSettings(s) {
  return s.fpsOn || s.acc !== 100 || (s.hsr !== 0 && s.hsr !== 100) ||
    s.ids.some((id) => attList(s.att?.[id]).length) || s.aim === "hip";
}

/** Build the ?w=… query for a state (pure, tested). Defaults are left out. */
export function stateToSearch(s) {
  const q = new URLSearchParams();
  if (s.ids.length || s.hasW) q.set("w", s.ids.join(","));
  if (s.acc !== DEFAULTS.acc) q.set("acc", String(s.acc));
  if (s.hsr !== DEFAULTS.hsr) q.set("hsr", String(s.hsr));
  if (s.range !== DEFAULTS.range) q.set("r", String(s.range));
  if (s.hp !== DEFAULTS.hp) q.set("hp", String(s.hp));
  if (s.far) q.set("max", "500");
  if (s.fpsOn) q.set("fps", String(s.fps ?? FPS_LIMIT.def));
  for (const id of s.ids) { const a = attList(s.att && s.att[id]); if (a.length) q.set("a" + id, a.join(",")); }
  if (s.full) q.set("view", "full");
  else if (s.full === false && hasDetailedSettings(s)) q.set("view", "quick");
  if (s.aim === "hip") q.set("aim", "hip");
  const str = q.toString();
  return str ? "?" + str : "";
}

/** Longest range drawn: 100 m, 200 m when a chosen weapon still loses damage beyond 100 m (snipers), 500 m with the option. */
export function viewMax(profiles, far) {
  if (far) return 500;
  return profiles.some((p) => p.rangeMinDmg > 100) ? 200 : 100;
}
export const rangeStep = (max) => (max > 200 ? 5 : max > 100 ? 4 : 2);

/** Nice axis ticks from 0 to max (about n ticks). */
export function niceTicks(max, n = 5) {
  if (!(max > 0)) return [0];
  const raw = max / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const out = [];
  for (let v = 0; ; v += step) {            // last tick is at or above max, so the plot always holds the data
    out.push(+v.toFixed(6));
    if (v >= max - step * 1e-6) break;
  }
  return out;
}

/** A firing style in words parts: { pulls, shots } for a burst weapon, { shots } otherwise (pure, tested). */
export function styleParts(shots, burstN = 1) {
  return burstN > 1 ? { pulls: Math.round(shots / burstN), shots } : { shots };
}

/**
 * How many shots of a burst analysis are worth showing (pure, tested): up to two past the last shot that still
 * hits at least `floor` of the time, never fewer than `min` — the long tail of 0 % rows is dropped.
 */
export function burstRowsShown(rows, floor = 0.01, min = 6) {
  let last = -1;
  rows.forEach((r, i) => { if (r.total >= floor) last = i; });
  return Math.min(rows.length, Math.max(min, last + 3));
}

/** Which screen-height preset a resY value matches, or "custom" for a hand-typed height (pure, tested). */
export const resPresetFor = (resY) => [1080, 1440, 2160].includes(resY) ? String(resY) : "custom";

/** Fresh random seed for the spray pictures (each draw shows new sprays, owner 2026-11-06). */
export const newSeed = () => 1 + Math.floor(Math.random() * 2 ** 30);

/** The FPS menu's values: "" (off) and the steps, plus the link's own rate when it is not one of them (pure, tested). */
export function fpsOptions(fps, on) {
  const out = ["", ...FPS_STEPS];
  if (on && !FPS_STEPS.includes(fps)) out.push(fps);
  return out.map(String).sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a - b));
}

/** The ways-to-fire graph's rows (pure, tested): one per way in WAYS order, a cell per weapon (null when that weapon
 *  cannot fire that way); aimed ways only when at least one weapon can aim. traits = weapon-traits verdict() or null. */
export function waysRows(traits) {
  const anyAds = traits.some((t) => t && t.ads);
  return WAYS.filter((w) => anyAds || !w.startsWith("ads")).map((way) => ({
    way, cells: traits.map((t) => (t && t.ways.find((x) => x.way === way)) || null),
  }));
}

/** Index of the range point nearest `m` on an axis (pure, tested). */
export const nearestIndex = (xs, m) => xs.reduce((bi, x, i) => (Math.abs(x - m) < Math.abs(xs[bi] - m) ? i : bi), 0);

/**
 * The class ranking's default order (pure, tested): share of ranges where the weapon is the fastest, then the share
 * within 10 % of the fastest, then the kill time at the page range, then the name.
 */
export function rankClassRows(rows) {
  return [...rows].sort((a, b) => b.best - a.best || b.near - a.near || (a.kill ?? Infinity) - (b.kill ?? Infinity) || a.name.localeCompare(b.name));
}

/** A fresh example uses body hits. An existing link without hsr still means headshots. */
export function comparisonState(search, known) {
  const st = parseState(search, known);
  const q = new URLSearchParams(search);
  if (!q.toString()) st.hsr = 0;
  st.aim = q.get("aim") === "hip" ? "hip" : "ads";
  st.full = q.get("view") === "full" || (q.get("view") !== "quick" && hasDetailedSettings(st));
  return st;
}

export function classResult(race, id) {
  const mine = race.find(x => x.w.id === id);
  const leader = race.reduce((a,b) => b.ms < a.ms ? b : a);
  // Count cosmetic twins once. A coincidental tie at one range must
  // never change the size of the class.
  const distinct = new Map(race.map(x => [twinRaceKey(x), x]));
  const rank = Number.isFinite(mine.ms) ? 1 + [...distinct.values()].filter(x => x.ms < mine.ms).length : Infinity;
  return { ...mine, leader, rank, count: distinct.size, gap: Number.isFinite(mine.ms) ? mine.ms - leader.ms : Infinity };
}
const twinRaceKey = x => x.w.group ?? x.w.raw ?? x.w.id;

export function medianReach(values) {
  const xs = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/**
 * Pure helper: plain-language reasons why `mine` ranks where it does against `leader`
 * at { range, hp, hsr }, grounded in dense-advanced-infantry-guide.html mechanics.
 * Returns [{ key, text, anchor }].
 */
export function explainVsLeader(mine, leader, { range = 20, hp = 1000, hsr = 0 } = {}) {
  const out = [];
  if (!mine || !leader || !mine.p || !leader.p) return out;
  const isLeader = mine.id === leader.id || (mine.ms != null && leader.ms != null && Math.round(mine.ms) <= Math.round(leader.ms));
  const mP = mine.p, lP = leader.p;
  const mRpm = Math.round(effectiveRpm(mP)), lRpm = Math.round(effectiveRpm(lP));
  const mBody = hitDamage(mP, range).body * (mP.pellets || 1);
  const lBody = hitDamage(lP, range).body * (lP.pellets || 1);
  const mStk = minShots(mP, { range, hp, head: hsr >= 50 });
  const lStk = minShots(lP, { range, hp, head: hsr >= 50 });
  const mBodyStk = minShots(mP, { range, hp });
  const lBodyStk = minShots(lP, { range, hp });
  const mHeadStk = minShots(mP, { range, hp, head: true });
  const lHeadStk = minShots(lP, { range, hp, head: true });
  const shotWord = hsr >= 50 ? "headshots" : "shots";

  if (isLeader) {
    if (mStk != null && mStk > 0) {
      out.push({
        key: "btk",
        anchor: "damage",
        text: `${mStk} ${shotWord} to kill (${Math.round(mBody)} body dmg/shot at ${range} m, ${mRpm} RPM).`,
      });
    }
    if (mP.rangeMaxDmg > 0 && range <= mP.rangeMaxDmg) {
      out.push({ key: "tier", anchor: "damage", text: `Still inside full-damage range (drops off after ${mP.rangeMaxDmg} m).` });
    } else if (mP.rangeMinDmg > 0 && range < mP.rangeMinDmg) {
      out.push({ key: "tier", anchor: "damage", text: `In damage falloff (${mP.rangeMaxDmg}–${mP.rangeMinDmg} m); loses dmg until ${mP.rangeMinDmg} m.` });
    }
  } else {
    if (mStk != null && lStk != null && lStk !== mStk) {
      const fewer = Math.abs(mStk - lStk);
      out.push({
        key: "btk",
        anchor: "damage",
        text: lStk < mStk
          ? `${leader.name} needs ${fewer} fewer ${shotWord === "headshots" ? (fewer === 1 ? "headshot" : "headshots") : (fewer === 1 ? "shot" : "shots")} (${lStk} vs ${mStk}) at ${range} m (${Math.round(lBody)} vs ${Math.round(mBody)} body dmg).`
          : `Fewer ${shotWord} to kill than ${leader.name} (${mStk} vs ${lStk}), but loses on fire rate or cadence.`,
      });
    }
    if (Math.abs(lRpm - mRpm) >= 20) {
      out.push({
        key: "rpm",
        anchor: "damage",
        text: lRpm > mRpm
          ? `${leader.name} fires faster (+${lRpm - mRpm} RPM: ${lRpm} vs ${mRpm}).`
          : `Fires faster than ${leader.name} (+${mRpm - lRpm} RPM: ${mRpm} vs ${lRpm}), offset by damage per bullet.`,
      });
    }
    if (hsr > 0 && mHeadStk != null && lHeadStk != null && mHeadStk !== lHeadStk) {
      out.push({
        key: "hs",
        anchor: "aim",
        text: lHeadStk < mHeadStk
          ? `Headshot breakpoint: ${leader.name} kills in ${lHeadStk} headshots vs ${mHeadStk} (×${lP.hsMult} vs ×${mP.hsMult}).`
          : `Stronger headshot breakpoint than ${leader.name} (${mHeadStk} vs ${lHeadStk} headshots).`,
      });
    }
    if (mStk === lStk && mBodyStk === lBodyStk && Math.abs(lRpm - mRpm) < 20 && (lP.delayMs || 0) !== (mP.delayMs || 0)) {
      out.push({
        key: "windup",
        anchor: "timing",
        text: (mP.delayMs || 0) > (lP.delayMs || 0)
          ? `Includes ${mP.delayMs} ms wind-up before the first shot.`
          : `${leader.name} has ${lP.delayMs} ms wind-up before the first shot.`,
      });
    }
  }

  // Movement / hipfire & recoil context when available
  const mT = mine.traits, lT = leader.traits;
  if (mT && mT.strafeFree && (!lT || !lT.strafeFree)) {
    out.push({ key: "strafe", anchor: "movement", text: "Edge: strafe-free ADS (no moving cone penalty)." });
  } else if (!isLeader && lT && lT.strafeFree && mT && !mT.strafeFree) {
    out.push({ key: "strafe", anchor: "movement", text: `${leader.name} is strafe-free while aiming (yours widens cone while moving).` });
  }
  if (mT && Number.isFinite(mT.hipM) && mT.hipM >= range && mT.hipM <= 25) {
    out.push({ key: "hip", anchor: "grey", text: `Inside reliable hipfire reach (up to ~${Math.round(mT.hipM)} m).` });
  }
  if (mine.hMax != null && leader.hMax != null && Math.abs(mine.hMax - leader.hMax) >= 0.03) {
    out.push({
      key: "recoil",
      anchor: "recoil",
      text: mine.hMax < leader.hMax
        ? `Tighter horizontal rattle (${mine.hMax.toFixed(2)}° vs ${leader.hMax.toFixed(2)}°) — easier to control in longer bursts.`
        : `Wider horizontal rattle (${mine.hMax.toFixed(2)}° vs ${leader.hMax.toFixed(2)}°) — keep bursts shorter.`,
    });
  }
  if (mine.free != null && leader.free != null && mine.free < NO_BLOOM && leader.free < NO_BLOOM && Math.abs(mine.free - leader.free) >= 1) {
    out.push({
      key: "adad",
      anchor: "movement",
      text: mine.free > leader.free
        ? `More free still shots while strafing (${mine.free} vs ${leader.free} ADAD shots).`
        : `${leader.name} gets more free still shots while strafing (${leader.free} vs ${mine.free}).`,
    });
  }
  return out;
}

// ---------------------------------------------------------------- page --

if (typeof document !== "undefined" && document.getElementById("wcTtk")) boot();

async function boot() {
  // Portal nav + sticky settings bar heights, as CSS vars for the sticky offsets below them. On a phone the bar
  // stays in the page (not sticky), so it adds nothing there.
  const syncNavVars = () => {
    const root = document.documentElement;
    const nav = document.querySelector(".site-nav");
    const bar = document.querySelector(".wc-bar");
    const sticky = bar && getComputedStyle(bar).position === "sticky";
    root.style.setProperty("--nav-h", (nav ? Math.ceil(nav.getBoundingClientRect().height) : 0) + "px");
    root.style.setProperty("--wc-bar-h", (sticky ? Math.ceil(bar.getBoundingClientRect().height) : 0) + "px");
  };
  syncNavVars();
  const wrap = document.querySelector(".wc-wrap");
  const isLight = () => document.documentElement.getAttribute("data-theme") === "light";
  const color = (i) => paletteColor(i, isLight());
  let catalog, profiles, cadence = {};
  try {
    const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
    const [c, p, cd] = await Promise.all([
      get("assets/weapons/catalog.json"), get("assets/weapons/profiles.json"),
      get("assets/weapons/cadence.json"), ready,
    ]);
    catalog = c.items; profiles = p.profiles; cadence = (cd && cd.cadence) || {};
  } catch {
    const s = $("wcStatus");
    s.textContent = tr("wc.loadFail", "Weapon data could not be loaded.");
    s.classList.add("err");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "wc-btn";
    retry.textContent = tr("wc.retry", "Retry");
    retry.onclick = () => location.reload();
    s.append(" ", retry);
    return;
  }
  $("wcStatus").hidden = true;
  let recoil = null, recoilLoading = false, recoilFailed = false;
  const recoilOf = (id) => {
    const r = recoil && recoil.weapons[id];
    if (!r) return null;
    return {
      fm: recoil.fm2[r[0]] || null, states: recoil.groups[r[1]] || [], pool: r[2] || 0,
      adsFm: (r[3] && recoil.fm2[r[3]]) || null, adsStates: (r[4] && recoil.groups[r[4]]) || [],
      handling: (recoil.handling && recoil.handling[id]) || null,
    };
  };

  // all weapons with a real, usable profile (+ their firing rhythm: bursts, wind-up)
  const weapons = new Map();
  for (const [id, tuple] of Object.entries(profiles)) {
    const item = catalog[id];
    const p = withCadence(toProfile(tuple), cadence[id], item && item[0]);
    if (!item || !p) continue;
    weapons.set(Number(id), { id: Number(id), name: item[0], cat: item[1], fac: item[2], img: item[3], p, raw: `${item[2]}|${JSON.stringify(tuple)}|${JSON.stringify(cadence[id] || null)}` });
  }
  const label = (w) => `${w.name} · ${FACTION[w.fac] ?? ""} · ${w.cat}`;
  const byLabel = new Map([...weapons.values()].map((w) => [label(w).toLowerCase(), w]));
  const sorted = [...weapons.values()].sort((a, b) => a.name.localeCompare(b.name));
  const byCat = new Map();
  for (const w of sorted) (byCat.get(w.cat) || byCat.set(w.cat, []).get(w.cat)).push(w);
  const cats = [...byCat.keys()].sort();
  const bySlug = new Map(sorted.map((w) => [slugOf(w.name), w]));

  const st = comparisonState(location.search, (id) => weapons.has(id));
  if (location.hash === "#adad") st.full = true;
  // an old guide link (?n=<slug>) opens that one weapon
  if (!st.hasW && st.slug) {
    const w = bySlug.get(st.slug) || weapons.get(SLUG_ALIAS[st.slug]);
    if (w) { st.ids = [w.id]; st.hasW = true; }
  }
  if (!st.hasW) st.ids = DEFAULT_IDS.filter((id) => weapons.has(id));
  st.hasW = true; // Preserve an explicitly empty comparison after Clear all.
  // attachments: { itemId: { slot: name } } — the one loadout every number on the page uses
  const linkAtt = st.att;
  st.att = {};
  for (const [id, names] of Object.entries(linkAtt)) for (const n of names) { const sl = slotOf(n); if (sl) (st.att[id] ||= {})[sl] = n; }

  // ------------------------------------------------------------ controls --
  const catSel = $("wcCat"), hpSel = $("wcHp"), fpsSel = $("wcFps");
  const fillCats = () => {
    const opts = `<option value="">${esc(tr("wc.allCats", "All types"))}</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    for (const sel of [catSel, $("wcClassCat")]) { const v = sel.value; sel.innerHTML = opts; sel.value = v; }
    $("wcClassCat").value = classCat;
  };
  const fillHp = () => {
    const opts = [...new Set([...HP_PRESETS, st.hp])].sort((a, b) => a - b);
    hpSel.innerHTML = opts.map((v) => `<option value="${v}">${nf(v)}</option>`).join("");
    hpSel.value = String(st.hp);
  };
  const fillFps = () => {
    fpsSel.innerHTML = fpsOptions(st.fps, st.fpsOn).map((v) => `<option value="${v}">${v === "" ? esc(tr("wc.fpsOffShort", "off")) : nf(+v)}</option>`).join("");
    fpsSel.value = st.fpsOn ? String(st.fps) : "";
    fpsSel.title = st.fpsOn
      ? tr("wc.fpsReadout", "At {fps} FPS, a 600 rpm weapon loses {pct}% of its fire rate. Each weapon uses its own fire rate, so faster weapons lose more.", { fps: nf(st.fps), pct: nf(fpsFireRateDrop(st.fps, 600) * 100, 1) })
      : tr("wc.fpsTip", "At low frame rates the game fires slower. The drop follows the fitted curve: faster weapons lose more.");
  };
  const fillList = () => {
    const cat = catSel.value;
    $("wcList").innerHTML = sorted.filter((w) => !cat || w.cat === cat).map((w) => `<option value="${esc(label(w))}"></option>`).join("");
  };
  // the class ranking's type ("" = every type): a link's ?c=, else the first chosen weapon's type when it first opens
  let classCat = cats.includes(st.cls) ? st.cls : "", classPicked = !!classCat;
  fillCats(); fillHp(); fillFps(); fillList();
  $("wcAcc").value = st.acc; $("wcHsr").value = st.hsr; $("wcRange").value = st.range; $("wcFar").checked = st.far;

  const msg = (text, err = false) => { const m = $("wcMsg"); m.textContent = text || ""; m.classList.toggle("err", !!err); };
  const selected = () => st.ids.map((id) => weapons.get(id)).filter(Boolean);
  const search = $("wcSearch");
  function setView(full) {
    st.full = full;
    if (!full) $("wcTools").open = false;
    wrap.dataset.view = full ? "full" : "quick";
    $("wcQuick").setAttribute("aria-pressed", String(!full));
    $("wcFull").setAttribute("aria-pressed", String(full));
    syncNavVars();
    invalidate("all");
  }
  $("wcQuick").addEventListener("click", () => setView(false));
  $("wcFull").addEventListener("click", () => setView(true));
  $("wcClear").addEventListener("click", () => {
    st.ids = st.ids.length ? [] : DEFAULT_IDS.filter((id) => weapons.has(id));
    st.att = {};
    catSel.value = "";
    fillList();
    search.value = "";
    search.focus();
    msg("");
    invalidate("all");
  });

  function addId(id) {
    if (st.ids.includes(id)) { msg(tr("wc.duplicate", "Already in the comparison.")); return true; }
    if (st.ids.length >= MAX_WEAPONS) { msg(tr("wc.max", "Four weapons at most. Remove one to add another."), true); return false; }
    st.ids.push(id);
    simState.seed = newSeed();
    msg("");
    invalidate("all");
    return true;
  }
  function addByLabel() {
    const input = $("wcSearch");
    const raw = input.value.trim().toLowerCase();
    if (!raw) { input.focus(); return; }
    let w = byLabel.get(raw);
    if (!w) {                       // a bare name that is unique
      const matches = sorted.filter((x) => (!catSel.value || x.cat === catSel.value) && x.name.toLowerCase().includes(raw));
      const exact = matches.filter((x) => x.name.toLowerCase() === raw);
      const hits = exact.length ? exact : matches;
      if (hits.length > 1) { msg(tr("wc.refine", "Several matches. Type more or choose a suggestion."), true); return; }
      if (hits.length === 1) w = hits[0];
    }
    if (!w) { msg(tr("wc.notFound", "No weapon with that name."), true); return; }
    if (addId(w.id) || st.ids.includes(w.id)) input.value = "";
  }
  const removeId = (id) => { st.ids = st.ids.filter((x) => x !== id); delete st.att[id]; msg(""); invalidate("all"); };
  $("wcPicker").addEventListener("submit", (e) => { e.preventDefault(); addByLabel(); });
  search.addEventListener("input", () => {
    msg("");
    if (byLabel.has(search.value.trim().toLowerCase())) addByLabel();
  });
  catSel.addEventListener("change", () => { msg(""); fillList(); });
  $("wcHit").addEventListener("change", () => {
    if ($("wcHit").value === "custom") return;
    st.hsr = +$("wcHit").value;
    $("wcHsr").value = st.hsr;
    invalidate("acc");
  });
  const readControls = () => {
    st.acc = +$("wcAcc").value; st.hsr = +$("wcHsr").value; st.range = +$("wcRange").value; st.hp = +hpSel.value;
    paintLabels();
  };
  $("wcAcc").addEventListener("input", () => { readControls(); invalidate("acc"); });
  $("wcHsr").addEventListener("input", () => { readControls(); invalidate("acc"); });
  $("wcRange").addEventListener("input", () => { readControls(); invalidate("range"); });
  hpSel.addEventListener("change", () => { readControls(); invalidate("acc"); });
  $("wcFar").addEventListener("change", () => { st.far = $("wcFar").checked; invalidate("all"); });
  fpsSel.addEventListener("change", () => {
    st.fpsOn = fpsSel.value !== "";
    if (st.fpsOn) st.fps = +fpsSel.value;
    fillFps(); invalidate("all");
  });
  window.addEventListener("resize", () => { syncNavVars(); clearTimeout(boot.rt); boot.rt = setTimeout(() => invalidate("charts"), 120); });
  let pinHead = () => {};
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => { syncNavVars(); pinHead(); });
    for (const el of document.querySelectorAll(".site-nav, .wc-bar")) observer.observe(el);
  }
  // Weapon-name header pin (same pattern as the Rankings table): the thead sticks to its scroll box, so when the page
  // scrolls past the box top the offset is pushed down and the names stay below the nav + settings bar.
  {
    let queued = false, last = -1;
    const pin = () => {
      queued = false;
      const wrap = $("wcTable");
      const table = wrap && wrap.querySelector("table.wc-table");
      if (!wrap || !table) return;
      const r = wrap.getBoundingClientRect();
      const headH = table.tHead ? table.tHead.getBoundingClientRect().height : 0;
      const css = getComputedStyle(document.documentElement);
      const top = (parseFloat(css.getPropertyValue("--nav-h")) || 0) + (parseFloat(css.getPropertyValue("--wc-bar-h")) || 0);
      let off = 0;
      if (r.top < top && r.bottom > headH + top) off = Math.min(top - r.top, Math.max(0, wrap.clientHeight - headH));
      off = Math.round(off);
      if (off !== last) { last = off; table.style.setProperty("--rk-head-top", off + "px"); }
    };
    const q = () => { if (!queued) { queued = true; requestAnimationFrame(pin); } };
    window.addEventListener("scroll", q, { passive: true });
    window.addEventListener("resize", q, { passive: true });
    pinHead = () => { last = -1; q(); };
    q();
  }
  window.addEventListener("ps2-lang", () => { fillCats(); fillHp(); fillFps(); paintSeg(); invalidate("all"); });

  // slider fill: the track is coloured up to the thumb (--p)
  const paintRange = (el) => { const lo = +el.min || 0, hi = +el.max || 100; el.style.setProperty("--p", (((+el.value - lo) / (hi - lo || 1)) * 100).toFixed(1) + "%"); };
  function paintLabels() {
    $("wcAccV").textContent = nf(st.acc) + "%";
    $("wcHsrV").textContent = nf(st.hsr) + "%";
    $("wcRangeV").textContent = fmtM(st.range);
    $("wcFarV").textContent = fmtM(500);
    $("wcRange").setAttribute("aria-valuetext", fmtM(st.range));
    const custom = $("wcHit").options[2];
    custom.hidden = st.hsr === 0 || st.hsr === 100;
    if (!custom.hidden) custom.textContent = tr("wc.headShare", "{n}% head", { n: nf(st.hsr) });
    $("wcHit").value = custom.hidden ? String(st.hsr) : "custom";
    for (const id of ["wcAcc", "wcHsr", "wcRange", "wcSimComp", "wcSimCompX"]) paintRange($(id));
  }

  // ---------------------------------------------------------- scheduling --
  // Controls only mark what is stale; one draw per animation frame does the work.
  const dirty = new Set();
  let frame = 0;
  function invalidate(what) {
    dirty.add(what);
    if (!frame) frame = requestAnimationFrame(flush);
  }
  function flush() {
    frame = 0;
    const all = dirty.has("all"), acc = all || dirty.has("acc"), range = acc || dirty.has("range");
    const sim = range || dirty.has("sim"), charts = range || dirty.has("charts"), cls = range || dirty.has("class");
    const tool = sim || dirty.has("tools");
    dirty.clear();
    const needSpread = selected().some((w) => w.p.pellets > 1 || chosenAtt(w.id).length);
    const needRecoil = $("wcSheet").open || needSpread || st.full || $("wcClassBox").open || $("wcTools").open;
    if (needRecoil && !recoil) loadRecoil();
    $("wcDataStatus").hidden = !needRecoil || !!recoil;
    if (range || !calc) compute();
    if (range) { renderTable(); pinHead(); }
    if (st.full && charts && calc.ws.length && recoil) {
      chartH = CH; drawWays(); drawTtk(); drawCdf(); fitTtk();
    }
    if (cls && recoil) renderClass();
    if (cls) refreshSheet();
    if (tool && $("wcTools").open) paintTools();
    // Submit all visible jobs together. The worker discards superseded requests.
    if (recoil && (sim || charts || tool) && (st.full || $("wcTools").open)) {
      postJobs([...drawSim(), ...drawDeep()]);
    }
    if (tool && recoil) updateAdad();
    const hash = !st.full && location.hash === "#adad" ? "" : location.hash;
    try { history.replaceState(null, "", location.pathname + stateToSearch(st) + hash); } catch {}
  }

  // ------------------------------------------------------------- loadout --
  // attachments the weapon can mount, by slot: { barrel: [names], rail: [...], ammo: [...] } (recoil.json v2: atts / descs / att)
  const partsOf = (id) => ((recoil && recoil.att && recoil.att[id]) || []).map((i) => recoil.atts[i]).filter(Boolean);
  const attsOf = (id) => {
    const out = {};
    for (const [name] of partsOf(id)) { const slot = slotOf(name); if (slot && !(out[slot] ||= []).includes(name)) out[slot].push(name); }
    // a part Census lists under two names (Muzzle Brake beside Compensator) is shown once
    for (const sl of Object.keys(out)) out[sl] = out[sl].filter((n) => canon(n) === n || !out[sl].includes(canon(n)));
    return out;
  };
  // name -> Census description of THIS weapon's version of the attachment (it carries the weapon's own numbers)
  const descsOf = (id) => {
    const out = {};
    for (const [name, d] of partsOf(id)) if (!out[name] && d >= 0) out[name] = recoil.descs[d];
    return out;
  };
  const chosenAtt = (id) => attList(st.att[id]);
  const hipAim = () => simState.aim === "hip";
  const effectsOf = (w) => (recoil ? loadoutEffects(chosenAtt(w.id), descsOf(w.id), w.name, hipAim()) : []);
  const fpsP = (p) => (st.fpsOn ? withFpsLimit(p, st.fps) : p);
  // once recoil.json is in, attachments the weapon cannot mount (an old or edited link) are dropped
  function pruneAtt() {
    for (const id of Object.keys(st.att)) {
      const have = attsOf(+id);
      for (const [sl, n] of Object.entries(st.att[id])) if (n && !(have[sl] || []).includes(n)) delete st.att[id][sl];
    }
  }
  const SLOT_EN = { barrel: "Barrel", rail: "Rail", ammo: "Ammo" };

  // ------------------------------------------------------------- compute --
  let calc = null;
  const curveCache = new Map();
  // the pellet spread + cone for one weapon (standing, this aim): the exact maths of a pellet weapon reads it
  const coneFor = (id, A) => (recoil ? pelletConeOf(loadoutRec(recoilOf(id), A, hipAim()), hipAim(), A) : { spread: 0, cof: 0 });
  function compute() {
    // the loadout's profile (attachments), slowed by the FPS limit when it is on: time to kill, the table and the
    // class race all read this one profile; the simulator applies the same numbers itself
    const ws = selected().map((w) => ({ ...w, p: fpsP(loadoutProfile(w.p, effectsOf(w), w.cat)), base: fpsP(w.p) }));
    const maxR = viewMax(ws.map((w) => w.p), st.far);
    $("wcRange").max = maxR;
    if (st.range > maxR) st.range = maxR;
    $("wcRange").value = st.range;
    paintLabels();
    // Pellet spread and linked attachments require recoil.json. Never
    // briefly display an all-pellets-land result or an unapplied loadout.
    const pending = !recoil && (st.full || ws.some((w) => w.p.pellets > 1 || chosenAtt(w.id).length));
    if (pending) { calc = { ws, pending }; return; }
    const xs = st.full ? rangeAxis(maxR, rangeStep(maxR)) : [];
    const opt = { acc: st.acc / 100, hsr: st.hsr / 100, hp: st.hp };
    const okey = `${opt.acc}|${opt.hsr}|${opt.hp}|${maxR}|${st.fpsOn ? st.fps : 0}|${simState.aim}|${recoil ? 1 : 0}`;
    if (curveCache.size > 200) curveCache.clear();
    const cs = !st.full ? [] : ws.map((w) => {
      const k = w.id + "|" + chosenAtt(w.id).join("+") + "|" + okey;
      if (!curveCache.has(k)) curveCache.set(k, ttkCurve(w.p, xs, { ...opt, ...coneFor(w.id, effectsOf(w)) }));
      return curveCache.get(k);
    });
    const dists = ws.map((w) => ttkDistribution(w.p, { ...opt, range: st.range, ...coneFor(w.id, effectsOf(w)) }));
    const med = dists.map((d) => quantileMs(d, 0.5));
    const winners = winnerStrip(cs);
    calc = { maxR, ws, xs, curves: cs, dists, med, winners, shares: rangeShares(winners, ws.length) };
  }

  // the class race: every weapon of a type, stock, all body hits, 1,000 health, over the type's own ranges (0–100 m,
  // 0–200 m when the type still loses damage past 100 m). It does not follow the accuracy sliders (a full race at
  // 30 % accuracy is ~2,500 exact distributions, seconds of work); it follows the aim, the FPS limit and the cones.
  const raceCache = new Map();
  function raceOf(cat) {
    const key = `${cat}|${simState.aim}|${st.fpsOn ? st.fps : 0}|${recoil ? 1 : 0}`;
    let r = raceCache.get(key);
    if (r) return r;
    if (raceCache.size > 30) raceCache.clear();
    const ws = byCat.get(cat) || [];
    const max = ws.some((w) => w.p.rangeMinDmg > 100) ? 200 : 100;
    const xs = rangeAxis(max, rangeStep(max));
    const curves = ws.map((w) => ttkCurve(fpsP(w.p), xs, { ...RACE, ...coneFor(w.id, []) }));
    const stand = new Map(ws.map((w, i) => [w.id, classStanding(curves, i, NEAR)]));
    const top = Math.max(0, ...[...stand.values()].map((s) => s.best));
    r = { ws, xs, max, curves, stand, top };
    raceCache.set(key, r);
    return r;
  }
  // one chosen weapon in its class race: with its loadout when it has one (against the stock class)
  function classStand(w) {
    const r = raceOf(w.cat);
    const i = r.ws.findIndex((x) => x.id === w.id);
    if (i < 0) return null;
    if (!chosenAtt(w.id).length) return { ...r.stand.get(w.id), r };
    const mine = ttkCurve(w.p, r.xs, { ...RACE, ...coneFor(w.id, effectsOf(w)) });
    return { ...classStanding(r.curves.map((c, k) => (k === i ? mine : c)), i, NEAR), r };
  }
  // one weapon on the chart's range axis against its class race: 2 = fastest, 1 = within 10 %, 0 = neither (or out of
  // the class's ranges)
  function classStrip(w, xs) {
    const r = raceOf(w.cat);
    const i = r.ws.findIndex((x) => x.id === w.id);
    if (i < 0) return xs.map(() => 0);
    const mine = chosenAtt(w.id).length ? ttkCurve(w.p, r.xs, { ...RACE, ...coneFor(w.id, effectsOf(w)) }) : r.curves[i];
    return xs.map((m) => {
      if (m > r.max) return 0;
      const j = nearestIndex(r.xs, m), v = mine[j];
      // A modified weapon replaces its stock entry, as in classStand().
      let low = v ?? Infinity;
      for (let k = 0; k < r.curves.length; k++) {
        const other = r.curves[k][j];
        if (k !== i && other != null && other < low) low = other;
      }
      return v == null ? 0 : v <= low * 1.005 ? 2 : v <= low * (1 + NEAR) ? 1 : 0;
    });
  }
  const bandText = (r, s) => (!s || !s.band ? "–" : s.band.from === s.band.to ? fmtM(r.xs[s.band.from]) : `${nf(r.xs[s.band.from])}–${fmtM(r.xs[s.band.to])}`);

  // how to fire it: does moving cost accuracy, how far the shots still hit in the air (weapon-traits.mjs)
  function traitsOf(w) {
    const r = recoil && loadoutRec(recoilOf(w.id), effectsOf(w), false);
    if (!r) return null;
    const ads = r.adsStates || [];
    return verdict(r.states, ads, r.handling, { hip: pelletConeOf(r, true, effectsOf(w)).spread, ads: ads.length ? pelletConeOf(r, false, effectsOf(w)).spread : 0 });
  }
  // the same, stock (the class ranking), cached once recoil.json is in
  const stockCache = new Map();
  function stockTraits(w) {
    if (!recoil) return null;
    if (!stockCache.has(w.id)) {
      const r = recoilOf(w.id);
      const ads = (r && r.adsStates) || [];
      stockCache.set(w.id, r ? verdict(r.states, ads, r.handling, { hip: pelletConeOf(r, true, []).spread, ads: ads.length ? pelletConeOf(r, false, []).spread : 0 }) : null);
    }
    return stockCache.get(w.id);
  }
  // free still shots aiming (the ADAD count), stock
  const stateMin = (rows, id) => { const x = (rows || []).find((s) => s.player_state_id === id); return x && Number.isFinite(x.cof_min) ? x.cof_min : null; };
  function stockFree(w) {
    const r = recoilOf(w.id);
    if (!r || !r.adsFm) return null;
    return freeShots(stateMin(r.adsStates, 0), stateMin(r.adsStates, 2), r.adsFm.cof_recoil);
  }
  // cosmetic twins (same faction, profile, rhythm and cones) fold into one row of the class ranking
  const twinKey = (w) => { const t = stockTraits(w); return w.raw + "|" + (t ? t.ways.map((x) => x.cone).join(",") : ""); };

  // Evaluate all available slot combinations once per weapon. Combinations
  // with identical damage, timing and pellet geometry share a calculation.
  function builds(w) {
    const slots = attsOf(w.id), desc = descsOf(w.id), rec = recoilOf(w.id);
    let sets = [[]];
    for (const slot of SLOTS) {
      sets = sets.flatMap(a => [a, ...(slots[slot] || []).map(n => [...a, n])]);
    }
    const unique = new Map();
    for (const names of sets.sort((a,b) => a.length - b.length)) {
      const effects = loadoutEffects(names, desc, w.name, false);
      const p = loadoutProfile(w.p, effects, w.cat);
      const cone = p.pellets > 1 ? pelletConeOf(loadoutRec(rec, effects, false), false, effects) : {};
      const key = JSON.stringify([p, cone]);
      if (!unique.has(key)) unique.set(key, { names, p, cone });
    }
    return [...unique.values()];
  }

  // Ignore identifiers of otherwise identical fire modes. Keep the
  // actual recoil, stance rows and weapon-specific modifiers in the key.
  const variantGroups = new Map(), variantKeys = new Map();
  function sheetWeapon(w) {
    if (!variantKeys.has(w.id)) {
      const r = recoilOf(w.id), desc = descsOf(w.id);
      const mods = Object.values(attsOf(w.id)).flat().sort().map(name =>
        [name, attEffects(name, desc[name], w.name), attEffects(name, desc[name], w.name, true)]);
      const key = JSON.stringify([w.cat, w.raw, r?.fm, r?.adsFm, r?.states, r?.adsStates, mods],
        (k,v) => k === "psg" ? undefined : v);
      if (!variantGroups.has(key)) variantGroups.set(key, variantGroups.size);
      variantKeys.set(w.id, variantGroups.get(key));
    }
    return { ...w, group: variantKeys.get(w.id) };
  }

  let sheetVersion = 0, sheetKey = "", fieldWorker = null;
  const fieldCache = new Map();
  for (const id of ["wcSheetSim", "wcMoving"]) $(id).addEventListener("change", () => invalidate("class"));
  document.querySelectorAll(".wc-preset[data-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = Math.max(0, Math.min(+$("wcRange").max || 100, +btn.dataset.range));
      st.range = r;
      $("wcRange").value = r;
      paintLabels();
      invalidate("range");
    });
  });

  const hMaxOf = (w) => {
    const r = recoilOf(w.id);
    const fm = r && (r.adsFm || r.fm);
    return fm && Number.isFinite(fm.recoil_horizontal_max) ? +fm.recoil_horizontal_max : null;
  };
  const explainItem = (w, ms) => ({ id: w.id, name: w.name, p: fpsP(w.p), ms, traits: stockTraits(w), hMax: hMaxOf(w), free: stockFree(w) });
  const guideLink = (anchor) => `<a href="dense-advanced-infantry-guide.html#${esc(anchor)}">${esc(tr("wc.guideWhy", "Why? (Guide)"))}</a>`;

  function fieldCards(gun, races, hp) {
    const rows = races.map(race => classResult(race, gun.id))
      .sort((a,b) => a.rank - b.rank || a.gap - b.gap || a.range - b.range);
    const stock = tr("wc.stock", "Stock");
    const technique = r => [
      tr("wc.sim." + r.aim, r.aim === "hip" ? "Hip fire" : "Aiming down sights"),
      tr("wc.sim.st." + r.stance, STANCE_EN[r.stance]),
      styleLabel(r.burst, r.w.p.burstN),
    ].join(" · ");
    const cards = rows.map((r, i) => {
      const { ms, rank, gap, count, leader, names, without } = r;
      if (!Number.isFinite(ms)) return `<article><b>${fmtM(r.range)}</b><p>${esc(tr("wc.sim.nobest", "Cannot kill reliably at this range with this setup"))}</p></article>`;
      const gain = names.length && Number.isFinite(r.stock) ? `−${fmtMs(r.stock - ms)}` : "";
      const difference = rank === 1 ? tr("wc.classRow","Fastest in its class") :
        `+${fmtMs(gap)}${leader.ms > 0 ? " (+" + nf(100 * gap / leader.ms, 1) + "%)" : ""} · ${leader.w.name}`;
      const stats = tr("wc.fieldHit","Hit {hit}% · Headshots {head} of hits", {hit:pct(r.hit), head:r.head == null ? "–" : pct(r.head) + "%"});
      const baseline = Number.isFinite(r.stock) ? fmtMs(r.stock) : "–";
      const breakdown = names.map((name,k) => `<li>${esc(tr("wc.without","Without {part}",{part:name}))} · ${Number.isFinite(without[k]) ? fmtMs(without[k]) : "–"}</li>`).join("");
      const why = explainVsLeader(explainItem(gun, ms), explainItem(leader.w, leader.ms), { range: r.range, hp, hsr: st.hsr });
      const whyHtml = why.length ? `<ul class="wc-why-list">${why.map(x => `<li>${esc(x.text)} ${guideLink(x.anchor)}</li>`).join("")}</ul>` : "";
      return `<article${i === 0 ? ' class="wc-pick"' : ""}>
        <div class="wc-field-title"><strong>${fmtM(r.range)}</strong><b>#${rank}/${count} · ${fmtMs(ms)}</b></div>
        <small>${esc(difference)}</small>
        <p><b>${esc(names.join(" + ") || stock)}</b>${gain ? ` <em>${gain}</em>` : ""}</p>
        <p>${esc(technique(r))}</p>
        <small>${esc(stats)}</small>
        ${whyHtml}
        <details class="wc-extra"><summary>${esc(tr("wc.compare","Compare weapons"))}</summary>
          <div>${esc(stock)} · ${baseline}</div>
          ${breakdown ? `<ul>${breakdown}</ul>` : ""}
          <div>${esc(tr("wc.fieldKills","Kill rate"))} · ${pct(r.success)}%</div>
          ${rank === 1 ? "" : `<p>${esc(tr("wc.fieldLeader","Class leader"))}<br><b>${esc(leader.w.name)} · ${fmtMs(leader.ms)}</b><br>${esc(leader.names.join(" + ") || stock)}<br>${esc(technique(leader))}</p>`}
        </details></article>`;
    });
    return `<section><h3>${esc(gun.name)} · ${esc(gun.cat)} · ${nf(hp)} HP</h3><div class="wc-field-cards">${cards.join("")}</div></section>`;
  }

  async function runField(chosen, ranges, hp, plan, moving, version) {
    const status = $("wcSheetProgress"), box = $("wcSheetRows");
    const peers = [...new Set(chosen.flatMap(w => byCat.get(w.cat)))].filter(w => recoilOf(w.id)).map(sheetWeapon);
    const guns = [...new Map(peers.map(w => [w.group, w])).values()];
    const scores = new Map(), pending = [];
    const key = (group, range) => JSON.stringify([group, range, hp, plan, moving]);
    let completed = 0;
    const progress = () => { status.textContent = `${tr("wc.sim.busy","Simulating…")} ${completed} / ${guns.length}`; };
    for (const w of guns) {
      const cached = new Map();
      for (const range of ranges) {
        const row = fieldCache.get(key(w.group, range));
        if (row) cached.set(range, row);
      }
      scores.set(w.group, cached);
      const missing = ranges.filter(range => !cached.has(range));
      if (missing.length) pending.push({ w, ranges: missing, rec: recoilOf(w.id), desc: descsOf(w.id), slots: attsOf(w.id) });
      else completed++;
    }
    const finish = () => {
      status.textContent = "";
      box.innerHTML = chosen.map(gun => {
        if (!recoilOf(gun.id)) return esc(gun.name + " · " + tr("wc.sim.none","No recoil data for this weapon."));
        const sameClass = peers.filter(w => w.cat === gun.cat);
        return fieldCards(gun, ranges.map(range => sameClass.map(w => ({ w, ...scores.get(w.group).get(range) }))), hp);
      }).join("");
    };
    if (!pending.length) { finish(); return; }
    progress();
    const collect = ({ id, scores: results }) => {
      if (version !== sheetVersion) return;
      const group = variantKeys.get(id);
      if (scores.get(group).size === ranges.length) return;
      for (const row of results) {
        if (fieldCache.size >= 2000) fieldCache.delete(fieldCache.keys().next().value);
        fieldCache.set(key(group, row.range), row);
        scores.get(group).set(row.range, row);
      }
      if (++completed === guns.length) {
        fieldWorker?.terminate();
        fieldWorker = null;
        finish();
      } else if (completed % 5 === 0) progress();
    };
    const head = plan === "head";
    const fallback = async () => {
      if (version !== sheetVersion) return;
      fieldWorker?.terminate();
      fieldWorker = null;
      try {
        const { fieldScores } = await import("./weapon-field.mjs?v=20261219-field1");
        for (const gun of pending) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (version !== sheetVersion) return;
          if (scores.get(gun.w.group).size !== ranges.length) collect({ id: gun.w.id, scores: fieldScores(gun, gun.ranges, hp, head, moving) });
        }
      } catch {
        if (version !== sheetVersion) return;
        status.textContent = tr("wc.loadFail","Weapon data could not be loaded.");
        const retry = document.createElement("button");
        retry.className = "wc-btn";
        retry.textContent = tr("wc.retry","Retry");
        retry.onclick = () => { sheetKey = ""; invalidate("class"); };
        status.append(" ",retry);
      }
    };
    try {
      fieldWorker = new Worker(new URL("weapon-field.mjs?v=20261219-field1", import.meta.url), { type: "module" });
      fieldWorker.onmessage = e => collect(e.data);
      fieldWorker.onerror = fallback;
      fieldWorker.postMessage({ guns: pending, hp, head, moving });
    } catch { await fallback(); }
  }

  $("wcSheet").addEventListener("toggle", () => invalidate("class"));
  async function refreshSheet() {
    const box = $("wcSheetRows");
    const useSim = $("wcSheetSim").checked, moving = $("wcMoving").checked;
    const plan = st.hsr >= 50 ? "head" : "chest";
    document.querySelectorAll(".wc-preset[data-range]").forEach((b) => b.classList.toggle("wc-on", +b.dataset.range === st.range));
    $("wcIdealNote").hidden = useSim;
    for (const id of ["wcFieldNote","wcModel","wcMovingLabel"]) $(id).hidden = !useSim;
    const fpsVal = st.fpsOn ? st.fps : 0;
    const key = $("wcSheet").open && recoil ? JSON.stringify([st.ids, st.hp, st.range, st.acc, st.hsr, st.aim, fpsVal, currentLang(), useSim, moving]) : "";
    if (key === sheetKey) return;
    sheetKey = key;
    const version = ++sheetVersion;
    fieldWorker?.terminate();
    fieldWorker = null;
    $("wcSheetProgress").replaceChildren();
    box.replaceChildren();
    if (!key) return;
    const hp = st.hp, acc = st.acc / 100, hsr = st.hsr / 100, range = st.range, chosen = selected();
    if (!chosen.length) { box.textContent = tr("wc.empty", "Add a weapon above."); return; }
    if (useSim) {
      const ranges = [...new Set([10, 30, 60, range])];
      // Coalesce range-slider events before creating a new worker.
      await new Promise(resolve => setTimeout(resolve, 100));
      if (version === sheetVersion) await runField(chosen, ranges, hp, plan, moving, version);
      return;
    }

    // Live exact ranking at the user's current range, HP, accuracy, headshot rate, aim and FPS.
    const quickRanges = [10, 30, 60];
    const evalRanges = [...new Set([range, ...quickRanges])];
    const raceCacheLocal = new Map();
    const scoreAt = (w, r) => {
      const p = fpsP(loadoutProfile(w.p, effectsOf(w), w.cat));
      const cone = p.pellets > 1 ? coneFor(w.id, chosenAtt(w.id).length ? effectsOf(w) : []) : {};
      const t = quantileMs(ttkDistribution(p, { range: r, hp, acc, hsr, ...cone }));
      return t != null ? Math.round(t * 1000) / 1000 : Infinity;
    };
    const raceAt = (cat, r) => {
      const rk = `${cat}|${r}`;
      if (!raceCacheLocal.has(rk)) {
        const peers = (byCat.get(cat) || []).map((w) => ({ w: sheetWeapon(w), ms: scoreAt(w, r) }));
        raceCacheLocal.set(rk, peers);
      }
      return raceCacheLocal.get(rk);
    };
    const modeNote = [
      fmtM(range),
      tr("wc.acc", "Accuracy") + " " + nf(st.acc) + "%",
      st.hsr === 0 ? tr("wc.deep.body", "Body") : st.hsr === 100 ? tr("wc.deep.head", "Head") : tr("wc.headShare", "{n}% head", { n: nf(st.hsr) }),
      nf(hp) + " HP",
      hipAim() ? tr("wc.sim.hip", "Hip fire") : tr("wc.sim.ads", "Aiming down sights"),
    ];
    if (st.fpsOn) modeNote.push(nf(st.fps) + " FPS");

    const html = chosen.map((gun) => {
      const res = classResult(raceAt(gun.cat, range), gun.id);
      const { rank, count, ms, gap, leader } = res;
      const isLead = rank === 1 && Number.isFinite(ms);
      const why = Number.isFinite(ms)
        ? explainVsLeader(explainItem(gun, ms), explainItem(leader.w, leader.ms), { range, hp, hsr: st.hsr })
        : [];
      const whyList = why.length
        ? `<ul class="wc-why-list">${why.map((x) => `<li>${esc(x.text)} ${guideLink(x.anchor)}</li>`).join("")}</ul>`
        : "";
      const delta = isLead
        ? tr("wc.classRow", "Fastest in its class")
        : Number.isFinite(ms)
          ? `+${nf(gap, 1)} ms${leader.ms > 0 ? " (+" + nf(gap * 100 / leader.ms, 1) + "%)" : ""} · ${leader.w.name} (${fmtMs(leader.ms)})`
          : tr("wc.noMedian", "No median within 400 shots");
      const compareUrl = !isLead && leader.w.id !== gun.id && Number.isFinite(leader.ms)
        ? stateToSearch({ ids: [gun.id, leader.w.id], hp, range, acc: st.acc, hsr: st.hsr, far: range > 100, aim: st.aim, fps: st.fps, fpsOn: st.fpsOn, full: st.full })
        : null;
      const strips = evalRanges.filter((r) => r !== range).map((r) => {
        const sr = classResult(raceAt(gun.cat, r), gun.id);
        return `<span>${fmtM(r)}: <b>${Number.isFinite(sr.ms) ? `#${sr.rank}/${sr.count}` : "–"}</b></span>`;
      }).join("");
      return `<article class="wc-why-card${isLead ? " wc-lead" : ""}">
        <div class="wc-why-head">
          <h3>${esc(gun.name)} <small class="wc-wmeta">· ${esc(gun.cat)}</small></h3>
          <div class="wc-why-rank"><strong>${Number.isFinite(ms) ? `#${rank} / ${count}` : "–"}</strong> · ${esc(fmtMs(ms))}</div>
        </div>
        <div class="wc-why-sub">${esc(delta)} · ${esc(modeNote.join(" · "))}</div>
        ${whyList}
        <div class="wc-why-actions">
          ${compareUrl ? `<a class="wc-btn" href="${esc(compareUrl)}">${esc(tr("wc.compareLeader", "Compare with {name}", { name: leader.w.name }))}</a>` : ""}
          <a href="dense-advanced-infantry-guide.html#damage">${esc(tr("wc.guideDamage", "Damage tiers"))}</a>
          <a href="dense-advanced-infantry-guide.html#recoil">${esc(tr("wc.guideRecoil", "Recoil guide"))}</a>
          <a href="dense-advanced-infantry-guide.html#grey">${esc(tr("wc.guideGrey", "Hip vs ADS"))}</a>
        </div>
        <div class="wc-why-ranges">${strips}</div>
      </article>`;
    }).join("");
    box.innerHTML = html;
  }

  // ------------------------------------------------------------ the table --
  const deg = (v) => tr("wc.deg", "{v}°", { v: nf(v, 2) });
  const fmtUnit = (unit, v, vmax) => {
    if (v == null) return "–";
    switch (unit) {
      case "ms": return fmtMs(v);
      case "s": return tr("wc.s", "{s} s", { s: nf(v / 1000, 2) });
      case "m": return fmtM(v);
      case "x": return "×" + nf(v, 2);
      case "deg": return deg(v);
      case "cone": return tr("wc.cofV", "{min} / {max}", { min: nf(v, 2), max: vmax == null ? "–" : nf(vmax, 2) });
      case "mps": return tr("wc.mps", "{v} m/s", { v: nf(v) });
      case "degps": return tr("wc.degps", "{v}°/s", { v: nf(v, 1) });
      case "free": return v >= NO_BLOOM ? tr("wc.noBloom", "no bloom") : nf(v);
      default: return nf(v);
    }
  };
  // best of the whole class (category) per range / hp, stock weapons: cached
  const classCache = new Map();
  function classBestFor(cat) {
    const key = `${cat}|${st.range}|${st.hp}|${recoil ? 1 : 0}|${st.fpsOn ? st.fps : 0}|${simState.aim}`;
    if (!classCache.has(key)) {
      if (classCache.size > 100) classCache.clear();
      // the class best is judged on the same slowed profiles as the chosen weapons
      classCache.set(key, classBests((byCat.get(cat) || []).map((w) => statValues({ p: fpsP(w.p), rec: recoilOf(w.id), range: st.range, hp: st.hp, aim: simState.aim, att: [] }))));
    }
    return classCache.get(key);
  }
  let openGroups;
  try { const j = JSON.parse(localStorage.getItem(OPEN_KEY) || "null"); openGroups = new Set(Array.isArray(j) ? j : []); } catch { openGroups = new Set(); }
  function toggleGroup(g) {
    if (openGroups.has(g)) openGroups.delete(g); else openGroups.add(g);
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...openGroups])); } catch {}
    invalidate("range");
  }
  let onlyDiff = true;
  try { onlyDiff = localStorage.getItem(DIFF_KEY) !== "0"; } catch {}

  const ICON = { kill: "⏱", sim: "🎯", wins: "🏁", cls: "🏆", move: "🏃", hip: "🔫", air: "🦘" };
  function renderTable() {
    // Keep keyboard focus through selection, attachment and disclosure redraws.
    const active = document.activeElement;
    const box = $("wcTable");
    const index = [...box.querySelectorAll("[data-rm]")].indexOf(active);
    const target = active.id === "wcDiff" ? "#wcDiff" : active.dataset.g ? `button[data-g="${active.dataset.g}"]` :
      active.dataset.slot ? `select[data-w="${active.dataset.w}"][data-slot="${active.dataset.slot}"]` : null;
    paintTable();
    if (index >= 0) {
      const buttons = box.querySelectorAll("[data-rm]");
      (buttons[Math.min(index, buttons.length - 1)] || search).focus();
    } else if (target) box.querySelector(target)?.focus({ preventScroll: true });
  }

  function quickRows(ws, med, dists) {
    const fastest = Math.min(...med.filter(Number.isFinite));
    const leaders = ws.filter((w, i) => med[i] != null && Math.round(med[i]) === Math.round(fastest));
    const where = { m: nf(st.range) };
    const headline = ws.length < 2 ? tr("wc.v.kill", "Kill at {m} m", where)
      : leaders.length > 1 ? tr("wc.tied", "Tied at {m} m", where) : tr("wc.fastest", "Fastest at {m} m", where);
    const info = [tr("wc.acc", "Accuracy") + " " + nf(st.acc) + "%", tr("wc.noRecoil", "No recoil")];
    if (ws.some((w) => w.p.pellets > 1)) info.push(tr("wc.spread", "Pellet spread included"));
    if (st.fpsOn) info.push(nf(st.fps) + " FPS");
    if (hipAim()) info.push(tr("wc.sim.hip", "Hip fire"));
    const summary = $("wcSummary");
    const who = leaders.length ? leaders.map((w) => w.name).join(" / ") + " · " + fmtMs(fastest) : tr("wc.noMedian", "No median within 400 shots");
    summary.innerHTML = `<div>${leaders.length ? esc(headline) + " · " : ""}<strong>${esc(who)}</strong></div><small>${esc(info.join(" · "))}</small>`;
    summary.hidden = false;
    const rows = [
      [tr("wc.deep.ttk", "Time to kill"), (w, i) => fmtMs(med[i])],
      [tr("wc.shots", "Shots fired"), (w, i) => med[i] == null ? "–" : nf(dists[i].ms.indexOf(med[i]) + 1)],
      [tr("wc.k.rpm", "Rounds per minute"), (w) => nf(effectiveRpm(w.p))],
      [tr("wc.k.mag", "Magazine"), (w) => nf(w.p.mag)],
      [tr("wc.k.reload", "Short reload"), (w) => fmtUnit("s", w.p.reloadMs)],
    ];
    return "<tbody>" + rows.map(([label, format], j) => {
      const cells = ws.map((w, i) => `<td${j === 0 && leaders.includes(w) && leaders.length < ws.length ? ' class="good"' : ""}>${esc(format(w, i))}</td>`);
      return `<tr><th scope="row" class="wc-lab">${esc(label)}</th>${cells.join("")}</tr>`;
    }).join("") + "</tbody>";
  }

  function paintTable() {
    const { ws, med } = calc;
    const box = $("wcTable");
    document.title = [...ws.map((w) => w.name), tr("wc.title", "⚖️ Weapons")].join(" · ");
    $("wcSummary").hidden = true;
    $("wcClear").textContent = ws.length ? tr("wc.clear", "Clear all") : tr("wc.example", "Load example");
    $("wcSearch").disabled = st.ids.length >= MAX_WEAPONS;
    $("wcPicker").querySelector("button[type=submit]").disabled = $("wcSearch").disabled;
    $("wcCat").disabled = $("wcSearch").disabled;
    if ($("wcSearch").disabled) msg(tr("wc.max", "Four weapons at most. Remove one to add another."));
    document.querySelector(".wc-grid2").hidden = !ws.length || !!calc.pending;
    if (calc.pending) { box.innerHTML = ""; return; }
    if (!ws.length) { box.innerHTML = `<p class="wc-dim wc-empty">${esc(tr("wc.empty", "Add a weapon above, or pick one in the ranking below."))}</p>`; return; }
    const n = ws.length;

    let h = `<table class="ranks-table wc-table${st.full ? "" : " wc-simple"}" aria-label="${esc(tr("wc.h.stats", "Weapon stats"))}" style="--n:${n}"><colgroup><col class="wc-lab-col" />${ws.map(() => "<col />").join("")}</colgroup><thead><tr><th class="wc-lab" scope="col">${esc(tr("wc.deep.weapon", "Weapon"))} · ${n} / ${MAX_WEAPONS}</th>`;
    h += ws.map((w, i) => {
      const mode = tr("wc.mode." + w.p.mode, MODE_EN[w.p.mode] || w.p.mode) + (w.p.pellets > 1 ? " · " + tr("wc.pellets", "{n} pellets", { n: nf(w.p.pellets) }) : "");
      const tip = tr("wc.remove", "Click to remove {name}", { name: w.name });
      return `<th scope="col" class="wc-wh" style="--c:${color(i)}"><div class="wc-whead"><img src="assets/weapons/${esc(w.img)}.webp" alt="" width="48" height="24" loading="lazy" onerror="this.style.visibility='hidden'" />`
        + `<span class="wc-wname" title="${esc(w.name)}">${esc(w.name)}</span><span class="wc-wmeta" title="${esc(`${FACTION[w.fac] ?? ""} · ${w.cat} · ${mode}`)}">${esc(FACTION[w.fac] ?? "")}<span class="wc-kind"> · ${esc(w.cat)} · ${esc(mode)}</span></span>`
        + (!st.full && chosenAtt(w.id).length ? `<span class="wc-wmeta">${esc(chosenAtt(w.id).join(", "))}</span>` : "") + "</div>"
        + `<button type="button" class="wc-rm" data-rm="${w.id}" title="${esc(tip)}" aria-label="${esc(tip)}">✕</button></th>`;
    }).join("") + "</tr></thead>";

    if (!st.full) {
      box.innerHTML = h + quickRows(ws, med, calc.dists) + "</table>";
      return;
    }
    const vals = ws.map((w) => statValues({ p: w.p, rec: loadoutRec(recoilOf(w.id), effectsOf(w), hipAim()), range: st.range, hp: st.hp, aim: simState.aim, att: effectsOf(w) }));
    const stock = ws.map((w) => (chosenAtt(w.id).length ? statValues({ p: w.base, rec: recoilOf(w.id), range: st.range, hp: st.hp, aim: simState.aim, att: [] }) : null));
    const chosenBest = {};
    for (const m of METRICS) chosenBest[m.key] = bestOf(vals.map((v) => v[m.key]), m.dir);
    const cbs = ws.map((w) => classBestFor(w.cat));
    const td = (cls, inner, tip, extra = "") => `<td class="${cls}"${tip ? ` title="${esc(tip)}"` : ""}${extra}>${inner}</td>`;
    const row = (lab, cells, cls = "", tip = "") => `<tr class="${cls}"><th scope="row" class="wc-lab"${tip ? ` title="${esc(tip)}"` : ""}>${lab}</th>${cells}</tr>`;
    const val = (b, small = "") => `<b>${esc(b)}</b>${small ? `<small>${esc(small)}</small>` : ""}`;
    // the verdict: how fast it kills here (exact, then with recoil), how much of the range it wins (against the
    // chosen weapons, then against its whole class), and how it wants to be fired (moving, hip-fire, jumping)
    h += `<tbody class="wc-top">`;
    const best = bestOf(med, -1);   // null with one weapon, or when all are equal: no colour then
    h += row(`${ICON.kill} ${esc(tr("wc.v.kill", "Kill at {m} m", { m: nf(st.range) }))}`, ws.map((w, i) => {
      const slower = slowerPct(med[i], best);
      const cmp = med[i] == null || best == null || !slower ? "" : "+" + nf(slower, slower < 10 ? 1 : 0) + "%";
      return td(rank(med[i], -1, best, null), val(fmtMs(med[i]), cmp), cmp ? tr("wc.slower", "{pct}% slower", { pct: nf(slower, slower < 10 ? 1 : 0) }) : "");
    }).join(""), "wc-v", tr("wc.medExact", "Median kill at {m} m, no recoil", { m: nf(st.range) }));
    h += row(`${ICON.sim} ${esc(tr("wc.v.sim", "With recoil"))}`, ws.map((w, i) => `<td class="wc-link" tabindex="0" role="button" data-sim="${i}" data-tool="sim"><b>…</b></td>`).join(""), "wc-v", tr("wc.simTip", "The recoil simulator's best firing style, with cone, bloom and recoil. Click to open it."));
    if (n > 1) {
      const sh = calc.shares, shBest = Math.max(...sh);
      h += row(`${ICON.wins} ${esc(tr("wc.rangeWin", "Fastest at 0–{max} m", { max: nf(calc.maxR) }))}`, ws.map((w, i) => td(sh[i] === shBest && shBest > 0 ? "good" : "",
        val(pct(sh[i]) + "%"), tr("wc.rangeShare", "{pct}% of ranges", { pct: pct(sh[i]) }))).join(""), "wc-v");
    }
    const cs = ws.map(classStand);
    const csBest = bestOf(cs.map((s) => (s ? s.best : null)), 1);
    h += row(`${ICON.cls} ${esc(tr("wc.classRow", "Fastest in its class"))}`, ws.map((w, i) => {
      const s = cs[i];
      if (!s) return td("", "–");
      const cls = s.best > 0 && s.best >= s.r.top - 1e-9 ? "gold" : csBest != null && s.best === csBest ? "good" : "";
      const band = bandText(s.r, s);
      return td(cls, val(pct(s.best) + "%", band !== "–" ? band : ""),
        tr("wc.rangeClass", "{pct}% against every {cat}, all body hits", { pct: pct(s.best), cat: w.cat }) + " · " + tr("wg.col.band", "Best range") + ": " + band);
    }).join(""), "wc-v", tr("wc.classTip", "Share of the type's ranges where this weapon kills fastest of every weapon of its type: stock, all body hits, 1,000 health."));
    const tv = ws.map(traitsOf);
    if (tv.some(Boolean)) {
      const mx = tv.map((t) => (t && t.ads ? t.moveX : null)), hip = tv.map((t) => (t ? t.hipM : null)), air = tv.map((t) => (t ? t.airM : null));
      const bMove = bestOf(mx, -1), bHip = bestOf(hip, 1), bAir = bestOf(air, 1);
      h += row(`${ICON.move} ${esc(tr("wc.moveRow", "Moving while aiming"))}`, ws.map((w, i) => {
        const t = tv[i];
        if (!t || !t.ads) return td("", "–");
        const cost = t.strafeFree ? tr("wc.moveFree", "free") : tr("wc.moveCost", "+{pct}% cone", { pct: nf(Math.round((t.moveX - 1) * 100)) });
        return td(t.strafeFree || (bMove != null && t.moveX === bMove) ? "good" : "", val(cost));
      }).join(""), "wc-v", tr("wc.moveTip2", "How much wider the aimed cone gets when you move. Free: aim and keep strafing."));
      h += row(`${ICON.hip} ${esc(tr("wg.col.hip", "Hip moving"))}`, ws.map((w, i) => td(bHip != null && hip[i] === bHip ? "good" : "", val(fmtReach(hip[i])))).join(""), "wc-v",
        tr("wc.hipTip", "Hip-fire on the move: every first shot still hits the body up to here."));
      h += row(`${ICON.air} ${esc(tr("wg.r.air", "Jumping"))}`, ws.map((w, i) => td(bAir != null && air[i] === bAir ? "good" : "", val(fmtReach(air[i])))).join(""), "wc-v",
        tr("wc.airTip", "In the air every shot hits the body only up to here: jump to dodge, land to shoot."));
    }
    h += "</tbody>";

    // the detailed groups: one chip each; an open group's rows follow under the chips
    const shown = (g) => METRICS.filter((m) => m.group === g && vals.some((v) => v[m.key] != null) && !(onlyDiff && rowAllSame(vals, m.key)));
    const groups = [];
    if (recoil && ws.some((w) => Object.keys(attsOf(w.id)).length)) groups.push({ g: "att", label: tr("wc.g.att", "Attachments") + (ws.some((w) => chosenAtt(w.id).length) ? ` (${nf(ws.reduce((m, w) => m + chosenAtt(w.id).length, 0))})` : "") });
    for (const g of GROUPS) if (shown(g).length) groups.push({ g, label: tr("wc.g." + g, GROUP_EN[g]) });
    const anyAtt = ws.some((w) => chosenAtt(w.id).length);
    const key = `<span class="wc-key"><span><span class="good">■</span> ${esc(tr("wc.goodTip", "Best of the chosen weapons"))}</span><span><span class="gold">■</span> ${esc(tr("wc.goldKey", "Best of the whole class"))}</span>`
      + (anyAtt ? `<span><span class="wc-mod">123</span> ${esc(tr("wc.modKey", "changed by attachments"))}</span>` : "") + `</span>`;
    h += `<tbody class="wc-chipbody"><tr class="wc-chiprow"><th colspan="${n + 1}"><div class="wc-chips">`
      + groups.map(({ g, label: l }) => `<button type="button" class="wc-chip" data-g="${g}" aria-expanded="${openGroups.has(g)}">${esc(l)}</button>`).join("")
      + `<label class="wc-check"><input type="checkbox" id="wcDiff"${onlyDiff ? " checked" : ""} /> ${esc(tr("wc.onlyDiff", "Hide rows that are the same for all"))}</label>${key}</div></th></tr></tbody>`;
    const head = (g, l) => `<tr class="wc-grp"><th colspan="${n + 1}"><button type="button" data-g="${g}" aria-expanded="true">${esc(l)}</button></th></tr>`;
    for (const { g, label: l } of groups) {
      if (!openGroups.has(g)) continue;
      h += `<tbody data-g="${g}">` + head(g, l);
      if (g === "att") {
        for (const sl of SLOTS) {
          if (!ws.some((w) => attsOf(w.id)[sl])) continue;
          h += row(esc(tr("wc.sim.slot." + sl, SLOT_EN[sl])), ws.map((w) => {
            const have = attsOf(w.id)[sl];
            if (!have) return td("", "–");
            const mine = (st.att[w.id] || {})[sl] || "";
            return td("", `<select data-w="${w.id}" data-slot="${sl}" aria-label="${esc(w.name + " · " + tr("wc.sim.slot." + sl, SLOT_EN[sl]))}"><option value="">${esc(tr("wc.sim.noAtt", "none"))}</option>${have.map((nm) => {
              const fx = attEffects(nm, descsOf(w.id)[nm], w.name, hipAim());
              const note = fx ? (Object.keys(fx).length ? "" : " · " + tr("wc.sim.noCombat", "no effect on killing")) : " · " + tr("wc.sim.noEffect", "not modelled");
              return `<option value="${esc(nm)}" ${mine === nm ? "selected" : ""}>${esc(nm + note)}</option>`;
            }).join("")}</select>`);
          }).join(""));
        }
      } else {
        for (const m of shown(g)) {
          h += row(esc(tr("wc.k." + m.key, m.en)), ws.map((w, i) => {
            const v = vals[i];
            let cls = rank(v[m.key], m.dir, chosenBest[m.key], cbs[i][m.key]);
            let tip = cls === "gold" ? tr("wc.goldTip", "Best of all {cat}", { cat: w.cat }) : cls === "good" ? tr("wc.goodTip", "Best of the chosen weapons") : "";
            if (m.key === "windup" && w.p.delayHand) tip = tr("wc.windupHand", "Not in Census: typed in by hand");
            const s0 = stock[i];
            if (s0 && (s0[m.key] !== v[m.key] || s0[m.key + ":max"] !== v[m.key + ":max"])) {
              cls += " wc-mod";
              tip = tr("wc.modTip", "Changed by the attachments. Without them: {v}", { v: fmtUnit(m.unit, s0[m.key], s0[m.key + ":max"]) }) + (tip ? " · " + tip : "");
            }
            // the free-shot counts open the ADAD calculator on that weapon
            const adad = m.group === "strafe" ? ` tabindex="0" role="button" data-tool="adad" data-w="${w.id}"` : "";
            if (adad) { cls += " wc-link"; tip = (tip ? tip + " · " : "") + tr("wc.adadTip", "Click for the ADAD calculator"); }
            return td(cls, esc(fmtUnit(m.unit, v[m.key], v[m.key + ":max"])) + (m.key === "windup" && w.p.delayHand ? " ✍️" : ""), tip, adad);
          }).join(""));
        }
      }
      h += "</tbody>";
    }
    box.innerHTML = h + "</table>";
  }
  // the table's own controls: ✕, attachment menus, group chips, the "same rows" box, the cells that open a tool
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("#wcTable [data-tool], #wcClass th[data-sort]")) {
      e.preventDefault();
      e.target.click();
    }
    const group = e.target.closest('.wc-seg[role="radiogroup"], .wc-seg[role="tablist"]');
    if (!group || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const buttons = [...group.querySelectorAll("button")];
    const delta = e.key === "ArrowLeft" ? -1 : 1;
    const i = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (buttons.indexOf(e.target) + delta + buttons.length) % buttons.length;
    buttons[i].click();
    group.querySelectorAll("button")[i].focus();
  });
  $("wcTable").addEventListener("click", (e) => {
    const rm = e.target.closest("button[data-rm]");
    if (rm) { removeId(+rm.dataset.rm); return; }
    const g = e.target.closest("button[data-g]");
    if (g) { toggleGroup(g.dataset.g); return; }
    const cell = e.target.closest("td[data-tool]");
    if (cell) openTool(cell.dataset.tool, cell.dataset.w ? +cell.dataset.w : null);
  });
  $("wcTable").addEventListener("change", (e) => {
    if (e.target.id === "wcDiff") {
      onlyDiff = e.target.checked;
      try { localStorage.setItem(DIFF_KEY, onlyDiff ? "1" : "0"); } catch {}
      invalidate("range");
      return;
    }
    const sel = e.target.closest("select[data-w]");
    if (!sel) return;
    const id = Number(sel.dataset.w);
    st.att[id] = { ...(st.att[id] || {}), [sel.dataset.slot]: sel.value };
    invalidate("range");
  });

  // -------------------------------------------------------------- charts --
  const svgOpen = (W, H, aria) => `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(aria)}" xmlns="http://www.w3.org/2000/svg">`;
  const plotBg = (L, T, W, H) => `<rect class="plot" x="${L}" y="${T}" width="${Math.max(0, W).toFixed(1)}" height="${Math.max(0, H).toFixed(1)}"/>`;
  const legend = (extra = "") => `<div class="wc-legend">${calc.ws.map((w, i) => `<span><span class="sw" style="background:${color(i)}"></span>${esc(w.name)}</span>`).join("")}${extra}</div>`;
  const chartWidth = (el) => Math.max(280, Math.floor(el.clientWidth || el.parentElement.clientWidth || 600));
  const CH = 220;   // both time-to-kill views start at this height; fitTtk() stretches them to the ways graph beside
  let chartH = CH;
  // side by side, the time-to-kill graph takes the height of the ways-to-fire graph, so both panels end on one line
  function fitTtk() {
    const grid = $("wcWays").closest(".wc-grid2");
    const content = (p) => [...p.children].reduce((m, el) => m + (el.hidden ? 0 : el.offsetHeight), 0);
    const two = getComputedStyle(grid).gridTemplateColumns.split(" ").length > 1;
    const want = two ? Math.max(CH, Math.min(380, chartH + content($("wcWays").closest(".wc-panel")) - content($("wcTtk").closest(".wc-panel")))) : CH;
    if (Math.abs(want - chartH) < 4) return;
    chartH = want;
    drawTtk(); drawCdf();
  }
  let ttkTab = "range";
  const paintTtkTab = () => {
    $("wcTabRange").setAttribute("aria-selected", String(ttkTab === "range"));
    $("wcTabTime").setAttribute("aria-selected", String(ttkTab === "time"));
    $("wcTtk").hidden = ttkTab !== "range";
    $("wcCdf").hidden = ttkTab !== "time";
  };
  for (const [id, k] of [["wcTabRange", "range"], ["wcTabTime", "time"]]) $(id).addEventListener("click", () => { ttkTab = k; paintTtkTab(); $("wcReadout").innerHTML = ""; invalidate("charts"); });

  function drawTtk() {
    const el = $("wcTtk");
    const { ws, xs, curves, winners, maxR } = calc;
    if (!ws.length) { el.innerHTML = ""; $("wcReadout").innerHTML = ""; return; }
    if (ttkTab !== "range") return;
    const W = chartWidth(el), H = chartH, L = 50, R = 14, T = 8, STRIP = 10, B = 26 + STRIP + 14;
    const vals = curves.flat().filter((v) => v != null);
    const yMax = Math.max(100, ...vals) * 1.08;
    const yt = niceTicks(yMax, 4), yTop = yt[yt.length - 1];
    const X = (r) => L + (r / maxR) * (W - L - R);
    const Y = (v) => T + (1 - v / yTop) * (H - T - B);
    let s = svgOpen(W, H, tr("wc.ariaTtk", "Graph: time to kill by range for the chosen weapons")) + plotBg(L, T, W - L - R, H - T - B);
    for (const v of yt) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${nf(v)}</text>`;
    for (const r of niceTicks(maxR, 5)) s += `<line class="grid" x1="${X(r)}" x2="${X(r)}" y1="${T}" y2="${H - B}"/><text class="ax" x="${X(r)}" y="${H - B + 13}" text-anchor="middle">${nf(r)}</text>`;
    s += `<text class="ax" x="${W - R}" y="${H - 2}" text-anchor="end">${esc(tr("wc.xRange", "Range (m)"))}</text>`;
    s += `<text class="ax" transform="translate(11 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${esc(tr("wc.yMs", "Time to kill (ms)"))}</text>`;
    curves.forEach((c, i) => {
      let d = "", pen = false;
      c.forEach((v, k) => {
        if (v == null) { pen = false; return; }
        d += `${pen ? "L" : "M"}${X(xs[k]).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true;
      });
      s += `<path d="${d}" fill="none" stroke="${color(i)}" stroke-width="2" stroke-linejoin="round"/>`;
    });
    // the strip under the plot: who kills fastest at each range; with one weapon, where it is the fastest of its whole
    // class (gold) or within 10 % of it (green): the class race, stock class, all body hits
    const cw = (W - L - R) / (xs.length - 1);
    const one = ws.length === 1 ? classStrip(ws[0], xs) : null;
    xs.forEach((r, k) => {
      const x = Math.max(L, X(r) - cw / 2), x2 = Math.min(W - R, X(r) + cw / 2);
      const fill = one ? (one[k] === 2 ? "var(--wc-gold)" : one[k] === 1 ? "var(--wc-good)" : "var(--border)") : winners[k] < 0 ? "var(--border)" : color(winners[k]);
      s += `<rect x="${x.toFixed(1)}" y="${H - B + 18}" width="${(x2 - x).toFixed(1)}" height="${STRIP - 3}" fill="${fill}"/>`;
    });
    s += `<text class="ax" x="${L}" y="${H - 2}" text-anchor="start">${esc(one ? tr("wc.classRow", "Fastest in its class") : tr("wc.winner", "Fastest at each range"))}</text>`;
    s += `<line class="mark" x1="${X(st.range)}" x2="${X(st.range)}" y1="${T}" y2="${H - B}"/><text class="ax mark-t" x="${Math.min(W - R, X(st.range) + 5)}" y="${T + 12}" ${X(st.range) > W - 70 ? 'text-anchor="end" dx="-10"' : ""}>${esc(fmtM(st.range))}</text>`;
    s += `<line class="cursor" id="wcCur" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/></svg>`;
    el.innerHTML = s + legend(ws.length > 1 ? `<span><span class="sw" style="background:var(--border)"></span>${esc(tr("wc.tie", "tie / no kill"))}</span>`
      : `<span><span class="sw" style="background:var(--wc-gold)"></span>${esc(tr("wc.goldTip", "Best of all {cat}", { cat: ws[0].cat }))}</span><span><span class="sw" style="background:var(--wc-good)"></span>${esc(tr("wg.col.near", "Within 10 %"))}</span>`);
    const svg = el.querySelector("svg"), cur = el.querySelector("#wcCur"), out = $("wcReadout");
    const idx = (clientX) => {
      const box = svg.getBoundingClientRect();
      const x = (clientX - box.left) * (W / box.width);
      return Math.min(xs.length - 1, Math.max(0, Math.round(((x - L) / (W - L - R)) * (xs.length - 1))));
    };
    const show = (k) => {
      const r = xs[k];
      cur.setAttribute("x1", X(r)); cur.setAttribute("x2", X(r)); cur.setAttribute("visibility", "visible");
      out.innerHTML = `<b>${esc(tr("wc.readoutAt", "At {m} m", { m: nf(r) }))}</b>` + ws.map((w, i) => `<span><span class="sw" style="background:${color(i)}"></span>${esc(w.name)}: ${esc(fmtMs(curves[i][k]))}</span>`).join("");
    };
    svg.addEventListener("pointermove", (e) => show(idx(e.clientX)));
    svg.addEventListener("pointerdown", (e) => {          // a click or tap sets the range for everything else
      const k = idx(e.clientX);
      show(k);
      st.range = Math.round(xs[k]);
      $("wcRange").value = st.range; paintLabels();
      invalidate("range");
    });
    svg.addEventListener("pointerleave", () => { cur.setAttribute("visibility", "hidden"); out.innerHTML = ""; });
  }

  function drawCdf() {
    const el = $("wcCdf");
    const { ws, dists, med } = calc;
    if (!ws.length) { el.innerHTML = ""; return; }
    if (ttkTab !== "time") return;
    const W = chartWidth(el), H = chartH, L = 50, R = 14, T = 8, B = 28;
    const reach = dists.map((d) => quantileMs(d, 0.99) ?? quantileMs(d, 0.5) ?? 0);
    const xMax = Math.max(200, ...reach) * 1.05;
    const xt = niceTicks(xMax, 6), xTop = xt[xt.length - 1];
    const X = (v) => L + (v / xTop) * (W - L - R);
    const Y = (p) => T + (1 - p) * (H - T - B);
    let s = svgOpen(W, H, tr("wc.ariaCdf", "Graph: chance of having killed by a given time")) + plotBg(L, T, W - L - R, H - T - B);
    for (const p of [0, 0.25, 0.5, 0.75, 1]) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(p)}" y2="${Y(p)}"/><text class="ax" x="${L - 6}" y="${Y(p) + 4}" text-anchor="end">${nf(p * 100)}%</text>`;
    for (const v of xt) s += `<line class="grid" x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${H - B}"/><text class="ax" x="${X(v)}" y="${H - B + 13}" text-anchor="middle">${nf(v)}</text>`;
    s += `<text class="ax" x="${(L + W - R) / 2}" y="${H - 2}" text-anchor="middle">${esc(tr("wc.xMs", "Time (ms)"))}</text>`;
    s += `<text class="ax" transform="translate(11 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${esc(tr("wc.yChance", "Chance killed"))}</text>`;
    dists.forEach((d, i) => {
      let path = `M${X(0)} ${Y(0)}`, prev = 0;
      d.ms.forEach((t, k) => {
        if (t > xTop) return;
        path += `L${X(t).toFixed(1)} ${Y(prev).toFixed(1)}L${X(t).toFixed(1)} ${Y(d.cdf[k]).toFixed(1)}`;
        prev = d.cdf[k];
      });
      path += `L${X(xTop).toFixed(1)} ${Y(prev).toFixed(1)}`;
      s += `<path d="${path}" fill="none" stroke="${color(i)}" stroke-width="2"/>`;
      if (med[i] != null && med[i] <= xTop) s += `<circle cx="${X(med[i]).toFixed(1)}" cy="${Y(0.5)}" r="4" fill="${color(i)}"><title>${esc(ws[i].name)}: ${esc(fmtMs(med[i]))}</title></circle>`;
    });
    el.innerHTML = s + "</svg>" + legend();
    $("wcReadout").textContent = tr("wc.cdfNote2", "At {m} m. Further left is better; the dot marks the median.", { m: nf(st.range) });
  }

  // ways to fire: how far every first shot still lands on the body, per way and weapon (square-root scale, so the
  // 11 m of a jump and the 115 m of an aimed strafe both read)
  function drawWays() {
    const el = $("wcWays");
    if (!calc || !calc.ws.length) { el.innerHTML = ""; return; }
    if (!recoil) { el.innerHTML = `<p class="wc-dim">${esc(tr("wc.sim.wait", "Loading recoil data…"))}</p>`; return; }
    const rows = waysRows(calc.ws.map(traitsOf));
    const all = rows.flatMap((r) => r.cells.filter(Boolean).map((c) => c.reach)).filter(Number.isFinite);
    const cap = Math.min(150, Math.max(10, ...all));
    const f = (m) => (Number.isFinite(m) ? Math.sqrt(Math.min(cap, m)) / Math.sqrt(cap) : 1);
    el.innerHTML = `<ol class="wc-ways">` + rows.map((r) => `<li class="wc-way${/Air$/.test(r.way) ? " wc-air" : ""}"><span class="wc-wl">${esc(tr("wg.way." + r.way, WAY_EN[r.way]))}</span><span class="wc-wbars">`
      + r.cells.map((c, i) => (c
        ? `<span class="wc-wbar" style="--c:${color(i)}" title="${esc(`${calc.ws[i].name}: ${fmtReach(c.reach)} · ${deg(c.cone)}`)}"><span class="wc-wtrack"><i style="width:${(f(c.reach) * 100).toFixed(1)}%"></i></span><b>${esc(fmtReach(c.reach))}</b></span>`
        : `<span class="wc-wbar"><span class="wc-wtrack"></span><b>–</b></span>`)).join("")
      + `</span></li>`).join("") + `</ol>`;
  }

  // --------------------------------------------------------- class ranking --
  let classSort = null;   // { key, dir } once a header is clicked; null = the default order (fastest first)
  const CLASS_COLS = [
    ["rank", "#", 1], ["name", "wg.col.weapon", 1], ["kill", "wc.v.kill", 1], ["best", "wg.col.best", -1], ["near", "wg.col.near", -1],
    ["band", "wg.col.band", 1], ["move", "wg.col.move", 1], ["free", "wc.col.free", -1], ["hip", "wg.col.hip", -1],
  ];
  const COL_EN = { "wg.col.weapon": "Weapon", "wc.v.kill": "Kill at {m} m", "wg.col.best": "Fastest", "wg.col.near": "Within 10 %", "wg.col.band": "Best range", "wg.col.move": "Moving cost", "wc.col.free": "Free shots", "wg.col.hip": "Hip moving" };
  function renderClass() {
    const box = $("wcClassBox");
    if (!box.open) return;
    if (!classPicked && selected().length) { classCat = selected()[0].cat; classPicked = true; }
    $("wcClassCat").value = classCat;
    const table = $("wcClass");
    table.classList.toggle("wc-types", !classCat); // All types: the name is the first column, no # before it
    if (!classCat) { typesTable(table); return; }
    const r = raceOf(classCat);
    const killAt = st.range;
    const k = r.xs.indexOf(killAt);
    $("wcClassNote").textContent = tr("wc.class.note", "Stock, all body hits, 1,000 health. Click a name to compare it.");
    // one row per set of identical twins, named by a chosen one or the shortest name
    const sets = new Map();
    for (const w of r.ws) { const key = twinKey(w); (sets.get(key) || sets.set(key, []).get(key)).push(w); }
    const chosen = new Set(st.ids);
    let rows = [...sets.values()].map((g) => {
      const w = g.find((x) => chosen.has(x.id)) || [...g].sort((a, b) => a.name.length - b.name.length)[0];
      const i = r.ws.indexOf(w), s = r.stand.get(w.id), t = stockTraits(w);
      return { w, g, name: w.name, s, best: s.best, near: s.near, band: s.band ? r.xs[s.band.from] : null, kill: k >= 0 ? r.curves[i][k] :
          ttkCurve(fpsP(w.p), [killAt], { ...RACE, ...coneFor(w.id, []) })[0],
        move: t && t.ads ? t.moveX : null, strafeFree: !!(t && t.strafeFree), free: stockFree(w), hip: t ? t.hipM : null };
    });
    rows = rankClassRows(rows);
    rows.forEach((x, i) => { x.rank = i + 1; });
    if (classSort) {
      const { key, dir } = classSort;
      const v = (x) => (key === "free" && x.free >= NO_BLOOM ? Infinity : x[key]);
      rows.sort((a, b) => {
        const va = v(a), vb = v(b);
        if (va == null && vb == null) return a.rank - b.rank;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * dir || a.rank - b.rank;
      });
    }
    const killBest = Math.min(...rows.map((x) => x.kill).filter((v) => v != null));
    const focusedSort = document.activeElement.dataset.sort;
    const head = CLASS_COLS.map(([key, k]) => {
      const text = key === "rank" ? "#" : tr(k, COL_EN[k], { m: nf(killAt) });
      const sort = classSort && classSort.key === key ? ` aria-sort="${classSort.dir > 0 ? "ascending" : "descending"}"` : "";
      return `<th scope="col" tabindex="0" data-sort="${key}"${sort}>${esc(text)}</th>`;
    }).join("");
    table.innerHTML = `<thead><tr>${head}</tr></thead><tbody>` + rows.map((x) => {
      const others = x.g.filter((y) => y !== x.w).map((y) => y.name);
      const more = others.length ? ` <span class="wc-more" title="${esc(tr("wg.sameAs", "Same numbers: {names}", { names: others.join(", ") }))}">+${nf(others.length)}</span>` : "";
      const move = x.move == null ? "–" : x.strafeFree ? tr("wg.free", "free") : "+" + nf(Math.round((x.move - 1) * 100)) + "%";
      const free = x.free == null ? "–" : x.free >= NO_BLOOM ? tr("wc.noBloom", "no bloom") : nf(x.free);
      const cur = x.g.some((y) => chosen.has(y.id));
      return `<tr${cur ? ' class="wc-cur"' : ""}><td>${x.rank}</td><td class="wc-cn"><a href="?w=${x.w.id}" data-add="${x.w.id}">${esc(x.w.name)}</a>${more} <span class="wc-wmeta">${esc(FACTION[x.w.fac] ?? "")}</span></td>`
        + `<td class="${x.kill != null && x.kill === killBest ? "gold" : ""}">${esc(fmtMs(x.kill))}</td><td class="${x.best > 0 && x.best >= r.top - 1e-9 ? "gold" : ""}">${pct(x.best)}%</td><td>${pct(x.near)}%</td>`
        + `<td>${esc(bandText(r, x.s))}</td><td>${esc(move)}</td><td>${esc(free)}</td><td>${esc(fmtReach(x.hip))}</td></tr>`;
    }).join("") + `</tbody>`;
    if (focusedSort) table.querySelector(`th[data-sort="${focusedSort}"]`)?.focus({ preventScroll: true });
  }
  // every type: how it wants to be fired (the old guide's front table); a row opens that type
  function typesTable(table) {
    $("wcClassNote").textContent = tr("wc.class.typesNote", "Medians of every weapon of the type. Click a type to rank its weapons.");
    const med = medianReach;
    const th = (k, en) => `<th scope="col">${esc(tr(k, en))}</th>`;
    table.innerHTML = `<thead><tr>${th("wg.col.type", "Type")}${th("wg.col.n", "Weapons")}${th("wg.col.free", "Strafe-free aim")}${th("wg.col.adsMove", "Aim moving")}${th("wg.col.hip", "Hip moving")}${th("wg.col.air", "Jumping")}</tr></thead><tbody>`
      + cats.map((c) => {
        const ws = byCat.get(c), t = ws.map(stockTraits), a = t.filter((x) => x && x.ads);
        return `<tr><td class="wc-cn"><a href="?c=${encodeURIComponent(c)}" data-cat="${esc(c)}">${esc(c)}</a></td><td>${nf(ws.length)}</td>`
          + `<td>${a.length ? pct(a.filter((x) => x.strafeFree).length / a.length) + "%" : "–"}</td><td>${esc(fmtReach(med(a.map((x) => x.adsMoveM))))}</td>`
          + `<td>${esc(fmtReach(med(t.map((x) => x && x.hipM))))}</td><td>${esc(fmtReach(med(t.map((x) => x && x.airM))))}</td></tr>`;
      }).join("") + `</tbody>`;
  }
  $("wcClassBox").addEventListener("toggle", () => invalidate("class"));
  $("wcClassCat").addEventListener("change", () => { classCat = $("wcClassCat").value; classPicked = true; classSort = null; invalidate("class"); });
  $("wcClass").addEventListener("click", (e) => {
    const a = e.target.closest("a[data-add], a[data-cat]");
    if (a) {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;   // a new tab gets the weapon (or type) on its own
      e.preventDefault();
      if (a.dataset.cat) { classCat = a.dataset.cat; classSort = null; invalidate("class"); return; }
      const id = +a.dataset.add;
      if (st.ids.includes(id) || addId(id)) document.querySelector(".wc-statbox").scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    const th = e.target.closest("th[data-sort]");
    if (!th) return;
    const key = th.dataset.sort, col = CLASS_COLS.find((c) => c[0] === key);
    classSort = classSort && classSort.key === key ? { key, dir: -classSort.dir } : { key, dir: col ? col[2] : 1 };
    invalidate("class");
  });

  // ------------------------------------------------------------ firing tools --
  // one fold, three tabs: the recoil simulator (every chosen weapon), the ADAD calculator and the burst tables (one
  // weapon, picked in the fold's own menu)
  const tools = { tab: "sim", w: null };
  const TABS = [["wcTabSim", "sim", "wcSimBox"], ["wcTabAdad", "adad", "wcAdad"], ["wcTabDeep", "deep", "wcDeepBox"]];
  const toolsOpen = (tab) => $("wcTools").open && tools.tab === tab;
  function paintTools() {
    for (const [btn, k, box] of TABS) { $(btn).setAttribute("aria-selected", String(tools.tab === k)); $(box).hidden = tools.tab !== k; }
    const ws = selected();
    if (!ws.some((w) => w.id === tools.w)) tools.w = ws.length ? ws[0].id : null;
    const sel = $("wcToolW");
    sel.hidden = tools.tab === "sim" || ws.length < 2;
    const opts = ws.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join("");
    if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
    if (tools.w != null) sel.value = String(tools.w);
    $("wcToolNote").textContent = tools.tab === "sim"
      ? tr("wc.sim.note5", "{m} m · {hp} health · your accuracy and headshot rate · each style tried 300 times", { m: nf(st.range), hp: nf(st.hp) })
      : tools.tab === "adad" ? tr("wc.adad.note", "Your aim and stance from the bar, the weapon's attachments, today's Census numbers") : "";
  }
  function openTool(tab, id) {
    tools.tab = tab;
    if (id != null) tools.w = id;
    $("wcTools").open = true;
    invalidate("tools");
    requestAnimationFrame(() => $("wcTools").scrollIntoView({ block: "start", behavior: "smooth" }));
  }
  for (const [btn, k] of TABS) $(btn).addEventListener("click", () => { tools.tab = k; invalidate("tools"); });
  $("wcToolW").addEventListener("change", () => { tools.w = +$("wcToolW").value; invalidate("tools"); });
  $("wcTools").addEventListener("toggle", () => {
    if ($("wcTools").open && !st.full) setView(true);
    invalidate("tools");
  });
  if (location.hash === "#adad") { tools.tab = "adad"; $("wcTools").open = true; }
  // an old guide link to a type (?c=) opens the class ranking on it and scrolls there, as the guide showed it first
  if (classCat) { $("wcClassBox").open = true; setTimeout(() => $("wcClassBox").scrollIntoView({ block: "start" }), 300); }
  else if (location.hash === "#adad") setTimeout(() => $("wcTools").scrollIntoView({ block: "start" }), 300);

  // the ADAD calculator: its own module, loaded the first time its tab is shown; it reads the page's weapon, aim,
  // stance, range and attachments, and a click on its cost graph sets the page range
  let adadMod = null, adadLoad = null;
  function updateAdad() {
    if (!toolsOpen("adad")) return;
    if (!adadMod) {
      adadLoad ||= import("./weapon-adad.mjs?v=20261219-field1").then((m) => { adadMod = m; invalidate("tools"); })
        .catch(() => { $("wcToolNote").textContent = tr("wc.loadFail", "Weapon data could not be loaded."); });
      return;
    }
    const w = weapons.get(tools.w);
    adadMod.renderAdad({
      weapon: w ? { id: w.id, name: w.name, fac: FACTION[w.fac] ?? "", cat: w.cat } : null, recoil,
      stance: hipAim() ? "hip" : "ads", posture: simState.stance.startsWith("crouch") ? "crouch" : "stand",
      atts: w ? chosenAtt(w.id) : [], range: st.range,
      setRange: (m) => { st.range = Math.max(0, Math.min(+$("wcRange").max || 100, Math.round(m))); $("wcRange").value = st.range; paintLabels(); invalidate("range"); },
    });
  }

  // ------------------------------------------------------ recoil simulator --
  // One aim rule (owner 2026-11-08): each shot is aimed at the head with the headshot rate, else at the chest; it
  // lands on that point with the accuracy, else it misses clearly; cone, bloom and recoil come on top.
  const simState = { aim: st.aim, stance: "crouchStill", comp: 100, compX: 100, seed: newSeed() };
  const settingsKey = () => [simState.aim, simState.stance, simState.comp, simState.compX, st.acc, st.hsr, st.range, st.hp, st.fpsOn ? st.fps : 0].join("|");
  const simOpts = () => ({ stance: simState.stance, aim: simState.aim, comp: simState.comp / 100, compX: simState.compX / 100, acc: st.acc / 100, hsr: st.hsr / 100 });
  const paramsOf = (w, att) => {
    const x = recoilOf(w.id);
    if (!x || !x.fm) return null;
    // the simulator takes the raw Census profile and applies the attachments and the FPS limit itself (simParams
    // scales the shot gaps from the raw fire_refire_ms, which the adjusted profile cannot reach), so each is counted once
    const raw = (weapons.get(w.id) || w).p;
    return simParams(raw, x.fm, x.states, { ...simOpts(), fpsDrop: st.fpsOn ? fpsFireRateDrop(st.fps, raw.rpm) : 0, attachments: att, attDesc: descsOf(w.id), adsFm: x.adsFm, adsStates: x.adsStates, cat: w.cat, weaponName: w.name });
  };
  const styleLabel = (shots, n) => {
    const s = styleParts(shots, n);
    if (s.pulls != null) return s.pulls === 1 ? tr("wc.sim.pull1", "1 burst · {s} shots", { s: nf(s.shots) }) : tr("wc.sim.pulls", "{n} bursts · {s} shots", { n: nf(s.pulls), s: nf(s.shots) });
    return s.shots === 1 ? tr("wc.sim.tap", "single shots") : tr("wc.sim.burstN", "{n}-shot bursts", { n: nf(s.shots) });
  };

  // results: weapon key -> compareBursts result; class key -> best median of the class (gold)
  const simCache = new Map(), classSim = new Map(), deepCache = new Map();   // burst tables: "burst|<key>" and "ranges|<key>"
  const lastShown = new Map();     // weapon id -> last result drawn (kept on screen, dimmed, while a new one is computed)
  let gen = 0, worker = null, posted = new Set();
  let workerFailed = false;
  function startWorker() {
    if (worker || workerFailed) return;
    try {
      worker = new Worker(new URL("weapon-sim-worker.mjs?v=20261219-field1", import.meta.url), { type: "module" });
      worker.onmessage = (e) => {
        const { key, kind, result } = e.data || {};
        (kind === "class" ? classSim : kind === "burst" || kind === "ranges" ? deepCache : simCache).set(key, result);
        if (simCache.size > 300) simCache.clear();
        invalidate("sim");
      };
      worker.onerror = () => { workerFailed = true; worker = null; posted.clear(); invalidate("sim"); };
    } catch { workerFailed = true; worker = null; }
  }
  // send the jobs one draw needs, all in one message, and only when something new is needed (the worker keeps the
  // latest message's jobs and drops older ones, so the full list goes every time)
  function postJobs(jobs) {
    if (!jobs.length || jobs.every((j) => posted.has(j.key))) return;
    startWorker();
    posted = new Set(jobs.map((j) => j.key));
    gen++;
    if (worker) { worker.postMessage({ gen, jobs }); return; }
    // no worker: run on the main thread in small slices (same results, the page just stays a little busier)
    const my = gen;
    const queue = jobs.slice();
    const step = () => {
      if (my !== gen || !queue.length) return;
      const j = queue.shift();
      if (j.kind === "weapon") simCache.set(j.key, compareBursts(j.P, { distance: j.distance, hp: j.hp, runs: j.runs, seed: 1 }));
      else if (j.kind === "burst") deepCache.set(j.key, burstAnalysis(j.P, { distance: j.distance, hp: j.hp, runs: j.runs, seed: 1 }));
      else if (j.kind === "ranges") deepCache.set(j.key, j.ranges.map((r) => { const b = compareBursts(j.P, { distance: r, hp: j.hp, runs: j.runs, seed: 1 }).best; return { range: r, best: b ? { median: b.median, burst: b.burst } : null }; }));
      else { let b = null; for (const P of j.Ps) { const r = compareBursts(P, { distance: j.distance, hp: j.hp, runs: j.runs, seed: 1 }).best; if (r && (b == null || r.median < b)) b = r.median; } classSim.set(j.key, b); }
      invalidate("sim");
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
  }

  // the shared key for every spray picture (drawn once, above the cards)
  function paintSimLegend() {
    const c = "var(--text)", U = 12;
    const dot = (zone) => `<svg viewBox="0 0 ${U} ${U}" width="${U}" height="${U}" aria-hidden="true">${shotDot({ x: 0, y: 0, zone }, U / 2, U / 2, 1, c, 1, true)}</svg>`;
    const cross = `<svg viewBox="0 0 ${U} ${U}" width="${U}" height="${U}" aria-hidden="true"><path class="wc-aimx" d="M1 6H11M6 1V11"/></svg>`;
    $("wcSimLegend").innerHTML = [
      [dot("head"), tr("wc.deep.head", "Head")], [dot("body"), tr("wc.deep.body", "Body")], [dot("leg"), tr("wc.deep.leg", "Leg")],
      [dot(null), tr("wc.sim.miss", "miss")], [cross, tr("wc.sim.aimPt", "aim point")],
    ].map(([i, t]) => `<span>${i} ${esc(t)}</span>`).join("") + `<span class="wc-dim">${esc(tr("wc.sim.ghostKey", "faint dots: {n} more sprays", { n: nf(GHOST_SPRAYS) }))}</span>`;
  }

  // the simulator always runs for the table's "with recoil" row; its cards are drawn only while its tab is open
  function drawSim() {
    const el = $("wcSim");
    if (!calc || !calc.ws.length || (!st.full && !toolsOpen("sim"))) { el.innerHTML = ""; return []; }
    if (!recoil) { el.innerHTML = `<p class="wc-dim">${esc(tr("wc.sim.wait", "Loading recoil data…"))}</p>`; return []; }
    const sk = settingsKey(), jobs = [];
    const res = calc.ws.map((w) => {
      const att = chosenAtt(w.id), key = `${w.id}|${att.join("+")}|${sk}`;
      if (simCache.has(key)) { const r = simCache.get(key); lastShown.set(w.id, r); return { r, busy: false }; }
      const P = paramsOf(w, att);
      if (!P) return { r: null, busy: false, none: true };
      jobs.push({ key, kind: "weapon", P, distance: st.range, hp: st.hp, runs: SIM_RUNS });
      return { r: lastShown.get(w.id) || null, busy: true };
    });
    const classKey = (cat) => `${cat}|${sk}`;
    for (const cat of new Set(calc.ws.map((w) => w.cat))) {
      if (classSim.has(classKey(cat))) continue;
      const Ps = (byCat.get(cat) || []).map((w) => paramsOf(w, [])).filter(Boolean);
      jobs.push({ key: classKey(cat), kind: "class", Ps, distance: st.range, hp: st.hp, runs: SIM_RUNS });
    }

    const meds = res.map((x) => (x.r && x.r.best ? x.r.best.median : null));
    const bestMed = bestOf(meds, -1);
    const cls = (v, w) => { const cb = classSim.get(classKey(w.cat)); return v != null && cb != null && v <= cb * (1 + 1e-9) ? "gold" : v != null && v === bestMed ? "good" : ""; };
    // the table's "with recoil" row
    for (const cell of document.querySelectorAll("#wcTable td[data-sim]")) {
      const i = +cell.dataset.sim, x = res[i], w = calc.ws[i];
      if (!x || !w) continue;
      const b = x.r && x.r.best;
      cell.className = `wc-link ${b ? cls(b.median, w) : ""}${x.busy ? " wc-busy" : ""}`;
      cell.innerHTML = x.none ? "–" : b ? `<b>${esc(fmtMs(b.median))}</b><small>${esc(styleLabel(b.burst, w.p.burstN))}</small>`
        : x.r ? `<b>${esc(tr("wc.never", "no kill"))}</b>` : "<b>…</b>";
    }
    if (!toolsOpen("sim")) return jobs;
    paintSeg(); paintSimLegend();

    // one scale for every spray picture, so the patterns can be compared by eye
    const sprays = calc.ws.map((w, i) => { const P = !res[i].none && paramsOf(w, chosenAtt(w.id)); return P ? sprayData(w, P) : null; });
    const S = Math.max(TARGET.halfW * 1.4, Math.abs(TARGET.bottom), TARGET.headY + TARGET.headR, ...sprays.filter(Boolean).map((d) => d.reach)) * 1.1;
    lastSprays = { sprays, S, names: calc.ws.map((w) => w.name) };
    el.innerHTML = calc.ws.map((w, i) => {
      const x = res[i];
      if (x.none) return `<article class="wc-sim" style="--c:${color(i)}"><div class="wc-simhead"><b>${esc(w.name)}</b></div><p class="wc-dim">${esc(tr("wc.sim.none", "No recoil data for this weapon."))}</p></article>`;
      const rows = (x.r && x.r.rows) || [], best = x.r && x.r.best;
      const worst = Math.max(1, ...rows.map((r) => r.median ?? 0));
      const bars = rows.map((r) => `<li class="${best && r.burst === best.burst ? "best" : ""}"><span class="lab">${esc(styleLabel(r.burst, w.p.burstN))}</span><span class="wc-meter"><i style="width:${r.median == null ? 0 : Math.max(2, r.median / worst * 100).toFixed(1)}%;background:${color(i)}"></i></span><span class="v">${r.median == null ? esc(tr("wc.never", "no kill")) : esc(fmtMs(r.median))} · ${nf(r.killRate * 100)}%</span></li>`).join("");
      const att = chosenAtt(w.id);
      const sub = !x.r ? esc(tr("wc.sim.busy", "simulating…")) : !best ? esc(tr("wc.sim.nobest", "Cannot kill reliably at this range with this setup")) : att.length ? esc(att.join(" · ")) : "";
      return `<article class="wc-sim${x.busy ? " wc-busy" : ""}" style="--c:${color(i)}"><div class="wc-simhead"><b>${esc(w.name)}</b><span class="wc-dim">${sub}</span></div>
        <div class="wc-simbody"><div><div class="wc-barhead"><span>${esc(tr("wc.sim.style", "Firing style"))}</span><span>${esc(tr("wc.sim.medRate", "median · kills"))}</span></div><ul class="wc-bars">${bars}</ul></div>${sprayFigure(sprays[i], S, i)}</div></article>`;
    }).join("");
    return jobs;
  }

  // ------------------------------------------------------------ burst tables --
  // Dorf's workbook tables, rebuilt from our own numbers, for one weapon (the fold's menu): the Burst Analysis
  // (per-shot hit chances), time to kill / best burst / kills per magazine over distance (log axis, with his
  // reference bands) and the Advanced Timings. Perfect aim throughout, so the weapon's own cone, recoil and falloff
  // are what shows: at the chest by default, at the page headshot rate when the "follow" box is ticked (the reference
  // bands are chest-aimed, so they hide then). Nothing is computed while the tab is closed.
  let deepTimingsOpen = false;   // the timings block is folded; its open state survives redraws
  let deepFollow = false;
  try { deepFollow = localStorage.getItem(FOLLOW_KEY) === "1"; } catch {}
  const DEEP_KEY = "ps2-elite-kd-wc-deep";   // the timings inputs, kept between visits like the other settings
  const deepInputs = { fps: 150, resY: 2160, fov: 74, zoom: 1.35 };   // Dorf's saved values
  try {
    const j = JSON.parse(localStorage.getItem(DEEP_KEY) || "null");
    if (j && typeof j === "object") for (const k of ["fps", "resY", "fov", "zoom"]) if (Number.isFinite(+j[k]) && +j[k] > 0) deepInputs[k] = +j[k];
  } catch {}
  const saveDeep = () => { try { localStorage.setItem(DEEP_KEY, JSON.stringify(deepInputs)); } catch {} };
  const DEEP_GRID = [1, 2, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200];
  const deepGrid = (maxR) => { const g = DEEP_GRID.filter((r) => r <= maxR); if (g[g.length - 1] !== maxR) g.push(maxR); return g; };
  const DEEP_RUNS = 150;   // the best-burst-vs-distance chart: fewer trials, it is a trend, not a verdict
  const DW = 300, DH = 150, DL = 44, DR = 12, DT = 10, DB = 24;   // one size for every small chart

  // stacked bars for the chance to hit: body / head / leg per shot in the burst
  function deepStack(rows) {
    const X = (i) => DL + (i + 0.5) * ((DW - DL - DR) / rows.length);
    const Y = (v) => DT + (1 - v) * (DH - DT - DB);
    const bw = ((DW - DL - DR) / rows.length) * 0.7;
    let s = svgOpen(DW, DH, tr("wc.deep.hitChart", "Chance to hit, by shot in the burst")) + plotBg(DL, DT, DW - DL - DR, DH - DT - DB);
    for (const v of [0, 0.5, 1]) s += `<line class="grid" x1="${DL}" x2="${DW - DR}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${DL - 4}" y="${Y(v) + 4}" text-anchor="end">${nf(v * 100)}%</text>`;
    const every = Math.max(1, Math.ceil(rows.length / 8));
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], x = X(i) - bw / 2;
      const seg = (v0, v1, fill) => `<rect x="${x.toFixed(1)}" y="${Y(v1).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, Y(v0) - Y(v1)).toFixed(1)}" fill="${fill}"/>`;
      s += seg(0, r.body, "var(--accent)") + seg(r.body, r.body + r.head, "var(--wc-gold)") + seg(r.body + r.head, r.total, "var(--dim)");
      if (i % every === 0) s += `<text class="ax" x="${X(i).toFixed(1)}" y="${DH - 6}" text-anchor="middle">${r.shot}</text>`;
    }
    return s + "</svg>";
  }

  // line chart on a log distance axis (1 m to `xMax`): [{ x, y }]; `bands` = [{ upto: (r) => ms, fill }] paints the
  // reference bands under the line
  function deepLine(pts, { xMax = 200, ymax = null, bands = null, step = false, yfmt = (v) => nf(v), aria = "" } = {}) {
    const yt = niceTicks(Math.max(1e-9, ymax ?? Math.max(1e-9, ...pts.map((p) => p.y))), 4), yMax = yt[yt.length - 1];
    const X = (r) => DL + (Math.log10(Math.max(1, r)) / Math.log10(Math.max(2, xMax))) * (DW - DL - DR);
    const Y = (v) => DT + (1 - Math.min(1, v / yMax)) * (DH - DT - DB);
    let s = svgOpen(DW, DH, aria) + plotBg(DL, DT, DW - DL - DR, DH - DT - DB);
    if (bands) {
      let lo = () => 0;
      for (const b of bands) {
        const top = b.upto;
        s += `<path d="M${pts.map((p) => `${X(p.x).toFixed(1)} ${Y(top(p.x)).toFixed(1)}`).join("L")}L${X(pts[pts.length - 1].x).toFixed(1)} ${Y(lo(pts[pts.length - 1].x)).toFixed(1)}L${pts.map((p) => `${X(p.x).toFixed(1)} ${Y(lo(p.x)).toFixed(1)}`).reverse().join("L")}Z" fill="${b.fill}" opacity="0.28"/>`;
        lo = top;
      }
    }
    for (const v of yt) s += `<line class="grid" x1="${DL}" x2="${DW - DR}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${DL - 4}" y="${Y(v) + 4}" text-anchor="end">${yfmt(v)}</text>`;
    for (const r of [1, 10, 100].filter((r) => r < xMax * 0.8)) s += `<line class="grid" x1="${X(r)}" x2="${X(r)}" y1="${DT}" y2="${DH - DB}"/><text class="ax" x="${X(r).toFixed(1)}" y="${DH - 8}" text-anchor="${r === 1 ? "start" : "middle"}">${nf(r)}</text>`;
    s += `<text class="ax" x="${DW - DR}" y="${DH - 8}" text-anchor="end">${esc(fmtM(xMax))}</text>`;
    let d = "";
    pts.forEach((p, i) => {
      d += `${i === 0 ? "M" : "L"}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`;
      if (step && i + 1 < pts.length) d += `L${X(pts[i + 1].x).toFixed(1)} ${Y(p.y).toFixed(1)}`;
    });
    s += `<path d="${d}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round"/>`;
    return s + "</svg>";
  }

  function drawDeep() {
    const el = $("wcDeep");
    if (!calc || !calc.ws.length) { el.innerHTML = ""; return []; }
    if (!toolsOpen("deep")) return [];
    if (!recoil) { el.innerHTML = `<p class="wc-dim">${esc(tr("wc.sim.wait", "Loading recoil data…"))}</p>`; return []; }
    const w = calc.ws.find((x) => x.id === tools.w) || calc.ws[0];
    const att = chosenAtt(w.id), sk = settingsKey();
    const key = `${w.id}|${att.join("+")}|${sk}|${deepFollow ? "f1" : "f0"}`;
    const P = paramsOf(w, att);
    const jobs = [];
    if (P && !deepCache.has("burst|" + key)) jobs.push({ key: "burst|" + key, kind: "burst", P: { ...P, hsr: deepFollow ? P.hsr : 0 }, distance: st.range, hp: st.hp, runs: SIM_RUNS });
    if (P && !deepCache.has("ranges|" + key)) jobs.push({ key: "ranges|" + key, kind: "ranges", P: { ...P, acc: 1, hsr: deepFollow ? P.hsr : 0 }, ranges: deepGrid(calc.maxR), hp: st.hp, runs: DEEP_RUNS });
    if (!P) { el.innerHTML = `<p class="wc-dim">${esc(tr("wc.sim.none", "No recoil data for this weapon."))}</p>`; return jobs; }

    const burst = deepCache.get("burst|" + key), ranges = deepCache.get("ranges|" + key);
    const busy = `<p class="wc-dim">${esc(tr("wc.sim.busy", "simulating…"))}</p>`;
    const fig = (cap, body, extra = "") => `<figure><figcaption>${esc(cap)}</figcaption><div class="wc-chart">${body}</div>${extra}</figure>`;
    const DORF_WORKBOOK = "https://drive.google.com/drive/folders/1ZCGUPWa530d2T0KvJrBpdesUGlmvYwB2";   // folder: the single-file link is dead
    const DORF_REDDIT = "https://www.reddit.com/user/EmperorDorf/";
    const deepNote = deepFollow
      ? tr("wc.deep.noteFollow", "Perfect aim: {hsr}% of shots at the head, the rest at the chest: only the weapon's cone, recoil and damage falloff count here. {m} m, {hp} health.", { hsr: nf(st.hsr), m: nf(st.range), hp: nf(st.hp) })
      : tr("wc.deep.note", "Perfect aim at the chest: only the weapon's cone, recoil and damage falloff count here. {m} m, {hp} health.", { m: nf(st.range), hp: nf(st.hp) });
    let h = `<div class="wc-deephead"><p class="wc-note"><b>${esc(w.name)}</b> · ${esc(deepNote)} ${esc(tr("wc.deep.source", "Source:"))} <a href="${DORF_WORKBOOK}" target="_blank" rel="noopener noreferrer">${esc(tr("wc.deep.workbook", "Weapon Surgeon workbook"))}</a> · <a href="${DORF_REDDIT}" target="_blank" rel="noopener noreferrer">${esc(tr("wc.deep.reddit", "u/EmperorDorf on Reddit"))}</a></p><label class="wc-check"><input type="checkbox" id="wcDeepFollow" ${deepFollow ? "checked" : ""} title="${esc(tr("wc.deep.followTip", "Use your headshot-rate slider in the tables below, instead of aiming everything at the chest."))}" /> <span>${esc(tr("wc.deep.follow", "Follow my headshot rate"))}</span></label></div><div class="wc-deepgrid">`;

    // 1) hit chance by shot in a long burst, shots that never hit cut off
    const sw = (c, t) => `<span><span class="sw" style="background:${c}"></span>${esc(t)}</span>`;
    h += fig(tr("wc.deep.hitChart", "Chance to hit, by shot in the burst"), burst ? deepStack(burst.slice(0, burstRowsShown(burst))) : busy,
      burst ? `<div class="wc-legend">${sw("var(--accent)", tr("wc.deep.body", "Body"))}${sw("var(--wc-gold)", tr("wc.deep.head", "Head"))}${sw("var(--dim)", tr("wc.deep.leg", "Leg"))}</div>` : "");
    // 2) over distance
    const ttkPts = (ranges || []).filter((r) => r.best).map((r) => ({ x: r.range, y: r.best.median }));
    const burstPts = (ranges || []).filter((r) => r.best).map((r) => ({ x: r.range, y: r.best.burst }));
    const stkPts = deepGrid(calc.maxR).map((r) => {
      if (!deepFollow) return { x: r, y: minShots(w.p, { hp: st.hp, range: r }) };
      const hd = hitDamage(w.p, r), d = (1 - st.hsr / 100) * hd.body + (st.hsr / 100) * hd.head;
      return { x: r, y: d > 0 ? Math.ceil(st.hp / (d * w.p.pellets)) : null };
    }).filter((p) => p.y != null);
    const kpmPts = stkPts.map((p) => ({ x: p.x, y: w.p.mag / p.y }));
    // the bands are EmperorDorf's chest-aimed reference times: they only mean anything next to the chest table
    const bands = deepFollow ? null : [{ upto: (r) => deepBands(r).green, fill: "var(--wc-band-g)" }, { upto: (r) => deepBands(r).yellow, fill: "var(--wc-band-y)" }, { upto: () => Math.max(...ttkPts.map((p) => p.y), 1) * 1.1, fill: "var(--wc-band-r)" }];
    h += fig(tr("wc.deep.ttk", "Time to kill"), ranges && ttkPts.length ? deepLine(ttkPts, { xMax: calc.maxR, bands, aria: tr("wc.deep.ttk", "Time to kill") }) : busy,
      deepFollow ? "" : `<div class="wc-legend">${sw("var(--wc-band-g)", tr("wc.deep.bandG", "fastest 15%"))}${sw("var(--wc-band-y)", tr("wc.deep.bandY", "average"))}${sw("var(--wc-band-r)", tr("wc.deep.bandR", "slower"))}</div>`);
    h += fig(tr("wc.deep.bestBurst", "Best burst length"), ranges && burstPts.length ? deepLine(burstPts, { xMax: calc.maxR, ymax: Math.max(4, ...burstPts.map((p) => p.y)), step: true, aria: tr("wc.deep.bestBurst", "Best burst length") }) : busy);
    h += fig(tr("wc.deep.kpm", "Kills per magazine"), deepLine(kpmPts, { xMax: calc.maxR, yfmt: (v) => nf(v, 1), aria: tr("wc.deep.kpm", "Kills per magazine") }));
    h += `</div>`;

    // 3) Advanced Timings: one row per firing style the simulator tries, the pulldown as first shot + every next one
    const T = deepTimings(P, deepInputs);
    const styles = new Set(stylesFor(P).filter((n) => n <= 20));
    const rec = T.recoil.filter((r) => styles.has(r.n)), cof = new Map(T.cof.map((r) => [r.n, r]));
    const numIn = (id, lab, v, min, max, step) => `<label class="wc-field"><span>${esc(lab)}</span><input id="${id}" type="number" value="${v}" min="${min}" max="${max}" step="${step}"></label>`;
    const th = (t) => `<th>${esc(t)}</th>`;
    const resPreset = resPresetFor(deepInputs.resY);
    const resField = `<label class="wc-field"><span>${esc(tr("wc.deep.resY", "Screen height (px)"))}</span><span class="wc-resrow"><input id="wcDeepResY" type="number" value="${deepInputs.resY}" min="720" max="4320" step="1"><select id="wcDeepResYPreset" aria-label="${esc(tr("wc.deep.resPreset", "Screen height preset"))}"><option value="1080"${resPreset === "1080" ? " selected" : ""}>1080p</option><option value="1440"${resPreset === "1440" ? " selected" : ""}>1440p</option><option value="2160"${resPreset === "2160" ? " selected" : ""}>2160p (4K)</option><option value="custom"${resPreset === "custom" ? " selected" : ""}>${esc(tr("wc.deep.resCustom", "Custom"))}</option></select></span></label>`;
    h += `<details class="wc-deep-timings" id="wcDeepTimings"${deepTimingsOpen ? " open" : ""}><summary>${esc(tr("wc.deep.timings", "Advanced timings and recoil control"))}</summary><p class="wc-note">${esc(tr("wc.deep.timingsNote", "Perfect bursting: how long to hold the trigger, how long to let go, and how far to pull down. His formulas, our numbers."))}</p>`
      + `<div class="wc-deepin">${numIn("wcDeepFps", tr("wc.deep.fps", "Frame rate (1% lows)"), deepInputs.fps, 30, 500, 1)}${resField}${numIn("wcDeepFov", tr("wc.deep.fov", "Field of view"), deepInputs.fov, 40, 120, 1)}${numIn("wcDeepZoom", tr("wc.deep.zoom", "Optical zoom"), deepInputs.zoom, 1, 4, 0.05)}</div>`
      + `<div class="wc-deepgrid wc-deepgrid2"><figure><figcaption>${esc(tr("wc.deep.msCap", "Times in ms"))}</figcaption><div class="ranks-table-wrap wc-table-wrap"><table class="ranks-table wc-deep-t"><thead><tr>${th(tr("wc.sim.style", "Firing style"))}${th(tr("wc.deep.down", "Hold"))}${th(tr("wc.deep.relRecoil", "Let go: recoil"))}${th(tr("wc.deep.relCof", "Let go: cone"))}</tr></thead><tbody>`
      + rec.map((r) => `<tr><td>${esc(styleLabel(r.n, P.burstN))}</td><td>${nf(r.down)}</td><td>${nf(r.release)}</td><td>${nf(cof.get(r.n).release)}</td></tr>`).join("") + `</tbody></table></div></figure>`
      + `<figure><figcaption>${esc(tr("wc.deep.pull", "Vertical recoil counteraction"))} · ${esc(tr("wc.deep.angle", "Pull angle {deg}°", { deg: nf(T.pull[0].angle, 1) }))}</figcaption><div class="ranks-table-wrap wc-table-wrap"><table class="ranks-table wc-deep-t"><thead><tr>${th(tr("wc.deep.shot", "Shot"))}${th(tr("wc.deep.deg", "Degrees"))}${th(tr("wc.deep.px", "Pixels"))}${th(tr("wc.deep.speed", "Speed"))}</tr></thead><tbody>`
      + [[tr("wc.deep.first", "First shot"), T.pull[0]], [tr("wc.deep.next", "Each next shot"), T.pull[1]]].filter(([, p]) => p).map(([t, p]) => `<tr><td>${esc(t)}</td><td>${nf(p.deg, 2)}</td><td>${nf(p.px, 1)}</td><td>${nf(p.speed)}</td></tr>`).join("") + `</tbody></table></div></figure></div></details>`;
    el.innerHTML = `<div class="wc-deep">${h}</div>`;
    const dt = el.querySelector("#wcDeepTimings");
    if (dt) dt.addEventListener("toggle", () => { deepTimingsOpen = dt.open; });
    return jobs;
  }
  $("wcDeep").addEventListener("change", (e) => {
    if (e.target.id === "wcDeepFollow") { deepFollow = e.target.checked; try { localStorage.setItem(FOLLOW_KEY, deepFollow ? "1" : "0"); } catch {} invalidate("sim"); return; }
    if (e.target.id === "wcDeepResYPreset") {
      if (e.target.value === "custom") { $("wcDeepResY").focus(); return; }
      deepInputs.resY = Number(e.target.value); saveDeep(); invalidate("sim"); return;
    }
    const map = { wcDeepFps: "fps", wcDeepResY: "resY", wcDeepFov: "fov", wcDeepZoom: "zoom" };
    const k = map[e.target.id];
    if (k) { const v = Number(e.target.value); if (Number.isFinite(v) && v > 0) { deepInputs[k] = v; saveDeep(); invalidate("sim"); } }
  });
  let lastSprays = null;

  // zoom: the same spray, drawn large in a dialog (Esc or Close to leave)
  const zoomDlg = $("wcZoom");
  $("wcSim").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-zoom]");
    if (!b || !lastSprays) return;
    const i = Number(b.dataset.zoom), d = lastSprays.sprays[i];
    if (!d) return;
    $("wcZoomH").textContent = lastSprays.names[i] || "";
    $("wcZoomBody").innerHTML = sprayFigure(d, lastSprays.S, i, 560);
    try { zoomDlg.showModal(); } catch (err) { zoomDlg.setAttribute("open", ""); }
  });
  $("wcZoomClose").addEventListener("click", () => zoomDlg.close ? zoomDlg.close() : zoomDlg.removeAttribute("open"));
  zoomDlg.addEventListener("click", (e) => { if (e.target === zoomDlg) zoomDlg.close ? zoomDlg.close() : zoomDlg.removeAttribute("open"); });

  // the spray picture: one full spray drawn bright (later shots fainter) and GHOST_SPRAYS more, each with new random numbers
  function sprayData(w, P) {
    const n = Math.min(30, P.mag);
    const seed = (simState.seed + w.id * 7919) % 2147483647;
    const main = sprayPattern(P, { distance: st.range, seed, shots: n });
    const ghosts = [];
    for (let g = 1; g <= GHOST_SPRAYS; g++) ghosts.push(...sprayPattern(P, { distance: st.range, seed: seed + g * 104723, shots: n }));
    // the aim points: the chest unless every shot goes to the head, the head when any does
    const aims = [];
    if (st.hsr < 100) aims.push({ x: 0, y: 0 });
    if (st.hsr > 0) aims.push({ x: TARGET.headX, y: TARGET.headY });
    const reach = Math.max(0, ...[...main, ...ghosts].map((s) => Math.max(Math.abs(s.x), Math.abs(s.y))));
    // what the bullets hit, over every spray drawn: head, body, legs, or a miss
    const all = [...main, ...ghosts], tot = all.length || 1;
    const heads = all.filter((s) => s.zone === "head").length, hits = all.filter((s) => s.zone).length;
    const stats = { hit: hits / tot, hs: heads / (hits || 1) };
    return { n, main, ghosts, aims, reach, stats };
  }
  // one bullet: a filled dot if it hit the head, a ring if the body, a diamond if the legs, a grey dot if it missed
  function shotDot(s, cx, cy, U, c, op, big) {
    const x = (cx + s.x * U).toFixed(1), y = (cy - s.y * U).toFixed(1);
    if (s.zone === "head") return `<circle cx="${x}" cy="${y}" r="${big ? 2.6 : 1.4}" fill="${c}" fill-opacity="${op.toFixed(2)}"/>`;
    if (s.zone === "body") return `<circle cx="${x}" cy="${y}" r="${big ? 2.6 : 1.4}" fill="none" stroke="${c}" stroke-width="1.2" stroke-opacity="${op.toFixed(2)}"/>`;
    if (s.zone === "leg") { const r = big ? 2.8 : 1.3, nx = parseFloat(x), ny = parseFloat(y); return `<path d="M${nx.toFixed(1)} ${(ny - r).toFixed(1)}L${(nx + r).toFixed(1)} ${ny.toFixed(1)}L${nx.toFixed(1)} ${(ny + r).toFixed(1)}L${(nx - r).toFixed(1)} ${ny.toFixed(1)}Z" fill="${c}" fill-opacity="${op.toFixed(2)}"/>`; }
    return `<circle class="wc-miss" cx="${x}" cy="${y}" r="${big ? 1.8 : 1}" fill-opacity="${(op * 0.7).toFixed(2)}"/>`;
  }
  function sprayFigure(d, S, i, Z = 240) {
    if (!d) return "";
    const U = (Z / 2) / S, cx = Z / 2, cy = Z / 2;
    let svg = svgOpen(Z, Z, tr("wc.sim.aria", "Where a full-magazine spray lands on the target"));
    svg += `<rect class="wc-tgt" x="${cx - TARGET.halfW * U}" y="${cy - TARGET.top * U}" width="${2 * TARGET.halfW * U}" height="${(TARGET.top - TARGET.bottom) * U}"/>`;
    svg += `<line class="wc-tgt" x1="${cx - TARGET.halfW * U}" y1="${cy - TARGET.legTop * U}" x2="${cx + TARGET.halfW * U}" y2="${cy - TARGET.legTop * U}"/>`;
    svg += `<circle class="wc-tgt" cx="${cx + TARGET.headX * U}" cy="${cy - TARGET.headY * U}" r="${TARGET.headR * U}"/>`;
    svg += d.ghosts.map((s) => shotDot(s, cx, cy, U, color(i), 0.25, Z !== 240)).join("");
    svg += d.main.map((s) => shotDot(s, cx, cy, U, color(i), 0.4 + 0.6 * (1 - s.i / d.n), Z !== 240)).join("");
    for (const a of d.aims) {                     // the aim points, drawn last so they stay visible
      const ax = cx + a.x * U, ay = cy - a.y * U, k = 5;
      svg += `<path class="wc-aimx" d="M${(ax - k).toFixed(1)} ${ay.toFixed(1)}H${(ax + k).toFixed(1)}M${ax.toFixed(1)} ${(ay - k).toFixed(1)}V${(ay + k).toFixed(1)}"/>`;
    }
    svg += "</svg>";
    const cap = tr("wc.sim.hitLine", "{h}% hit · {hs}% of hits on the head · {w} m across", { h: nf(d.stats.hit * 100), hs: nf(d.stats.hs * 100), w: nf(2 * S, 1) });
    const zoom = Z === 240 ? `<button type="button" class="wc-zoombtn" data-zoom="${i}" title="${esc(tr("wc.sim.zoom", "Zoom"))}" aria-label="${esc(tr("wc.sim.zoom", "Zoom"))}"><span aria-hidden="true">🔍</span></button>` : "";
    return `<figure class="wc-spray"><div class="wc-sprayimg">${svg}${zoom}</div><figcaption class="wc-hitline">${esc(cap)}</figcaption></figure>`;
  }

  $("wcReroll").addEventListener("click", () => { simState.seed = newSeed(); invalidate("sim"); });

  // icon buttons in the settings bar: aim (ADS / hip) and stance (4)
  const ico = (body) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const stand = '<circle cx="12" cy="4.5" r="2.3"/><path d="M12 7.5v8M12 9.5l-4 4M12 9.5l4 4M12 15.5l-3 6.5M12 15.5l3 6.5"/>';
  const crouch = '<circle cx="11" cy="8" r="2.3"/><path d="M11 11l-1 5.5M11 12.5l5 1.5M10 16.5l6 1.5-1 4M10 16.5l-3 5"/>';
  const speed = '<path d="M2 8h4M1 12h5M2 16h4"/>';
  const ICONS = {
    ads: ico('<circle cx="12" cy="12" r="6.5"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'),
    hip: ico('<path d="M2.5 13h12l2-2.5h5v4h-4.5l-1 4h-3l-.8-4H2.5z"/>'),
    crouchStill: ico(crouch), standStill: ico(stand),
    crouchMove: ico(crouch + speed), standMove: ico(stand + speed),
  };
  const STANCE_EN = { crouchStill: "Crouched, still", standStill: "Standing, still", crouchMove: "Crouched, moving", standMove: "Standing, moving" };
  // aim (hip / ADS) changes the cones, the hip-only attachments and the class race, so it redraws everything; the
  // stance is the simulator's and the ADAD calculator's
  const SEGS = [
    ["wcSimAim", [["ads", "Aiming down sights", "wc.sim.ads"], ["hip", "Hip fire", "wc.sim.hip"]], () => simState.aim, (k) => { st.aim = simState.aim = k; }, ["all"]],
    ["wcSimStance", STANCES.map((k) => [k, STANCE_EN[k], "wc.sim.st." + k]), () => simState.stance, (k) => { simState.stance = k; }, ["sim"]],
  ];
  function paintSeg() {
    for (const [id, items, get] of SEGS) {
      const box = $(id), cur = get();
      const html = items.map(([k, en, key]) => { const t = tr(key, en); return `<button type="button" role="radio" class="wc-segbtn" data-k="${k}" aria-checked="${cur === k}" aria-label="${esc(t)}" title="${esc(t)}">${ICONS[k]}<span>${esc(t)}</span></button>`; }).join("");
      if (box.innerHTML !== html) box.innerHTML = html;
    }
  }
  for (const [id, , , set, what] of SEGS) $(id).addEventListener("click", (e) => { const b = e.target.closest("button[data-k]"); if (!b) return; set(b.dataset.k); paintSeg(); $(id).querySelector('[aria-checked="true"]').focus({ preventScroll: true }); for (const x of what) invalidate(x); });
  const cp = $("wcSimComp");
  cp.addEventListener("input", () => { simState.comp = +cp.value; $("wcSimCompV").textContent = nf(simState.comp) + "%"; paintRange(cp); invalidate("sim"); });
  const cpx = $("wcSimCompX");
  cpx.addEventListener("input", () => { simState.compX = +cpx.value; $("wcSimCompXV").textContent = nf(simState.compX) + "%"; paintRange(cpx); invalidate("sim"); });

  async function loadRecoil() {
    if (recoilLoading || recoilFailed) return;
    recoilLoading = true;
    const status = $("wcDataStatus");
    status.classList.remove("err");
    status.textContent = tr("wc.sim.wait", "Loading recoil data…");
    try {
      const response = await fetch("assets/weapons/recoil.json");
      const data = response.ok && await response.json();
      if (!data?.weapons || !data.atts || !data.fm2 || !data.groups) throw new Error("recoil");
      recoil = data;
      pruneAtt();
      invalidate("all");
    } catch {
      recoilFailed = true;
      status.classList.add("err");
      status.textContent = tr("wc.loadFail", "Weapon data could not be loaded.");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "wc-btn";
      retry.textContent = tr("wc.retry", "Retry");
      retry.onclick = () => { recoilFailed = false; loadRecoil(); };
      status.append(" ", retry);
    } finally {
      recoilLoading = false;
    }
  }

  paintLabels(); paintSeg(); paintTtkTab();
  setView(st.full);
}
