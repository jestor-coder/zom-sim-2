// === TARGET_FINDERS ===
// Pure memory-only target lookup helpers for goalLadder.js, needsBrain.js & aiGoalResolve.js.
// NEVER calls world.getObjects() or world.objectsWith() — only reads body.memory
// and single-ID lookups for objects the bot already remembers. Zero Three.js/DOM/window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';
import { resolveValuesConfig } from './itemValue.js';
import { getFoodRepForObject, findFoodPlaceTarget } from './placeRep.js';

const GEAR_PRIORITY_HINTS = ['weapon_locker', 'weapon_rack', 'ammo_crate', 'police', 'army', 'armoury', 'barracks', 'hardware', 'garage', 'locker'];

export function getTargetIp(world, id, uses) {
  for (const use of uses) {
    const ip = world.interactionPoint(id, use);
    if (ip && world.isWalkable(ip.tx, ip.tz)) return { tx: ip.tx, tz: ip.tz };
  }
  return null;
}

export function isReachable(world, fromTile, ip) {
  if (!ip || !world.isWalkable(ip.tx, ip.tz)) return false;
  if (fromTile.tx === ip.tx && fromTile.tz === ip.tz) return true;
  const p = world.findPath(fromTile, ip);
  return Boolean(p && p.length > 0);
}

// === FIND_SAFE_WATER_TARGET (uses long memoryRouteSec for avoidance) ===
export function findWaterTarget(body, world, curTile, isBlacklisted, config = null, state = null) {
  if (!body.memory) return null;
  const vc = resolveValuesConfig(config);
  const routeAgeSec = Math.max(30, Number(config?.brain?.ladder?.memoryRouteSec ?? 600));
  const unsafeM = vc.waterZombieSafeTiles * Math.max(1, Number(world.getMapInfo?.()?.tileSizeM ?? 2));
  const nowSec = state?.gameTimeSec;
  const liveZ = body.memory.recall('zombie', body).filter(
    (z) => z.state !== 'DEAD' && (!Number.isFinite(nowSec) || (nowSec - z.seenAt) <= routeAgeSec)
  );
  const cands = [];
  for (const entry of body.memory.recall('water_source', body)) {
    if (isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['use', 'access']);
    if (!ip) continue;
    cands.push({ id: entry.id, ip, unsafe: liveZ.some((z) => Math.hypot(z.x - entry.x, z.z - entry.z) <= unsafeM), dist: Math.hypot(entry.x - body.x, entry.z - body.z) });
  }
  cands.sort((a, b) => (a.unsafe !== b.unsafe ? (a.unsafe ? 1 : -1) : a.dist - b.dist));
  for (const c of cands) if (isReachable(world, curTile, c.ip)) return { id: c.id, ip: c.ip };
  return null;
}

export function findFoodContainerTarget(body, world, curTile, isBlacklisted, config = null, state = null, indoorsBuildingId = null) {
  if (!body.memory) return null;
  const vc = resolveValuesConfig(config);
  const cands = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id) || entry.state === 'empty' || entry.state === 'nofood' || entry.state === 'broken' || entry.state === 'locked') continue;
    if (entry.searched && Array.isArray(entry.contents) && !entry.contents.some((c) => c.item === 'food' && c.qty > 0)) continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (!ip) continue;
    const dist = Math.hypot(entry.x - body.x, entry.z - body.z);
    cands.push({ id: entry.id, ip, plan: 'search_eat', rank: (getFoodRepForObject(obj, config) * vc.foodRepWeight + (entry.searched ? 0 : 1)) / (dist + 6) });
  }
  cands.sort((a, b) => b.rank - a.rank);
  for (const c of cands.slice(0, 12)) if (isReachable(world, curTile, c.ip)) return { id: c.id, ip: c.ip, plan: c.plan };
  return findFoodPlaceTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, indoorsBuildingId });
}

export function findWaterContainerTarget(body, world, curTile, isBlacklisted, config = null, state = null, indoorsBuildingId = null) {
  if (!body.memory) return null;
  const cands = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id) || entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    if (entry.searched && Array.isArray(entry.contents) && !entry.contents.some((c) => (c.item === 'water_bottle' || c.item === 'empty_bottle') && c.qty > 0)) continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (!ip) continue;
    const dist = Math.hypot(entry.x - body.x, entry.z - body.z);
    cands.push({ id: entry.id, ip, rank: (getFoodRepForObject(obj, config) + (entry.searched ? 0 : 1)) / (dist + 6) });
  }
  cands.sort((a, b) => b.rank - a.rank);
  for (const c of cands.slice(0, 10)) if (isReachable(world, curTile, c.ip)) return { id: c.id, ip: c.ip, plan: 'search_drink' };
  return findFoodPlaceTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, indoorsBuildingId });
}

// === FIND_BANDAGE_CONTAINER_TARGET (Override 3: remembered containers known to hold bandage) ===
export function findBandageContainerTarget(body, world, curTile, isBlacklisted) {
  if (!body.memory) return null;
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id) || entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    if (!Array.isArray(entry.contents) || !entry.contents.some((c) => c.item === 'bandage' && c.qty > 0)) continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip, plan: 'search_heal' };
  }
  return null;
}

function isPriorityGearRef(id, obj) {
  const hay = `${id || ''} ${obj?.props?.buildingId || ''} ${obj?.props?.category || ''} ${(obj?.tags || []).join(' ')}`.toLowerCase();
  return GEAR_PRIORITY_HINTS.some((h) => hay.includes(h));
}

export function findGearContainerTarget(body, world, curTile, isBlacklisted, visitedSet = null, isGearSearched = null, state = null, indoorsBuildingId = null) {
  if (!body.memory) return null;
  const containers = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id) || (isGearSearched && isGearSearched(entry.id))) continue;
    if (entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (!ip || !isReachable(world, curTile, ip)) continue;
    containers.push({ id: entry.id, ip, plan: 'gear_search', prio: isPriorityGearRef(entry.id, obj) ? 0 : 1, dist: Math.hypot(entry.x - body.x, entry.z - body.z) });
  }
  containers.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.dist - b.dist));
  if (containers.length) return containers[0];
  for (const bEntry of body.memory.recall('building', body).slice(0, 12)) {
    if (indoorsBuildingId && bEntry.id === indoorsBuildingId) continue;
    if (isBlacklisted(bEntry.id) || bEntry.swept || bEntry.state === 'swept' || state?.sweptBuildings?.[bEntry.id]) continue;
    const bObj = world.getObject(bEntry.id);
    if (!bObj || bObj.props?.locked === true || !isPriorityGearRef(bEntry.id, bObj)) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      if (visitedSet && visitedSet.has(`${d.insideTile.tx},${d.insideTile.tz}`)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (isReachable(world, curTile, ip)) return { id: bEntry.id, ip, plan: 'gear_enter', prio: 0 };
    }
  }
  return null;
}

export function findTreeTarget(body, world, curTile, isBlacklisted) {
  for (const entry of (body.memory ? body.memory.recall('tree', body) : [])) {
    if (entry.state !== 'intact' || isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['chop']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}

export function findIndoorsBuilding(body, world, curTile) {
  if (!body.memory) return null;
  for (const entry of body.memory.recall('building', body)) {
    const obj = world.getObject(entry.id);
    const fp = obj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 && curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: entry.id, obj };
  }
  for (const dEntry of body.memory.recall('door', body)) {
    const bId = world.getObject(dEntry.id)?.props?.buildingId;
    const bObj = bId ? world.getObject(bId) : null;
    const fp = bObj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 && curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: dEntry.id, obj: bObj, doorId: dEntry.id };
  }
  return null;
}

export function getBuildingDoors(world, bldgObj) {
  const out = [];
  for (const dId of (bldgObj?.props?.doorIds || [])) { const d = world.getObject(dId); if (d && d.kind === 'door') out.push(d); }
  return out;
}

// === THREAT_FRESHNESS (Override 2: configurable maxAgeSec; default 30s for T1 danger) ===
export function getNearbyRememberedZombies(body, maxDistM, gameTimeSec, maxAgeSec = 30) {
  if (!body?.memory) return [];
  const capAge = Math.max(1, Number(maxAgeSec ?? 30));
  const out = [];
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    if (Number.isFinite(gameTimeSec) && (gameTimeSec - z.seenAt) > capAge) continue;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (dist <= maxDistM) out.push({ ...z, dist });
  }
  return out;
}

// === RECENT_ZOMBIE_DANGER (Override 1: seen zombies OR heard zombie noises within dangerClearM) ===
export function getRecentZombieDanger(body, maxDistM, gameTimeSec, maxAgeSec = 30) {
  if (!body?.memory) return { detected: false, latestAt: null, nearest: null };
  const zs = getNearbyRememberedZombies(body, maxDistM, gameTimeSec, maxAgeSec);
  let latestAt = null;
  for (const z of zs) if (Number.isFinite(z.seenAt) && (latestAt === null || z.seenAt > latestAt)) latestAt = z.seenAt;
  const noises = typeof body.memory.getNoises === 'function' ? body.memory.getNoises() : [];
  for (const n of noises) {
    if (!n) continue;
    const src = String(n.source || '');
    const isZ = src.startsWith('zombie') || src.startsWith('z_') || body.memory.get(src)?.kind === 'zombie';
    if (!isZ || (Number.isFinite(gameTimeSec) && (gameTimeSec - n.heardAt) > maxAgeSec)) continue;
    if (Math.hypot(n.x - body.x, n.z - body.z) <= maxDistM && (latestAt === null || n.heardAt > latestAt)) latestAt = n.heardAt;
  }
  return { detected: latestAt !== null || zs.length > 0, latestAt, nearest: zs.length ? zs[0] : null };
}

// === HIDE_SAFE_TO_BREAK ===
export function isHideSafeToBreak(body, world, cfg, gameTimeSec, config = null) {
  if (!body?.memory) return true;
  const safeM = Math.max(1, Number(cfg?.hideBreakSafeM ?? config?.brain?.hideBreakSafeM ?? 12));
  const recentSec = Math.max(10, Number(cfg?.hideBreakRecentSec ?? config?.brain?.hideBreakRecentSec ?? 120));
  const sightMaxM = Number(config?.perception?.survivor?.dayM ?? 40);
  const freshSec = Math.max(35, Number(cfg?.ladder?.threatFreshSec ?? config?.brain?.ladder?.threatFreshSec ?? 30));
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    const age = Number.isFinite(gameTimeSec) ? Math.max(0, gameTimeSec - z.seenAt) : 0;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (age <= recentSec && dist <= safeM) return false;
    if (age <= freshSec && dist <= sightMaxM && world && typeof world.hasLineOfSight === 'function') {
      if (world.hasLineOfSight({ x: body.x, z: body.z }, { x: z.x, z: z.z })) return false;
    }
  }
  return true;
}

export function findNearestThreatZombie(body, fleeDistM, gameTimeSec, maxAgeSec = 30) {
  const list = getNearbyRememberedZombies(body, fleeDistM, gameTimeSec, maxAgeSec);
  return list.length ? list[0] : null;
}

export function findRestTarget(body, world, curTile, isBlacklisted) {
  if (!body.memory) return null;
  const inside = findIndoorsBuilding(body, world, curTile);
  if (inside) {
    const doors = getBuildingDoors(world, inside.obj);
    const openDoor = doors.find((d) => !isClosedDoor(d) && !d.props?.locked && d.props?.state === 'intact');
    const openIp = openDoor ? getTargetIp(world, openDoor.id, ['exit']) : null;
    const canClose = Boolean(openIp && isReachable(world, curTile, openIp));
    return { id: inside.id, doorId: canClose ? openDoor.id : (doors[0]?.id || null), ip: canClose ? openIp : null, insideNow: !canClose };
  }
  for (const entry of body.memory.recall('door', body)) {
    if (isBlacklisted(entry.id) || entry.state === 'locked' || entry.state === 'barricaded') continue;
    const ip = getTargetIp(world, entry.id, ['exit']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, doorId: entry.id, ip, insideNow: false };
  }
  for (const entry of body.memory.recall('building', body).slice(0, 6)) {
    if (isBlacklisted(entry.id)) continue;
    const bObj = world.getObject(entry.id);
    if (!bObj || bObj.props?.locked === true) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const doorObj = world.getObject(d.id);
      if (doorObj && (doorObj.props?.state === 'barricaded' || doorObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (isReachable(world, curTile, ip)) return { id: entry.id, doorId: d.id, ip, insideNow: false };
    }
  }
  return null;
}

// === FLEE_SPOT_OK ===
export function isFleeSpotOk(body, world, threat, ip) {
  const p = world.tileToWorldCenter(ip.tx, ip.tz);
  const vx = p.x - body.x, vz = p.z - body.z;
  if (Math.hypot(vx, vz) < 1.5) return false;
  if (!threat) return true;
  if (Math.hypot(p.x - threat.x, p.z - threat.z) < Math.hypot(body.x - threat.x, body.z - threat.z)) return false;
  const t0 = ((threat.x - body.x) * vx + (threat.z - body.z) * vz) / (vx * vx + vz * vz);
  if (t0 <= 0) return true;
  const t = Math.min(1, t0);
  return Math.hypot(body.x + vx * t - threat.x, body.z + vz * t - threat.z) >= 1.5;
}

export function findFleeShelterTarget(body, world, curTile, threat, isBlacklisted) {
  if (!body.memory) return null;
  const candidates = [];
  const seenDoorIds = new Set();
  const considerDoor = (memId, doorObj) => {
    if (!doorObj || seenDoorIds.has(doorObj.id)) return;
    seenDoorIds.add(doorObj.id);
    if (isBlacklisted(memId) || isBlacklisted(doorObj.id) || doorObj.props?.locked || doorObj.props?.state === 'barricaded' || doorObj.props?.boarded) return;
    const ip = getTargetIp(world, doorObj.id, ['exit']);
    if (!ip || !isFleeSpotOk(body, world, threat, ip) || !isReachable(world, curTile, ip)) return;
    const inW = world.tileToWorldCenter(ip.tx, ip.tz);
    const distThreat = threat ? Math.hypot(inW.x - threat.x, inW.z - threat.z) : 50;
    const selfDistThreat = threat ? Math.hypot(body.x - threat.x, body.z - threat.z) : 0;
    candidates.push({ id: memId, doorId: doorObj.id, ip, distSelf: Math.hypot(inW.x - body.x, inW.z - body.z), away: distThreat >= selfDistThreat - 1.5 });
  };
  for (const entry of body.memory.recall('door', body)) considerDoor(entry.id, world.getObject(entry.id));
  for (const entry of body.memory.recall('building', body).slice(0, 6)) {
    const bObj = world.getObject(entry.id);
    if (bObj && bObj.props?.locked !== true) for (const d of getBuildingDoors(world, bObj)) considerDoor(entry.id, d);
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => (a.away !== b.away ? (a.away ? -1 : 1) : a.distSelf - b.distSelf));
  return candidates[0];
}

// === FARTHEST_TILE ===
export function pickFarthestTile(body, world, threat) {
  const cur = body.getTile(world);
  const spots = [];
  for (let dz = -10; dz <= 10; dz += 1) {
    for (let dx = -10; dx <= 10; dx += 1) {
      const tile = { tx: cur.tx + dx, tz: cur.tz + dz };
      if ((dx || dz) && world.isWalkable(tile.tx, tile.tz) && isFleeSpotOk(body, world, threat, tile)) {
        const w = world.tileToWorldCenter(tile.tx, tile.tz);
        spots.push({ tile, d: threat ? Math.hypot(w.x - threat.x, w.z - threat.z) : 0 });
      }
    }
  }
  spots.sort((a, b) => b.d - a.d);
  for (const sp of spots.slice(0, 12)) if (isReachable(world, cur, sp.tile)) return sp.tile;
  return null;
}

export function pickFleeAwayTile(body, world, threat, radiusM = 24) {
  const curTile = body.getTile(world);
  const { size, tileSizeM } = world.getMapInfo();
  const dx = threat ? (body.x - threat.x) : 1; const dz = threat ? (body.z - threat.z) : 0;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len; const uz = dz / len;
  const rTiles = Math.max(4, Math.floor(radiusM / Math.max(1, tileSizeM)));
  for (const mult of [1, 0.7, 0.45]) {
    for (const ang of [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4]) {
      const ca = Math.cos(ang); const sa = Math.sin(ang);
      const tx = Math.max(1, Math.min(size - 2, Math.round(curTile.tx + (ux * ca - uz * sa) * rTiles * mult)));
      const tz = Math.max(1, Math.min(size - 2, Math.round(curTile.tz + (ux * sa + uz * ca) * rTiles * mult)));
      if ((tx !== curTile.tx || tz !== curTile.tz) && isFleeSpotOk(body, world, threat, { tx, tz }) && isReachable(world, curTile, { tx, tz })) return { tx, tz };
    }
  }
  return pickFarthestTile(body, world, threat);
}

export function pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, preferBuildings) {
  const curTile = body.getTile(world);
  const { size, tileSizeM } = world.getMapInfo();
  const rTiles = Math.max(4, Math.floor((cfg?.exploreRadiusM ?? 60) / Math.max(1, tileSizeM)));
  const minTiles = Math.max(1, Math.min(rTiles, Math.floor(Number(cfg?.exploreMinTiles ?? 4))));
  if (body.memory && (preferBuildings || (rng && rng.next() < 0.35))) {
    for (const d of body.memory.recall('door', body)) {
      if (isBlacklisted(d.id) || d.state === 'locked' || d.state === 'barricaded') continue;
      const inside = getTargetIp(world, d.id, ['exit']);
      if (!inside || visitedSet.has(`${inside.tx},${inside.tz}`)) continue;
      const dist = Math.hypot(inside.tx - curTile.tx, inside.tz - curTile.tz);
      if (dist >= minTiles && dist <= rTiles && isReachable(world, curTile, inside)) return inside;
    }
  }
  const randInt = (lo, hi) => (rng ? rng.int(lo, hi) : lo + Math.floor((hi - lo) * 0.5));
  let fallback = null;
  for (let i = 0; i < 32; i += 1) {
    const tx = Math.max(1, Math.min(size - 2, curTile.tx + randInt(-rTiles, rTiles)));
    const tz = Math.max(1, Math.min(size - 2, curTile.tz + randInt(-rTiles, rTiles)));
    const dist = Math.hypot(tx - curTile.tx, tz - curTile.tz);
    if (dist < minTiles || dist > rTiles || !world.isWalkable(tx, tz)) continue;
    const fresh = !visitedSet.has(`${tx},${tz}`);
    if (!fresh && i < 22) continue;
    if (isReachable(world, curTile, { tx, tz })) { if (fresh) return { tx, tz }; fallback = { tx, tz }; }
  }
  if (fallback) return fallback;
  for (const r of [minTiles, minTiles + 2, minTiles + 4]) {
    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]]) {
      const cand = { tx: Math.max(1, Math.min(size - 2, curTile.tx + dx)), tz: Math.max(1, Math.min(size - 2, curTile.tz + dz)) };
      if (Math.hypot(cand.tx - curTile.tx, cand.tz - curTile.tz) >= minTiles && world.isWalkable(cand.tx, cand.tz) && isReachable(world, curTile, cand)) return cand;
    }
  }
  return null;
}

// === BREAK_OUT ===
export function breakOutGoal(world, curTile, indoors, need, needVal, score, tier = 5) {
  const door = indoors ? getBuildingDoors(world, indoors.obj).find((d) => d.props?.state === 'barricaded' || d.props?.boarded) : null;
  const ip = door ? getTargetIp(world, door.id, ['exit']) : null;
  return (ip && isReachable(world, curTile, ip))
    ? { tier, name: 'breakOut', score, need, needVal, targetId: indoors.id, doorId: door.id, ip, plan: 'break_out' }
    : null;
}
