// === WORLD_CHECK_L2_STEP4 ===
// Pure Layer 2 Step 4 verification checks (NO Three.js, NO DOM, NO window):
// WC-L2-19..25: zombie spawn/skeletons, sight+wall, noise 20m/30m, break+enter opening,
// survivor flee+closeDoor, 1-day headless+snapshot, ?zombies=0 regression check.

import { ASSET_MANIFEST, ZOMBIE_MODEL_KEYS } from '../assets/manifest.js';
import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS, isClosedDoor } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import { closeDoor } from '../bots/botActions.js';
import { createZombieManager } from '../zombies/zombieManager.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createZombieBrain } from '../zombies/zombieBrain.js';
import { createFailTraceCollector } from './failTrace.js';
import {
  checkL2DrinkWaterGoal, checkL2HungryExploreThenSearch,
  checkL2MemoryOnlyTargets, checkL2ThreeDaySurvival, checkL2TestBrainSwitch,
} from './worldCheckL2Step3.js';

function makeSandbox(options, seedOffset = 0, zombiesEnabled = true) {
  const { rawMap, config: rawConfig, lootTables } = options;
  if (!rawMap) return null;
  const config = rawConfig ? { ...rawConfig, waves: { ...(rawConfig.waves || {}), enabled: false } } : { waves: { enabled: false } };
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  const zombies = createZombieManager(world, { config, clock, rng, events, botLog: bots.botLog, enabled: zombiesEnabled });
  return { world, bots, zombies, rng, clock, events, config };
}

function findClearStraightPair(world, distTiles) {
  const { size } = world.getMapInfo();
  for (let tz = 8; tz < size - 8; tz += 2) {
    for (let tx = 8; tx < size - 8 - distTiles; tx += 2) {
      const bx = tx + distTiles;
      if (!world.isWalkable(tx, tz, { mode: 'zombie' }) || !world.isWalkable(bx, tz, { mode: 'zombie' })) continue;
      const a = world.tileToWorldCenter(tx, tz);
      const b = world.tileToWorldCenter(bx, tz);
      if (world.hasLineOfSight(a, b) && world.findPath({ tx, tz }, { tx: bx, tz }, { mode: 'zombie' })) {
        return { a, b, aTile: { tx, tz }, bTile: { tx: bx, tz } };
      }
    }
  }
  return null;
}

// === WC-L2-19 ===
export function checkL2ZombieSpawn(options = {}) {
  const sb = makeSandbox(options, 919);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, config } = sb;

  const survList = bots.spawn();
  const zList = zombies.spawn(survList);
  const wantCount = Number(config?.zombies?.count ?? 6) + Math.max(0, Math.floor(Number(config?.zombies?.armyBaseCount ?? 0))) + Math.max(0, Math.floor(Number(config?.zombies?.policeStationCount ?? 0)));
  const minDist = Number(config?.zombies?.minSpawnDistM ?? 40);
  const fails = [];
  if (zList.length !== wantCount) fails.push(`count=${zList.length}!=${wantCount}`);

  let closest = Infinity;
  for (const z of zList) {
    const t = z.getTile(world);
    if (!world.isWalkable(t.tx, t.tz, { mode: 'zombie' })) fails.push(`blocked:${z.id}`);
    for (const s of survList) {
      const d = Math.hypot(z.x - s.x, z.z - s.z);
      if (d < closest) closest = d;
      if (d < minDist - 0.01) fails.push(`tooClose:${z.id}(${d.toFixed(1)}m)`);
    }
  }

  const probe = options.l2Step4Probe || null;
  if (probe?.live) {
    if (!probe.skeletonsIndependent) fails.push(`skel:${probe.detail}`);
    for (const m of probe.models || []) if (!m.loaded || !m.hasSkinnedMesh) fails.push(`model:${m.key}`);
  } else {
    for (const key of ZOMBIE_MODEL_KEYS) {
      const def = ASSET_MANIFEST[key];
      if (!def || !def.skinned || def.sizeId !== 'zombie') fails.push(`manifest:${key}`);
    }
  }
  return {
    pass: fails.length === 0,
    details: fails.length ? fails.slice(0, 4).join('; ') : `${zList.length} zombies walkable, minDist=${closest.toFixed(1)}m>=${minDist}m, skeletons OK`,
  };
}

// === WC-L2-20 ===
export function checkL2ZombieSightAndWall(options = {}) {
  const sb = makeSandbox(options, 920);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const pair = findClearStraightPair(world, 4);
  if (!pair) return { pass: false, details: 'no clear 8m sightline' };

  const surv = bots.spawn()[0];
  surv.x = pair.b.x; surv.z = pair.b.z; surv.clearPath();
  const z = createZombieBody({ id: 'z_sight', x: pair.a.x, z: pair.a.z, config });
  const brain = createZombieBrain();
  const startDist = Math.hypot(surv.x - z.x, surv.z - z.z);
  let sawNotice = false;
  let sawChase = false;

  for (let i = 0; i < 200; i += 1) {
    brain.tick(z, world, 0.05, { survivors: [surv], perc: world, rng, botLog: bots.botLog, config });
    if (z.state === 'NOTICE') sawNotice = true;
    if (z.state === 'CHASE' || z.state === 'ATTACK') sawChase = true;
  }
  const endDist = Math.hypot(surv.x - z.x, surv.z - z.z);
  const closedIn = endDist < startDist - 2.0;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const fp = home.footprint;
  const inPt = world.tileToWorldCenter(fp.tx + Math.floor(fp.w / 2), fp.tz + Math.floor(fp.d / 2));
  let wallBlockedOk = false;
  for (let x = fp.tx + 1; x < fp.tx + fp.w - 1 && !wallBlockedOk; x += 1) {
    for (const outZ of [fp.tz - 1, fp.tz + fp.d]) {
      if (!world.isWalkable(x, outZ, { mode: 'zombie' })) continue;
      const outPt = world.tileToWorldCenter(x, outZ);
      if (Math.hypot(inPt.x - outPt.x, inPt.z - outPt.z) > 14 || world.hasLineOfSight(outPt, inPt)) continue;
      surv.x = inPt.x; surv.z = inPt.z;
      const zw = createZombieBody({ id: 'z_wall', x: outPt.x, z: outPt.z, config });
      const bw = createZombieBrain();
      for (let i = 0; i < 60; i += 1) bw.tick(zw, world, 0.05, { survivors: [surv], perc: world, rng, config });
      wallBlockedOk = zw.state === 'WANDER';
      break;
    }
  }
  const pass = sawNotice && sawChase && closedIn && wallBlockedOk;
  return {
    pass,
    details: pass ? `NOTICE->CHASE ${startDist.toFixed(1)}->${endDist.toFixed(1)}m; wall blocks` : `n=${sawNotice} c=${sawChase} d=${startDist.toFixed(1)}->${endDist.toFixed(1)} w=${wallBlockedOk}`,
  };
}

// === WC-L2-21 ===
export function checkL2ZombieNoiseHearing(options = {}) {
  const sb = makeSandbox(options, 921);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, rng, config } = sb;

  const line = findClearStraightPair(world, 15);
  if (!line) return { pass: false, details: 'no clear 30m line' };
  const nearPt = world.tileToWorldCenter(line.aTile.tx + 10, line.aTile.tz);
  const zNear = createZombieBody({ id: 'z_near', x: nearPt.x, z: nearPt.z, config });
  const bNear = createZombieBrain();
  const zFar = createZombieBody({ id: 'z_far', x: line.b.x, z: line.b.z, config });
  const bFar = createZombieBrain();

  const ev = { x: line.a.x, z: line.a.z, radius: 25, kind: 'chop', sourceId: 'test_src' };
  const heard = world.whoHears({ ...ev, checkLos: true, listeners: [
    { id: zNear.id, x: zNear.x, z: zNear.z }, { id: zFar.id, x: zFar.x, z: zFar.z },
  ] });
  for (const h of heard) {
    if (h.id === zNear.id) bNear.hearNoise(ev);
    if (h.id === zFar.id) bFar.hearNoise(ev);
  }
  for (let i = 0; i < 40; i += 1) {
    bNear.tick(zNear, world, 0.05, { survivors: [], perc: world, rng, config });
    bFar.tick(zFar, world, 0.05, { survivors: [], perc: world, rng, config });
  }
  const nearOk = heard.some((h) => h.id === zNear.id) && Math.hypot(zNear.x - line.a.x, zNear.z - line.a.z) < 19.5;
  const farOk = !heard.some((h) => h.id === zFar.id) && zFar.subMode !== 'INVESTIGATE';
  return {
    pass: nearOk && farOk,
    details: nearOk && farOk ? '25m noise: 20m investigated, 30m ignored' : `nearOk=${nearOk} farOk=${farOk}`,
  };
}

// === WC-L2-22 ===
export function checkL2ZombieBreakAndEnter(options = {}) {
  const sb = makeSandbox(options, 922);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = world.objectsWith(TAGS.ENTRANCE).find(
    (o) => o.kind === 'door' && o.props?.buildingId === home.id && o.props?.insideTile && o.props?.outsideTile
  );
  if (!door) return { pass: false, details: 'no home door' };

  const bot = bots.spawn()[0];
  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const outW = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);
  bot.x = inW.x; bot.z = inW.z; bot.clearPath();
  closeDoor(bot, world, door.id);

  const z = createZombieBody({ id: 'z_breach', x: outW.x, z: outW.z, state: 'CHASE', targetId: bot.id, config });
  const brain = createZombieBrain();
  brain.hearNoise({ x: inW.x, z: inW.z, kind: 'shout', sourceId: bot.id });

  let sawBreak = false;
  let sawEnter = false;
  let retargeted = false;
  let inside = false;
  for (let i = 0; i < 400; i += 1) {
    brain.tick(z, world, 0.05, { survivors: [bot], perc: world, rng, botLog: bots.botLog, config });
    const open = world.isWalkable(door.tx, door.tz, { mode: 'zombie' });
    if (z.state === 'BREAK_BARRICADE') {
      if (z.targetLabel === door.id) sawBreak = true;
      if (open) retargeted = true;
    }
    if (z.state === 'ENTER_OPENING' && z.targetLabel === door.id) sawEnter = true;
    const zt = z.getTile(world);
    if (world.getObject(door.id)?.props?.state === 'broken' &&
        zt.tx === door.props.insideTile.tx && zt.tz === door.props.insideTile.tz) { inside = true; break; }
  }
  const pass = sawBreak && sawEnter && !retargeted && inside;
  return {
    pass,
    details: pass ? `broke ${door.id}, entered via ENTER_OPENING, 0 retargets` : `b=${sawBreak} e=${sawEnter} r=${retargeted} in=${inside}`,
  };
}

// === WC-L2-23 ===
export function checkL2SurvivorFleeAndClose(options = {}) {
  const sb = makeSandbox(options, 923);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = world.objectsWith(TAGS.ENTRANCE).find(
    (o) => o.kind === 'door' && o.props?.buildingId === home.id && o.props?.outsideTile && o.props?.insideTile
  );
  if (!door) return { pass: false, details: 'no home door' };

  world.setTag(door.id, TAGS.BLOCKS_MOVE, false, { silent: true });
  const spawnedBots = bots.spawn();
  const bot = spawnedBots[0];
  for (let i = 1; i < spawnedBots.length; i += 1) { spawnedBots[i].dead = true; spawnedBots[i].hp = 0; spawnedBots[i].clearPath(); }
  const outW = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);
  bot.x = outW.x; bot.z = outW.z; bot.clearPath();
  bot.hunger = 90; bot.thirst = 90; bot.energy = 90; bot.fear = 0;

  const dx = door.props.outsideTile.tx - door.tx;
  const dz = door.props.outsideTile.tz - door.tz;
  const zPos = world.tileToWorldCenter(door.props.outsideTile.tx + dx * 3, door.props.outsideTile.tz + dz * 3);
  const z = createZombieBody({ id: 'z_scare', x: zPos.x, z: zPos.z, config });

  bot.facePoint(door.pose.x, door.pose.z);
  bot.memory.clear();
  bot.memory.scan(bot, world, world, 0, config, { force: true, zombies: [z] });
  bot.facePoint(z.x, z.z);
  bot.memory.scan(bot, world, world, 5, config, { force: true, zombies: [z] });

  let sawFlee = false;
  let fearRose = false;
  let closedInside = false;
  clock.setSpeed(1);
  for (let i = 0; i < 200; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, [z]);
    if (bot.fear > 10) fearRose = true;
    if (bots.getBotGoal(bot.id)?.name === 'flee') sawFlee = true;
    const bt = bot.getTile(world);
    const inFp = bt.tx > home.footprint.tx && bt.tx < home.footprint.tx + home.footprint.w - 1 &&
      bt.tz > home.footprint.tz && bt.tz < home.footprint.tz + home.footprint.d - 1;
    if (inFp && isClosedDoor(world.getObject(door.id))) { closedInside = true; break; }
  }
  const pass = fearRose && sawFlee && closedInside;
  const lastClose = bots.botLog.getBotEntries(bot.id, 30).reverse().find((e) => e.action === 'closeDoor');
  const whyClose = closedInside ? 'ok' : (lastClose ? lastClose.reason : `goal=${bots.getBotGoal(bot.id)?.name || 'idle'}/plan=${bots.getBotGoal(bot.id)?.plan || '-'}`);
  return {
    pass,
    details: pass ? `fear=${Math.round(bot.fear)}, fled into ${home.id} & closed ${door.id}` : `fear=${Math.round(bot.fear)} flee=${sawFlee} closed=${closedInside} why=${whyClose}`,
  };
}

// === WC-L2-24 ===
export function checkL2OneDayWithZombies(options = {}) {
  const sb = makeSandbox(options, 924);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const zList = zombies.spawn(bots.spawn());
  const gameSecPerCall = 0.05 * 4 * (86400 / (Number(config?.time?.dayRealSeconds) || 240));
  const totalCalls = Math.ceil(86400 / gameSecPerCall);
  const chaseTileSec = new Map();
  let nanFound = false;
  let offWalkable = null;
  let maxChaseStuckH = 0;
  let snapOk = false;

  const trace = createFailTraceCollector(config);
  let worstChaseId = zList[0]?.id || null;
  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    trace.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id) });
    for (const b of bots.getBots()) {
      if (!Number.isFinite(b.x) || !Number.isFinite(b.z)) { nanFound = true; break; }
      const t = b.getTile(world);
      if (!b.dead && !b.vault && !world.isWalkable(t.tx, t.tz)) offWalkable = `${b.id}@(${t.tx},${t.tz})`;
    }
    for (const z of zombies.getZombies()) {
      if (!Number.isFinite(z.x) || !Number.isFinite(z.z)) { nanFound = true; break; }
      const t = z.getTile(world);
      if (!world.isWalkable(t.tx, t.tz, { mode: 'zombie' })) offWalkable = `${z.id}@(${t.tx},${t.tz})`;
      const key = `${t.tx},${t.tz}`;
      const tr = chaseTileSec.get(z.id) || { key, sec: 0 };
      if (z.state === 'CHASE' && tr.key === key) {
        tr.sec += gameSecPerCall;
        if (tr.sec / 3600 > maxChaseStuckH) { maxChaseStuckH = tr.sec / 3600; worstChaseId = z.id; }
      } else { tr.key = key; tr.sec = 0; }
      chaseTileSec.set(z.id, tr);
    }
    if (i === 400) {
      const saved = bots.getSnapshot(zombies);
      const savedZJson = JSON.stringify(saved.zombies);
      for (let k = 0; k < 20; k += 1) zombies.update(0.05, bots.getBots());
      bots.loadSnapshot(saved, { silent: true, zombieManager: zombies });
      snapOk = JSON.stringify(zombies.getSnapshot()) === savedZJson;
    }
    if (nanFound || offWalkable) break;
  }
  const pass = !nanFound && !offWalkable && maxChaseStuckH <= 1.0 && snapOk && zList.length > 0;
  const details = pass ? `1d 4b+6z: walkable, 0 NaN, chaseStuck=${maxChaseStuckH.toFixed(2)}h, snap OK` : `nan=${nanFound} off=${offWalkable} stuck=${maxChaseStuckH.toFixed(2)} snap=${snapOk}`;
  if (pass) return { pass, details };
  const focusBots = bots.getBots().slice(0, 1).map((b) => b.id);
  const focusZ = worstChaseId ? [worstChaseId] : [];
  return {
    pass,
    details,
    failTrace: trace.buildTrace({ wcId: 'WC-L2-24', details, world, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id), botLog: bots.botLog, focusBotIds: focusBots, focusZombieIds: focusZ }),
  };
}

// === WC-L2-25 ===
export function checkL2ZombiesDisabled(options = {}) {
  const sb = makeSandbox(options, 925, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, zombies } = sb;

  const zList = zombies.spawn(bots.spawn());
  const noneSpawned = zList.length === 0 && !zombies.isEnabled();
  const reqIds = ['WC-L2-14', 'WC-L2-15', 'WC-L2-16', 'WC-L2-17', 'WC-L2-18'];
  const step3Pass = Array.isArray(options.priorResults)
    ? reqIds.every((id) => options.priorResults.find((r) => r.id === id)?.pass === true)
    : (checkL2DrinkWaterGoal(options).pass && checkL2HungryExploreThenSearch(options).pass &&
       checkL2MemoryOnlyTargets(options).pass && checkL2ThreeDaySurvival(options).pass &&
       checkL2TestBrainSwitch(options).pass);
  return {
    pass: noneSpawned && step3Pass,
    details: noneSpawned && step3Pass ? 'zombies=0 spawns 0; WC-L2-14..18 PASS' : `none=${noneSpawned} step3=${step3Pass}`,
  };
}

export function runL2Step4Checks(results, runSafe, options) {
  results.push(runSafe('WC-L2-19', 'L2: zombies spawn >= minDist walkable & independent skeletons', () => checkL2ZombieSpawn(options)));
  results.push(runSafe('WC-L2-20', 'L2: zombie sight NOTICE->CHASE closes in <= 10s; wall blocks', () => checkL2ZombieSightAndWall(options)));
  results.push(runSafe('WC-L2-21', 'L2: 25m noise at 20m investigates; at 30m ignored', () => checkL2ZombieNoiseHearing(options)));
  results.push(runSafe('WC-L2-22', 'L2: zombie breaks closed door & enters THAT opening', () => checkL2ZombieBreakAndEnter(options)));
  results.push(runSafe('WC-L2-23', 'L2: survivor sees zombie -> fear up -> flees indoors & closes door', () => checkL2SurvivorFleeAndClose(options)));
  results.push(runSafe('WC-L2-24', 'L2: 1d headless 4b+6z walkable, no NaN, no stuck CHASE, snap OK', () => checkL2OneDayWithZombies(options)));
  results.push(runSafe('WC-L2-25', 'L2: ?zombies=0 spawns none & WC-L2-14..18 stay PASS', () => checkL2ZombiesDisabled({ ...options, priorResults: results })));
}

