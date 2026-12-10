// === NEEDS_TARGETS ===
// Pure memory-only target resolution and goal scoring for needsBrain.js.
// NEVER calls world.getObjects() or world.objectsWith() — only reads body.memory
// and single-ID lookups for objects the bot already remembers.
// Zero Three.js, zero DOM, zero window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';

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

export function findWaterTarget(body, world, curTile, isBlacklisted) {
  const list = body.memory ? body.memory.recall('water_source', body) : [];
  for (const entry of list) {
    if (isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['use', 'access']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}

export function findFoodContainerTarget(body, world, curTile, isBlacklisted) {
  const list = body.memory ? body.memory.recall(null, body) : [];
  for (const entry of list) {
    if (isBlacklisted(entry.id)) continue;
    if (entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}

export function findTreeTarget(body, world, curTile, isBlacklisted) {
  const list = body.memory ? body.memory.recall('tree', body) : [];
  for (const entry of list) {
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
        curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) {
      return { id: entry.id, obj };
    }
  }
  for (const dEntry of body.memory.recall('door', body)) {
    const dObj = world.getObject(dEntry.id);
    const bId = dObj?.props?.buildingId;
    if (!bId) continue;
    const bObj = world.getObject(bId);
    const fp = bObj?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 &&
        curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) {
      return { id: dEntry.id, obj: bObj, doorId: dEntry.id };
    }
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

export function findNearestThreatZombie(body, fleeDistM, gameTimeSec) {
  if (!body.memory) return null;
  const maxAgeSec = 600;
  for (const z of body.memory.recall('zombie', body)) {
    if (Number.isFinite(gameTimeSec) && (gameTimeSec - z.seenAt) > maxAgeSec) continue;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (dist <= fleeDistM) return { ...z, dist };
  }
  return null;
}

export function findRestTarget(body, world, curTile, isBlacklisted) {
  if (!body.memory) return null;
  const inside = findIndoorsBuilding(body, world, curTile);
  if (inside) {
    const doors = getBuildingDoors(world, inside.obj);
    const openDoor = doors.find((d) => !isClosedDoor(d) && d.props?.state === 'intact');
    return {
      id: inside.id,
      doorId: openDoor ? openDoor.id : (doors[0]?.id || null),
      ip: openDoor ? getTargetIp(world, openDoor.id, ['exit']) : null,
      insideNow: !openDoor,
    };
  }
  for (const entry of body.memory.recall('door', body)) {
    if (isBlacklisted(entry.id) || entry.state === 'locked' || entry.state === 'barricaded') continue;
    const ip = getTargetIp(world, entry.id, ['exit']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, doorId: entry.id, ip, insideNow: false };
  }
  for (const entry of body.memory.recall('building', body)) {
    if (isBlacklisted(entry.id)) continue;
    const doors = world.getObject(entry.id)?.props?.doors || [];
    for (const d of doors) {
      if (d.locked || !d.insideTile) continue;
      const doorObj = world.getObject(d.id);
      if (doorObj && (doorObj.props?.state === 'barricaded' || doorObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (isReachable(world, curTile, ip)) return { id: entry.id, doorId: d.id, ip, insideNow: false };
    }
  }
  return null;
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
    if (!ip || !isReachable(world, curTile, ip)) return;
    const inW = world.tileToWorldCenter(ip.tx, ip.tz);
    const distSelf = Math.hypot(inW.x - body.x, inW.z - body.z);
    const distThreat = threat ? Math.hypot(inW.x - threat.x, inW.z - threat.z) : 50;
    const selfDistThreat = threat ? Math.hypot(body.x - threat.x, body.z - threat.z) : 0;
    const away = distThreat >= selfDistThreat - 1.5;
    candidates.push({ id: memId, doorId: doorObj.id, ip, distSelf, distThreat, away });
  };

  for (const entry of body.memory.recall('door', body)) considerDoor(entry.id, world.getObject(entry.id));
  for (const entry of body.memory.recall('building', body)) {
    const bObj = world.getObject(entry.id);
    for (const d of getBuildingDoors(world, bObj)) considerDoor(entry.id, d);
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
    for (const ang of [0, 0.45, -0.45, 0.9, -0.9]) {
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const tx = Math.max(1, Math.min(size - 2, Math.round(curTile.tx + (ux * ca - uz * sa) * rTiles * mult)));
      const tz = Math.max(1, Math.min(size - 2, Math.round(curTile.tz + (ux * sa + uz * ca) * rTiles * mult)));
      if ((tx !== curTile.tx || tz !== curTile.tz) && isReachable(world, curTile, { tx, tz })) return { tx, tz };
    }
  }
  return null;
}

export function pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, preferBuildings) {
  const curTile = body.getTile(world);
  const { size, tileSizeM } = world.getMapInfo();
  const rTiles = Math.max(3, Math.floor(cfg.exploreRadiusM / Math.max(1, tileSizeM)));

  if (body.memory && (preferBuildings || (rng && rng.next() < 0.35))) {
    for (const d of body.memory.recall('door', body)) {
      if (isBlacklisted(d.id) || d.state === 'locked' || d.state === 'barricaded') continue;
      const inside = getTargetIp(world, d.id, ['exit']);
      if (!inside || visitedSet.has(`${inside.tx},${inside.tz}`)) continue;
      if (Math.hypot(inside.tx - curTile.tx, inside.tz - curTile.tz) <= rTiles && isReachable(world, curTile, inside)) return inside;
    }
  }

  const randInt = (lo, hi) => (rng ? rng.int(lo, hi) : lo + Math.floor((hi - lo) * 0.5));
  let fallback = null;
  for (let i = 0; i < 28; i += 1) {
    const tx = Math.max(1, Math.min(size - 2, curTile.tx + randInt(-rTiles, rTiles)));
    const tz = Math.max(1, Math.min(size - 2, curTile.tz + randInt(-rTiles, rTiles)));
    if ((tx === curTile.tx && tz === curTile.tz) || Math.hypot(tx - curTile.tx, tz - curTile.tz) > rTiles) continue;
    if (!world.isWalkable(tx, tz)) continue;
    const fresh = !visitedSet.has(`${tx},${tz}`);
    if (!fresh && i < 20) continue;
    if (isReachable(world, curTile, { tx, tz })) {
      if (fresh) return { tx, tz };
      fallback = { tx, tz };
    }
  }
  if (fallback) return fallback;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
    const cand = { tx: curTile.tx + dx, tz: curTile.tz + dz };
    if (world.isWalkable(cand.tx, cand.tz) && isReachable(world, curTile, cand)) return cand;
  }
  return null;
}

// === SCORE_AND_PICK_GOAL ===
export function scoreAndPickGoal(body, world, rng, cfg, state, isBlacklisted) {
  const curTile = body.getTile(world);
  const candidates = [];
  const indoors = findIndoorsBuilding(body, world, curTile);
  const threat = findNearestThreatZombie(body, cfg.fleeDistM, state.gameTimeSec);

  if (indoors && body.fear > cfg.lowAt && (!threat || threat.dist > 3.5)) {
    const doors = getBuildingDoors(world, indoors.obj);
    const openDoor = doors.find((d) => !isClosedDoor(d) && d.props?.state === 'intact');
    const closedDoor = doors.find((d) => isClosedDoor(d) && d.props?.state === 'intact');
    const wantBarricade = Boolean(closedDoor && threat && body.countItem('wood') >= cfg.barricadeWood);
    const actDoor = openDoor || (wantBarricade ? closedDoor : null);
    candidates.push({
      name: 'hide', score: body.fear + cfg.criticalBonus + 5, need: 'fear', needVal: Math.round(body.fear),
      targetId: indoors.id, doorId: actDoor?.id || doors[0]?.id || null,
      ip: actDoor ? getTargetIp(world, actDoor.id, ['exit']) : null,
      plan: openDoor ? 'hide_close' : (wantBarricade ? 'hide_barricade' : 'hide_here'),
    });
  } else if (threat) {
    const shelter = findFleeShelterTarget(body, world, curTile, threat, isBlacklisted);
    const score = Math.max(body.fear, 15) + cfg.criticalBonus;
    candidates.push(shelter
      ? { name: 'flee', score, need: 'fear', needVal: Math.round(body.fear), targetId: shelter.id, doorId: shelter.doorId, ip: shelter.ip, plan: 'flee_shelter' }
      : { name: 'flee', score, need: 'fear', needVal: Math.round(body.fear), targetId: null, doorId: null, ip: pickFleeAwayTile(body, world, threat), plan: 'flee_away' });
  }

  if (body.thirst < cfg.lowAt) {
    const score = (100 - body.thirst) + (body.thirst <= cfg.criticalAt ? cfg.criticalBonus : 0);
    const val = Math.round(body.thirst);
    if (body.hasItem('water_bottle', 1)) {
      candidates.push({ name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'drink' });
    } else {
      const ws = body.hasItem('empty_bottle', 1) ? findWaterTarget(body, world, curTile, isBlacklisted) : null;
      candidates.push(ws
        ? { name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: ws.id, ip: ws.ip, plan: 'fill_drink' }
        : { name: 'explore', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true });
    }
  }

  if (body.hunger < cfg.lowAt) {
    const score = (100 - body.hunger) + (body.hunger <= cfg.criticalAt ? cfg.criticalBonus : 0);
    const val = Math.round(body.hunger);
    if (body.hasItem('food', 1)) {
      candidates.push({ name: 'eatFood', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'eat' });
    } else {
      const cont = findFoodContainerTarget(body, world, curTile, isBlacklisted);
      candidates.push(cont
        ? { name: 'eatFood', score, need: 'hunger', needVal: val, targetId: cont.id, ip: cont.ip, plan: 'search_eat' }
        : { name: 'explore', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true });
    }
  }

  const activeRest = state.goal?.name === 'rest' && state.step === 'resting' && body.energy < cfg.restUntil;
  if (body.energy < cfg.lowAt || activeRest) {
    let score = (100 - body.energy) + (body.energy <= cfg.criticalAt ? cfg.criticalBonus : 0);
    if (activeRest) score = Math.max(score, Math.max(cfg.woodWish, cfg.exploreBase) + 5);
    const val = Math.round(body.energy);
    const shelter = findRestTarget(body, world, curTile, isBlacklisted);
    candidates.push(shelter
      ? { name: 'rest', score, need: 'energy', needVal: val, targetId: shelter.id, doorId: shelter.doorId, ip: shelter.ip, plan: shelter.insideNow ? 'rest_here' : 'enter_rest' }
      : { name: 'explore', score, need: 'energy', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: false });
  }

  const woodQty = body.countItem('wood');
  if (woodQty < cfg.woodTarget) {
    const tree = findTreeTarget(body, world, curTile, isBlacklisted);
    if (tree) candidates.push({ name: 'gatherWood', score: cfg.woodWish, need: 'wood', needVal: woodQty, targetId: tree.id, ip: tree.ip, plan: 'chop' });
  }

  candidates.push({ name: 'explore', score: cfg.exploreBase, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false });

  // === COMMIT: keep the running goal unless something clearly beats it (stops goal flip-flop) ===
  if (state.goal && state.step !== 'idle') {
    for (const c of candidates) if (c.name === state.goal.name) c.score += cfg.commitBonus;
  }
  let bestScore = -Infinity;
  for (const c of candidates) if (c.score > bestScore) bestScore = c.score;
  const tied = candidates.filter((c) => Math.abs(c.score - bestScore) < 1e-6);
  return tied.length > 1 && rng ? rng.pick(tied) : tied[0];
}
