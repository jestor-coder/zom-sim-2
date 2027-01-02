// === WORLD_CHECK_L3_LADDER ===
// Pure Layer 3 Ladder Brain light startup checks (WC-L3-43..49) + registers HEAVY WC-L3-50.
// Zero network calls, zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { equipBest } from '../bots/equip.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
import { checkL3LadderThreeDaySwitches } from './worldCheckL3LadderHeavy.js';

export { checkL3LadderThreeDaySwitches };

function findReachableOutdoorTile(world) {
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (door?.props?.outsideTile && world.isWalkable(door.props.outsideTile.tx, door.props.outsideTile.tz)) {
    return world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);
  }
  const ent = home ? world.getEntranceTile(home) : null;
  return ent ? world.tileToWorldCenter(ent.tx, ent.tz) : null;
}

// === WC-L3-43: T5 PLAN GOAL NEVER BEATS T1-T4 ===
export function checkL3LadderT5NeverBeatsHigher(options = {}) {
  const sb = makeL3Sandbox(options, 1343);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.outsideTile || !door?.props?.insideTile) return { pass: false, details: 'missing home/door' };
  const outW = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);
  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);

  const runCase = (setupFn, useAi = true) => {
    const b = createBotBody({ id: 'b_t5', x: outW.x, z: outW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
    b.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
    b.memory.seed({ id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'open', seenAt: 0 });
    const br = createNeedsBrain(0);
    if (useAi) br.setAiProjectPlan(['explore'], 2);
    setupFn(b, br);
    br.tick(b, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
    return br.getGoal();
  };

  clock.setTime({ day: 2, hour: 12, minute: 0 });
  const g1 = runCase((b) => { b.memory.seed({ id: 'z_43', kind: 'zombie', x: b.x + 6, z: b.z, state: 'CHASE', seenAt: 15 }); });
  const g2 = runCase((b) => { b.thirst = 5; b.addItem('empty_bottle', 1); });
  const g3Ai20 = runCase((b) => { b.x = inW.x; b.z = inW.z; b.energy = 20; }, true);
  const g3Ai0 = runCase((b) => { b.x = inW.x; b.z = inW.z; b.energy = 0; }, true);
  const g3Off20 = runCase((b) => { b.x = inW.x; b.z = inW.z; b.energy = 20; }, false);
  clock.setTime({ day: 2, hour: 19, minute: 0 });
  const g3Night = runCase(() => {});

  const pass = g1?.tier === 1 && g2?.tier === 2 && g3Ai20?.tier === 5 && g3Ai0?.tier === 3 && g3Off20?.tier === 3 && g3Night?.tier === 3;
  return {
    pass,
    details: pass
      ? `T5(explore) beat by T1(${g1.name}), T2(${g2.name}), T3-rest(ai@0=${g3Ai0.name}, off@20=${g3Off20.name}; ai@20=T5), T3-night(${g3Night.name})`
      : `t1=${g1?.tier}/${g1?.name} t2=${g2?.tier}/${g2?.name} ai20=${g3Ai20?.tier} ai0=${g3Ai0?.tier} off20=${g3Off20?.tier} t3n=${g3Night?.tier}`,
  };
}

// === WC-L3-44: ZOMBIE APPEARING DURING REST SWITCHES TO T1 WITHIN 2 GAME SECONDS ===
export function checkL3LadderRestPreemptToT1(options = {}) {
  const sb = makeL3Sandbox(options, 1344);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const startW = findReachableOutdoorTile(world);
  if (!home || !startW) return { pass: false, details: 'missing home or reachable outdoor tile' };

  const bot = createBotBody({ id: 'b_rest44', x: startW.x, z: startW.z, hp: 90, hunger: 90, thirst: 90, energy: 25, fear: 0, config });
  bot.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  const br = createNeedsBrain(0);
  br.restore({ ...br.serialize(), goal: { tier: 3, name: 'rest', score: 75, targetId: home.id, plan: 'rest_here' }, step: 'resting', rethinkTimer: 120 });

  const z = createZombieBody({ id: 'z_44', x: startW.x + 5, z: startW.z, config });
  bot.memory.seed({ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 10 });
  br.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 12, gameSec: 2, zombies: [z] });

  const g = br.getGoal();
  const lp = br.getLastPick();
  const logs = bots.botLog.getBotEntries(bot.id, 10);
  const interrupted = logs.some((e) => e.action === 'rest' && e.reason === 'interrupted');
  const loggedT1 = logs.some((e) => e.action === 'goal' && String(e.target || '').includes('[T1]'));
  const pass = Boolean(lp?.tier === 1 && g?.tier === 1 && loggedT1 && br.getStep() !== 'resting' && interrupted);
  return {
    pass,
    details: pass ? `rest->interrupted & switched to T${g.tier} (${g.name}) within 2s` : `pick=${lp?.tier}/${lp?.name} goal=${g?.tier}/${g?.name} logT1=${loggedT1} step=${br.getStep()} int=${interrupted}`,
  };
}

// === WC-L3-45: SAFE-HIDE CRITICAL THIRST YIELDS TO T2; ZOMBIE IN VIEW STAYS T1 ===
export function checkL3LadderHideYieldsToT2(options = {}) {
  const sb = makeL3Sandbox(options, 1345);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const ws = world.objectsWith(TAGS.WATER_SOURCE).find((o) => o.interactionPoints?.use || o.interactionPoints?.access);
  if (!home || !door?.props?.insideTile || !ws) return { pass: false, details: 'missing home/door/water' };

  world.setTag(door.id, 'door_open', false, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, true, { silent: true });
  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const critAt = Number(config?.brain?.hideBreakNeedAt ?? config?.needs?.criticalAt ?? 10);

  const mk = (id) => {
    const b = createBotBody({ id, x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: critAt, energy: 90, fear: 85, config });
    b.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
    b.memory.seed({ id: ws.id, kind: 'water_source', x: ws.pose.x, z: ws.pose.z, state: 'intact', seenAt: 0 });
    return b;
  };

  const bSafe = mk('b_s45');
  const brSafe = createNeedsBrain(0);
  brSafe.restore({ ...brSafe.serialize(), goal: { tier: 1, name: 'hide', score: 85, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 10, sweptBuildings: { [home.id]: true } });
  brSafe.tick(bSafe, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 20, gameSec: 10 });
  const gSafe = brSafe.getGoal();

  const bVis = mk('b_v45');
  const zVis = createZombieBody({ id: 'z_v45', x: inW.x + 5, z: inW.z, config });
  bVis.memory.seed({ id: zVis.id, kind: 'zombie', x: zVis.x, z: zVis.z, state: 'CHASE', seenAt: 20 });
  const brVis = createNeedsBrain(1);
  brVis.restore({ ...brVis.serialize(), goal: { tier: 1, name: 'hide', score: 85, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 20, sweptBuildings: { [home.id]: true } });
  brVis.tick(bVis, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 20, gameSec: 10, zombies: [zVis] });
  const gVis = brVis.getGoal();

  const pass = gSafe?.tier === 2 && gSafe?.name === 'drinkWater' && gVis?.tier === 1 && gVis?.name === 'hide';
  return {
    pass,
    details: pass ? 'safe critical thirst yielded to T2(drinkWater); visible zombie stayed T1(hide)' : `safe=${gSafe?.tier}/${gSafe?.name} vis=${gVis?.tier}/${gVis?.name}`,
  };
}

// === WC-L3-46: HIGH-FEAR INDOOR BOT LEAVES T1 PAST danger.clockSec (300s); STAYS T1 AT 10s ===
export function checkL3LadderFearAloneLeavesT1(options = {}) {
  const sb = makeL3Sandbox(options, 1346);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile) return { pass: false, details: 'missing home/door' };
  world.setTag(door.id, 'door_open', false, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, true, { silent: true });
  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);

  const clearSec = Math.max(5, Number(config?.brain?.danger?.clockSec ?? 300));
  const clearAt = 30 + clearSec + 10;
  const bClear = createBotBody({ id: 'b_c46', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: 25, fear: 90, config });
  bClear.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bClear.memory.seed({ id: 'z_old46', kind: 'zombie', x: inW.x + 8, z: inW.z, state: 'CHASE', seenAt: 30 });
  const brClear = createNeedsBrain(0);
  brClear.restore({ ...brClear.serialize(), goal: { tier: 1, name: 'hide', score: 90, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 30, sweptBuildings: { [home.id]: true } });
  brClear.tick(bClear, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: clearAt, gameSec: 10 });
  const gClear = brClear.getGoal();

  const bFresh = createBotBody({ id: 'b_f46', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: 25, fear: 90, config });
  bFresh.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bFresh.memory.seed({ id: 'z_new46', kind: 'zombie', x: inW.x + 3, z: inW.z, state: 'CHASE', seenAt: clearAt - 10 });
  const brFresh = createNeedsBrain(1);
  brFresh.tick(bFresh, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: clearAt, gameSec: 10 });
  const gFresh = brFresh.getGoal();

  const pass = Boolean(gClear && gClear.tier >= 2 && gClear.name === 'rest' && gFresh && gFresh.tier === 1);
  return {
    pass,
    details: pass ? `fear=90 ${clearSec + 10}s (>clockSec=${clearSec}s) clear->T${gClear.tier}(${gClear.name}); 10s zombie->T${gFresh.tier}(${gFresh.name})` : `clear=${gClear?.tier}/${gClear?.name} fresh=${gFresh?.tier}/${gFresh?.name}`,
  };
}

// === WC-L3-47: ZOMBIE MEMORY >danger.clockSec (300s) DOES NOT TRIGGER T1; 5s OLD ONE DOES ===
export function checkL3LadderThreatFreshness(options = {}) {
  const sb = makeL3Sandbox(options, 1347);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const startW = findReachableOutdoorTile(world);
  if (!startW) return { pass: false, details: 'no reachable outdoor tile' };

  const freshSec = Math.max(5, Number(config?.brain?.danger?.clockSec ?? 300));
  const staleAt = 100 + freshSec + 15;
  const bStale = createBotBody({ id: 'b_st47', x: startW.x, z: startW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
  bStale.memory.seed({ id: 'z_st47', kind: 'zombie', x: startW.x + 6, z: startW.z, state: 'CHASE', seenAt: 100 });
  const brStale = createNeedsBrain(0);
  brStale.tick(bStale, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: staleAt, gameSec: 10 });
  const gStale = brStale.getGoal();
  const lpStale = brStale.getLastPick();

  const bFresh = createBotBody({ id: 'b_fr47', x: startW.x, z: startW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
  bFresh.memory.seed({ id: 'z_fr47', kind: 'zombie', x: startW.x + 6, z: startW.z, state: 'CHASE', seenAt: staleAt - 5 });
  const brFresh = createNeedsBrain(1);
  brFresh.tick(bFresh, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: staleAt, gameSec: 10 });
  const gFresh = brFresh.getGoal();
  const lpFresh = brFresh.getLastPick();
  const freshLogT1 = bots.botLog.getBotEntries(bFresh.id, 10).some((e) => e.action === 'goal' && String(e.target || '').includes('[T1]'));

  const pass = Boolean(lpStale && lpStale.tier > 1 && gStale && gStale.tier > 1 && lpFresh?.tier === 1 && gFresh?.tier === 1 && freshLogT1);
  return {
    pass,
    details: pass ? `${freshSec + 15}s (>clockSec=${freshSec}s) zombie->T${gStale.tier}(${gStale.name}); 5s zombie->T${gFresh.tier}(${gFresh.name})` : `stale=${lpStale?.tier}/${gStale?.tier}(${gStale?.name}) fresh=${lpFresh?.tier}/${gFresh?.tier}(${gFresh?.name}) logT1=${freshLogT1}`,
  };
}

// === WC-L3-48: OUTDOOR BOT AT 19:00 PICKS T3 SHELTER; AT 12:00 DOES NOT ===
export function checkL3LadderNightShelter(options = {}) {
  const sb = makeL3Sandbox(options, 1348);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.outsideTile || !door?.props?.insideTile) return { pass: false, details: 'missing home/door' };
  const outW = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);

  clock.setTime({ day: 2, hour: 19, minute: 0 });
  const bNight = createBotBody({ id: 'b_sh48', x: outW.x, z: outW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
  bNight.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bNight.memory.seed({ id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'open', seenAt: 0 });
  const brNight = createNeedsBrain(0);
  brNight.tick(bNight, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const gNight = brNight.getGoal();
  const fp = home.footprint;
  let wentInside = false;
  for (let i = 0; i < 60; i += 1) {
    brNight.tick(bNight, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 2) * 18, gameSec: 18 });
    const t = bNight.getTile(world);
    if (t.tx > fp.tx && t.tx < fp.tx + fp.w - 1 && t.tz > fp.tz && t.tz < fp.tz + fp.d - 1) { wentInside = true; break; }
  }

  clock.setTime({ day: 2, hour: 12, minute: 0 });
  const bDay = createBotBody({ id: 'b_day48', x: outW.x, z: outW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
  bDay.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bDay.memory.seed({ id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'open', seenAt: 0 });
  const brDay = createNeedsBrain(1);
  brDay.tick(bDay, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const gDay = brDay.getGoal();

  const pass = gNight?.tier === 3 && gNight?.name === 'shelter' && wentInside && gDay?.name !== 'shelter';
  return {
    pass,
    details: pass ? `19:00->T3(shelter) & entered ${home.id}; 12:00->T${gDay?.tier}(${gDay?.name})` : `19h=${gNight?.tier}/${gNight?.name} in=${wentInside} 12h=${gDay?.name}`,
  };
}

// === WC-L3-49: HEALTH (HP) & BANDAGE IN T2 CRITICAL AND T4 NORMAL ===
export function checkL3LadderHealthBandage(options = {}) {
  const sb = makeL3Sandbox(options, 1349);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const open = findReachableOutdoorTile(world);
  if (!open) return { pass: false, details: 'no open tile' };

  const b1 = createBotBody({ id: 'b_hp20', x: open.x, z: open.z, hp: 20, hunger: 5, thirst: 5, energy: 90, fear: 0, config });
  b1.addItem('bandage', 1); equipBest(b1, config);
  const br1 = createNeedsBrain(0);
  br1.tick(b1, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const okA = b1.hp > 20 && b1.countItem('bandage') === 0 && bots.botLog.getBotEntries(b1.id, 10).some((e) => e.action === 'goal' && e.target.includes('heal [T2]'));

  const b2 = createBotBody({ id: 'b_hp55', x: open.x, z: open.z, hp: 55, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
  b2.addItem('bandage', 1);
  const br2 = createNeedsBrain(1);
  br2.tick(b2, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const okB = b2.hp > 55 && b2.countItem('bandage') === 0 && bots.botLog.getBotEntries(b2.id, 10).some((e) => e.action === 'goal' && e.target.includes('heal [T4]'));

  const b3 = createBotBody({ id: 'b_hpno', x: open.x, z: open.z, hp: 20, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
  const br3 = createNeedsBrain(2);
  br3.tick(b3, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const okC = br3.getGoal()?.name !== 'heal';

  const pass = okA && okB && okC;
  return {
    pass,
    details: pass
      ? `hp20+bandage->T2 heal(${Math.round(b1.hp)}); hp55+bandage->T4 heal(${Math.round(b2.hp)}); hp20 no bandage->${br3.getGoal()?.name}`
      : `a=${okA}(hp=${Math.round(b1.hp)}) b=${okB}(hp=${Math.round(b2.hp)}) c=${okC}(${br3.getGoal()?.name})`,
  };
}

export function runL3LadderChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-43', 'L3: ladder T5 plan goal never beats T1-T4', () => checkL3LadderT5NeverBeatsHigher(options)));
  results.push(runCheck('WC-L3-44', 'L3: zombie appearing during rest switches to T1 within 2 game-sec', () => checkL3LadderRestPreemptToT1(options)));
  results.push(runCheck('WC-L3-45', 'L3: safe-hide critical thirst yields to T2; visible zombie stays T1', () => checkL3LadderHideYieldsToT2(options)));
  results.push(runCheck('WC-L3-46', 'L3: high-fear indoor bot leaves T1 past danger.clockSec (300s); stays T1 at 10s', () => checkL3LadderFearAloneLeavesT1(options)));
  results.push(runCheck('WC-L3-47', 'L3: zombie memory >danger.clockSec (300s) does not trigger T1; 5s old one does', () => checkL3LadderThreatFreshness(options)));
  results.push(runCheck('WC-L3-48', 'L3: outdoor bot at 19:00 picks T3 shelter & enters; 12:00 does not', () => checkL3LadderNightShelter(options)));
  results.push(runCheck('WC-L3-49', 'L3: HP 20+bandage->T2 heal, HP 55+bandage->T4 heal, no bandage->no trap', () => checkL3LadderHealthBandage(options)));
  results.push(runCheck('WC-L3-50', 'L3: 3d headless engine/fact integrity (seed 1337): 0 NaN/stuck/fake-bites/stale-T1/bad-swept', () => checkL3LadderThreeDaySwitches(options)));
}
