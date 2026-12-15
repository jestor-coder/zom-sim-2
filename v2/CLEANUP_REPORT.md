# Zombie Sim v2 — Brain Cleanup Report (`v2.L3.15.0`)

Base: `v2.L3.14.2` (commit `16e0f73`, `main`) → Target: `v2.L3.15.0` ("BRAIN CLEANUP: BODY / AI / BACKUP").
Deleted files:
- `v2/src/bots/aiGoalResolve.js` (note: spec referred to `src/ai/aiGoalResolve.js`; in `16e0f73` the actual path is `v2/src/bots/aiGoalResolve.js`, deleted cleanly).

## 1. Totals by Verdict (All 110 Brain-Map IDs)
| Verdict | Count |
|---|---:|
| KEEP | 50 |
| CHANGE | 25 |
| MERGE INTO BODY | 22 |
| DELETE | 9 |
| MOVE TO BACKUP/PLAN STEP | 4 |
| **TOTAL** | **110** |

No verdict was changed from the specification table.

## 2. All 110 Map IDs (B1–B31, P1–P42, A1–A20, L1–L17)
| ID | Name | Verdict Applied | What Changed (file + function) | Lines Removed | Lines Added |
|---|---|---|---|---:|---:|
| B1 | Walk and path | KEEP | No change (`botBody.js:stepMovement`) | 0 | 0 |
| B2 | Auto-open doors on the way | KEEP | No change (`botBody.js:stepMovement`); night door conflict eliminated by B26 | 0 | 0 |
| B3 | Door actions | KEEP | No change (`botActions.js:openDoor/closeDoor/breakDoor/barricadeDoor`) | 0 | 0 |
| B4 | Windows and vaulting | KEEP | No change (`botActions.js:breakWindow/barricadeWindow/climbWindow`, `botBody.js:startVault`) | 0 | 0 |
| B5 | Needs go down | KEEP | No change (`needs.js:tickNeeds`) | 0 | 0 |
| B6 | Fear | KEEP | No change (`needs.js:tickNeeds/getNeeds`); HUD/log only (see L12) | 0 | 0 |
| B7 | Eat, drink, bandage | KEEP | No change (`botActions.js:eat/drink/useBandage`) | 0 | 0 |
| B8 | Fill water bottles | KEEP | No change (`botActions.js:fillWater/fillAllBottles`) | 0 | 0 |
| B9 | Search, pick up, drop | KEEP | No change (`botActions.js:searchContainer/pickUp/drop`) | 0 | 0 |
| B10 | Sleep / rest | KEEP | No change (`rest.js:rest`) | 0 | 0 |
| B11 | Fight | KEEP | No change (`combat.js:attack`) | 0 | 0 |
| B12 | Equip best weapon | KEEP | No change (`equip.js:equipBest`) | 0 | 0 |
| B13 | Armour | KEEP | No change (`equip.js:getArmourReduction`) | 0 | 0 |
| B14 | Seeing | KEEP | No change (`memory.js:scan`) | 0 | 0 |
| B15 | Hearing | KEEP | No change (`memory.js:hear`, `botManager.js:handleNoise`) | 0 | 0 |
| B16 | Line-of-sight cache | KEEP | No change (`perceptionCache.js:createCachedPerception`) | 0 | 0 |
| B17 | Ladder order | CHANGE | `goalLadder.js:pickGoalFromLadder/pickTier3Safety/pickTier5Progress`, `needsBrain.js:tick` — T1–T4 rethink, T5 holds active step, running need errand beats T3 | 18 | 12 |
| B18 | Fight when armed and close | KEEP | `goalLadder.js:pickTier1Danger` — kept inside N1 T1 danger picker | 0 | 0 |
| B19 | Flee | CHANGE | `dangerModel.js:evaluateDanger/checkFleeProgress`, `goalLadder.js:pickTier1Danger` — enters 12m / chaser 20m, exits 25m + 300s clock, stuck flee repicks spot | 24 | 38 |
| B20 | Escape by another exit | KEEP | `escapeExit.js:findEscapeOtherExit`, `goalLadder.js:pickTier1Danger` — T1 escape sequence held inside N1 | 0 | 0 |
| B21 | Hide indoors | CHANGE | `goalLadder.js:pickTier1Danger`, `needsSteps.js:executeHidingStep`, `needsBrain.js:tick` — uninterrupted hide_close→hide_barricade→hide_wait sequence, bag eat/drink, P24 break-hide kept, KEEP 8 `doors.length > 1` | 14 | 10 |
| B22 | Critical need (T2) | CHANGE | `goalLadder.js:pickTier2Critical` — critical thirst/hunger before heal unless bandage/medkit carried (KEEP fix 4) | 2 | 4 |
| B23 | Normal needs (T4) | KEEP | `goalLadder.js:pickTier4Needs`, `targetFinders.js` — normal needs use N4 `pickForBot` and N2 `avoidList` | 4 | 2 |
| B24 | Rest when tired (T3) | KEEP | `goalLadder.js:pickTier3Safety`, `needsBrain.js:tick` — proactive 45/60 rest until 90; T1 preempts rest cleanly | 4 | 0 |
| B25 | Go inside at night (T3) | CHANGE | `goalLadder.js:isInShelterWindow` — body hard guard at `shelterHour` (19:00) only; 18:00 lead moved to `fallbackPlan.js:isBackupEvening` | 2 | 2 |
| B26 | Close the door at night (T3) | CHANGE | `goalLadder.js:pickTier3Safety` — closes door at night only when stationary (`idle/resting/hiding/sheltering`) inside building, never on moving goals | 4 | 3 |
| B27 | Do the action on arrival | KEEP | No change (`needsSteps.js:executeArrivalStep` dispatch) | 0 | 0 |
| B28 | Build fence | KEEP | No change (`buildFence.js:buildFenceSegment/upgradeFenceSegment`) | 0 | 0 |
| B29 | Chop, harvest, tend | KEEP | No change (`botActions.js:chopTree/harvestGarden/tendGarden`) | 0 | 0 |
| B30 | Start of game | KEEP | No change (`botManager.js:spawn`) | 0 | 0 |
| B31 | Death | KEEP | No change (`needs.js`, `zombieVerbs.js`); `[death]` tag extended in `deathTag.js` (L16) | 0 | 0 |
| P1 | Moving T4 errand hold (+400 cap) | MERGE INTO BODY (B17 ladder, N5) | Merged into `goalCommit.js:isRunningNeedErrand` + `goalLadder.js:pickTier3Safety` (400-tick cap, T1 breaks it) | 6 | 8 |
| P2 | Commit gate + 12 m interrupt | CHANGE | `goalCommit.js:isCommitted/canInterrupt`, `needsBrain.js:tick` — T2–T5 `commitMinTicks: 10` only; removed T1 branches & `isGoalPathUsingDoor` | 52 | 18 |
| P3 | Don't close a door the bot walks through | DELETE | Deleted `goalCommit.js:isGoalPathUsingDoor` and call in `goalLadder.js:pickTier3Safety` (safe via B26 stationary-only rule) | 15 | 0 |
| P4 | Door-close wait | KEEP | Kept (`needsSteps.js:tryCloseDoorSafe`, `targetFinders.js:canCloseDoor`, KEEP 2–4) | 0 | 0 |
| P5 | Don't close a door on a body | KEEP | Kept (`botActions.js:closeDoor` `body_in_door` check) | 0 | 0 |
| P6 | Unpin and corner snag | KEEP | Kept (`botBody.js:stepMovement/tryUnpinOnSecondBlock`) | 0 | 0 |
| P7 | Close only from the inside centre | KEEP | Kept (`needsSteps.js:ensureInsideDoorCentre`, KEEP 19) | 0 | 0 |
| P8 | Stale T1 release | MERGE INTO BODY (N1 safety stop) | Merged into `dangerModel.js:evaluateDanger` (`staleT1Sec = clockSec + staleExtraSec = 330`); removed `needsBrain.js` duplicate staleT1 block | 12 | 10 |
| P9 | Danger hold + indoor keep + keep flee while held | MERGE INTO BODY (N1) | Merged into `dangerModel.js:evaluateDanger` (`exitM: 25`, `clockSec: 300`, `indoorKeepM: 20` active-T1 only); removed `dangerClearSec/M`, `indoorDangerKeepM` | 18 | 22 |
| P10 | Flee progress guard (real s) | MERGE INTO BODY (N1) | Merged into `dangerModel.js:checkFleeProgress` (`1.5 s` same tile / `8 s` no progress repicks flee spot via `avoidList` without ending danger); removed `fleeMaxMoveRealSec/fleeStuckRealSec` | 12 | 24 |
| P11 | Never idle under threat | MERGE INTO BODY (N1) | Merged into `needsBrain.js:ensureT1Active` + `goalLadder.js:pickTier1Danger` (always a T1 goal while `danger.inDanger`); deleted `enforceT1Invariant` | 15 | 8 |
| P12 | Flee/hide hold + exit hold | MERGE INTO BODY (N1/N5 T1 sequences) | Merged into `goalLadder.js:pickTier1Danger` + `goalCommit.js` (T1 sequences step freely); removed `fleeHideHoldSec` & hysteresis block | 16 | 6 |
| P13 | Keep flee spot + look back while running | KEEP | Kept (`targetFinders.js:isFleeSpotOk`, `memory.js:scan` over-the-shoulder) | 0 | 0 |
| P14 | Fled-target blacklist (1800 s) | MERGE INTO BODY (N2 reason=fled) | Merged into `avoidList.js:avoid` (`reason='fled'`, `brain.avoidSec: 1800`); removed `fledTargetBlacklistSec` | 6 | 4 |
| P15 | Fail streaks + blacklist | MERGE INTO BODY (N2 reason=failed) | Merged into `avoidList.js:recordFail` (`reason='failed'`, `maxRetries: 2`); removed separate `blacklist`/`failStreaks` & `blacklistGameMin` | 14 | 16 |
| P16 | Same-tile fail cooldown | MERGE INTO BODY (N2) | Merged into `avoidList.js:recordFail` (2 fails → avoid); removed `tileGoalFails`, `failCooldowns`, `noteTileGoalFail`, `failCooldownSec` | 16 | 0 |
| P17 | Success clears fails | MERGE INTO BODY (N2 clear) | Merged into `avoidList.js:clear` called by `needsBrain.js:recordSuccess` (KEEP 19) | 6 | 4 |
| P18 | No door ban on path fail in T1–T3 | MERGE INTO BODY (N2 rule) | Merged into `avoidList.js:isProtectedPathDoorOrBuilding` (T1–T3 `path_blocked` never avoids doors/buildings) | 4 | 8 |
| P19 | Stuck 30 minutes | MERGE INTO BODY (N2 reason=stuck) | Merged into `needsBrain.js:tick` calling `avoidList.js:avoid(..., 'stuck')` (30 game min stuck check kept) | 3 | 2 |
| P20 | Guarded-target check + grace | MERGE INTO BODY (N2 reason=guarded, N1 clock) | Merged into `avoidList.js:isGuardedByZombie` (one `danger.clockSec: 300` clock) + `targetFinders.js:collectValidTargets` T2 critical grace; removed `guardedMemorySec/guardedGraceSec` | 34 | 28 |
| P21 | Gear-searched list | MERGE INTO BODY (memory container knowledge) | Merged into `targetFinders.js:hasNoWeaponInMemory` (reads `entry.searched` + combat `contents`); deleted `state.gearSearched`, `isGearSearched`, `markGearSearched` | 16 | 4 |
| P22 | Upgrade-target drop | MERGE INTO BODY (N2 reason=failed/timeout) | Merged into `avoidList.js` (`reason='failed'|'timeout'`) + `needsSteps.js:executeMovingStep` (`stepWalkSec`); deleted `upgradeDone/Fails/WalkSec`, `recordUpgradeFail`, `markUpgradeDone`, `upgradeMaxFails` | 28 | 8 |
| P23 | Building-enter sweep rules | CHANGE | `lookAround.js:executeBuildingEnterArrival/advanceBuildingSweep/isSweepCancelled` — arrival-only sweep, only T1/T2 cancels, any cancel marks swept (KEEP fix 3) | 32 | 34 |
| P24 | Break hide for critical + eat in place | MERGE INTO BODY (B21) | Merged into `goalLadder.js:pickTier1Danger` + `needsBrain.js:tick` (in-place eat/drink + `isHideSafeToBreak`) | 4 | 2 |
| P25 | Look around while safely hiding | DELETE | Deleted hide-sweep trigger in `goalLadder.js:pickTier1Danger`, `needsSteps.js:executeHidingStep`, `settings.json` (`hideSafeSweep`) | 16 | 0 |
| P26 | Flee calm / "zombie outside" wait | MOVE TO BACKUP/PLAN STEP | Moved to `fallbackPlan.js:isStepBlockedByDangerClock` + `projects.js:pickProjectGoal` using N1 danger clock; deleted `fleeCalmSec` | 10 | 8 |
| P27 | Rest rules | MERGE INTO BODY (B24) | Merged into `goalLadder.js:pickTier3Safety` + `needsBrain.js:tick` (T1 preempts T3 automatically); removed duplicate rest-threat pre-ladder branch | 6 | 0 |
| P28 | No new loot trips at night | MOVE TO BACKUP/PLAN STEP | Moved to `fallbackPlan.js:isBackupProjectAllowed` (BACKUP rule (b): no new loot trips after 18:00; AI plans unbound) | 6 | 12 |
| P29 | Bag space rules | KEEP | Kept (`needsSteps.js:makeRoomFor/ensureWaterSlot`, KEEP 1) | 0 | 0 |
| P30 | Never board the only door | KEEP | Kept (`goalLadder.js:pickTier1Danger` `doors.length > 1`, KEEP 8) | 0 | 0 |
| P31 | Calm shelter only closes | MERGE INTO BODY (B26) | Merged into `goalLadder.js:pickTier3Safety` + `needsSteps.js:executeArrivalStep` (`enter_shelter`/`close_shelter_door` only close, never board) | 0 | 0 |
| P32 | Break out of own barricade | KEEP | Kept (`targetFinders.js:breakOutGoal`, `needsSteps.js:executeArrivalStep`) | 0 | 0 |
| P33 | Heal vs critical thirst order | MERGE INTO BODY (B22) | Merged into `goalLadder.js:pickTier2Critical` (critical thirst/hunger before heal unless bandage/medkit carried, KEEP fix 4) | 0 | 0 |
| P34 | Runway skips empty containers | DELETE | Deleted skip-empty town workaround in `projects.js:estimateSupplyDays` (superseded by N6 home-only known contents) | 5 | 0 |
| P35 | Rethink right after closing a door | MERGE INTO BODY (B21 sequence, N5) | Merged into `goalCommit.js` (T1 ungated) + `goalLadder.js:pickTier1Danger` (hide_close→hide_barricade→hide_wait steps cleanly; fixes WC-L2-39) | 4 | 2 |
| P36 | Indoor closed-door threat filter | MERGE INTO BODY (N1 indoor enter rule) | Merged into `dangerModel.js:isIndoorNearThreat/evaluateDanger` (`escapeDoorThreatM` 4.5 m / LOS indoor closed-door gate, KEEP 19) | 14 | 16 |
| P37 | Water source safety | MERGE INTO BODY (N2 guarded check) | Merged into `targetFinders.js:findWaterTarget` via `avoidList.js:isGuardedByZombie`; deleted `values.waterZombieSafeTiles` | 12 | 4 |
| P38 | Stump re-check + chop noise | KEEP | Kept (`needsSteps.js:executeArrivalStep` `chop`, `botManager.js:handleNoise`) | 0 | 0 |
| P39 | Fence batch | KEEP | Kept (`projects.js:nextStepSecureHome` `buildingFenceBatch`) | 0 | 0 |
| P40 | Drink straight from source | KEEP | Kept (`botActions.js:drinkFromSource`, `goalLadder.js:buildDrinkGoal`) | 0 | 0 |
| P41 | Shelter and rest picks bounded | KEEP | Kept (`targetFinders.js:findRestTarget` bounded `-16 m` safe-room bonus) | 0 | 0 |
| P42 | Explore min distance | KEEP | Kept (`targetFinders.js:pickExploreTile` `exploreMinTiles`) | 0 | 0 |
| A1 | Dawn plan | KEEP | Kept (`ai/prompt.js:buildProjectPlanPrompt`, KEEP 16; timing updated in L8/L9) | 0 | 0 |
| A2 | Mid-day replans | KEEP | Kept (`ai/replanTriggers.js:checkReplanTriggers/pollReplanTriggers`, KEEP fix 1) | 0 | 0 |
| A3 | Plan executor | CHANGE | `projects.js:pickProjectGoal`, `goalLadder.js:pickTier5Progress` — strict `dailyPlan` order (KEEP 13), steps hold until done/failed/impossible/timeout/planChange | 22 | 30 |
| A4 | Fallback list | CHANGE | `fallbackPlan.js` — `FALLBACK_PLAN` order preserved (KEEP 12) + 3 written BACKUP rules (a)/(b)/(c) | 4 | 53 |
| A5 | Project next steps | KEEP | Kept (`projects.js:evaluateProjects` project `nextStep` bodies) | 0 | 0 |
| A6 | Secure-home order | KEEP | Kept (`projects.js:nextStepSecureHome`, KEEP 6 settings) | 0 | 0 |
| A7 | Local weapon search | CHANGE | `targetFinders.js:findGearContainerTarget` — per-bot pick via N4 `pickForBot` | 4 | 8 |
| A8 | Weapon upgrade target | CHANGE | `placeRep.js:findBestUpgradeTarget` — per-bot pick via N4 `pickForBot` + N2 `avoidList` | 12 | 8 |
| A9 | Where to find food | CHANGE | `targetFinders.js:findLootContainerForNeed`, `placeRep.js:findFoodPlaceTarget` — per-bot pick via N4 `pickForBot` + N2 `avoidList` | 14 | 18 |
| A10 | Where to find water | KEEP | Kept (`targetFinders.js:findWaterTarget` nearest safe source + N2 guarded check) | 0 | 0 |
| A11 | Garden or container | CHANGE | `goalLadder.js:buildEatGoal`, `projects.js:evaluateProjects` (`foodStock`) — ripe garden only if `garden.dist <= cont.dist + 10` | 4 | 6 |
| A12 | Which building to rest/shelter in | CHANGE | `targetFinders.js:findRestTarget` — home base always wins if reachable; per-bot `pickForBot` among non-home candidates | 10 | 14 |
| A13 | Item values | KEEP | Kept (`itemValue.js:valueNow/bestWeaponValue/upgradeGap/pickLowestValueDrop`) | 0 | 0 |
| A14 | Place reputation | KEEP | Kept (`placeRep.js:getPlaceRep/seedLocalTownKnowledge`) | 0 | 0 |
| A15 | Look around first | MOVE TO BACKUP/PLAN STEP | Deleted `lookAround.js:findLookAroundCandidate` and `goalLadder.js:pickTier5Progress` T5 override; sweeping runs only inside `food_enter`/`gear_enter` steps | 54 | 0 |
| A16 | Explore tile | CHANGE | `targetFinders.js:pickExploreTile` — sector angle & fallback order seeded by `botIndex` + `pickForBot` (N4) | 14 | 18 |
| A17 | When a project is "done" | CHANGE | `projects.js:evaluateProjects` (`localWeapon`) — returns `null` (`plan_skip localWeapon impossible`) when no unsearched non-avoided local gear container exists | 2 | 2 |
| A18 | Help or trade | KEEP | Kept (out of scope; `itemValue.js:keepOrGive` remains pure & unwired) | 0 | 0 |
| A19 | Raid police/army | KEEP | Kept (`projects.js:evaluateProjects` `gearUpgrade`, AI-only) | 0 | 0 |
| A20 | Supply forecast (runway) | CHANGE | `projects.js:estimateSupplyDays` — counts only carried + searched home base containers + gardens ripe within 24 game h (N6) | 10 | 12 |
| L1 | Dead score settings | DELETE | Deleted `criticalBonus`, `fightBonusArmed`, `woodWish`, `woodTarget`, `exploreBase`, `gearUpWish`, `buildFenceWish`, `gearUpExploreWish`, `gearUpPriorityBonus` from `settings.json`, `config.js`, `needsBrain.js:resolveBrainConfig` | 26 | 0 |
| L2 | Dead project scoring settings | DELETE | Deleted `projects.importance`, `urgency`, `commitBonus`, `nearCompleteBonus`, `nearCompleteStart`, `planSize` (and `brain.commitBonus`) from `settings.json`, `config.js`, `projects.js`, `aiController.js` | 48 | 0 |
| L3 | Day phases | DELETE | Deleted `getDayPhase`, `getPhaseMult`, `values.phases` from `itemValue.js`, `settings.json`, `config.js`, and phase text from `placeRep.js:buildValuesSummaryLine` | 52 | 2 |
| L4 | Progress phase stubs | DELETE | Deleted `getProgressPhase` from `itemValue.js` & `projects.js`, and `isPlaceAllowedInPhase` from `placeRep.js` | 30 | 0 |
| L5 | Old per-goal AI path | DELETE | Deleted `src/bots/aiGoalResolve.js` (-139 lines), `buildGoalMenu`/`validateGoalReply` (`ai/goals.js`), `buildPrompt` (`ai/prompt.js`), `aiExpiresGameSec` (`needsBrain.js`), `goalTtlGameSec` (`replay.js`), and `ai.maxCallsPerGameHour/maxSilenceGameMin/goalTtlGameSec`; kept no-op `setAiGoal` (KEEP 14) & fixed `targetFinders.js` header | 392 | 6 |
| L6 | Test-script orders | KEEP | Kept (`needsBrain.js:queueOverride/tickOverride`, `botManager.js`, protected `testScript.js`) | 0 | 0 |
| L7 | Old project memory (pausedId) | DELETE | Deleted `pausedId`/`pausedAtSec` in `projects.js`, `needsBrain.js`, `botManager.js`; replaced by N3 `resumableStep` | 14 | 10 |
| L8 | Yesterday's AI plan carries over | CHANGE | `projects.js:updateProjectPlanning` — dawn (06:00) resets `dailyPlan = FALLBACK_PLAN`, `planSource = 'fallback'`, clears yesterday's AI plan | 8 | 12 |
| L9 | Dawn call skipped if busy | CHANGE | `ai/aiController.js:update` — dawn call pending from 06:00 with no 08:00 cutoff; fires on first free tick outside T1–T4 and `> criticalAt` | 8 | 8 |
| L10 | Ladder re-decides every 2 game min | CHANGE | `goalLadder.js:pickTier5Progress`, `needsBrain.js:tick` — `rethinkEveryGameSec` re-evaluates T1–T4 only; T5 holds active step until end/fail/timeout/planChange | 6 | 8 |
| L11 | Night clock owns the evening | MOVE TO BACKUP/PLAN STEP | Moved 18:00 lead to `fallbackPlan.js:isBackupEvening` (BACKUP rule (a)); `goalLadder.js:isInShelterWindow` keeps 19:00 home-by-dark body guard only | 4 | 10 |
| L12 | Fear changed meaning | CHANGE | `goalLadder.js:pickTier1Danger`, `needsBrain.js:ensureT1Active` — removed `body.fear` from every goal score and need label; fear stays in `needs.js` for HUD/log | 12 | 8 |
| L13 | Replan with AI off resets to fallback | CHANGE | `needsBrain.js:recheckPlan`, `ai/replanTriggers.js:pollReplanTriggers` — AI-off replan re-checks `dailyPlan` from `stepCursor`, never restarts fallback at step 1 | 6 | 8 |
| L14 | Two plan lists | CHANGE | `projects.js`, `needsBrain.js`, `ai/replanTriggers.js`, `ui/strategyHud.js` — single `dailyPlan` + `planSource` (`'ai' | 'fallback'`); dusk review & HUD read the same list | 24 | 18 |
| L15 | Switch counter changed meaning | KEEP | Kept (`needsBrain.js:recordTierSwitch` skips `INSTANT_PLANS`) | 0 | 0 |
| L16 | Death tag blind spot | CHANGE | `debug/deathTag.js:classifyDeathDetailed/classifyDeathCause`, `needsBrain.js`, `needsSteps.js`, `botManager.js` — added >12h critical hunger/thirst without eat/drink/harvest → `cause=bug reason=need_no_progress` (N7) | 6 | 22 |
| L17 | anomalyDetector | KEEP | Kept (`bots/anomalyDetector.js`) | 0 | 0 |

## 3. Verification of the 8 `16e0f73` KEEP Fixes (+ Earlier KEEP 1–20)
| # | `16e0f73` Fix | Status | How Kept / Covered |
|---|---|---|---|
| 1 | `ai/replanTriggers.js`: `if (botAiOn && bs.lastDawnPlanDay !== curDay) continue;` | **Kept as is** | Exact line preserved in `pollReplanTriggers`; works directly with N3/L9 waiting dawn plan (mid-day triggers wait until today's dawn plan fires). |
| 2 | `debug/worldCheckL3Brain.js` WC-L3-64 setup (`food` 12, `water_bottle` 6, needs 90) | **Kept as is** | Exact setup preserved verbatim in `checkL3AiProjectPlanMock`. |
| 3 | `bots/lookAround.js` `executeBuildingEnterArrival` low-need cancel marks house swept | **Covered by P23 / N3** | Widened in `lookAround.js:executeBuildingEnterArrival/advanceBuildingSweep/isSweepCancelled`: only T1 danger or T2 critical cancels a sweep (never `lowAt`), and any cancel marks the building swept. |
| 4 | `bots/goalLadder.js` `pickTier2Critical` critical thirst/hunger before heal unless heal item carried | **Covered by B22** | Preserved directly as the B22 ordering inside `goalLadder.js:pickTier2Critical`. |
| 5 | `bots/projects.js` `estimateSupplyDays` excludes empty/broken/locked containers | **Covered by N6** | `projects.js:estimateSupplyDays` counts only carried food/water, searched home base containers (excluding `empty`/`broken`/`locked`), and garden plots ripe within 24 game h; town containers no longer inflate runway. |
| 6 | `bots/goalCommit.js` moving T4 errand hold capped at 400 ticks | **Covered by N5** | Preserved as `NEED_ERRAND_MAX_TICKS = 400` in `goalCommit.js:isRunningNeedErrand`, checked in `goalLadder.js:pickTier3Safety` and `goalCommit.js:isCommitted`; T1 always breaks it. |
| 7 | `bots/needsBrain.js` 12 m interrupt rule gates T1 entries | **Covered by N1** | Single owner `dangerModel.js:evaluateDanger` enters T1 on bite, fresh zombie within `enterM: 12`, chaser targeting bot within `chaseEnterM: 20`, or indoor closed-door `escapeDoorThreatM` / LOS. |
| 8 | `data/settings.json` `fledTargetBlacklistSec: 1800` | **Covered by N2** | Unified into `brain.avoidSec: 1800` in `settings.json`, `config.js`, and `avoidList.js:avoid(..., 'fled')`. |

**Earlier KEEP 1–20:**
- **KEEP 1–19:** All preserved intact (`ensureWaterSlot` + comment, `tryCloseDoorSafe` + `doorCloseWaitUntil`, `canCloseDoor`, `pickTier3Safety` `config` destructure, `Number.isFinite(state?.projects?.recentWaveAtSec)`, fence settings `2 / 50 / 0.65`, `[death]` trace line append-only, `doors.length > 1` barricade rule, visual-only clutter, no forced unarmed fist-fight, WC-L3-57/58 `fire_axe` + `equipBest`, `FALLBACK_PLAN` exact order, strict plan order + `plan_skip`, exported no-op `setAiGoal`, per-bot AI settings & key redaction, neutral 8-section dawn prompt + 15-word `aiNote`, `strategyHud.js` pointed at `dailyPlan`/`planSource`, `deathTag.js` with N7 appended, Part 1 body fixes `ensureInsideDoorCentre` / safe `findFleeShelterTarget` sort / failed-only counters in N2 / indoor T1 gate in N1).
- **KEEP 20 (`staleT1Release` in `needsBrain.js`):** **Superseded on purpose** by N1 `src/bots/dangerModel.js:evaluateDanger` (`staleT1Sec = clockSec + staleExtraSec = 330 s`, same numbers, single owner of stale-T1 release).
- **Protected files (byte-identical / untouched):** `v2/src/bots/testScript.js`, `v2/src/record/recorder.js`, `v2/src/record/mp4Remux.js`, `v2/src/record/mp4Duration.js`, `v2/src/debug/worldCheckStep8.js`.

## 4. Brain File Line Counts Before (`16e0f73`) vs After (`v2.L3.15.0`)
Includes all `v2/src/bots/*.js` and `v2/src/ai/*.js`, excluding protected `v2/src/bots/testScript.js`.

| File | Before | After | Delta | Status |
|---|---:|---:|---:|---|
| `v2/src/ai/aiController.js` | 374 | 374 | +0 | UNCHANGED |
| `v2/src/ai/aiStats.js` | 239 | 239 | +0 | UNCHANGED |
| `v2/src/ai/goals.js` | 244 | 43 | -201 | CHANGED |
| `v2/src/ai/observe.js` | 130 | 130 | +0 | UNCHANGED |
| `v2/src/ai/prompt.js` | 188 | 148 | -40 | CHANGED |
| `v2/src/ai/providers.js` | 270 | 270 | +0 | UNCHANGED |
| `v2/src/ai/replanTriggers.js` | 277 | 275 | -2 | CHANGED |
| `v2/src/bots/aiGoalResolve.js` | 139 | 0 | -139 | DELETED |
| `v2/src/bots/animState.js` | 123 | 123 | +0 | UNCHANGED |
| `v2/src/bots/anomalyDetector.js` | 226 | 226 | +0 | UNCHANGED |
| `v2/src/bots/avoidList.js` | 0 | 155 | +155 | NEW |
| `v2/src/bots/botActions.js` | 392 | 392 | +0 | UNCHANGED |
| `v2/src/bots/botBody.js` | 323 | 323 | +0 | UNCHANGED |
| `v2/src/bots/botLog.js` | 359 | 363 | +4 | CHANGED |
| `v2/src/bots/botManager.js` | 369 | 370 | +1 | CHANGED |
| `v2/src/bots/buildFence.js` | 238 | 238 | +0 | UNCHANGED |
| `v2/src/bots/combat.js` | 160 | 160 | +0 | UNCHANGED |
| `v2/src/bots/dangerModel.js` | 0 | 230 | +230 | NEW |
| `v2/src/bots/equip.js` | 90 | 90 | +0 | UNCHANGED |
| `v2/src/bots/escapeExit.js` | 102 | 102 | +0 | UNCHANGED |
| `v2/src/bots/fallbackPlan.js` | 11 | 64 | +53 | CHANGED |
| `v2/src/bots/goalCommit.js` | 88 | 39 | -49 | CHANGED |
| `v2/src/bots/goalLadder.js` | 324 | 291 | -33 | CHANGED |
| `v2/src/bots/itemValue.js` | 261 | 198 | -63 | CHANGED |
| `v2/src/bots/lookAround.js` | 297 | 254 | -43 | CHANGED |
| `v2/src/bots/memory.js` | 390 | 390 | +0 | UNCHANGED |
| `v2/src/bots/needs.js` | 131 | 131 | +0 | UNCHANGED |
| `v2/src/bots/needsBrain.js` | 398 | 349 | -49 | CHANGED |
| `v2/src/bots/needsSteps.js` | 395 | 396 | +1 | CHANGED |
| `v2/src/bots/needsTargets.js` | 19 | 19 | +0 | UNCHANGED |
| `v2/src/bots/perceptionCache.js` | 101 | 101 | +0 | UNCHANGED |
| `v2/src/bots/placeRep.js` | 237 | 220 | -17 | CHANGED |
| `v2/src/bots/projects.js` | 382 | 394 | +12 | CHANGED |
| `v2/src/bots/rest.js` | 25 | 25 | +0 | UNCHANGED |
| `v2/src/bots/targetFinders.js` | 393 | 386 | -7 | CHANGED |
| **TOTAL** | **7695** | **7508** | **-187** | **NET SHORTER** |

## 5. World Checks Removed or Rewritten
| Check ID | File | Old Test | New Test / Removed | Why |
|---|---|---|---|---|
| `WC-L3-02` | `src/debug/worldCheckL3Step1.js` | Tested legacy `buildGoalMenu` target subset & chopped tree removal | **Removed** | `buildGoalMenu` deleted in L5 (old per-goal AI path removed). |
| `WC-L3-03` | `src/debug/worldCheckL3Step1.js` | Tested legacy `validateGoalReply` JSON menu validation | **Removed** | `validateGoalReply` deleted in L5 (project plan reply validation is tested in `WC-L3-10`, `WC-L3-15`, `WC-L3-64`). |
| `WC-L3-04` | `src/debug/worldCheckL3Step1.js` | Tested legacy `buildPrompt` + no key-like text + default `enabled: false` | **Rewritten** to run on `buildProjectPlanPrompt` (8 neutral sections, `KEY_LIKE_RE` check kept, default `enabled: false`) | `buildPrompt` deleted in L5; keeps the no-key check on the live dawn prompt. |
| `WC-L3-06` | `src/debug/worldCheckL3Step1.js` | Tested deleted `brain.fleeHideHoldSec` flee/hide hysteresis | **Rewritten** to test N1 `dangerModel` (enter <= 12 m, indoor hold <= 20 m inside `danger.clockSec`, clean exit + `[danger]` log) | `fleeHideHoldSec` deleted in N1/P12. |
| `WC-L3-23` | `src/debug/worldCheckL3Step3.js` | Compared `getProjectsState().aiPlan` across record & replay | **Updated** to compare `getProjectsState().dailyPlan` | Single plan list `dailyPlan` + `planSource` (N3/L14). |
| `WC-L3-30` | `src/debug/worldCheckL3Value.js` | Tested deleted T5 `lookAround` override inside unswept building | **Rewritten** to test P23/N3 arrival-only sweep on `gear_enter` (`<= gearTripMaxContainers`) + zombie `<= 8 m` cancels & marks building swept | T5 sweep override (A15) and hide-sweep (P25) deleted; sweeping is now arrival-only on `food_enter`/`gear_enter`. |
| `WC-L3-31` | `src/debug/worldCheckL3Value.js` | Checked hungry bot target + legacy `buildGoalMenu` eat entries | **Updated** to remove the deleted `buildGoalMenu` assertion; hungry bot furniture-over-car check unchanged | `buildGoalMenu` deleted in L5. |
| `WC-L3-37` | `src/debug/worldCheckL3Fix2.js` | Tested deleted `upgradeDone` / `upgradeFails` / `values.upgradeMaxFails` | **Rewritten** to test N2 `avoidList` (`avoid` and `recordFail` up to `brain.maxRetries`) dropping upgrade target | Old per-feature upgrade fail/done tables merged into N2 `avoidList.js` (P22). |
| `WC-L3-46` | `src/debug/worldCheckL3Ladder.js` | Read `brain.ladder.dangerClearSec` | **Updated** to read `brain.danger.clockSec` | N1 settings rename. |
| `WC-L3-47` | `src/debug/worldCheckL3Ladder.js` | Read `brain.ladder.threatFreshSec` | **Updated** to read `brain.danger.clockSec` | N1 settings rename. |
| `WC-L3-50` | `src/debug/worldCheckL3LadderHeavy.js` | Read `brain.ladder.dangerClearSec` | **Updated** to read `brain.danger.clockSec` (limit `clockSec + 60 = 360 s` and `<= 6 sw/hr` unchanged) | N1 settings rename. |
| `WC-L3-53` | `src/debug/worldCheckL3Garden.js` | Comment referenced `threatFreshSec` / `guardedGraceSec` | **Comment updated** to `danger.clockSec` (assertions unchanged) | N1/N2 settings rename. |
| `WC-L3-57` | `src/debug/worldCheckL3Brain.js` | Checked `pausedId` and waited `fleeCalmSec + dangerClearSec` | **Updated** to check `resumableStep.projectId` and wait `brain.danger.clockSec + 60` | L7 (`pausedId` → `resumableStep`) and N1 (`fleeCalmSec`/`dangerClearSec` → `danger.clockSec`). |
| `WC-L3-58` | `src/debug/worldCheckL3Brain.js` | Read deleted `brain.woodTarget` | **Updated** to test `woodBatchTarget - 3` vs `woodBatchTarget` | L1 deleted dead `brain.woodTarget`. |

## 6. Settings Names Deleted & Added (`data/settings.json` + `src/core/config.js`)
**Added:**
- `brain.danger.enterM` (`12`)
- `brain.danger.chaseEnterM` (`20`)
- `brain.danger.exitM` (`25`)
- `brain.danger.clockSec` (`300`)
- `brain.danger.indoorKeepM` (`20`)
- `brain.danger.staleExtraSec` (`30`)
- `brain.avoidSec` (`1800`)

**Deleted:**
- `brain.criticalBonus`, `brain.commitBonus`, `brain.woodWish`, `brain.woodTarget`, `brain.exploreBase`, `brain.blacklistGameMin`, `brain.fightBonusArmed`, `brain.gearUpWish`, `brain.buildFenceWish`, `brain.fleeHideHoldSec`, `brain.gearUpPriorityBonus`, `brain.gearUpExploreWish`, `brain.fleeCalmSec`
- `brain.ladder.hideSafeSweep`, `brain.ladder.dangerClearM`, `brain.ladder.dangerClearSec`, `brain.ladder.threatFreshSec`, `brain.ladder.memoryRouteSec`, `brain.ladder.guardedMemorySec`, `brain.ladder.guardedGraceSec`, `brain.ladder.fledTargetBlacklistSec`, `brain.ladder.failCooldownSec`, `brain.ladder.fleeMaxMoveRealSec`, `brain.ladder.fleeStuckRealSec`, `brain.ladder.staleT1Sec`, `brain.ladder.commitInterruptM`, `brain.ladder.indoorDangerKeepM`
- `projects.planSize`, `projects.commitBonus`, `projects.nearCompleteBonus`, `projects.nearCompleteStart`, `projects.importance`, `projects.urgency`
- `values.phases`, `values.waterZombieSafeTiles`, `values.upgradeMaxFails`
- `ai.maxCallsPerGameHour`, `ai.maxSilenceGameMin`, `ai.goalTtlGameSec`

## 7. Notes on `WC-L2-39` and `WC-L2-23`
- **`WC-L2-39` (hide → barricade seen window):** Fixed directly by N5. `goalCommit.js` no longer gates T1 goals (`isCommitted` returns `false` for tier 1 and `canInterrupt` returns `true` for tier 1), and `dangerModel.js` detects the zombie through the non-sight-blocking window via LOS, so the hiding bot steps straight from `hide_close` → `hide_barricade` → `hide_barricade_window` → `hide_here` without being blocked by the old 12 m commit gate.
- **`WC-L2-23` (`fear=100 flee=true closed=false why=door_closed`):** In `worldCheckL2Step4.js`, `bots.spawn()` spawns all 4 bots (`bot1..bot4`) at `maple_house`, and `bots.update(0.05, [z])` ticks all 4 bots each frame. `bot1` DOES flee indoors and successfully closes `door_maple_house` (which is why the diagnostic prints `why=door_closed`), then on the same or next tick one of `bot2..bot4` (unaware of the zombie outside) walks out through `door_maple_house` on its starting plan step and `botBody.js:stepMovement` auto-opens the door before `WC-L2-23` checks `isClosedDoor`. With N5 ungating T1, `bot1` can re-pick `hide_close` on rethink if the door is reopened; if a teammate still steps out on the same tick `WC-L2-23` checks, that multi-bot spawn contention inside `WC-L2-23` is the exact reason `why=door_closed` can still occur.
