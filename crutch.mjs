/**
 * 🩼 Crutch (owner 2026-12-23): Tier B broad non-bullet top 3. Elite is not
 * Honu or FISU, it mocks. A player whose top 3 weapons by kills include a
 * crutch item wears 🩼, even at place 2 or 3, because it is not a weapon
 * you shoot: C-4, mines, stationary turrets (MANA and Phalanx), Spitfire,
 * Orbital Strike, Flail, Glaive, and the broad non-bullet rest, grenades,
 * rocket launchers, knives, crossbows and MAX AV/AA arms. Vehicle weapons
 * and bullet guns never count. Measured 2026-12-23 on the Dec 15 PC
 * snapshot stored auraxium weapons: 2,478 of 25,504 ranked players marked.
 * Badge only, no score change, stacks next to the other badges. Unknown
 * weapons data never marks. Owner override: data/reviewed.json
 * "crutch": "cleared".
 */
import { t as tr } from "./i18n.mjs";

export const CRUTCH_MARK = "🩼";
export const CRUTCH_TIP = tr("crutch.tip", "🩼 Crutch: a non-bullet crutch item sits in the top 3 weapons by kills, C-4, mine, turret, Spitfire, Orbital Strike, Flail, grenade, rocket, knife, crossbow or MAX AV/AA");
export const CRUTCH_EXPLAIN = tr("crutch.explain", "🩼 Crutch: a crutch item in the top 3 weapons by kills, even at place 2 or 3. C-4, mines, stationary turrets, Spitfire, Orbital Strike, Flail, grenades, rocket launchers, knives, crossbows and MAX AV/AA arms count, vehicle weapons and bullet guns do not. It stacks next to the other badges and changes no number.");

/** Crutch group for a catalog [name, category] pair, or null for a real weapon. */
export function crutchGroup(name, category) {
  const n = String(name || "").toLowerCase();
  const c = String(category || "");
  if (n.includes("c-4")) return "C-4";
  if (c === "Explosive" && (n.includes("mine") || n === "bouncing betty" || n === "claymore")) return "Mine"; // Explosive only: Lumine Edge and Prominence are not mines
  if (n.includes("spitfire")) return "Spitfire";
  if (n.includes("orbital strike")) return "Orbital Strike";
  if (n.includes("flail")) return "Flail";
  if (n.includes("glaive")) return "Glaive";
  if ((n.includes("turret") || n.includes("phalanx") || n.includes("hoplon") || n.includes("xiphos") || n.includes("aspis") || n.includes("spear anti")) &&
      (c === "Infantry Abilities" || c === "Infantry Weapons" || c === "Vehicle Weapons")) return "Stationary turret";
  if (c === "Grenade") return "Grenade";
  if (c === "Rocket Launcher") return "Rocket launcher";
  if (c === "Knife") return "Knife";
  if (c === "Crossbow" || c === "Heavy Crossbow") return "Crossbow";
  if (c.startsWith("AV MAX") || c.startsWith("AA MAX")) return "MAX AV/AA";
  if (c === "Explosive") return "Explosive other";
  return null;
}

/**
 * First crutch item in the top 3 stored weapons by kills, or null.
 * rows: player file weapons rows [itemId, kills, ...]. items: catalog
 * { itemId: [name, category, ...] }. Unknown item or no rows never marks.
 */
export function crutchTop3(rows, items) {
  if (!Array.isArray(rows) || !items) return null;
  const top = rows
    .filter((r) => Array.isArray(r) && r[0] != null && Number.isFinite(r[1]))
    .slice()
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  for (let i = 0; i < top.length; i++) {
    const e = items[String(top[i][0])];
    if (!e) continue;
    const group = crutchGroup(e[0], e[1]);
    if (group) return { place: i + 1, group, name: e[0], kills: top[i][1] };
  }
  return null;
}

/** Owner override: reviewed.json "crutch": "cleared" removes 🩼. */
export function crutchCleared(reviewed, slug) {
  const e = reviewed && reviewed.players && reviewed.players[slug];
  return !!e && (e.crutch === "cleared" || e.crutch === false);
}
