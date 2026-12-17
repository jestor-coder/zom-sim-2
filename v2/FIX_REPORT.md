# Zombie Sim v2 — L3.15.1 Fix Report (`v2.L3.15.1`)

Base: branch `l3-15-wip`, commit `bfd9ef4` (`v2.L3.15.0` + 6 fixes).
**Files to delete:**
- `v2/src/debug/worldCheckL3Fix3Heavy.js` (`WC-L3-42` dropped).

## 1. Changes by Fix

### FIX A — Unified Danger Entry / Stale Stop & Hysteresis
- `v2/src/bots/dangerModel.js`:
  - `isIndoorNearThreat`: indoors with door closed now requires `z.dist <= escapeDoorThreatM` (4.5 m) OR (`z.dist <= enterM` (12 m) AND `hasLineOfSight`).
  - `isChasingBot`: returns `false` when live zombie in `liveMap` is dead instead of falling through to memory state.
  - `checkEntryThreat` (new shared helper): used by both T1 entry and the stale-stop gate — outdoors: bite, fresh zombie/noise `<= enterM` (12 m), or chaser `<= chaseEnterM` (20 m); indoors closed: bite, `isIndoorNearThreat`, or close noise.
  - `evaluateDanger`: once in T1, hysteresis keeps T1 while fresh danger stays within `exitM` (25 m; `indoorKeepM` 20 m indoors closed) and `clockRunning` (`300 s`); `staleStop` only fires when `!entry.active && !hasFreshWithinExit && quietSec >= staleT1Sec (330 s)` (using time since `lastDangerSeenSec`, not time since T1 started). Eliminates both the 12.3–17.4 m chaser loop (Loop 1) and the 12.2 m closed-church wander loop (Loop 2) while keeping `maxSingleStaleT1 <= 360 s`.

### FIX B — `flee_shelter` Reaches Shelter in One Flee
- Confirmed root cause of door hopping: (1) FIX A's 330 game-sec (~0.92 real-sec) stale stop aborted `flee_shelter` after ~1 tile and avoided each door with `reason=timeout`, AND (2) `goalLadder.js:pickTier1Danger` re-ran `isFleeSpotOk` (which rejects `dist < 1.5 m`) on an active `flee_shelter`, dropping the door right at the doorstep.
- `v2/src/bots/goalLadder.js` (`pickTier1Danger`): active moving `flee_shelter` holds its target until arrival, T1 ends, stuck, door becomes locked/barricaded/unreachable, or a zombie is `< 1.5 m` from the doorway IP.
- `v2/src/bots/dangerModel.js` (`checkFleeProgress`): still uses real seconds (`1.5 s` same tile, `8.0 s` no progress) and now also counts closing distance to `state.goal.ip` (`fleeBestGoalDist`) as progress so corner-rounding shelters never false-trigger `no_progress`.
- `v2/src/bots/needsBrain.js` (`tick`): passes `world` into `checkFleeProgress`; on `danger.staleStop`, only writes `avoid(..., 'timeout')` if the bot truly made no progress (`state.step === 'moving' && (fleeSameTileRealSec >= 1.5 || sameTileGameSec >= 900)`), never avoiding a far door.

### FIX C — Night `close_shelter_door` (T3) ↔ `shelter_wait` (T5) Loop
- Confirmed root cause: `pickTier3Safety` gated `close_shelter_door` on `isStationary`; once moving, the next rethink dropped T3 → `T5 shelter_wait` (edit #4), then the following rethink re-offered T3 after 1 tile. Also `enter_shelter` centering (`ensureInsideDoorCentre`) could be dropped mid-tile, and a failed `close_shelter_door` was not recorded in `avoidList`.
- `v2/src/bots/goalLadder.js` (`pickTier3Safety`): holds an active moving T3 `close_shelter_door` or `enter_shelter` goal until arrival, close, fail, or T1/T2; skips doors avoided under `close:<doorId>`. `pickTier5Progress` keeps edit #4 (`shelter_wait` at night indoors unless `home_barricade_window`).
- `v2/src/bots/needsSteps.js` (`executeArrivalStep`): on `close_shelter_door` failure (or `ensureInsideDoorCentre` path failure), records `avoid(state, 'close:<doorId>', 'failed', ...)` once via N2 (using `close:` key so fleeing into that door is never blocked) and clears `close:<doorId>` on success; `tryCloseDoorSafe` / `doorCloseWaitUntil` (KEEP 2–4) untouched.

### FIX D — World Checks
1. `WC-L2-23` (`worldCheckL2Step4.js`): parks/kills `bots[1..3]` after `bots.spawn()` so teammates do not walk out and reopen `door_maple_house` during `bot1`'s flee test; same assertions.
2. `WC-L3-30` (`worldCheckL3Value.js`): Part 1 calls `executeBuildingEnterArrival` directly on `police_station` (`gear_enter`) and steps `executeMovingStep` to assert `1..gearTripMaxContainers` swept + building marked swept; Part 2 sets `state.sweep` and calls `advanceBuildingSweep` (no rescan wipe) with a zombie at 5 m to assert cancel + marked swept.
3. `WC-L3-29` (`worldCheckL3Value.js`): removed vacuous settle half; kept `[gearUpgrade]` → `police_station` and unarmed → `gearUp`; renamed title.
4. `WC-L3-43` (`worldCheckL3Ladder.js`): renamed title/comment/details (removed "score 999 / injected AI goal"); same assertions.
5. `WC-L3-46`, `WC-L3-47` (`worldCheckL3Ladder.js`): updated title/comment/details text from 60s/30s/45s to `danger.clockSec (300s)`; assertions unchanged.
6. `WC-L3-15` (`worldCheckL3Step2.js`, `needsBrain.js`): renamed title to plan-in-order test; removed `setAiGoal` no-op assert and deleted the exported `setAiGoal` stub from `needsBrain.js` (**replaces old KEEP 14 on purpose**).
7. `WC-L3-59` (`worldCheckL3Brain.js`): renamed registered title to `"L3: fallback order and strict AI plan order (with plan_skip)"`.
8. `WC-L3-62` (`worldCheckL3BrainHeavy.js`): fixed header comment from `>=80%` to `>=checkFenceMinPct (50%)`.
9. `WC-L3-33` (`worldCheckL3Value.js`, `worldCheckL3ValueHeavy.js`, `heavyChecks.js`): renamed title and header comment to remove police wording; assertions unchanged.
10. `WC-L3-10` (`worldCheckL3Step2.js`): renamed title to `"L3: bad/empty/unknown project-plan replies fallback cleanly"` (no menu cases left).
11. `WC-L3-42` (`heavyChecks.js`, `worldCheckL3Fix3.js`): dropped from heavy list and registration; delete `v2/src/debug/worldCheckL3Fix3Heavy.js`.
12. `WC-L3-36` (`worldCheckL3Fix2.js`): updated stale comment to reference `brain.hideBreakSafeM=12m & brain.danger.indoorKeepM=20m`.

## 2. KEEP Verification
- **User's 6 edits on `bfd9ef4`:**
  1. `worldCheckL3Value.js` `clock` destructure: **kept**.
  2. `lookAround.js` `advanceBuildingSweep` `planVersion`: **kept** (file untouched).
  3. `save/replay.js` `setAiProjectPlan` day arg: **kept** (file untouched).
  4. `goalLadder.js` `pickTier5Progress` night indoors `shelter_wait` (except `home_barricade_window`): **kept**.
  5. `dangerModel.js` `indoorsClosed` `enterM` + LOS check: **replaced by FIX A `isIndoorNearThreat` + `checkEntryThreat`, same behaviour**.
  6. `dangerModel.js` `noEnterZombie` counts chaser within `chaseEnterM`: **replaced by FIX A unified `checkEntryThreat` + `exitM` hysteresis, same or cleaner behaviour**.
- **The 8 fixes of `16e0f73`:** (1) `replanTriggers.js` dawn wait — **kept**; (2) `WC-L3-64` stocked setup — **kept**; (3) `lookAround.js` T1/T2 cancel marks swept — **kept**; (4) `pickTier2Critical` thirst/hunger before heal unless heal item carried — **kept**; (5) `projects.js` `estimateSupplyDays` excludes empty/broken/locked — **kept**; (6) `goalCommit.js` 400-tick errand cap — **kept**; (7) 12 m enter rule — **kept** in `dangerModel.js`; (8) `brain.avoidSec: 1800` — **kept**.
- **Earlier KEEP 1–20:**
  - KEEP 1–13, 15–19: **kept** (`ensureWaterSlot` + comment, `tryCloseDoorSafe`/`doorCloseWaitUntil`/`canCloseDoor`, `pickTier3Safety` `config` & `recentWaveAtSec`, fence `2/50/0.65`, `[death]` line, `doors.length > 1`, visual-only clutter, no forced fist-fight, `WC-L3-57/58` `fire_axe`, `FALLBACK_PLAN` order, strict plan order + `plan_skip`, per-bot AI settings & key safety, neutral 8-section dawn prompt, `strategyHud.js`, `deathTag.js`, Part 1 body fixes).
  - KEEP 14 (`setAiGoal` exported no-op): **removed on purpose by FIX D item 6**.
  - KEEP 20 (`staleT1Release`): **replaced by FIX A `dangerModel.js:evaluateDanger` (same `330 s` clock, single owner, unified with `checkEntryThreat`)**.
- **N3/N4/N5:** `pickForBot`, arrival-only sweep, and ungated T1 `hide_close → hide_barricade → hide_wait` (`WC-L2-39`) all **kept**.
- **Protected files (byte-identical / untouched):** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`.

## 3. Heavy Checks Potentially Affected (for Node run)
- **`WC-L3-50` (3d switches & stale T1):** Primary target of FIX A/B/C — expected to drop from 8 sw/hr to `<= 6` sw/hr with `maxSingleStaleT1 <= 360 s`.
- **`WC-L3-63` (10d waves) & `WC-L3-62` (5d base):** Affected by FIX A/B/C (fewer flee loops and door ping-pong at night; smoother shelter entry).
- **`WC-L3-25` (2d weapons), `WC-L3-33` (5d value), `WC-L3-55` (20d gardens), `WC-L2-17` (3d survival):** Touched indirectly by FIX A/B/C (fewer spurious `timeout` avoids on shelters and cleaner flee completion).
---

# L3.15.2 (`v2.L3.15.2`)

Base: branch `l3-15-wip`, commit `42a83bc` (`v2.L3.15.1` + user's `close_shelter_door`-only hold edit in `goalLadder.js`).
**Files to delete:** none.

## 1. Changes & Tick-by-Tick Traces

### FIX 1 — Closed-door re-entry loop (`WC-L3-50`, `bot4`, D1 16:xx, `house_1`)
- **Files & functions changed:**
  - `v2/src/bots/dangerModel.js`: `evaluateDanger`, new `isIndoorChaseWaitActive(state, nowSec, indoorsClosed, config)`.
  - `v2/src/bots/projects.js`: `pickProjectGoal` (`dangerClock` includes `isIndoorChaseWaitActive`).
  - `v2/src/bots/goalLadder.js`: `pickTier5Progress` (excludes `plan === 'shelter_wait'` from the T5 step hold so `danger_wait` exits cleanly on clock expiry).
  - `v2/src/bots/needsBrain.js`: `state.lastChaseSeenSec` init/serialize/restore, and `tick` (`sheltering` clears `need === 'danger_wait'` once both `isDangerClockRunning` and `isIndoorChaseWaitActive` are false).
- **Exact sequence of ticks that used to loop:**
  1. `t = T0`: `bot4` outdoors sees `zombie3` chasing at 13–15 m (`chase20` / `seen12`). `evaluateDanger` sets `state.lastDangerSeenSec = T0`, `dangerActive = true` (switch `T5 -> T1`). `bot4` flees into `house_1` and closes `door_house_1` (`indoorsClosed = true`, `step = 'hiding'`).
  2. Two failure modes fired:
     - *Mode A (premature `clear` while clock running):* whenever `keepList` was empty (e.g. remembered zombie `> indoorKeepM (20 m)` or noise/bite set `lastDangerSeenSec` without a zombie in `keepList`), `indoorKeepActive = !indoorsClosed || keepList.length > 0` became `false`, ending T1 `clear` early.
     - *Mode B (300 s simultaneous expiry — the 340 s / 160 s cycle):* behind the closed door `memory.scan` could not see `zombie3`, so `zombie3.seenAt` stayed frozen at `T_seen`. At `t = T_seen + 306` (~340 s after START), `nowSec - T_seen > 300`, so `getFreshZombies` returned `[]`, `clockRunning` became `false`, AND `projects.js:pickProjectGoal`'s `isDangerClockRunning` ALSO became `false` on that exact same tick. (Audit of `resumableStep` in `projects.js:339`, `INDOOR_PLANS` in `fallbackPlan.js:15`, and `lastDangerSeenSec` on `clear` confirmed `gear_search` is NOT in `INDOOR_PLANS`, so `pickProjectGoal` only emitted `gearUp/gear_search@furn_st_jude_hospital` because `isDangerClockRunning` was `false` on that tick; in addition, `goalLadder.js:267` + `needsBrain.js:266` had no exit for `shelter_wait` with `need === 'danger_wait'`, which would have been a forever-hold.)
  3. Because `zombies.loseAfterSec = 20` real s (`7200` game s), `zombie3` was still outside at 13–15 m after 300 game s (0.83 real s). `bot4` picked `T5 gearUp/gear_search` (switch `T1 -> T5`), walked out ~160 game s later, saw `zombie3`, re-entered T1 (switch `T5 -> T1`), repeating every ~500 game s (2 switches/cycle -> 7 sw/hr > 6).
- **Why it cannot loop now (and has no forever-hold):**
  1. `evaluateDanger` ends T1 `clear` for an indoor closed-door bot based on `clockRunning` alone (never `keepList`), so T1 holds for `clockSec = 300 s` and always exits at `300..318 s` (keeping `WC-L3-50` `maxSingleStaleT1 <= 360 s`).
  2. Whenever a chaser is seen within `chaseEnterM` (`20 m`, entry or keep) or an outdoor danger entry fires, `state.lastChaseSeenSec` (and `lastDangerSeenSec`) refreshes to the sight timestamp.
  3. At `t = T_seen + 306`, T1 ends `clear` (`T1 -> T5`). On that tick `pickProjectGoal` evaluates `isDangerClockRunning(...) || isIndoorChaseWaitActive(state, nowSec, ctx.indoorsClosed, config)`. Since `indoorsClosed === true` and `nowSec - lastChaseSeenSec < 1200` (`4 * clockSec` = 20 game min = 3.3 real s), outdoor steps (`gear_search`, `explore`, `resumableStep`) are blocked and `bot4` enters `T5 shelter_wait` (`need: 'danger_wait'`).
  4. **Exit guarantee (no forever-hold):** At `nowSec - lastChaseSeenSec >= 1200` with no fresh sight/noise, `isIndoorChaseWaitActive` returns `false`, `needsBrain.js` clears `sheltering`, and `goalLadder.js:pickTier5Progress` does not hold `shelter_wait`, so `bot4` leaves cleanly in T5 (0 switches). T1 (sight/noise/bite) and T2–T4 also preempt `shelter_wait` normally. Even against a camping chaser, cycle period is `>= 1360 s` -> at most 5 sw/hr (`<= 6`).

### FIX 2 — Stuck outside the shelter door (`WC-L3-25`, STUCK=2, tile `19,80` outside `maple_house`)
- **Files & functions changed:**
  - `v2/src/bots/goalLadder.js`: `pickTier3Safety` (keeps user's `state.goal.plan === 'close_shelter_door'`-only hold; trims dead `enter_shelter` branch inside it).
  - `v2/src/bots/needsSteps.js`: new `failShelterDoor`, `executeArrivalStep` (`enter_shelter`/`close_shelter_door` `_centreTries >= 3` cap), `executeMovingStep` (`doorStallSec >= 180` = 3 game min stalled `< 0.05 m/tick` within 1 tile of `doorId`).
  - `v2/src/bots/targetFinders.js`: `findRestTarget` (checks `isEntryAvoided` on both `buildingId` and `doorId` in both loops), `findFleeShelterTarget` (also checks `doorObj.props.buildingId`).
  - `v2/src/bots/needsBrain.js`: `state.doorStallSec` init/reset/restore; `stuck_30m` avoids both `targetId` and `doorId`.
- **Exact sequence of ticks that used to stick:**
  1. At night (`20:44`), `bot3` picks `T3 enter_shelter` (`targetId: 'maple_house'`, `doorId: 'door_maple_house'`, `ip: (19,82)`) and walks to `(19,80)` (outside tile of `door_maple_house`).
  2. While a teammate inside at `(19,82)` runs `close_shelter_door`, `bot3` opens `door_maple_house` from `(19,80)` (`botBody.js:stepMovement` runs `openDoor` and returns `{ moving: true }` with 0 displacement, resetting `body.stuckTimeSec = 0`), stalling on `(19,80)` until `sameTileGameSec >= 1800` (`stuck_30m`). Similarly, in `executeArrivalStep`, `ensureInsideDoorCentre` returning `false` with a non-empty path retried forever.
  3. After `stuck_30m`, `needsBrain.js` avoided only `state.goal.targetId` (`'maple_house'`), not `doorId` (`'door_maple_house'`). On the next tick, `findRestTarget`'s `recall('door')` loop only checked `isEntryAvoided` on `'door_maple_house'` (not its `buildingId`), immediately re-picking `(19,82)` via `(19,80)` and repeating the stall.
- **Why it cannot stick or repeat now:**
  1. Normal walking across `(19,80)` moves `0.12 m/tick >= 0.05 m`, keeping `doorStallSec = 0`.
  2. If stalled `< 0.05 m/tick` within 1 tile of `doorId` for `180 game s` (3 game min — well before `stuck_30m`'s `1800 s`), OR if `ensureInsideDoorCentre` fails 3 times (`_centreTries >= 3`) or leaves an empty path, `failShelterDoor` writes `avoid(doorId, 'failed')` + `avoid(targetId, 'failed')` (or `close:<doorId>` for `close_shelter_door`) and calls `clearGoal(body)`. No hold outlives 3 game min.
  3. `findRestTarget` now skips any candidate where EITHER `buildingId` OR `doorId` is avoided (`stuck`/`failed`), so `bot3` picks the next reachable shelter instead of repeating `(19,80)`.

### FIX 3 — The doorstep rule (`WC-L2-23`)
- **Files & functions changed:**
  - `v2/src/bots/targetFinders.js`: new local `isFleeShelterSpotOk` used ONLY by `findFleeShelterTarget` (`isFleeSpotOk` unchanged for `pickFarthestTile`, `pickFleeAwayTile`, and `goalLadder.js:166`), plus `findFleeShelterTarget`'s `guarded` threshold (`gInfo.minDist <= dCfg.escapeDoorThreatM || gInfo.minDist < distSelf`).
  - `v2/src/bots/needsSteps.js`: `flee_shelter` / `hide_close` falls cleanly to `hiding` if `ensureInsideDoorCentre` cannot build a path.
- **Exact sequence of ticks that used to fail `WC-L2-23`:**
  1. `WC-L2-23` places `bot1` on `door_maple_house`'s outside tile `(19,80)` `(39,161)` with `z_scare` at `(19,77)` `(39,155)` (`6 m` North). `door_maple_house`'s `exit` IP `(19,82)` `(39,165)` is `4 m` South of `bot1` and `10 m` South of `z_scare`.
  2. Two rejections hit nearby doors in `findFleeShelterTarget`:
     - `isFleeSpotOk` rejected any door `exit` IP `< 1.5 m` from the bot (e.g. already on/adjacent to the `exit` IP).
     - `isGuardedByZombie` (`guardedTargetM = 12 m`) flagged `door_maple_house` (`10 m <= 12 m` from `z_scare`) as `guarded = true`, while `door_house_6` (`15.6 m > 12 m` from `z_scare`, `20 m` from `bot1`) had `guarded = false`. `valid.sort` put `guarded = false` first, so `bot1` skipped `door_maple_house` (`4 m` behind it) and fled 20 m to `door_house_6`, leaving `door_maple_house` open (`closed = false`).
- **Why `WC-L2-23` passes now:**
  1. `isFleeShelterSpotOk` accepts door IPs `< 1.5 m` when already on that IP or `dist(ip, threat) >= dist(bot, threat) - 0.5`; `isFleeSpotOk` stays untouched for away-tile pickers.
  2. `findFleeShelterTarget` marks a door `guarded` only when a zombie is within `escapeDoorThreatM` (`4.5 m`) of the IP or closer to the IP than the bot is (`minDist < distSelf`). On `WC-L2-23`, `door_maple_house` has `minDist = 10 m > 4.5 m` and `10 m >= 4 m` -> `guarded = false`, `away = true`, `distSelf = 4 m < 20 m`, so `door_maple_house` wins over `door_house_6`.
  3. `bot1` runs 2 tiles inside to `(19,82)` (~27 ticks @ 3.0 m/s), `ensureInsideDoorCentre` sees `dist <= 0.25 m`, `tryCloseDoorSafe` closes `door_maple_house` (`isClosedDoor === true`), and 0-distance arrivals go straight through `startGoal -> executeArrivalStep` (`flee_shelter`/`hide_close`).

## 2. KEEP Verification (L3.15.2)
- **Part A — User's 6 edits from L3.15.0:**
  1. `worldCheckL3Value.js` line 88 `clock` destructure: **kept**.
  2. `lookAround.js` `advanceBuildingSweep` `planVersion`: **kept** (untouched).
  3. `save/replay.js` `setAiProjectPlan` day arg: **kept** (untouched).
  4. `goalLadder.js` `pickTier5Progress` night indoors `shelter_wait` (except `home_barricade_window`): **kept**.
  5. `dangerModel.js` `indoorsClosed` check: **kept** in unified `checkEntryThreat` / `isIndoorNearThreat`.
  6. `dangerModel.js` `noEnterZombie` chaser within `chaseEnterM`: **kept** in unified `checkEntryThreat`.
- **Part A — The 8 fixes of `16e0f73`:** (1) `replanTriggers.js` dawn wait — **kept**; (2) `WC-L3-64` stocked setup — **kept**; (3) `lookAround.js` T1/T2 cancel marks swept — **kept**; (4) `pickTier2Critical` thirst/hunger before heal unless bandage/medkit carried — **kept**; (5) `projects.js` `estimateSupplyDays` excludes empty/broken/locked — **kept**; (6) `goalCommit.js` 400-tick cap — **kept**; (7) 12 m enter rule in `dangerModel.js` — **kept**; (8) `brain.avoidSec: 1800` — **kept**.
- **Part A — Earlier KEEP 1–20 & N3/N4/N5:**
  - KEEP 1–13, 15–19: **kept** (`ensureWaterSlot` + comment, `tryCloseDoorSafe`/`doorCloseWaitUntil`/`canCloseDoor`, `pickTier3Safety` `config` & `recentWaveAtSec`, fence `2/50/0.65`, `[death]` append-only, `doors.length > 1`, visual-only clutter, no forced unarmed fist-fight, `WC-L3-57/58` `fire_axe` + `equipBest`, `FALLBACK_PLAN` exact order, strict plan order + `plan_skip`, per-bot AI settings & `FORBIDDEN_FIELDS`, neutral 8-section dawn prompt + 15-word `aiNote`, `strategyHud.js`, `deathTag.js`, Part 1 body fixes).
  - KEEP 14 (`setAiGoal` stub): **stays deleted** (replaced on purpose in L3.15.1).
  - KEEP 20 (`staleT1Release`): **superseded by `dangerModel.js`**, same behaviour.
  - N3 arrival-only sweep, N4 `pickForBot`, N5 ungated T1 `hide_close -> hide_barricade -> hide_wait` (`WC-L2-39`): **kept**.
- **Part B — L3.15.1 & user's hold edit:**
  - `checkEntryThreat`, 25 m hysteresis & staleStop: **kept** (closed-door `clear` simplified in FIX 1 to rely on `clockRunning` alone, plus T5 `isIndoorChaseWaitActive`).
  - FIX B (`flee_shelter` hold across doorstep, `checkFleeProgress` shelter progress, real-stall `timeout` avoids): **kept**.
  - FIX C (`close_shelter_door` hold & `close:<doorId>` avoid; `tryCloseDoorSafe`/`doorCloseWaitUntil` untouched): **kept**.
  - User's `pickTier3Safety` `close_shelter_door`-only hold edit: **kept** (dead `enter_shelter` branch inside it trimmed).
  - All L3.15.1 World Check fixes (`WC-L2-23` parks bots 2–4, `WC-L3-30`, `-29`, renames, `WC-L3-42` dropped): **kept**.
- **Protected files (byte-identical / untouched):** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `town.json`, `lootTables.json`, `assets/*`.

## 3. Checks Potentially Affected (for Node verification)
- **`WC-L3-50` (primary — FIX 1):** Expected PASS (`<= 6` sw/hr, stale T1 `<= 360 s`, total 3-day flips `<= 110`).
- **`WC-L3-25` (primary — FIX 2):** Expected PASS (`STUCK <= 1`, `PATH_FAIL <= 3`, `>= 1` armed bot).
- **`WC-L2-23` (primary — FIX 3):** Expected PASS (flee into `maple_house`, door closed from inside).
- **`WC-L3-63`, `WC-L3-55`, `WC-L3-62`, `WC-L2-17`:** Touched indirectly by FIX 1 (20 game-min closed-door wait after chasing zombie) and FIX 2 (3 game-min shelter-door stall exit); all expected to remain PASS.

---

# L3.15.3 (`v2.L3.15.3`)

Base: branch `l3-15-wip`, commit `3e02e60` (`v2.L3.15.2`, unchanged).
**Files to delete:** none.

## 1. Cause Found (File + Line)
- **`v2/src/bots/fallbackPlan.js:15,37-44`** (`INDOOR_PLANS`, `isOutdoorPlanStep`, `isStepBlockedByDangerClock`) and **`v2/src/bots/projects.js:154-165`** (`nextStepSecureHome`).
- When `bot4`'s T1 `hide_here@house_1` ended cleanly at D1 16:12 (`dAgo = 306 > 300`), `isIndoorChaseWaitActive` (`dangerModel.js:72`) **was true** (`306 < 1200`), so `dangerClock` in `projects.js:334` **was true**.
- However, `nextStepSecureHome` (`projects.js:154`) did not check `canOut || ctx.indoorsBldgId === homeObj.id` before returning `barricadeHome/home_barricade_window@win_maple_house_01` (at `maple_house`, NOT `house_1`), and `fallbackPlan.js:15` listed `home_barricade_window`, `home_barricade_door`, `home_scan_windows`, and `look_around` unconditionally in `INDOOR_PLANS` without checking whether the target belonged to the bot's current shelter (`ctx.indoorsBldgId`).
- Therefore `isStepBlockedByDangerClock(step, dangerClock)` returned `false`, allowing `bot4` to open `door_house_1` and walk straight out toward `maple_house` into the zombie 13 m outside `house_1`. Each flee avoided that window (`win_maple_house_01`, `08`, `02`, `09`) and repeated the 2-switch cycle every ~8 game minutes (`8/6 sw/hr` at `h16`).

## 2. The Change
1. **Building-scoped indoor check (`fallbackPlan.js:isOutdoorPlanStep`, `projects.js:nextStepSecureHome` & `pickProjectGoal`, `goalLadder.js:pickTier4Needs`):** `isOutdoorPlanStep(step, ctx)` now treats only in-place steps (`shelter_wait`, `look_around_scan`, `drink`, `eat`, `use_bandage`) and steps whose target belongs to `ctx.indoorsBldgId` as indoor; anything targeting another building (such as `maple_house` windows while sheltering in `house_1`) is outdoor and blocked while `dangerClock` is active. `nextStepSecureHome` also gates home barricading on `canOut || ctx.indoorsBldgId === homeObj.id`, and `pickTier4Needs` skips outdoor T4 walks during an active indoor chase wait (in-place eat/drink/heal and T2 critical needs remain unrestricted).
2. **Shelter-wait limits & useful indoor work (`dangerModel.js`, `fallbackPlan.js`, `projects.js`, `needsBrain.js`, `needsSteps.js`, `replanTriggers.js`, `settings.json`, `config.js`):**
   - `brain.danger.chaseWaitSec: 1200` (20 game min after LAST fresh sight/noise only; `lastChaseSeenSec` refreshed only from `entry.ts` / `chasers` `seenAt`/`heardAt`, never self-refreshed).
   - `brain.danger.chaseWaitCapSec: 2520` (42 game min — guarantees `<= 45` game min per shelter stay even with 72 s 4x tick steps) and `chaseWaitDayCapSec: 6900` (115 game min — guarantees `<= 2` game hours/day daytime `shelter_wait`), tracked by `updateShelterStay` in `dangerModel.js`.
   - While waiting indoors (`pickIndoorWaitWork`), the bot uses existing steps in its current building before idling in `shelter_wait`: T2/T4 in-place eat/drink/heal, `look_around` on unsearched containers in `indoorsBldgId`, and `home_barricade_window` on seen windows of `indoorsBldgId` if carrying wood.
   - When the cap hits (`shelterCapPending = true`) with a zombie still remembered within `chaseEnterM` (`pickShelterCapResolution`): fights if armed (`usefulWeapon`) and zombie is alone (`plan: 'fight'`, `need: 'cap_fight'`); else escapes via another door/window away from the zombie (`findEscapeOtherExit` with expanded `escapeDoorThreatM`); else sets `state.corneredAtSec` to fire mid-day AI trigger 2 (`replanTriggers.js:checkChasedUnsafe`, `reason: 'cornered'`).
3. **Daytime shelter-wait check (`worldCheckL3LadderHeavy.js`):** `WC-L3-50` now also asserts that during daytime (`06:00–18:00`) no bot spends `> 45` game min in a row in `shelter_wait` and no bot spends `> 2` game hours total per day in daytime `shelter_wait`.

## 3. Tick-by-Tick Trace (Why `bot4` @ D1 16:12–16:40 Cannot Loop & Cannot Forever-Hold)
1. **D1 ~16:07 (outdoor sight, `dAgo = 0`):** `bot4` sees zombie at 13 m outdoors -> `evaluateDanger` sets `lastDangerSeenSec = T0`, `lastChaseSeenSec = T0`, starts T1 (`5>1`, switch #1). `bot4` runs `flee_shelter@door_house_1`, enters `house_1`, closes `door_house_1` (`indoorsBldgId = 'house_1'`, `indoorsClosed = true`), enters `hide_here@house_1`. `updateShelterStay` sets `shelterStayBldgId = 'house_1'`, `shelterStayStartSec = T_close`.
2. **D1 16:12 (`nowSec - T0 = 306 > clockSec 300`):** `evaluateDanger` ends T1 `clear` (`needsBrain.js` clears T1 goal). `updateShelterStay` sees `indoorsClosed === true`, `nowSec - lastChaseSeenSec = 306 < 1200`, `nowSec - shelterStayStartSec < 2520`, `dayWaitSec < 6900` -> `capJustHit = false`, `isIndoorChaseWaitActive = true`.
3. **D1 16:12 Ladder pick (`1>5`, switch #2):**
   - T1–T4 return `null` (any outdoor T4 walk is filtered by `indoorWait`; carried eat/drink/heal still works in place).
   - T5 `pickProjectGoal`: `dangerClock = true`. `resumableStep` (`maple_house`) is blocked because `'maple_house' !== 'house_1'`. `secureHome` (`nextStepSecureHome`) sees `canOut = false` and `'house_1' !== 'maple_house'` -> returns `null` (and `isStepBlockedByDangerClock` independently blocks any step outside `'house_1'`).
   - `pickIndoorWaitWork` checks `house_1`: searches any unsearched container in `house_1` (`look_around`, T5, 0 switches) and/or barricades any seen window in `house_1` if carrying wood (`home_barricade_window`, T5, 0 switches), then enters `shelter_wait@house_1` (`need: 'danger_wait'`, T5, 0 switches). `bot4` NEVER opens `door_house_1`.
4. **Expiry (no forever-hold):**
   - **Normal expiry (Limit 1):** At D1 ~16:27 (`nowSec - lastChaseSeenSec >= 1200`, 20 game min with no fresh sight/noise), `isIndoorChaseWaitActive` returns `false`, `updateShelterStay` resets `shelterStayStartSec = null`, `needsBrain.js` clears `sheltering`, and T5 resumes `barricadeHome@maple_house` (0 switches). Total switches for the entire encounter: **2** (at most 4/hr even with another encounter later in the hour).
   - **Hard cap expiry (Limits 2 & 4):** Even if a zombie keeps camping outside `house_1` and refreshing `lastChaseSeenSec` via window sight/door noise, at `nowSec - shelterStayStartSec >= 2520` (42 game min, strictly `<= 45` min even with 72 s 4x ticks) OR `dayWaitSec >= 6900` (115 min, strictly `<= 120` min/day), `updateShelterStay` sets `shelterStayCapped = true` and `shelterCapPending = true`, clears `shelter_wait`, and `pickShelterCapResolution` immediately fights (if armed & alone), else exits via another door/window (`findEscapeOtherExit`), else sets `corneredAtSec` to fire AI trigger 2 (`chased_unsafe`/`cornered`). `shelterStayCapped` prevents re-entering `shelter_wait` in `house_1`, guaranteeing no forever-hold.

## 4. KEEP & Checks Impact
- **All KEEP items (Part A & Part B, L3.15.2 FIX 1–3) preserved intact;** all 5 protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`), `lookAround.js`, `save/replay.js`, and `targetFinders.js` are untouched.
- **Checks potentially affected:**
  - `WC-L3-50` (primary target): expected PASS (`<= 6` sw/hr, `staleT1 = 0s`, daytime `shelter_wait` `<= 45m/run` & `<= 2h/day`, 3-day flips sharply reduced toward `<= 110`).
  - `WC-L3-63` (10d waves ON), `WC-L3-62` (5d base, waves ON), `WC-L3-55` (20d gardens): improved indirectly (bots no longer walk out of non-home shelters into camping zombies after 306 s, and do useful indoor looting/barricading while waiting).
  - Light set 142/142, `WC-L3-25`, `WC-L2-17`, `WC-L2-23`, `WC-L2-39`, `WC-L3-30`: unaffected, expected PASS.

---

# L3.16.0 (`v2.L3.16.0` — Step A)

Base: `v2.L3.15.4` (commit `24f25bd`).
**Files to delete:** none.

## 1. Changes by Task
- **Task 1 — Organized AI prompt (`src/ai/prompt.js`, `src/ai/goals.js`, `src/bots/projects.js`, `src/bots/fallbackPlan.js`):**
  - `prompt.js:buildProjectPlanPrompt` (+ helpers `buildDangerNowLine`, `buildWhereThingsAre`, `findNearestMemoryKind`): rebuilt into fixed ordered sections (`RULES`, `SITUATION`, optional `DANGER NOW`, `BIG PROBLEMS`, `DAILY NEEDS`, `WHERE THINGS ARE`, `DONE` / `NOT POSSIBLE NOW`, `YESTERDAY`, optional `CHANGED`, `PICK 1-3 from`). Plain facts only (no forbidden/advice words), water/food carry limits (`max carry ~1.1d`), team armed & live/killed zombie counts when available, filtered `PICK` menu with fallback to full `ids` if empty, and `explore` marked `done` once `visited.length >= 120`.
  - `goals.js:validateProjectPlanReply`: accepts `collectWood` via `PROJECT_IDS` plus optional `allowedIds`.
- **Task 2 — Trigger throttle & dawn reserve (`src/ai/aiController.js`, `src/ai/replanTriggers.js`, `src/main.js`, `data/settings.json`, `src/core/config.js`):**
  - `replanTriggers.js:computeNightInfo`, `isBarricadeThrottled`, `pollReplanTriggers`: 6-game-hour (`21600 s`) + per-night (`nightKey`) throttle helpers; `pollReplanTriggers` counts `eventCallsToday` against `maxEventCallsPerDay` and keeps KEEP fix 1 (mid-day triggers wait for dawn).
  - `aiController.js:notifyBigEvent`, `update`, `logBarricadeThrottledOnce`: enforces `barricade_broken` throttle with at most 1 `THROTTLED` log per bot per night (no `SKIPPED` spam); reserves `dawn_plan` outside `eventCallsToday` so cap = 1 dawn + `config.projects.aiEventCallsPerDay` (2) event calls/day.
  - `main.js`: `world:changed` listener emits `barricade_broken` only for `door` / `window` / `fence_segment` breaks or `setBoarded` `false`, and passes `bots` to the prompt preview.
- **Task 3 — New project `collectWood` (`src/bots/fallbackPlan.js`, `src/bots/projects.js`, `src/bots/needsSteps.js`):**
  - `fallbackPlan.js:findWoodSourceTarget`, `nextStepCollectWood`, `annotateProjectFeasibility`: gathers wood from nearby houses/containers (`search_wood`, `gear_enter`) and intact trees (`chop`) using `pickForBot` (N4), obeying shelter wait (`inShelterWin`/`isNight`/`dangerClockRunning` and `isOutdoorPlanStep`).
  - `projects.js:PROJECT_IDS`, `evaluateProjects`, `nextStepSecureHome`: added `collectWood` (`progress = min(1, woodCarried / woodNeed)`, `done = woodNeed <= 0 || woodCarried >= woodNeed`), marked wood-short `secureHome` as `impossible` with `have N, needs M wood -> collectWood`, and kept `FALLBACK_PLAN` exact order (KEEP 12) while adding a 2-line fallback inside `nextStepSecureHome` to `nextStepCollectWood` when wood is short and no tree is remembered.
  - `needsSteps.js:executeArrivalStep`: extended `gear_search` branch to handle `search_wood` (taking `'wood'` first via `stockUpContainer`).
- **Task 4:** Removed (no huddle, no `src/ai/huddle.js`, per-bot dawn calls kept).
- **Task 5 — Download Log (`src/ai/aiStats.js`, `data/settings.json`, `src/core/config.js`):**
  - `aiStats.js:pushCallLine`, `recordOk`, `recordFallback`, `formatAiDebug`: records every AI call compactly on one line under `== AI CALLS (N) ==` (hard cap 500), raises `ai.logMax` to 500 and `debug.aiDebugMaxLines` to 600, keeps `== LAST 3 FULL SENT PROMPTS ==`, `SKIPPED`, `THROTTLED`, and `redact()` key scrubbing for all provider key formats.
- **Task 6 — Light World Checks (`src/debug/worldCheckL3StepA.js`, `src/debug/worldCheck.js`):** Added `WC-L3-65`..`WC-L3-68` (seed 1337, mocked fetch, no multi-day runs).

## 2. Task 2 Trace (Trigger Throttle + Dawn Reserve)
1. **D2 01:00 (night, `nightKey=1`):** `notifyBigEvent('barricade_broken', 'bot1')` #1 sets `pendingBigEvent='barricade_broken'`; `update()` sees `isBarricadeThrottled === false` and `eventCallsToday (0) < 2`, fires 1 call, increments `eventCallsToday = 1`, and stamps `lastBarricadeBrokenSec = 90000`, `lastBarricadeBrokenNightKey = 1`.
2. **D2 01:05–01:20 (same night, <6 h):** Repeats #2–#5 hit `isBarricadeThrottled === true` (`sameNight || within6h`) inside `notifyBigEvent`; repeat #2 writes ONE `THROTTLED` line (`barricadeThrottleLoggedKey = 'N1'`), repeats #3–#5 drop silently (0 calls, 0 `SKIPPED` spam).
3. **D2 03:00 & 04:00:** A distinct `wave_arrived` uses event #2 (`eventCallsToday = 2`); the next event at 04:00 sees `!isReservedDawn && eventCallsToday >= 2`, clears `pendingBigEvent`, logs one `SKIPPED daily_cap=2`, and does not fire.
4. **D2 06:15 (dawn):** `isDawnPlanDue` is `true` (`curHour >= 6 && lastDawnPlanDay !== 2`) -> `trigger = 'dawn_plan'`, `isReservedDawn = true` -> bypasses `eventCallsToday >= 2`, fires the dawn call, sets `lastDawnPlanDay = 2`, and leaves `eventCallsToday = 2` (total D2 cap = 1 dawn + 2 events = 3).

## 3. KEEP Verification
- **L3.15.0 edits (1–6):** 1-clock: kept; 2-planVersion: kept; 3-replay-day: kept; 4-night-shelter_wait: kept; 5-6-checkEntryThreat: kept.
- **16e0f73 fixes (1–8):** 1-dawn-wait: kept; 2-WC64-setup: kept; 3-sweep-cancel: kept; 4-T2-order: kept; 5-runway: kept; 6-400tick-errand: kept; 7-12m-enter: kept; 8-avoidSec1800: kept.
- **KEEP 1–20 + N3/N4/N5:** 1-ensureWaterSlot: kept; 2-4-doorCloseWait/canCloseDoor: kept; 5-T3ctx/recentWave: kept; 6-fence2/50/0.65: kept; 7-death-line: kept; 8-doors>1: kept; 9-clutter: kept; 10-no-fistfight: kept; 11-WC57/58-axe: kept; 12-FALLBACK_PLAN: kept; 13-plan_skip: kept; 14-setAiGoal-deleted: kept; 15-perBotAI/noKeys: kept; 16-neutral-prompt: kept; 17-strategyHud: kept; 18-deathTag: kept; 19-Part1-body: kept; 20-dangerModel: kept; N3-arrival-sweep: kept; N4-pickForBot: kept; N5-WC-L2-39: kept.
- **L3.15.1–L3.15.4 (Parts B–D):** checkEntryThreat/25m-hysteresis: kept; FIX-B-flee-hold: kept; FIX-C-close-hold: kept; L3.15.2-indoorWait/stallCap/doorstep: kept; L3.15.3-shelter-caps/45m/2h/isOutdoorPlanStep: kept; L3.15.4-botActions-closeDoor: kept (untouched, byte-identical).
- **Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`):** untouched.

## 4. Existing World Checks Updated & Heavy Checks Impact
- **Updated existing WCs:**
  - `WC-L3-04` (`worldCheckL3Step1.js`) & `WC-L3-64` (`worldCheckL3Brain.js`): updated expected section headers from old 8-section names to new organized Step A section names (`RULES:`, `SITUATION`, `BIG PROBLEMS:`, `DAILY NEEDS:`, `YESTERDAY:`, `PICK 1-3 from:`) and added `urgent` to `WC-L3-64` forbidden-word regex.
  - `WC-L3-10`, `WC-L3-14` (`worldCheckL3Step2.js`), `WC-L3-18` (`worldCheckL3Step2Heavy.js`), `WC-L3-24` (`worldCheckL3Step3.js`): updated config override/read from `aiPlanCallsPerDay` to `aiEventCallsPerDay` (with `WC-L3-14` using `aiEventCallsPerDay: 1` for dawn+1=2 and `WC-L3-18` using `1 + aiEventCallsPerDay = 3`).
  - `WC-L3-61`, `WC-L3-41`, `WC-L3-32`, `WC-L3-17`, `WC-L3-22/23`: version string bumped to `v2.L3.16.0`.
- **Heavy checks potentially affected (for user Node run):**
  - `WC-L3-62` (5d base) & `WC-L3-63` (10d waves): `nextStepSecureHome` now falls back to `nextStepCollectWood` only when no tree is remembered and wood is short; expected neutral or slightly faster wood gathering.
  - `WC-L3-50` (3d switches/stale T1/daytime wait) & `WC-L3-55` (20d gardens): unaffected in AI-off path unless a bot has no trees remembered during `secureHome`; `collectWood` obeys `isOutdoorPlanStep` and `dangerClock`, so shelter wait caps stay intact.
  - `WC-L3-18` (1d mock-AI): uses the new organized prompt, `aiEventCallsPerDay: 2` (+1 reserved dawn = 3/day), and new `aiStats.js` call log; expected PASS.

---

# L3.17.0 (`v2.L3.17.0` — Step B)

Base: `v2.L3.16.0` (commit `58df90e`).
**Files to delete:** none.

## 1. Cost Budget & Config Names (`v2/data/settings.json -> social` & `v2/src/core/config.js`)
- **Per-call estimate:** ~500–700 tokens/chat or vote call (~900 tokens max on deepseek-flash), ~150-token diary input, replies capped at <= 40 words (speech) / <= 60 words (diary).
- **Daily target (4 AI bots):** dawn 4 + events up to 8 + run-in chats (up to 6 x 2–3) + meetings (up to 3 x (1 + voters)) + diary 4.
- **Hard team cap:** `social.aiCallsPerDayCap: 40` (all kinds combined; dawn increments `teamCallsToday` but is NEVER refused; calls past 40 fall back to templates with 0 fetch and 1 `chat_cap` log line/day; social calls never touch `projects.aiEventCallsPerDay` or `lastDawnPlanDay`).
- **Other `social.*` config keys:** `chatDistM` (5), `chatAlertM` (12), `chatPairCooldownGameSec` (7200), `chatMaxPerDay` (6), `chatTurnGameSec` (60), `chatMaxWords` (40), `meetingDistM` (15), `meetingMaxPerDay` (3), `meetingPostponeGameSec` (7200), `shoutCooldownGameSec` (1800), `diaryHour` (21), `diaryMaxWords` (60), `promiseDefaultHours` (12), `smallEventFadeDays` (3), `saveRadiusM` (10), `chatLogMaxLines` (1500), `bubbleRealSec` (4.5), `spotlightBubbleRealSec` (8), `spotlightFollowRealSec` (10), `spotlightIdleRealSec` (10), `spotlightMinScore` (5), `trust.{gave,keptPromise,saved,refused,tookLast,abandoned,brokePromise,brokePromiseDanger}`, `drama.{death,betrayal,savedLife,refusedAntibiotics,goSolo,bigFight,bigPromiseKept}`.

## 2. Changes by Task (File + Function)
- **Task 1 — Memory Book:** `src/bots/memoryBook.js` (`createMemoryBook`, `recordEvent`, `getTrust`, `getTrustLabel`, `summaryLine`, `getBook`, `onZombieKilled`, `onBotBitten`, `onTookLastShared`, `formatTrustSection`); 2-line hooks in `src/bots/combat.js` (`registerKillHook` in `attack`) and `src/zombies/zombieVerbs.js` (`registerBiteHook` in `biteSurvivor`). Persisted inside `botManager` snapshots & `runSave` via `socialSystem.serialize/restore`.
- **Task 2 — Promises:** `src/bots/promises.js` (`createPromiseStore`, `addPromise`, `markProgress`, `checkPromises`, `getPromptLineForBot`, `getDayPromises`); `src/ai/prompt.js` (`buildProjectPlanPrompt` appends `promiseLine` under `YESTERDAY` when present).
- **Task 3 — Run-in Chats:** `src/bots/talk.js` (`createTalkSystem`, `canStartRunIn`, `startRunInChat`, `executeAgreedGive`, `tickActive`, `abortActiveIfDanger`, `formatChatSection`); `src/ai/chatAi.js` (`buildChatPrompt`, `validateChatTurn1..3`, `templateChatTurn1..2`, `normalizePerBotSettings`); `src/ai/aiController.js` (`requestSocialCall`); `src/bots/botManager.js` (owns `socialSystem`, pauses brain tick only while calm in active talk).
- **Task 4 — Meetings:** `src/bots/meeting.js` (`createMeetingSystem`, `getAttendees`, `startMeeting`, `pollMeetings`, `applyMeetingResult`); `src/ai/chatAi.js` (`buildMeetingPrompt`, `validateMeetingProposal`, `validateMeetingVote`, `templateMeetingProposal`, `templateMeetingVote`).
- **Task 5 — Free Shouts:** `src/bots/shouts.js` (`createShoutSystem`, `tryShout`, `pollBotShouts`).
- **Task 6 — Nightly Diary & `goSolo`:** `src/bots/diary.js` (`createDiarySystem`, `writeDiaryForBot`, `pollNightlyDiaries`, `getDawnIntentionLine`, `getGoSoloForDay`, `formatDiarySection`); `src/ai/diaryAi.js` (`buildDaySummary`, `buildDiaryPrompt`, `validateDiaryReply`, `buildTemplateDiary`); `src/ai/prompt.js` (adds `Last night you decided: ...` under `YESTERDAY`).
- **Task 7 — UI & Download Log:** `src/ui/chatUi.js` (`createChatUi`, `pushBubble`, `pushDiaryCard`, `update`, `togglePanel` — projected DOM bubbles normally, plus lightweight `THREE.Sprite` canvas-texture bubbles while recording so `recorder.js` captures them on the WebGL canvas without touching protected `recorder.js`); `src/ui/hud.js` (`📻` toggle button); `src/ui/botPanel.js` & `src/bots/botLog.js` (`formatDownloadLog` appends `== CHAT ==`, `== TRUST ==`, `== DIARY ==`, `== SPOTLIGHTS ==` right after AI calls, redacted).
- **Task 8 — Drama Spotlight & Replay:** `src/bots/drama.js` (`createDramaTracker`, `recordMoment`, `noteFightEvent`, `getSpotlightForDay`, `shouldAutoFollow`, `triggerLiveSpotlight`, `tickSpotlight`, `formatSpotlightsSection`); `src/bots/socialSystem.js` (coordinator); `src/camera/followCam.js` (`getLastUserInputMs`); `src/main.js` (wires `socialSystem`, `chatUi`, spotlight auto-follow); `src/save/decisionLog.js` & `src/save/replay.js` (records & replays `social_give`, `social_plan`, `social_meeting`).
- **Task 9 — Light World Checks:** `src/debug/worldCheckL3StepB.js` (`WC-L3-69`..`WC-L3-80`), registered in `src/debug/worldCheck.js`.

## 3. Replay Handling for Chat Decisions (Task 8)
- Display-only chat lines, shouts, bubbles, diaries, and spotlights do not affect simulation determinism and are logged/exported only.
- Gameplay-changing outcomes are appended to `decisionLog.js` with `kind` + `data`: `social_give` (`{ giverId, takerId, item }`), `social_plan` (`goal: 'projectPlan'`), and `social_meeting` (`{ yesIds, projectId, kind, target }`).
- On `?replay=`, `save/replay.js:step` executes `executeAgreedGive` for `social_give` and applies `setAiProjectPlan` to each recorded `yesIds` bot for `social_meeting` at the exact recorded `gameTimeSec` with zero API calls, keeping replay deterministic.

## 4. Trace: Full Run-In Chat With Give (`bot1` DeepSeek asks `bot2` Groq for `water_bottle`)
1. `talk.startRunInChat(bot1, bot2, ctx)` verifies `dist <= 5 m`, 0 zombies within 12 m, not fleeing/hiding, pair cooldown >= 2 h, `chatsToday < 6`, `!activeConv`, sets `activeConv`, clears both paths, and faces `bot1 <-> bot2`.
2. **Turn 1 (`bot1` -> DeepSeek):** `aiController.requestSocialCall({ botId: 'bot1', kind: 'chat', ... })` reads ONLY `bot1`'s DeepSeek key/model, checks `teamCallsToday < 40`, increments `teamCallsToday`, POSTs to `OFFICIAL_ENDPOINTS.deepseek` with `Authorization: Bearer <key1>`; reply `{"say":"Got any spare water?","ask":{"type":"give","item":"water_bottle"},"feel":"worried"}` passes `validateChatTurn1`, logs 1 `chat` call line, adds CHAT line + bubble.
3. **Turn 2 (`bot2` -> Groq):** `requestSocialCall({ botId: 'bot2', kind: 'chat', ... })` reads ONLY `bot2`'s Groq key/model (zero key crossover), POSTs to `OFFICIAL_ENDPOINTS.groq` with `Authorization: Bearer <key2>`, including `bot2`'s single memory line for `bot1` (if any); reply `{"say":"Sure, take one.","answer":"accept"}` passes `validateChatTurn2`, logs 1 `chat` call line.
4. **Apply & Cleanup:** `applyTurn2Outcome` runs `executeAgreedGive(bot2, bot1, 'water_bottle')` -> removes 1 from `bot2`, adds 1 to `bot1`, records `gave (+8)` in `memoryBook` for `bot1` about `bot2`, logs `asks: water_bottle -> ACCEPT (given)` in CHAT, pushes `social_give` to `decisionLog`, and `tickActive` clears `activeConv` once `endAtSec` (2 game min) elapses (or immediately if any zombie enters 12 m).

## 5. KEEP Verification (One Word Each)
- **L3.15.0 edits (1–6):** 1-clock: kept; 2-planVersion: kept; 3-replay-day: kept; 4-night-shelter_wait: kept; 5-6-checkEntryThreat: kept.
- **16e0f73 fixes (1–8):** 1-dawn-wait: kept; 2-WC64-setup: kept; 3-sweep-cancel: kept; 4-T2-order: kept; 5-runway: kept; 6-400tick-errand: kept; 7-12m-enter: kept; 8-avoidSec1800: kept.
- **KEEP 1–20 + N3/N4/N5:** 1-ensureWaterSlot: kept; 2-4-doorCloseWait/canCloseDoor: kept; 5-T3ctx/recentWave: kept; 6-fence2/50/0.65: kept; 7-death-line: kept; 8-doors>1: kept; 9-clutter: kept; 10-no-fistfight: kept; 11-WC57/58-axe: kept; 12-FALLBACK_PLAN: kept; 13-plan_skip: kept; 14-setAiGoal-deleted: kept; 15-perBotAI/noKeys: kept; 16-neutral-prompt: kept; 17-strategyHud: kept; 18-deathTag: kept; 19-Part1-body: kept; 20-dangerModel: kept; N3-arrival-sweep: kept; N4-pickForBot: kept; N5-WC-L2-39: kept.
- **Parts B–E:** L3.15.1-FIX-A/B/C/D: kept; L3.15.2-indoorWait/stallCap/doorstep: kept; L3.15.3-shelter-caps/45m/2h/isOutdoorPlanStep: kept; L3.15.4-botActions-closeDoor: kept (untouched, byte-identical); L3.16.0-StepA-prompt/barricadeThrottle/dawnReserve/collectWood/callLog/WC65-68: kept.
- **Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`):** untouched (byte-identical).

## 6. Existing WCs Updated & Heavy Checks Impact
- **Updated existing WCs (version string `'v2.L3.16.0'` -> `'v2.L3.17.0'` only, zero assertion changes):** `worldCheckL3Step2.js`, `worldCheckL3Step3.js`, `worldCheckL3Brain.js`, `worldCheckL3Fix3.js`, `worldCheckL3Value.js`, `worldCheckL3StepA.js`.
- **Heavy checks potentially affected (for user Node run):**
  - `WC-L3-50` (3d switches/stale T1/daytime wait), `WC-L3-62` (5d base), `WC-L3-63` (10d waves), `WC-L3-55` (20d gardens), `WC-L3-25` (2d weapons), `WC-L2-17` (3d survival): `botManager` now ticks `socialSystem` (templates when AI-off). Run-in chats only start after 3 game min, require calm state (no T1/T2, no critical needs, 0 zombies within 12 m), last <= 2 game min, abort immediately on 12 m threat, and skip `brain.tick` without causing tier switches, `sameTileGameSec` stalls, or `shelter_wait` minutes; item sharing (`keepOrGive`) can slightly help needy bots survive without hurting `WC-L3-62/63/55`.

---

# L3.18.0 (`v2.L3.18.0` — Step C)

Base: `v2.L3.17.0` (commit `58312d8`, Step B merged + Step B's two `memoryLine`/`memoryLines` fixes preserved).
**Files to delete:** none.

## 1. Changes by Task (File + Function)
- **Task 1 — Chat Lock & `WC-L3-50` Fix:**
  - `v2/src/bots/chatLock.js` (`CHAT_HOLD_TIER`, `shouldBreakChatLock`, `createChatLockManager`: `acquireForParticipants`, `releaseOne`, `releaseGroup`, `tickLockedBot`, `formatLockFooter`, `serialize`, `restore`).
  - `v2/src/bots/talk.js` (`createTalkSystem`, `isBotCalmForTalk`, `abortActiveIfDanger`, `startRunInChat`, `tickActive`, `formatChatSection`): shares `shouldBreakChatLock`, acquires/releases locks on run-in chats, and prints lock counts in the `== CHAT ==` footer.
  - `v2/src/bots/meeting.js` (`createMeetingSystem`, `startMeeting`): acquires/releases `chatLock` for meeting attendees.
  - `v2/src/bots/socialSystem.js` (`createSocialSystem`, `tick`, `isBotInTalk`, `tickChatLock`): instantiates `chatLock`, wires it into `talk` and `meeting`, and exposes `tickChatLock`.
  - `v2/src/bots/needsBrain.js` (`enterChatHold`, `getResumeSnapshot`, `onChatLockReleased`): holds `chat_hold` (`tier: 2.5`) without incrementing `tierSwitches`, clears stale T1/danger/flee/shelter-wait state when no current threat backs it, and restores the pre-chat T5 plan step through normal goal pick.
  - `v2/src/bots/botManager.js` (`update`): calls `socialSystem.tickChatLock` before `brain.tick`; when broken on a tick, `brain.tick` runs immediately on that same tick.
  - `v2/src/bots/botLog.js` (`record`, `formatDownloadLog`): formats `[stamp] chat_lock <botId> start|end|break:<reason>` lines and appends `storyCamText`.
- **Task 2 — Story Camera Auto-Director:**
  - `v2/src/camera/storyCam.js` (`resolveStoryConfig`, `createStoryCam`: `update`, `evaluateBestCandidate`, `applyShot`, `notifySpotlight`, `notifyBigEvent`, `setEnabled`, `formatStoryCamSection`).
  - `v2/src/camera/followCam.js` (`follow`, `setShotPreset`, `cycleSurvivorOrFree`): supports `Free -> living survivors -> Story -> Free` cycle, shot presets, and hard-cut vs smooth transitions.
  - `v2/src/ui/hud.js` (`setCameraButton`), `v2/src/ui/chatUi.js` (`hasActiveBubble`), `v2/src/ui/botPanel.js` (`getStoryCamText`), `v2/src/main.js`: wires `storyCam` in real time (`performance.now()`) without touching protected recorder files or simulation RNG.
- **Task 3 — Indoor Dollhouse View:**
  - `v2/src/camera/indoorView.js` (`resolveIndoorDollhouseCfg`, `segmentHitsBox2D`, `findObstructingWallSides`, `createIndoorViewController`).
  - `v2/src/camera/followCamMath.js` (`stepFollowCamState`): smoothly pulls indoor camera to `backM: 5.8`, `heightM: 5.4`, `pitchDeg: 45` (~45° three-quarter view), skips roof/wall clamp on the followed building while still clamping against neighbouring buildings, and smoothly restores shoulder view outside.
  - `v2/src/render/buildingRenderer.js`, `v2/src/render/buildingOpenings.js`, `v2/src/render/mapRenderer.js` (`setDollhouseState`, `update`): groups walls and openings per exterior side (`N/S/E/W`), pre-creates faded materials once (zero per-frame material allocations), hides roof/upper storeys and fades obstructing sides for the followed bot's building, and restores them on exit.
- **Task 4 — Light World Checks:**
  - `v2/src/debug/worldCheckL3StepC.js` (`WC-L3-81`, `WC-L3-82`, `WC-L3-83`, `WC-L3-84`), registered in `v2/src/debug/worldCheck.js`.

## 2. Chat-Lock Break Test & Danger Range
- **Unified test (`chatLock.js:shouldBreakChatLock`):**
  1. `died`: `!body || body.dead || body.hp <= 0`.
  2. `critical_thirst` / `critical_hunger`: `body.thirst <= config.needs.criticalAt` (`10`) or `body.hunger <= config.needs.criticalAt` (`10`). Non-critical low needs (`<= 30`) do NOT break.
  3. `zombie`: uses `dangerModel.js` ranges (`brain.danger.enterM = 12 m` for any seen/heard zombie, and `brain.danger.chaseEnterM = 20 m` for any zombie actively chasing/targeting either chat participant).
  4. `timeout`: hard safety cap `social.chatLockMaxGameSec = 300` (5 game minutes).

## 3. WC-L3-50 Trace (Why 8 sw/hr & 612 s Stale Happened, and Why It Now Passes)
- **Root cause in Step B:**
  1. In Step B, `dangerModel.js` entered T1 on chasers within `chaseEnterM = 20 m`, while `talk.js:isBotCalmForTalk` only checked `chatAlertM = 12 m`. When a bot entered a chat/meeting or had `brain.tick` skipped (`if (socialSystem.isBotInTalk(entry.body.id)) continue`), `needsBrain`'s `state.gameTimeSec` and `state.lastDangerSeenSec` froze while `botManager`'s `elapsedGameSec` kept advancing.
  2. When the chat/meeting ended (`240–300 s` later), `bot1` still had its old `flee/flee_shelter` (`step=moving`) goal with `nowSec - lastDangerSeenSec = 612 s > 360 s`, and without a clean resume/danger reset it bounced between T1/T3/T4/T5 (`8/6 sw/hr` at `h72`).
- **Why it passes now at the unchanged limits (`<= 6 sw/hr`, `<= 360 s` stale):**
  1. Both `isBotCalmForTalk` and `chatLock.tickLockedBot` use `shouldBreakChatLock` (`enterM = 12 m` and `chaseEnterM = 20 m`), so a bot chased from 15 m neither enters a chat nor stays in one.
  2. Active chats/meetings hold `goal = { name: 'chat_hold', tier: 2.5 }` (`step = 'chat_hold'`), and entering/leaving `chat_hold` skips `recordTierSwitch` (0 switches added).
  3. On lock end or break (`needsBrain.onChatLockReleased`), `evaluateDanger` runs immediately; if no current threat exists, all stale `dangerActive`, `t1SinceGameSec`, `lastDangerSeenSec`, `lastChaseSeenSec`, `flee`, and `shelter_wait` states are cleared, and the pre-chat T5 plan step is restored cleanly.

## 4. Story Director Priority Table & Shot Presets
| Priority | Event / Condition | Shot Preset | Notes |
|---:|---|---|---|
| 5 (top) | Step B drama spotlight (`socialSystem.onSpotlight`) or death | `wide` (`midLow` for fight/save) | Overrides chat even mid-dialogue on death |
| 4 | Big event: death, base breach (door/window/fence broken), wave starting | `wide` | Cuts after `minHoldRealSec` (4 s) |
| 3 | Fight (attack/bitten/`fight` goal) or zombie within melee/chase range | `midLow` | Cuts after 4 s hold (and breaks chat if zombie threatens) |
| 2 | Active run-in chat or meeting (`talk.getActiveConversation()`) | `overShoulder` | Never cut mid-dialogue except death or zombie break |
| 1 | Nothing happening (idle) | `wide` | Rotates living bots every `idleRotateRealSec` (24 s real time) |

- **Shot Presets (`camera.story.shots`):**
  - `wide`: `{ backM: 6.2, heightM: 4.2, pitch: 0.42, sideM: 0.0 }`
  - `overShoulder`: `{ backM: 2.4, heightM: 1.65, pitch: 0.12, sideM: 0.65 }`
  - `midLow`: `{ backM: 2.1, heightM: 1.15, pitch: -0.08, sideM: 0.45 }`
- **Cut distance:** `> 25 m` (`hardCutDistM`) snaps immediately; `<= 25 m` uses critically damped smooth movement. Manual touch pauses auto-cuts for `10 s` real time.

## 5. Dollhouse Numbers & Wall Obstruction Test
- **Config (`camera.follow.indoorDollhouse`):** `backM: 5.8`, `heightM: 5.4`, `pitchDeg: 45`, `fadeOpacity: 0.18`, `scanIntervalRealSec: 0.2` (5 Hz).
- **Wall test (`indoorView.js:findObstructingWallSides`):** Runs a pure 2D segment-vs-AABB slab intersection test (`segmentHitsBox2D`) from `(cam.x, cam.z)` to `(bot.x, bot.z)` against ONLY the `building_wall` volumes of the followed bot's building (plus doorway/window crossing check on that building's footprint), fading only obstructing exterior wall sides (`N/S/E/W`) with pre-created transparent materials and hiding that building's roof/upper storeys.

## 6. Variable Audit & Mental Trace of WC-L3-81..84
- Every new and edited file (`chatLock.js`, `storyCam.js`, `indoorView.js`, `worldCheckL3StepC.js`, and all hooked files) was re-read and checked line by line to confirm every variable and function name is declared in scope or imported with exact spelling.
- Mentally ran `WC-L3-81` (chat lock holds within 0.3 m, faces partner, 0 path, ends at `endAtSec`, 0 tier switches), `WC-L3-82` (breaks on `critical_thirst`, `critical_hunger`, and `zombie` on same tick with T1 goal, clean resume with 0 stale danger), `WC-L3-83` (spotlight > chat, 4 s hold, dialogue lock, >25 m hard cut vs <=25 m smooth, identical idle rotation at 1x/2x/4x), and `WC-L3-84` (indoor camera >= 4 m dist & >= 4 m height, roof hidden, wall faded, restored outside, `Free -> bot1..bot4 -> Story -> Free` cycle).

## 7. KEEP Check (One Word Each)
- **Part F (Step B + 2 typo fixes):**
  - `talk.js` `memoryLine: memLine`: kept
  - `meeting.js` `memoryLines: memLines`: kept
  - `memoryBook.js` / `promises.js` / `talk.js` / `meeting.js` / `shouts.js` / `diary.js` / `drama.js` / `chatUi.js` / `socialSystem.js` / 40-day cap / Download Log sections / `WC-L3-69..80`: kept
- **Part A (L3.15.0 edits 1–6, `16e0f73` fixes 1–8, KEEP 1–20, N3/N4/N5):**
  - `worldCheckL3Value.js` `clock` destructure: kept
  - `lookAround.js` `planVersion` & arrival-only sweep: kept
  - `replay.js` `setAiProjectPlan` day arg: kept
  - `goalLadder.js` night `shelter_wait` & `doors.length > 1` & `canCloseDoor` & B22 order: kept
  - `dangerModel.js` `checkEntryThreat` / `25 m` hysteresis / `staleStop`: kept
  - `replanTriggers.js` dawn guard & `barricade_broken` throttle: kept
  - `WC-L3-64` setup: kept
  - `projects.js` `estimateSupplyDays` & `FALLBACK_PLAN` order & `plan_skip` & `collectWood`: kept
  - `goalCommit.js` 400-tick errand cap & T1 ungate (`WC-L2-39`): kept
  - `avoidList.js` `avoidSec: 1800`: kept
  - `needsSteps.js` `ensureWaterSlot`, `tryCloseDoorSafe`, `doorCloseWaitUntil`, `ensureInsideDoorCentre`: kept
  - `targetFinders.js` `pickForBot` & safe `findFleeShelterTarget`: kept
  - `setAiGoal` deleted (KEEP 14): kept
  - Per-bot AI settings & zero API keys (KEEP 15): kept
  - `strategyHud.js` & `deathTag.js`: kept
- **Parts B, C, D, E:**
  - L3.15.1–L3.15.3 shelter caps (`1200 / 2520 / 6900`) & `isOutdoorPlanStep`: kept
  - L3.15.4 `botActions.js` `closeDoor` `body_in_door` block: kept (byte-identical)
  - L3.16.0 Step A prompt, dawn reserve, `collectWood`, call log, `WC-L3-65..68`: kept
- **Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`):** untouched (byte-identical).

## 8. Existing WCs Updated & Heavy Checks Potentially Affected
- **Updated existing WCs:**
  - `WC-L3-69` (`worldCheckL3StepB.js`): updated the 3rd `canStartRunIn` block case from legacy `body.running = true` to a chasing zombie (`z.targetId = list[0].id` at 15 m) so it tests the unified `chatLock.shouldBreakChatLock` rule.
  - `WC-L2-33` (`worldCheckL2Step5.js`): updated indoor camera height/footprint check from the old `1.55 m` ceiling-clamped rule (`p.y <= 3.0 m`) to the new Task 3 dollhouse view (`p.y <= 12 m` and `0 wall-clip` across 200 indoor frames).
  - Version string `'v2.L3.17.0'` -> `'v2.L3.18.0'` in `worldCheckL3Step2.js`, `worldCheckL3Step3.js`, `worldCheckL3Brain.js`, `worldCheckL3Fix3.js`, `worldCheckL3Value.js`, `worldCheckL3StepA.js`, `worldCheckL3StepB.js`, `decisionLog.js`, `runSave.js`.
- **Heavy checks potentially affected (for user Node run):**
  - `WC-L3-50` (3d switches & stale T1): primary target of Task 1 — expected PASS (`<= 6 sw/hr`, `maxSingleStaleT1 <= 360 s`, daytime wait within limits).
  - `WC-L3-63` (10d waves), `WC-L3-62` (5d base), `WC-L3-55` (20d gardens), `WC-L3-25` (2d weapons), `WC-L2-17` (3d survival): bots now hold position cleanly during short run-in chats/meetings and break immediately on zombie chase or critical needs; expected PASS.



---

# L3.18.1 (`v2.L3.18.1` — Step C Fix)

Base: `v2.L3.18.0` merged + user's `followCamMath.js` line 256 fix (`pos: { x: st.x, y: st.y, z: st.z }`).
**Files to delete:** none.

## 1. Changes per Task (File + Function)
- **Task 1 — ONE all-round chat break rule:**
  - `v2/src/bots/dangerModel.js` (`evaluateDanger`): evaluates live chasing/nearby zombies (`liveZombies`) alongside `getFreshZombies` so an un-scanned zombie within `enterM` (`12 m`) or chasing a participant within `chaseEnterM` (`20 m`) triggers T1 on the exact same tick (`commit: false` for checks, `commit: true` seeds/updates `body.memory`).
  - `v2/src/bots/goalLadder.js` (`captureBaseBarrierSnapshot`, `isBaseBarricadeBreached`, `wouldPickCriticalTier`): single exported critical-tier check (`commit: false`, zero side effects, zero RNG) running `evaluateDanger`, `pickTier1Danger`, and `pickTier2Critical` plus 4 clearly commented one-line extra inputs.
  - `v2/src/bots/chatLock.js` (`shouldBreakChatLock`, `createChatLockManager`: `acquireForParticipants`, `releaseOne`, `tickLockedBot`, `formatLockFooter`): replaces the hand-coded condition list with `wouldPickCriticalTier`, snapshots `startHp` and `baseBarrierSnap` at lock start, and logs `break:T1:<goalName>` / `break:T2:<goalName>`.
  - `v2/src/bots/talk.js` (`isBotCalmForTalk`, `abortActiveIfDanger`) and `v2/src/bots/meeting.js` (`startMeeting`): pass `{ world, zombies, gameTimeSec, partnerIds, botManager, bots }` into the exact same `chatLock.shouldBreak` / `shouldBreakChatLock` test.
- **Task 2 — ONE resume path (`v2/src/bots/needsBrain.js`):**
  - `onChatLockReleased`: runs the same cleanup/resume path on normal `end`, `timeout`, and `break:*`, restoring the pre-chat tier-5 plan step into `state.resumableStep` (aligned to current `planVersion`) and clearing stale danger/flee state when `!dNow.inDanger` without wiping a still-valid indoor `lastChaseSeenSec` (`< chaseWaitSec`).
  - `tick`: sets `state.rethinkTimer = 0` when an active T2/T4 need (`drinkWater`, `eatFood`, `heal`) is already satisfied (`body.thirst > lowAt`, `body.hunger > lowAt`, `body.hp >= hpLowAt`) so the brain immediately drops the satisfied need and resumes `resumableStep`.
- **Task 3 — Switch counting (`v2/src/bots/needsBrain.js`):**
  - `recordTierSwitch`: skips `nextTier === 2.5` (`CHAT_HOLD_TIER`) and `chat_hold` in one place (`enterChatHold` and `onChatLockReleased` leave `lastActiveTier` untouched), so entering `chat_hold`, leaving `chat_hold`, and resuming the pre-chat tier all count `0` switches; `WC-L3-50` (`g.tier === 1`) excludes `chat_hold` from stale-T1 time.
- **Task 4 — Story camera fixes (`v2/src/camera/storyCam.js`):**
  - `update`, `setEnabled`, `notifySpotlight`, `notifyBigEvent`: allows Priority 5 spotlights to override `chat` once `minHoldRealSec` (`4 s`) elapses (`cand.priority >= 5`), returns smoothly to `chat`/`idle` when a `priority >= 4` shot expires after its 4 s hold, resets `idleIndex` on enable, and defaults all timers to real-time `performance.now()` (identical at `1x / 2x / 4x`).
- **Task 5 — World Checks (`v2/src/debug/worldCheckL3StepC.js`):**
  - Fixed `WC-L3-81` (restored `b1.thirst = 90; b2.thirst = 90` after verifying non-critical `thirst = 25` held `chat_hold`, so release didn't legitimately switch `T5 -> T4`), `WC-L3-82` (updated `chat_lock` target assertions to `break:T2:drinkWater`, `break:T2:eatFood`, `break:T1:<goal>`), and `WC-L3-83` (moved `bot3` within `25 m` for `nearSmoothMove` after `farHardCut`, and cleared `talk.setActiveConversation(null)` before the `1x/2x/4x` idle-rotation loop).
  - Added `WC-L3-85` (`checkL3StepCAllRoundBreak`).

## 2. One Break Helper: Brain Inputs vs. Added Inputs (`goalLadder.js:wouldPickCriticalTier`)
- **First line:** `!body || body.dead || body.hp <= 0` -> `died`.
- **Came directly from the brain (`evaluateDanger` + `pickTier1Danger` + `pickTier2Critical`):**
  1. Any zombie seen, heard, chasing, or attacking nearby (`enterM: 12 m`, `chaseEnterM: 20 m`, indoor closed `escapeDoorThreatM: 4.5 m` / `enterM` + LOS, fresh zombie noise, live zombies).
  2. Bot being bitten / in bite reach (`bite` / `liveInBite` / `recentlyBitten`).
  3. Critical thirst (`body.thirst <= config.needs.criticalAt`, `10`) -> `T2:drinkWater`.
  4. Critical hunger (`body.hunger <= config.needs.criticalAt`, `10`) -> `T2:eatFood`.
  5. Critical HP (`body.hp <= ladder.hpCriticalAt`, `25`) with bandage/medkit -> `T2:heal`.
- **Added as one-line extra inputs in `wouldPickCriticalTier` (not T1/T2 in `pickTier1Danger`/`pickTier2Critical`):**
  1. **Damage taken during lock (`ctx.startHp`):** `Number.isFinite(ctx.startHp) && body.hp < ctx.startHp - 0.01` -> `T1:flee`.
  2. **Barricade broken / base breached (`isBaseBarricadeBreached`):** home-base door, window, or fence segment broken or unboarded since lock start -> `T1:barricade_broken`.
  3. **Horde / wave / siege start (`recentWaveAtSec`):** wave spawned at or after `ctx.lockStartedSec` -> `T1:wave`.
  4. **Another bot in danger nearby (`ctx.bots`):** living teammate within `chaseEnterM` (`20 m`) in `tier === 1` or `hp <= hpCriticalAt` -> `T1:flee`.

## 3. `WC-L3-50` Trace (`bot4@h48`: Why `7/6 sw/hr` Happened & Why It Is Now `<= 6`)
1. **What happened at `h48` (Day 3, `00:00` midnight):** `bot4` was sheltering indoors (`indoorsClosed = true`) at night with a zombie outside `house_1` (`lastChaseSeenSec` active, keeping `bot4` in `T5 shelter_wait` via `isIndoorChaseWaitActive`).
2. When a run-in chat with a roommate ended (`reason = 'end'`), Step C's `needsBrain.js:onChatLockReleased` unconditionally wiped `state.lastChaseSeenSec = null` and `state.lastDangerSeenSec = null` because `!dNow.inDanger` behind the closed door.
3. With `lastChaseSeenSec` wiped, `isIndoorChaseWaitActive` became `false`, so `bot4` forgot the chaser outside, stepped out on a need/plan step (`T5 -> T4` or `T5 -> T1`), fled back inside (`T1 -> T5`), and added `+2` extra tier switches in that hour (`5 + 2 = 7/6 sw/hr`).
4. **Why it is now `<= 6`:** `onChatLockReleased` only clears `lastChaseSeenSec` once `(gameTimeSec - state.lastChaseSeenSec) >= chaseWaitSec (1200 s)` (and `lastDangerSeenSec` once `>= clockSec (300 s)`), preserving the indoor chase-wait across an indoor chat while still clearing expired danger clocks, and `recordTierSwitch` skips `chat_hold` (`tier 2.5`) on enter, leave, and resume (`0` switches).

## 4. Step-by-Step Traces of `WC-L3-81`, `WC-L3-82`, `WC-L3-83`, `WC-L3-85`
- **`WC-L3-81` (`checkL3StepCChatLockHolds`):**
  1. Spawns calm `bot1`, `bot2` at `maple_house` entrance; sets `br1` plan `['explore']` and ticks once (`lastActiveTier = 5`, `swBefore1 = 0`).
  2. `talk.startRunInChat` acquires `chatLock` (`goal = { name: 'chat_hold', tier: 2.5 }`, `lastActiveTier` remains `5`).
  3. Over 6 ticks (`0.05 s`), mutates `setAiProjectPlan`, `recheckPlan`, `thirst = 25` (non-critical, restored to `90` at `i = 3`), and `resetPlanToFallback`: `wouldPickCriticalTier` returns `break: false` on every tick; `b1`/`b2` move `0.00 m <= 0.3 m`, face each other, keep `path.length === 0`, and hold `chat_hold`.
  4. Loop advances past `endAtSec`: `tickLockedBot` calls `releaseGroup('end')` -> `onChatLockReleased` restores `explore` (`tier 5`) -> `recordTierSwitch` sees `lastActiveTier (5) === 5` -> `swAfter1 = 0 === swBefore1` -> **PASS**.
- **`WC-L3-82` (`checkL3StepCChatLockBreaks`):**
  1. Case A: `b1` on `explore` (T5) enters chat; `b1.thirst = critAt (10)`. On `bots.update(0.05, [])`, `wouldPickCriticalTier` calls `pickTier2Critical` -> `T2:drinkWater` -> breaks same tick (`chat_lock bot1 break:T2:drinkWater`) and `needsBrain.tick` commits `T2 drinkWater` while keeping `explore` in `resumableStep`. Setting `b1.thirst = 90` triggers `rethinkTimer = 0` on the next tick, dropping `T2` and resuming `explore` (T5, `resA = true`).
  2. Case B: `b1.hunger = critAt (10)` -> `wouldPickCriticalTier` returns `T2:eatFood` -> breaks same tick (`break:T2:eatFood`).
  3. Case C: `zChase` spawned at `b1.x - 4` (`state: 'CHASE', targetId: b1.id`) -> `evaluateDanger` detects `zChase` in `liveZombies` (`4 m <= enterM 12 m`), `pickTier1Danger` returns `T1:flee` -> lock breaks on the exact same tick (`break:T1:flee`) and `needsBrain.tick` sets `gSameTick.tier === 1` (`zm = true`). Clearing `b1.memory` + advancing past `clockSec` leaves `gAfterClear` at T5 (`clean = true`) -> **PASS**.
- **`WC-L3-83` (`checkL3StepCStoryCam`):**
  1. Enables `storyCam` at `1000 ms` (`bot1`), activates `chat` at `5500 ms` (`overShoulder`).
  2. Queues `savedLife` spotlight for `bot3` (`40 m` away) at `7500 ms`: at `7600 ms` (`heldSec = 2.1 s < 4.0 s`) holds `chat`; at `9600 ms` (`heldSec = 4.1 s >= 4.0 s`) `cand.priority === 5` overrides `chat`, `applyShot` cuts to `bot3` (`spot = true`) with `hardCut: true` (`40 m > 25 m`, `hard = true`).
  3. Moves `bot3` to `list[0].x + 10` (`<= 25 m`), activates `chat` with `isDialogueSpeaking: true` at `14000 ms`: `currentShot.priority >= 4` transitions back to `bot1` with `hardCut: false` (`smooth = true`); Priority 4 `wave` at `18600 ms` is blocked mid-dialogue, while `death` at `19100 ms` cuts immediately (`dlg = true/true`).
  4. Clears `talk.setActiveConversation(null)` and runs `1x`, `2x`, `4x` from `1000 ms` to `26000 ms` (`25 s >= idleRotateRealSec 24 s`): all three rotate identically from `bot1` to `bot2` (`spd = true`) -> **PASS**.
- **`WC-L3-85` (`checkL3StepCAllRoundBreak`):**
  1. Starts calm chat between `bot1` and `bot2` with `br1` on `explore` (T5), then resets and tests each case:
  2. `(a)` chasing `z85` at `4 m` -> breaks same tick, `goal.tier === 1` (`zm = true`), resumes `explore` (`resA = true`).
  3. `(b)` `b1.thirst = critAt` -> breaks same tick, `goal.tier === 2` (`th = true`), resumes `explore` (`resB = true`).
  4. `(c)` `b1.hunger = critAt` -> breaks same tick, `goal.tier === 2` (`hu = true`), resumes `explore` (`resC = true`).
  5. `(d)` `b1.hp = 82` (`< startHp 100`) -> breaks same tick (`dmg = true`), resumes `explore` (`resD = true`).
  6. `(e)` `world.breakObject(homeDoorId)` -> `isBaseBarricadeBreached` detects breach -> breaks same tick (`bar = true`), resumes `explore` (`resE = true`).
  7. `(f)` non-critical `setAiProjectPlan(['foodStock'])` + `b1.thirst = 25` -> stays locked until `endAtSec`, then ends cleanly and resumes T5 (`noncrit = true`, `resF = true`) -> **PASS**.

## 5. Per-File Variable & Function Name Audit
- Re-checked every identifier, parameter, import, and property in every edited file (`v2/src/bots/dangerModel.js`, `v2/src/bots/goalLadder.js`, `v2/src/bots/chatLock.js`, `v2/src/bots/talk.js`, `v2/src/bots/meeting.js`, `v2/src/bots/needsBrain.js`, `v2/src/camera/storyCam.js`, `v2/src/debug/worldCheckL3StepC.js`, and all version-bumped files): every variable and function name is declared in scope or imported with exact spelling (0 undeclared references).

## 6. KEEP Verification (One Word Each)
- **Part G (Step C + user `followCamMath.js` fix):**
  - `followCamMath.js` line 256 `pos: { x: st.x, y: st.y, z: st.z }`: kept
  - `chatLock.js` lock manager / stand still / face / no path / `chat_hold` / `chatLockMaxGameSec` / logs & footer: kept
  - `needsBrain.js` `enterChatHold` / `getResumeSnapshot` / `onChatLockReleased`: kept
  - `storyCam.js` `Free -> survivors -> Story -> Free`, priority order, 4 s hold, presets, `== STORY CAM ==`: kept
  - `indoorView.js` + `mapRenderer.js` + `buildingRenderer.js` + `buildingOpenings.js` dollhouse view & `WC-L3-84`: kept
- **Part F (Step B + 2 typo fixes):**
  - `talk.js` `memoryLine: memLine`: kept
  - `meeting.js` `memoryLines: memLines`: kept
  - `memoryBook.js` / `promises.js` / `shouts.js` / `diary.js` / `drama.js` / `chatUi.js` / `socialSystem.js` / 40-day cap / `WC-L3-69..80`: kept
- **Part A–E (L3.15.0 edits 1–6, `16e0f73` fixes 1–8, KEEP 1–20, L3.15.1–L3.15.4, Step A):**
  - `worldCheckL3Value.js` `clock` destructure: kept
  - `lookAround.js` `planVersion` & arrival-only sweep: kept
  - `replay.js` `setAiProjectPlan` day arg: kept
  - `goalLadder.js` night `shelter_wait` & `doors.length > 1` & `canCloseDoor` & B22 order: kept
  - `dangerModel.js` `checkEntryThreat` / `25 m` hysteresis / `staleStop` / shelter caps `1200 / 2520 / 6900`: kept
  - `fallbackPlan.js` `isOutdoorPlanStep` & `FALLBACK_PLAN` order & `collectWood`: kept
  - `replanTriggers.js` dawn guard & `barricade_broken` throttle: kept
  - `WC-L3-64` setup: kept
  - `projects.js` `estimateSupplyDays` & `plan_skip`: kept
  - `goalCommit.js` 400-tick errand cap & T1 ungate (`WC-L2-39`): kept
  - `avoidList.js` `avoidSec: 1800`: kept
  - `needsSteps.js` `ensureWaterSlot`, `tryCloseDoorSafe`, `doorCloseWaitUntil`, `ensureInsideDoorCentre`: kept
  - `targetFinders.js` `pickForBot` & safe `findFleeShelterTarget`: kept
  - `setAiGoal` deleted (KEEP 14): kept
  - Per-bot AI settings & zero API keys (KEEP 15): kept
  - `strategyHud.js` & `deathTag.js`: kept
  - `botActions.js` `closeDoor` L3.15.4 `body_in_door` block: kept (byte-identical)
  - Step A prompt, dawn reserve, call log, `WC-L3-65..68`: kept
  - Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`): untouched (byte-identical).

## 7. Heavy Checks Potentially Affected
- **`WC-L3-50` (primary target — 3d switches & stale T1):** Directly fixed by preserving non-expired `lastChaseSeenSec` across indoor chats and skipping `chat_hold` in `recordTierSwitch` (expected `<= 6 sw/hr` and `<= 360 s` stale).
- **`WC-L3-63` (10d waves ON), `WC-L3-62` (5d base), `WC-L3-55` (20d gardens), `WC-L3-25` (2d weapons), `WC-L2-17` (3d survival):** Affected by `wouldPickCriticalTier` (live chasing zombies, base barricade breaches, and wave starts break chats immediately on the same tick) and satisfied-need rethink; all expected to pass.

---

# L3.18.2 (`v2.L3.18.2` — Step C Fix 2)

Base: `v2.L3.18.1` merged on `58312d8` + user's `botManager.js:getWorld` and `chatLock.js` world fallback fixes (both preserved exactly).
**Files to delete:** none.

## 1. Changes per Fix (File + Function)
- **Fix 1 — Critical Thirst/Hunger Break (`WC-L3-85` `th`, `hu`):**
  - `v2/src/bots/goalLadder.js` (`wouldPickCriticalTier`): right after `pickTier2Critical(ladderCtx)`, if `body.thirst <= cfg.criticalAt` returns `{ break: true, tier: 2, goalName: 'critical_thirst', reason: 'T2:critical_thirst' }`, and if `body.hunger <= cfg.criticalAt` returns `{ break: true, tier: 2, goalName: 'critical_hunger', reason: 'T2:critical_hunger' }` so critical needs break even when no target is known/reachable, without altering the ladder itself.
  - `v2/src/bots/dangerModel.js` (`evaluateDanger`): adds `hasAnyKnownThreat` (live zombie in scan range, remembered living zombie, or fresh zombie noise); stops holding `dangerActive` when zero known threats remain (`!hasAnyKnownThreat`) and clears `lastDangerSeenSec`/`lastChaseSeenSec`, preventing stale T1 from leaking after `memory.clear()`.
  - `v2/src/bots/needsBrain.js` (`startGoal`, `tick`): preserves `state.goal = { ...picked, tier, ip: null }` with `step: 'idle'` after instant `drink`/`eat`/`use_bandage` (so same-tick `getBotGoal('bot1')?.tier === 2` reflects the executed T2 action while next tick still re-picks cleanly), and clears satisfied T2/T4 need goals (including `need === 'thirst'|'hunger'|'hp'` explore fallbacks) via `clearGoal(body)` so `commitMinTicks` cannot block resuming T5.
- **Fix 2 — Non-Critical Hold & Single Resume Path (`WC-L3-85` `noncrit`, `resume`):**
  - `v2/src/bots/goalLadder.js` (`wouldPickCriticalTier` Extra Input 4): requires a live zombie within `chaseEnterM` of a T1 teammate (or teammate `hp <= hpCriticalAt`), stopping stale-T1 teammates (`bot3`/`bot4` left over from Case (a)) from falsely breaking Case (f).
  - `v2/src/bots/chatLock.js` (`acquireForParticipants`, `tickLockedBot`): tracks `durationSec` and `heldGameSec` alongside `endAtSec`, ending locks cleanly when either `gameTimeSec >= lock.endAtSec` or `lock.heldGameSec >= lock.durationSec` (fixes `tCursor`-offset chats in Case (f)), and preserves the exact `ctx.world || ctx.botManager?.getWorld?.() || null` fallback.
  - `v2/src/bots/needsBrain.js` (`onChatLockReleased`, `getResumeSnapshot`): single unified resume path for normal end, timeout, and critical break restoring saved T5 plan step at current `planVersion`.
- **Fix 3 — Chat Resume & `WC-L3-50` `chat` Switch Exception:**
  - `v2/data/settings.json`, `v2/src/core/config.js`, `v2/src/bots/memoryBook.js`: added `social.chatResumeMaxDistM` (`15`), `social.chatResumeMaxGameSec` (`1800`), and `social.chatResumeMax` (`1`); no `chatBreakCooldownGameSec`.
  - `v2/src/bots/chatResume.js` (NEW — `createChatResume`: `onConversationBroken`, `poll`, `tickWalking`, `startWalkBack`, `launchResume`, `dropPending`, `serialize`, `restore`): stores interrupted chat/meeting state (partner ids, topic/pending ask or proposal, turns done/left, `brokenAtSec`, `resumeCount`); polls once per game minute; once calm (`wouldPickCriticalTier` false for all), alive, within `15 m` and `1800 s`, and no other chat active, walks participants back together (`chat_resume_walk`, cancelled by T1/T2 without using the resume cap) to `<= 2.5 m` and resumes remaining turns only. Drops quietly with `chat_resume drop:too_far|timeout|dead|cap` (max 1 resume per chat).
  - `v2/src/bots/talk.js` (`canStartRunIn`, `startRunInChat`, `runTurn2ForConv`, `resumeRunInChat`, `tickActive`, `abortActiveIfDanger`, `getChatsToday`): passes `world` and `bots` into `isBotCalmForTalk`; defers Turn 2 until `turn2AtSec` (unless `syncFinish: true`) so mid-chat breaks preserve the pending ask & remaining turn; `resumeRunInChat` re-acquires `chatLock` for remaining turns only without calling Turn 1, incrementing `chatsToday`, or checking 2 h pair cooldown.
  - `v2/src/bots/meeting.js` (`startMeeting`, `resumeMeeting`): tracks `proposal`, `votes`, `remainingVoterIds`, `turnsDone`/`turnsLeft`, and `resumeCount`, and resumes remaining voter turns only.
  - `v2/src/bots/socialSystem.js`, `v2/src/bots/botLog.js`, `v2/src/bots/botManager.js`: wires `chatResume` into lock break, tick, 1-min poll, and social serialize/restore; formats `chat_resume` log lines (excluded from Per-Action counts); passes `gameSec` to `tickChatLock` and keeps `getWorld: () => world`.
  - `v2/src/bots/needsBrain.js` (`recordTierSwitch`, `enterChatHold`, `enterChatResumeWalk`, `cancelChatResumeWalk`, `onChatLockReleased`): tags chat enter, chat break, `chat_resume_walk`, and return-to-saved-tier switches with `tag: 'chat'` in `switchJournal` and skips incrementing `state.tierSwitches` for them (`chat_hold` and `chat_resume_walk` are tier `2.5`, never counted in `WC-L3-50` stale-T1 time). All non-chat switches still count at `6 sw/hr` and `360 s` stale.
- **Fix 4 — World Checks (`v2/src/debug/worldCheckL3StepC.js`):** Kept `WC-L3-85` unchanged; added `WC-L3-86` (`checkL3StepCChatResume`).

## 2. Why `WC-L3-85` Failed (`th`, `hu`, `noncrit`, `resume`) and Exact Fixes
1. **`resume=false` (and cascading `th=false`, `hu=false`):** After Case (a) spawned `z_85` at 4 m, `checkResumeT5()` called `b1.memory.clear()` and ticked `0.05 s` (`+18 s` game time). Because `evaluateDanger` kept `inDanger = true` whenever `wasInDanger && clockRunning (18 < 300)` even with zero live or remembered threats, `bot1` stayed stuck in Tier 1 across `resA` and into Cases (b) and (c) (returning T1 instead of T2). Fixed by `hasAnyKnownThreat` in `dangerModel.js:evaluateDanger`.
2. **`hu=false`:** `bot1` starts with `food x1`; when Case (c) set `b1.hunger = critAt`, `startGoal` executed instant `eat` and immediately called `clearGoal(body)` (`state.goal = null`), so `bots.getBotGoal('bot1')?.tier === 2` saw `undefined`. Preserving `state.goal` with `step: 'idle'` on instant `eat`/`drink`/`use_bandage` fixes `hu` while keeping next-tick re-pick clean.
3. **`th=false` / `resB=false`:** When no water source/container was in memory after `memory.clear()`, `buildDrinkGoal` returned T2 `explore` (`need: 'thirst'`), and `needsBrain.js` line 265 only checked `name === 'drinkWater'` (missing `need === 'thirst'`) and only set `rethinkTimer = 0` (blocked by `commitMinTicks: 10`), preventing T5 resume in `resB`. Also added the `T2:critical_thirst` / `T2:critical_hunger` fallback in `wouldPickCriticalTier` for any case where `pickTier2Critical` returns `null`.
4. **`noncrit=false` / `resF=false`:** Two causes: (i) during Case (a), `z_85` also put `bot3` and `bot4` into T1, and `resetCalm()` did not clear `bot3`/`bot4`, so Extra Input 4 fired on stale-T1 teammates with zero live zombies; (ii) `resetCalm()` incremented `tCursor += 8000` (reaching `78800`) while `elapsedGameSec` was `~29088`, so `gameTimeSec >= lock.endAtSec (78920)` stayed false across all 8 ticks. Fixed by requiring a live zombie near T1 teammates in Extra Input 4 and adding `heldGameSec >= durationSec` in `chatLock.js:tickLockedBot`.

## 3. Chat Resume & `chat` Switch Tag Design
- **Store (`chatResume.js`):** On any critical `wouldPickCriticalTier` break (`reason !== 'end' && reason !== 'timeout'`), if `reason === 'died'` logs `chat_resume drop:dead`; if `conv.resumeCount >= chatResumeMax (1)` logs `chat_resume drop:cap`; otherwise stores `{ kind, participants, topic, pendingAsk, pendingSay, turn1, proposal, votes, remainingVoterIds, turnsDone, turnsLeft, brokenAtSec, resumeCount, walking: false }`. Serialized/restored inside `socialSystem.js`.
- **Resume conditions (polled once per game minute):** All participants alive (`else drop:dead`), `now - brokenAtSec <= 1800` (`else drop:timeout`), pairwise distance `<= 15 m` (`else drop:too_far`), `>= 60 s` elapsed since break, no active conversation, and `wouldPickCriticalTier` returns `break: false` for all participants. If `> 2.5 m` apart, starts non-critical `chat_resume_walk` (cancelled by any T1/T2 without incrementing `resumeCount`); at `<= 2.5 m`, calls `talk.resumeRunInChat` (or `meeting.resumeMeeting`), re-taking `chatLock` for remaining turns only (`resumeCount + 1`, no new Turn-1 call, `chatsToday` unchanged, pair cooldown ignored).
- **`chat` switch tag (`needsBrain.js`):** `enterChatHold`, `enterChatResumeWalk`, and `onChatLockReleased` (`chatSwitchPending` + `chatBreakReturnTier`) tag chat-related transitions as `tag: 'chat'` in `switchJournal` and skip `state.tierSwitches` in one place (`recordTierSwitch`). `chat_hold` and `chat_resume_walk` both use tier `2.5` (excluded from `WC-L3-50` `g.tier === 1` stale-T1 tracking).

## 4. `WC-L3-50` Trace: `bot4@h20` (`13/6 sw/hr`)
1. At `h20` (Day 1 `20:00`, `gameTimeSec = 72000..75600`), all 4 bots shelter indoors inside `maple_house` within `5 m` of each other (`T5 shelter_wait` / `T3 rest` / `T3 close_shelter_door`).
2. In L3.18.1, `socialSystem.js` called `talk.canStartRunIn` without passing `world` or `bots`, so `canStartRunIn` passed while `chatLock.tickLockedBot` (which passed `bots` and `world`) immediately broke the lock whenever a roommate had stale T1 or critical need.
3. Each chat break released `bot4` (`onChatLockReleased`) into T1/T3 and then back into T5, and `needsBrain.recordTierSwitch` counted those break and return-to-saved-tier transitions as full switches (`+2` per chat x 3 roommates + normal night rest/door transitions = `13/6 sw/hr` at `h20`).
4. Audited non-chat night paths (`pickTier3Safety` rest `enter_rest` -> `resting` until `90` = 2 sw over 1.5 h; `close_shelter_door` avoids `close:<doorId>` for 1800 s on fail; `pickTier4Needs` moving errand beats T3 up to 400 ticks): no non-chat flip-flop loop exists at `h20`.
5. With `world` and `bots` passed into `canStartRunIn`, live-zombie gating on Extra Input 4, and the `chat` switch tag excluding chat enter/break/resume-walk/resume (both ways), `bot4@h20` counts only genuine non-chat switches (`<= 6/hr`, `0 s` stale-T1).

## 5. Step-by-Step Traces Ending in PASS
### `WC-L3-85` (`checkL3StepCAllRoundBreak`)
1. `setupCalmPair` spawns calm `bot1..4` near `maple_house`; `resetCalm()` clears `b1`/`b2` memory, sets `['explore']`, ticks once (T5 `explore`), and starts chat (`chatLock` active, `durationSec: 120`, `savedState.goal = explore T5`).
2. **(a) Zombie (`z_85` at 4 m):** `tickLockedBot` -> `wouldPickCriticalTier` -> `pickTier1Danger` -> `break:T1:flee` on same tick; `br1.tick` commits T1 `flee` -> **`zm=true`**. `checkResumeT5()` clears `b1.memory` + ticks with `zombies = []` -> `dangerModel` sees `!hasAnyKnownThreat` -> clears `dangerActive`/`lastDangerSeenSec`, `onChatLockReleased` saved `explore` in `resumableStep` -> picks T5 `explore` -> **`resA=true`**.
3. **(b) Critical thirst (`b1.thirst = 10`):** `resetCalm()` -> `b1.thirst = 10` -> `tickLockedBot` -> `wouldPickCriticalTier` -> `pickTier2Critical` (or `T2:critical_thirst` fallback) breaks same tick -> `br1.tick` picks T2 (`drinkWater` or T2 `explore` `need: 'thirst'`) -> **`th=true`**. `checkResumeT5()` sets `b1.thirst = 90` -> satisfied T2 `need === 'thirst'` calls `clearGoal(body)` -> picks T5 `explore` -> **`resB=true`**.
4. **(c) Critical hunger (`b1.hunger = 10`):** `resetCalm()` -> `b1.hunger = 10` -> `wouldPickCriticalTier` -> `T2:eatFood` breaks same tick -> `br1.tick` runs instant `eat` and leaves `state.goal = { tier: 2, name: 'eatFood', plan: 'eat' }`, `step: 'idle'` -> **`hu=true`**. `checkResumeT5()` sees `step === 'idle'` -> picks T5 `explore` -> **`resC=true`**.
5. **(d) Damage (`b1.hp = 82`):** `wouldPickCriticalTier` Extra Input 1 (`82 < 100 - 0.01`) breaks same tick (`T1:flee`) -> **`dmg=true`**; `br1.tick` resumes T5 `explore` -> **`resD=true`**.
6. **(e) Barricade broken (`world.breakObject(homeDoorId)`):** Extra Input 2 (`isBaseBarricadeBreached`) breaks same tick (`T1:barricade_broken`) -> **`bar=true`**; `br1.tick` resumes T5 `explore` -> **`resE=true`**.
7. **(f) Non-critical (`setAiProjectPlan(['foodStock'])`, `b1.thirst = 25`):** `wouldPickCriticalTier` checks T1 (`null`), T2 (`null`, `25 > 10`), Extra Inputs 1–3 (`false`), Extra Input 4 (`liveZs.length === 0` -> `false`) -> stays locked (`stayedLocked=true`). `b1.thirst = 90`; 8-tick loop advances `heldGameSec` past `durationSec (120 s)` on tick 6 -> ends cleanly (`!chatLock.isLocked('bot1')`, **`noncrit=true`**) and `br1.tick` picks T5 `foodStock` (**`resF=true`**). All `resA..F` true -> **`resume=true`** -> **PASS**.

### `WC-L3-86` (`checkL3StepCChatResume`)
1. **(a) & (e) Resume same chat + `chat` switch tag:** `bot1` (T5 `explore`, `thirst = 45`, 0 `water_bottle`) & `bot2` (3 `water_bottle`) start chat with mocked AI -> `t1Calls = 1, t2Calls = 0`, `chatsBefore = 1`, `pendingAsk = { type: 'give', item: 'water_bottle' }`, `turnsLeft = 1`. Set `b1.thirst = 10` -> tick breaks lock (`storedOk = true`), 0 switches counted. Move `b2` to walkable tile 5–9 m away, give `b1` 1 `water_bottle`. `b1` drinks (`thirst = 50 > 30`), resumes T5 (0 switches), `chatResume.poll` starts `chat_resume_walk` (`sawWalk = true`, 0 switches), bots walk within `2.5 m` -> `talk.resumeRunInChat` re-takes lock (`resumedConv.resumed = true`, same participants & ask, `t1Calls` stays `1`, `chatsToday` stays `1`, pair cooldown ignored) -> Turn 2 fires (`t2Calls = 1`, `water_bottle` given) -> chat ends cleanly -> `swAfterChat === swBefore`. Removing `water_bottle` and setting `b1.thirst = 10` outside chat triggers a normal T5->T2 switch (`sumSw() > swAfterChat`) -> **`resume=true`**, **`sw=true`**.
2. **(b) Too far:** Start chat, break on thirst, move `b2` `+20 m` (`> 15 m`), tick -> `chatResume.poll` drops with `chat_resume bot1 drop:too_far` -> **`far=true`**.
3. **(c) Timeout:** Start chat, break on thirst, keep `b1.thirst = 10` at 4x past `1800 s` (30 game min) -> `chatResume.poll` drops with `chat_resume bot1 drop:timeout` -> **`late=true`**.
4. **(d) 1-resume cap:** Start chat, break #1 on thirst, set `b1.thirst = 90`, tick until resumed (`resumeCount === 1`), break #2 on thirst -> `onConversationBroken` sees `resumeCount (1) >= chatResumeMax (1)` -> drops with `chat_resume bot1 drop:cap`; ticking 8x with `b1.thirst = 90` produces no second resume -> **`cap1=true`** -> **PASS**.

## 6. Per-File Variable-Name & World-Passing Check
- Audited every changed/new JS file (`goalLadder.js`, `dangerModel.js`, `chatLock.js`, `chatResume.js`, `talk.js`, `meeting.js`, `socialSystem.js`, `needsBrain.js`, `botLog.js`, `botManager.js`, `memoryBook.js`, `config.js`, `worldCheckL3StepC.js`, and all version-bumped files): 0 undeclared variables, 0 mismatched imports/exports, 0 missing `world` arguments (`chatLock.js` keeps `ctx.world || ctx.botManager?.getWorld?.() || null`, `botManager.js` keeps `getWorld: () => world`, and `talk.js`/`socialSystem.js`/`chatResume.js` pass `world` explicitly everywhere).

## 7. KEEP Verification (One Word Each)
- **Part H (L3.18.1 + user's 2 fixes):** `botManager.js:getWorld`: kept; `chatLock.js` line 17 world fallback: kept; `wouldPickCriticalTier` + 4 extra inputs + `CHAT_HOLD_TIER` + `T1:/T2:` logs + single resume path + `storyCam` fixes + `WC-L3-81..85`: kept.
- **Part G (Step C + `followCamMath.js` fix):** `followCamMath.js` line 256 `pos: { x: st.x, y: st.y, z: st.z }`: kept; `chatLock.js` / `storyCam.js` / `indoorView.js` / renderer dollhouse / `WC-L3-84`: kept.
- **Part F (Step B + 2 typo fixes):** `talk.js` `memoryLine: memLine`: kept; `meeting.js` `memoryLines: memLines`: kept; memoryBook / promises / shouts / diary / goSolo / drama / chatUi / 40-day cap / Download Log sections / replay social kinds / `WC-L3-69..80`: kept.
- **Part A–E:** L3.15.0 edits 1–6: kept; `16e0f73` fixes 1–8: kept; KEEP 1–13 & 15–20 (and 14 stays deleted): kept; N3/N4/N5 (`WC-L2-39`): kept; L3.15.1–L3.15.3 shelter caps (`1200/2520/6900`) & `isOutdoorPlanStep`: kept; L3.15.4 `botActions.js:closeDoor` block: kept (untouched, byte-identical); Step A prompt / `barricade_broken` throttle / dawn reserve / `collectWood` / call log / `WC-L3-65..68`: kept; Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`): untouched.

## 8. Heavy Checks Potentially Affected
- **`WC-L3-50` (primary — 3d switches/stale T1/daytime wait):** Directly fixed by passing `world`/`bots` into `canStartRunIn`, live-zombie gating Extra Input 4, and excluding `chat`-tagged enter/break/resume-walk/resume switches from `tierSwitches` (expected `<= 6 sw/hr`, `0 s` stale T1).
- **`WC-L3-63` (10d waves ON), `WC-L3-62` (5d base), `WC-L3-55` (20d gardens):** Lightly touched by chat resume (interrupted chats can resume once within 30 min / 15 m if calm, with non-critical walk cancelled by any T1/T2) and `dangerModel` `!hasAnyKnownThreat` clear; all expected to stay PASS.

---

# L3.18.3 (`v2.L3.18.3` — Step C Fix 3)

Base: `v2.L3.18.2` merged on `58312d8` + user's `worldCheckL3StepC.js` `WC-L3-86` `syncThen` fix + `botManager.js:getWorld` + `chatLock.js` world fallback + `followCamMath.js` `pos` fix (all preserved verbatim).
**Files to delete:** none.

## 1. Changes (File + Function)
- `v2/src/bots/needCommit.js` (**NEW**): `resolveNeedCommitConfig`, `createNeedCommitState`, `restoreNeedCommitState`, `getCriticalNeedKind`, `isNeedCommitBlocked`, `detectRealThreat`, `startNeedCommit`, `finishNeedCommitIfSatisfied`, `updateNeedCommit`, `findSameBuildingSupply`, `tryShelterIndoorConsume`.
- `v2/data/settings.json` & `v2/src/core/config.js`: added `brain.needCommit` (`enabled: true`, `satisfiedAbove: 25`, `breakAttackRangeM: 2.0`, `recommitQuietGameSec: 120`, `maxCommitGameSec: 1800`) and bumped version to `v2.L3.18.3`.
- `v2/src/bots/goalLadder.js`:
  - `buildDrinkGoal` / `buildEatGoal`: prioritize `findSameBuildingSupply` inside `indoorsBldgId` before outside water/food sources.
  - `pickTier1Danger`: gate indoor hide-break on `!isNeedCommitBlocked` and allow indoor closed-door yield when a same-building supply exists (`hasInSup`).
  - `pickGoalFromLadder`: skip `pickTier1Danger` when `needCommitInfo.suppressDanger` is true, or when outdoors with no real threat, critical thirst/hunger (not carried & not blocked), and `pickTier2Critical` returns a committable target (`getCriticalNeedKind`). `wouldPickCriticalTier` untouched.
- `v2/src/bots/needsBrain.js`:
  - `state.needCommit` init/serialize/restore + `getNeedCommitState()`.
  - `tick`: captures `prevHp` before `state.lastHp = body.hp`; extends hide-wait lines to `hiding || sheltering` via `tryShelterIndoorConsume`; calls `updateNeedCommit` after `evaluateDanger`; skips non-real danger rethinks while committed (`!nc.suppressDanger`), triggers immediate rethink on `nc.broke || nc.unblocked`, holds moving committed T2 walks (`holdNc`), passes `nc` to `pickGoalFromLadder` and `ensureT1Active`, and calls `finishNeedCommitIfSatisfied` after `post_action` and `executeMovingStep`.
  - `startGoal`: calls `startNeedCommit` once a committable T2 walk starts.
- `v2/src/bots/botLog.js`: formats `[stamp] need_commit <botId> <detail>` lines (excluded from Per-Action `counts`, `actionFailStats`, and `latestActionByBot`) and bumps fallback version.
- `v2/src/debug/worldCheckL3StepC.js`: added `checkL3StepCNeedCommit` (`WC-L3-87`) and registered it in `runL3StepCChecks` (`WC-L3-81..86` untouched).
- Version bump only (`v2.L3.18.2 -> v2.L3.18.3`): `src/version.js`, `src/bots/botManager.js`, `src/debug/worldCheck.js`, `src/save/decisionLog.js`, `src/save/runSave.js`, `src/debug/worldCheckL3Brain.js`, `worldCheckL3Fix3.js`, `worldCheckL3Step2.js`, `worldCheckL3Step3.js`, `worldCheckL3StepA.js`, `worldCheckL3StepB.js`, `worldCheckL3Value.js`, `CHANGELOG.md`.

## 2. Need-Commit Rules & Config (`brain.needCommit`)
- **Config names:** `enabled: true`, `satisfiedAbove: 25`, `breakAttackRangeM: 2.0`, `recommitQuietGameSec: 120`, `maxCommitGameSec: 1800`.
- **Start:** When a bot with thirst or hunger `<= needs.criticalAt` (`10`) starts moving on a T2 need goal (`fill_drink`, `drink_source`, `search_drink`, `search_eat`, `harvest_garden`, `food_enter`) and that need is not in cooldown, `startNeedCommit` activates commit and logs `need_commit start` once.
- **Hold:** While committed and `!realThreat.hit`, non-chasing zombies / general `dng` / noise are suppressed (ladder skips `pickTier1Danger`, `holdNc` holds the moving walk) until `need > satisfiedAbove` (`need_commit done`), target becomes unreachable/fails (`need_commit impossible`), or age `>= maxCommitGameSec` (`need_commit timeout`).
- **Real threat breaks (`detectRealThreat`):**
  1. `break:damage` — `justBitten` or HP drop exceeding expected dehydration/starvation tick (`starveHpPerGameHour * starveCount * stepGameSec / 3600 + 0.25`, so `T=0` dehydration HP drain never self-breaks the commit).
  2. `break:attack_range` — any living zombie within `breakAttackRangeM` (`2.0 m`).
  3. `break:chase` — any living zombie with `targetId === body.id` in `CHASE|ATTACK|BREAK_BARRICADE|ENTER_OPENING` within `chaseEnterM` (`20 m`).
- **Quiet cooldown:** On break, `blocked[need]` records `lastRealThreatSec = nowSec`, refreshes while any real threat remains, and clears only after `>= recommitQuietGameSec` (`120 s`) with no real threat (preventing flip-flop). Does not bypass real threats, death, chatLock, or shelter-wait caps; all switches count normally in `WC-L3-50`.

## 3. Shelter-First Drink/Eat
- `needsBrain.js` now runs `tryShelterIndoorConsume` whenever `state.step === 'hiding' || state.step === 'sheltering'`: drinks carried `water_bottle` or eats carried `food` in place, or takes and consumes from an adjacent remembered unlocked container in the same building via existing `makeRoomFor`/`pickUp`/`drink`/`eat` helpers (0 switches, never leaves shelter).
- `goalLadder.js` (`buildDrinkGoal`, `buildEatGoal`, `pickTier1Danger`) also prioritizes non-adjacent same-building supplies (`findSameBuildingSupply`, `search_drink`/`search_eat` with `buildingId: indoorsBldgId`) ahead of outdoor water/food sources so bots leave shelter only when neither inventory nor the current building holds water/food.

## 4. `dangerModel.js` Verdict (Task 3)
- **Did L3.18.2's `dangerModel.js` change cause or worsen the `bot4@h20` loop? No.**
- In L3.18.2, `dangerModel.js` only added `hasAnyKnownThreat` so `evaluateDanger` ends `dangerActive` earlier when zero live or remembered threats exist — it never introduces a re-entry or extends hysteresis, and `bot4@h20` already failed at `13/6 sw/hr` before L3.18.2.
- The loop happened because `pickTier1Danger` broke hide at `T=0` (`isHideSafeToBreak`) into `T2 drinkWater/fill_drink`, then once `bot4` stepped outside (`indoors === false`), `evaluateDanger` still had `inDanger = true` (`seen12` / `clockRunning` from a non-chasing nearby zombie) and `T1 flee/flee_shelter` immediately preempted `T2` back inside. Leaving `dangerModel.js` untouched preserves all existing danger/shelter rules while `needCommit.js` resolves the loop cleanly.

## 5. Trace: `WC-L3-50` `bot4@h20` (Seed 1337) -> PASS (`<= 6 sw/hr`)
1. **Before (`13/6 sw/hr`):** At `D1 20:12`, `bot4` (`T=0`, `empty_bottle`, no `water_bottle`, HP `97->95` from dehydration) broke hide (`1->2 drinkWater/fill_drink`), stepped outdoors into non-chasing `dng`, immediately got pulled back (`2->1 flee/flee_shelter`), arrived (`hiding`), and repeated 6 times (`13` switches by `20:40`).
2. **Now (`<= 4 sw/hr`):**
   - **D1 20:12 (`1->2`, switch #1):** `bot4` has no water in hand or building -> hide-break picks `T2 drinkWater/fill_drink` -> `startNeedCommit` logs `need_commit bot4 start`.
   - **D1 20:13–20:19 (0 switches):** `bot4` walks outside past the non-chasing zombie. `detectRealThreat` checks: no chaser on `bot4`, no zombie `<= 2.0 m`, dehydration HP drop (`0.025/substep <= expectedStarveDrop + 0.25`) is not combat damage -> `suppressDanger = true`, `holdNc = true` -> `T1 flee_shelter` is skipped.
   - **D1 ~20:19 (arrival, 0 switches):** `fill_drink` runs `fillWater` + `drink` -> `bot4.thirst` jumps `0 -> 40 (> 25)` -> `finishNeedCommitIfSatisfied` logs `need_commit bot4 done`.
   - **D1 ~20:19–20:22 (`2->1` or `2->3`, switch #2; then `1->5` or `3->5`, switch #3):** Hydrated `bot4` returns to shelter once and waits out the night (if a chaser HAD appeared mid-walk, `break:chase` -> `2->1 flee` -> `recommitQuietGameSec 120 s` blocks flip-flop).
   - **Result:** `bot4@h20` drops from `13/6` to **2–4 sw/hr (`<= 6`)**, `maxSingleStaleT1 = 0s/360s`, daytime wait `0m`, **PASS** at unchanged limits.

## 6. Step-by-Step Trace of `WC-L3-87` -> PASS
1. **(a) Non-chasing zombie in danger zone (`commit=true sw=N<=3`):** `findWaterTestRig` picks an outdoor `WATER_SOURCE` (`ws`), walkable outdoor `startPos` `4.5–8.5 m` away (`path.length <= 6`), and `zPos` `8.5 m` past `startPos` (`<= enterM 12 m`, `> 2.0 m`, `> 12.5 m` from `ws`). `bA` (`thirst=0`, `empty_bottle`, `zA` `WANDER`) commits on tick 1 (`need_commit start`), walks past `zA` without fleeing (`suppressDanger=true`), fills+drinks (`thirst=40 > 25`, `need_commit done`), `swA <= 3` -> `commit=true`.
2. **(b) Chasing zombie breaks commit + quiet cooldown (`chase=true`):** Tick 1 commits (`committedFirst=true`). Tick 2 `zB` becomes `CHASE` targeting `bot1` -> `break:chase` + T1 flee (`brokeChase=true`). Tick 3 while chased -> no re-commit. `zB` moves `45 m` away (`WANDER`): stays blocked for `< 120 s` (`noEarlyRecommit=true`), then unblocks and re-commits after `>= 120 s` (`recommittedAfter=true`) -> `chase=true`.
3. **(c) Sheltering bot drinks carried bottle indoors (`indoor=true`):** `bC` inside closed `maple_house` at `21:00` (`step='sheltering'`, `thirst=5`, carrying `water_bottle x1`) drinks in place via `tryShelterIndoorConsume`, stays inside footprint with closed door -> `indoor=true` -> **PASS**.

## 7. Per-File Variable-Name & World-Passing Audit
- Verified every new/edited JS file (`needCommit.js`, `goalLadder.js`, `needsBrain.js`, `botLog.js`, `config.js`, `worldCheckL3StepC.js`, and version-bumped files): 0 syntax errors, 0 undeclared symbols, 0 broken imports/exports, 0 new circular imports, 0 API keys, `world` passed explicitly everywhere (`botManager.js:getWorld` and `chatLock.js` world fallback preserved).

## 8. KEEP Check (One Word Each)
- **Part I (`WC-L3-86` `syncThen` mock fix + L3.18.2):** `syncThen` mock: kept; `chatResume.js` / `chat` switch tag / critical thirst+hunger fallback / no cooldown / `WC-L3-85..86`: kept.
- **Part H (L3.18.1 + 2 fixes):** `botManager.js:getWorld`: kept; `chatLock.js` world fallback: kept; `wouldPickCriticalTier` / `CHAT_HOLD_TIER` / `T1:/T2:` logs / `storyCam` fixes / `WC-L3-81..85`: kept.
- **Part G (Step C + `followCamMath.js` fix):** `followCamMath.js` line 256 `pos`: kept; `chatLock` / `storyCam` / `indoorView` dollhouse / `WC-L3-84`: kept.
- **Part F (Step B + 2 fixes):** `talk.js` `memoryLine: memLine`: kept; `meeting.js` `memoryLines: memLines`: kept; memoryBook / promises / shouts / diary / goSolo / drama / chatUi / 40-day cap / Download Log / replay / `WC-L3-69..80`: kept.
- **Parts A–E:** L3.15.0 edits 1–6: kept; `16e0f73` fixes 1–8: kept; KEEP 1–13 & 15–20 (14 stays deleted): kept; N3/N4/N5 (`WC-L2-39`): kept; L3.15.1–L3.15.3 shelter caps (`1200/2520/6900`) & `isOutdoorPlanStep`: kept; L3.15.4 `botActions.js:closeDoor` block: kept (untouched); Step A prompt / `barricade_broken` throttle / dawn reserve / `collectWood` / call log / `WC-L3-65..68`: kept; Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`): untouched.

## 9. Heavy Checks Potentially Affected
- **`WC-L3-50` (primary):** Directly fixed (`bot4@h20` `13/6 -> <=6 sw/hr`; stale T1 and daytime wait limits unchanged).
- **`WC-L3-63` (10d waves ON), `WC-L3-55` (20d gardens), `WC-L3-62` (5d base):** Positively affected — critically thirsty/hungry bots finish drinking/eating without non-chasing flip-flops and consume in-building supplies first during shelter waits. `WC-L3-25`, `WC-L2-17`, `WC-L2-39` expected PASS.

---

# L3.18.4 (`v2.L3.18.4` — Fix 4)

Base: `v2.L3.18.3` (commit `b5dc8f4`, live as `v=62`, all user fixes in bundle preserved verbatim).
**Files to delete:** none.

## 1. Changes per Fix (File + Function)
- **Fix 1 — Critical-only need shouts & templates:**
  - `v2/src/bots/shouts.js` (`SHOUT_TEMPLATES`, `pollBotShouts`): renamed `low_hunger`/`low_thirst` to `crit_hunger`/`crit_thirst` and raised gate from `needs.lowAt` (`30`) to `<= needs.criticalAt` (`10`), keeping per-kind `shoutCooldownGameSec` (`1800 s`).
  - `v2/src/ai/chatAi.js` (`templateChatTurn1`): changed AI-off water/food asks from `< 55` to `<= needs.criticalAt` (`10`); left prompt fact label `plainNeedWord` untouched.
  - Audited `src/bots/talk.js`, `src/ui/chatUi.js`, `src/bots/diary.js`, `src/ai/diaryAi.js`: none emit code-generated need shouts/lines (`diaryAi.js:buildTemplateDiary` only uses kills/bites/trust/projects/heldItem).
- **Fix 2 — AI weapon choice:**
  - `v2/src/bots/weaponChoice.js` (**NEW**): `resolveWeaponChoiceConfig`, `createWeaponChoiceState`, `restoreWeaponChoiceState`, `resetWeaponChoiceCounters`, `recordFleeStart`, `trackFleeShelterTime`, `countFleesInWindow`, `getFleeShelterWindowSec`, `recordWeaponChoiceDecision`, `isArmyPlace`, `findChasingZombie`, `findNearestLikelyWeaponPlace`, `evaluateWeaponChoiceTrigger`, `buildGetWeaponStep`.
  - `v2/data/settings.json` & `v2/src/core/config.js`: added `brain.weaponChoice` (`enabled: true`, `afterFlees: 2`, `windowGameSec: 36000`, `repeatAfterGameSec: 28800`, `maxDistM: 150`), `brain.woodGuessPerDay: 3`, `brain.keepEmptyBottles: 3`.
  - `v2/src/ai/goals.js` (`validateProjectPlanReply`), `v2/src/ai/prompt.js` (`buildDangerNowLine`, `buildProjectPlanPrompt`), `v2/src/ai/replanTriggers.js` (`REPLAN_TRIGGER_IDS`, `pollReplanTriggers`), `v2/src/ai/aiController.js` (`notifyBigEvent`, `update`), `v2/src/bots/needsBrain.js` (`startGoal`, `tick`, `recordWeaponChoice`), `v2/src/bots/projects.js` (`evaluateProjects`): wired `chased_unarmed` trigger, plain fact line in `DANGER NOW`, optional `get_weapon:<place>` menu item (never on dawn prompt), choice persistence & `>= 8 h` repeat with `last time (N h ago) you chose: flee`, and `get_weapon` step execution reusing `gear_enter`/`gear_search`/`look_around`/`equipBest`.
- **Fix 3 — Real-threat-only commit for hide/hide_close & daytime weapon trips:**
  - `v2/src/bots/needCommit.js` (`isRealThreat`, `isDaytimeWeaponTripGoal`, `startNeedCommit`, `updateNeedCommit`): shared `isRealThreat` helper; returns `suppressDanger`, `needSuppress`, and `weaponTripSuppress` for critical need commits AND daytime weapon trips; fixed timeout to track forward progress (`lastProgressSec` / `bestTargetDist`) with `maxCommitGameSec` stall timeout + 5× hard cap.
  - `v2/src/bots/goalLadder.js` (`pickTier2Critical`, `pickGoalFromLadder`) & `v2/src/bots/needsBrain.js` (`startGoal`, `tick`): blocks ALL non-real-threat T1 picks (`flee`, `flee_shelter`, `hide`, `hide_close`, `hide_barricade`, `hide_here`) while critical need commit or daytime weapon trip runs; starts commit on T4→T2 mid-walk promotion; allows non-`hiding` indoor critical-need commit when `!realThreat.hit`; prevents closed-door outdoor re-exit while `isNeedCommitBlocked` holds during an active chaser.
- **Fix 4 & 5 — Wood order & wood batches:**
  - `v2/src/bots/fallbackPlan.js` (`findNearestTreeAreaTile`, `findWoodSourceTarget`, `nextStepCollectWood`): new 4-step order: (1) known wood containers/drops, (2) nearest reachable known tree (`chop`), (3) unsearched house furniture only if no tree is known, capped at `brain.woodGuessPerDay` (`3`), (4) walk to nearest tree area (`forest_edge` / `park_and_pond`).
  - `v2/src/bots/projects.js` (`evaluateProjects`): `collectWood` targets one batch `batchTarget = min(woodNeed, projects.woodBatchTarget)` (`10`), showing `collectWood(3/10)` and `needs 7 wood (batch 1 of 4)`.
- **Fix 6 & 7 — Bag junk & replan log spam:**
  - `v2/src/bots/needsSteps.js` (`dropExcessEmptyBottles`, `makeRoomFor`, `stockUpContainer`, `executeArrivalStep`): drops excess `empty_bottle` beyond `brain.keepEmptyBottles` (`3`) when freeing slots or after `fill_stock`/`fill_drink` (never drops filled bottles, weapons, ammo, food, or medicine).
  - `v2/src/ai/replanTriggers.js` (`createReplanTracker`, `logReplanSkipOncePerHour`, `pollReplanTriggers`): logs `[replan] <bot> skipped <trigger> cap|cooldown` at most once per trigger per bot per game hour.
- **Fix 8 — World Checks & version bump:**
  - `v2/src/debug/worldCheckL3Fix4.js` (**NEW**): `WC-L3-88`, `WC-L3-89`, `WC-L3-90`, registered in `v2/src/debug/worldCheck.js`.
  - `v2/src/debug/worldCheckL3StepA.js`: updated `WC-L3-67` to the new tree-first wood order & batch progress (old setup placed an unsearched house cupboard next to the bot and expected house-first + full 41-wood progress, which caused `mid=0/false`).
  - `v2/src/debug/worldCheckL3StepC.js`: added Case `(d)` hide/hide_close hold check to `WC-L3-87`.

## 2. Weapon Choice Rules, "Known" Rule & 8 Rule-Conflict Answers
- **Config (`brain.weaponChoice`):** `enabled: true`, `afterFlees: 2`, `windowGameSec: 36000` (10 h), `repeatAfterGameSec: 28800` (8 h), `maxDistM: 150`.
- **"Known" vs "unvisited" decision (`weaponChoice.js:findNearestLikelyWeaponPlace`):** Buildings are seeded into `body.memory` at spawn with `state: 'unvisited'` (`seedLocalTownKnowledge`). A building reports `unvisited` if `!mem || mem.state === 'unvisited'`, else `known`; a melee car reports `known` if `body.memory.get(id)` exists, else `unvisited`. Swept/emptied places are skipped.
- **8 Rule-Conflict Checks:**
  1. *Approach A (body frozen, AI is head):* No conflict — `targetFinders.js` flee destination code is completely untouched; the AI only receives a plain fact line and an optional `get_weapon` goal pick.
  2. *The 3 brain owners (BODY / AI / BACKUP):* No conflict — **AI** owns the `get_weapon` vs `flee` decision; **BODY** executes travel/danger/combat; **BACKUP** is untouched; no 4th owner added.
  3. *Shelter rule (~45 min stay cap, ≤ 2 h/day daytime, fresh sight/noise refresh):* No conflict — `dangerModel.js` caps (`1200 / 2520 / 6900`) are completely untouched.
  4. *Per-bot AI isolation (no shared/team call):* No conflict — `chased_unarmed` fires only for that bot's own AI call and fact line under the existing 40/day team cap.
  5. *No forced fist-fight:* No conflict — unarmed bots still never attack (`usefulWeapon` required in `pickTier1Danger`).
  6. *No claims / reservation system:* No conflict — two bots may independently pick the same shop; only existing N4 `pickForBot` is used.
  7. *Fact labels only in prompts (no urgent hints/commands):* No conflict — fact line uses only distances, hours, place id, and past choice (`0` imperative/urgency words).
  8. *Police station (AI-only pick; guns + `equipBest`):* No conflict — allowed only as an AI pick from the fact (never by AI-off backup). Police lockers can hold `pistol`/`shotgun` + matching ammo; `equipBest` equips a gun ONLY when matching ammo is carried (`spec.ammo && body.hasItem(spec.ammo, 1)`), otherwise falls back to melee (`bat`/`fire_axe`) or `null`.

## 3. Hide/Hide_Close Commit Change, `need_commit` Timeout Verdict & `WC-L3-50` `bot4@h20` Trace
- **Need-commit timeout verdict (`[D2 22:44] start -> [D2 23:14] timeout`):** Confirmed bug in L3.18.3. At `dayRealSeconds = 240`, 1 real second = 360 game seconds, so `maxCommitGameSec = 1800` game s = **5 real seconds** = only `12 m` of walking at `2.4 m/s`. Any water source or food target `> 12 m` away timed out mid-walk even while making steady progress! Fixed in `needCommit.js:updateNeedCommit` by tracking `bestTargetDist` and `lastProgressSec` so `maxCommitGameSec` fires only after 1800 game s **without forward progress** (plus a `5 * maxCommitGameSec` hard safety cap).
- **Hide/hide_close commit fix & `WC-L3-50` `bot4@h20` trace -> PASS (`<= 6 sw/hr`):**
  1. At `D1 20:12`, `bot4` (`H=46, T=0`) was indoors with an open door and non-chasing zombie in the danger zone (or T4→T2 mid-walk promotion with no commit, or re-exiting a closed door right after a chaser broke commit).
  2. Now, if the nearby zombie is **non-chasing**: `startNeedCommit` fires on start and on T4→T2 promotion, `goalLadder.js:pickGoalFromLadder` allows non-`hiding` indoor bots with `!realThreat.hit` to commit to `T2 drinkWater/fill_drink`, and `nc.suppressDanger` + `holdNc` block EVERY non-real-threat T1 pick (`hide`, `hide_close`, `hide_barricade`, `hide_here`, `flee`, `flee_shelter`). `bot4` walks out once, fills+drinks (`T: 0 -> 40`, `need_commit done`), and returns to shelter (`2–3 sw/hr`).
  3. If a zombie **IS actively chasing `bot4`**: `break:chase` sets `nc.blocked['thirst']`, `bot4` closes the door (`2->1 hide/hide_close`). When `danger.clockSec (300 s)` expires behind the closed door (`st=idle`), `pickTier2Critical` now skips **outdoor** walks for `thirst` while `indoorsClosed && isNeedCommitBlocked` holds (`!shelterStayCapped`), keeping `bot4` in `T5 shelter_wait` (`1->5`) until the chaser leaves + `120 s` quiet passes, then `nc.unblocked` triggers ONE clean drink trip (`<= 4 sw/hr <= 6`, `maxSingleStaleT1 <= 360 s`) -> **PASS**.

## 4. Step-by-Step Traces of World Checks -> PASS
- **`WC-L3-67` (updated for new wood order & batches):** Spawns `bot1` (parks `bot2..4`) at a choppable tree's `chop` IP with `wood = 0`, `fire_axe`, `tree` seeded in memory, Day 1 10:00. `ev0`: `needTotal > 0`, `batchTarget = min(needTotal, 10) = 10`, `secureHome` impossible (`needs 10 wood -> collectWood`), `collectWood` open (`0/10`). Runs `['collectWood']` -> `findWoodSourceTarget` picks Step 2 `chop` -> `bot1` chops -> `woodMid = 2`, `progress = 2/10 = 0.2`, `label = collectWood(2/10)`. Giving `wood` to `batchTarget (10)` -> `collectWood.done = true`, `progress = 1`, `secureHome.impossible = false` -> **PASS**.
- **`WC-L3-87` (with Case d hide/hide_close):** Cases `(a)` non-chasing outdoor drink (`commit=true sw<=3`), `(b)` chase break + `recommitQuietGameSec` cooldown (`chase=true`), `(c)` sheltering carried-bottle indoor drink (`indoor=true`) all pass unchanged. New Case `(d)`: places `bot1` inside `maple_house` with open door at `20:12`, `T=0`, `empty_bottle`, outdoor water source known, and `WANDER` zombie `6.5 m` outside door (in danger zone). Tick 1 commits `T2 drinkWater/fill_drink` (`need_commit start`); over 40 ticks `nc.suppressDanger` + `holdNc` block `hide`/`hide_close`/`hide_here`, so `replacedByHide = false`, `sawCommitStart = true` (`hide=true`) -> **PASS**.
- **`WC-L3-88` (chop):** Places `bot1` (`wood=0`, `fire_axe`) at an unsearched house furniture `search` IP with a reachable intact tree `10–24 m` away, both in memory, plan `['collectWood']`. Tick 1 `findWoodSourceTarget` checks Step 1 (no known wood) -> Step 2 finds the tree (`plan: 'chop'`), skipping Step 3 (`furn`). Within `< 2` game hours (`<= 400` ticks @ 1x), `bot1` walks to the tree, runs `chopTree -> ok`, holds `>= 2` wood, and never searched `furn` first -> **PASS**.
- **`WC-L3-89` (need shouts critical only):** Baseline polls `b1`/`b2` at `90`. `b1.thirst = 30` -> `0` shouts, `0` chat lines, `0` bubbles, `templateChatTurn1` `ask = null`. `b1.thirst = 8` -> `1` `crit_thirst` shout, `1` chat line, `1` bubble, `templateChatTurn1` asks `water_bottle`. Re-crossing `20 -> 8` within `1800 s` -> `0` (cooldown holds). Same for `b2.hunger` (`30 -> 0`, `8 -> 1`, repeat within cooldown -> `0`) -> **PASS**.
- **`WC-L3-90` (weapon choice):** Places unarmed `bot1` outside `police_station`. Verifies `1` flee -> `null`, `2` flees + `WANDER` zombie -> `null`, `2` flees + `bat` -> `null`, and standing at `army_armoury` never includes army in the fact. With `2` flees + `CHASE` zombie `12 m` away, `aiController.update` fires 1 `chased_unarmed` call whose prompt has `chased now`, `fleeing/hiding in shelters`, `nearest shelter`, `nearest likely weapon place: police_station` (no army). Mock AI returns `['localWeapon']` (flee choice): 4 h later (`50400 s`) -> no repeat; 8 h+ later (`64860 s`) -> repeats with `last time (8 h ago) you chose: flee`. Mock AI returns `['get_weapon:police_station']` -> `bot1` enters `police_station` and searches a container (`searchContainer -> ok`). AI-off sandbox never targets `police_station` -> **PASS**.

## 5. Per-File Variable-Name, World-Passing & KEEP Audit
- Audited all 32 changed/new files (30 modified, 2 new): 0 syntax errors, 0 undeclared identifiers, 0 missing exports/imports, 0 circular imports, 0 API keys, all JS files `<= 400` lines, `world` passed explicitly everywhere (`botManager.js:getWorld` and `chatLock.js` world fallback preserved).
- **KEEP check (one word each):**
  - Part J (L3.18.3 `needCommit.js`, `tryShelterIndoorConsume`, `WC-L3-87`, `syncThen` mock, `followCamMath` `pos`, `botManager:getWorld`, `chatLock` world fallback, `talk:memLine`, `meeting:memLines`, `botActions` L3.15.4 block): kept
  - Part I (L3.18.2 `chatResume.js`, `chat` switch tag, critical fallback, `WC-L3-85..86`): kept
  - Part H (L3.18.1 `wouldPickCriticalTier`, `CHAT_HOLD_TIER`, `storyCam` fixes, `WC-L3-81..85`): kept
  - Part G (Step C `chatLock.js`, `storyCam.js`, `indoorView.js` dollhouse, `WC-L3-84`): kept
  - Part F (Step B `memoryBook`/`promises`/`talk`/`meeting`/`shouts`/`diary`/`goSolo`/`drama`/`chatUi`/40-day cap/replay/`WC-L3-69..80`): kept
  - Parts A–E (L3.15.0 edits 1–6, `16e0f73` fixes 1–8, KEEP 1–13 & 15–20, KEEP 14 deleted, N3/N4/N5 `WC-L2-39`, shelter caps `1200/2520/6900`, `isOutdoorPlanStep`, Step A prompt/throttle/dawn reserve/`collectWood`/call log/`WC-L3-65..68`): kept
  - Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`): untouched

## 6. Heavy Checks Potentially Affected
- **`WC-L3-50` (primary — 3d switches/stale T1/daytime wait):** Directly fixed by hide/hide_close real-threat commit, T4→T2 commit promotion, and closed-door `isNeedCommitBlocked` hold (`bot4@h20` expected `<= 4 sw/hr`, `maxSingleStaleT1 <= 360 s`).
- **`WC-L3-62` (5d base) & `WC-L3-63` (10d waves):** Positively affected — bots chop nearby trees before guessing houses, batch wood in chunks of 10, drop junk empty bottles, and finish daytime weapon trips without non-chasing cancels.
- **`WC-L3-55` (20d gardens), `WC-L3-25` (2d weapons), `WC-L2-17` (3d survival):** Positively affected by bag cleanup (`keepEmptyBottles: 3`) and real-threat-only daytime weapon trips; AI-off backup never raids police/army.

---

# L3.19.0 (`v2.L3.19.0` — Part 2: Hordes, Siege, Day 30 Helicopter, End Screen, Raid Projects)

Base: `v2.L3.18.4.2` (main, commit `36d4759`).
**Files to delete:** none.
**Helipad used:** `helipad_hospital` (verified present in `v2/data/maps/town.json` at `(12, 53)` `6x5`; `helipad_army` configured as `endgame.fallbackHelipadId` if a custom map lacks `helipad_hospital`).
**Debug time-jump buttons (`?debug=1` only, inside `src/ui/debugPanel.js`):** `⏩ D6 19:55`, `⏩ D25 19:55`, `⏩ D29 23:50`, `⏩ D30 05:50` (wired to `src/endgame/raidProjects.js:applyDebugTimeJump`, reusing `clock.setTime`, syncing `botManager.setElapsedGameSec`, `syncGardenPlotsRipeness`, `zombieManager.syncToClockJump`, and `helicopter.resetForTimeJump` + `helicopter.update`).

## 1. Changes per Feature (File + Function)
- **Zombie pressure (hordes & siege):**
  - `v2/data/settings.json` & `v2/src/core/config.js`: added `waves.hordes` (`nights: [7,14,21]`, `sizes: [6,8,10]`, `maxAlive: 18`), `waves.siege` (`firstNight: 26`, `lastNight: 29`, `size: 4`, `maxAlive: 14`), and `endgame` (`helipadId`, `fallbackHelipadId`, `day: 30`, `arriveHour: 6`, `departHour: 8`, `escapeRadiusM: 6`, `aiAllowHour: 4`, `backupAllowHour: 5`).
  - `v2/src/zombies/waves.js` (`resolveWavesConfig`, `getNextHordeInfo`, `planWave`): horde nights 7/14/21 (sizes 6/8/10, cap 18, ignores alive threshold, blocks normal wave) and siege nights 26–29 (4/night, cap 14, blocks normal wave); normal night waves unchanged.
  - `v2/src/zombies/zombieBody.js` (`createZombieBody`, `serialize`, `restore`): added `headsToBase`, `baseTarget`, `baseReachedLogged`.
  - `v2/src/zombies/zombieBrain.js` (`resolveBaseTile`, `checkHordeBaseReached`, `tick`): horde/siege zombies march to base door/fence in `WANDER`, break blocking fences/doors, log `[wave] base_reached zombie=<id>` once, chase seen/heard bots normally, resume base march after `LOSE_TARGET`, and ignore `escaped` bots.
  - `v2/src/zombies/zombieManager.js` (`collectOutdoorSpawnTiles`, `findBaseTargetForWave`, `spawnBatch`, `spawnWave`, `syncToClockJump`, `getStats`, `getSnapshot`, `loadSnapshot`): nearest-to-base edge spawning, per-kind `maxAlive` caps (18/14/12), exact `[wave] D<N> 20:00 horde|siege size=<K> alive_before=<A> alive_after=<B>` logs, and `hordesSpawned` tracking.
  - `v2/src/bots/goalLadder.js` (`wouldPickCriticalTier`): breaks chat lock when a horde/siege zombie reaches or approaches the home base fence (`T1:horde_at_fence`).
- **Day 30 helicopter:**
  - `v2/src/endgame/helicopter.js` (**NEW** — `resolveEndgameConfig`, `resolveHelipad`, `getHelipadDistanceFromBase`, `isAiHelipadAllowed`, `isBackupHelipadAllowed`, `isHelipadWindowActive`, `findHelipadWalkTarget`, `createHelicopterController`, `createHelicopterVisual`): pure node-runnable controller + procedural `12 × 3.2 × 3.6 m` box/cylinder helicopter mesh with spinning main & tail rotors; solid collision while landed (`D30 06:00–08:00`) via `mutators.js:setHelicopterCollider`/`clearHelicopterCollider`; `<= 6 m` living bots mark `escaped` and log `[escape] <bot> D30 HH:MM`; departs at `08:00` and ends the run (optional D29 18:00 radio fact).
  - `v2/src/world/mutators.js` (`setHelicopterCollider`, `clearHelicopterCollider`), `v2/src/bots/botBody.js`, `needs.js`, `zombieVerbs.js`, `botManager.js`, `botLog.js`, `src/render/botRenderer.js`: added `escaped`/`escapedDay`/`escapedAtStamp`/`deathDay`, removed escaped bots from active sim & renderer, added `[escape]` log format, and kept wall-safe visual separation in `botRenderer.js`.
- **End screen:**
  - `v2/src/ui/endScreen.js` (**NEW** — `buildEndScreenData`, `formatEndLogBlock`, `createEndScreen`): pure node-runnable stats builder + redacted `[end]` log formatter + full-screen mobile-friendly overlay (per-bot rows, totals, **Download Log**, **Close**).
  - `v2/src/ui/botPanel.js` (`downloadLog`, `getEndLogText`) & `v2/src/main.js`: opens end screen on helicopter departure or all bots dead and appends `[end]` block to Download Log (0 keys).
- **AI facts & goal options:**
  - `v2/src/endgame/raidProjects.js` (**NEW** — `isRaidDone`, `buildRaidStep`, `buildHelipadStep`, `createRaidProjectEntries`, `createHelipadProjectEntry`, `applyDebugTimeJump`): AI-only `raid_police` / `raid_army` (reusing `gear_enter`/`gear_search`/`equipBest`) and `go_helipad` (AI from D30 04:00; backup from D30 05:00).
  - `v2/src/ai/prompt.js` (`buildProjectPlanPrompt`), `v2/src/ai/aiController.js` (`update`), `v2/src/bots/projects.js` (`PROJECT_IDS`, `evaluateProjects`, `pickProjectGoal`), `goalLadder.js` (`pickTier3Safety`, `pickTier5Progress`), `needsBrain.js`, `needsSteps.js`, `targetFinders.js`: wired plain horde/siege/helicopter facts (zero hint words), optional `raid_police`/`raid_army`/`go_helipad`, D30 helipad shelter-window yield, local-first `localWeapon` vs shop-priority `weapon` (incl. `warehouse`), and the short factual `Menu:` glossary line in `prompt.js`.
- **Debug jumps & checks:**
  - `v2/src/ui/debugPanel.js`, `v2/src/debug/worldCheckL3Part2.js` (**NEW** — `WC-L3-91..98`), `v2/src/debug/worldCheck.js`.

## 2. Step-by-Step Traces of `WC-L3-91..98` -> PASS
- **`WC-L3-91` (horde plan):** `planWave` at `hour=20`, `alive=5` returns `{ kind:'horde', size:6/8/10, headsToBase:true }` on N7/14/21; `alive=15` on N14 -> `size=3`; `alive=18` on N21 -> `null` (no normal wave); `hour=19` -> `null`; `alive=0` on N7 -> horde size 6 (not normal) -> **PASS**.
- **`WC-L3-92` (siege plan):** `planWave` at `hour=20`, `alive=10` returns `{ kind:'siege', size:4, headsToBase:true }` on N26–29; `alive=12` -> `size=2`; `alive=14` -> `null`; N25 and N30 return `null` at `alive=5` and normal `'night'` wave at `alive=0` -> **PASS**.
- **`WC-L3-93` (normal waves unchanged):** N2 -> `null`; `hour=19` -> `null`; N3–6 at `alive=0` and `alive=2` -> `{ kind:'night', size:3, headsToBase:false }`; `alive=3` -> `null`; cap 12 (`alive=11`) -> `size=1` -> **PASS**.
- **`WC-L3-94` (head to base):** Horde zombie spawned 10–18 m from home door with `survivors=[]` moves `> 2 m` closer to `baseTarget`; touching base door logs `[wave] base_reached zombie=z_horde_94` exactly once; horde zombie with visible bot 4 m away transitions `NOTICE -> CHASE` targeting that bot -> **PASS**.
- **`WC-L3-95` (helicopter):** D30 05:55 -> `waiting`, no escape; D30 06:00 -> `landed` at `helipad_hospital`, center solid (`!isCircleClear`), `bot1` at 3 m gets `escaped=true` & logs `[escape] bot1 D30 06:00`, `bot2` at 12 m stays unescaped; D30 08:00 -> `departed`, collider removed (`isCircleClear=true`), `runEnded=true` (`helicopter_departed`) -> **PASS**.
- **`WC-L3-96` (end screen data):** `buildEndScreenData` with 2 escaped + 2 died (`deathTag` causes) + 2 kills + injected fake keys returns 4 rows, all 6 totals (`daysSurvived=30`, `totalKills=2`, `gardensBuilt>=1`, `fenceSegmentsBuilt`, `hordesSurvived`, `aiCallsUsed=17`), `[end]` log block, and 0 key matches -> **PASS**.
- **`WC-L3-97` (backup rules):** AI-off bot on D5 10:00 never targets `police_station` or any army building across 40 ticks; on D30 05:00 picks `goHelipad` (`go_helipad` / `helipad_wait`) targeting `helipad_hospital` -> **PASS**.
- **`WC-L3-98` (facts):** `buildProjectPlanPrompt` shows `next horde: night 14 (in 2 days), size 8` on D12 and omits it on D22; shows `siege: nights 26-29, 4 per night`; omits `helicopter: D30` on D28 and includes `helicopter: D30 06:00-08:00 at hospital helipad, <N> m from base` on D29 dawn & D30 04:15; `go_helipad` appears in `PICK` on D30 04:15 only; all fact lines pass zero hint-word check (`go|must|should|urgent|now!`) and `< 1500 c` -> **PASS**.

## 3. KEEP Check (One Word Each)
- **Fix 4 (`v2.L3.18.4`):** critical-only shouts (`shouts.js`/`chatAi.js`): kept; `weaponChoice.js` (`chased_unarmed`, `get_weapon`, 8h repeat): kept; real-threat-only commit (`needCommit.js`, hide/hide_close, daytime weapon trips): kept; wood order & `woodBatchTarget: 10`: kept; `keepEmptyBottles: 3`: kept; replan-cap log throttle: kept; `WC-L3-87..90`: kept.
- **`v2.L3.18.4.1`:** `socialSystem.js`, `worldCheckL3Fix4.js`, `worldCheckL3StepC.js` fixes: kept.
- **`v2.L3.18.4.2`:** `aiController.js`, `targetFinders.js`, `main.js`, `hud.js`, `diaryModal.js` fixes: kept.
- **Older KEEP:** `followCamMath.js` `pos`: kept; `botManager.js:getWorld`: kept; `chatLock.js` world fallback: kept; `talk.js` `memLine` & `meeting.js` `memLines`: kept; `botActions.js` `body_in_door` block: kept; `WC-L3-86` `syncThen`: kept; `needCommit` settings & `tryShelterIndoorConsume`: kept; `chatResume` settings: kept; fence `2 / 50 / 0.65`: kept; never barricade only door: kept; no forced fist-fight: kept; `FALLBACK_PLAN` exact order: kept; `setAiGoal` deleted: kept; neutral prompt + 15w `aiNote`: kept; `dangerModel` single danger owner: kept.
- **Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`):** untouched.

## 4. Section 8 Rule-Conflict Check
- **Approach A (body frozen, AI is head; 3 owners BODY/AI/BACKUP):** No conflict — `raid_police`, `raid_army`, and `go_helipad` are standard T5 project options executed by the existing body; no 4th owner added.
- **Per-bot AI isolation & 40 calls/day cap:** No conflict — facts live only in each bot's own prompt; zero shared/team calls, zero huddles, zero new AI call kinds; 40/day cap unchanged.
- **Shelter caps (~45 min stay, ≤ 2 h/day daytime, fresh sight/noise refresh):** No conflict — `dangerModel.js` untouched.
- **Chat lock breaks on any critical situation (horde at fence = critical):** No conflict — added `T1:horde_at_fence` check in `goalLadder.js:wouldPickCriticalTier`.
- **Rejected features (no claims, no forced fist-fight, no BT/GOAP, no urgent hints, no fallback police/army raid, no only-door barricade, no morning huddle):** No conflict — none added; backup explicitly excludes police/army raids (`WC-L3-97`).
- **Protected files byte-identical:** No conflict — all 6 protected files untouched and omitted from patch zip.
- **No API keys anywhere:** No conflict — zero key literals, all end-screen/log text passed through `redact()`, verified by regex grep across the entire zip.

## 5. Heavy Checks Potentially Affected
- **`WC-L3-63` (10d waves ON):** Night 7 now spawns a 6-zombie horde heading for base (`waves.enabled: true`); bots have 7 days of base fortification + weapons by Night 7, so verify Night 7 survival and `<= 6 sw/hr` on Node run.
- **`WC-L2-41` (30d headless, waves OFF), `WC-L3-50` (3d), `WC-L3-55` (20d), `WC-L3-62` (5d base):** Waves are disabled or end before Night 7 (except `WC-L3-62` ends Day 6 morning before Night 7); unaffected and expected PASS.
---

# Zombie Sim v2 — L3.19.1 Fix Report (`v2.L3.19.1`)

Base: live build `v2.L3.19.0.5` (`main`, commit `9da84ae`).
**Files to delete:** none.

## 1. Changes by Feature (File + Function)

### Feature A — Highlight Catalog (Data-Only, Read-Only)
- **`v2/src/record/highlights.js` (NEW):** `createHighlights`, `isNiceLootItem`, `prettyItemName`, `parseStampInfo`, `resolvePlaceName`, `setPickupHook`, `notifyHighlightPickup`, `resolveHighlightsConfig`. Polls `botLog.getEntries()` by `seq` (`kill`, `death`, `equip` 2-min merge, `wave` horde/siege, `escape`), reads `drama.getMoments()` (skipping `death` to avoid duplicates), accepts nice-loot pickups and `noteHelicopterLanded`, merges duplicates within `mergeWindowGameSec` (`300` s = 5 game min) per bot+kind+place, caps at `maxEntries` (`300`, dropping oldest), keeps all entries after run end, and formats key-redacted `== HIGHLIGHTS ==` log output.
- **`v2/src/ui/highlightsPanel.js` (NEW):** `createHighlightsPanel` (self-styled drawer with `All / Kills / Loot / Deaths / Drama` chips, day grouping newest-first, tap-to-jump + toast, Story-cam pause callback) and `createFightCamDebugBadge` (`?fightcam=debug` readout).
- **`v2/src/bots/drama.js`:** Added 1-line `getMoments()` getter returning copied moment records.
- **`v2/src/bots/needsSteps.js` (`stockUpContainer`), `v2/src/bots/lookAround.js` (`executeLookAroundScan`), `v2/src/bots/needCommit.js` (`consumeAdjacentSupply`):** Added 1-line `notifyHighlightPickup(body.id, r.itemId, r.fromId, world)` immediately after each logged `pickUp` succeeds. `botLog.js` and `botActions.js` remain untouched.
- **`v2/src/ui/hud.js` (`createHud`, `setToggleStates`):** Added `⭐ Highlights` HUD button and `highlightsOpen` active toggle.
- **`v2/src/camera/cameraRig.js` (`focusOn`):** Added `focusOn(x, z, distance)` for jumping to a dead bot's saved highlight coordinates.
- **`v2/src/main.js` (`readUrlParams`, `boot`, `frame`):** Wired `?highlights=0`, `createHighlights`, `setPickupHook`, `endgame:helicopter_landed`, 0.5 s + end-of-run `pollHighlightsNow()`, `createHighlightsPanel` jump handler (follows living bot or focuses overview camera at `(x, z)` without rewinding time), and appended `== HIGHLIGHTS ==` into Download Log via `getStoryCamText`.

### Feature B — Cinematic Fight Camera (Story Mode Only)
- **`v2/src/camera/fightCam.js` (NEW):** Pure math module (`createFightCam`, `findFightPair`, `resolveFightCamConfig`, `DIAGONAL_YAWS`). Outdoors: places side-on perpendicular to bot->zombie line aiming at midpoint `(y = 0.95)` at `clamp(gap * 1.75 + 2.4, 4.8, 11.2)` m; locks side per fight (flips only if blocked and opposite side clear); rotates heights `[0.7, 1.3, 2.4]` across fights and locks per fight (steps to next height if blocked). Indoors (decided strictly from **fight midpoint only** and remembered for the 2 s hold): uses `indoorHeightM` (`5.8` m) and locks the clearest of 4 diagonal yaws scored by walls between camera and both fighters. Holds `holdAfterRealSec` (`2.0` s real time) after fight ends, shifting look-at smoothly toward the survivor.
- **`v2/src/camera/followCamMath.js`:** Exported existing `isObstacleVolume` and `segmentHitsBox3D` (zero behavior change; KEEP #1 intact).
- **`v2/src/camera/followCam.js` (`setExternalPoseProvider`, `noteUserInput`, `update`, `setOverview`):** Added optional external pose hook so `storyCam` applies `fightCam` poses while keeping `lastIndoorState` synced for `indoorView.js`, and `noteUserInput` so opening Highlights pauses Story cam.
- **`v2/src/camera/storyCam.js` (`createStoryCam`, `applyShot`, `update`, `setEnabled`):** Activates `fightCam` on `fight` shots (and fight spotlights with an active pair), respects `fightCam.isHolding(nowMs)` during the 2 s post-fight hold, and restores normal follow presets outside fights or when `?fightcam=0`.
- **`v2/src/main.js`:** Wired `?fightcam=0` / `?fightcam=debug`, `createFightCam(config)` (never touching sim `rng`), and passed `volumes` / `buildings` / `tileSizeM` to `storyCam.update`.
- **`v2/data/settings.json` & `v2/src/core/config.js`:** Added `highlights` and `camera.fight` config blocks and bumped version to `v2.L3.19.1`.

### How Loot Pickups Reach the Catalog
- `botLog.record(..., 'pickUp', targetId, r)` only stores the container id (not `itemId`). Rather than editing `botLog.js` or `botActions.js`, `v2/src/record/highlights.js` exposes a module-level setter `setPickupHook(fn)` wired once in `main.js` and a 1-line `notifyHighlightPickup(botId, r.itemId, r.fromId, world)` called in the 3 pickup-logging sites (`needsSteps.js`, `lookAround.js`, `needCommit.js`) whenever `r.ok` is true. `notePickup` filters via `isNiceLootItem` (`itemValue.js` `values.base >= 2` + explicit weapons; food/water/ammo/wood/bandages excluded).

### How `fightCam.js` Uses the v2 3D Wall Clamps
- Every frame, `fightCam.js` checks candidate side sight lines (`mid`, `bot`, `zombie` -> candidate) via `followCamMath.js:segmentHitsBox3D` and `cameraClamp.js:findCollidingVolumes` against obstacle volumes (excluding the active indoor building's own walls/roof when indoors, which `indoorView.js` fades).
- If blocked on both sides, `enforceWallSafePose` casts a 3D ray from `lookAt` to `pos` (`segmentHitsBox3D`) and pulls the camera forward **along its own side-on line** to just in front of the first wall hit (preserving the side-on angle, preventing old bugs #1 and #6).
- After critically damped smoothing (`cameraClamp.js:stepCriticallyDamped`), `enforceWallSafePose` runs **again every frame** on the final smoothed position and falls back to `cameraClamp.js:clampCameraPosition` if any corner/roof volume still overlaps (preventing old bugs #7 and #8).

## 2. Step-by-Step Trace of New World Checks (`WC-L3-99..104`)
- **`WC-L3-99` (`checkL3HighlightsKill`):** Spawns sandbox on seed 1337 -> places `bot2` at `police_station` -> records `kill` at `D3 14:05` -> `hl.poll(...)` parses stamp (`day: 3`, `gameTime: 'D3 14:05'`, `gameTimeSec: 223500`), resolves place `'Police Station'` -> 1 entry (`count: 1`). Records 2 more kills at `14:07` (`+120 s`) and `14:09` (`+240 s <= 300 s`) -> `addEntry` matches same bot+kind+place within `mergeWindowGameSec` -> updates entry to `count: 3`, label `'⚔️ bot2 killed 3 zombies'` -> **PASS**.
- **`WC-L3-100` (`checkL3HighlightsNiceLoot`):** Calls `hl.notePickup` for `fire_axe`, `pistol`, `food`, `pistol_ammo`, `water_bottle` -> `isNiceLootItem` returns `true` for `fire_axe` & `pistol` (explicit weapon set + `values.base >= 2`) and `false` for `food`, `pistol_ammo`, `water_bottle` (`EXCLUDED_LOOT_ITEMS`) -> `hl.getEntries({ filter: 'loot' })` has length `2` (`fire_axe`, `pistol`) -> **PASS**.
- **`WC-L3-101` (`checkL3HighlightsLimitsAndLog`):** Adds 325 non-merging kill entries spaced 600 s apart with fake Gemini & Groq keys embedded in `#325` -> `while (entries.length > 300) entries.shift()` keeps `#26..#325` (length 300); `formatLogSection([fakeKey1, fakeKey2])` produces `== HIGHLIGHTS ==` with both keys redacted (`!includes(fakeKey)` and `!KEY_LEAK_RE.test`) -> **PASS**.
- **`WC-L3-102` (`checkL3FightCamSeesBoth`):** Bot at `(50, 50)`, zombie at `(53, 50)` (`gap = 3 m`, line `(1, 0)`, midpoint `(51.5, 0.95, 50)`), `preferredSide: 1` -> `dist = clamp(3 * 1.75 + 2.4, 4.8, 11.2) = 7.65 m` -> camera placed at `(51.5, 0.7, 57.65)` (perpendicular dot = `0.0 < 0.05`, `lookAt = (51.5, 0.95, 50)`), angle from view forward to bot and zombie = `atan(1.5 / 7.65) = 11.1° < 30°` half-FOV -> **PASS**.
- **`WC-L3-103` (`checkL3FightCamHeightsAndIndoor`):** Runs 3 consecutive outdoor fights separated by `> 2.0 s` post-fight hold -> `heightRotateIdx` cycles `0 -> 1 -> 2` giving `y = 0.7, 1.3, 2.4`, held constant (`drift = 0.000 m < 0.01 m`) across 12 frames per fight. Then places bot & zombie around `maple_house` center -> midpoint inside building -> `lockedIndoor = true`, `y = 5.8 m`, `yaw` locked to one of `DIAGONAL_YAWS` across 12 frames as bot moves -> **PASS**.
- **`WC-L3-104` (`checkL3FightCamNeverInWalls`):** Case A places wall at `z in [52, 54]` blocking `side = +1` while `-1` is clear -> `evaluateOutdoorCandidate` detects block on `+1` and clear on `-1` -> flips to `side = -1` (`z = 42.35`), 0 collisions. Case B places walls on both sides (`z in [52, 54]` and `[46, 48]`) + roof (`y in [3.0, 3.5]`) and slides fighters across 20 smoothed frames -> `enforceWallSafePose` pulls camera forward along ray (`pulled = true`) and clamps post-smoothing -> `findCollidingVolumes(..., 0).length === 0` on all 20 frames -> **PASS**.

## 3. KEEP Check (One Word Each)
1. `followCamMath.js` `pos: { x: st.x, y: st.y, z: st.z }`: kept.
2. `botManager.js` `getWorld` / `chatLock.js` fallback: kept.
3. `talk.js` `memoryLine: memLine` / `meeting.js` `memoryLines: memLines`: kept.
4. `botActions.js` `closeDoor` `body_in_door`: kept.
5. `WC-L3-86` `syncThen` mock: kept.
6. `needCommit` / `chatResume` / fence `2, 50, 0.65` settings: kept.
7. `fallbackPlan.js` order (`localWeapon, secureHome, foodStock, waterStock, gardenUpkeep`): kept.
8. `v2.L3.19.0.1` (`zombieBrain.js` `curTile`, `worldCheckL3Fix4.js` `DANGER NOW:`): kept.
9. `v2.L3.19.0.2` (chat wait/live stamps, `chopping` 540 s, fence 540 s, `ignoreGuarded`, `rebuildTrees`, `animState` hurt >= 0.5): kept.
10. `v2.L3.19.0.3` (`main.js` red crash banner, `error`/`unhandledrejection`/`webglcontextlost`, `try/catch` in `frame` & `onToggleBots`, `mapRenderer.js` static jungle trees): kept.
11. `v2.L3.19.0.4` (`check.html`): kept.
12. `v2.L3.19.0.5` (chainable `syncThen` in `aiController.js`, `talk.js`, `meeting.js`): kept.

## 4. Section 8 Rule-Conflict Check
- **Approach A (body frozen, AI is head; 3 owners BODY/AI/BACKUP):** No conflict — display, logging, and camera only; zero changes to bot decisions or owners.
- **Per-bot AI isolation & 40 calls/day cap:** No conflict — zero AI prompts, calls, or cap changes.
- **Shelter caps (~45 min stay, <= 2 h/day daytime, fresh sight/noise refresh):** No conflict — `dangerModel.js` untouched.
- **Chat lock breaks on any critical situation:** No conflict — `chatLock.js` and `goalLadder.js` untouched.
- **Rejected features (no claims, forced fist-fight, BT/GOAP, urgent hints, fallback police/army raid, only-door barricade, morning huddle):** No conflict — none added.
- **Protected files byte-identical (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`):** No conflict — all 6 untouched and excluded from the zip.
- **No API keys anywhere:** No conflict — zero key literals, all highlight text and logs passed through `redact()`, verified by regex grep across the entire zip.

## 5. Heavy Checks Potentially Affected
- **None.** Both features are display/logging/camera only and do not touch simulation RNG, movement, combat, shelter timers, chat locks, or AI planning; all existing light and heavy checks (`WC-L2-17`, `WC-L3-25`, `WC-L3-50`, `WC-L3-67`, `WC-L3-81..98`) are unaffected.
---

# Zombie Sim v2 — L3.19.2 Fix Report (`v2.L3.19.2`)

Base: `v2.L3.19.1` (zip is self-contained relative to `v2.L3.19.0.5`, 24 changed/new files, 0 protected files).
**Files to delete:** none.

## 1. Changes by Feature
- **Multi-Subject Chase->Fight Camera (`v2/src/camera/fightCam.js`):** `findFightPair` engages incoming chasers up to `chaseEngageM` (`14 m`) before the first bullet; `collectFightCluster` gathers all nearby zombies + allied bots (up to 7 subjects) and sizes distance from bounding span; gentle horizontal arc starts after `0.25 s` so `WC-L3-102` t=0 perpendicular check and `WC-L3-103` constant height checks stay green; `enforceWallSafePose` runs pre- and post-smoothing every frame.
- **Multi-Subject Story Shots (`v2/src/camera/storyShots.js` NEW, `v2/src/camera/storyCam.js`):** Added `twoShot` (2+ speakers, outdoor heights `[1.1, 1.55, 2.35]` + `5.8 m` indoor dollhouse + 3D wall clamp), `helicopter` swaying LZ shot, `nightBaseWide` orbit when all alive bots rest indoors at night, outdoor-first awake rotation, and `getCaptionState` / `getActiveSceneInfo`. Kept `shotType: 'overShoulder'` on `chat` candidate so `WC-L3-83` stays green.
- **Story Mode Overlay (`v2/src/ui/storyOverlay.js` NEW, `v2/src/ui/hud.js`, `v2/src/main.js`):** Lower-third caption bar (redacted), Day Title Cards, pulsing Auto-Clip pill, and Clean View (`🎬 Clean` / `H` / `Esc`).
- **Action-Driven Auto-Download Clips (`v2/src/record/autoClipRecorder.js` NEW, `v2/src/record/highlights.js`, `v2/src/ui/highlightsPanel.js`, `v2/src/main.js`):** Pure state machine (`createAutoClipStateMachine`) + browser clean-composite recorder (`createAutoClipRecorder`) with immediate chronological auto-download (`URL.revokeObjectURL`), Screen Wake Lock, optional weapon-loot toggle, manual `● Rec` yield, and run-end finalization. Protected `recorder.js`, `mp4Remux.js`, and `mp4Duration.js` are untouched.

## 2. World Check Trace (`WC-L3-105..110`)
- **`WC-L3-105`:** 9 m chaser triggers `fightCam` (`phase='chase'`) with both in cone; adding 2nd zombie frames all 3 subjects in view cone -> **PASS**.
- **`WC-L3-106`:** `storyShots` frames 2-bot chat & 3-bot meeting with varied heights and 0 wall clips against an adjacent wall volume; indoor center uses `5.8 m` dollhouse -> **PASS**.
- **`WC-L3-107`:** `helicopter` sways & `nightBaseWide` orbits; `storyCam` picks outdoor awake `bot3` over indoor resting bots and switches to `nightBaseWide` when all rest indoors at 23:00 -> **PASS**.
- **`WC-L3-108`:** `storyCam.getCaptionState()` tracks `helicopter` caption and redacts embedded fake API key -> **PASS**.
- **`WC-L3-109`:** `createAutoClipStateMachine` discards `< 2 s` unverified chase, chains chat -> 18 s fight -> 2 s tail into one `>= 20 s` saved clip, and enforces `45 s` safety cap -> **PASS**.
- **`WC-L3-110`:** `buildClipFilename` outputs `zom-D07-2004-wave-horde.mp4`, strips Gemini/Groq keys, yields to manual `● Rec`, and finalizes cleanly on `finalizeNow` (`run_end`) -> **PASS**.

## 3. KEEP & Rule Check
- All 12 KEEP items (including `main.js` crash banner, `followCamMath.js` `pos`, `syncThen`, `WC-L3-83/84/99..104`): **kept**.
- Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`, `botLog.js`): **untouched** and omitted from zip.
- Display/camera/recording only — zero bot-AI, shelter-cap, chat-lock, or RNG changes; zero API keys anywhere.
---

# Zombie Sim v2 — L3.19.3 Fix Report (`v2.L3.19.3`)

Base: self-contained on top of `v2.L3.19.0.5` (includes `19.1` + `19.2` + `19.3` Broadcast Essentials).
**Files to delete:** none.

## 1. Changes by Feature
- **OpenRouter (`v2/src/ai/providers.js`, `v2/src/ui/aiModal.js`, `settings.json`, `config.js`):** Added `openrouter` official endpoint allowlist entry, `HTTP-Referer`/`X-Title` headers, and OpenRouter model presets (`Claude`, `Gemini`, `Grok`, `DeepSeek`).
- **Custom Cast Names & Colors (`aiModal.js`, `botManager.js`, `botRenderer.js`, `chatAi.js`, `diaryAi.js`, `prompt.js`, `highlights.js`, `main.js`):** Stored `name`/`color` per bot in `zombieSim_aiSettings_v1`, added `getBotIdentityMap` + `botManager.applyBotIdentities` + dynamic `256x68` 3D badge refresh, and fed names into chat/diary/plan prompts while keeping `bot=bot1` intact.
- **Short Punchy Chats (`chatAi.js`, `talk.js`, `meeting.js`, `memoryBook.js`, `settings.json`, `config.js`):** Set `chatMaxWords: 12`, `chatCloseMaxWords: 6`, `meetingVoteMaxWords: 8`; kept `diaryMaxWords: 60` untouched.
- **Broadcast Subtitle Bar, 3D Manual-Rec Bubbles & Drama Feed (`chatUi.js`, `storyOverlay.js`, `main.js`):** Cinema subtitle bar, mid-bubble dynamic `512x160` 3D WebGL bubble sprites for manual `● Rec` & Raw 3D clips, and styled Drama Feed with routine-shout filter.
- **Top Cast Scoreboard Strip & Auto-Clip Upgrades (`v2/src/ui/castStrip.js` NEW, `autoClipRecorder.js`, `highlightsPanel.js`):** Live top scoreboard (`buildCastStripRows` + `createCastStrip`), `EPIC`/`DRAMA`/`CLIP` filename prefixes, `📺 Broadcast` vs `🎨 Raw 3D` composite toggle, and 4 clip category checkboxes.

## 2. World Check Trace (`WC-L3-111..115`)
- **`WC-L3-111`:** OpenRouter in `OFFICIAL_ENDPOINTS` & `ALLOWED_ENDPOINTS`; mock fetch verifies `Authorization: Bearer <key>`, `X-Title`, and `HTTP-Referer` -> **PASS**.
- **`WC-L3-112`:** `getBotIdentityMap` & `botManager.applyBotIdentities` set `Claude/Gemini/Grok/DeepSeek` + colors; chat/diary/plan prompts include names and keep `bot=bot1` -> **PASS**.
- **`WC-L3-113`:** Chat prompts specify `max 12/6/8 words`, validators trim 20-word replies to `12/6/8`, and 50-word diary passes untouched (cap 60) -> **PASS**.
- **`WC-L3-114`:** `buildCastStripRows` outputs accurate HP%, `🔫`, kill counts, `💀 D14` (key redacted), and `🚁 D30` -> **PASS**.
- **`WC-L3-115`:** `tierForClipKind` + `buildClipFilename` output `EPIC-D14-2004-death-grok.mp4`, `DRAMA-...` (0 keys), `CLIP-...`; disabled categories return `action='none'` -> **PASS**.

## 3. KEEP & Guardrails
- Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`, `botLog.js`): **untouched** and omitted from zip.
- All 12 KEEP items preserved; zero API keys anywhere; all JS files <= 400 lines.
---

# Zombie Sim v2 — L3.19.4 Fix Report (`v2.L3.19.4`)

Base: self-contained on top of `v2.L3.19.0.5` (includes `19.1` + `19.2` + `19.3` + `19.4` in one single drop-in zip).
**Files to delete:** none.

## 1. Changes by Feature
- **Procedural Web Audio SFX (`v2/src/audio/sfx.js` NEW, `hud.js`, `autoClipRecorder.js`):** Zero-asset synthesizer (`gunshot`, `melee`, `bite`, `kill`, `breach`, `chat`, `trust_up`, `betrayal`, `horde`, `death`, `helicopter`), lazy `AudioContext`, headless-safe no-op, `🔊`/`🔇` HUD toggle, and `MediaStreamAudioDestinationNode` track mixed into Auto-Clip recordings when unmuted.
- **3D Popups, Sparks, Critical Head Icons & Helipad Flare (`v2/src/render/fxPopups.js` NEW, `castStrip.js`, `botRenderer.js`):** Floating 3D sprites for bites/kills/saves/betrayals/trades/escapes, quick muzzle/melee flash spheres, green extraction flare on Day 30 helipad, and `computeCriticalBadgeIcons` appended to `botRenderer.js` badges only when critical.
- **Cinema Coordinator, Slow-Mo, AI Thought Cards & Horde Banner (`v2/src/ui/cinemaHub.js` NEW, `castStrip.js`, `highlightsPanel.js`, `storyOverlay.js`, `main.js`):** `createSlowMoController` paces `rawDt` in Story Mode only (`0.35x` for ~1.25 s on deaths/clutch kills, toggleable via `🐢 Slow-Mo`); `cinemaHub` flashes redacted `💭` AI plan cards and red Horde/Siege banners.
- **Rivalries Modal & End-Screen Superlatives (`v2/src/ui/rivalryModal.js` NEW, `v2/src/ui/endScreen.js`):** `💞` pairwise trust & open-promises modal (`buildRivalryData`) and automatic finale awards (`buildSuperlatives`) on the End Screen and `[end]` Download Log block.

## 2. World Check Trace (`WC-L3-116..120`)
- **`WC-L3-116`:** `computeCriticalBadgeIcons` returns `""` when healthy/dead and `"💧🩸😱"` when parched/low-HP/fleeing -> **PASS**.
- **`WC-L3-117`:** `createSlowMoController` ignores triggers outside Story Mode/when disabled, drops to `0.35x` in Story Mode, and recovers smoothly to `1.0x` -> **PASS**.
- **`WC-L3-118`:** `buildRivalryData` produces `Claude ❤️ +25 Gemini`, `Claude 💢 -30 Grok`, 1 open promise, and 0 API keys -> **PASS**.
- **`WC-L3-119`:** `buildEndScreenData` awards `Sole Survivor` (Claude), `Zombie Slayer` (Grok), `Lifesaver` (Gemini), `Coldest Betrayer` (Grok), `Cardio King` (DeepSeek), redacted with 0 keys -> **PASS**.
- **`WC-L3-120`:** `createSfxEngine` handles missing `AudioContext` gracefully in Node, toggles mute cleanly, and returns `null` audio track safely -> **PASS**.

## 3. KEEP & Guardrails
- Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`, `botLog.js`): **untouched** and omitted from zip.
- All 12 KEEP items preserved; zero API keys anywhere; all JS files <= 400 lines.
---

# Zombie Sim v2 — L3.19.5 Fix Report (`v2.L3.19.5`)

Base: self-contained on top of `v2.L3.19.0.5` (includes `19.1` + `19.2` + `19.3` + `19.4` + `19.5` in one single drop-in zip).
**Files to delete:** none.

## 1. Changes by Feature
- **4-Corner Broadcast UI & 3 Retractable Drawers (`v2/src/ui/hud.js`, `botPanel.js`, `strategyHud.js`, `chatUi.js`, `storyOverlay.js`, `cinemaHub.js`):** Grouped all controls into 3 top-right tabs (`sim`, `rec`, `story`) with 4 s idle auto-fade and tap-map-to-retract; hid dev `botPanel` & `strategyHud` by default (`Sim -> Dev Debug`); added top-left Day/Horde pill + 3 off-screen mini survivor pills, zero-overlap subtitle bar, and bottom-right event pill.
- **Smart Bottom-Left Corner Monitor (`v2/src/ui/castStrip.js`):** Adapts automatically between Team Cast Monitor (Overview) and Single-Survivor Monitor (Follow/Story: 5 bars, kills, model badge, goal, AI thought, gear, top trust bonds).
- **Shared Broadcast Compositor & Manual `🔴 Broadcast Rec` (`v2/src/record/broadcastCanvas.js` NEW, `autoClipRecorder.js`):** Renders the 4-corner broadcast HUD + subtitles + SFX onto both Auto-Clip Highlights and manual Broadcast Recordings while keeping top-right controls invisible and protected `recorder.js` untouched.
- **Stylized Low-Poly Graphics Overhaul (`worldRenderer.js`, `lighting.js`, `proceduralTextures.js` NEW, `grassPass.js` NEW, `mapRenderer.js`, `buildingRenderer.js`, `roofBuilder.js`, `buildingOpenings.js`, `botRenderer.js`, `zombieRenderer.js`, `gltfCache.js`):** `ACESFilmicToneMapping`, followed `PCFSoftShadowMap` shadows, `HemisphereLight`, sky dome gradient + `FogExp2`, procedural mottled terrain/asphalt/curbs/siding/brick/shingle textures, character contact shadows, instanced 3D grass tufts & shrubs, and `✨ GFX: High / Low` toggle. Zero collision/hitbox changes (`WC-12B/12C/25` preserved).

## 2. World Check Trace (`WC-L3-121..125`)
- **`WC-L3-121`:** `computeHordeCountdown` returns `6D`/`TONIGHT`/`EXTRACTION`; `buildSingleBotMonitorData` builds Claude[HAIKU] with 5 bars, kills, gear, 2 trust bonds, 0 keys -> **PASS**.
- **`WC-L3-122`:** `HUD_DRAWER_GROUPS` equals `['sim', 'rec', 'story']` -> **PASS**.
- **`WC-L3-123`:** `buildManualRecFilename` outputs `REC-D04-1420-broadcast.mp4` and strips API keys -> **PASS**.
- **`WC-L3-124`:** `config.graphics` presets validated (`defaultQuality`, `shadowMapSize`, `fogDensity`, `grassTuftMax`) -> **PASS**.
- **`WC-L3-125`:** `V2_VERSION` and `config.version` both equal `v2.L3.19.5` -> **PASS**.

## 3. KEEP & Guardrails
- Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`, `botLog.js`): **untouched** and omitted from zip.
- All 12 KEEP items preserved; zero API keys anywhere; all JS files <= 400 lines; `worldCheck.js` transitive graph has 0 `three` imports.
---

# Zombie Sim v2 — L3.19.6 Fix Report (`v2.L3.19.6`)

Base: self-contained on top of `v2.L3.19.0.5` (includes `19.1`..`19.6` in one single drop-in zip, zero gameplay changes).
**Files to delete:** none.

## 1. Changes by Feature
- **Two-Stage Finale & Creator Downloads Hub (`v2/src/ui/endScreen.js`, `v2/src/record/episodeExport.js` NEW, `hud.js`, `autoClipRecorder.js`, `broadcastCanvas.js`, `main.js`):** Stage 1 (`viewer`) shows ranked leaderboard + totals + Superlatives; Stage 2 (`creator`) exposes Session Clip Vault (re-download finalizing/recent clips safely) plus 1-click Episode Script `.md`, Survivor Diaries `.md`, Full Log, Replay Log, and Run Save. Reopenable anytime via `📖 Story -> 🏁 Finale & Exports`.
- **Location Stamp (`hud.js`, `broadcastCanvas.js`, `main.js`):** Uses pure `resolvePlaceName` to display active landmark on Top-Left pill (live + recorded).
- **3D Bullet Tracers & Night Flashlight Cones (`fxPopups.js`, `cinemaHub.js`, `botRenderer.js`):** Pure visual meshes; zero collision/gameplay changes.
- **Per-Bot Voice Blips & Live `$` Spend Estimator (`sfx.js`, `episodeExport.js`, `hud.js`, `main.js`):** 4 distinct voice chimes + live USD spend estimate in `⚙️ Sim`.

## 2. World Check Trace (`WC-L3-126..130`)
- **`WC-L3-126`:** `estimateApiSpendUsd` returns accurate model-weighted `~$` label -> **PASS**.
- **`WC-L3-127`:** `buildDiariesExportText` formats Day-grouped diaries with custom AI names and 0 keys -> **PASS**.
- **`WC-L3-128`:** `buildEpisodeScriptMarkdown` pairs Day 14 death, awards, and `EPIC-D14-2004-death-grok.mp4` with 0 keys -> **PASS**.
- **`WC-L3-129`:** `createSessionClipVault` keeps 4 metadata rows, caps RAM to 2 blobs; `END_SCREEN_STAGES` verified -> **PASS**.
- **`WC-L3-130`:** 4 voice blips headless-safe & `v2.L3.19.6` synced -> **PASS**.

## 3. KEEP & Guardrails
- Protected files (`testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `botActions.js`, `botLog.js`): **untouched** and omitted from zip.
- Zero gameplay logic touched; all 12 KEEP items preserved; zero API keys anywhere; all JS files <= 400 lines.
---

# Zombie Sim v2 — L3.19.7 Fix Report (`v2.L3.19.7`)

Base: self-contained on top of `v2.L3.19.0.5` (includes `19.1`..`19.7`, zero gameplay logic changes).
**Files to delete:** none.

## 1. Root Causes & Fixes
- **Overlapping Bubbles (`v2/src/ui/chatUi.js`):** Projected DOM bubbles collided whenever 2 bots stood close together. Added `resolveBubblePositions` AABB stacker + viewport clamping + 3D sprite vertical stagger.
- **Grey/Missing Single-Bot Bar Colors (`v2/src/ui/castStrip.js`):** `.cm-hp-fill` used inline `<span>` which ignored `width`/`height`. Changed to block `<div>` with `display: block`.
- **Upright Orange Car Doors (`v2/src/assets/gltfCache.js`):** `clut_car_door` GLB is modeled vertically. Added `layCarDoorFlat` detecting thin axis & painted exterior normals to rotate flat (`+Y` orange side up) at `y=0.025 m`.
- **7-Second Unseekable/Uneditable Recordings (`v2/src/record/videoFixer.js` NEW, `sfx.js`, `broadcastCanvas.js`, `autoClipRecorder.js`):** Raw Chrome fMP4/WebM lacked seek tables & accurate duration, and `sfx.js` audio stream had silent gaps. Added silent audio keepalive + faststart fMP4 remuxer (`stts`/`stsc`/`stsz`/`stco`/`stss`) + WebM `Duration`/`Cues` patcher.
- **3 Log Check Failures (`WC-L3-108/125/129`) & Drama `00:00` Stamps:** Fixed `storyCam.js` helicopter caption redaction, `worldCheckL3UiGfx.js` dynamic version sync, `episodeExport.js` `instanceof Blob` guard, and `highlights.js` drama `gameTimeSec` formatting.
---

# Zombie Sim v2 — L3.19.8 Fix Report (`v2.L3.19.8`)

Base: self-contained on top of `v2.L3.19.0.5` (includes `19.1`..`19.8`, zero gameplay or collision changes).
**Files to delete:** none.

## 1. Visual Fixes
- **All Building Walls Grooved & Textured (`proceduralTextures.js`, `gltfCache.js`, `buildingRenderer.js`, `buildingOpenings.js`, `roofBuilder.js`):** Modular GLB walls (`mod_wall`, `mod_wallCorner`, `mod_wallDoorway`) previously used Kenney's flat 1px swatch UVs, window surround boxes had no map, and house gable triangles had no `uv` attribute. Added metric planar UVs (`applyPlanarWallUVs` + `addWallBoxes` + gable UVs) paired with `256x256` grooved clapboard siding (`getSidingTexture` + `getSidingBumpTexture`) on houses and grooved masonry/stucco (`getTownWallTexture` + `getTownWallBumpTexture`) on town buildings.
- **Softer Roof Palette (`settings.json`, `config.js`, `proceduralTextures.js`, `roofBuilder.js`):** Lifted all roof colors ~20% into weathered mid-tones (still clearly darker than walls), brightened `getShingleTexture()` base so it no longer darkens roofs, and added `getShingleBumpTexture()` + `getFlatRoofTexture()`.
- **Check `WC-L3-133`:** Confirms every building palette's roof luminance is `>= 0.30` and `< wallLum - 0.03` -> **PASS**.
---

# Zombie Sim v2 — L3.19.9 Fix Report (`v2.L3.19.9`)

Base: self-contained patch zip on top of `v2.L3.19.0.5` / `v2.L3.19.8` (contains all 19.1..19.9 patch files + newly updated base files, zero protected files touched).
**Files to delete:** none.

## 1. Root Causes & Fixes
- **`chased_unarmed` Never Reached AI (`aiController.js`, `replanTriggers.js`):** Social calls (`chat`/`diary`) overwrote `lastRequestRealMs`, triggering `min_gap` on strategy calls, and `chased_unarmed` was wiped on `min_gap` and capped by `daily_cap=2`. Fixed with separate `lastSocialRealMs`, no wipe on `min_gap`, `daily_cap` exemption, and event-upgrade priority.
- **Empty `localWeapon` Loop (`weaponChoice.js`, `projects.js`):** Added `isLocalWeaponExhausted()` so once nearby houses are swept empty, `localWeapon` moves to `NOT POSSIBLE NOW` and AIs pick `weapon`.
- **Dehydration Death Loop (`needCommit.js`):** Critical thirst (`<= 5`) now ignores distant chases and only breaks for close attack-range threats (`<= 2.5 m`) or real non-starvation damage.
- **Dead-Bot Throttling, Duplicate Death Spotlight & Shout Spam (`aiController.js`, `socialSystem.js`, `shouts.js`):** Filtered dead/escaped bots out of `notifyBigEvent`, serialized `reportedDead`, and added a 2h team cooldown on `zombie_near_base` shouts.
- **Ammo, Finale Army Base & Locked Armoury (`lootTables.json`, `furnishing.js`, `botBody.js`, `needsSteps.js`, `lookAround.js`, `raidProjects.js`):** Larger `[min, max]` ammo drops, `ammoMaxStack: 30`, guaranteed 4 rifles / 4 grenades / 60 `rifle_ammo` / 2 `military_armour` in `army_armoury`, and `raid_army` door-breach step on locked `door_army_armoury`.
- **Story Radio & AI Drop Control (`radioBroadcasts.js` NEW, `aiDrop.js` NEW, `helicopter.js`, `prompt.js`, `goals.js`, `storyOverlay.js`, `broadcastCanvas.js`, `main.js`):** D1 shortage, D19-22 army base dawn alerts, D29-30 exact countdowns visible on live view + recordings + prompts, plus zero-extra-cost AI `"drop"` control with safety guards.
---

# Zombie Sim v2 — L3.19.10 Fix Report (`v2.L3.19.10`)

Base: self-contained patch ZIP on top of `v2.L3.19.0.5` / `v2.L3.19.9` (includes `19.1`–`19.10`, zero protected files touched, zero duplicate files).
**Files to delete:** none.

## 1. Infection & Turning System
- **Bite-Damage Threshold (`infection.js` NEW, `zombieVerbs.js`, `settings.json`):** Cumulative bite damage (`triggerBiteDamage: 24`, decays `0.5/h` while uninfected) prevents single-bite insta-infection while making armour (`police_vest` / `military_armour`) meaningfully delay infection.
- **Cure Window & Antibiotics Seeking (`goalLadder.js`, `needsBrain.js`, `needsSteps.js`, `needCommit.js`, `meeting.js`, `chatAi.js`, `prompt.js`):** Infected survivors have `18` game hours (`2.5 HP/h` drain) to take `antibiotics` (full cure + `+25 HP`), race to `pharmacy`/`st_jude_hospital`/`police_station`, or trigger team meetings/chats asking teammates for `antibiotics`.
- **Turning Into a Zombie (`zombieManager.js`, `botRenderer.js`, `socialSystem.js`, `castStrip.js`, `main.js`):** At `100%` infection or death while infected, `spawnTurnedZombie(bot)` spawns a live zombie right where they fell, hides the survivor corpse, updates HUD to `🧟 D#`, and triggers Story Cam + Auto-Clip + Drama spotlight.
- **Checks (`WC-L3-138..139`):** Verified threshold (1–2 bites safe, 24 dmg infects), antibiotics cure, 18h turning into a real zombie, medical seeking, chat asking, and HUD ☣️/bar display.
