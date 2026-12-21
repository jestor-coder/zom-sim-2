// === WORLD_CHECK_L3_SURVIVAL_FIX ===
// Pure Layer 3 v2.L3.19.16 regression checks (WC-L3-145..147). Zero Three.js/DOM/window.

import { TAGS } from '../world/worldIndex.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { recordBiteDamage, tickInfection } from '../bots/infection.js';
import { restoreNeedCommitState, updateNeedCommit } from '../bots/needCommit.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

// === WC-L3-145: CRITICAL NEED BEATS HIDING & DRINKS FROM BASE STOCK ===
export function checkL3CriticalNeedBeatsHiding(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const stash = home ? world.objectsWith(TAGS.LOOTABLE).find((o) => o.props?.buildingId === home.id && (o.tags?.includes('team_stash') || o.props?.furnitureType === 'team_stash')) : null;
  if (!home || !door?.props?.insideTile || !stash) return { pass: false, details: 'missing home/door/stash' };

  // Break home door open (indoorsClosed=false, matching D8+ base condition) and stock team_stash
  world.setTag(door.id, 'door_open', true, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, false, { silent: true });
  if (door.props) door.props.state = 'broken';
  world.putInContainer(stash.id, 'water_bottle', 3, { silent: true });

  const inPos = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const outPos = door.props.outsideTile ? world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz) : { x: inPos.x + 5, z: inPos.z };
  const list = bots.spawn();
  const b = list[0];
  b.x = inPos.x; b.z = inPos.z; b.clearPath();
  b.hp = 60; b.hunger = 80; b.thirst = 2; b.energy = 80; b.fear = 80;
  while (b.hasItem('water_bottle', 1)) b.removeItem('water_bottle', 1);
  b.memory.clear();
  b.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  const zNear = createZombieBody({ id: 'z_145', x: outPos.x + 4, z: outPos.z, state: 'WANDER', targetId: null, config });
  b.memory.seed({ id: zNear.id, kind: 'zombie', x: zNear.x, z: zNear.z, state: 'WANDER', seenAt: 20 });

  const br = createNeedsBrain(0);
  br.restore({ ...br.serialize(), goal: { tier: 1, name: 'hide', score: 60, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 20, sweptBuildings: { [home.id]: true } });
  clock.setTime({ day: 12, hour: 4, minute: 0 });
  for (let i = 0; i < 60; i += 1) {
    br.tick(b, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 20 + (i + 1) * 18, gameSec: 18, zombies: [zNear] });
    if (b.thirst > 15) break;
  }
  const drankBaseStock = !b.dead && b.thirst > 15;

  const b2 = list[1];
  b2.x = inPos.x; b2.z = inPos.z; b2.clearPath();
  b2.hp = 70; b2.hunger = 3; b2.thirst = 80; b2.energy = 80;
  while (b2.hasItem('food', 1)) b2.removeItem('food', 1);
  b2.addItem('food', 1);
  const br2 = createNeedsBrain(1);
  br2.restore({ ...br2.serialize(), goal: { tier: 1, name: 'hide', score: 60, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 20 });
  br2.tick(b2, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 38, gameSec: 18, zombies: [zNear] });
  const ateCarry = b2.hunger > 15 && b2.countItem('food') === 0;

  const ok = drankBaseStock && ateCarry;
  return { pass: ok, details: ok ? `broken-door base stash drink OK (T=${Math.round(b.thirst)}); carried food eat OK (H=${Math.round(b2.hunger)})` : `stashDrink=${drankBaseStock}(T=${Math.round(b.thirst)}) carryEat=${ateCarry}(H=${Math.round(b2.hunger)})` };
}

// === WC-L3-146: DAYTIME HIDING CAPS (<=45 MIN IN A ROW, <=2 H/DAY TOTAL) ===
export function checkL3ShelterRuleCaps(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile || !door?.props?.outsideTile) return { pass: false, details: 'missing home/door' };

  world.setTag(door.id, 'door_open', true, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, false, { silent: true });
  const inPos = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const outPos = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);
  const dx = outPos.x - inPos.x; const dz = outPos.z - inPos.z; const dLen = Math.hypot(dx, dz) || 1;
  const ox = dx / dLen; const oz = dz / dLen;

  const b = bots.spawn()[0];
  b.x = inPos.x; b.z = inPos.z; b.clearPath();
  b.hp = 100; b.hunger = 90; b.thirst = 90; b.energy = 90; b.fear = 60;
  b.memory.clear();
  b.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  const zCamp = createZombieBody({ id: 'z_camp146', x: inPos.x + ox * 5.5, z: inPos.z + oz * 5.5, state: 'CHASE', targetId: b.id, config });
  b.memory.seed({ id: zCamp.id, kind: 'zombie', x: zCamp.x, z: zCamp.z, state: 'CHASE', seenAt: 0 });

  const br = createNeedsBrain(0);
  br.restore({ ...br.serialize(), goal: { tier: 1, name: 'hide', score: 60, targetId: home.id, plan: 'hide_here' }, step: 'hiding', lastDangerSeenSec: 0, lastChaseSeenSec: 0, sweptBuildings: { [home.id]: true } });

  let runHideSec = 0; let maxRunHideSec = 0; let totalDayHideSec = 0;
  const stepSec = 60;
  for (let m = 0; m < 180; m += 1) {
    clock.setTime({ day: 6, hour: 8 + Math.floor(m / 60), minute: m % 60 });
    b.x = inPos.x; b.z = inPos.z; b.clearPath();
    b.hp = 100; b.hunger = 90; b.thirst = 90; b.energy = 90;
    const sway = (m % 2 === 0 ? 0.6 : -0.6);
    zCamp.x = inPos.x + ox * 5.5 + (-oz) * sway;
    zCamp.z = inPos.z + oz * 5.5 + ox * sway;
    const tSec = (m + 1) * stepSec;
    br.tick(b, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: tSec, gameSec: stepSec, zombies: [zCamp] });
    const g = br.getGoal();
    const hidingNow = Boolean(g && (g.name === 'hide' || g.plan === 'shelter_wait'));
    if (hidingNow) {
      runHideSec += stepSec;
      totalDayHideSec += stepSec;
      if (runHideSec > maxRunHideSec) maxRunHideSec = runHideSec;
    } else {
      runHideSec = 0;
    }
  }
  const runOk = maxRunHideSec <= 45 * 60;
  const dayOk = totalDayHideSec <= 2 * 3600;
  const ok = runOk && dayOk;
  return { pass: ok, details: ok ? `camping zombie capped: maxRun=${Math.round(maxRunHideSec / 60)}m<=45m, dayTotal=${Math.round(totalDayHideSec / 60)}m<=120m` : `maxRun=${Math.round(maxRunHideSec / 60)}m/45m dayTotal=${Math.round(totalDayHideSec / 60)}m/120m` };
}

// === WC-L3-147: INFECTION TURN TIME >= CONFIGURED turnHours & NEED_COMMIT INFECTION RESTORE ===
export function checkL3InfectionTurnTimeAndCommit(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, config } = sb;
  const list = bots.spawn(); zombies.spawn(list);
  const turnH = Math.max(1, Number(config?.infection?.turnHours ?? 18));

  const b = list[0];
  b.hp = 8; b.dead = false; b.turned = false; b.infected = false; b.biteDamageAccum = 0; b.infectionProgress = 0;
  const rInf = recordBiteDamage(b, 40, { world, config });
  const r1h = tickInfection(b, 1 * 3600, { world, config });
  const safeAt1h = rInf.infectedNow && !r1h.turned && !b.turned && b.hp >= 1;
  const r10h = tickInfection(b, 9 * 3600, { world, config });
  const safeAt10h = !r10h.turned && !b.turned && b.hp >= 1;
  const rEnd = tickInfection(b, (turnH - 10 + 0.5) * 3600, { world, config });
  const turnedAtFull = Boolean(rEnd.turned && b.turned && b.dead);

  const bDead = list[1];
  bDead.hp = 0; bDead.dead = true; bDead.infected = false; bDead.turned = false; bDead.biteDamageAccum = 0;
  const rDead = recordBiteDamage(bDead, 40, { world, config });
  const deadNoTurn = !rDead.infectedNow && !rDead.turnedNow && !bDead.turned;

  const restored = restoreNeedCommitState({ active: { need: 'infection', startedAtSec: 10 }, blocked: { infection: { brokenAtSec: 10, lastRealThreatSec: 10 } } });
  const restoreOk = restored.active?.need === 'infection' && Boolean(restored.blocked?.infection);
  const b3 = list[2]; b3.infected = true; b3.dead = false; b3.hp = 80;
  const st3 = { gameTimeSec: 500, step: 'idle', goal: null, needCommit: restored };
  const upd = updateNeedCommit(st3, b3, world, b3.getTile(world), { nowSec: 500, stepGameSec: 18, zombies: [] }, config);
  const unblockOk = upd.unblocked && !st3.needCommit.blocked.infection;

  const ok = safeAt1h && safeAt10h && turnedAtFull && deadNoTurn && restoreOk && unblockOk;
  return { pass: ok, details: ok ? `low-HP infected safe@1h & 10h, turned@>=${turnH}h; lethal-dead=no0hTurn; needCommit infection restore/unblock OK` : `1h=${safeAt1h} 10h=${safeAt10h} full=${turnedAtFull} dead=${deadNoTurn} res=${restoreOk} unblk=${unblockOk}` };
}

export function runL3SurvivalFixChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-145', 'L3: critical thirst/hunger beats hiding & drinks from base stock even with broken door', () => checkL3CriticalNeedBeatsHiding(options)));
  results.push(runCheck('WC-L3-146', 'L3: shelter rule caps daytime hiding <=45 min in a row and <=2 h/day total', () => checkL3ShelterRuleCaps(options)));
  results.push(runCheck('WC-L3-147', 'L3: low-HP infection turns only at >=turnHours (not 1h) & needCommit infection restores/unblocks', () => checkL3InfectionTurnTimeAndCommit(options)));
}
