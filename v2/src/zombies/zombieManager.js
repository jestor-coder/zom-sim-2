// === ZOMBIE_MANAGER ===
// Pure orchestrator for zombies: spawns initial warm-up zombies, spawns nightly town-edge
// waves via waves.js, ticks in the game loop, tracks per-zombie spawn/kill metadata and
// first threat, routes LOS-checked noise, and persists wave state in snapshots.
// Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { TAGS } from '../world/worldIndex.js';
import { ZOMBIE_MODEL_KEYS } from '../assets/manifest.js';
import { createCachedPerception } from '../bots/perceptionCache.js';
import { registerZombieLookup } from '../bots/combat.js';
import { formatClockStamp } from '../bots/botLog.js';
import { createZombieBody, ZOMBIE_STATES } from './zombieBody.js';
import { createZombieBrain } from './zombieBrain.js';
import { resolveWavesConfig, planWave } from './waves.js';

function isInsideAnyBuilding(buildings, tx, tz) {
  for (let i = 0; i < buildings.length; i += 1) {
    const fp = buildings[i].footprint;
    if (tx >= fp.tx && tx < fp.tx + fp.w && tz >= fp.tz && tz < fp.tz + fp.d) return true;
  }
  return false;
}

function collectOutdoorSpawnTiles(world, survivors, minDistM, edgeMarginTiles = null) {
  const { size } = world.getMapInfo();
  const buildings = world.objectsWith(TAGS.BUILDING);
  const candidates = [];
  const minDistSq = minDistM * minDistM;
  const useEdge = Number.isFinite(edgeMarginTiles) && edgeMarginTiles > 0;

  for (let tz = 2; tz < size - 2; tz += 1) {
    for (let tx = 2; tx < size - 2; tx += 1) {
      if (useEdge) {
        const nearEdge = tx < edgeMarginTiles || tx >= size - edgeMarginTiles ||
          tz < edgeMarginTiles || tz >= size - edgeMarginTiles;
        if (!nearEdge) continue;
      }
      if (!world.isWalkable(tx, tz, { mode: 'zombie' })) continue;
      if (isInsideAnyBuilding(buildings, tx, tz)) continue;
      const wPos = world.tileToWorldCenter(tx, tz);
      let farEnough = true;
      for (const s of survivors) {
        if (!s || s.dead) continue;
        const dx = wPos.x - s.x; const dz = wPos.z - s.z;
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
  const waveCfg = resolveWavesConfig(config);

  const isEnabled = Boolean(enabled) && defaultCount > 0;
  const cachedPerc = events ? createCachedPerception(world, config) : null;
  let zRng = rng ? rng.fork('zombies') : createRng((world.getSeed() ^ 0x5a0b) >>> 0);
  let zombies = [];
  let spawned = false;
  let nextZombieNum = 1;
  let lastWaveNight = 0;
  let waveCount = 0;
  let firstThreat = null;

  function handleNoise(event) {
    if (!spawned || !zombies.length || !event || typeof world.whoHears !== 'function') return [];
    const alive = zombies.filter((e) => !e.body.dead && e.body.hp > 0);
    if (!alive.length) return [];
    const listeners = alive.map((e) => ({ id: e.body.id, x: e.body.x, z: e.body.z }));
    const heard = world.whoHears({ x: event.x, z: event.z, kind: event.kind, radius: event.radius, listeners, checkLos: true });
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

  function recordFirstThreat(botId, zombieId, timeInfo = null, distM = null) {
    if (firstThreat || !botId || !zombieId) return false;
    const t = timeInfo || clock?.getTime?.() || world.getTime?.();
    firstThreat = {
      time: formatClockStamp(t),
      botId: String(botId),
      zombieId: String(zombieId),
      distM: Number.isFinite(distM) ? Math.round(distM * 10) / 10 : null,
    };
    return true;
  }

  function spawnBatch(count, survivors, { wave = 0, preferEdge = false } = {}) {
    const refSurvivors = Array.isArray(survivors) && survivors.length
      ? survivors
      : world.objectsWith(TAGS.SPAWN_MARKER).map((o) => ({ x: o.pose.x, z: o.pose.z }));

    let pool = preferEdge ? collectOutdoorSpawnTiles(world, refSurvivors, minSpawnDistM, waveCfg.edgeMarginTiles) : [];
    if (!pool.length) pool = collectOutdoorSpawnTiles(world, refSurvivors, minSpawnDistM, null);
    if (!pool.length) return [];

    const nowSec = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0;
    const stamp = formatClockStamp(clock?.getTime?.() || world.getTime?.());
    const used = new Set(zombies.filter((e) => !e.body.dead).map((e) => { const t = e.body.getTile(world); return `${t.tx},${t.tz}`; }));
    const created = [];

    for (let i = 0; i < count && pool.length > 0; i += 1) {
      let chosen = null;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const cand = zRng.pick(pool);
        const key = `${cand.tx},${cand.tz}`;
        if (!used.has(key)) { used.add(key); chosen = cand; break; }
      }
      if (!chosen) break;
      const num = nextZombieNum++;
      const modelKey = ZOMBIE_MODEL_KEYS[(num - 1) % ZOMBIE_MODEL_KEYS.length];
      const body = createZombieBody({
        id: `zombie${num}`, modelKey, x: chosen.x, z: chosen.z,
        facing: zRng.next() * Math.PI * 2, config,
        wave, spawnedAtSec: nowSec, spawnedStamp: stamp,
      });
      const entry = { body, brain: createZombieBrain() };
      zombies.push(entry);
      created.push(body);
    }
    return created;
  }

  function spawn(survivors = []) {
    if (!isEnabled) { zombies = []; spawned = false; return []; }
    if (spawned) return getZombies();
    zRng = rng ? rng.fork('zombies') : createRng((world.getSeed() ^ 0x5a0b) >>> 0);
    if (cachedPerc) cachedPerc.refresh();
    zombies = [];
    nextZombieNum = 1;
    lastWaveNight = 0;
    waveCount = 0;
    firstThreat = null;
    spawnBatch(defaultCount, survivors, { wave: 0, preferEdge: false });
    spawned = true;
    if (log) log.info('ZOMBIES', `Spawned ${zombies.length} zombies (minDist=${minSpawnDistM}m)`);
    return getZombies();
  }

  // === SPAWN_WAVE (accepts wave descriptor { kind: 'night'|'horde'|'siege', size, headsToBase, night }) ===
  function spawnWave(descriptor, survivors = []) {
    if (!isEnabled || !spawned || !descriptor || !(descriptor.size > 0)) return [];
    const aliveBefore = zombies.filter((e) => !e.body.dead && e.body.hp > 0).length;
    const room = Math.max(0, waveCfg.maxAlive - aliveBefore);
    const toSpawn = Math.min(Math.floor(descriptor.size), room);
    if (toSpawn <= 0) return [];
    const nextWaveNum = waveCount + 1;
    const created = spawnBatch(toSpawn, survivors, { wave: nextWaveNum, preferEdge: true });
    const nightNum = Number(descriptor.night ?? clock?.getTime?.()?.day ?? world.getTime?.()?.day ?? 1);
    if (!created.length) {
      if (botLog) botLog.record(clock?.getTime?.() || world.getTime?.(), 'wave', 'wave', `night ${nightNum}: skipped (no valid edge tile, alive before ${aliveBefore})`, { ok: false, reason: 'no_spawn_tile' });
      return [];
    }
    waveCount = nextWaveNum;
    lastWaveNight = Math.max(lastWaveNight, nightNum);
    if (botLog) botLog.record(clock?.getTime?.() || world.getTime?.(), 'wave', 'wave', `night ${nightNum}: spawned ${created.length} (alive before ${aliveBefore})`, { ok: true, reason: descriptor.kind || 'night' });
    if (events && typeof events.emit === 'function') {
      events.emit('wave:spawned', { kind: descriptor.kind || 'night', night: nightNum, count: created.length, aliveBefore, waveNumber: waveCount });
    }
    if (log) log.info('WAVES', `[wave] night ${nightNum}: spawned ${created.length} (alive before ${aliveBefore})`);
    return created;
  }

  function checkNightWave(survivors) {
    if (!waveCfg.enabled || !spawned || !isEnabled) return;
    const t = clock?.getTime?.() || world.getTime?.();
    if (!t) return;
    const day = Number(t.day ?? 1);
    if (day <= lastWaveNight) return;
    const hour = Number.isFinite(t.hourFloat) ? t.hourFloat : Number(t.hour ?? 0);
    if (hour < waveCfg.spawnHour) return;
    const alive = zombies.filter((e) => !e.body.dead && e.body.hp > 0).length;
    const desc = planWave(day, hour, alive, waveCfg);
    lastWaveNight = day; // mark night checked so we never double-spawn in one night
    if (desc) spawnWave(desc, survivors);
  }

  function despawn() { zombies = []; spawned = false; }

  function update(rawDt, survivors = []) {
    if (!spawned) return;
    const speed = clock ? clock.getSpeed() : 1;
    if (speed === 0) return;
    const clampedDt = Math.min(Math.max(Number(rawDt) || 0, 0), maxDt);
    if (clampedDt <= 0) return;

    checkNightWave(survivors);
    if (!zombies.length) return;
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
    let lastDeadAtSec = -1;
    let lastDeadStamp = null;
    const details = [];
    for (const { body } of zombies) {
      if (!body.dead && body.hp > 0) alive += 1;
      else if (body.killedStamp && (body.killedAtSec ?? 0) >= lastDeadAtSec) {
        lastDeadAtSec = body.killedAtSec ?? 0;
        lastDeadStamp = body.killedStamp;
      }
      for (const st of ZOMBIE_STATES) stateTimeSec[st] += Number(body.stateTimeSec?.[st] || 0);
      details.push({
        id: body.id, wave: body.wave ?? 0, spawnedStamp: body.spawnedStamp || 'D1 08:00',
        dead: Boolean(body.dead), state: body.state, killedStamp: body.killedStamp || null, killedBy: body.killedBy || null,
      });
    }
    const lastZombieDead = (zombies.length > 0 && alive === 0 && lastDeadStamp) ? `all dead ${lastDeadStamp}` : 'none yet';
    return {
      total: zombies.length, alive, wavesSpawned: waveCount,
      firstThreat: firstThreat ? { ...firstThreat } : null,
      lastZombieDead, details, stateTimeSec,
    };
  }

  function getSnapshot() {
    return {
      enabled: isEnabled, spawned, nextZombieNum, lastWaveNight, waveCount,
      firstThreat: firstThreat ? { ...firstThreat } : null,
      zombies: zombies.map((e) => ({ body: e.body.serialize(), brain: e.brain.serialize() })),
    };
  }

  function loadSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return false;
    spawned = Boolean(snap.spawned);
    nextZombieNum = Math.max(1, Math.floor(Number(snap.nextZombieNum ?? ((snap.zombies?.length || 0) + 1))));
    lastWaveNight = Math.max(0, Math.floor(Number(snap.lastWaveNight ?? 0)));
    waveCount = Math.max(0, Math.floor(Number(snap.waveCount ?? 0)));
    firstThreat = snap.firstThreat ? { ...snap.firstThreat } : null;
    zombies = [];
    if (spawned && Array.isArray(snap.zombies)) {
      for (const rec of snap.zombies) {
        const body = createZombieBody({ id: rec.body.id, modelKey: rec.body.modelKey, x: rec.body.x, z: rec.body.z, facing: rec.body.facing, config });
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
    spawn, spawnWave, despawn, isEnabled: () => isEnabled, isSpawned: () => spawned,
    update, handleNoise, recordFirstThreat, getZombies, getZombie, getStats,
    getSnapshot, loadSnapshot, serialize: getSnapshot, restore: loadSnapshot, dispose,
  };
}
