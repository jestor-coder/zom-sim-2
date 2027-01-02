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
import { registerInfectionHooks, isTileADoor } from '../bots/infection.js';
import { scaled, onChange as onDifficultyChange } from '../core/difficulty.js';
import { createZombieBody, rescaleZombieForDifficulty, ZOMBIE_STATES } from './zombieBody.js';
import { createZombieBrain } from './zombieBrain.js';
import { resolveWavesConfig, planWave } from './waves.js';

function isInsideAnyBuilding(buildings, tx, tz) {
  for (let i = 0; i < buildings.length; i += 1) {
    const fp = buildings[i].footprint;
    if (tx >= fp.tx && tx < fp.tx + fp.w && tz >= fp.tz && tz < fp.tz + fp.d) return true;
  }
  return false;
}

function collectOutdoorSpawnTiles(world, survivors, minDistM, edgeMarginTiles = null, nearPoint = null) {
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
        if (!s || s.dead || s.escaped) continue;
        const dx = wPos.x - s.x; const dz = wPos.z - s.z;
        if (dx * dx + dz * dz < minDistSq) { farEnough = false; break; }
      }
      if (farEnough) candidates.push({ tx, tz, x: wPos.x, z: wPos.z });
    }
  }
  if (nearPoint && candidates.length > 16) {
    candidates.sort((a, b) => Math.hypot(a.x - nearPoint.x, a.z - nearPoint.z) - Math.hypot(b.x - nearPoint.x, b.z - nearPoint.z));
    return candidates.slice(0, Math.max(16, Math.ceil(candidates.length * 0.25)));
  }
  return candidates;
}
function findBaseTargetForWave(world) {
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home) return null;
  const door = home.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const ent = door?.props?.outsideTile || world.getEntranceTile(home) || { tx: home.tx, tz: home.tz };
  const c = world.tileToWorldCenter(ent.tx, ent.tz);
  return { tx: ent.tx, tz: ent.tz, x: c.x, z: c.z, buildingId: home.id };
}

export function createZombieManager(
  world,
  { config = null, clock = null, rng = null, events = null, botLog = null, log = null, enabled = true } = {}
) {
  const zCfg = config?.zombies || {};
  const defaultCount = Math.max(0, Math.floor(Number(zCfg.count ?? 6)));
  const minSpawnDistM = Math.max(0, Number(zCfg.minSpawnDistM ?? 40));
  const maxDt = Number(config?.time?.maxDt ?? 0.05);
  const dayRealSeconds = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerRealSec = 86400 / dayRealSeconds;
  const waveCfg = resolveWavesConfig(config);

  const countRoamingAlive = () => zombies.filter((e) => !e.body.dead && e.body.hp > 0 && !e.body.isGarrison).length;
  function countLocalPressureAlive(survivors = []) {
    const distM = waveCfg.localPressureDistM;
    const distSq = distM * distM;
    const anchors = [];
    const basePt = findBaseTargetForWave(world);
    if (basePt) anchors.push({ x: basePt.x, z: basePt.z });
    if (Array.isArray(survivors)) {
      for (const s of survivors) if (s && !s.dead && !s.escaped && s.hp > 0) anchors.push({ x: s.x, z: s.z });
    }
    if (!anchors.length) return countRoamingAlive();
    let n = 0;
    for (const e of zombies) {
      const b = e.body;
      if (b.dead || b.hp <= 0 || b.isGarrison) continue;
      for (let i = 0; i < anchors.length; i += 1) {
        const dx = b.x - anchors[i].x; const dz = b.z - anchors[i].z;
        if (dx * dx + dz * dz <= distSq) { n += 1; break; }
      }
    }
    return n;
  }

  const isEnabled = Boolean(enabled) && defaultCount > 0;
  const cachedPerc = events ? createCachedPerception(world, config) : null;
  let zRng = rng ? rng.fork('zombies') : createRng((world.getSeed() ^ 0x5a0b) >>> 0);
  let zombies = [];
  let spawned = false;
  let nextZombieNum = 1;
  let lastWaveNight = 0;
  let waveCount = 0;
  let hordesSpawned = 0;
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
  const unsubDifficulty = onDifficultyChange(() => {
    const nextMaxHp = Math.max(1, Number(scaled('zombies.hp', config) ?? zCfg.hp ?? 100));
    const nextChase = Math.max(0.5, Number(scaled('zombies.chaseSpeedMps', config) ?? zCfg.chaseSpeedMps ?? 2.2));
    for (const entry of zombies) rescaleZombieForDifficulty(entry.body, nextMaxHp, nextChase);
  });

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

  function spawnBatch(count, survivors, { wave = 0, preferEdge = false, headsToBase = false, baseTarget = null, hordeNight = null } = {}) {
    const refSurvivors = Array.isArray(survivors) && survivors.length
      ? survivors
      : world.objectsWith(TAGS.SPAWN_MARKER).map((o) => ({ x: o.pose.x, z: o.pose.z }));

    let pool = preferEdge ? collectOutdoorSpawnTiles(world, refSurvivors, minSpawnDistM, waveCfg.edgeMarginTiles, headsToBase ? baseTarget : null) : [];
    if (!pool.length) pool = collectOutdoorSpawnTiles(world, refSurvivors, minSpawnDistM, null, headsToBase ? baseTarget : null);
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
        headsToBase: Boolean(headsToBase), hordeNight: Number.isFinite(hordeNight) ? Math.floor(Number(hordeNight)) : null, baseTarget: headsToBase ? baseTarget : null,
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
    hordesSpawned = 0;
    firstThreat = null;
    const startCount = Math.max(1, Math.round(Number(scaled('zombies.count', config) ?? defaultCount)));
    spawnBatch(startCount, survivors, { wave: 0, preferEdge: false });
    // Garrisons: army base + police station (L3.20.31: police guard)
    const garrisons = [
      { count: Math.max(0, Math.floor(Number(zCfg.armyBaseCount ?? 5))), bounds: world.getPlaces?.()?.find((p) => p && p.id === 'army_base')?.bounds || { tx: 76, tz: 3, w: 17, d: 17 }, ownRng: true },
      { count: Math.max(0, Math.floor(Number(zCfg.policeStationCount ?? 4))), bounds: zCfg.policeStationBounds || { tx: 51, tz: 74, w: 16, d: 18 } },
    ];
    for (const { count: armyBaseCount, bounds: ab, ownRng } of garrisons) if (armyBaseCount > 0) {
      const gRng = ownRng ? (rng ? rng.fork('army_garrison') : createRng(((world.getSeed() ^ 0xa4a1) >>> 0) || 1)) : zRng; // L3.20.48: army garrison size doesn't shift the rest of the zombie dice
      const bldgs = world.objectsWith(TAGS.BUILDING);
      const armyPool = [];
      for (let tz = ab.tz + 1; tz < ab.tz + ab.d - 1; tz += 1) {
        for (let tx = ab.tx + 1; tx < ab.tx + ab.w - 1; tx += 1) {
          if (!world.isWalkable(tx, tz, { mode: 'zombie' }) || isInsideAnyBuilding(bldgs, tx, tz)) continue;
          const wPos = world.tileToWorldCenter(tx, tz);
          armyPool.push({ tx, tz, x: wPos.x, z: wPos.z });
        }
      }
      const nowSec = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0;
      const stamp = formatClockStamp(clock?.getTime?.() || world.getTime?.());
      const used = new Set(zombies.filter((e) => !e.body.dead).map((e) => { const t = e.body.getTile(world); return `${t.tx},${t.tz}`; }));
      for (let i = 0; i < armyBaseCount && armyPool.length > 0; i += 1) {
        let chosen = null;
        for (let a = 0; a < 30; a += 1) {
          const cand = gRng.pick(armyPool);
          const key = `${cand.tx},${cand.tz}`;
          if (!used.has(key)) { used.add(key); chosen = cand; break; }
        }
        if (!chosen) break;
        const num = nextZombieNum++;
        const modelKey = ZOMBIE_MODEL_KEYS[(num - 1) % ZOMBIE_MODEL_KEYS.length];
        const body = createZombieBody({ id: `zombie${num}`, modelKey, x: chosen.x, z: chosen.z, facing: gRng.next() * Math.PI * 2, config, wave: 0, spawnedAtSec: nowSec, spawnedStamp: stamp, isGarrison: true, garrisonBounds: { tx: ab.tx, tz: ab.tz, w: ab.w, d: ab.d } });
        zombies.push({ body, brain: createZombieBrain() });
      }
    }
    spawned = true;
    if (log) log.info('ZOMBIES', `Spawned ${zombies.length} zombies (minDist=${minSpawnDistM}m)`);
    return getZombies();
  }

  // === SPAWN_WAVE (accepts wave descriptor { kind: 'night'|'horde'|'siege', size, headsToBase, night, maxAlive }) ===
  function spawnWave(descriptor, survivors = []) {
    if (!isEnabled || !spawned || !descriptor || !(descriptor.size > 0)) return [];
    const kind = String(descriptor.kind || 'night');
    const aliveBefore = countRoamingAlive();
    const capPath = kind === 'horde' ? 'waves.hordes.maxAlive' : (kind === 'siege' ? 'waves.siege.maxAlive' : 'waves.maxAlive');
    const cap = Number.isFinite(descriptor.maxAlive) ? descriptor.maxAlive : Math.max(1, Math.round(Number(scaled(capPath, config) ?? waveCfg.maxAlive)));
    const room = Math.max(0, cap - aliveBefore);
    const toSpawn = Math.min(Math.floor(descriptor.size), room);
    if (toSpawn <= 0) return [];
    const nextWaveNum = waveCount + 1;
    const tNow = clock?.getTime?.() || world.getTime?.();
    const nightNum = Number(descriptor.night ?? tNow?.day ?? 1);
    const baseTarget = descriptor.headsToBase ? findBaseTargetForWave(world) : null;
    const created = spawnBatch(toSpawn, survivors, {
      wave: nextWaveNum, preferEdge: true, headsToBase: Boolean(descriptor.headsToBase), baseTarget,
      hordeNight: kind === 'horde' ? nightNum : null,
    });
    if (!created.length) {
      if (botLog) botLog.record(tNow, 'wave', 'wave', `night ${nightNum}: skipped (no valid edge tile, alive before ${aliveBefore})`, { ok: false, reason: 'no_spawn_tile' });
      return [];
    }
    waveCount = nextWaveNum;
    if (kind === 'horde') hordesSpawned += 1;
    lastWaveNight = Math.max(lastWaveNight, nightNum);
    const aliveAfter = aliveBefore + created.length;
    const hh = String(Math.floor(Number(tNow?.hour ?? 20))).padStart(2, '0');
    const mm = String(Math.floor(Number(tNow?.minute ?? 0))).padStart(2, '0');
    const msg = (kind === 'horde' || kind === 'siege')
      ? `D${nightNum} ${hh}:${mm} ${kind} size=${created.length} alive_before=${aliveBefore} alive_after=${aliveAfter}`
      : `night ${nightNum}: spawned ${created.length} (alive before ${aliveBefore})`;
    if (botLog) botLog.record(tNow, 'wave', 'wave', msg, { ok: true, reason: kind });
    if (events && typeof events.emit === 'function') {
      events.emit('wave:spawned', { kind, night: nightNum, count: created.length, aliveBefore, aliveAfter, headsToBase: Boolean(descriptor.headsToBase), waveNumber: waveCount });
    }
    if (log) log.info('WAVES', `[wave] ${msg}`);
    return created;
  }
  function syncToClockJump(day, hour, survivors = []) {
    const d = Math.max(1, Math.floor(Number(day) || 1));
    lastWaveNight = Math.max(0, d - 1);
    if (Number(hour) >= waveCfg.spawnHour) checkNightWave(survivors);
  }

  function checkNightWave(survivors) {
    if (!waveCfg.enabled || !spawned || !isEnabled) return;
    const t = clock?.getTime?.() || world.getTime?.();
    if (!t) return;
    const day = Number(t.day ?? 1);
    if (day <= lastWaveNight) return;
    const hour = Number.isFinite(t.hourFloat) ? t.hourFloat : Number(t.hour ?? 0);
    if (hour < waveCfg.spawnHour) return;
    const roamingAlive = countRoamingAlive();
    const localAlive = countLocalPressureAlive(survivors);
    const desc = planWave(day, hour, roamingAlive, config || waveCfg, localAlive);
    lastWaveNight = day; // mark night checked so we never double-spawn in one night
    if (desc) {
      spawnWave(desc, survivors);
      return;
    }
    const isHorde = waveCfg.hordes.nights.includes(day);
    const isSiege = day >= waveCfg.siege.firstNight && day <= waveCfg.siege.lastNight;
    if (day >= waveCfg.firstNight && !isHorde && !isSiege && localAlive > waveCfg.maxAliveToSpawn) {
      const msg = `night ${day}: skipped (local=${localAlive} > ${waveCfg.maxAliveToSpawn}, roaming=${roamingAlive})`;
      if (botLog) botLog.record(t, 'wave', 'wave', msg, { ok: true, reason: 'skipped_pressure' });
      if (log) log.info('WAVES', `[wave] ${msg}`);
    }
  }

  function clearExpiredHordeHeadsToBase() {
    const t = clock?.getTime?.() || world.getTime?.();
    if (!t) return;
    const day = Math.max(1, Math.floor(Number(t.day ?? 1)));
    const hour = Number.isFinite(t.hourFloat) ? t.hourFloat : Number(t.hour ?? 0);
    const dawnHour = Number(config?.time?.dawn ?? 6);
    for (const entry of zombies) {
      const b = entry.body;
      if (!b || b.dead || !b.headsToBase || !Number.isFinite(b.hordeNight)) continue;
      if (day > b.hordeNight && (day > b.hordeNight + 1 || hour >= dawnHour)) {
        b.headsToBase = false;
        b.baseTarget = null;
        if (b.state === 'WANDER') b.clearPath();
      }
    }
  }

  function spawnTurnedZombie(bot) {
    if (!bot || !world) return null;
    const tNow = clock?.getTime?.() || world.getTime?.();
    const nowSec = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0;
    const stamp = formatClockStamp(tNow);
    const num = nextZombieNum++;
    const modelKey = ZOMBIE_MODEL_KEYS[(num - 1) % ZOMBIE_MODEL_KEYS.length];
    let sx = Number(bot.x) || 0, sz = Number(bot.z) || 0;
    const bt = world.worldToTile ? world.worldToTile(sx, sz) : null;
    if (bt && (isTileADoor(world, bt.tx, bt.tz) || !world.isWalkable(bt.tx, bt.tz, { mode: 'zombie' }) || (typeof world.isCircleClear === 'function' && !world.isCircleClear(sx, sz, 0.35)))) {
      outer: for (let r = 1; r <= 3; r += 1) for (let dz = -r; dz <= r; dz += 1) for (let dx = -r; dx <= r; dx += 1) {
        const nx = bt.tx + dx, nz = bt.tz + dz;
        if (!world.inBounds(nx, nz) || isTileADoor(world, nx, nz) || !world.isWalkable(nx, nz, { mode: 'zombie' })) continue;
        const c = world.tileToWorldCenter(nx, nz);
        if (typeof world.isCircleClear !== 'function' || world.isCircleClear(c.x, c.z, 0.35)) { sx = c.x; sz = c.z; break outer; }
      }
    }
    const body = createZombieBody({
      id: `zombie${num}`, modelKey, x: sx, z: sz, headsToBase: false, baseTarget: null,
      facing: Number(bot.facing) || 0, config, wave: waveCount, spawnedAtSec: nowSec, spawnedStamp: stamp,
    });
    body.turnedFromBotId = bot.id; body.turnedFromName = bot.name || bot.id;
    zombies.push({ body, brain: createZombieBrain() });
    spawned = true;
    if (log) log.info('ZOMBIES', `${bot.name || bot.id} turned into ${body.id}!`);
    return body;
  }
  registerInfectionHooks(world, { onTurned: (ev) => { if (ev?.bot) spawnTurnedZombie(ev.bot); } });

  function despawn() { zombies = []; spawned = false; }

  function update(rawDt, survivors = [], opts = null) {
    if (!spawned) return;
    const speed = clock ? clock.getSpeed() : 1;
    if (speed === 0) return;
    const steps = Number.isFinite(opts?.steps) ? Math.max(1, Math.floor(opts.steps)) : speed;
    const clampedDt = Math.min(Math.max(Number(rawDt) || 0, 0), maxDt);
    if (clampedDt <= 0) return;

    checkNightWave(survivors);
    clearExpiredHordeHeadsToBase();
    if (!zombies.length) return;
    const perc = cachedPerc || world;
    const liveBodies = getZombies();
    const stepGameSec = clampedDt * gameSecPerRealSec;
    const baseTarget = findBaseTargetForWave(world);
    const staleDriftSec = waveCfg.staleDriftHours * 3600;
    for (let s = 0; s < steps; s += 1) {
      for (const entry of zombies) {
        entry.brain.tick(entry.body, world, clampedDt, {
          survivors, zombies: liveBodies, perc, rng: zRng, botLog, config,
          stepGameSec, baseTarget, localPressureDistM: waveCfg.localPressureDistM, staleDriftSec,
        });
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
      total: zombies.length, alive, wavesSpawned: waveCount, hordesSpawned,
      firstThreat: firstThreat ? { ...firstThreat } : null,
      lastZombieDead, details, stateTimeSec,
    };
  }

  function getSnapshot() {
    return {
      enabled: isEnabled, spawned, nextZombieNum, lastWaveNight, waveCount, hordesSpawned,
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
    hordesSpawned = Math.max(0, Math.floor(Number(snap.hordesSpawned ?? 0)));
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
    if (unsubDifficulty) unsubDifficulty();
    despawn();
  }

  return {
    spawn, spawnWave, spawnTurnedZombie, syncToClockJump, despawn, isEnabled: () => isEnabled, isSpawned: () => spawned,
    update, handleNoise, recordFirstThreat, getZombies, getZombie, getStats,
    getSnapshot, loadSnapshot, serialize: getSnapshot, restore: loadSnapshot, dispose,
  };
}
