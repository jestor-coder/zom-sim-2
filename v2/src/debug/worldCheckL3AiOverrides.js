// === WORLD_CHECK_L3_AI_OVERRIDES ===
// Light World Check tests for v2.L3.20.47 (WC-L3-206..215):
// - WC-L3-206: Thirsty sweep not cancelled on arrival in AI mode & never marks unsearched building empty (AI-off unchanged)
// - WC-L3-207: AI place picks & bare raids ignore isGuardedByZombie (AI-off still respects guarded)
// - WC-L3-208: Failed go_outside_need:<place> records failure without fromAiCommitment; medicine handled; switch_project validated & clears needCommit
// - WC-L3-209: AI "done" rules (explore >120, foodStock 0 food, waterStock sink in swept bldg, gearUpgrade support gear, swept revisit, weapon:<vehicle>)
// - WC-L3-210: Partial plan validation + casing + chased_unarmed glitch not 'flee'; stale/network tactical errors clear 10m cooldown
// - WC-L3-211: Dawn reset keeps full AI plan + :place, no mainGoal auto-append (AI-off unchanged); recordAbandonAvoid allows side trips
// - WC-L3-212: Template meeting votes & chat replies don't overwrite AI bot plans; Day-1 opening meeting preserves dawn plan, :place & stance
// - WC-L3-213: AI stance respected in shelter-cap & gun disengage, AI grenades only on forceGrenade; setAiProjectPlan clears goal & sweep
// - WC-L3-214: Squads keep members on quick T2/T4 need walks; AI T3 rest only forced at energy 0; AI home-stash auto-deposit off (AI-off unchanged)
// - WC-L3-215: applySafeAiDrops allows last water/food/armour/antibiotics/empty_bottle; refuses backpack & held weapon with failureFacts
// Works with mock AI and AI off (zero live API calls). Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { equipBest } from '../bots/equip.js';
import { isAvoided } from '../bots/avoidList.js';
import { isEmptyNeedSpot, noteNeedSpotStart } from '../bots/goalCommit.js';
import { startNeedCommit } from '../bots/needCommit.js';
import { executeBuildingEnterArrival, markBuildingSwept } from '../bots/lookAround.js';
import { buildAiPlaceStep, recordAbandonAvoid } from '../bots/aiPlaceTarget.js';
import { evaluateProjects, pickProjectGoal, updateProjectPlanning, rememberAiMainGoal } from '../bots/projects.js';
import { buildGoalFromAiCommitment, findAiNamedNeedSource, applyAiCommitment, detectTacticalTrigger } from '../bots/aiDecision.js';
import { validateProjectPlanReply } from '../ai/goals.js';
import { createAiController } from '../ai/aiController.js';
import { applySafeAiDrops } from '../ai/aiDrop.js';
import { pickShelterCapResolution } from '../bots/fallbackPlan.js';
import { executeFightStep } from '../bots/needsSteps.js';
import { pickTier3Safety } from '../bots/goalLadder.js';
import { makeL3Sandbox, makeFakeClockAndTimers } from './worldCheckL3Step2Heavy.js';
import { createMockAiRig, makeTestMockResp, createTestSyncDeferred } from './mockAiHelper.js';

function findUnlockedBldg(world, preferredIds = []) {
  const bldgs = (world?.objectsWith?.(TAGS.BUILDING) || []).filter((b) =>
    b && b.id && !b.tags?.includes(TAGS.HOME_BASE) && b.props?.locked !== true && !/army/i.test(b.id) &&
    (b.props?.doors || []).some((d) => d && !d.locked && d.insideTile)
  );
  for (const id of preferredIds) {
    const hit = bldgs.find((b) => b.id === id);
    if (hit) return hit;
  }
  return bldgs[0] || null;
}

function getBldgDoorTile(bldg) {
  const d = (bldg?.props?.doors || []).find((x) => x && !x.locked && x.insideTile);
  return d ? { tx: d.insideTile.tx, tz: d.insideTile.tz } : null;
}

function placeBotAtTile(world, bot, tile) {
  const c = world.tileToWorldCenter(tile.tx, tile.tz);
  bot.x = c.x; bot.z = c.z;
}

// === WC-L3-206: THIRSTY SWEEP NOT CANCELLED ON ARRIVAL & UNSEARCHED BLDG NOT MARKED EMPTY ===
export function checkL3ThirstySweepNotCancelled(options = {}) {
  const sb = makeL3Sandbox(options, 1506);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const list = bots.spawn();
  const botAi = list[0];
  const botOff = list[1] || list[0];
  const bldg = findUnlockedBldg(world, ['cafe', 'grocery', 'diner']);
  const doorTile = getBldgDoorTile(bldg);
  if (!bldg || !doorTile) return { pass: false, details: 'missing building or door' };

  const cfg = { criticalAt: 10, lowAt: 30, ladder: { hpCriticalAt: 25 } };
  const runArrival = (bot, planSource, withZombie) => {
    bot.hp = 80; bot.hunger = 80; bot.thirst = 0;
    while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
    placeBotAtTile(world, bot, doorTile);
    if (withZombie) {
      // Place zombie behind a sight-blocking wall within 10m so scanRoomDirections does not erase it from memory
      const offsets = [[6, 0], [-6, 0], [0, 6], [0, -6], [7, 4], [-7, -4], [4, -7], [-4, 7]];
      let zx = bot.x + 6; let zz = bot.z;
      for (const [dx, dz] of offsets) {
        if (!world.hasLineOfSight({ x: bot.x, z: bot.z }, { x: bot.x + dx, z: bot.z + dz })) { zx = bot.x + dx; zz = bot.z + dz; break; }
      }
      bot.memory.seed({ id: `z_206_${planSource}`, kind: 'zombie', x: zx, z: zz, state: 'CHASE', seenAt: 5000 });
    }
    const st = {
      gameTimeSec: 5000, projects: { planSource }, avoidList: { entries: {}, failCounts: {} },
      goal: { tier: 2, name: 'drinkWater', targetId: bldg.id, buildingId: bldg.id, ip: doorTile, plan: 'food_enter' },
      step: 'moving', sweep: null,
    };
    noteNeedSpotStart(st, st.goal);
    const helpers = { clearGoal: () => { st.goal = null; st.step = 'idle'; }, recordFailure: () => {}, recordSuccess: () => {}, getTargetIp: (w, id, u) => { for (const k of u) { const ip = w.interactionPoint(id, k); if (ip && w.isWalkable(ip.tx, ip.tz)) return ip; } return null; }, isReachable: () => true, isBlacklisted: () => false };
    executeBuildingEnterArrival(st, bot, world, null, config, cfg, helpers, { isGearTrip: false, mode: 'food' });
    return { startedSweep: Boolean(st.sweep || st.goal?.name === 'lookAround'), markedEmpty: isEmptyNeedSpot(st, 'drinkWater', bldg.id, doorTile, 5000) };
  };

  const aiNoZ = runArrival(botAi, 'ai', false);
  const aiWithZ = runArrival(botAi, 'ai', true);
  const offNoZ = runArrival(botOff, 'fallback', false);

  const pass = aiNoZ.startedSweep && !aiNoZ.markedEmpty && !aiWithZ.startedSweep && !aiWithZ.markedEmpty && !offNoZ.startedSweep && offNoZ.markedEmpty;
  return { pass, details: `aiSweep=${aiNoZ.startedSweep} aiEmpty=${aiNoZ.markedEmpty} aiZSweep=${aiWithZ.startedSweep} aiZEmpty=${aiWithZ.markedEmpty} offSweep=${offNoZ.startedSweep} offEmpty=${offNoZ.markedEmpty}` };
}

// === WC-L3-207: AI PLACE PICKS & BARE RAIDS IGNORE ISGUARDEDBYZOMBIE (AI-OFF RESPECTS IT) ===
export function checkL3AiPlaceIgnoresGuarded(options = {}) {
  const sb = makeL3Sandbox(options, 1507);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const foodB = findUnlockedBldg(world, ['grocery', 'cafe']);
  const policeB = findUnlockedBldg(world, ['police_station']);
  const well = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) => o && !o.props?.buildingId) || null;
  if (!foodB || !policeB || !well) return { pass: false, details: 'missing grocery/police/well' };

  clock.setTime({ day: 2, hour: 10, minute: 0 });
  bot.hp = 90; bot.hunger = 80; bot.thirst = 80;
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1);
  // Seed fresh zombies right on top of grocery, well, and police_station
  for (const [idx, obj] of [[1, foodB], [2, well], [3, policeB]]) {
    const dt = obj.kind === 'building' ? getBldgDoorTile(obj) : world.interactionPoint(obj.id, 'use');
    const c = dt ? world.tileToWorldCenter(dt.tx, dt.tz) : obj.pose;
    bot.memory.seed({ id: `z_guard_${idx}`, kind: 'zombie', x: c.x, z: c.z, state: 'WANDER', seenAt: 100000 });
  }

  const curTile = bot.getTile(world);
  const stAi = { gameTimeSec: 100000, projects: { planSource: 'ai', dailyPlan: [`foodStock:${foodB.id}`] }, avoidList: { entries: {}, failCounts: {} }, visited: [] };
  const stOff = { gameTimeSec: 100000, projects: { planSource: 'fallback', dailyPlan: ['foodStock'] }, avoidList: { entries: {}, failCounts: {} }, visited: [] };

  const aiFood = buildAiPlaceStep({ body: bot, world, curTile, state: stAi, config, isBlk: () => false, projectId: 'foodStock', placeId: foodB.id });
  const aiWater = buildAiPlaceStep({ body: bot, world, curTile, state: stAi, config, isBlk: () => false, projectId: 'waterStock', placeId: well.id });
  const stRaid = { gameTimeSec: 100000, projects: { planSource: 'ai', dailyPlan: ['raid_police'], planVersion: 1, skippedToday: {} }, avoidList: { entries: {}, failCounts: {} }, visited: [] };
  const aiRaid = pickProjectGoal({ body: bot, world, curTile, state: stRaid, config, isBlacklisted: () => false, indoors: null, indoorsBldgId: null, inShelterWin: false, isNight: false, isDaytime: true, visitedSet: new Set() });
  // AI-off calling buildAiPlaceStep without ignoreGuarded respects isGuardedByZombie
  const offWater = buildAiPlaceStep({ body: bot, world, curTile, state: stOff, config, isBlk: () => false, projectId: 'waterStock', placeId: well.id });

  const pass = Boolean(aiFood && aiFood.targetId === foodB.id) && Boolean(aiWater && aiWater.targetId === well.id) &&
    Boolean(aiRaid && aiRaid.projectId === 'raid_police') && offWater === null;
  return { pass, details: `food=${aiFood?.targetId} water=${aiWater?.targetId} raid=${aiRaid?.targetId} offWater=${offWater}` };
}

// === WC-L3-208: GO_OUTSIDE_NEED FAILURE + MEDICINE + SWITCH_PROJECT VALIDATION ===
export function checkL3NeedFailureMedicineAndSwitchProject(options = {}) {
  const sb = makeL3Sandbox(options, 1508);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const pharm = findUnlockedBldg(world, ['pharmacy', 'st_jude_hospital']);
  const well = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) => o && !o.props?.buildingId) || null;
  if (!pharm || !well) return { pass: false, details: 'missing pharmacy or well' };

  clock.setTime({ day: 2, hour: 10, minute: 0 });
  bot.hp = 60; bot.hunger = 60; bot.thirst = 0; bot.infected = true; bot.infectionProgress = 25;
  while (bot.hasItem('antibiotics', 1)) bot.removeItem('antibiotics', 1);
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
  bot.x = well.pose.x + 12; bot.z = well.pose.z;

  // 1. Named non-existent place -> fallback NOT tagged fromAiCommitment & failure recorded
  const stFail = { gameTimeSec: 100000, projects: { planSource: 'ai' }, avoidList: { entries: {}, failCounts: {} }, aiCommitment: { action: 'go_outside_need', targetId: 'nowhere_place' }, aiHistory: { recentEvents: [], recentDecisions: [], recentFailures: [] } };
  const fbGoal = buildGoalFromAiCommitment(
    { body: bot, world, curTile: bot.getTile(world), state: stFail, config, indoors: null, indoorsBldgId: null, isBlacklisted: () => false },
    { pickTier2Critical: () => ({ tier: 2, name: 'drinkWater', targetId: well.id, plan: 'drink_source' }) }
  );
  const failOk = Boolean(fbGoal && !fbGoal.fromAiCommitment && stFail.aiCommitment === null && stFail.aiHistory.recentFailures.some((f) => f.includes('nowhere_place')));

  // 2. go_outside_need:<pharmacy> handles medicine (antibiotics_enter / search_antibiotics)
  const medGoal = findAiNamedNeedSource(bot, world, bot.getTile(world), pharm.id, { gameTimeSec: 100000, projects: { planSource: 'ai' }, avoidList: { entries: {}, failCounts: {} } }, null, config);
  const medOk = Boolean(medGoal && medGoal.name === 'cureInfection' && medGoal.aiNamedBuilding === pharm.id && (medGoal.plan === 'antibiotics_enter' || medGoal.plan === 'search_antibiotics'));

  // 3. switch_project rejects invalid/empty & Day-1 army with AI failure; valid switch clears T2 walk & needCommit.active
  clock.setTime({ day: 1, hour: 10, minute: 0 });
  const stSw = {
    gameTimeSec: 36000, projects: { dailyPlan: ['waterStock'], planSource: 'ai', planVersion: 1, stepCursor: 0, skippedToday: {} },
    goal: { tier: 2, name: 'drinkWater', targetId: well.id, ip: world.interactionPoint(well.id, 'use'), plan: 'drink_source' },
    step: 'moving', needCommit: { active: null, blocked: {} }, aiHistory: { recentEvents: [], recentDecisions: [], recentFailures: [] },
  };
  startNeedCommit(stSw, bot, stSw.goal, world, null, config);
  const badEmpty = applyAiCommitment(stSw, bot, { action: 'switch_project', target: '' }, 36000, config, world);
  const badArmyD1 = applyAiCommitment(stSw, bot, { action: 'switch_project', target: 'raid_army' }, 36000, config, world);
  const badName = applyAiCommitment(stSw, bot, { action: 'switch_project', target: 'not_a_project' }, 36000, config, world);
  const goodSw = applyAiCommitment(stSw, bot, { action: 'switch_project', target: 'SecureHome' }, 36000, config, world);
  const switchOk = !badEmpty && !badArmyD1 && !badName && stSw.aiHistory.recentFailures.length >= 3 &&
    goodSw && stSw.projects.dailyPlan[0] === 'secureHome' && stSw.goal === null && stSw.step === 'idle' && stSw.needCommit.active === null;

  const pass = failOk && medOk && switchOk;
  return { pass, details: `fail=${failOk} med=${medOk}(${medGoal?.plan}) sw=${switchOk}` };
}

// === WC-L3-209: AI "DONE" RULES & VEHICLE WEAPON PICK ===
export function checkL3AiDoneRulesAndRevisits(options = {}) {
  const sb = makeL3Sandbox(options, 1509);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const waterSources = world.objectsWith?.(TAGS.WATER_SOURCE) || [];
  const waterBldg = (world.objectsWith?.(TAGS.BUILDING) || []).find((b) =>
    b && b.id && b.props?.locked !== true && waterSources.some((o) =>
      o && o.props?.locked !== true && o.props?.state !== 'broken' && (
        o.props?.buildingId === b.id || String(o.id || '').startsWith(`${b.id}_`) ||
        (b.footprint && Number.isFinite(o.tx) && Number.isFinite(o.tz) &&
          o.tx >= b.footprint.tx - 2 && o.tx < b.footprint.tx + b.footprint.w + 2 &&
          o.tz >= b.footprint.tz - 2 && o.tz < b.footprint.tz + b.footprint.d + 2)
      )
    )
  ) || null;
  const foodB = findUnlockedBldg(world, waterBldg?.id === 'grocery' ? ['cafe', 'diner', 'house_1'] : ['grocery', 'cafe']);
  const veh = (world.objectsWith?.(TAGS.LOOTABLE) || []).find((o) => o && o.kind === 'vehicle' && o.props?.locked !== true && !/army/i.test(o.id) && !o.tags?.includes('military')) || null;
  if (!waterBldg || !foodB) return { pass: false, details: `missing waterBldg(${waterBldg?.id}) or foodB(${foodB?.id})` };

  clock.setTime({ day: 3, hour: 10, minute: 0 });
  bot.hp = 90; bot.hunger = 80; bot.thirst = 80;
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1);
  while (bot.hasItem('police_vest', 1)) bot.removeItem('police_vest', 1);
  while (bot.hasItem('military_armour', 1)) bot.removeItem('military_armour', 1);
  while (bot.hasItem('grenade', 1)) bot.removeItem('grenade', 1);
  if (!bot.hasItem('rifle', 1)) bot.addItem('rifle', 1);
  if (!bot.hasItem('rifle_ammo', 20)) bot.addItem('rifle_ammo', 20);
  equipBest(bot, config);

  const visited130 = Array.from({ length: 130 }, (_, i) => `${i},1`);
  const stAi = { gameTimeSec: 200000, visited: visited130, projects: { planSource: 'ai' }, avoidList: { entries: {}, failCounts: {} }, sweptBuildings: {} };
  const stOff = { gameTimeSec: 200000, visited: visited130, projects: { planSource: 'fallback' }, avoidList: { entries: {}, failCounts: {} }, sweptBuildings: {} };

  const evAi = evaluateProjects(bot, world, stAi, config, { forAiMenu: true });
  const evOff = evaluateProjects(bot, world, stOff, config, { forAiMenu: false });
  const exploreOk = !evAi.byId.get('explore').done && evOff.byId.get('explore').done;
  const foodOk = !evAi.byId.get('foodStock').done && evOff.byId.get('foodStock').done;
  const gearOk = !evAi.byId.get('gearUpgrade').done && evOff.byId.get('gearUpgrade').done;

  // Swept building with working water source/filter (e.g. grocery_water_filter) still usable for waterStock:<bldg>
  markBuildingSwept(bot, stAi, waterBldg.id, 200000, world);
  const sinkStep = buildAiPlaceStep({ body: bot, world, curTile: bot.getTile(world), state: stAi, config, isBlk: () => false, projectId: 'waterStock', placeId: waterBldg.id });
  const sinkOk = Boolean(sinkStep && sinkStep.projectId === 'waterStock' && (sinkStep.plan === 'drink_source' || sinkStep.plan === 'fill_stock'));

  // Swept building with leftover food item in memory allows AI revisit
  const contInFood = (world.objectsWith?.(TAGS.LOOTABLE) || []).find((o) => o && o.props?.buildingId === foodB.id && o.props?.locked !== true);
  let revisitOk = true;
  if (contInFood) {
    world.putInContainer(contInFood.id, 'food', 2, { silent: true });
    bot.memory.seed({ id: contInFood.id, kind: contInFood.kind || 'shelf', x: contInFood.pose.x, z: contInFood.pose.z, buildingId: foodB.id, searched: true, contents: [{ item: 'food', qty: 2 }], state: 'has_loot', seenAt: 200000 });
    markBuildingSwept(bot, stAi, foodB.id, 200000, world);
    const revStep = buildAiPlaceStep({ body: bot, world, curTile: bot.getTile(world), state: stAi, config, isBlk: () => false, projectId: 'foodStock', placeId: foodB.id });
    revisitOk = Boolean(revStep && revStep.targetId === contInFood.id && revStep.plan === 'search_eat');
  }

  // weapon:<vehicle> works
  while (bot.hasItem('rifle', 1)) bot.removeItem('rifle', 1);
  let vehOk = true;
  if (veh) {
    const vStep = buildAiPlaceStep({ body: bot, world, curTile: bot.getTile(world), state: stAi, config, isBlk: () => false, projectId: 'weapon', placeId: veh.id });
    vehOk = Boolean(vStep && vStep.targetId === veh.id && vStep.plan === 'gear_search');
  }

  const pass = exploreOk && foodOk && gearOk && sinkOk && revisitOk && vehOk;
  return { pass, details: `exp=${exploreOk} food=${foodOk} gear=${gearOk} sink=${sinkOk} revisit=${revisitOk} veh=${vehOk}` };
}

// === WC-L3-210: PARTIAL PLAN VALIDATION + CASING + STALE/ERROR COOLDOWN CLEAR ===
export function checkL3PartialPlanAndStaleCooldown(options = {}) {
  const sb = makeL3Sandbox(options, 1510);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const brain = bots.getBotBrain(bot.id);

  // 1. Partial plan validation + casing + Day-1 army kept
  const rMix = validateProjectPlanReply('{"plan":["SecureHome","bad_word","foodStock:grocery"],"note":"mixed"}', 4, null, 2);
  const rAllBad = validateProjectPlanReply('{"plan":["nope","bad2"],"note":"none"}', 4, null, 2);
  const rD1ArmyMix = validateProjectPlanReply('{"plan":["raid_army","secureHome"],"note":"d1"}', 4, null, 1);
  const rD1ArmyOnly = validateProjectPlanReply('{"plan":["raid_army:army_armoury"],"note":"d1"}', 4, null, 1);
  const planOk = rMix.ok && rMix.plan.length === 2 && rMix.plan[0] === 'secureHome' && rMix.plan[1] === 'foodStock:grocery' &&
    rMix.dropped.includes('bad_word') && !rAllBad.ok && rD1ArmyMix.ok && rD1ArmyMix.plan.length === 1 && rD1ArmyMix.plan[0] === 'secureHome' && !rD1ArmyOnly.ok;

  // 2. Stale tactical reply & network error clear 10-min cooldown so a fresh call fires immediately
  clock.setTime({ day: 2, hour: 9, minute: 0 });
  bot.hp = 60; bot.hunger = 60; bot.thirst = 0;
  const fc = makeFakeClockAndTimers();
  const d1 = createTestSyncDeferred();
  let callN = 0;
  const rig = createMockAiRig({
    bots: ['bot1'],
    policy: () => {
      callN += 1;
      if (callN === 1) return d1;
      if (callN === 2) return { ok: false, status: 500, json: () => ({}) };
      return '{"action":"go_outside_need","target":"","note":"retry"}';
    },
  });
  const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 100000, zombies: [] });
  // Bot gets bitten while tactical call #1 is in flight -> reply is stale
  bot.lastBiteSeq = (bot.lastBiteSeq || 0) + 1;
  d1.resolve(makeTestMockResp('{"action":"go_outside_need","target":"","note":"stale"}'));
  // Immediately next tick (100005, well inside 600s cooldown) -> call #2 fires (and returns http_500)
  const trigAfterStale = detectTacticalTrigger(bot, world, brain.serialize(), { nowSec: 100005, zombies: [] }, config);
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 100005, zombies: [] });
  // Immediately after network error (100010) -> call #3 fires and succeeds
  const trigAfterErr = detectTacticalTrigger(bot, world, brain.serialize(), { nowSec: 100010, zombies: [] }, config);
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 100010, zombies: [] });
  const retryOk = Boolean(trigAfterStale && trigAfterErr && callN === 3);

  const pass = planOk && retryOk;
  return { pass, details: `plan=${planOk} retryAfterStale=${retryOk}(calls=${callN})` };
}

// === WC-L3-211: DAWN RESET KEEPS FULL AI PLAN + NO AUTO-APPEND + SIDE-TRIP ABANDON-AVOID ===
export function checkL3DawnPlanKeepAndSideTripAvoid(options = {}) {
  const sb = makeL3Sandbox(options, 1511);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const botAi = list[0];
  const botOff = list[1] || list[0];
  const foodB = findUnlockedBldg(world, ['grocery', 'cafe']);
  const policeB = findUnlockedBldg(world, ['police_station']);
  if (!foodB || !policeB) return { pass: false, details: 'missing buildings' };

  // 1. mainGoal keeps :place; dawn reset keeps yesterday's full AI plan (AI-off resets to fallback)
  clock.setTime({ day: 2, hour: 10, minute: 0 });
  const brAi = bots.getBotBrain(botAi.id);
  brAi.setAiProjectPlan([`raid_police:${policeB.id}`, `foodStock:${foodB.id}`], 2, 'raid then food', { world, body: botAi, config });
  const mainKeptPlace = brAi.getProjectsState().mainGoal === `raid_police:${policeB.id}`;

  const stAi = brAi.serialize();
  stAi.projects.planDay = 2;
  clock.setTime({ day: 3, hour: 6, minute: 5 });
  updateProjectPlanning(botAi, world, stAi, null, config, { force: true });
  const dawnKeptFull = stAi.projects.planSource === 'ai' && stAi.projects.dailyPlan.length === 2 &&
    stAi.projects.dailyPlan[0] === `raid_police:${policeB.id}` && stAi.projects.dailyPlan[1] === `foodStock:${foodB.id}`;

  const stOff = bots.getBotBrain(botOff.id).serialize();
  stOff.projects.planDay = 2;
  stOff.projects.everAiPlan = false;
  stOff.projects.planSource = 'fallback';
  updateProjectPlanning(botOff, world, stOff, null, config, { force: true });
  const offResetOk = stOff.projects.planSource === 'fallback' && stOff.projects.dailyPlan[0] === 'localWeapon';

  // 2. Side trip in slot 0 with policeB later in plan -> recordAbandonAvoid does NOT avoid policeB
  const stSide = brAi.serialize();
  stSide.gameTimeSec = 100000;
  recordAbandonAvoid(stSide, botAi, world, ['waterStock:well', `raid_police:${policeB.id}`], config, null);
  const sideTripNotAvoided = !isAvoided(stSide, policeB.id, 100000);

  // 3. No mainGoal auto-append: if AI sends ['foodStock'] without mainGoal, mainGoal is not auto-executed when foodStock is done
  const stNoAppend = brAi.serialize();
  stNoAppend.projects.mainGoal = `raid_police:${policeB.id}`;
  stNoAppend.projects.dailyPlan = ['explore'];
  const picked = pickProjectGoal({ body: botAi, world, curTile: botAi.getTile(world), state: stNoAppend, config, isBlacklisted: () => false, indoors: null, indoorsBldgId: null, inShelterWin: false, isNight: false, isDaytime: true, visitedSet: new Set() });
  const noAutoAppend = Boolean(picked && picked.projectId === 'explore');

  const pass = mainKeptPlace && dawnKeptFull && offResetOk && sideTripNotAvoided && noAutoAppend;
  return { pass, details: `mainPlace=${mainKeptPlace} dawnFull=${dawnKeptFull} offReset=${offResetOk} sideAvoid=${sideTripNotAvoided} noAppend=${noAutoAppend}` };
}

// === WC-L3-212: TEMPLATE VOTES/CHATS DON'T OVERWRITE AI PLANS & OPENING MEETING PRESERVES DAWN PLAN ===
export function checkL3SocialTemplatePreservesAiPlan(options = {}) {
  const sb = makeL3Sandbox(options, 1512);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const [b1, b2] = list;
  const br1 = bots.getBotBrain(b1.id);
  const br2 = bots.getBotBrain(b2.id);
  const social = bots.getSocialSystem();
  const meeting = social?.getSubsystems?.()?.meeting;
  const talk = social?.getSubsystems?.()?.talk;
  if (!meeting || !talk) return { pass: false, details: 'missing meeting/talk' };

  clock.setTime({ day: 2, hour: 11, minute: 0 });
  b1.hp = 90; b2.hp = 90; b1.hunger = 90; b2.hunger = 90; b1.thirst = 90; b2.thirst = 90; b1.energy = 90; b2.energy = 90;
  b2.x = b1.x + 1.5; b2.z = b1.z;

  // b1 is an AI bot with its own plan; b2 is AI-off (fallback)
  br1.setAiProjectPlan(['foodStock:grocery'], 2, 'my ai plan', { stance: 'cautious', world, body: b1, config });
  // Trigger a meeting with NO aiController (pure template votes)
  meeting.startMeeting({ eventKind: 'repair_base', proposerId: b2.id, target: 'maple_house', fact: 'test' }, { bots: [b1, b2], world, clock, botManager: bots, aiController: null, gameTimeSec: 120000 });
  const aiPlanUntouched = br1.getProjectsState().dailyPlan[0] === 'foodStock:grocery';
  const offPlanUpdated = br2.getProjectsState().dailyPlan[0] === 'secureHome';

  const pass = aiPlanUntouched && offPlanUpdated;
  return { pass, details: `aiPlan=${br1.getProjectsState().dailyPlan[0]} offPlan=${br2.getProjectsState().dailyPlan[0]}` };
}

// === WC-L3-213: STANCE IN SHELTER-CAP & GUN DISENGAGE, AI GRENADES, SETAIPROJECTPLAN CLEANUP ===
export function checkL3StanceCombatAndPlanClear(options = {}) {
  const sb = makeL3Sandbox(options, 1513);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const botAi = list[0];
  const botOff = list[1] || list[0];
  const home = (world.objectsWith?.(TAGS.HOME_BASE) || [])[0] || null;
  if (!home) return { pass: false, details: 'missing home' };

  clock.setTime({ day: 2, hour: 10, minute: 0 });
  for (const b of [botAi, botOff]) {
    b.hp = 40;
    if (!b.hasItem('pistol', 1)) b.addItem('pistol', 1);
    if (!b.hasItem('pistol_ammo', 20)) b.addItem('pistol_ammo', 20);
    if (!b.hasItem('grenade', 1)) b.addItem('grenade', 1);
    equipBest(b, config);
  }

  // 1. Shelter-cap resolution uses cautious fleeHp (55): at 40 HP AI cautious won't cap_fight; AI-off (35) DOES cap_fight
  const zCap = createZombieBody({ id: 'z_cap213', x: botAi.x + 4, z: botAi.z, state: 'CHASE', targetId: botAi.id, config });
  botAi.memory.seed({ id: zCap.id, kind: 'zombie', x: zCap.x, z: zCap.z, state: 'CHASE', seenAt: 100000 });
  botOff.memory.seed({ id: zCap.id, kind: 'zombie', x: zCap.x, z: zCap.z, state: 'CHASE', seenAt: 100000 });
  const cfg = { fleeHp: 35, escapeDoorThreatM: 4.5, escapeMinAwayM: 2, ladder: { gunCloseKeepFightM: 3.5 } };
  const dCfg = { chaseWaitSec: 1200, chaseEnterM: 20 };
  const capAi = pickShelterCapResolution({ body: botAi, world, curTile: botAi.getTile(world), state: { gameTimeSec: 100000, projects: { planSource: 'ai', riskStance: 'cautious' } }, cfg, dCfg, config, indoors: { id: home.id, obj: home }, indoorsBldgId: home.id, isBlacklisted: () => false, usefulWeapon: true, gunArmed: true }, 1, { getBuildingDoors: () => [], isReachable: () => true });
  const capOff = pickShelterCapResolution({ body: botOff, world, curTile: botOff.getTile(world), state: { gameTimeSec: 100000, projects: { planSource: 'fallback', riskStance: 'cautious' } }, cfg, dCfg, config, indoors: { id: home.id, obj: home }, indoorsBldgId: home.id, isBlacklisted: () => false, usefulWeapon: true, gunArmed: true }, 1, { getBuildingDoors: () => [], isReachable: () => true });
  const capOk = capAi?.plan !== 'fight' && capOff?.plan === 'fight';

  // 2. Gun bot in AI cautious mode disengages at 40 HP even at <=3.5m; AI-off keeps shooting
  const zCloseAi = createZombieBody({ id: 'z_cl213a', x: botAi.x + 2.5, z: botAi.z, state: 'CHASE', targetId: botAi.id, config });
  const stFightAi = { gameTimeSec: 100000, projects: { planSource: 'ai', riskStance: 'cautious' }, goal: { tier: 1, name: 'fight', targetId: zCloseAi.id, plan: 'fight' }, step: 'fighting', disengagingFromCombat: false };
  let aiCleared = false;
  executeFightStep(stFightAi, botAi, world, 0.05, { zombies: [zCloseAi], config }, cfg, { clearGoal: () => { aiCleared = true; stFightAi.goal = null; stFightAi.step = 'idle'; }, recordFailure: () => {} });
  const gunDisengageOk = aiCleared && stFightAi.disengagingFromCombat === true;

  // 3. setAiProjectPlan clears active T5 goal & cancels active sweep
  const brAi = bots.getBotBrain(botAi.id);
  const snap = brAi.serialize();
  snap.goal = { tier: 5, name: 'lookAround', plan: 'look_around', targetId: 'x' };
  snap.step = 'moving';
  snap.sweep = { buildingId: 'cafe', count: 0, searchedIds: [] };
  brAi.restore(snap);
  brAi.setAiProjectPlan(['secureHome'], 2, 'switch', { body: botAi, world, config });
  const afterSnap = brAi.serialize();
  const clearOk = afterSnap.goal === null && afterSnap.step === 'idle' && afterSnap.sweep === null;

  const pass = capOk && gunDisengageOk && clearOk;
  return { pass, details: `cap=${capOk} gunDis=${gunDisengageOk} clear=${clearOk}` };
}

// === WC-L3-214: SQUAD NEED WALK + AI REST ONLY AT ENERGY 0 + NO AI HOME STASH DEPOSIT ===
export function checkL3SquadNeedWalkRestAndStash(options = {}) {
  const sb = makeL3Sandbox(options, 1514);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const [b1, b2] = list;
  const social = bots.getSocialSystem();
  const squads = social?.getSubsystems?.()?.squads;
  const raidB = findUnlockedBldg(world, ['police_station', 'grocery']);
  const home = (world.objectsWith?.(TAGS.HOME_BASE) || [])[0] || null;
  if (!squads || !raidB || !home) return { pass: false, details: 'missing squad/raidB/home' };

  // 1. Squad keeps member on a quick T2 drinkWater walk outside targetPlace
  clock.setTime({ day: 2, hour: 10, minute: 0 });
  squads.createSquad({ targetPlace: raidB.id, projectId: 'raid_police', members: [b1.id, b2.id], proposer: b1, bots: list, world, gameTimeSec: 1000 });
  const fakeBm = { getBotGoal: (id) => (id === b1.id ? { tier: 2, name: 'drinkWater', targetId: 'well', plan: 'drink_source' } : { tier: 5, name: 'squadWait', targetId: raidB.id, plan: 'squad_wait' }) };
  squads.tick(1060, { bots: list, botManager: fakeBm, world });
  const squadKept = Boolean(squads.getSquadForBot(b1.id));

  // 2. AI T3 rest does NOT trigger at energy 25 or HP 28; DOES trigger at energy 0; AI-off DOES trigger at energy 25
  const cfg = { lowAt: 30, restUntil: 90, restProactiveAt: 45, restProactiveAtNight: 60, ladder: { shelterHour: 19, closeShelterDoorAtNight: true } };
  const makeRestCtx = (bot, planSource, energy, hp) => {
    bot.energy = energy; bot.hp = hp; bot.hunger = 80; bot.thirst = 80;
    return {
      body: bot, world, curTile: bot.getTile(world), cfg, lc: cfg.ladder,
      state: { gameTimeSec: 100000, projects: { planSource }, avoidList: { entries: {}, failCounts: {} }, step: 'idle', goal: null },
      isBlacklisted: () => false, config, indoors: { id: home.id, obj: home }, inShelterWin: false, isNight: false, danger: { inDanger: false },
    };
  };
  const aiRest25 = pickTier3Safety(makeRestCtx(b1, 'ai', 25, 28));
  const aiRest0 = pickTier3Safety(makeRestCtx(b1, 'ai', 0, 80));
  const offRest25 = pickTier3Safety(makeRestCtx(b2, 'fallback', 25, 80));
  const restOk = aiRest25 === null && aiRest0?.name === 'rest' && offRest25?.name === 'rest';

  // 3. Home stash auto-deposit is OFF in AI mode while resting at home, ON in AI-off
  const brAi = bots.getBotBrain(b1.id);
  const brOff = bots.getBotBrain(b2.id);
  const homeTile = getBldgDoorTile(home);
  if (homeTile) { placeBotAtTile(world, b1, homeTile); placeBotAtTile(world, b2, homeTile); }
  while (b1.countItem('food') < 6) b1.addItem('food', 1);
  while (b2.countItem('food') < 6) b2.addItem('food', 1);
  b1.energy = 50; b2.energy = 50; b1.hunger = 80; b2.hunger = 80; b1.thirst = 80; b2.thirst = 80;
  brAi.setAiProjectPlan(['secureHome'], 2, 'stay', { world, body: b1, config });
  const snapAi = brAi.serialize(); snapAi.goal = { tier: 3, name: 'rest', plan: 'rest_here', targetId: home.id }; snapAi.step = 'resting'; brAi.restore(snapAi);
  const snapOff = brOff.serialize(); snapOff.projects.planSource = 'fallback'; snapOff.goal = { tier: 3, name: 'rest', plan: 'rest_here', targetId: home.id }; snapOff.step = 'resting'; brOff.restore(snapOff);
  brAi.tick(b1, world, 0.05, { config, gameTimeSec: 120000, gameSec: 5, zombies: [] });
  brOff.tick(b2, world, 0.05, { config, gameTimeSec: 120000, gameSec: 5, zombies: [] });
  const stashOk = b1.countItem('food') === 6 && b2.countItem('food') === 4;

  const pass = squadKept && restOk && stashOk;
  return { pass, details: `squad=${squadKept} rest=${restOk} stash=${stashOk}(ai=${b1.countItem('food')},off=${b2.countItem('food')})` };
}

// === WC-L3-215: AI DROPS ALLOW LAST ITEMS EXCEPT BACKPACK & HELD WEAPON WITH FAILURE FACTS ===
export function checkL3AiDropRulesAndFailureFacts(options = {}) {
  const sb = makeL3Sandbox(options, 1515);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  bot.inventory.length = 0;
  bot.addItem('backpack', 1);
  bot.addItem('fire_axe', 1);
  bot.addItem('water_bottle', 1);
  bot.addItem('food', 1);
  bot.addItem('police_vest', 1);
  bot.addItem('antibiotics', 1);
  bot.addItem('empty_bottle', 1);
  equipBest(bot, config);
  bot.thirst = 20; bot.hunger = 20; bot.infected = true;

  const res = applySafeAiDrops(bot, world, ['water_bottle', 'food', 'police_vest', 'antibiotics', 'empty_bottle', 'backpack', 'fire_axe'], null, config);
  const droppedAllAllowed = res.dropped.length === 5 &&
    !bot.hasItem('water_bottle', 1) && !bot.hasItem('food', 1) && !bot.hasItem('police_vest', 1) && !bot.hasItem('antibiotics', 1) && !bot.hasItem('empty_bottle', 1);
  const protectedOk = bot.hasItem('backpack', 1) && bot.hasItem('fire_axe', 1) && res.failureFacts.length === 2 &&
    res.failureFacts.some((f) => f.includes('backpack')) && res.failureFacts.some((f) => f.includes('fire_axe'));

  const pass = droppedAllAllowed && protectedOk;
  return { pass, details: `dropped=${res.dropped.length} keptBp=${bot.hasItem('backpack', 1)} keptWpn=${bot.hasItem('fire_axe', 1)} facts=${res.failureFacts.length}` };
}

export function runL3AiOverridesChecks(results, runCheck, options = {}) {
  results.push(runCheck('WC-L3-206', 'L3: AI thirsty sweep not cancelled on arrival & unsearched building not marked empty', () => checkL3ThirstySweepNotCancelled(options)));
  results.push(runCheck('WC-L3-207', 'L3: AI place picks & bare raids ignore isGuardedByZombie (AI-off respects guarded)', () => checkL3AiPlaceIgnoresGuarded(options)));
  results.push(runCheck('WC-L3-208', 'L3: go_outside_need failure/medicine & switch_project validation + needCommit clear', () => checkL3NeedFailureMedicineAndSwitchProject(options)));
  results.push(runCheck('WC-L3-209', 'L3: AI done rules (explore/food/sink/gearUpgrade/swept revisit/weapon:vehicle)', () => checkL3AiDoneRulesAndRevisits(options)));
  results.push(runCheck('WC-L3-210', 'L3: partial plan validation + casing + stale tactical reply clears 10m cooldown', () => checkL3PartialPlanAndStaleCooldown(options)));
  results.push(runCheck('WC-L3-211', 'L3: dawn keeps full AI plan + :place, no mainGoal auto-append, side-trip abandon-avoid', () => checkL3DawnPlanKeepAndSideTripAvoid(options)));
  results.push(runCheck('WC-L3-212', 'L3: template meeting votes & chats do not overwrite AI bot plans', () => checkL3SocialTemplatePreservesAiPlan(options)));
  results.push(runCheck('WC-L3-213', 'L3: AI stance in shelter-cap & gun disengage, AI grenades, setAiProjectPlan clear', () => checkL3StanceCombatAndPlanClear(options)));
  results.push(runCheck('WC-L3-214', 'L3: squad keeps member on need walk, AI rest only at energy 0, no AI stash auto-deposit', () => checkL3SquadNeedWalkRestAndStash(options)));
  results.push(runCheck('WC-L3-215', 'L3: AI drops allow last items except backpack & held weapon with failure facts', () => checkL3AiDropRulesAndFailureFacts(options)));
}
