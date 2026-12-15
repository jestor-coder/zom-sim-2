// === DANGER_MODEL ===
// Single pure owner of T1 danger state: enter, exit, one shared clock (danger.clockSec = 300),
// indoor closed-door gate, stale-T1 safety stop (clockSec + staleExtraSec = 330), and stuck flee.
// Used by needsBrain.js (pre-ladder) and goalLadder.js (pickTier1Danger). Nothing else starts/ends T1.
// Zero Three.js, zero DOM, zero window.

const CHASE_STATES = new Set(['CHASE', 'ATTACK', 'BREAK_BARRICADE', 'ENTER_OPENING']);
const FLEE_STUCK_REAL_SEC = 1.5;
const FLEE_NO_PROGRESS_REAL_SEC = 8.0;

export function resolveDangerConfig(config = null) {
  const d = config?.brain?.danger || {};
  const clockSec = Math.max(5, Number(d.clockSec ?? 300));
  const staleExtraSec = Math.max(5, Number(d.staleExtraSec ?? 30));
  return {
    enterM: Math.max(2, Number(d.enterM ?? 12)),
    chaseEnterM: Math.max(4, Number(d.chaseEnterM ?? 20)),
    exitM: Math.max(5, Number(d.exitM ?? 25)),
    clockSec,
    indoorKeepM: Math.max(4, Number(d.indoorKeepM ?? 20)),
    staleExtraSec,
    staleT1Sec: clockSec + staleExtraSec,
    escapeDoorThreatM: Math.max(1.5, Number(config?.brain?.escapeDoorThreatM ?? 4.5)),
  };
}

export function getFreshZombies(body, maxDistM, nowSec, clockSec = 300) {
  if (!body?.memory) return [];
  const capAge = Math.max(1, Number(clockSec ?? 300));
  const out = [];
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    if (Number.isFinite(nowSec) && Number.isFinite(z.seenAt) && (nowSec - z.seenAt) > capAge) continue;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (dist <= maxDistM) out.push({ ...z, dist });
  }
  return out;
}

export function getFreshZombieNoises(body, maxDistM, nowSec, clockSec = 300) {
  if (!body?.memory || typeof body.memory.getNoises !== 'function') return { heard: false, latestAt: null };
  const capAge = Math.max(1, Number(clockSec ?? 300));
  let latestAt = null;
  for (const n of body.memory.getNoises()) {
    if (!n) continue;
    const src = String(n.source || '');
    const isZ = src.startsWith('zombie') || src.startsWith('z_') || body.memory.get(src)?.kind === 'zombie';
    if (!isZ) continue;
    if (Number.isFinite(nowSec) && Number.isFinite(n.heardAt) && (nowSec - n.heardAt) > capAge) continue;
    if (Math.hypot(n.x - body.x, n.z - body.z) <= maxDistM) {
      if (latestAt === null || n.heardAt > latestAt) latestAt = n.heardAt;
    }
  }
  return { heard: latestAt !== null, latestAt };
}

export function isIndoorNearThreat(body, world, z, dCfg) {
  if (!z || !Number.isFinite(z.dist) || z.dist > dCfg.chaseEnterM) return false;
  if (z.dist <= dCfg.escapeDoorThreatM) return true;
  return Boolean(typeof world?.hasLineOfSight === 'function' && world.hasLineOfSight({ x: body.x, z: body.z }, { x: z.x, z: z.z }));
}

export function isDangerClockRunning(state, nowSec, config = null) {
  if (!state || !Number.isFinite(state.lastDangerSeenSec)) return false;
  const { clockSec } = resolveDangerConfig(config);
  return (Number(nowSec) - state.lastDangerSeenSec) < clockSec;
}

function isChasingBot(zMem, body, liveMap) {
  const lz = liveMap ? liveMap.get(zMem.id) : null;
  if (lz && !lz.dead && lz.hp > 0) {
    return lz.targetId === body.id && CHASE_STATES.has(String(lz.state || ''));
  }
  return zMem.targetId === body.id && CHASE_STATES.has(String(zMem.state || ''));
}

function maxFreshTs(zList, noiseLatest, fallback) {
  let ts = Number.isFinite(noiseLatest) ? noiseLatest : -Infinity;
  for (const z of zList) if (Number.isFinite(z.seenAt) && z.seenAt > ts) ts = z.seenAt;
  return Number.isFinite(ts) ? ts : fallback;
}

// === EVALUATE_DANGER (single owner of T1 start/end, clock, and stale safety stop) ===
export function evaluateDanger(body, world, state, ctx = {}, config = null) {
  const dCfg = resolveDangerConfig(config);
  const nowSec = Number.isFinite(ctx.nowSec) ? Number(ctx.nowSec) : Number(state?.gameTimeSec ?? 0);
  const indoorsClosed = Boolean(ctx.indoorsClosed);
  const justBitten = Boolean(ctx.justBitten);
  const commit = ctx.commit !== false;
  const botLog = ctx.botLog || null;
  const liveZombies = Array.isArray(ctx.liveZombies) ? ctx.liveZombies : [];
  const liveMap = liveZombies.length ? new Map(liveZombies.filter(Boolean).map((z) => [z.id, z])) : null;
  const wasInDanger = Boolean(state?.dangerActive || state?.goal?.tier === 1);

  const biteReachM = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
  const liveInBite = liveZombies.some((z) => z && !z.dead && z.hp > 0 && Math.hypot(z.x - body.x, z.z - body.z) <= biteReachM);
  const liveInEnter = liveZombies.some((z) => z && !z.dead && z.hp > 0 && Math.hypot(z.x - body.x, z.z - body.z) <= dCfg.enterM);

  const scanDistM = Math.max(dCfg.exitM, dCfg.chaseEnterM, Number(ctx.effFightDistM || 0));
  const allFresh = getFreshZombies(body, scanDistM, nowSec, dCfg.clockSec);
  const noiseEnter = getFreshZombieNoises(body, indoorsClosed ? dCfg.escapeDoorThreatM : dCfg.enterM, nowSec, dCfg.clockSec);
  const noiseExit = getFreshZombieNoises(body, indoorsClosed ? dCfg.escapeDoorThreatM : dCfg.exitM, nowSec, dCfg.clockSec);

  const bite = justBitten || liveInBite;
  let enterReason = null;
  let enterTs = null;
  let threats = [];

  if (indoorsClosed) {
    const indoorNear = allFresh.filter((z) => z.dist <= dCfg.enterM && isIndoorNearThreat(body, world, z, dCfg));
    threats = indoorNear;
    if (bite) { enterReason = 'bite'; enterTs = nowSec; }
    else if (indoorNear.length > 0 || noiseEnter.heard) {
      enterReason = 'indoorNear';
      enterTs = maxFreshTs(indoorNear, noiseEnter.latestAt, nowSec);
    }
  } else {
    const seen12 = allFresh.filter((z) => z.dist <= dCfg.enterM);
    const chase20 = allFresh.filter((z) => z.dist <= dCfg.chaseEnterM && isChasingBot(z, body, liveMap));
    const fightCap = Math.max(dCfg.chaseEnterM, Number(ctx.effFightDistM || 0));
    threats = allFresh.filter((z) => z.dist <= fightCap);
    if (bite) { enterReason = 'bite'; enterTs = nowSec; }
    else if (seen12.length > 0 || noiseEnter.heard) {
      enterReason = 'seen12';
      enterTs = maxFreshTs(seen12, noiseEnter.latestAt, nowSec);
    } else if (chase20.length > 0) {
      enterReason = 'chase20';
      enterTs = maxFreshTs(chase20, null, nowSec);
    }
  }

  // Update the one shared danger clock
  if (commit && state) {
    if (enterReason && Number.isFinite(enterTs)) {
      if (!Number.isFinite(state.lastDangerSeenSec) || enterTs > state.lastDangerSeenSec) state.lastDangerSeenSec = enterTs;
    } else if (wasInDanger) {
      const keepDist = indoorsClosed ? dCfg.indoorKeepM : dCfg.exitM;
      const keepList = allFresh.filter((z) => z.dist <= keepDist);
      const keepNoise = indoorsClosed ? null : noiseExit.latestAt;
      if (keepList.length > 0 || Number.isFinite(keepNoise)) {
        const ts = maxFreshTs(keepList, keepNoise, nowSec);
        if (!Number.isFinite(state.lastDangerSeenSec) || ts > state.lastDangerSeenSec) state.lastDangerSeenSec = ts;
      }
    }
  }

  const clockRunning = isDangerClockRunning(state, nowSec, config);
  const indoorKeepActive = !indoorsClosed || allFresh.some((z) => z.dist <= dCfg.indoorKeepM);
  const t1HeldSec = (wasInDanger && Number.isFinite(state?.t1SinceGameSec)) ? Math.max(0, nowSec - state.t1SinceGameSec) : 0;
  const noEnterZombie = !bite && !liveInEnter && !allFresh.some((z) => z.dist <= dCfg.enterM || (z.dist <= dCfg.chaseEnterM && isChasingBot(z, body, liveMap)));
  const staleStop = wasInDanger && t1HeldSec >= dCfg.staleT1Sec && noEnterZombie;

  let inDanger = false;
  let started = false;
  let ended = false;
  let reason = null;

  if (staleStop) {
    inDanger = false;
    ended = true;
    reason = 'stale';
  } else if (enterReason) {
    inDanger = true;
    started = !wasInDanger;
    reason = enterReason;
  } else if (wasInDanger && clockRunning && indoorKeepActive) {
    inDanger = true;
  } else if (wasInDanger) {
    inDanger = false;
    ended = true;
    reason = 'clear';
  }

  if (commit && state) {
    if (staleStop) state.lastDangerSeenSec = null;
    if (started) {
      state.dangerActive = true;
      if (!Number.isFinite(state.t1SinceGameSec)) state.t1SinceGameSec = nowSec;
      if (botLog) botLog.record(world?.getTime?.(), body.id, 'danger', `start reason=${reason}`, { ok: true, reason });
    } else if (ended) {
      state.dangerActive = false;
      state.t1SinceGameSec = null;
      if (botLog) botLog.record(world?.getTime?.(), body.id, 'danger', `end reason=${reason}`, { ok: true, reason });
    } else if (inDanger) {
      state.dangerActive = true;
      if (!Number.isFinite(state.t1SinceGameSec)) state.t1SinceGameSec = nowSec;
    }
  }

  const threat = threats.length ? threats[0] : (allFresh.length && inDanger ? allFresh[0] : null);
  return {
    inDanger,
    started,
    ended,
    staleStop,
    reason,
    enterReason,
    bite,
    clockRunning: staleStop ? false : isDangerClockRunning(state, nowSec, config),
    threat,
    nearbyZombies: threats,
    allFresh,
    dCfg,
  };
}

// === CHECK_FLEE_PROGRESS (stuck flee picks a NEW spot; never ends danger) ===
export function checkFleeProgress(state, body, safeDt, tileChanged, threat) {
  if (!state || state.goal?.tier !== 1 || state.goal.name !== 'flee' || state.step !== 'moving') {
    if (state) { state.fleeMoveRealSec = 0; state.fleeSameTileRealSec = 0; state.fleeBestDist = null; }
    return { stuck: false, reason: null };
  }
  const dt = Math.max(0, Number(safeDt) || 0);
  state.fleeSameTileRealSec = tileChanged ? 0 : ((Number(state.fleeSameTileRealSec) || 0) + dt);
  if (threat && body) {
    const dist = Math.hypot(body.x - threat.x, body.z - threat.z);
    if (!Number.isFinite(state.fleeBestDist) || dist > state.fleeBestDist + 0.5) {
      state.fleeBestDist = dist;
      state.fleeMoveRealSec = 0;
    } else {
      state.fleeMoveRealSec = (Number(state.fleeMoveRealSec) || 0) + dt;
    }
  } else {
    state.fleeMoveRealSec = (Number(state.fleeMoveRealSec) || 0) + dt;
  }

  if (state.fleeSameTileRealSec >= FLEE_STUCK_REAL_SEC) return { stuck: true, reason: 'same_tile' };
  if (state.fleeMoveRealSec >= FLEE_NO_PROGRESS_REAL_SEC) return { stuck: true, reason: 'no_progress' };
  return { stuck: false, reason: null };
}
