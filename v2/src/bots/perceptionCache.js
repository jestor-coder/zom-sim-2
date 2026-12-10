// === PERCEPTION_CACHE ===
// Pure zero-allocation LOS & view-cone cache shared by botManager and zombieManager.
// Refreshed on world:changed; exact same 2D AABB + jungle math as world/los.js & perception.js.
// Zero Three.js, zero DOM, zero window.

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

export function createCachedPerception(world, config) {
  const { size, tileSizeM } = world.getMapInfo();
  const terrain = world.getTerrainGrid();
  const percCfg = config?.perception || {};
  const survCfg = percCfg.survivor || { dayM: 40, coneDeg: 120, nightM: 15, flashlightM: 25, closeM: 3 };
  const zombCfg = percCfg.zombie || { dayM: 15, nightM: 8 };
  const halfConeCos = Math.cos(((Number(survCfg.coneDeg ?? 120) * 0.5) * Math.PI) / 180) - 1e-6;
  const closeM = Number(survCfg.closeM ?? 3);

  let sightVolumes = [];
  let cachedObjects = [];
  let version = 0;

  function refresh() {
    version += 1;
    sightVolumes = world.getRuleVolumes().filter((v) => v.blocksSight && v.kind !== 'roof');
    cachedObjects = world.getObjects();
  }

  function hasLineOfSight(a, b) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return true;
    const minSegX = Math.min(a.x, b.x);
    const maxSegX = Math.max(a.x, b.x);
    const minSegZ = Math.min(a.z, b.z);
    const maxSegZ = Math.max(a.z, b.z);
    const epsT = Math.min(0.05, 0.05 / dist);

    for (let i = 0; i < sightVolumes.length; i += 1) {
      const v = sightVolumes[i];
      if (v.maxX < minSegX || v.minX > maxSegX || v.maxZ < minSegZ || v.minZ > maxSegZ) continue;
      if (segmentHitsAabb2D(a.x, a.z, dx, dz, v.minX, v.minZ, v.maxX, v.maxZ, epsT, 1 - epsT)) return false;
    }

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

  function inViewCone(origin, facingVec, target, opts = {}) {
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    const dist = Math.hypot(dx, dz);
    if (opts.kind === 'zombie') {
      const maxRange = opts.night ? Number(zombCfg.nightM ?? 8) : Number(zombCfg.dayM ?? 15);
      if (dist > maxRange) return false;
      return hasLineOfSight(origin, target);
    }
    const maxRange = opts.night
      ? (opts.flashlight ? Number(survCfg.flashlightM ?? 25) : Number(survCfg.nightM ?? 15))
      : Number(survCfg.dayM ?? 40);
    if (dist > maxRange) return false;
    if (dist > closeM && dist >= 1e-6) {
      if ((dx * facingVec.x + dz * facingVec.z) / dist < halfConeCos) return false;
    }
    return hasLineOfSight(origin, target);
  }

  refresh();
  return { refresh, hasLineOfSight, inViewCone, getObjects: () => cachedObjects, getVersion: () => version };
}
