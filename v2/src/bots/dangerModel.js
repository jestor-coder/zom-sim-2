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
    chaseWaitSec: Math.max(clockSec, Number(d.chaseWaitSec ?? clockSec * 4)),
    chaseWaitCapSec: Math.max(clockSec, Number(d.chaseWaitCapSec ?? 2520)),
    chaseWaitDayCapSec: Math.max(clockSec, Number(d.chaseWaitDayCapSec ?? 6900)),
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

// Indoors closed: within escapeDoorThreatM (4.5 m), OR within enterM (12 m) AND in line of sight
export function isIndoorNearThreat(body, world, z, dCfg) {
  if (!z || !Number.isFinite(z.dist)) return false;
  if (z.dist <= dCfg.escapeDoorThreatM) return true;
  if (z.dist > dCfg.enterM) return false;
  return Boolean(typeof world?.hasLineOfSight === 'function' && world.hasLineOfSight({ x: body.x, z: body.z }, { x: z.x, z: z.z }));
}

export function isDangerClockRunning(state, nowSec, config = null) {
  if (!state || !Number.isFinite(state.lastDangerSeenSec)) return false;
  const { clockSec } = resolveDangerConfig(config);
  return (Number(nowSec) - state.lastDangerSeenSec) < clockSec;
}

// FIX 1 (L3.15.2) + L3.15.3 limits: 1200 s after last sight/noise, ~45 min hard cap/stay, <=2 h/day daytime
export function isIndoorChaseWaitActive(state, nowSec, indoorsClosed, config = null, isDaytime = false) {
  if (!indoorsClosed || !state || !Number.isFinite(state.lastChaseSeenSec)) return false;
  const dCfg = resolveDangerConfig(config);
  if ((Number(nowSec) - state.lastChaseSeenSec) >= dCfg.chaseWaitSec) return false;
  if (state.shelterStayCapped) return false;
  if (Number.isFinite(state.shelterStayStartSec) && (Number(nowSec) - state.shelterStayStartSec) >= dCfg.chaseWaitCapSec) return false;
  if (isDaytime && Number(state.dayWaitSec || 0) >= dCfg.chaseWaitDayCapSec) return false;
  return true;
}

export function updateShelterStay(state, nowSec, stepGameSec, indoorsBldgId, indoorsClosed, timeInfo = null, config = null) {
  const dCfg = resolveDangerConfig(config);
  const day = Math.max(1, Math.floor(Number(timeInfo?.day ?? 1)));
  const hour = Number.isFinite(timeInfo?.hourFloat) ? timeInfo.hourFloat : Number(timeInfo?.hour ?? 8);
  const isDaytime = hour >= 6 && hour < 18;
  if (!state) return { isDaytime, capJustHit: false, capped: false };
  const dtSec = Math.max(0, Number(stepGameSec) || 0);
  if (state.dayWaitDay !== day) {
    state.dayWaitDay = day; state.dayWaitSec = 0; state.shelterStaySec = 0; state.shelterNonHideSec = 0;
    state.shelterStayStartSec = null; state.shelterStayCapped = false; state.shelterCapPending = false;
  }
  const isHiding = Boolean(indoorsBldgId && (state.step === 'hiding' || state.goal?.name === 'hide' || (state.step === 'sheltering' && state.goal?.plan === 'shelter_wait')));
  if (isDaytime && isHiding) state.dayWaitSec = Number(state.dayWaitSec || 0) + dtSec;
  if (!indoorsBldgId || indoorsBldgId !== state.shelterStayBldgId) {
    state.shelterStayBldgId = indoorsBldgId || null;
    state.shelterStayStartSec = null; state.shelterStaySec = 0; state.shelterNonHideSec = 0;
    state.shelterStayCapped = false; state.shelterCapPending = false;
  }
  const hasChase = Number.isFinite(state.lastChaseSeenSec) && (nowSec - state.lastChaseSeenSec) < dCfg.chaseWaitSec;
  const hitDayCap = isDaytime && Number(state.dayWaitSec || 0) >= dCfg.chaseWaitDayCapSec;
  if (isHiding) {
    state.shelterStaySec = Number(state.shelterStaySec || 0) + dtSec;
    state.shelterNonHideSec = 0;
    if (!state.shelterStayCapped && !Number.isFinite(state.shelterStayStartSec)) state.shelterStayStartSec = nowSec;
  } else if (indoorsBldgId) {
    state.shelterNonHideSec = Number(state.shelterNonHideSec || 0) + dtSec;
    if (!hasChase && state.shelterNonHideSec >= 600) {
      state.shelterStayStartSec = null; state.shelterStaySec = 0;
      if (!hitDayCap) { state.shelterStayCapped = false; state.shelterCapPending = false; }
    }
  }
  const stayElapsed = Number.isFinite(state.shelterStayStartSec) ? Math.max(Number(state.shelterStaySec || 0), nowSec - state.shelterStayStartSec) : Number(state.shelterStaySec || 0);
  const hitStayCap = Boolean(indoorsBldgId && (hasChase || isHiding) && (Number(state.shelterStaySec || 0) >= dCfg.chaseWaitCapSec || (isHiding && stayElapsed >= dCfg.chaseWaitCapSec)));
  const capJustHit = Boolean(indoorsBldgId && (hasChase || isHiding) && !state.shelterStayCapped && (hitStayCap || hitDayCap));
  if (capJustHit) { state.shelterStayCapped = true; state.shelterCapPending = true; }
  return { isDaytime, capJustHit, capped: Boolean(state.shelterStayCapped || hitDayCap) };
}

function isChasingBot(zMem, body, liveMap) {
  const lz = liveMap ? liveMap.get(zMem.id) : null;
  if (lz) return !lz.dead && lz.hp > 0 && lz.targetId === body.id && CHASE_STATES.has(String(lz.state || ''));
  return zMem.targetId === body.id && CHASE_STATES.has(String(zMem.state || ''));
}

function maxFreshTs(zList, noiseLatest, fallback) {
  let ts = Number.isFinite(noiseLatest) ? noiseLatest : -Infinity;
  for (const z of zList) if (Number.isFinite(z.seenAt) && z.seenAt > ts) ts = z.seenAt;
  return Number.isFinite(ts) ? ts : fallback;
}

// === CHECK_ENTRY_THREAT (FIX A: single helper used by BOTH T1 entry and stale-stop gate) ===
export function checkEntryThreat({ body, world, allFresh, noiseEnter, liveMap, indoorsClosed, bite, nowSec, dCfg, effFightDistM = 0 }) {
  if (indoorsClosed) {
    const indoorNear = allFresh.filter((z) => isIndoorNearThreat(body, world, z, dCfg));
    if (bite) return { active: true, reason: 'bite', ts: nowSec, threats: indoorNear };
    if (indoorNear.length > 0 || noiseEnter.heard) {
      return { active: true, reason: 'indoorNear', ts: maxFreshTs(indoorNear, noiseEnter.latestAt, nowSec), threats: indoorNear };
    }
    return { active: false, reason: null, ts: null, threats: indoorNear };
  }
  const fightCap = Math.max(dCfg.chaseEnterM, Number(effFightDistM || 0));
  const threats = allFresh.filter((z) => z.dist <= fightCap);
  if (bite) return { active: true, reason: 'bite', ts: nowSec, threats };
  const seen12 = allFresh.filter((z) => z.dist <= dCfg.enterM);
  if (seen12.length > 0 || noiseEnter.heard) {
    return { active: true, reason: 'seen12', ts: maxFreshTs(seen12, noiseEnter.latestAt, nowSec), threats };
  }
  const chase20 = allFresh.filter((z) => z.dist <= dCfg.chaseEnterM && isChasingBot(z, body, liveMap));
  if (chase20.length > 0) {
    return { active: true, reason: 'chase20', ts: maxFreshTs(chase20, null, nowSec), threats };
  }
  return { active: false, reason: null, ts: null, threats };
}

// === EVALUATE_DANGER (single owner of T1 start/end, hysteresis, clock, and stale safety stop) ===
export function evaluateDanger(body, world, state, ctx = {}, config = null) {
  const dCfg = resolveDangerConfig(config);
  const nowSec = Number.isFinite(ctx.nowSec) ? Number(ctx.nowSec) : Number(state?.gameTimeSec ?? 0);
  const indoorsClosed = Boolean(ctx.indoorsClosed);
  const indoors = Boolean(ctx.indoors ?? indoorsClosed);
  const justBitten = Boolean(ctx.justBitten);
  const commit = ctx.commit !== false;
  const botLog = ctx.botLog || null;
  const liveZombies = Array.isArray(ctx.liveZombies) ? ctx.liveZombies : [];
  const liveMap = liveZombies.length ? new Map(liveZombies.filter(Boolean).map((z) => [z.id, z])) : null;
  const wasInDanger = Boolean(state?.dangerActive || state?.goal?.tier === 1);

  const biteReachM = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
  const liveInBite = liveZombies.some((z) => z && !z.dead && z.hp > 0 && Math.hypot(z.x - body.x, z.z - body.z) <= biteReachM);
  const bite = justBitten || liveInBite;

  const scanDistM = Math.max(dCfg.exitM, dCfg.chaseEnterM, Number(ctx.effFightDistM || 0));
  const allFresh = getFreshZombies(body, scanDistM, nowSec, dCfg.clockSec);
  const watchIds = new Set([body.id, ...(Array.isArray(ctx.partnerIds) ? ctx.partnerIds : [])]);
  const hidingIn = Boolean(indoors && (state?.step === 'hiding' || state?.step === 'sheltering'));
  for (const lz of liveZombies) {
    if (!lz || lz.dead || lz.hp <= 0) continue;
    const dist = Math.hypot(lz.x - body.x, lz.z - body.z);
    if (dist > scanDistM) continue;
    const zSt = String(lz.state || 'CHASE');
    const liveChasing = dist <= dCfg.chaseEnterM && watchIds.has(lz.targetId) && CHASE_STATES.has(zSt);
    const hasLos = typeof world?.hasLineOfSight === 'function' ? world.hasLineOfSight({ x: body.x, z: body.z }, { x: lz.x, z: lz.z }) : true;
    const liveNear = dist <= biteReachM || (indoorsClosed
      ? (isIndoorNearThreat(body, world, { x: lz.x, z: lz.z, dist }, dCfg) && (hasLos || liveChasing))
      : (indoors ? ((dist <= dCfg.enterM && hasLos) || (liveChasing && (hasLos || dist <= dCfg.escapeDoorThreatM))) : (dist <= dCfg.enterM || liveChasing)));
    if (!liveNear) continue;
    const prevMem = body?.memory?.get?.(lz.id);
    const sameSpot = Boolean(hidingIn && dist > biteReachM && prevMem && Number.isFinite(prevMem.seenAt) &&
      Math.hypot((Number(prevMem.x) || 0) - lz.x, (Number(prevMem.z) || 0) - lz.z) < 1.0 && prevMem.state === zSt && zSt !== 'ATTACK' && zSt !== 'BREAK_BARRICADE');
    const stampedAt = sameSpot ? prevMem.seenAt : nowSec;
    if ((nowSec - stampedAt) > dCfg.clockSec) continue;
    const idx = allFresh.findIndex((m) => m.id === lz.id);
    const rec = { id: lz.id, kind: 'zombie', x: lz.x, z: lz.z, state: zSt, targetId: lz.targetId || null, seenAt: stampedAt, dist };
    if (idx >= 0) allFresh[idx] = rec; else allFresh.push(rec);
    if (!sameSpot && commit && body?.memory && !body.memory.update(lz.id, { x: lz.x, z: lz.z, state: rec.state, targetId: rec.targetId }, nowSec)) body.memory.seed(rec);
  }
  if (allFresh.length > 1) allFresh.sort((a, b) => a.dist - b.dist);
  const noiseEnter = getFreshZombieNoises(body, indoorsClosed ? dCfg.escapeDoorThreatM : dCfg.enterM, nowSec, dCfg.clockSec);
  const noiseExit = getFreshZombieNoises(body, indoorsClosed ? dCfg.escapeDoorThreatM : dCfg.exitM, nowSec, dCfg.clockSec);

  const entry = checkEntryThreat({
    body, world, allFresh, noiseEnter, liveMap, indoorsClosed, bite, nowSec, dCfg, effFightDistM: ctx.effFightDistM,
  });

  // Hysteresis keep check: once in T1, keep while fresh danger stays within exitM (25 m) or indoorKeepM (20 m)
  const keepDist = indoorsClosed ? dCfg.indoorKeepM : dCfg.exitM;
  const keepList = allFresh.filter((z) => z.dist <= keepDist);
  const keepNoise = indoorsClosed ? null : noiseExit.latestAt;
  const hasFreshWithinExit = keepList.length > 0 || Number.isFinite(keepNoise);

  const chasers = allFresh.filter((z) => z.dist <= dCfg.chaseEnterM && isChasingBot(z, body, liveMap));

  // Update the one shared danger clock & chaser-seen stamp (FIX 1: refresh on chaser sight in entry or keep)
  if (commit && state) {
    if (chasers.length > 0) {
      const cTs = maxFreshTs(chasers, null, nowSec);
      if (!Number.isFinite(state.lastChaseSeenSec) || cTs > state.lastChaseSeenSec) state.lastChaseSeenSec = cTs;
      if (!Number.isFinite(state.lastDangerSeenSec) || cTs > state.lastDangerSeenSec) state.lastDangerSeenSec = cTs;
    }
    if (entry.active && Number.isFinite(entry.ts)) {
      if (!Number.isFinite(state.lastDangerSeenSec) || entry.ts > state.lastDangerSeenSec) state.lastDangerSeenSec = entry.ts;
      if (!Number.isFinite(state.lastChaseSeenSec) || entry.ts > state.lastChaseSeenSec) state.lastChaseSeenSec = entry.ts;
    } else if (wasInDanger && hasFreshWithinExit) {
      const ts = maxFreshTs(keepList, keepNoise, nowSec);
      if (!Number.isFinite(state.lastDangerSeenSec) || ts > state.lastDangerSeenSec) state.lastDangerSeenSec = ts;
    }
  }

  const hasAnyKnownThreat = liveZombies.some((z) => z && !z.dead && z.hp > 0 && Math.hypot(z.x - body.x, z.z - body.z) <= scanDistM) ||
    (body?.memory ? body.memory.recall('zombie', body).some((z) => z.state !== 'DEAD') : false) || noiseExit.heard;
  const clockRunning = isDangerClockRunning(state, nowSec, config);
  const t1HeldSec = (wasInDanger && Number.isFinite(state?.t1SinceGameSec)) ? Math.max(0, nowSec - state.t1SinceGameSec) : 0;
  const quietSec = Number.isFinite(state?.lastDangerSeenSec) ? Math.max(0, nowSec - state.lastDangerSeenSec) : t1HeldSec;
  // FIX A + FIX 1: clockRunning alone decides indoor/outdoor clear end (never depends on keepList); staleStop stays safety net
  const staleStop = wasInDanger && !entry.active && !hasFreshWithinExit && quietSec >= dCfg.staleT1Sec;

  let inDanger = false;
  let started = false;
  let ended = false;
  let reason = null;

  if (staleStop) {
    inDanger = false;
    ended = true;
    reason = 'stale';
  } else if (entry.active) {
    inDanger = true;
    started = !wasInDanger;
    reason = entry.reason;
  } else if (wasInDanger && clockRunning && hasAnyKnownThreat) {
    inDanger = true;
  } else if (wasInDanger) {
    inDanger = false;
    ended = true;
    reason = 'clear';
  }

  if (commit && state) {
    if (staleStop) state.lastDangerSeenSec = null;
    if (ended && !hasAnyKnownThreat) { state.lastDangerSeenSec = null; state.lastChaseSeenSec = null; }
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

  const threat = entry.threats.length ? entry.threats[0] : (allFresh.length && inDanger ? allFresh[0] : null);
  return {
    inDanger,
    started,
    ended,
    staleStop,
    reason,
    enterReason: entry.reason,
    bite,
    clockRunning: (staleStop || (ended && !hasAnyKnownThreat)) ? false : isDangerClockRunning(state, nowSec, config),
    threat,
    nearbyZombies: entry.threats,
    allFresh,
    dCfg,
  };
}

// === CHECK_FLEE_PROGRESS (FIX B: real seconds; counts shelter closing progress too; stuck repicks spot) ===
export function checkFleeProgress(state, body, safeDt, tileChanged, threat, world = null) {
  if (!state || state.goal?.tier !== 1 || state.goal.name !== 'flee' || state.step !== 'moving') {
    if (state) {
      state.fleeMoveRealSec = 0; state.fleeSameTileRealSec = 0;
      state.fleeBestDist = null; state.fleeBestGoalDist = null;
    }
    return { stuck: false, reason: null };
  }
  const dt = Math.max(0, Number(safeDt) || 0);
  state.fleeSameTileRealSec = tileChanged ? 0 : ((Number(state.fleeSameTileRealSec) || 0) + dt);

  let madeProgress = false;
  if (threat && body) {
    const dist = Math.hypot(body.x - threat.x, body.z - threat.z);
    if (!Number.isFinite(state.fleeBestDist) || dist > state.fleeBestDist + 0.5) {
      state.fleeBestDist = dist;
      madeProgress = true;
    }
  }
  if (body && world && state.goal.ip) {
    const ipW = world.tileToWorldCenter(state.goal.ip.tx, state.goal.ip.tz);
    const gDist = Math.hypot(body.x - ipW.x, body.z - ipW.z);
    if (!Number.isFinite(state.fleeBestGoalDist) || gDist < state.fleeBestGoalDist - 0.5) {
      state.fleeBestGoalDist = gDist;
      madeProgress = true;
    }
  }
  state.fleeMoveRealSec = madeProgress ? 0 : ((Number(state.fleeMoveRealSec) || 0) + dt);

  if (state.fleeSameTileRealSec >= FLEE_STUCK_REAL_SEC) return { stuck: true, reason: 'same_tile' };
  if (state.fleeMoveRealSec >= FLEE_NO_PROGRESS_REAL_SEC) return { stuck: true, reason: 'no_progress' };
  return { stuck: false, reason: null };
}


