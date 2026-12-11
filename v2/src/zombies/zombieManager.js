// === ZOMBIE_MANAGER ===
// Pure orchestrator for zombies: spawns settings.zombies.count zombies on walkable outdoor
// tiles >= minSpawnDistM from every survivor using seeded RNG, ticks in the same game loop,
// routes LOS-checked noise events, supports ?zombies=0, snapshots, and Download Log stats.
// Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { TAGS } from '../world/worldIndex.js';
import { ZOMBIE_MODEL_KEYS } from '../assets/manifest.js';
import { createCachedPerception } from '../bots/perceptionCache.js';
import { registerZombieLookup } from '../bots/combat.js';
import { createZombieBody, ZOMBIE_STATES } from './zombieBody.js';
import { createZombieBrain } from './zombieBrain.js';

function isInsideAnyBuilding(buildings, tx, tz) {
  for (let i = 0; i < buildings.length; i += 1) {
    const fp = buildings[i].footprint;
    if (tx >= fp.tx && tx < fp.tx + fp.w && tz >= fp.tz && tz < fp.tz + fp.d) return true;
  }
  return false;
}

function collectOutdoorSpawnTiles(world, survivors, minDistM) {
  const { size } = world.getMapInfo();
  const buildings = world.objectsWith(TAGS.BUILDING);
  const candidates = [];
  const minDistSq = minDistM * minDistM;

  for (let tz = 2; tz < size - 2; tz += 1) {
    for (let tx = 2; tx < size - 2; tx += 1) {
      if (!world.isWalkable(tx, tz, { mode: 'zombie' })) continue;
      if (isInsideAnyBuilding(buildings, tx, tz)) continue;
      const wPos = world.tileToWorldCenter(tx, tz);
      let farEnough = true;
      for (const s of survivors) {
        const dx = wPos.x - s.x;
        const dz = wPos.z - s.z;
        if (dx * dx + dz * dz < minDistSq) { farEnough = false; break; }
      }
      if (farEnough) candidates.push({ tx, tz, x: wPos.x, z: wPos.z });
    }
  }
  return candidates;
}

export function createZombieManager(
  world,
  { config = null, clock = null, rng = null, events = null, botLog = null, log = null, enabled = true } = {}
) {
  const zCfg = config?.zombies || {};
  const defaultCount = Math.max(0, Math.floor(Number(zCfg.count ?? 6)));
  const minSpawnDistM = Math.max(0, Number(zCfg.minSpawnDistM ?? 40));
  const maxDt = Number(config?.time?.maxDt ?? 0.05);

  const isEnabled = Boolean(enabled) && defaultCount > 0;
  const cachedPerc = events ? createCachedPerception(world, config) : null;
  let zRng = rng ? rng.fork('zombies') : createRng((world.getSeed() ^ 0x5a0b) >>> 0);
  let zombies = [];
  let spawned = false;

  function handleNoise(event) {
    if (!spawned || !zombies.length || !event || typeof world.whoHears !== 'function') return [];
    const alive = zombies.filter((e) => !e.body.dead && e.body.hp > 0);
    if (!alive.length) return [];
    const listeners = alive.map((e) => ({ id: e.body.id, x: e.body.x, z: e.body.z }));
    const heard = world.whoHears({
      x: event.x, z: event.z, kind: event.kind, radius: event.radius, listeners, checkLos: true,
    });
    for (const h of heard) {
      const rec = alive.find((e) => e.body.id === h.id);
      if (rec) rec.brain.hearNoise(event);
    }
    return heard;
  }

  let unsubNoise = null;
  let unsubWorld = null;
  if (events && typeof events.on === 'function') {
    unsubNoise = events.on('noise', handleNoise);
    unsubWorld = events.on('world:changed', () => { if (cachedPerc) cachedPerc.refresh(); });
  }

  function spawn(survivors = []) {
    if (!isEnabled) { zombies = []; spawned = false; return []; }
    if (spawned) return getZombies();
    zRng = rng ? rng.fork('zombies') : createRng((world.getSeed() ^ 0x5a0b) >>> 0);
    if (cachedPerc) cachedPerc.refresh();

    const refSurvivors = Array.isArray(survivors) && survivors.length
      ? survivors
      : world.objectsWith(TAGS.SPAWN_MARKER).map((o) => ({ x: o.pose.x, z: o.pose.z }));

    const pool = collectOutdoorSpawnTiles(world, refSurvivors, minSpawnDistM);
    zombies = [];
    const used = new Set();

    for (let i = 0; i < defaultCount && pool.length > 0; i += 1) {
      let chosen = null;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const cand = zRng.pick(pool);
        const key = `${cand.tx},${cand.tz}`;
        if (!used.has(key)) { used.add(key); chosen = cand; break; }
      }
      if (!chosen) break;
      const modelKey = ZOMBIE_MODEL_KEYS[i % ZOMBIE_MODEL_KEYS.length];
      const body = createZombieBody({
        id: `zombie${i + 1}`, modelKey, x: chosen.x, z: chosen.z,
        facing: zRng.next() * Math.PI * 2, config,
      });
      zombies.push({ body, brain: createZombieBrain() });
    }

    spawned = true;
    if (log) log.info('ZOMBIES', `Spawned ${zombies.length} zombies (minDist=${minSpawnDistM}m)`);
    return getZombies();
  }

  function despawn() { zombies = []; spawned = false; }

  function update(rawDt, survivors = []) {
    if (!spawned || !zombies.length) return;
    const speed = clock ? clock.getSpeed() : 1;
    if (speed === 0) return;
    const clampedDt = Math.min(Math.max(Number(rawDt) || 0, 0), maxDt);
    if (clampedDt <= 0) return;

    const perc = cachedPerc || world;
    for (let s = 0; s < speed; s += 1) {
      for (const entry of zombies) {
        entry.brain.tick(entry.body, world, clampedDt, { survivors, perc, rng: zRng, botLog, config });
      }
    }
  }

  const getZombies = () => zombies.map((e) => e.body);
  registerZombieLookup(world, getZombies);
  const getZombie = (id) => (zombies.find((e) => e.body.id === id)?.body || null);

  function getStats() {
    const stateTimeSec = {};
    for (const st of ZOMBIE_STATES) stateTimeSec[st] = 0;
    let alive = 0;
    for (const { body } of zombies) {
      if (!body.dead && body.hp > 0) alive += 1;
      for (const st of ZOMBIE_STATES) stateTimeSec[st] += Number(body.stateTimeSec?.[st] || 0);
    }
    return { total: zombies.length, alive, stateTimeSec };
  }

  function getSnapshot() {
    return {
      enabled: isEnabled,
      spawned,
      zombies: zombies.map((e) => ({ body: e.body.serialize(), brain: e.brain.serialize() })),
    };
  }

  function loadSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return false;
    spawned = Boolean(snap.spawned);
    zombies = [];
    if (spawned && Array.isArray(snap.zombies)) {
      for (const rec of snap.zombies) {
        const body = createZombieBody({
          id: rec.body.id, modelKey: rec.body.modelKey,
          x: rec.body.x, z: rec.body.z, facing: rec.body.facing, config,
        });
        body.restore(rec.body);
        const brain = createZombieBrain();
        brain.restore(rec.brain);
        zombies.push({ body, brain });
      }
    }
    return true;
  }

  function dispose() {
    if (unsubNoise) unsubNoise();
    if (unsubWorld) unsubWorld();
    despawn();
  }

  return {
    spawn, despawn, isEnabled: () => isEnabled, isSpawned: () => spawned,
    update, handleNoise, getZombies, getZombie, getStats, getSnapshot, loadSnapshot, serialize: getSnapshot, restore: loadSnapshot, dispose,
  };
}
