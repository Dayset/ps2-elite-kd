// 🪳 Zerg meter (zerg-meter.html): one followed enemy's live 🪳 Zerg, on the
// flat colour stripe (2026-12-13; was the LED-dot PNG). Standalone page — no nav, no links, no header/footer, no
// site CSS or background image, solid black page (the meter image is pure
// black, so it blends into the page).
//
// The value is the LAST OPPONENT's lifetime 🪳 (owner 2026-11-13): on a
// kill the meter jumps to the victim's Zerg, on a death to the killer's
// Zerg — the most recent Death event decides. It is the opponent's lifetime
// score from the rankings; a live session value doesn't exist for the
// opponent (only the followed player is tracked). Before the first fight
// the meter rests at the followed player's own lifetime 🪳. An opponent
// with no lifetime 🪳 leaves the meter where it was. Assists can't move it
// (GainExperience carries no victim), so the stream subscribes to Death
// only. Session = since this page opened; a reload restarts it.
//
// ?names=Zewgie — the followed enemy (first name wins, like live.html).
// ?demo=1 — no network: a simulated Zerg (sine + jumps) to preview the
// motion and to verify the page headlessly.
// ?odo=2 — odometer on two whole-number wheels (00–99; 100 reads 99).
// ?odo=float — odometer with one decimal place (00.0–99.9; 100 reads
// 99.9). ?odo=3 — the old three whole-number wheels (000–100).
// Default (no ?odo) is two wheels (owner 2026-11-14).
// The switch exists because the hundreds wheel never moves: it sits at 0
// for every value 0–99 and only ever reads 1 at exactly 100.
import { classifyDeath, cidNameEntry, slugKey } from "./live-model.mjs?v=20261222-sessiong1";
import { CENSUS_SERVICE_ID } from "./config.mjs?v=20261010-sav1";
import { traitPools, zergScore } from "./trait-scores.mjs?v=20261027-z79";
import { METER, valueToY, createMotion, meterValue, parseLastEventRow, createFightQueue, fightTitle, shouldFadeDown, hasArrived, odoDigits, odoLayout, odoStep, DECAY_MS, stripeGradient } from "./zerg-meter-motion.mjs?v=20261218-zm13";
import { sortedFinite, quantile } from "./dist.mjs?v=20261117-sqrt1";

const CENSUS = `https://census.daybreakgames.com/s:${CENSUS_SERVICE_ID}/get/ps2:v2/`;
const STREAM = `wss://push.planetside2.com/streaming?environment=ps2&service-id=s:${CENSUS_SERVICE_ID}`;

const params = new URLSearchParams(location.search);
const targetRaw = (params.get("names") || "").split(",")[0].trim();
// Security: only a real character name from the address bar (see app-util).
const target = /^[A-Za-z0-9]{3,32}$/.test(targetRaw) || /^\d{5,25}$/.test(targetRaw) ? targetRaw : "";
const demo = params.get("demo") === "1";
const odoMode = params.get("odo") === "float" ? "float" : params.get("odo") === "3" ? "3" : "2";

const meterEl = document.getElementById("zergMeter");
const roachEl = document.getElementById("zmRoach");
const laserEls = document.querySelectorAll(".zm-laser"); // both sides of the roach
const railEl = document.getElementById("zmRail");
// Movement (owner 2026-12-13, low CPU by default): the roach and the
// odometer SNAP to each new value — one redraw per fight. The "Smooth
// movement" option brings back the glide (rise/fall easing, slow decay,
// rolling wheels). The motion is rebuilt when the option changes.
const SNAP = { riseTauMs: 1, fallTauMs: 1 }; // τ 1 ms ≈ instant at our step rate
let motion = createMotion(SNAP);

// Stripe meter (owner 2026-12-13): the stripe's ends and the 25 / 50 / 75
// notches come from METER, so they share the roach's scale. Drawn once.
// "All notches" (option) adds the minor ones every 10.
for (const v of [10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90]) {
  const n = document.createElement("div");
  n.className = v === 50 ? "zm-notch zm-half" : v % 25 === 0 ? "zm-notch" : "zm-notch zm-minor";
  n.style.top = `${(valueToY(v) * 100).toFixed(3)}%`;
  meterEl.insertBefore(n, railEl); // under the roach
}
// Stripe colours follow the median 🪳 (owner 2026-12-18): the median of the
// ranked players' real 🪳 gets the stripe's middle colour, the 5th / 95th
// percentiles its green / red ends. Recalibrated once a calendar month from
// data/ranks.json and saved in this browser, so the colours hold still within
// a month and follow the drift between months. Until the first calibration
// (and in demo mode) the median is taken as 33 on the full 0–100 run.
const SCALE_KEY = "zerg-meter-scale";
const scaleMonth = new Date().toISOString().slice(0, 7);
let scale = null;
try { scale = JSON.parse(localStorage.getItem(SCALE_KEY)); } catch { /* no storage */ }
if (!scale || scale.month !== scaleMonth) scale = null;
const paintStripe = ({ lo, mid, hi }) => { meterEl.querySelector(".zm-stripe").style.background = stripeGradient(lo, mid, hi); };
paintStripe(scale || { lo: 0, mid: 33, hi: 100 });
meterEl.style.setProperty("--y100", METER.y100);
meterEl.style.setProperty("--y0", METER.y0);
// Options (⚙ menu, owner 2026-12-13): saved in this browser (OBS keeps
// its own), applied as classes. The roach sits on the rail with its eyes on
// the rail's top edge (the laser); its width (% of the meter's width,
// square sprite) matches --roach-w in the CSS: chibi 100%, old roach 80%.
const OPTS_KEY = "zerg-meter-opts";
// Defaults (owner 2026-12-13): laser only, no name, no odometer, no notches,
// history on, right edge, snap movement. Saved choices override them.
const opts = { name: false, odo: false, noRoach: true, oldRoach: false, allNotches: false, noNotches: true, oldBar: false, hist: true, barK: 1, odoSize: 4.2, gap: 0.4, pos: "right", smooth: false };
try { Object.assign(opts, JSON.parse(localStorage.getItem(OPTS_KEY)) || {}); } catch { /* no storage: defaults */ }
const CHIBI_SRC = roachEl.getAttribute("src");
function applyOpts() {
  document.body.classList.toggle("zm-no-name", !opts.name);
  document.body.classList.toggle("zm-no-odo", !opts.odo);
  document.body.classList.toggle("zm-no-hist", !opts.hist);
  document.body.style.setProperty("--bar-k", String(Math.min(1, Math.max(0, Number(opts.barK) ?? 1))));
  document.body.style.setProperty("--odo-size", String(Number(opts.odoSize) || 4.2));
  try { readOdoH(); } catch { /* first call: not defined yet, read lazily */ }
  document.body.style.setProperty("--zm-gap", String(Number(opts.gap) || 0));
  document.body.classList.toggle("zm-pos-left", opts.pos === "left");
  document.body.classList.toggle("zm-pos-right", opts.pos === "right");
  if (document.body.classList.contains("zm-smooth") !== !!opts.smooth) {
    document.body.classList.toggle("zm-smooth", !!opts.smooth);
    motion = createMotion(opts.smooth ? {} : SNAP);
  }
  meterEl.classList.toggle("zm-old-roach", opts.oldRoach);
  meterEl.classList.toggle("zm-no-roach", opts.noRoach);
  meterEl.classList.toggle("zm-all-notches", opts.allNotches && !opts.noNotches);
  for (const n of meterEl.querySelectorAll(".zm-notch")) n.hidden = opts.noNotches;
  meterEl.classList.toggle("zm-old-bar", opts.oldBar);
  roachEl.src = opts.oldRoach ? "assets/zerg-roach.png?v=20261113-roach3" : CHIBI_SRC;
  roachEl.style.top = `${(-METER.eyeY * (opts.oldRoach ? 0.8 : 1) * METER.aspect * 100).toFixed(3)}%`;
  drawHist();
}

// History chart (owner 2026-12-13): every fight the meter shows adds one
// 2px bar, as tall as the opponent's Zerg (0–100), coloured like its mark
// (green kill, red death); an unknown fight repeats the previous height in
// yellow. Bars older than an hour, or past the chart's width, drop off the
// left. The dashed line is the average of the bars on screen. Starts empty
// on every load. Redrawn only when a bar is added, an option changes or the
// window resizes — no per-frame cost.
const HIST_MS = 60 * 60 * 1000;
const histEl = document.getElementById("zmHist");
const hist = []; // { t, v, color }
function pushHist(v, color) {
  if (!Number.isFinite(v)) return;
  hist.push({ t: Date.now(), v, color });
  drawHist();
}
function drawHist() {
  if (!opts.hist || !histEl) return;
  const r = histEl.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
  if (histEl.width !== W) histEl.width = W;
  if (histEl.height !== H) histEl.height = H;
  const cutoff = Date.now() - HIST_MS;
  while (hist.length && hist[0].t < cutoff) hist.shift();
  const fit = Math.floor(r.width / 3); // 2px bar + 1px gap each
  while (hist.length > fit) hist.shift();
  const c = histEl.getContext("2d");
  c.clearRect(0, 0, W, H);
  // Baseline: white over black, so the empty chart still shows on any background.
  c.fillStyle = "#000"; c.fillRect(0, H - 3 * dpr, W, 3 * dpr);
  c.fillStyle = "#fff"; c.fillRect(0, H - 2 * dpr, W, dpr);
  if (!hist.length) return;
  // Each fight is its own 2px line with a 1px gap (owner 2026-12-13: easy
  // to read — touching bars of one colour merged into blocks).
  const bw = 3 * dpr, barW = 2 * dpr, top = H - 2 * dpr;
  hist.forEach((b, i) => {
    const h = Math.max(dpr, (b.v / 100) * top);
    c.fillStyle = b.color;
    // The newest bar sits against the edge the view is aligned to (owner
    // 2026-12-13): left edge → newest on the left, older bars move right;
    // right edge and centre → newest on the right.
    const x = opts.pos === "left" ? (hist.length - 1 - i) * bw : W - (hist.length - i) * bw + (bw - barW);
    c.fillRect(x, top - h, barW, h);
  });
  const avg = hist.reduce((s, b) => s + b.v, 0) / hist.length;
  // Average: a thin dashed line (white over a black hairline under it, so
  // it reads on black and white) and just the number, small.
  const y = Math.round(top - (avg / 100) * top);
  c.setLineDash([3 * dpr, 3 * dpr]);
  c.lineWidth = dpr;
  c.strokeStyle = "#000"; c.beginPath(); c.moveTo(0, y + dpr * 1.5); c.lineTo(W, y + dpr * 1.5); c.stroke();
  c.strokeStyle = "#fff"; c.beginPath(); c.moveTo(0, y + dpr * 0.5); c.lineTo(W, y + dpr * 0.5); c.stroke();
  c.setLineDash([]);
  c.font = `700 ${Math.round(9 * dpr)}px system-ui, sans-serif`;
  c.textBaseline = y < 11 * dpr ? "top" : "bottom";
  const label = String(Math.round(avg));
  const ly = c.textBaseline === "top" ? y + 3 * dpr : y - dpr;
  c.textAlign = opts.pos === "left" ? "right" : "left"; // the number sits on the far side from the edge
  const lx = opts.pos === "left" ? W - dpr : dpr;
  c.lineJoin = "round"; c.lineWidth = 2.5 * dpr; c.strokeStyle = "#000"; c.strokeText(label, lx, ly);
  c.fillStyle = "#fff"; c.fillText(label, lx, ly);
}
addEventListener("resize", drawHist);
applyOpts();
const gearEl = document.getElementById("zmGear");
const menuEl = document.getElementById("zmMenu");
gearEl.addEventListener("click", () => {
  menuEl.hidden = !menuEl.hidden;
  gearEl.setAttribute("aria-expanded", String(!menuEl.hidden));
});
for (const box of menuEl.querySelectorAll("[data-opt]")) {
  const isRange = box.type === "range"; // Spacing: a number, not on/off
  const isSelect = box.tagName === "SELECT"; // Position: a choice
  if (isRange || isSelect) box.value = String(opts[box.dataset.opt]); else box.checked = !!opts[box.dataset.opt];
  box.addEventListener(isRange ? "input" : "change", () => {
    opts[box.dataset.opt] = isRange ? Number(box.value) : isSelect ? box.value : box.checked;
    try { localStorage.setItem(OPTS_KEY, JSON.stringify(opts)); } catch { /* not saved */ }
    applyOpts();
  });
}

// Name line (owner 2026-11-13): the little text between the meter and the
// odometer naming the victim (on a kill) or the killer (on a death) whose
// lifetime 🪳 is on the meter; at rest it names the followed player, whose
// own value is on the meter. An unknown fight gets a " ?" (the title
// carries the same "?"). Same wording as the title, without the value
// (the odometer already shows it).
const nameEl = document.getElementById("zmName");
const nameVerbEl = nameEl.appendChild(document.createElement("div"));
nameVerbEl.className = "zm-name-verb";
const nameTextEl = nameEl.appendChild(document.createElement("div"));
let lastName = "";
function updateName() {
  // Two lines (owner 2026-12-13): "killed" / "killed by" on top, the name
  // under it; at rest only the followed player's name.
  const verb = displayKind === "kill" ? "killed" : displayKind === "death" ? "killed by" : "";
  const name = displayName + (displayUnknown ? " ?" : displayApprox ? " ~" : "");
  const text = `${verb}|${name}`;
  if (text !== lastName) { nameVerbEl.textContent = verb; nameTextEl.textContent = name; lastName = text; }
}

// Odometer counter (owner 2026-11-13): digit wheels underneath the
// meter. Each wheel is a 0–9 strip repeated 5 times, so the wheel can roll
// forward past 9→0 and backward past 0→9 without ever going the long way
// round (odoStep: a rise 9→0 is +1, a fall 0→9 is −1) and without ever
// running off the end of the strip (a wheel can move up to 9 steps from
// the middle copy and still be on the strip). The roll is driven by JS
// (the step loop below), not a CSS transition — a transition might not
// run on the user's phone, which runs with animations disabled.
// data-value carries the reading for the test harness (the strip's text
// is all ten digits, so it can't be read from the text alone). There are
// NO dashes: a still odometer (unknown fight, or no value yet) keeps its
// last reading, and before the first reading the wheels are simply blank
// (hidden) — never "–––". The wheel count and the decimal point come
// from ?odo (odoLayout): "3" is three whole-number wheels, "2" is two,
// "float" is three wheels with a point after the second (00.0–99.9).
const odoEl = document.getElementById("zmOdo");
const odoStrips = [];
const odoWins = [];
const { wheels: odoWheels, dotAfter: odoDotAfter } = odoLayout(odoMode);
for (let i = 0; i < odoWheels; i++) {
  const win = document.createElement("div");
  win.className = "zm-odo-digit";
  const strip = document.createElement("div");
  strip.className = "zm-odo-strip";
  strip.style.visibility = "hidden"; // blank until the first reading
  for (let copy = 0; copy < 5; copy++) {
    for (const ch of "0123456789") {
      const s = document.createElement("span");
      s.textContent = ch;
      strip.appendChild(s);
    }
  }
  win.appendChild(strip);
  odoEl.appendChild(win);
  odoStrips.push(strip);
  odoWins.push(win);
  if (i + 1 === odoDotAfter) {
    const dot = document.createElement("div");
    dot.className = "zm-odo-dot";
    dot.textContent = ".";
    odoEl.appendChild(dot);
  }
}
// Wheel position, in strip-index units (a float while rolling). The middle
// copy (indices 20–29) is home, so a wheel can roll up to 9 steps either
// way without leaving the strip; it is re-centred when settled.
const odoPos = Array(odoWheels).fill(20);
const odoTarget = Array(odoWheels).fill(20);
const ODO_TAU_MS = 90; // the roll eases into its target
let lastOdo = null; // last 3-digit reading ("024"), or null (never had one)
let lastOdoMs = null;
function updateOdo(value, nowMs) {
  const digits = odoDigits(value, odoMode); // "024" / "24" / "24.3", or null (no value)
  if (digits == null) {
    // No value (unknown fight, or no value yet): the wheels stay where
    // they are — a still odometer keeps its last reading, never dashes.
    // Before the first reading the wheels stay blank (hidden).
    return;
  }
  const text = digits;
  if (text === lastOdo) return;
  const prev = lastOdo == null ? null : Number(lastOdo);
  const next = Number(digits);
  lastOdo = text;
  odoEl.dataset.value = text;
  // First reading: reveal the wheels (they start hidden/blank).
  odoStrips.forEach((strip) => { strip.style.visibility = ""; });
  // Coming out of blank, the wheels have no position — snap them to the
  // reading (no roll from blank). Otherwise roll each wheel in the
  // direction the value moved (odoStep).
  const increasing = prev != null && next > prev;
  // The wheels show digits only — in "float" mode the point in the
  // reading ("55.5") is a fixed dot element between wheels, not a wheel.
  const wheelDigits = digits.replace(".", "");
  odoStrips.forEach((strip, i) => {
    const to = Number(wheelDigits[i]);
    if (prev == null) {
      odoPos[i] = 20 + to;
      odoTarget[i] = 20 + to;
    } else {
      const fromPos = Math.round(odoPos[i]);
      const from = ((fromPos % 10) + 10) % 10;
      odoTarget[i] = fromPos + odoStep(from, to, increasing);
    }
  });
}
// Precise digit height (a float: clientHeight rounds to an integer and the
// error accumulates with the wheel position). Read once and on resize only —
// reading it every frame forced a layout per frame (CPU, 2026-12-13).
let odoH = 0;
// The digit pitch is a WHOLE number of pixels (owner 2026-12-13: the first
// digit sat a pixel higher than the second): at 1.1em the rows fell on
// fractional pixels and each wheel snapped its glyph differently.
const readOdoH = () => {
  odoH = Math.round(parseFloat(getComputedStyle(odoEl).fontSize) * 1.1) || 0;
  odoEl.style.setProperty("--odo-h", odoH + "px");
  odoPaintedH = -1;
};
let odoPaintedH = -1;
const odoPainted = Array(odoWheels).fill(NaN);
addEventListener("resize", readOdoH);
/** True while any wheel is still rolling toward its target. */
const odoRolling = () => odoPos.some((p, i) => p !== odoTarget[i]);
function stepOdo(nowMs) {
  if (lastOdoMs == null) { lastOdoMs = nowMs; return; }
  const dt = Math.max(0, nowMs - lastOdoMs);
  lastOdoMs = nowMs;
  if (dt === 0) return;
  if (!odoH) readOdoH();
  const h = odoH;
  if (h === 0) return;
  const hChanged = odoPaintedH !== h;
  odoPaintedH = h;
  odoStrips.forEach((strip, i) => {
    odoPos[i] = opts.smooth ? odoPos[i] + (odoTarget[i] - odoPos[i]) * (1 - Math.exp(-dt / ODO_TAU_MS)) : odoTarget[i];
    if (Math.abs(odoTarget[i] - odoPos[i]) < 0.005) odoPos[i] = odoTarget[i];
    // Keep the wheel in the middle copy (20 ≤ pos < 30) EVERY frame, not
    // just when settled: shifting by 10 changes nothing on screen (the
    // strip repeats every 10), and it guarantees the strip is always
    // under the window. The old settle-only re-centring let rapid
    // successive rolls (big value jumps) push the wheel past the end of
    // the strip before it ever settled, so it showed a blank wheel.
    while (odoPos[i] < 20) { odoPos[i] += 10; odoTarget[i] += 10; }
    while (odoPos[i] >= 30) { odoPos[i] -= 10; odoTarget[i] -= 10; }
    if (!hChanged && odoPainted[i] === odoPos[i]) return; // settled: no write
    odoPainted[i] = odoPos[i];
    strip.style.transform = `translateY(${-odoPos[i] * h}px)`;
  });
}

// Laser colours (owner 2026-11-13): the live laser takes the fight's
// colour — green on a kill, red on a death (the base, no class), yellow on
// an unknown or uncalculated value, blue when the meter is back at the
// followed player's own value (resting). The marks it leaves take the
// same colour (placeMark, below).
const LASER_COLORS = ["zm-green", "zm-yellow", "zm-blue"];
function setLaserColor(kind) {
  const cls = kind === "kill" ? "zm-green" : kind === "unknown" ? "zm-yellow" : kind === "rest" ? "zm-blue" : null;
  for (const el of laserEls) {
    el.classList.remove(...LASER_COLORS);
    if (cls) el.classList.add(cls);
  }
  // death: no class (red is the base)
}
setLaserColor("rest"); // resting at the player's own value: blue

// A mark lands 1 s after its trigger (owner 2026-11-13): 1 s after the
// roach arrives at the level, 1 s after it departs, 1 s after an unknown
// fight shows. The mark then stays 4 s from placement (placeMark).
const MARK_DELAY_MS = 1000;
let markGen = 0; // increments when the meter goes back to rest — cancels pending mark placements
function scheduleMark(zerg, kind, unknown = false) {
  if (zerg == null) return;
  const gen = markGen;
  setTimeout(() => { if (gen === markGen) placeMark(zerg, kind, unknown); }, MARK_DELAY_MS);
}

// Mirror (owner 2026-11-13): an unknown opponent — a killer or victim
// with no lifetime 🪳 — is an indicator of unknown value, so the roach
// mirrors horizontally back and forth a few times (3 cycles) while that
// queue event shows. JS timers, not a CSS animation: the user's phone
// runs with animations disabled, and a CSS animation might not run there.
// A new sequence restarts cleanly (a known fight stops it outright).
let mirrorTimer = null;
let mirrorStep = 0;
function startMirroring() {
  stopMirroring();
  mirrorStep = 0;
  const step = () => {
    mirrorStep++;
    roachEl.classList.toggle("zm-mirror", mirrorStep % 2 === 1); // mirrored on odd steps
    if (mirrorStep < 6) mirrorTimer = setTimeout(step, 300); // 3 back-and-forth cycles
    else { roachEl.classList.remove("zm-mirror"); mirrorTimer = null; }
  };
  step();
}
function stopMirroring() {
  if (mirrorTimer != null) { clearTimeout(mirrorTimer); mirrorTimer = null; }
  roachEl.classList.remove("zm-mirror");
}
const MARK_MS = 10000; // kill/death marks stay 10 s (owner 2026-11-13)
const MARK_UNKNOWN_MS = 4000; // unknown marks stay 4 s
const marks = []; // { line, num } pairs, oldest first — the line and its queue number go together
// Queue numbers (owner 2026-11-13): a mark's number is its position among
// the marks on screen — 1 for the oldest visible mark, then 2, 3, … — and
// only while multiple marks are visible. A lone mark carries no number
// at all (owner 2026-11-13); the number only means something when there
// are several marks to tell apart. When a mark expires the rest renumber;
// when all marks are gone the count is 0 and the next mark is 1 again.
function renumberMarks() {
  marks.forEach((m, i) => { m.num.textContent = marks.length > 1 ? String(i + 1) : ""; });
}
function placeMark(zerg, kind, unknown = false) {
  const y = valueToY(zerg);
  if (y == null) return;
  // Side (owner 2026-12-13): kills right of the roach, deaths left — mirror
  // images. Colour: green kill, red death (the base), yellow unknown (on
  // its fight's side).
  const cls = (kind === "death" ? " zm-left" : "") + (unknown ? " zm-yellow" : kind === "kill" ? " zm-green" : "");
  const line = document.createElement("div");
  line.className = "zm-mark" + cls;
  line.style.top = `${(y * 100).toFixed(3)}%`;
  const num = document.createElement("div");
  num.className = "zm-mark-num" + cls;
  num.style.top = line.style.top;
  meterEl.appendChild(line);
  meterEl.appendChild(num);
  const pair = { line, num };
  marks.push(pair);
  renumberMarks();
  if (marks.length > 8) { const old = marks.shift(); old.line.remove(); old.num.remove(); renumberMarks(); }
  setTimeout(() => {
    const i = marks.indexOf(pair);
    if (i >= 0) { marks.splice(i, 1); renumberMarks(); }
    line.remove();
    num.remove();
  }, unknown ? MARK_UNKNOWN_MS : MARK_MS);
}

let me = null; // { cid, name, cached: { adjs, zerg } | null }
let ranks = null; // slug -> { name, adjs, zerg }
let ranksP = null;
let cidNamesP = null;
let lifeZerg = null; // the followed player's lifetime 🪳 (the resting value)
let currentValue = null; // the target the motion chases (null = no reading yet)
let displayName = target || "Zerg meter";
let displayKind = null; // "kill" | "death" | null (resting: own lifetime)

document.title = target ? `🪳 Zerg meter — ${target}` : "🪳 Zerg meter";

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function loadRanks() {
  if (ranksP) return ranksP;
  ranksP = (async () => {
    const j = await getJson("data/ranks.json");
    const ci = (c) => j.cols.indexOf(c);
    const iS = ci("slug"), iN = ci("name"), iA = ci("adjs");
    const iF = ci("inflation"), iAp = ci("apk"), iLo = ci("apkLo"), iR = ci("rvp"), iC = ci("crp");
    const colOf = (id) => (ci(id) >= 0 ? j.rows.map((r) => r[ci(id)]) : []);
    const tp = traitPools({ adjs: colOf("adjs"), ivi: colOf("ivi"), inflation: colOf("inflation"), apk: colOf("apk") });
    const apkTop = tp.apk.length ? tp.apk[tp.apk.length - 1] : null;
    ranks = new Map(j.rows.map((r) => {
      const o = { name: r[iN], adjs: r[iA] };
      // Zerg score, best source first (owner 2026-12-13, "find more values"):
      // 1. the real 🪳 (🤝 assists per kill from ≥ 100 Honu session kills);
      // 2. "~" the same with 🤝 from ≥ 50 kills (ranks.json "apkLo", meter
      //    only, noisier);
      // 3. "~" inflation alone (🤝 taken as the top of the pool, so the
      //    lower of the two is the inflation part: an upper bound).
      // o.noApk: ranked but no real 🤝 yet — the meter asks the cache to
      // fetch this player's Honu detail (/seen).
      const inf = iF >= 0 ? r[iF] : null, rv = iR >= 0 ? r[iR] : null, cr = iC >= 0 ? r[iC] : null;
      const apk = iAp >= 0 ? r[iAp] : null, apkLo = iLo >= 0 ? r[iLo] : null;
      const z = zergScore(tp, inf, apk, rv, cr)
        || (o.approx = true, zergScore(tp, inf, apkLo, rv, cr) || zergScore(tp, inf, apkTop, rv, cr));
      o.zerg = z ? z.score : null;
      o.noApk = apk == null;
      return [r[iS], o];
    }));
    if (!scale) {
      const z = sortedFinite([...ranks.values()].filter((o) => !o.approx).map((o) => o.zerg));
      if (z.length) {
        scale = { month: scaleMonth, lo: quantile(z, 0.05), mid: quantile(z, 0.5), hi: quantile(z, 0.95) };
        try { localStorage.setItem(SCALE_KEY, JSON.stringify(scale)); } catch { /* not saved: recalibrates next load */ }
        paintStripe(scale);
      }
    }
  })();
  return ranksP;
}

function loadCidNames() {
  if (cidNamesP) return cidNamesP;
  cidNamesP = getJson("data/cid-names.json").then((j) => (j && typeof j === "object" ? j : {}), () => ({}));
  return cidNamesP;
}

// One lookup per opponent cid (live.mjs person() pattern, trimmed to what
// the meter needs: the opponent's lifetime 🪳). Returns { name, zerg } or
// null (name genuinely unresolvable). zerg is null for an unknown opponent
// — a killer or victim with no lifetime 🪳 — who still joins the queue as
// a mirror event (their name is known, their value isn't). A TRANSIENT
// lookup failure (Census slow or down) REJECTS instead of resolving null,
// so the cached entry is dropped and the next poll retries it — a slow
// Census delays the kill, it must never lose it (2026-11-13: Census
// answered a characters_event query in 3.9 s, and kills were going
// undetected while the poll cursor had already moved past them).
// Cache requests (owner 2026-12-13): names gathered here and sent once a
// minute to the shared-cache Worker — the same /add and /seen the main page
// uses. /add allows 20 names per hour per IP (10 per request), so the meter
// keeps to that; /seen allows 30 a minute. Each name is sent once per page
// load. PC only (the meter follows PC players). No-op in demo mode.
const CACHE_WORKER = "https://ps2-elite-kd-cache.dayset.workers.dev";
const cacheQ = { add: [], seen: [] };
const cacheSent = new Set();
let addsThisHour = 0, addHour = 0;
function askCache(kind, name) {
  const key = `${kind}:${slugKey(name)}`;
  if (demo || !name || cacheSent.has(key)) return;
  cacheSent.add(key);
  cacheQ[kind].push(name);
}
function flushCache() {
  const hour = Math.floor(Date.now() / 3.6e6);
  if (hour !== addHour) { addHour = hour; addsThisHour = 0; }
  const post = (path, names) => fetch(`${CACHE_WORKER}/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names }),
  }).catch(() => {});
  const add = cacheQ.add.splice(0, Math.min(10, 20 - addsThisHour));
  if (add.length) { addsThisHour += add.length; post("add", add); }
  const seen = cacheQ.seen.splice(0, 10);
  if (seen.length) post("seen", seen);
}
if (!demo) setInterval(flushCache, 60000);

const peopleP = new Map();
function opponentZerg(cid) {
  if (peopleP.has(cid)) return peopleP.get(cid);
  const pr = (async () => {
    let name = "";
    let failed = false; // a fetch threw: transient, retry next time
    try {
      const hit = cidNameEntry(await loadCidNames(), cid);
      if (hit) name = hit.name;
    } catch { failed = true; }
    if (!name) {
      try {
        const j = await getJson(`${CENSUS}character?character_id=${cid}&c:show=character_id,name.first,faction_id`);
        const ch = (j.character_list || [])[0];
        if (ch && ch.name && ch.name.first) name = ch.name.first;
      } catch { failed = true; }
    }
    if (!name) {
      if (failed) throw new Error("opponent name lookup failed (transient)");
      return null; // genuinely unknown name: cache the null
    }
    await loadRanks();
    const c = ranks.get(slugKey(name));
    // Feed the cache (owner 2026-12-13): an opponent who isn't ranked goes to
    // /add (collected on the next update); a ranked one with no real 🤝 goes
    // to /seen (its Honu detail is fetched first on the next update).
    if (!c) askCache("add", name); else if (c.noApk) askCache("seen", name);
    return { name, zerg: c && Number.isFinite(c.zerg) ? c.zerg : null, approx: !!(c && c.approx && Number.isFinite(c.zerg)) };
  })();
  peopleP.set(cid, pr);
  pr.catch(() => peopleP.delete(cid));
  return pr;
}

// Every kill and death joins the fight queue (owner 2026-11-13): the
// meter plays them in fight order, one per dwell, so no fight is skipped
// when several land at once and deaths show exactly like kills. The queue
// dedups (the stream and the 1 s poll deliver the same fight twice); an
// unknown opponent joins as a mirror event, not a number. Returns a
// promise of "queued" | "unknown" (name genuinely unresolvable), and
// REJECTS on a transient lookup failure so the caller can retry.
const fightQueue = createFightQueue({ dwellMs: 2000, max: 20 });
function offerFight(oppCid, ts, kind) {
  return opponentZerg(oppCid).then((o) => {
    if (!o) return "unknown";
    fightQueue.offer({ opp: oppCid, ts, kind, zerg: o.zerg, name: o.name, approx: o.approx });
    return "queued"; // offered (or already queued — the queue dedups)
  });
}

function onDeath(ev, ts) {
  offerFight(ev.opp, ts, ev.kind);
}

// Backup poll of "last" (owner 2026-11-13; rate 2026-12-13): every 10 s
// while the live stream is open (it already delivers each fight at once),
// every second while it is down or reconnecting. The recent KILLs and
// DEATHs from Census characters_event, oldest first, so the queue plays
// them in fight order. This is what keeps the meter a live stream: it
// catches up on load and it self-heals when the stream stalls or drops —
// the stream is kept for instant updates, the poll is the backstop. A
// failed tick just skips; the next second retries. Hidden tabs don't poll
// (nobody is watching; resumes instantly on return).
const RECENT_WINDOW_S = 120; // on load, only fights from the last 2 min queue up; older is history
let pollHighTs = null; // the newest fight timestamp the poll has ever offered
let pollPrimed = false;
function pollLast() {
  if (!me || document.hidden) return;
  const base = `${CENSUS}characters_event/?character_id=${me.cid}`;
  Promise.all([
    getJson(`${base}&type=KILL&c:limit=10&c:sort=timestamp:-1`),
    getJson(`${base}&type=DEATH&c:limit=10&c:sort=timestamp:-1`),
  ]).then(([k, d]) => {
    const rows = [
      ...(k.characters_event_list || []).map((r) => parseLastEventRow(r, "kill")),
      ...(d.characters_event_list || []).map((r) => parseLastEventRow(r, "death")),
    ].filter(Boolean).sort((a, b) => a.ts - b.ts); // oldest first
    if (!rows.length) { pollPrimed = true; return; }
    let batch;
    if (!pollPrimed) {
      // Catch-up on load: the recent fights queue up in order; if none
      // are recent, only the newest one shows (the resting "last").
      const nowSec = Math.floor(Date.now() / 1000);
      batch = rows.filter((r) => r.ts >= nowSec - RECENT_WINDOW_S);
      if (!batch.length) batch = [rows[rows.length - 1]];
      pollPrimed = true;
    } else {
      batch = rows.filter((r) => pollHighTs == null || r.ts > pollHighTs);
    }
    for (const e of batch) {
      // The cursor advances only once the fight's lookup RESOLVED (queued
      // or genuinely unknown) — never when the row is merely seen. A slow
      // Census delays the offer, it doesn't lose the kill: the next polls
      // re-fetch and re-offer the same rows (cheap — the lookup promise
      // is cached, the queue dedups), and the cursor moves only when the
      // lookup lands. A transient lookup failure rejects, the cursor
      // stays, and the next second retries.
      offerFight(e.opp, e.ts, e.kind).then(() => {
        if (pollHighTs == null || e.ts > pollHighTs) pollHighTs = e.ts;
      }).catch(() => { /* transient: cursor stays, next second retries */ });
    }
  }).catch(() => { /* next second retries */ });
}

let ws = null;
let backoff = 2000;
let connectTimer = null;
let openedAt = 0;
let connectStartedAt = 0;

function connect() {
  // Never open a second socket while one is live or connecting (live.mjs).
  if (ws && ws.readyState === WebSocket.CONNECTING && connectStartedAt && Date.now() - connectStartedAt > 30000) { try { ws.close(); } catch {} ws = null; }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
  try { ws = new WebSocket(STREAM); } catch { retry(); return; }
  connectStartedAt = Date.now();
  ws.onopen = () => {
    backoff = 2000;
    openedAt = Date.now();
    ws.send(JSON.stringify({ service: "event", action: "subscribe", characters: [me.cid], eventNames: ["Death"] }));
  };
  ws.onmessage = (m) => {
    let j;
    try { j = JSON.parse(m.data); } catch { return; }
    if (j.type !== "serviceMessage") return;
    const ev = classifyDeath(j.payload, me.cid);
    if (ev) onDeath(ev, Number(j.payload.timestamp) || null);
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

async function startLive() {
  if (!target) return;
  try {
    const bare = target.replace(/^\s*\[[^\]]*\]\s*/, "").trim().toLowerCase();
    const j = await getJson(`${CENSUS}character?name.first_lower=${encodeURIComponent(bare)}&c:show=character_id,name.first,faction_id`);
    const ch = (j.character_list || [])[0];
    if (!ch) return; // unknown name: the meter stays empty
    me = { cid: String(ch.character_id), name: ch.name.first, cached: null };
    displayName = me.name;
    document.title = `🪳 Zerg meter — ${me.name}`;
    await loadRanks();
    me.cached = ranks.get(slugKey(me.name)) || null;
    // The followed player gets the same cache requests as opponents: not
    // ranked → /add, no real 🤝 → /seen. Without any own 🪳 the meter still
    // reads every opponent; it just has no resting level to drop back to.
    if (!me.cached) askCache("add", me.name); else if (me.cached.noApk) askCache("seen", me.name);
    lifeZerg = me.cached && Number.isFinite(me.cached.zerg) ? me.cached.zerg : null;
    currentValue = meterValue(lifeZerg, null); // rest at own lifetime 🪳 until the first fight
    connect();
    pollLast(); // catch up on load: the last fight shows at once, no waiting
    const nextPoll = () => setTimeout(() => { pollLast(); nextPoll(); }, ws && ws.readyState === WebSocket.OPEN ? 10000 : 1000);
    nextPoll();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) pollLast(); });
  } catch { /* Census / ranks unreachable: the meter stays empty */ }
}

// Demo (?demo=1): a slow sine with a step jump every 12 s, so the rise
// (slowed jump) and the fall (slide) are both visible with no network.
function demoTarget(nowMs) {
  const t = nowMs / 1000;
  const base = 55 + 22 * Math.sin(t / 4);
  return base + (Math.floor(t / 12) % 2 === 0 ? 0 : 14);
}

let lastShown = null;
let lastTitle = "";
let faded = false; // the meter has faded down to rest after the idle window
let pendingMark = null; // the fight on display whose mark isn't placed yet
let displayUnknown = false; // the fight on display has no lifetime 🪳 to show
let displayApprox = false; // the fight's 🪳 is an estimate ("~" on the name line)
function frame(nowMs) {
  // The queue's turn: one fight per dwell, in fight order. The title is
  // rebuilt for every new fight even when the value is unchanged (two
  // opponents can share a Zerg), so it gets its own check below.
  const next = demo ? null : fightQueue.tick(nowMs);
  if (next) {
    motion.cancelDecay(); // a new fight interrupts the slow decay at once
    // The roach leaves the previous fight's mark as it departs (it got as
    // close as the dwell allowed); the new fight's mark waits for arrival.
    if (pendingMark) scheduleMark(pendingMark.zerg, pendingMark.kind);
    pendingMark = null;
    if (next.zerg == null) {
      // Unknown opponent (no lifetime 🪳): the roach stays where it is
      // and mirrors back and forth (an indicator of unknown value); the
      // mark goes at the level it's standing on, 1 s after the fight
      // shows. The title reads "Zerg ?" — never a number that isn't the
      // opponent's.
      displayName = next.name;
      displayKind = next.kind;
      displayUnknown = true;
      displayApprox = false;
      faded = false;
      setLaserColor("unknown"); // yellow
      if (hist.length) pushHist(hist[hist.length - 1].v, "#ffd21f"); // unknown: repeat the last height
      startMirroring();
      scheduleMark(motion.displayed, next.kind, true); // unknown mark: yellow, on its fight's side
    } else {
      stopMirroring();
      currentValue = meterValue(lifeZerg, next.zerg);
      displayName = next.name;
      displayKind = next.kind;
      displayUnknown = false;
      displayApprox = !!next.approx;
      faded = false;
      setLaserColor(next.kind); // kill: green, death: red
      pushHist(next.zerg, next.kind === "kill" ? "#22ff22" : "#ff3030");
      pendingMark = next;
    }
  }
  // Decay (owner 2026-11-13): no kills or deaths shown for 10 s and the
  // queue empty — the meter fades down to rest (own lifetime 🪳). The
  // fall motion glides it down; a new fight resets the clock. Unranked
  // followed players have no rest position, so they stay on the last fight.
  if (!demo && lifeZerg != null && shouldFadeDown({
    queueEmpty: fightQueue.size === 0,
    hasCurrent: fightQueue.current != null,
    currentSinceMs: fightQueue.currentSince,
    nowMs,
    faded,
  })) {
    faded = true;
    // Back to blue (rest): the burst is over — clear the marks and reset
    // the notch counter, so the next burst starts at 1. Pending mark
    // placements are cancelled (the generation bump), and the departing
    // fight leaves no mark (it was 10 s ago; the meter is at rest).
    markGen++;
    for (const m of marks) { m.line.remove(); m.num.remove(); }
    marks.length = 0;
    pendingMark = null;
    stopMirroring();
    setLaserColor("rest"); // back at the player's own value: blue
    // The decay itself is slow and gradual (owner 2026-11-13): 10 s of
    // waiting, then the next 10 s sinking (or rising) to the player's
    // value on a linear glide — not the fast fall motion.
    if (opts.smooth) motion.startDecay(lifeZerg, DECAY_MS, nowMs); // snap mode just jumps to rest
    currentValue = lifeZerg;
    displayName = me.name;
    displayKind = null;
    displayUnknown = false;
    displayApprox = false;
  }
  const shown = motion.update(demo ? demoTarget(nowMs) : currentValue, nowMs);
  // The mark goes down 1 s after the roach arrives at the level — never
  // before it moved. (A big fall can outlast the dwell; the departure
  // above covers that case.)
  if (pendingMark && hasArrived(shown, pendingMark.zerg)) {
    scheduleMark(pendingMark.zerg, pendingMark.kind);
    pendingMark = null;
  }
  // One transform on the rail moves roach + laser together (compositor
  // only). 0.05 Zerg ≈ 1 px on a full-height meter: smaller moves skip.
  if (shown != null && (lastShown == null || Math.abs(shown - lastShown) > 0.05)) {
    lastShown = shown;
    railEl.style.transform = `translateY(${(valueToY(shown) * 100).toFixed(2)}%)`;
    railEl.hidden = false;
  }
  if (shown != null) {
    const t = fightTitle(displayKind, displayName, displayUnknown ? null : shown);
    if (t !== lastTitle) { document.title = t; lastTitle = t; }
  }
  updateName(); // the victim/killer line between the meter and the odometer
  updateOdo(displayUnknown ? null : shown, nowMs); // unknown fight: no value — the wheels hold their last reading, never dashes
  stepOdo(nowMs);
  // Low-CPU loop (owner 2026-12-13, stream overlay): no per-frame
  // animation-frame loop. 20 steps/s while something moves (the CSS
  // transition on the rail and wheels fills the gaps), 4 steps/s at rest —
  // enough for the queue dwell and the idle fade, nothing is drawn.
  const moving = demo || odoRolling() || (shown != null && currentValue != null && Math.abs(shown - currentValue) > 0.05) || fightQueue.size > 0;
  setTimeout(() => frame(performance.now()), moving ? 50 : 250);
}

frame(performance.now());
if (demo) displayName = target || "Demo";
else startLive();
