// === WORLD_CHECK_HELPERS ===
// Pure shared helpers for worldCheck.js (no Three.js, no DOM, no window).

import { TAGS } from '../world/worldIndex.js';

export function runSafe(id, title, fn) {
  try {
    const res = fn();
    return { id, title, pass: Boolean(res.pass), details: String(res.details || '') };
  } catch (err) {
    return { id, title, pass: false, details: `EXCEPTION: ${err?.message || String(err)}` };
  }
}

export function validatePathSteps(world, path, opts) {
  if (!Array.isArray(path) || path.length === 0) return 'empty path';
  for (let i = 0; i < path.length; i += 1) {
    const s = path[i];
    if (!world.isWalkable(s.tx, s.tz, opts)) return `blocked (${s.tx},${s.tz})@${i}`;
    if (i > 0) {
      const p = path[i - 1];
      const dx = s.tx - p.tx;
      const dz = s.tz - p.tz;
      if (Math.abs(dx) > 1 || Math.abs(dz) > 1) return `jump (${p.tx},${p.tz})->(${s.tx},${s.tz})`;
      if (dx !== 0 && dz !== 0 && (!world.isWalkable(p.tx + dx, p.tz, opts) || !world.isWalkable(p.tx, p.tz + dz, opts))) {
        return `corner-cut (${p.tx},${p.tz})->(${s.tx},${s.tz})`;
      }
    }
  }
  return null;
}

export function findHomeStartTile(world) {
  const homes = world.objectsWith(TAGS.HOME_BASE);
  const pool = homes.length ? homes : world.objectsWith(TAGS.BUILDING);
  for (const b of pool) {
    const t = world.getEntranceTile(b);
    if (t && world.isWalkable(t.tx, t.tz)) return t;
  }
  return null;
}

export function findOneTileThrust(world, objs, bothSides) {
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const obj of objs) {
    if (obj.footprint.w !== 1 || obj.footprint.d !== 1 || world.isWalkable(obj.tx, obj.tz)) continue;
    for (const [dx, dz] of dirs) {
      if (!world.isWalkable(obj.tx - dx, obj.tz - dz)) continue;
      if (bothSides && !world.isWalkable(obj.tx + dx, obj.tz + dz)) continue;
      return { obj, fromTx: obj.tx - dx, fromTz: obj.tz - dz, dx, dz };
    }
  }
  return null;
}

export function expectedRealSize(obj, scaleTargets) {
  const t = obj.sizeId ? scaleTargets[obj.sizeId] : null;
  if (!t || t.mode === 'building') return null;
  const isNS = ['N', 'S'].includes(String(obj.facing || 'S').toUpperCase());
  if (t.mode === 'length') {
    const len = Number(t.length);
    const wid = Number(t.width ?? len * 0.42);
    return { x: isNS ? wid : len, y: Number(t.height ?? 1.5), z: isNS ? len : wid };
  }
  const wid = Number(t.collisionWidth ?? t.width ?? 1.0);
  const dep = Number(t.collisionDepth ?? t.depth ?? wid);
  return { x: isNS ? wid : dep, y: Number(t.height ?? 1.5), z: isNS ? dep : wid };
}

export function countItem(contents, itemId) {
  if (!Array.isArray(contents)) return 0;
  let total = 0;
  for (const entry of contents) {
    if (entry.item === itemId) total += Number(entry.qty) || 0;
  }
  return total;
}

export function checkLootAndAntibiotics(world) {
  const lootables = world.objectsWith(TAGS.LOOTABLE);
  if (!lootables.length) return { pass: false, details: 'no lootable containers found' };
  const bldgsById = new Map(world.objectsWith(TAGS.BUILDING).map((b) => [b.id, b]));
  const fails = [];

  let abxTotal = 0;
  let abxHospital = 0;
  let abxPharmacy = 0;
  let abxArmouryOrPolice = 0;
  let abxHome = 0;

  for (const obj of lootables) {
    const ip = world.interactionPoint(obj.id, 'search');
    if (!ip || !world.isWalkable(ip.tx, ip.tz)) fails.push(`badIP:${obj.id}`);
    const hasTableOrContents = Boolean(obj.props?.lootTable) || Array.isArray(obj.props?.contents);
    if (!hasTableOrContents) fails.push(`noLoot:${obj.id}`);

    const bldg = obj.props?.buildingId ? bldgsById.get(obj.props.buildingId) : null;
    const bTags = bldg ? bldg.tags : obj.tags;
    const contents = obj.props?.contents || [];

    const abx = countItem(contents, 'antibiotics');
    if (abx > 0) {
      abxTotal += abx;
      if (bTags.includes('hospital')) abxHospital += abx;
      else if (bTags.includes('pharmacy')) abxPharmacy += abx;
      else if (bTags.includes('police') || bTags.includes('loot_hub') || bldg?.sizeId === 'armoury') abxArmouryOrPolice += abx;
      if (bTags.includes(TAGS.HOME_BASE)) abxHome += abx;
    }

    if (countItem(contents, 'grenade') > 0 && !(bTags.includes('loot_hub') || bldg?.sizeId === 'armoury')) {
      fails.push(`grenadeOutsideArmoury:${obj.id}`);
    }
    if (countItem(contents, 'military_armour') > 0 && !(bTags.includes('army') || bTags.includes('military'))) {
      fails.push(`milArmourOutsideArmy:${obj.id}`);
    }
    if (countItem(contents, 'police_vest') > 0 && !(bTags.includes('police') || obj.sizeId === 'police_car')) {
      fails.push(`policeVestOutsidePolice:${obj.id}`);
    }
  }

  // Verify container mutators round-trip cleanly on first container
  const sample = lootables[0];
  const before = countItem(world.getObject(sample.id)?.props?.contents, 'flare');
  world.putInContainer(sample.id, 'flare', 2, { silent: true });
  const afterPut = countItem(world.getObject(sample.id)?.props?.contents, 'flare');
  const taken = world.takeFromContainer(sample.id, 'flare', 2, { silent: true });
  const afterTake = countItem(world.getObject(sample.id)?.props?.contents, 'flare');
  if (afterPut !== before + 2 || taken !== 2 || afterTake !== before) {
    fails.push('container mutator round-trip failed');
  }

  const abxOk = abxTotal === 7 && abxHospital === 4 && abxPharmacy === 2 && abxArmouryOrPolice === 1 && abxHome === 0;
  if (!abxOk) {
    fails.push(`abx=${abxTotal}(hosp=${abxHospital},pharm=${abxPharmacy},arm/pol=${abxArmouryOrPolice},home=${abxHome})`);
  }

  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `${lootables.length} containers verified, antibiotics=7 (hosp=4, pharm=2, pol/arm=1, home=0)`,
  };
}

export function checkInteriors(world, config) {
  const bldgs = world.objectsWith(TAGS.BUILDING);
  const furnByBldg = new Map();
  for (const f of world.objectsWith(TAGS.FURNITURE)) {
    const bid = f.props?.buildingId;
    if (!bid) continue;
    if (!furnByBldg.has(bid)) furnByBldg.set(bid, []);
    furnByBldg.get(bid).push(f);
  }
  const furnTable = config?.furnishing || {};
  const fails = [];
  let totalFurn = 0;
  let totalContainers = 0;

  for (const b of bldgs) {
    const items = furnByBldg.get(b.id) || [];
    totalFurn += items.length;
    if (items.length === 0) { fails.push(`noFurn:${b.id}`); continue; }

    const typeKey = b.props?.furnishingType;
    const allowedTypes = typeKey && furnTable[typeKey] ? new Set(furnTable[typeKey].map((r) => r.type)) : null;

    const doors = Array.isArray(b.props?.doors) ? b.props.doors : [];
    if (!doors.length) { fails.push(`noDoor:${b.id}`); continue; }
    const door = doors[0];
    const forbidden = new Set();
    for (const d of doors) {
      if (d.tile) forbidden.add(`${d.tile.tx},${d.tile.tz}`);
      if (d.insideTile) forbidden.add(`${d.insideTile.tx},${d.insideTile.tz}`);
      if (d.outsideTile) forbidden.add(`${d.outsideTile.tx},${d.outsideTile.tz}`);
    }

    for (const f of items) {
      if (allowedTypes && !allowedTypes.has(f.props?.furnitureType)) {
        fails.push(`badType:${f.id}`);
      }
      if (!f.tags.includes(TAGS.RUG)) {
        for (let z = f.tz; z < f.tz + f.d; z += 1) {
          for (let x = f.tx; x < f.tx + f.w; x += 1) {
            if (forbidden.has(`${x},${z}`)) fails.push(`blocksDoor:${f.id}`);
          }
        }
      }
    }

    // Flood fill interior floor from door insideTile (restricted to interior bounding box)
    const { tx, tz, w, d } = b.footprint;
    const innerTiles = [];
    let walkableInner = 0;
    for (let z = tz + 1; z <= tz + d - 2; z += 1) {
      for (let x = tx + 1; x <= tx + w - 2; x += 1) {
        innerTiles.push([x, z]);
        if (world.isWalkable(x, z)) walkableInner += 1;
      }
    }
    const reachAll = world.floodFill(door.insideTile);
    let innerReached = 0;
    for (const [x, z] of innerTiles) {
      if (reachAll.has(`${x},${z}`)) innerReached += 1;
    }
    if (walkableInner === 0 || innerReached < walkableInner) {
      fails.push(`floorSplit:${b.id}(${innerReached}/${walkableInner})`);
    }
    if (innerTiles.length > 2 && innerReached < Math.ceil(innerTiles.length * 0.5)) {
      fails.push(`cramped:${b.id}(${innerReached}/${innerTiles.length})`);
    }

    // Check every container in this building is reachable from door (unlocking silently if locked)
    const wasLocked = Boolean(door.locked);
    try {
      if (wasLocked) world.setLocked(door.id, false, { silent: true });
      for (const f of items) {
        if (!f.tags.includes(TAGS.CONTAINER)) continue;
        totalContainers += 1;
        const ip = world.interactionPoint(f.id, 'search');
        const p = ip ? world.findPath(door.outsideTile, ip) : null;
        if (!p || validatePathSteps(world, p)) fails.push(`containerUnreach:${f.id}`);
      }
    } finally {
      if (wasLocked) world.setLocked(door.id, true, { silent: true });
    }
  }

  return {
    pass: bldgs.length > 0 && fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `${bldgs.length} hollow interiors, ${totalFurn} furnishings (${totalContainers} containers), 100% floor & container paths OK`,
  };
}

export function checkWallAndWindowAlignment(world, config, renderedBounds = null) {
  const tolM = Number(config?.collision?.wallAlignToleranceM) || 0.2;
  const wallThick = Number(config?.collision?.wallThicknessM) || 0.34;
  const { tileSizeM } = world.getMapInfo();
  const volumes = world.getRuleVolumes();
  const wallVols = volumes.filter((v) => v.kind === 'building_wall');
  const winVols = volumes.filter((v) => v.kind === 'window');
  const bldgsById = new Map(world.objectsWith(TAGS.BUILDING).map((b) => [b.id, b]));
  const winsById = new Map(world.objectsWith(TAGS.CLIMBABLE).map((w) => [w.id, w]));
  const fails = [];
  let maxErr = 0;

  const checkErr = (label, err) => {
    if (err > maxErr) maxErr = err;
    if (err > tolM) fails.push(`${label}(err=${err.toFixed(3)}m)`);
  };

  if (renderedBounds && renderedBounds.walls && renderedBounds.windows) {
    const wallMeshById = new Map(renderedBounds.walls.map((m) => [m.id, m]));
    const winMeshById = new Map(renderedBounds.windows.map((m) => [m.id, m]));

    for (const v of wallVols) {
      const m = wallMeshById.get(v.id);
      if (!m) { fails.push(`noWallMesh:${v.id}`); continue; }
      const err = Math.max(
        Math.abs(v.minX - m.minX), Math.abs(v.maxX - m.maxX),
        Math.abs(v.minZ - m.minZ), Math.abs(v.maxZ - m.maxZ)
      );
      checkErr(`wall:${v.id}`, err);
    }
    for (const v of winVols) {
      const m = winMeshById.get(v.objectId);
      if (!m) { fails.push(`noWinMesh:${v.objectId}`); continue; }
      const vcx = (v.minX + v.maxX) * 0.5;
      const vcz = (v.minZ + v.maxZ) * 0.5;
      const mcx = (m.minX + m.maxX) * 0.5;
      const mcz = (m.minZ + m.maxZ) * 0.5;
      const vThick = Math.min(v.maxX - v.minX, v.maxZ - v.minZ);
      const mThick = Math.min(m.maxX - m.minX, m.maxZ - m.minZ);
      checkErr(`winPos:${v.objectId}`, Math.hypot(vcx - mcx, vcz - mcz));
      checkErr(`winThick:${v.objectId}`, Math.abs(vThick - mThick));
    }
    return {
      pass: wallVols.length > 0 && winVols.length > 0 && fails.length === 0,
      details: fails.length
        ? fails.slice(0, 4).join('; ')
        : `${wallVols.length} walls + ${winVols.length} windows aligned to live drawn meshes (maxErr=${maxErr.toFixed(3)}m <= ${tolM}m)`,
    };
  }

  // Headless / WebGL-free canonical wall-line verification (matches mapRenderer outer wall line)
  for (const v of wallVols) {
    const b = bldgsById.get(v.objectId);
    if (!b) { fails.push(`orphanWall:${v.id}`); continue; }
    const bMinX = b.footprint.tx * tileSizeM;
    const bMaxX = (b.footprint.tx + b.footprint.w) * tileSizeM;
    const bMinZ = b.footprint.tz * tileSizeM;
    const bMaxZ = (b.footprint.tz + b.footprint.d) * tileSizeM;
    let faceErr = 0;
    let thickErr = 0;
    if (v.side === 'N') { faceErr = Math.abs(v.minZ - bMinZ); thickErr = Math.abs((v.maxZ - v.minZ) - wallThick); }
    else if (v.side === 'S') { faceErr = Math.abs(v.maxZ - bMaxZ); thickErr = Math.abs((v.maxZ - v.minZ) - wallThick); }
    else if (v.side === 'W') { faceErr = Math.abs(v.minX - bMinX); thickErr = Math.abs((v.maxX - v.minX) - wallThick); }
    else if (v.side === 'E') { faceErr = Math.abs(v.maxX - bMaxX); thickErr = Math.abs((v.maxX - v.minX) - wallThick); }
    checkErr(`wall:${v.id}`, Math.max(faceErr, thickErr));
  }

  for (const v of winVols) {
    const w = winsById.get(v.objectId);
    const b = w?.props?.buildingId ? bldgsById.get(w.props.buildingId) : null;
    if (!w || !b) { fails.push(`orphanWin:${v.objectId}`); continue; }
    const bMinX = b.footprint.tx * tileSizeM;
    const bMaxX = (b.footprint.tx + b.footprint.w) * tileSizeM;
    const bMinZ = b.footprint.tz * tileSizeM;
    const bMaxZ = (b.footprint.tz + b.footprint.d) * tileSizeM;
    const vcx = (v.minX + v.maxX) * 0.5;
    const vcz = (v.minZ + v.maxZ) * 0.5;
    let expX = (w.tx + 0.5) * tileSizeM;
    let expZ = (w.tz + 0.5) * tileSizeM;
    if (w.facing === 'N') expZ = bMinZ + wallThick * 0.5;
    else if (w.facing === 'S') expZ = bMaxZ - wallThick * 0.5;
    else if (w.facing === 'W') expX = bMinX + wallThick * 0.5;
    else if (w.facing === 'E') expX = bMaxX - wallThick * 0.5;
    const vThick = Math.min(v.maxX - v.minX, v.maxZ - v.minZ);
    checkErr(`win:${v.objectId}`, Math.max(Math.hypot(vcx - expX, vcz - expZ), Math.abs(vThick - wallThick)));
  }

  return {
    pass: wallVols.length > 0 && winVols.length > 0 && fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `${wallVols.length} walls + ${winVols.length} windows on rendered wall line (maxErr=${maxErr.toFixed(3)}m <= ${tolM}m)`,
  };
}
