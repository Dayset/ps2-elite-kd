/**
 * 👿 Sore badge (owner 2026-12-15): the top 100 players by the 👿 Sore %
 * debug score (revenge kills per kill, the Revenge Kill XP tick) wear 👿
 * next to their name in the Rankings table, stacking with the other
 * badges. The list is a monthly snapshot, not a live cut: it is computed
 * from the measured revk values in ranks.json, stored in
 * data/sore-top.json as { computedAt, top, cut, measured, players:
 * { slug: revk } }, and recalculated by the ranks build once the
 * snapshot is 30 days old (scripts/build-sore-top.mjs forces one).
 * Everyone tied at the cut is included, so the badge count can pass 100
 * (first snapshot 2026-12-15: 103 players at 11.5% or more, of 2,082
 * measured). PC only in practice: PlayStation has no measured revk, so
 * its snapshot stays empty and nobody marks. Badge only, no score
 * change. Owner override: data/reviewed.json "sore": "cleared".
 */
import { t as tr } from "./i18n.mjs";

export const SORE_MARK = "👿";
export const SORE_TOP_N = 100; // top this many by 👿 Sore %, ties at the cut included
export const SORE_SNAPSHOT_DAYS = 30; // monthly snapshot: recalculated once this old
export const SORE_TIP = tr("sore.badgeTip", "👿 Sore: top 100 by revenge kills per kill (monthly snapshot, ties included)");
export const SORE_EXPLAIN = tr("sore.explain", "👿 Sore badge: the top 100 players by 👿 Sore % (revenge kills per kill) wear 👿 next to their name. The list is a monthly snapshot with everyone tied at the cut included, so it can hold a few more than 100. It stacks next to the other badges and changes no number.");

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Monthly snapshot from ranks rows: the top SORE_TOP_N measured revk
 * values, everyone tied at the cut included. Returns null when fewer
 * than SORE_TOP_N players are measured (PlayStation today), so an
 * empty room never writes a snapshot.
 */
export function soreSnapshot(ranks, now = Date.now()) {
  const cols = (ranks && ranks.cols) || [];
  const si = cols.indexOf("slug"), ri = cols.indexOf("revk");
  if (si < 0 || ri < 0 || !Array.isArray(ranks.rows)) return null;
  const measured = ranks.rows
    .filter((r) => r[si] && fin(r[ri]))
    .map((r) => [r[si], r[ri]])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (measured.length < SORE_TOP_N) return null;
  const cut = measured[SORE_TOP_N - 1][1];
  const players = {};
  for (const [slug, v] of measured) {
    if (v < cut) break;
    players[slug] = v;
  }
  return { computedAt: new Date(now).toISOString(), top: SORE_TOP_N, cut, measured: measured.length, players };
}

/** True when the stored snapshot is missing, unreadable, or 30+ days old. */
export function soreSnapshotStale(snapshot, now = Date.now()) {
  const t = snapshot && Date.parse(snapshot.computedAt);
  return !Number.isFinite(t) || now - t >= SORE_SNAPSHOT_DAYS * 86400000;
}

/** Owner override: reviewed.json "sore": "cleared" removes 👿. */
export function soreCleared(reviewed, slug) {
  const e = reviewed && reviewed.players && reviewed.players[slug];
  return !!e && (e.sore === "cleared" || e.sore === false);
}
