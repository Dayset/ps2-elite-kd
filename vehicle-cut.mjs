import { t as tr } from "./i18n.mjs";
/**
 * 🚜 Vehicle + MAX cuts (owner-approved 2026-10-19, curve set the same day):
 * ⚔️ adjusted iVi ranks infantry skill only, so two cuts that ADD UP, no cap:
 *   vehicle cut = max(0, vehicle-kill share − 10%)   (vehicle seats / turrets, infantry.mjs infVeh)
 *   MAX cut     = max(0, MAX-kill share − 10%)       (MAX weapons, infMax)
 * e.g. vehicle 96% → −86%; vehicle 45% + MAX 40% → −35% − 30% = −65%.
 * vehicle% + MAX% ≤ 100%, so the total stays under 100% (at most −80%).
 * (The 🪖 Infantry column still counts MAX as infantry; its hover shows the MAX share.)
 *
 * No infantry data (or < 100 kills) → no cut. Applied inside playerMetrics()
 * AFTER the 💩 padder penalty (they stack), so every page, ranks.json and the
 * regular refresh use the same number. A score at or below 0 never flips sign:
 * it gets the fixed drop cut × VEH_CUT.REF instead (same rule as 💩), so it only falls.
 * Public: NO visible mark (owner's explicit override of the * / † convention for this cut);
 * the iVi cell's own hover lists each part and the total; build-log lists every cut player.
 * Owner override (exempts both): data/reviewed.json "vehicleCutCleared": { "<slug>": { "note", "at" } }.
 */
import { infantryShares } from "./infantry.mjs?v=20261212-hutassist2";

export const VEH_CUT = Object.freeze({ START: 0.1, REF: 610.6 });
const state = { cleared: {} };
const key = (s) => String(s || "").trim().toLowerCase().replace(/^\[.*?\]\s*/, "").replace(/[^a-z0-9]+/g, "");

/** Replace the owner overrides (reviewed.json content; null clears). */
function setVehicleCutReviewedOne(json) {
  state.cleared = (json && json.vehicleCutCleared) || {};
}
/** True when the owner exempted this player (slug or display name). */
export function isVehicleCutCleared(nameOrSlug) {
  return Object.prototype.hasOwnProperty.call(state.cleared, key(nameOrSlug));
}

/** One part's cut (fraction) for a share 0 … 1: max(0, share − 10%). */
export function vehicleCutFrac(share) {
  if (typeof share !== "number" || !Number.isFinite(share)) return 0;
  return Math.max(0, share - VEH_CUT.START);
}

/** { veh, max, cutVeh, cutMax, cut } (fractions; cut = cutVeh + cutMax) from a stored infantry summary, or null. */
export function vehicleCutFor(infantry) {
  const sh = infantryShares(infantry);
  if (!sh) return null;
  const veh = sh.veh / 100, max = sh.max / 100;
  const cutVeh = vehicleCutFrac(veh), cutMax = vehicleCutFrac(max);
  return { veh, max, cutVeh, cutMax, cut: Math.min(0.99, cutVeh + cutMax) };
}

/** Score after the cut (non-finite values pass through; ≤ 0 gets a fixed drop, never a sign flip). */
export function applyVehicleCut(v, cut) {
  if (typeof v !== "number" || !Number.isFinite(v) || !(cut > 0)) return v;
  return v > 0 ? v * (1 - cut) : v - cut * VEH_CUT.REF;
}

const r0 = (x) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x) : 0);
/**
 * iVi hover text (shares and total cut in %):
 * "vehicle kills 45%: −35% · MAX kills 40%: −30% → −65% iVi, infantry skill only".
 * Only the parts above 10% are listed; the arrow total only when both apply.
 */
export function vehicleCutTip(vehPct, maxPct, cutPct) {
  const parts = [];
  if (vehPct > 10) parts.push(tr("veh.partVehicle", "vehicle kills {p}%: −{c}%", { p: r0(vehPct), c: r0(vehPct - 10) }));
  if (maxPct > 10) parts.push(tr("veh.partMax", "MAX kills {p}%: −{c}%", { p: r0(maxPct), c: r0(maxPct - 10) }));
  const total = Number.isFinite(cutPct) ? cutPct : Math.max(0, (vehPct || 0) - 10) + Math.max(0, (maxPct || 0) - 10);
  const body = parts.join(tr("veh.join", " · "));
  return parts.length > 1
    ? tr("veh.totalTip", "{parts} → −{t}% iVi, infantry skill only", { parts: body, t: r0(total) })
    : tr("veh.oneTip", "{parts} iVi, infantry skill only", { parts: body });
}

try {
  if (typeof window !== "undefined" && typeof fetch === "function") {
    // Shares the request index.html started with the page (window.__ps2Early), if any.
    const early = window.__ps2Early && window.__ps2Early.reviewed;
    const d = early ? await early : await fetch(new URL("./data/reviewed.json", import.meta.url).href, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null));
    if (d) setVehicleCutReviewedOne(d);
  } else {
    const fs = await import("node:fs");
    setVehicleCutReviewedOne(JSON.parse(fs.readFileSync(new URL("./data/reviewed.json", import.meta.url), "utf8")));
  }
} catch {
  /* no reviewed.json → nobody exempted */
}

/*
 * One module file can load as several instances (Node treats "?v=" import
 * specifiers as distinct modules), so the setters reach every loaded copy:
 * a room override (#55, PS review lists / farm threshold) must hold for all
 * of them, not just the copy the caller imported.
 */
const ps2VehCutCopies = (globalThis.__ps2VehCutCopies ||= []);
ps2VehCutCopies.push({ setVehicleCutReviewed: setVehicleCutReviewedOne });
export function setVehicleCutReviewed(v) { for (const i of ps2VehCutCopies) i.setVehicleCutReviewed(v); }
