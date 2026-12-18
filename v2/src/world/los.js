// === LINE_OF_SIGHT ===
// Pure 2D line-of-sight query against sight-blocking rule volumes and dense jungle tiles.
// Zero Three.js, zero DOM, zero window.

function toWorldPoint(pt, tileSizeM) {
  if (!pt) return null;
  if (Number.isFinite(pt.x) && Number.isFinite(pt.z)) {
    return { x: Number(pt.x), z: Number(pt.z) };
  }
  if (Number.isFinite(pt.tx) && Number.isFinite(pt.tz)) {
    return { x: (pt.tx + 0.5) * tileSizeM, z: (pt.tz + 0.5) * tileSizeM };
  }
  return null;
}

// Slab test for 2D segment P(t) = a + t*(b - a), t in [tMin, tMax] vs [minX..maxX, minZ..maxZ]
function segmentHitsAabb2D(ax, az, dx, dz, minX, minZ, maxX, maxZ, tMin, tMax) {
  let lo = tMin;
  let hi = tMax;

  if (Math.abs(dx) < 1e-9) {
    if (ax < minX || ax > maxX) return false;
  } else {
    let t1 = (minX - ax) / dx;
    let t2 = (maxX - ax) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
    if (lo > hi) return false;
  }

  if (Math.abs(dz) < 1e-9) {
    if (az < minZ || az > maxZ) return false;
  } else {
    let t1 = (minZ - az) / dz;
    let t2 = (maxZ - az) / dz;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
    if (lo > hi) return false;
  }

  return hi >= lo;
}

export function createLineOfSight(state, collision) {
  const { size, tileSizeM, terrain } = state.map;

  function hasLineOfSight(rawA, rawB) {
    const a = toWorldPoint(rawA, tileSizeM);
    const b = toWorldPoint(rawB, tileSizeM);
    if (!a || !b) return false;

    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return true;

    const minSegX = Math.min(a.x, b.x);
    const maxSegX = Math.max(a.x, b.x);
    const minSegZ = Math.min(a.z, b.z);
    const maxSegZ = Math.max(a.z, b.z);
    const epsT = Math.min(0.05, 0.05 / dist);

    // 1. Check all sight-blocking rule volumes (walls, army walls, alive trees, boarded openings)
    const volumes = typeof collision.getRuleVolumesRaw === 'function' ? collision.getRuleVolumesRaw() : collision.getRuleVolumes();
    for (const v of volumes) {
      if (!v.blocksSight || v.kind === 'roof') continue;
      if (v.maxX < minSegX || v.minX > maxSegX || v.maxZ < minSegZ || v.minZ > maxSegZ) continue;
      if (segmentHitsAabb2D(a.x, a.z, dx, dz, v.minX, v.minZ, v.maxX, v.maxZ, epsT, 1 - epsT)) {
        return false;
      }
    }

    // 2. Dense off-road jungle terrain tiles block sight
    const stepM = tileSizeM * 0.45;
    const steps = Math.max(1, Math.ceil(dist / stepM));
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const tx = Math.floor((a.x + dx * t) / tileSizeM);
      const tz = Math.floor((a.z + dz * t) / tileSizeM);
      if (tx < 0 || tz < 0 || tx >= size || tz >= size) return false;
      if (terrain[tz][tx] === 'jungle') return false;
    }

    return true;
  }

  return { hasLineOfSight };
}
