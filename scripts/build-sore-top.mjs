#!/usr/bin/env node
/**
 * 👿 Sore badge snapshot (owner 2026-12-15, sore.mjs): force a fresh
 * monthly top-100 list from the room's current ranks.json revk values
 * and write data/sore-top.json. The ranks build recalculates it on its
 * own once the snapshot is 30 days old; this script is for forcing one
 * now. Everyone tied at the cut is included. A room with fewer than
 * 100 measured players (PlayStation) writes nothing.
 *
 *   node scripts/build-sore-top.mjs [--room pc|ps]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { soreSnapshot, SORE_TOP_N } from "../sore.mjs";
import { roomById } from "../rooms.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const i = process.argv.indexOf("--room");
const room = i >= 0 && process.argv[i + 1] === "ps" ? "ps" : "pc";
const dataDir = path.join(ROOT, roomById(room).dataDir);
const ranks = JSON.parse(fs.readFileSync(path.join(dataDir, "ranks.json"), "utf8"));
const snap = soreSnapshot(ranks);
if (!snap) {
  console.log(`${room}: fewer than ${SORE_TOP_N} measured 👿 Sore values, no snapshot written`);
  process.exit(0);
}
fs.writeFileSync(path.join(dataDir, "sore-top.json"), JSON.stringify(snap, null, 2) + "\n");
console.log(`${room}: sore-top.json written, ${Object.keys(snap.players).length} players at ${snap.cut}%+ of ${snap.measured} measured (ranks updatedAt ${ranks.updatedAt})`);
