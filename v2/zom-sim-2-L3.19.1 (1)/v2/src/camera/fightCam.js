// === CINEMATIC_FIGHT_CAMERA ===
// Pure math fight camera for Story mode (NO Three.js, NO DOM, NO window).
// Outdoors: side-on perpendicular to bot->zombie line, looking at midpoint (y=0.95),
// distance = clamp(gap * 1.75 + 2.4, 4.8, 11.2), locked side (switches only if blocked
// & other side clear), rotates heights [0.7, 1.3, 2.4] across fights and locks per fight.
// Indoors (decided from fight midpoint ONLY): dollhouse height (~5.8 m) + clearest of
// 4 diagonal yaws locked for the fight. Holds 2 s real time after fight ends.
// Reuses v2 3D wall/roof checks (segmentHitsBox3D + clampCameraPosition) EVERY frame after smoothing.

import { stepCriticallyDamped, clampCameraPosition, findCollidingVolumes } from './cameraClamp.js';
import { isObstacleVolume, segmentHitsBox3D, findContainingBuilding } from './followCamMath.js';

export const DIAGONAL_YAWS = Object.freeze([Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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
    minDistM: 4.8, maxDistM: 11.2, gapMult: 1.75, gapAdd: 2.4, lookY: 0.95,
    smoothTime: Math.max(0.02, Number(fol.smoothTime ?? 0.12)),
    margin: Math.min(Math.max(0.15, Number(config?.camera?.clampMarginM ?? 0.3)), 0.25),
    fov: Math.max(30, Math.min(90, Number(fol.fov ?? 60))),
  };
}

// === FIND_FIGHT_PAIR (explicit fight target first, else nearest live zombie <= 5.5 m) ===
export function findFightPair(bot, zombies = [], botManager = null) {
  if (!bot || bot.dead || bot.hp <= 0 || !Array.isArray(zombies) || !zombies.length) return null;
  const aliveZ = zombies.filter((z) => z && !z.dead && z.hp > 0);
  if (!aliveZ.length) return null;
  const goal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(bot.id) : null;
  const targetId = (goal?.name === 'fight' && goal.targetId)
    ? goal.targetId : (bot.currentAction?.type === 'fight' ? bot.currentAction.targetId : null);
  if (targetId) {
    const exact = aliveZ.find((z) => z.id === targetId);
    if (exact) return { bot, zombie: exact, gap: Math.hypot(exact.x - bot.x, exact.z - bot.z) };
  }
  let nearest = null, nearestDist = Infinity, chaser = null, chaserDist = Infinity;
  for (const z of aliveZ) {
    const d = Math.hypot(z.x - bot.x, z.z - bot.z);
    if (d <= 5.5 && d < nearestDist) { nearestDist = d; nearest = z; }
    if (z.targetId === bot.id && (z.state === 'CHASE' || z.state === 'ATTACK' || z.state === 'BREAK_BARRICADE') && d <= 20 && d < chaserDist) {
      chaserDist = d; chaser = z;
    }
  }
  if (nearest) return { bot, zombie: nearest, gap: nearestDist };
  if (chaser && (goal?.name === 'fight' || chaserDist <= 8)) return { bot, zombie: chaser, gap: chaserDist };
  return null;
}

function rayMinHitT(ax, ay, az, bx, by, bz, volumes, margin) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  let bestT = 1.0;
  for (let i = 0; i < volumes.length; i += 1) {
    const hitT = segmentHitsBox3D(ax, ay, az, dx, dy, dz, volumes[i], margin);
    if (hitT !== null && hitT < bestT) bestT = hitT;
  }
  return bestT;
}

function evaluateOutdoorCandidate(mid, bot, zombie, perpX, perpZ, dist, height, obsVols, margin) {
  const cand = { x: mid.x + perpX * dist, y: height, z: mid.z + perpZ * dist };
  const midHitT = rayMinHitT(mid.x, mid.y, mid.z, cand.x, cand.y, cand.z, obsVols, margin);
  const botHitT = bot ? rayMinHitT(bot.x, mid.y, bot.z, cand.x, cand.y, cand.z, obsVols, margin * 0.5) : 1.0;
  const zHitT = zombie ? rayMinHitT(zombie.x, mid.y, zombie.z, cand.x, cand.y, cand.z, obsVols, margin * 0.5) : 1.0;
  const colCount = findCollidingVolumes(cand, obsVols, margin).length;
  return { cand, clear: midHitT >= 0.999 && botHitT >= 0.999 && zHitT >= 0.999 && colCount === 0, midHitT, colCount };
}

function pickIndoorDiagonalYaw(mid, bot, zombie, radius, height, allVolumes, otherObsVols, margin) {
  const wallVols = allVolumes.filter((v) => v && (v.kind === 'building_wall' || v.kind === 'army_wall'));
  let bestYaw = DIAGONAL_YAWS[0], bestScore = Infinity;
  for (const yaw of DIAGONAL_YAWS) {
    const cx = mid.x + Math.sin(yaw) * radius, cy = height, cz = mid.z + Math.cos(yaw) * radius;
    let score = 0;
    for (let i = 0; i < wallVols.length; i += 1) {
      const w = wallVols[i];
      if (bot && segmentHitsBox3D(bot.x, 0.95, bot.z, cx - bot.x, cy - 0.95, cz - bot.z, w, 0.05) !== null) score += 1;
      if (zombie && segmentHitsBox3D(zombie.x, 0.95, zombie.z, cx - zombie.x, cy - 0.95, cz - zombie.z, w, 0.05) !== null) score += 1;
    }
    score += findCollidingVolumes({ x: cx, y: cy, z: cz }, otherObsVols, margin).length * 20;
    const midHit = rayMinHitT(mid.x, mid.y, mid.z, cx, cy, cz, otherObsVols, margin);
    if (midHit < 0.999) score += (1 - midHit) * 12;
    if (score < bestScore) { bestScore = score; bestYaw = yaw; }
  }
  return bestYaw;
}

// Pulls camera forward along its own line toward lookAt before first wall hit; clamps out of any residual volume
function enforceWallSafePose(pos, lookAt, obsVols, margin, effMinY) {
  let x = Number(pos.x), y = Math.max(effMinY, Number(pos.y)), z = Number(pos.z), pulled = false;
  if (!obsVols.length) return { pos: { x, y, z }, pulled: false };
  const dx = x - lookAt.x, dy = y - lookAt.y, dz = z - lookAt.z;
  const segLen = Math.hypot(dx, dy, dz);
  const hitT = segLen > 0.05 ? rayMinHitT(lookAt.x, lookAt.y, lookAt.z, x, y, z, obsVols, margin) : 1.0;
  let curT = 1.0;
  if (hitT < 0.999) {
    curT = Math.max(0.12, hitT - Math.min(0.12, (margin + 0.12) / Math.max(segLen, 0.5)));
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
  return { pos: { x, y, z }, pulled };
}

// === CREATE_FIGHT_CAM ===
export function createFightCam(config = null, { rng = null } = {}) {
  const cfg = resolveFightCamConfig(config);
  const st = {
    active: false, holding: false, botId: null, zombieId: null,
    side: 1, heightRotateIdx: 0, lockedHeight: cfg.heightsM[0],
    lockedIndoor: false, lockedBuildingId: null, lockedIndoorYaw: null,
    lastFightActiveMs: -Infinity, lastLineUx: 1, lastLineUz: 0,
    lastZombieX: 0, lastZombieZ: 0, lastGap: 3.0, initialized: false,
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

    const pair = (!activeBot.dead && activeBot.hp > 0) ? findFightPair(activeBot, zombies, botManager) : null;
    if (pair) {
      const zmb = pair.zombie;
      const isNewFight = !st.active || st.botId !== activeBot.id;
      const mid = { x: (activeBot.x + zmb.x) * 0.5, y: cfg.lookY, z: (activeBot.z + zmb.z) * 0.5 };
      const dx = zmb.x - activeBot.x, dz = zmb.z - activeBot.z, dLen = Math.hypot(dx, dz);
      if (dLen > 0.05) { st.lastLineUx = dx / dLen; st.lastLineUz = dz / dLen; }
      else { const f = Number(activeBot.facing) || 0; st.lastLineUx = Math.sin(f); st.lastLineUz = Math.cos(f); }
      st.lastZombieX = zmb.x; st.lastZombieZ = zmb.z; st.lastGap = pair.gap;
      st.lastFightActiveMs = nowMs; st.holding = false; st.botId = activeBot.id; st.zombieId = zmb.id;

      if (isNewFight) {
        st.active = true; st.initialized = false;
        // Indoor/outdoor decided from FIGHT MIDPOINT ONLY & remembered for post-fight hold
        const indoorBldg = findContainingBuilding(mid, buildings, tileSizeM);
        st.lockedIndoor = Boolean(indoorBldg);
        st.lockedBuildingId = indoorBldg ? indoorBldg.id : null;
        const obsVols = volumes.filter((v) => !(st.lockedIndoor && st.lockedBuildingId && v.objectId === st.lockedBuildingId) && isObstacleVolume(v, true));
        if (st.lockedIndoor) {
          st.lockedHeight = cfg.indoorHeightM;
          const indR = clamp(pair.gap * 1.1 + 3.2, 4.2, cfg.indoorBackM);
          st.lockedIndoorYaw = pickIndoorDiagonalYaw(mid, activeBot, zmb, indR, st.lockedHeight, volumes, obsVols, cfg.margin);
        } else {
          st.lockedIndoorYaw = null;
          st.side = pickRandomSide(preferredSide);
          const dist = clamp(pair.gap * cfg.gapMult + cfg.gapAdd, cfg.minDistM, cfg.maxDistM);
          const baseIdx = st.heightRotateIdx % cfg.heightsM.length;
          st.heightRotateIdx = (baseIdx + 1) % cfg.heightsM.length;
          let chosenH = cfg.heightsM[baseIdx];
          for (let offset = 0; offset < cfg.heightsM.length; offset += 1) {
            const tryH = cfg.heightsM[(baseIdx + offset) % cfg.heightsM.length];
            const pxA = -st.lastLineUz * st.side, pzA = st.lastLineUx * st.side;
            if (evaluateOutdoorCandidate(mid, activeBot, zmb, pxA, pzA, dist, tryH, obsVols, cfg.margin).clear) { chosenH = tryH; break; }
            if (evaluateOutdoorCandidate(mid, activeBot, zmb, -pxA, -pzA, dist, tryH, obsVols, cfg.margin).clear) { chosenH = tryH; st.side = -st.side; break; }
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
    if (pair) {
      targetMidX = (activeBot.x + pair.zombie.x) * 0.5;
      targetMidZ = (activeBot.z + pair.zombie.z) * 0.5;
    } else {
      const heldFrac = clamp((nowMs - st.lastFightActiveMs) / Math.max(100, cfg.holdAfterRealSec * 1000), 0, 1);
      const deadMidX = (activeBot.x + st.lastZombieX) * 0.5, deadMidZ = (activeBot.z + st.lastZombieZ) * 0.5;
      targetMidX = deadMidX + (activeBot.x - deadMidX) * heldFrac;
      targetMidZ = deadMidZ + (activeBot.z - deadMidZ) * heldFrac;
    }
    const mid = { x: targetMidX, y: cfg.lookY, z: targetMidZ };
    const obsVols = volumes.filter((v) => !(st.lockedIndoor && st.lockedBuildingId && v.objectId === st.lockedBuildingId) && isObstacleVolume(v, true));
    const effMinY = Math.min(0.55, st.lockedHeight);
    let desiredPos, pulled = false;

    if (st.lockedIndoor) {
      const radius = clamp(st.lastGap * 1.1 + 3.2, 4.2, cfg.indoorBackM);
      const yaw = st.lockedIndoorYaw ?? DIAGONAL_YAWS[0];
      const safe = enforceWallSafePose({ x: mid.x + Math.sin(yaw) * radius, y: st.lockedHeight, z: mid.z + Math.cos(yaw) * radius }, mid, obsVols, cfg.margin, effMinY);
      desiredPos = safe.pos; pulled = safe.pulled;
    } else {
      const dist = clamp(st.lastGap * cfg.gapMult + cfg.gapAdd, cfg.minDistM, cfg.maxDistM);
      const px = -st.lastLineUz * st.side, pz = st.lastLineUx * st.side;
      const curEval = evaluateOutdoorCandidate(mid, activeBot, pair?.zombie || null, px, pz, dist, st.lockedHeight, obsVols, cfg.margin);
      if (!curEval.clear) {
        const oppEval = evaluateOutdoorCandidate(mid, activeBot, pair?.zombie || null, -px, -pz, dist, st.lockedHeight, obsVols, cfg.margin);
        if (oppEval.clear) { st.side = -st.side; desiredPos = oppEval.cand; }
        else {
          const bestCand = oppEval.midHitT > curEval.midHitT + 0.15 ? (st.side = -st.side, oppEval.cand) : curEval.cand;
          const safe = enforceWallSafePose(bestCand, mid, obsVols, cfg.margin, effMinY);
          desiredPos = safe.pos; pulled = safe.pulled;
        }
      } else desiredPos = curEval.cand;
    }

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

    // Clamp FINAL camera position EVERY frame AFTER smoothing
    const postSafe = enforceWallSafePose({ x: st.x, y: st.y, z: st.z }, { x: st.lookX, y: st.lookY, z: st.lookZ }, obsVols, cfg.margin, effMinY);
    st.x = postSafe.pos.x; st.y = postSafe.pos.y; st.z = postSafe.pos.z;
    if (postSafe.pulled) pulled = true;

    const holdLeftSec = st.holding ? Math.max(0, cfg.holdAfterRealSec - (nowMs - st.lastFightActiveMs) / 1000) : 0;
    const dbg = {
      active: true, holding: st.holding, holdLeftSec: Math.round(holdLeftSec * 10) / 10,
      side: st.side > 0 ? 'R' : 'L', sideSign: st.side, height: st.lockedHeight,
      indoors: st.lockedIndoor, buildingId: st.lockedBuildingId, yaw: st.lockedIndoorYaw,
      yawDeg: st.lockedIndoorYaw !== null ? Math.round((st.lockedIndoorYaw * 180) / Math.PI) : null,
      pulled, botId: st.botId, zombieId: st.zombieId,
    };
    st.lastDebug = dbg;
    return {
      pos: { x: st.x, y: st.y, z: st.z }, lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
      indoors: st.lockedIndoor, buildingId: st.lockedBuildingId,
      side: st.side, height: st.lockedHeight, yaw: st.lockedIndoorYaw, pulled, holding: st.holding, active: true, debug: dbg,
    };
  }

  function formatDebugText() {
    const d = st.lastDebug;
    if (!st.active || !d) return '';
    return `FIGHT CAM | side:${d.side} | h:${d.height.toFixed(1)}m | ${d.indoors ? `indoor(${d.yawDeg}°)` : 'outdoor'} | pull:${d.pulled ? 'yes' : 'no'}${d.holding ? ` | hold:${d.holdLeftSec.toFixed(1)}s` : ''}`;
  }

  return { step, stop, isActive: () => st.active, isHolding, getBotId: () => st.botId, getDebugInfo: () => (st.lastDebug ? { ...st.lastDebug } : null), formatDebugText };
}
