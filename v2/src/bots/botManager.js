// === BOT_MANAGER ===
// Pure orchestrator for the 4 survivor bots: spawns at home_base on walkable cells,
// drives needs + perception memory + brain (needsBrain by default; ?brain=test selects testScript),
// pauses cleanly at 0x, routes noise events via whoHears, supports tap-to-send & snapshots.
// Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from './botBody.js';
import { createTestScript, inferActionForIp } from './testScript.js';
import { createNeedsBrain } from './needsBrain.js';
import { createBotLog } from './botLog.js';
import { tickNeeds } from './needs.js';

const DEFAULT_COLORS = ['#ff7a8a', '#68e8b8', '#ffd966', '#7aa7ff'];
const SECONDS_PER_GAME_DAY = 24 * 60 * 60;

function segmentHitsAabb2D(ax, az, dx, dz, minX, minZ, maxX, maxZ, tMin, tMax) {
  let lo = tMin;
  let hi = tMax;
  if (Math.abs(dx) < 1e-9) {
    if (ax < minX || ax > maxX) return false;
  } else {
    let t1 = (minX - ax) / dx;
    let t2 = (maxX - ax) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
    if (lo > hi) return false;
  }
  if (Math.abs(dz) < 1e-9) {
    if (az < minZ || az > maxZ) return false;
  } else {
    let t1 = (minZ - az) / dz;
    let t2 = (maxZ - az) / dz;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
    if (lo > hi) return false;
  }
  return hi >= lo;
}

// Fast zero-allocation perception cache (exact same geometry/math as los.js + perception.js)
function createCachedPerception(world, config) {
  const { size, tileSizeM } = world.getMapInfo();
  const terrain = world.getTerrainGrid();
  const survCfg = config?.perception?.survivor || { dayM: 40, coneDeg: 120, nightM: 15, flashlightM: 25, closeM: 3 };
  const halfConeCos = Math.cos(((Number(survCfg.coneDeg ?? 120) * 0.5) * Math.PI) / 180) - 1e-6;
  const closeM = Number(survCfg.closeM ?? 3);

  let sightVolumes = [];
  let cachedObjects = [];
  let version = 0;

  function refresh() {
    version += 1;
    sightVolumes = world.getRuleVolumes().filter((v) => v.blocksSight && v.kind !== 'roof');
    cachedObjects = world.getObjects();
  }

  function hasLineOfSight(a, b) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return true;
    const minSegX = Math.min(a.x, b.x);
    const maxSegX = Math.max(a.x, b.x);
    const minSegZ = Math.min(a.z, b.z);
    const maxSegZ = Math.max(a.z, b.z);
    const epsT = Math.min(0.05, 0.05 / dist);

    for (let i = 0; i < sightVolumes.length; i += 1) {
      const v = sightVolumes[i];
      if (v.maxX < minSegX || v.minX > maxSegX || v.maxZ < minSegZ || v.minZ > maxSegZ) continue;
      if (segmentHitsAabb2D(a.x, a.z, dx, dz, v.minX, v.minZ, v.maxX, v.maxZ, epsT, 1 - epsT)) return false;
    }

    const stepM = tileSizeM * 0.45;
    const steps = Math.max(1, Math.ceil(dist / stepM));
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const tx = Math.floor((a.x + dx * t) / tileSizeM);
      const tz = Math.floor((a.z + dz * t) / tileSizeM);
      if (tx < 0 || tz < 0 || tx >= size || tz >= size) return false;
      if (terrain[tz][tx] === 'jungle') return false;
    }
    return true;
  }

  function inViewCone(origin, facingVec, target, opts = {}) {
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    const dist = Math.hypot(dx, dz);
    const maxRange = opts.night
      ? (opts.flashlight ? Number(survCfg.flashlightM ?? 25) : Number(survCfg.nightM ?? 15))
      : Number(survCfg.dayM ?? 40);
    if (dist > maxRange) return false;
    if (dist > closeM && dist >= 1e-6) {
      if ((dx * facingVec.x + dz * facingVec.z) / dist < halfConeCos) return false;
    }
    return hasLineOfSight(origin, target);
  }

  refresh();
  return {
    refresh,
    inViewCone,
    getObjects: () => cachedObjects,
    getVersion: () => version,
  };
}

function findHomeSpawnTiles(world, count) {
  const tiles = [];
  const seen = new Set();
  const tryPush = (tx, tz) => {
    const k = `${tx},${tz}`;
    if (seen.has(k) || !world.isWalkable(tx, tz)) return;
    seen.add(k);
    tiles.push({ tx, tz });
  };

  for (const sp of world.objectsWith(TAGS.SPAWN_MARKER)) {
    tryPush(sp.tx, sp.tz);
    if (tiles.length >= count) return tiles;
  }

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (home) {
    const ent = world.getEntranceTile(home);
    if (ent) tryPush(ent.tx, ent.tz);
    const { tx, tz, w, d } = home.footprint;
    for (let ring = 1; ring <= 4 && tiles.length < count; ring += 1) {
      for (let z = tz - ring; z <= tz + d - 1 + ring && tiles.length < count; z += 1) {
        for (let x = tx - ring; x <= tx + w - 1 + ring && tiles.length < count; x += 1) {
          tryPush(x, z);
        }
      }
    }
  }

  const { size } = world.getMapInfo();
  for (let z = 0; z < size && tiles.length < count; z += 1) {
    for (let x = 0; x < size && tiles.length < count; x += 1) tryPush(x, z);
  }
  return tiles;
}

function normalizeBrainType(raw) {
  return String(raw || '').toLowerCase() === 'test' ? 'test' : 'needs';
}

export function createBotManager(world, { config = null, clock = null, rng = null, events = null, log = null, brain = null } = {}) {
  const botCfg = config?.bots || {};
  const botCount = Math.max(1, Math.floor(Number(botCfg.count ?? 4)));
  const colors = Array.isArray(botCfg.colors) && botCfg.colors.length ? botCfg.colors : DEFAULT_COLORS;
  const names = Array.isArray(botCfg.names) ? botCfg.names : [];
  const startingItems = Array.isArray(botCfg.startingItems)
    ? botCfg.startingItems
    : [{ item: 'empty_bottle', qty: 1 }, { item: 'food', qty: 1 }, { item: 'wood', qty: 1 }];

  const dayRealSeconds = Number(config?.time?.dayRealSeconds) || 240;
  const maxDt = Number(config?.time?.maxDt ?? 0.05);
  const gameSecondsPerRealSecond = SECONDS_PER_GAME_DAY / dayRealSeconds;

  let activeBrainType = normalizeBrainType(brain || config?.brain?.default || 'needs');
  const botLog = createBotLog();
  const cachedPerc = events ? createCachedPerception(world, config) : null;
  let botRng = rng ? rng.fork('test_bots') : createRng(world.getSeed() ^ 0x4b07);
  let bots = []; // [{ body, brain, brainType }]
  let spawned = false;
  let elapsedGameSec = clock ? Number(clock.getState().totalGameSeconds || 0) : 0;

  function makeBrain(type, index) {
    return type === 'test' ? createTestScript(index * 3) : createNeedsBrain(index);
  }

  function handleNoise(event) {
    if (!spawned || !bots.length || !event || typeof world.whoHears !== 'function') return [];
    const listeners = bots.map((e) => ({ id: e.body.id, x: e.body.x, z: e.body.z }));
    const heard = world.whoHears({
      x: event.x, z: event.z, kind: event.kind, radius: event.radius, listeners,
    });
    for (const listener of heard) {
      const target = bots.find((e) => e.body.id === listener.id);
      if (target && target.body.memory) target.body.memory.hear(event, elapsedGameSec, config);
    }
    return heard;
  }

  let unsubNoise = null;
  let unsubWorld = null;
  if (events && typeof events.on === 'function') {
    unsubNoise = events.on('noise', handleNoise);
    unsubWorld = events.on('world:changed', () => { if (cachedPerc) cachedPerc.refresh(); });
  }

  function spawn() {
    if (spawned) return getBots();
    botRng = rng ? rng.fork('test_bots') : createRng(world.getSeed() ^ 0x4b07);
    elapsedGameSec = clock ? Number(clock.getState().totalGameSeconds || 0) : 0;
    if (cachedPerc) cachedPerc.refresh();
    const spawnTiles = findHomeSpawnTiles(world, botCount);
    bots = [];

    for (let i = 0; i < botCount; i += 1) {
      const tile = spawnTiles[i] || spawnTiles[0];
      const pos = world.tileToWorldCenter(tile.tx, tile.tz);
      const body = createBotBody({
        id: `bot${i + 1}`,
        name: names[i] || `Bot ${i + 1}`,
        color: colors[i % colors.length],
        x: pos.x, z: pos.z, facing: 0,
        config, startingItems, botLog,
      });
      bots.push({ body, brain: makeBrain(activeBrainType, i), brainType: activeBrainType });
    }

    spawned = true;
    if (log) log.info('BOTS', `Spawned ${bots.length} bots (brain=${activeBrainType})`);
    return getBots();
  }

  function despawn() {
    bots = [];
    spawned = false;
    if (log) log.info('BOTS', 'Despawned bots');
  }

  function toggle() {
    if (spawned) { despawn(); return false; }
    spawn();
    return true;
  }

  // === UPDATE (driven by game clock speed; pauses when clock speed === 0) ===
  function update(rawDt) {
    if (!spawned || !bots.length) return;
    const speed = clock ? clock.getSpeed() : 1;
    if (speed === 0) return;

    const clampedDt = Math.min(Math.max(Number(rawDt) || 0, 0), maxDt);
    if (clampedDt <= 0) return;

    const subGameSec = clampedDt * gameSecondsPerRealSecond;

    for (let s = 0; s < speed; s += 1) {
      elapsedGameSec += subGameSec;
      const stamp = world.getTime();
      const scanOpts = cachedPerc
        ? { cachedObjects: cachedPerc.getObjects(), worldVersion: cachedPerc.getVersion() }
        : {};
      const perc = cachedPerc || world;

      for (const entry of bots) {
        tickNeeds(entry.body, subGameSec, config, botLog, stamp);
        if (entry.body.memory) {
          entry.body.memory.scan(entry.body, world, perc, elapsedGameSec, config, scanOpts);
        }
        if (entry.body.vault) {
          entry.body.stepMovement(world, clampedDt, { botLog });
          continue;
        }
        entry.brain.tick(entry.body, world, clampedDt, {
          rng: botRng, botLog, config, gameTimeSec: elapsedGameSec, gameSec: subGameSec,
        });
      }
    }
  }

  // === TAP-TO-SEND NEAREST REACHABLE BOT TO IP ===
  function sendNearestBotToIp(ipInfo) {
    if (!spawned || !bots.length || !ipInfo) return { ok: false, reason: 'no_bots_spawned' };
    const ip = { tx: Math.floor(ipInfo.tx), tz: Math.floor(ipInfo.tz) };
    const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
    const homeStart = home ? world.getEntranceTile(home) : null;
    if (!world.isWalkable(ip.tx, ip.tz) || (homeStart && !world.findPath(homeStart, ip))) {
      botLog.record(world.getTime(), 'tap', 'moveTo', `${ip.tx},${ip.tz}`, { ok: false, reason: 'skipped_unreachable_from_home' });
      if (log) log.warn('BOTS', `Skipped unreachable IP (${ip.tx},${ip.tz}) from home base`);
      return { ok: false, reason: 'unreachable_from_home' };
    }

    const ipWorld = world.tileToWorldCenter(ip.tx, ip.tz);
    const ranked = [...bots].sort(
      (a, b) => Math.hypot(a.body.x - ipWorld.x, a.body.z - ipWorld.z) - Math.hypot(b.body.x - ipWorld.x, b.body.z - ipWorld.z)
    );
    const best = ranked.find((entry) => {
      const p = world.findPath(entry.body.getTile(world), ip);
      return Boolean(p && p.length > 0);
    });
    if (!best) {
      botLog.record(world.getTime(), 'tap', 'moveTo', `${ip.tx},${ip.tz}`, { ok: false, reason: 'skipped_no_bot_path' });
      return { ok: false, reason: 'unreachable' };
    }

    const obj = ipInfo.objectId ? world.getObject(ipInfo.objectId) : null;
    const action = ipInfo.actionName || inferActionForIp(world, obj, ipInfo.use);
    best.brain.queueOverride({ action, targetId: obj ? obj.id : null, ip });
    if (log) log.info('BOTS', `Sent ${best.body.id} -> ${action} @(${ip.tx},${ip.tz})`);
    return { ok: true, botId: best.body.id, action, ip };
  }

  function getBots() {
    return bots.map((e) => e.body);
  }

  function getBot(id) {
    const found = bots.find((e) => e.body.id === id);
    return found ? found.body : null;
  }

  function getBotGoal(id) {
    const found = bots.find((e) => e.body.id === id);
    if (!found) return null;
    if (typeof found.brain.getGoal === 'function') return found.brain.getGoal();
    return found.brainType === 'test' ? { name: 'testScript', score: 0, targetId: null } : null;
  }

  function getSnapshot() {
    return {
      version: config?.version || 'v2.L2.5',
      spawned,
      brainType: activeBrainType,
      elapsedGameSec,
      world: world.getSnapshot(),
      bots: bots.map((e) => ({
        brainType: e.brainType,
        body: e.body.serialize(),
        brain: e.brain.serialize(),
      })),
    };
  }

  function loadSnapshot(snap, options = {}) {
    if (!snap || typeof snap !== 'object' || !snap.world) return false;
    const ok = world.loadSnapshot(snap.world, options);
    if (!ok) return false;
    if (cachedPerc) cachedPerc.refresh();

    spawned = Boolean(snap.spawned);
    activeBrainType = normalizeBrainType(snap.brainType || activeBrainType);
    elapsedGameSec = Number.isFinite(snap.elapsedGameSec)
      ? Number(snap.elapsedGameSec)
      : (clock ? Number(clock.getState().totalGameSeconds || 0) : 0);
    bots = [];
    if (spawned && Array.isArray(snap.bots)) {
      snap.bots.forEach((rec, idx) => {
        const bType = normalizeBrainType(rec.brainType || activeBrainType);
        const body = createBotBody({
          id: rec.body.id, name: rec.body.name, color: rec.body.color,
          x: rec.body.x, z: rec.body.z, facing: rec.body.facing,
          config, botLog,
        });
        body.restore(rec.body);
        const botBrain = makeBrain(bType, idx);
        botBrain.restore(rec.brain);
        bots.push({ body, brain: botBrain, brainType: bType });
      });
    }
    return true;
  }

  function dispose() {
    if (unsubNoise) unsubNoise();
    if (unsubWorld) unsubWorld();
    despawn();
  }

  return {
    spawn, despawn, toggle,
    isSpawned: () => spawned,
    getBrainType: () => activeBrainType,
    getBotGoal,
    update, handleNoise, sendNearestBotToIp,
    getBots, getBot, botLog, getSnapshot, loadSnapshot, dispose,
  };
}
