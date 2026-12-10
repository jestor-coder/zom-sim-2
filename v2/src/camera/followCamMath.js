// === FOLLOW_CAM_MATH ===
// Pure 3rd-person shoulder follow camera math & obstacle/indoor clamping.
// Reuses cameraClamp.js primitives; zero Three.js, zero DOM, zero window.

import {
  stepCriticallyDamped,
  clampCameraPosition,
  isPointInsideVolume,
  isCameraBlockingVolume,
} from './cameraClamp.js';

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
    fov: Math.max(30, Math.min(90, Number(f.fov ?? 60))),
    minBackM: Math.max(0.6, Number(f.minBackM ?? 1.2)),
    maxBackM: Math.max(2, Number(f.maxBackM ?? 8)),
    recenterSec: Math.max(0.2, Number(f.recenterSec ?? 2)),
    minPitch: Number(f.minPitch ?? -0.35),
    maxPitch: Number(f.maxPitch ?? 0.85),
    indoorMaxBackM: Math.max(0.6, Number(f.indoorMaxBackM ?? 1.55)),
    indoorCeilingClearM: Math.max(0.15, Number(f.indoorCeilingClearM ?? 0.35)),
    deathHoldSec: Math.max(0.5, Number(f.deathHoldSec ?? 3)),
    margin: Math.max(0.15, Number(config?.camera?.clampMarginM ?? 0.3)),
    minY: Math.max(0.5, Number(config?.camera?.minCameraYM ?? 0.8)),
    wallThicknessM: Number(config?.collision?.wallThicknessM ?? 0.34),
    wallHeightM: Number(config?.buildings?.wallHeightM ?? 3.0),
  };
}

function isObstacleVolume(v, includeRoof) {
  if (!v) return false;
  if (v.kind === 'roof') return includeRoof;
  return isCameraBlockingVolume(v) || v.kind === 'tree';
}

// 3D slab test for segment P(t) = a + t*(b - a), t in [0, 1] against inflated AABB
function segmentHitsBox3D(ax, ay, az, dx, dy, dz, v, margin) {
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

function findBuildingRoofMinY(buildingId, volumes, fallbackHeight) {
  let best = fallbackHeight;
  for (let i = 0; i < volumes.length; i += 1) {
    const v = volumes[i];
    if (v.kind === 'roof' && v.objectId === buildingId && Number.isFinite(v.minY)) {
      if (v.minY < best) best = v.minY;
    }
  }
  return best;
}

export function createFollowCamState(config) {
  const cfg = resolveFollowCfg(config);
  return {
    yaw: 0,
    yawVel: 0,
    orbitYaw: 0,
    orbitYawVel: 0,
    orbitPitch: 0.14,
    orbitPitchVel: 0,
    backM: cfg.backM,
    targetBackM: cfg.backM,
    backVel: 0,
    x: 0, xVel: 0,
    y: cfg.upM, yVel: 0,
    z: 0, zVel: 0,
    lookX: 0, lookY: 1.5, lookZ: 0,
    initialized: false,
    idleSec: 0,
    dragging: false,
  };
}

// === STEP_FOLLOW_CAM_STATE ===
// Pure per-frame update returning safe camera { pos, lookAt, indoors, buildingId }.
export function stepFollowCamState(st, body, dt, { config = null, volumes = [], buildings = [], tileSizeM = 2 } = {}) {
  const cfg = resolveFollowCfg(config);
  const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
  const bodyFacing = Number(body?.facing) || 0;

  if (!st.initialized) {
    st.yaw = bodyFacing;
    st.yawVel = 0;
    st.orbitYaw = 0;
    st.orbitYawVel = 0;
    st.orbitPitch = 0.14;
    st.orbitPitchVel = 0;
    st.backM = cfg.backM;
    st.targetBackM = cfg.backM;
    st.backVel = 0;
  }

  // Smooth body facing with angle wraparound
  const targetYaw = st.yaw + wrapAngleDelta(bodyFacing - st.yaw);
  const nextYaw = stepCriticallyDamped(st.yaw, st.yawVel, targetYaw, cfg.smoothTime, safeDt);
  st.yaw = nextYaw.value;
  st.yawVel = nextYaw.velocity;

  // Auto-recenter user orbit after recenterSec without dragging
  if (!st.dragging) {
    st.idleSec += safeDt;
    if (st.idleSec >= cfg.recenterSec) {
      const oy = stepCriticallyDamped(st.orbitYaw, st.orbitYawVel, 0, cfg.smoothTime * 2, safeDt);
      st.orbitYaw = oy.value; st.orbitYawVel = oy.velocity;
      const op = stepCriticallyDamped(st.orbitPitch, st.orbitPitchVel, 0.14, cfg.smoothTime * 2, safeDt);
      st.orbitPitch = op.value; st.orbitPitchVel = op.velocity;
    }
  } else {
    st.idleSec = 0;
  }

  const indoors = findContainingBuilding(body, buildings, tileSizeM);
  const desiredBack = indoors ? Math.min(st.targetBackM, cfg.indoorMaxBackM) : st.targetBackM;
  const nb = stepCriticallyDamped(st.backM, st.backVel, clamp(desiredBack, cfg.minBackM, cfg.maxBackM), cfg.smoothTime, safeDt);
  st.backM = nb.value; st.backVel = nb.velocity;

  const effYaw = st.yaw + st.orbitYaw;
  const effPitch = clamp(st.orbitPitch, cfg.minPitch, cfg.maxPitch);
  const fwdX = Math.sin(effYaw);
  const fwdZ = Math.cos(effYaw);
  const rightX = -Math.cos(effYaw);
  const rightZ = Math.sin(effYaw);

  const roofMinY = indoors ? findBuildingRoofMinY(indoors.id, volumes, cfg.wallHeightM) : Infinity;
  const maxIndoorY = indoors ? Math.max(cfg.minY + 0.2, roofMinY - cfg.indoorCeilingClearM) : Infinity;
  const anchorY = indoors ? Math.min(cfg.upM, maxIndoorY - 0.1) : cfg.upM;

  const horiz = st.backM * Math.cos(effPitch);
  const vert = st.backM * Math.sin(effPitch);
  let desX = body.x - fwdX * horiz + rightX * cfg.sideM;
  let desY = clamp(anchorY + vert, cfg.minY, maxIndoorY);
  let desZ = body.z - fwdZ * horiz + rightZ * cfg.sideM;

  // Keep inside building interior bounds when following indoors
  if (indoors) {
    const pad = cfg.wallThicknessM + cfg.margin + 0.05;
    desX = clamp(desX, indoors.minX + pad, indoors.maxX - pad);
    desZ = clamp(desZ, indoors.minZ + pad, indoors.maxZ - pad);
  }

  // Pull camera closer along segment from body anchor if any wall, tree, or roof sits in between
  const ax = body.x; const ay = anchorY; const az = body.z;
  const dx = desX - ax; const dy = desY - ay; const dz = desZ - az;
  const rayMargin = Math.min(cfg.margin, 0.25);
  let bestT = 1.0;

  for (let i = 0; i < volumes.length; i += 1) {
    const v = volumes[i];
    if (!isObstacleVolume(v, !indoors)) continue;
    const hitT = segmentHitsBox3D(ax, ay, az, dx, dy, dz, v, rayMargin);
    if (hitT !== null && hitT < bestT) bestT = hitT;
  }

  if (bestT < 1.0) {
    const safeT = Math.max(0.05, bestT - 0.05);
    desX = ax + dx * safeT;
    desY = clamp(ay + dy * safeT, cfg.minY, maxIndoorY);
    desZ = az + dz * safeT;
  }

  // Smooth camera position critically damped
  if (!st.initialized) {
    st.x = desX; st.y = desY; st.z = desZ;
    st.xVel = st.yVel = st.zVel = 0;
    st.initialized = true;
  } else {
    const nx = stepCriticallyDamped(st.x, st.xVel, desX, cfg.smoothTime, safeDt);
    const ny = stepCriticallyDamped(st.y, st.yVel, desY, cfg.smoothTime, safeDt);
    const nz = stepCriticallyDamped(st.z, st.zVel, desZ, cfg.smoothTime, safeDt);
    st.x = nx.value; st.xVel = nx.velocity;
    st.y = ny.value; st.yVel = ny.velocity;
    st.z = nz.value; st.zVel = nz.velocity;
  }

  // Final hard safety clamp so smoothed position NEVER clips inside a wall, tree, or roof
  let fx = st.x;
  let fy = clamp(st.y, cfg.minY, maxIndoorY);
  let fz = st.z;

  if (indoors) {
    const pad = cfg.wallThicknessM + cfg.margin + 0.05;
    fx = clamp(fx, indoors.minX + pad, indoors.maxX - pad);
    fz = clamp(fz, indoors.minZ + pad, indoors.maxZ - pad);
    // Re-check any wall/tree volume at final indoor point; pull toward body anchor if hit
    for (let p = 0; p < 5; p += 1) {
      const hitWall = volumes.some((v) => isObstacleVolume(v, false) && isPointInsideVolume({ x: fx, y: fy, z: fz }, v, rayMargin * 0.5));
      if (!hitWall) break;
      fx = ax + (fx - ax) * 0.5;
      fz = az + (fz - az) * 0.5;
    }
  } else {
    const obsVols = volumes.filter((v) => isObstacleVolume(v, true));
    const safe = clampCameraPosition({ x: fx, y: fy, z: fz }, body, obsVols, { margin: rayMargin, minY: cfg.minY });
    fx = safe.x; fy = safe.y; fz = safe.z;
  }

  st.x = fx; st.y = fy; st.z = fz;
  st.lookX = body.x + fwdX * cfg.lookAheadM;
  st.lookY = Math.min(anchorY, 1.55);
  st.lookZ = body.z + fwdZ * cfg.lookAheadM;

  return {
    pos: { x: fx, y: fy, z: fz },
    lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
    indoors: Boolean(indoors),
    buildingId: indoors ? indoors.id : null,
  };
}
