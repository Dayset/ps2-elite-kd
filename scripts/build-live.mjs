/**
 * live.html = index.html with the live-mode switches (🎥, t-live).
 * Same app.js, stripped down by CSS (body.live-mode) and driven by live.mjs.
 * Run after editing index.html:  node scripts/build-live.mjs
 * (test/live-page.test.mjs fails when live.html is out of date).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LIVE_JS = "live.mjs?v=20261213-statue1";
/** #66: the live page's own CSS (moved out of styles.css), loaded right after styles.css. */
export const LIVE_CSS = "live.css?v=20261203-launch1";

export function buildLive(index) {
  const swaps = [
    [/<title>[^<]*<\/title>/, "<title>🎥 Live feed — PS2 Elite</title>"],
    [/<link rel="canonical"[^>]*\/>/, '<meta name="robots" content="noindex" />'],
    ['<body class="main-page">', '<body class="main-page live-mode">'],
    // Sub-nav: the live page highlights its own entry, not 📊 Players (the main
    // nav's Players link stays active — live.html is in the Players section).
    ['    <a href="index.html" class="sn-active">📊 Players</a>\n    <a href="live.html" hidden>🎥 Live feed</a>',
      '    <a href="index.html">📊 Players</a>\n    <a href="live.html" class="sn-active" hidden>🎥 Live feed</a>'],
    ['id="liveBtn" type="button" class="live-btn" aria-pressed="false" title="🎥 Live: follow the first name\'s kills and deaths as they happen" data-i18n-title="live.title"',
      'id="liveBtn" type="button" class="live-btn" aria-pressed="true" title="🎥 Live is on: click to turn it off and edit names" data-i18n-title="live.titleOn"'],
    ['<div id="status"></div>', '<div id="status"></div>\n\n  <section id="liveFeed" class="live-feed" aria-label="Live kills and deaths" aria-live="polite">\n    <div id="liveState" class="live-state">Connecting…</div>\n    <div id="liveDeathLineWrap" class="live-death-line-wrap"><div id="liveDeathLine" class="live-death-line"></div></div>\n    <table id="liveList" class="live-table"></table>\n    <div class="live-metric"><div class="live-bar" aria-hidden="true"><div id="liveDpsHoldBar" class="live-bar-fill live-bar-hold"></div></div></div>\n    <div id="liveDps" class="live-dps"><div class="live-metric"><div class="live-bar live-bar-fat" aria-hidden="true"><div id="liveDpsBar" class="live-bar-fill live-bar-dpm"></div><div id="liveDpmTickAvg" class="live-dpm-tick"></div><div id="liveDpmTickP90" class="live-dpm-tick"></div></div><span id="liveDpsLabel"></span> <span id="liveDpsVal">0.0</span></div><div class="live-metric"><span id="liveCashAvgLabel"></span> <span id="liveCashAvgVal">–</span></div><div class="live-metric"><span id="liveLuckLabel"></span> <span id="liveLuckVal">–</span> <span id="liveLuckChips"></span></div><div class="live-metric"><span id="liveOnline" class="live-online" data-state="unknown"><i></i><span id="liveOnlineText">…</span></span></div></div>\n    <div id="liveDbg" class="live-dbg"></div>\n    <div id="liveSession" class="live-session"></div>\n    <div id="liveSessVals" class="live-sess-vals"></div>\n    <div id="liveSessPick" class="live-sess-pick"><span data-i18n="live.sessPick">Show:</span> <label><input type="checkbox" data-sess="kd" checked> <span data-i18n="live.sessKd">☠️ K/D</span></label> <label><input type="checkbox" data-sess="inf" checked> <span data-i18n="live.sessInf">🪖 Infantry</span></label> <label><input type="checkbox" data-sess="apk" checked> <span data-i18n="live.sessApk">🤝 Assists</span></label> <label><input type="checkbox" data-sess="zerg" checked> <span data-i18n="live.sessZerg">🪳 Zerg</span></label> <label><input type="checkbox" data-sess="g" checked> <span data-i18n="live.sessG">🌈 G</span></label> <label><input type="checkbox" data-sess="luck" checked> <span data-i18n="live.sessLuck">🎲 Luck</span></label></div>\n    <div id="liveCaps" class="live-caps" hidden aria-live="polite"></div>\n    <div id="liveStreamCard" class="live-stream-card"><div class="live-stream-kd">K/D <span id="liveStreamKd">–</span></div><div class="live-stream-session" id="liveStreamSession"></div></div>\n    <button id="liveShare" class="live-share" type="button"></button><button id="liveStreamBtn" class="live-share" type="button"></button><button id="liveVoiceBtn" class="live-share" type="button"></button><button id="liveSfxBtn" class="live-share" type="button"></button>\n    <details id="liveVoiceLines" class="live-voice-lines"><summary id="liveVoiceLinesTitle"></summary><div id="liveVoiceLinesHint" class="live-voice-lines-hint"></div><label>-- <input class="live-voice-line" data-tier="--" type="text"></label><label>- <input class="live-voice-line" data-tier="-" type="text"></label><label>≈ <input class="live-voice-line" data-tier="≈" type="text"></label><label>+ <input class="live-voice-line" data-tier="+" type="text"></label><label>++ <input class="live-voice-line" data-tier="++" type="text"></label><label>0 <input class="live-voice-line" data-tier="0" type="text"></label><label>? <input class="live-voice-line" data-tier="?" type="text"></label></details>\n    <div id="liveDpmTau" class="live-dpm-tau">τ <input id="liveDpmTauVal" type="number" min="1" max="3600" step="1" value="60">s <button id="liveDpmTauDown" type="button">−</button><button id="liveDpmTauUp" type="button">+</button></div>\n    <div id="liveObsClip" class="live-obs-clip">\n      <span class="live-obs-clip-field"><label for="liveObsClipThreshold" data-i18n="live.obsClipThreshold">Σ iVi to clip</label> <input id="liveObsClipThreshold" type="number" min="100" max="100000" step="100" value="3000"></span>\n      <label class="live-obs-clip-toggle"><input id="liveObsClipEnable" type="checkbox"> <span data-i18n="live.obsClipEnable">Save clip in OBS</span></label>\n      <input id="liveObsClipUrl" type="text" value="ws://127.0.0.1:4455" data-i18n-aria-label="live.obsClipUrl" aria-label="OBS WebSocket URL" spellcheck="false">\n      <input id="liveObsClipPassword" type="password" data-i18n-placeholder="live.obsClipPassword" placeholder="OBS WebSocket password" autocomplete="off">\n      <span id="liveObsClipStatus" class="live-obs-clip-status" aria-live="polite"></span>\n      <span class="live-obs-clip-hint" data-i18n="live.obsClipHint">Saves the full OBS replay buffer when the run Σ iVi reaches the number.</span>\n    </div>\n    <div id="liveCashHist" class="live-cash-hist"></div><div id="liveLaunch" class="live-launch"><label id="liveLaunchLabel" for="liveLaunchCmd"></label><div class="live-launch-row"><button id="liveLaunchEdge" class="live-share live-launch-browser" type="button" aria-pressed="true">Edge</button><button id="liveLaunchChromium" class="live-share live-launch-browser" type="button" aria-pressed="false">Chromium</button><input id="liveLaunchCmd" class="live-launch-cmd" type="text" spellcheck="false"><button id="liveLaunchCopy" class="live-share" type="button"></button></div><div id="liveLaunchHint" class="live-launch-hint"></div></div>\n  </section>'],
  ];
  swaps.push([/(<link rel="stylesheet" href="styles\.css\?v=[^"]*" \/>)/, `$1\n  <link rel="stylesheet" href="${LIVE_CSS}" />`]);
  let out = index;
  for (const [a, b] of swaps) {
    const next = out.replace(a, b);
    if (next === out) throw new Error(`build-live: anchor not found: ${a}`);
    out = next;
  }
  const tail = out.lastIndexOf("</body>");
  if (tail < 0) throw new Error("build-live: no </body>");
  return out.slice(0, tail) + `  <script type="module" src="${LIVE_JS}"></script>\n` + out.slice(tail);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL("../", import.meta.url);
  writeFileSync(new URL("live.html", root), buildLive(readFileSync(new URL("index.html", root), "utf8")));
  console.log("live.html written");
}
