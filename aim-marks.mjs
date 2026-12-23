/**
 * 🥔 Potato and 🥦 Vegetable (owner 2026-12-23): marks for a player who
 * cannot aim in an MMOFPS PvP game. Elite mocks, Honu and FISU list
 * neutrally. Infantry mains only, infantry share at least 60%, so vehicle
 * cannon accuracy never pollutes it. Gates are per room percentiles of
 * infantry mains, measured 2026-12-23 on the Dec 15 snapshot, never
 * carried across rooms.
 *
 * 🥔 Potato: accuracy, headshot rate and KPM all low together. PC acc
 * under 14%, HSR under 13%, KPM under 0.17, about 600 of 19,971 infantry
 * mains. PS acc under 14.5%, HSR under 10.4%, KPM under 0.135, same
 * percentile shape on PS infantry mains.
 * 🥦 Vegetable: bottom 10% accuracy and bottom 10% HSR, no KPM
 * condition, a fast vegetable still gets it. PC acc under 12.4%, HSR
 * under 11.7%, about 391 marked. PS acc under 13.5%, HSR under 9.5%.
 *
 * Badge only, no score change, stack with each other and the other
 * badges. Unknown metrics never mark. Owner overrides: data/reviewed.json
 * "potato": "cleared", "vegetable": "cleared".
 */
import { t as tr } from "./i18n.mjs";

export const POTATO_MARK = "🥔";
export const VEGETABLE_MARK = "🥦";
export const POTATO_TIP = tr("potato.tip", "🥔 Potato: infantry main with accuracy, headshot rate and KPM all low together");
export const VEGETABLE_TIP = tr("vegetable.tip", "🥦 Vegetable: infantry main in the bottom 10% for accuracy and headshot rate");
export const POTATO_EXPLAIN = tr("potato.explain", "🥔 Potato: an infantry main whose accuracy, headshot rate and KPM are all low together. He sprays, hits body if lucky, and kills slowly. It stacks next to the other badges and changes no number.");
export const VEGETABLE_EXPLAIN = tr("vegetable.explain", "🥦 Vegetable: an infantry main in the bottom 10% for both accuracy and headshot rate. Pure aim failure, no KPM condition, so a fast vegetable still gets it. It stacks next to the other badges and changes no number.");

export const AIM_INF_MIN = 60; // infantry share % before aim marks mean anything
export const AIM_CUTS = {
  pc: { potato: { acc: 14, hsr: 13, kpm: 0.17 }, vegetable: { acc: 12.4, hsr: 11.7 } },
  ps: { potato: { acc: 14.5, hsr: 10.4, kpm: 0.135 }, vegetable: { acc: 13.5, hsr: 9.5 } },
};

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/** 🥔 true when an infantry main is low on accuracy, HSR and KPM together. Unknown never marks. */
export function potatoMarked({ acc, hsr, kpm, inf } = {}, room = "pc") {
  const c = (AIM_CUTS[room] || AIM_CUTS.pc).potato;
  return fin(acc) && fin(hsr) && fin(kpm) && fin(inf) && inf >= AIM_INF_MIN && acc < c.acc && hsr < c.hsr && kpm < c.kpm;
}

/** 🥦 true when an infantry main is bottom 10% on accuracy and HSR. Unknown never marks. */
export function vegetableMarked({ acc, hsr, inf } = {}, room = "pc") {
  const c = (AIM_CUTS[room] || AIM_CUTS.pc).vegetable;
  return fin(acc) && fin(hsr) && fin(inf) && inf >= AIM_INF_MIN && acc < c.acc && hsr < c.hsr;
}

/** Owner overrides: reviewed.json "potato" / "vegetable": "cleared" removes the mark. */
export function aimCleared(reviewed, slug, kind) {
  const e = reviewed && reviewed.players && reviewed.players[slug];
  return !!e && (e[kind] === "cleared" || e[kind] === false);
}
