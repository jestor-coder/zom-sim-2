// === ZOMBIE_BRAIN ===
// Pure state machine for zombies:
// WANDER (sub-mode INVESTIGATE) -> NOTICE -> CHASE -> BREAK_BARRICADE -> ENTER_OPENING -> ATTACK -> LOSE_TARGET.
// Never retargets a different barricade while an opening exists.
// Zero Three.js, zero DOM, zero window.
import { TAGS } from '../world/worldIndex.js';
import {
  resolveZombieCfg, moveZombieTo, attackBarricade, biteSurvivor, findOpeningOrBlocker, pickWanderTile, pickDriftTowardTile,
} from './zombieVerbs.js';
export { moveZombieTo, attackBarricade, biteSurvivor };
function resolveBaseTile(body, world) {
  if (body.baseTarget && Number.isFinite(body.baseTarget.tx) && Number.isFinite(body.baseTarget.tz)) return body.baseTarget;
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home) return null;
  const door = home.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const ent = door?.props?.outsideTile || world.getEntranceTile(home) || { tx: home.tx, tz: home.tz };
  const c = world.tileToWorldCenter(ent.tx, ent.tz);
  body.baseTarget = { tx: ent.tx, tz: ent.tz, x: c.x, z: c.z, buildingId: home.id };
  return body.baseTarget;
}
function checkHordeBaseReached(body, world, curTile, botLog) {
  if (!body.headsToBase || body.baseReachedLogged || !world) return false;
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home) return false;
  let touched = false;
  for (const dId of (home.props?.doorIds || [])) {
    const d = world.getObject(dId);
    if (d && (Math.abs(curTile.tx - d.tx) + Math.abs(curTile.tz - d.tz) <= 1 || Math.hypot(body.x - d.pose.x, body.z - d.pose.z) <= 2.4)) { touched = true; break; }
  }
  if (!touched) {
    for (const f of world.objectsWith(TAGS.FENCE)) {
      if (f.kind === 'fence_segment' && (!f.props?.buildingId || f.props.buildingId === home.id) &&
          (Math.abs(curTile.tx - f.tx) + Math.abs(curTile.tz - f.tz) <= 1 || Math.hypot(body.x - f.pose.x, body.z - f.pose.z) <= 2.4)) { touched = true; break; }
    }
  }
  if (!touched) return false;
  body.baseReachedLogged = true;
  if (botLog) botLog.record(world.getTime(), 'wave', 'wave', `base_reached zombie=${body.id}`, { ok: true, reason: 'base_reached' });
  return true;
}
export function createZombieBrain() {
  const st = {
    noticeTimer: 0, replanTimer: 0, attackTimer: 0, loseTimer: 0,
    lastSeen: null, barricadeId: null, approachTile: null, throughTile: null,
    openingId: null, openingTile: null, heardNoise: null, lastTileKey: '', sameTileSec: 0,
    failedOpenings: {}, flipTimes: [], elapsedSec: 0, ignoredTargetId: null, ignoreTargetTimer: 0,
  };
  function setState(body, nextState, world, botLog, targetLabel = null, subMode = null) {
    const changed = body.state !== nextState || body.subMode !== subMode;
    body.state = nextState;
    body.subMode = subMode;
    if (targetLabel !== undefined) body.targetLabel = targetLabel;
    if (changed && botLog) {
      const label = subMode ? `${nextState}/${subMode}` : nextState;
      const tgt = body.targetLabel || body.targetId || '-';
      botLog.record(world.getTime(), body.id, 'zombie', `${label} ${tgt}`, { ok: true, reason: label });
    }
  }
  function hearNoise(event) {
    if (!event) return;
    st.heardNoise = {
      x: Number(event.x) || 0, z: Number(event.z) || 0,
      source: String(event.sourceId || event.kind || 'noise'),
      kind: String(event.kind || 'noise'),
    };
  }
  // === OPENING_LOOP_GUARD ===
  function tickOpeningGuards(safeDt) {
    st.elapsedSec = (Number(st.elapsedSec) || 0) + safeDt;
    if (st.failedOpenings && typeof st.failedOpenings === 'object') {
      for (const id of Object.keys(st.failedOpenings)) {
        st.failedOpenings[id] -= safeDt;
        if (st.failedOpenings[id] <= 0) delete st.failedOpenings[id];
      }
    }
    if (st.ignoreTargetTimer > 0) {
      st.ignoreTargetTimer -= safeDt;
      if (st.ignoreTargetTimer <= 0) { st.ignoreTargetTimer = 0; st.ignoredTargetId = null; }
    }
  }
  function failOpening(body, world, botLog, cfg) {
    if (st.openingId) st.failedOpenings[st.openingId] = cfg.failedOpeningSec;
    st.openingId = null;
    st.openingTile = null;
    st.throughTile = null;
    body.clearPath();
    setState(body, 'LOSE_TARGET', world, botLog, null, null);
  }
  function checkFlipGuard(prevState, nextState, body, world, botLog, cfg) {
    const isFlip = (prevState === 'CHASE' && nextState === 'ENTER_OPENING') ||
      (prevState === 'ENTER_OPENING' && nextState === 'CHASE');
    if (!isFlip) return false;
    if (!Array.isArray(st.flipTimes)) st.flipTimes = [];
    st.flipTimes.push(st.elapsedSec);
    const cutoff = st.elapsedSec - cfg.flipWindowSec;
    while (st.flipTimes.length && st.flipTimes[0] < cutoff) st.flipTimes.shift();
    if (st.flipTimes.length > cfg.flipLimit) {
      st.ignoredTargetId = body.targetId || null;
      st.ignoreTargetTimer = cfg.ignoreTargetSec;
      st.flipTimes = [];
      if (st.openingId) st.failedOpenings[st.openingId] = cfg.failedOpeningSec;
      st.openingId = null;
      st.openingTile = null;
      st.throughTile = null;
      st.barricadeId = null;
      body.clearPath();
      setState(body, 'LOSE_TARGET', world, botLog, null, null);
      return true;
    }
    return false;
  }
  const PACK_STATES = new Set(['NOTICE', 'CHASE', 'ATTACK', 'BREAK_BARRICADE', 'ENTER_OPENING']);
  function countOtherChasers(zombies, selfId, targetId) {
    if (!Array.isArray(zombies) || !targetId) return 0;
    let n = 0;
    for (const z of zombies) if (z && z.id !== selfId && !z.dead && z.hp > 0 && z.targetId === targetId && PACK_STATES.has(z.state)) n += 1;
    return n;
  }
  function findVisibleSurvivor(body, survivors, perc, isNight, zombies = null) {
    let best = null; let bestD = Infinity;
    const origin = { x: body.x, z: body.z }, facingVec = { x: Math.sin(body.facing), z: Math.cos(body.facing) };
    const pickingNew = body.state === 'WANDER';
    for (const s of survivors) {
      if (!s || s.dead || s.escaped || s.hp <= 0) continue;
      if (st.ignoreTargetTimer > 0 && s.id === st.ignoredTargetId) continue;
      if (!perc.inViewCone(origin, facingVec, { x: s.x, z: s.z }, { kind: 'zombie', night: isNight })) continue;
      const d = Math.hypot(s.x - body.x, s.z - body.z);
      if (pickingNew && d > 3.5 && countOtherChasers(zombies, body.id, s.id) >= 2) continue;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }
  function enterOpening(body, world, botLog, openingId, openingTile, throughTile, cfg) {
    const prevState = body.state;
    st.openingId = openingId;
    st.openingTile = openingTile;
    st.throughTile = throughTile;
    st.barricadeId = null;
    if (checkFlipGuard(prevState, 'ENTER_OPENING', body, world, botLog, cfg)) return;
    if (!throughTile) { failOpening(body, world, botLog, cfg); return; }
    const mv = moveZombieTo(body, world, throughTile);
    if (!mv.ok) { failOpening(body, world, botLog, cfg); return; }
    setState(body, 'ENTER_OPENING', world, botLog, openingId || 'opening', null);
  }
  function tick(body, world, dt, { survivors = [], zombies = null, perc = null, rng = null, botLog = null, config = null, stepGameSec = 0, baseTarget = null, localPressureDistM = 48, staleDriftSec = 86400 } = {}) {
    if (!body || body.dead) return;
    const cfg = resolveZombieCfg(config);
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const perception = perc || world;
    const isNight = Boolean(world.getTime?.()?.isNight);
    tickOpeningGuards(safeDt);
    body.stateTimeSec[body.state] = (body.stateTimeSec[body.state] || 0) + safeDt;
    const curTile = body.getTile(world);
    if (body.headsToBase && !body.baseReachedLogged) checkHordeBaseReached(body, world, curTile, botLog);
    const tileKey = `${curTile.tx},${curTile.tz}`;
    if (tileKey !== st.lastTileKey) { st.lastTileKey = tileKey; st.sameTileSec = 0; }
    else st.sameTileSec += safeDt;
    const seen = findVisibleSurvivor(body, survivors, perception, isNight, zombies);
    const rawNoise = st.heardNoise;
    st.heardNoise = null;
    const noise = (rawNoise && !(st.ignoreTargetTimer > 0 && rawNoise.source === st.ignoredTargetId)) ? rawNoise : null;
    // Idea 2: track how long a distant non-garrison WANDER zombie goes unseen/unheard by any survivor
    if (!body.isGarrison && stepGameSec > 0) {
      const nowGameSec = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0;
      const distGate = Math.max(15, Number(localPressureDistM) || 48);
      let nearOrSeen = Boolean(seen || noise || body.state !== 'WANDER' || body.subMode === 'INVESTIGATE' || body.headsToBase);
      if (!nearOrSeen && baseTarget && Math.hypot(body.x - baseTarget.x, body.z - baseTarget.z) <= distGate) nearOrSeen = true;
      if (!nearOrSeen && Array.isArray(survivors)) {
        for (const s of survivors) {
          if (!s || s.dead || s.escaped || s.hp <= 0) continue;
          if (Math.hypot(body.x - s.x, body.z - s.z) <= distGate) { nearOrSeen = true; break; }
          const zm = s.memory?.get?.(body.id);
          if (zm && Number.isFinite(zm.seenAt) && (nowGameSec - zm.seenAt) <= 180) { nearOrSeen = true; break; }
        }
      }
      body.staleWanderGameSec = nearOrSeen ? 0 : ((Number(body.staleWanderGameSec) || 0) + stepGameSec);
    }
    if (seen) {
      body.targetId = seen.id;
      st.lastSeen = { x: seen.x, z: seen.z };
      st.loseTimer = 0;
    } else if (noise && body.state !== 'WANDER') {
      st.lastSeen = { x: noise.x, z: noise.z };
      st.loseTimer = 0;
    }
    if (body.state === 'WANDER') {
      if (seen) {
        st.noticeTimer = cfg.noticeSec;
        body.clearPath();
        body.facePoint(seen.x, seen.z);
        setState(body, 'NOTICE', world, botLog, seen.id, null);
        return;
      }
      if (noise && !(noise.kind === 'shout' && countOtherChasers(zombies, body.id, noise.source) >= 2)) {
        const nTile = world.worldToTile(noise.x, noise.z);
        const mv = moveZombieTo(body, world, nTile, { adjacent: true });
        st.lastSeen = { x: noise.x, z: noise.z };
        setState(body, 'WANDER', world, botLog, noise.source, 'INVESTIGATE');
        if (!mv.ok) body.facePoint(noise.x, noise.z);
        return;
      }
      if (body.headsToBase) {
        if (checkHordeBaseReached(body, world, curTile, botLog)) { /* logged once */ }
        if (!body.path.length) {
          const bt = resolveBaseTile(body, world);
          if (bt) {
            const mv = moveZombieTo(body, world, bt, { adjacent: true });
            if (!mv.ok) {
              const hit = findOpeningOrBlocker(body, world, curTile, bt, st.failedOpenings);
              if (hit && hit.kind === 'opening') { enterOpening(body, world, botLog, hit.obj.id, { tx: hit.obj.tx, tz: hit.obj.tz }, hit.through, cfg); return; }
              if (hit && hit.kind === 'blocker') {
                st.barricadeId = hit.obj.id; st.approachTile = hit.approach; st.throughTile = hit.through; st.openingTile = { tx: hit.obj.tx, tz: hit.obj.tz }; st.attackTimer = 0;
                moveZombieTo(body, world, hit.approach); setState(body, 'BREAK_BARRICADE', world, botLog, hit.obj.id, null); return;
              }
            }
          }
        }
        const res = body.stepMovement(world, safeDt, cfg.walkSpeedMps);
        checkHordeBaseReached(body, world, body.getTile(world), botLog);
        if (res.arrived || res.blocked) {
          body.clearPath();
          if (body.subMode === 'INVESTIGATE') setState(body, 'WANDER', world, botLog, null, null);
        }
        return;
      }
      if (!body.path.length) {
        if (body.subMode === 'INVESTIGATE') setState(body, 'WANDER', world, botLog, null, null);
        const wantsDrift = !body.isGarrison && isNight && (Number(body.staleWanderGameSec) || 0) >= Math.max(3600, Number(staleDriftSec) || 86400);
        const driftTarget = wantsDrift ? (baseTarget || resolveBaseTile(body, world)) : null;
        const dest = (driftTarget && pickDriftTowardTile(body, world, driftTarget, rng)) || pickWanderTile(body, world, rng, cfg.wanderRadiusM);
        if (dest) moveZombieTo(body, world, dest);
      }
      const res = body.stepMovement(world, safeDt, cfg.walkSpeedMps);
      if (res.arrived || res.blocked) {
        body.clearPath();
        if (body.subMode === 'INVESTIGATE') setState(body, 'WANDER', world, botLog, null, null);
      }
      return;
    }
    if (body.state === 'NOTICE') {
      if (st.lastSeen) body.facePoint(st.lastSeen.x, st.lastSeen.z);
      st.noticeTimer -= safeDt;
      if (st.noticeTimer <= 0) {
        st.replanTimer = 0;
        setState(body, 'CHASE', world, botLog, body.targetId || 'target', null);
      }
      return;
    }
    if (body.state === 'LOSE_TARGET') {
      body.targetId = null;
      st.lastSeen = null;
      st.barricadeId = null;
      st.openingId = null;
      body.clearPath();
      setState(body, 'WANDER', world, botLog, null, null);
      return;
    }
    if (body.state === 'ATTACK') {
      const target = survivors.find((s) => s.id === body.targetId && !s.dead && !s.escaped && s.hp > 0) || seen;
      if (!target) { setState(body, 'LOSE_TARGET', world, botLog, null, null); return; }
      body.targetId = target.id;
      st.lastSeen = { x: target.x, z: target.z };
      const dist = Math.hypot(target.x - body.x, target.z - body.z);
      const clear = perception.hasLineOfSight({ x: body.x, z: body.z }, { x: target.x, z: target.z });
      if (dist > cfg.attackRangeM * 1.15 || !clear) {
        st.replanTimer = 0;
        setState(body, 'CHASE', world, botLog, target.id, null);
        return;
      }
      body.facePoint(target.x, target.z);
      st.attackTimer -= safeDt;
      if (st.attackTimer <= 0) {
        st.attackTimer = cfg.attackEverySec;
        biteSurvivor(body, target, world, config, botLog);
      }
      return;
    }
    if (body.state === 'BREAK_BARRICADE') {
      const blocker = st.barricadeId ? world.getObject(st.barricadeId) : null;
      if (!blocker || world.isWalkable(blocker.tx, blocker.tz, { mode: 'zombie' })) {
        enterOpening(body, world, botLog, st.barricadeId, blocker ? { tx: blocker.tx, tz: blocker.tz } : st.openingTile, st.throughTile, cfg);
        return;
      }
      if (st.lastSeen) {
        const tTile = world.worldToTile(st.lastSeen.x, st.lastSeen.z);
        if (world.findPath(curTile, tTile, { mode: 'zombie' })) {
          st.barricadeId = null;
          st.replanTimer = 0;
          setState(body, 'CHASE', world, botLog, body.targetId || 'target', null);
          return;
        }
      }
      if (!seen && !noise) {
        st.loseTimer += safeDt;
        if (st.loseTimer >= cfg.loseAfterSec * 2) { setState(body, 'LOSE_TARGET', world, botLog, null, null); return; }
      }
      const distToBlocker = Math.abs(curTile.tx - blocker.tx) + Math.abs(curTile.tz - blocker.tz);
      if (distToBlocker > 1) {
        if (!body.path.length && st.approachTile) {
          const mv = moveZombieTo(body, world, st.approachTile);
          if (!mv.ok) { setState(body, 'LOSE_TARGET', world, botLog, null, null); return; }
        }
        const mvStep = body.stepMovement(world, safeDt, cfg.chaseSpeedMps);
        if (mvStep.blocked) setState(body, 'LOSE_TARGET', world, botLog, null, null);
        return;
      }
      body.clearPath();
      body.facePoint(blocker.pose.x, blocker.pose.z);
      st.attackTimer -= safeDt;
      if (st.attackTimer <= 0) {
        st.attackTimer = cfg.attackEverySec;
        st.loseTimer = 0;
        const atk = attackBarricade(body, world, blocker.id, config);
        if (atk.broken || world.isWalkable(blocker.tx, blocker.tz, { mode: 'zombie' })) {
          enterOpening(body, world, botLog, blocker.id, { tx: blocker.tx, tz: blocker.tz }, st.throughTile, cfg);
        }
      }
      return;
    }
    if (body.state === 'ENTER_OPENING') {
      if (st.openingTile && !world.isWalkable(st.openingTile.tx, st.openingTile.tz, { mode: 'zombie' })) {
        st.barricadeId = st.openingId;
        st.attackTimer = 0;
        setState(body, 'BREAK_BARRICADE', world, botLog, st.openingId || 'barricade', null);
        return;
      }
      if (!st.throughTile) { failOpening(body, world, botLog, cfg); return; }
      if (curTile.tx === st.throughTile.tx && curTile.tz === st.throughTile.tz) {
        st.openingId = null;
        st.openingTile = null;
        st.throughTile = null;
        st.replanTimer = 0;
        if (!checkFlipGuard('ENTER_OPENING', 'CHASE', body, world, botLog, cfg)) {
          setState(body, 'CHASE', world, botLog, body.targetId || 'target', null);
        }
        return;
      }
      if (!body.path.length) {
        const mv = moveZombieTo(body, world, st.throughTile);
        if (!mv.ok) { failOpening(body, world, botLog, cfg); return; }
      }
      const res = body.stepMovement(world, safeDt, cfg.chaseSpeedMps);
      const afterTile = body.getTile(world);
      if (res.blocked || (res.arrived && (afterTile.tx !== st.throughTile.tx || afterTile.tz !== st.throughTile.tz))) {
        failOpening(body, world, botLog, cfg);
        return;
      }
      if (res.arrived) {
        st.openingId = null;
        st.openingTile = null;
        st.throughTile = null;
        st.replanTimer = 0;
        if (!checkFlipGuard('ENTER_OPENING', 'CHASE', body, world, botLog, cfg)) {
          setState(body, 'CHASE', world, botLog, body.targetId || 'target', null);
        }
      }
      return;
    }
    // === CHASE ===
    if (seen) {
      const dist = Math.hypot(seen.x - body.x, seen.z - body.z);
      if (dist <= cfg.attackRangeM && perception.hasLineOfSight({ x: body.x, z: body.z }, { x: seen.x, z: seen.z })) {
        body.clearPath();
        st.attackTimer = 0;
        setState(body, 'ATTACK', world, botLog, seen.id, null);
        return;
      }
    } else if (!noise) {
      st.loseTimer += safeDt;
      const lastD = st.lastSeen ? Math.hypot(st.lastSeen.x - body.x, st.lastSeen.z - body.z) : 0;
      if (st.loseTimer >= cfg.loseAfterSec || lastD > 32 || (lastD > 14 && countOtherChasers(zombies, body.id, body.targetId) >= 2)) { setState(body, 'LOSE_TARGET', world, botLog, null, null); return; }
    }
    if (st.sameTileSec >= 4.0) {
      st.sameTileSec = 0;
      setState(body, 'LOSE_TARGET', world, botLog, null, null);
      return;
    }
    st.replanTimer -= safeDt;
    if (!body.path.length || st.replanTimer <= 0) {
      st.replanTimer = cfg.replanSec;
      if (!st.lastSeen) { setState(body, 'LOSE_TARGET', world, botLog, null, null); return; }
      const tTile = world.worldToTile(st.lastSeen.x, st.lastSeen.z);
      let mv = moveZombieTo(body, world, tTile);
      if (!mv.ok) mv = moveZombieTo(body, world, tTile, { adjacent: true });
      if (!mv.ok) {
        const hit = findOpeningOrBlocker(body, world, curTile, tTile, st.failedOpenings);
        if (hit && hit.kind === 'opening') {
          enterOpening(body, world, botLog, hit.obj.id, { tx: hit.obj.tx, tz: hit.obj.tz }, hit.through, cfg);
          return;
        }
        if (hit && hit.kind === 'blocker') {
          st.barricadeId = hit.obj.id;
          st.approachTile = hit.approach;
          st.throughTile = hit.through;
          st.openingTile = { tx: hit.obj.tx, tz: hit.obj.tz };
          st.attackTimer = 0;
          moveZombieTo(body, world, hit.approach);
          setState(body, 'BREAK_BARRICADE', world, botLog, hit.obj.id, null);
          return;
        }
        setState(body, 'LOSE_TARGET', world, botLog, null, null);
        return;
      }
    }
    const stepRes = body.stepMovement(world, safeDt, cfg.chaseSpeedMps);
    if (stepRes.arrived && !seen) st.replanTimer = cfg.replanSec;
    else if (stepRes.blocked) st.replanTimer = 0;
  }
  return {
    tick,
    hearNoise,
    serialize: () => JSON.parse(JSON.stringify(st)),
    restore: (data) => { if (data && typeof data === 'object') { Object.assign(st, JSON.parse(JSON.stringify(data))); if (!st.failedOpenings) st.failedOpenings = {}; if (!Array.isArray(st.flipTimes)) st.flipTimes = []; } },
  };
}
