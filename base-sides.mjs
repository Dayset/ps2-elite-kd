// 🏰 Per-base attacker / defender averages (owner 2026-12-18): the average ⚔️ iVi and 🪳 Zerg of
// the players seen at a base when it was captured or held, attackers and defenders apart.
// Built only from data the project already keeps: the cache Worker's stored base rosters
// (worker/src/rosters.js, one row per capture / defense) joined with the site's own stats
// (scripts/build-base-sides.mjs). Saved as data/base-sides.json on R2; map Oracle shows it in
// ⚔️ Live fights. Aggregates only: no player ids or names leave the job.
//
// data/base-sides.json: { v, updatedAt, upTo, bases: { fid: { fn, z, cap, def, a: side, d: side } } }
// side = [players, iVi sum, players with iVi, Zerg sum, players with Zerg]. Sums, not averages, so
// each run adds the rosters since upTo and a player counts once per capture / defense they were at.
const FACS = ["VS", "NC", "TR"];
const fin = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * One roster row → { att, def } lists of the players' values, or null. Defenders = the base's owner
 * before the flip (r.old; the same faction on a defense), attackers = every other faction there.
 * Players with no known faction (seen only on the point) are left out.
 */
export function rosterSides(r, valueOf) {
  if (!r || !Array.isArray(r.pl) || !FACS.includes(r.old)) return null;
  const att = [], def = [];
  for (const p of r.pl) if (FACS.includes(p[1])) (p[1] === r.old ? def : att).push(valueOf(p[0]));
  return att.length || def.length ? { att, def } : null;
}

function addSide(s, vals) {
  const o = s || [0, 0, 0, 0, 0];
  for (const v of vals) {
    o[0]++;
    if (v && fin(v.ivi)) { o[1] = Math.round((o[1] + v.ivi) * 10) / 10; o[2]++; }
    if (v && fin(v.zerg)) { o[3] = Math.round((o[3] + v.zerg) * 10) / 10; o[4]++; }
  }
  return o;
}

/** Add the roster rows with upTo < t ≤ until to the store (pure apart from the store itself). */
export function addRosters(store, rows, valueOf, until) {
  const out = store && store.bases ? store : { v: 1, upTo: 0, bases: {} };
  for (const r of rows || []) {
    if (!r || !(+r.t > (out.upTo || 0) && +r.t <= until)) continue;
    const s = rosterSides(r, valueOf);
    if (!s) continue;
    const e = (out.bases[String(r.f)] ||= { fn: null, z: null, cap: 0, def: 0, a: null, d: null });
    if (r.fn) e.fn = r.fn;
    if (r.z) e.z = +r.z;
    e[r.r === "def" ? "def" : "cap"]++;
    e.a = addSide(e.a, s.att);
    e.d = addSide(e.d, s.def);
  }
  out.upTo = Math.max(out.upTo || 0, until);
  return out;
}

const avg = (s, i) => (s && s[i + 1] ? Math.round(s[i] / s[i + 1]) : null);
/** One base's averages → { caps, defs, att: { n, per, ivi, zerg }, def: … }, or null (no entry). per = players on that side per fight. */
export function baseAvg(e) {
  if (!e) return null;
  const fights = (e.cap || 0) + (e.def || 0);
  const side = (s) => ({ n: s ? s[0] : 0, per: s && fights ? Math.round((10 * s[0]) / fights) / 10 : null, ivi: avg(s, 1), zerg: avg(s, 3) });
  return { caps: e.cap || 0, defs: e.def || 0, att: side(e.a), def: side(e.d) };
}
