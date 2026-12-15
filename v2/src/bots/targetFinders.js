// === TARGET_FINDERS ===
// Pure memory-only target lookup helpers for goalLadder.js, needsBrain.js & aiGoalResolve.js.
// NEVER calls world.getObjects() or world.objectsWith() — only reads body.memory
// and single-ID lookups for objects the bot already remembers. Zero Three.js/DOM/window.

import { TAGS, isClosedDoor, resolveGardenConfig } from '../world/worldIndex.js';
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

// === TARGET_GUARDED_CHECK (FIX 2a: remembers danger AT THE TARGET for guardedMemorySec) ===
export function getTargetGuardInfo(body, world, ip, nowSec, lc = null) {
  if (!body?.memory || !ip) return { guarded: false, minDist: Infinity, newestSeenAge: Infinity };
  const guardM = Math.max(2, Number(lc?.guardedTargetM ?? 12));
  const memSec = Math.max(30, Number(lc?.guardedMemorySec ?? 600));
  const pt = (Number.isFinite(ip.x) && Number.isFinite(ip.z))
    ? { x: ip.x, z: ip.z } : (world ? world.tileToWorldCenter(ip.tx, ip.tz) : { x: ip.tx * 2 + 1, z: ip.tz * 2 + 1 });
  let guarded = false; let minDist = Infinity; let newestAge = Infinity;
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    const age = Number.isFinite(nowSec) ? Math.max(0, nowSec - z.seenAt) : 0;
    if (age > memSec) continue;
    const d = Math.hypot(z.x - pt.x, z.z - pt.z);
    if (d <= guardM) { guarded = true; if (d < minDist) minDist = d; if (age < newestAge) newestAge = age; }
  }
  return { guarded, minDist, newestSeenAge: newestAge };
}
export const isTargetGuarded = (body, world, ip, nowSec, lc = null) => getTargetGuardInfo(body, world, ip, nowSec, lc).guarded;

function pickUnguardedOrGrace(cands, body, world, curTile, nowSec, lc, allowGrace) {
  const graceSec = Math.max(10, Number(lc?.guardedGraceSec ?? 120));
  const guardedCands = [];
  for (const c of cands) {
    const gi = getTargetGuardInfo(body, world, c.ip, nowSec, lc);
    if (!gi.guarded) { if (isReachable(world, curTile, c.ip)) return c; continue; }
    if (allowGrace && gi.newestSeenAge > graceSec) guardedCands.push({ c, gi });
  }
  if (allowGrace && guardedCands.length) {
    guardedCands.sort((a, b) => (b.gi.newestSeenAge - a.gi.newestSeenAge) || (b.gi.minDist - a.gi.minDist));
    for (const g of guardedCands) if (isReachable(world, curTile, g.c.ip)) return g.c;
  }
  return null;
}
export function findWaterTarget(body, world, curTile, isBlacklisted, config = null, state = null, opts = null) {
  if (!body.memory) return null;
  const vc = resolveValuesConfig(config); const lc = config?.brain?.ladder || {};
  const routeAgeSec = Math.max(30, Number(lc.memoryRouteSec ?? 600));
  const unsafeM = vc.waterZombieSafeTiles * Math.max(1, Number(world.getMapInfo?.()?.tileSizeM ?? 2));
  const nowSec = state?.gameTimeSec;
  const liveZ = body.memory.recall('zombie', body).filter((z) => z.state !== 'DEAD' && (!Number.isFinite(nowSec) || (nowSec - z.seenAt) <= routeAgeSec));
  const cands = [];
  for (const entry of body.memory.recall('water_source', body)) {
    if (isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['use', 'access']);
    if (ip) cands.push({ id: entry.id, ip, unsafe: liveZ.some((z) => Math.hypot(z.x - entry.x, z.z - entry.z) <= unsafeM), dist: Math.hypot(entry.x - body.x, entry.z - body.z) });
  }
  cands.sort((a, b) => (a.unsafe !== b.unsafe ? (a.unsafe ? 1 : -1) : a.dist - b.dist));
  const picked = pickUnguardedOrGrace(cands, body, world, curTile, nowSec, lc, Boolean(opts?.isCritical));
  return picked ? { id: picked.id, ip: picked.ip } : null;
}

function findLootContainerForNeed(body, world, curTile, isBlacklisted, config, state, indoorsBuildingId, opts, isFood) {
  if (!body.memory) return null;
  const vc = resolveValuesConfig(config); const lc = config?.brain?.ladder || {}; const nowSec = state?.gameTimeSec; const cands = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id) || entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked' || (isFood && entry.state === 'nofood')) continue;
    if (entry.searched && Array.isArray(entry.contents)) {
      const ok = isFood ? entry.contents.some((c) => c.item === 'food' && c.qty > 0) : entry.contents.some((c) => (c.item === 'water_bottle' || c.item === 'empty_bottle') && c.qty > 0);
      if (!ok) continue;
    }
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']); if (!ip) continue;
    const dist = Math.hypot(entry.x - body.x, entry.z - body.z);
    cands.push({ id: entry.id, ip, plan: isFood ? 'search_eat' : 'search_drink', dist, searched: Boolean(entry.searched), rank: (getFoodRepForObject(obj, config) * (isFood ? vc.foodRepWeight : 1) + (entry.searched ? 0 : 1)) / (dist + 6) });
  }
  cands.sort((a, b) => b.rank - a.rank);
  const picked = pickUnguardedOrGrace(cands.slice(0, isFood ? 12 : 10), body, world, curTile, nowSec, lc, Boolean(opts?.isCritical));
  if (picked) return { id: picked.id, ip: picked.ip, plan: picked.plan, dist: picked.dist, searched: picked.searched };
  return findFoodPlaceTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, indoorsBuildingId, isGuarded: (ip) => isTargetGuarded(body, world, ip, nowSec, lc) });
}
export const findFoodContainerTarget = (b, w, ct, bl, cfg = null, st = null, ind = null, opts = null) => findLootContainerForNeed(b, w, ct, bl, cfg, st, ind, opts, true);
export const findWaterContainerTarget = (b, w, ct, bl, cfg = null, st = null, ind = null, opts = null) => findLootContainerForNeed(b, w, ct, bl, cfg, st, ind, opts, false);

// === FIND_GARDEN_TARGET (known plot, predicted ripe, reachable, not guarded) ===
export function findGardenTarget(body, world, curTile, isBlacklisted, nowSec, config = null, opts = null) {
  if (!body?.memory) return null;
  const lc = config?.brain?.ladder || {}; const gCfg = resolveGardenConfig(config);
  const firstCheckAt = 28800 + gCfg.firstRipeDays * 86400;
  const clockNow = Number.isFinite(nowSec) ? nowSec : (typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const cands = [];
  for (const entry of body.memory.recall('garden_plot', body)) {
    if (isBlacklisted(entry.id)) continue;
    const predRipe = entry.state === 'ripe' || (Number.isFinite(entry.readyAtGameSec) && clockNow >= entry.readyAtGameSec) || (entry.state === 'unknown' && clockNow >= firstCheckAt);
    if (!predRipe) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip) cands.push({ id: entry.id, ip, plan: 'harvest_garden', dist: Math.hypot(entry.x - body.x, entry.z - body.z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  const picked = pickUnguardedOrGrace(cands, body, world, curTile, nowSec, lc, Boolean(opts?.isCritical));
  return picked ? { id: picked.id, ip: picked.ip, plan: 'harvest_garden', dist: picked.dist } : null;
}

// === FIND_TEND_GARDEN_TARGET (nearest known non-ripe plot, reachable, not guarded) ===
export function findTendGardenTarget(body, world, curTile, isBlacklisted, nowSec, config = null) {
  if (!body?.memory) return null;
  const lc = config?.brain?.ladder || {}; const gCfg = resolveGardenConfig(config);
  const clockNow = Number.isFinite(nowSec) ? nowSec : (typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const cands = [];
  for (const entry of body.memory.recall('garden_plot', body)) {
    if (isBlacklisted(entry.id) || entry.state === 'ripe' || (Number.isFinite(entry.readyAtGameSec) && clockNow >= entry.readyAtGameSec)) continue;
    const obj = world.getObject(entry.id);
    if (!obj || obj.kind !== 'garden_plot') continue;
    if (Number.isFinite(obj.props?.lastTendedAtGameSec) && (clockNow - obj.props.lastTendedAtGameSec) < gCfg.tendCooldownSec) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip && !isTargetGuarded(body, world, ip, nowSec, lc)) cands.push({ id: entry.id, ip, plan: 'tend_garden', dist: Math.hypot(entry.x - body.x, entry.z - body.z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  for (const c of cands) if (isReachable(world, curTile, c.ip)) return c;
  return null;
}
export function findBandageContainerTarget(body, world, curTile, isBlacklisted, config = null, state = null) {
  if (!body.memory) return null;
  const lc = config?.brain?.ladder || {}; const nowSec = state?.gameTimeSec;
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id) || entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    if (!Array.isArray(entry.contents) || !entry.contents.some((c) => c.item === 'bandage' && c.qty > 0)) continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip && !isTargetGuarded(body, world, ip, nowSec, lc) && isReachable(world, curTile, ip)) return { id: entry.id, ip, plan: 'search_heal' };
  }
  return null;
}

const isPoliceOrArmyRef = (id, obj) => /(?:police|army|armoury|barracks|watchtower)/i.test(`${id || ''} ${obj?.props?.buildingId || ''} ${obj?.props?.category || ''} ${(obj?.tags || []).join(' ')}`);
const isPriorityGearRef = (id, obj) => GEAR_PRIORITY_HINTS.some((h) => `${id || ''} ${obj?.props?.buildingId || ''} ${obj?.props?.category || ''} ${(obj?.tags || []).join(' ')}`.toLowerCase().includes(h));
export function findGearContainerTarget(body, world, curTile, isBlacklisted, visitedSet = null, isGearSearched = null, state = null, indoorsBuildingId = null, config = null, opts = null) {
  if (!body.memory) return null;
  const localOnly = Boolean(opts?.localOnly);
  const lc = config?.brain?.ladder || {}; const nowSec = state?.gameTimeSec; const containers = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id) || (isGearSearched && isGearSearched(entry.id)) || entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    if (localOnly && isPoliceOrArmyRef(entry.id, obj)) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip && !isTargetGuarded(body, world, ip, nowSec, lc) && isReachable(world, curTile, ip)) {
      containers.push({ id: entry.id, ip, plan: 'gear_search', prio: isPriorityGearRef(entry.id, obj) ? 0 : 1, dist: Math.hypot(entry.x - body.x, entry.z - body.z) });
    }
  }
  containers.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.dist - b.dist));
  if (containers.length) return containers[0];
  for (const bEntry of body.memory.recall('building', body).slice(0, 12)) {
    if ((indoorsBuildingId && bEntry.id === indoorsBuildingId) || isBlacklisted(bEntry.id) || bEntry.swept || bEntry.state === 'swept' || state?.sweptBuildings?.[bEntry.id]) continue;
    const bObj = world.getObject(bEntry.id);
    if (!bObj || bObj.props?.locked === true || !isPriorityGearRef(bEntry.id, bObj)) continue;
    if (localOnly && isPoliceOrArmyRef(bEntry.id, bObj)) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile || (visitedSet && visitedSet.has(`${d.insideTile.tx},${d.insideTile.tz}`))) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (!isTargetGuarded(body, world, ip, nowSec, lc) && isReachable(world, curTile, ip)) return { id: bEntry.id, ip, plan: 'gear_enter', prio: 0 };
    }
  }
  return null;
}
export function findTreeTarget(body, world, curTile, isBlacklisted, config = null, state = null) {
  const lc = config?.brain?.ladder || {}; const nowSec = state?.gameTimeSec;
  for (const entry of (body.memory ? body.memory.recall('tree', body) : [])) {
    if (entry.state !== 'intact' || isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['chop']);
    if (ip && !isTargetGuarded(body, world, ip, nowSec, lc) && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}
export function findIndoorsBuilding(body, world, curTile) {
  if (!body.memory) return null;
  for (const entry of body.memory.recall('building', body)) {
    const obj = world.getObject(entry.id); const fp = obj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 && curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: entry.id, obj };
  }
  for (const dEntry of body.memory.recall('door', body)) {
    const bId = world.getObject(dEntry.id)?.props?.buildingId; const bObj = bId ? world.getObject(bId) : null; const fp = bObj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 && curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: dEntry.id, obj: bObj, doorId: dEntry.id };
  }
  return null;
}
export function getBuildingDoors(world, bldgObj) {
  const out = [];
  for (const dId of (bldgObj?.props?.doorIds || [])) { const d = world.getObject(dId); if (d && d.kind === 'door') out.push(d); }
  return out;
}
export function getNearbyRememberedZombies(body, maxDistM, gameTimeSec, maxAgeSec = 30) {
  if (!body?.memory) return [];
  const capAge = Math.max(1, Number(maxAgeSec ?? 30)); const out = [];
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD' || (Number.isFinite(gameTimeSec) && (gameTimeSec - z.seenAt) > capAge)) continue;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (dist <= maxDistM) out.push({ ...z, dist });
  }
  return out;
}
export function getRecentZombieDanger(body, maxDistM, gameTimeSec, maxAgeSec = 30) {
  if (!body?.memory) return { detected: false, latestAt: null, nearest: null };
  const zs = getNearbyRememberedZombies(body, maxDistM, gameTimeSec, maxAgeSec);
  let latestAt = null;
  for (const z of zs) if (Number.isFinite(z.seenAt) && (latestAt === null || z.seenAt > latestAt)) latestAt = z.seenAt;
  for (const n of (typeof body.memory.getNoises === 'function' ? body.memory.getNoises() : [])) {
    if (!n) continue;
    const src = String(n.source || '');
    const isZ = src.startsWith('zombie') || src.startsWith('z_') || body.memory.get(src)?.kind === 'zombie';
    if (!isZ || (Number.isFinite(gameTimeSec) && (gameTimeSec - n.heardAt) > maxAgeSec)) continue;
    if (Math.hypot(n.x - body.x, n.z - body.z) <= maxDistM && (latestAt === null || n.heardAt > latestAt)) latestAt = n.heardAt;
  }
  return { detected: latestAt !== null || zs.length > 0, latestAt, nearest: zs.length ? zs[0] : null };
}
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
    if ((age <= recentSec && dist <= safeM) || (age <= freshSec && dist <= sightMaxM && world?.hasLineOfSight?.({ x: body.x, z: body.z }, { x: z.x, z: z.z }))) return false;
  }
  return true;
}
export const findNearestThreatZombie = (body, fleeDistM, gameTimeSec, maxAgeSec = 30) => getNearbyRememberedZombies(body, fleeDistM, gameTimeSec, maxAgeSec)[0] || null;
export const isSecuredSafeRoom = (world, bObj) => Boolean(world && bObj && [...(bObj.props?.windowIds || []), ...(bObj.props?.doorIds || [])].some((id) => { const o = world.getObject(id); return o && (o.props?.boarded || o.props?.state === 'barricaded'); }));

// === CAN_CLOSE_DOOR (single door-close eligibility check shared by T1/T3/T5) ===
export function canCloseDoor(body, world, doorId) {
  const d = (body && world && doorId) ? world.getObject(doorId) : null;
  if (!d || d.kind !== 'door' || isClosedDoor(d) || d.props?.locked || d.props?.state !== 'intact') return false;
  const t = world.getTime?.(); return !(t && (body.doorCloseWaitUntil?.[doorId] ?? 0) > t.day * 24 + t.hourFloat);
}
export function findRestTarget(body, world, curTile, isBlacklisted, state = null, config = null) {
  if (!body.memory) return null;
  const inside = findIndoorsBuilding(body, world, curTile);
  if (inside) {
    const doors = getBuildingDoors(world, inside.obj);
    const openDoor = doors.find((d) => canCloseDoor(body, world, d.id));
    const openIp = openDoor ? getTargetIp(world, openDoor.id, ['exit']) : null;
    const canClose = Boolean(openIp && isReachable(world, curTile, openIp));
    return { id: inside.id, doorId: canClose ? openDoor.id : (doors[0]?.id || null), ip: canClose ? openIp : null, insideNow: !canClose };
  }
  const lc = config?.brain?.ladder || {}; const nowSec = state?.gameTimeSec; const cands = []; const seen = new Set();
  const addC = (id, doorId, bObj, ip) => {
    if (!ip || seen.has(doorId || id) || (Number.isFinite(nowSec) && isTargetGuarded(body, world, ip, nowSec, lc))) return;
    seen.add(doorId || id); const wPos = world.tileToWorldCenter(ip.tx, ip.tz);
    cands.push({ id, doorId, ip, secured: isSecuredSafeRoom(world, bObj), dist: Math.hypot(wPos.x - body.x, wPos.z - body.z) });
  };
  for (const e of body.memory.recall('building', body).slice(0, 10)) {
    const bObj = isBlacklisted(e.id) ? null : world.getObject(e.id);
    if (!bObj || bObj.props?.locked === true) continue;
    for (const d of (bObj.props?.doors || [])) { const dO = d.id ? world.getObject(d.id) : null; if (!d.locked && d.insideTile && !(dO && (dO.props?.state === 'barricaded' || dO.props?.boarded))) addC(e.id, d.id, bObj, { tx: d.insideTile.tx, tz: d.insideTile.tz }); }
  }
  for (const e of body.memory.recall('door', body)) {
    if (isBlacklisted(e.id) || e.state === 'locked' || e.state === 'barricaded') continue;
    const dO = world.getObject(e.id); addC(e.id, e.id, dO?.props?.buildingId ? world.getObject(dO.props.buildingId) : null, getTargetIp(world, e.id, ['exit']));
  }
  cands.sort((a, b) => (a.dist - (a.secured ? 16 : 0)) - (b.dist - (b.secured ? 16 : 0)));
  for (const c of cands) if (isReachable(world, curTile, c.ip)) return { id: c.id, doorId: c.doorId, ip: c.ip, insideNow: false };
  return null;
}

// === FLEE_SPOT_OK ===
export function isFleeSpotOk(body, world, threat, ip) {
  const p = world.tileToWorldCenter(ip.tx, ip.tz); const vx = p.x - body.x, vz = p.z - body.z;
  if (Math.hypot(vx, vz) < 1.5) return false;
  if (!threat) return true;
  if (Math.hypot(p.x - threat.x, p.z - threat.z) < Math.hypot(body.x - threat.x, body.z - threat.z)) return false;
  const t0 = ((threat.x - body.x) * vx + (threat.z - body.z) * vz) / (vx * vx + vz * vz);
  if (t0 <= 0) return true;
  const t = Math.min(1, t0);
  return Math.hypot(body.x + vx * t - threat.x, body.z + vz * t - threat.z) >= 1.5;
}
export function findFleeShelterTarget(body, world, curTile, threat, isBlacklisted, state = null, config = null) {
  if (!body.memory) return null;
  const candidates = []; const seenDoorIds = new Set();
  const considerDoor = (memId, doorObj) => {
    if (!doorObj || seenDoorIds.has(doorObj.id)) return;
    seenDoorIds.add(doorObj.id);
    if (isBlacklisted(memId) || isBlacklisted(doorObj.id) || doorObj.props?.locked || doorObj.props?.state === 'barricaded' || doorObj.props?.boarded) return;
    const ip = getTargetIp(world, doorObj.id, ['exit']);
    if (!ip || !isFleeSpotOk(body, world, threat, ip) || !isReachable(world, curTile, ip)) return;
    const inW = world.tileToWorldCenter(ip.tx, ip.tz);
    const distThreat = threat ? Math.hypot(inW.x - threat.x, inW.z - threat.z) : 50;
    const selfDistThreat = threat ? Math.hypot(body.x - threat.x, body.z - threat.z) : 0;
    const bObj = doorObj.props?.buildingId ? world.getObject(doorObj.props.buildingId) : null;
    const guarded = Number.isFinite(state?.gameTimeSec) ? isTargetGuarded(body, world, ip, state.gameTimeSec, config?.brain?.ladder) : false;
    candidates.push({ id: memId, doorId: doorObj.id, ip, guarded, secured: isSecuredSafeRoom(world, bObj), distSelf: Math.hypot(inW.x - body.x, inW.z - body.z), away: distThreat >= selfDistThreat - 1.5 });
  };
  for (const entry of body.memory.recall('door', body)) considerDoor(entry.id, world.getObject(entry.id));
  for (const entry of body.memory.recall('building', body).slice(0, 8)) { const bObj = world.getObject(entry.id); if (bObj && bObj.props?.locked !== true) for (const d of getBuildingDoors(world, bObj)) considerDoor(entry.id, d); }
  const valid = candidates.filter((c) => c && c.ip && Number.isFinite(c.distSelf));
  if (!valid.length) return null;
  valid.sort((a, b) => {
    const ga = Boolean(a?.guarded), gb = Boolean(b?.guarded);
    if (ga !== gb) return ga ? 1 : -1;
    const aa = Boolean(a?.away), ab = Boolean(b?.away);
    if (aa !== ab) return aa ? -1 : 1;
    const da = (Number.isFinite(a?.distSelf) ? a.distSelf : Infinity) - (a?.secured ? 4 : 0);
    const db = (Number.isFinite(b?.distSelf) ? b.distSelf : Infinity) - (b?.secured ? 4 : 0);
    return (Number.isFinite(da) && Number.isFinite(db)) ? (da - db) : (Number.isFinite(da) ? -1 : (Number.isFinite(db) ? 1 : 0));
  });
  return valid[0];
}

// === FARTHEST_TILE ===
export function pickFarthestTile(body, world, threat) {
  const cur = body.getTile(world); const spots = [];
  for (let dz = -10; dz <= 10; dz += 1) for (let dx = -10; dx <= 10; dx += 1) {
    const tile = { tx: cur.tx + dx, tz: cur.tz + dz };
    if ((dx || dz) && world.isWalkable(tile.tx, tile.tz) && isFleeSpotOk(body, world, threat, tile)) { const w = world.tileToWorldCenter(tile.tx, tile.tz); spots.push({ tile, d: threat ? Math.hypot(w.x - threat.x, w.z - threat.z) : 0 }); }
  }
  spots.sort((a, b) => b.d - a.d);
  for (const sp of spots.slice(0, 12)) if (isReachable(world, cur, sp.tile)) return sp.tile;
  return null;
}
export function pickFleeAwayTile(body, world, threat, radiusM = 24) {
  const curTile = body.getTile(world); const { size, tileSizeM } = world.getMapInfo();
  const dx = threat ? (body.x - threat.x) : 1; const dz = threat ? (body.z - threat.z) : 0;
  const len = Math.hypot(dx, dz) || 1; const ux = dx / len; const uz = dz / len;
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
export function pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, preferBuildings, state = null) {
  const curTile = body.getTile(world); const { size, tileSizeM } = world.getMapInfo();
  const rTiles = Math.max(4, Math.floor((cfg?.exploreRadiusM ?? 60) / Math.max(1, tileSizeM)));
  const minTiles = Math.max(1, Math.min(rTiles, Math.floor(Number(cfg?.exploreMinTiles ?? 4))));
  const lc = cfg?.ladder || {}; const nowSec = state?.gameTimeSec;
  if (body.memory && (preferBuildings || (rng && rng.next() < 0.35))) {
    for (const d of body.memory.recall('door', body)) {
      if (isBlacklisted(d.id) || d.state === 'locked' || d.state === 'barricaded') continue;
      const inside = getTargetIp(world, d.id, ['exit']);
      if (!inside || visitedSet.has(`${inside.tx},${inside.tz}`) || isTargetGuarded(body, world, inside, nowSec, lc)) continue;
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
    if (dist < minTiles || dist > rTiles || !world.isWalkable(tx, tz) || isTargetGuarded(body, world, { tx, tz }, nowSec, lc)) continue;
    const fresh = !visitedSet.has(`${tx},${tz}`);
    if (!fresh && i < 22) continue;
    if (isReachable(world, curTile, { tx, tz })) { if (fresh) return { tx, tz }; fallback = { tx, tz }; }
  }
  if (fallback) return fallback;
  for (const r of [minTiles, minTiles + 2, minTiles + 4]) {
    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]]) {
      const cand = { tx: Math.max(1, Math.min(size - 2, curTile.tx + dx)), tz: Math.max(1, Math.min(size - 2, curTile.tz + dz)) };
      if (Math.hypot(cand.tx - curTile.tx, cand.tz - curTile.tz) >= minTiles && world.isWalkable(cand.tx, cand.tz) && !isTargetGuarded(body, world, cand, nowSec, lc) && isReachable(world, curTile, cand)) return cand;
    }
  }
  return null;
}

// === BREAK_OUT ===
export function breakOutGoal(world, curTile, indoors, need, needVal, score, tier = 5) {
  const door = indoors ? getBuildingDoors(world, indoors.obj).find((d) => d.props?.state === 'barricaded' || d.props?.boarded) : null;
  const ip = door ? getTargetIp(world, door.id, ['exit']) : null;
  return (ip && isReachable(world, curTile, ip)) ? { tier, name: 'breakOut', score, need, needVal, targetId: indoors.id, doorId: door.id, ip, plan: 'break_out' } : null;
}
