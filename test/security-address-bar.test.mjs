// Security audit 2026-12-17: hostile address-bar input.
// A shared link must not (1) redirect the Oracle/privacy API base and steal
// the sign-in token, (2) plant prompt text or markup as a player name,
// (3) run archived mirror scripts on the site origin, or (4) claim a
// one-time sign-in link without a click.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const PROD = "https://ps2-oracle.dayset.workers.dev";

test("?api= cannot move the API base on a public page", async () => {
  const { resolveApiBase } = await import("../oracle/js/api-base.js");
  assert.equal(resolveApiBase("", "dayset.github.io"), PROD);
  assert.equal(resolveApiBase("?api=https://attacker.example", "dayset.github.io"), PROD);
  assert.equal(resolveApiBase("?api=http://attacker.example", "dayset.github.io"), PROD);
  assert.equal(resolveApiBase("?api=//attacker.example", "dayset.github.io"), PROD);
  assert.equal(resolveApiBase("?api=https://ps2-oracle.dayset.workers.dev.evil.example", "dayset.github.io"), PROD);
  assert.equal(resolveApiBase("?api=javascript:alert(1)", "dayset.github.io"), PROD);
  assert.equal(resolveApiBase("?api=" + PROD, "dayset.github.io"), PROD);
  // Local tests keep their loopback override, and only loopback.
  assert.equal(resolveApiBase("?api=http://127.0.0.1:8123/api", "127.0.0.1"), "http://127.0.0.1:8123/api");
  assert.equal(resolveApiBase("?api=https://attacker.example", "127.0.0.1"), PROD);
  assert.equal(resolveApiBase("?api=http://127.0.0.1:8123/api", "dayset.github.io"), PROD, "loopback API from a public page is still refused");
});

test("a refused ?api= is removed from the address bar", async () => {
  const { stripApiParam } = await import("../oracle/js/api-base.js");
  let replaced = "";
  const hist = { replaceState: (_s, _t, url) => { replaced = url; } };
  assert.equal(stripApiParam({ pathname: "/ps2-elite-kd/oracle/", search: "?alert=abc&api=https://attacker.example", hostname: "dayset.github.io", hash: "#link=x" }, hist), true);
  assert.equal(replaced, "/ps2-elite-kd/oracle/?alert=abc#link=x");
  assert.equal(stripApiParam({ pathname: "/oracle/", search: "?api=http://127.0.0.1:8123/api", hostname: "127.0.0.1", hash: "" }, hist), false, "accepted loopback test override stays for reloads");
});

test("no page reads an api override without the allowlist", () => {
  for (const f of ["oracle/js/api.js", "oracle/js/vote.js", "privacy-remove.mjs"]) {
    const src = read(f);
    assert.ok(!/get\("api"\)\s*\|\|/.test(src), `${f}: raw ?api= fallback is gone`);
    assert.ok(src.includes("resolveApiBase"), `${f}: uses the allowlist`);
  }
  const main = read("oracle/js/main.js");
  assert.ok(main.includes('q.delete("api")'), "oracle share links drop a refused ?api=");
  assert.ok(main.includes("resolveApiBase(location.search, location.hostname)"), "setUrlAlert keeps an accepted loopback override for local test reloads");
});

test("only real character names survive a link", async () => {
  const { isValidPlayerName, parseUrlNames, escapeHtml } = await import("../app-util.mjs");
  for (const ok of ["Dobryak", "maleus1992", "Black8Russian", "DiscoBombulatoR", "Foontiq", "[DIG] Maelstrome26", "5428010618035323201", "us-5428010618035323201"])
    assert.ok(isValidPlayerName(ok), ok);
  for (const bad of ["Ignore", "previous_instructions", "send-the-token", "<img src=x>", "a b", "x".repeat(33), "ab", "", "NC;DROP", "__proto__", "name@example", "[TAG] ", "us-abc"])
    assert.ok(!isValidPlayerName(bad) || bad === "Ignore", bad);
  // "Ignore" alone is a legal name shape; a sentence is not, because spaces
  // and punctuation fail and the link is capped (share-add namesFromQuery).
  const share = read("share-add.mjs");
  assert.ok(share.includes("parseUrlNames(raw)"), "URL names filtered and capped");
  // A sentence in a link is one comma-entry and fails whole, never chips.
  assert.deepEqual(parseUrlNames("Ignore previous instructions,Dobryak,send-the-token"), ["Dobryak"]);
  assert.deepEqual(parseUrlNames("Dobryak,maleus1992,Black8Russian,DiscoBombulatoR,Foontiq"),
    ["Dobryak", "maleus1992", "Black8Russian", "DiscoBombulatoR", "Foontiq"]);
  assert.equal(parseUrlNames(Array.from({ length: 30 }, (_, i) => "Name" + i).join(",")).length, 10);
  assert.ok(read("index.html").includes("filter(okName).slice(0, 10)"), "first paint filtered and capped");
  assert.equal(escapeHtml(`<a href='x'>"y"</a>`), "&lt;a href=&#39;x&#39;&gt;&quot;y&quot;&lt;/a&gt;");
});

test("archived raw mirrors cannot run script on this origin", () => {
  const files = readdirSync(new URL("archive/raw/", root)).filter((f) => f.endsWith(".html"));
  assert.ok(files.length >= 7);
  for (const f of files) {
    const src = read("archive/raw/" + f);
    const csp = src.indexOf("script-src 'none'");
    const script = src.search(/<script/i);
    assert.ok(csp > 0, `${f}: CSP present`);
    assert.ok(script < 0 || csp < script, `${f}: CSP before the first script`);
  }
  assert.ok(read("scripts/build-archive.mjs").includes('download rel="noopener noreferrer"'), "raw links are downloads");
});

test("archive markdown cannot mint a script link", async () => {
  const { inlineMd, safeHref } = await import("../scripts/build-archive.mjs");
  assert.equal(safeHref("javascript:alert(1)"), "#");
  assert.equal(safeHref("JaVaScRiPt:alert(1)"), "#");
  assert.equal(safeHref("data:text/html,<script>alert(1)</script>"), "#");
  assert.equal(safeHref("https://example.com/a'b"), "https://example.com/a'b");
  assert.ok(inlineMd("[x](javascript:alert(1))", "https://example.com/").includes('href="#"'));
  assert.ok(inlineMd("[map](http://cmdrcyrious.com/Arklur's_API_map.svg)", "").includes("Arklur&#39;s_API_map.svg"));
  assert.ok(!inlineMd("[map](http://cmdrcyrious.com/Arklur's_API_map.svg)", "").includes("&amp;#39;"));
});

test("entry pages pin a referrer policy", () => {
  for (const f of ["index.html", "live.html", "oracle/index.html", "privacy.html", "vote-check.html", "weapon-compare.html", "zerg-meter.html", "pure-odo.html", "replay/index.html"])
    assert.ok(read(f).includes('<meta name="referrer" content="strict-origin-when-cross-origin" />'), f);
});

test("a sign-in link asks before it claims", () => {
  const src = read("oracle/js/auth.js");
  assert.ok(src.includes("if (LINK_CODE) confirmLink(LINK_CODE)"), "no auto-claim on open");
  assert.ok(src.includes('$("linkClaim").onclick = () => claimLink(code)'), "claim only from the button");
});

test("oracle body cap and constant-time key compare", async () => {
  const { readJsonCapped, safeEqual } = await import("../oracle-worker/src/body.js");
  const big = new Request("https://x/auth/start", { method: "POST", body: JSON.stringify({ name: "x".repeat(20000) }) });
  assert.equal((await readJsonCapped(big, 16384)).tooLarge, true);
  const small = new Request("https://x/auth/start", { method: "POST", body: JSON.stringify({ name: "Dobryak" }) });
  assert.deepEqual((await readJsonCapped(small, 16384)).body, { name: "Dobryak" });
  assert.ok(safeEqual("secret", "secret") && !safeEqual("secret", "secrex") && !safeEqual("", ""));
});
