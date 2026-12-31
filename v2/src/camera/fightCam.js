// === CINEMATIC_FIGHT_CAMERA ===
// Pure math multi-subject chase & fight camera for Story mode (NO Three.js, NO DOM, NO window).
// - Starts early on incoming zombie chases (<= 14 m) so clips catch the zombie running BEFORE the first shot,
//   then smoothly flows into the dynamic multi-fighter shot without cutting away.
// - Frames 2+ subjects (fighting bot + all nearby engaged zombies + allied bots) using bounding midpoint & span.
// - Outdoors: perpendicular side-on angle with rotating heights [0.7, 1.3, 2.4] (locked per fight),
//   close-range axis lock + damped axis/span so melee circling never swings the camera.
// - Indoors: 5.8 m dollhouse height + locked clearest of 4 diagonal yaws + doorway hysteresis.
// - Holds 2 s real time after combat ends. Reuses v2 3D wall/roof checks BEFORE & AFTER smoothing.

import { stepCriticallyDamped, clampCameraPosition, isPointInsideVolume, findCollidingVolumes } from './cameraClamp.js';
import { isObstacleVolume, belongsToBuilding, segmentHitsBox3D, findContainingBuilding, backoffT } from './followCamMath.js';

export const DIAGONAL_YAWS = Object.freeze([Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function wrapAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function resolveFightCamConfig(config = null) {
  const f = config?.camera?.fight || {};
  const fol = config?.camera?.follow || {};
  const dh = fol.indoorDollhouse || {};
  const rawH = Array.isArray(f.heightsM) ? f.heightsM.map(Number).filter((n) => Number.isFinite(n) && n > 0.2) : [];
  return {
    heightsM: rawH.length ? rawH : [0.7, 1.3, 2.4],
    holdAfterRealSec: Math.max(0.2, Number(f.holdAfterRealSec ?? 2.0)),
    indoorHeightM: Math.max(3.0, Number(f.indoorHeightM ?? 5.8)),
    indoorBackM: Math.max(3.5, Number(dh.backM ?? 5.8)),
    chaseEngageM: Math.max(6.0, Number(f.chaseEngageM ?? 14.0)),
    orbitAmpRad: Math.max(0, Math.min(0.28, Number(f.orbitAmpRad ?? 0.14))),
    orbitSpeedRad: Math.max(0.05, Number(f.orbitSpeedRad ?? 0.26)),
    axisLockDistM: Math.max(1.0, Number(f.axisLockDistM ?? 2.0)),
    axisDampDistM: Math.max(2.0, Number(f.axisDampDistM ?? 3.0)),
    axisSmoothTime: Math.max(0.25, Number(f.axisSmoothTime ?? 0.75)),
    spanSmoothTime: Math.max(0.15, Number(f.spanSmoothTime ?? 0.35)),
    sideFlipCooldownMs: Math.max(1500, Number(f.sideFlipCooldownMs ?? 4000)),
    minDistM: 4.8, maxDistM: 13.5, gapMult: 1.75, gapAdd: 2.4, lookY: 0.95,
    smoothTime: Math.max(0.22, Number(f.smoothTime ?? 0.26)),
    margin: Math.min(Math.max(0.15, Number(config?.camera?.clampMarginM ?? 0.3)), 0.25),
    fov: Math.max(30, Math.min(90, Number(fol.fov ?? 60))),
  };
}

// === FIND_FIGHT_PAIR (explicit target, melee <= 5.5 m, OR incoming chaser <= chaseEngageM) ===
export function findFightPair(bot, zombies = [], botManager = null, config = null) {
  if (!bot || bot.dead || bot.hp <= 0 || !Array.isArray(zombies) || !zombies.length) return null;
  const aliveZ = zombies.filter((z) => z && !z.dead && z.hp > 0);
  if (!aliveZ.length) return null;
  const engageM = Math.max(6.0, Number(config?.camera?.fight?.chaseEngageM ?? 14.0));
  const goal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(bot.id) : null;
  const targetId = (goal?.name === 'fight' && goal.targetId)
    ? goal.targetId : (bot.currentAction?.type === 'fight' ? bot.currentAction.targetId : null);
  if (targetId) {
    const exact = aliveZ.find((z) => z.id === targetId);
    if (exact) return { bot, zombie: exact, gap: Math.hypot(exact.x - bot.x, exact.z - bot.z), phase: 'fight' };
  }
  let nearest = null, nearestDist = Infinity, chaser = null, chaserDist = Infinity;
  for (const z of aliveZ) {
    const d = Math.hypot(z.x - bot.x, z.z - bot.z);
    if (d <= 5.5 && d < nearestDist) { nearestDist = d; nearest = z; }
    if (z.targetId === bot.id && (z.state === 'CHASE' || z.state === 'ATTACK' || z.state === 'BREAK_BARRICADE') && d <= engageM && d < chaserDist) {
      chaserDist = d; chaser = z;
    }
  }
  if (nearest) return { bot, zombie: nearest, gap: nearestDist, phase: 'fight' };
  if (chaser) return { bot, zombie: chaser, gap: chaserDist, phase: chaserDist <= 5.5 ? 'fight' : 'chase' };
  return null;
}

// Collects all nearby fighters (bot + primary zombie + extra close zombies/allies) so camera frames the whole group
export function collectFightCluster(bot, primaryZombie, bots = [], zombies = []) {
  const subjects = [bot, primaryZombie];
  const midX = (bot.x + primaryZombie.x) * 0.5;
  const midZ = (bot.z + primaryZombie.z) * 0.5;
  const clusterRadius = Math.max(7.5, Math.hypot(primaryZombie.x - bot.x, primaryZombie.z - bot.z) * 0.7 + 4.0);
  if (Array.isArray(zombies)) {
    for (const z of zombies) {
      if (!z || z.dead || z.hp <= 0 || z.id === primaryZombie.id) continue;
      if (Math.hypot(z.x - midX, z.z - midZ) <= clusterRadius && Math.hypot(z.x - bot.x, z.z - bot.z) <= 10.5) {
        subjects.push(z);
        if (subjects.length >= 6) break;
      }
    }
  }
  if (Array.isArray(bots)) {
    for (const b of bots) {
      if (!b || b.dead || b.hp <= 0 || b.id === bot.id) continue;
      if (Math.hypot(b.x - midX, b.z - midZ) <= Math.min(7.5, clusterRadius)) {
        subjects.push(b);
        if (subjects.length >= 7) break;
      }
    }
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of subjects) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
  }
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const span = Math.max(Math.hypot(primaryZombie.x - bot.x, primaryZombie.z - bot.z), Math.hypot(maxX - minX, maxZ - minZ));
  return { subjects, cx, cz, span };
}

function rayMinHitT(ax, ay, az, bx, by, bz, volumes, margin) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  let bestT = 1.0;
  for (let i = 0; i < volumes.length; i += 1) {
    if (volumes[i]?.kind === 'streetlamp') continue;
    const hitT = segmentHitsBox3D(ax, ay, az, dx, dy, dz, volumes[i], margin);
    if (hitT !== null && hitT < bestT) bestT = hitT;
  }
  return bestT;
}

function evaluateOutdoorCandidate(mid, subjects, perpX, perpZ, dist, height, obsVols, margin) {
  const cand = { x: mid.x + perpX * dist, y: height, z: mid.z + perpZ * dist };
  const midHitT = rayMinHitT(mid.x, mid.y, mid.z, cand.x, cand.y, cand.z, obsVols, margin);
  let subjClear = true;
  for (let i = 0; i < subjects.length; i += 1) {
    const s = subjects[i];
    if (!s) continue;
    if (rayMinHitT(s.x, mid.y, s.z, cand.x, cand.y, cand.z, obsVols, margin * 0.5) < 0.999) {
      subjClear = false;
      break;
    }
  }
  const colCount = findCollidingVolumes(cand, obsVols, margin).length;
  return { cand, clear: midHitT >= 0.999 && subjClear && colCount === 0, midHitT, colCount };
}

function pickIndoorDiagonalYaw(mid, subjects, radius, height, allVolumes, otherObsVols, margin) {
  const wallVols = allVolumes.filter((v) => v && (v.kind === 'building_wall' || v.kind === 'building_upper_wall' || v.kind === 'army_wall'));
  let bestYaw = DIAGONAL_YAWS[0], bestScore = Infinity;
  for (const yaw of DIAGONAL_YAWS) {
    const cx = mid.x + Math.sin(yaw) * radius, cy = height, cz = mid.z + Math.cos(yaw) * radius;
    let score = 0;
    for (let i = 0; i < wallVols.length; i += 1) {
      const w = wallVols[i];
      for (let j = 0; j < subjects.length; j += 1) {
        const s = subjects[j];
        if (s && segmentHitsBox3D(s.x, 0.95, s.z, cx - s.x, cy - 0.95, cz - s.z, w, 0.05) !== null) score += 1;
      }
    }
    score += findCollidingVolumes({ x: cx, y: cy, z: cz }, otherObsVols, margin).length * 20;
    const midHit = rayMinHitT(mid.x, mid.y, mid.z, cx, cy, cz, otherObsVols, margin);
    if (midHit < 0.999) score += (1 - midHit) * 12;
    if (score < bestScore) { bestScore = score; bestYaw = yaw; }
  }
  return bestYaw;
}

export function enforceWallSafePose(pos, lookAt, obsVols, margin, effMinY) {
  let x = Number(pos.x), y = Math.max(effMinY, Number(pos.y)), z = Number(pos.z), pulled = false;
  if (!obsVols.length) return { pos: { x, y, z }, pulled: false };
  const dx = x - lookAt.x, dy = y - lookAt.y, dz = z - lookAt.z;
  const segLen = Math.hypot(dx, dy, dz);
  const hitT = segLen > 0.05 ? rayMinHitT(lookAt.x, lookAt.y, lookAt.z, x, y, z, obsVols, margin) : 1.0;
  let curT = 1.0;
  if (hitT < 0.999) {
    curT = backoffT(hitT, segLen);
    x = lookAt.x + dx * curT; y = Math.max(effMinY, lookAt.y + dy * curT); z = lookAt.z + dz * curT;
    pulled = true;
  }
  for (let step = 0; step < 6 && curT > 0.15; step += 1) {
    if (findCollidingVolumes({ x, y, z }, obsVols, margin).length === 0) break;
    curT = Math.max(0.12, curT - 0.12);
    x = lookAt.x + dx * curT; y = Math.max(effMinY, lookAt.y + dy * curT); z = lookAt.z + dz * curT;
    pulled = true;
  }
  if (findCollidingVolumes({ x, y, z }, obsVols, margin).length > 0) {
    const safe = clampCameraPosition({ x, y, z }, lookAt, obsVols, { margin, minY: effMinY });
    x = safe.x; y = safe.y; z = safe.z; pulled = true;
  }
  if (findCollidingVolumes({ x, y, z }, obsVols, 0).length > 0) {
    const safe2 = clampCameraPosition({ x, y, z }, lookAt, obsVols, { margin: margin + 0.05, minY: effMinY });
    x = safe2.x; y = safe2.y; z = safe2.z; pulled = true;
  }
  // Wrong-side push: if a clamp put the camera past a thin wall, pull back toward the look target
  if (pulled && segLen > 0.05) {
    const reT = rayMinHitT(lookAt.x, lookAt.y, lookAt.z, x, y, z, obsVols, margin);
    if (reT < 0.999) {
      const t = backoffT(reT, Math.hypot(x - lookAt.x, y - lookAt.y, z - lookAt.z));
      const rx = lookAt.x + (x - lookAt.x) * t, ry = Math.max(effMinY, lookAt.y + (y - lookAt.y) * t), rz = lookAt.z + (z - lookAt.z) * t;
      // Only accept if the pulled spot is itself clear (don't undo a lift above a roof)
      if (findCollidingVolumes({ x: rx, y: ry, z: rz }, obsVols, margin).length === 0) { x = rx; y = ry; z = rz; }
    }
  }
  return { pos: { x, y, z }, pulled };
}

function pushClearOfZombies(pos, lookAt, zombies, lockedIndoor, obsVols, margin, effMinY) {
  let x = pos.x, y = pos.y, z = pos.z, moved = false;
  if (!lockedIndoor && y < 2.15 && Array.isArray(zombies)) {
    for (const zm of zombies) {
      if (!zm || zm.dead || zm.hp <= 0 || !Number.isFinite(zm.x) || !Number.isFinite(zm.z)) continue;
      const bx = x - zm.x, bz = z - zm.z, d = Math.hypot(bx, bz);
      if (d < 0.75) {
        const ux = d > 0.02 ? bx / d : 1, uz = d > 0.02 ? bz / d : 0;
        const cand = enforceWallSafePose({ x: zm.x + ux * 0.75, y, z: zm.z + uz * 0.75 }, lookAt, obsVols, margin, effMinY);
        x = cand.pos.x; y = cand.pos.y; z = cand.pos.z; moved = true;
      }
    }
  }
  return { pos: { x, y, z }, moved };
}

function buildingOutsideDist(pt, b) {
  if (!pt || !b) return Infinity;
  const dx = pt.x < b.minX ? (b.minX - pt.x) : (pt.x > b.maxX ? (pt.x - b.maxX) : 0);
  const dz = pt.z < b.minZ ? (b.minZ - pt.z) : (pt.z > b.maxZ ? (pt.z - b.maxZ) : 0);
  return Math.hypot(dx, dz);
}

// === CREATE_FIGHT_CAM ===
export function createFightCam(config = null, { rng = null } = {}) {
  const cfg = resolveFightCamConfig(config);
  const st = {
    active: false, holding: false, botId: null, zombieId: null, phase: 'fight',
    side: 1, heightRotateIdx: 0, lockedHeight: cfg.heightsM[0],
    lockedIndoor: false, lockedBuildingId: null, lockedBuildingBounds: null, lockedIndoorYaw: null,
    fightStartMs: 0, lastFightActiveMs: -Infinity, lastSideFlipMs: -Infinity, indoorSwitchMs: 0,
    lineAngle: Math.PI * 0.5, lineAngleVel: 0, lastLineUx: 1, lastLineUz: 0,
    lastZombieX: 0, lastZombieZ: 0, lastSpan: 3.0, smoothSpan: 3.0, smoothSpanVel: 0,
    subjectCount: 2, initialized: false,
    x: 0, xVel: 0, y: cfg.heightsM[0], yVel: 0, z: 0, zVel: 0,
    lookX: 0, lookXVel: 0, lookY: cfg.lookY, lookYVel: 0, lookZ: 0, lookZVel: 0,
    lastDebug: null,
  };

  function pickRandomSide(preferredSide) {
    if (preferredSide === 1 || preferredSide === -1) return preferredSide;
    return (rng && typeof rng.next === 'function' ? rng.next() : Math.random()) < 0.5 ? 1 : -1;
  }

  function stop() {
    st.active = false; st.holding = false; st.botId = null; st.zombieId = null;
    st.lockedBuildingBounds = null;
    st.initialized = false; st.lastDebug = null;
  }

  function isHolding(nowMs = 0) {
    return st.active && st.holding && (nowMs - st.lastFightActiveMs) <= cfg.holdAfterRealSec * 1000;
  }

  function step(dt, {
    nowMs = 0, bot = null, bots = [], zombies = [], botManager = null,
    volumes = [], buildings = [], tileSizeM = 2, preferredSide = null,
  } = {}) {
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const activeBot = bot || (st.botId ? bots.find((b) => b && b.id === st.botId) : null);
    if (!activeBot) { stop(); return null; }

    const pair = (!activeBot.dead && activeBot.hp > 0) ? findFightPair(activeBot, zombies, botManager, config) : null;
    let cluster = null;

    if (pair) {
      const zmb = pair.zombie;
      cluster = collectFightCluster(activeBot, zmb, bots, zombies);
      const isNewFight = !st.active || st.botId !== activeBot.id;
      const mid = { x: cluster.cx, y: cfg.lookY, z: cluster.cz };
      const dx = zmb.x - activeBot.x, dz = zmb.z - activeBot.z, dLen = Math.hypot(dx, dz);
      const rawAngle = dLen > 0.05 ? Math.atan2(dx, dz) : (Number(activeBot.facing) || 0);

      if (isNewFight) {
        st.lineAngle = rawAngle;
        st.lineAngleVel = 0;
        st.smoothSpan = cluster.span;
        st.smoothSpanVel = 0;
      } else {
        // Close-range melee axis lock: freeze below axisLockDistM so circling zombies never spin the camera
        if (dLen >= cfg.axisLockDistM) {
          const isMidBand = dLen < cfg.axisDampDistM;
          const aSmooth = isMidBand ? cfg.axisSmoothTime * 2.0 : cfg.axisSmoothTime;
          const maxRate = isMidBand ? 0.45 : 0.9;
          const targetAng = st.lineAngle + wrapAngleDelta(rawAngle - st.lineAngle);
          const na = stepCriticallyDamped(st.lineAngle, st.lineAngleVel, targetAng, aSmooth, safeDt);
          const delta = na.value - st.lineAngle;
          const cap = maxRate * safeDt;
          if (safeDt > 0 && Math.abs(delta) > cap) {
            st.lineAngle += Math.sign(delta) * cap;
            st.lineAngleVel = Math.sign(delta) * maxRate;
          } else {
            st.lineAngle = na.value;
            st.lineAngleVel = na.velocity;
          }
        } else {
          st.lineAngleVel = 0;
        }
        const ns = stepCriticallyDamped(st.smoothSpan, st.smoothSpanVel, cluster.span, cfg.spanSmoothTime, safeDt);
        st.smoothSpan = ns.value;
        st.smoothSpanVel = ns.velocity;
      }

      st.lastLineUx = Math.sin(st.lineAngle);
      st.lastLineUz = Math.cos(st.lineAngle);
      st.lastZombieX = zmb.x; st.lastZombieZ = zmb.z; st.lastSpan = st.smoothSpan;
      st.subjectCount = cluster.subjects.length; st.phase = pair.phase;
      st.lastFightActiveMs = nowMs; st.holding = false; st.botId = activeBot.id; st.zombieId = zmb.id;

      const liveIndoorBldg = findContainingBuilding(activeBot, buildings, tileSizeM);
      let liveIsIndoor = Boolean(liveIndoorBldg);
      // Doorway spatial hysteresis: keep indoor mode if bot is barely on the threshold (< 0.45 m outside)
      if (!isNewFight && st.lockedIndoor && !liveIsIndoor && st.lockedBuildingBounds) {
        if (buildingOutsideDist(activeBot, st.lockedBuildingBounds) < 0.45) liveIsIndoor = true;
      }
      const indoorChanged = !isNewFight && liveIsIndoor !== st.lockedIndoor && (nowMs - (st.indoorSwitchMs || 0)) >= 1000;
      if (isNewFight || indoorChanged) {
        if (isNewFight) { st.active = true; st.initialized = false; st.fightStartMs = nowMs; }
        st.indoorSwitchMs = nowMs;
        st.lockedIndoor = liveIsIndoor;
        st.lockedBuildingId = liveIsIndoor ? (liveIndoorBldg?.id || st.lockedBuildingId) : null;
        st.lockedBuildingBounds = liveIsIndoor ? (liveIndoorBldg || st.lockedBuildingBounds) : null;
        const obsVols = volumes.filter((v) => !(st.lockedIndoor && belongsToBuilding(v, st.lockedBuildingId)) && isObstacleVolume(v, true));
        if (st.lockedIndoor) {
          st.lockedHeight = cfg.indoorHeightM;
          const indR = clamp(st.smoothSpan * 1.15 + 3.2, 4.2, Math.max(cfg.indoorBackM, 7.6));
          st.lockedIndoorYaw = pickIndoorDiagonalYaw(mid, cluster.subjects, indR, st.lockedHeight, volumes, obsVols, cfg.margin);
        } else {
          st.lockedIndoorYaw = null;
          st.side = pickRandomSide(preferredSide);
          const dist = clamp(st.smoothSpan * cfg.gapMult + cfg.gapAdd, cfg.minDistM, cfg.maxDistM);
          const baseIdx = st.heightRotateIdx % cfg.heightsM.length;
          st.heightRotateIdx = (baseIdx + 1) % cfg.heightsM.length;
          let chosenH = cfg.heightsM[baseIdx];
          for (let offset = 0; offset < cfg.heightsM.length; offset += 1) {
            const tryH = cfg.heightsM[(baseIdx + offset) % cfg.heightsM.length];
            const pxA = -st.lastLineUz * st.side, pzA = st.lastLineUx * st.side;
            if (evaluateOutdoorCandidate(mid, cluster.subjects, pxA, pzA, dist, tryH, obsVols, cfg.margin).clear) { chosenH = tryH; break; }
            if (evaluateOutdoorCandidate(mid, cluster.subjects, -pxA, -pzA, dist, tryH, obsVols, cfg.margin).clear) { chosenH = tryH; st.side = -st.side; break; }
          }
          st.lockedHeight = chosenH;
        }
      }
    } else {
      if (!st.active) return null;
      if ((nowMs - st.lastFightActiveMs) / 1000 > cfg.holdAfterRealSec) { stop(); return null; }
      st.holding = true;
    }

    let targetMidX, targetMidZ;
    if (pair && cluster) {
      // During incoming chase (gap > 5.5 m), lead slightly toward the running zombie so camera tracks the charge
      const chaseLead = pair.phase === 'chase' ? clamp((pair.gap - 5.5) / 16, 0, 0.22) : 0;
      targetMidX = cluster.cx + (pair.zombie.x - cluster.cx) * chaseLead;
      targetMidZ = cluster.cz + (pair.zombie.z - cluster.cz) * chaseLead;
    } else {
      const heldFrac = clamp((nowMs - st.lastFightActiveMs) / Math.max(100, cfg.holdAfterRealSec * 1000), 0, 1);
      const deadMidX = (activeBot.x + st.lastZombieX) * 0.5, deadMidZ = (activeBot.z + st.lastZombieZ) * 0.5;
      targetMidX = deadMidX + (activeBot.x - deadMidX) * heldFrac;
      targetMidZ = deadMidZ + (activeBot.z - deadMidZ) * heldFrac;
    }
    const mid = { x: targetMidX, y: cfg.lookY, z: targetMidZ };
    const obsVols = volumes.filter((v) => !(st.lockedIndoor && belongsToBuilding(v, st.lockedBuildingId)) && isObstacleVolume(v, true));
    const ownGroundWalls = (st.lockedIndoor && st.lockedBuildingId)
      ? volumes.filter((v) => v && v.kind === 'building_wall' && v.objectId === st.lockedBuildingId)
      : [];
    const effMinY = Math.min(0.55, st.lockedHeight);
    let desiredPos, pulled = false;

    if (st.lockedIndoor) {
      const radius = clamp(st.lastSpan * 1.15 + 3.2, 4.2, Math.max(cfg.indoorBackM, 7.6));
      const yaw = st.lockedIndoorYaw ?? DIAGONAL_YAWS[0];
      const safe = enforceWallSafePose({ x: mid.x + Math.sin(yaw) * radius, y: st.lockedHeight, z: mid.z + Math.cos(yaw) * radius }, mid, obsVols, cfg.margin, effMinY);
      desiredPos = safe.pos; pulled = safe.pulled;
    } else {
      const dist = clamp(st.lastSpan * cfg.gapMult + cfg.gapAdd, cfg.minDistM, cfg.maxDistM);
      const elapsedSec = Math.max(0, (nowMs - st.fightStartMs) / 1000);
      // Starts strictly perpendicular at t=0, then gently arcs horizontally for cinematic motion
      const arcAng = elapsedSec > 0.25 ? Math.sin((elapsedSec - 0.25) * cfg.orbitSpeedRad) * cfg.orbitAmpRad : 0;
      const basePx = -st.lastLineUz * st.side, basePz = st.lastLineUx * st.side;
      const cosA = Math.cos(arcAng), sinA = Math.sin(arcAng);
      const px = basePx * cosA - basePz * sinA, pz = basePx * sinA + basePz * cosA;
      const checkSubj = cluster ? cluster.subjects : [activeBot];
      const curEval = evaluateOutdoorCandidate(mid, checkSubj, px, pz, dist, st.lockedHeight, obsVols, cfg.margin);
      const canFlip = !st.initialized || (nowMs - st.lastSideFlipMs) >= cfg.sideFlipCooldownMs;
      if (!curEval.clear) {
        const oppEval = canFlip ? evaluateOutdoorCandidate(mid, checkSubj, -basePx, -basePz, dist, st.lockedHeight, obsVols, cfg.margin) : null;
        if (oppEval && oppEval.clear) { st.side = -st.side; st.lastSideFlipMs = nowMs; desiredPos = oppEval.cand; }
        else {
          const flipOpp = Boolean(oppEval && oppEval.midHitT > curEval.midHitT + 0.2);
          if (flipOpp) { st.side = -st.side; st.lastSideFlipMs = nowMs; }
          const safe = enforceWallSafePose(flipOpp ? oppEval.cand : curEval.cand, mid, obsVols, cfg.margin, effMinY);
          desiredPos = safe.pos; pulled = safe.pulled;
        }
      } else desiredPos = curEval.cand;
    }

    // Pre-smooth zombie clearance so spring does not accelerate into a zombie and snap back every frame
    const preZ = pushClearOfZombies(desiredPos, mid, zombies, st.lockedIndoor, obsVols, cfg.margin, effMinY);
    desiredPos = preZ.pos;

    if (!st.initialized) {
      st.x = desiredPos.x; st.y = desiredPos.y; st.z = desiredPos.z; st.xVel = st.yVel = st.zVel = 0;
      st.lookX = mid.x; st.lookY = mid.y; st.lookZ = mid.z; st.lookXVel = st.lookYVel = st.lookZVel = 0;
      st.initialized = true;
    } else {
      const nx = stepCriticallyDamped(st.x, st.xVel, desiredPos.x, cfg.smoothTime, safeDt);
      const ny = stepCriticallyDamped(st.y, st.yVel, desiredPos.y, cfg.smoothTime, safeDt);
      const nz = stepCriticallyDamped(st.z, st.zVel, desiredPos.z, cfg.smoothTime, safeDt);
      st.x = nx.value; st.xVel = nx.velocity; st.y = ny.value; st.yVel = ny.velocity; st.z = nz.value; st.zVel = nz.velocity;
      const lx = stepCriticallyDamped(st.lookX, st.lookXVel, mid.x, cfg.smoothTime, safeDt);
      const ly = stepCriticallyDamped(st.lookY, st.lookYVel, mid.y, cfg.smoothTime, safeDt);
      const lz = stepCriticallyDamped(st.lookZ, st.lookZVel, mid.z, cfg.smoothTime, safeDt);
      st.lookX = lx.value; st.lookXVel = lx.velocity; st.lookY = ly.value; st.lookYVel = ly.velocity; st.lookZ = lz.value; st.lookZVel = lz.velocity;
    }

    // Post-smoothing 3D wall/roof clamp EVERY frame
    const postSafe = enforceWallSafePose({ x: st.x, y: st.y, z: st.z }, { x: st.lookX, y: st.lookY, z: st.lookZ }, obsVols, cfg.margin, effMinY);
    st.x = postSafe.pos.x; st.y = postSafe.pos.y; st.z = postSafe.pos.z;
    if (postSafe.pulled) pulled = true;
    let moved = postSafe.pulled;
    // Own-building ground-floor wall lift safeguard if transitioning into indoor dollhouse
    if (ownGroundWalls.length) {
      for (let i = 0; i < ownGroundWalls.length; i += 1) {
        if (isPointInsideVolume({ x: st.x, y: st.y, z: st.z }, ownGroundWalls[i], cfg.margin)) {
          st.y = Math.max(effMinY, st.y, ownGroundWalls[i].maxY + cfg.margin + 0.05);
          moved = true;
        }
      }
    }
    // Keep camera clear of zombies standing between it and the bot (low outdoor camera only)
    const postZ = pushClearOfZombies({ x: st.x, y: st.y, z: st.z }, { x: st.lookX, y: st.lookY, z: st.lookZ }, zombies, st.lockedIndoor, obsVols, cfg.margin, effMinY);
    if (postZ.moved) { st.x = postZ.pos.x; st.y = postZ.pos.y; st.z = postZ.pos.z; moved = true; }
    if (moved) { st.xVel = 0; st.yVel = 0; st.zVel = 0; }

    const holdLeftSec = st.holding ? Math.max(0, cfg.holdAfterRealSec - (nowMs - st.lastFightActiveMs) / 1000) : 0;
    const dbg = {
      active: true, holding: st.holding, holdLeftSec: Math.round(holdLeftSec * 10) / 10,
      phase: st.phase, subjects: st.subjectCount, side: st.side > 0 ? 'R' : 'L', sideSign: st.side,
      height: st.lockedHeight, indoors: st.lockedIndoor, buildingId: st.lockedBuildingId,
      yaw: st.lockedIndoorYaw, yawDeg: st.lockedIndoorYaw !== null ? Math.round((st.lockedIndoorYaw * 180) / Math.PI) : null,
      pulled, botId: st.botId, zombieId: st.zombieId,
    };
    st.lastDebug = dbg;
    return {
      pos: { x: st.x, y: st.y, z: st.z }, lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
      indoors: st.lockedIndoor, buildingId: st.lockedBuildingId, side: st.side, height: st.lockedHeight,
      yaw: st.lockedIndoorYaw, pulled, holding: st.holding, phase: st.phase, subjectCount: st.subjectCount, active: true, debug: dbg,
    };
  }

  function formatDebugText() {
    const d = st.lastDebug;
    if (!st.active || !d) return '';
    return `FIGHT CAM (${d.phase}, ${d.subjects} subj) | side:${d.side} | h:${d.height.toFixed(1)}m | ${d.indoors ? `indoor(${d.yawDeg}°)` : 'outdoor'} | pull:${d.pulled ? 'yes' : 'no'}${d.holding ? ` | hold:${d.holdLeftSec.toFixed(1)}s` : ''}`;
  }

  return { step, stop, isActive: () => st.active, isHolding, getBotId: () => st.botId, getDebugInfo: () => (st.lastDebug ? { ...st.lastDebug } : null), formatDebugText };
}
