// === ZOMBIE_BODY ===
// Pure zombie body state & sub-step movement along A* paths using world.sweepMove
// (no teleport, no wall tunneling, zombie nav mode). Zero Three.js, zero DOM, zero window.

import { scaled } from '../core/difficulty.js';

export const ZOMBIE_STATES = Object.freeze([
  'WANDER', 'NOTICE', 'CHASE', 'BREAK_BARRICADE', 'ENTER_OPENING', 'ATTACK', 'LOSE_TARGET',
]);

function makeStateTimeMap(src = null) {
  const out = {};
  for (const st of ZOMBIE_STATES) out[st] = Number.isFinite(src?.[st]) ? Number(src[st]) : 0;
  return out;
}

export function createZombieBody(opts = {}) {
  const zCfg = opts.config?.zombies || {};
  const maxHp = Math.max(1, Number(scaled('zombies.hp', opts.config) ?? zCfg.hp ?? 100));
  const walkSpeedMps = Math.max(0.2, Number(zCfg.walkSpeedMps ?? 1.0));
  const chaseSpeedMps = Math.max(walkSpeedMps, Number(scaled('zombies.chaseSpeedMps', opts.config) ?? zCfg.chaseSpeedMps ?? 2.2));
  const radiusM = Math.max(0.15, Number(zCfg.radiusM ?? 0.35));

  const body = {
    id: String(opts.id || 'zombie1'),
    modelKey: String(opts.modelKey || 'zomb_basic'),
    x: Number(opts.x ?? 0),
    z: Number(opts.z ?? 0),
    facing: Number(opts.facing ?? 0),
    hp: Math.min(maxHp, Math.max(0, Number(opts.hp ?? maxHp))),
    maxHp,
    dead: Boolean(opts.dead),
    deathCause: opts.deathCause || null,
    wave: Math.max(0, Math.floor(Number(opts.wave ?? 0))),
    spawnedAtSec: Number.isFinite(opts.spawnedAtSec) ? Number(opts.spawnedAtSec) : 0,
    spawnedStamp: String(opts.spawnedStamp || 'D1 08:00'),
    killedAtSec: Number.isFinite(opts.killedAtSec) ? Number(opts.killedAtSec) : null,
    killedStamp: opts.killedStamp ? String(opts.killedStamp) : null,
    killedBy: opts.killedBy ? String(opts.killedBy) : null,
    lastHitSeq: 0,
    walkSpeedMps,
    chaseSpeedMps,
    radiusM,
    state: String(opts.state || 'WANDER'),
    isGarrison: Boolean(opts.isGarrison),
    garrisonBounds: opts.garrisonBounds ? { ...opts.garrisonBounds } : null,
    staleWanderGameSec: Number.isFinite(opts.staleWanderGameSec) ? Math.max(0, Number(opts.staleWanderGameSec)) : 0,
    headsToBase: Boolean(opts.headsToBase),
    hordeNight: Number.isFinite(opts.hordeNight) ? Math.floor(Number(opts.hordeNight)) : null,
    baseTarget: opts.baseTarget ? { ...opts.baseTarget } : null,
    baseReachedLogged: Boolean(opts.baseReachedLogged),
    subMode: opts.subMode || null,
    targetId: opts.targetId || null,
    targetLabel: opts.targetLabel || null,
    currentAction: null,
    path: [],
    pathIndex: 0,
    stuckTimeSec: 0,
    repathedOnce: false,
    stateTimeSec: makeStateTimeMap(opts.stateTimeSec),
  };

  const getTile = (world) => world.worldToTile(body.x, body.z);

  function setPath(path, actionMeta = null) {
    body.path = Array.isArray(path) ? path.map((p) => ({ tx: p.tx, tz: p.tz })) : [];
    body.pathIndex = body.path.length > 1 ? 1 : 0;
    body.stuckTimeSec = 0;
    body.repathedOnce = false;
    if (actionMeta !== undefined) body.currentAction = actionMeta ? JSON.parse(JSON.stringify(actionMeta)) : null;
    return true;
  }

  function clearPath() {
    body.path = [];
    body.pathIndex = 0;
    body.stuckTimeSec = 0;
    body.repathedOnce = false;
  }

  function facePoint(txWorld, tzWorld) {
    const dx = txWorld - body.x;
    const dz = tzWorld - body.z;
    if (Math.hypot(dx, dz) > 1e-4) body.facing = Math.atan2(dx, dz);
  }

  function stepMovement(world, dt, speedMps = null) {
    if (body.dead) return { moving: false, arrived: false, blocked: false };
    if (!body.path.length || body.pathIndex >= body.path.length) return { moving: false, arrived: true, blocked: false };

    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const speed = Math.max(0.1, Number(speedMps ?? body.walkSpeedMps));
    const wp = body.path[body.pathIndex];
    const target = world.tileToWorldCenter(wp.tx, wp.tz);
    const dx = target.x - body.x;
    const dz = target.z - body.z;
    const dist = Math.hypot(dx, dz);

    if (dist <= 0.16) {
      body.x = target.x;
      body.z = target.z;
      body.pathIndex += 1;
      body.stuckTimeSec = 0;
      if (body.pathIndex >= body.path.length) { clearPath(); return { moving: false, arrived: true, blocked: false }; }
      return { moving: true, arrived: false, blocked: false };
    }

    body.facing = Math.atan2(dx, dz);
    const stepLen = Math.min(dist, speed * safeDt);
    const nextPos = { x: body.x + (dx / dist) * stepLen, z: body.z + (dz / dist) * stepLen };

    const res = world.sweepMove({ x: body.x, z: body.z }, nextPos, body.radiusM);
    const moved = (Number.isFinite(res.x) && Number.isFinite(res.z)) ? Math.hypot(res.x - body.x, res.z - body.z) : 0;
    if (Number.isFinite(res.x) && Number.isFinite(res.z)) { body.x = res.x; body.z = res.z; }

    if (Math.hypot(target.x - body.x, target.z - body.z) <= 0.22) {
      body.pathIndex += 1;
      body.stuckTimeSec = 0;
      if (body.pathIndex >= body.path.length) { clearPath(); return { moving: false, arrived: true, blocked: false }; }
      return { moving: true, arrived: false, blocked: false };
    }

    if (res.hit && moved < stepLen * 0.15) {
      body.stuckTimeSec += safeDt;
      if (body.stuckTimeSec >= 0.45) {
        const goal = body.path[body.path.length - 1];
        if (!body.repathedOnce && goal) {
          body.repathedOnce = true;
          body.stuckTimeSec = 0;
          const fresh = world.findPath(world.worldToTile(body.x, body.z), goal, { mode: 'zombie' });
          if (fresh && fresh.length > 0) {
            body.path = fresh.map((p) => ({ tx: p.tx, tz: p.tz }));
            body.pathIndex = fresh.length > 1 ? 1 : 0;
            return { moving: true, arrived: false, blocked: false };
          }
        }
        clearPath();
        return { moving: false, arrived: false, blocked: true };
      }
    } else {
      body.stuckTimeSec = 0;
    }

    return { moving: true, arrived: false, blocked: false };
  }

  function serialize() {
    return {
      id: body.id, modelKey: body.modelKey, x: body.x, z: body.z, facing: body.facing,
      hp: body.hp, maxHp: body.maxHp, dead: body.dead, deathCause: body.deathCause,
      wave: body.wave, spawnedAtSec: body.spawnedAtSec, spawnedStamp: body.spawnedStamp,
      killedAtSec: body.killedAtSec, killedStamp: body.killedStamp, killedBy: body.killedBy,
      state: body.state, subMode: body.subMode, targetId: body.targetId, targetLabel: body.targetLabel,
      isGarrison: Boolean(body.isGarrison), garrisonBounds: body.garrisonBounds ? { ...body.garrisonBounds } : null, staleWanderGameSec: Math.max(0, Number(body.staleWanderGameSec || 0)),
      headsToBase: Boolean(body.headsToBase), hordeNight: Number.isFinite(body.hordeNight) ? Math.floor(Number(body.hordeNight)) : null, baseTarget: body.baseTarget ? { ...body.baseTarget } : null, baseReachedLogged: Boolean(body.baseReachedLogged),
      turnedFromBotId: body.turnedFromBotId || null, turnedFromName: body.turnedFromName || null,
      currentAction: body.currentAction ? JSON.parse(JSON.stringify(body.currentAction)) : null,
      path: body.path.map((p) => ({ tx: p.tx, tz: p.tz })),
      pathIndex: body.pathIndex, stuckTimeSec: body.stuckTimeSec, repathedOnce: body.repathedOnce,
      stateTimeSec: makeStateTimeMap(body.stateTimeSec),
    };
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return false;
    body.modelKey = String(data.modelKey || body.modelKey);
    body.x = Number(data.x ?? body.x);
    body.z = Number(data.z ?? body.z);
    body.facing = Number(data.facing ?? body.facing);
    body.hp = Number(data.hp ?? body.hp);
    body.maxHp = Number(data.maxHp ?? body.maxHp);
    body.dead = Boolean(data.dead);
    body.deathCause = data.deathCause || null;
    body.wave = Math.max(0, Math.floor(Number(data.wave ?? 0)));
    body.spawnedAtSec = Number.isFinite(data.spawnedAtSec) ? Number(data.spawnedAtSec) : 0;
    body.spawnedStamp = String(data.spawnedStamp || 'D1 08:00');
    body.killedAtSec = Number.isFinite(data.killedAtSec) ? Number(data.killedAtSec) : null;
    body.killedStamp = data.killedStamp ? String(data.killedStamp) : null;
    body.killedBy = data.killedBy ? String(data.killedBy) : null;
    body.state = String(data.state || 'WANDER');
    body.isGarrison = Boolean(data.isGarrison);
    body.garrisonBounds = data.garrisonBounds ? { ...data.garrisonBounds } : null;
    body.staleWanderGameSec = Number.isFinite(data.staleWanderGameSec) ? Math.max(0, Number(data.staleWanderGameSec)) : 0;
    body.headsToBase = Boolean(data.headsToBase);
    body.hordeNight = Number.isFinite(data.hordeNight) ? Math.floor(Number(data.hordeNight)) : null;
    body.baseTarget = data.baseTarget ? { ...data.baseTarget } : null;
    body.baseReachedLogged = Boolean(data.baseReachedLogged);
    body.turnedFromBotId = data.turnedFromBotId || null; body.turnedFromName = data.turnedFromName || null;
    body.subMode = data.subMode || null;
    body.targetId = data.targetId || null;
    body.targetLabel = data.targetLabel || null;
    body.currentAction = data.currentAction ? JSON.parse(JSON.stringify(data.currentAction)) : null;
    body.path = Array.isArray(data.path) ? data.path.map((p) => ({ tx: p.tx, tz: p.tz })) : [];
    body.pathIndex = Number(data.pathIndex ?? 0);
    body.stuckTimeSec = Number(data.stuckTimeSec ?? 0);
    body.repathedOnce = Boolean(data.repathedOnce);
    body.stateTimeSec = makeStateTimeMap(data.stateTimeSec);
    return true;
  }

  return Object.assign(body, { getTile, setPath, clearPath, facePoint, stepMovement, serialize, restore });
}

export function rescaleZombieForDifficulty(body, newMaxHp, newChaseSpeed = null) {
  if (!body) return;
  const targetMax = Math.max(1, Number(newMaxHp) || 100);
  if (!body.dead && body.hp > 0) {
    const oldMax = Math.max(1, Number(body.maxHp) || 100);
    const ratio = Math.max(0, Math.min(1, Number(body.hp) / oldMax));
    body.maxHp = targetMax;
    body.hp = Math.max(0.01, Math.min(targetMax, Math.round(ratio * targetMax * 1000) / 1000));
  } else {
    body.maxHp = targetMax;
  }
  if (Number.isFinite(newChaseSpeed)) {
    body.chaseSpeedMps = Math.max(body.walkSpeedMps, Number(newChaseSpeed));
  }
}

