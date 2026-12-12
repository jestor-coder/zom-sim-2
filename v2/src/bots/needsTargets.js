// === NEEDS_TARGETS ===
// Pure memory-only target resolution and goal scoring for needsBrain.js.
// NEVER calls world.getObjects() or world.objectsWith() — only reads body.memory
// and single-ID lookups for objects the bot already remembers.
// Zero Three.js, zero DOM, zero window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';
import { hasUsableWeapon, hasGunWithAmmo, getBestWeaponId, getWeaponsTable } from './equip.js';
import { findFenceBuildTarget, findSeenWindowToBarricade } from './buildFence.js';
import { findEscapeOtherExit } from './escapeExit.js';
import { resolveValuesConfig, getDayPhase } from './itemValue.js';
import { getFoodRepForObject, findBestUpgradeTarget, findFoodPlaceTarget } from './placeRep.js';
import { findLookAroundCandidate } from './lookAround.js';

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

// === FIND_SAFE_WATER_TARGET ===
export function findWaterTarget(body, world, curTile, isBlacklisted, config = null, state = null) {
  if (!body.memory) return null;
  const vc = resolveValuesConfig(config);
  const tileSizeM = Math.max(1, Number(world.getMapInfo?.()?.tileSizeM ?? 2));
  const unsafeM = vc.waterZombieSafeTiles * tileSizeM;
  const nowSec = state?.gameTimeSec;
  const liveZ = body.memory.recall('zombie', body).filter(
    (z) => z.state !== 'DEAD' && (!Number.isFinite(nowSec) || (nowSec - z.seenAt) <= 600)
  );
  const cands = [];
  for (const entry of body.memory.recall('water_source', body)) {
    if (isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['use', 'access']);
    if (!ip) continue;
    const unsafe = liveZ.some((z) => Math.hypot(z.x - entry.x, z.z - entry.z) <= unsafeM);
    const dist = Math.hypot(entry.x - body.x, entry.z - body.z);
    cands.push({ id: entry.id, ip, unsafe, dist });
  }
  cands.sort((a, b) => (a.unsafe !== b.unsafe ? (a.unsafe ? 1 : -1) : a.dist - b.dist));
  for (const c of cands) {
    if (isReachable(world, curTile, c.ip)) return { id: c.id, ip: c.ip };
  }
  return null;
}

export function findFoodContainerTarget(body, world, curTile, isBlacklisted, config = null, state = null, indoorsBuildingId = null) {
  if (!body.memory) return null;
  const vc = resolveValuesConfig(config);
  const cands = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted(entry.id)) continue;
    if (entry.state === 'empty' || entry.state === 'nofood' || entry.state === 'broken' || entry.state === 'locked') continue; // nofood = searched, only non-food left
    if (entry.searched && Array.isArray(entry.contents) && !entry.contents.some((c) => c.item === 'food' && c.qty > 0)) continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (!ip) continue;
    const dist = Math.hypot(entry.x - body.x, entry.z - body.z);
    const rep = getFoodRepForObject(obj, config);
    const unsearchedBonus = entry.searched ? 0 : 1.0;
    cands.push({ id: entry.id, ip, plan: 'search_eat', rank: (rep * vc.foodRepWeight + unsearchedBonus) / (dist + 6) });
  }
  cands.sort((a, b) => b.rank - a.rank);
  for (const c of cands.slice(0, 12)) {
    if (isReachable(world, curTile, c.ip)) return { id: c.id, ip: c.ip, plan: c.plan };
  }
  return findFoodPlaceTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, indoorsBuildingId });
}

function findWaterContainerTarget(body, world, curTile, isBlacklisted, config = null, state = null, indoorsBuildingId = null) {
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
    const rep = getFoodRepForObject(obj, config);
    cands.push({ id: entry.id, ip, rank: (rep + (entry.searched ? 0 : 1)) / (dist + 6) });
  }
  cands.sort((a, b) => b.rank - a.rank);
  for (const c of cands.slice(0, 10)) {
    if (isReachable(world, curTile, c.ip)) return { id: c.id, ip: c.ip, plan: 'search_drink' };
  }
  return findFoodPlaceTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, indoorsBuildingId });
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
    const prio = isPriorityGearRef(entry.id, obj) ? 0 : 1;
    const dist = Math.hypot(entry.x - body.x, entry.z - body.z);
    containers.push({ id: entry.id, ip, plan: 'gear_search', prio, dist });
  }
  containers.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.dist - b.dist));
  if (containers.length && containers[0].prio === 0) return containers[0];
  if (containers.length) return containers[0];
  for (const bEntry of body.memory.recall('building', body).slice(0, 12)) {
    if (indoorsBuildingId && bEntry.id === indoorsBuildingId) continue;
    if (isBlacklisted(bEntry.id) || bEntry.swept || bEntry.state === 'swept' || state?.sweptBuildings?.[bEntry.id]) continue;
    const bObj = world.getObject(bEntry.id);
    if (!bObj || bObj.props?.locked === true || !isPriorityGearRef(bEntry.id, bObj)) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const key = `${d.insideTile.tx},${d.insideTile.tz}`;
      if (visitedSet && visitedSet.has(key)) continue;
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
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 &&
        curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: entry.id, obj };
  }
  for (const dEntry of body.memory.recall('door', body)) {
    const bId = world.getObject(dEntry.id)?.props?.buildingId;
    const bObj = bId ? world.getObject(bId) : null;
    const fp = bObj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 &&
        curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) return { id: dEntry.id, obj: bObj, doorId: dEntry.id };
  }
  return null;
}

export function getBuildingDoors(world, bldgObj) {
  const out = [];
  for (const dId of (bldgObj?.props?.doorIds || [])) {
    const d = world.getObject(dId);
    if (d && d.kind === 'door') out.push(d);
  }
  return out;
}

export function getNearbyRememberedZombies(body, maxDistM, gameTimeSec) {
  if (!body.memory) return [];
  const maxAgeSec = 600;
  const out = [];
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    if (Number.isFinite(gameTimeSec) && (gameTimeSec - z.seenAt) > maxAgeSec) continue;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (dist <= maxDistM) out.push({ ...z, dist });
  }
  return out;
}

// === HIDE_SAFE_TO_BREAK ===
export function isHideSafeToBreak(body, world, cfg, gameTimeSec, config = null) {
  if (!body?.memory) return true;
  const safeM = Math.max(1, Number(cfg?.hideBreakSafeM ?? config?.brain?.hideBreakSafeM ?? 12));
  const recentSec = Math.max(10, Number(cfg?.hideBreakRecentSec ?? config?.brain?.hideBreakRecentSec ?? 120));
  const sightMaxM = Number(config?.perception?.survivor?.dayM ?? 40);
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    const age = Number.isFinite(gameTimeSec) ? Math.max(0, gameTimeSec - z.seenAt) : 0;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (age <= recentSec && dist <= safeM) return false;
    if (age <= 35 && dist <= sightMaxM && world && typeof world.hasLineOfSight === 'function') {
      if (world.hasLineOfSight({ x: body.x, z: body.z }, { x: z.x, z: z.z })) return false;
    }
  }
  return true;
}

export function findNearestThreatZombie(body, fleeDistM, gameTimeSec) {
  const list = getNearbyRememberedZombies(body, fleeDistM, gameTimeSec);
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
    return {
      id: inside.id, doorId: canClose ? openDoor.id : (doors[0]?.id || null),
      ip: canClose ? openIp : null, insideNow: !canClose,
    };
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
// A flee spot must be >1.5 m from us (else startGoal "arrives" with no moveTo), not nearer the zombie than we are, and the zombie not on the way.
function isFleeSpotOk(body, world, threat, ip) {
  const p = world.tileToWorldCenter(ip.tx, ip.tz);
  const vx = p.x - body.x, vz = p.z - body.z;
  if (Math.hypot(vx, vz) < 1.5) return false;
  if (!threat) return true;
  if (Math.hypot(p.x - threat.x, p.z - threat.z) < Math.hypot(body.x - threat.x, body.z - threat.z)) return false;
  const t0 = ((threat.x - body.x) * vx + (threat.z - body.z) * vz) / (vx * vx + vz * vz);
  if (t0 <= 0) return true; // zombie is behind us: not in the way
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
    if (isBlacklisted(memId) || isBlacklisted(doorObj.id)) return;
    if (doorObj.props?.locked || doorObj.props?.state === 'barricaded' || doorObj.props?.boarded) return;
    const ip = getTargetIp(world, doorObj.id, ['exit']);
    if (!ip || !isFleeSpotOk(body, world, threat, ip) || !isReachable(world, curTile, ip)) return;
    const inW = world.tileToWorldCenter(ip.tx, ip.tz);
    const distSelf = Math.hypot(inW.x - body.x, inW.z - body.z);
    const distThreat = threat ? Math.hypot(inW.x - threat.x, inW.z - threat.z) : 50;
    const selfDistThreat = threat ? Math.hypot(body.x - threat.x, body.z - threat.z) : 0;
    candidates.push({ id: memId, doorId: doorObj.id, ip, distSelf, away: distThreat >= selfDistThreat - 1.5 });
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

export function pickFleeAwayTile(body, world, threat, radiusM = 24) {
  const curTile = body.getTile(world);
  const { size, tileSizeM } = world.getMapInfo();
  const dx = threat ? (body.x - threat.x) : 1;
  const dz = threat ? (body.z - threat.z) : 0;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const rTiles = Math.max(4, Math.floor(radiusM / Math.max(1, tileSizeM)));

  for (const mult of [1, 0.7, 0.45]) {
    for (const ang of [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4]) { // wider angles let a bot near a wall run sideways
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const tx = Math.max(1, Math.min(size - 2, Math.round(curTile.tx + (ux * ca - uz * sa) * rTiles * mult)));
      const tz = Math.max(1, Math.min(size - 2, Math.round(curTile.tz + (ux * sa + uz * ca) * rTiles * mult)));
      if ((tx !== curTile.tx || tz !== curTile.tz) && isFleeSpotOk(body, world, threat, { tx, tz }) && isReachable(world, curTile, { tx, tz })) return { tx, tz };
    }
  }
  return pickFarthestTile(body, world, threat);
}

// === FARTHEST_TILE ===
// No valid flee angle: keep moving to the reachable tile farthest from the zombie (never stand still).
function pickFarthestTile(body, world, threat) {
  const cur = body.getTile(world);
  const R = 10;
  const spots = [];
  for (let dz = -R; dz <= R; dz += 1) {
    for (let dx = -R; dx <= R; dx += 1) {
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
    if (dist < minTiles || dist > rTiles) continue;
    if (!world.isWalkable(tx, tz)) continue;
    const fresh = !visitedSet.has(`${tx},${tz}`);
    if (!fresh && i < 22) continue;
    if (isReachable(world, curTile, { tx, tz })) { if (fresh) return { tx, tz }; fallback = { tx, tz }; }
  }
  if (fallback) return fallback;
  for (const r of [minTiles, minTiles + 2, minTiles + 4]) {
    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]]) {
      const cand = { tx: Math.max(1, Math.min(size - 2, curTile.tx + dx)), tz: Math.max(1, Math.min(size - 2, curTile.tz + dz)) };
      if (Math.hypot(cand.tx - curTile.tx, cand.tz - curTile.tz) < minTiles) continue;
      if (world.isWalkable(cand.tx, cand.tz) && isReachable(world, curTile, cand)) return cand;
    }
  }
  return null;
}

// === BREAK_OUT ===
// Sealed in by our own door barricade with nothing reachable: walk to the inside of that door and break it open.
function breakOutGoal(world, curTile, indoors, need, needVal, score) {
  const door = indoors ? getBuildingDoors(world, indoors.obj).find((d) => d.props?.state === 'barricaded' || d.props?.boarded) : null;
  const ip = door ? getTargetIp(world, door.id, ['exit']) : null;
  return (ip && isReachable(world, curTile, ip)) ? { name: 'breakOut', score, need, needVal, targetId: indoors.id, doorId: door.id, ip, plan: 'break_out' } : null;
}

// === SCORE_AND_PICK_GOAL ===
export function scoreAndPickGoal(body, world, rng, cfg, state, isBlacklisted, config = null, visitedSet = null, isGearSearched = null) {
  const curTile = body.getTile(world);
  const candidates = [];
  const indoors = findIndoorsBuilding(body, world, curTile);
  const vc = resolveValuesConfig(config);
  const bestWpnId = getBestWeaponId(body, config);
  const armed = bestWpnId !== null;
  const gunArmed = hasGunWithAmmo(body, config);
  const wpnSpec = bestWpnId ? getWeaponsTable(config)[bestWpnId] : null;
  const wpnBaseVal = bestWpnId ? Number(vc.base[bestWpnId] ?? 0) : 0;
  const usefulWeapon = armed && wpnBaseVal >= cfg.fightMinWeaponValue;
  const gunRangeM = gunArmed ? Number(wpnSpec?.rangeM ?? cfg.fightDistM) : 0;
  const effFightDistM = gunArmed ? Math.max(cfg.fightDistM, gunRangeM) : cfg.fightDistM;
  const nearbyZombies = getNearbyRememberedZombies(body, Math.max(cfg.fleeDistM, effFightDistM), state.gameTimeSec);
  const threat = nearbyZombies.length ? nearbyZombies[0] : null;
  const biteReachM = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
  const recentlyBitten = Number.isFinite(state.lastBittenGameSec) &&
    (state.gameTimeSec - state.lastBittenGameSec) <= cfg.fightWhenBittenSec;
  const beingBitten = Boolean(threat && (recentlyBitten || threat.dist <= biteReachM));

  // === ARMED_FIGHT_RULE (unarmed NEVER fist-fights; armed fights within range or when bitten) ===
  const meleeCountOk = nearbyZombies.length <= (beingBitten ? cfg.maxZombiesToFight : cfg.meleeFightMaxZombies);
  const gunCountOk = nearbyZombies.length <= cfg.gunFightMaxZombies || beingBitten || (threat && threat.dist <= 3.5);
  const hpOkForFight = body.hp > cfg.fleeHp || (gunArmed && beingBitten);
  const inFightRange = Boolean(
    threat && (threat.dist <= cfg.fightDistM || (gunArmed && threat.dist <= gunRangeM && (threat.dist <= cfg.fleeDistM || world.hasLineOfSight({ x: body.x, z: body.z }, { x: threat.x, z: threat.z }))))
  );
  const canFight = Boolean(usefulWeapon && inFightRange && hpOkForFight && (gunArmed ? gunCountOk : meleeCountOk));

  if (canFight) {
    const biteBoost = beingBitten ? (cfg.criticalBonus + 40) : (threat.dist <= 6 ? cfg.criticalBonus : 0);
    const score = (100 - body.fear * 0.3) + (gunArmed ? cfg.fightBonusArmed : 0) + biteBoost;
    candidates.push({
      name: 'fight', score, need: beingBitten ? 'bitten' : 'zombie', needVal: Math.round(threat.dist),
      targetId: threat.id, ip: null, plan: 'fight',
    });
  } else if (indoors && (body.fear > cfg.lowAt || (threat && !armed)) && (!threat || threat.dist > 3.5)) { // unarmed + zombie near while indoors: hide, never fist-fight
    const doors = getBuildingDoors(world, indoors.obj);
    const openDoor = doors.find((d) => {
      if (isClosedDoor(d) || d.props?.locked || d.props?.state !== 'intact') return false;
      const ip = getTargetIp(world, d.id, ['exit']);
      return Boolean(ip && isReachable(world, curTile, ip));
    });
    const closedDoor = doors.find((d) => {
      if (!isClosedDoor(d) || d.props?.locked || d.props?.state !== 'intact') return false;
      const ip = getTargetIp(world, d.id, ['exit']);
      return Boolean(ip && isReachable(world, curTile, ip));
    });
    const wantBarricade = Boolean(closedDoor && threat && body.countItem('wood') >= cfg.barricadeWood);
    const seenWin = (!openDoor && !wantBarricade && threat && body.countItem('wood') >= cfg.barricadeWood)
      ? findSeenWindowToBarricade(body, world, curTile, indoors.obj?.id, isBlacklisted)
      : null;
    const actDoor = openDoor || (wantBarricade ? closedDoor : null);
    const hideBreakAt = Number(cfg.hideBreakNeedAt ?? cfg.criticalAt ?? 10);
    const critNeed = body.thirst <= hideBreakAt || body.hunger <= hideBreakAt;
    const safeBreak = isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config);
    const baseHideScore = body.fear + cfg.criticalBonus + 5;
    const hideScore = (critNeed && safeBreak) ? Math.min(baseHideScore, 70) : (!safeBreak ? Math.max(baseHideScore, 135) : baseHideScore);
    candidates.push({
      name: 'hide', score: hideScore, need: 'fear', needVal: Math.round(body.fear),
      targetId: seenWin ? seenWin.id : indoors.id, doorId: actDoor?.id || doors[0]?.id || null,
      windowId: seenWin ? seenWin.id : null,
      ip: seenWin ? seenWin.ip : (actDoor ? getTargetIp(world, actDoor.id, ['exit']) : null),
      plan: openDoor ? 'hide_close' : (wantBarricade ? 'hide_barricade' : (seenWin ? 'hide_barricade_window' : 'hide_here')),
      yieldingToNeed: Boolean(critNeed && safeBreak),
    });
  } else if (threat && threat.dist <= cfg.fleeDistM) {
    // === ESCAPE_OTHER_EXIT ===
    const keepEsc = (state.goal?.name === 'flee' && state.step === 'moving' && state.goal.ip &&
      (state.goal.plan === 'flee_escape_door' || state.goal.plan === 'flee_escape_window') &&
      isReachable(world, curTile, state.goal.ip)) ? state.goal : null;
    const escExit = keepEsc || (indoors ? findEscapeOtherExit(body, world, curTile, indoors, threat, cfg, isBlacklisted, { getBuildingDoors, isReachable }) : null);
    // keep running to the current flee spot while it stays valid (stops flip-flopping between two spots)
    const keep = escExit ? null : ((state.goal?.name === 'flee' && state.step === 'moving' && state.goal.ip &&
      isFleeSpotOk(body, world, threat, state.goal.ip) && isReachable(world, curTile, state.goal.ip)) ? state.goal : null);
    const shelter = (escExit || keep) ? null : findFleeShelterTarget(body, world, curTile, threat, isBlacklisted);
    const awayTile = (escExit || keep || shelter) ? null : pickFleeAwayTile(body, world, threat);
    if (escExit) {
      candidates.push({ ...escExit, name: 'flee', score: Math.max(body.fear, 15) + cfg.criticalBonus, need: 'fear', needVal: Math.round(body.fear) });
    } else if (keep) {
      candidates.push({ ...keep, score: Math.max(body.fear, 15) + cfg.criticalBonus, needVal: Math.round(body.fear) });
    } else if (shelter || awayTile) {
      const score = Math.max(body.fear, 15) + cfg.criticalBonus;
      candidates.push(shelter
        ? { name: 'flee', score, need: 'fear', needVal: Math.round(body.fear), targetId: shelter.id, doorId: shelter.doorId, ip: shelter.ip, plan: 'flee_shelter' }
        : { name: 'flee', score, need: 'fear', needVal: Math.round(body.fear), targetId: null, doorId: null, ip: awayTile, plan: 'flee_away' });
    } else if (threat.dist <= cfg.fightDistM && body.hp > cfg.fleeHp) {
      candidates.push({
        name: 'fight', score: 100 - body.fear * 0.5, need: 'cornered', needVal: Math.round(threat.dist),
        targetId: threat.id, ip: null, plan: 'fight',
      });
    }
  }

  const phase = getDayPhase(world.getTime?.()?.day ?? 1, config);
  const isNight = Boolean(world.getTime?.()?.isNight);
  const pCfg = phase.cfg;
  const homeMem = body.memory ? (body.memory.recall('building', body).find((e) => world.getObject(e.id)?.tags?.includes(TAGS.HOME_BASE)) || null) : null;
  const tileSizeM = Math.max(1, Number(world.getMapInfo?.()?.tileSizeM ?? 2));
  const tripMultFor = (ip) => {
    if (!homeMem || !ip || phase.name !== 'settle') return 1.0;
    return Math.hypot(ip.tx - homeMem.x / tileSizeM, ip.tz - homeMem.z / tileSizeM) <= vc.nearbyTilesFromBase
      ? Number(pCfg.nearbyLootMult ?? 1.3) : Number(pCfg.longTripMult ?? 0.5);
  };

  const indoorsBldgId = indoors?.obj?.id || null;
  const hideBreakAt = Number(cfg.hideBreakNeedAt ?? cfg.criticalAt ?? 10);

  if (body.thirst < cfg.lowAt) {
    const score = (100 - body.thirst) + (body.thirst <= cfg.criticalAt ? cfg.criticalBonus : 0);
    const val = Math.round(body.thirst);
    if (body.hasItem('water_bottle', 1)) {
      const carryScore = body.thirst <= hideBreakAt ? Math.max(score, 150) : score;
      candidates.push({ name: 'drinkWater', score: carryScore, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'drink' });
    } else {
      const hasBottle = body.hasItem('empty_bottle', 1);
      const ws = (hasBottle || vc.drinkDirectFromSource) ? findWaterTarget(body, world, curTile, isBlacklisted, config, state) : null;
      const wCont = ws ? null : findWaterContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId);
      candidates.push(ws
        ? { name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: ws.id, ip: ws.ip, plan: hasBottle ? 'fill_drink' : 'drink_source' }
        : (wCont
          ? { name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: wCont.id, ip: wCont.ip, plan: wCont.plan }
          : (breakOutGoal(world, curTile, indoors, 'thirst', val, score) || { name: 'explore', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true })));
    }
  }

  if (body.hunger < cfg.lowAt) {
    const score = (100 - body.hunger) + (body.hunger <= cfg.criticalAt ? cfg.criticalBonus : 0);
    const val = Math.round(body.hunger);
    if (body.hasItem('food', 1)) {
      const carryScore = body.hunger <= hideBreakAt ? Math.max(score, 150) : score;
      candidates.push({ name: 'eatFood', score: carryScore, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'eat' });
    } else {
      const cont = findFoodContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId);
      candidates.push(cont
        ? { name: 'eatFood', score, need: 'hunger', needVal: val, targetId: cont.id, ip: cont.ip, plan: cont.plan }
        : (breakOutGoal(world, curTile, indoors, 'hunger', val, score) || { name: 'explore', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true }));
    }
  }

  // === REST_SAFE_AND_PROACTIVE (never rest while a zombie threatens or attacks) ===
  const threatWithinFlee = Boolean(threat && threat.dist <= cfg.fleeDistM);
  const restSafe = !threatWithinFlee && !beingBitten;
  const activeRest = restSafe && state.goal?.name === 'rest' && state.step === 'resting' && body.energy < cfg.restUntil;
  const proactiveThresh = isNight ? cfg.restProactiveAtNight : cfg.restProactiveAt;
  const noCritFoodWater = body.hunger > cfg.criticalAt && body.thirst > cfg.criticalAt;
  const wantProactiveRest = restSafe && noCritFoodWater && body.energy < proactiveThresh;
  if (restSafe && (body.energy < cfg.lowAt || activeRest || wantProactiveRest)) {
    const val = Math.round(body.energy);
    const shelter = findRestTarget(body, world, curTile, isBlacklisted);
    if (shelter) {
      let score = body.energy < cfg.lowAt
        ? (100 - body.energy) + (body.energy <= cfg.criticalAt ? cfg.criticalBonus : 0)
        : (isNight ? 62 : 52);
      if (activeRest) score = Math.max(score, 64);
      candidates.push({
        name: 'rest', score, need: 'energy', needVal: val,
        targetId: shelter.id, doorId: shelter.doorId, ip: shelter.ip,
        plan: shelter.insideNow ? 'rest_here' : 'enter_rest',
      });
    } else if (body.energy < cfg.lowAt) {
      const score = (100 - body.energy) + (body.energy <= cfg.criticalAt ? cfg.criticalBonus : 0);
      candidates.push({ name: 'explore', score, need: 'energy', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true });
    }
  }

  // === LOOK_AROUND (runs indoors when safe, including during a safe hide with no threat) ===
  const hideCand = candidates.find((c) => c.name === 'hide') || null;
  if (indoors && !threat) {
    const sweepCand = findLookAroundCandidate(body, world, curTile, indoors, cfg, state, isBlacklisted, config, { getTargetIp, isReachable });
    if (sweepCand) {
      if (hideCand && !hideCand.yieldingToNeed && body.hunger > hideBreakAt && body.thirst > hideBreakAt) {
        sweepCand.score = Math.max(sweepCand.score, hideCand.score + cfg.commitBonus + 5);
      }
      candidates.push(sweepCand);
    }
  }

  const urgentNeed = body.hunger < cfg.lowAt || body.thirst < cfg.lowAt || body.energy < cfg.lowAt;
  const lastCalmRef = Math.max(
    Number.isFinite(state.lastFleeGameSec) ? state.lastFleeGameSec : -Infinity,
    Number.isFinite(state.lastThreatSeenSec) ? state.lastThreatSeenSec : -Infinity
  );
  const inFleeCalm = Number.isFinite(state.lastFleeGameSec) && (state.gameTimeSec - lastCalmRef) < cfg.fleeCalmSec;
  const blockNewLootAtNight = Boolean(isNight && vc.nightNoNewLoot);

  if (!armed && !inFleeCalm) {
    const gear = findGearContainerTarget(body, world, curTile, isBlacklisted, visitedSet, isGearSearched, state, indoorsBldgId);
    if (gear && !(blockNewLootAtNight && gear.plan === 'gear_enter')) {
      const baseG = cfg.gearUpWish + (gear.prio === 0 ? (cfg.gearUpPriorityBonus ?? 10) : 0);
      candidates.push({ name: 'gearUp', score: baseG * Math.max(1.0, tripMultFor(gear.ip)), need: 'weapon', needVal: 0, targetId: gear.id, ip: gear.ip, plan: gear.plan });
    } else if (!threat && body.fear <= cfg.lowAt && !blockNewLootAtNight) {
      candidates.push(
        breakOutGoal(world, curTile, indoors, 'weapon', 0, cfg.gearUpExploreWish ?? 29) ||
        { name: 'explore', score: cfg.gearUpExploreWish ?? 29, need: 'weapon', needVal: 0, targetId: null, ip: null, plan: 'explore', preferBuildings: true }
      );
    }
  } else if (armed && !threat && !urgentNeed && !inFleeCalm && !blockNewLootAtNight && body.fear <= cfg.lowAt) {
    // === UPGRADE_GEAR ===
    const upg = findBestUpgradeTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, getTargetIp, indoorsBuildingId: indoorsBldgId });
    if (upg) {
      candidates.push({
        name: 'upgradeGear', score: Math.min(48, upg.score * tripMultFor(upg.ip)), need: 'upgrade', needVal: Math.round(upg.rawGap),
        targetId: upg.id, ip: upg.ip, plan: upg.plan,
      });
    }
  }

  if (!threat && !urgentNeed && !inFleeCalm && !blockNewLootAtNight && phase.name === 'expand' && (body.countItem('food') < 2 || body.countItem('water_bottle') < 1)) {
    const stock = findFoodContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId);
    if (stock) {
      candidates.push({ name: 'eatFood', score: Math.min(46, cfg.woodWish * Number(pCfg.foodWaterMult ?? 1.5)), need: 'stock', needVal: body.countItem('food'), targetId: stock.id, ip: stock.ip, plan: stock.plan });
    }
  }

  // === BUILD_FENCE_GOAL ===
  const woodQty = body.countItem('wood');
  const buildPhaseMult = armed ? Number(pCfg.barricadeWoodFenceMult ?? 1.0) : 1.0;
  if (!threat && !urgentNeed && !inFleeCalm && woodQty >= cfg.fenceWood) {
    const fTarget = findFenceBuildTarget(body, world, curTile, isBlacklisted);
    if (fTarget) {
      candidates.push({
        name: 'buildFence', score: cfg.buildFenceWish * buildPhaseMult, need: 'wood', needVal: woodQty,
        targetId: fTarget.baseId, fenceTile: fTarget.tile, fenceKey: fTarget.key,
        ip: fTarget.ip, plan: 'build_fence',
      });
    }
  }

  if (!inFleeCalm && !threat && woodQty < cfg.woodTarget) {
    const tree = findTreeTarget(body, world, curTile, isBlacklisted);
    if (tree) candidates.push({ name: 'gatherWood', score: cfg.woodWish * buildPhaseMult, need: 'wood', needVal: woodQty, targetId: tree.id, ip: tree.ip, plan: 'chop' });
  }

  const sealedExplore = (!threat && body.fear <= cfg.lowAt) ? breakOutGoal(world, curTile, indoors, 'explore', state.visited.length, cfg.exploreBase) : null;
  candidates.push(sealedExplore || { name: 'explore', score: cfg.exploreBase, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false });

  // === COMMIT: keep the running goal unless something clearly beats it (stops goal flip-flop) ===
  if (state.goal && state.step !== 'idle') {
    for (const c of candidates) if (c.name === state.goal.name && !c.yieldingToNeed) c.score += cfg.commitBonus;
  }
  let bestScore = -Infinity;
  for (const c of candidates) if (c.score > bestScore) bestScore = c.score;
  const tied = candidates.filter((c) => Math.abs(c.score - bestScore) < 1e-6);
  return tied.length > 1 && rng ? rng.pick(tied) : tied[0];
}
