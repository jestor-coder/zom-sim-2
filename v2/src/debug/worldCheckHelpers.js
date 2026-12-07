// === WORLD_CHECK_HELPERS ===
// Pure shared helpers for worldCheck.js (no Three.js, no DOM, no window).

import { TAGS, isObjectBlockingMove } from '../world/worldIndex.js';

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
    return { x: isNS ? wid : len, y: Number(t.height ?? 1.5), z: isNS ? len : wid, mode: 'length' };
  }
  const wid = Number(t.collisionWidth ?? t.width ?? 1.0);
  const dep = Number(t.collisionDepth ?? t.depth ?? wid);
  return { x: isNS ? wid : dep, y: Number(t.height ?? 1.5), z: isNS ? dep : wid, mode: 'height' };
}

export function countItem(contents, itemId) {
  if (!Array.isArray(contents)) return 0;
  let total = 0;
  for (const entry of contents) if (entry.item === itemId) total += Number(entry.qty) || 0;
  return total;
}

export function checkLootAndAntibiotics(world) {
  const lootables = world.objectsWith(TAGS.LOOTABLE);
  if (!lootables.length) return { pass: false, details: 'no lootable containers found' };
  const bldgsById = new Map(world.objectsWith(TAGS.BUILDING).map((b) => [b.id, b]));
  const fails = [];
  let abxTotal = 0; let abxHospital = 0; let abxPharmacy = 0; let abxArmouryOrPolice = 0; let abxHome = 0;

  for (const obj of lootables) {
    const ip = world.interactionPoint(obj.id, 'search');
    if (!ip || !world.isWalkable(ip.tx, ip.tz)) fails.push(`badIP:${obj.id}`);
    if (!obj.props?.lootTable && !Array.isArray(obj.props?.contents)) fails.push(`noLoot:${obj.id}`);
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
    if (countItem(contents, 'grenade') > 0 && !(bTags.includes('loot_hub') || bldg?.sizeId === 'armoury')) fails.push(`grenade:${obj.id}`);
    if (countItem(contents, 'military_armour') > 0 && !(bTags.includes('army') || bTags.includes('military'))) fails.push(`milArm:${obj.id}`);
    if (countItem(contents, 'police_vest') > 0 && !(bTags.includes('police') || obj.sizeId === 'police_car')) fails.push(`polVest:${obj.id}`);
  }

  const sample = lootables[0];
  const before = countItem(world.getObject(sample.id)?.props?.contents, 'flare');
  world.putInContainer(sample.id, 'flare', 2, { silent: true });
  const afterPut = countItem(world.getObject(sample.id)?.props?.contents, 'flare');
  const taken = world.takeFromContainer(sample.id, 'flare', 2, { silent: true });
  const afterTake = countItem(world.getObject(sample.id)?.props?.contents, 'flare');
  if (afterPut !== before + 2 || taken !== 2 || afterTake !== before) fails.push('mutator round-trip');

  if (!(abxTotal === 7 && abxHospital === 4 && abxPharmacy === 2 && abxArmouryOrPolice === 1 && abxHome === 0)) {
    fails.push(`abx=${abxTotal}(hosp=${abxHospital},pharm=${abxPharmacy},arm/pol=${abxArmouryOrPolice},home=${abxHome})`);
  }
  return {
    pass: fails.length === 0,
    details: fails.length ? fails.slice(0, 4).join('; ') : `${lootables.length} containers verified, antibiotics=7 (hosp=4, pharm=2, pol/arm=1, home=0)`,
  };
}

// === WC-12B: BLOCKER COLLISION BOXES + RENDERED MESH BOUNDS ===
export function checkBlockerBounds(world, config, renderedBounds = null) {
  const mapInfo = world.getMapInfo();
  const scaleTargets = config?.scale?.targets || {};
  const volByObj = new Map();
  for (const v of world.getRuleVolumes()) if (v.blocksMove && v.objectId) volByObj.set(v.objectId, v);
  const meshByObj = renderedBounds?.blockers ? new Map(renderedBounds.blockers.map((m) => [m.id, m])) : null;

  const fails = [];
  let checked = 0;
  let rects = 0;
  let meshesChecked = 0;

  for (const o of world.getObjects()) {
    if (o.kind === 'building' || !isObjectBlockingMove(o, 'survivor')) continue;
    const exp = expectedRealSize(o, scaleTargets);
    if (!exp) continue;
    checked += 1;
    const v = volByObj.get(o.id);
    if (!v) { fails.push(`noVol:${o.id}`); continue; }

    const vx = v.maxX - v.minX; const vy = v.maxY - v.minY; const vz = v.maxZ - v.minZ;
    if (Math.abs(vx - exp.x) / exp.x > 0.1 || Math.abs(vy - exp.y) / exp.y > 0.1 || Math.abs(vz - exp.z) / exp.z > 0.1) {
      fails.push(`colSize:${o.id}(${vx.toFixed(2)}x${vz.toFixed(2)} vs ${exp.x.toFixed(2)}x${exp.z.toFixed(2)})`);
    }
    if (o.kind !== 'door' && o.kind !== 'window') {
      const ew = Math.max(1, Math.ceil(exp.x / mapInfo.tileSizeM));
      const ed = Math.max(1, Math.ceil(exp.z / mapInfo.tileSizeM));
      if (o.footprint.w !== ew || o.footprint.d !== ed) fails.push(`fp:${o.id}(${o.footprint.w}x${o.footprint.d}!=${ew}x${ed})`);
      if (Math.abs(exp.x - exp.z) > 0.5) rects += 1;
    }

    // Compare rendered mesh bounds against the collision box (±10%) when live meshes exist
    if (meshByObj && meshByObj.has(o.id)) {
      const m = meshByObj.get(o.id);
      meshesChecked += 1;
      const mx = m.maxX - m.minX; const my = m.maxY - m.minY; const mz = m.maxZ - m.minZ;
      if (m.fitBox || o.kind === 'furniture') {
        if (Math.abs(mx - vx) / Math.max(vx, 1e-4) > 0.1 ||
            Math.abs(my - vy) / Math.max(vy, 1e-4) > 0.1 ||
            Math.abs(mz - vz) / Math.max(vz, 1e-4) > 0.1) {
          fails.push(`meshSize:${o.id}(${mx.toFixed(2)}x${my.toFixed(2)}x${mz.toFixed(2)} vs ${vx.toFixed(2)}x${vy.toFixed(2)}x${vz.toFixed(2)})`);
        }
      } else if (exp.mode === 'length') {
        const mLen = Math.max(mx, mz); const vLen = Math.max(vx, vz);
        if (Math.abs(mLen - vLen) / Math.max(vLen, 1e-4) > 0.1) {
          fails.push(`meshLen:${o.id}(${mLen.toFixed(2)} vs ${vLen.toFixed(2)})`);
        }
      } else if (Math.abs(my - vy) / Math.max(vy, 1e-4) > 0.1) {
        fails.push(`meshH:${o.id}(${my.toFixed(2)} vs ${vy.toFixed(2)})`);
      }
    }
  }

  const meshNote = meshesChecked > 0 ? `, ${meshesChecked} live meshes vs collision ±10%` : '';
  return {
    pass: checked > 0 && rects > 0 && fails.length === 0,
    details: fails.length ? fails.slice(0, 4).join('; ') : `${checked} blockers (${rects} rects) ±10%${meshNote}`,
  };
}

// === WC-12C: WALL & WINDOW ALIGNMENT ===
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

  if (renderedBounds?.walls && renderedBounds?.windows) {
    const wallMeshById = new Map(renderedBounds.walls.map((m) => [m.id, m]));
    const winMeshById = new Map(renderedBounds.windows.map((m) => [m.id, m]));
    for (const v of wallVols) {
      const m = wallMeshById.get(v.id);
      if (!m) { fails.push(`noWallMesh:${v.id}`); continue; }
      checkErr(`wall:${v.id}`, Math.max(Math.abs(v.minX - m.minX), Math.abs(v.maxX - m.maxX), Math.abs(v.minZ - m.minZ), Math.abs(v.maxZ - m.maxZ)));
    }
    for (const v of winVols) {
      const m = winMeshById.get(v.objectId);
      if (!m) { fails.push(`noWinMesh:${v.objectId}`); continue; }
      const posErr = Math.hypot(((v.minX + v.maxX) - (m.minX + m.maxX)) * 0.5, ((v.minZ + v.maxZ) - (m.minZ + m.maxZ)) * 0.5);
      const thickErr = Math.abs(Math.min(v.maxX - v.minX, v.maxZ - v.minZ) - Math.min(m.maxX - m.minX, m.maxZ - m.minZ));
      checkErr(`win:${v.objectId}`, Math.max(posErr, thickErr));
    }
    return {
      pass: wallVols.length > 0 && winVols.length > 0 && fails.length === 0,
      details: fails.length ? fails.slice(0, 4).join('; ') : `${wallVols.length} walls + ${winVols.length} windows aligned to live meshes (maxErr=${maxErr.toFixed(3)}m)`,
    };
  }

  for (const v of wallVols) {
    const b = bldgsById.get(v.objectId);
    if (!b) { fails.push(`orphanWall:${v.id}`); continue; }
    const bMinX = b.footprint.tx * tileSizeM; const bMaxX = (b.footprint.tx + b.footprint.w) * tileSizeM;
    const bMinZ = b.footprint.tz * tileSizeM; const bMaxZ = (b.footprint.tz + b.footprint.d) * tileSizeM;
    let err = 0;
    if (v.side === 'N') err = Math.max(Math.abs(v.minZ - bMinZ), Math.abs((v.maxZ - v.minZ) - wallThick));
    else if (v.side === 'S') err = Math.max(Math.abs(v.maxZ - bMaxZ), Math.abs((v.maxZ - v.minZ) - wallThick));
    else if (v.side === 'W') err = Math.max(Math.abs(v.minX - bMinX), Math.abs((v.maxX - v.minX) - wallThick));
    else if (v.side === 'E') err = Math.max(Math.abs(v.maxX - bMaxX), Math.abs((v.maxX - v.minX) - wallThick));
    checkErr(`wall:${v.id}`, err);
  }
  for (const v of winVols) {
    const w = winsById.get(v.objectId);
    const b = w?.props?.buildingId ? bldgsById.get(w.props.buildingId) : null;
    if (!w || !b) { fails.push(`orphanWin:${v.objectId}`); continue; }
    const bMinX = b.footprint.tx * tileSizeM; const bMaxX = (b.footprint.tx + b.footprint.w) * tileSizeM;
    const bMinZ = b.footprint.tz * tileSizeM; const bMaxZ = (b.footprint.tz + b.footprint.d) * tileSizeM;
    let expX = (w.tx + 0.5) * tileSizeM; let expZ = (w.tz + 0.5) * tileSizeM;
    if (w.facing === 'N') expZ = bMinZ + wallThick * 0.5;
    else if (w.facing === 'S') expZ = bMaxZ - wallThick * 0.5;
    else if (w.facing === 'W') expX = bMinX + wallThick * 0.5;
    else if (w.facing === 'E') expX = bMaxX - wallThick * 0.5;
    const posErr = Math.hypot((v.minX + v.maxX) * 0.5 - expX, (v.minZ + v.maxZ) * 0.5 - expZ);
    const thickErr = Math.abs(Math.min(v.maxX - v.minX, v.maxZ - v.minZ) - wallThick);
    checkErr(`win:${v.objectId}`, Math.max(posErr, thickErr));
  }
  return {
    pass: wallVols.length > 0 && winVols.length > 0 && fails.length === 0,
    details: fails.length ? fails.slice(0, 4).join('; ') : `${wallVols.length} walls + ${winVols.length} windows on wall line (maxErr=${maxErr.toFixed(3)}m)`,
  };
}

// === WC-12D: BUILDING RENDERED MODEL BOUNDS VS FOOTPRINT (<= 0.3 m) ===
export function checkBuildingFootprints(world, config, renderedBounds = null) {
  const tolM = Number(config?.collision?.buildingAlignToleranceM) || 0.3;
  const { tileSizeM } = world.getMapInfo();
  const bldgs = world.objectsWith(TAGS.BUILDING);
  if (!bldgs.length) return { pass: false, details: 'no buildings' };

  const meshByBldg = renderedBounds?.buildings ? new Map(renderedBounds.buildings.map((m) => [m.id, m])) : null;
  const fails = [];
  let maxErr = 0;

  for (const b of bldgs) {
    const expMinX = b.footprint.tx * tileSizeM;
    const expMaxX = (b.footprint.tx + b.footprint.w) * tileSizeM;
    const expMinZ = b.footprint.tz * tileSizeM;
    const expMaxZ = (b.footprint.tz + b.footprint.d) * tileSizeM;
    const expW = expMaxX - expMinX;
    const expD = expMaxZ - expMinZ;

    if (meshByBldg) {
      const m = meshByBldg.get(b.id);
      if (!m) { fails.push(`noMesh:${b.id}`); continue; }
      const err = Math.max(
        Math.abs(m.minX - expMinX), Math.abs(m.maxX - expMaxX),
        Math.abs(m.minZ - expMinZ), Math.abs(m.maxZ - expMaxZ),
        Math.abs((m.maxX - m.minX) - expW), Math.abs((m.maxZ - m.minZ) - expD)
      );
      if (err > maxErr) maxErr = err;
      if (err > tolM) fails.push(`${b.id}(err=${err.toFixed(2)}m, ${(m.maxX - m.minX).toFixed(1)}x${(m.maxZ - m.minZ).toFixed(1)} vs ${expW}x${expD})`);
      if (m.maxY - m.minY < 2.0) fails.push(`tooFlat:${b.id}`);
    } else {
      const bw = b.bounds?.sizeX ?? 0; const bd = b.bounds?.sizeZ ?? 0;
      const err = Math.max(Math.abs(bw - expW), Math.abs(bd - expD));
      if (err > maxErr) maxErr = err;
      if (err > tolM) fails.push(`${b.id}(dataErr=${err.toFixed(2)}m)`);
    }
  }

  const modeNote = meshByBldg ? 'live model bounds' : 'footprint data (headless)';
  return {
    pass: fails.length === 0,
    details: fails.length ? fails.slice(0, 4).join('; ') : `${bldgs.length} buildings match footprint via ${modeNote} (maxErr=${maxErr.toFixed(3)}m <= ${tolM}m)`,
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
  let totalFurn = 0; let totalContainers = 0;

  for (const b of bldgs) {
    const items = furnByBldg.get(b.id) || [];
    totalFurn += items.length;
    if (!items.length) { fails.push(`noFurn:${b.id}`); continue; }

    const typeKey = b.props?.furnishingType;
    const allowed = typeKey && furnTable[typeKey] ? new Set(furnTable[typeKey].map((r) => r.type)) : null;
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
      if (allowed && !allowed.has(f.props?.furnitureType)) fails.push(`badType:${f.id}`);
      if (!f.tags.includes(TAGS.RUG)) {
        for (let z = f.tz; z < f.tz + f.d; z += 1) {
          for (let x = f.tx; x < f.tx + f.w; x += 1) if (forbidden.has(`${x},${z}`)) fails.push(`blocksDoor:${f.id}`);
        }
      }
    }
    const { tx, tz, w, d } = b.footprint;
    const inner = []; let walkableInner = 0;
    for (let z = tz + 1; z <= tz + d - 2; z += 1) {
      for (let x = tx + 1; x <= tx + w - 2; x += 1) {
        inner.push([x, z]);
        if (world.isWalkable(x, z)) walkableInner += 1;
      }
    }
    const reachAll = world.floodFill(door.insideTile);
    const reached = inner.filter(([x, z]) => reachAll.has(`${x},${z}`)).length;
    if (!walkableInner || reached < walkableInner) fails.push(`floorSplit:${b.id}(${reached}/${walkableInner})`);
    if (inner.length > 2 && reached < Math.ceil(inner.length * 0.5)) fails.push(`cramped:${b.id}`);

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
    details: fails.length ? fails.slice(0, 4).join('; ') : `${bldgs.length} hollow interiors, ${totalFurn} furnishings (${totalContainers} containers) OK`,
  };
}
