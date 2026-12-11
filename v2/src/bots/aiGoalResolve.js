// === AI_GOAL_RESOLVE ===
// Resolves an AI-chosen { goal, targetId } into the exact candidate plan shape used by
// needsBrain.js, reusing needsTargets.js & buildFence.js helpers (memory-only, no map scans).
// Returns null if unreachable, invalid, or target gone so needsBrain falls back cleanly.
// Zero Three.js, zero DOM, zero window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';
import {
  getTargetIp, isReachable, findIndoorsBuilding, getBuildingDoors,
  findNearestThreatZombie, pickFleeAwayTile,
} from './needsTargets.js';
import { findFenceBuildTarget } from './buildFence.js';

function resolveShelterDoor(world, curTile, targetId, isBlacklisted) {
  if (!targetId || isBlacklisted(targetId)) return null;
  const obj = world.getObject(targetId);
  if (!obj) return null;
  if (obj.kind === 'door') {
    if (obj.props?.locked || obj.props?.state === 'barricaded' || obj.props?.boarded) return null;
    const ip = getTargetIp(world, obj.id, ['exit']);
    return ip && isReachable(world, curTile, ip) ? { id: targetId, doorId: obj.id, ip } : null;
  }
  if (obj.kind === 'building') {
    for (const d of getBuildingDoors(world, obj)) {
      if (isBlacklisted(d.id) || d.props?.locked || d.props?.state === 'barricaded' || d.props?.boarded) continue;
      const ip = getTargetIp(world, d.id, ['exit']);
      if (ip && isReachable(world, curTile, ip)) return { id: targetId, doorId: d.id, ip };
    }
  }
  return null;
}

// === RESOLVE_AI_GOAL_CANDIDATE ===
export function resolveAiGoalCandidate(spec, body, world, cfg, state, isBlacklisted) {
  if (!spec || !spec.goal || !body || !world) return null;
  const goal = String(spec.goal);
  const targetId = spec.targetId ? String(spec.targetId) : null;
  const curTile = body.getTile(world);

  if (targetId && (!body.memory || !body.memory.knows(targetId) || isBlacklisted(targetId))) return null;

  if (goal === 'explore') {
    return { name: 'explore', score: 90, need: 'ai', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false, source: 'ai' };
  }
  if (goal === 'drinkWater') {
    if (!targetId) {
      if (!body.hasItem('water_bottle', 1)) return null;
      return { name: 'drinkWater', score: 90, need: 'ai', needVal: Math.round(body.thirst), targetId: null, ip: null, plan: 'drink', source: 'ai' };
    }
    if (!body.hasItem('empty_bottle', 1)) return null;
    const obj = world.getObject(targetId);
    if (!obj || !obj.tags.includes(TAGS.WATER_SOURCE)) return null;
    const ip = getTargetIp(world, targetId, ['use', 'access']);
    if (!ip || !isReachable(world, curTile, ip)) return null;
    return { name: 'drinkWater', score: 90, need: 'ai', needVal: Math.round(body.thirst), targetId, ip, plan: 'fill_drink', source: 'ai' };
  }
  if (goal === 'eatFood') {
    if (!targetId) {
      if (!body.hasItem('food', 1)) return null;
      return { name: 'eatFood', score: 90, need: 'ai', needVal: Math.round(body.hunger), targetId: null, ip: null, plan: 'eat', source: 'ai' };
    }
    const obj = world.getObject(targetId);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) return null;
    const ip = getTargetIp(world, targetId, ['search']);
    if (!ip || !isReachable(world, curTile, ip)) return null;
    return { name: 'eatFood', score: 90, need: 'ai', needVal: Math.round(body.hunger), targetId, ip, plan: 'search_eat', source: 'ai' };
  }
  if (goal === 'gatherWood') {
    if (!targetId) return null;
    const obj = world.getObject(targetId);
    if (!obj || obj.kind !== 'tree' || obj.props?.alive === false) return null;
    const ip = getTargetIp(world, targetId, ['chop']);
    if (!ip || !isReachable(world, curTile, ip)) return null;
    return { name: 'gatherWood', score: 90, need: 'ai', needVal: body.countItem('wood'), targetId, ip, plan: 'chop', source: 'ai' };
  }
  if (goal === 'gearUp') {
    if (!targetId) return null;
    const obj = world.getObject(targetId);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) return null;
    const ip = getTargetIp(world, targetId, ['search']);
    if (!ip || !isReachable(world, curTile, ip)) return null;
    return { name: 'gearUp', score: 90, need: 'ai', needVal: 0, targetId, ip, plan: 'gear_search', source: 'ai' };
  }
  if (goal === 'rest') {
    const inside = findIndoorsBuilding(body, world, curTile);
    if (inside && (!targetId || targetId === inside.id || targetId === inside.obj?.id)) {
      const doors = getBuildingDoors(world, inside.obj);
      const openDoor = doors.find((d) => !isClosedDoor(d) && d.props?.state === 'intact');
      return {
        name: 'rest', score: 90, need: 'ai', needVal: Math.round(body.energy),
        targetId: inside.id, doorId: openDoor?.id || doors[0]?.id || null,
        ip: openDoor ? getTargetIp(world, openDoor.id, ['exit']) : null,
        plan: openDoor ? 'enter_rest' : 'rest_here', source: 'ai',
      };
    }
    const sh = resolveShelterDoor(world, curTile, targetId, isBlacklisted);
    if (!sh) return null;
    return { name: 'rest', score: 90, need: 'ai', needVal: Math.round(body.energy), targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: 'enter_rest', source: 'ai' };
  }
  if (goal === 'flee') {
    const threat = findNearestThreatZombie(body, cfg.fleeDistM, state.gameTimeSec);
    if (targetId) {
      const sh = resolveShelterDoor(world, curTile, targetId, isBlacklisted);
      if (!sh) return null;
      return { name: 'flee', score: 90, need: 'ai', needVal: Math.round(body.fear), targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: 'flee_shelter', source: 'ai' };
    }
    const away = pickFleeAwayTile(body, world, threat);
    return away ? { name: 'flee', score: 90, need: 'ai', needVal: Math.round(body.fear), targetId: null, doorId: null, ip: away, plan: 'flee_away', source: 'ai' } : null;
  }
  if (goal === 'hide') {
    const inside = findIndoorsBuilding(body, world, curTile);
    if (!inside) return null;
    const doors = getBuildingDoors(world, inside.obj);
    const openDoor = doors.find((d) => !isClosedDoor(d) && d.props?.state === 'intact');
    return {
      name: 'hide', score: 90, need: 'ai', needVal: Math.round(body.fear),
      targetId: targetId || inside.id, doorId: openDoor?.id || doors[0]?.id || null,
      ip: openDoor ? getTargetIp(world, openDoor.id, ['exit']) : null,
      plan: openDoor ? 'hide_close' : 'hide_here', source: 'ai',
    };
  }
  if (goal === 'fight') {
    if (!targetId) return null;
    const zEntry = body.memory.get(targetId);
    if (!zEntry || zEntry.kind !== 'zombie' || zEntry.state === 'DEAD') return null;
    return { name: 'fight', score: 90, need: 'ai', needVal: 0, targetId, ip: null, plan: 'fight', source: 'ai' };
  }
  if (goal === 'buildFence') {
    if (body.countItem('wood') < cfg.fenceWood) return null;
    const fTarget = findFenceBuildTarget(body, world, curTile, isBlacklisted);
    if (!fTarget || (targetId && fTarget.baseId !== targetId)) return null;
    return {
      name: 'buildFence', score: 90, need: 'ai', needVal: body.countItem('wood'),
      targetId: fTarget.baseId, fenceTile: fTarget.tile, fenceKey: fTarget.key,
      ip: fTarget.ip, plan: 'build_fence', source: 'ai',
    };
  }
  return null;
}
