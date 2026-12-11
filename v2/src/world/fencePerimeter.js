// === FENCE_PERIMETER ===
// Pure perimeter computation from any building's footprint (or its open yard when present).
// Leaves gaps in front of every door; zero hardcoded coordinates, zero pre-placed slots.
// Also creates pure fence_segment object records for mutators.js.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from './tags.js';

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

function collectDoorGaps(world, bldg, minX, maxX, minZ, maxZ) {
  const gaps = new Set();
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

  const maxStep = Math.max(maxX - minX, maxZ - minZ) + 2;
  for (const d of doors) {
    const out = d.props?.outsideTile;
    const base = d.props?.tile || { tx: d.tx, tz: d.tz };
    if (!out) continue;
    gaps.add(`${out.tx},${out.tz}`);
    const dx = Math.sign(out.tx - base.tx);
    const dz = Math.sign(out.tz - base.tz);
    if (dx !== 0 || dz !== 0) {
      let cx = out.tx;
      let cz = out.tz;
      for (let s = 0; s < maxStep; s += 1) {
        if (cx === minX || cx === maxX || cz === minZ || cz === maxZ) {
          gaps.add(`${cx},${cz}`);
          break;
        }
        cx += dx;
        cz += dz;
      }
    }
  }
  return gaps;
}

function isInsideOtherBuilding(world, bldgId, tx, tz) {
  for (const o of world.objectAt(tx, tz)) {
    if (o.kind === 'building' && o.id !== bldgId) return true;
  }
  return false;
}

// === COMPUTE_PERIMETER ===
// Returns clockwise ring tiles [{ tx, tz, facing, buildingId }] around buildingId's yard or footprint,
// leaving open doorway gaps and skipping blocked terrain/other buildings.
export function computePerimeter(world, buildingId = null) {
  if (!world) return [];
  const bldg = buildingId
    ? world.getObject(buildingId)
    : (world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0]);
  if (!bldg || !bldg.footprint) return [];

  const fp = bldg.footprint;
  const yard = findYardBoundsForBuilding(world, bldg);
  const minX = yard ? Math.min(fp.tx - 1, yard.tx) : (fp.tx - 1);
  const maxX = yard ? Math.max(fp.tx + fp.w, yard.tx + yard.w - 1) : (fp.tx + fp.w);
  const minZ = yard ? Math.min(fp.tz - 1, yard.tz) : (fp.tz - 1);
  const maxZ = yard ? Math.max(fp.tz + fp.d, yard.tz + yard.d - 1) : (fp.tz + fp.d);

  const doorGaps = collectDoorGaps(world, bldg, minX, maxX, minZ, maxZ);
  const rawRing = [];
  for (let x = minX; x <= maxX; x += 1) rawRing.push({ tx: x, tz: minZ, facing: 'N' });
  for (let z = minZ + 1; z <= maxZ; z += 1) rawRing.push({ tx: maxX, tz: z, facing: 'E' });
  for (let x = maxX - 1; x >= minX; x -= 1) rawRing.push({ tx: x, tz: maxZ, facing: 'S' });
  for (let z = maxZ - 1; z >= minZ + 1; z -= 1) rawRing.push({ tx: minX, tz: z, facing: 'W' });

  const out = [];
  for (const pt of rawRing) {
    if (!world.inBounds(pt.tx, pt.tz)) continue;
    if (doorGaps.has(`${pt.tx},${pt.tz}`)) continue;
    const tType = world.getTileType(pt.tx, pt.tz);
    if (tType === 'jungle' || tType === 'water') continue;
    if (isInsideOtherBuilding(world, bldg.id, pt.tx, pt.tz)) continue;
    out.push({ tx: pt.tx, tz: pt.tz, facing: pt.facing, buildingId: bldg.id });
  }
  return out;
}

// === MAKE_FENCE_SEGMENT_OBJECT ===
export function makeFenceSegmentObject({ id, tx, tz, facing = 'N', material = 'wood', hp = 60, buildingId = null }, tileSizeM, fenceTarget = null) {
  const f = String(facing || 'N').toUpperCase();
  const isEW = f === 'E' || f === 'W';
  const wM = Number(fenceTarget?.width ?? tileSizeM);
  const dM = Number(fenceTarget?.depth ?? 0.2);
  const hM = Number(fenceTarget?.height ?? 1.8);
  return {
    id,
    kind: 'fence_segment',
    name: `${material} fence`,
    tags: [TAGS.FENCE, TAGS.BUILDABLE, TAGS.BLOCKS_MOVE, TAGS.BREAKABLE],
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
      buildingId: buildingId || null,
    },
  };
}
