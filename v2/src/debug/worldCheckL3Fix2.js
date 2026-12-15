// === WORLD_CHECK_L3_FIX2 ===
// Pure Layer 3 Fix Round 2 light startup checks (WC-L3-34..37).
// Zero network calls, zero Three.js, zero DOM, zero window.

import { TAGS, computePerimeterLayout } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { equipBest } from '../bots/equip.js';
import { seedLocalTownKnowledge, findBestUpgradeTarget } from '../bots/placeRep.js';
import { getTargetIp, isReachable } from '../bots/needsTargets.js';
import { createAvoidState, avoid, recordFail } from '../bots/avoidList.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

// === WC-L3-34: POLICE SEARCH ON ARRIVAL (NEVER IDLES AT DOOR) ===
export function checkL3PoliceSearchOnArrival(options = {}) {
  const sb = makeL3Sandbox(options, 1334);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;

  const pol = world.getObject('police_station');
  const door = pol?.props?.doorIds?.[0] ? world.getObject(pol.props.doorIds[0]) : null;
  if (!pol || !door?.props?.outsideTile || !door?.props?.insideTile) return { pass: false, details: 'missing police_station door' };

  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  if (home) {
    for (const wid of (home.props?.windowIds || [])) world.barricade(wid, { silent: true });
    const lay = computePerimeterLayout(world, home.id);
    for (const pt of [...lay.fences, ...lay.gates]) if (world.isWalkable(pt.tx, pt.tz)) world.addFenceSegment({ tx: pt.tx, tz: pt.tz, facing: pt.facing, material: 'wood', hp: 60, buildingId: home.id, isGate: Boolean(pt.isGate) }, { silent: true });
  }
  clock.setTime({ day: 3, hour: 10, minute: 0 });
  const outW = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);
  const bot = createBotBody({ id: 'b_pol', x: outW.x, z: outW.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config, botLog: bots.botLog });
  seedLocalTownKnowledge(bot, world, config);
  bot.addItem('fire_axe', 1); bot.addItem('food', 5); bot.addItem('water_bottle', 4); equipBest(bot, config);

  const brain = createNeedsBrain(0);
  brain.setAiProjectPlan(['gearUpgrade'], 3);
  const doorKey = `${door.props.insideTile.tx},${door.props.insideTile.tz}`;
  let pickedPolice = false;
  let idleAtDoorTicks = 0;
  let searchedPolCont = false;

  for (let i = 0; i < 240; i += 1) {
    brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18 });
    const g = brain.getGoal();
    if (g?.targetId === pol.id) pickedPolice = true;
    const t = bot.getTile(world);
    if (`${t.tx},${t.tz}` === doorKey && brain.getStep() === 'idle') idleAtDoorTicks += 1;
    const logs = bots.botLog.getBotEntries(bot.id, 30);
    if (logs.some((e) => e.action === 'searchContainer' && e.ok && world.getObject(e.target)?.props?.buildingId === pol.id)) {
      searchedPolCont = true;
      break;
    }
  }

  const pass = pickedPolice && searchedPolCont && idleAtDoorTicks <= 3;
  return {
    pass,
    details: pass
      ? `arrived at ${pol.id}, entered & searched police container (doorIdle=${idleAtDoorTicks})`
      : `picked=${pickedPolice} searched=${searchedPolCont} doorIdle=${idleAtDoorTicks}`,
  };
}

// === WC-L3-35: WATER BOTTLE CARRYING & DRINKING FROM PACK FIRST ===
export function checkL3WaterBottleCarrying(options = {}) {
  const sb = makeL3Sandbox(options, 1335);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const ws = world.objectsWith(TAGS.WATER_SOURCE).find((o) => o.interactionPoints?.use || o.interactionPoints?.access);
  if (!ws) return { pass: false, details: 'no water source' };
  const ip = ws.interactionPoints.use || ws.interactionPoints.access;
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);

  const bot = createBotBody({ id: 'b_wat', x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 15, energy: 95, fear: 0, config, botLog: bots.botLog });
  bot.addItem('empty_bottle', 3);
  bot.memory.seed({ id: ws.id, kind: 'water_source', x: ws.pose.x, z: ws.pose.z, state: 'intact', seenAt: 0 });

  const brain = createNeedsBrain(0);
  for (let i = 0; i < 40; i += 1) {
    brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18 });
    if (bot.thirst > 40 && bot.countItem('water_bottle') >= 3) break;
  }
  const carryMax = Number(config?.values?.waterCarryMax ?? 4);
  const wantFilled = Math.min(3, Math.max(1, carryMax - 1));
  const thirstRestored = bot.thirst > 40;
  const filledCount = bot.countItem('water_bottle');
  const carriedOk = filledCount >= wantFilled;

  // Move away from source and drop thirst again: must drink from pack WITHOUT walking to source
  const farPos = world.tileToWorldCenter(Math.max(2, ip.tx - 6), ip.tz);
  bot.x = farPos.x; bot.z = farPos.z; bot.clearPath();
  bot.thirst = 12;
  const beforeWater = bot.countItem('water_bottle');
  const brain2 = createNeedsBrain(1);
  brain2.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 1000, gameSec: 18 });
  const drankFromPack = bot.thirst > 40 && bot.countItem('water_bottle') === beforeWater - 1 && bot.path.length === 0;

  const pass = thirstRestored && carriedOk && drankFromPack;
  return {
    pass,
    details: pass
      ? `thirst restored + carried ${filledCount}/${carryMax} water_bottles; drank from pack before travel`
      : `thirst=${Math.round(bot.thirst)} filled=${filledCount}/${wantFilled} packDrink=${drankFromPack}`,
  };
}

// === WC-L3-36: CRITICAL NEED BREAKS HIDE (CARRIED FIRST, LEAVE IF SAFE, STAY IF ZOMBIE IN VIEW) ===
export function checkL3CriticalNeedBreaksHide(options = {}) {
  const sb = makeL3Sandbox(options, 1336);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const ws = world.objectsWith(TAGS.WATER_SOURCE).find((o) => o.interactionPoints?.use || o.interactionPoints?.access);
  if (!home || !door?.props?.insideTile || !ws) return { pass: false, details: 'missing home/door/water' };

  world.setTag(door.id, 'door_open', false, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, true, { silent: true });
  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const critAt = Number(config?.needs?.criticalAt ?? 10);

  const makeHidingBot = (id) => {
    const b = createBotBody({ id, x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: critAt, energy: 90, fear: 80, config, botLog: bots.botLog });
    b.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
    b.memory.seed({ id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'closed', seenAt: 0 });
    b.memory.seed({ id: ws.id, kind: 'water_source', x: ws.pose.x, z: ws.pose.z, state: 'intact', seenAt: 0 });
    return b;
  };

  // (a) Carrying filled bottle -> drinks while hiding
  const bCarry = makeHidingBot('b_hc');
  bCarry.addItem('water_bottle', 1);
  const brA = createNeedsBrain(0);
  brA.restore({ ...brA.serialize(), goal: { name: 'hide', score: 115, targetId: home.id, plan: 'hide_here' }, step: 'hiding', sweptBuildings: { [home.id]: true } });
  brA.tick(bCarry, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const caseA = bCarry.thirst > critAt && bCarry.countItem('water_bottle') === 0 && brA.getGoal()?.name === 'hide';

  // (b) No bottle, no zombie within safe radius -> leaves hide toward water
  const bLeave = makeHidingBot('b_hl');
  bLeave.addItem('empty_bottle', 1);
  const brB = createNeedsBrain(1);
  brB.restore({ ...brB.serialize(), goal: { name: 'hide', score: 115, targetId: home.id, plan: 'hide_here' }, step: 'hiding', sweptBuildings: { [home.id]: true } });
  for (let i = 0; i < 4; i += 1) {
    brB.tick(bLeave, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18 });
    if (brB.getGoal()?.name === 'drinkWater') break;
  }
  const caseB = brB.getGoal()?.name === 'drinkWater';

  // (c) No bottle, WITH close zombie (5m <= brain.hideBreakSafeM=12m & brain.danger.indoorKeepM=20m, active hide) -> stays hidden, no drinkWater
  const bStay = makeHidingBot('b_hs');
  bStay.addItem('empty_bottle', 1);
  const zVis = createZombieBody({ id: 'z_vis_h', x: inW.x + 5.0, z: inW.z, config });
  bStay.memory.seed({ id: zVis.id, kind: 'zombie', x: zVis.x, z: zVis.z, state: 'CHASE', seenAt: 18 });
  const brC = createNeedsBrain(2);
  brC.restore({ ...brC.serialize(), goal: { tier: 1, name: 'hide', score: 115, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 18, sweptBuildings: { [home.id]: true } });
  for (let i = 0; i < 4; i += 1) {
    brC.tick(bStay, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18, zombies: [zVis] });
  }
  const caseC = brC.getGoal()?.name === 'hide';

  // (d) Far remembered zombie (15m behind closed door, no LOS) -> does NOT start T1 when thirsty
  const bFar = makeHidingBot('b_hfar');
  bFar.addItem('empty_bottle', 1);
  let farPt = { x: inW.x + 15.0, z: inW.z };
  for (const ang of [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5, 0.7, -0.7, 2.3, -2.3]) {
    const cand = { x: inW.x + Math.cos(ang) * 15.0, z: inW.z + Math.sin(ang) * 15.0 };
    if (!world.hasLineOfSight(inW, cand)) { farPt = cand; break; }
  }
  bFar.memory.seed({ id: 'z_far_h', kind: 'zombie', x: farPt.x, z: farPt.z, state: 'CHASE', seenAt: 18 });
  const brD = createNeedsBrain(3);
  brD.restore({ ...brD.serialize(), sweptBuildings: { [home.id]: true } });
  brD.tick(bFar, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const caseD = brD.getGoal()?.tier !== 1 && brD.getGoal()?.name === 'drinkWater';

  const pass = caseA && caseB && caseC && caseD;
  return {
    pass,
    details: pass
      ? 'hiding+bottle->drank; hiding+safe->drinkWater; hiding+closeZ->stayed hide; farZ@15m->no T1'
      : `carry=${caseA} leave=${caseB}(${brB.getGoal()?.name}) stay=${caseC}(${brC.getGoal()?.name}) far=${caseD}(${brD.getGoal()?.tier}/${brD.getGoal()?.name})`,
  };
}

// === WC-L3-37: UPGRADE TARGET DROPPED VIA AVOID LIST AFTER AVOID OR maxRetries FAILS ===
export function checkL3UpgradeNoRetarget(options = {}) {
  const sb = makeL3Sandbox(options, 1337);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const cont = world.objectsWith(TAGS.LOOTABLE).find((o) => o.kind === 'furniture' && o.props?.buildingId === home?.id && o.interactionPoints?.search);
  if (!home || !cont) return { pass: false, details: 'missing home container' };

  clock.setTime({ day: 3, hour: 10, minute: 0 });
  const ip = cont.interactionPoints.search;
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);
  const bot = createBotBody({ id: 'b_upg_nr', x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config });
  bot.addItem('bat', 1); equipBest(bot, config);
  bot.memory.seed({
    id: cont.id, kind: 'cupboard', x: cont.pose.x, z: cont.pose.z, state: 'nofood',
    seenAt: 0, searched: true, contents: [{ item: 'pistol', qty: 1 }, { item: 'pistol_ammo', qty: 2 }], lootable: true,
  });

  const curTile = bot.getTile(world);
  const maxRetries = Number(config?.brain?.maxRetries ?? 2);
  const noBlk = () => false;

  const state0 = { gameTimeSec: 100, sweptBuildings: {}, avoidList: createAvoidState() };
  const pick0 = findBestUpgradeTarget(bot, world, curTile, config, noBlk, state0, { isReachable, getTargetIp });
  const foundInitially = pick0?.id === cont.id;

  const stateDone = { gameTimeSec: 100, sweptBuildings: {}, avoidList: createAvoidState() };
  avoid(stateDone, cont.id, 'failed', 100, { config });
  const pickDone = findBestUpgradeTarget(bot, world, curTile, config, noBlk, stateDone, { isReachable, getTargetIp });
  const droppedAfterAvoid = !pickDone || pickDone.id !== cont.id;

  const stateFailed = { gameTimeSec: 100, sweptBuildings: {}, avoidList: createAvoidState() };
  for (let i = 0; i < maxRetries; i += 1) recordFail(stateFailed, cont.id, 100, { config });
  const pickFailed = findBestUpgradeTarget(bot, world, curTile, config, noBlk, stateFailed, { isReachable, getTargetIp });
  const droppedAfterFails = !pickFailed || pickFailed.id !== cont.id;

  const pass = foundInitially && droppedAfterAvoid && droppedAfterFails;
  return {
    pass,
    details: pass
      ? `initial=${cont.id}; after avoid=dropped; after ${maxRetries} fails=dropped`
      : `init=${foundInitially} avoided=${droppedAfterAvoid} fails=${droppedAfterFails}`,
  };
}

export function runL3Fix2Checks(results, runCheck, options) {
  results.push(runCheck('WC-L3-34', 'L3: police arrival enters & searches locker (never idles at door)', () => checkL3PoliceSearchOnArrival(options)));
  results.push(runCheck('WC-L3-35', 'L3: water source fills up to waterCarryMax; drinks from pack first', () => checkL3WaterBottleCarrying(options)));
  results.push(runCheck('WC-L3-36', 'L3: critical need drinks in hide or leaves when safe; stays if zombie visible', () => checkL3CriticalNeedBreaksHide(options)));
  results.push(runCheck('WC-L3-37', 'L3: upgradeGear target dropped via avoidList after avoid or maxRetries fails', () => checkL3UpgradeNoRetarget(options)));
}

