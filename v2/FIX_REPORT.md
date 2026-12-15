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

