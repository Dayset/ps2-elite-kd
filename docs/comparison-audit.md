# Player tables and weapon comparison audit

## What changed

At 1024 px the original Rankings table measured 1088 px in a 942 px panel. On a 390 px phone the comparison cut through the second starter rifle. Rankings now size columns against the panel, align secondary figures below their values in narrower panels and keep a scrollable region for extra columns. Sorting supports Enter and Space. The sticky header accounts for the navigation height.

Quick compare starts with three rifles, body hits at 20 m, 100% accuracy and 1,000 health. It shows the fastest median time or a tie, the shot count at that median, fire rate, magazine size and short reload. The summary shows the model assumptions. On phones the metric label spans the weapon values. Detailed stats holds the graphs, manual accuracy, attachments and recoil tools. Existing shared weapon links without a headshot rate keep their original headshot assumption.

## Measurements and limits

- The initial example needs catalog, profiles and cadence, totaling 115,046 bytes of uncompressed JSON. The previous four files totaled 813,765 bytes. Recoil data loads for detailed results, attachments, pellet spread or tools that need it. The default example starts no simulation worker. These figures exclude network compression, images, scripts and rendering.
- The same 51-distance pellet curve for item 30 took about 575 ms before and 8–13 ms after in local Node runs. The inputs were 0–100 m in 2 m steps, 1,000 health, 3.5° spread and 0.15° cone of fire. The optimized path uses an integer damage grid only for compatible multipliers. Other multipliers use the general calculation.
- Run `node --test test/weapons-model.test.mjs test/weapon-compare.test.mjs`. The ideal-hit comparison covers 396 usable profiles, 101 ranges, three health totals and two hit locations. Four of 239,976 cases originally disagreed at 35 m due to floating-point rounding. All now agree. This checks internal consistency under ideal aim. It does not validate the weapon data or simulated player behavior against live gameplay.
- Type rankings now calculate the exact selected distance, even between graph samples. Even-sized medians average both middle values. Ties in the range chart use the actual minimum regardless of weapon order.

## Design and remaining checks

[Apple's layout guidance](https://developer.apple.com/design/human-interface-guidelines/layout) informed the alignment, spacing and control sizing. [Nielsen's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) informed the default summary, recoverable input errors and the split between quick and detailed controls. [WCAG 2.2](https://www.w3.org/TR/WCAG22/) informed headings, labels, focus visibility, keyboard sorting, contrast and reflow. This is a targeted review. Full accessibility conformance remains unverified.

For visual acceptance, check 320, 390, 768, 1024 and 1280 px widths, a short landscape window, 2560 × 1440 and 200% zoom. Try four long weapon names, both themes, translated labels, keyboard navigation, a failed data load and a shared link. Check VoiceOver and TalkBack reading order, especially row and column headers in the compact table.

Before a wider redesign, test optional compact and comfortable table spacing with new players. A separate phone layout for the full statistics, a shared theme system, splitting recoil data by weapon family and recalibrating the model against recorded gameplay would each need broader design or data validation.
