/**
 * Debug column grouping (owner 2026-12-15): with "show older debug stats"
 * on, each debug column sits next to the visible column it belongs to
 * instead of all debug columns trailing at the end: 🪳 Zerg with
 * 🪳⚔️ Zerg iVi, 🪖 Infantry with 🪖⚔️ Low-Inf iVi and ⚙️ Mech%,
 * 🤝 Assists with 👿 Sore % (both Honu session numbers), ⚔️ iVi with
 * its before-🪳 / raw / 🔀 Diff variants, and so on. Debug off keeps
 * the visible order exactly as it was. Both tables (Rankings and
 * ✨ Stats) share this map; a debug column with no anchor, or whose
 * anchor is hidden in this room, trails at the end in its listed order.
 */
export const DEBUG_AFTER = {
  twinPct: "adjs", // 👥 Twins first after iVi, next to the player name
  // ⚔️ iVi family, right after ⚔️ iVi itself.
  adjs0: "adjs", // ⚔️ iVi before the 🪳 evening-out (✨ Stats only)
  adj: "adjs", // 🎯🎈 raw opposition-weighted ivi
  diff: "adjs", // 🔀 Diff, iVi percentile vs IvI percentile
  // 🦁 Brave family: Slope feeds Brave, eKPM / own KPM are the pace pair.
  slope: "pvs",
  ekpm: "pvs",
  own: "pvs",
  // 🛡️ Resist family: COI is Resist scaled.
  coi: "rf",
  // Honu session pair.
  revk: "apk", // 👿 Sore % next to 🤝 Assists
  chain: "apk", // ⛓ Chain, same Honu session family
  // 🪳 Zerg family: Zerg iVi first, then the Inflation that feeds Zerg.
  zergivi: "zerg",
  inflation: "zerg",
  // 🧼 Pure family.
  pureivi: "combinedivi",
  // 🪖 Infantry family: Low-Inf iVi, then the vehicle-share guess.
  lowinfivi: "inf",
  mech: "inf",
};

/**
 * Visible columns with debug columns inserted after their anchors.
 * Debug columns sharing an anchor keep the DEBUG_AFTER order above. Anything
 * unanchored, or anchored to a column not in `visible`, trails at the
 * end in listed order.
 */
export function mergeDebugCols(visible, debug) {
  const byAnchor = new Map();
  const tail = [];
  const visibleIds = new Set(visible.map((c) => c.id));
  const order = new Map(Object.keys(DEBUG_AFTER).map((id, i) => [id, i]));
  const sorted = debug.slice().sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
  for (const c of sorted) {
    const anchor = DEBUG_AFTER[c.id];
    if (anchor && visibleIds.has(anchor)) {
      if (!byAnchor.has(anchor)) byAnchor.set(anchor, []);
      byAnchor.get(anchor).push(c);
    } else {
      tail.push(c);
    }
  }
  const out = [];
  for (const c of visible) {
    out.push(c);
    const group = byAnchor.get(c.id);
    if (group) out.push(...group);
  }
  out.push(...tail);
  return out;
}
