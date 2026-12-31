// === STORY_SHOTS ===
// Pure math multi-subject & cinematic Story Mode shots (NO Three.js, NO DOM, NO window):
// - twoShot: frames 2+ talking/meeting survivors side-on with rotating low/eye/high heights + indoor dollhouse.
// - helicopter: wide swaying shot framing helipad, helicopter altitude, and nearby boarding survivors.
// - nightBaseWide: slow high orbit around home base when all living survivors are asleep/resting indoors at night.
// Every shot enforces v2's 3D wall/roof clamp (enforceWallSafePose) AFTER smoothing.

import { stepCriticallyDamped, findCollidingVolumes } from './cameraClamp.js';
import { isObstacleVolume, belongsToBuilding, segmentHitsBox3D, findContainingBuilding } from './followCamMath.js';
import { DIAGONAL_YAWS, enforceWallSafePose } from './fightCam.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function wrapAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function resolveStoryShotsConfig(config = null) {
  const ss = config?.camera?.storyShots || {};
  const fol = config?.camera?.follow || {};
  const rawTwoH = Array.isArray(ss.twoShotHeightsM) ? ss.twoShotHeightsM.map(Number).filter((n) => Number.isFinite(n) && n > 0.3) : [];
  return {
    twoShotHeightsM: rawTwoH.length ? rawTwoH : [1.1, 1.55, 2.35],
    indoorHeightM: Math.max(3.5, Number(ss.indoorHeightM ?? config?.camera?.fight?.indoorHeightM ?? 5.8)),
    nightOrbitRadiusM: Math.max(10, Number(ss.nightOrbitRadiusM ?? 22.0)),
    nightOrbitHeightM: Math.max(8, Number(ss.nightOrbitHeightM ?? 16.5)),
    nightOrbitSpeedRad: Math.max(0.01, Number(ss.nightOrbitSpeedRad ?? 0.08)),
    heliDistM: Math.max(8, Number(ss.heliDistM ?? 15.5)),
    heliHeightOffsetM: Math.max(3, Number(ss.heliHeightOffsetM ?? 6.5)),
    smoothTime: Math.max(0.04, Number(fol.smoothTime ?? 0.14)),
    twoShotSmoothTime: Math.max(0.2, Number(ss.twoShotSmoothTime ?? 0.28)),
    margin: Math.min(Math.max(0.15, Number(config?.camera?.clampMarginM ?? 0.3)), 0.25),
  };
}

export function computeGroupBounds(subjects = []) {
  const valid = (Array.isArray(subjects) ? subjects : []).filter((s) => s && Number.isFinite(s.x) && Number.isFinite(s.z));
  if (!valid.length) return null;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of valid) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
  }
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const span = Math.hypot(maxX - minX, maxZ - minZ);
  let lineUx = 1, lineUz = 0;
  if (valid.length >= 2) {
    const dx = valid[1].x - valid[0].x, dz = valid[1].z - valid[0].z;
    const len = Math.hypot(dx, dz);
    if (len > 0.05) { lineUx = dx / len; lineUz = dz / len; }
  } else if (Number.isFinite(valid[0].facing)) {
    lineUx = Math.sin(valid[0].facing); lineUz = Math.cos(valid[0].facing);
  }
  return { cx, cz, span, count: valid.length, lineUx, lineUz, subjects: valid };
}

function rayClearAll(mid, subjects, cand, obsVols, margin) {
  const check = (ax, ay, az, m) => {
    const dx = cand.x - ax, dy = cand.y - ay, dz = cand.z - az;
    for (let i = 0; i < obsVols.length; i += 1) {
      if (obsVols[i]?.kind === 'streetlamp') continue;
      if (segmentHitsBox3D(ax, ay, az, dx, dy, dz, obsVols[i], m) !== null) return false;
    }
    return true;
  };
  if (findCollidingVolumes(cand, obsVols, margin).length > 0) return false;
  if (!check(mid.x, mid.y, mid.z, margin)) return false;
  for (let i = 0; i < subjects.length; i += 1) {
    if (!check(subjects[i].x, mid.y, subjects[i].z, margin * 0.45)) return false;
  }
  return true;
}

function pickBestIndoorDiagonal(mid, subjects, radius, height, allVolumes, otherObsVols, margin) {
  const walls = allVolumes.filter((v) => v && (v.kind === 'building_wall' || v.kind === 'building_upper_wall' || v.kind === 'army_wall'));
  let bestYaw = DIAGONAL_YAWS[0], bestScore = Infinity;
  for (const yaw of DIAGONAL_YAWS) {
    const cx = mid.x + Math.sin(yaw) * radius, cy = height, cz = mid.z + Math.cos(yaw) * radius;
    let score = 0;
    for (let i = 0; i < walls.length; i += 1) {
      for (let j = 0; j < subjects.length; j += 1) {
        const s = subjects[j];
        if (segmentHitsBox3D(s.x, 1.0, s.z, cx - s.x, cy - 1.0, cz - s.z, walls[i], 0.05) !== null) score += 1;
      }
    }
    score += findCollidingVolumes({ x: cx, y: cy, z: cz }, otherObsVols, margin).length * 20;
    if (score < bestScore) { bestScore = score; bestYaw = yaw; }
  }
  return bestYaw;
}

// === CREATE_STORY_SHOTS ===
export function createStoryShots(config = null) {
  const cfg = resolveStoryShotsConfig(config);
  const st = {
    mode: null, key: '', startedMs: 0, initialized: false,
    twoShotHeightIdx: 0, lockedHeight: cfg.twoShotHeightsM[0],
    lockedSide: 1, lockedIndoor: false, lockedBuildingId: null, lockedIndoorYaw: null,
    lineAngle: Math.PI * 0.5, lineAngleVel: 0, smoothSpan: 2.0, smoothSpanVel: 0,
    x: 0, xVel: 0, y: 2.0, yVel: 0, z: 0, zVel: 0,
    lookX: 0, lookXVel: 0, lookY: 1.0, lookYVel: 0, lookZ: 0, lookZVel: 0,
  };

  function reset() {
    st.mode = null; st.key = ''; st.initialized = false;
  }

  function applySmoothed(desiredPos, desiredLook, obsVols, effMinY, safeDt, skipClamp = false, smoothOverride = null) {
    const useSmooth = Number.isFinite(smoothOverride) ? smoothOverride : cfg.smoothTime;
    if (!st.initialized) {
      st.x = desiredPos.x; st.y = desiredPos.y; st.z = desiredPos.z; st.xVel = st.yVel = st.zVel = 0;
      st.lookX = desiredLook.x; st.lookY = desiredLook.y; st.lookZ = desiredLook.z; st.lookXVel = st.lookYVel = st.lookZVel = 0;
      st.initialized = true;
    } else {
      const nx = stepCriticallyDamped(st.x, st.xVel, desiredPos.x, useSmooth, safeDt);
      const ny = stepCriticallyDamped(st.y, st.yVel, desiredPos.y, useSmooth, safeDt);
      const nz = stepCriticallyDamped(st.z, st.zVel, desiredPos.z, useSmooth, safeDt);
      st.x = nx.value; st.xVel = nx.velocity; st.y = ny.value; st.yVel = ny.velocity; st.z = nz.value; st.zVel = nz.velocity;
      const lx = stepCriticallyDamped(st.lookX, st.lookXVel, desiredLook.x, useSmooth, safeDt);
      const ly = stepCriticallyDamped(st.lookY, st.lookYVel, desiredLook.y, useSmooth, safeDt);
      const lz = stepCriticallyDamped(st.lookZ, st.lookZVel, desiredLook.z, useSmooth, safeDt);
      st.lookX = lx.value; st.lookXVel = lx.velocity; st.lookY = ly.value; st.lookYVel = ly.velocity; st.lookZ = lz.value; st.lookZVel = lz.velocity;
    }
    let pulled = false;
    if (!skipClamp && obsVols.length) {
      const post = enforceWallSafePose({ x: st.x, y: st.y, z: st.z }, { x: st.lookX, y: st.lookY, z: st.lookZ }, obsVols, cfg.margin, effMinY);
      st.x = post.pos.x; st.y = post.pos.y; st.z = post.pos.z;
      pulled = post.pulled;
      if (pulled) { st.xVel = 0; st.yVel = 0; st.zVel = 0; } // don't let the spring fight the wall clamp
    }
    return pulled;
  }

  function step(mode, dt, {
    nowMs = 0, subjects = [], target = null, volumes = [], buildings = [], tileSizeM = 2, key = '', hardCut = false,
  } = {}) {
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const isNew = hardCut || st.mode !== mode || (key && st.key !== key);
    if (isNew) {
      st.mode = mode; st.key = key || mode; st.startedMs = nowMs; st.initialized = false;
    }
    const elapsedSec = Math.max(0, (nowMs - st.startedMs) / 1000);

    // 1. MULTI-SUBJECT TWO-SHOT / GROUP MEETING
    if (mode === 'twoShot') {
      const grp = computeGroupBounds(subjects);
      if (!grp) return null;
      const mid = { x: grp.cx, y: 1.05, z: grp.cz };
      const bldg = findContainingBuilding(mid, buildings, tileSizeM);
      const rawAngle = Math.atan2(grp.lineUx, grp.lineUz);
      if (isNew) {
        st.lineAngle = rawAngle; st.lineAngleVel = 0;
        st.smoothSpan = grp.span; st.smoothSpanVel = 0;
        st.lockedIndoor = Boolean(bldg);
        st.lockedBuildingId = bldg ? bldg.id : null;
        const obsInit = volumes.filter((v) => !(st.lockedIndoor && belongsToBuilding(v, st.lockedBuildingId)) && isObstacleVolume(v, true));
        if (st.lockedIndoor) {
          st.lockedHeight = cfg.indoorHeightM;
          const rIn = clamp(st.smoothSpan * 1.25 + 3.4, 4.4, 8.2);
          st.lockedIndoorYaw = pickBestIndoorDiagonal(mid, grp.subjects, rIn, st.lockedHeight, volumes, obsInit, cfg.margin);
        } else {
          st.lockedIndoorYaw = null;
          st.lockedHeight = cfg.twoShotHeightsM[st.twoShotHeightIdx % cfg.twoShotHeightsM.length];
          st.twoShotHeightIdx = (st.twoShotHeightIdx + 1) % cfg.twoShotHeightsM.length;
          const distInit = clamp(st.smoothSpan * 1.45 + 3.4, 4.4, 10.5);
          const pxA = -grp.lineUz, pzA = grp.lineUx;
          const okA = rayClearAll(mid, grp.subjects, { x: mid.x + pxA * distInit, y: st.lockedHeight, z: mid.z + pzA * distInit }, obsInit, cfg.margin);
          const okB = !okA && rayClearAll(mid, grp.subjects, { x: mid.x - pxA * distInit, y: st.lockedHeight, z: mid.z - pzA * distInit }, obsInit, cfg.margin);
          st.lockedSide = okB ? -1 : 1;
        }
      } else {
        // Heavily damp twoShot axis & span so tiny shifts while chatting never swing the camera
        const targetAng = st.lineAngle + wrapAngleDelta(rawAngle - st.lineAngle);
        const na = stepCriticallyDamped(st.lineAngle, st.lineAngleVel, targetAng, 1.5, safeDt);
        st.lineAngle = na.value; st.lineAngleVel = na.velocity;
        const ns = stepCriticallyDamped(st.smoothSpan, st.smoothSpanVel, grp.span, 0.4, safeDt);
        st.smoothSpan = ns.value; st.smoothSpanVel = ns.velocity;
      }
      const lineUx = Math.sin(st.lineAngle), lineUz = Math.cos(st.lineAngle);
      const obsVols = volumes.filter((v) => !(st.lockedIndoor && belongsToBuilding(v, st.lockedBuildingId)) && isObstacleVolume(v, true));
      let rawPos;
      if (st.lockedIndoor) {
        const radius = clamp(st.smoothSpan * 1.25 + 3.4, 4.4, 8.2);
        const yaw = st.lockedIndoorYaw ?? DIAGONAL_YAWS[0];
        rawPos = { x: mid.x + Math.sin(yaw) * radius, y: st.lockedHeight, z: mid.z + Math.cos(yaw) * radius };
      } else {
        const dist = clamp(st.smoothSpan * 1.45 + 3.4, 4.4, 10.5);
        const arc = elapsedSec > 0.25 ? Math.sin((elapsedSec - 0.25) * 0.22) * 0.14 : 0;
        const bx = -lineUz * st.lockedSide, bz = lineUx * st.lockedSide;
        const px = bx * Math.cos(arc) - bz * Math.sin(arc), pz = bx * Math.sin(arc) + bz * Math.cos(arc);
        rawPos = { x: mid.x + px * dist, y: st.lockedHeight, z: mid.z + pz * dist };
      }
      const effMinY = Math.min(0.65, st.lockedHeight);
      const safe = enforceWallSafePose(rawPos, mid, obsVols, cfg.margin, effMinY);
      const postPulled = applySmoothed(safe.pos, mid, obsVols, effMinY, safeDt, false, cfg.twoShotSmoothTime);
      return {
        pos: { x: st.x, y: st.y, z: st.z }, lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
        indoors: st.lockedIndoor, buildingId: st.lockedBuildingId, height: st.lockedHeight,
        subjectCount: grp.count, pulled: safe.pulled || postPulled, mode: 'twoShot',
      };
    }

    // 2. RESCUE HELICOPTER WIDE SWAYING SHOT
    if (mode === 'helicopter') {
      const tx = Number(target?.x ?? 0), tz = Number(target?.z ?? 0);
      const alt = Math.max(0, Number(target?.alt ?? 1.2));
      const grp = subjects.length ? computeGroupBounds([...subjects, { x: tx, z: tz }]) : null;
      const lx = grp ? (tx * 0.7 + grp.cx * 0.3) : tx;
      const lz = grp ? (tz * 0.7 + grp.cz * 0.3) : tz;
      const lookY = clamp(alt * 0.55 + 1.4, 1.4, 14.0);
      const ang = Math.PI * 0.25 + Math.sin(nowMs * 0.00012) * 0.18;
      const dist = clamp((grp ? grp.span * 0.9 : 0) + cfg.heliDistM, 13.0, 24.0);
      const desiredPos = { x: lx + Math.sin(ang) * dist, y: lookY + cfg.heliHeightOffsetM, z: lz + Math.cos(ang) * dist };
      const desiredLook = { x: lx, y: lookY, z: lz };
      const heliObsVols = volumes.filter((v) => isObstacleVolume(v, true));
      applySmoothed(desiredPos, desiredLook, heliObsVols, 2.0, safeDt, false);
      return {
        pos: { x: st.x, y: st.y, z: st.z }, lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
        indoors: false, buildingId: null, height: st.y, subjectCount: subjects.length + 1, pulled: false, mode: 'helicopter',
      };
    }

    // 3. NIGHT BASE WIDE ORBIT (all survivors resting/hiding indoors at night)
    if (mode === 'nightBaseWide') {
      const cx = Number(target?.x ?? 96), cz = Number(target?.z ?? 96);
      const ang = (nowMs * 0.001) * cfg.nightOrbitSpeedRad;
      const r = cfg.nightOrbitRadiusM;
      const desiredPos = { x: cx + Math.sin(ang) * r, y: cfg.nightOrbitHeightM, z: cz + Math.cos(ang) * r };
      const desiredLook = { x: cx, y: 1.2, z: cz };
      applySmoothed(desiredPos, desiredLook, [], 4.0, safeDt, true);
      return {
        pos: { x: st.x, y: st.y, z: st.z }, lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
        indoors: false, buildingId: null, height: st.y, subjectCount: 0, pulled: false, mode: 'nightBaseWide',
      };
    }
    return null;
  }

  return { step, reset, getMode: () => st.mode };
}
