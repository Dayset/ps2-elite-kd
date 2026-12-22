// 🧼 Live Pure rank (owner 2026-12-22): the tracked player's Pure rank on
// his server and inside his faction on that server, updated as kills land,
// like the live 🪳 Zerg session value. Pure is the All players table value:
// combinedIvI(pureIvI(adjs0, zerg), G). The field is every ranks.json row
// with a finite Pure (unknown Zerg has no Pure and is never counted as
// known), split by the row's server (ranks "srv") and faction (cid-names).
// Rank order matches the All players table sorted by Pure descending:
// higher Pure first, ties by character name (compareByCharName), adjacent
// unique ranks. The tracked player's own stored row is excluded from the
// field count, so at his stored Pure he reads exactly his table rank, and
// as the live Pure moves he crosses the stored values one by one. Other
// players stay at their stored Pure: only the tracked player is live.
// Pure helpers, no DOM, no network: live.mjs feeds them.
import { pureIvI } from "./pure-ivi.mjs?v=20261029-purevis1";
import { combinedIvI } from "./combined-ivi.mjs?v=20261110-cmb1";
import { compareByCharName } from "./analyze-run.mjs?v=20261101-bg1";

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/** Live Pure from the plain iVi base and the (anchored) Zerg and G. */
export function livePure(adjs0, zerg, g) {
  return combinedIvI(pureIvI(adjs0, zerg), g);
}

/** All players order for one Pure field: Pure descending, ties by name. */
export function sortPureField(entries) {
  return (Array.isArray(entries) ? entries : [])
    .filter((e) => e && fin(e.pure))
    .slice()
    .sort((a, b) => (b.pure - a.pure) || compareByCharName(a.name, b.name));
}

/**
 * Fields by server: Map srv -> { all, byFaction: Map faction -> entries }.
 * Rows are { name, slug, srv, faction, pure }; rows with no server or no
 * finite Pure join no field, rows with no faction join the server field
 * only. Every field is in All players order.
 */
export function buildPureFields(rows) {
  const bySrv = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.srv || !fin(r.pure)) continue;
    let f = bySrv.get(r.srv);
    if (!f) { f = { all: [], byFaction: new Map() }; bySrv.set(r.srv, f); }
    const e = { name: r.name, slug: r.slug, pure: r.pure };
    f.all.push(e);
    if (r.faction) {
      if (!f.byFaction.has(r.faction)) f.byFaction.set(r.faction, []);
      f.byFaction.get(r.faction).push(e);
    }
  }
  for (const f of bySrv.values()) {
    f.all = sortPureField(f.all);
    for (const [k, v] of f.byFaction) f.byFaction.set(k, sortPureField(v));
  }
  return bySrv;
}

/**
 * 1-based rank of a live Pure value inside one sorted field, in All
 * players order. The player's own stored entry (selfSlug) never counts
 * against him. Null when the value or the field is missing.
 */
export function pureRankIn(field, value, name, selfSlug) {
  if (!Array.isArray(field) || !field.length || !fin(value)) return null;
  let rank = 1;
  for (const e of field) {
    if (selfSlug && e.slug === selfSlug) continue;
    if (e.pure > value) rank++;
    else if (e.pure === value && compareByCharName(e.name, name) < 0) rank++;
    else break; // sorted: nothing later can sit above the live value
  }
  return rank;
}
