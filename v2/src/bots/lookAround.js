// === LOOK_AROUND ===
// Pure indoor room sweep: first time a bot is inside an unswept building with no zombie
// within settings.values.lookAroundSafeM (8 m), it searches up to lookAroundMaxContainers
// (4) visible containers, remembers contents, picks up value-improving items, and marks
// the building swept. Any threat cancels immediately. Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { searchContainer, pickUp, drop } from './botActions.js';
import { equipBest } from './equip.js';
import { resolveValuesConfig, valueNow, pickLowestValueDrop } from './itemValue.js';

export function isBuildingSwept(body, state, buildingId) {
  if (!buildingId) return true;
  if (state?.sweptBuildings && state.sweptBuildings[buildingId]) return true;
  const mem = body?.memory ? body.memory.get(buildingId) : null;
  return Boolean(mem && (mem.swept === true || mem.state === 'swept'));
}

export function markBuildingSwept(body, state, buildingId, gameTimeSec) {
  if (!buildingId) return;
  if (state) {
    if (!state.sweptBuildings) state.sweptBuildings = {};
    state.sweptBuildings[buildingId] = true;
    if (state.sweep && state.sweep.buildingId === buildingId) state.sweep = null;
  }
  if (body?.memory) {
    body.memory.update(buildingId, { state: 'swept', swept: true }, gameTimeSec);
  }
}

export function hasZombieWithinSafeM(body, safeM, gameTimeSec) {
  if (!body?.memory) return false;
  const maxAgeSec = 600;
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    if (Number.isFinite(gameTimeSec) && (gameTimeSec - z.seenAt) > maxAgeSec) continue;
    if (Math.hypot(z.x - body.x, z.z - body.z) <= safeM) return true;
  }
  return false;
}

function findNextBuildingContainer(body, world, curTile, buildingId, isBlacklisted, state, { getTargetIp, isReachable }) {
  if (!body?.memory || !buildingId) return null;
  const searchedNow = state?.sweep?.searchedIds || [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted && isBlacklisted(entry.id)) continue;
    if (entry.searched || searchedNow.includes(entry.id)) continue;
    if (entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    const obj = world.getObject(entry.id);
    if (!obj || obj.props?.buildingId !== buildingId) continue;
    if (!obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}

// === FIND_LOOK_AROUND_CANDIDATE ===
export function findLookAroundCandidate(body, world, curTile, indoors, cfg, state, isBlacklisted, config, helpers) {
  if (!body || !world || !indoors?.obj?.id) return null;
  const bldgId = indoors.obj.id;
  if (isBuildingSwept(body, state, bldgId)) return null;

  const vc = resolveValuesConfig(config);
  if (hasZombieWithinSafeM(body, vc.lookAroundSafeM, state.gameTimeSec)) return null;
  if (state.goal?.name === 'flee' || state.goal?.name === 'fight') return null;
  if (body.hunger <= cfg.criticalAt || body.thirst <= cfg.criticalAt) return null;

  const activeSweep = state.sweep && state.sweep.buildingId === bldgId ? state.sweep : null;
  if (activeSweep) {
    const elapsed = (state.gameTimeSec || 0) - Number(activeSweep.startedGameSec || 0);
    if (activeSweep.count >= vc.lookAroundMaxContainers || elapsed >= vc.lookAroundMaxGameSec) {
      markBuildingSwept(body, state, bldgId, state.gameTimeSec);
      return null;
    }
  }

  const nextCont = findNextBuildingContainer(body, world, curTile, bldgId, isBlacklisted, state, helpers);
  if (nextCont) {
    return {
      name: 'lookAround',
      score: vc.lookAroundGoalScore,
      need: 'sweep',
      needVal: activeSweep ? activeSweep.count : 0,
      targetId: nextCont.id,
      buildingId: bldgId,
      ip: nextCont.ip,
      plan: 'look_around',
    };
  }

  if (!activeSweep || !activeSweep.scannedRoom) {
    return {
      name: 'lookAround',
      score: vc.lookAroundGoalScore,
      need: 'sweep',
      needVal: 0,
      targetId: indoors.id,
      buildingId: bldgId,
      ip: null,
      plan: 'look_around_scan',
    };
  }

  markBuildingSwept(body, state, bldgId, state.gameTimeSec);
  return null;
}

// === EXECUTE_LOOK_AROUND_SCAN ===
export function executeLookAroundScan(state, body, world, config, buildingId) {
  if (!state.sweep || state.sweep.buildingId !== buildingId) {
    state.sweep = { buildingId, count: 0, startedGameSec: state.gameTimeSec, scannedRoom: false, searchedIds: [] };
  }
  state.sweep.scannedRoom = true;
  const bObj = world.getObject(buildingId);
  if (bObj?.pose) body.facePoint(bObj.pose.x, bObj.pose.z);
  if (body.memory) body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
}

// === EXECUTE_LOOK_AROUND_ARRIVAL ===
export function executeLookAroundArrival(state, body, world, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure } = helpers;
  const g = state.goal;
  if (!g || !g.targetId) { clearGoal(body); return; }
  const bldgId = g.buildingId || world.getObject(g.targetId)?.props?.buildingId || null;
  const vc = resolveValuesConfig(config);

  if (!state.sweep || state.sweep.buildingId !== bldgId) {
    state.sweep = { buildingId: bldgId, count: 0, startedGameSec: state.gameTimeSec, scannedRoom: true, searchedIds: [] };
  }

  const sRes = searchContainer(body, world, g.targetId);
  if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
  if (!sRes.ok) {
    recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked');
    clearGoal(body);
    return;
  }

  const day = Number(world.getTime?.()?.day ?? 1);
  const found = Array.isArray(sRes.items) ? sRes.items.filter((c) => c && c.item && c.qty > 0) : [];
  const ranked = [...found].sort(
    (a, b) => valueNow(body, b.item, { config, day, containerContents: found }) - valueNow(body, a.item, { config, day, containerContents: found })
  );

  let tookAny = false;
  for (const rec of ranked) {
    for (let n = 0; n < Math.min(rec.qty, 10); n += 1) {
      if (!body.canAddItem(rec.item, 1)) {
        const swap = pickLowestValueDrop(body, rec.item, config, { day, containerContents: found });
        if (!swap) break;
        const dRes = drop(body, world, swap.dropItem, null);
        if (botLog) botLog.record(world.getTime(), body.id, 'drop', swap.dropItem, dRes);
        if (!dRes.ok) break;
      }
      const pRes = pickUp(body, world, rec.item, g.targetId);
      if (!pRes.ok) break;
      tookAny = true;
      if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
    }
  }
  if (tookAny) equipBest(body, config, { botLog, world });

  const afterObj = world.getObject(g.targetId);
  const rem = Array.isArray(afterObj?.props?.contents) ? afterObj.props.contents.map((c) => ({ item: c.item, qty: c.qty })) : [];
  const remState = rem.length === 0 ? 'empty' : (rem.some((c) => c.item === 'food') ? 'has_loot' : 'nofood');
  if (body.memory) {
    body.memory.update(g.targetId, { searched: true, contents: rem, state: remState }, state.gameTimeSec);
    body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
  }

  state.sweep.count += 1;
  if (!state.sweep.searchedIds.includes(g.targetId)) state.sweep.searchedIds.push(g.targetId);
  const elapsed = (state.gameTimeSec || 0) - Number(state.sweep.startedGameSec || 0);
  if (bldgId && (state.sweep.count >= vc.lookAroundMaxContainers || elapsed >= vc.lookAroundMaxGameSec)) {
    markBuildingSwept(body, state, bldgId, state.gameTimeSec);
  }
  clearGoal(body);
}
