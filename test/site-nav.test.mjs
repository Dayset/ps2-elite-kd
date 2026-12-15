// Single menu bar (owner 2026-12-15): one .site-nav on every page, no second
// sub-nav row anywhere. 🟢 Online now sits in the top bar (right after
// 📊 Players); 🧬 Archetypes lives in the Guide section — linked from the
// Guide page (§14 + contents), with 🎯 Guide marked active on archetypes.html,
// and no Archetypes entry in the top bar. Live feed / Fresh stay out of the
// nav (hidden until designed properly, owner 2026-12-14).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// page -> href marked sn-active in the top bar (null: standalone, none active)
const PAGES = {
  "index.html": "index.html",
  "live.html": "index.html",
  "columns.html": "columns.html",
  "online.html": "online.html",
  "archetypes.html": "dense-advanced-infantry-guide.html",
  "fresh.html": "index.html",
  "archive.html": "archive.html",
  "dense-advanced-infantry-guide.html": "dense-advanced-infantry-guide.html",
  "outfits.html": "outfits.html",
  "privacy.html": "privacy.html",
  "updates.html": "updates.html",
  "vote-check.html": null,
  "weapon-compare.html": "weapon-compare.html",
  "oracle/index.html": "./",
};

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const navOf = (html) => {
  const m = html.match(/<header class="site-nav"[^>]*>([\s\S]*?)<\/header>/);
  assert.ok(m, "site-nav present");
  return m[1];
};

for (const [file, active] of Object.entries(PAGES)) {
  test(`${file}: single top bar, Online on top, no Archetypes entry`, () => {
    const html = read(file);
    assert.equal((html.match(/class="site-nav"/g) || []).length, 1, "exactly one menu bar");
    assert.doesNotMatch(html, /class="sub-nav"/, "no second menu bar");
    const nav = navOf(html);
    const prefix = file.startsWith("oracle/") ? "../" : "";
    // Online now in the top bar, immediately after Players, visible on phones.
    assert.match(
      nav,
      new RegExp(`href="${prefix}index\\.html"[^>]*>📊 Players</a>\\s*<a href="${prefix}online\\.html"( class="sn-active")?>🟢 Online now</a>`),
      "Online now right after Players",
    );
    assert.doesNotMatch(nav, /archetypes\.html/, "Archetypes not in the top bar");
    assert.doesNotMatch(nav, /live\.html|fresh\.html/, "Live feed / Fresh stay out of the nav");
    const actives = [...nav.matchAll(/<a href="([^"]+)" class="[^"]*\bsn-active\b[^"]*">/g)].map((m) => m[1]);
    assert.deepEqual(actives, active ? [active] : [], "active section");
    if (html.includes("styles.css?v=")) {
      assert.ok(html.includes("styles.css?v=20261215-nav1"), "styles.css pin bumped");
    }
  });
}

test("no page anywhere carries a sub-nav row", () => {
  const files = [
    ...readdirSync(new URL("..", import.meta.url)).filter((f) => f.endsWith(".html")),
    "oracle/index.html",
  ];
  for (const f of files) assert.doesNotMatch(read(f), /class="sub-nav"/, f);
  assert.doesNotMatch(read("styles.css"), /^\.sub-nav/m, "sub-nav CSS removed");
});

test("Guide section holds Archetypes; archetypes page points back", () => {
  const guide = read("dense-advanced-infantry-guide.html");
  assert.match(guide, /<li><a href="#archetypes">Player archetypes<\/a><\/li>/, "contents entry");
  assert.match(guide, /<section id="archetypes">[\s\S]*?href="archetypes\.html"/, "§14 links the page");
  const arch = read("archetypes.html");
  assert.match(arch, /href="dense-advanced-infantry-guide\.html#archetypes"/, "archetypes page links its Guide section");
});

test("Guide respects the ⚙️ theme picker, not the OS colour scheme", () => {
  const guide = read("dense-advanced-infantry-guide.html");
  // Picker key read before paint, dark default like the rest of the site.
  assert.match(guide, /localStorage\.getItem\("ps2-elite-kd-theme"\) === "light"[\s\S]*?setAttribute\("data-theme", "light"\)/);
  assert.ok(guide.indexOf("ps2-elite-kd-theme") < guide.indexOf("<style>"), "theme set before styles");
  assert.doesNotMatch(guide, /prefers-color-scheme/, "OS scheme no longer overrides the picker");
  assert.match(guide, /:root \{\s*color-scheme: dark;\s*--bg: #101215;/, "dark is the default palette");
  assert.match(guide, /html\[data-theme="light"\] \{\s*color-scheme: light;\s*--bg: #f4f4f2;/, "light only when picked");
  assert.match(guide, /--panel: var\(--surface\)/, "Settings panel follows Guide palette");
  for (const f of ["styles.css", "dense-advanced-infantry-guide.html", "oracle/index.html"]) {
    assert.match(read(f), /@media \(max-width: 950px\) \{ \.site-nav \.sn-hide-m \{ display: none; \} \}/, `${f}: bar does not wrap at narrow widths`);
  }
  // Same early theme snippet on the other picker pages that lacked it.
  for (const f of ["archetypes.html", "online.html", "fresh.html"]) {
    const html = read(f);
    assert.ok(html.indexOf("ps2-elite-kd-theme") > 0, `${f}: theme key read`);
    assert.ok(html.indexOf("ps2-elite-kd-theme") < html.indexOf("styles.css?v="), `${f}: before styles`);
  }
});
