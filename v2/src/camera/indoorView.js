// === INDOOR_VIEW ===
// Pure dollhouse cutaway helpers for indoor & outdoor follow/Story camera.
// Tests which exterior walls (including doors/windows and upper-floor volumes) of the
// followed bot's building and any obstructing neighbor buildings lie between the camera
// and the bot using fast 2D segment-vs-box checks (zero raycaster, zero Three.js).

export function resolveIndoorDollhouseCfg(config = null) {
  const dh = config?.camera?.follow?.indoorDollhouse || {};
  return {
    backM: Math.max(3.5, Number(dh.backM ?? 5.8)),
    heightM: Math.max(4.0, Number(dh.heightM ?? 5.4)),
    pitchDeg: Math.max(20, Math.min(75, Number(dh.pitchDeg ?? 45))),
    fadeOpacity: Math.max(0.05, Math.min(0.6, Number(dh.fadeOpacity ?? 0.13))),
    scanIntervalRealSec: Math.max(0.05, Number(dh.fastScanIntervalRealSec ?? Math.min(0.08, Number(dh.scanIntervalRealSec ?? 0.2)))),
    camJumpRescanM: Math.max(0.25, Number(dh.camJumpRescanM ?? 0.65)),
    wallNearPadM: Math.max(0.2, Number(dh.wallNearPadM ?? 0.55)),
    sideFadeThresholdM: Math.max(0.05, Number(dh.sideFadeThresholdM ?? 0.35)),
    sideFadeHysteresisM: Math.max(0.0, Number(dh.sideFadeHysteresisM ?? 0.2)),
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

function isPointNearBox2D(px, pz, box, pad = 0.5) {
  return (
    px >= Number(box.minX) - pad && px <= Number(box.maxX) + pad &&
    pz >= Number(box.minZ) - pad && pz <= Number(box.maxZ) + pad
  );
}

function resolveWallVolumeMeta(v) {
  if (!v) return null;
  if (v.kind === 'building_wall' || v.kind === 'building_upper_wall') {
    return v.objectId && v.side ? { bldgId: String(v.objectId), sides: [String(v.side)] } : null;
  }
  if (v.kind === 'door' || v.kind === 'window') {
    const bid = v.buildingId ? String(v.buildingId) : null;
    const s = v.side || v.facing;
    if (bid && (s === 'N' || s === 'S' || s === 'E' || s === 'W')) {
      return { bldgId: bid, sides: [String(s)] };
    }
    return null;
  }
  if (v.kind === 'building_footprint' && v.objectId) {
    return { bldgId: String(v.objectId), sides: ['N', 'S', 'E', 'W'] };
  }
  return null;
}

// Returns sorted array of obstructing wall sides ('N'|'S'|'E'|'W') for buildingId ONLY
export function findObstructingWallSides(camPos, botPos, buildingId, volumes = [], bldgBounds = null, opts = null) {
  if (!camPos || !botPos || !buildingId) return [];
  const sides = new Set();
  const nearPad = Math.max(0.2, Number(opts?.wallNearPadM ?? 0.55));

  for (let i = 0; i < volumes.length; i += 1) {
    const meta = resolveWallVolumeMeta(volumes[i]);
    if (!meta || meta.bldgId !== buildingId) continue;
    if (
      segmentHitsBox2D(camPos.x, camPos.z, botPos.x, botPos.z, volumes[i], 0.22) ||
      isPointNearBox2D(camPos.x, camPos.z, volumes[i], nearPad)
    ) {
      for (const s of meta.sides) sides.add(s);
    }
  }

  if (bldgBounds) {
    const cx = (Number(bldgBounds.minX) + Number(bldgBounds.maxX)) * 0.5;
    const cz = (Number(bldgBounds.minZ) + Number(bldgBounds.maxZ)) * 0.5;
    const prevSet = opts?.prevSides instanceof Set ? opts.prevSides : (Array.isArray(opts?.prevSides) ? new Set(opts.prevSides) : null);
    const thOn = Math.max(0.05, Number(opts?.thresholdM ?? 0.35));
    const thOff = Math.max(0.02, thOn - Math.max(0, Number(opts?.hysteresisM ?? 0.2)));
    const dx = camPos.x - cx;
    const dz = camPos.z - cz;
    if (dx > (prevSet?.has('E') ? thOff : thOn)) sides.add('E');
    else if (dx < -(prevSet?.has('W') ? thOff : thOn)) sides.add('W');
    if (dz > (prevSet?.has('S') ? thOff : thOn)) sides.add('S');
    else if (dz < -(prevSet?.has('N') ? thOff : thOn)) sides.add('N');
  }

  return [...sides].sort();
}

// Finds ALL obstructing exterior building walls between camera and followed survivor (indoor & outdoor).
export function findAllObstructingWalls(camPos, botPos, volumes = [], excludeBldgId = null, prevExtraFaded = null) {
  const map = {};
  if (!camPos || !botPos || !Array.isArray(volumes)) return map;
  for (let i = 0; i < volumes.length; i += 1) {
    const v = volumes[i];
    const meta = resolveWallVolumeMeta(v);
    if (!meta) continue;
    if (excludeBldgId && meta.bldgId === excludeBldgId) continue;
    const prevSides = prevExtraFaded && prevExtraFaded[meta.bldgId];
    const wasFaded = Boolean(
      prevSides && meta.sides.some((s) => (prevSides instanceof Set ? prevSides.has(s) : (Array.isArray(prevSides) && prevSides.includes(s))))
    );
    const pad = wasFaded ? 0.5 : 0.3;
    if (segmentHitsBox2D(camPos.x, camPos.z, botPos.x, botPos.z, v, pad)) {
      const targetSet = (map[meta.bldgId] ||= new Set());
      for (const s of meta.sides) targetSet.add(s);
    }
  }
  const out = {};
  for (const [bid, set] of Object.entries(map)) out[bid] = [...set].sort();
  return out;
}

// === CREATE_INDOOR_VIEW_CONTROLLER (throttled wall phasing for BOTH indoor & outdoor cameras) ===
export function createIndoorViewController(config = null) {
  const dh = resolveIndoorDollhouseCfg(config);
  let state = { buildingId: null, fadedSides: [], extraFaded: {}, fadeOpacity: dh.fadeOpacity };
  let scanTimer = dh.scanIntervalRealSec;
  let lastFollowedId = null;
  let lastInBldgId = null;
  let lastCamX = NaN;
  let lastCamZ = NaN;

  function reset() {
    state = { buildingId: null, fadedSides: [], extraFaded: {}, fadeOpacity: dh.fadeOpacity };
    scanTimer = dh.scanIntervalRealSec;
    lastFollowedId = null;
    lastInBldgId = null;
    lastCamX = NaN;
    lastCamZ = NaN;
  }

  function update(rawDt, { followCam = null, volumes = [], buildings = [], tileSizeM = 2 } = {}) {
    const followed = followCam?.getFollowed?.() || null;
    const indoorInfo = followCam?.getIndoorState?.() || null;
    if (!followed || !followed.body) {
      if (state.buildingId !== null || Object.keys(state.extraFaded).length > 0 || lastFollowedId !== null) {
        reset();
      }
      return state;
    }
    const camPos = indoorInfo?.camPos || followCam?.camera?.position || followed.body;
    const followedId = followed.id ?? followed.body?.id ?? followed.body;
    const inBldgId = (indoorInfo?.indoors && indoorInfo?.buildingId) ? indoorInfo.buildingId : null;
    const dt = Math.max(0, Math.min(Number(rawDt) || 0, Math.max(0.5, dh.scanIntervalRealSec)));
    const camJumped = Number.isFinite(lastCamX) && Number.isFinite(lastCamZ) &&
      Math.hypot(camPos.x - lastCamX, camPos.z - lastCamZ) > dh.camJumpRescanM;
    const immediate = followedId !== lastFollowedId || inBldgId !== lastInBldgId || camJumped;

    lastCamX = camPos.x;
    lastCamZ = camPos.z;
    scanTimer += dt;
    if (!immediate && scanTimer < dh.scanIntervalRealSec) {
      return state;
    }
    scanTimer = 0;
    lastFollowedId = followedId;
    lastInBldgId = inBldgId;

    let fadedSides = [];
    if (inBldgId) {
      const bldg = Array.isArray(buildings) ? buildings.find((b) => b && b.id === inBldgId) : null;
      const fp = bldg?.footprint;
      const bldgBounds = fp ? { minX: fp.tx * tileSizeM, maxX: (fp.tx + fp.w) * tileSizeM, minZ: fp.tz * tileSizeM, maxZ: (fp.tz + fp.d) * tileSizeM } : null;
      fadedSides = findObstructingWallSides(camPos, followed.body, inBldgId, volumes, bldgBounds, {
        prevSides: state.buildingId === inBldgId ? state.fadedSides : null,
        thresholdM: dh.sideFadeThresholdM,
        hysteresisM: dh.sideFadeHysteresisM,
        wallNearPadM: dh.wallNearPadM,
      });
    }
    const extraFaded = findAllObstructingWalls(camPos, followed.body, volumes, inBldgId, state.extraFaded);
    state = { buildingId: inBldgId, fadedSides, extraFaded, fadeOpacity: dh.fadeOpacity };
    return state;
  }

  return {
    update,
    getState: () => ({ ...state, fadedSides: [...state.fadedSides], extraFaded: { ...state.extraFaded } }),
    reset,
  };
}
