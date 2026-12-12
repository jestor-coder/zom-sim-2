# Changelog — Zombie Sim v2 (`v2.L3.11`)

## v2.L3.11 — Layer 3 Ladder Brain Rewrite + WC-L3-25, pickUp & chopTree Fixes
- **Version bumped** to `v2.L3.11` (`src/version.js`, `data/settings.json`, `src/core/config.js`, fallback strings in `src/debug/worldCheck.js`, `src/bots/botLog.js`, `src/debug/worldCheckL3Step2.js`, `src/debug/worldCheckL3Step3.js`, `src/debug/worldCheckL3Value.js`, `src/debug/worldCheckL3Fix3.js`, `src/save/decisionLog.js`, `src/save/runSave.js`, `CHANGELOG.md`).
- **Fixed 5-Tier Priority Ladder (`src/bots/targetFinders.js`, `src/bots/goalLadder.js`, `src/bots/needsTargets.js`, `src/bots/needsBrain.js`, `src/ai/aiController.js`, `src/bots/botActions.js`, `src/render/botAnimator.js`, `data/settings.json`, `src/core/config.js`):**
  - Replaced the single shared score contest with a fixed priority ladder (`T1 Danger` -> `T2 Critical Needs` -> `T3 Safety & Rest` -> `T4 Normal Needs` -> `T5 Progress`), removing all cross-tier magic scores (`150`, `135`, `70`, `64`, `62`, `52`, `+5`/`+40` hacks, and all cross-tier `criticalBonus`/`fightBonusArmed` reads; both keys remain in `settings.json` for backward compatibility). Scores now compare siblings strictly within the same tier; `getGoal()` exposes `tier`, every `goal` log line carries `[T1]`–`[T5]`, the AI goal resolves strictly inside `T5`, and `aiController.js` checks `curGoal.tier <= 2` alongside the L3.2 reflex gate.
  - Split `needsTargets.js` into `src/bots/targetFinders.js` (pure memory-only lookups), `src/bots/goalLadder.js` (five tier pickers), and a thin compatibility barrel `src/bots/needsTargets.js`; thinned `needsBrain.js` into a strict tier-preemption gate with per-hour `tierSwitches` tracking and `brain.ladder` settings.
  - **Overrides applied:** (1) Fear alone no longer enters or holds `T1` — `T1` exits once no zombie is seen or heard within `dangerClearM` (`25 m`) for `dangerClearSec` (`60 s`) via `state.lastDangerSeenSec`, and `recentlyBitten` only boosts `T1` alongside a fresh threat or on the bite tick; (2) Only fresh zombie memories (`<= threatFreshSec: 30 s`) trigger `T1`, while long-age memories (`memoryRouteSec: 600 s`) remain for routing/avoidance; (3) Added `useBandage` (`bots.bandageHealHp: 30`, logged in `botLog.js`, reusing the `Yes` clip in `botAnimator.js`) with `HP <= hpCriticalAt (25)` handled first in `T2` and `HP < hpLowAt (60)` in `T4` when a bandage is carried or remembered; (4) Added `T3` night `shelter` (`shelterHour: 19`, `shelterLeadHours: 1`) sending outdoor bots into the nearest safe building to close and barricade the door (with `T5` `shelter_wait` keeping sheltered bots safely indoors until dawn); (5) Added `WC-L3-43..50`.
- **C1. `WC-L3-25` (`STUCK=3 PATH_FAIL=13` on seed 2662) — `src/bots/goalLadder.js`, `needsBrain.js`, `needsSteps.js`, `botLog.js`, `src/debug/failTrace.js`, `worldCheckL3Step3Heavy.js`:**
  - *Root cause:* Stale 600 s zombie memories and fear-only `hide` trapped bots indoors for hours, while `canFight` / `executeFightStep` targeted zombies behind walls/barricaded doors without checking LOS or adjacent pathability and the capped 1000-entry log evicted early `stuck`/`moveTo FAIL` records before `failTrace.js` ran.
  - *Fix:* Enforced `threatFreshSec` (`30 s`) + `dangerClearSec` (`60 s`), verified reachability/LOS in `canFight` and every ladder tier before returning an IP, kept a dedicated `failEvents` ring in `botLog.js` (`getFailureEntries()`), added a `failure lines` block plus `[T1..T5]` / `HP=` hourly fields to `failTrace.js`, and wired `WC-L3-25` to focus bots from `getFailureEntries()` so both the root path/stuck causes are removed and any future failure is fully exposed.
- **C2. `pickUp` 26 fails with hidden reasons — `src/bots/needsSteps.js`, `lookAround.js`, `botLog.js`, `anomalyDetector.js`:**
  - *Root cause:* `search_eat` in `needsSteps.js` called `pickUp` for `'food'` without calling `makeRoomFor` first (failing with `inventory_full` and blacklisting the food container after `maxRetries`), while `stockUpContainer` and `lookAround.js` broke out of their loops before logging failed `pickUp` results.
  - *Fix:* Called `makeRoomFor` before `search_eat`'s food `pickUp`, prevented `inventory_full` from blacklisting containers, logged every failed `pickUp` in `stockUpContainer` and `lookAround.js` (checking live contents first), and added a `--- Action fails by reason ---` section (by reason + top 3 targets) for every action with `FAIL > 0` in the Download Log.
- **C3. `chopTree` 7 fails & 4 `AIR_ACTION already_chopped` — `src/bots/needsSteps.js`, `botManager.js`:**
  - *Root cause:* When one bot chopped a tree, other bots kept that tree as `'intact'` in memory, walked to the stump, and called `chopTree`, triggering `already_chopped` and `AIR_ACTION`.
  - *Fix:* `chop` arrival in `needsSteps.js` now rescans and checks whether the tree is already chopped before calling `chopTree` (updating memory to `stump`/`chopped` and blacklisting silently without logging a failed chop), and `botManager.js` `handleNoise` updates hearing bots' memory of dead trees within `3.5 m` of a heard `chop` noise.
- **New World Checks (`src/debug/worldCheckL3Ladder.js`, `worldCheckL3LadderHeavy.js`, `heavyChecks.js`, `worldCheck.js`):** Added light startup checks `WC-L3-43`–`WC-L3-49` and heavy 3-day check `WC-L3-50` (`<= 6` tier switches/hr & 0 stale `T1` holds, with `focusBotIds` fail trace on failure).

## v2.L3.10 — Layer 3 Fix Round 3: Armed Combat, Proactive Safe Rest, Direct Water Drinking, MoveTo Failure Diagnostics & WC-L3-19/25/36 Fixes
- **Version bumped** to `v2.L3.10` (`src/version.js`, `data/settings.json`, `src/core/config.js`, fallback strings in `src/debug/worldCheck.js`, `src/bots/botLog.js`, `src/debug/worldCheckL3Step2.js`, `src/debug/worldCheckL3Step3.js`, `src/debug/worldCheckL3Value.js`, `src/save/decisionLog.js`, `src/save/runSave.js`, `CHANGELOG.md`).
- **1. Armed bots didn't fight (`WC-L3-38`) — `src/bots/needsTargets.js`, `needsBrain.js`, `needsSteps.js`, `data/settings.json`, `src/core/config.js`:**
  - *Root cause:* `scoreAndPickGoal` only allowed `fight` within `12 m` against `<= 2` zombies at `hp > 35` and `needsBrain.js` skipped early rethink while fleeing, so a gun-armed bot facing zombies at `12–25 m`, 3+ zombies, or bites while fleeing stayed locked in `flee` and flip-flopped `gatherWood <-> flee` at fear 100.
  - *Fix:* Armed bots holding a useful weapon (`brain.fightMinWeaponValue: 2`) now fight within gun `combat.weapons.<gun>.rangeM` (up to `brain.gunFightMaxZombies: 3`, or `brain.meleeFightMaxZombies: 1` for melee) and immediately turn and shoot when bitten (`brain.fightWhenBittenSec: 720`); added `brain.fleeCalmSec` (`600`) hysteresis to stop `gatherWood <-> flee` flip-flops while unarmed bots still strictly flee/hide.
- **2. Exhaustion collapse (`WC-L3-39`, `WC-L3-42`) — `src/bots/needsTargets.js`, `needsBrain.js`, `lookAround.js`, `placeRep.js`, `data/settings.json`, `src/core/config.js`:**
  - *Root cause:* `rest` was never considered above `energy 30`, scored up to `127` at critical energy (beating `flee` under attack), never interrupted on a bite/threat, and lost out to high L3.9 looting scores (`lookAroundGoalScore: 44`, `gearTripGoalScore: 58`, `upgradeGear` up to `62`).
  - *Fix:* Blocked `rest` whenever a zombie threatens or attacks and interrupted active `resting` immediately on bite or threat; added proactive safe-shelter rest (`brain.restProactiveAt: 45`, `brain.restProactiveAtNight: 60`), lowered `lookAroundGoalScore` (`38`) / `gearTripGoalScore` (`48`) / `upgradeGear` cap (`48`), cancelled sweeps when any need drops below `lowAt`, and gated new night loot trips behind `values.nightNoNewLoot: true`.
- **3. Thirsty bot searched cars/drops instead of drinking (`WC-L3-40`) — `src/bots/botActions.js`, `needsTargets.js`, `needsSteps.js`, `itemValue.js`, `data/settings.json`, `src/core/config.js`:**
  - *Root cause:* `scoreAndPickGoal` only checked known water sources when the bot carried an `empty_bottle`, so a bot that had dropped its bottle during a pack swap skipped ponds/wells and searched cars and floor drops while dying of thirst.
  - *Fix:* Added `drinkFromSource` (`values.drinkDirectFromSource: true`, `values.drinkDirectThirst: 40`) so thirsty bots with no empty bottle walk to the nearest known safe water source and drink directly, and protected the last `food` and last `empty_bottle` (unless carrying water) in `pickLowestValueDrop`.
- **4. 169 `moveTo` fails with no details (`WC-L3-41`, `WC-L3-25`) — `src/bots/botLog.js`, `anomalyDetector.js`, `botBody.js`, `botManager.js`, `needsTargets.js`, `needsBrain.js`, `needsSteps.js`, `lookAround.js`, `data/settings.json`:**
  - *Root cause:* `botBody.js` only checked `wp` (never `curTile`) for `isClosedDoor`, trapping any bot standing on a doorway tile when another bot closed the door behind it, while `hide`/`rest`/`flee` reused unverified or locked door IPs; `botLog.js` also omitted from/to tiles, target IDs, and goal names on `moveTo FAIL` lines and lacked a by-reason summary.
  - *Fix:* Auto-open closed doors on `curTile` as well as `wp` and center on `curTile` during corner-snag repaths in `botBody.js`; verified `!locked` and `isReachable` on `hide`/`rest`/`flee`/`breakOut`; logged every `moveTo FAIL` with `bot`, `target`, `(from)->(to)`, `reason`, and `goal` (rate-limited by `debug.moveFailLogMax: 80` while preserving full totals) and added `PATH_FAIL by reason:` and `PATH_FAIL top targets:` to `--- Anomalies ---`.
- **5. World Checks `WC-L3-19`, `WC-L3-25`, `WC-L3-36` & `WC-L2-25` — `src/bots/needsSteps.js`, `lookAround.js`, `needsBrain.js`:**
  - *Root cause (`WC-L3-19`):* Raising `lookAroundGoalScore` let a teammate inside `maple_house` hoard all 4 `fire_axe`s at once, and pack-full single-item drops in `makeRoomByValueIfFull` / `lookAround.js` dropped one unit from a stack without freeing a slot. *Fix:* Added shared dry-run `makeRoomFor` loop (preserving `ensureWaterSlot`'s exact guarantees) and capped duplicate weapon/armour/tool pickups to 1 copy per carried type.
  - *Root cause (`WC-L3-36`):* Real bug in `needsBrain.js` (test unchanged): `rethinkTimer <= 0` ran before `executeHidingStep`, so a hiding bot carrying a water bottle switched to `drinkWater` and cleared its `hide` goal instead of drinking in place. *Fix:* Hiding bots now drink/eat carried critical water/food in place before rethink.
  - *`WC-L3-25` & `WC-L2-25`:* `WC-L3-25` recovers via the doorway/pathing fixes above; `WC-L2-25` remains passing.
- **New World Checks (`src/debug/worldCheckL3Fix3.js`, `worldCheckL3Fix3Heavy.js`, `heavyChecks.js`, `worldCheck.js`):** Added light checks `WC-L3-38`–`WC-L3-41` and heavy 5-day check `WC-L3-42` (seed 1337, AI off, `focusBotIds` fail trace on failure).

## v2.L3.9 — Layer 3 Fix Round 2: Police Sweep on Arrival, Water Carrying, Hide Critical-Need Break, Upgrade Loop Guard, Safe-Hide Look-Around & Test/Trace Fixes
- **Version bumped** to `v2.L3.9` (`src/version.js`, `data/settings.json`, `src/core/config.js`, fallback strings in `src/debug/worldCheck.js`, `src/bots/botLog.js`, `src/debug/worldCheckL3Step2.js`, `src/debug/worldCheckL3Step3.js`, `src/debug/worldCheckL3Value.js`, `src/save/decisionLog.js`, `src/save/runSave.js`, `CHANGELOG.md`).
- **1. Police trip stopped at the door (`WC-L2-17`, `WC-L3-25`, `WC-L3-34`) — `src/bots/lookAround.js`, `needsSteps.js`, `placeRep.js`, `needsTargets.js`, `needsBrain.js`:**
  - *Root cause:* On `gear_enter` / `food_enter` arrival, `needsSteps.js` only ran `memory.scan` + `clearGoal`, leaving the building unswept so `findBestUpgradeTarget` immediately re-picked `gear_enter` (score ~57 > `lookAround` 36) on the exact door tile the bot was already standing on, idling there for hours.
  - *Fix:* `gear_enter` / `food_enter` arrival now calls `executeBuildingEnterArrival` to scan the room, immediately sweep containers highest expected value first (`values.gearTripMaxContainers: 6`, `gearTripGoalScore: 58`, `gearTripMaxGameSec: 7200`), and mark the building swept (aborted if a zombie is within `8 m`, or dropped cleanly if unreachable); `findBestUpgradeTarget` and `findGearContainerTarget` never re-target a building the bot is already inside.
- **2. No water carrying (`WC-L3-35`, `WC-L3-33`) — `src/bots/botActions.js`, `needsSteps.js`, `needsTargets.js`, `itemValue.js`:**
  - *Root cause:* `fill_drink` only called `fillWater` once and immediately drank that single bottle (and when an 8-slot pack held stacked empty bottles with 0 filled bottles, `fillWater` failed with `inventory_full`), leaving bots carrying 7–8 empty bottles and walking repeatedly to the zombie-heavy grocery water filter.
  - *Fix:* Kept `fillWater` compatible and added `fillAllBottles`; `fill_drink` frees a slot if needed, fills, drinks, and fills remaining empty bottles up to `values.waterCarryMax` (`4`; `0` = old behaviour); `pickLowestValueDrop` keeps the last `values.waterKeepMin` (`2`) filled bottles; `findWaterTarget` penalises sources with a remembered zombie within `values.waterZombieSafeTiles` (`10`) tiles when another known source exists.
- **3. Hide beat critical thirst/hunger (`WC-L3-36`) — `src/bots/needsTargets.js`, `needsBrain.js`, `needsSteps.js`, `data/settings.json`:**
  - *Root cause:* `hide` scored `fear + criticalBonus + 5` (plus `commitBonus`) and `step === 'hiding'` only ended when `fear <= lowAt`, so a high-fear bot stayed hiding even as thirst/hunger dropped to critical with no zombie nearby.
  - *Fix:* Added `brain.hideBreakNeedAt` (`10`), `brain.hideBreakSafeM` (`12`), and `brain.hideBreakRecentSec` (`120`); a hiding bot now drinks/eats carried water/food in place first, or breaks hide for water/food when no zombie is visible or remembered within `hideBreakSafeM`, while staying in hide whenever a zombie is in view (preserving `fleeHideHoldSec` and escape-exit holds).
- **4. `upgradeGear` target loop (`WC-L3-37`) — `src/bots/placeRep.js`, `needsSteps.js`, `needsBrain.js`, `data/settings.json`:**
  - *Root cause:* `gear_search` only blacklisted targets for 60 game minutes while searched containers with leftover items stayed in `body.memory.contents`, so `findBestUpgradeTarget` re-picked the same container every hour with no failure or walk-time cap.
  - *Fix:* Added per-run `state.upgradeDone`, `state.upgradeFails` (`values.upgradeMaxFails: 2`), and `state.upgradeWalkSec` (`values.upgradeTargetMaxGameSec: 18000`); once searched, failed `upgradeMaxFails` times, or timed out walking, an upgrade target is dropped for the rest of the run.
- **5. Look-around not run during hide (`WC-L3-30`) — `src/bots/lookAround.js`, `needsTargets.js`, `needsSteps.js`, `data/settings.json`:**
  - *Root cause:* `values.lookAroundGoalScore` (`36`) lost to `settle`-phase `gatherWood` (`37.5`) and `hide` (`75+`), and `lookAroundMaxGameSec` (`600` = 1.67 real s) expired before a bot could walk across a room.
  - *Fix:* Raised `lookAroundGoalScore` (`44`) and `lookAroundMaxGameSec` (`5400`), scanned 3 indoor room angles via real LOS, and allowed safe hiding bots with no perceived threat and no zombie within `8 m` to run the existing `lookAround` sweep (cap 4 containers, immediate abort on threat).
- **6. `WC-L2-15` test clash — `src/debug/worldCheckL2Step3.js`:**
  - *Root cause:* Phase 2 picked the first lootable container (`car_01`) which rolled no food and was tagged `'nofood'`, so `findFoodContainerTarget` skipped it and fell back to `food_enter`.
  - *Fix:* `checkL2HungryExploreThenSearch` clears carried food before Phase 2 and picks an unlocked container that actually holds food so the hungry bot searches it directly.
- **7. `WC-L2-25` recovery:** No code change required; `WC-L2-25` re-runs `WC-L2-14..18` and recovers automatically with fixes 1 and 6.
- **8. `WC-L3-33` & `WC-L3-25` trace focus — `src/debug/worldCheckL3ValueHeavy.js`, `worldCheckL3Step3Heavy.js`:**
  - *Root cause:* `WC-L3-33` called `trace.buildTrace()` without `focusBotIds`, so the 400-line trace dumped `bot1` first and truncated before the failing `bot2`.
  - *Fix:* Both heavy checks now pass `focusBotIds` for the exact failing bot(s) (bad-death bots, first dead bot, or highest-anomaly / worst-needs bot).
- **World Check (`src/debug/worldCheckL3Fix2.js`, `worldCheck.js`):** Added light startup checks `WC-L3-34`–`WC-L3-37`.

## v2.L3.8 — Layer 3 Value Step: Item Values, Place Reputation, Day Phases, Look-Around, Hungry-Search Fix & Gliding Fix
- **Version bumped** to `v2.L3.8` (`src/version.js`, `data/settings.json`, `src/core/config.js`, fallback strings in `src/debug/worldCheck.js`, `src/bots/botLog.js`, `src/debug/worldCheckL3Step2.js`, `src/debug/worldCheckL3Step3.js`, `src/save/decisionLog.js`, `src/save/runSave.js`, `CHANGELOG.md`).
- **Hungry/thirsty search root cause & fix (`src/bots/memory.js`, `needsTargets.js`, `needsSteps.js`, `src/ai/observe.js`, `src/ai/goals.js`):**
  - *Root cause:* `furnishing.js` places `furniture` as the first tag on every furniture object and `memory.js` stored `kind = tags[0]` (`'furniture'`), which `goals.js` `CONTAINER_KINDS` did not match, while `memory.js` also marked vehicles `'has_loot'` whenever non-food remained (overwriting `'nofood'` every 30 s scan) and `observe.js` let non-lootable beds/benches/windows crowd out food containers in its 20-entry slice.
  - *Fix:* `memory.js` now tags lootable furniture with its container kind (`fridge`/`cupboard`/`shelf`/`crate`/`locker`/etc.) and marks vehicles `'nofood'` when only non-food remains; `findFoodContainerTarget` and `goals.js` rank unsearched reachable containers by food `placeRep` × distance (fridges/grocery/diner/cafe first, never revisiting searched-empty containers), with a `food_enter` / `search_drink` fallback and `foodMenuTopK` preserved in `observe.js`.
- **Gliding visual bug root cause & fix (`src/bots/animState.js`, `src/render/botAnimator.js`, `src/render/botRenderer.js`, `src/bots/botLog.js`, `src/main.js`):**
  - *Root cause:* `botAnimator.js` defaulted `clampWhenFinished` to `true` on every one-shot (including `Jump` during `bot.vault` with `returnToIdle: false` and melee attacks), never stopped lingering third actions on rapid 2x-speed transitions, and skipped restarting `walk`/`run` when a fading action still reported `isRunning()`.
  - *Fix:* Only `death` clamps on finish now; `botAnimator.js` stops stale actions, clears fading/warping, avoids cross-fading from paused/clamped clips, and adds a timer-based one-shot completion fallback; extracted pure `decideBotAnim()` in `animState.js` so moving bots always resume `walk`/`run` after vault/attack; added `anim=<name> oneShot=yes|no` to Download Log `--- Animations ---`.
- **Data-driven Value System (`data/settings.json -> values`, `src/bots/itemValue.js`, `src/bots/placeRep.js`, `src/bots/lookAround.js`, `needsTargets.js`, `needsSteps.js`, `needsBrain.js`, `botManager.js`, `src/ai/observe.js`, `src/ai/prompt.js`):**
  - Added `valueNow`, `bestWeaponValue`, `upgradeGap`, `pickLowestValueDrop` (data-driven full-pack swaps replacing fixed drop lists), and pure Layer 4 helper `keepOrGive`.
  - Seeded local town landmark locations & reputation at spawn (`seedLocalTownKnowledge`, zero container contents), day phases (`settle` D1–2, `upgrade` D3–5, `expand` D6+), phase-scaled `upgradeGear` (police first, army later; unarmed bots keep `gearUp`), safe indoor `// === LOOK_AROUND ===` room sweep (capped at 4 containers & time cap, aborted within `8 m` of zombies), and one-line `values:` summary in `observe.js` / `prompt.js`.
- **World Check (`src/debug/worldCheckL3Value.js`, `worldCheckL3ValueHeavy.js`, `heavyChecks.js`, `worldCheck.js`):** Added light startup checks `WC-L3-27`–`WC-L3-32` and heavy 5-day check `WC-L3-33` behind "Run heavy checks".

## v2.L3.7 — Layer 3 Fix Round 1: Weapons Priority (`WC-L3-19`), Escape Window Hold (`WC-L3-20`) & Explore Ping-Pong (`WC-L3-26`)
- **Version bumped** to `v2.L3.7` (`src/version.js`, `data/settings.json`, `src/core/config.js`, and fallback strings in `src/debug/worldCheck.js`, `src/bots/botLog.js`, `src/debug/worldCheckL3Step2.js`, `src/debug/worldCheckL3Step3.js`, `src/save/decisionLog.js`, `src/save/runSave.js`, `CHANGELOG.md`).
- **Weapons pickup & Day 1–2 arming fix (`data/settings.json`, `src/core/config.js`, `src/bots/needsBrain.js`, `needsTargets.js`, `needsSteps.js`, `src/debug/worldCheckL3Step3.js`):**
  - *Root cause:* `brain.gearUpWish` (`20`) was lower than both `brain.woodWish` (`25`) and `brain.buildFenceWish` (`28`), so unarmed bots saw choppable trees through Maple House windows (both in `WC-L3-19` and in live runs) and stayed locked in a `gatherWood (25) <-> buildFence (28)` loop around base until Day 4 instead of looting nearby weapon containers or exploring into town.
  - *Fix:* Raised `brain.gearUpWish` to `30` (with `+10` priority bonus for Police Station / Hardware Store / Auto Garage), added `brain.gearUpExploreWish` (`29`) so unarmed bots with no unsearched remembered container explore buildings instead of chopping wood indefinitely, freed an expendable slot for matching gun ammo too when the 8-slot pack is full, and aligned `WC-L3-19`'s scan timestamps and multi-bot axe supply.
- **Indoor alternate-exit escape fix (`src/bots/needsBrain.js`):**
  - *Root cause:* When an indoor bot started `flee_escape_window` (or `flee_escape_door`) at `< 3.5 m` from a zombie blocking the door, walking ~1 m toward the back window pushed `threat.dist > 3.5 m` before the bot reached the window, so the next rethink (~0.35 s later, after `fleeHideHoldSec` expired) switched the bot back to `hide_here` mid-room and aborted the escape.
  - *Fix:* Held active `flee_escape_door` and `flee_escape_window` plans against switching to `hide` while moving to the exit so the bot reaches the window/door, breaks it if intact, and climbs outside (leaving the hide branch condition, flee angles, hysteresis, fight logic, L3.5 flee rules, and L3.3 breakout untouched).
- **Explore ping-pong fix (`data/settings.json`, `src/core/config.js`, `src/bots/needsBrain.js`, `needsTargets.js`, `src/debug/worldCheckL3Step3.js`):** Added `brain.exploreMinTiles` (`4`) in `pickExploreTile` (replacing the 1–2 tile fallback that bounced `bot4` between neighbouring indoor tiles) and allowed calm, threat-free bots sealed behind their own barricaded door to break out; added light check `WC-L3-26`.

## v2.L3.6 — Layer 3 Step 3: Run Saves, `?replay=`, AI Debug Prompts/Needs, Weapons Fix & Alternate-Exit Escape
- **Version bumped** to `v2.L3.6` (`src/version.js`, `data/settings.json`, `src/core/config.js`, fallback strings in `src/debug/worldCheck.js`, `src/bots/botLog.js`, `src/debug/worldCheckL3Step2.js`, `CHANGELOG.md`).
- **Weapons bug root cause & fix (`src/bots/needsBrain.js`, `needsTargets.js`, `needsSteps.js`, `memory.js`):**
  - *Root cause:* Containers searched during `gearUp` were only marked `empty` if zero items remained, so leftover non-combat items (bandages, flashlights, empty bottles, building materials) kept them lootable while the 60-minute retry blacklist expired every game hour — causing unarmed bots to loop `gearUp (weapon 0)` on the same nearby weaponless containers forever instead of exploring out to Police Station, Hardware Store, or Auto Garage. Additionally, `findGearContainerTarget` always searched mundane containers before entering remembered priority weapon buildings (`gear_enter`), and `memory.js` never marked emptied vehicles as `empty`.
  - *Fix:* Track `state.gearSearched` on `needsBrain` once a container has no remaining combat loot; prioritize `prio === 0` containers and `gear_enter` priority buildings (including `garage`, facing the room before scanning, with `+gearUpPriorityBonus`) before mundane containers; mark empty vehicles `'empty'` in `memory.js`; free 1 expendable slot if an unarmed bot's 8-slot pack is full when picking up a weapon.
- **Escape through another door or window (`src/bots/escapeExit.js`, `needsTargets.js`, `needsSteps.js`, `needsBrain.js`):** Added `// === ESCAPE_OTHER_EXIT ===`: when indoors and fleeing with the door blocked or within `settings.brain.escapeDoorThreatM` (`4.5 m`) of the threat, leaves via another usable door of that building first, or breaks and climbs a reachable window leading outside away from the zombie. Preserved flee angles, hide branch, fight logic, L3.5 flee spot rules, and L3.3 breakout.
- **AI DEBUG needs & last 3 full prompts (`src/ai/aiStats.js`, `src/ai/aiController.js`, `data/settings.json`):** Added per-decision top-3 needs urgency, `hp`, held weapon, `indoors`, nearest threat distance, and previous goal to `SENT`/`REPLY`/`FALLBACK` lines, plus `== LAST 3 FULL SENT PROMPTS ==` capped at `settings.debug.aiPromptMaxChars` (`3000`) and redacted.
- **Run saves & `?replay=` (`src/save/runSave.js`, `decisionLog.js`, `replay.js`, `saveWiring.js`, `src/ui/aiModal.js`, `src/ui/hud.js`, `src/bots/botManager.js`, `src/zombies/zombieManager.js`, `src/main.js`):** Saves world + bots + zombies + clock + seed + decision log (zero keys, zero AI settings) to IndexedDB (localStorage fallback) after every resolved AI decision and every `settings.save.everyRealSec` (`30 s`). Added "Download save", "Load save", "Resume last save" (never auto-loads on startup), "Download replay log", and `?replay=<file|last>` zero-API playback at any speed.
- **World Check (`src/debug/worldCheckL3Step3.js`, `worldCheckL3Step3Heavy.js`, `heavyChecks.js`, `worldCheck.js`):** Added light startup checks `WC-L3-19`–`WC-L3-24` and heavy `WC-L3-25` behind "Run heavy checks".

## v2.L3.5 — Fix: flee picks a real safe spot (and the L3.4 cornered fist-fight is removed)
- **Root cause:** `findFleeShelterTarget` could return the bot's own house door whose inside tile was the bot's own tile, so `startGoal` "arrived" with no `moveTo`, turned into `hide` and stood still while the zombie walked in.
- **Flee spot filter (`src/bots/needsTargets.js`, `isFleeSpotOk`):** door shelters and flee-angle tiles are rejected if within 1.5 m of the bot, nearer the zombie than the bot, or with the zombie on the way. If no flee angle is valid, `pickFarthestTile` sends the bot to the reachable tile farthest from the zombie (never stands still). A running flee keeps its current spot while it stays valid (no flip-flop between two spots).
- **Reverted the v2.L3.4 cornered fight** (`cornered` flag, score-200 forced fist-fight, hp bypass in the no-escape fallback, fight-step <2 m disengage): fight logic is exactly as in v2.L3.3. The flee angles, hide branch, fight-vs-flee check, fleeHideHoldSec hysteresis and the L3.3 breakout are unchanged.

## v2.L3.4 — Fix: cornered survivors fight back
- **Cornered fix (`src/bots/needsTargets.js`, `src/bots/needsSteps.js`):** an indoor survivor with a zombie within 2 m used to re-pick `flee`/`hide` (the door's exit tile was its own tile, so no `moveTo` ever followed) and stood still until bitten to death; unarmed bots never fought. Now indoors + zombie in bite reach = `fight` (score 200, fists allowed, even at low hp), and the fight step no longer disengages at low hp while the zombie is in reach. Outdoor flee is unchanged; a no-escape flee also falls back to fighting when the zombie is in reach.

## v2.L3.3 — Fixes: Groq model + break out of own barricade
- **Groq default model** changed to `qwen/qwen3.8-27b` (Groq removed `llama-3.3-70b-versatile`, which caused http_400 fallbacks).
- **Sealed-in fix (`src/bots/needsTargets.js`, `src/bots/needsSteps.js`):** a hiding bot that barricaded its own door could never leave, so with low thirst/hunger and no reachable target it looped `explore` + `path_blocked` all night. Added `breakOutGoal()` (indoors + barricaded door + nothing reachable → `breakOut` to inside of that door) and a `break_out` arrival step that calls `breakDoor`.

## v2.L3.2 — Layer 3 Step 2: Real AI Provider Calls, Decision Points, Fallback & Counters
- **Version bumped** to `v2.L3.2` (`src/version.js`, `data/settings.json`, `src/core/config.js`, fallback strings in `src/debug/worldCheck.js` and `src/bots/botLog.js`, `CHANGELOG.md`).
- **Provider calls (`src/ai/providers.js`, `data/settings.json`):** Added OpenAI-compatible `callProvider` and `testConnection` with a hard allowlist limited strictly to the two official DeepSeek and Groq endpoints, header-only `Authorization: Bearer` auth, `AbortController` timeout (`15000 ms`), token usage parsing, and key-free error mapping (`auth_failed`, `out_of_credits`, `rate_limited` + `Retry-After`, `timeout`, `network_error`, `empty_reply`, `http_<status>`). Set default provider to `groq` (AI stays OFF by default).
- **Decision points, rate limits & fallback (`src/ai/aiController.js`, `src/bots/aiGoalResolve.js`, `src/bots/needsBrain.js`, `src/bots/botManager.js`, `src/main.js`):** Added `createAiController` firing only at decision points (goal finished/idle, new threat in memory, `maxSilenceGameMin: 60` quiet timer), with 1 request in flight, `minGapRealSec: 20`, `maxCallsPerGameHour: 6`, reflex/critical-need guards, reply-time menu re-validation, `// === AI_GOAL_HOOK ===` (`setAiGoal`, TTL `goalTtlGameSec: 600`) reusing `needsTargets.js` resolution, 429 exponential backoff + `Retry-After`, 401/402 pause (`paused_auth` / `paused_credits`), and capped decision log (`getDecisionLog()`).
- **Counters, key redaction, modal, HUD & Download Log (`src/ai/aiStats.js`, `src/ui/aiModal.js`, `src/ui/hud.js`, `src/ui/botPanel.js`, `src/bots/botLog.js`):** Added `redact()` + counters + capped log + `== AI DEBUG ==` section after Anomalies in Download Log (1 line when never enabled, zero keys), "Test connection" button + read-only stats block + privacy note in the 🔑 AI modal, and compact normal-flow HUD AI status line when AI is enabled.
- **World Check (`src/debug/worldCheckL3Step2.js`, `src/debug/worldCheckL3Step2Heavy.js`, `src/debug/heavyChecks.js`, `src/debug/worldCheck.js`):** Added mocked-fetch startup checks `WC-L3-08`–`WC-L3-17` and heavy 1-day mock-AI run `WC-L3-18` behind "Run heavy checks".

## v2.L3.1 — Layer 3 Step 1: AI Foundation (No Network Calls), Flee/Hide Hysteresis & Fail Traces
- **Version bumped** to `v2.L3.1` (`src/version.js`, `data/settings.json`, `src/core/config.js`, fallback strings in `src/debug/worldCheck.js` and `src/bots/botLog.js`, `CHANGELOG.md`).
- **🔑 AI modal & local settings (`src/ui/aiModal.js`, `src/ui/hud.js`, `src/main.js`):** Added normal-flow `🔑 AI` HUD button opening a local-only settings modal saved under `localStorage['zombieSim_aiSettings_v1']` (`enabled: false` default, DeepSeek/Groq choices, model, single `aiBotId`, masked password key field with Clear key, and on-demand "Show AI prompt" preview). Zero network calls and zero behaviour change in this step.
- **Perception/memory AI foundation (`src/ai/observe.js`, `src/ai/goals.js`, `src/ai/prompt.js`, `data/settings.json`):** Added pure `buildObservation` (strictly body state + clock + `body.memory.recall`, capped by `settings.ai.maxRemembered: 20` and `maxNoises: 5`), `buildGoalMenu` + non-throwing `validateGoalReply` (observed targets only), and key-free `buildPrompt`.
- **Flee/hide hysteresis (`src/bots/needsBrain.js`, `data/settings.json`):** Added `// === FLEE_HIDE_HYSTERESIS ===` holding `flee` or `hide` for at least `settings.brain.fleeHideHoldSec` (`20` game-seconds) before switching to the other while the threat remains and the goal is active.
- **Fail traces in Download Log (`src/debug/failTrace.js`, `src/debug/worldCheckHelpers.js`, `src/bots/botLog.js`, `src/ui/botPanel.js`, `src/debug/worldCheck.js`, `worldCheckL2Step3..6.js`, `headlessRun.js`):** Failed World Checks now append capped (`settings.debug.failTraceMaxLines: 400`) `== FAIL TRACE <WC id> ==` sections with hourly samples and last 30 bot-log entries to Download Log and World Check reports (zero overhead on PASS, zero keys).
- **World Check (`src/debug/worldCheckL3Step1.js`, `src/debug/worldCheck.js`):** Added light startup checks `WC-L3-01`–`WC-L3-07`.

## v2.L2.18 — WC-L2-17 starvation fix
- **Memory (`src/bots/memory.js`, `src/bots/needsSteps.js`, `src/bots/needsTargets.js`):** containers with loot but no food are remembered as `nofood`; `findFoodContainerTarget` skips them, so a hungry bot explores for new food instead of re-searching the same no-food containers (bot4 starved 8.9h since Step 6). WC-L2-17 now zeroH=0.0h.
- **Overlay (`src/render/debugAgentOverlay.js`):** `nofood` pins stay yellow (loot).

## v2.L2.17 — Layer 2 Visuals: Night Lamp Mood & Apocalypse Clutter
- **Version bumped** to `v2.L2.17` (`src/version.js`, `data/settings.json`, `src/core/config.js`, `CHANGELOG.md` title).
- **Feature 1 — Night Lamp Mood (`src/world/lampMoodLogic.js`, `src/render/lampMood.js`, `src/render/mapRenderer.js`, `src/ui/debugPanel.js`, `src/main.js`):** Deterministically lights 4–5 spaced (`>= 30 m`) real `streetlamp` objects with warm `PointLight`s (`castShadow = false`, max 5, `visible = false` in day) + an instanced glowing-head mesh, smoothly fading across dusk/dawn from `settings.lampMood`.
- **Feature 2 — Apocalypse Clutter (`src/world/clutterPlacement.js`, `src/render/clutterPass.js`, `src/world/mutators.js`, `src/assets/manifest.js`, `src/assets/gltfCache.js`, `src/bots/botLog.js`, `src/ui/botPanel.js`):** Deterministic seeded clutter (`settings.clutter.density` default `1.0`, `?clutter=0..3`, zero load/placement at `0`, own RNG) across 10 instanced types (trash bags, paper litter, tipped bins/barrels, broken pallets/crates, tires, rubble/cinder blocks, car debris, barriers, flat `Blood_1/2/3` decals at `y = 0.015..0.028` with `depthWrite: false` + `polygonOffset`, and tilted dark wrecked cars). Small clutter is visual-only; wrecks register as real blockers via `addWreckVehicle` + `syncMeshBounds` while preserving reachability of all doors, gates, and IPs. Added `clutter density=<d> instances=<n> wrecks=<n>` to Download Log.
- **World Check (`src/debug/worldCheckL2Visuals.js`, `src/debug/worldCheck.js`):** Added light startup checks `WC-L2-45`–`WC-L2-51`.

## v2.L2.16 — WC-L2-32 counts dead zombies
- WC-L2-32 now counts dead zombies instead of "kill" log lines, because the capped bot log was trimming the early kill entry (`src/debug/worldCheckL2Step5.js`).

## v2.L2.15 — Step 6b Follow-Up: WC-L2-42 End-State Fix
- `src/debug/worldCheckL2Step6b.js`: allow `BREAK_BARRICADE` alongside `WANDER` / `LOSE_TARGET` in `WC-L2-42` (`checkL2ZombieNoOpeningFlipFlop`) and report `endState` in details.

## v2.L2.14 — Step 6b Fix: Zombie Opening Loop Guard, Fence Gates & STATE_LOOP Anomaly
- **Version bumped** to `v2.L2.14` (`src/version.js`, `data/settings.json`, `src/core/config.js`).
- **Bug 1 — Zombie CHASE ↔ ENTER_OPENING flip-flop fix (`src/zombies/zombieBrain.js`, `src/zombies/zombieVerbs.js`, `src/bots/anomalyDetector.js`):**
  - Added `// === OPENING_LOOP_GUARD ===` in `zombieBrain.js`: tracks `st.failedOpenings` (12 s cooldown counted down each tick and serialized with `st`). If `moveZombieTo(throughTile)` fails, `stepMovement` is blocked, or arrival happens off `throughTile`, the opening is marked failed and the zombie transitions to `LOSE_TARGET` (not `CHASE`).
  - Added flip guard: more than 4 `CHASE <-> ENTER_OPENING` switches in 10 s sends the zombie to `LOSE_TARGET` and ignores that target for 8 s.
  - Updated `findOpeningOrBlocker()` in `zombieVerbs.js` to skip any opening/blocker in `failedOpenings`, prefer opposite cardinal sides across fences, and only return an opening when `world.findPath(throughTile, targetTile, { mode: 'zombie', adjacent: true })` succeeds.
  - Added `STATE_LOOP` anomaly detection (`> 20` switches between the same two states in 60 game-seconds) to `anomalyDetector.js` and the Download Log `--- Anomalies ---` + `Summary` lines.
- **Bug 2 — Fence perimeter gates (`src/world/fencePerimeter.js`, `mutators.js`, `worldIndex.js`, `src/bots/buildFence.js`, `src/render/fenceRenderer.js`):**
  - `computePerimeterLayout` / `computePerimeterGates` reserve at least 1 gate tile per road-facing side (and at least 2 gates total) nearest base doors (plus door exits & perimeter water-source IPs); gate tiles are never built as solid fence.
  - Built gates (`isGate: true`, `zombieBlocked: true`, `TAGS.ENTRANCE`, no `blocksMove`) are walkable for survivors (`mode: 'survivor'`) and blocked for zombies (`mode: 'zombie'`) until broken; `buildFence` never builds a solid segment that would leave zero usable gates.
  - `fenceRenderer.js` draws gates visibly distinct with two sturdy side posts and a darker lower gate panel.
- **World Check (`src/debug/worldCheckL2Step6b.js`, `src/debug/worldCheck.js`):** Added light startup checks `WC-L2-42`, `WC-L2-43`, and `WC-L2-44`.
- **Preserved untouched:** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `needsTargets.js`, `followCam.js`, `hud.js`, `heavyChecks.js`, `mapRenderer.js`, `worldCheckL2Step5.js`, and all `v2.L2.10`–`v2.L2.13` fixes.

## v2.L2.13 — Layer 2 Step 6: Ground Flicker Fix, Fence Building, Window Barricading, Debug Overlay, Anomaly Log & 30-Day Headless Test
- **Version bumped** to `v2.L2.13` (`src/version.js`, `data/settings.json`, `src/core/config.js`).
- **Part A — House-bottom flicker fix (`src/render/mapRenderer.js`, `buildingRenderer.js`, `buildingOpenings.js`, `src/assets/gltfCache.js`, `src/world/furnishing.js`):** Lowered `groundMesh` to `y = -0.02` with `polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1` on `groundMat`; recessed perimeter `mod_floorFull` tiles `0.04 m` inside outer wall thickness with `polygonOffset` on `mod_floorFull` and fallback `fbFloors`; moved indoor furniture & rug `pose.y` to `0.08` (rendered at `0.082` / rugs `0.084`) and indoor `water_filter` to `0.082` so nothing shares a coplanar bottom/top face with the ground or `0.08 m` floor.
- **Part B — Fence building from computed perimeter (`src/world/fencePerimeter.js`, `tags.js`, `breakables.js`, `mutators.js`, `collision.js`, `worldIndex.js`, `src/bots/buildFence.js`, `combat.js`, `needsTargets.js`, `needsSteps.js`, `needsBrain.js`, `src/zombies/zombieVerbs.js`, `src/render/fenceRenderer.js`, `src/assets/manifest.js`):** Added `computePerimeter(world, buildingId)` (uses overlapping yard bounds or building footprint, leaves doorway gaps, zero hardcoded slots/coords), `buildFenceSegment` (`4` wood, `25` game sec, `"not enough wood"` / `"blocked"` / `"hostile nearby"`), `upgradeFenceSegment` (`wood -> concrete -> steel`, `2` material each, `"not enough material"` / `"must upgrade in order"` / `"not a segment"`), `buildFence` brain goal, Kenney fence rendering with material tints & damage/broken visuals, zombie breaking/entering fence gaps without retargeting, and full snapshot persistence.
- **Part C — Barricade seen windows (`src/bots/buildFence.js`, `needsTargets.js`, `needsSteps.js`):** While hiding indoors with wood >= `barricadeWood` and a zombie nearby, survivors also barricade remembered windows of that building one at a time, logging `barricadeWindow`.
- **Part D — Debug overlay (`src/render/debugAgentOverlay.js`, `src/main.js`):** With `?debug=1` only, draws survivor view cones, survivor current paths, memory pins for the selected survivor, and a compact plain-text goal + needs readout (throttled for phone FPS, zero-cost when off).
- **Part E & F — Anomaly detector & 30-day headless run (`src/bots/anomalyDetector.js`, `botLog.js`, `src/debug/headlessRun.js`):** Added `--- Anomalies ---` (`STUCK`, `PATH_FAIL`, deduped `REPEATED_FAIL`, `AIR_ACTION`) and playtest summary (`deaths`, `stuckAgents`, `failedActions`, `itemsUsed`, `fenceBuilt`, `windowsBoarded`) to Download Log (zero API keys) and `runHeadlessDays` (30 game days, 4 survivors + zombies).
- **World Check (`src/debug/worldCheckL2Step6.js`, `heavyChecks.js`, `worldCheck.js`):** Added `WC-L2-34`–`WC-L2-41` with `WC-L2-41` (30-day run) marked HEAVY behind "Run heavy checks".
- **Preserved untouched:** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `followCam.js`, `hud.js`, `worldCheckL2Step5.js`, and all user `v2.L2.10`–`v2.L2.12` fixes.

## v2.L2.12 — Follow Camera Startup Fix
- `src/camera/followCam.js`: removed `!active` guard in `resolveBody()` (`if (!targetId) return null;`) so `follow()` resolves the target before setting `active = true`, fixing the HUD `🎥` cycle button, panel `🎥 Follow` buttons, and `F` / `[` / `]` keys.

## v2.L2.11 — Step 5b Fix: On-Demand Heavy Checks & Single HUD Camera Button
- **Version bumped** to `v2.L2.11` (`src/version.js`).
- **Fast phone startup (`src/debug/heavyChecks.js`, `src/debug/worldCheck.js`, `src/ui/debugPanel.js`, `src/main.js`):** Marked heavy multi-day & 200-frame checks (`WC-L2-16`, `WC-L2-17`, `WC-L2-24`, `WC-L2-32`, `WC-L2-33`) as heavy so startup skips them (`SKIP`, never `FAIL`, with `"skipped (heavy, tap Run heavy checks)"`). Added a `"Run heavy checks"` button next to `"Run WC-17 (3s)"` in the debug panel that displays `"running..."` while running them and updates the PASS/FAIL rows afterward. All check functions remain exported and unchanged for headless tests.
- **Single HUD camera cycle button (`src/ui/hud.js`, `src/camera/followCam.js`, `src/main.js`):** Removed the floating `◀ Overview ▶` camera bar and `setCameraBar`; added ONE normal-flow `🎥 Free` button inside `.hud-bar` (same `.hud-btn` style as `1x`/`2x`/`4x`, single-tap mobile responsive, names trimmed to 8 chars) cycling `🎥 Free` → living survivors in order → `🎥 Free` (staying on `🎥 Free` when bots are not spawned). Fixed death-follow handoff to jump to the next living survivor in order (or `Free` if none left), sharing `followCam` state with panel `🎥 Follow` buttons and `F`/`Esc`/`[`/`]` keys.
- **Preserved untouched:** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `needsTargets.js`, `worldCheckL2Step5.js`, and all locked L1/L2 files.

## v2.L2.10 — Layer 2 Step 5: Survivor Combat, Weapons/Armour & Third-Person Follow Camera
- **Version bumped** to `v2.L2.10` (`src/version.js`, `data/settings.json`, `src/core/config.js`).
- **Combat & Weapons (`src/bots/combat.js`, `src/bots/equip.js`, `src/bots/botBody.js`, `src/zombies/zombieBody.js`, `zombieVerbs.js`, `zombieManager.js`):** Added `attack(body, world, zombieId, config)` supporting melee (`fists`, `bat`, `fire_axe`) and firearms (`pistol`, `shotgun`, `rifle` consuming 1 matching ammo, checking LOS, rolling seeded `hitChance`, and emitting 60 m `gunshot` noise) with explicit fail reasons (`no_weapon`, `no_ammo`, `out_of_range`, `no_los`, `cooldown`, `target_dead`). Added `equipBest(body)` (gun with ammo > melee > none) setting `body.heldItem`, and armour bite reduction (`police_vest: 0.3`, `military_armour: 0.5`) in `biteSurvivor`.
- **Needs Brain Combat & Gearing (`src/bots/needsBrain.js`, `src/bots/needsSteps.js`, `src/bots/needsTargets.js`, `src/bots/botManager.js`):** Added `fight` goal (armed within `fightDistM: 12`, `hp > fleeHp: 35`, `<= maxZombiesToFight: 2`, or cornered; score `100 - fear/2 + fightBonusArmed`) and `gearUp` goal (`gearUpWish: 20`, preferring remembered police station, army base, and hardware store containers); container looting now stocks up weapons, ammo, and armour and equips automatically; preserved `v2.L2.6` `commitBonus`, `STOCK UP`, `hungerPerGameHour: 2`, and `v2.L2.9` `fearPerZombieSeen: 60`.
- **Combat Visuals & Animations (`src/render/botAnimator.js`, `botRenderer.js`, `zombieRenderer.js`):** Displays the equipped weapon node in hand (`setHeldItem` / `itemToNode`), temporarily swapping to `Axe` while chopping/breaking then restoring `body.heldItem`; plays attack/shoot/punch/hit-react clips for survivors and `HitReact`/`Death` for zombies (with safe `Idle` fallback).
- **Third-Person Follow Camera & Controls (`src/camera/followCamMath.js`, `followCam.js`, `cameraRig.js`, `src/ui/botPanel.js`, `src/ui/hud.js`, `src/main.js`):** Added smooth critically damped over-the-shoulder follow cam (`backM: 2.6`, `upM: 1.7`, `sideM: 0.5`, `fov: 60`) with wall/tree/roof ray pull-in, automatic indoor shortening & under-roof clamping, 1-finger orbit + 2-finger pinch + 2 s auto-recenter, 3 s hold on target death before switching, `"🎥 Follow"` buttons on bot/zombie popups, HUD camera bar (`◀`, name + goal/state, `▶`, `Overview`), and PC keys (`F`, `Esc`, `[`, `]`). Overview camera stays untouched and `recorder.js` captures whichever camera is active.
- **Download Log & World Check (`src/bots/botLog.js`, `src/debug/worldCheckL2Step5.js`, `src/debug/worldCheck.js`):** Added `attack`, `kill`, `equip`, and `cam` log lines plus the `--- Combat ---` stats section (kills per bot, shots fired/hit, ammo used, deaths); registered `WC-L2-26` through `WC-L2-33`.
- **Preserved untouched:** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `buildingOpenings.js`, `mapRenderer.js`, `heldItem.js`, and all locked L1/L2 files.


## v2.L2.9 fix — fear rises on sight
- needs.fearPerZombieSeen 10 -> 60 (WC-L2-23: a glance only gave +3 fear).

## v2.L2.9 — Layer 2 Step 4: Zombies, Noise, Survivor Flee/Hide & Closed Starting Doors
- **Version bumped** to `v2.L2.9` (`src/version.js`, `data/settings.json`, `src/core/config.js`).
- **Zombies (`src/zombies/zombieBody.js`, `zombieVerbs.js`, `zombieBrain.js`, `zombieManager.js`):** Added full zombie body (`sweepMove`, zombie nav mode, zero wall tunneling) and state machine (`WANDER` with `INVESTIGATE` sub-mode → `NOTICE` → `CHASE` → `BREAK_BARRICADE` → `ENTER_OPENING` → `ATTACK` → `LOSE_TARGET`). Zombies spawn `>= 40 m` from survivors on outdoor walkable tiles (`count: 6`, `?zombies=0` disables), use zombie perception (`dayM: 15`, `nightM: 8`, LOS), chip & break closed/barricaded doors and windows via mutators (`damageBreakable`, `breakDoor`, `breakWindow`), enter opened gaps immediately without retargeting other walls, deal `damage: 8` every `1.5 s` logging `bite <zombieId> <botId> hp <hp>`, and save/restore in snapshots.
- **Noise & Perception (`src/world/perception.js`, `src/bots/perceptionCache.js`, `src/bots/botActions.js`, `src/bots/botBody.js`, `src/bots/botManager.js`):** Emits `chop` noise on chopping/breaking doors & windows, `door` (`8 m`) on opening/closing doors, and `footstep` (`5 m`) while running; zombies hear noises within radius when LOS is not fully blocked; rate-limits `noise <kind> <radius> <source>` logs to once per source per game minute.
- **Survivor Fear, Flee, Hide & Death (`src/bots/memory.js`, `needs.js`, `needsTargets.js`, `needsBrain.js`, `botBody.js`):** Survivors remember seen zombies, gain `fearPerZombieSeen` (`10`) per seen zombie per game minute, run at `bots.runSpeedMps` (`3.0`) under new `flee` goal to a remembered building away from the threat and close the door behind them, stay indoors under `hide` (barricading the door if `wood >= 2` and a zombie is nearby), close the door before resting, and stop on death (`death <botId> <cause>`) playing the clamped `Death` clip.
- **Doors at Start (`src/world/breakables.js`, `src/world/worldIndex.js`, `src/world/mutators.js`):** Seeded `world.doorsClosedAtStart` (`0.5`) closes half of unlocked doors at map load (`blocksMove` on); added `damageBreakable` mutator.
- **Zombie Renderer, Overlays & UI (`src/assets/manifest.js`, `src/render/zombieRenderer.js`, `botRenderer.js`, `overlays.js`, `src/ui/botPanel.js`, `src/bots/botLog.js`, `src/main.js`):** Added Quaternius `Zombie_Basic`, `Zombie_Chubby`, `Zombie_Ribcage`, and `Zombie_Arm` (`1.75 m`, independent `SkeletonUtils` skeletons, `Walk`/`Run`/`Punch`/`Idle_Attack`/`Idle`/`Death` clips), red zombie debug paths (`?debug=1` only), bot `fleeing`/`hiding` status, tap-on-zombie info popup, and Download Log `--- Zombies ---` section + `zombie`/`bite`/`death`/`noise` log lines.
- **World Check (`src/debug/worldCheckL2Step4.js`, `src/debug/worldCheck.js`):** Added `WC-L2-19` through `WC-L2-25`.
- **Preserved untouched:** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `buildingOpenings.js`, `mapRenderer.js`, and all v2.L2.3/L2.L2.6/L2.L2.7/L2.L2.8 fixes.

## v2.L2.8 — Open doors show the door panel
- buildingOpenings.js: open (not broken) doors draw a wooden door panel swung 90 deg inward at the hinge side.

## v2.L2.7 — Doors draw open/closed correctly
- buildingOpenings.js: unlocked doors without blocksMove draw the open doorway model (was: closed unless broken).
- mapRenderer.js: setTag on a door rebuilds that building's openings so open/close shows live.

## v2.L2.6 — Needs brain fixes (WC-L2-17)
- needsBrain: running goal gets `brain.commitBonus` (15) so equal-score critical goals no longer flip-flop.
- needsBrain: after a successful food search, also takes remaining food, water_bottle and empty_bottle from that container.
- needs.hungerPerGameHour 4 -> 2 (town food was running out by hour 60).
- WC-L2-09 starvation clamp loop extended to 20 game hours for the slower rate.

## v2.L2.5 — Layer 2 Step 3: Needs Brain (Rule-Driven Survivors)
- **Version bumped** to `v2.L2.5` (`src/version.js`, `data/settings.json`, `src/core/config.js`).
- **Needs Brain (`src/bots/needsBrain.js`, `src/bots/needsTargets.js`):** New pure utility brain (`createNeedsBrain`) matching `createTestScript`'s interface (`tick`, `queueOverride`, `serialize`, `restore`). Scores `drinkWater`, `eatFood`, `rest`, `gatherWood`, and `explore` every `settings.brain.rethinkEveryGameSec` (`120 s`) or on goal completion/failure strictly from `body.memory` (never scanning the full map), with `+criticalBonus` (`30`) for critical needs, seeded-RNG tie breaking, memory updates on failure, per-bot retry blacklisting (`maxRetries: 2`, `blacklistGameMin: 60`), and one-line goal logs (`goal <botId> <goalName> (<need> <value>)`).
- **Rest Verb (`src/bots/rest.js`, `src/bots/needs.js`, `src/bots/botLog.js`):** Added `rest(body, gameSec, config)` recovering energy at `settings.needs.restPerGameHour` (`20/hr`) up to `settings.brain.restUntil` (`90`); paused energy decay in `needs.js` while actively resting; added `rest` to `TRACKED_ACTIONS` so it appears in the HUD & Download Log Per-Action tables without breaking locked `WC-22`.
- **Brain Switch & Fast Perception Cache (`src/bots/botManager.js`, `src/bots/memory.js`, `src/main.js`, `data/settings.json`):** Switched default brain to `needs` with `?brain=test` (or `settings.brain.default`) restoring `testScript.js`; snapshots preserve active `brainType`; kept `v2.L2.3` `getSightProbePoint` fix verbatim in `memory.js` and added `memory.update()` + cached perception fast-path for smooth phone FPS and fast headless multi-day tests.
- **Inspector UI (`src/ui/botPanel.js`):** Shows the selected bot's current goal name and score under the 5 need bars.
- **World Check (`src/debug/worldCheckL2Step3.js`, `src/debug/worldCheck.js`):** Added `WC-L2-14` (thirsty bot fills & drinks `<= 2h`), `WC-L2-15` (hungry bot explores with no memory, searches after seeing container), `WC-L2-16` (0 unremembered targets over 1 game day), `WC-L2-17` (3-game-day 4-bot headless survival/stuck/retry check), and `WC-L2-18` (`?brain=test` drives `testScript` & `WC-21..24` pass).
- **Preserved untouched:** `testScript.js`, `botActions.js`, `botBody.js`, `mapRenderer.js`, `beautyPass.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, and all other locked Layer 1 / Step 1–2 files.

## v2.L2.4 — street props
- mapRenderer.js: streetlamps turn their arm toward the nearest road tile (was all facing one way).
- beautyPass.js: one stop sign per intersection instead of one on every corner (20 -> 4 on the town map).

## v2.L2.3 — memory fix
- memory.js: chopped trees are now seen through the edge probe too (their LOS volume can still exist), so memory updates the tree to stump/chopped. Fixes WC-L2-12.

## v2.L2.2 — Layer 2 Step 2: Survivor Needs & Perception Memory
- **Version bumped** to `v2.L2.2` (`src/version.js`, `data/settings.json`, `src/core/config.js`).
- **Needs (`src/bots/needs.js`, `data/settings.json`):** Added pure `tickNeeds(body, gameSec, config, botLog, stamp)` and `getNeeds(body)` driven by `settings.needs` (`hungerPerGameHour: 4`, `thirstPerGameHour: 6`, `energyPerGameHour: 3`, `fearDecayPerGameHour: 20`, `starveHpPerGameHour: 5`, `lowAt: 30`, `criticalAt: 10`). Hunger/thirst/energy drop on a `0..100` scale, fear decays toward `0`, injury is computed dynamically from `hp/maxHp`, starvation/dehydration drops `hp` (clamped `>= 0`), and threshold crossings log once (`need <botId> <name> low|high|critical`) in Log Lines.
- **Perception memory (`src/bots/memory.js`, `data/settings.json`):** Added `createMemory()` (`body.memory`) with `scan(body, world, perception, gameTimeSec, config)` (rate-limited by `settings.memory.scanEveryGameSec: 30`, respecting day/night range, view cone, `closeM`, and LOS), `hear(event, gameTimeSec)` (capped at `maxNoises: 20`), stale entry dropping (`staleGameHours: 48`), total entry cap (`maxEntries: 300`), and copy-returning `recall(kind)` / `knows(id)` queries. Chopped trees update to `stump` (`state: 'chopped'`) when rescanned in view, and vanished objects in view are removed.
- **Body, Manager & Noise Routing (`src/bots/botBody.js`, `src/bots/botManager.js`, `src/bots/botLog.js`, `src/main.js`):** Added `energy: 100`, `fear: 0`, and `memory` to `botBody` + snapshot serialization; wired `tickNeeds` and `memory.scan` inside `botManager.update` using game clock time scaling (`0x` frozen, `4x` = 4x rates); routed `noise` events through `world.whoHears` to hearing bots' `memory.hear`.
- **Inspector UI (`src/ui/botPanel.js`):** Added 5 compact need bars (`hunger`, `thirst`, `energy`, `fear`, `injury`) and `"remembers N things"` to the selected bot inspector popup.
- **World Check (`src/debug/worldCheckL2Step2.js`, `src/debug/worldCheck.js`):** Added `WC-L2-09` through `WC-L2-13` covering 1h need drop rates + threshold logging, pause/4x scaling, view-cone + wall LOS memory filtering, chopped-tree rescan + stale dropping, and needs/memory snapshot deep-equality.
- **Preserved untouched:** `testScript.js`, `botActions.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `worldCheckL2Step1.js`, `los.js`, `perception.js`, `query.js`, `gameClock.js`, and all other locked Layer 1 & Step 1 files.

## v2.L2.1 — Layer 2 Step 1 Fix 1: Held Weapon Visibility & Window Vaulting
- **Version bumped** to `v2.L2.1` (`src/version.js`, `data/settings.json`).
- **Held weapon visibility (`src/render/heldItem.js`, `src/render/botRenderer.js`, `data/settings.json`, `src/core/config.js`):** Added `setHeldItem(object, name|null)` driven by `settings.heldItems.weaponNodes` (`Axe`, `Guitar`, `Knife`, `Pistol`, `Rifle`, `Shotgun`, `SMG`, `Spear`, `WoodenBat_Barbed`, `WoodenBat_Saw`, `Shoulder`) plus `itemToNode` (`fire_axe->Axe`, `bat->WoodenBat_Barbed`, `pistol->Pistol`, `shotgun->Shotgun`, `rifle->Rifle`) and `actionNode`. All weapon nodes are hidden on spawn; `Axe` shows only while `chopTree`, `breakDoor`, or `breakWindow` plays and hides immediately when the action ends.
- **Window vaulting (`src/bots/botBody.js`, `src/bots/botActions.js`, `src/bots/botManager.js`, `src/bots/botLog.js`, `src/render/botRenderer.js`, `src/render/botAnimator.js`):** Crossing a passable broken window (or invoking explicit `climbWindow`) starts `body.vault = { t, dur, startX, startZ, endX, endZ, windowId }` over `settings.anim.vaultDuration` (`0.9 s` game time), moving linearly across while blocking all other moves and logging `"vault <botId> <windowId> -> ok"` once per vault. Visually plays `"Jump"` once with `timeScale` fitted to `dur` and raises the model along `y = sin(pi * t/dur) * (settings.windows.sillHeight + settings.anim.vaultClearance)` (body/collision `y` remains `0`).
- **World Check (`src/debug/worldCheckL2Step1.js`, `src/debug/worldCheck.js`):** Added `WC-L2-06` (all weapon nodes hidden on all 4 survivors after spawn), `WC-L2-07` (`setHeldItem(obj, 'Axe')` shows only `Axe`), and `WC-L2-08` (scripted bot crossing a broken window vaults, clears `body.vault`, lands on the far side, logs vault, and peaks `>= sillHeight`).
- **Preserved untouched:** `testScript.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, `navGrid.js`, `query.js`, and all other locked Layer 1 files.

## v2.L2.0 — Layer 2 Step 1: Human Survivor Models & Animations
- **Version bumped** to `v2.L2.0` (`src/version.js`, `data/settings.json`).
- **Manifest (`src/assets/manifest.js`):** Added `surv_matt`, `surv_lis`, `surv_sam`, `surv_shaun` (`skinned: true`, `sizeId: 'refFigure'` = 1.75 m) plus the 4 `*_SingleWeapon` variants (`surv_matt_SingleWeapon`, `surv_lis_SingleWeapon`, `surv_sam_SingleWeapon`, `surv_shaun_SingleWeapon`), loaded and cached for later steps.
- **Skinned Cache (`src/assets/gltfCache.js`, `src/render/scaleCheck.js`):** Preserves `gltf.animations` on skinned entries and returns `{ object, clips }` from `cloneInstance` using `SkeletonUtils.clone` (independent skeletons, shared `clips`); updated `scaleCheck.js` to unwrap `cloned.object`.
- **Bot Animator (`src/render/botAnimator.js`):** New per-bot `THREE.AnimationMixer` controller mapping `idle`, `walk`, `run`, `chop`/`breakWindow`/`breakDoor` (`Slash`), `barricade` (`Punch`), `searchContainer`/`pickUp`/`drop`/`fillWater` (`Duck`), `climbWindow` (`Jump`), `eat`/`drink` (`Yes`), `fail` (`No`), `hit` (`HitReact`), and `death` (`Death`, clamped). Unknown or missing clips fall back to `Idle` and log `"anim missing <name>"` once.
- **Animated Bot Renderer (`src/render/botRenderer.js`, `src/main.js`, `data/settings.json`, `src/core/config.js`):** Assigns Matt, Lis, Sam, and Shaun to `bot1`–`bot4` without body colour tinting (keeping coloured badges and rings), drives walk/run playback speed from `settings.anim { walkRefSpeed: 1.4, runRefSpeed: 3.5, fade: 0.2 }` and `settings.bots.runSpeedThreshold: 2.5` using the exact game clock `simDt` (4x = 4x animation, 0x pause = frozen).
- **Download Log & World Checks (`src/bots/botLog.js`, `src/debug/worldCheckL2Step1.js`, `src/debug/worldCheck.js`):** Added `"anim <botId> <model> clips=<count>"` lines to the Download Log and registered `WC-L2-01` through `WC-L2-05` (4 models + SkinnedMesh + clips, independent skeletons, 1.75 m ± 0.05 height, unknown-clip Idle fallback, pause freeze).
- **Preserved untouched:** `testScript.js`, `botBody.js`, `botManager.js`, `recorder.js`, `mp4Remux.js`, `mp4Duration.js`, `worldCheckStep8.js`, and all other locked Layer 1 files.

## v2.L1.8 — Step 10 Fix 3: Code-Built Square Windows & Updated WC-25
- **Version bumped** to `v2.L1.8` (`src/version.js`, `data/settings.json`).
- **Code-built square window wall (`src/render/windowBuilder.js`, `buildingOpenings.js`, `buildingRenderer.js`, `manifest.js`):** Replaced `wallWindow.glb` and separate window frame placement with a single procedural builder driven by `settings.json -> windows { size: 1.0, sillHeight: 1.0, frameWidth: 0.08 }`:
  - 4 wall boxes around a centred `1.0 × 1.0 m` square opening at `1.0 m` sill height (matching wall thickness, wall height, and seeded building colour).
  - 4 thin brown frame boxes (`0.08 m` wide, deeper than the wall) placed flush on the opening's edges with zero gap or offset.
  - Intact = single transparent glass pane inside the frame; Broken = glass removed plus jagged glass shards; Barricaded = 3 wooden planks across the opening.
  - Shared by ground floor and multi-storey upper floors.
- **Unified window collision & IPs (`src/world/collision.js`, `worldIndex.js`, `worldCheckHelpers.js`):** Window collision boxes (`1.0 × 1.0 × 0.34 m` at `y = 1.0..2.0 m`) and window IP opening metadata derive directly from `settings.json -> windows`.
- **Updated `WC-25` (`src/debug/worldCheckStep10Fix.js`, `worldCheck.js`):** Asserts frame centre equals opening centre within `0.01 m` and every window opening is square (`width == height`).
- **Preserved untouched:** `recorder.js`, `mp4Duration.js`, `mp4Remux.js`, `worldCheckStep8.js`, and `testScript.js`.

## v2.L1.7 — Step 10 Fix 2: Door-Aware Walking & WC-27
- **Version bumped** to `v2.L1.7` (`src/version.js`, `data/settings.json`).
- **Pathfinding (`src/world/tags.js`, `navGrid.js`, `pathfinding.js`, `worldIndex.js`):** Added `isClosedDoor(obj)` and `CELL_CLOSED_DOOR` in `navGrid.js`: intact unlocked non-barricaded closed doors are walkable for survivor pathfinding with a small extra A* step cost (`settings.json -> bots.closedDoorCost = 2.5`), broken/open doors remain free (`+0`), and barricaded or locked doors remain blocked.
- **Door-aware bot movement (`src/bots/botBody.js`, `botManager.js`):** When the next waypoint on a bot's path is a closed door, `stepMovement` stops at the door, faces it, runs `openDoor` (logged to `botLog`), leaves it open behind the bot, and continues walking on the next tick. Works without touching `testScript.js`.
- **World Check `WC-27` (`src/debug/worldCheckStep10Fix.js`, `worldCheck.js`):** Verifies a bot inside a house with the door closed paths out by itself, auto-opens the door (logged), leaves it open behind it, and cannot path through a barricaded door.
- **Preserved untouched:** `recorder.js`, `mp4Duration.js`, `mp4Remux.js`, `worldCheckStep8.js`, and `testScript.js`.

## v2.L1.6 — Step 10 Fix 1: Hole-Aligned Frames, Well IP Fix, Reachable Bot Targets & WC-25/26
- **Version bumped** to `v2.L1.6` (`src/version.js`, `data/settings.json`).
- **Hole-aligned window/door frames + `WC-25` (`src/assets/wallHoleDetect.js`, `gltfCache.js`, `buildingOpenings.js`, `buildingRenderer.js`, `mapRenderer.js`):** Detects the actual opening bounding box inside normalized `wallWindow.glb` and `wallDoorway.glb` via 2D XY triangle projection; positions window/door frames, door panels (`doorway.glb`/`doorwayOpen.glb`), glass panes (hidden when broken), and barricade planks directly from the rotated hole centre and size (zero fixed offsets). Added **WC-25** asserting frame centre within `0.05 m` and size within `5%` of the wall hole.
- **Well unreachable fix (`src/assets/manifest.js`):** Added `fitBox: true` on `well` (`kenney/survival/structure.glb`) so its `1.6 × 2.0 × 1.6 m` collision box stays strictly inside tile `(13, 83)` and never encroaches on its walkable IP at `(14, 83)`.
- **Reachable-only bot targets + `WC-26` (`src/bots/testScript.js`, `botManager.js`, `worldCheckStep10Fix.js`):** Filtered `findNearestMatchingTask`, `pickRandomIpTask`, and `sendNearestBotToIp` to pick only IPs reachable by A* from both the home base and the bot's current tile (including interior door `exit` / window `inside` IPs), skipping and logging unreachable targets instead of falling back to an unreachable cell. Added **WC-26** verifying every town IP is reachable from home base and clear of blocker collision boxes.
- **Preserved verbatim:** `recorder.js`, `mp4Duration.js`, `mp4Remux.js`, and `worldCheckStep8.js` remain untouched.

## v2.L1.5 — Step 10: Test Bots (Layer 1.5) & MP4 Remux Recorder
- **Version bumped** to `v2.L1.5` (`src/version.js`, `data/settings.json`).
- **Recorder updated (user-provided verbatim):** Integrated `src/record/mp4Remux.js` (fragmented → normal seekable MP4), `src/record/mp4Duration.js` fallback, and updated `src/record/recorder.js` at 8 Mbps.
- **Pure Bot Layer (`src/bots/` — zero Three.js/DOM, separated body vs brain for Layer 3 AI):**
  - `botBody.js`: bot state (`x, z, facing, hp, inventory <= 8 slots, currentAction`), A* path movement at `settings.json -> bots.walkSpeedMps` with `world.sweepMove` mesh collision and stuck repathing.
  - `botActions.js`: all 15 pure actions (`moveTo`, `openDoor`, `closeDoor`, `breakDoor`, `barricadeDoor`, `breakWindow`, `barricadeWindow`, `climbWindow`, `chopTree`, `fillWater`, `searchContainer`, `pickUp`, `drop`, `eat`, `drink`) returning `{ ok, reason }` strictly via existing mutators & breakables and strict 22 v2 item IDs.
  - `testScript.js`: deterministic seeded-RNG brain cycling every action on nearest matching IP then random reachable IPs, plus one-shot tap-to-send override.
  - `botManager.js`: spawns 4 bots at home base, ticks from game clock (pausing at 0x), supports tap-to-send nearest bot and unified world+bot `getSnapshot()` / `loadSnapshot()`.
  - `botLog.js`: `[time] botN action target -> ok / FAIL reason` logger, per-action pass/fail counters, and key-free Download Log formatter.
- **Rendering, Tap-to-Send & HUD (`src/render/botRenderer.js`, `overlays.js`, `src/ui/botPanel.js`, `hud.js`, `main.js`):**
  - Renders 4 bots using `Characters_Matt` tinted 4 colours (`#ff7a8a`, `#68e8b8`, `#ffd966`, `#7aa7ff`) + outdoor `floor_drop` parcels.
  - Short tap on an IP (when `IPs` overlay is on) sends the nearest bot to execute that IP's action; long-press on a bot shows its inventory and last 5 log lines.
  - Added HUD `Bots` toggle (spawn/despawn) and collapsible per-action pass/fail panel with `Download Log`.
- **World Checks (`src/debug/worldCheckBots.js`, `worldCheck.js`):** Added **WC-21** (4 bots spawn walkable & reach 5 random IPs), **WC-22** (all 15 actions pass valid & fail cleanly invalid), **WC-23** (pickup/drop round-trip & strict 22 v2 item IDs), and **WC-24** (mid-action snapshot save/load restores exact positions & inventories).

## v2.L1.0 — Step 9: Snapshot, Seekable Recorder, LOS/Perception, Final WC Suite & Lock Package
- **User WC-14 fix merged:** Preserved the user-supplied `src/debug/worldCheckStep8.js` (always includes `home_base` roof in `WC-14` hidden-roof clamp check).
- **Pure World API completed (`src/world/los.js`, `perception.js`, `snapshot.js`, `worldIndex.js`):** Added `hasLineOfSight(a, b)`, `inViewCone(...)`, `whoHears(...)`, `emitNoise(...)`, `getSnapshot()`, `loadSnapshot(snap)`, and `resetWorld()`, with live full-town visual rebuild on `loadSnapshot`/`resetWorld`.
- **Seekable 30 fps Recorder (`src/record/recorder.js`, `webmDuration.js`):** Captures WebGL canvas at 30 fps preferring MP4 (`avc1`) and falling back to EBML duration-patched WebM (`patchWebmDuration`) so clips have finite seekable duration in phone galleries; added HUD `Record` button, in-page preview modal with seek bar + download, graceful no-MediaRecorder notice, and in-game `Run WC-17 (3s)` self-test button.
- **Remaining World Checks (`src/debug/worldCheckStep9.js`, `worldCheck.js`):** Added `WC-15` (snapshot round-trip deep-equal + same-seed determinism), `WC-20` (LOS + perception helpers), and Copy/Download report controls + live FPS/draw-call/asset-load readout in `debugPanel.js`.
- **Final deliverable:** Packaged `zsim-v2.L1.0.zip` (without `v2/assets/`).

## v2.L1.0 — Steps 1–8
- Scaffold, clock, `autoScale.js`, `town.json` (permanent Police Station ↔ Warehouse swap), navGrid, A*, mesh-based collision (`WC-12B`/`12C`/`12D`), breakables (`WC-19`), modular Furniture Kit buildings, code roofs, colour variety, multi-storey upper floors, strict 22-item loot chart (`WC-06B`), day/night lighting, pure `cameraClamp.js`, full scale-check view (`WC-13`/`14`/`16`).

## Layer 1 Lock File Hashes (SHA-256 prefix)
| File | SHA-256 (16 hex) |
|---|---|
| `v2/CREDITS.md` | `e28b8411e7090be9` |
| `v2/README.md` | `f6bcb04c0eda4b54` |
| `v2/check.html` | `5afd299a017de656` |
| `v2/data/lootTables.json` | `600680a44d61e729` |
| `v2/data/maps/town.json` | `5243f6a0a912cdeb` |
| `v2/data/settings.json` | `26fbc4a08b96b4e4` |
| `v2/index.html` | `0b285e19bbd9c23b` |
| `v2/src/assets/autoScale.js` | `488f63438ec952f8` |
| `v2/src/assets/gltfCache.js` | `ccbcfb029df68540` |
| `v2/src/assets/manifest.js` | `34b98641e7e04617` |
| `v2/src/camera/cameraClamp.js` | `834b8b35928dd861` |
| `v2/src/camera/cameraRig.js` | `e5529c5ea90f051d` |
| `v2/src/clock/gameClock.js` | `d7fa55f9e04c5cbf` |
| `v2/src/core/config.js` | `f9e4a261e7428c9e` |
| `v2/src/core/events.js` | `795a9b26e30c64b4` |
| `v2/src/core/log.js` | `e1b2ddb3eb3c749e` |
| `v2/src/core/rng.js` | `2949dce7f7df2fc4` |
| `v2/src/debug/worldCheck.js` | `fdfbd05664de06c4` |
| `v2/src/debug/worldCheckBreakables.js` | `cc5d8c1491399532` |
| `v2/src/debug/worldCheckHelpers.js` | `ed1d98eedb1b4a82` |
| `v2/src/debug/worldCheckStep8.js` | `4e31698efe29cb8f` |
| `v2/src/debug/worldCheckStep9.js` | `6c43adb97fc1a4f5` |
| `v2/src/main.js` | `ee55a9380178a2a4` |
| `v2/src/record/recorder.js` | `dd76a377433617b8` |
| `v2/src/record/webmDuration.js` | `dbb9bee928afe4ef` |
| `v2/src/render/beautyPass.js` | `7b5884756a16de59` |
| `v2/src/render/buildingOpenings.js` | `9b0698cdc0cf3fae` |
| `v2/src/render/buildingRenderer.js` | `bb06f6b9b2da2fd5` |
| `v2/src/render/lighting.js` | `bed9488273650552` |
| `v2/src/render/mapRenderer.js` | `62c7b6de7dfd2c06` |
| `v2/src/render/overlays.js` | `837c8afc7e1f395f` |
| `v2/src/render/roofBuilder.js` | `4855edc9e23d1a63` |
| `v2/src/render/scaleCheck.js` | `bc6f9516db9c28b0` |
| `v2/src/render/worldRenderer.js` | `c06913c3316d01c0` |
| `v2/src/ui/breakablePopup.js` | `ab33ae16b41c5b0d` |
| `v2/src/ui/debugPanel.js` | `c367d2b5e7d63c00` |
| `v2/src/ui/hud.js` | `0912b02766b6ff25` |
| `v2/src/version.js` | `24027cce040bdd32` |
| `v2/src/world/breakables.js` | `f766a3541a8f43de` |
| `v2/src/world/collision.js` | `db40e4c27006b9fe` |
| `v2/src/world/furnishing.js` | `23e0dd7b0309f558` |
| `v2/src/world/los.js` | `359a03fc55ab86a7` |
| `v2/src/world/mapLoader.js` | `feb418ea6d872c01` |
| `v2/src/world/mutators.js` | `b2f732f00bbe0431` |
| `v2/src/world/navGrid.js` | `1f1962d687a5c467` |
| `v2/src/world/pathfinding.js` | `c04a13321a15c86e` |
| `v2/src/world/perception.js` | `e5c637e292872d6e` |
| `v2/src/world/query.js` | `f3d7040922985bbc` |
| `v2/src/world/snapshot.js` | `5c7387ea8ad55c45` |
| `v2/src/world/tags.js` | `ece5f5aa77e801ce` |
| `v2/src/world/worldIndex.js` | `52c4a3149bcebf46` |

- v2.L2.10 fixes: an unarmed survivor near zombies indoors now hides instead of fist-fighting; flee also tries sideways angles near walls; WC-L2-33 now runs headless.
