// === WORLD_CHECK_L3_DOOR_THIRST ===
// Pure Layer 3 v2.L3.19.19 regression checks (WC-L3-157..160). Zero Three.js/DOM/window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import * as doorClearanceMod from '../bots/doorClearance.js';
import * as thirstHelperMod from '../bots/thirstHelper.js';
import { checkL3DifficultyNormalExact, checkL3DifficultyBrainIsolated } from './worldCheckL3Difficulty.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

// === WC-L3-157: BLOCKED DOOR SKIPS closeDoor (0 body_in_door FAIL), CLOSES ONCE CLEAR ===
export function checkL3DoorCloseWaitsThenCloses(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile) return { pass: false, details: 'missing home/door' };

  world.setTag(door.id, 'door_open', true, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, false, { silent: true });
  if (door.props) door.props.state = 'intact';
  clock.setTime({ day: 1, hour: 20, minute: 0 });

  const dPos = world.tileToWorldCenter(door.tx, door.tz);
  const inPos = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const fp = home.footprint;
  let deepTile = null;
  for (let tz = fp.tz + 1; tz < fp.tz + fp.d - 1 && !deepTile; tz += 1) {
    for (let tx = fp.tx + 1; tx < fp.tx + fp.w - 1 && !deepTile; tx += 1) {
      if (Math.abs(tx - door.tx) + Math.abs(tz - door.tz) >= 3 && world.isWalkable(tx, tz)) deepTile = { tx, tz };
    }
  }
  const deepPos = deepTile ? world.tileToWorldCenter(deepTile.tx, deepTile.tz) : { x: inPos.x, z: inPos.z + 4 };

  const list = bots.spawn();
  const bCloser = list[0];
  const bBlocker = list[1];
  list.forEach((b) => { b.hp = 100; b.hunger = 95; b.thirst = 95; b.energy = 95; b.fear = 0; b.clearPath(); });
  for (let i = 2; i < list.length; i += 1) { list[i].x = deepPos.x; list[i].z = deepPos.z; }

  bBlocker.x = dPos.x; bBlocker.z = dPos.z;
  bCloser.x = inPos.x; bCloser.z = inPos.z;
  bCloser.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bCloser.memory.seed({ id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'open', seenAt: 0 });

  const br = createNeedsBrain(0);
  for (let i = 0; i < 6; i += 1) {
    br.tick(bCloser, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18, zombies: [] });
  }
  const failDuringBlock = bots.botLog.getAnalysis().actionFails.closeDoor?.byReason?.body_in_door || 0;
  const closeCallsDuringBlock = (bots.botLog.getCounts().closeDoor?.pass || 0) + (bots.botLog.getCounts().closeDoor?.fail || 0);
  const doorWaitLines = bots.botLog.getBotEntries(bCloser.id, 60).filter((e) => e.action === 'door_wait').length;

  bBlocker.x = deepPos.x; bBlocker.z = deepPos.z;
  clock.setTime({ day: 1, hour: 20, minute: 3 });
  for (let i = 0; i < 90; i += 1) {
    br.tick(bCloser, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 200 + (i + 1) * 18, gameSec: 18, zombies: [] });
    if (isClosedDoor(world.getObject(door.id))) break;
  }
  const failAfter = bots.botLog.getAnalysis().actionFails.closeDoor?.byReason?.body_in_door || 0;
  const closedNow = isClosedDoor(world.getObject(door.id));
  const ok = failDuringBlock === 0 && closeCallsDuringBlock === 0 && doorWaitLines <= 1 && failAfter === 0 && closedNow;
  return {
    pass: ok,
    details: ok
      ? `0 closeDoor calls/fails while blocked (${doorWaitLines} door_wait), closed cleanly after clear`
      : `failBlk=${failDuringBlock} callsBlk=${closeCallsDuringBlock} wait=${doorWaitLines} failAfter=${failAfter} closed=${closedNow}`,
  };
}

// === WC-L3-158: WATER SOURCE TOPS THIRST >= 90 AND FILLS 2 CARRIED WATER BOTTLES ===
export function checkL3WaterSourceTopUpAndCarry(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const ws = world.objectsWith(TAGS.WATER_SOURCE).find((o) => o.interactionPoints?.use || o.interactionPoints?.access);
  const ip = ws?.interactionPoints?.use || ws?.interactionPoints?.access;
  if (!ws || !ip) return { pass: false, details: 'no water_source IP' };
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);

  const botA = createBotBody({ id: 'b_w158a', x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 15, energy: 95, fear: 0, config, botLog: bots.botLog });
  botA.memory.seed({ id: ws.id, kind: 'water_source', x: ws.pose.x, z: ws.pose.z, state: 'intact', seenAt: 0 });
  const brA = createNeedsBrain(0);
  for (let i = 0; i < 20; i += 1) {
    brA.tick(botA, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18, zombies: [] });
    if (botA.thirst >= 90 && botA.countItem('water_bottle') >= 2) break;
  }

  const botB = createBotBody({ id: 'b_w158b', x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 15, energy: 95, fear: 0, config, botLog: bots.botLog });
  botB.addItem('empty_bottle', 1);
  botB.memory.seed({ id: ws.id, kind: 'water_source', x: ws.pose.x, z: ws.pose.z, state: 'intact', seenAt: 0 });
  const brB = createNeedsBrain(1);
  for (let i = 0; i < 20; i += 1) {
    brB.tick(botB, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18, zombies: [] });
    if (botB.thirst >= 90 && botB.countItem('water_bottle') >= 2) break;
  }

  const wantCarry = Number(config?.needs?.carryWaterBottles ?? 2);
  const okA = botA.thirst >= 90 && botA.countItem('water_bottle') >= wantCarry;
  const okB = botB.thirst >= 90 && botB.countItem('water_bottle') >= wantCarry;
  const ok = okA && okB;
  return {
    pass: ok,
    details: ok
      ? `drink_source T=${Math.round(botA.thirst)} bottles=${botA.countItem('water_bottle')}; fill_drink T=${Math.round(botB.thirst)} bottles=${botB.countItem('water_bottle')}`
      : `A(T=${Math.round(botA.thirst)},wb=${botA.countItem('water_bottle')}) B(T=${Math.round(botB.thirst)},wb=${botB.countItem('water_bottle')}) want=${wantCarry}`,
  };
}

// === WC-L3-159: HIDING OR FLEEING BOT AT THIRST 5 DRINKS BOTTLE WITHIN 1 GAME MIN ===
export function checkL3FleeHideCriticalBottleDrink(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile || !door?.props?.outsideTile) return { pass: false, details: 'missing home/door' };
  const inPos = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const outPos = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);

  const bHide = createBotBody({ id: 'b_h159', x: inPos.x, z: inPos.z, hp: 100, hunger: 90, thirst: 5, energy: 90, fear: 80, config, botLog: bots.botLog });
  bHide.addItem('water_bottle', 1);
  const zFar = createZombieBody({ id: 'z_159_far', x: outPos.x + 6, z: outPos.z, state: 'CHASE', targetId: bHide.id, config });
  bHide.memory.seed({ id: zFar.id, kind: 'zombie', x: zFar.x, z: zFar.z, state: 'CHASE', seenAt: 18 });
  const brH = createNeedsBrain(0);
  brH.restore({ ...brH.serialize(), goal: { tier: 1, name: 'hide', score: 80, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 18 });
  for (let i = 0; i < 3; i += 1) {
    brH.tick(bHide, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18 + (i + 1) * 18, gameSec: 18, zombies: [zFar] });
    if (bHide.thirst > 30) break;
  }
  const hideOk = bHide.thirst > 30 && bHide.countItem('water_bottle') === 0;

  const bFlee = createBotBody({ id: 'b_f159', x: outPos.x, z: outPos.z, hp: 100, hunger: 90, thirst: 5, energy: 90, fear: 80, config, botLog: bots.botLog });
  bFlee.addItem('water_bottle', 1);
  const zChase = createZombieBody({ id: 'z_159_ch', x: outPos.x + 6, z: outPos.z, state: 'CHASE', targetId: bFlee.id, config });
  bFlee.memory.seed({ id: zChase.id, kind: 'zombie', x: zChase.x, z: zChase.z, state: 'CHASE', seenAt: 18 });
  const fleeDest = { tx: Math.max(2, door.props.outsideTile.tx - 5), tz: door.props.outsideTile.tz };
  bFlee.setPath([fleeDest], { type: 'moveTo', targetIp: fleeDest });
  const brF = createNeedsBrain(1);
  brF.restore({ ...brF.serialize(), goal: { tier: 1, name: 'flee', score: 90, targetId: null, ip: fleeDest, plan: 'flee_away' }, step: 'moving', lastDangerSeenSec: 18 });
  for (let i = 0; i < 3; i += 1) {
    brF.tick(bFlee, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18 + (i + 1) * 18, gameSec: 18, zombies: [zChase] });
    if (bFlee.thirst > 30) break;
  }
  const fleeOk = bFlee.thirst > 30 && bFlee.countItem('water_bottle') === 0;

  const bClose = createBotBody({ id: 'b_c159', x: outPos.x, z: outPos.z, hp: 100, hunger: 90, thirst: 5, energy: 90, fear: 80, config, botLog: bots.botLog });
  bClose.addItem('water_bottle', 1);
  const zMelee = createZombieBody({ id: 'z_159_me', x: outPos.x + 1.2, z: outPos.z, state: 'CHASE', targetId: bClose.id, config });
  bClose.memory.seed({ id: zMelee.id, kind: 'zombie', x: zMelee.x, z: zMelee.z, state: 'CHASE', seenAt: 18 });
  const brC = createNeedsBrain(2);
  brC.restore({ ...brC.serialize(), goal: { tier: 1, name: 'flee', score: 90, targetId: null, ip: fleeDest, plan: 'flee_away' }, step: 'moving', lastDangerSeenSec: 18 });
  brC.tick(bClose, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 36, gameSec: 18, zombies: [zMelee] });
  const closeBlockedOk = bClose.countItem('water_bottle') === 1;

  const ok = hideOk && fleeOk && closeBlockedOk;
  return {
    pass: ok,
    details: ok
      ? `hide T=5->${Math.round(bHide.thirst)}, flee T=5->${Math.round(bFlee.thirst)} within 1m; <=2m zombie skips bottle drink`
      : `hideOk=${hideOk}(T=${Math.round(bHide.thirst)}) fleeOk=${fleeOk}(T=${Math.round(bFlee.thirst)}) closeSkip=${closeBlockedOk}`,
  };
}

// === WC-L3-160: LEVEL 3 RAW SETTINGS + BRAIN FILES STILL ISOLATED FROM DIFFICULTY.JS ===
export function checkL3DoorThirstDifficultyGuard(options = {}) {
  const r151 = checkL3DifficultyNormalExact(options);
  const r155 = checkL3DifficultyBrainIsolated(options);
  const badRe = new RegExp('\\b(?:difficulty|getLevel|setLevel|scaled\\s*\\()');
  const badNewRefs = [];
  for (const [mName, mod] of [['doorClearance', doorClearanceMod], ['thirstHelper', thirstHelperMod]]) {
    for (const [k, v] of Object.entries(mod)) {
      if (typeof v !== 'function') continue;
      if (badRe.test(Function.prototype.toString.call(v))) badNewRefs.push(`${mName}.${k}`);
    }
  }
  const ok = Boolean(r151?.pass && r155?.pass && badNewRefs.length === 0);
  return {
    pass: ok,
    details: ok
      ? 'WC-L3-151 level-3 raw settings PASS; 5 brain files + doorClearance/thirstHelper isolated from difficulty.js'
      : `r151=${r151?.pass}(${r151?.details}) r155=${r155?.pass}(${r155?.details}) badNew=${badNewRefs.join(',')}`,
  };
}

export function runL3DoorThirstChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-157', 'L3: blocked Maple House door skips closeDoor (0 body_in_door fail), closes once clear', () => checkL3DoorCloseWaitsThenCloses(options)));
  results.push(runCheck('WC-L3-158', 'L3: water source tops thirst >= 90 and fills 2 carried water_bottles', () => checkL3WaterSourceTopUpAndCarry(options)));
  results.push(runCheck('WC-L3-159', 'L3: hiding or fleeing bot at thirst 5 drinks bottle within 1 game min (skips if zombie <=2m)', () => checkL3FleeHideCriticalBottleDrink(options)));
  results.push(runCheck('WC-L3-160', 'L3: difficulty level 3 raw settings (WC-L3-151) & brain files isolated from difficulty.js', () => checkL3DoorThirstDifficultyGuard(options)));
}
