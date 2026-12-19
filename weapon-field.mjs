// Beginner scenarios for the class sheet. Estimates, not measured player stats.
// Reuse the simulator's actual fire modes, attachment effects and hit zones.
import { simParams, simulate, rng, stylesFor, SLOTS, STATE_ID } from "./weapon-sim.mjs?v=20261219-field1";

export function trials(P, burst, range, hp, runs, seed) {
  const tally = { hits: 0, heads: 0, total: 0 };
  const times = [];
  let kills = 0;
  for (let i = 0; i < runs; i++) {
    // Paired trials: a changed magazine or earlier kill cannot shift the
    // sequence of aim errors for the following duel.
    const s = seed + i * 1297;
    const tracking = { random: rng(s), radius: .25 + .004 * range };
    const { ttk } = simulate(P, { burst, distance: range, hp, tracking, tally },
      rng(s + 1), false, rng(s + 2), rng(s + 3));
    if (ttk != null) kills++;
    times.push(ttk ?? Infinity);
  }
  times.sort((a,b) => a - b);
  // Include failed three-magazine trials. A rare kill is not a fast median.
  const middle = times[Math.floor(runs / 2)];
  return { ms: Number.isFinite(middle) ? Math.round(middle) : Infinity,
    hit: tally.hits / tally.total, head: tally.hits ? tally.heads / tally.hits : null,
    success: kills / runs };
}

function setups(gun, head, moving) {
  const { w, rec, slots, desc } = gun;
  const params = (stance, aim, attachments) => simParams(w.p, rec.fm, rec.states, {
    stance, aim, attachments, attDesc: desc, weaponName: w.name, cat: w.cat,
    adsFm: rec.adsFm, adsStates: rec.adsStates,
    comp: .5, compX: 0, aimY: head ? .45 : .12,
  });
  let sets = [[]];
  for (const slot of SLOTS) sets = sets.flatMap(a => [a, ...(slots[slot] || []).map(n => [...a,n])]);
  sets.sort((a,b) => a.length - b.length);
  // Compare only distinct, supported postures. Standing and strafing
  // take precedence when a more restrictive posture is identical.
  const modes = new Map();
  for (const aim of ["ads","hip"]) {
    const states = aim === "ads" ? rec.adsStates : rec.states;
    if (aim === "ads" && !rec.adsFm && !states.length) continue;
    for (const stance of ["standMove","standStill","crouchMove","crouchStill"]) {
      if (moving && !stance.endsWith("Move")) continue;
      if (states.length && !states.some(row => row.player_state_id === STATE_ID[stance])) continue;
      const stock = params(stance, aim, []);
      const key = aim + JSON.stringify(stock);
      if (modes.has(key)) continue;
      const options = new Map();
      modes.set(key, { aim, stance, stock, options() {
        if (!options.size) for (const names of sets) {
          const P = params(stance, aim, names);
          const k = JSON.stringify(P);
          if (!options.has(k)) options.set(k, { P, names });
        }
        return [...options.values()];
      } });
    }
  }
  return [...modes.values()];
}

// A staged search keeps the cost bounded for large classes. Screen the
// stock firing patterns, try attachments on the leading patterns, then
// retest finalists on a separate, longer set of paired trials.
function scenario(modes, range, hp) {
  const score = (P, burst, runs, seed) => trials(P, burst, range, hp, runs, seed);
  const patterns = [];
  for (const mode of modes) {
    const P = mode.stock;
    for (const burst of stylesFor(P).filter(n => n <= P.mag || n === P.burstN)) {
      patterns.push({ mode, burst, ...score(P, burst, 9, 41) });
    }
  }
  const order = (a,b) => a.ms - b.ms || b.success - a.success;
  patterns.sort(order);
  const finalists = [];
  const shortlist = new Set();
  // Screen moving and stationary techniques separately. A laser can
  // change the hip result even when iron sights won the stock trials.
  for (const suffix of ["Move", "Still"]) {
    const pool = patterns.filter(p => p.mode.stance.endsWith(suffix));
    for (const p of pool.slice(0, 3)) shortlist.add(p);
    for (const aim of ["hip", "ads"]) {
      const p = pool.find(x => x.mode.aim === aim);
      if (p) shortlist.add(p);
    }
  }
  for (const pattern of shortlist) {
    const { mode, burst } = pattern;
    const choices = mode.options().map(({ P, names }) =>
      ({ P, names, ...score(P, burst, 13, 71) })).sort(order);
    for (const candidate of choices.slice(0, 2)) {
      finalists.push({ mode, burst, names: candidate.names,
        ...score(candidate.P, burst, 81, 137) });
    }
    if (!choices.slice(0,2).some(c => !c.names.length)) {
      finalists.push({ mode, burst, names: mode.options()[0].names, ...score(mode.stock, burst, 81, 137) });
    }
  }
  const best = finalists.sort((a,b) => order(a,b) || a.names.length - b.names.length)[0];
  if (!best) return { range, ms: Infinity, names: [] };
  const stock = finalists.find(x => !x.names.length);
  // Discard a part unless removing it costs at least 3% in paired trials.
  // Check all smaller subsets before picking the simplest near-tie.
  const { mode, burst } = best;
  const paired = mode.options().filter(b => b.names.every(n => best.names.includes(n)))
    .map(({ P, names }) => finalists.find(c => c.mode === mode && c.burst === burst && c.names === names)
      || { names, mode, burst, ...score(P, burst, 81, 137) })
    .sort((a,b) => order(a,b) || a.names.length - b.names.length);
  const simple = paired.filter(c => c.ms <= paired[0].ms * 1.03)
    .sort((a,b) => a.names.length - b.names.length)[0];
  const pick = stock.ms <= simple.ms * 1.03 ? stock : simple;
  const without = pick.names.map(name => paired.find(c =>
    c.names.length === pick.names.length - 1 && !c.names.includes(name) &&
    c.names.every(n => pick.names.includes(n)))?.ms ?? null);
  return { range, burst: pick.burst, stance: pick.mode.stance, aim: pick.mode.aim,
    stock: stock.ms, names: pick.names, without, ms: pick.ms, hit: pick.hit,
    head: pick.head, success: pick.success };
}

export function fieldScores(gun, ranges, hp, head, moving = false) {
  const modes = setups(gun, head, moving);
  return ranges.map(range => scenario(modes, range, hp));
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data: { guns, hp, head, moving } }) => {
    for (const gun of guns) {
      const scores = fieldScores(gun, gun.ranges, hp, head, moving);
      self.postMessage({ id: gun.w.id, scores });
    }
  };
}
