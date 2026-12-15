// === WORLD_CHECK_L3_VALUE ===
// Pure Layer 3 Value Step light startup checks (WC-L3-27..32) + registers HEAVY WC-L3-33.
// Zero network calls, zero Three.js, zero DOM, zero window.

import { TAGS, computePerimeterLayout } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { createBotLog } from '../bots/botLog.js';
import { equipBest } from '../bots/equip.js';
import { valueNow, keepOrGive } from '../bots/itemValue.js';
import { seedLocalTownKnowledge } from '../bots/placeRep.js';
import { createAnimTrackState, decideBotAnim } from '../bots/animState.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { executeBuildingEnterArrival, advanceBuildingSweep } from '../bots/lookAround.js';
import { executeMovingStep } from '../bots/needsSteps.js';
import { createAvoidState } from '../bots/avoidList.js';
import { getTargetIp, isReachable } from '../bots/targetFinders.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
import { checkL3ValueMultiDayRun } from './worldCheckL3ValueHeavy.js';

export { checkL3ValueMultiDayRun };

// === WC-L3-27: ITEM VALUES & KEEP_OR_GIVE ===
export function checkL3ItemValues(options = {}) {
  const config = options.config || null;
  const bot = createBotBody({ id: 'b_val', hunger: 90, thirst: 90, hp: 100, config });

  // 1. Food value rises as hunger drops below lowAt
  const fFull = valueNow(bot, 'food', { config, day: 1, hunger: 80 });
  const fLow = valueNow(bot, 'food', { config, day: 1, hunger: 20 });
  const fCrit = valueNow(bot, 'food', { config, day: 1, hunger: 5 });
  const foodRises = fFull < fLow && fLow < fCrit;

  // 2. 2nd antibiotic is worth less than the 1st
  const abx1 = valueNow(bot, 'antibiotics', { config, day: 1, ownedCount: 0 });
  const abx2 = valueNow(bot, 'antibiotics', { config, day: 1, ownedCount: 1 });
  const abxDrops = abx2 < abx1;

  // 3. Gun without matching ammo is x0.5 of gun with ammo
  const pNoAmmo = valueNow(bot, 'pistol', { config, day: 1, ignorePhase: true });
  bot.addItem('pistol_ammo', 2);
  const pWithAmmo = valueNow(bot, 'pistol', { config, day: 1, ignorePhase: true });
  const gunHalf = Math.abs(pNoAmmo - pWithAmmo * 0.5) < 0.05;

  // 4. keepOrGive: gives spare food to starving asker; keeps last antibiotic unless asker is sick & liked
  bot.hunger = 90;
  bot.addItem('food', 2);
  const starvingFoodNeed = valueNow(bot, 'food', { config, day: 1, hunger: 5, ownedCount: 0 });
  const givesSpareFood = keepOrGive(bot, 'food', starvingFoodNeed, 0, { config, day: 1 });

  bot.addItem('antibiotics', 1);
  const healthyNeed = valueNow(bot, 'antibiotics', { config, day: 1, hp: 100, ownedCount: 0 });
  const keepsLastAbx = !keepOrGive(bot, 'antibiotics', healthyNeed, 0, { config, day: 1 });
  const sickNeed = valueNow(bot, 'antibiotics', { config, day: 1, sick: true, ownedCount: 0 });
  const givesSickLiked = keepOrGive(bot, 'antibiotics', sickNeed, 2, { config, day: 1 });

  const pass = foodRises && abxDrops && gunHalf && givesSpareFood && keepsLastAbx && givesSickLiked;
  return {
    pass,
    details: pass
      ? `food ${fFull}->${fLow}->${fCrit}; abx ${abx1}->${abx2}; gunNoAmmo ${pNoAmmo}/${pWithAmmo}; keepOrGive OK`
      : `food=${foodRises} abx=${abxDrops} gun=${gunHalf} give=${givesSpareFood}/${keepsLastAbx}/${givesSickLiked}`,
  };
}

// === WC-L3-28: PLACE REPUTATION SEEDED AT SPAWN WITHOUT CONTAINER CONTENTS ===
export function checkL3PlaceRepAtSpawn(options = {}) {
  const sb = makeL3Sandbox(options, 1328);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots } = sb;

  const bot = bots.spawn()[0];
  const pol = bot.memory.get('police_station');
  const hasPolice = Boolean(pol && pol.kind === 'building' && Number.isFinite(pol.x) && Number.isFinite(pol.z) && Number(pol.rep?.weapons) >= 0.8);
  const allMem = bot.memory.recall(null, bot);
  const noContainersKnown = allMem.every((e) => (e.kind === 'building' || (e.kind === 'garden_plot' && e.state !== 'ripe')) && !Array.isArray(e.contents));
  const pass = hasPolice && noContainersKnown && allMem.length >= 10;
  return {
    pass,
    details: pass
      ? `spawn knows ${allMem.length} landmarks incl. police_station (weapons=${pol.rep.weapons}), 0 containers/contents`
      : `pol=${hasPolice} noCont=${noContainersKnown} mem=${allMem.length}`,
  };
}

// === WC-L3-29: AI PLAN [gearUpgrade] TARGETS police_station; UNARMED USES gearUp/localWeapon ===
export function checkL3UpgradeByPhase(options = {}) {
  const sb = makeL3Sandbox(options, 1329);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const ent = world.getEntranceTile(home);
  const startPos = world.tileToWorldCenter(ent.tx, ent.tz);

  const makeFedBot = (id, armed) => {
    const b = createBotBody({ id, x: startPos.x, z: startPos.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config });
    seedLocalTownKnowledge(b, world, config);
    if (armed) { b.addItem('fire_axe', 1); equipBest(b, config); }
    return b;
  };

  for (const wid of (home.props?.windowIds || [])) world.barricade(wid, { silent: true });
  const lay = computePerimeterLayout(world, home.id);
  for (const pt of [...lay.fences, ...lay.gates]) {
    if (world.isWalkable(pt.tx, pt.tz)) world.addFenceSegment({ tx: pt.tx, tz: pt.tz, facing: pt.facing, material: 'wood', hp: 60, buildingId: home.id, isGate: Boolean(pt.isGate) }, { silent: true });
  }

  // 1. Axe-armed bot with AI plan [gearUpgrade] -> targets police_station
  clock.setTime({ day: 3, hour: 10, minute: 0 });
  const bUpg = makeFedBot('b_upg', true);
  bUpg.addItem('food', 5); bUpg.addItem('water_bottle', 4);
  const brUpg = createNeedsBrain(0);
  brUpg.setAiProjectPlan(['gearUpgrade'], 3);
  brUpg.tick(bUpg, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const gUpg = brUpg.getGoal();
  const upgOk = Boolean(gUpg && (gUpg.name === 'upgradeGear' || gUpg.name === 'gearUp') && gUpg.targetId === 'police_station');

  // 2. Unarmed bot still uses gearUp (localWeapon)
  const bUnarmed = makeFedBot('b_unarmed', false);
  const cont = world.objectsWith(TAGS.LOOTABLE).find((o) => o.props?.buildingId === home.id && o.interactionPoints?.search);
  if (cont) {
    bUnarmed.facePoint(cont.pose.x, cont.pose.z);
    bUnarmed.memory.scan(bUnarmed, world, world, 0, config, { force: true });
  }
  const brUnarmed = createNeedsBrain(2);
  brUnarmed.tick(bUnarmed, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const gUnarmed = brUnarmed.getGoal();
  const unarmedOk = Boolean(gUnarmed && gUnarmed.name === 'gearUp');

  const pass = upgOk && unarmedOk;
  return {
    pass,
    details: pass
      ? `gearUpgrade->${gUpg.name}(${gUpg.targetId}); unarmed->gearUp`
      : `upg=${gUpg?.name}/${gUpg?.targetId} unarmed=${gUnarmed?.name}`,
  };
}

// === WC-L3-30: ARRIVAL SWEEP (P23/N3) SWEEPS <= CAP ON GEAR_ENTER; THREAT CANCELS & MARKS SWEPT ===
export function checkL3LookAroundSweep(options = {}) {
  const sb = makeL3Sandbox(options, 1330);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;

  const pol = world.getObject('police_station') || world.objectsWith(TAGS.BUILDING)[0];
  const door = pol?.props?.doorIds?.[0] ? world.getObject(pol.props.doorIds[0]) : null;
  if (!pol || !door?.props?.insideTile) return { pass: false, details: 'missing police_station door' };
  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const cap = Number(config?.values?.gearTripMaxContainers ?? 6);
  const cfg = { criticalAt: 10, lowAt: 30, barricadeWood: 2, ladder: { hpCriticalAt: 25 } };

  // 1. Direct executeBuildingEnterArrival on police_station sweeps 1..gearTripMaxContainers & marks swept
  const bot = createBotBody({ id: 'b_sweep', x: inW.x, z: inW.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config, botLog: bots.botLog });
  seedLocalTownKnowledge(bot, world, config);
  const st = {
    gameTimeSec: 18, step: 'moving', sweptBuildings: {}, sweep: null, avoidList: createAvoidState(),
    projects: { planVersion: 0 },
    goal: { tier: 5, name: 'upgradeGear', targetId: pol.id, plan: 'gear_enter', planVersion: 0 },
  };
  const helpers = {
    clearGoal: (b) => { st.goal = null; st.step = 'idle'; if (b) b.clearPath(); },
    recordFailure: () => {},
    recordSuccess: () => {},
    getTargetIp, isReachable, isBlacklisted: () => false,
  };
  executeBuildingEnterArrival(st, bot, world, bots.botLog, config, cfg, helpers, { isGearTrip: true });
  for (let i = 0; i < 400 && st.step === 'moving' && st.goal; i += 1) {
    st.gameTimeSec += 18;
    executeMovingStep(st, bot, world, 0.05, 18, bots.botLog, config, cfg, helpers);
    if (st.sweptBuildings[pol.id]) break;
  }
  const searchedEntries = bot.memory.recall(null, bot).filter((e) => e.searched && e.buildingId === pol.id);
  const safeSweepOk = searchedEntries.length >= 1 && searchedEntries.length <= cap &&
    Boolean(st.sweptBuildings[pol.id]) && Boolean(bot.memory.get(pol.id)?.swept);

  // 2. Active sweep with zombie within 8 m cancels via advanceBuildingSweep (no rescan wipe) & marks swept
  const bThreat = createBotBody({ id: 'b_thr', x: inW.x, z: inW.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config });
  seedLocalTownKnowledge(bThreat, world, config);
  const zNear = createZombieBody({ id: 'z_near_sw', x: inW.x + 5.0, z: inW.z, config });
  bThreat.memory.seed({ id: zNear.id, kind: 'zombie', x: zNear.x, z: zNear.z, state: 'CHASE', seenAt: 18 });
  const stThr = {
    gameTimeSec: 18, step: 'moving', sweptBuildings: {}, avoidList: createAvoidState(),
    projects: { planVersion: 0 },
    goal: { tier: 5, name: 'lookAround', targetId: pol.id, buildingId: pol.id, plan: 'look_around', planVersion: 0 },
    sweep: { buildingId: pol.id, count: 0, startedGameSec: 18, searchedIds: [], maxContainers: cap, maxGameSec: 7200, mode: 'gear', projectId: null },
  };
  let cleared = false;
  advanceBuildingSweep(stThr, bThreat, world, bots.botLog, config, cfg, {
    clearGoal: () => { cleared = true; stThr.goal = null; stThr.step = 'idle'; },
    getTargetIp, isReachable, isBlacklisted: () => false,
  });
  const threatCancelledAndMarked = cleared && Boolean(stThr.sweptBuildings[pol.id]) && Boolean(bThreat.memory.get(pol.id)?.swept);

  const pass = safeSweepOk && threatCancelledAndMarked;
  return {
    pass,
    details: pass
      ? `gear_enter swept ${searchedEntries.length}<=${cap} containers in ${pol.id}; zombie<=8m cancelled & marked swept`
      : `searched=${searchedEntries.length} swept=${st.sweptBuildings[pol.id]}/${bot.memory.get(pol.id)?.swept} thrCancel=${threatCancelledAndMarked}`,
  };
}

// === WC-L3-31: HUNGRY SEARCH TARGETS UNSEARCHED FURNITURE OVER EMPTIED CAR ===
export function checkL3HungrySearchTargetsUnsearched(options = {}) {
  const sb = makeL3Sandbox(options, 1331);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const furns = world.objectsWith(TAGS.LOOTABLE).filter((o) => o.kind === 'furniture' && o.props?.buildingId === home.id && o.interactionPoints?.search && o.props?.locked !== true);
  const car = world.objectsWith(TAGS.LOOTABLE).find((o) => o.kind === 'vehicle' && o.interactionPoints?.search);
  if (furns.length < 2 || !car) return { pass: false, details: 'need >=2 furniture containers + 1 vehicle' };

  // Empty the car completely (and leave non-food or empty); leave furniture containers unsearched
  for (const c of [...(car.props?.contents || [])]) world.takeFromContainer(car.id, c.item, c.qty, { silent: true });
  world.putInContainer(car.id, 'flashlight', 1, { silent: true }); // non-food leftover -> must stay 'nofood'
  world.putInContainer(furns[0].id, 'food', 1, { silent: true });
  world.putInContainer(furns[1].id, 'food', 1, { silent: true });

  const ipCar = car.interactionPoints.search;
  const startPos = world.tileToWorldCenter(ipCar.tx, ipCar.tz);
  const bot = createBotBody({ id: 'b_hung', x: startPos.x, z: startPos.z, hp: 100, hunger: 12, thirst: 90, energy: 90, fear: 0, config });
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1);

  // Put emptied/nofood car AND both unsearched reachable furniture containers in memory
  bot.memory.seed({ id: car.id, kind: 'vehicle', x: car.pose.x, z: car.pose.z, state: 'nofood', seenAt: 0, searched: true, contents: [{ item: 'flashlight', qty: 1 }], lootable: true });
  for (const f of furns.slice(0, 2)) {
    const fType = String(f.props?.furnitureType || 'cupboard');
    bot.memory.seed({ id: f.id, kind: fType, x: f.pose.x, z: f.pose.z, state: 'has_loot', seenAt: 0, buildingId: home.id, lootable: true });
  }

  const brain = createNeedsBrain(0);
  brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const goal = brain.getGoal();
  const pickedFurn = Boolean(goal && goal.name === 'eatFood' && (goal.targetId === furns[0].id || goal.targetId === furns[1].id));

  const pass = pickedFurn;
  return {
    pass,
    details: pass
      ? `hungry bot targeted ${goal.targetId} (not ${car.id})`
      : `goal=${goal?.name}/${goal?.targetId}`,
  };
}

// === WC-L3-32: ANIMATION RECOVERY (NO GLIDING) & DOWNLOAD LOG ANIMS ===
export function checkL3AnimRecoveryAndLog(options = {}) {
  const config = options.config || null;
  const movingOneShotMaxSec = Math.max(0.1, Number(config?.values?.movingOneShotMaxSec ?? 0.5));

  // Headless verification of decideBotAnim state machine across vault/Jump and attack one-shots
  let curAnim = 'idle';
  let inOneShot = false;
  let oneShotLeft = 0;
  const playMock = (name, opts = {}) => {
    curAnim = name;
    const loop = opts.loop !== undefined ? Boolean(opts.loop) : (name === 'walk' || name === 'run' || name === 'idle');
    inOneShot = !loop;
    oneShotLeft = inOneShot ? 0.35 : 0;
  };
  const bot = { id: 'bot1', x: 0, z: 0, hp: 100, dead: false, running: false, heldItem: 'bat', lastAttackSeq: 0, lastAttackWeapon: null, vault: null, currentAction: null, path: [{ tx: 0, tz: 0 }, { tx: 6, tz: 0 }], pathIndex: 1 };
  const track = createAnimTrackState(bot, 0);
  const step = (dt) => {
    const d = decideBotAnim(bot, track, dt, { current: curAnim, isPlayingOneShot: inOneShot }, { movingOneShotMaxSec });
    if (d.cmd === 'play') playMock(d.name, d.opts);
    if (inOneShot) { oneShotLeft -= dt; if (oneShotLeft <= 0) inOneShot = false; }
  };

  bot.vault = { t: 0, dur: 0.4, startX: 0, startZ: 0, endX: 1, endZ: 0, windowId: 'w1' };
  for (let i = 0; i < 8; i += 1) { bot.vault.t += 0.05; bot.x += 0.12; step(0.05); }
  bot.vault = null;
  let afterVault = false;
  for (let i = 0; i < 20; i += 1) {
    bot.x += 0.12; step(0.05);
    if ((curAnim === 'walk' || curAnim === 'run') && !inOneShot) { afterVault = true; break; }
  }

  bot.lastAttackSeq = 1; bot.lastAttackWeapon = 'bat';
  step(0.05);
  let afterAttack = false;
  for (let i = 0; i < 20; i += 1) {
    bot.x += 0.12; step(0.05);
    if ((curAnim === 'walk' || curAnim === 'run') && !inOneShot) { afterAttack = true; break; }
  }

  // Verify Download Log --- Animations --- line includes anim= and oneShot=
  const bLog = createBotLog();
  bLog.setAnimInfo('bot1', 'Characters_Matt', 12);
  bLog.setAnimState('bot1', curAnim, inOneShot);
  const logTxt = bLog.formatDownloadLog({ version: 'v2.L3.17.0', seed: 1332 });
  const logHasAnim = logTxt.includes('--- Animations ---') && logTxt.includes(`anim=${curAnim}`) && logTxt.includes('oneShot=no');

  const liveProbe = options.l3ValueAnimProbe?.live ? options.l3ValueAnimProbe : null;
  const liveOk = liveProbe ? Boolean(liveProbe.pass) : true;
  const pass = afterVault && afterAttack && logHasAnim && liveOk;
  return {
    pass,
    details: pass
      ? `walk/run restored <=1s after vault & attack${liveProbe ? ' (live mixer OK)' : ''}; log has anim=${curAnim} oneShot=no`
      : `vault=${afterVault} atk=${afterAttack} log=${logHasAnim} live=${liveOk}`,
  };
}

export function runL3ValueChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-27', 'L3: valueNow (hunger/copies/no-ammo) & keepOrGive trade math', () => checkL3ItemValues(options)));
  results.push(runCheck('WC-L3-28', 'L3: spawn knows police_station location+rep but 0 container contents', () => checkL3PlaceRepAtSpawn(options)));
  results.push(runCheck('WC-L3-29', 'L3: AI plan [gearUpgrade] targets police_station; unarmed uses gearUp/localWeapon', () => checkL3UpgradeByPhase(options)));
  results.push(runCheck('WC-L3-30', 'L3: gear_enter arrival sweeps <=cap; zombie <=8m cancels & marks swept', () => checkL3LookAroundSweep(options)));
  results.push(runCheck('WC-L3-31', 'L3: hungry bot targets unsearched furniture over emptied car', () => checkL3HungrySearchTargetsUnsearched(options)));
  results.push(runCheck('WC-L3-32', 'L3: moving bot plays walk/run <=1s after vault & attack; log shows anim+oneShot', () => checkL3AnimRecoveryAndLog(options)));
  results.push(runCheck('WC-L3-33', 'L3: 5d headless run (AI off): 0 unneeded starve deaths & clean anomalies', () => checkL3ValueMultiDayRun(options)));
}



