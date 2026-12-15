// === WORLD_CHECK_L3_FIX3 ===
// Pure Layer 3 Fix Round 3 light startup checks (WC-L3-38..41) + registers HEAVY WC-L3-42.
// Zero network calls, zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { createBotLog } from '../bots/botLog.js';
import { moveTo } from '../bots/botActions.js';
import { equipBest } from '../bots/equip.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { biteSurvivor } from '../zombies/zombieBrain.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
import { checkL3Fix3FiveDayRun } from './worldCheckL3Fix3Heavy.js';

export { checkL3Fix3FiveDayRun };

function findOpenArea(world, spanTiles = 5) {
  const { size } = world.getMapInfo();
  for (let tz = 10; tz < size - 10; tz += 2) {
    for (let tx = 10; tx < size - 10 - spanTiles; tx += 2) {
      if (!world.isWalkable(tx, tz) || !world.isWalkable(tx + spanTiles, tz)) continue;
      const a = world.tileToWorldCenter(tx, tz);
      const b = world.tileToWorldCenter(tx + spanTiles, tz);
      if (world.hasLineOfSight(a, b) && world.findPath({ tx, tz }, { tx: tx + spanTiles, tz })) return { a, b };
    }
  }
  return null;
}

// === WC-L3-38: ARMED BOT FIGHTS & SHOOTS WHEN BITTEN / 3 ZOMBIES; UNARMED STILL FLEES ===
export function checkL3ArmedFightsUnarmedFlees(options = {}) {
  const sb = makeL3Sandbox(options, 1338);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const open = findOpenArea(world, 4);
  if (!open) return { pass: false, details: 'no open 8m area' };

  const mkZombies = (prefix) => [
    createZombieBody({ id: `${prefix}_1`, x: open.b.x, z: open.b.z, config }),
    createZombieBody({ id: `${prefix}_2`, x: open.b.x, z: open.b.z + 1.0, config }),
    createZombieBody({ id: `${prefix}_bite`, x: open.a.x + 1.0, z: open.a.z, config }),
  ];

  // (a) Armed pistol+ammo bot at hp 90 with 2 zombies at 8m + 1 zombie biting it -> fights & shoots
  const zsA = mkZombies('za');
  const bArmed = createBotBody({ id: 'b_arm', x: open.a.x, z: open.a.z, hp: 90, hunger: 90, thirst: 90, energy: 90, fear: 100, config, botLog: bots.botLog });
  bArmed.addItem('pistol', 1); bArmed.addItem('pistol_ammo', 5); equipBest(bArmed, config);
  for (const z of zsA) bArmed.memory.seed({ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 0 });
  biteSurvivor(zsA[2], bArmed, world, config, bots.botLog);
  const brA = createNeedsBrain(0);
  let pickedFight = false;
  for (let i = 0; i < 6; i += 1) {
    brA.tick(bArmed, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18, zombies: zsA });
    if (brA.getGoal()?.name === 'fight') pickedFight = true;
  }
  const firedShot = bArmed.countItem('pistol_ammo') < 5;

  // (b) Unarmed bot in the exact same spot -> still flees or hides (never fist-fights)
  const zsU = mkZombies('zu');
  const bUnarmed = createBotBody({ id: 'b_unarm', x: open.a.x, z: open.a.z, hp: 90, hunger: 90, thirst: 90, energy: 90, fear: 100, config, botLog: bots.botLog });
  for (const z of zsU) bUnarmed.memory.seed({ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 0 });
  biteSurvivor(zsU[2], bUnarmed, world, config, bots.botLog);
  const brU = createNeedsBrain(1);
  brU.tick(bUnarmed, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18, zombies: zsU });
  const uGoal = brU.getGoal()?.name;
  const unarmedFled = uGoal === 'flee' || uGoal === 'hide';

  const pass = pickedFight && firedShot && unarmedFled;
  return {
    pass,
    details: pass
      ? `armed+bitten->fight & shot (ammo ${bArmed.countItem('pistol_ammo')}/5); unarmed->${uGoal}`
      : `fight=${pickedFight} shot=${firedShot} unarmed=${uGoal}`,
  };
}

// === WC-L3-39: NO REST UNDER ATTACK + PROACTIVE REST (HIGHER AT NIGHT) ===
export function checkL3NoRestUnderAttackAndProactive(options = {}) {
  const sb = makeL3Sandbox(options, 1339);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile) return { pass: false, details: 'missing home/door' };
  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const proDay = Number(config?.brain?.restProactiveAt ?? 45);
  const proNight = Number(config?.brain?.restProactiveAtNight ?? 60);

  // (a) Energy 3 with zombie attacking -> does NOT pick or keep rest
  const open = findOpenArea(world, 3);
  if (!open) return { pass: false, details: 'no open area' };
  const zAtk = createZombieBody({ id: 'z_atk_r', x: open.a.x + 1.1, z: open.a.z, config });
  const bTired = createBotBody({ id: 'b_e3', x: open.a.x, z: open.a.z, hp: 90, hunger: 90, thirst: 90, energy: 3, fear: 40, config });
  bTired.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bTired.memory.seed({ id: zAtk.id, kind: 'zombie', x: zAtk.x, z: zAtk.z, state: 'ATTACK', seenAt: 18 });
  const brAtk = createNeedsBrain(0);
  brAtk.restore({ ...brAtk.serialize(), goal: { name: 'rest', score: 120, targetId: home.id, plan: 'rest_here' }, step: 'resting' });
  brAtk.tick(bTired, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18, zombies: [zAtk] });
  const gAtk = brAtk.getGoal()?.name;
  const noRestUnderAttack = gAtk !== 'rest' && brAtk.getStep() !== 'resting' && (gAtk === 'flee' || gAtk === 'fight' || gAtk === 'hide');

  // (b) Daytime proactive rest at restProactiveAt - 1 (safe, shelter known)
  clock.setTime({ day: 2, hour: 12, minute: 0 });
  const bDay = createBotBody({ id: 'b_pday', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: proDay - 1, fear: 0, config });
  bDay.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  const brDay = createNeedsBrain(1);
  brDay.tick(bDay, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const dayProactiveOk = brDay.getGoal()?.name === 'rest';

  // (c) Night proactive rest at restProactiveAtNight - 1 (higher threshold applies at night)
  clock.setTime({ day: 2, hour: 22, minute: 0 });
  const bNight = createBotBody({ id: 'b_pnight', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: proNight - 1, fear: 0, config });
  bNight.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  const brNight = createNeedsBrain(2);
  brNight.tick(bNight, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const nightProactiveOk = brNight.getGoal()?.name === 'rest';

  // Confirm same energy (proNight - 1) during daytime does NOT trigger rest
  clock.setTime({ day: 2, hour: 12, minute: 0 });
  const bDayHigh = createBotBody({ id: 'b_pdayhi', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: proNight - 1, fear: 0, config });
  bDayHigh.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  const brDayHigh = createNeedsBrain(3);
  brDayHigh.tick(bDayHigh, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const nightHigherOk = proNight > proDay ? (brDayHigh.getGoal()?.name !== 'rest') : true;

  const pass = noRestUnderAttack && dayProactiveOk && nightProactiveOk && nightHigherOk;
  return {
    pass,
    details: pass
      ? `energy 3+zombie->${gAtk}; day(${proDay - 1})->rest; night(${proNight - 1})->rest (day@${proNight - 1}!==rest)`
      : `noAtk=${noRestUnderAttack}(${gAtk}) day=${dayProactiveOk} night=${nightProactiveOk} nightHi=${nightHigherOk}`,
  };
}

// === WC-L3-40: CRITICAL THIRST TARGETS KNOWN WATER SOURCE EVEN WITH NO EMPTY BOTTLE ===
export function checkL3CriticalThirstTargetsWaterSource(options = {}) {
  const sb = makeL3Sandbox(options, 1340);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const ws = world.objectsWith(TAGS.WATER_SOURCE).find((o) => o.interactionPoints?.use || o.interactionPoints?.access);
  const car = world.objectsWith(TAGS.LOOTABLE).find((o) => o.kind === 'vehicle' && o.interactionPoints?.search);
  if (!ws || !car) return { pass: false, details: 'missing water source or car' };

  const ipCar = car.interactionPoints.search;
  const startW = world.tileToWorldCenter(ipCar.tx, ipCar.tz);
  const bot = createBotBody({ id: 'b_th0', x: startW.x, z: startW.z, hp: 100, hunger: 90, thirst: 0, energy: 90, fear: 0, config, botLog: bots.botLog });
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
  while (bot.hasItem('empty_bottle', 1)) bot.removeItem('empty_bottle', 1);

  bot.memory.seed({ id: car.id, kind: 'vehicle', x: car.pose.x, z: car.pose.z, state: 'has_loot', seenAt: 0, lootable: true });
  bot.memory.seed({ id: ws.id, kind: 'water_source', x: ws.pose.x, z: ws.pose.z, state: 'intact', seenAt: 0 });

  const brain = createNeedsBrain(0);
  brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const g = brain.getGoal();
  const targetedWater = Boolean(g && g.name === 'drinkWater' && g.targetId === ws.id);

  // Confirm arrival drinks directly and restores thirst with 0 bottles
  const wsIp = ws.interactionPoints.use || ws.interactionPoints.access;
  const wsW = world.tileToWorldCenter(wsIp.tx, wsIp.tz);
  bot.x = wsW.x; bot.z = wsW.z; bot.clearPath();
  const br2 = createNeedsBrain(1);
  br2.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 36, gameSec: 18 });
  const drankDirect = bot.thirst > 20;

  const pass = targetedWater && drankDirect;
  return {
    pass,
    details: pass
      ? `thirst 0 (0 bottles) targeted ${ws.id} over ${car.id} & drank directly (->${Math.round(bot.thirst)})`
      : `target=${g?.name}/${g?.targetId} drankDirect=${drankDirect}(thirst=${Math.round(bot.thirst)})`,
  };
}

// === WC-L3-41: MOVETO FAILURE LOGGING & ANOMALIES BY-REASON SUMMARY ===
export function checkL3MoveFailLogging(options = {}) {
  const sb = makeL3Sandbox(options, 1341);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const ent = world.getEntranceTile(home);
  const startW = world.tileToWorldCenter(ent.tx, ent.tz);
  const bot = createBotBody({ id: 'bot1', x: startW.x, z: startW.z, config });
  const log = createBotLog(200, config);

  const badTile = { tx: -5, tz: -5 };
  const mv = moveTo(bot, world, badTile, { targetId: 'furn_bad_test' });
  log.record(world.getTime(), bot.id, 'moveTo', `${badTile.tx},${badTile.tz}`, {
    ...mv, targetId: 'furn_bad_test', fromTile: ent, toTile: badTile, goal: 'gearUp',
  });
  const text = log.formatDownloadLog({ version: 'v2.L3.14.0', seed: 1341, mapId: world.getMapInfo().id, config });

  const hasDetailLine = text.includes('bot1 moveTo FAIL furn_bad_test') &&
    text.includes(`(${ent.tx},${ent.tz})->(-5,-5)`) &&
    text.includes('reason=out_of_bounds');
  const hasReasonSummary = text.includes('PATH_FAIL by reason:') && text.includes('out_of_bounds=1');
  const hasTopTarget = text.includes('PATH_FAIL top targets:') && text.includes('furn_bad_test=1');

  const pass = !mv.ok && hasDetailLine && hasReasonSummary && hasTopTarget;
  return {
    pass,
    details: pass
      ? 'moveTo FAIL logged with bot/target/from->to/reason + PATH_FAIL by-reason & top-targets summary'
      : `line=${hasDetailLine} reasonSum=${hasReasonSummary} topTgt=${hasTopTarget}`,
  };
}

export function runL3Fix3Checks(results, runCheck, options) {
  results.push(runCheck('WC-L3-38', 'L3: armed bot fights & shoots when bitten/3z; unarmed still flees', () => checkL3ArmedFightsUnarmedFlees(options)));
  results.push(runCheck('WC-L3-39', 'L3: no rest under attack; proactive safe rest (higher at night)', () => checkL3NoRestUnderAttackAndProactive(options)));
  results.push(runCheck('WC-L3-40', 'L3: critical thirst (0 bottles) targets known water source over cars/drops', () => checkL3CriticalThirstTargetsWaterSource(options)));
  results.push(runCheck('WC-L3-41', 'L3: moveTo FAIL logs bot/target/from->to/reason & Anomalies by-reason summary', () => checkL3MoveFailLogging(options)));
  results.push(runCheck('WC-L3-42', 'L3: 5d headless run (4 bots, seed 1337, AI off): >=1 alive, 0 rest-under-attack deaths', () => checkL3Fix3FiveDayRun(options)));
}
