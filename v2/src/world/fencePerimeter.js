// === FENCE_PERIMETER ===
// Pure perimeter computation from any building's footprint (or its open yard when present).
// Reserves >= 1 gate tile per road-facing side (and >= 2 gates total) nearest base doors.
// Gate tiles are NEVER returned as solid fence tiles. Zero hardcoded coordinates or slots.
// Also creates pure fence_segment (solid or gate) object records for mutators.js.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from './tags.js';

const SIDE_NORMALS = Object.freeze({
  N: [0, -1],
  S: [0, 1],
  E: [1, 0],
  W: [-1, 0],
});
const OPPOSITE_SIDE = Object.freeze({ N: 'S', S: 'N', E: 'W', W: 'E' });

function rectContainsRect(outer, inner) {
  if (!outer || !inner) return false;
  return outer.tx <= inner.tx && outer.tz <= inner.tz &&
    (outer.tx + outer.w) >= (inner.tx + inner.w) &&
    (outer.tz + outer.d) >= (inner.tz + inner.d);
}

function findYardBoundsForBuilding(world, bldg) {
  const fp = bldg?.footprint;
  if (!fp || typeof world.getPlaces !== 'function') return null;
  for (const place of world.getPlaces()) {
    const tags = Array.isArray(place?.tags) ? place.tags : [];
    if (!tags.includes('yard') || !place.bounds) continue;
    if (rectContainsRect(place.bounds, fp)) return place.bounds;
  }
  return null;
}

function getBaseDoors(world, bldg) {
  const doors = [];
  if (Array.isArray(bldg.props?.doorIds)) {
    for (const dId of bldg.props.doorIds) {
      const d = world.getObject(dId);
      if (d) doors.push(d);
    }
  }
  if (!doors.length && Array.isArray(bldg.props?.doors)) {
    for (const d of bldg.props.doors) {
      doors.push({ tx: d.tile?.tx ?? d.outsideTile?.tx, tz: d.tile?.tz ?? d.outsideTile?.tz, props: d });
    }
  }
  return doors;
}

function collectDoorPerimeterExits(doors, minX, maxX, minZ, maxZ) {
  const exits = new Set();
  const maxStep = Math.max(maxX - minX, maxZ - minZ) + 2;
  for (const d of doors) {
    const out = d.props?.outsideTile;
    const base = d.props?.tile || { tx: d.tx, tz: d.tz };
    if (!out) continue;
    exits.add(`${out.tx},${out.tz}`);
    const dx = Math.sign(out.tx - base.tx);
    const dz = Math.sign(out.tz - base.tz);
    if (dx !== 0 || dz !== 0) {
      let cx = out.tx;
      let cz = out.tz;
      for (let s = 0; s < maxStep; s += 1) {
        if (cx === minX || cx === maxX || cz === minZ || cz === maxZ) {
          exits.add(`${cx},${cz}`);
          break;
        }
        cx += dx;
        cz += dz;
      }
    }
  }
  return exits;
}

function isInsideOtherBuilding(world, bldgId, tx, tz) {
  for (const o of world.objectAt(tx, tz)) {
    if (o.kind === 'building' && o.id !== bldgId) return true;
  }
  return false;
}

function isAdjacentToWaterSource(world, tx, tz) {
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (const o of world.objectAt(tx + dx, tz + dz)) {
      if (o.kind === 'water_source') return true;
    }
  }
  return false;
}

function sideFacesRoad(world, sideTiles, facing, lookTiles = 8) {
  const [dx, dz] = SIDE_NORMALS[facing] || [0, 0];
  if (dx === 0 && dz === 0) return false;
  for (const pt of sideTiles) {
    for (let step = 1; step <= lookTiles; step += 1) {
      const nx = pt.tx + dx * step;
      const nz = pt.tz + dz * step;
      if (!world.inBounds(nx, nz)) break;
      const t = world.getTileType(nx, nz);
      if (t === 'road' || t === 'sidewalk') return true;
      if (t === 'jungle' || t === 'water') break;
    }
  }
  return false;
}

function distSqToNearestDoor(pt, doors, bldg) {
  if (!doors.length) {
    const cx = bldg.footprint.tx + bldg.footprint.w * 0.5;
    const cz = bldg.footprint.tz + bldg.footprint.d * 0.5;
    return (pt.tx - cx) ** 2 + (pt.tz - cz) ** 2;
  }
  let best = Infinity;
  for (const d of doors) {
    const ref = d.props?.outsideTile || d.props?.tile || { tx: d.tx, tz: d.tz };
    const dist = (pt.tx - ref.tx) ** 2 + (pt.tz - ref.tz) ** 2;
    if (dist < best) best = dist;
  }
  return best;
}

function pickBestGateOnSide(sideTiles, doors, bldg, minX, maxX, minZ, maxZ) {
  if (!sideTiles.length) return null;
  const nonCorners = sideTiles.filter((p) => {
    const isCorner = (p.tx === minX || p.tx === maxX) && (p.tz === minZ || p.tz === maxZ);
    return !isCorner;
  });
  const pool = nonCorners.length ? nonCorners : sideTiles;
  let best = pool[0];
  let bestD = Infinity;
  for (const pt of pool) {
    const d = distSqToNearestDoor(pt, doors, bldg);
    if (d < bestD) { bestD = d; best = pt; }
  }
  return best;
}

// === COMPUTE_PERIMETER_LAYOUT (shared by computePerimeter & computePerimeterGates) ===
export function computePerimeterLayout(world, buildingId = null, options = {}) {
  if (!world) return { fences: [], gates: [] };
  const bldg = buildingId
    ? world.getObject(buildingId)
    : (world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0]);
  if (!bldg || !bldg.footprint) return { fences: [], gates: [] };

  const fp = bldg.footprint;
  const yard = findYardBoundsForBuilding(world, bldg);
  const minX = yard ? Math.min(fp.tx - 1, yard.tx) : (fp.tx - 1);
  const maxX = yard ? Math.max(fp.tx + fp.w, yard.tx + yard.w - 1) : (fp.tx + fp.w);
  const minZ = yard ? Math.min(fp.tz - 1, yard.tz) : (fp.tz - 1);
  const maxZ = yard ? Math.max(fp.tz + fp.d, yard.tz + yard.d - 1) : (fp.tz + fp.d);

  const minGates = Math.max(1, Math.floor(Number(options.minGates ?? 2)));
  const roadLookTiles = Math.max(2, Math.floor(Number(options.roadLookTiles ?? 8)));
  const doors = getBaseDoors(world, bldg);
  const doorExits = collectDoorPerimeterExits(doors, minX, maxX, minZ, maxZ);

  const rawRing = [];
  for (let x = minX; x <= maxX; x += 1) rawRing.push({ tx: x, tz: minZ, facing: 'N' });
  for (let z = minZ + 1; z <= maxZ; z += 1) rawRing.push({ tx: maxX, tz: z, facing: 'E' });
  for (let x = maxX - 1; x >= minX; x -= 1) rawRing.push({ tx: x, tz: maxZ, facing: 'S' });
  for (let z = maxZ - 1; z >= minZ + 1; z -= 1) rawRing.push({ tx: minX, tz: z, facing: 'W' });

  const validRing = [];
  const bySide = { N: [], E: [], S: [], W: [] };
  for (const pt of rawRing) {
    if (!world.inBounds(pt.tx, pt.tz)) continue;
    const tType = world.getTileType(pt.tx, pt.tz);
    if (tType === 'jungle' || tType === 'water') continue;
    if (isInsideOtherBuilding(world, bldg.id, pt.tx, pt.tz)) continue;
    const rec = { tx: pt.tx, tz: pt.tz, facing: pt.facing, buildingId: bldg.id };
    validRing.push(rec);
    bySide[pt.facing].push(rec);
  }

  // Reserve gate tiles:
  // 1) Base door exit tiles on the perimeter (and water-source access tiles on the perimeter)
  const gateKeys = new Set();
  const gatedSides = new Set();
  const gates = [];
  const addGate = (pt) => {
    if (!pt) return;
    const k = `${pt.tx},${pt.tz}`;
    if (gateKeys.has(k)) return;
    gateKeys.add(k);
    gatedSides.add(pt.facing);
    gates.push({ ...pt, isGate: true });
  };

  for (const pt of validRing) {
    if (doorExits.has(`${pt.tx},${pt.tz}`) || isAdjacentToWaterSource(world, pt.tx, pt.tz)) {
      addGate(pt);
    }
  }

  // 2) At least 1 gate per perimeter side that faces a road, nearest a base door
  for (const side of ['N', 'S', 'E', 'W']) {
    if (gatedSides.has(side) || !bySide[side].length) continue;
    if (sideFacesRoad(world, bySide[side], side, roadLookTiles)) {
      addGate(pickBestGateOnSide(bySide[side], doors, bldg, minX, maxX, minZ, maxZ));
    }
  }

  // 3) Guarantee at least minGates (2) gates total (prefer opposite side of an existing gate first)
  if (gates.length < minGates) {
    const preferredOrder = [];
    for (const s of gatedSides) {
      const opp = OPPOSITE_SIDE[s];
      if (opp && !gatedSides.has(opp) && !preferredOrder.includes(opp)) preferredOrder.push(opp);
    }
    for (const s of ['N', 'S', 'E', 'W']) {
      if (!gatedSides.has(s) && !preferredOrder.includes(s)) preferredOrder.push(s);
    }
    for (const side of preferredOrder) {
      if (gates.length >= minGates) break;
      const pick = pickBestGateOnSide(bySide[side], doors, bldg, minX, maxX, minZ, maxZ);
      if (pick) addGate(pick);
    }
  }

  const fences = validRing.filter((pt) => !gateKeys.has(`${pt.tx},${pt.tz}`));
  return { fences, gates };
}

export function computePerimeter(world, buildingId = null, options = {}) {
  return computePerimeterLayout(world, buildingId, options).fences;
}

export function computePerimeterGates(world, buildingId = null, options = {}) {
  return computePerimeterLayout(world, buildingId, options).gates;
}

// === MAKE_FENCE_SEGMENT_OBJECT ===
export function makeFenceSegmentObject(
  { id, tx, tz, facing = 'N', material = 'wood', hp = 60, buildingId = null, isGate = false },
  tileSizeM,
  fenceTarget = null
) {
  const f = String(facing || 'N').toUpperCase();
  const isEW = f === 'E' || f === 'W';
  const wM = Number(fenceTarget?.width ?? tileSizeM);
  const dM = Number(fenceTarget?.depth ?? 0.2);
  const hM = Number(fenceTarget?.height ?? 1.8);
  const gate = Boolean(isGate);
  return {
    id,
    kind: 'fence_segment',
    name: gate ? `${material} gate` : `${material} fence`,
    tags: gate
      ? [TAGS.FENCE, TAGS.ENTRANCE, TAGS.BUILDABLE, TAGS.BREAKABLE]
      : [TAGS.FENCE, TAGS.BUILDABLE, TAGS.BLOCKS_MOVE, TAGS.BREAKABLE],
    anchorTx: tx,
    anchorTz: tz,
    tx,
    tz,
    w: 1,
    d: 1,
    facing: f,
    pose: { x: (tx + 0.5) * tileSizeM, y: 0, z: (tz + 0.5) * tileSizeM, facing: f },
    footprint: { tx, tz, w: 1, d: 1 },
    bounds: { sizeX: isEW ? dM : wM, sizeY: hM, sizeZ: isEW ? wM : dM },
    sizeId: 'fence',
    asset: null,
    interactionPoints: { access: { tx, tz, facing: f } },
    props: {
      material: String(material || 'wood'),
      hp: Math.max(1, Number(hp) || 60),
      maxHp: Math.max(1, Number(hp) || 60),
      state: 'intact',
      broken: false,
      isGate: gate,
      zombieBlocked: gate,
      buildingId: buildingId || null,
    },
  };
}
