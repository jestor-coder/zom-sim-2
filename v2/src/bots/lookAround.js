// === LOOK_AROUND ===
// Pure indoor room sweep: first time a bot is inside an unswept building (including during
// a safe hide or on arrival from gear_enter/food_enter) with no zombie within
// settings.values.lookAroundSafeM (8 m), it searches visible containers highest expected
// value first, remembers contents, picks up value-improving items, and marks the building
// swept. Any threat cancels immediately. Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { moveTo, searchContainer, pickUp } from './botActions.js';
import { equipBest, WEAPON_ITEM_IDS, ARMOUR_ITEM_IDS } from './equip.js';
import { resolveValuesConfig, valueNow } from './itemValue.js';
import { makeRoomFor } from './needsSteps.js';
import { scoreContainerForSweep } from './placeRep.js';

const SINGLE_COPY_ITEMS = new Set([...WEAPON_ITEM_IDS, ...ARMOUR_ITEM_IDS, 'backpack', 'flashlight']);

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

export function hasZombieWithinSafeM(body, safeM, gameTimeSec, maxAgeSec = 60) {
  if (!body?.memory) return false;
  const cap = Math.max(1, Number(maxAgeSec ?? 60));
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    if (Number.isFinite(gameTimeSec) && (gameTimeSec - z.seenAt) > cap) continue;
    if (Math.hypot(z.x - body.x, z.z - body.z) <= safeM) return true;
  }
  return false;
}

export function scanRoomDirections(body, world, config, buildingId, gameTimeSec) {
  if (!body?.memory || !world) return;
  const bObj = buildingId ? world.getObject(buildingId) : null;
  if (bObj?.pose) body.facePoint(bObj.pose.x, bObj.pose.z);
  const baseFacing = Number(body.facing) || 0;
  for (const offset of [0, Math.PI * 0.5, -Math.PI * 0.5]) {
    body.facing = baseFacing + offset;
    body.memory.scan(body, world, world, gameTimeSec, config, { force: true });
  }
  body.facing = baseFacing;
}

export function findNextBuildingContainer(body, world, curTile, buildingId, isBlacklisted, state, config, { getTargetIp, isReachable }) {
  if (!body?.memory || !buildingId) return null;
  const searchedNow = state?.sweep?.searchedIds || [];
  const mode = state?.sweep?.mode || 'gear';
  const cands = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isBlacklisted && isBlacklisted(entry.id)) continue;
    if (entry.searched || searchedNow.includes(entry.id)) continue;
    if (entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    const obj = world.getObject(entry.id);
    if (!obj || obj.props?.buildingId !== buildingId) continue;
    if (!obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (!ip) continue;
    const valScore = scoreContainerForSweep(obj, mode, config);
    const dist = Math.hypot(entry.x - body.x, entry.z - body.z);
    cands.push({ id: entry.id, ip, rank: valScore - dist * 0.15 });
  }
  cands.sort((a, b) => b.rank - a.rank);
  for (const c of cands) {
    if (isReachable(world, curTile, c.ip)) return { id: c.id, ip: c.ip };
  }
  return null;
}

// === FIND_LOOK_AROUND_CANDIDATE ===
export function findLookAroundCandidate(body, world, curTile, indoors, cfg, state, isBlacklisted, config, helpers) {
  if (!body || !world || !indoors?.obj?.id) return null;
  const bldgId = indoors.obj.id;
  if (isBuildingSwept(body, state, bldgId)) return null;

  const vc = resolveValuesConfig(config);
  const freshCap = Number(cfg?.ladder?.dangerClearSec ?? config?.brain?.ladder?.dangerClearSec ?? 60);
  if (hasZombieWithinSafeM(body, Math.max(vc.lookAroundSafeM, cfg.fleeDistM || 0), state.gameTimeSec, freshCap)) return null;
  if (state.goal?.name === 'flee' || state.goal?.name === 'fight') return null;
  if (body.hunger < cfg.lowAt || body.thirst < cfg.lowAt || body.energy < cfg.lowAt) return null;

  const activeSweep = state.sweep && state.sweep.buildingId === bldgId ? state.sweep : null;
  const maxCont = activeSweep?.maxContainers || vc.lookAroundMaxContainers;
  const maxSec = activeSweep?.maxGameSec || vc.lookAroundMaxGameSec;
  const goalScore = activeSweep?.mode === 'gear' ? vc.gearTripGoalScore : vc.lookAroundGoalScore;

  if (activeSweep) {
    const elapsed = (state.gameTimeSec || 0) - Number(activeSweep.startedGameSec || 0);
    if (activeSweep.count >= maxCont || elapsed >= maxSec) {
      markBuildingSwept(body, state, bldgId, state.gameTimeSec);
      return null;
    }
  }

  const nextCont = findNextBuildingContainer(body, world, curTile, bldgId, isBlacklisted, state, config, helpers);
  if (nextCont) {
    return {
      tier: 5,
      name: 'lookAround',
      score: goalScore,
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
      tier: 5,
      name: 'lookAround',
      score: goalScore,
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
  const vc = resolveValuesConfig(config);
  if (!state.sweep || state.sweep.buildingId !== buildingId) {
    state.sweep = {
      buildingId, count: 0, startedGameSec: state.gameTimeSec, scannedRoom: false,
      searchedIds: [], maxContainers: vc.lookAroundMaxContainers, maxGameSec: vc.lookAroundMaxGameSec, mode: 'normal',
    };
  }
  state.sweep.scannedRoom = true;
  scanRoomDirections(body, world, config, buildingId, state.gameTimeSec);
}

// === EXECUTE_BUILDING_ENTER_ARRIVAL (gear_enter & food_enter -> immediate sweep) ===
export function executeBuildingEnterArrival(state, body, world, botLog, config, cfg, helpers, { isGearTrip = true } = {}) {
  const { clearGoal, blacklistId, markUpgradeDone, getTargetIp, isReachable, isBlacklisted } = helpers;
  const g = state.goal;
  const bldgId = g?.targetId || null;
  if (!bldgId) { clearGoal(body); return; }

  const vc = resolveValuesConfig(config);
  scanRoomDirections(body, world, config, bldgId, state.gameTimeSec);

  const freshCap = Number(cfg?.ladder?.dangerClearSec ?? config?.brain?.ladder?.dangerClearSec ?? 60);
  const zombieNear = hasZombieWithinSafeM(body, Math.max(vc.lookAroundSafeM, cfg.fleeDistM || 0), state.gameTimeSec, freshCap);
  const needsLow = isGearTrip && (body.hunger < cfg.lowAt || body.thirst < cfg.lowAt || body.energy < cfg.lowAt); // food trips never cancel on low needs
  if (zombieNear || needsLow) {
    if (needsLow && !zombieNear) markBuildingSwept(body, state, bldgId, state.gameTimeSec); // so the finder moves on
    clearGoal(body);
    return;
  }

  const maxContainers = isGearTrip ? vc.gearTripMaxContainers : vc.lookAroundMaxContainers;
  const maxGameSec = isGearTrip ? vc.gearTripMaxGameSec : vc.lookAroundMaxGameSec;
  const mode = isGearTrip ? 'gear' : 'food';
  if (!state.sweep || state.sweep.buildingId !== bldgId) {
    state.sweep = {
      buildingId: bldgId, count: 0, startedGameSec: state.gameTimeSec,
      scannedRoom: true, searchedIds: [], maxContainers, maxGameSec, mode,
    };
  } else {
    state.sweep.scannedRoom = true;
    state.sweep.maxContainers = Math.max(state.sweep.maxContainers || 0, maxContainers);
    state.sweep.maxGameSec = Math.max(state.sweep.maxGameSec || 0, maxGameSec);
    if (isGearTrip) state.sweep.mode = 'gear';
  }

  const cur = body.getTile(world);
  const nextCont = findNextBuildingContainer(body, world, cur, bldgId, isBlacklisted, state, config, { getTargetIp, isReachable });
  if (!nextCont) {
    markBuildingSwept(body, state, bldgId, state.gameTimeSec);
    if (isGearTrip && markUpgradeDone) markUpgradeDone(bldgId);
    clearGoal(body);
    return;
  }

  state.goal = {
    tier: 5,
    name: 'lookAround',
    score: isGearTrip ? vc.gearTripGoalScore : vc.lookAroundGoalScore,
    need: 'sweep',
    needVal: state.sweep.count,
    targetId: nextCont.id,
    buildingId: bldgId,
    ip: nextCont.ip,
    plan: 'look_around',
  };
  if (botLog) botLog.record(world.getTime(), body.id, 'goal', `lookAround [T5] (sweep ${state.sweep.count})`, { ok: true, reason: 'lookAround' });

  if (cur.tx === nextCont.ip.tx && cur.tz === nextCont.ip.tz) {
    executeLookAroundArrival(state, body, world, botLog, config, cfg, helpers);
    return;
  }
  const mv = moveTo(body, world, nextCont.ip, { targetId: nextCont.id });
  if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${nextCont.ip.tx},${nextCont.ip.tz}`, mv.ok ? mv : { ...mv, targetId: nextCont.id, fromTile: cur, toTile: nextCont.ip, goal: 'lookAround', tier: 5, step: state.step });
  if (!mv.ok) {
    if (!state.sweep.searchedIds.includes(nextCont.id)) state.sweep.searchedIds.push(nextCont.id);
    if (blacklistId) blacklistId(nextCont.id, cfg);
    clearGoal(body);
    return;
  }
  state.step = 'moving';
}

// === EXECUTE_LOOK_AROUND_ARRIVAL ===
export function executeLookAroundArrival(state, body, world, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure, recordSuccess, markUpgradeDone } = helpers;
  const g = state.goal;
  if (!g || !g.targetId) { clearGoal(body); return; }
  const bldgId = g.buildingId || world.getObject(g.targetId)?.props?.buildingId || null;
  const vc = resolveValuesConfig(config);

  const freshCap = Number(cfg?.ladder?.dangerClearSec ?? config?.brain?.ladder?.dangerClearSec ?? 60);
  if (hasZombieWithinSafeM(body, Math.max(vc.lookAroundSafeM, cfg.fleeDistM || 0), state.gameTimeSec, freshCap) ||
      body.hunger < cfg.lowAt || body.thirst < cfg.lowAt || body.energy < cfg.lowAt) {
    clearGoal(body);
    return;
  }

  if (!state.sweep || state.sweep.buildingId !== bldgId) {
    state.sweep = {
      buildingId: bldgId, count: 0, startedGameSec: state.gameTimeSec, scannedRoom: true,
      searchedIds: [], maxContainers: vc.lookAroundMaxContainers, maxGameSec: vc.lookAroundMaxGameSec, mode: 'normal',
    };
  }

  const sRes = searchContainer(body, world, g.targetId);
  if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
  if (!sRes.ok) {
    if (!state.sweep.searchedIds.includes(g.targetId)) state.sweep.searchedIds.push(g.targetId);
    recordFailure(body, world, g.targetId, sRes.reason, cfg, config, true);
    clearGoal(body);
    return;
  }

  if (recordSuccess) recordSuccess(g.targetId);
  const day = Number(world.getTime?.()?.day ?? 1);
  const found = Array.isArray(sRes.items) ? sRes.items.filter((c) => c && c.item && c.qty > 0) : [];
  const ranked = [...found].sort(
    (a, b) => valueNow(body, b.item, { config, day, containerContents: found }) - valueNow(body, a.item, { config, day, containerContents: found })
  );

  let tookAny = false;
  for (const rec of ranked) {
    const maxTake = SINGLE_COPY_ITEMS.has(rec.item) ? (body.hasItem(rec.item, 1) ? 0 : 1) : Math.min(rec.qty, 10);
    for (let n = 0; n < maxTake; n += 1) {
      const liveCont = world.getObject(g.targetId)?.props?.contents || [];
      if (!liveCont.some((c) => c.item === rec.item && c.qty > 0)) break;
      if (!makeRoomFor(body, world, rec.item, config, { day, containerContents: liveCont }, botLog)) break;
      const pRes = pickUp(body, world, rec.item, g.targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
      if (!pRes.ok) break;
      tookAny = true;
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
  const maxCont = state.sweep.maxContainers || vc.lookAroundMaxContainers;
  const maxSec = state.sweep.maxGameSec || vc.lookAroundMaxGameSec;
  const elapsed = (state.gameTimeSec || 0) - Number(state.sweep.startedGameSec || 0);
  if (bldgId && (state.sweep.count >= maxCont || elapsed >= maxSec)) {
    markBuildingSwept(body, state, bldgId, state.gameTimeSec);
    if (markUpgradeDone) markUpgradeDone(bldgId);
  }
  clearGoal(body);
}
