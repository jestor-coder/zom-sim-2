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
    fadeOpacity: Math.max(0.05, Math.min(0.6, Number(dh.fadeOpacity ?? 0.13))),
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
    if (!v || v.objectId !== buildingId || (v.kind !== 'building_wall' && v.kind !== 'building_upper_wall')) continue;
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

// Finds ALL obstructing exterior building walls between camera and followed survivor (indoor & outdoor).
export function findAllObstructingWalls(camPos, botPos, volumes = [], excludeBldgId = null) {
  const map = {};
  if (!camPos || !botPos || !Array.isArray(volumes)) return map;
  for (let i = 0; i < volumes.length; i += 1) {
    const v = volumes[i];
    if (!v || (v.kind !== 'building_wall' && v.kind !== 'building_upper_wall') || !v.objectId || !v.side) continue;
    if (excludeBldgId && v.objectId === excludeBldgId) continue;
    if (segmentHitsBox2D(camPos.x, camPos.z, botPos.x, botPos.z, v, 0.25)) {
      (map[v.objectId] ||= new Set()).add(String(v.side));
    }
  }
  const out = {};
  for (const [bid, set] of Object.entries(map)) out[bid] = [...set].sort();
  return out;
}

// === CREATE_INDOOR_VIEW_CONTROLLER (instant wall phasing for BOTH indoor & outdoor cameras) ===
export function createIndoorViewController(config = null) {
  const dh = resolveIndoorDollhouseCfg(config);
  let state = { buildingId: null, fadedSides: [], extraFaded: {}, fadeOpacity: dh.fadeOpacity };

  function update(_rawDt, { followCam = null, volumes = [], buildings = [], tileSizeM = 2 } = {}) {
    const followed = followCam?.getFollowed?.() || null;
    const indoorInfo = followCam?.getIndoorState?.() || null;
    if (!followed || !followed.body) {
      if (state.buildingId !== null || Object.keys(state.extraFaded).length > 0) {
        state = { buildingId: null, fadedSides: [], extraFaded: {}, fadeOpacity: dh.fadeOpacity };
      }
      return state;
    }
    const camPos = indoorInfo?.camPos || followCam?.camera?.position || followed.body;
    const inBldgId = (indoorInfo?.indoors && indoorInfo?.buildingId) ? indoorInfo.buildingId : null;
    let fadedSides = [];
    if (inBldgId) {
      const bldg = Array.isArray(buildings) ? buildings.find((b) => b && b.id === inBldgId) : null;
      const fp = bldg?.footprint;
      const bldgBounds = fp ? { minX: fp.tx * tileSizeM, maxX: (fp.tx + fp.w) * tileSizeM, minZ: fp.tz * tileSizeM, maxZ: (fp.tz + fp.d) * tileSizeM } : null;
      fadedSides = findObstructingWallSides(camPos, followed.body, inBldgId, volumes, bldgBounds);
    }
    const extraFaded = findAllObstructingWalls(camPos, followed.body, volumes, inBldgId);
    state = { buildingId: inBldgId, fadedSides, extraFaded, fadeOpacity: dh.fadeOpacity };
    return state;
  }

  return {
    update,
    getState: () => ({ ...state, fadedSides: [...state.fadedSides], extraFaded: { ...state.extraFaded } }),
    reset: () => { state = { buildingId: null, fadedSides: [], extraFaded: {}, fadeOpacity: dh.fadeOpacity }; },
  };
}
