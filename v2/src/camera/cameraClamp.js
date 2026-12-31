// === CAMERA_CLAMP ===
// Pure camera collision clamping and critically damped smoothing (NO Three.js, NO DOM, NO window).
// Keeps the camera out of all wall and roof rule volumes (including visually hidden roofs).

const EPS = 0.02;
const SETTLE_EPS = 1e-5;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function isCameraBlockingVolume(vol) {
  if (!vol) return false;
  if (vol.blocksCamera === false) return false;
  return Boolean(
    vol.blocksCamera ||
    vol.kind === 'roof' ||
    vol.kind === 'building_wall' ||
    vol.kind === 'building_upper_wall' ||
    vol.kind === 'building_footprint' ||
    vol.kind === 'army_wall' ||
    vol.kind === 'tree'
  );
}

// === COMPUTE_CAMERA_POSITION ===
export function computeCameraPosition(pose) {
  const pitch = Number(pose.pitch) || 0.6;
  const distance = Math.max(0.5, Number(pose.distance) || 10);
  const yaw = Number(pose.yaw) || 0;
  const targetY = Number(pose.targetY ?? 0.5);
  const horiz = Math.cos(pitch) * distance;
  const vert = Math.sin(pitch) * distance;
  return {
    x: pose.x + Math.sin(yaw) * horiz,
    y: targetY + vert,
    z: pose.z + Math.cos(yaw) * horiz,
  };
}

export function isPointInsideVolume(pt, vol, margin = 0) {
  const m = Math.max(0, Number(margin) || 0);
  return (
    pt.x >= vol.minX - m && pt.x <= vol.maxX + m &&
    pt.y >= vol.minY - m && pt.y <= vol.maxY + m &&
    pt.z >= vol.minZ - m && pt.z <= vol.maxZ + m
  );
}

export function findCollidingVolumes(pt, volumes, margin = 0) {
  if (!Array.isArray(volumes) || volumes.length === 0) return [];
  const hits = [];
  for (const v of volumes) {
    if (!isCameraBlockingVolume(v)) continue;
    if (isPointInsideVolume(pt, v, margin)) hits.push(v);
  }
  return hits;
}

// === CLAMP_CAMERA_POSITION ===
// Resolves any camera position that sits inside a wall or roof volume (including hidden roofs)
// by pushing cleanly out of wall faces or above roof volumes. Guaranteed finite exit.
export function clampCameraPosition(pos, target, volumes, options = {}) {
  const margin = Number(options.margin ?? 0.3);
  const minY = Number(options.minY ?? 0.8);
  const maxIter = Math.max(4, Number(options.maxIterations ?? 8));

  let x = Number(pos?.x ?? 0);
  let y = Math.max(minY, Number(pos?.y ?? minY));
  let z = Number(pos?.z ?? 0);
  const tx = Number(target?.x ?? x);
  const tz = Number(target?.z ?? z);

  let clamped = y !== Number(pos?.y ?? y);
  let pushedAboveRoof = false;
  let iterations = 0;

  if (!Array.isArray(volumes) || volumes.length === 0) {
    return { x, y, z, clamped, pushedAboveRoof, iterations };
  }

  for (let pass = 0; pass < maxIter; pass += 1) {
    const hits = findCollidingVolumes({ x, y, z }, volumes, margin);
    if (hits.length === 0) break;
    clamped = true;
    iterations += 1;

    // 1. Roof volumes: always push cleanly above the highest colliding roof
    const roofHits = hits.filter((v) => v.kind === 'roof');
    if (roofHits.length > 0) {
      let maxRoofY = y;
      for (const rv of roofHits) {
        if (rv.maxY > maxRoofY) maxRoofY = rv.maxY;
      }
      y = Math.max(minY, maxRoofY + margin + EPS);
      pushedAboveRoof = true;
      continue;
    }

    // 2. Wall / solid blocker volumes: push out via minimum-displacement exit face
    const v = hits[0];
    const candidates = [
      { x: v.minX - margin - EPS, y, z, up: false },
      { x: v.maxX + margin + EPS, y, z, up: false },
      { x, y, z: v.minZ - margin - EPS, up: false },
      { x, y, z: v.maxZ + margin + EPS, up: false },
      { x, y: Math.max(minY, v.maxY + margin + EPS), z, up: true },
    ];

    let best = null;
    let bestScore = Infinity;
    for (const c of candidates) {
      const moveDist = Math.hypot(c.x - x, c.y - y, c.z - z);
      const secondaryHits = findCollidingVolumes(c, volumes, margin).length;
      // Strongly prefer a candidate that clears all volumes immediately; slight tie-break toward target
      const targetBias = Math.hypot(c.x - tx, c.z - tz) * 0.001;
      const score = moveDist + secondaryHits * 10 + targetBias;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }

    if (best) {
      x = best.x;
      y = Math.max(minY, best.y);
      z = best.z;
      if (best.up) pushedAboveRoof = true;
    }
  }

  // Final safety lift: if still colliding in a dense multi-volume corner, lift above ALL volumes at (x, z)
  const remaining = findCollidingVolumes({ x, y, z }, volumes, margin);
  if (remaining.length > 0) {
    let topY = y;
    for (const v of volumes) {
      if (!isCameraBlockingVolume(v)) continue;
      if (x >= v.minX - margin && x <= v.maxX + margin && z >= v.minZ - margin && z <= v.maxZ + margin) {
        if (v.maxY > topY) topY = v.maxY;
      }
    }
    y = Math.max(minY, topY + margin + EPS);
    clamped = true;
    pushedAboveRoof = true;
  }

  return { x, y, z, clamped, pushedAboveRoof, iterations };
}

// === CLAMP_RIG_GOAL ===
// Clamps orbit rig goal parameters to bounds and adjusts pitch upward if the goal camera
// position itself would sit inside a roof or wall volume.
export function clampRigGoal(goal, camCfg, worldBoundsM, volumes = []) {
  const minDist = Number(camCfg?.minDistance ?? 3.5);
  const maxDist = Number(camCfg?.maxDistance ?? 210);
  const minPitch = Number(camCfg?.minPitch ?? 0.16);
  const maxPitch = Number(camCfg?.maxPitch ?? 1.38);
  const margin = Number(camCfg?.clampMarginM ?? 0.3);
  const targetY = Number(camCfg?.targetY ?? 0.5);

  const out = {
    x: clamp(Number(goal.x ?? 0), 0, worldBoundsM),
    z: clamp(Number(goal.z ?? 0), 0, worldBoundsM),
    distance: clamp(Number(goal.distance ?? 30), minDist, maxDist),
    yaw: Number(goal.yaw ?? 0),
    pitch: clamp(Number(goal.pitch ?? 0.65), minPitch, maxPitch),
    targetY,
  };

  if (Array.isArray(volumes) && volumes.length > 0) {
    const pos = computeCameraPosition(out);
    if (findCollidingVolumes(pos, volumes, margin).length > 0) {
      const safe = clampCameraPosition(pos, out, volumes, { margin, minY: Number(camCfg?.minCameraYM ?? 0.8) });
      const dx = safe.x - out.x;
      const dy = Math.max(0.1, safe.y - targetY);
      const dz = safe.z - out.z;
      const horiz = Math.hypot(dx, dz);
      const nextDist = Math.hypot(horiz, dy);
      const nextPitch = Math.atan2(dy, Math.max(0.05, horiz));
      if (Number.isFinite(nextPitch) && nextPitch > out.pitch) {
        out.pitch = clamp(nextPitch, minPitch, maxPitch);
        out.distance = clamp(nextDist, minDist, maxDist);
      }
    }
  }

  return out;
}

// === STEP_CRITICALLY_DAMPED ===
// Exact critically damped spring (zero overshoot, zero wobble, deadband snap at rest).
export function stepCriticallyDamped(current, velocity, target, smoothTime, dt) {
  const delta = current - target;
  if (Math.abs(delta) < SETTLE_EPS && Math.abs(velocity) < SETTLE_EPS) {
    return { value: target, velocity: 0 };
  }
  const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
  if (safeDt === 0) return { value: current, velocity };

  const st = Math.max(0.001, Number(smoothTime) || 0.14);
  const omega = 2 / st;
  const x = omega * safeDt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const temp = (velocity + omega * delta) * safeDt;
  let nextVel = (velocity - omega * temp) * exp;
  let nextVal = target + (delta + temp) * exp;

  // Prevent numerical overshoot past target
  if ((target - current > 0) === (nextVal > target)) {
    nextVal = target;
    nextVel = 0;
  }
  if (Math.abs(nextVal - target) < SETTLE_EPS && Math.abs(nextVel) < SETTLE_EPS) {
    return { value: target, velocity: 0 };
  }
  return { value: nextVal, velocity: nextVel };
}

