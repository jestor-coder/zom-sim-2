// === FOLLOW_CAM_MATH ===
// Pure 3rd-person shoulder follow camera math & obstacle/indoor clamping.
// Reuses cameraClamp.js primitives; zero Three.js, zero DOM, zero window.

import {
  stepCriticallyDamped,
  clampCameraPosition,
  isCameraBlockingVolume,
  findCollidingVolumes,
} from './cameraClamp.js';
import { resolveIndoorDollhouseCfg } from './indoorView.js';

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
    minBotClearanceM: Math.max(0.4, Number(f.minBotClearanceM ?? 0.95)),
    headLiftYM: Math.max(1.8, Number(f.headLiftYM ?? 2.15)),
    otherBotClearanceM: Math.max(0.35, Number(f.otherBotClearanceM ?? 0.75)),
    margin: Math.max(0.15, Number(config?.camera?.clampMarginM ?? 0.3)),
    minY: Math.max(0.5, Number(config?.camera?.minCameraYM ?? 0.8)),
    wallThicknessM: Number(config?.collision?.wallThicknessM ?? 0.34),
    wallHeightM: Number(config?.buildings?.wallHeightM ?? 3.0),
  };
}

export function isObstacleVolume(v, includeRoof) {
  if (!v) return false;
  if (v.kind === 'roof') return includeRoof;
  return isCameraBlockingVolume(v) || v.kind === 'tree';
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
    shotPreset: null,
    wasIndoors: false,
    indoorBlendSec: 0,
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
    return { x: ax + dx * safeT, y: Math.max(minY, ay + dy * safeT), z: az + dz * safeT, pulled: true };
  }
  return { x: px, y: py, z: pz, pulled: false };
}

export function stepFollowCamState(st, body, dt, { config = null, volumes = [], buildings = [], tileSizeM = 2, bots = [], zombies = [] } = {}) {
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
  const isIndoorsNow = Boolean(indoors);
  if (isIndoorsNow !== st.wasIndoors) {
    st.wasIndoors = isIndoorsNow;
    st.indoorBlendSec = 0.65;
    st.indoorYaw = isIndoorsNow ? Math.round((st.yaw - Math.PI * 0.25) / (Math.PI * 0.5)) * (Math.PI * 0.5) + Math.PI * 0.25 : null;
  }
  if (st.indoorBlendSec > 0) st.indoorBlendSec = Math.max(0, st.indoorBlendSec - safeDt);

  const dh = resolveIndoorDollhouseCfg(config);
  const preset = !indoors ? st.shotPreset : null;
  const moveSmooth = (indoors || st.indoorBlendSec > 0) ? 0.22 : cfg.smoothTime;
  const targetBack = indoors ? dh.backM : (preset ? Number(preset.backM ?? cfg.backM) : st.targetBackM);
  const nb = stepCriticallyDamped(st.backM, st.backVel, clamp(targetBack, cfg.minBackM, cfg.maxBackM), moveSmooth, safeDt);
  st.backM = nb.value; st.backVel = nb.velocity;

  const effYaw = (indoors && Number.isFinite(st.indoorYaw) ? st.indoorYaw : st.yaw) + st.orbitYaw;
  const basePitch = preset && Number.isFinite(preset.pitch) ? Number(preset.pitch) : 0.14;
  const effPitch = clamp(st.orbitPitch + (basePitch - 0.14), cfg.minPitch, cfg.maxPitch);
  const fwdX = Math.sin(effYaw);
  const fwdZ = Math.cos(effYaw);
  const rightX = -Math.cos(effYaw);
  const rightZ = Math.sin(effYaw);

  const rayMargin = Math.min(cfg.margin, 0.25);
  let desX; let desY; let desZ;

  if (indoors) {
    const pitchRad = (dh.pitchDeg * Math.PI) / 180;
    const horiz = st.backM * Math.cos(pitchRad * 0.45);
    desX = body.x - fwdX * horiz;
    desY = Math.max(cfg.minY, dh.heightM);
    desZ = body.z - fwdZ * horiz;
    const inObs = volumes.filter((v) => v.objectId !== indoors.id && isObstacleVolume(v, true));
    const inPull = rayPullAgainstVolumes(body.x, 1.2, body.z, desX, desY, desZ, inObs, rayMargin, cfg.minY);
    if (inPull.pulled) { desX = inPull.x; desY = inPull.y; desZ = inPull.z; }
  } else {
    const anchorY = preset && Number.isFinite(preset.heightM) ? Number(preset.heightM) : cfg.upM;
    const sideOffset = preset && Number.isFinite(preset.sideM) ? Number(preset.sideM) : cfg.sideM;
    const horiz = st.backM * Math.cos(effPitch);
    const vert = st.backM * Math.sin(effPitch);
    desX = body.x - fwdX * horiz + rightX * sideOffset;
    desY = Math.max(cfg.minY, anchorY + vert);
    desZ = body.z - fwdZ * horiz + rightZ * sideOffset;

    const ax = body.x; const ay = Math.min(anchorY, 1.7); const az = body.z;
    const dx = desX - ax; const dy = desY - ay; const dz = desZ - az;
    let bestT = 1.0;
    for (let i = 0; i < volumes.length; i += 1) {
      const v = volumes[i];
      if (!isObstacleVolume(v, true)) continue;
      const hitT = segmentHitsBox3D(ax, ay, az, dx, dy, dz, v, rayMargin);
      if (hitT !== null && hitT < bestT) bestT = hitT;
    }
    if (bestT < 1.0) {
      const safeT = backoffT(bestT, Math.hypot(dx, dy, dz));
      desX = ax + dx * safeT;
      desY = Math.max(cfg.minY, ay + dy * safeT);
      desZ = az + dz * safeT;
    }
  }

  if (!st.initialized) {
    st.x = desX; st.y = desY; st.z = desZ;
    st.xVel = st.yVel = st.zVel = 0;
    st.initialized = true;
  } else {
    const nx = stepCriticallyDamped(st.x, st.xVel, desX, moveSmooth, safeDt);
    const ny = stepCriticallyDamped(st.y, st.yVel, desY, moveSmooth, safeDt);
    const nz = stepCriticallyDamped(st.z, st.zVel, desZ, moveSmooth, safeDt);
    st.x = nx.value; st.xVel = nx.velocity;
    st.y = ny.value; st.yVel = ny.velocity;
    st.z = nz.value; st.zVel = nz.velocity;
  }

  const obsVols = volumes.filter((v) => {
    if (indoors && v.objectId === indoors.id) return false;
    return isObstacleVolume(v, true);
  });
  // Post-smooth ray pull-in against obstacle volumes (outdoor walls + indoor neighbour buildings)
  const anchorYPost = indoors ? 1.2 : Math.min(cfg.upM, 1.7);
  let moved = false;
  const pulled = rayPullAgainstVolumes(body.x, anchorYPost, body.z, st.x, st.y, st.z, obsVols, rayMargin, cfg.minY);
  if (pulled.pulled) { st.x = pulled.x; st.y = pulled.y; st.z = pulled.z; moved = true; }
  const safe = clampCameraPosition({ x: st.x, y: st.y, z: st.z }, body, obsVols, { margin: rayMargin, minY: cfg.minY });
  st.x = safe.x; st.y = safe.y; st.z = safe.z;
  if (safe.clamped) {
    moved = true;
    // Wrong-side push: if the clamp put the camera on the far side of a thin wall, pull back toward the bot
    const re = rayPullAgainstVolumes(body.x, anchorYPost, body.z, st.x, st.y, st.z, obsVols, rayMargin, cfg.minY);
    // Only accept if the pulled spot is itself clear (don't undo a lift above a roof)
    if (re.pulled && findCollidingVolumes({ x: re.x, y: re.y, z: re.z }, obsVols, rayMargin).length === 0) { st.x = re.x; st.y = re.y; st.z = re.z; }
  }

  // Keep camera clear of nearby teammates' and zombies' bodies
  const nearBodies = [...(Array.isArray(bots) ? bots : []), ...(Array.isArray(zombies) ? zombies : [])];
  if (nearBodies.length && st.y < cfg.headLiftYM) {
    for (let i = 0; i < nearBodies.length; i += 1) {
      const ob = nearBodies[i];
      if (!ob || ob.dead || ob.escaped || ob.hp <= 0 || ob.id === body.id || !Number.isFinite(ob.x) || !Number.isFinite(ob.z)) continue;
      const bx = st.x - ob.x, bz = st.z - ob.z, d = Math.hypot(bx, bz);
      if (d < cfg.otherBotClearanceM) {
        const ux = d > 0.02 ? bx / d : rightX, uz = d > 0.02 ? bz / d : rightZ;
        const cand = clampCameraPosition({ x: ob.x + ux * cfg.otherBotClearanceM, y: st.y, z: ob.z + uz * cfg.otherBotClearanceM }, body, obsVols, { margin: rayMargin, minY: cfg.minY });
        st.x = cand.x; st.y = cand.y; st.z = cand.z; moved = true;
      }
    }
  }
  // Enforce minimum standoff from followed bot (or lift cleanly above head when wall-pinned)
  const selfDx = st.x - body.x, selfDz = st.z - body.z, selfDist = Math.hypot(selfDx, selfDz);
  if (!indoors && selfDist < cfg.minBotClearanceM && st.y < cfg.headLiftYM) {
    const ux = selfDist > 0.02 ? selfDx / selfDist : -fwdX, uz = selfDist > 0.02 ? selfDz / selfDist : -fwdZ;
    const pushX = body.x + ux * cfg.minBotClearanceM, pushZ = body.z + uz * cfg.minBotClearanceM;
    const pushRay = rayPullAgainstVolumes(body.x, anchorYPost, body.z, pushX, st.y, pushZ, obsVols, rayMargin, cfg.minY);
    if (!pushRay.pulled) { st.x = pushX; st.z = pushZ; moved = true; }
    else {
      const lifted = clampCameraPosition({ x: st.x, y: Math.max(st.y, cfg.headLiftYM), z: st.z }, body, obsVols, { margin: rayMargin, minY: cfg.minY });
      st.x = lifted.x; st.y = lifted.y; st.z = lifted.z; moved = true;
    }
  }
  // Any post-smooth correction: drop spring velocity so the spring can't fight it (corner shake)
  if (moved) { st.xVel = 0; st.yVel = 0; st.zVel = 0; }

  if (indoors) {
    st.lookX = body.x;
    st.lookY = 1.0;
    st.lookZ = body.z;
  } else {
    st.lookX = body.x + fwdX * cfg.lookAheadM;
    st.lookY = Math.min(cfg.upM, 1.55);
    st.lookZ = body.z + fwdZ * cfg.lookAheadM;
  }

  return {
    pos: { x: st.x, y: st.y, z: st.z },
    lookAt: { x: st.lookX, y: st.lookY, z: st.lookZ },
    indoors: Boolean(indoors),
    buildingId: indoors ? indoors.id : null,
  };
}

