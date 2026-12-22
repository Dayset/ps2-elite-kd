// 🧼 Pure odometer (pure-odo.html, owner 2026-12-22): a separate page like
// the 🪳 Zerg meter, showing just the tracked player's Pure rank as
// odometer numbers, server rank and faction rank, updated on each kill
// and death. The numbers are the live page's 🧼 Pure session value
// (pure-odo-model.mjs reuses live-session.mjs and live-pure-rank.mjs):
// lifetime iVi base, anchored session 🪳 Zerg and anchored exact 🌈 G,
// ranked in the stored Pure field of his server and faction. At rest,
// before the first fight, both numbers read exactly as the All players
// table. A death moves them through the session K/D, Brave slope and
// Inflation; a kill also feeds the anchors. Assists count toward the
// session 🤝 in the session Zerg, same assist XP ids as the live page.
// Session = since this page opened; a reload restarts it.
//
// ?names=JustV6me — the followed player (first name wins, like live.html
// and zerg-meter.html).
// ?demo=1 — no network: the numbers cycle through readings (including
// digit-count crossings) to preview the wheels and verify headlessly.
// ?size=0.6 — font scale (1 = default, smaller = smaller numbers).
// ?gap=0.5 — spacing between the two rank rows in vh (2 = default,
// smaller = tighter). Invalid values fall back to the defaults.
// Faction rank sits on top, server rank below, aligned by first digit.
import { classifyDeath, cidNameEntry, slugKey, DPS_ASSIST_XP } from "./live-model.mjs?v=20261222-sessiong1";
import { CENSUS_SERVICE_ID } from "./config.mjs?v=20261010-sav1";
import { traitPools, zergScore } from "./trait-scores.mjs?v=20261027-z79";
import { gScores } from "./g-score.mjs?v=20261108-g2f1";
import { SERVER_LABEL } from "./server-rating.mjs?v=20261031-sr1";
import { computePureRanks, buildPureFields, wheelPlan, parseLayoutOptions } from "./pure-odo-model.mjs?v=20261222-pureodo2";
import { livePure } from "./live-pure-rank.mjs?v=20261222-purerank1";
import { odoStep } from "./zerg-meter-motion.mjs?v=20261218-zm13";

const CENSUS = `https://census.daybreakgames.com/s:${CENSUS_SERVICE_ID}/get/ps2:v2/`;
const STREAM = `wss://push.planetside2.com/streaming?environment=ps2&service-id=s:${CENSUS_SERVICE_ID}`;
const FACTION = { 1: "vs", 2: "nc", 3: "tr", 4: "nso" };

const params = new URLSearchParams(location.search);
const targetRaw = (params.get("names") || "").split(",")[0].trim();
// Security: only a real character name from the address bar (see app-util).
const target = /^(?:\[[A-Za-z0-9]{1,4}\]\s*)?[A-Za-z0-9]{3,32}$/.test(targetRaw) || /^\d{5,25}$/.test(targetRaw) ? targetRaw : "";
const demo = params.get("demo") === "1";
const layout = parseLayoutOptions(params);
document.body.style.setProperty("--po-scale", String(layout.scale));
document.body.style.setProperty("--po-gap", String(layout.gapVh));
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// Odometer (the 🪳 Zerg meter's wheels): each wheel is a 0-9 strip
// repeated 5 times, home in the middle copy (indices 20-29), rolling in
// the direction the number moved and re-centred every step so it never
// runs off the strip. Wheels are keyed by place, so a digit-count
// crossing (#97 to #100, #313 to #99) adds or drops the leading wheel
// while the rest keep rolling. The roll is JS timers, not a CSS
// transition, so it rolls with animations disabled; reduced motion
// snaps straight to the final digits. data-value carries the final
// reading from the moment it is set, whatever the wheels are doing.
const ODO_TAU_MS = 90;
function createOdo(el, rowEl) {
  const wheels = new Map(); // place -> { win, strip, pos, target }
  let value = null; // last rank shown (the final reading, not mid-roll)
  let lastMs = null;
  let timer = null;
  const digitH = () => {
    const h = Math.round(parseFloat(getComputedStyle(el).fontSize) * 1.1) || 0;
    if (h) el.style.setProperty("--po-h", h + "px");
    return h;
  };
  function paint() {
    const h = digitH();
    if (!h) return;
    for (const w of wheels.values()) w.strip.style.transform = `translateY(${-w.pos * h}px)`;
  }
  function step() {
    timer = null;
    const now = performance.now();
    const dt = lastMs == null ? 0 : Math.max(0, now - lastMs);
    lastMs = now;
    let rolling = false;
    for (const w of wheels.values()) {
      w.pos += (w.target - w.pos) * (1 - Math.exp(-dt / ODO_TAU_MS));
      if (Math.abs(w.target - w.pos) < 0.005) w.pos = w.target;
      while (w.pos < 20) { w.pos += 10; w.target += 10; }
      while (w.pos >= 30) { w.pos -= 10; w.target -= 10; }
      if (w.pos !== w.target) rolling = true;
    }
    paint();
    if (rolling) timer = setTimeout(step, 50);
    else lastMs = null;
  }
  function set(rank) {
    const plan = wheelPlan(value, rank);
    if (!plan) return; // no rank: the wheels hold their last reading
    if (rank === value) return;
    value = rank;
    el.dataset.value = plan.digits;
    rowEl.setAttribute("aria-label", `${rowEl.dataset.label || "Pure rank"} #${rank}`);
    const places = new Set(plan.wheels.map((w) => w.place));
    for (const [place, w] of wheels) {
      if (!places.has(place)) { w.win.remove(); wheels.delete(place); }
    }
    for (const pw of plan.wheels) {
      let w = wheels.get(pw.place);
      if (!w) {
        const win = document.createElement("div");
        win.className = "po-digit";
        const strip = document.createElement("div");
        strip.className = "po-strip";
        for (let copy = 0; copy < 5; copy++) {
          for (const ch of "0123456789") {
            const s = document.createElement("span");
            s.textContent = ch;
            strip.appendChild(s);
          }
        }
        win.appendChild(strip);
        // Highest place first: insert before the first lower wheel.
        const lower = [...wheels.entries()].filter(([p]) => p < pw.place).sort((a, b) => b[0] - a[0])[0];
        if (lower) el.insertBefore(win, lower[1].win); else el.appendChild(win);
        w = { win, strip, pos: 20 + pw.to, target: 20 + pw.to }; // new wheel snaps to its digit
        wheels.set(pw.place, w);
      } else if (reducedMotion) {
        w.pos = 20 + pw.to;
        w.target = 20 + pw.to;
      } else {
        const fromPos = Math.round(w.pos);
        const from = ((fromPos % 10) + 10) % 10;
        w.target = fromPos + odoStep(from, pw.to, plan.increasing);
      }
    }
    paint();
    if (!reducedMotion && timer == null) { lastMs = performance.now(); timer = setTimeout(step, 50); }
  }
  addEventListener("resize", paint);
  return { set, get value() { return value; } };
}

const nameEl = document.getElementById("poName");
const srvLabelEl = document.getElementById("poSrvLabel");
const facLabelEl = document.getElementById("poFacLabel");
const srvRowEl = document.getElementById("poSrvRow");
const facRowEl = document.getElementById("poFacRow");
srvRowEl.dataset.label = "Pure rank on server";
facRowEl.dataset.label = "Pure rank in faction";
const srvOdo = createOdo(document.getElementById("poSrv"), srvRowEl);
const facOdo = createOdo(document.getElementById("poFac"), facRowEl);

document.title = target ? `🧼 Pure rank — ${target}` : "🧼 Pure rank";
nameEl.textContent = target ? `🧼 ${target}` : "🧼 Pure rank";

let me = null; // { cid, name, faction, cached }
let ranks = null; // slug -> row with zerg, gExact, srv, faction
let pureFields = null;
let pools = {};
let sessTp = null;
let sessKills = 0, sessDeaths = 0, sessAssists = 0;
let sessFights = []; // { cid, iv, kpm, won }
let sessionStartMs = 0;

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const cidNamesP = getJson("data/cid-names.json").then((j) => (j && typeof j === "object" ? j : {}), () => ({}));

// The Pure field, exactly as live.mjs loadRanksOnce builds it: every
// row's Pure as the All players table computes it, split by server and
// faction (faction rides cid-names.json). Unknown Zerg, no Pure, no field.
async function loadRanks() {
  const j = await getJson("data/ranks.json");
  const ci = (c) => j.cols.indexOf(c);
  const iS = ci("slug"), iN = ci("name");
  const cols = ["adjs", "adjs0", "srv", "ownKpm", "rkd", "pvs", "inf", "apk"];
  const idx = cols.map((c) => [c, ci(c)]);
  ranks = new Map(j.rows.map((r) => {
    const o = { name: r[iN] };
    for (const [id, i] of idx) o[id] = i >= 0 ? r[i] : null;
    return [r[iS], o];
  }));
  const colOf = (id) => (ci(id) >= 0 ? j.rows.map((r) => r[ci(id)]) : []);
  const tp = traitPools({ adjs: colOf("adjs"), ivi: colOf("ivi"), inflation: colOf("inflation"), apk: colOf("apk") });
  sessTp = tp;
  const iF = ci("inflation"), iA = ci("apk"), iR = ci("rvp"), iC = ci("crp");
  const fin = (v) => typeof v === "number" && Number.isFinite(v);
  j.rows.forEach((r) => {
    const o = ranks.get(r[iS]);
    if (!o) return;
    const z = zergScore(tp, iF >= 0 ? r[iF] : null, iA >= 0 ? r[iA] : null, iR >= 0 ? r[iR] : null, iC >= 0 ? r[iC] : null);
    o.zerg = z ? z.score : null;
  });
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
  }
  for (const { o } of objs) {
    o.pure = livePure(fin(o.adjs0) ? o.adjs0 : o.adjs, fin(o.zerg) ? o.zerg : null, o.gExact);
  }
  pureFields = buildPureFields(objs.map(({ slug, o }) => ({ name: o.name, slug, srv: o.srv, faction: o.faction, pure: o.pure })));
  pools = {
    rkd: colOf("rkd").filter(fin).sort((a, b) => a - b),
    pvs: colOf("pvs").filter(fin).sort((a, b) => a - b),
  };
}

function render() {
  if (!me || !me.cached || !pureFields) return;
  const c = me.cached;
  if (c.srv) {
    srvLabelEl.textContent = SERVER_LABEL[c.srv] || c.srv;
    srvRowEl.dataset.label = `Pure rank on ${SERVER_LABEL[c.srv] || c.srv}`;
  }
  if (c.faction) {
    facLabelEl.textContent = String(c.faction).toUpperCase();
    facRowEl.dataset.label = `Pure rank in ${String(c.faction).toUpperCase()}`;
  }
  const r = computePureRanks({
    cached: c, name: me.name, slug: slugKey(me.name), pureFields, pools, sessTp,
    kills: sessKills, deaths: sessDeaths, assists: sessAssists, fights: sessFights,
    minutes: sessionStartMs ? (Date.now() - sessionStartMs) / 60000 : 0,
  });
  srvOdo.set(r.srvRank);
  facOdo.set(r.facRank);
  if (r.srvRank != null) {
    document.title = `🧼 ${me.name} Pure #${r.srvRank}${r.facRank != null ? ` · ${String(c.faction).toUpperCase()} #${r.facRank}` : ""}`;
  }
}

// One lookup per opponent cid (the zerg meter's opponentZerg pattern,
// trimmed to what the session values need: name, faction for the
// teamkill check, raw iVi for Inflation, own KPM for the Brave slope).
// A transient failure rejects so the next fight retries it.
const peopleP = new Map();
function opponent(cid) {
  if (peopleP.has(cid)) return peopleP.get(cid);
  const pr = (async () => {
    let name = "", faction = "", failed = false;
    try {
      const hit = cidNameEntry(await cidNamesP, cid);
      if (hit) { name = hit.name; faction = hit.faction || ""; }
    } catch { failed = true; }
    if (!name || !faction) {
      try {
        const j = await getJson(`${CENSUS}character?character_id=${cid}&c:show=character_id,name.first,faction_id`);
        const ch = (j.character_list || [])[0];
        if (ch) {
          if (ch.name && ch.name.first) name = ch.name.first;
          faction = FACTION[ch.faction_id] || faction;
        }
      } catch { failed = true; }
    }
    if (!name && failed) throw new Error("opponent lookup failed (transient)");
    const c = name && ranks ? ranks.get(slugKey(name)) : null;
    return {
      name, faction,
      iv: c && Number.isFinite(c.adjs) ? c.adjs : null,
      kpm: c && Number.isFinite(c.ownKpm) ? c.ownKpm : null,
    };
  })();
  peopleP.set(cid, pr);
  pr.catch(() => peopleP.delete(cid));
  return pr;
}

// Accounting commits in arrival order (live.mjs evChain): a slow lookup
// can't reorder fights. A proven teamkill is not a kill; a death to your
// own faction still counts as a death.
let evChain = Promise.resolve();
function onEvent(ev) {
  if (!sessionStartMs) sessionStartMs = Date.now();
  const fetchP = opponent(ev.opp);
  evChain = evChain.then(() => commit(ev, fetchP), () => commit(ev, fetchP));
}
async function commit(ev, fetchP) {
  let p;
  try { p = await fetchP; } catch { p = { name: "", faction: "", iv: null, kpm: null }; }
  if (ev.kind === "kill" && p.faction && me.faction && p.faction === me.faction) return;
  if (ev.kind === "kill") sessKills++; else sessDeaths++;
  sessFights.push({ cid: ev.opp, iv: p.iv, kpm: p.kpm, won: ev.kind === "kill" });
  render();
}

let ws = null, backoff = 2000, openedAt = 0, connectTimer = null, connectStartedAt = 0;
function connect() {
  if (ws && ws.readyState === WebSocket.CONNECTING && connectStartedAt && Date.now() - connectStartedAt > 30000) { try { ws.close(); } catch {} ws = null; }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
  try { ws = new WebSocket(STREAM); } catch { retry(); return; }
  connectStartedAt = Date.now();
  ws.onopen = () => {
    backoff = 2000;
    openedAt = Date.now();
    const assistEvents = [...DPS_ASSIST_XP].map((id) => `GainExperience_experience_id_${id}`);
    ws.send(JSON.stringify({ service: "event", action: "subscribe", characters: [me.cid], eventNames: ["Death", ...assistEvents] }));
  };
  ws.onmessage = (m) => {
    let j;
    try { j = JSON.parse(m.data); } catch { return; }
    if (j.type !== "serviceMessage") return;
    if (j.payload?.event_name === "GainExperience") {
      if (String(j.payload.character_id) === me.cid && DPS_ASSIST_XP.has(Number(j.payload.experience_id))) {
        if (!sessionStartMs) sessionStartMs = Date.now();
        sessAssists++;
        render();
      }
      return;
    }
    const ev = classifyDeath(j.payload, me.cid);
    if (ev) onEvent(ev);
  };
  ws.onclose = () => {
    const lived = openedAt && Date.now() - openedAt > 5000;
    openedAt = 0;
    if (lived) connect(); else retry();
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
}
function retry() {
  if (connectTimer) clearTimeout(connectTimer);
  connectTimer = setTimeout(connect, backoff);
  backoff = Math.min(backoff * 2, 60000);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && me && (!ws || ws.readyState === WebSocket.CLOSED)) connect();
});

async function startLive() {
  if (!target) return;
  try {
    const bare = target.replace(/^\s*\[[^\]]*\]\s*/, "").trim().toLowerCase();
    const j = await getJson(`${CENSUS}character?name.first_lower=${encodeURIComponent(bare)}&c:show=character_id,name.first,faction_id`);
    const ch = (j.character_list || [])[0];
    if (!ch) return; // unknown name: the page stays blank
    me = { cid: String(ch.character_id), name: ch.name.first, faction: FACTION[ch.faction_id] || "", cached: null };
    nameEl.textContent = `🧼 ${me.name}`;
    document.title = `🧼 Pure rank — ${me.name}`;
    await loadRanks();
    me.cached = ranks.get(slugKey(me.name)) || null;
    if (me.cached && !me.faction) me.faction = me.cached.faction || "";
    render(); // rest ranks, before the first fight
    connect();
  } catch { /* Census / ranks unreachable: the page stays blank */ }
}

if (demo) {
  // No network: rest reading first, then movement both ways and the
  // digit-count crossings, so the wheels can be checked headlessly.
  nameEl.textContent = `🧼 ${target || "JustV6me"}`;
  srvLabelEl.textContent = "Osprey";
  facLabelEl.textContent = "NC";
  const seq = [[313, 97], [311, 96], [360, 117], [97, 31], [100, 33], [99, 32], [313, 97]];
  let i = 0;
  const show = () => { srvOdo.set(seq[i][0]); facOdo.set(seq[i][1]); i = (i + 1) % seq.length; };
  show();
  setInterval(show, 2500);
} else {
  startLive();
}
