// === TARGET_FINDERS === (Pure memory-only finders; N1/N2/N4, FIX 2 avoid checks, FIX 3 doorstep flee)
import { TAGS, isClosedDoor, resolveGardenConfig } from '../world/worldIndex.js';
import { COMBAT_LOOT_ITEMS } from './equip.js';
import { resolveValuesConfig } from './itemValue.js';
import { getFoodRepForObject, findFoodPlaceTarget } from './placeRep.js';
import { resolveDangerConfig, getFreshZombies, getFreshZombieNoises } from './dangerModel.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { isEmptyNeedSpot } from './goalCommit.js';

const GEAR_PRIORITY_HINTS = ['weapon_locker', 'weapon_rack', 'ammo_crate', 'police', 'army', 'armoury', 'barracks', 'hardware', 'garage', 'warehouse', 'locker'];
const COMBAT_LOOT_SET = new Set(COMBAT_LOOT_ITEMS);

// === N4: PER-BOT PLACE PICK (top K = min(4, len), index = botIndex % K) ===
export function getBotIndex(body) {
  if (Number.isFinite(body?.botIndex)) return Math.max(0, Math.floor(body.botIndex));
  const m = String(body?.id || '').match(/(\d+)$/);
  return m ? Math.max(0, Number(m[1]) - 1) : 0;
}
export function pickForBot(sortedList, body) {
  if (!Array.isArray(sortedList) || !sortedList.length) return null;
  return sortedList[getBotIndex(body) % Math.min(4, sortedList.length)];
}
export function getTargetIp(world, id, uses) {
  for (const use of uses) { const ip = world.interactionPoint(id, use); if (ip && world.isWalkable(ip.tx, ip.tz)) return { tx: ip.tx, tz: ip.tz }; }
  return null;
}
export function isReachable(world, fromTile, ip) {
  if (!ip || !world.isWalkable(ip.tx, ip.tz)) return false;
  if (fromTile.tx === ip.tx && fromTile.tz === ip.tz) return true;
  const p = world.findPath(fromTile, ip); return Boolean(p && p.length > 0);
}
export const isTargetGuarded = (body, world, ip, nowSec, config = null) => isGuardedByZombie(body, world, ip, nowSec, config).guarded;
const isEntryAvoided = (state, id, nowSec, isBlk) => Boolean(isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));

// Shared N2 filter: skips guarded & avoided; T2 critical falls back to avoided if not guarded
function collectValidTargets(cands, state, body, world, curTile, nowSec, config, { isCritical = false, isBlacklisted = null, limit = 12, emptyNeed = null } = {}) {
  const normal = []; const avoidedOk = [];
  for (const c of cands) {
    if (normal.length >= limit) break;
    if (isGuardedByZombie(body, world, c.ip, nowSec, config).guarded) continue;
    if (emptyNeed && (isEmptyNeedSpot(state, emptyNeed, c.id, c.ip, nowSec) || isEmptyNeedSpot(state, emptyNeed, world.getObject(c.id)?.props?.buildingId, null, nowSec))) continue; // L3.20.19: spot or its building seen empty
    if (isEntryAvoided(state, c.id, nowSec, isBlacklisted)) {
      if (isCritical && avoidedOk.length < limit && isReachable(world, curTile, c.ip)) avoidedOk.push(c);
      continue;
    }
    if (isReachable(world, curTile, c.ip)) normal.push(c);
  }
  return normal.length ? normal : (isCritical ? avoidedOk : []);
}

// === WATER (A10 / N2 / P37: nearest-safe, shared guarded check + T2 grace) ===
export function findWaterTarget(body, world, curTile, isBlacklisted, config = null, state = null, opts = null) {
  if (!body?.memory) return null;
  const cands = [];
  for (const e of body.memory.recall('water_source', body)) {
    const ip = getTargetIp(world, e.id, ['use', 'access']);
    if (ip) cands.push({ id: e.id, ip, dist: Math.hypot(e.x - body.x, e.z - body.z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  const valid = collectValidTargets(cands, state, body, world, curTile, state?.gameTimeSec, config, { isCritical: Boolean(opts?.isCritical), isBlacklisted, limit: 4, emptyNeed: 'drinkWater' });
  return valid.length ? { id: valid[0].id, ip: valid[0].ip } : null;
}

// === FOOD & WATER CONTAINERS (A9 / N2 / N4: per-bot pick + T2 critical grace) ===
function findLootContainerForNeed(body, world, curTile, isBlacklisted, config, state, indoorsBuildingId, opts, isFood) {
  if (!body?.memory) return null;
  const vc = resolveValuesConfig(config); const nowSec = state?.gameTimeSec; const isCritical = Boolean(opts?.isCritical); const cands = [];
  for (const entry of body.memory.recall(null, body)) {
    if (entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked' || (isFood && entry.state === 'nofood')) continue;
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
  const picked = pickForBot(collectValidTargets(cands.slice(0, 18), state, body, world, curTile, nowSec, config, { isCritical, isBlacklisted, limit: 8, emptyNeed: isFood ? 'eatFood' : 'drinkWater' }), body);
  if (picked) return { id: picked.id, ip: picked.ip, plan: picked.plan, dist: picked.dist, searched: picked.searched };
  return findFoodPlaceTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, indoorsBuildingId, isCritical, emptyNeed: isFood ? 'eatFood' : 'drinkWater', isGuarded: (ip) => isGuardedByZombie(body, world, ip, nowSec, config).guarded });
}
export const findFoodContainerTarget = (b, w, ct, bl, cfg = null, st = null, ind = null, opts = null) => findLootContainerForNeed(b, w, ct, bl, cfg, st, ind, opts, true);
export const findWaterContainerTarget = (b, w, ct, bl, cfg = null, st = null, ind = null, opts = null) => findLootContainerForNeed(b, w, ct, bl, cfg, st, ind, opts, false);
// === GARDENS & BANDAGES (B29 / N2) ===
export function findGardenTarget(body, world, curTile, isBlacklisted, nowSec, config = null, opts = null, state = null) {
  if (!body?.memory) return null;
  const gCfg = resolveGardenConfig(config); const firstCheckAt = 28800 + gCfg.firstRipeDays * 86400;
  const clockNow = Number.isFinite(nowSec) ? nowSec : (typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const cands = [];
  for (const e of body.memory.recall('garden_plot', body)) {
    const predRipe = e.state === 'ripe' || (Number.isFinite(e.readyAtGameSec) && clockNow >= e.readyAtGameSec) || (e.state === 'unknown' && clockNow >= firstCheckAt);
    const ip = predRipe ? getTargetIp(world, e.id, ['search']) : null;
    if (ip) cands.push({ id: e.id, ip, plan: 'harvest_garden', dist: Math.hypot(e.x - body.x, e.z - body.z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  const valid = collectValidTargets(cands, state, body, world, curTile, clockNow, config, { isCritical: Boolean(opts?.isCritical), isBlacklisted, limit: 4, emptyNeed: 'eatFood' });
  return valid.length ? { id: valid[0].id, ip: valid[0].ip, plan: 'harvest_garden', dist: valid[0].dist } : null;
}

export function findTendGardenTarget(body, world, curTile, isBlacklisted, nowSec, config = null, state = null) {
  if (!body?.memory) return null;
  const gCfg = resolveGardenConfig(config);
  const clockNow = Number.isFinite(nowSec) ? nowSec : (typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const cands = [];
  for (const e of body.memory.recall('garden_plot', body)) {
    if (isEntryAvoided(state, e.id, clockNow, isBlacklisted) || e.state === 'ripe' || (Number.isFinite(e.readyAtGameSec) && clockNow >= e.readyAtGameSec)) continue;
    const obj = world.getObject(e.id);
    if (!obj || obj.kind !== 'garden_plot' || (Number.isFinite(obj.props?.lastTendedAtGameSec) && (clockNow - obj.props.lastTendedAtGameSec) < gCfg.tendCooldownSec)) continue;
    const ip = getTargetIp(world, e.id, ['search']);
    if (ip && !isGuardedByZombie(body, world, ip, clockNow, config).guarded) cands.push({ id: e.id, ip, plan: 'tend_garden', dist: Math.hypot(e.x - body.x, e.z - body.z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  for (const c of cands) if (isReachable(world, curTile, c.ip)) return c;
  return null;
}

export function findBandageContainerTarget(body, world, curTile, isBlacklisted, config = null, state = null) {
  if (!body?.memory) return null;
  const nowSec = state?.gameTimeSec;
  for (const e of body.memory.recall(null, body)) {
    if (isEntryAvoided(state, e.id, nowSec, isBlacklisted) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    if (!Array.isArray(e.contents) || !e.contents.some((c) => c.item === 'bandage' && c.qty > 0)) continue;
    const obj = world.getObject(e.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, e.id, ['search']);
    if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) return { id: e.id, ip, plan: 'search_heal' };
  }
  return null;
}

// === GEAR / LOCAL WEAPON (A7 / P21 / N2 / N4: memory contents + per-bot pick) ===
const isPoliceOrArmyRef = (id, obj) => /(?:police|army|armoury|barracks|watchtower)/i.test(`${id || ''} ${obj?.props?.buildingId || ''} ${obj?.props?.category || ''} ${(obj?.tags || []).join(' ')}`);
const isPriorityGearRef = (id, obj) => GEAR_PRIORITY_HINTS.some((h) => `${id || ''} ${obj?.props?.buildingId || ''} ${obj?.props?.category || ''} ${(obj?.tags || []).join(' ')}`.toLowerCase().includes(h));
const hasKnownWeaponInMemory = (e) => Boolean(Array.isArray(e?.contents) && e.contents.some((c) => c && COMBAT_LOOT_SET.has(c.item) && c.qty > 0));
const hasNoWeaponInMemory = (e) => Boolean(e?.searched && !hasKnownWeaponInMemory(e));

export function findGearContainerTarget(body, world, curTile, isBlacklisted, visitedSet = null, state = null, indoorsBuildingId = null, config = null, opts = null) {
  if (!body?.memory) return null;
  const localOnly = Boolean(opts?.localOnly); const nowSec = state?.gameTimeSec; const containers = [];
  for (const e of body.memory.recall(null, body)) {
    if (isEntryAvoided(state, e.id, nowSec, isBlacklisted) || hasNoWeaponInMemory(e) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    const obj = world.getObject(e.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true || (localOnly && isPoliceOrArmyRef(e.id, obj))) continue;
    if (Math.floor(Number(world?.getTime?.()?.day ?? 1)) === 1 && /(?:army|armoury|barracks|watchtower)/i.test(e.id + ' ' + (obj.props?.buildingId || ''))) continue; // L3.20.12
    if (Math.floor(Number(world?.getTime?.()?.day ?? 1)) === 1 && /(?:army|armoury|barracks|watchtower)/i.test(e.id + ' ' + (obj.props?.buildingId || ''))) continue; // L3.20.12
    const ip = getTargetIp(world, e.id, ['search']);
    if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
      containers.push({ id: e.id, ip, plan: 'gear_search', prio: (isPriorityGearRef(e.id, obj) || hasKnownWeaponInMemory(e)) ? 0 : 1, dist: Math.hypot(e.x - body.x, e.z - body.z) });
    }
  }
  containers.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.dist - b.dist));
  // L3.20.10: removed localOnly early return (no nearby-container-first gate)
  const prioConts = containers.filter((c) => c.prio === 0);
  if (prioConts.length) return pickForBot(prioConts, body);
  const bldgCands = [];
  for (const bE of body.memory.recall('building', body)) {
    if ((indoorsBuildingId && bE.id === indoorsBuildingId) || isEntryAvoided(state, bE.id, nowSec, isBlacklisted) || bE.swept || bE.state === 'swept' || state?.sweptBuildings?.[bE.id]) continue;
    const bObj = world.getObject(bE.id);
    if (!bObj || bObj.props?.locked === true || !isPriorityGearRef(bE.id, bObj) || (localOnly && isPoliceOrArmyRef(bE.id, bObj))) continue;
    if (Math.floor(Number(world?.getTime?.()?.day ?? 1)) === 1 && /army/i.test(bE.id)) continue; // L3.20.12
    if (Math.floor(Number(world?.getTime?.()?.day ?? 1)) === 1 && /army/i.test(bE.id)) continue; // L3.20.12
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile || (visitedSet && visitedSet.has(`${d.insideTile.tx},${d.insideTile.tz}`))) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (!isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        bldgCands.push({ id: bE.id, ip, plan: 'gear_enter', prio: 0, dist: Math.hypot(bE.x - body.x, bE.z - body.z) });
        break;
      }
    }
  }
  bldgCands.sort((a, b) => a.dist - b.dist);
  return bldgCands.length ? pickForBot(bldgCands, body) : pickForBot(containers, body);
}
export function findTreeTarget(body, world, curTile, isBlacklisted, config = null, state = null) {
  const nowSec = state?.gameTimeSec;
  for (const e of (body?.memory ? body.memory.recall('tree', body) : [])) {
    if (e.state !== 'intact' || isEntryAvoided(state, e.id, nowSec, isBlacklisted)) continue;
    const ip = getTargetIp(world, e.id, ['chop']);
    if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) return { id: e.id, ip };
  }
  return null;
}
export function findIndoorsBuilding(body, world, curTile) {
  if (!body?.memory) return null;
  for (const e of body.memory.recall('building', body)) {
    const obj = world.getObject(e.id); const fp = obj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 && curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: e.id, obj };
  }
  for (const dE of body.memory.recall('door', body)) {
    const bId = world.getObject(dE.id)?.props?.buildingId; const bObj = bId ? world.getObject(bId) : null; const fp = bObj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 && curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: dE.id, obj: bObj, doorId: dE.id };
  }
  return null;
}

export function getBuildingDoors(world, bldgObj) {
  const out = [];
  for (const dId of (bldgObj?.props?.doorIds || [])) { const d = world.getObject(dId); if (d && d.kind === 'door') out.push(d); }
  return out;
}

// Thin N1 clock delegates (one clock = danger.clockSec = 300 everywhere)
export const getNearbyRememberedZombies = (body, maxDistM, gameTimeSec, clockSec = 300) => getFreshZombies(body, maxDistM, gameTimeSec, clockSec);
export const findNearestThreatZombie = (body, maxDistM, gameTimeSec, clockSec = 300) => getFreshZombies(body, maxDistM, gameTimeSec, clockSec)[0] || null;
export function getRecentZombieDanger(body, maxDistM, gameTimeSec, clockSec = 300) {
  const zs = getFreshZombies(body, maxDistM, gameTimeSec, clockSec);
  const nz = getFreshZombieNoises(body, maxDistM, gameTimeSec, clockSec);
  let latestAt = nz.latestAt;
  for (const z of zs) if (Number.isFinite(z.seenAt) && (latestAt === null || z.seenAt > latestAt)) latestAt = z.seenAt;
  return { detected: latestAt !== null || zs.length > 0, latestAt, nearest: zs.length ? zs[0] : null };
}

export function isHideSafeToBreak(body, world, cfg, gameTimeSec, config = null) {
  if (!body?.memory) return true;
  const safeM = Math.max(1, Number(cfg?.hideBreakSafeM ?? config?.brain?.hideBreakSafeM ?? 12));
  const sightMaxM = Number(config?.perception?.survivor?.dayM ?? 40);
  const clockSec = resolveDangerConfig(config).clockSec;
  for (const z of getFreshZombies(body, sightMaxM, gameTimeSec, clockSec)) {
    if (z.dist <= safeM || world?.hasLineOfSight?.({ x: body.x, z: body.z }, { x: z.x, z: z.z })) return false;
  }
  return true;
}

export const isSecuredSafeRoom = (world, bObj) => Boolean(world && bObj && [...(bObj.props?.windowIds || []), ...(bObj.props?.doorIds || [])].some((id) => { const o = world.getObject(id); return o && (o.props?.boarded || o.props?.state === 'barricaded'); }));

// === CAN_CLOSE_DOOR (KEEP 4: checks doorCloseWaitUntil) ===
export function canCloseDoor(body, world, doorId) {
  const d = (body && world && doorId) ? world.getObject(doorId) : null;
  if (!d || d.kind !== 'door' || isClosedDoor(d) || d.props?.locked || d.props?.state !== 'intact') return false;
  const t = world.getTime?.(); return !(t && (body.doorCloseWaitUntil?.[doorId] ?? 0) > t.day * 24 + t.hourFloat);
}

// === FIND_REST_TARGET (A12 / N4 / P41: home base wins if reachable; per-bot pick on non-home) ===
export function findRestTarget(body, world, curTile, isBlacklisted, state = null, config = null) {
  if (!body?.memory) return null;
  const inside = findIndoorsBuilding(body, world, curTile);
  if (inside) {
    const doors = getBuildingDoors(world, inside.obj);
    const openDoor = doors.find((d) => canCloseDoor(body, world, d.id));
    const openIp = openDoor ? getTargetIp(world, openDoor.id, ['exit']) : null;
    const canClose = Boolean(openIp && isReachable(world, curTile, openIp));
    return { id: inside.id, doorId: canClose ? openDoor.id : (doors[0]?.id || null), ip: canClose ? openIp : null, insideNow: !canClose };
  }
  const nowSec = state?.gameTimeSec; const homeCands = []; const otherCands = []; const seen = new Set();
  const addC = (id, doorId, bObj, ip) => {
    if (!ip || seen.has(doorId || id) || (Number.isFinite(nowSec) && isGuardedByZombie(body, world, ip, nowSec, config).guarded)) return;
    seen.add(doorId || id); const wPos = world.tileToWorldCenter(ip.tx, ip.tz);
    const rec = { id, doorId, ip, secured: isSecuredSafeRoom(world, bObj), dist: Math.hypot(wPos.x - body.x, wPos.z - body.z) };
    (bObj?.tags?.includes(TAGS.HOME_BASE) ? homeCands : otherCands).push(rec);
  };
  for (const e of body.memory.recall('building', body)) {
    const bObj = isEntryAvoided(state, e.id, nowSec, isBlacklisted) ? null : world.getObject(e.id);
    if (!bObj || bObj.props?.locked === true) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.id && isEntryAvoided(state, d.id, nowSec, isBlacklisted)) continue;
      const dO = d.id ? world.getObject(d.id) : null;
      if (!d.locked && d.insideTile && !(dO && (dO.props?.state === 'barricaded' || dO.props?.boarded))) addC(e.id, d.id, bObj, { tx: d.insideTile.tx, tz: d.insideTile.tz });
    }
  }
  for (const e of body.memory.recall('door', body)) {
    if (isEntryAvoided(state, e.id, nowSec, isBlacklisted) || e.state === 'locked' || e.state === 'barricaded') continue;
    const dO = world.getObject(e.id), bId = dO?.props?.buildingId;
    if (bId && isEntryAvoided(state, bId, nowSec, isBlacklisted)) continue;
    addC(e.id, e.id, bId ? world.getObject(bId) : null, getTargetIp(world, e.id, ['exit']));
  }
  if (!homeCands.length) { const hObj = world.objectsWith?.(TAGS.HOME_BASE)?.[0]; if (hObj && !hObj.props?.locked && body.memory.knows(hObj.id)) for (const d of (hObj.props?.doors || [])) { const dO = d.id ? world.getObject(d.id) : null; if (!d.locked && d.insideTile && !(dO && (dO.props?.state === 'barricaded' || dO.props?.boarded))) addC(hObj.id, d.id, hObj, { tx: d.insideTile.tx, tz: d.insideTile.tz }); } }
  homeCands.sort((a, b) => a.dist - b.dist);
  for (const c of homeCands) if (isReachable(world, curTile, c.ip)) return { id: c.id, doorId: c.doorId, ip: c.ip, insideNow: false };
  otherCands.sort((a, b) => (a.dist - (a.secured ? 16 : 0)) - (b.dist - (b.secured ? 16 : 0)));
  for (const c of otherCands) if (isReachable(world, curTile, c.ip)) return { id: c.id, doorId: c.doorId, ip: c.ip, insideNow: false };
  return null;
}

// === FLEE_SPOT_OK & FLEE SHELTER (P13 / KEEP 19 / N2) ===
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

// FIX 3 (L3.15.2): doorstep check for findFleeShelterTarget ONLY (isFleeSpotOk untouched for away tiles)
function isFleeShelterSpotOk(body, world, curTile, threat, ip) {
  const p = world.tileToWorldCenter(ip.tx, ip.tz);
  if (Math.hypot(p.x - body.x, p.z - body.z) < 1.5) {
    return !threat || (curTile.tx === ip.tx && curTile.tz === ip.tz) || Math.hypot(p.x - threat.x, p.z - threat.z) >= Math.hypot(body.x - threat.x, body.z - threat.z) - 0.5;
  }
  return isFleeSpotOk(body, world, threat, ip);
}
export function findFleeShelterTarget(body, world, curTile, threat, isBlacklisted, state = null, config = null) {
  if (!body?.memory) return null;
  const nowSec = state?.gameTimeSec, dCfg = resolveDangerConfig(config), candidates = [], seenDoorIds = new Set();
  const considerDoor = (memId, doorObj) => {
    if (!doorObj || seenDoorIds.has(doorObj.id)) return;
    seenDoorIds.add(doorObj.id);
    const bId = doorObj.props?.buildingId;
    if (isEntryAvoided(state, memId, nowSec, isBlacklisted) || isEntryAvoided(state, doorObj.id, nowSec, isBlacklisted) || (bId && isEntryAvoided(state, bId, nowSec, isBlacklisted)) || doorObj.props?.locked || doorObj.props?.state === 'barricaded' || doorObj.props?.boarded) return;
    const ip = getTargetIp(world, doorObj.id, ['exit']);
    if (!ip || !isFleeShelterSpotOk(body, world, curTile, threat, ip) || !isReachable(world, curTile, ip)) return;
    const inW = world.tileToWorldCenter(ip.tx, ip.tz), distSelf = Math.hypot(inW.x - body.x, inW.z - body.z);
    const distThreat = threat ? Math.hypot(inW.x - threat.x, inW.z - threat.z) : 50;
    const selfDistThreat = threat ? Math.hypot(body.x - threat.x, body.z - threat.z) : 0;
    const bObj = bId ? world.getObject(bId) : null;
    const gInfo = Number.isFinite(nowSec) ? isGuardedByZombie(body, world, ip, nowSec, config) : { guarded: false, minDist: Infinity };
    const guarded = Boolean(gInfo.guarded && (gInfo.minDist <= dCfg.escapeDoorThreatM || gInfo.minDist < distSelf));
    candidates.push({ id: memId, doorId: doorObj.id, ip, guarded, secured: isSecuredSafeRoom(world, bObj), distSelf, away: distThreat >= selfDistThreat - 1.5 });
  };
  for (const e of body.memory.recall('door', body)) considerDoor(e.id, world.getObject(e.id));
  for (const e of body.memory.recall('building', body).slice(0, 8)) { const bObj = world.getObject(e.id); if (bObj && bObj.props?.locked !== true) for (const d of getBuildingDoors(world, bObj)) considerDoor(e.id, d); }
  const valid = candidates.filter((c) => c && c.ip && Number.isFinite(c.distSelf));
  if (!valid.length) return null;
  valid.sort((a, b) => {
    const ga = Boolean(a?.guarded), gb = Boolean(b?.guarded); if (ga !== gb) return ga ? 1 : -1;
    const aa = Boolean(a?.away), ab = Boolean(b?.away); if (aa !== ab) return aa ? -1 : 1;
    const da = (Number.isFinite(a?.distSelf) ? a.distSelf : Infinity) - (a?.secured ? 4 : 0);
    const db = (Number.isFinite(b?.distSelf) ? b.distSelf : Infinity) - (b?.secured ? 4 : 0);
    return (Number.isFinite(da) && Number.isFinite(db)) ? (da - db) : (Number.isFinite(da) ? -1 : (Number.isFinite(db) ? 1 : 0));
  });
  return valid[0];
}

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

// === EXPLORE TILE (A16 / N4 / P42: seeded by botIndex so bots fan out) ===
export function pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, preferBuildings, state = null, config = null) {
  const curTile = body.getTile(world); const { size, tileSizeM } = world.getMapInfo();
  const rTiles = Math.max(4, Math.floor((cfg?.exploreRadiusM ?? 60) / Math.max(1, tileSizeM)));
  const minTiles = Math.max(1, Math.min(rTiles, Math.floor(Number(cfg?.exploreMinTiles ?? 4))));
  const nowSec = state?.gameTimeSec; const botIdx = getBotIndex(body);
  if (body.memory && (preferBuildings || (rng && rng.next() < 0.35))) {
    const doorCands = [];
    for (const d of body.memory.recall('door', body)) {
      if (isEntryAvoided(state, d.id, nowSec, isBlacklisted) || d.state === 'locked' || d.state === 'barricaded') continue;
      const inside = getTargetIp(world, d.id, ['exit']);
      if (!inside || visitedSet.has(`${inside.tx},${inside.tz}`) || isGuardedByZombie(body, world, inside, nowSec, config).guarded) continue;
      const dist = Math.hypot(inside.tx - curTile.tx, inside.tz - curTile.tz);
      if (dist >= minTiles && dist <= rTiles && isReachable(world, curTile, inside)) { doorCands.push(inside); if (doorCands.length >= 4) break; }
    }
    if (doorCands.length) return pickForBot(doorCands, body);
  }
  const baseAng = botIdx * Math.PI * 0.5; const freshPicks = []; let fallback = null;
  for (let i = 0; i < 36; i += 1) {
    const jitter = rng ? (rng.next() - 0.5) * (i < 16 ? Math.PI * 0.75 : Math.PI * 2) : ((i * 0.618) % 1) * Math.PI * 2;
    const rad = minTiles + (rng ? rng.next() : ((i % 7) / 7)) * Math.max(1, rTiles - minTiles);
    const tx = Math.max(1, Math.min(size - 2, Math.round(curTile.tx + Math.cos(baseAng + jitter) * rad)));
    const tz = Math.max(1, Math.min(size - 2, Math.round(curTile.tz + Math.sin(baseAng + jitter) * rad)));
    const dist = Math.hypot(tx - curTile.tx, tz - curTile.tz);
    if (dist < minTiles || dist > rTiles || !world.isWalkable(tx, tz) || isGuardedByZombie(body, world, { tx, tz }, nowSec, config).guarded) continue;
    const fresh = !visitedSet.has(`${tx},${tz}`);
    if (!fresh && i < 24) continue;
    if (isReachable(world, curTile, { tx, tz })) { if (fresh) { freshPicks.push({ tx, tz }); if (freshPicks.length >= 4) break; } else if (!fallback) fallback = { tx, tz }; }
  }
  if (freshPicks.length) return pickForBot(freshPicks, body);
  if (fallback) return fallback;
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (const r of [minTiles, minTiles + 2, minTiles + 4]) {
    for (let k = 0; k < dirs.length; k += 1) {
      const [dx, dz] = dirs[(k + botIdx * 2) % dirs.length];
      const cand = { tx: Math.max(1, Math.min(size - 2, curTile.tx + dx * r)), tz: Math.max(1, Math.min(size - 2, curTile.tz + dz * r)) };
      if (Math.hypot(cand.tx - curTile.tx, cand.tz - curTile.tz) >= minTiles && world.isWalkable(cand.tx, cand.tz) && !isGuardedByZombie(body, world, cand, nowSec, config).guarded && isReachable(world, curTile, cand)) return cand;
    }
  }
  return null;
}

// === BREAK_OUT (P32) ===
export function breakOutGoal(world, curTile, indoors, need, needVal, score, tier = 5) {
  const door = indoors ? getBuildingDoors(world, indoors.obj).find((d) => d.props?.state === 'barricaded' || d.props?.boarded) : null;
  const ip = door ? getTargetIp(world, door.id, ['exit']) : null;
  return (ip && isReachable(world, curTile, ip)) ? { tier, name: 'breakOut', score, need, needVal, targetId: indoors.id, doorId: door.id, ip, plan: 'break_out' } : null;
}


