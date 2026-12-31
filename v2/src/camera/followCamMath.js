// === FOLLOW_CAM_MATH ===
// Pure 3rd-person shoulder follow camera math & obstacle/indoor clamping.
// Reuses cameraClamp.js primitives; zero Three.js, zero DOM, zero window.

import {
  stepCriticallyDamped,
  clampCameraPosition,
  isCameraBlockingVolume,
  isPointInsideVolume,
  findCollidingVolumes,
} from './cameraClamp.js';
import { resolveIndoorDollhouseCfg } from './indoorView.js';

const DIAGONAL_YAWS = Object.freeze([Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function wrapAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function resolveFollowCfg(config) {
  const f = config?.camera?.follow || {};
  return {
    backM: Math.max(0.5, Number(f.backM ?? 2.6)),
    upM: Math.max(0.8, Number(f.upM ?? 1.7)),
    sideM: Number(f.sideM ?? 0.5),
    lookAheadM: Math.max(0, Number(f.lookAheadM ?? 2)),
    smoothTime: Math.max(0.02, Number(f.smoothTime ?? 0.12)),
    yawSmoothTime: Math.max(0.15, Number(f.yawSmoothTime ?? 0.55)),
    wideYawSmoothTime: Math.max(0.25, Number(f.wideYawSmoothTime ?? 0.85)),
    maxYawSpeedRad: Math.max(0.4, Number(f.maxYawSpeedRad ?? 1.8)),
    moveYawMinSpeedMps: Math.max(0.1, Number(f.moveYawMinSpeedMps ?? 0.45)),
    moveYawMinDistM: Math.max(0.1, Number(f.moveYawMinDistM ?? 0.35)),
    lookSmoothTime: Math.max(0.04, Number(f.lookSmoothTime ?? 0.16)),
    armPullInSmoothTime: Math.max(0.01, Number(f.armPullInSmoothTime ?? 0.04)),
    armPullOutSmoothTime: Math.max(0.1, Number(f.armPullOutSmoothTime ?? 0.38)),
    indoorEnterDelaySec: Math.max(0.05, Number(f.indoorEnterDelaySec ?? 0.22)),
    indoorExitDelaySec: Math.max(0.1, Number(f.indoorExitDelaySec ?? 0.75)),
    indoorSwitchCooldownSec: Math.max(0.1, Number(f.indoorSwitchCooldownSec ?? 0.85)),
    fov: Math.max(30, Math.min(90, Number(f.fov ?? 60))),
    minBackM: Math.max(0.6, Number(f.minBackM ?? 1.2)),
    maxBackM: Math.max(2, Number(f.maxBackM ?? 8)),
    recenterSec: Math.max(0.2, Number(f.recenterSec ?? 2)),
    minPitch: Number(f.minPitch ?? -0.35),
    maxPitch: Number(f.maxPitch ?? 0.85),
    indoorMaxBackM: Math.max(0.6, Number(f.indoorMaxBackM ?? 1.55)),
    indoorCeilingClearM: Math.max(0.15, Number(f.indoorCeilingClearM ?? 0.35)),
    deathHoldSec: Math.max(0.5, Number(f.deathHoldSec ?? 3)),
    minBotClearanceM: Math.max(0.4, Number(f.minBotClearanceM ?? 0.95)),
    headLiftYM: Math.max(1.8, Number(f.headLiftYM ?? 2.15)),
    otherBotClearanceM: Math.max(0.35, Number(f.otherBotClearanceM ?? 0.75)),
    margin: Math.max(0.15, Number(config?.camera?.clampMarginM ?? 0.3)),
    minY: Math.max(0.5, Number(config?.camera?.minCameraYM ?? 0.8)),
    wallThicknessM: Number(config?.collision?.wallThicknessM ?? 0.34),
    wallHeightM: Number(config?.buildings?.wallHeightM ?? 3.0),
  };
}

export function belongsToBuilding(v, bldgId) {
  if (!v || !bldgId) return false;
  return v.objectId === bldgId || v.buildingId === bldgId;
}

export function isObstacleVolume(v, includeRoof) {
  if (!v) return false;
  if (v.kind === 'roof') return includeRoof;
  return isCameraBlockingVolume(v) || v.kind === 'tree';
}

export function isRayObstacleVolume(v, includeRoof) {
  if (!isObstacleVolume(v, includeRoof)) return false;
  // Thin streetlamp poles clamp camera position (never clip inside), but don't slam the camera arm on a grazing ray
  if (v.kind === 'streetlamp') return false;
  return true;
}

// 3D slab test for segment P(t) = a + t*(b - a), t in [0, 1] against inflated AABB
export function segmentHitsBox3D(ax, ay, az, dx, dy, dz, v, margin) {
  let lo = 0;
  let hi = 1;
  const minX = v.minX - margin; const maxX = v.maxX + margin;
  const minY = v.minY - margin; const maxY = v.maxY + margin;
  const minZ = v.minZ - margin; const maxZ = v.maxZ + margin;

  const checkAxis = (a, d, loB, hiB) => {
    if (Math.abs(d) < 1e-8) return a >= loB && a <= hiB;
    let t1 = (loB - a) / d;
    let t2 = (hiB - a) / d;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
    return lo <= hi;
  };
  if (!checkAxis(ax, dx, minX, maxX)) return null;
  if (!checkAxis(ay, dy, minY, maxY)) return null;
  if (!checkAxis(az, dz, minZ, maxZ)) return null;
  return lo >= 0 && lo <= 1 ? lo : null;
}

export function findContainingBuilding(pt, buildings, tileSizeM) {
  if (!pt || !Array.isArray(buildings)) return null;
  for (let i = 0; i < buildings.length; i += 1) {
    const b = buildings[i];
    const fp = b?.footprint;
    if (!fp) continue;
    const minX = fp.tx * tileSizeM;
    const maxX = (fp.tx + fp.w) * tileSizeM;
    const minZ = fp.tz * tileSizeM;
    const maxZ = (fp.tz + fp.d) * tileSizeM;
    if (pt.x >= minX && pt.x <= maxX && pt.z >= minZ && pt.z <= maxZ) {
      return { id: b.id, minX, maxX, minZ, maxZ };
    }
  }
  return null;
}

function buildingOutsideDistance(pt, b) {
  if (!pt || !b) return Infinity;
  const dx = pt.x < b.minX ? (b.minX - pt.x) : (pt.x > b.maxX ? (pt.x - b.maxX) : 0);
  const dz = pt.z < b.minZ ? (b.minZ - pt.z) : (pt.z > b.maxZ ? (pt.z - b.maxZ) : 0);
  return Math.hypot(dx, dz);
}

function buildingInsideDepth(pt, b) {
  if (!pt || !b) return 0;
  return Math.min(pt.x - b.minX, b.maxX - pt.x, pt.z - b.minZ, b.maxZ - pt.z);
}

function pickBestIndoorYaw(body, bldgId, dh, volumes, otherObsVols, margin, preferredYaw) {
  const pitchRad = (dh.pitchDeg * Math.PI) / 180;
  const horiz = dh.backM * Math.cos(pitchRad * 0.45);
  const cy = Math.max(1.0, dh.heightM);
  let bestYaw = DIAGONAL_YAWS[0];
  let bestScore = Infinity;

  for (const yaw of DIAGONAL_YAWS) {
    const cx = body.x - Math.sin(yaw) * horiz;
    const cz = body.z - Math.cos(yaw) * horiz;
    let score = 0;
    // Penalize neighbor obstacle collisions heavily
    score += findCollidingVolumes({ x: cx, y: cy, z: cz }, otherObsVols, margin).length * 25;
    const dx = cx - body.x; const dy = cy - 1.2; const dz = cz - body.z;
    for (let i = 0; i < otherObsVols.length; i += 1) {
      const v = otherObsVols[i];
      if (v.kind === 'streetlamp') continue;
      const hitT = segmentHitsBox3D(body.x, 1.2, body.z, dx, dy, dz, v, margin);
      if (hitT !== null) score += (1 - hitT) * 14;
    }
    // Prefer diagonal closest to current camera yaw so the transition arc is minimal
    if (Number.isFinite(preferredYaw)) {
      score += Math.abs(wrapAngleDelta(yaw - preferredYaw)) * 0.6;
    }
    if (score < bestScore) { bestScore = score; bestYaw = yaw; }
  }
  return bestYaw;
}

export function createFollowCamState(config) {
  const cfg = resolveFollowCfg(config);
  return {
    yaw: 0,
    yawVel: 0,
    targetYaw: 0,
    prevBodyX: NaN,
    prevBodyZ: NaN,
    moveAccumX: 0,
    moveAccumZ: 0,
    orbitYaw: 0,
    orbitYawVel: 0,
    orbitPitch: 0.14,
    orbitPitchVel: 0,
    backM: cfg.backM,
    targetBackM: cfg.backM,
    backVel: 0,
    armScale: 1,
    armScaleVel: 0,
    x: 0, xVel: 0,
    y: cfg.upM, yVel: 0,
    z: 0, zVel: 0,
    lookX: 0, lookXVel: 0,
    lookY: 1.5, lookYVel: 0,
    lookZ: 0, lookZVel: 0,
    initialized: false,
    idleSec: 0,
    dragging: false,
    shotPreset: null,
    wasIndoors: false,
    indoorsBldg: null,
    indoorYaw: null,
    indoorBlendSec: 0,
    indoorPendingSec: 0,
    indoorCooldownSec: 0,
  };
}

// === STEP_FOLLOW_CAM_STATE ===
// Pure per-frame update returning safe camera { pos, lookAt, indoors, buildingId }.
// Back off a fixed ~0.45 m (margin + near plane 0.2) along the ray toward the anchor,
// never closer than 0.35 m to the anchor unless the hit itself is nearer.
export function backoffT(bestT, segLen, backM = 0.45, minDistM = 0.35) {
  if (!(segLen > 1e-6)) return 0;
  const hitDist = bestT * segLen;
  const safeDist = Math.max(Math.min(minDistM, hitDist), hitDist - backM);
  return Math.max(0, Math.min(1, safeDist / segLen));
}

export function rayPullAgainstVolumes(ax, ay, az, px, py, pz, obsVols, margin, minY) {
  const dx = px - ax, dy = py - ay, dz = pz - az;
  let bestT = 1.0;
  for (let i = 0; i < obsVols.length; i += 1) {
    const hitT = segmentHitsBox3D(ax, ay, az, dx, dy, dz, obsVols[i], margin);
    if (hitT !== null && hitT < bestT) bestT = hitT;
  }
  if (bestT < 1.0) {
    const safeT = backoffT(bestT, Math.hypot(dx, dy, dz));
    return { x: ax + dx * safeT, y: Math.max(minY, ay + dy * safeT), z: az + dz * safeT, pulled: true, safeT };
  }
  return { x: px, y: py, z: pz, pulled: false, safeT: 1.0 };
}

function liftClearOfOwnGroundWalls(pos, ownGroundWalls, margin, minY) {
  if (!ownGroundWalls.length) return { pos, lifted: false };
  let y = pos.y;
  let lifted = false;
  for (let i = 0; i < ownGroundWalls.length; i += 1) {
    const w = ownGroundWalls[i];
    if (isPointInsideVolume({ x: pos.x, y, z: pos.z }, w, margin)) {
      y = Math.max(minY, y, w.maxY + margin + 0.05);
      lifted = true;
    }
  }
  return lifted ? { pos: { x: pos.x, y, z: pos.z }, lifted: true } : { pos, lifted: false };
}

function applyClearancePass(pos, body, anchorY, obsVols, rayObsVols, ownGroundWalls, nearBodies, indoors, cfg, rayMargin, fwdX, fwdZ, rightX, rightZ) {
  let x = pos.x; let y = pos.y; let z = pos.z;
  let moved = false;

  const pulled = rayPullAgainstVolumes(body.x, anchorY, body.z, x, y, z, rayObsVols, rayMargin, cfg.minY);
  if (pulled.pulled) { x = pulled.x; y = pulled.y; z = pulled.z; moved = true; }

  const safe = clampCameraPosition({ x, y, z }, body, obsVols, { margin: rayMargin, minY: cfg.minY });
  if (safe.clamped) {
    x = safe.x; y = safe.y; z = safe.z; moved = true;
    // Wrong-side push: if the clamp put the camera on the far side of a thin wall, pull back toward the bot
    const re = rayPullAgainstVolumes(body.x, anchorY, body.z, x, y, z, rayObsVols, rayMargin, cfg.minY);
    if (re.pulled && findCollidingVolumes({ x: re.x, y: re.y, z: re.z }, obsVols, rayMargin).length === 0) {
      x = re.x; y = re.y; z = re.z;
    }
  }

  // Keep camera clear of nearby teammates' and (outdoors) zombies' bodies
  if (nearBodies.length && y < cfg.headLiftYM) {
    for (let i = 0; i < nearBodies.length; i += 1) {
      const ob = nearBodies[i];
      if (!ob || ob.dead || ob.escaped || ob.hp <= 0 || ob.id === body.id || !Number.isFinite(ob.x) || !Number.isFinite(ob.z)) continue;
      const bx = x - ob.x; const bz = z - ob.z; const d = Math.hypot(bx, bz);
      if (d < cfg.otherBotClearanceM) {
        const ux = d > 0.02 ? bx / d : rightX;
        const uz = d > 0.02 ? bz / d : rightZ;
        const cand = clampCameraPosition({ x: ob.x + ux * cfg.otherBotClearanceM, y, z: ob.z + uz * cfg.otherBotClearanceM }, body, obsVols, { margin: rayMargin, minY: cfg.minY });
        x = cand.x; y = cand.y; z = cand.z; moved = true;
      }
    }
  }

  // Enforce minimum standoff from followed bot (or lift cleanly above head when wall-pinned)
  const selfDx = x - body.x; const selfDz = z - body.z; const selfDist = Math.hypot(selfDx, selfDz);
  if (!indoors && selfDist < cfg.minBotClearanceM && y < cfg.headLiftYM) {
    const ux = selfDist > 0.02 ? selfDx / selfDist : -fwdX;
    const uz = selfDist > 0.02 ? selfDz / selfDist : -fwdZ;
    const pushX = body.x + ux * cfg.minBotClearanceM;
    const pushZ = body.z + uz * cfg.minBotClearanceM;
    const pushRay = rayPullAgainstVolumes(body.x, anchorY, body.z, pushX, y, pushZ, rayObsVols, rayMargin, cfg.minY);
    if (!pushRay.pulled && findCollidingVolumes({ x: pushX, y, z: pushZ }, obsVols, rayMargin).length === 0) {
      x = pushX; z = pushZ; moved = true;
    } else {
      const lifted = clampCameraPosition({ x, y: Math.max(y, cfg.headLiftYM), z }, body, obsVols, { margin: rayMargin, minY: cfg.minY });
      x = lifted.x; y = lifted.y; z = lifted.z; moved = true;
    }
  }

  // Indoors: never let camera lens pass physically through the bot's own ground-floor walls during transition
  if (indoors && ownGroundWalls.length) {
    const ownLift = liftClearOfOwnGroundWalls({ x, y, z }, ownGroundWalls, rayMargin, cfg.minY);
    if (ownLift.lifted) { x = ownLift.pos.x; y = ownLift.pos.y; z = ownLift.pos.z; moved = true; }
  }

  return { x, y, z, moved };
}

export function stepFollowCamState(st, body, dt, { config = null, volumes = [], buildings = [], tileSizeM = 2, bots = [], zombies = [] } = {}) {
  const cfg = resolveFollowCfg(config);
  const dh = resolveIndoorDollhouseCfg(config);
  const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
  const bodyFacing = Number(body?.facing) || 0;
  const rawIndoors = findContainingBuilding(body, buildings, tileSizeM);
  const rayMargin = Math.min(cfg.margin, 0.25);

  if (!st.initialized) {
    st.yaw = bodyFacing;
    st.yawVel = 0;
    st.targetYaw = bodyFacing;
    st.prevBodyX = body.x;
    st.prevBodyZ = body.z;
    st.moveAccumX = 0;
    st.moveAccumZ = 0;
    st.orbitYaw = 0;
    st.orbitYawVel = 0;
    st.orbitPitch = 0.14;
    st.orbitPitchVel = 0;
    st.targetBackM = cfg.backM;
    st.backM = rawIndoors ? dh.backM : cfg.backM;
    st.backVel = 0;
    st.armScale = 1;
    st.armScaleVel = 0;
    st.indoorsBldg = rawIndoors;
    st.wasIndoors = Boolean(rawIndoors);
    st.indoorBlendSec = 0;
    st.indoorPendingSec = 0;
    st.indoorCooldownSec = 0;
    if (rawIndoors) {
      const initObs = volumes.filter((v) => !belongsToBuilding(v, rawIndoors.id) && isObstacleVolume(v, true));
      st.indoorYaw = pickBestIndoorYaw(body, rawIndoors.id, dh, volumes, initObs, rayMargin, st.yaw);
    } else {
      st.indoorYaw = null;
    }
  } else {
    // 1. Decoupled velocity-based outdoor yaw (holds still during stationary turns/looting/scanning)
    if (!Number.isFinite(st.prevBodyX) || !Number.isFinite(st.prevBodyZ)) {
      st.prevBodyX = body.x;
      st.prevBodyZ = body.z;
      st.targetYaw = Number.isFinite(st.targetYaw) ? st.targetYaw : st.yaw;
    } else if (safeDt > 0) {
      const mdx = body.x - st.prevBodyX;
      const mdz = body.z - st.prevBodyZ;
      st.prevBodyX = body.x;
      st.prevBodyZ = body.z;
      const stepDist = Math.hypot(mdx, mdz);
      if (stepDist > 4.0) {
        st.moveAccumX = 0;
        st.moveAccumZ = 0;
        st.targetYaw = bodyFacing;
      } else {
        const speed = stepDist / safeDt;
        const decay = Math.exp(-safeDt * 3.0);
        if (speed >= cfg.moveYawMinSpeedMps) {
          st.moveAccumX = (Number(st.moveAccumX) || 0) * decay + mdx;
          st.moveAccumZ = (Number(st.moveAccumZ) || 0) * decay + mdz;
          if (Math.hypot(st.moveAccumX, st.moveAccumZ) >= cfg.moveYawMinDistM) {
            st.targetYaw = Math.atan2(st.moveAccumX, st.moveAccumZ);
          }
        } else {
          st.moveAccumX = (Number(st.moveAccumX) || 0) * decay;
          st.moveAccumZ = (Number(st.moveAccumZ) || 0) * decay;
        }
      }
    }

    const isWidePreset = Boolean(!st.indoorsBldg && st.shotPreset && Number(st.shotPreset.backM ?? 0) >= 4.5);
    const effYawSmooth = isWidePreset ? cfg.wideYawSmoothTime : cfg.yawSmoothTime;
    const goalYaw = st.yaw + wrapAngleDelta((Number.isFinite(st.targetYaw) ? st.targetYaw : st.yaw) - st.yaw);
    const nextYaw = stepCriticallyDamped(st.yaw, st.yawVel, goalYaw, effYawSmooth, safeDt);
    const maxStep = cfg.maxYawSpeedRad * safeDt;
    const yawDelta = nextYaw.value - st.yaw;
    if (safeDt > 0 && Math.abs(yawDelta) > maxStep) {
      st.yaw += Math.sign(yawDelta) * maxStep;
      st.yawVel = Math.sign(yawDelta) * cfg.maxYawSpeedRad;
    } else {
      st.yaw = nextYaw.value;
      st.yawVel = nextYaw.velocity;
    }

    // 2. Doorway indoor/outdoor hysteresis (spatial + temporal + cooldown)
    st.indoorCooldownSec = Math.max(0, (Number(st.indoorCooldownSec) || 0) - safeDt);
    const curBldg = st.indoorsBldg || null;
    if (curBldg) {
      if (rawIndoors && rawIndoors.id === curBldg.id) {
        st.indoorPendingSec = 0;
      } else if (rawIndoors && rawIndoors.id !== curBldg.id) {
        st.indoorsBldg = rawIndoors;
        st.indoorPendingSec = 0;
        st.indoorCooldownSec = cfg.indoorSwitchCooldownSec;
        st.indoorBlendSec = 0.65;
        const obsIn = volumes.filter((v) => !belongsToBuilding(v, rawIndoors.id) && isObstacleVolume(v, true));
        st.indoorYaw = pickBestIndoorYaw(body, rawIndoors.id, dh, volumes, obsIn, rayMargin, st.yaw);
      } else {
        const outDist = buildingOutsideDistance(body, curBldg);
        if (outDist >= 2.0) {
          st.indoorsBldg = null;
          st.indoorPendingSec = 0;
          st.indoorCooldownSec = cfg.indoorSwitchCooldownSec;
          st.indoorBlendSec = 0.65;
          st.indoorYaw = null;
        } else if (outDist >= 0.45) {
          st.indoorPendingSec = (Number(st.indoorPendingSec) || 0) + safeDt;
          if (st.indoorPendingSec >= cfg.indoorExitDelaySec && st.indoorCooldownSec <= 0) {
            st.indoorsBldg = null;
            st.indoorPendingSec = 0;
            st.indoorCooldownSec = cfg.indoorSwitchCooldownSec;
            st.indoorBlendSec = 0.65;
            st.indoorYaw = null;
          }
        } else {
          st.indoorPendingSec = 0;
        }
      }
    } else if (rawIndoors) {
      const depthIn = buildingInsideDepth(body, rawIndoors);
      st.indoorPendingSec = (Number(st.indoorPendingSec) || 0) + safeDt;
      if (st.indoorCooldownSec <= 0 && (depthIn >= 0.65 || st.indoorPendingSec >= cfg.indoorEnterDelaySec)) {
        st.indoorsBldg = rawIndoors;
        st.indoorPendingSec = 0;
        st.indoorCooldownSec = cfg.indoorSwitchCooldownSec;
        st.indoorBlendSec = 0.65;
        const obsIn = volumes.filter((v) => !belongsToBuilding(v, rawIndoors.id) && isObstacleVolume(v, true));
        st.indoorYaw = pickBestIndoorYaw(body, rawIndoors.id, dh, volumes, obsIn, rayMargin, st.yaw);
      }
    } else {
      st.indoorPendingSec = 0;
    }
    st.wasIndoors = Boolean(st.indoorsBldg);
  }

  // Auto-recenter user orbit after recenterSec without dragging
  if (!st.dragging) {
    st.idleSec += safeDt;
    if (st.idleSec >= cfg.recenterSec) {
      const oy = stepCriticallyDamped(st.orbitYaw, st.orbitYawVel, 0, cfg.smoothTime * 2.5, safeDt);
      st.orbitYaw = oy.value; st.orbitYawVel = oy.velocity;
      const op = stepCriticallyDamped(st.orbitPitch, st.orbitPitchVel, 0.14, cfg.smoothTime * 2.5, safeDt);
      st.orbitPitch = op.value; st.orbitPitchVel = op.velocity;
    }
  } else {
    st.idleSec = 0;
  }

  if (st.indoorBlendSec > 0) st.indoorBlendSec = Math.max(0, st.indoorBlendSec - safeDt);
  const indoors = st.indoorsBldg || null;
  const preset = !indoors ? st.shotPreset : null;

  const backSmooth = (indoors || st.indoorBlendSec > 0) ? 0.24 : Math.max(0.18, cfg.smoothTime);
  const targetBack = indoors ? dh.backM : (preset ? Number(preset.backM ?? cfg.backM) : st.targetBackM);
  const nb = stepCriticallyDamped(st.backM, st.backVel, clamp(targetBack, cfg.minBackM, cfg.maxBackM), backSmooth, safeDt);
  st.backM = nb.value; st.backVel = nb.velocity;

  const effYaw = (indoors && Number.isFinite(st.indoorYaw) ? st.indoorYaw : st.yaw) + st.orbitYaw;
  const basePitch = preset && Number.isFinite(preset.pitch) ? Number(preset.pitch) : 0.14;
  const effPitch = clamp(st.orbitPitch + (basePitch - 0.14), cfg.minPitch, cfg.maxPitch);
  const fwdX = Math.sin(effYaw);
  const fwdZ = Math.cos(effYaw);
  const rightX = -Math.cos(effYaw);
  const rightZ = Math.sin(effYaw);

  const obsVols = volumes.filter((v) => {
    if (indoors && belongsToBuilding(v, indoors.id)) return false;
    return isObstacleVolume(v, true);
  });
  const rayObsVols = obsVols.filter((v) => v.kind !== 'streetlamp');
  const ownGroundWalls = indoors
    ? volumes.filter((v) => v && v.kind === 'building_wall' && v.objectId === indoors.id)
    : [];
  const nearBodies = [...(Array.isArray(bots) ? bots : []), ...(!indoors && Array.isArray(zombies) ? zombies : [])];
  const anchorY = indoors ? 1.2 : Math.min(preset && Number.isFinite(preset.heightM) ? Number(preset.heightM) : cfg.upM, 1.7);

  let rawDesX; let rawDesY; let rawDesZ;
  if (indoors) {
    const pitchRad = (dh.pitchDeg * Math.PI) / 180;
    const horiz = st.backM * Math.cos(pitchRad * 0.45);
    rawDesX = body.x - fwdX * horiz;
    rawDesY = Math.max(cfg.minY, dh.heightM);
    rawDesZ = body.z - fwdZ * horiz;
  } else {
    const baseHeight = preset && Number.isFinite(preset.heightM) ? Number(preset.heightM) : cfg.upM;
    const sideOffset = preset && Number.isFinite(preset.sideM) ? Number(preset.sideM) : cfg.sideM;
    const horiz = st.backM * Math.cos(effPitch);
    // For Story presets with explicit heightM, treat heightM as target height + user orbit offset only (prevents wide double-lift to 6.7m)
    const vert = preset && Number.isFinite(preset.heightM)
      ? st.backM * Math.sin(clamp(st.orbitPitch - 0.14, -0.45, 0.55))
      : st.backM * Math.sin(effPitch);
    rawDesX = body.x - fwdX * horiz + rightX * sideOffset;
    rawDesY = Math.max(cfg.minY, baseHeight + vert);
    rawDesZ = body.z - fwdZ * horiz + rightZ * sideOffset;
  }

  // Asymmetric arm-distance smoothing on desired ray pull (fast pull-in, gentle pull-out -> zero pumping/shake)
  const rayCheck = rayPullAgainstVolumes(body.x, anchorY, body.z, rawDesX, rawDesY, rawDesZ, rayObsVols, rayMargin, cfg.minY);
  const targetArmScale = rayCheck.safeT;
  if (!st.initialized) {
    st.armScale = targetArmScale;
    st.armScaleVel = 0;
  } else if (targetArmScale < st.armScale) {
    if (st.armScale - targetArmScale > 0.15) {
      st.armScale = targetArmScale;
      st.armScaleVel = 0;
    } else {
      const na = stepCriticallyDamped(st.armScale, st.armScaleVel, targetArmScale, cfg.armPullInSmoothTime, safeDt);
      st.armScale = Math.min(na.value, targetArmScale);
      st.armScaleVel = na.velocity;
    }
  } else {
    const na = stepCriticallyDamped(st.armScale, st.armScaleVel, targetArmScale, cfg.armPullOutSmoothTime, safeDt);
    st.armScale = na.value;
    st.armScaleVel = na.velocity;
  }

  const armPos = {
    x: body.x + (rawDesX - body.x) * st.armScale,
    y: Math.max(cfg.minY, anchorY + (rawDesY - anchorY) * st.armScale),
    z: body.z + (rawDesZ - body.z) * st.armScale,
  };
  // Pre-smooth sanitize desired target so the spring never accelerates into a wall, teammate, or self-clearance zone
  const safeDes = applyClearancePass(
    armPos, body, anchorY, obsVols, rayObsVols, ownGroundWalls, nearBodies,
    Boolean(indoors), cfg, rayMargin, fwdX, fwdZ, rightX, rightZ
  );

  const desLookX = indoors ? body.x : (body.x + fwdX * cfg.lookAheadM);
  const desLookY = indoors ? 1.0 : Math.min(cfg.upM, 1.55);
  const desLookZ = indoors ? body.z : (body.z + fwdZ * cfg.lookAheadM);

  if (!st.initialized) {
    st.x = safeDes.x; st.y = safeDes.y; st.z = safeDes.z;
    st.xVel = st.yVel = st.zVel = 0;
    st.lookX = desLookX; st.lookY = desLookY; st.lookZ = desLookZ;
    st.lookXVel = st.lookYVel = st.lookZVel = 0;
    st.initialized = true;
  } else {
    // Fast vertical lift when entering indoor dollhouse so camera rises over ground-floor walls cleanly
    const xzSmooth = (indoors || st.indoorBlendSec > 0) ? 0.26 : Math.max(0.18, cfg.smoothTime);
    const ySmooth = (indoors && st.indoorBlendSec > 0) ? 0.12 : xzSmooth;
    const nx = stepCriticallyDamped(st.x, st.xVel, safeDes.x, xzSmooth, safeDt);
    const ny = stepCriticallyDamped(st.y, st.yVel, safeDes.y, ySmooth, safeDt);
    const nz = stepCriticallyDamped(st.z, st.zVel, safeDes.z, xzSmooth, safeDt);
    st.x = nx.value; st.xVel = nx.velocity;
    st.y = ny.value; st.yVel = ny.velocity;
    st.z = nz.value; st.zVel = nz.velocity;

    const lx = stepCriticallyDamped(st.lookX, st.lookXVel, desLookX, cfg.lookSmoothTime, safeDt);
    const ly = stepCriticallyDamped(st.lookY, st.lookYVel, desLookY, cfg.lookSmoothTime, safeDt);
    const lz = stepCriticallyDamped(st.lookZ, st.lookZVel, desLookZ, cfg.lookSmoothTime, safeDt);
    st.lookX = lx.value; st.lookXVel = lx.velocity;
    st.lookY = ly.value; st.lookYVel = ly.velocity;
    st.lookZ = lz.value; st.lookZVel = lz.velocity;
  }

  // Post-smooth safety invariant (catches corner chords and manual initializations like WC-L3-166)
  const post = applyClearancePass(
    { x: st.x, y: st.y, z: st.z }, body, anchorY, obsVols, rayObsVols, ownGroundWalls, nearBodies,
    Boolean(indoors), cfg, rayMargin, fwdX, fwdZ, rightX, rightZ
  );
  st.x = post.x; st.y = post.y; st.z = post.z;
  if (post.moved) { st.xVel = 0; st.yVel = 0; st.zVel = 0; }

  return {
    pos: { x: st.x, y: st.y, z: st.z },
    lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
    indoors: Boolean(indoors),
    buildingId: indoors ? indoors.id : null,
  };
}
