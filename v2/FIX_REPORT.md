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
