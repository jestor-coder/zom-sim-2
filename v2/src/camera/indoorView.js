// === INDOOR_VIEW ===
// Pure dollhouse cutaway helpers for indoor follow/Story camera (Task 3).
// Tests which exterior walls of ONLY the followed bot's building lie between the camera
// and the bot using a fast 2D segment-vs-box check (at most 5 Hz, zero raycaster, zero Three.js).

export function resolveIndoorDollhouseCfg(config = null) {
  const dh = config?.camera?.follow?.indoorDollhouse || {};
  return {
    backM: Math.max(3.5, Number(dh.backM ?? 5.8)),
    heightM: Math.max(4.0, Number(dh.heightM ?? 5.4)),
    pitchDeg: Math.max(20, Math.min(75, Number(dh.pitchDeg ?? 45))),
    fadeOpacity: Math.max(0.05, Math.min(0.6, Number(dh.fadeOpacity ?? 0.18))),
    scanIntervalRealSec: Math.max(0.1, Number(dh.scanIntervalRealSec ?? 0.2)),
  };
}

// 2D slab intersection test for segment A(ax, az) -> B(bx, bz) against box [minX..maxX, minZ..maxZ]
export function segmentHitsBox2D(ax, az, bx, bz, box, pad = 0) {
  const dx = bx - ax;
  const dz = bz - az;
  let lo = 0;
  let hi = 1;
  const minX = Number(box.minX) - pad;
  const maxX = Number(box.maxX) + pad;
  const minZ = Number(box.minZ) - pad;
  const maxZ = Number(box.maxZ) + pad;

  if (Math.abs(dx) < 1e-8) {
    if (ax < minX || ax > maxX) return false;
  } else {
    let t1 = (minX - ax) / dx;
    let t2 = (maxX - ax) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
    if (lo > hi) return false;
  }

  if (Math.abs(dz) < 1e-8) {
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

// Returns sorted array of obstructing wall sides ('N'|'S'|'E'|'W') for buildingId ONLY
export function findObstructingWallSides(camPos, botPos, buildingId, volumes = [], bldgBounds = null) {
  if (!camPos || !botPos || !buildingId) return [];
  const sides = new Set();

  for (let i = 0; i < volumes.length; i += 1) {
    const v = volumes[i];
    if (!v || v.objectId !== buildingId || v.kind !== 'building_wall') continue;
    if (segmentHitsBox2D(camPos.x, camPos.z, botPos.x, botPos.z, v, 0.15)) {
      if (v.side) sides.add(String(v.side));
    }
  }

  if (bldgBounds) {
    if (camPos.z < bldgBounds.minZ && botPos.z >= bldgBounds.minZ) sides.add('N');
    if (camPos.z > bldgBounds.maxZ && botPos.z <= bldgBounds.maxZ) sides.add('S');
    if (camPos.x < bldgBounds.minX && botPos.x >= bldgBounds.minX) sides.add('W');
    if (camPos.x > bldgBounds.maxX && botPos.x <= bldgBounds.maxX) sides.add('E');
  }

  return [...sides].sort();
}

// === CREATE_INDOOR_VIEW_CONTROLLER (throttled at <= 5 Hz for phone FPS) ===
export function createIndoorViewController(config = null) {
  const dh = resolveIndoorDollhouseCfg(config);
  let accumSec = dh.scanIntervalRealSec;
  let state = { buildingId: null, fadedSides: [], fadeOpacity: dh.fadeOpacity };

  function update(rawDt, { followCam = null, volumes = [], buildings = [], tileSizeM = 2 } = {}) {
    const dt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
    const followed = followCam?.getFollowed?.() || null;
    const indoorInfo = followCam?.getIndoorState?.() || null;

    if (!followed || !followed.body || !indoorInfo?.indoors || !indoorInfo.buildingId) {
      if (state.buildingId !== null) {
        state = { buildingId: null, fadedSides: [], fadeOpacity: dh.fadeOpacity };
      }
      accumSec = dh.scanIntervalRealSec;
      return state;
    }

    accumSec += dt;
    if (accumSec < dh.scanIntervalRealSec && state.buildingId === indoorInfo.buildingId) {
      return state;
    }
    accumSec = 0;

    const bldg = Array.isArray(buildings) ? buildings.find((b) => b && b.id === indoorInfo.buildingId) : null;
    const fp = bldg?.footprint;
    const bldgBounds = fp ? {
      minX: fp.tx * tileSizeM,
      maxX: (fp.tx + fp.w) * tileSizeM,
      minZ: fp.tz * tileSizeM,
      maxZ: (fp.tz + fp.d) * tileSizeM,
    } : null;

    const camPos = indoorInfo.camPos || followCam?.camera?.position || followed.body;
    const fadedSides = findObstructingWallSides(camPos, followed.body, indoorInfo.buildingId, volumes, bldgBounds);
    state = { buildingId: indoorInfo.buildingId, fadedSides, fadeOpacity: dh.fadeOpacity };
    return state;
  }

  return {
    update,
    getState: () => ({ ...state, fadedSides: [...state.fadedSides] }),
    reset: () => { state = { buildingId: null, fadedSides: [], fadeOpacity: dh.fadeOpacity }; accumSec = dh.scanIntervalRealSec; },
  };
}
