import { t as tr, ready as i18nReady } from "./i18n.mjs";
await i18nReady;
/**
 * 🎥 Live feed (live.html). Follows the first name's kills and deaths from the
 * Census event stream (Death events, one character) and:
 *   - owner t575u layout (replaces the t557u–t572u two-player rows that flipped A/B): a narrow, fixed overlay
 *     centred on the tracked player — ONE line above for the latest player who killed them (each new killer
 *     replaces it), the tracked player on the centre line, and the last 6 players they killed below
 *     (newest on top; t587u: every kill is its own line, the same victim twice = two lines);
 *   - every line shows everything at once, in one shared column order: [⏱️][name][iVi][inf/zerg%] (owner 2026-10-25:
 *     the emoji meters are parked — the six 🏃🦁🛡️🪖☠️🪳 columns became one plain "infantry % over zerg score" cell;
 *     their machinery — pre-drawn sprite pictures (live-sprites.mjs), fills, glow tiers, halo button, 30 fps ticker —
 *     stays in place, dormant, for the owner's later emoji revisit) — no flip, no skill graph;
 *   - owner 2026-10-25: no weapon icon — the weapon's name sits under the player name (small, dim) and a headshot
 *     is a small custom mark after the name (a head with a bullet in and out); the upset shake on a line is kept
 *     (it is a signal, not decoration);
 *   - a missing stat is an empty (hollow, t589u) emoji, never "—" (t567u); uncached opponents show all-empty emojis
 *     (Census K/D · KPM only in the name's hover title), then get a full 200-opponent Census
 *     fetch in the background (one at a time, newest first, #32) and upgrade in place.
 * Pure helpers are exported for tests; the DOM part runs only in a browser.
 */
export * from "./live-model.mjs?v=20261222-sessiong1"; // #66: the pure part (tests import it from here)
import { VICTIM_LINES, classifyDeath, censusStats, LIVE_COLS, tipText, FILL_DIM, HOLLOW_PX, HOLLOW_INK, goodPct, fillDriver, emojiFill, unknownFill, infUnit, OUTLINE_PX, unitGlow, LIVE_GLOWS, LIVE_FPS, liveFps, HALO_KEY, haloOn, easeFill, glowIn, BEAT, TIER_MOTION, haloAt, SHINE, shineFrame, beatSleep, weaponIcon, glowTier, eventAt, overlayPush, overlayRows, nextBgFetch, liveRowFromPlayer, ME_REFRESH_MS, median, mergeFresh, SHARE_MAX, shareDelay, cellText, slugKey, bountyNext, dpsNow, DPS_HP, DPS_ASSIST, DPS_ASSIST_XP, assistShare, xpMultAt, KILL_BASE_XP, cashTotals, cashFormula, combatHoldMs, holdGaps, combatRuns, spawnRunHoldMs, timeToCombatMs, timerBarPct, easeInQuad, tierLabel, tierVoiceLine, TIER_VOICE_LINES, cidNameEntry } from "./live-model.mjs?v=20261222-sessiong1";
import { CENSUS_SERVICE_ID } from "./config.mjs?v=20261010-sav1";
import { liveLuck, liveLuckRaw, luckPush, luckFill, luckText, anchorGap, luckChips, LIVE_LUCK_MIN } from "./live-luck.mjs?v=20261108-chip1";
import { SESS_MIN_KILLS, SESS_ANCHOR_W, sessionReady, sessionKd, sessionInf, sessionApk, sessionInflation, sessionBrave, sessionZerg, sessionG, anchoredG, sessText, anchorValue } from "./live-session.mjs?v=20261222-sessiong1";
import { DUEL_FIT_V1, duelFitKind, playerLuck } from "./duels.mjs?v=20261102-luck5";
import { isPenalizedPadder, POOP_MARK, POOP_TIP } from "./padding.mjs?v=20261023-short1";
import { percentileOf } from "./dist.mjs?v=20261117-sqrt1";
import { traitPools, zergScore } from "./trait-scores.mjs?v=20261027-z79";
import { gScores } from "./g-score.mjs?v=20261108-g2f1";
import { buildPureFields, pureRankIn, livePure } from "./live-pure-rank.mjs?v=20261222-purerank1";
import { zergEstimate } from "./zerg-revive.mjs?v=20261024-crowd1";
import { infMedian, tractorCuts, TRACTOR_EMOJI } from "./tractor.mjs?v=20261024-trac1";
import { drawEmojiSprite, spriteCss } from "./live-sprites.mjs?v=20261024-beat1";
import { sfx, setSfxRate, sfxEnabled, setSfxEnabled } from "./sfx.mjs?v=20261026-sfx2";
import { say } from "./oracle/js/voice.js?v=20261217-sec1";
import { capsUrl, capsStrip, CAPS_POLL_MS } from "./live-caps.mjs?v=20261030-sp3";
import { createObsClipTrigger, parseObsClipThreshold, OBS_CLIP_DEFAULT_URL, ObsClipClient } from "./obs-clip.mjs?v=20261106-obsclip1";

const CENSUS = `https://census.daybreakgames.com/s:${CENSUS_SERVICE_ID}/get/ps2:v2/`;
const STREAM = `wss://push.planetside2.com/streaming?environment=ps2&service-id=s:${CENSUS_SERVICE_ID}`;
const FACTION = { 1: "vs", 2: "nc", 3: "tr", 4: "nso" };

// Owner 2026-10-30 (overlay launcher): the Windows line that opens this
// page's overlay in its own window — own profile (the flags apply even
// with the main browser running) + --app (no tabs, nothing to discard) +
// the anti-throttle flags. Edge first (owner's browser), Chromium second.
// Pure (unit-tested): the page wiring only fills the field with it.
export const LAUNCH_FLAGS = "--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion";
export const LAUNCH_BROWSERS = {
  edge: { exe: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", profile: "C:\\PS2Live\\EdgeProfile" },
  chromium: { exe: "C:\\Program Files\\Chromium\\Application\\chrome.exe", profile: "C:\\PS2Live\\ChromiumProfile" },
};
export function launchLine(browser, target, origin, pathname) {
  const b = LAUNCH_BROWSERS[browser] || LAUNCH_BROWSERS.edge;
  const url = `${origin}${pathname}?names=${encodeURIComponent(target).replace(/%/g, "%%")}&stream=1`; // %%: a .bat file must not expand %0/%1
  return `start "" "${b.exe}" --user-data-dir="${b.profile}" --app="${url}" ${LAUNCH_FLAGS}`;
}

/* ---------------- browser part ---------------- */
if (typeof window !== "undefined" && typeof document !== "undefined") start();

function start() {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (id) => document.getElementById(id);
  const targetRaw = (new URLSearchParams(location.search).get("names") || "").split(",")[0].trim();
  // Security: only a real character name from the address bar (see app-util).
  const target = /^(?:\[[A-Za-z0-9]{1,4}\]\s*)?[A-Za-z0-9]{3,32}$/.test(targetRaw) || /^\d{5,25}$/.test(targetRaw) ? targetRaw : "";
  // Owner 2026-10-26 (stream overlay): ?stream=1 strips the page to the
  // meters + session card for OBS Browser Source over the game.
  const streamMode = new URLSearchParams(location.search).get("stream") === "1";
  if (streamMode) document.body.classList.add("live-stream");
  setSfxRate(1.3); // owner 2026-10-26: 1.3x on every live page, not just stream mode
  const stateEl = $("liveState");
  const listEl = $("liveList");
  // Owner 2026-10-24 (CPU): the t579u outline, the t589u hollow and the t568u glows are drawn once per size into
  // images (live-sprites.mjs) instead of SVG filters re-run on every frame. One <style> holds them (class lv-x<i>
  // per emoji); a resize that changes the emoji size or the screen density redraws them.
  const spriteSheet = document.createElement("style");
  spriteSheet.id = "lvSprites";
  document.head.appendChild(spriteSheet);
  if (listEl) {
    listEl.style.setProperty("--lv-n", String(LIVE_COLS.length - 1)); // emoji units per line (owner t590u: 6)
    // Owner t584u: hover any emoji (or the iVi number) → its real value ("K/D 2.40", "Zerg 41", "Diff unknown").
    // One floating box, fixed position, no pointer events — the overlay layout never changes.
    const tipEl = document.createElement("div");
    tipEl.className = "lv-tip";
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
    const place = (e) => { tipEl.style.left = `${e.clientX + 12}px`; tipEl.style.top = `${e.clientY + 14}px`; };
    listEl.addEventListener("mouseover", (e) => {
      const t = e.target.closest && e.target.closest("[data-tip]");
      if (!t || !listEl.contains(t)) { tipEl.hidden = true; return; }
      tipEl.textContent = t.dataset.tip;
      tipEl.hidden = false;
      place(e);
    });
    listEl.addEventListener("mousemove", (e) => { if (!tipEl.hidden) place(e); });
    listEl.addEventListener("mouseleave", () => { tipEl.hidden = true; });
  }
  const setState = (html, cls = "") => { if (stateEl) { stateEl.innerHTML = html; stateEl.className = "live-state " + cls; } };
  if (!target) { setState("Add a name on the main page, then press 🎥.", "err"); const sh = $("liveShare"); if (sh) sh.style.display = "none"; const sb = $("liveStreamBtn"); if (sb) sb.style.display = "none"; const ln = $("liveLaunch"); if (ln) ln.style.display = "none"; return; }

  const people = new Map(); // cid -> { name, faction, kd, cached: {adjs, kd} | null }
  let st = { killer: null, victims: [], lastEv: null, gone: null }; // owner t575u overlay state (overlayPush)
  let me = null; // { cid, name, faction }
  let ranks = null; // slug -> { adjs, kd }
  const pools = {}; // col id -> sorted finite values (percentiles, same as the Rankings table)
  let infM = null; // median infantry % over ranks.json (owner t590u: 🪖 fill starts here)
  let infC = null; // 🚜 infantry cut (owner t622u: ranks.json "tracCuts".cut, p25 of the data; 🚜 below it)

  const app = () => window.__ps2EliteKd || null;

  async function getJson(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  // #80: cid → name map (data/cid-names.json, ~0.6 MB, rebuilt by every refresh run). Fetched at once, so a known
  // victim's name shows with no Census call; a failed or missing file is just an empty map (Census fallback).
  const cidNamesP = getJson("data/cid-names.json").then((j) => (j && typeof j === "object" ? j : {}), () => ({}));
  // 🎲 Live luck (owner 2026-11-08): the Duels fit, fetched the same way the Duels panel does;
  // DUEL_FIT_V1 until it lands (same fallback). luckEvents = last 100 fights {cid, iv, won}.
  let duelFit = DUEL_FIT_V1;
  let luckEvents = [], luckDirty = true, lastLuck = null;
  // Live session values (owner 2026-11-08): raw, no rounding — ☠️ K/D, 🪖 Infantry,
  // 🤝 Assists, 🪳 Zerg, 🌈 G over this session. sessFights = every fight
  // {cid, iv, act, kpm, won} (kpm = opponent own KPM for the session Brave slope; never reset, cashKills resets per run); sessWeapons =
  // one weapon id per session kill. sessTp = the traitPools for the session 🪳.
  let sessAssists = 0, sessWeapons = [], sessFights = [], sessDirty = true, sessTp = null;
  let pureFields = null; // 🧼 Pure rank fields by server (live-pure-rank.mjs), built in loadRanksOnce
  const rawAdjs = (p) => (p && p.cached && Number.isFinite(p.cached.adjs) ? p.cached.adjs : null);
  getJson("data/duel-ivi-fit.json").then((d) => { if (duelFitKind(d)) { duelFit = d; luckDirty = true; } }).catch(() => {});
  // 🎲 Live luck anchor (owner 2026-11-08): the lifetime luck gap, from the
  // same file the tables read (duel-ivi-player.json, playerLuck — gap in
  // share points, shrunk as the tables show it). Stored as the file; the gap
  // is resolved per render, so a followed name that lands late still anchors.
  let luckData = null;
  const lifeLuckGapPp = () => {
    if (!luckData || !me || !me.name) return null;
    const l = playerLuck(luckData, slugKey(me.name));
    return l && Number.isFinite(l.gap) ? l.gap * 100 : null;
  };
  getJson("data/duel-ivi-player.json").then((d) => { luckData = d; luckDirty = true; sessDirty = true; }).catch(() => {});
  let ranksP = null;
  function loadRanks() { return ranksP || (ranksP = loadRanksOnce()); }
  async function loadRanksOnce() {
    try {
      const j = await getJson("data/ranks.json");
      const ci = (c) => j.cols.indexOf(c);
      const iS = ci("slug"), iN = ci("name");
      const idx = LIVE_COLS.map((c) => [c.id, ci(c.id)]).concat([["vcut", ci("vcut")], ["infVeh", ci("infVeh")], ["infMax", ci("infMax")], ["apk", ci("apk")], ["adjs0", ci("adjs0")], ["srv", ci("srv")], ["ownKpm", ci("ownKpm")]]); // ownKpm: the session Brave slope // apk: the session 🤝 anchor; adjs0 + srv: the 🧼 Pure rank
      ranks = new Map(j.rows.map((r) => {
        const o = { name: r[iN] };
        for (const [id, i] of idx) o[id] = i >= 0 ? r[i] : null;
        return [r[iS], o];
      }));
      // 🪳 Zerg: same score as the Rankings table (rankings.mjs: traitPools over ranks.json, zergScore per row).
      const colOf = (id) => (ci(id) >= 0 ? j.rows.map((r) => r[ci(id)]) : []);
      const tp = traitPools({ adjs: colOf("adjs"), ivi: colOf("ivi"), inflation: colOf("inflation"), apk: colOf("apk") });
      sessTp = tp; // Live session values: the session 🪳 ranks in the same pools.
      const iF = ci("inflation"), iA = ci("apk"), iR = ci("rvp"), iC = ci("crp");
      const zergOf = (r) => { const z = zergScore(tp, iF >= 0 ? r[iF] : null, iA >= 0 ? r[iA] : null, iR >= 0 ? r[iR] : null, iC >= 0 ? r[iC] : null); return z ? z.score : null; };
      const fin = (v) => typeof v === "number" && Number.isFinite(v);
      const zergCol = j.rows.map(zergOf);
      j.rows.forEach((r, k) => { const o = ranks.get(r[iS]); if (o) o.zerg = zergCol[k]; });
      // 🪳 "~N" estimate (zerg-revive.mjs zergEstimate) where there is no Zerg: fill + hover only, never in the pool.
      j.rows.forEach((r, k) => { const o = ranks.get(r[iS]); if (o && zergCol[k] == null) o.zest = zergEstimate(iR >= 0 ? r[iR] : null, iC >= 0 ? r[iC] : null); });
      // 🧼 Pure rank fields (owner 2026-12-22): every row's Pure exactly as
      // the All players table computes it (pureIvI(adjs0, zerg) × (1 − G),
      // G from gScores over the whole room), split by server and faction.
      // Faction rides cid-names.json ([name, faction] by cid), the same map
      // opponent names come from; a row with no faction joins its server
      // field only. Unknown Zerg → no Pure → in no field, never counted.
      {
        const cidNames = await cidNamesP.catch(() => ({}));
        const facBySlug = new Map();
        for (const v of Object.values(cidNames || {})) if (Array.isArray(v) && v[1]) facBySlug.set(slugKey(v[0]), v[1]);
        const objs = [...ranks.entries()].map(([slug, o]) => ({ slug, o, rkd: o.rkd, pvs: o.pvs, inf: o.inf }));
        const gMap = gScores(objs);
        for (const x of objs) {
          const { slug, o } = x;
          o.slug = slug;
          o.faction = facBySlug.get(slug) || null;
          o.gExact = gMap.get(x) ?? null;
          o.pure = livePure(Number.isFinite(o.adjs0) ? o.adjs0 : o.adjs, Number.isFinite(o.zerg) ? o.zerg : null, o.gExact);
        }
        pureFields = buildPureFields(objs.map(({ slug, o }) => ({ name: o.name, slug, srv: o.srv, faction: o.faction, pure: o.pure })));
      }
      for (const c of LIVE_COLS) {
        const vals = c.id === "zerg" ? zergCol : colOf(c.id);
        pools[c.id] = vals.filter(fin).sort((a, b) => a - b);
      }
      infM = infMedian(pools.inf); // owner t590u: 🪖 fill start, from the data (85.1 on 2026-10-24)
      infC = j.tracCuts && Number.isFinite(j.tracCuts.cut) ? j.tracCuts.cut : tractorCuts(pools.inf, []).cut; // owner t622u: 🚜 below the build's cut
    } catch { ranks = new Map(); }
  }
  // #76: one lookup per cid in flight. Two fast kills on the same victim share the fetch (the second must not
  // resolve early against the pending placeholder with an unknown faction); a rejected lookup is forgotten so the
  // next call retries. `pending` = data still loading (faction, stats, cached iVi): commits wait for it.
  // #80 (name first, data after): `named` = the name is known and shows at once, even while `pending`; `nameP`
  // resolves as soon as it is (render on it). Name from data/cid-names.json when the cid is there (no Census call
  // for the name; none at all when the map also knows the faction and the player is cached), else from a light
  // Census query (name + faction only), with stats fetched after. Until named the cell shows "…", and a lookup
  // that finds no name shows "?" (never a raw #id).
  const peopleP = new Map();
  const CHAR = (cid) => `${CENSUS}character?character_id=${cid}`;
  async function person(cid) {
    if (people.has(cid) && !people.get(cid).pending) return people.get(cid);
    if (peopleP.has(cid)) return peopleP.get(cid);
    const p = { name: `#${cid}`, faction: "", kd: null, kpm: null, cached: null, pending: true, named: false };
    let nameDone;
    p.nameP = new Promise((r) => { nameDone = r; });
    const setName = (name) => { if (name) { p.name = name; p.named = true; } nameDone(p); };
    people.set(cid, p);
    const pr = (async () => {
      try {
        let hit = null;
        try { hit = cidNameEntry(await cidNamesP, cid); } catch { /* no map */ }
        if (hit) { setName(hit.name); p.faction = hit.faction; }
        if (!hit || !hit.faction) {
          // Faction is needed for the teamkill check. A map hit with no faction: one query for faction + stats (the
          // name is already shown; Census wins on a rename). A miss: name + faction first, stats after.
          try {
            const j = await getJson(hit ? `${CHAR(cid)}&c:show=character_id,name.first,faction_id&c:resolve=stat_history(stat_name,all_time)` : `${CHAR(cid)}&c:show=character_id,name.first,faction_id`);
            const ch = (j.character_list || [])[0];
            if (ch) {
              setName((ch.name && ch.name.first) || "");
              p.faction = FACTION[ch.faction_id] || "";
              if (hit) Object.assign(p, censusStats(ch));
            }
          } catch { /* name stays unknown: "?" */ }
        }
        nameDone(p); // no name found: stop waiting (the cell shows "?")
        if (!ranks) await loadRanks();
        const c = p.named ? ranks.get(slugKey(p.name)) : null;
        if (c) p.cached = c;
        // Uncached players get their Census K/D · KPM for the name's hover (cached ones never needed it).
        if (!c && p.named && p.kd == null && p.kpm == null) {
          try {
            const j = await getJson(`${CHAR(cid)}&c:show=character_id&c:resolve=stat_history(stat_name,all_time)`);
            const ch = (j.character_list || [])[0];
            if (ch) Object.assign(p, censusStats(ch));
          } catch { /* stats stay unknown */ }
        }
      } finally { nameDone(p); p.pending = false; }
      return p;
    })();
    peopleP.set(cid, pr);
    pr.catch(() => peopleP.delete(cid));
    return pr;
  }

  const fmt = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "—");
  const IVI = LIVE_COLS.filter((c) => c.mode === "ivi"); // the iVi number column
  const REST = LIVE_COLS.filter((c) => c.mode !== "ivi"); // the emoji columns, same order on every line (owner t575u)
  const shortLab = (c) => c.label.split(" ")[0];
  /** 💩 after a confirmed padder's name (padding.mjs): hover explains the −10% iVi penalty. */
  const poopFor = (name) => (isPenalizedPadder(name) ? `<span class="poop-mark" title="${esc(POOP_TIP)}" aria-label="${esc(POOP_TIP)}">${POOP_MARK}</span>` : "");
  const fillOf = (c, v) => emojiFill(c, v, percentileOf(pools[c.id] || [], v));
  /** Emoji unit (owner t564u): one-size emoji as a fill meter — the empty (hollow, outlined) picture with the solid
   *  picture on top, shown from the bottom up to the fill. The number is in the hover only.
   *  Owner t567u: no value (not cached, assist bug, no 🪖 data) = the same emoji at 0% (only the hollow part), never "—". */
  /** Owner t568u (replaces the t562u single p95 glow): three glow tiers by the fill driver (glowTier) — lv-g3 gold, lv-g2 blue, lv-g1 green. */
  const driverOf = (c, v) => fillDriver(c, v, percentileOf(pools[c.id] || [], v));
  const goodOf = (c, v) => { const pc = percentileOf(pools[c.id] || [], v); return pc == null ? null : goodPct(c, pc); };
  /**
   * Owner 2026-10-24 (CPU): each emoji is drawn once per size into images (live-sprites.mjs): lv-b = outline + hollow,
   * lv-s = the solid emoji inside the lv-sw window (moved by --f, so the fill shows the bottom f% of the ink — t564u),
   * lv-gl = the tier halo. Fills move these with transforms; nothing is re-filtered per frame.
   */
  const EMOJIS = [...new Set([...LIVE_COLS.map(shortLab), TRACTOR_EMOJI])]; // ⚔️ (an empty iVi), the meters and 🚜 (t590u)
  const emojiIdx = new Map(EMOJIS.map((e, i) => [e, i]));
  let spriteInfo = new Map(); // emoji → { w, h, it, ih, gp } in CSS px (ih drives the fill animation)
  let spriteKey = "";
  let spriteUrls = [];
  const lenPx = (v, rem, em) => { const m = /^\s*([\d.]+)(rem|px|em)\s*$/.exec(String(v || "")); return m ? +m[1] * (m[2] === "rem" ? rem : m[2] === "em" ? em : 1) : null; };
  async function drawSprites() {
    if (!listEl) return;
    try {
      const cs = getComputedStyle(listEl);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const fe = lenPx(cs.getPropertyValue("--lv-fe"), rem, parseFloat(cs.fontSize) || rem) || 24;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const key = `${fe}|${dpr}`;
      if (key === spriteKey) return;
      spriteKey = key;
      const glows = LIVE_GLOWS.map((ls) => ls.map((l) => ({ ...l, blur: l.blur * rem })));
      const opts = { fontPx: fe, dpr, family: cs.fontFamily || "sans-serif", outlinePx: OUTLINE_PX, hollowPx: HOLLOW_PX, dim: FILL_DIM, hollowInk: HOLLOW_INK, glows, shineFrames: SHINE.frames };
      const list = [];
      for (const e of EMOJIS) list.push(await drawEmojiSprite(e, opts));
      const urls = list.flatMap((x) => (x ? [x.base, x.solid, x.shine, ...x.glow] : [])).filter((u) => u && u.startsWith("blob:"));
      if (key !== spriteKey) { urls.forEach((u) => URL.revokeObjectURL(u)); return; } // a newer size won meanwhile
      spriteSheet.textContent = spriteCss(list);
      spriteUrls.forEach((u) => URL.revokeObjectURL(u));
      spriteUrls = urls;
      spriteInfo = new Map(EMOJIS.map((e, i) => [e, list[i]]));
      listEl.classList.toggle("lv-nosprite", !list.some(Boolean));
      startFills(); // lines drawn before the pictures were ready start filling now
      wake();
    } catch {
      listEl.classList.add("lv-nosprite"); // no canvas: plain emojis (flat), the overlay still works
    }
  }
  let spriteTimer = 0;
  window.addEventListener("resize", () => { clearTimeout(spriteTimer); spriteTimer = setTimeout(drawSprites, 150); }); // size tiers, zoom
  drawSprites();
  const meter = (e) => `<span class="lv-em lv-x${emojiIdx.get(e)}" aria-hidden="true" data-e="${e}"><i class="lv-gl"></i><i class="lv-b"></i><i class="lv-sw"><i class="lv-s"><i class="lv-shn"></i></i></i></span>`;
  function unit(c, v, est = null) {
    const f = fillOf(c, v);
    // 🪳 estimate (owner t614u): no Zerg score, but a "~N" crowd estimate → the same fill a Zerg of N gets, gold, "~N" in the hover.
    if (f == null && c.id === "zerg" && typeof est === "number" && Number.isFinite(est)) {
      return `<span class="lv-u lv-fl lv-g${unitGlow(c, est)}" style="--f:${fillOf(c, est)}" data-tip="${esc(`${c.tip} ~${est} (estimate)`)}">${meter(shortLab(c))}</span>`;
    }
    if (f == null) { // no value: empty emoji, or (t569u) a full 🪳 — owner t577u: that full 🪳 gets the full top glow
      const u = unknownFill(c);
      const ug = unitGlow(c, null);
      return `<span class="lv-u lv-fl lv-nil${ug ? ` lv-g${ug}` : ""}" style="--f:${u}" data-tip="${esc(tipText(c, null))}">${meter(shortLab(c))}</span>`;
    }
    const iu = c.id === "inf" ? infUnit(v, infM, infC) : null; // owner t590u/t622u: 🚜 below the cut, empty 🪖 up to the median, 🪖 fill above
    if (iu) return `<span class="lv-u lv-fl${iu.glow ? ` lv-g${iu.glow}` : ""}${iu.tractor ? " lv-trac" : ""}" style="--f:${iu.fill}" data-tip="${esc(tipText(c, v))}">${meter(iu.emoji)}</span>`;
    const g = unitGlow(c, v, driverOf(c, v)); // t568u tiers from the fill's own driver; t577u: 🪳 > 35 = gold
    const top = g ? ` lv-g${g}` : "";
    return `<span class="lv-u lv-fl${top}" style="--f:${f}" data-tip="${esc(tipText(c, v))}">${meter(shortLab(c))}</span>`;
  }
  /** iVi number, no ⚔️ (owner t560u), no comma, 4 digits of room (t564u); no iVi (owner 2026-10-26) = 0000, never an emoji. */
  function iviText(c, v) {
    if (fillOf(c, v) == null) return `<span class="lv-iv lv-nil" data-tip="${esc(tipText(c, null))}">0000</span>`;
    return `<span class="lv-iv" data-tip="${esc(tipText(c, v))}">${cellText(c, v)}</span>`;
  }
  /** Owner 2026-10-30 (live iVi tiers removed): the opponent's iVi cell
   *  shows the raw number only — the tier sign (--, -, ≈, +, ++) in
   *  front of it is gone. The tier still drives the hover tooltip
   *  (what the ratio means) and the spoken voice line. Unknown = "?",
   *  dimmed, no number. */
  function tierCell(c, oppAdjs) {
    const label = tierLabel(me && me.cached ? me.cached.adjs : null, oppAdjs);
    const tip = label === "?" ? tr("live.ratioUnknown", "Opponent iVi unknown")
      : label === "0" ? tr("live.ratioZero", "Opponent iVi is 0")
      : label === "--" ? tr("live.tierMuchWeaker", "Much weaker than you")
      : label === "-" ? tr("live.tierWeaker", "Weaker than you")
      : label === "≈" ? tr("live.tierEven", "About even with you")
      : label === "+" ? tr("live.tierStronger", "Stronger than you")
      : tr("live.tierMuchStronger", "Much stronger than you");
    const cls = label === "?" ? "lv-iv lv-nil" : "lv-iv";
    const num = label === "?" ? "?" : cellText(c, oppAdjs);
    return `<span class="${cls}" data-tip="${esc(tip)}">${num}</span>`;
  }
  /** Name (faction colour) + 💩; a long name is cut with … at the end. Uncached: Census K/D · KPM in the hover. */
  function nameHtml(p, tip, hs = "") {
    if (!p.named && p.pending) return `<span class="lv-pn"><span class="lv-name lv-pend"><bdi>…</bdi></span>${hs}</span>`; // #76: lookup in flight
    if (!p.named) return `<span class="lv-pn"><span class="lv-name lv-unk"><bdi>?</bdi></span>${hs}</span>`; // #80: no name found — never a raw #id
    return `<span class="lv-pn"><span class="lv-name fac-${p.faction || ""}" title="${esc(p.name + (tip || ""))}"><bdi>${esc(p.name)}</bdi></span>${poopFor(p.name)}${hs}</span>`;
  }
  /**
   * Owner t575u: one line = one player, everything at once (no flip), ONE shared column order for every line:
   *   [⏱️ time][name][iVi][🏃][🦁][🛡️][🪖|🚜][☠️][🪳] (t580u: 🪳 last; t590u order) — so the emojis line up down the whole overlay.
   * Owner t567u: not cached = all-empty emojis; the Census numbers stay in the name's hover.
   */
  // Owner 2026-10-26 (one icon + count): the tracked player's bounty, on
  // their own (centre) line's left slot — a streak shows as one coffin
  // plus its count (⚰️×3), and at 7 it flips to one money bag plus its
  // lives (💰×3), spent one per death (3 → 2 → 1 → gone). The assist
  // count sits under it in the same slot (🤝×N), small like the old
  // stopwatch that lived there.
  let bountyStreak = 0, bountyLives = 0;
  let meWeaponId = null; // latest kill's weapon id, shown under the centre name
  let assistN = 0; // assists since the last kill or death — a kill or a death hides it
  let killXpRefs = []; // [t, amount/base] for MY kill XP — the XP-multiplier estimate behind assist shares (capped, newest only)
  // Owner 2026-10-25: while the observed player is dead, the killed list
  // and their own name sit at 50% — a new kill brings them back to full.
  // Render-time flag, so it survives every re-render (bgPump included).
  let namesDim = false;
  function bountyHtml() {
    if (bountyLives > 0) return `<span class="lv-em">💰×${bountyLives}</span>`;
    if (bountyStreak > 0) return `<span class="lv-em">⚰️×${bountyStreak}</span>`;
    return "";
  }
  function assistHtml() {
    return assistN > 0 ? `<span class="lv-em">🤝×${assistN}</span>` : "";
  }
  function cells(p, isMe, r, hideWeapon = false) {
    const vals = p.cached || {};
    const tip = p.cached || isMe ? "" : ` · not in cache · K/D ${fmt(p.kd, 2)} · KPM ${fmt(p.kpm, 2)}`;
    const w = r ? weaponIcon(catalog, r.weapon) : null;
    // Owner 2026-10-26: weapons live under the tracked (centre) name only —
    // victim rows carry no weapon line. The bounty left the name cell for
    // the left slot (stopwatch's old place); the centre name keeps only
    // its latest kill's weapon, small and dim.
    let wn;
    if (isMe) {
      const mw = meWeaponId != null ? weaponIcon(catalog, meWeaponId) : null;
      wn = `<span class="lv-wn lv-wn-weapon">${mw ? esc(mw.name) : ""}</span>`;
    } else if (hideWeapon) {
      wn = "";
    } else {
      wn = `<span class="lv-wn">${w ? esc(w.name) : ""}</span>`;
    }
    // Owner 2026-10-28 (live iVi tiers + numbers): opponent rows show the
    // tier against the tracked player plus the raw iVi, in one cell; the
    // centre row keeps the raw number alone.
    const ivCells = isMe
      ? IVI.map((c) => `<td class="lv-ivc">${iviText(c, vals[c.id])}</td>`).join("")
      : IVI.map((c) => `<td class="lv-ivc">${tierCell(c, vals[c.id])}</td>`).join("");
    return `<td class="lv-nm"><span class="lv-nm2">${nameHtml(p, tip, hsHtml(r))}${wn}</span></td>${ivCells}`;
  }
  const blank = `<td class="lv-nm"></td><td class="lv-ivc"></td>`; // same box as a filled line, so the overlay never grows
  /**
   * Owner 2026-10-25: no weapon icon any more (its column is gone, the width went to the name column) — the weapon's
   * NAME sits under the player name (cells), and a headshot is a small custom mark after the name: a head with a
   * bullet in one side and out the other (inline SVG, no asset). On a victim line the weapon the tracked player
   * used, on the killer line the weapon that killed them. The headshot flag itself (classifyDeath is_headshot) is
   * untouched — only the free game-icons mark it used to draw is gone.
   */
  let catalog = null;
  fetch("assets/weapons/catalog.json", { cache: "force-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { catalog = j; sessDirty = true; if (j && me && (st.killer || st.victims.length)) render(); })
    .catch(() => {});
  const HS_TIP = tr("live.hs", "Headshot");
  const HS_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><line x1="0.5" y1="7" x2="15.5" y2="7" stroke="currentColor" stroke-width="1.2"/><circle cx="3.5" cy="7" r="1.4" fill="currentColor"/><path d="M12.5 4.5 15 2M12.5 9.5 15 12" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>`;
  function hsHtml(r) {
    return r && r.headshot ? `<span class="lv-hs2" role="img" aria-label="${esc(HS_TIP)}" data-tip="${esc(HS_TIP)}">${HS_SVG}</span>` : "";
  }
  /** Owner t562u juice: an upset = the winner's iVi percentile is ≥ UPSET_GAP points below the loser's → a short shake. */
  const UPSET_GAP = 50;
  const iviPct = (p) => { const c = IVI[0]; return p && p.cached ? goodOf(c, p.cached[c.id]) : null; };
  let shown = null; // the newest event that already played its entrance (a re-render must not replay it)
  let fresh = null;
  /** Owner t578u: emoji fill grows 0 → level over FILL_MS when a line first shows (or its stats arrive later: the key
   *  changes from "u" to "c"). Re-renders pass the time already played as a negative delay, so nothing restarts. */
  const FILL_MS = 10000; // owner t588u: 10 s (was 5 s)
  const fillStart = new Map(); // line key → when its fill started
  const NO_FILL = { cls: "", sty: "" };
  function fillIn(key) {
    const now = Date.now();
    if (!fillStart.has(key)) {
      fillStart.set(key, now);
      if (fillStart.size > 300) fillStart.delete(fillStart.keys().next().value); // oldest first
    }
    const played = now - fillStart.get(key);
    return played >= FILL_MS ? NO_FILL : { cls: " lv-fillin", sty: ` data-fk="${esc(key)}"` };
  }
  // Owner 2026-10-26: the stopwatches are gone from every row — the timer
  // bars carry timing now, and the centre's left slot holds the emoji
  // lines instead. (feedPush gaps stay in the model, unused on screen.)
  /** One opponent line: the killer above (lv-death) or a victim below (lv-kill). */
  function oppLine(r, where, extra = "") {
    const fi = extra ? NO_FILL : fillIn(`${r.opp}@${r.at}:${(people.get(r.opp) || {}).cached ? "c" : "u"}`);
    const p = people.get(r.opp) || { name: r.opp };
    const kill = r.last === "kill";
    const isNew = r === fresh;
    const wP = iviPct(kill ? me : p), lP = iviPct(kill ? p : me);
    const upset = isNew && wP != null && lP != null && lP - wP >= UPSET_GAP ? " lv-upset" : "";
    return `<tbody class="lv-ev lv-${where} lv-${r.last}${isNew ? " lv-new" : ""}${upset}${extra}${fi.cls}"${fi.sty}><tr><td class="lv-time"></td>${cells(p, false, r, where === "vic")}</tr></tbody>`;
  }
  const emptyLine = (where) => `<tbody class="lv-ev lv-${where} lv-empty"><tr><td class="lv-time"></td>${blank}</tr></tbody>`;
  function render() {
    if (!listEl) return;
    // Owner t575u: a fixed grid of 1 + 1 + VICTIM_LINES lines — killer above, the tracked player in the centre,
    // the players they killed below (newest on top). Empty slots keep their height, so the overlay never changes size.
    const cols = `<colgroup><col class="lv-c-time"><col class="lv-c-nm"><col class="lv-c-iv"></colgroup>`;
    const newest = st.lastEv || null;
    fresh = newest && newest !== shown ? newest : null;
    shown = newest;
    // owner 2026-10-26: a kill only dims the killer line to 15% — the old killer stays until the next death fills the slot again
    const atk = st.killer ? oppLine(st.killer, "atk") : st.gone ? oppLine(st.gone, "atk", " lv-dim") : emptyLine("atk");
    const fm = fillIn(`me:${me.cached ? "c" : "u"}`);
    const mid = `<tbody class="lv-ev lv-me${fm.cls}"${fm.sty}><tr><td class="lv-time">${bountyHtml()}${assistHtml()}</td>${cells(me, true)}</tr></tbody>`;
    const low = Array.from({ length: VICTIM_LINES }, (_, i) => (st.victims[i] ? oppLine(st.victims[i], "vic") : emptyLine("vic"))).join("");
    listEl.innerHTML = cols + atk + mid + low;
    listEl.classList.toggle("lv-dim-names", namesDim);
    collectMotion();
    startFills();
    wake();
  }
  const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  /**
   * Owner 2026-10-24: ONE ticker draws every moving part at FPS frames a second (LIVE_FPS 30; live.html?fps=60), and
   * sleeps when nothing moves. Per frame it only touches what changes: the solid picture's window while a line fills
   * (t578u/t588u, 10 s), the tier 2/3 halos' opacity/size (TIER_MOTION), and the gold shine's frame (SHINE).
   * Reduced motion: no ticker — final fills, steady halos, no shine.
   */
  const FPS = liveFps(new URLSearchParams(location.search).get("fps"));
  const FRAME_MS = 1000 / FPS;
  const fills = new Set(); // running fills: { u, sw, s, ih, from, to, t0, ms, glowLate }
  let halos = []; // tier ≥ 1 units on screen: { u, gl, tier, gw, op, sc }
  let shines = []; // gold units on screen: { el, off, last }
  let tickTimer = 0, tickAt = 0, frameDue = false, lastTick = 0;
  let maxOff = 0; // the last column's beat delay
  // ✨ halo switch (HALO_KEY / haloOn): a small button left of 🖥️ ⚙️ Settings; off hides halos + shine and stops the beat
  let halo = haloOn(new URLSearchParams(location.search).get("halo"), (() => { try { return localStorage.getItem(HALO_KEY); } catch { return null; } })());
  const haloBtn = document.createElement("button");
  haloBtn.type = "button";
  haloBtn.id = "lvHaloBtn";
  haloBtn.className = "lv-halo-btn";
  haloBtn.textContent = "✨";
  const syncHalo = () => {
    listEl.classList.toggle("lv-nohalo", !halo);
    haloBtn.setAttribute("aria-pressed", String(halo));
    const t = halo ? tr("live.haloOn", "✨ Halos on: rank glows and the gold shine. Click for no halos (lighter on slower PCs)") : tr("live.haloOff", "✨ Halos off (lighter on slower PCs). Click to show rank glows and the gold shine");
    haloBtn.title = t;
    haloBtn.setAttribute("aria-label", t);
  };
  haloBtn.addEventListener("click", () => {
    halo = !halo;
    try { localStorage.setItem(HALO_KEY, halo ? "1" : "0"); } catch { /* private mode: this page only */ }
    syncHalo();
    collectMotion();
    wake();
  });
  const roomBadgeEl = $("roomBadge"); // in the row with ⚙️ Settings, so the switch never adds a row
  if (roomBadgeEl && listEl) roomBadgeEl.insertAdjacentElement("beforebegin", haloBtn);
  if (listEl) syncHalo();
  function wake() {
    if (frameDue || !listEl || reduced()) return; // a frame is already on its way
    const now = performance.now();
    let wait = Math.max(0, lastTick + FRAME_MS - now - 2);
    if (!fills.size) {
      if (!halos.some((h) => h.tier >= 2)) return; // nothing moves: no frames at all
      wait = Math.max(wait, beatSleep(now, maxOff)); // between beats the overlay stands still
    }
    if (tickTimer) {
      if (now + wait >= tickAt - 1) return; // the sleep already ends soon enough
      clearTimeout(tickTimer); // a fill started while sleeping between beats: wake up sooner
    }
    tickAt = now + wait;
    tickTimer = setTimeout(() => { tickTimer = 0; frameDue = true; requestAnimationFrame(tick); }, wait);
  }
  /** After a render: which halos flare and which emojis shine (a wave along the line: each column a bit later).
   *  New halos get their current look at once, so a line drawn between beats already rests like the others. */
  function collectMotion() {
    halos = []; shines = []; maxOff = 0;
    for (const tb of listEl.querySelectorAll("tbody.lv-ev")) {
      [...tb.querySelectorAll(".lv-u")].forEach((u, ci) => {
        const tier = +((/ lv-g([123])\b/.exec(` ${u.className}`) || [])[1] || 0);
        if (!tier) return;
        const off = ci * BEAT.step; // the beat runs along the line, column by column
        maxOff = Math.max(maxOff, off);
        halos.push({ u, gl: u.querySelector(".lv-gl"), tier, off, gw: 1, op: "", sc: "" });
        if (tier === 3) shines.push({ el: u.querySelector(".lv-shn"), off, last: -1 });
      });
    }
    if (!halo) { halos = halos.filter((h) => h.tier < 2); shines = []; } // ✨ off: nothing to flare or shine
    if (reduced()) return;
    const now = performance.now();
    for (const h of halos) {
      if (!h.gl || h.tier < 2) continue;
      const { opacity, scale } = haloAt(h.tier, now, 1, h.off);
      h.op = opacity.toFixed(2); h.gl.style.opacity = h.op;
      h.sc = scale === 1 ? "" : `scale(${scale.toFixed(3)})`; h.gl.style.transform = h.sc;
    }
  }
  function tick() {
    const now = performance.now(); // not the frame's timestamp: some hosts hand out a stale one
    frameDue = false;
    lastTick = now;
    if (!listEl || reduced()) return;
    // 1) fills: the window moves down by (100 − f)% of the ink, the picture back up (no repaint)
    for (const a of fills) {
      if (!a.u.isConnected) { fills.delete(a); continue; }
      const k = Math.min(1, Math.max(0, (now - a.t0) / a.ms));
      const h = a.glowLate ? halos.find((x) => x.u === a.u) : null;
      if (k >= 1) {
        a.sw.style.transform = ""; a.s.style.transform = ""; // the static CSS position = the final fill
        if (h) h.gw = 1;
        fills.delete(a);
        continue;
      }
      // quarter-pixel steps: the slow end of the ease moves less than that per frame, so no new frame is drawn for it
      const y = Math.round((a.ih * (100 - (a.from + (a.to - a.from) * easeFill(k)))) / 25) / 4;
      if (y !== a.y) { a.y = y; a.sw.style.transform = `translateY(${y}px)`; a.s.style.transform = `translateY(${-y}px)`; }
      if (h) h.gw = glowIn(k);
    }
    // 2) halos: tier 1 steady, tier 2 flares on the beat, tier 3 flares harder + swells (writes only what changed)
    for (const h of halos) {
      if (!h.gl || !h.u.isConnected) continue;
      const { opacity, scale } = haloAt(h.tier, now, h.gw, h.off);
      const op = opacity.toFixed(2), sc = scale === 1 ? "" : `scale(${scale.toFixed(3)})`;
      if (op !== h.op) { h.op = op; h.gl.style.opacity = op === "1.00" ? "" : op; }
      if (sc !== h.sc) { h.sc = sc; h.gl.style.transform = sc; }
    }
    // 3) gold shine: a light band sweeps across the emoji on the beat, a wave along the line
    for (const sh of shines) {
      if (!sh.el) continue;
      const fr = shineFrame(now, sh.off);
      if (fr !== sh.last) { sh.last = fr; sh.el.style.setProperty("--sf", String(fr)); }
    }
    wake();
  }
  /** Move one unit's fill from level `from` to its own --f over `ms` (`played` ms already gone).
   *  glowLate (t578u/t588u): the tier halo stays off for the first 80% and fades in at the end. */
  function animateFill(u, from, ms, played = 0, glowLate = false) {
    const em = u.querySelector(".lv-em");
    const s = em && spriteInfo.get(em.dataset.e);
    if (!s) return;
    const to = +u.style.getPropertyValue("--f") || 0;
    const sw = em.querySelector(".lv-sw"), so = em.querySelector(".lv-s");
    for (const a of fills) if (a.u === u) fills.delete(a); // a newer fill replaces an older one
    const a = { u, sw, s: so, ih: s.ih, from, to, t0: performance.now() - played, ms, glowLate };
    fills.add(a);
    // first frame right away, so a new line never shows its final fill for a moment
    const k = Math.min(1, played / ms);
    const y = Math.round((s.ih * (100 - (from + (to - from) * easeFill(k)))) / 25) / 4;
    a.y = y;
    sw.style.transform = `translateY(${y}px)`;
    so.style.transform = `translateY(${-y}px)`;
    const h = glowLate ? halos.find((x) => x.u === u) : null;
    if (h) { h.gw = glowIn(k); h.gl.style.opacity = h.gw.toFixed(2); h.op = h.gw.toFixed(2); }
  }
  /** Owner t578u: lines that just appeared (tbody.lv-fillin, data-fk = their fill key) fill 0 → level over FILL_MS,
   *  continuing where they were (the time already played). Runs after every render and once the pictures are drawn. */
  function startFills() {
    if (!listEl || reduced()) return;
    const now = Date.now();
    for (const tb of listEl.querySelectorAll("tbody.lv-fillin")) {
      const played = now - (fillStart.get(tb.dataset.fk) || now);
      if (played >= FILL_MS) continue;
      for (const u of tb.querySelectorAll(".lv-u")) if (![...fills].some((a) => a.u === u)) animateFill(u, 0, FILL_MS, played, true);
    }
  }
  // Owner t546u: no skill graph in Live any more (it stays on the main page).

  // Owner 2026-10-25: trends REMOVED (sluggish 30 s buckets, no numbers) —
  // the live numbers (DPM, cash-out) carry the session now. The online
  // pill survives the removal, moved into the DPM row.
  // Owner 2026-10-25: online pill in the DPM row — green while the tracked
  // player is online, red while offline, grey until the first signal. Two
  // sources: the stream itself (any Death/GainExperience for them, or a
  // PlayerLogin/PlayerLogout event) and a 60 s poll of Census
  // characters_online_status — the stream alone only reports transitions,
  // so a player already online at page load would otherwise never turn
  // green. A failed poll leaves the state alone: red means offline, not
  // "fetch failed".
  const onlineEl = $("liveOnline"), onlineTextEl = $("liveOnlineText");
  let onlineState = "unknown";
  function setOnline(s) {
    if (s === onlineState || !onlineEl) return;
    onlineState = s;
    onlineEl.dataset.state = s;
    if (onlineTextEl) onlineTextEl.textContent = s === "online" ? tr("live.online", "Online") : s === "offline" ? tr("live.offline", "Offline") : "…";
  }
  async function pollOnline() {
    if (!me) return;
    try {
      const j = await getJson(`${CENSUS}characters_online_status/?character_id=${me.cid}`);
      const list = j && j.characters_online_status_list;
      const st = list && list[0] && list[0].online_status;
      if (st === "1") setOnline("online"); else if (st === "0") setOnline("offline");
    } catch { /* keep the last state */ }
    luckDirty = true; // 🎲 Live luck re-checks on the minute tick, even with no new kills
    sessDirty = true; // Live session values re-check too, so the KPM-based Brave moves with no new kills
  }
  setInterval(pollOnline, 60000);

  // Owner 2026-10-25: imaginary DPM under the feed — kills (+1000) and
  // assists (+500, via GainExperience) jump the value, exponential drain
  // pulls it back down. The engine is damage per second (dpsNow); the counter
  // shows damage per minute (× 60, one decimal), so a steady 1-kill-per-
  // minute pace averages 1000.0. The cash-out rides the same tick: the
  // ⚔️ iVi of every victim, summed, with the average per victim — the killer
  // (the top line) is not counted, for now. Every value is written only when
  // its text changed; the tick runs every 100 ms so the drain reads as a
  // drain, not steps, and a late-arriving victim iVi lands within 100 ms.
  const dpsEl = $("liveDpsVal");
  const dpsLabelEl = $("liveDpsLabel");
  const dpsBarEl = $("liveDpsBar"), dpsHoldBarEl = $("liveDpsHoldBar");
  let lastDeathLineW = "";
  const dbgEl = $("liveDbg");
  if ($("liveDpsLabel")) $("liveDpsLabel").textContent = tr("live.dps", "Damage");
  const cashAvgEl = $("liveCashAvgVal");
  if ($("liveCashAvgLabel")) $("liveCashAvgLabel").textContent = tr("live.cashAvg", "Enemy avg ivi");
  const luckEl = $("liveLuckVal");
  const luckChipsEl = $("liveLuckChips");
  if ($("liveLuckLabel")) $("liveLuckLabel").textContent = tr("live.luck", "🎲 Live luck");
  // Live session values (owner 2026-11-08): the values row + the per-value
  // picker (checkboxes, remembered on-device, all on by default — max
  // fidelity first, cut later). The 🎲 luck metric in the DPM row is picked here too.
  const SESS_PICK_KEY = "ps2elite_live_sess_pick";
  const SESS_IDS = ["kd", "inf", "apk", "zerg", "g", "pure", "luck"];
  const SESS_LABELS = {
    kd: ["live.sessKd", "☠️ K/D"], inf: ["live.sessInf", "🪖 Infantry"],
    apk: ["live.sessApk", "🤝 Assists"], zerg: ["live.sessZerg", "🪳 Zerg"], g: ["live.sessG", "🌈 G"], pure: ["live.sessPure", "🧼 Pure"],
  };
  const sessLabel = (id) => tr(SESS_LABELS[id][0], SESS_LABELS[id][1]);
  let sessPick = { kd: true, inf: true, apk: true, zerg: true, g: true, pure: true, luck: true };
  try {
    const saved = JSON.parse(localStorage.getItem(SESS_PICK_KEY) || "null");
    if (saved && typeof saved === "object") for (const id of SESS_IDS) if (typeof saved[id] === "boolean") sessPick[id] = saved[id];
  } catch { /* keep the defaults */ }
  const sessValsEl = $("liveSessVals");
  const sessValEls = {};
  if (sessValsEl) {
    for (const id of ["kd", "inf", "apk", "zerg", "g", "pure"]) {
      const s = document.createElement("span");
      s.className = "live-metric";
      s.dataset.sess = id;
      s.textContent = `${sessLabel(id)} –`;
      sessValsEl.appendChild(s);
      sessValEls[id] = s;
    }
  }
  function applySessPick() {
    for (const id of ["kd", "inf", "apk", "zerg", "g", "pure"]) {
      const el = sessValEls[id];
      if (el) el.style.display = sessPick[id] ? "" : "none";
    }
    const luckMetric = luckEl && luckEl.closest ? luckEl.closest(".live-metric") : null;
    if (luckMetric) luckMetric.style.display = sessPick.luck ? "" : "none";
    if (sessValsEl) sessValsEl.style.display = ["kd", "inf", "apk", "zerg", "g", "pure"].some((id) => sessPick[id]) ? "" : "none";
  }
  const pickEl = $("liveSessPick");
  if (pickEl) {
    for (const box of pickEl.querySelectorAll("input[data-sess]")) {
      const id = box.dataset.sess;
      if (id in sessPick) box.checked = sessPick[id];
      box.addEventListener("change", () => {
        sessPick[id] = box.checked;
        try { localStorage.setItem(SESS_PICK_KEY, JSON.stringify(sessPick)); } catch { /* private mode */ }
        applySessPick();
      });
    }
  }
  applySessPick();
  // Owner 2026-10-26 (session-adaptive scale): the bar's full point fits
  // the player's own pace twice over — a floor from their estimated DPM
  // (twice estDPM from adjs via the KPM regression, kills + assists damage
  // at median share; unknown adjs fall back to the old fixed point, two
  // fresh spikes at current τ), and above it the session itself: 1.5× the
  // session's own average DPM so far (total damage over wall-clock minutes
  // since the first spike — a burst barely moves an average over minutes,
  // so it can't stretch the scale). At your session average you read ~67%;
  // to pin you must sustain 1.5× that average, and sustaining it raises the
  // average, which raises full — the bar unpins itself. τ still only decays
  // the number, it never sets the scale. The ticks mark the average player
  // and the 90th percentile on the track; they slide left as the session
  // heats up and full grows.
  const DPM_TICK_AVG = 514, DPM_TICK_P90 = 1393;
  const estDpm = (adjs) => (0.385 + 0.000623 * adjs) * 1170;
  const dpmFull = () => {
    const a = me && me.cached && me.cached.adjs;
    const floor = Number.isFinite(a) ? Math.max(1000, 2 * estDpm(a)) : 120000 / (dpmTauMs / 1000);
    let avg = 0;
    if (dpsEvents.length >= 2) {
      const mins = (Date.now() - dpsEvents[0].t) / 60000;
      if (mins >= 1) avg = dpsEvents.reduce((s, e) => s + e.dmg, 0) / mins;
    }
    return Math.max(floor, 1.5 * avg);
  };
  const tickAvgEl = $("liveDpmTickAvg"), tickP90El = $("liveDpmTickP90");
  if (tickAvgEl) tickAvgEl.title = tr("live.dpmTickAvg", "Average player: {v} DPM", { v: DPM_TICK_AVG });
  if (tickP90El) tickP90El.title = tr("live.dpmTickP90", "90th percentile: {v} DPM", { v: DPM_TICK_P90 });
  const dpsEvents = [];
  // Owner 2026-10-25 (elite combat damage meter): the two holds. deathTimes
  // holds every death's event time; timeDebtMs is the total frozen time
  // excised from the decay clock; freezeStart/freezeFor is the active
  // post-death freeze (freezeStart 0 = none). A spike (kill or assist)
  // lifts the freeze, excising only the frozen time up to the average
  // spawn run — a spike after the average expired excises exactly the
  // average, never more, so the clock continues where it froze.
  let deathTimes = [], timeDebtMs = 0, freezeStart = 0, freezeFor = 0;
  const spikeTimes = () => dpsEvents.map((e) => e.t);
  const liftFreeze = (at) => { if (freezeStart) { timeDebtMs += Math.min(Math.max(0, at - freezeStart), freezeFor); freezeStart = 0; freezeFor = 0; } };
  const cashKills = []; // one per kill: { cid, iv } — iv null until the victim's iVi is known
  // Owner 2026-10-26 (session trace-back line): everything needed to read
  // adj iVi back, in one pastable line — duration from the first event
  // this page saw, session kills and deaths across all runs, session Σ
  // and avg. Session-only like the pot and history: a reload restarts
  // it, and the line hides until the first event, so a reload is visible
  // as the duration resetting to zero.
  let sessionStartMs = 0, sessionDeaths = 0, lastSession = "", lastStream = "";
  const sessionEl = $("liveSession");
  const streamKdEl = $("liveStreamKd"), streamSesEl = $("liveStreamSession");
  const sessionDur = (ms) => { const s = Math.floor(ms / 1000); if (s < 60) return `${s}s`; const m = Math.floor(s / 60); if (m < 60) return `${m}m`; return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`; };
  // Owner 2026-10-26: DPM decay τ locked at 60 s, adjuster hidden — the
  // owner tried values live and settled on 60. A kill spikes to 1000;
  // the steady pace average (1 KPM → 1000) does not depend on τ.
  let dpmTauMs = 60000;
  // Owner 2026-10-26 (share): one tap copies a Messenger-ready block — the
  // watch link (the target's name in the URL, so the recipient follows the
  // same session) plus the current numbers, cash-out first, then DPM.
  const shareEl = $("liveShare");
  if (shareEl) {
    shareEl.textContent = tr("live.share", "Share");
    shareEl.addEventListener("click", async () => {
      const dpm = dpsEvents.length < 3 ? "–" : (dpsEl ? dpsEl.textContent : "–");
      const text = `${target} live: ${location.origin}${location.pathname}?names=${encodeURIComponent(target)}\nEnemy avg ivi ${cashAvgEl ? cashAvgEl.textContent : "–"} · Damage ${dpm}`;
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch {}
      if (!ok) {
        try {
          const ta = document.createElement("textarea");
          ta.value = text; ta.readOnly = true; ta.style.position = "fixed"; ta.style.opacity = "0";
          document.body.appendChild(ta); ta.select();
          ok = document.execCommand("copy");
          ta.remove();
        } catch { ok = false; }
      }
      if (ok) { shareEl.textContent = "✓"; setTimeout(() => { shareEl.textContent = tr("live.share", "Share"); }, 2000); }
    });
  }
  // Owner 2026-10-26 (streamer mode): one tap switches the page to the
  // chromakey overlay — same class ?stream=1 adds at load, so the session
  // (meter, pot, history) survives the switch, no reload. The URL gains
  // stream=1 so a refresh or a restored tab stays in overlay mode. There
  // is deliberately NO button back: to leave, drop stream=1 from the URL.
  // Sounds speed up 1.3× in overlay mode.
  const streamBtn = $("liveStreamBtn");
  if (streamBtn) {
    streamBtn.textContent = tr("live.streamer", "Streamer mode");
    streamBtn.addEventListener("click", () => {
      document.body.classList.add("live-stream");
      setSfxRate(1.3);
      try {
        const u = new URL(location.href);
        u.searchParams.set("stream", "1");
        history.replaceState(null, "", u);
      } catch {}
    });
  }
  // Owner 2026-10-30 (overlay launcher): one tap copies the Windows line
  // for this page's overlay — prefilled with the tracked name, editable
  // (a Chromium in another folder), Edge first (owner's browser). The
  // field itself is setup UI: live.css hides it in stream mode.
  const launchLabel = $("liveLaunchLabel"), launchCmd = $("liveLaunchCmd"), launchCopy = $("liveLaunchCopy");
  const launchEdge = $("liveLaunchEdge"), launchChrom = $("liveLaunchChromium");
  if (launchCmd && launchCopy) {
    if (launchLabel) launchLabel.textContent = tr("live.launchLabel", "Overlay launcher (Windows)");
    const launchHint = $("liveLaunchHint");
    if (launchHint) launchHint.textContent = tr("live.launchHint", "Save as a .bat file and double-click it. The overlay opens in its own window, with background throttling and tab discard switched off.");
    let launchBrowser = "edge";
    const paintLaunch = () => {
      launchCmd.value = launchLine(launchBrowser, target, location.origin, location.pathname);
      if (launchEdge) launchEdge.setAttribute("aria-pressed", String(launchBrowser === "edge"));
      if (launchChrom) launchChrom.setAttribute("aria-pressed", String(launchBrowser === "chromium"));
    };
    if (launchEdge) launchEdge.addEventListener("click", () => { launchBrowser = "edge"; paintLaunch(); });
    if (launchChrom) launchChrom.addEventListener("click", () => { launchBrowser = "chromium"; paintLaunch(); });
    launchCopy.textContent = tr("live.launchCopy", "Copy");
    launchCopy.addEventListener("click", async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(launchCmd.value); ok = true; } catch {}
      if (!ok) {
        try { launchCmd.select(); ok = document.execCommand("copy"); } catch { ok = false; }
      }
      if (ok) { launchCopy.textContent = "✓"; setTimeout(() => { launchCopy.textContent = tr("live.launchCopy", "Copy"); }, 2000); }
    });
    paintLaunch();
  }
  // Owner 2026-11-06 (OBS clip trigger): when the current run's Σ victim
  // iVi reaches the hand-editable threshold, save the OBS replay buffer
  // once (obs-clip.mjs). Off by default; threshold, URL, enable flag and
  // password live in localStorage on this device only — the password is
  // never in the code. The block itself is setup UI (live.css hides it in
  // stream mode) but the trigger keeps running there. maybeFireObsClip is
  // called from the kill commit AND from bgPump when a late iVi lands, so
  // a slow victim lookup can't miss the clip; the fired flag resets when
  // the run banks.
  const OBS_CLIP_THRESHOLD_KEY = "ps2_live_obs_clip_threshold";
  const OBS_CLIP_ENABLED_KEY = "ps2_live_obs_clip_enabled";
  const OBS_CLIP_URL_KEY = "ps2_live_obs_clip_url";
  const OBS_CLIP_PASSWORD_KEY = "ps2_live_obs_clip_password";
  const obsClip = createObsClipTrigger();
  const obsClipStatusEl = $("liveObsClipStatus");
  const obsClipThresholdEl = $("liveObsClipThreshold");
  const obsClipEnableEl = $("liveObsClipEnable");
  const obsClipUrlEl = $("liveObsClipUrl");
  const obsClipPasswordEl = $("liveObsClipPassword");
  const paintObsClipStatus = (state) => {
    if (!obsClipStatusEl) return;
    if (state === "saved") { obsClipStatusEl.textContent = tr("live.obsClipSaved", "OBS: clip saved ✓"); return; }
    if (!obsClipEnableEl || !obsClipEnableEl.checked) { obsClipStatusEl.textContent = tr("live.obsClipOff", "OBS clip off"); return; }
    obsClipStatusEl.textContent = state === "connected" ? tr("live.obsClipConnected", "OBS: connected")
      : state === "connecting" ? tr("live.obsClipConnecting", "OBS: connecting…")
      : state === "failed" ? tr("live.obsClipFailed", "OBS: save failed")
      : tr("live.obsClipDisconnected", "OBS: not connected");
  };
  const obsClipClient = new ObsClipClient({
    onStatus: (s) => { paintObsClipStatus(s === "connected" ? "connected" : s === "connecting" ? "connecting" : "disconnected"); },
  });
  const maybeFireObsClip = () => {
    if (!obsClipEnableEl || !obsClipEnableEl.checked) return;
    if (!obsClipClient.isConnected()) return;
    if (!obsClip.evaluate(cashKills.map((e) => e.iv))) return;
    obsClipClient.saveReplayBuffer().then(() => {
      paintObsClipStatus("saved");
      setTimeout(() => paintObsClipStatus(obsClipClient.isConnected() ? "connected" : "disconnected"), 3000);
    }, () => {
      obsClip.undoFire(); // a failed save does not spend the run — the next kill can retry
      paintObsClipStatus("failed");
    });
  };
  const obsClipConnect = () => {
    const url = (obsClipUrlEl && obsClipUrlEl.value.trim()) || OBS_CLIP_DEFAULT_URL;
    obsClipClient.connect(url, obsClipPasswordEl ? obsClipPasswordEl.value : "").catch(() => { paintObsClipStatus("disconnected"); });
  };
  if (obsClipThresholdEl) {
    try { obsClip.setThreshold(parseObsClipThreshold(localStorage.getItem(OBS_CLIP_THRESHOLD_KEY))); } catch {}
    obsClipThresholdEl.value = String(obsClip.threshold);
    obsClipThresholdEl.addEventListener("change", () => {
      obsClip.setThreshold(parseObsClipThreshold(obsClipThresholdEl.value, obsClip.threshold));
      obsClipThresholdEl.value = String(obsClip.threshold);
      try { localStorage.setItem(OBS_CLIP_THRESHOLD_KEY, String(obsClip.threshold)); } catch {}
      maybeFireObsClip(); // a lowered threshold can fire on the run already banked so far
    });
  }
  if (obsClipEnableEl) {
    try { obsClipEnableEl.checked = localStorage.getItem(OBS_CLIP_ENABLED_KEY) === "on"; } catch {}
    obsClipEnableEl.addEventListener("change", () => {
      try { localStorage.setItem(OBS_CLIP_ENABLED_KEY, obsClipEnableEl.checked ? "on" : "off"); } catch {}
      if (obsClipEnableEl.checked) obsClipConnect();
      else { obsClipClient.disconnect(); paintObsClipStatus("off"); }
    });
  }
  if (obsClipUrlEl) {
    try { const saved = localStorage.getItem(OBS_CLIP_URL_KEY); if (saved) obsClipUrlEl.value = saved; } catch {}
    obsClipUrlEl.addEventListener("change", () => {
      try { localStorage.setItem(OBS_CLIP_URL_KEY, obsClipUrlEl.value.trim()); } catch {}
      if (obsClipEnableEl && obsClipEnableEl.checked) obsClipConnect();
    });
  }
  if (obsClipPasswordEl) {
    try { const saved = localStorage.getItem(OBS_CLIP_PASSWORD_KEY); if (saved) obsClipPasswordEl.value = saved; } catch {}
    obsClipPasswordEl.addEventListener("change", () => {
      try { localStorage.setItem(OBS_CLIP_PASSWORD_KEY, obsClipPasswordEl.value); } catch {}
      if (obsClipEnableEl && obsClipEnableEl.checked) obsClipConnect();
    });
  }
  paintObsClipStatus("off");
  if (obsClipEnableEl && obsClipEnableEl.checked) obsClipConnect();
  // Owner 2026-10-27 (live voice): the Oracle's speech (voice.js say)
  // reads each kill/death opponent's name with the iVi ratio after it.
  // One tap on 🔊/🔇 mutes; default on, like the sounds. Speech is
  // separate from the blips: muting one never mutes the other.
  const VOICE_KEY = "ps2_live_voice";
  const voiceOn = () => { try { return localStorage.getItem(VOICE_KEY) !== "off"; } catch { return true; } };
  const setVoiceOn = (on) => { try { localStorage.setItem(VOICE_KEY, on ? "on" : "off"); } catch { /* ignore */ } };
  const voiceBtn = $("liveVoiceBtn");
  const paintVoice = () => {
    if (!voiceBtn) return;
    const on = voiceOn();
    voiceBtn.textContent = on ? "🔊" : "🔇";
    const t = on ? tr("live.voiceOn", "Voice on — click to mute") : tr("live.voiceOff", "Voice off — click to speak names");
    voiceBtn.title = t; voiceBtn.setAttribute("aria-label", t); voiceBtn.setAttribute("aria-pressed", on ? "true" : "false");
  };
  if (voiceBtn) { voiceBtn.addEventListener("click", () => { setVoiceOn(!voiceOn()); paintVoice(); }); paintVoice(); }
  // Owner 2026-10-28 (SFX mute button): the blips have their own toggle next to the voice button — muting one never mutes the other. Stored per device in ps2_sfx (default on), same store the sounds already read.
  const sfxBtn = $("liveSfxBtn");
  const paintSfx = () => {
    if (!sfxBtn) return;
    const on = sfxEnabled();
    sfxBtn.textContent = on ? "🔔" : "🔕";
    const t = on ? tr("live.sfxOn", "Sound effects on — click to mute") : tr("live.sfxOff", "Sound effects off — click to unmute");
    sfxBtn.title = t; sfxBtn.setAttribute("aria-label", t); sfxBtn.setAttribute("aria-pressed", on ? "true" : "false");
  };
  if (sfxBtn) { sfxBtn.addEventListener("click", () => { setSfxEnabled(!sfxEnabled()); paintSfx(); }); paintSfx(); }
  /** Speak one feed event: the opponent's name, then the tier's voice line ("Bhorn, giant down"). Unknown iVi speaks the "?" line ("name, unknown"); a "#id" name is never spoken. Lines come from the Voice lines panel (localStorage) or the defaults. */
  const readVoiceLines = () => { try { const j = JSON.parse(localStorage.getItem("ps2_live_voice_lines") || "{}"); return j && typeof j === "object" ? j : {}; } catch { return {}; } };
  // Owner 2026-10-28 (queued speech): a commit whose tier is still unknown queues its line — when the stats land (bgPump, or a centre refresh), the tier speaks then instead of never. One entry per player: the tier is per-player, so a second commit while uncached would only repeat the same line. Entries wait until their tier is known; a voice-off drain drops them silently.
  const pendingSpeech = new Map();
  const drainPendingSpeech = () => {
    for (const p of pendingSpeech.keys()) {
      const label = tierLabel(me && me.cached ? me.cached.adjs : null, p.cached ? p.cached.adjs : null);
      if (label === "?") continue;
      pendingSpeech.delete(p);
      if (!voiceOn() || !p.name || p.name.startsWith("#")) continue;
      const line = tierVoiceLine(label, readVoiceLines());
      if (line) say(`${p.name}, ${line}`);
    }
  };
  const speakTier = (p) => {
    if (!voiceOn() || !p || !p.name || p.name.startsWith("#")) return;
    const label = tierLabel(me && me.cached ? me.cached.adjs : null, p.cached ? p.cached.adjs : null);
    if (label === "?" && !p.cached) pendingSpeech.set(p, true);
    const line = tierVoiceLine(label, readVoiceLines());
    say(line ? `${p.name}, ${line}` : p.name);
  };
  // Owner 2026-10-28 (voice lines panel): 7 prefilled fields, one per tier plus the zero and unknown lines — the phrase spoken after the name. Stored per device; an emptied field falls back to its default.
  const voiceLinesEl = document.getElementById("liveVoiceLines");
  if (voiceLinesEl) {
    const titleEl = document.getElementById("liveVoiceLinesTitle");
    if (titleEl) titleEl.textContent = tr("live.voiceLines", "Voice lines");
    const hintEl = document.getElementById("liveVoiceLinesHint");
    if (hintEl) hintEl.textContent = tr("live.voiceLinesHint", "Spoken after the name; an emptied field uses the default line.");
    const paintVoiceLines = () => {
      const ov = readVoiceLines();
      voiceLinesEl.querySelectorAll(".live-voice-line").forEach((inp) => { const t = inp.dataset.tier; inp.value = (ov[t] && ov[t].trim()) ? ov[t] : TIER_VOICE_LINES[t]; });
    };
    voiceLinesEl.querySelectorAll(".live-voice-line").forEach((inp) => inp.addEventListener("input", () => {
      const ov = readVoiceLines();
      const v = inp.value.trim();
      if (v) ov[inp.dataset.tier] = v; else delete ov[inp.dataset.tier];
      try { localStorage.setItem("ps2_live_voice_lines", JSON.stringify(ov)); } catch { /* private mode: the line still works for this session */ }
    }));
    paintVoiceLines();
  }
  // Owner 2026-10-28: no manual tier checker — checking is automatic. Every feed row already computes its tier against the tracked player (centre row), so a typed name would only repeat what the feed shows.
  // Owner 2026-10-25: a sub-0 victim pays 0, never a negative — the pot
  // is a currency, and a kill cannot subtract from it. The feed's iVi
  // cell still shows the victim's real (negative) adjs; only the reward
  // is floored. Unknown (null) stays unknown, never counted as 0.
  // Owner 2026-10-25: the +34% boost trial — every reward is ×1.34, rounded, at this one choke point (live pot,
  // average, and banked history all scale together; the feed's iVi column still shows the unboosted value, and
  // the formula's +34% suffix says the parts are boosted). A floored 0 stays 0 (0 × 1.34 = 0).
  const CASH_BOOST_PCT = 34;
  const cashIv = (p) => (p && p.cached && Number.isFinite(p.cached.adjs) ? Math.round(Math.max(0, p.cached.adjs) * (1 + CASH_BOOST_PCT / 100)) : null);
  let lastDps = "", lastDpsLabel = null, lastCash = "", lastDbg = "", lastSpikeEff = null, lastScale = 0; // null so the first tick clears the init "Damage" label during warm-up
  // Owner 2026-10-26 (DPM row bars): each meter line carries a bar under
  // its text — DPM glows and grows with the shown value (full = the
  // session-adaptive scale, dpmFull), hold/combat bars are value-proportional
  // (full = 60 s) and shrink as their seconds fall. Writes go through
  // this guard so a steady value writes once.
  const barState = { dpm: "", hold: "" };
  const setBar = (el, key, pct) => { if (el && barState[key] !== pct) { el.style.width = pct; barState[key] = pct; } };
  const dpmBarPct = (v) => `${Math.min(100, Math.max(0, (v / dpmFull()) * 100)).toFixed(1)}%`;
  // Owner 2026-10-25 (gas-counter scroll): each kill/assist after the
  // meter starts queues one scroll — its own DPM jump at the τ of the
  // moment — and scrolls play one by one, 700 ms each, ease-in (slow
  // start, speeding up). While a scroll plays, the tick leaves the
  // number alone; when the queue is empty the tick eases the shown
  // value toward the true one instead of snapping, so decay and
  // post-scroll reconcile read as a gentle roll, never a jump. Deaths
  // never enqueue: the engine freezes at once, but the frozen number
  // only shows once the spinners ahead have played — the hold waits
  // its turn without any extra machinery, and simultaneous deaths just
  // re-freeze the same clock (settle + restart, banking guarded), so
  // nothing stacks.
  const SCROLL_MS = 700;
  let scrollQ = [], scrollJob = null, shownDps = null;
  function startScroll() {
    if (scrollJob || !scrollQ.length || shownDps === null) return;
    const delta = scrollQ.shift();
    scrollJob = { from: shownDps, to: shownDps + delta, start: performance.now() };
    const step = (now) => {
      if (!scrollJob) return;
      const p = Math.min(1, (now - scrollJob.start) / SCROLL_MS);
      const v = scrollJob.from + (scrollJob.to - scrollJob.from) * easeInQuad(p);
      shownDps = v;
      if (dpsEl) dpsEl.textContent = v.toFixed(1);
      setBar(dpsBarEl, "dpm", dpmBarPct(v));
      if (p < 1) requestAnimationFrame(step);
      else scrollJob = null;
    };
    requestAnimationFrame(step);
  }
  // Owner 2026-10-26 (idle note): the waiting line is set once on open and
  // only clears on the first kill or death, so an offline name sits on it
  // forever. After 10 silent minutes the tick swaps it for a note that the
  // character may be offline or idle — never a definitive offline, a live
  // player can go quiet too. Write-on-change: setState rewrites innerHTML
  // every call, so the guard keeps the tick cheap and the dot blinking.
  const IDLE_AFTER_MS = 600000;
  let idleShown = false;
  // Live session values (owner 2026-11-08): raw, no rounding — every value is
  // the session's own number, so it moves with each kill, death and assist.
  // Below the 10-kill floor every value is "–" with the same tip.
  function renderSessVals() {
    if (!sessValsEl) return;
    const sKills = cashKills.length + cashHist.reduce((a, h) => a + (h.kills || 0), 0);
    const ready = sessionReady(sKills);
    const myIvi = me && me.cached && me.cached.adjs;
    const mins = sessionStartMs ? (Date.now() - sessionStartMs) / 60000 : 0;
    const started = sKills >= 1;
    // Lifetime anchors (owner 2026-11-08, W=100): the values start at the
    // lifetime numbers and creep with each fight — no waiting for a window.
    // The "100" is just the anchor weight, not a threshold. ranks inf is a %.
    const c = me && me.cached;
    const lifeKd = c && Number.isFinite(c.rkd) ? c.rkd : null;
    const lifeInf = c && Number.isFinite(c.inf) ? c.inf / 100 : null;
    const lifeApk = c && Number.isFinite(c.apk) ? c.apk : null;
    const lifeZerg = c && Number.isFinite(c.zerg) ? c.zerg : null;
    // G anchor (owner 2026-12-22): the exact All players G (gExact), the
    // same value the Pure rank anchors on, not a floored-percentile read
    // of the lifetime numbers (that read 92.15 for a stored 4.12).
    const lifeG = c && Number.isFinite(c.gExact) ? c.gExact : null;
    const kd = sessionKd(sKills, sessionDeaths);
    const inf = sessionInf(sessWeapons, catalog);
    const apk = sessionApk(sessAssists, sKills);
    const infl = sessionInflation(myIvi, sessFights);
    const brave = sessionBrave(sKills, sessionDeaths, mins, sessFights);
    const zerg = sessionZerg(sessTp, infl, apk);
    const kdPct = kd != null && pools.rkd ? percentileOf(pools.rkd, kd) / 100 : null;
    const bravePct = brave != null && pools.pvs ? percentileOf(pools.pvs, brave) / 100 : null;
    const g = sessionG(kdPct, bravePct);
    // Anchored values (shown from the first kill when the anchor exists);
    // without an anchor, the plain session value, floored at 10 kills.
    // 🪳 Zerg and 🌈 G are blends (the session score, weighted by kills).
    const aKd = started && lifeKd != null ? anchorValue(lifeKd, sKills, sessionDeaths) : null;
    const aInf = started && lifeInf != null ? anchorValue(lifeInf, inf ? inf.foot : 0, inf ? inf.total : 0) : null;
    const aApk = started && lifeApk != null ? anchorValue(lifeApk, sessAssists, sKills) : null;
    const aZerg = started && lifeZerg != null ? anchorValue(lifeZerg, zerg != null ? zerg * sKills : 0, sKills) : null;
    // G holds the lifetime value at rest and while the session G is
    // null (no slope yet), never decaying toward 0 (anchoredG).
    const aG = anchoredG(lifeG, g, sKills);
    // Pure rank (owner 2026-12-22): live Pure from the lifetime iVi base
    // with the anchored Zerg and the anchored G above (aG, exact lifetime
    // G nudged by the like-for-like session G). Before the first kill the
    // live Pure is the stored Pure, so the two ranks read exactly as the
    // All players table sorted by Pure on his server; each kill nudges
    // Zerg and G and the ranks cross the stored field. Other players stay
    // at stored Pure.
    const pureLive = c ? livePure(Number.isFinite(c.adjs0) ? c.adjs0 : c.adjs, aZerg != null ? aZerg : lifeZerg, aG) : null;
    const pureField = pureFields && c && c.srv ? pureFields.get(c.srv) : null;
    const pureSlug = me && me.name ? slugKey(me.name) : null;
    const srvRank = pureField ? pureRankIn(pureField.all, pureLive, me.name, pureSlug) : null;
    const facField = pureField && c && c.faction ? pureField.byFaction.get(c.faction) : null;
    const facRank = facField ? pureRankIn(facField, pureLive, me.name, pureSlug) : null;
    const few = tr("live.sessFew", "Too few session kills yet — the numbers show after {n} kills.", { n: SESS_MIN_KILLS });
    const vals = {
      kd: { v: aKd != null ? aKd : (ready ? kd : null), anchored: aKd != null, tip: aKd != null ? tr("live.sessKdTip", "Lifetime K/D {life}, nudged by this session ({kills} kills, {deaths} deaths). Anchored — each fight moves it a little. Raw, no rounding.", { life: sessText(lifeKd), kills: sKills, deaths: sessionDeaths }) : ready ? tr("live.sessKdTipPlain", "Kills ÷ deaths this session: {kills} ÷ {deaths}. Raw, no rounding.", { kills: sKills, deaths: sessionDeaths }) : few },
      inf: { v: aInf != null ? aInf : (ready && inf ? inf.share : null), anchored: aInf != null, tip: aInf != null ? tr("live.sessInfTip", "Lifetime Infantry {life}%, nudged by this session ({foot} foot of {total} classified kills). Vehicle seats, MANA turrets and Glaive are not foot. Anchored — each fight moves it a little. Raw, no rounding.", { life: sessText(lifeInf * 100), foot: inf ? inf.foot : 0, total: inf ? inf.total : 0 }) : ready ? tr("live.sessInfTipPlain", "Foot kills ÷ classified kills this session: {foot} of {total}. Vehicle seats, MANA turrets and Glaive are not foot. Raw, no rounding.", { foot: inf ? inf.foot : 0, total: inf ? inf.total : 0 }) : few },
      apk: { v: aApk != null ? aApk : (ready ? apk : null), anchored: aApk != null, tip: aApk != null ? tr("live.sessApkTip", "Lifetime Assists {life}, nudged by this session ({assists} assists ÷ {kills} kills). Same assist XP ids as 🤝 Assists. Anchored — each fight moves it a little. Raw, no rounding.", { life: sessText(lifeApk), assists: sessAssists, kills: sKills }) : ready ? tr("live.sessApkTipPlain", "Assists ÷ kills this session: {assists} ÷ {kills}. Same assist XP ids as 🤝 Assists. Raw, no rounding.", { assists: sessAssists, kills: sKills }) : few },
      zerg: { v: aZerg != null ? aZerg : (ready ? zerg : null), anchored: aZerg != null, tip: aZerg != null ? tr("live.sessZergTip", "Lifetime 🪳 Zerg {life}, nudged by this session's 🪳 Zerg. Session Zerg is the lower of session Inflation (your iVi ÷ the mean iVi of the enemies you met) and session Assists, ranked in the population pools. No revive data this session. Anchored — each fight moves it a little. Raw, no rounding.", { life: sessText(lifeZerg) }) : ready ? tr("live.sessZergTipPlain", "Session 🪳 Zerg: the lower of session Inflation (your iVi ÷ the mean iVi of the enemies you met) and session Assists, ranked in the population pools. No revive data this session. Raw, no rounding.") : few },
      pure: { v: srvRank, text: srvRank == null ? null : `#${srvRank}` + (facRank != null ? ` · ${String(c.faction).toUpperCase()} #${facRank}` : ""), tip: srvRank == null ? tr("live.sessPureTipNone", "No 🧼 Pure rank: the stored Pure needs a known 🪳 Zerg and a server on file.") : tr("live.sessPureTip", "🧼 Pure {pure}: #{srv} on your server{fac}. Live Pure is your lifetime iVi with the anchored 🪳 Zerg and the anchored 🌈 G (the All players G, nudged by this session; high Brave lowers G), so each kill moves it a little. Everyone else stays at their stored Pure from the All players table.", { pure: sessText(pureLive), srv: srvRank, fac: facRank != null ? `, #${facRank} in your faction` : "" }) },
      g: { v: aG != null ? aG : (ready ? g : null), anchored: aG != null, tip: aG != null ? tr("live.sessGTip", "Lifetime 🌈 G {life} (the All players value), nudged by this session's 🌈 G. Session G is (share beaten on K/D) x (share beaten on low Brave) x 100, the lifetime formula on session numbers: high Brave lowers G. Session Brave is the lifetime Brave formula on this session's fights. Anchored, each fight moves it a little. Raw, no rounding.", { life: sessText(lifeG) }) : ready ? tr("live.sessGTipPlain", "Session 🌈 G: (share beaten on K/D) x (share beaten on low Brave) x 100, the lifetime formula on session numbers: high Brave lowers G. Session Brave is the lifetime Brave formula on this session's fights. Raw, no rounding.") : few },
    };
    for (const id of ["kd", "inf", "apk", "zerg", "g", "pure"]) {
      const el = sessValEls[id];
      if (!el) continue;
      const v = vals[id].v;
      const text = id === "pure" ? `${sessLabel(id)} ${vals.pure.text != null ? vals.pure.text : "–"}` : id === "inf" ? `${sessLabel(id)} ${v != null ? sessText(v * 100) + "%" : "–"}` : `${sessLabel(id)} ${sessText(v)}`;
      if (el.textContent !== text) el.textContent = text;
      el.title = vals[id].tip;
    }
  }

  function dpsTick() {
    if (!st.lastEv && openedAt && !idleShown && Date.now() - openedAt >= IDLE_AFTER_MS) {
      setState(`<span class="live-dot">●</span> ${tr("live.idleNote", "No kills or deaths in the last {min} min — this character may be offline or idle.", { min: 10 })}`, "on");
      idleShown = true;
    }
    // Owner 2026-10-25 (elite combat damage meter): the decay clock.
    // A freeze lifts by itself once the average spawn run elapses (the
    // average is excised, the rest counts normally); while frozen, effNow
    // stands still, so the meter holds its death value. On any lift the
    // clock continues exactly where it froze — no jump either way — and
    // the global hold flattens the whole meter through the player's own
    // average gap after the latest spike before τ drains it.
    if (freezeStart && Date.now() >= freezeStart + freezeFor) { timeDebtMs += freezeFor; freezeStart = 0; freezeFor = 0; }
    const effNow = freezeStart ? freezeStart - timeDebtMs : Date.now() - timeDebtMs;
    // Owner 2026-10-25: the current hold, shown next to the meter — the
    // same median gap the decay uses, in whole seconds, so the player can
    // see exactly how much flat time each spike gets.
    const holdMs = combatHoldMs(spikeTimes(), deathTimes);
    if (dpsEl) {
      // Owner 2026-10-25: the meter waits for its 3rd data chunk — the
      // first two kills/assists only bump the count (1/3, 2/3) under the
      // note that the meter starts at 3, so no unheld spike is ever shown
      // as a rate. The spikes still accumulate from the first one, so the
      // meter starts with a real held value, not from zero.
      let label;
      if (dpsEvents.length < 3) {
        const v = `${dpsEvents.length}/3`;
        label = "";
        if (v !== lastDps) {
          dpsEl.innerHTML = tr("live.dpmWait", "Start at {frac}", { frac: `<span class="live-dps-warm-n">${v}</span>` });
          dpsEl.classList.add("live-dps-warm");
          lastDps = v;
        }
        setBar(dpsBarEl, "dpm", "0.0%");
      } else {
        label = tr("live.dps", "Damage");
        dpsEl.classList.remove("live-dps-warm");
        const trueDpm = dpsNow(dpsEvents, effNow, dpmTauMs, holdMs) * 60;
        if (shownDps === null) { shownDps = trueDpm; dpsEl.textContent = shownDps.toFixed(1); setBar(dpsBarEl, "dpm", dpmBarPct(shownDps)); }
        else if (!scrollJob) {
          if (scrollQ.length) startScroll();
          else {
            if (Math.abs(trueDpm - shownDps) < 0.05) shownDps = trueDpm;
            else shownDps += (trueDpm - shownDps) * 0.35;
            dpsEl.textContent = shownDps.toFixed(1);
            setBar(dpsBarEl, "dpm", dpmBarPct(shownDps));
          }
        }
        // a scroll in flight owns the number — the tick leaves it alone
      }
      if (dpsLabelEl && label !== lastDpsLabel) { dpsLabelEl.textContent = label; lastDpsLabel = label; }
      // Owner 2026-10-26 (nudges): the average-player and p90 marks ride
      // the fat track at value/full, clamped to the track; write-on-change
      // so a tick only moves when the scale itself moves (adjs landing,
      // τ changing), not every 100 ms.
      const tickFull = dpmFull();
      if (tickFull !== lastScale) {
        if (tickAvgEl) tickAvgEl.style.left = `${Math.min(100, (DPM_TICK_AVG / tickFull) * 100).toFixed(1)}%`;
        if (tickP90El) tickP90El.style.left = `${Math.min(100, (DPM_TICK_P90 / tickFull) * 100).toFixed(1)}%`;
        lastScale = tickFull;
      }
      // Owner 2026-10-26 (timers): the thin bars are countdowns now, so
      // everyone watching sees time running out — the hold bar drains
      // from the latest spike over the median hold, the death line
      // drains from the latest death over the median combat time (wall
      // time, spawn included). The hold clock is the decay clock at the
      // spike (lastSpikeEff, set at commit after any freeze lifts), so
      // a mid-streak kill drains at once instead of waiting out every
      // past freeze, and a kill after a death still pauses while the
      // new freeze holds. The medians themselves live in the debug box
      // below. A bar with no running timer sits empty. setBar guards
      // its own writes, so the tick calls it flat out.
      const spikes = spikeTimes(), deaths = deathTimes;
      if (dpsHoldBarEl) setBar(dpsHoldBarEl, "hold", timerBarPct(lastSpikeEff != null ? holdMs - (effNow - lastSpikeEff) : 0, holdMs));
      // no median yet: the death line sits empty until the first run completes
      const combat = timeToCombatMs(deaths, spikes);
      const lastDeath = deaths.length ? deaths[deaths.length - 1] : null;
      const combatDone = lastDeath != null && spikes.some((t) => t > lastDeath);
      // Owner 2026-10-26: the death run timer also rides the top line — a full-width red gradient line above the feed,
      // draining over the same combat median. The row is re-rendered on events, so the element is looked
      // up fresh every tick, not cached; a write-on-change guard keeps the tick cheap.
      const deathLineEl = document.getElementById("liveDeathLine");
      if (deathLineEl) { const w = timerBarPct(lastDeath != null && !combatDone ? combat.ms - (Date.now() - lastDeath) : 0, combat.ms); if (w !== lastDeathLineW) { deathLineEl.style.width = w; lastDeathLineW = w; } }
      // Owner 2026-10-26 (debug box): the medians plus the exact inputs
      // medians only (owner 2026-10-26) — no per-gap/per-run lists, no τ.
      // Plain text, copyable at stream end.
      // Write-on-change, like the session line.
      if (dbgEl) {
        const sec1 = (ms) => (ms / 1000).toFixed(1);
        const key = `${holdMs}|${combat.ms}|${combat.n}`;
        if (key !== lastDbg) {
          dbgEl.textContent = [
            `${tr("live.dpmHold", "hold {s}s", { s: sec1(holdMs) })}`,
            `${tr("live.dpmCombat", "combat {s}s (n={n})", { s: sec1(combat.ms), n: combat.n })}`,
          ].join("\n");
          lastDbg = key;
        }
      }
    }
    // Owner 2026-10-26: the pot shows the average only — the Σ total is
    // hidden from display (still computed for the session line and the
    // banked runs, just not shown here).
    if (cashAvgEl) {
      const t = cashTotals(cashKills.map((e) => e.iv));
      const key = `${t.sum}|${t.avg}`;
      if (key !== lastCash) {
        cashAvgEl.textContent = t.avg == null ? "–" : t.avg.toFixed(1);
        lastCash = key;
      }
    }
    // 🎲 Live luck (owner 2026-11-08): raw value, no rounding — watch it move.
    // Anchored on the lifetime luck (W=100 fights): the value starts at the
    // lifetime number and creeps with each fight, so a few deaths can't swing
    // it ±8. Without an anchor it is the plain window value, floored at 10.
    if (luckDirty) {
      const myIvi = me && me.cached && me.cached.adjs;
      const raw = liveLuckRaw(luckEvents, myIvi, duelFit);
      const lifeGap = lifeLuckGapPp();
      const gap = raw && lifeGap != null ? anchorGap(raw.gapPp, raw.n, lifeGap, SESS_ANCHOR_W) : null;
      const r = gap != null ? { ...raw, gapPp: gap } : liveLuck(luckEvents, myIvi, duelFit);
      const text = r ? luckText(r.gapPp) : "–";
      // Chips (owner 2026-11-08): the latest fight's chip and the session's
      // chips added up, in fractions — the speed and the trend. Only when
      // anchored (the chip is defined against the anchor weight).
      const chips = gap != null ? luckChips(luckEvents, myIvi, duelFit, SESS_ANCHOR_W) : null;
      const chipsText = chips ? `${luckText(chips.chip)} · Σ ${luckText(chips.sum)}` : "";
      if (luckChipsEl && luckChipsEl.textContent !== chipsText) {
        luckChipsEl.textContent = chipsText;
        luckChipsEl.title = chips ? tr("live.luckChipsTip", "Last fight's chip {chip} — how much that fight moved the luck. Σ {sum} — all this session's chips added up: the trend, building up or chipping away. Both in fractions (the luck itself is in points).", { chip: luckText(chips.chip), sum: luckText(chips.sum) }) : "";
      }
      if (luckEl && text !== lastLuck) {
        luckEl.textContent = text;
        luckEl.title = r
          ? (gap != null
            ? tr("live.luckTip", "Lifetime luck {life}; this session over your last {n} fights: got {act}%, expected {exp}%. Anchored — each fight moves it a little. Raw value, no rounding.", { life: luckText(lifeGap), n: r.n, act: (r.act * 100).toFixed(1), exp: (r.exp * 100).toFixed(1) })
            : tr("live.luckTipPlain", "Kills vs what your iVi predicted over your last {n} fights: got {act}%, expected {exp}%. Positive = luckier than expected. Raw value, no rounding.", { n: r.n, act: (r.act * 100).toFixed(1), exp: (r.exp * 100).toFixed(1) }))
          : tr("live.luckFew", "Too few fights yet — the number shows after {n} fights.", { n: LIVE_LUCK_MIN });
        lastLuck = text;
      }
      luckDirty = false;
    }
    // Live session values (owner 2026-11-08): raw, no rounding — re-checked
    // on the minute tick too, so the KPM-based Brave moves with no new kills.
    if (sessDirty) {
      renderSessVals();
      sessDirty = false;
    }
    // Owner 2026-10-26 (session trace-back line): duration from the first
    // event this page saw, kills and deaths across all runs (current pot
    // plus banked runs), session Σ and avg over known-iVi kills. Hidden
    // until the first event — no session yet, no line.
    if (sessionEl) {
      const sDur = sessionStartMs ? sessionDur(Date.now() - sessionStartMs) : "";
      const sKills = cashKills.length + cashHist.reduce((a, h) => a + (h.kills || 0), 0);
      const sKnown = cashKills.filter((e) => Number.isFinite(e.iv)).length + cashHist.reduce((a, h) => a + (h.known || 0), 0);
      const sSum = cashHist.reduce((a, h) => a + h.sum, 0) + cashTotals(cashKills.map((e) => e.iv)).sum;
      const sAvg = sKnown ? sSum / sKnown : null;
      const sKey = `${sDur}|${sKills}|${sessionDeaths}|${sSum}|${sAvg}`;
      if (sKey !== lastSession) {
        sessionEl.textContent = sessionStartMs ? tr("live.sessionLine", "session {dur} · {kills} kills · {deaths} deaths · Σ {sum} · Enemy avg ivi {avg}", { dur: sDur, kills: sKills, deaths: sessionDeaths, sum: sSum, avg: sAvg == null ? "–" : sAvg.toFixed(1) }) : "";
        lastSession = sKey;
      }
      sessionEl.style.display = sessionStartMs ? "" : "none";
      // Owner 2026-10-26 (stream overlay): the same session numbers plus
      // K/D, in a card that lives from load (zeros before the first event) —
      // the normal session line stays hidden until the first event.
      if (streamKdEl && streamSesEl) {
        const stDur = sessionStartMs ? sDur : "0s";
        const stKd = sessionDeaths ? (sKills / sessionDeaths).toFixed(2) : "–";
        const stKey = `${stDur}|${sKills}|${sessionDeaths}|${sSum}|${sAvg}`;
        if (stKey !== lastStream) {
          streamKdEl.textContent = stKd;
          streamSesEl.textContent = tr("live.sessionLine", "session {dur} · {kills} kills · {deaths} deaths · Σ {sum} · Enemy avg ivi {avg}", { dur: stDur, kills: sKills, deaths: sessionDeaths, sum: sSum, avg: sAvg == null ? "–" : sAvg.toFixed(1) });
          lastStream = stKey;
        }
      }
    }
  }
  setInterval(dpsTick, 100);

  // Owner 2026-10-25: cashed-out runs live as a small history on the page
  // only — in memory, newest first, capped at 5, written nowhere (no
  // database, no storage) until a hook formula worth persisting exists.
  // A run is banked when the death that ends it lands; a late iVi
  // arriving after that death no longer reaches the banked total.
  const cashHistEl = $("liveCashHist");
  const cashHist = [];
  function renderCashHist() {
    if (!cashHistEl) return;
    cashHistEl.innerHTML = cashHist.length
      ? `<div>${esc(tr("live.cashHist", "Past runs"))}</div>` + cashHist.map((h) => `<div>${tr("live.cashAvg", "Enemy avg ivi")} ${h.avg == null ? "–" : h.avg.toFixed(1)}</div>`).join("")
      : "";
  }

  // #32: uncached opponents → full Census fetch in the background, one at a time.
  let bgQueue = []; // cids, newest first
  const bgTried = new Set();
  let bgBusy = false;
  async function bgPump() {
    const a = app();
    if (bgBusy || !a || !a.fetchPlayerBg) return;
    const shownRows = overlayRows(st);
    const cid = nextBgFetch(bgQueue, shownRows, bgTried);
    bgQueue = bgQueue.filter((c) => shownRows.some((r) => r.opp === c) && !bgTried.has(c));
    if (!cid) return;
    bgTried.add(cid);
    bgQueue = bgQueue.filter((c) => c !== cid);
    const p = people.get(cid);
    if (!p || p.cached || p.name.startsWith("#")) { bgPump(); return; }
    bgBusy = true;
    try {
      const player = await a.fetchPlayerBg(p.name);
      if (player) {
        p.cached = liveRowFromPlayer(player, p.name);
        // a victim whose iVi was unknown at kill time pays out now
        for (const e of cashKills) if (e.cid === cid && !Number.isFinite(e.iv)) e.iv = cashIv(p);
        if (luckFill(luckEvents, cid, rawAdjs(p))) luckDirty = true; // 🎲 same late iVi, same window
        if (luckFill(sessFights, cid, rawAdjs(p))) sessDirty = true; // session values: same late iVi, same fights
        maybeFireObsClip(); // late iVi can push the run over the OBS clip threshold
        for (const f of sessFights) if (String(f.cid) === String(cid) && !Number.isFinite(f.kpm) && Number.isFinite(p.cached.ownKpm)) { f.kpm = p.cached.ownKpm; sessDirty = true; } // late own KPM joins the session Brave slope
        render();
        drainPendingSpeech(); // and a queued tier line speaks now, if its tier is known
        if (typeof onBgFetched === "function") onBgFetched(p.name, player);
      }
    } catch { /* keep the K/D · KPM row; never retried this page load */ }
    bgBusy = false;
    bgPump();
  }
  // Owner t586u: refresh the centre player every ME_REFRESH_MS (paused while the tab is hidden). Only this browser:
  // no browser copy, nothing sent to the shared cache, nothing committed. The new iVi / fills ease in (no jump).
  let meNext = 0, meBusy = false;
  async function refreshMe() {
    const a = app();
    if (meBusy || !me || !a || !a.fetchPlayerFresh || document.hidden) return;
    meBusy = true;
    meNext = Date.now() + ME_REFRESH_MS;
    try {
      const player = await a.fetchPlayerFresh(me.name);
      if (player && me) {
        me.fresh = liveRowFromPlayer(player, me.name);
        const before = meSnapshot();
        me.cached = mergeFresh(me.cached, me.fresh);
        render();
        drainPendingSpeech(); // a centre refresh can also resolve queued tiers (tracked player was unknown at commit)
        easeMe(before);
      }
    } catch { /* keep the shown numbers; try again next round */ }
    meBusy = false;
  }
  function meRefreshLoop() {
    meNext = Date.now() + ME_REFRESH_MS;
    setInterval(() => { if (!document.hidden && Date.now() >= meNext) refreshMe(); }, 5000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() >= meNext) refreshMe(); });
  }
  const meSnapshot = () => {
    const t = listEl && listEl.querySelector("tbody.lv-me");
    if (!t) return null;
    const iv = t.querySelector(".lv-iv:not(.lv-nil)");
    return { f: [...t.querySelectorAll(".lv-u")].map((u) => u.style.getPropertyValue("--f")), ivi: iv ? +iv.textContent : null };
  };
  function easeMe(before) {
    const t = listEl && listEl.querySelector("tbody.lv-me");
    if (!before || !t || reduced()) return;
    // the new fill eases in from the old one (owner t586u), 1.2 s, transforms only
    [...t.querySelectorAll(".lv-u")].forEach((u, i) => { if (before.f[i] !== "" && before.f[i] != null) animateFill(u, +before.f[i], 1200); });
    wake();
    const iv = t.querySelector(".lv-iv:not(.lv-nil)");
    const end = iv ? +iv.textContent : NaN;
    if (!iv || !Number.isFinite(end) || !Number.isFinite(before.ivi) || before.ivi === end) return;
    const t0 = performance.now(), from = before.ivi;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 1200), e = 1 - (1 - k) ** 3;
      if (!iv.isConnected) return;
      iv.textContent = String(Math.round(from + (end - from) * e));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  // #33: background-fetched opponents → shared cache (/add), batched.
  let sharePending = [], shareFirstAt = 0, shareLast = null, shareTimer = null;
  function shareFlush() {
    shareTimer = null;
    const a = app();
    if (!a || !a.queueSharedCache || !sharePending.length) return;
    const batch = sharePending.splice(0, SHARE_MAX);
    shareLast = Date.now();
    shareFirstAt = shareLast;
    a.queueSharedCache(batch);
    shareSchedule();
  }
  function shareSchedule() {
    if (shareTimer) clearTimeout(shareTimer);
    const d = shareDelay(Date.now(), shareLast, shareFirstAt, sharePending.length);
    shareTimer = d == null ? null : setTimeout(shareFlush, d);
  }
  const onBgFetched = (name, player) => {
    if (!sharePending.length) shareFirstAt = Date.now();
    sharePending.push({ name, player });
    shareSchedule();
  };

  // #76 (snappy feed): the row lands the moment the event arrives — before any name lookup — with the event's own
  // time. Lookups run in parallel; the ACCOUNTING (bounty, cash, run-clear, teamkill) still commits strictly
  // in arrival order through evChain (owner t576u: a slow lookup can't reorder events).
  // Pending rows are tracked by `seq`, stamped on the row at arrival: overlayPush/feedPush copy rows ({ ...r })
  // when they stop the top row's timer on the next arrival, so identity breaks under rapid fire (the first kill's
  // row was dropped by the run-clear); the spread keeps `seq`. The model never reads it.
  let evChain = Promise.resolve();
  let evSeq = 0;
  const pendingSeq = new Set();
  const spikeBySeq = new Map(); // arrival DPM spike per row seq — a teamkill retract removes its spike at commit
  const onEvent = (ev) => {
    if (!sessionStartMs) sessionStartMs = Date.now();
    setOnline("online"); // any Death involving them means they are playing right now
    const fetchP = person(ev.opp); // starts now, in parallel — never awaited here
    const pp = people.get(ev.opp);
    if (pp && pp.nameP) pp.nameP.then(render, render); // #80: the name replaces "…" the moment it is known (map or Census)
    fetchP.then(render, render); // then the rest of the row once ITS data lands, even while an older commit waits
    st = overlayPush(st, ev);
    const row = st.lastEv;
    row.seq = ++evSeq;
    pendingSeq.add(row.seq);
    render();
    // Owner 2026-10-28: the meter adds on ANY kill the moment it arrives —
    // it never waits for the name lookup (a slow lookup used to stall every
    // later kill's DMG too, behind evChain). Assists already spike this way.
    if (ev.kind === "kill") {
      dpsEvents.push({ t: Number.isFinite(ev.at) ? ev.at : Date.now(), dmg: DPS_HP }); if (shownDps !== null) scrollQ.push(dpsNow([{ t: 0, dmg: DPS_HP }], 0, dpmTauMs) * 60); liftFreeze(Number.isFinite(ev.at) ? ev.at : Date.now());
      spikeBySeq.set(row.seq, dpsEvents[dpsEvents.length - 1]); lastSpikeEff = dpsEvents[dpsEvents.length - 1].t - timeDebtMs; dpsTick();
    }
    evChain = evChain.then(() => commitEvent(ev, fetchP, row.seq), () => commitEvent(ev, fetchP, row.seq));
  };
  async function commitEvent(ev, fetchP, seq) {
    let p;
    try { p = await fetchP; } catch { p = people.get(ev.opp); if (p) p.pending = false; } // failed lookup = unknown, never a stranded "…"
    p = p || { name: `#${ev.opp}`, faction: "", kd: null, kpm: null, cached: null };
    // Owner 2026-10-25: a kill on your own faction is a teamkill, not a kill — it farms nothing: no DPM, no hearts,
    // no cash, no feed row (the NC infinite-DPM bug: teamkills counted as kills). Unknown faction (failed lookup)
    // still counts as a kill — only a PROVEN same faction is skipped. A death TO your own faction still counts as
    // a death — you died, whoever shot you — so bounties spend and the run banks as usual.
    // #76: its row is already on screen (arrival push) and no accounting ran for it: retract just that row.
    if (ev.kind === "kill" && p.faction && me && me.faction && p.faction === me.faction) {
      st = { ...st, victims: st.victims.filter((r) => r.seq !== seq) };
      pendingSeq.delete(seq);
      // Owner 2026-10-28: the arrival spike goes with the row — a teamkill
      // farms nothing, not even a flash on the meter.
      const spike = spikeBySeq.get(seq);
      if (spike) { const i = dpsEvents.indexOf(spike); if (i >= 0) dpsEvents.splice(i, 1); spikeBySeq.delete(seq); }
      dpsTick();
      render();
      return;
    }
    const wasStreak = bountyStreak;
    const b = bountyNext({ streak: bountyStreak, lives: bountyLives }, ev.kind === "kill");
    bountyStreak = b.streak; bountyLives = b.lives;
    if (ev.kind === "kill") {
      // Owner 2026-10-25: a kill that starts a new streak — the previous
      // run was cashed out by the death — clears the old run's victim
      // lines first, so the new name lands alone below as the first line
      // of the new run. Mid-run kills (streak already > 0) and kills
      // under a held bounty (streak 7, lives left) keep the lines.
      // Any kill also re-lights the names the death had dimmed.
      namesDim = false;
      if (ev.weapon != null) meWeaponId = ev.weapon; // latest kill's weapon, under the centre name
      assistN = 0; // a kill hides the assist count
      // #76: rows still pending are strictly later arrivals (commits run in arrival order), so keeping them is
      // exactly the old clear plus the new run's early lines.
      if (wasStreak === 0) st = { ...st, victims: st.victims.filter((r) => r.seq === seq || pendingSeq.has(r.seq)) };
      // DPM at the event's own time: a commit deferred behind a slow lookup doesn't shift the decay
      const iv = cashIv(p); cashKills.push({ cid: ev.opp, iv, w: ev.weapon }); luckEvents = luckPush(luckEvents, { cid: ev.opp, iv: rawAdjs(p), won: true }); sessWeapons.push(ev.weapon); sessFights.push({ cid: ev.opp, iv: rawAdjs(p), act: p && p.cached && Number.isFinite(p.cached.act) ? p.cached.act : null, kpm: p && p.cached && Number.isFinite(p.cached.ownKpm) ? p.cached.ownKpm : null, won: true }); luckDirty = true; sessDirty = true; maybeFireObsClip(); dpsTick(); sfx("victory", { event: true }); if (iv > 0) sfx("chaChing", { event: true }); speakTier(p);
    }
    // Owner 2026-10-25: ANY death dims the killed list and the observed
    // player's own name to 50% — you are dead, the feed shows it — until
    // the next kill re-lights them. (Banking below is stricter: only the
    // death that ends a run banks it.)
    if (ev.kind === "death") { namesDim = true; sfx("sad", { event: true }); speakTier(p); }
    if (ev.kind === "death") assistN = 0; // a death hides the assist count
    // Owner 2026-10-25: decay freezes ON the death event — you can't do
    // anything about the run from spawn, so it must not drain the meter.
    // A previous freeze (died, respawned, died again with no spike) is
    // settled first, then the new freeze runs for the average spawn run
    // measured so far (0 = no average yet = no freeze, meter as before).
    // Owner 2026-10-26: death drops the Recharge bar to zero — Recharge
    // is the median on each combat event, never the leftover from the
    // last window, so the anchor is cleared here. The next kill/assist
    // re-stamps it and the bar refills over a fresh median. DPM/DPH
    // untouched: the spike list and freeze clock are not touched here.
    if (ev.kind === "death") { sessionDeaths++; lastSpikeEff = null; liftFreeze(ev.at); deathTimes.push(ev.at); freezeStart = ev.at; freezeFor = spawnRunHoldMs(deathTimes, spikeTimes()); }
    if (ev.kind === "death") { luckEvents = luckPush(luckEvents, { cid: ev.opp, iv: rawAdjs(p), won: false }); sessFights.push({ cid: ev.opp, iv: rawAdjs(p), act: p && p.cached && Number.isFinite(p.cached.act) ? p.cached.act : null, kpm: p && p.cached && Number.isFinite(p.cached.ownKpm) ? p.cached.ownKpm : null, won: false }); luckDirty = true; sessDirty = true; }
    if (ev.kind === "death" && wasStreak > 0 && bountyStreak === 0) {
      // Owner 2026-10-25: the death that ends a run banks it and resets
      // the pot for the new run — the pot shows 0 until the next kill.
      // Deaths under a held bounty (lives left, streak kept) do not end
      // the run, so they bank nothing.
      const t = cashTotals(cashKills.map((e) => e.iv));
      if (cashKills.length) cashHist.unshift({ sum: t.sum, avg: t.avg, formula: cashFormula(cashKills.map((e) => e.iv), CASH_BOOST_PCT), kills: cashKills.length, known: t.count });
      if (cashHist.length > 5) cashHist.length = 5;
      cashKills.length = 0;
      obsClip.resetRun(); // the run banked: the next run may clip again
      renderCashHist();
      dpsTick();
    }
    pendingSeq.delete(seq); spikeBySeq.delete(seq); // the row was pushed at arrival (onEvent): no second overlayPush
    render();
    if (!p.cached && !bgTried.has(ev.opp)) { bgQueue = [ev.opp, ...bgQueue.filter((c) => c !== ev.opp)]; bgPump(); }
  }

  let ws = null, backoff = 2000, openedAt = 0, connectTimer = null, connectStartedAt = 0;
  function connect() {
    // never open a second socket while one is live or connecting — a stale
    // retry timer firing after an immediate reconnect must not duplicate events
    if (ws && ws.readyState === WebSocket.CONNECTING && connectStartedAt && Date.now() - connectStartedAt > 30000) { try { ws.close(); } catch {} ws = null; }
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    setState("Connecting to Census…");
    try { ws = new WebSocket(STREAM); } catch { retry(); return; }
    connectStartedAt = Date.now();
    ws.onopen = () => {
      backoff = 2000;
      openedAt = Date.now();
      ws.send(JSON.stringify({ service: "event", action: "subscribe", characters: [me.cid], eventNames: ["Death", "GainExperience_experience_id_1", "GainExperience_experience_id_278", "GainExperience_experience_id_279", "GainExperience_experience_id_2", "GainExperience_experience_id_3", "GainExperience_experience_id_371", "GainExperience_experience_id_372", "PlayerLogin", "PlayerLogout"] })); // filtered server-side (the worker's pattern) — never the whole XP firehose
      pollOnline(); // the stream reports transitions only; the poll says what is true right now
      setState(`<span class="live-dot">●</span> waiting for kills and deaths…`, "on");
      idleShown = false; // fresh connection, fresh 10-minute window
      render();
    };
    ws.onmessage = (m) => {
      let j; try { j = JSON.parse(m.data); } catch { return; }
      if (j.type !== "serviceMessage") return;
      // Owner 2026-10-25: assists live in GainExperience, not Death — an
      // assist XP tick for the tracked player adds +500 to the DPM counter.
      if (j.payload?.event_name === "GainExperience") {
        const p = j.payload;
        if (String(p.character_id) === me.cid) {
          const xid = Number(p.experience_id), amt = Number(p.amount);
          const kbase = KILL_BASE_XP[xid];
          if (kbase && Number.isFinite(amt) && amt > 0) { killXpRefs.push([Date.now(), amt / kbase]); if (killXpRefs.length > 100) killXpRefs.shift(); }
          else if (DPS_ASSIST_XP.has(xid)) {
            // Owner 2026-10-26 (share, not flat): an assist spikes 1000 × its
            // damage share (amount / multiplier / base, worker recipe) —
            // a 40% assist is +400, not +500. Spawn assists (id 3) and
            // invalid amounts keep the flat 500.
            if (!sessionStartMs) sessionStartMs = Date.now(); setOnline("online");
            const share = assistShare(amt, xid, xpMultAt(killXpRefs, Date.now()));
            const dmg = share == null ? DPS_ASSIST : Math.round(1000 * share);
            dpsEvents.push({ t: Date.now(), dmg }); if (shownDps !== null) scrollQ.push(dpsNow([{ t: 0, dmg }], 0, dpmTauMs) * 60); liftFreeze(Date.now()); lastSpikeEff = dpsEvents[dpsEvents.length - 1].t - timeDebtMs; assistN++; sessAssists++; sessDirty = true; sfx("assist", { event: true }); dpsTick(); render();
          }
        }
        return;
      }
      // Owner 2026-10-25: login/logout for the tracked player drives the online pill.
      if (j.payload?.event_name === "PlayerLogin" || j.payload?.event_name === "PlayerLogout") {
        if (String(j.payload.character_id) === me.cid) setOnline(j.payload.event_name === "PlayerLogin" ? "online" : "offline");
        return;
      }
      const ev = classifyDeath(j.payload, me.cid);
      if (ev) ev.at = eventAt(j.payload); // owner t576u: the time of the kill/death, not of the (later) name lookup
      if (ev) {
        if (!st.lastEv) setState("", "on"); // owner t550u: no title above the table
        onEvent(ev);
      }
    };
    ws.onclose = () => {
      // one immediate retry per healthy drop — the close event fires at once,
      // but a background tab's setTimeout would sleep up to a minute; a flap
      // (lived under 5 s) or a failed connect falls through to backoff instead
      const lived = openedAt && Date.now() - openedAt > 5000;
      openedAt = 0;
      if (lived) connect(); else retry();
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  function retry() {
    setState(`Census stream dropped — reconnecting in ${Math.round(backoff / 1000)} s…`, "err");
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 60000);
  }

  // Owner 2026-10-25: coming back to the tab recovers at once instead of
  // waiting out a timer the background tab throttled — connect() itself
  // refuses a second socket while one is live or connecting
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && (!ws || ws.readyState === WebSocket.CLOSED)) connect();
  });

  // 🏴 Latest base captures on the tracked player's server (live-caps.mjs): server-wide, outfit tags only.
  async function capsLoop() {
    const el = $("liveCaps");
    if (!el || !me || !me.cid) return;
    let world = null;
    try { const w = await getJson(`${CENSUS}characters_world?character_id=${me.cid}&c:show=world_id`); world = w && w.characters_world_list && w.characters_world_list[0] ? w.characters_world_list[0].world_id : null; } catch {}
    if (!capsUrl(world)) return;
    const tick = async () => {
      if (!document.hidden) {
        try {
          const r = await fetch(capsUrl(world), { cache: "no-store" });
          if (r.ok) { const j = await r.json(); const html = capsStrip(j && j.caps, tr); el.innerHTML = html; el.hidden = !html; }
        } catch {}
      }
      setTimeout(tick, CAPS_POLL_MS);
    };
    tick();
  }

  (async () => {
    // Owner 2026-10-28 (centre name): the tracked name shows from the first paint, as typed in ?names= — never "?" in the middle. The Census lookup only upgrades it (true case, faction). If the lookup finds nothing, the typed name stays with the error state.
    if (target) { me = { cid: null, name: target, faction: "", cached: null, named: true, pending: false }; render(); }
    try {
      const bare = target.replace(/^\s*\[[^\]]*\]\s*/, "").trim().toLowerCase();
      const j = await getJson(`${CENSUS}character?name.first_lower=${encodeURIComponent(bare)}&c:show=character_id,name.first,faction_id`);
      const ch = (j.character_list || [])[0];
      if (!ch) { setState(`No character named <strong>${esc(target)}</strong> on Census.`, "err"); return; }
      me = { cid: String(ch.character_id), name: ch.name.first, faction: FACTION[ch.faction_id] || "", cached: null, named: true };
      render();
      loadRanks().then(() => {
        me.cached = me.fresh ? mergeFresh(ranks.get(slugKey(me.name)), me.fresh) : ranks.get(slugKey(me.name)) || null;
        sessDirty = true; // 🧼 Pure rank shows at rest once the field lands, before any kill
        if (!me.cached) refreshMe(); // not in the cache: fetch the centre player once right away (t586u)
      });
      connect();
      meRefreshLoop();
      capsLoop();
    } catch {
      setState("Census is not answering — reload to retry.", "err");
    }
  })();
}
