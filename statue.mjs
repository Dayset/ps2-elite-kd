/**
 * 🗿 Statue (owner 2026-12-13): objective avoidance. A player can earn a
 * facility defence sitting in the spawn room, but a facility capture means
 * being on the attacking side of a flip, so lifetime facility captures per
 * lifetime hour is the discriminating rate. Measured 2026-12-13 on both
 * rooms (Census characters_stat_history facility_capture + time, every
 * ranked player): PC 301 of 15,458 players with 100+ hours are under
 * 0.5 captures/hour (1.95%, about p2), PS 35 of 1,724 (2.03%, about p2);
 * median is 1.41 PC / 1.26 PS. Same 0.5 cut both rooms because each room's
 * own p2 lands there. No infantry gate: vehicle mains stack 🚜 + 🗿, and a
 * 🛖 Spawn Room Warrior stacks 🛖 + 🗿 (owner: the stone face sits near
 * whatever badge they already have). Badge only, no score change.
 * Unknown capture rate never marks: measured by
 * scripts/build-capture-rate.mjs into data/capture-rate.json /
 * data-ps/capture-rate.json (positives only). Owner override:
 * data/reviewed.json "statue": "cleared".
 */
import { t as tr } from "./i18n.mjs";

export const STATUE_MARK = "🗿";
export const STATUE_RATE_MAX = 0.5; // lifetime facility captures per lifetime hour, under this marks
export const STATUE_HOURS_MIN = 100; // lifetime hours before the rate means anything
export const STATUE_TIP = tr("statue.tip", "🗿 Statue: almost never captures, under 0.5 facility captures per hour over 100+ hours");
export const STATUE_EXPLAIN = tr("statue.explain", "🗿 Statue: objective avoidance. Under 0.5 lifetime facility captures per lifetime hour over at least 100 hours played, about the bottom 2% of experienced players. Defence can be earned from the spawn room, capture cannot, so only captures count. It stacks next to 🛖 or 🚜 and changes no number.");

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/** True when a measured [capturesPerHour, hours] pair earns 🗿. Unknown never marks. */
export function statueMarked(rate, hours) {
  return fin(rate) && fin(hours) && hours >= STATUE_HOURS_MIN && rate < STATUE_RATE_MAX;
}

/** Owner override: reviewed.json "statue": "cleared" removes 🗿. */
export function statueCleared(reviewed, slug) {
  const e = reviewed && reviewed.players && reviewed.players[slug];
  return !!e && (e.statue === "cleared" || e.statue === false);
}
