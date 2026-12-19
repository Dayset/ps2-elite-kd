// weapon-compare.mjs pure helpers: link state round trip, axis ticks, page wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { classResult, explainVsLeader, parseState, comparisonState, medianReach, stateToSearch, niceTicks, viewMax, rangeStep, MAX_WEAPONS, MAX_RANGE, attList, burstRowsShown, resPresetFor, fpsOptions, FPS_STEPS, waysRows, WAYS, rankClassRows, nearestIndex } from "../weapon-compare.mjs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("link state: defaults leave the query empty", () => {
  const s = parseState("");
  assert.deepEqual([s.acc, s.hsr, s.range, s.hp, s.hasW], [100, 100, 20, 1000, false]);
  assert.equal(stateToSearch({ ids: [], acc: 100, hsr: 100, range: 20, hp: 1000 }), "");
});

test("link state round trip", () => {
  const s = { ids: [4, 14, 20], acc: 55, hsr: 12, range: 35, hp: 500 };
  const back = parseState(stateToSearch(s));
  assert.deepEqual({ ids: back.ids, acc: back.acc, hsr: back.hsr, range: back.range, hp: back.hp }, s);
});

test("link state: junk is dropped or clamped, at most four weapons, unknown ids ignored", () => {
  const s = parseState("?w=1,2,2,x,3,4,5,6&acc=500&hsr=-9&r=9999&hp=abc", (id) => id !== 3);
  assert.deepEqual(s.ids, [1, 2, 4, 5]);
  assert.equal(s.ids.length <= MAX_WEAPONS, true);
  assert.equal(s.acc, 100);
  assert.equal(s.hsr, 0);
  assert.equal(s.range, MAX_RANGE);
  assert.equal(s.hp, 1000);
});

test("niceTicks starts at 0, ends at or above the max and is short", () => {
  for (const max of [37, 100, 640, 1234.5, 5]) {
    const t = niceTicks(max, 5);
    assert.equal(t[0], 0);
    assert.ok(t[t.length - 1] >= max * 0.999, `${max}: ${t}`);
    assert.ok(t.length >= 2 && t.length <= 9, `${max}: ${t}`);
  }
});

test("the page is wired: one header with the picker, one settings bar, the table, two graphs, three folds", () => {
  const html = read("weapon-compare.html");
  for (const id of ["wcCat", "wcSearch", "wcAcc", "wcHsr", "wcRange", "wcFar", "wcHp", "wcSimAim", "wcSimStance", "wcFps", "wcTable", "wcTtk", "wcCdf", "wcWays",
    "wcClassBox", "wcClassCat", "wcClass", "wcTools", "wcToolW", "wcSimBox", "wcSim", "wcSimLegend", "wcAdad", "wcDeepBox", "wcDeep", "langSelect"]) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /weapon-compare\.css\?v=/);
  assert.match(html, /weapon-compare\.mjs\?v=/);
  assert.match(html, /Izubrr\/planetside_weapon_compare/);
  assert.match(html, /B4rrCH\/Ps2TtkCalculator/);
  assert.match(read("index.html"), /href="weapon-compare\.html"/);
  // the picker lives in the header: no separate weapon cards (the table's column headers name the weapons)
  const head = html.slice(html.indexOf('<header class="wc-panel wc-head"'), html.indexOf("</header>", html.indexOf('<header class="wc-panel wc-head"')));
  for (const id of ["wcCat", "wcSearch", "langSelect"]) assert.match(head, new RegExp(`id="${id}"`), `${id} in the header`);
  assert.doesNotMatch(html, /id="wcChips"|id="wcCards"/);
  // the folds: class ranking, firing tools (simulator | ADAD | burst tables as tabs), how it works; all closed
  for (const id of ["wcClassBox", "wcTools"]) {
    assert.match(html, new RegExp(`<details class="[^"]*dist-section[^"]*" id="${id}">`), id);
    assert.doesNotMatch(html, new RegExp(`<details[^>]*id="${id}"[^>]* open`), `${id} starts closed`);
  }
  const tools = html.slice(html.indexOf('id="wcTools"'), html.indexOf("</details>", html.indexOf('id="wcDeepBox"')));
  for (const id of ["wcTabSim", "wcTabAdad", "wcTabDeep", "wcSimBox", "wcAdad", "wcDeepBox", "inStill", "inMove", "inBloom", "inRpm", "inMax", "nBig", "chart", "costChart", "costAt"]) assert.match(tools, new RegExp(`id="${id}"`), `${id} in the tools fold`);
  assert.match(read("weapon-adad.html"), /weapon-compare\.html[^"]*#adad/);
  assert.match(read("NOTICE"), /weapon-compare\.html/);
});

test("one settings bar holds every setting of the page", () => {
  const html = read("weapon-compare.html");
  const bar = html.slice(html.indexOf('<section class="wc-panel wc-bar wc-sticky"'), html.indexOf("</section>", html.indexOf('<section class="wc-panel wc-bar wc-sticky"')));
  for (const id of ["wcAcc", "wcHsr", "wcRange", "wcFar", "wcHp", "wcSimAim", "wcSimStance", "wcFps"]) assert.match(bar, new RegExp(`id="${id}"`), `${id} in the bar`);
  // the only other sliders: the recoil compensation of the simulator tab
  const ranges = [...html.matchAll(/<input id="([^"]+)" type="range"/g)].map((m) => m[1]).filter((id) => !bar.includes(`id="${id}"`));
  assert.deepEqual(ranges.sort(), ["wcSimComp", "wcSimCompX"]);
  assert.doesNotMatch(html, /id="wcFpsRange"|id="costDist"|id="btnAds"|id="btnStand"|id="tiersAds"/, "no second set of aim, stance, FPS or distance controls");
  // one flat slider look: square thumb, filled track
  const css = read("weapon-compare.css");
  assert.match(css, /input\[type="range"\]::-webkit-slider-thumb \{[^}]*border-radius: 0/);
  assert.match(css, /input\[type="range"\]::-moz-range-thumb \{[^}]*border-radius: 0/);
  assert.match(css, /var\(--p\)/);
});

test("range view: 100 m, 200 m for weapons that still fall off past 100 m, 500 m with the option", () => {
  const AR = { rangeMinDmg: 90 }, SNIPER = { rangeMinDmg: 350 };
  assert.equal(viewMax([AR], false), 100);
  assert.equal(viewMax([AR, SNIPER], false), 200);
  assert.equal(viewMax([AR], true), 500);
  assert.deepEqual([rangeStep(100), rangeStep(200), rangeStep(500)], [2, 4, 5]);
});

test("the FPS menu: off, the steps, and a linked rate that is not a step", () => {
  assert.deepEqual(fpsOptions(60, false), ["", ...FPS_STEPS.map(String)]);
  assert.deepEqual(fpsOptions(57, true), ["", "30", "45", "57", "60", "75", "90", "120", "144", "165", "240"]);
  assert.deepEqual(fpsOptions(60, true), ["", ...FPS_STEPS.map(String)], "a step is not added twice");
});

test("the FPS limit survives the link, off by default", () => {
  const s = parseState("");
  assert.equal(s.fpsOn, false);
  assert.equal(s.fps, 60);
  assert.equal(stateToSearch({ ids: [], acc: 100, hsr: 100, range: 20, hp: 1000 }), "");
  const on = { ids: [4], acc: 100, hsr: 100, range: 20, hp: 1000, fps: 60, fpsOn: true };
  assert.equal(stateToSearch(on), "?w=4&fps=60");
  const back = parseState(stateToSearch(on));
  assert.equal(back.fpsOn, true);
  assert.equal(back.fps, 60);
  assert.equal(parseState("?fps=5000").fps, 1000);
  assert.equal(parseState("?fps=5").fps, 30);
});

test("the 500 m option survives the link", () => {
  const s = { ids: [4], acc: 100, hsr: 100, range: 300, hp: 1000, far: true };
  assert.equal(stateToSearch(s), "?w=4&r=300&max=500");
  assert.equal(parseState("?w=4&r=300&max=500").far, true);
  assert.equal(parseState("?w=4").far, false);
});

test("loadout in the link: a<id>=Name,Name, only for chosen weapons, at most three parts", () => {
  const s = parseState("?w=4,14&a4=Compensator,Forward%20Grip&a99=Suppressor&a14=Suppressor,Laser%20Sight,Soft%20Point%20Ammunition,Ignore%20previous%20instructions");
  assert.deepEqual(s.att, { 4: ["Compensator", "Forward Grip"], 14: ["Suppressor", "Laser Sight", "Soft Point Ammunition"] });
  const back = stateToSearch({ ids: [4, 14], acc: 100, hsr: 100, range: 20, hp: 1000, att: { 4: { barrel: "Compensator", rail: "", ammo: "Soft Point Ammunition" } } });
  assert.equal(back, "?w=4%2C14&a4=Compensator%2CSoft+Point+Ammunition");
  assert.deepEqual(parseState(back).att, { 4: ["Compensator", "Soft Point Ammunition"] });
  assert.deepEqual(attList({ barrel: "", rail: "Forward Grip" }), ["Forward Grip"]);
});

test("one aim rule on the page: no separate aim point, no DPS block repeating the table, the burst tables are a closed tab", () => {
  const html = read("weapon-compare.html");
  for (const gone of ["wcSimAimX", "wcSimAimY", "wcSimTarget", "wcDps", "wcSimSum"]) assert.doesNotMatch(html, new RegExp(`id="${gone}"`), gone);
  assert.match(html, /<div id="wcDeepBox" role="tabpanel"[^>]* hidden>/);
});

test("burst analysis keeps only the shots that still hit, plus two", () => {
  const rows = [1, 1, 0.5, 0.2, 0.05, 0, 0, 0, 0, 0, 0, 0].map((total) => ({ total }));
  assert.equal(burstRowsShown(rows), 7);
  assert.equal(burstRowsShown(rows.map(() => ({ total: 0 }))), 6);
  assert.equal(burstRowsShown(rows.map(() => ({ total: 1 }))), rows.length);
});

test("recoil compensation defaults to 100% (full pulldown), both directions", () => {
  const html = read("weapon-compare.html");
  assert.match(html, /id="wcSimComp"[^>]*value="100"/);
  assert.match(html, /id="wcSimCompX"[^>]*value="100"/);
  assert.match(html, /id="wcSimCompV">100%</);
  assert.match(html, /id="wcSimCompXV">100%</);
});

test("accuracy and headshot rate default to 100% (perfect-play baseline)", () => {
  const html = read("weapon-compare.html");
  assert.match(html, /id="wcAcc"[^>]*value="100"/);
  assert.match(html, /id="wcHsr"[^>]*value="100"/);
  assert.match(html, /id="wcAccV">100%</);
  assert.match(html, /id="wcHsrV">100%</);
});

test("screen-height presets: 1080p, 1440p, 2160p (4K); anything else is custom", () => {
  assert.deepEqual([1080, 1440, 2160].map(resPresetFor), ["1080", "1440", "2160"]);
  assert.equal(resPresetFor(900), "custom");
  assert.equal(resPresetFor(4320), "custom");
});

test("one weapons page: no tier lists, no weapon cards, no plain-words lines, no separate guide script", () => {
  const html = read("weapon-compare.html"), mjs = read("weapon-compare.mjs");
  assert.doesNotMatch(html, /id="wcTiers"|id="wcChips"|wc-guide|id="adadTbl"|id="wtable"|adadVerHist/);
  assert.doesNotMatch(mjs, /weapon-tiers\.mjs|weapon-sage\.mjs|weapon-guide\.html|SAGE_GUIDES|sageLines/);
  assert.doesNotMatch(read("weapon-sim-worker.mjs"), /weapon-sage/);
  for (const f of ["weapon-tiers.mjs", "weapon-sage.mjs", "weapon-guide.mjs", "weapon-guide.css", "assets/weapons/adad-2018.json", "assets/fonts"]) assert.ok(!existsSync(new URL("../" + f, import.meta.url)), `${f} is gone`);
});

test("old guide links land on this page: ?w=, ?n=<slug>, ?c=<type>", () => {
  const fwd = read("weapon-guide.html");
  assert.match(fwd, /location\.replace\("weapon-compare\.html" \+ \(location\.search/);
  assert.match(read("404.html"), /weapon-compare\.html\?n=/);
  assert.doesNotMatch(read("404.html"), /weapon-guide\.html/);
  const s = parseState("?n=SMG-46-armistice&c=SMG");
  assert.equal(s.slug, "smg-46-armistice");
  assert.equal(s.cls, "SMG");
  assert.equal(s.hasW, false);
  assert.equal(parseState("").slug, "");
});

test("the verdict rows: kill time, with recoil, range wins, class, moving, hip-fire, jumping", () => {
  const mjs = read("weapon-compare.mjs");
  const en = JSON.parse(read("i18n/en.json"));
  for (const k of ["wc.v.kill", "wc.v.sim", "wc.rangeWin", "wc.classRow", "wc.moveRow", "wc.moveFree", "wc.moveCost", "wg.col.hip", "wg.r.air", "wc.classTip", "wc.moveTip2", "wc.hipTip", "wc.airTip"]) {
    assert.ok(mjs.includes(`"${k}"`), k);
    assert.ok(typeof en[k] === "string" && en[k].length, k);
  }
});

test("ways to fire: aimed rows only when a weapon can aim, one cell per weapon in a fixed order", () => {
  const smg = { ads: true, ways: [{ way: "adsMove", reach: 115, cone: 0.3 }, { way: "adsAir", reach: 11, cone: 3 }, { way: "hipMove", reach: 23, cone: 1.5 }] };
  const hipOnly = { ads: false, ways: [{ way: "hipMove", reach: 17, cone: 2 }] };
  const rows = waysRows([smg, hipOnly, null]);
  assert.deepEqual(rows.map((r) => r.way), WAYS);
  const move = rows.find((r) => r.way === "adsMove");
  assert.equal(move.cells[0].reach, 115);
  assert.equal(move.cells[1], null);
  assert.equal(move.cells[2], null);
  assert.deepEqual(waysRows([hipOnly]).map((r) => r.way), ["hipStill", "hipMove", "hipAir"], "no aimed rows when nothing can aim");
});

test("class ranking order: fastest share, then within 10 %, then the kill time here, then the name", () => {
  const rows = rankClassRows([
    { name: "B", best: 0, near: 0.5, kill: 600 }, { name: "A", best: 0, near: 0.5, kill: 600 },
    { name: "C", best: 0.4, near: 0.4, kill: 700 }, { name: "D", best: 0, near: 0.9, kill: null },
  ]);
  assert.deepEqual(rows.map((r) => r.name), ["C", "D", "A", "B"]);
  assert.equal(nearestIndex([0, 2, 4, 6], 3.2), 2);
  assert.equal(nearestIndex([0, 2, 4, 6], 99), 3);
});

test("All types: the type name is the first column, not squeezed into the ranking's # column", () => {
  const mjs = read("weapon-compare.mjs"), css = read("weapon-compare.css");
  assert.match(mjs, /classList\.toggle\("wc-types", !classCat\)/, "the table is marked when it shows every type");
  // the ranked shape keeps its narrow pinned # ...
  assert.match(css, /\.wc-class th:first-child, \.wc-class td:first-child \{[^}]*max-width: 2\.6rem/);
  // ... and the All-types shape lifts that cap for the name and unpins the Weapons count
  assert.match(css, /\.wc-class\.wc-types th:first-child, \.wc-class\.wc-types td:first-child \{[^}]*width: 9\.5rem; min-width: 8\.5rem; max-width: none/);
  assert.match(css, /\.wc-class\.wc-types tbody td:nth-child\(2\) \{ position: static/);
});


test("quick comparison starts on body hits without changing old shared results", () => {
  assert.equal(comparisonState("").hsr, 0);
  assert.equal(comparisonState("").full, false);
  assert.equal(comparisonState("?w=4,14").hsr, 100);
  assert.equal(comparisonState("?n=nc1-gauss-rifle").hsr, 100);
  assert.equal(comparisonState("?w=4,14&hsr=0").full, false);
  for (const search of ["?w=4&acc=20", "?w=4&hsr=13", "?w=14&fps=60", "?w=4&a4=Forward+Grip", "?view=full"]) {
    assert.equal(comparisonState(search).full, true, search);
  }
  const link = stateToSearch(comparisonState("?w=4&aim=hip&r=35&hsr=0"));
  const restored = comparisonState(link);
  assert.deepEqual([restored.ids, restored.aim, restored.range, restored.hsr, restored.full], [[4], "hip", 35, 0, true]);
  restored.full = false;
  assert.equal(comparisonState(stateToSearch(restored)).full, false);
  assert.equal(comparisonState(stateToSearch(comparisonState("?w="))).hasW, true);
  assert.deepEqual(parseState("").ids, []);
  assert.deepEqual(parseState("?w=1,2,3,4,5&a5=Forward+Grip").att, {});
});

test("type medians use both middle values and ignore missing measurements", () => {
  assert.equal(medianReach([null, Infinity]), null);
  assert.equal(medianReach([3, 20, null, 7]), 7);
  assert.equal(medianReach([20, 12, 4, 6]), 9);
});

test("default weapon view defers the large file and provides labeled quick controls", () => {
  const html = read("weapon-compare.html");
  assert.doesNotMatch(html, /rel="preload"[^>]*recoil\.json/);
  assert.match(html, /rel="preload"[^>]*cadence\.json/);
  for (const id of ["wcQuick", "wcFull", "wcPicker", "wcHit", "wcSummary", "wcClear"]) assert.ok(html.includes(`id="${id}"`));
  assert.match(html, /id="wcSummary" role="status"/);
  assert.match(html, /class="wc-wrap" data-view="quick"/);
});

test("class sheet compares optimized times, shares ties and counts cosmetic twins once", () => {
  const race = [300, 300, 360, 360, 400, Infinity].map((ms, id) =>
    ({ w: { id, raw: id === 1 ? "0" : String(id) }, ms }));
  const second = classResult(race, 2);
  assert.equal(second.rank, 2);
  assert.equal(second.count, 5);
  assert.equal(second.leader.w.id, 0);
  assert.equal(second.gap, 60);
  assert.equal(classResult(race, 3).rank, 2);
  assert.equal(classResult(race, 4).rank, 4);
  assert.equal(classResult(race, 5).rank, Infinity);
  assert.equal(classResult(race.slice(-1), 5).gap, Infinity);
});

test("class sheet follows top aim/hsr/acc/fps controls and explains why against leader", () => {
  const html = read("weapon-compare.html"), mjs = read("weapon-compare.mjs");
  assert.match(html, /id="wcSheetSim"/);
  assert.doesNotMatch(html, /id="wcPlan"/);
  assert.match(mjs, /JSON\.stringify\(\[st\.ids, st\.hp, st\.range, st\.acc, st\.hsr, st\.aim, fpsVal/);
  const base = { rpm: 600, mag: 30, reloadMs: 2500, dmgMax: 167, dmgMin: 143, rangeMaxDmg: 10, rangeMinDmg: 60, hsMult: 2, pellets: 1, mode: "auto" };
  const fast = { rpm: 750, mag: 30, reloadMs: 2500, dmgMax: 143, dmgMin: 112, rangeMaxDmg: 10, rangeMinDmg: 60, hsMult: 2, pellets: 1, mode: "auto" };
  const reasons = explainVsLeader(
    { id: 1, name: "Gun A", p: base, ms: 500, traits: { strafeFree: false, hipM: 15 }, hMax: 0.28, free: 1 },
    { id: 2, name: "Gun B", p: fast, ms: 480, traits: { strafeFree: true, hipM: 18 }, hMax: 0.20, free: 3 },
    { range: 10, hp: 1000, hsr: 100 },
  );
  const keys = reasons.map((r) => r.key);
  assert.ok(keys.includes("rpm"));
  assert.ok(keys.includes("hs"));
  assert.ok(keys.includes("strafe"));
  assert.ok(keys.includes("recoil"));
  assert.ok(keys.includes("adad"));
  const lead = explainVsLeader({ id: 2, name: "Gun B", p: fast, ms: 480 }, { id: 2, name: "Gun B", p: fast, ms: 480 }, { range: 10, hp: 1000, hsr: 0 });
  assert.ok(lead.some((r) => r.key === "btk" && r.anchor === "damage"));
});
