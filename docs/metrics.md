# The metrics

How each number on the site is calculated. For an overview, see the [README](../README.md).

Use the **Raw** and **Smooth** chart views to see the underlying curve. The table columns below are the summaries built from it.

## Rooms: PC and PlayStation are computed separately

Apply the PC/PS difference in calculations from the beginning: every constant, threshold, cut and calibration is computed separately per room from that room's own data — never carry a PC value onto PlayStation (or vice versa). Rank-based scores are room-relative by construction (ranks inside the room's own population); any absolute number needs one PC value and one PS value. First case: the 🌈 G gate's Brave line is 1.7 on PC and 2.9 on PlayStation, both by the same drop-top-2 trimmed-mean method on the top 100 by K/D of that room.

## Default columns

### ⚔️ iVi (skill rating)

The opposition-weighted iVi score, adjusted for your own kill speed (`adjs`).

- Own KPM from **0.8 to 1.4** leaves the score unchanged.
- Above 1.4, add `+300 × log2(own / 1.4)^1.5` points.
- Below 0.8, a positive 🎯🎈 ivi is multiplied by `max((own / 0.8)^0.415, 0.5)`. That means it's cut by at most half and never flipped negative. A score already at or below zero gets no extra penalty.
- Values below zero display as **0** ("Below the rating scale") and sort to the bottom.
- 💩 **Confirmed stat padders** (owner decision in `data/reviewed.json`) lose **10%** (a score at or below 0 gets a fixed drop instead, never a sign flip). 💩 shows after the name; the hover says why and to contact the site owner to clarify.
- 🚜 **Vehicle + MAX cuts** (after the 💩 penalty; iVi measures infantry skill only): vehicle cut = `max(0, vehicle% − 10%)`, MAX cut = `max(0, MAX% − 10%)` of lifetime kills, added up with **no cap** (96% vehicle → −86%; 45% vehicle + 40% MAX → −65%). Pure infantry is untouched; no infantry data (under 100 kills) = no cut. No visible mark: the iVi value's hover lists each part. Owner exemption: `vehicleCutCleared` in `data/reviewed.json`.
- 🪳 **Zerg evening-out** (PC, since 2026-10-29, last step): `(iVi + 3100) × e^(−0.00021 × (🪳 − 26.8)) − 3100`. Below 🪳 26.8 the score goes up, above it goes down; no 🪳 score, no 🤝 sessions in the last 60 days, or PlayStation = unchanged. Measured on 103,689 infantry duel pairs and checked on held-out players: [docs/zerg-adjustment.md](zerg-adjustment.md).

### 🪖 Infantry

Share of lifetime kills made with infantry weapons (Census per-weapon stats). MAX weapon kills **count as infantry** in this %, but the MAX share is cut separately from ⚔️ iVi (see above). Hover shows the MAX and vehicle shares and the percentile.

### 🛡️ Resist

The Resistance Factor of the enemies you die to.

### 🏃 Activity

The volume of hard fights: ☠️ K/D × your own KPM.

### 🦁 Brave

Formerly LionHeart. Activity × shifted slope pressure under hard opposition.

### ⚡ Const

How much of your K/D you keep against the strongest third of your opponents, compared with the weakest third. 1.00 means it holds completely, and 0.50 means it halves.

### ☠️ K/D

Resistance-weighted K/D. Each death counts for more or less depending on how hard the opponent was.

### 🪳 Zerg

Lower of two percentiles (dist.mjs percentileOf, floored share below, 0–99): 🎈 Inflation and 🤝 Assists per kill. Only players with 🤝 Assists (≥ 100 kills in recent Honu sessions) and an Inflation value; others "—". The lower of the two (not an average) keeps solo farmers of soft fights (high Inflation, few assists) and team players in hard fights (many assists, no inflation) low: only both together read as riding a zerg. Lower is better (like 🤝: sorts high→low first, reversed grey tag, in points). Computed in the browser from the ranks.json / ranks-lite.json pools (trait-scores.mjs; ranks-lite carries `inflation` for this). Seed case: Bhorn 95.

### 🧼 Pure

Your true ability as a solo player, cleaned of both inflations: 🧘 Pure iVi × (1 − 🌈 G).

- Base is the Pure value (plain `adjs` with the uncentered 🪳 charge) — never the displayed (🪳-evened) ⚔️ iVi, or 🪳 gets charged twice.
- 🪳 and G are near-independent (Pearson −0.06 on the 2026-11-10 snapshot; only 18 players are both 🪳 ≥ 70 and G ≥ 50), so stacking them docks each sin once.
- The G half is a chosen rate, not a measurement: G is the share of cached players beaten on K/D and Brave at once — a rank share, not a cheating probability.
- PC only; no 🪳 score or no G = "—". Floored at 0.
- Example: Eyfia — Pure 921 at G 9.1% → ≈ 838; Aekris — Pure 2667 at G 99.3% → 19.

### 🔀 Diff (public since 2026-10-21, was a debug column)

Practice minus theory: percentile(⚔️ iVi) − percentile(public IvI), −99…+99, same pools/rounding as 🪳. Thirds of the fixed scale: ≤ −33 🤥 Impostor (aim beats results), ≥ +33 😤 DieHard (results beat aim), between = balanced. Since t494u the cells show only the signed number (no emoji); the sides are in the hover and the hint. Neither side is better; not a cheat flag. The 📊 chart marks the ±33 boundaries. Measured behaviour, named outliers and open questions: [docs/theory-practice-diff.md](theory-practice-diff.md).

## Debug columns

These are hidden by default. Tick **show older debug stats** in the footer to see them.

- **🪳⚔️ Zerg iVi** (2026-12-15): Zerg and iVi sorted together the G way: `(1 - zergRank/N) x (1 - iviRank/N) x 100`, the share of scored players beaten on Zerg and on iVi at once, off the displayed iVi. Sorting by it finds who is highest on both. Example: EUTigerLark (Zerg 95, iVi 2005) reads 98.57% and tops PC; Volt1geur has more iVi (2097) but less Zerg (85) and reads 95.56%. Median near 17.6%, like G. No Zerg score = a dash, never counted as known. Both rooms, each ranked inside its own room.
- **🪖⚔️ Low-Inf iVi** (2026-12-15): the mirror preset — lowest 🪖 Infantry and highest iVi sorted together the same G way: `(1 - lowInfRank/N) x (1 - iviRank/N) x 100`. Sorting by it finds vehicle / MAX mains who still rate elite on foot. No Infantry score = a dash. Both rooms, each ranked inside its own room.
- **⚔️+ include iVi in column sorts** (2026-12-15, footer debug option): the general form of the two presets (`ivi-combo.mjs`). With debug on, sorting by any column ranks by that column in the clicked direction and highest ⚔️ iVi together: `(1 - columnRank/N) x (1 - iviRank/N) x 100` over the room population, off the displayed iVi. 🪖 Infantry ▲ reproduces Low-Inf iVi, 🪳 Zerg ▼ reproduces Zerg iVi; 🦁 Brave ▲, 🎈 Inflation ▼, ⚡ Const ▲, 🏃 Activity ▲, 🌈 G ▼ and every other column work the same way. A ⚔️+ combo % column shows the order and the partner header carries +⚔️; chart-bin band separators hide while it is active (the order is not monotonic in the partner column). Name, ⚔️ iVi itself and the preset combo columns never combine. Missing column or iVi = no combo, listed last with no rank. In ✨ Stats the same option sorts the selected players by their population combo; 🎲 Luck stays a plain sort there (no population column in the payload), while Rankings combines it.
- **⚙️ Mech%**: the estimated share of your fights that are vehicle or mech play. It's projected from Resist, not measured from shooting.
- **🎈 Inflation**: overall K/D ÷ K/D against enemies at **0.5 weapon KPM or higher**. Values above 1.0 mean the overall K/D is higher than the K/D against those enemies. The average player's enemy KPM is about 0.35 for reference. It's hidden by default because it rarely shows anything meaningful.
- **⚔️ iVi before 🪳** (#84): the adjusted iVi before the 🪳 Zerg evening-out (ranks.json `adjs0`), to compare with ⚔️ iVi.
- **🎯🎈 ivi**: the opposition-weighted IvI before the speed adjustment. It's public IvI × Resistance tempering. The 🎈 is a label, not a value. The status page's red-flag review uses this value.
- **eKPM / own KPM**: the average enemy weapon pace, and your own pace. They're kept separate.
- **📊 COI**: the combat output index, derived from Resist.
- **📉 Slope**: the whole-curve, death-weighted angle of K/D against enemy KPM. A negative value means K/D falls as the opposition gets harder.

### 🧘‍♂️ Pure iVi

Your true ability as a solo player: the plain adjusted iVi (`adjs`, before the 🪳 evening-out) with the crowd-support charge taken off.

- adjs above 0: `adjs × (1 − 0.00436 × 🪳)`.
- adjs at or below 0: `adjs − 0.00436 × 🪳 × 610.6` — a fixed drop instead of a percentage, because a percentage of a non-positive score would move it up. 610.6 is the frozen median positive adjusted iVi (2026-10-19, the padder-penalty reference).
- Rate 0.00436 fitted on 915 duel pairs (723 infantry-only, 2026-10-28): kill_gap = −5.9 + 0.656 × adjs_gap − 0.286 × zerg_gap, so 0.286 ÷ 0.656 ≈ 0.00436 per 🪳 point.
- Only ever discounts, never boosts; no centering, no freshness gate. PC only; no 🪳 score = "—". Not a replacement for ⚔️ iVi, and not the 🪳 evening-out described under ⚔️ iVi.
- Example: adjs 1225 at 🪳 87 → 1225 × (1 − 0.00436 × 87) ≈ 760.

## Public columns

KD, KPM, own KPM, Acc %, HSR % and IvI come straight from Census and Honu, without adjustment.

## Tests

The regression suite covers the metrics code:

- pooled and sliceAt
- Inflation at 0.5
- curveSlope (deaths > 0)
- LionHeart bounds
- adjIvI
- yScale containment, for extreme values and low-volume players

Run it with `npm test`.
