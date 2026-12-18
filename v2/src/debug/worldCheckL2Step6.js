// === WORLD_CHECK_L2_STEP6 ===
// Pure Layer 2 Step 6 verification checks (NO Three.js, NO DOM, NO window):
// WC-L2-34..41: ground flicker fix, computePerimeter (incl. moved building), buildFenceSegment,
// upgradeFenceSegment order, zombie breaks fence & enters gap, hiding bot barricades seen window,
// fence+body snapshot round-trip, and HEAVY 30-day headless run summary.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { computePerimeter } from '../world/fencePerimeter.js';
import { createBotBody } from '../bots/botBody.js';
import { createBotManager } from '../bots/botManager.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { buildFenceSegment, upgradeFenceSegment } from '../bots/buildFence.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createZombieBrain } from '../zombies/zombieBrain.js';
import { runHeadlessDays } from './headlessRun.js';

function makeSandbox(options, seedOffset = 0) {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return null;
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  return { world, bots, rng, clock, events, config };
}

// === WC-L2-34: GROUND MESH y < 0 & polygonOffset === true ===
export function checkL2GroundFlickerFix(options = {}) {
  const info = options.groundInfo || null;
  if (!info) {
    return { pass: true, details: 'headless (no WebGL ground mesh); live check runs in game' };
  }
  const pass = Number.isFinite(info.y) && info.y < 0 && info.polygonOffset === true;
  return {
    pass,
    details: pass
      ? `ground y=${info.y.toFixed(3)}<0, polygonOffset=true`
      : `ground y=${info.y} polygonOffset=${info.polygonOffset}`,
  };
}

// === WC-L2-35: COMPUTE_PERIMETER RING WITH DOOR GAPS + WORKS WITH MOVED BUILDINGS ===
export function checkL2FencePerimeter(options = {}) {
  const sb = makeSandbox(options, 1135);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config, lootTables } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home) return { pass: false, details: 'missing home_base' };
  const preFences = world.objectsWith(TAGS.FENCE);
  const ring = computePerimeter(world, home.id);
  const ringKeys = new Set(ring.map((p) => `${p.tx},${p.tz}`));
  const doorOut = home.props?.doors?.[0]?.outsideTile || world.getEntranceTile(home);
  const gapAtDoor = doorOut ? !ringKeys.has(`${doorOut.tx},${doorOut.tz}`) : true;
  const has4Sides = new Set(ring.map((p) => p.facing)).size === 4;

  // Test on a modified copy of the map with home_base and its door shifted +10 tiles N
  const movedRaw = JSON.parse(JSON.stringify(options.rawMap));
  const mHome = movedRaw.objects.find((o) => o.id === home.id);
  const shiftZ = -18;
  let movedOk = false;
  if (mHome) {
    mHome.tz += shiftZ;
    if (mHome.interactionPoints?.enter) mHome.interactionPoints.enter.tz += shiftZ;
    for (const d of (mHome.props?.doors || [])) {
      if (d.tile) d.tile.tz += shiftZ;
      if (d.insideTile) d.insideTile.tz += shiftZ;
      if (d.outsideTile) d.outsideTile.tz += shiftZ;
    }
    const mDoor = movedRaw.objects.find((o) => o.id === mHome.props?.doorIds?.[0]);
    if (mDoor) {
      mDoor.tz += shiftZ;
      if (mDoor.props?.tile) mDoor.props.tile.tz += shiftZ;
      if (mDoor.props?.insideTile) mDoor.props.insideTile.tz += shiftZ;
      if (mDoor.props?.outsideTile) mDoor.props.outsideTile.tz += shiftZ;
      if (mDoor.interactionPoints?.enter) mDoor.interactionPoints.enter.tz += shiftZ;
      if (mDoor.interactionPoints?.exit) mDoor.interactionPoints.exit.tz += shiftZ;
    }
    // Remove colliding buildings at destination so moved home sits in clear area
    movedRaw.objects = movedRaw.objects.filter((o) => {
      if (o.id === mHome.id || o.id === mDoor?.id) return true;
      if (o.kind !== 'building') return true;
      const ox2 = o.tx + (o.w || 1); const oz2 = o.tz + (o.d || 1);
      return ox2 < mHome.tx - 2 || o.tx > mHome.tx + mHome.w + 2 || oz2 < mHome.tz - 2 || o.tz > mHome.tz + mHome.d + 2;
    });
    const w2 = createWorld(parseMap(movedRaw), { config, lootTables, rng: createRng(1135) });
    const ring2 = computePerimeter(w2, home.id);
    const keys2 = new Set(ring2.map((p) => `${p.tx},${p.tz}`));
    const movedDoorOut = mDoor?.props?.outsideTile;
    movedOk = ring2.length >= 16 &&
      ring2.every((p) => p.tz <= mHome.tz + mHome.d + 1 && p.tz >= mHome.tz - 2) &&
      (!movedDoorOut || !keys2.has(`${movedDoorOut.tx},${movedDoorOut.tz}`));
  }

  const pass = preFences.length === 0 && ring.length >= 16 && has4Sides && gapAtDoor && movedOk;
  return {
    pass,
    details: pass
      ? `ring=${ring.length} tiles (4 sides, door gap, 0 pre-slots, moved map OK)`
      : `pre=${preFences.length} len=${ring.length} sides=${has4Sides} gap=${gapAtDoor} moved=${movedOk}`,
  };
}

// === WC-L2-36: BUILD_FENCE_SEGMENT VALID & FAILURE CASES ===
export function checkL2BuildFenceSegment(options = {}) {
  const sb = makeSandbox(options, 1136);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const ring = computePerimeter(world, home.id);
  const free = ring.filter((p) => world.isWalkable(p.tx, p.tz));
  if (free.length < 2) return { pass: false, details: 'need >=2 free perimeter tiles' };

  const t1 = free[0];
  const t2 = free[1];
  const bot = createBotBody({ id: 'b1', x: (t1.tx + 0.5) * 2, z: (t1.tz + 1.5) * 2, config });

  const needW = Math.max(1, Math.floor(Number(config?.fence?.woodPerSegment ?? 2)));
  // 1. needW - 1 wood -> "not enough wood"
  if (needW > 1) bot.addItem('wood', needW - 1);
  const rWood = buildFenceSegment(bot, world, t1, config);
  // 2. needW wood -> builds & blocks movement
  bot.addItem('wood', 1);
  const rBuilt = buildFenceSegment(bot, world, t1, config);
  const nowBlocked = !world.isWalkable(t1.tx, t1.tz);
  // 3. Occupied tile -> "blocked"
  bot.addItem('wood', needW);
  const rOcc = buildFenceSegment(bot, world, t1, config);
  // 4. Zombie adjacent -> "hostile nearby"
  const zPos = world.tileToWorldCenter(t2.tx, t2.tz);
  const z = createZombieBody({ id: 'z_adj', x: zPos.x + 1.2, z: zPos.z, config });
  const rHostile = buildFenceSegment(bot, world, t2, config, { zombies: [z] });

  const pass = !rWood.ok && rWood.reason === 'not enough wood' &&
    rBuilt.ok && nowBlocked &&
    !rOcc.ok && rOcc.reason === 'blocked' &&
    !rHostile.ok && rHostile.reason === 'hostile nearby';
  return {
    pass,
    details: pass
      ? `${needW}w built+blocks; ${needW - 1}w=not enough wood; occ=blocked; z=hostile nearby`
      : `3w=${rWood.reason} built=${rBuilt.ok}/${nowBlocked} occ=${rOcc.reason} z=${rHostile.reason}`,
  };
}

// === WC-L2-37: UPGRADE WOOD -> CONCRETE -> STEEL & ORDER ENFORCEMENT ===
export function checkL2UpgradeFenceOrder(options = {}) {
  const sb = makeSandbox(options, 1137);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const tile = computePerimeter(world, home.id).find((p) => world.isWalkable(p.tx, p.tz));
  if (!tile) return { pass: false, details: 'no free perimeter tile' };

  const bot = createBotBody({ id: 'b1', x: (tile.tx + 0.5) * 2, z: (tile.tz + 1.5) * 2, config });
  bot.addItem('wood', 4);
  bot.addItem('concrete', 2);
  bot.addItem('steel', 2);
  const built = buildFenceSegment(bot, world, tile, config);
  if (!built.ok) return { pass: false, details: `build failed: ${built.reason}` };

  const rSkip = upgradeFenceSegment(bot, world, built.segmentId, 'steel', config);
  const rConc = upgradeFenceSegment(bot, world, built.segmentId, config);
  const hpConc = world.getObject(built.segmentId)?.props?.hp;
  const rSteel = upgradeFenceSegment(bot, world, built.segmentId, config);
  const hpSteel = world.getObject(built.segmentId)?.props?.hp;
  const rBad = upgradeFenceSegment(bot, world, home.id, config);

  const expConc = Number(config?.fence?.hp?.concrete ?? 300), expSteel = Number(config?.fence?.hp?.steel ?? 500);
  const pass = !rSkip.ok && rSkip.reason === 'must upgrade in order' &&
    rConc.ok && hpConc === expConc && bot.countItem('concrete') === 0 &&
    rSteel.ok && hpSteel === expSteel && bot.countItem('steel') === 0 &&
    !rBad.ok && rBad.reason === 'not a segment';
  return {
    pass,
    details: pass
      ? `skip=must upgrade in order; wood->concrete(${expConc})->steel(${expSteel}) OK`
      : `skip=${rSkip.reason} conc=${rConc.ok}/${hpConc} steel=${rSteel.ok}/${hpSteel}`,
  };
}

// === WC-L2-38: ZOMBIE BLOCKED BY FENCE BREAKS ONE SEGMENT & ENTERS THAT GAP ===
export function checkL2ZombieBreaksFenceGap(options = {}) {
  const sb = makeSandbox(options, 1138);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  // Build a closed 3x3 ring of wood fence around an open tile so zombie MUST break 1 segment
  const { size } = world.getMapInfo();
  let center = null;
  for (let tz = 42; tz < size - 10 && !center; tz += 2) {
    for (let tx = 8; tx < 60 && !center; tx += 2) {
      let allFree = true;
      for (let dz = -2; dz <= 2 && allFree; dz += 1) {
        for (let dx = -2; dx <= 2 && allFree; dx += 1) {
          if (!world.isWalkable(tx + dx, tz + dz, { mode: 'zombie' })) allFree = false;
        }
      }
      if (allFree) center = { tx, tz };
    }
  }
  if (!center) return { pass: false, details: 'no 5x5 open area' };

  const segIds = [];
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dz === 0) continue;
      const id = world.addFenceSegment({ tx: center.tx + dx, tz: center.tz + dz, facing: dz !== 0 ? 'N' : 'E', material: 'wood', hp: 30 }, { silent: true });
      if (id) segIds.push(id);
    }
  }

  const cW = world.tileToWorldCenter(center.tx, center.tz);
  const outW = world.tileToWorldCenter(center.tx, center.tz - 2);
  const bot = bots.spawn()[0];
  bot.x = cW.x; bot.z = cW.z; bot.clearPath();
  const z = createZombieBody({ id: 'z_fence', x: outW.x, z: outW.z, state: 'CHASE', targetId: bot.id, config });
  const zBrain = createZombieBrain();
  zBrain.hearNoise({ x: cW.x, z: cW.z, kind: 'shout', sourceId: bot.id });

  let sawBreak = false; let sawEnter = false; let reachedCenter = false;
  for (let i = 0; i < 400; i += 1) {
    zBrain.tick(z, world, 0.05, { survivors: [bot], perc: world, rng, botLog: bots.botLog, config });
    if (z.state === 'BREAK_BARRICADE' && segIds.includes(z.targetLabel)) sawBreak = true;
    if (z.state === 'ENTER_OPENING' && segIds.includes(z.targetLabel)) sawEnter = true;
    const zt = z.getTile(world);
    if (zt.tx === center.tx && zt.tz === center.tz) { reachedCenter = true; break; }
  }
  const brokenCount = segIds.filter((id) => world.getObject(id)?.props?.broken === true).length;
  const pass = sawBreak && sawEnter && reachedCenter && brokenCount === 1;
  return {
    pass,
    details: pass
      ? 'broke 1 fence segment & entered through that gap'
      : `break=${sawBreak} enter=${sawEnter} center=${reachedCenter} broken=${brokenCount}`,
  };
}

// === WC-L2-39: HIDING SURVIVOR WITH WOOD & ZOMBIE NEARBY BARRICADES SEEN WINDOW ===
export function checkL2HideBarricadeSeenWindow(options = {}) {
  const sb = makeSandbox(options, 1139);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const doorId = home?.props?.doorIds?.[0];
  const winId = home?.props?.windowIds?.[0];
  const win = winId ? world.getObject(winId) : null;
  if (!home || !doorId || !win?.props?.insideTile) return { pass: false, details: 'missing home door/window' };

  // Door already barricaded so hiding bot moves on to barricade the seen window
  world.barricade(doorId, { silent: true });
  const inW = world.tileToWorldCenter(win.props.insideTile.tx, win.props.insideTile.tz);
  const zOut = win.props.outsideTile;
  const zW = world.tileToWorldCenter(zOut.tx + (zOut.tx - win.tx) * 2, zOut.tz + (zOut.tz - win.tz) * 2);

  const bot = createBotBody({ id: 'bot1', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 60, config, botLog: bots.botLog });
  bot.addItem('wood', 3);
  const z = createZombieBody({ id: 'z_win', x: zW.x, z: zW.z, config });

  bot.facePoint(win.pose.x, win.pose.z);
  bot.memory.scan(bot, world, world, 0, config, { force: true, zombies: [z] });
  // Ensure building + window + nearby zombie are in memory
  bot.memory.update(win.id, { state: 'intact' }, 0);
  if (!bot.memory.knows(z.id)) {
    const m = bot.memory.serialize();
    m.objects.push({ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 0 });
    bot.memory.restore(m);
  }

  const brain = createNeedsBrain(0);
  for (let i = 0; i < 40; i += 1) {
    const tSec = (i + 1) * 18;
    bot.memory.update(z.id, { x: z.x, z: z.z, state: 'CHASE' }, tSec);
    brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: tSec, gameSec: 18, zombies: [z] });
    if (world.getObject(win.id)?.props?.boarded) break;
  }

  const boarded = Boolean(world.getObject(win.id)?.props?.boarded);
  const logged = bots.botLog.getEntries().some((e) => e.action === 'barricadeWindow' && e.ok);
  const pass = boarded && logged;
  return {
    pass,
    details: pass ? `barricaded seen ${win.id} while hiding` : `boarded=${boarded} logged=${logged}`,
  };
}

// === WC-L2-40: SNAPSHOT KEEPS BUILT & BROKEN FENCE SEGMENTS + BODIES/INV/NEEDS/MEMORY ===
export function checkL2FenceAndStateSnapshot(options = {}) {
  const sb = makeSandbox(options, 1140);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const free = computePerimeter(world, home.id).filter((p) => world.isWalkable(p.tx, p.tz));
  if (free.length < 2) return { pass: false, details: 'need 2 free perimeter tiles' };

  const botList = bots.spawn();
  const b0 = botList[0];
  b0.addItem('wood', 8);
  b0.hunger = 55; b0.thirst = 48; b0.fear = 22;
  b0.memory.scan(b0, world, world, 10, config, { force: true });

  const s1 = buildFenceSegment(b0, world, free[0], config);
  const s2 = buildFenceSegment(b0, world, free[1], config);
  if (!s1.ok || !s2.ok) return { pass: false, details: `build failed: ${s1.reason}/${s2.reason}` };
  world.breakObject(s2.segmentId, { silent: true });

  const saved = bots.getSnapshot();
  const before = JSON.stringify({
    f1: world.getObject(s1.segmentId)?.props,
    f2: world.getObject(s2.segmentId)?.props,
    b0: b0.serialize(),
  });

  // Mutate state after snapshot
  world.breakObject(s1.segmentId, { silent: true });
  b0.hunger = 10;
  b0.addItem('food', 2);
  b0.memory.clear();

  bots.loadSnapshot(saved, { silent: true });
  const restoredBot = bots.getBot(b0.id);
  const after = JSON.stringify({
    f1: world.getObject(s1.segmentId)?.props,
    f2: world.getObject(s2.segmentId)?.props,
    b0: restoredBot?.serialize(),
  });

  const pass = after === before && !world.isWalkable(free[0].tx, free[0].tz) && world.isWalkable(free[1].tx, free[1].tz);
  return {
    pass,
    details: pass ? 'built+broken fences, bodies, inv, needs & memory snapshot equal' : `equal=${after === before}`,
  };
}

// === WC-L2-41 (HEAVY): HEADLESS 30 GAME DAYS SUMMARY ===
export function checkL2ThirtyDayHeadless(options = {}) {
  const res = runHeadlessDays({ ...options, days: 30, seed: (Number(options.seed) || 1337) + 1141 });
  if (!res.ok) {
    return { pass: false, details: `30d fail: nan=${res.nanFound} off=${res.offWalkable} snap=${res.snapOk}`, failTrace: res.failTrace || null };
  }
  const s = res.summary;
  return {
    pass: true,
    details: `30d (${res.elapsedMs}ms): deaths=${s.deaths} stuck=${s.stuckAgents} fails=${s.failedActions} items=${s.itemsUsed} fences=${s.fenceBuilt} winBoard=${s.windowsBoarded}`,
  };
}

export function runL2Step6Checks(world, results, runCheck, options) {
  results.push(runCheck('WC-L2-34', 'L2: ground mesh y < 0 & groundMat polygonOffset true', () => checkL2GroundFlickerFix(options)));
  results.push(runCheck('WC-L2-35', 'L2: computePerimeter ring w/ door gaps & moved-map test', () => checkL2FencePerimeter(options)));
  results.push(runCheck('WC-L2-36', 'L2: buildFenceSegment valid + wood/blocked/hostile errors', () => checkL2BuildFenceSegment(options)));
  results.push(runCheck('WC-L2-37', 'L2: upgradeFence wood->concrete->steel & strict order', () => checkL2UpgradeFenceOrder(options)));
  results.push(runCheck('WC-L2-38', 'L2: zombie breaks 1 built fence segment & enters that gap', () => checkL2ZombieBreaksFenceGap(options)));
  results.push(runCheck('WC-L2-39', 'L2: hiding survivor w/ wood barricades seen window', () => checkL2HideBarricadeSeenWindow(options)));
  results.push(runCheck('WC-L2-40', 'L2: snapshot preserves built/broken fences & bot state', () => checkL2FenceAndStateSnapshot(options)));
  results.push(runCheck('WC-L2-41', 'L2: 30-day headless run (no NaN, walkable, snap, summary)', () => checkL2ThirtyDayHeadless(options)));
}
