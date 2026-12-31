# Confirmed frontend bugs found in Phase 1

> **Status after integration with the rehaul:** every item below except #8 is fixed by the rehaul now on this branch
> (checked: no `closeWinPopup` call remains, the club button reads 2,500 gold, the footer follows the live connection state,
> the smiley sheet and its embedded copy decode, and the replay viewer un-hides its panel). The number-font setting (#4)
> no longer exists, and the five missing board-style rewards (#5) were removed or replaced by theme rewards.
> The table is kept as the record of what was found in the original commit `a83cc06`.

Phase 1 itself changed no frontend file. Everything below is in `index.html` or `assets/` and needs separate approval.
Line numbers are from commit `a83cc06`. "Confirmed" means I reproduced it or read the exact faulty code. "Unverified" is stated where that applies.

| # | Bug | Where | Evidence | Suggested fix (for approval) |
|---|-----|-------|----------|------------------------------|
| 1 | **Corrupted smiley sprites** | `assets/smileys.png` and the embedded `--bv-smileys-sprite` data URI (~line 938) | Confirmed: the PNG data does not decode. Four separate rules also fight over `#smiley` (lines 166-169, 852, 939-955), including a 34 px background drawn in a smaller box, so the face is clipped | Rebuild the sheet from `tile000.png`-`tile003.png`, keep one `#smiley` rule set, draw at exactly 2x |
| 2 | **Escape key throws** | Line 1963: the global `keydown` handler calls `closeWinPopup()`, which is never defined | Confirmed by reading and by running it: `ReferenceError` on every Escape press. The rest of the handler (closing the replay window) never runs | Define the function, or call the existing close logic |
| 3 | **Replay opened from the run-results panel may be invisible** | `openReplay` (line 1764-1768) appends `#modal` into `#panel`, but on the Play tab `#panel` is hidden (`updateNavActive`, line 1572) | The mechanism is in the original code. I only observed the symptom (the replay controls found but not visible) in my modified build, not on the original, so treat as **unverified on the original** | Un-hide `#panel` in `openReplay` and restore on close |
| 4 | **Invalid number font on "Reset look"** | The client defaults to `courier` in many places (lines 1622, 1745, 1759, 1773, 1786), but the server catalogue (`NUM_FONTS`) has only `sans`, `serif`, `condensed`, `terminal`, `rounded`. The server `classic` handler also wrote `courier` | Confirmed. **Server half fixed in Phase 1** (it now writes `sans`, like new accounts). Accounts that already pressed "Reset look" still have `courier` stored; that data was not touched | Make the client default `sans`; approve a one-line cleanup of stored `courier` values |
| 5 | **Achievements reward styles that do not exist** | `ach(...)` rows in `server.js` lines 290-310 | Confirmed by script: 5 rewards name board styles missing from the catalogue: `win1`->`flat`, `win100`->`checker`, `duel10`->`rounded`, `floor5`->`slate`, `floor20`->`blueprint`. The page offers only the classic board, so these players get a "reward" they cannot use. Other rewards use number fonts and colours that do exist in the server list; I did not verify the page offers them | Decide: add the styles, or change the rewards (gems or a theme) |
| 6 | **Shop price label** | Line 1672: the club form button says `Found club (500 gold)`; the server charges 2,500 (`clubCreate`: `pay(u, { gold: 2500 })`) | Confirmed | Change the label (or send the price from the server) |
| 7 | **Connection indicator is static** | Footer markup (line 1063) is hard-coded "Server connected" | Confirmed: it never changes when the socket drops. (The header has a separate live status.) | Drive the footer text from the same state as the header |
| 8 | **Duplicate large logo data** | The logo is embedded twice as base64 (footer and title bar) | Confirmed by size; not a defect for players, adds weight to every page load | Reference one image |

Not frontend, but found while checking these: the server sent every player's `ipFingerprint` to clients (fixed in Phase 1).
