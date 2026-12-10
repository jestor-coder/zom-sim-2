// === WORLD_CHECK_L2_STEP2 ===
// Pure Layer 2 Step 2 verification checks (NO Three.js, NO DOM, NO window):
// - WC-L2-09: 1 game hour drops hunger/thirst/energy by settings rates (±0.5); fear decays toward 0.
// - WC-L2-10: needs freeze at speed 0x, and 4x speed for 1 real sec = 4x change of 1x.
// - WC-L2-11: facing tree in range is remembered; behind body (>closeM) or behind wall is NOT.
// - WC-L2-12: chopped remembered tree rescanned in view becomes chopped (not tree); stale entry drops.
// - WC-L2-13: snapshot save -> load keeps needs and memory deep-equal.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createBotManager } from '../bots/botManager.js';
import { createBotLog } from '../bots/botLog.js';
import { tickNeeds, getNeeds } from '../bots/needs.js';

function makeSandbox(options, seedOffset = 0) {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return null;
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const manager = createBotManager(world, { config, clock, rng, events });
  return { world, manager, rng, clock, events, config };
}

function findClearTreeAndStand(world, config) {
  const survCfg = config?.perception?.survivor || { dayM: 40, closeM: 3 };
  const minDist = Math.max(Number(survCfg.closeM ?? 3) + 2, 5);
  const maxDist = Math.min(Number(survCfg.dayM ?? 40) - 4, 24);
  const trees = world.objectsWith(TAGS.CHOPPABLE).filter((t) => t.props?.alive !== false);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  for (const tree of trees) {
    for (const [dx, dz] of dirs) {
      for (let steps = 3; steps <= 8; steps += 1) {
        const tx = tree.tx + dx * steps;
        const tz = tree.tz + dz * steps;
        if (!world.isWalkable(tx, tz)) continue;
        const stand = world.tileToWorldCenter(tx, tz);
        const dist = Math.hypot(tree.pose.x - stand.x, tree.pose.z - stand.z);
        if (dist < minDist || dist > maxDist) continue;
        const testBody = createBotBody({ id: 'probe', x: stand.x, z: stand.z, config });
        testBody.facePoint(tree.pose.x, tree.pose.z);
        testBody.memory.scan(testBody, world, world, 0, config, { force: true });
        if (testBody.memory.knows(tree.id)) {
          return { tree, stand };
        }
      }
    }
  }
  return null;
}

function findWallBlockedTreeAndStand(world, config) {
  const survCfg = config?.perception?.survivor || { dayM: 40, closeM: 3 };
  const maxDist = Number(survCfg.dayM ?? 40) - 2;
  const minDist = Number(survCfg.closeM ?? 3) + 1.5;
  const trees = world.objectsWith(TAGS.CHOPPABLE).filter((t) => t.props?.alive !== false);
  const bldgs = world.objectsWith(TAGS.BUILDING).filter((b) => b.props?.hollow);

  for (const b of bldgs) {
    const { tx, tz, w, d } = b.footprint;
    const cx = tx + Math.floor(w / 2);
    const cz = tz + Math.floor(d / 2);
    if (!world.isWalkable(cx, cz)) continue;
    const stand = world.tileToWorldCenter(cx, cz);

    for (const tree of trees) {
      const dist = Math.hypot(tree.pose.x - stand.x, tree.pose.z - stand.z);
      if (dist < minDist || dist > maxDist) continue;
      if (world.hasLineOfSight(stand, { x: tree.pose.x, z: tree.pose.z })) continue;
      const testBody = createBotBody({ id: 'probe_wall', x: stand.x, z: stand.z, config });
      testBody.facePoint(tree.pose.x, tree.pose.z);
      testBody.memory.scan(testBody, world, world, 0, config, { force: true });
      if (!testBody.memory.knows(tree.id)) {
        return { tree, stand };
      }
    }
  }
  return null;
}

// === WC-L2-09: 1 GAME HOUR DROPS HUNGER/THIRST/ENERGY BY SETTINGS RATES; FEAR DECAYS ===
export function checkL2NeedsRates(options = {}) {
  const cfg = options.config || {};
  const nCfg = cfg.needs || {};
  const hRate = Number(nCfg.hungerPerGameHour ?? 4);
  const tRate = Number(nCfg.thirstPerGameHour ?? 6);
  const eRate = Number(nCfg.energyPerGameHour ?? 3);
  const fRate = Number(nCfg.fearDecayPerGameHour ?? 20);
  const lowAt = Number(nCfg.lowAt ?? 30);
  const critAt = Number(nCfg.criticalAt ?? 10);

  const botLog = createBotLog();
  const body = createBotBody({ id: 'bot1', hunger: 80, thirst: 80, energy: 80, fear: 50, config: cfg, botLog });

  for (let i = 0; i < 60; i += 1) {
    tickNeeds(body, 60, cfg, botLog, { day: 1, hour: 9, minute: i });
  }

  const dH = 80 - body.hunger;
  const dT = 80 - body.thirst;
  const dE = 80 - body.energy;
  const dF = 50 - body.fear;
  const tol = 0.5;

  const ratesOk = Math.abs(dH - hRate) <= tol && Math.abs(dT - tRate) <= tol &&
    Math.abs(dE - eRate) <= tol && Math.abs(dF - fRate) <= tol;

  // Verify threshold crossing logs once per crossing & starvation clamps hp >= 0
  const tBody = createBotBody({ id: 'bot2', hunger: lowAt + 1, thirst: 100, energy: 100, fear: 0, hp: 2, config: cfg, botLog });
  for (let i = 0; i < 240; i += 1) {
    tickNeeds(tBody, 300, cfg, botLog, { day: 1, hour: 12, minute: 0 });
  }
  const needLogs = botLog.getBotEntries('bot2', 50).filter((e) => e.action === 'need');
  const lowLogs = needLogs.filter((e) => e.line.includes('need bot2 hunger low')).length;
  const critLogs = needLogs.filter((e) => e.line.includes('need bot2 hunger critical')).length;
  const clampOk = tBody.hp === 0 && getNeeds(tBody).injury === 100 && lowLogs === 1 && critLogs === 1;

  const pass = ratesOk && clampOk;
  return {
    pass,
    details: pass
      ? `1h drop H-${dH.toFixed(1)} T-${dT.toFixed(1)} E-${dE.toFixed(1)} F-${dF.toFixed(1)}; low/crit logged 1x; hp>=0`
      : `ratesOk=${ratesOk} clampOk=${clampOk} (dH=${dH.toFixed(2)} dT=${dT.toFixed(2)} dE=${dE.toFixed(2)} dF=${dF.toFixed(2)} logs=${lowLogs}/${critLogs})`,
  };
}

// === WC-L2-10: PAUSE FREEZES NEEDS; 4X SPEED FOR 1 REAL SEC = 4X CHANGE OF 1X ===
export function checkL2NeedsSpeedAndPause(options = {}) {
  const sb1 = makeSandbox(options, 710);
  const sb4 = makeSandbox(options, 710);
  if (!sb1 || !sb4) return { pass: false, details: 'rawMap missing for WC-L2-10' };

  const prepBot = (sb) => {
    const bot = sb.manager.spawn()[0];
    bot.inventory.length = 0;
    bot.hunger = 80; bot.thirst = 80; bot.energy = 80; bot.fear = 40;
    return bot;
  };
  const b1 = prepBot(sb1);
  const b4 = prepBot(sb4);

  // Pause check (speed 0x for 1 real second)
  sb1.clock.setSpeed(0);
  for (let i = 0; i < 20; i += 1) sb1.manager.update(0.05);
  const pausedOk = b1.hunger === 80 && b1.thirst === 80 && b1.energy === 80 && b1.fear === 40;

  // 1x vs 4x for 1 real second (20 frames @ 0.05s)
  sb1.clock.setSpeed(1);
  sb4.clock.setSpeed(4);
  for (let i = 0; i < 20; i += 1) {
    sb1.manager.update(0.05);
    sb4.manager.update(0.05);
  }

  const d1 = { h: 80 - b1.hunger, t: 80 - b1.thirst, e: 80 - b1.energy, f: 40 - b1.fear };
  const d4 = { h: 80 - b4.hunger, t: 80 - b4.thirst, e: 80 - b4.energy, f: 40 - b4.fear };
  const scaleOk = d1.h > 0 && d1.t > 0 && d1.e > 0 && d1.f > 0 &&
    Math.abs(d4.h - d1.h * 4) < 1e-6 &&
    Math.abs(d4.t - d1.t * 4) < 1e-6 &&
    Math.abs(d4.e - d1.e * 4) < 1e-6 &&
    Math.abs(d4.f - d1.f * 4) < 1e-6;

  const pass = pausedOk && scaleOk;
  return {
    pass,
    details: pass
      ? `pause frozen; 1s@1x H-${d1.h.toFixed(2)} vs 1s@4x H-${d4.h.toFixed(2)} (exact 4x)`
      : `pausedOk=${pausedOk} scaleOk=${scaleOk} d1H=${d1.h.toFixed(3)} d4H=${d4.h.toFixed(3)}`,
  };
}

// === WC-L2-11: CONE + LOS MEMORY FILTERING ===
export function checkL2MemoryVision(options = {}) {
  const sb = makeSandbox(options, 711);
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-11' };
  const { world, config } = sb;

  const openPair = findClearTreeAndStand(world, config);
  const wallPair = findWallBlockedTreeAndStand(world, config);
  if (!openPair || !wallPair) {
    return { pass: false, details: `candidates missing (open=${Boolean(openPair)} wall=${Boolean(wallPair)})` };
  }

  // 1. Facing clear tree within range -> remembered
  const b = createBotBody({ id: 'bot1', x: openPair.stand.x, z: openPair.stand.z, config });
  b.facePoint(openPair.tree.pose.x, openPair.tree.pose.z);
  b.memory.scan(b, world, world, 0, config, { force: true });
  const seenFront = b.memory.knows(openPair.tree.id);

  // 2. Facing 180 deg away (> closeM) -> NOT remembered
  b.memory.clear();
  b.facing += Math.PI;
  b.memory.scan(b, world, world, 60, config, { force: true });
  const missedBehind = !b.memory.knows(openPair.tree.id);

  // 3. Facing tree behind a building wall -> NOT remembered
  const bw = createBotBody({ id: 'bot2', x: wallPair.stand.x, z: wallPair.stand.z, config });
  bw.facePoint(wallPair.tree.pose.x, wallPair.tree.pose.z);
  bw.memory.scan(bw, world, world, 0, config, { force: true });
  const missedWall = !bw.memory.knows(wallPair.tree.id);

  const pass = seenFront && missedBehind && missedWall;
  return {
    pass,
    details: pass
      ? `front(${openPair.tree.id})=seen, behind=hidden, wall(${wallPair.tree.id})=blocked`
      : `front=${seenFront} behind=${missedBehind} wall=${missedWall}`,
  };
}

// === WC-L2-12: CHOPPED TREE UPDATES TO STUMP/CHOPPED & STALE ENTRY DROPS ===
export function checkL2MemoryUpdateAndStale(options = {}) {
  const sb = makeSandbox(options, 712);
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-12' };
  const { world, config } = sb;

  const openPair = findClearTreeAndStand(world, config);
  if (!openPair) return { pass: false, details: 'no clear tree found for WC-L2-12' };

  const scanEvery = Number(config?.memory?.scanEveryGameSec ?? 30);
  const staleSec = Number(config?.memory?.staleGameHours ?? 48) * 3600;

  const b = createBotBody({ id: 'bot1', x: openPair.stand.x, z: openPair.stand.z, config });
  b.facePoint(openPair.tree.pose.x, openPair.tree.pose.z);
  b.memory.scan(b, world, world, 0, config);
  const before = b.memory.get(openPair.tree.id);
  const initiallyTree = Boolean(before && before.kind === 'tree');

  // Chop tree and rescan in view
  world.setTreeAlive(openPair.tree.id, false, { silent: true });
  b.memory.scan(b, world, world, scanEvery + 1, config);
  const after = b.memory.get(openPair.tree.id);
  const updatedChopped = Boolean(after && after.state === 'chopped' && after.kind !== 'tree') &&
    !b.memory.recall('tree').some((e) => e.id === openPair.tree.id);

  // Turn away and advance past staleGameHours -> entry dropped
  b.facing += Math.PI;
  b.memory.scan(b, world, world, scanEvery + 1 + staleSec + 10, config);
  const droppedStale = !b.memory.knows(openPair.tree.id);

  const pass = initiallyTree && updatedChopped && droppedStale;
  return {
    pass,
    details: pass
      ? `${openPair.tree.id} tree->${after?.kind}/${after?.state}, dropped after ${config?.memory?.staleGameHours ?? 48}h`
      : `initTree=${initiallyTree} chopped=${updatedChopped} staleDrop=${droppedStale}`,
  };
}

// === WC-L2-13: SNAPSHOT SAVE -> LOAD KEEPS NEEDS & MEMORY DEEP-EQUAL ===
export function checkL2NeedsAndMemorySnapshot(options = {}) {
  const sb = makeSandbox(options, 713);
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-13' };
  const { world, manager } = sb;

  const bots = manager.spawn();
  for (let i = 0; i < 15; i += 1) manager.update(0.05);
  world.emitNoise({ x: bots[0].x + 2, z: bots[0].z, kind: 'chop', sourceId: 'test_chop' });

  const snap = manager.getSnapshot();
  const snapJson = JSON.stringify(snap);
  const savedNeeds = bots.map((b) => ({ id: b.id, h: b.hunger, t: b.thirst, e: b.energy, f: b.fear }));
  const savedMems = bots.map((b) => JSON.stringify(b.memory.serialize()));
  const hadMem = bots.some((b) => b.memory.count() > 0);

  // Mutate needs & clear memory so state diverges
  for (let i = 0; i < 20; i += 1) manager.update(0.05);
  for (const b of manager.getBots()) {
    b.hunger = 11; b.thirst = 12; b.energy = 13; b.fear = 77;
    b.memory.clear();
  }

  if (!manager.loadSnapshot(snap, { silent: true })) {
    return { pass: false, details: 'loadSnapshot returned false' };
  }

  const restoredBots = manager.getBots();
  const restoredJson = JSON.stringify(manager.getSnapshot());
  const needsMatch = restoredBots.every((b, idx) => {
    const s = savedNeeds[idx];
    return b.hunger === s.h && b.thirst === s.t && b.energy === s.e && b.fear === s.f;
  });
  const memsMatch = restoredBots.every((b, idx) => JSON.stringify(b.memory.serialize()) === savedMems[idx]);
  const pass = hadMem && restoredJson === snapJson && needsMatch && memsMatch;

  return {
    pass,
    details: pass
      ? `needs & memory (${restoredBots[0].memory.count()} entries) restored deep-equal`
      : `hadMem=${hadMem} snapEq=${restoredJson === snapJson} needsEq=${needsMatch} memEq=${memsMatch}`,
  };
}
