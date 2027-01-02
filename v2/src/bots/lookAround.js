import { releaseNeedSpot, rememberEmptyNeedSpot } from './goalCommit.js';
// === LOOK_AROUND ===
// Arrival-only indoor sweep for food_enter & gear_enter plan steps (P23 / N3 / KEEP fix 3).
// T5 override (A15) and look-around-while-hiding (P25) are deleted.
// Only T1 danger or T2 critical cancels a sweep (never lowAt); mark swept ONLY when every unlocked container is searched.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { moveTo, searchContainer, pickUp } from './botActions.js';
import { equipBest, WEAPON_ITEM_IDS, ARMOUR_ITEM_IDS } from './equip.js';
import { resolveValuesConfig, valueNow } from './itemValue.js';
import { makeRoomFor, floorPileSnapshot, noteDropsIntoFloorPile } from './needsSteps.js';
import { scoreContainerForSweep } from './placeRep.js';
import { resolveDangerConfig } from './dangerModel.js';
import { avoid, isAvoided } from './avoidList.js';
import { recordAiEvent } from './aiDecision.js';
import { notifyHighlightPickup } from '../record/highlights.js';

const SINGLE_COPY_ITEMS = new Set([...WEAPON_ITEM_IDS, ...ARMOUR_ITEM_IDS, 'backpack', 'flashlight']);

export function getBuildingSearchStats(body, world, buildingId) {
  if (!buildingId || !world) return { total: 0, searched: 0, unsearched: 0, allSearched: false, hasAntibiotics: false };
  let total = 0; let searched = 0; let hasAntibiotics = false;
  for (const obj of world.objectsWith(TAGS.LOOTABLE)) {
    if (!obj || obj.kind === 'floor_drop' || obj.tags?.includes(TAGS.FLOOR_DROP)) continue;
    if (obj.props?.buildingId !== buildingId || obj.props?.locked === true || obj.props?.state === 'broken' || obj.props?.broken === true) continue;
    total += 1;
    const mem = body?.memory ? body.memory.get(obj.id) : null;
    if (mem?.searched || mem?.state === 'empty') searched += 1;
    if (Array.isArray(mem?.contents) && mem.contents.some((c) => c && c.item === 'antibiotics' && c.qty > 0)) hasAntibiotics = true;
  }
  return { total, searched, unsearched: Math.max(0, total - searched), allSearched: total > 0 ? searched >= total : true, hasAntibiotics };
}

export function isBuildingSwept(body, state, buildingId) {
  if (!buildingId) return true;
  if (state?.sweptBuildings && state.sweptBuildings[buildingId]) return true;
  const mem = body?.memory ? body.memory.get(buildingId) : null;
  return Boolean(mem && (mem.swept === true || mem.state === 'swept'));
}

function formatStampFromGameSec(gameTimeSec) {
  const s = Math.max(0, Number(gameTimeSec) || 0);
  const day = Math.floor(s / 86400) + 1;
  const rem = s % 86400;
  const hh = String(Math.floor(rem / 3600)).padStart(2, '0');
  const mm = String(Math.floor((rem % 3600) / 60)).padStart(2, '0');
  return `D${day} ${hh}:${mm}`;
}

export function markBuildingSwept(body, state, buildingId, gameTimeSec, world = null) {
  if (!buildingId) return;
  const alreadySwept = Boolean(state?.sweptBuildings?.[buildingId]);
  if (state) {
    if (!state.sweptBuildings) state.sweptBuildings = {};
    state.sweptBuildings[buildingId] = true;
    if (state.sweep && state.sweep.buildingId === buildingId) state.sweep = null;
    if (!alreadySwept && state.aiHistory) recordAiEvent(state, formatStampFromGameSec(gameTimeSec), `swept ${buildingId}`);
  }
  if (body?.memory) {
    body.memory.update(buildingId, { state: 'swept', swept: true }, gameTimeSec);
    for (const entry of body.memory.recall(null, body)) {
      if (!entry || entry.id === buildingId || entry.kind === 'floor_drop' || entry.searched || entry.state !== 'empty') continue;
      const bId = entry.buildingId || world?.getObject?.(entry.id)?.props?.buildingId || null;
      if (bId === buildingId) body.memory.update(entry.id, { searched: true, contents: [] }, gameTimeSec);
    }
  }
}


// L3.20.19 / L3.20.47: a food/water sweep that ends without the item marks that building empty and releases the lock.
// In AI mode, never permanently mark a building empty unless it was actually searched.
function finishNeedSweepSpot(state, body, world, bldgId, mode, didSearch = true) {
  const tagged = state?.needSweepName;
  const need = (mode === 'food' || mode === 'water' || mode === 'drink') ? ((tagged === 'drinkWater' || tagged === 'eatFood') ? tagged : (mode === 'food' ? 'eatFood' : 'drinkWater')) : null;
  if (!need || !state || !bldgId) return;
  const got = need === 'eatFood' ? body.hasItem('food', 1) : body.hasItem('water_bottle', 1);
  if (got) { releaseNeedSpot(state, need); return; }
  const isAi = Boolean(state.projects?.planSource === 'ai' || state.aiCommitment);
  if (isAi && !didSearch) { releaseNeedSpot(state, need); return; }
  const doors = world?.getObject?.(bldgId)?.props?.doors || [];
  const door = doors.find((d) => d && d.insideTile);
  rememberEmptyNeedSpot(state, need, bldgId, door ? { tx: door.insideTile.tx, tz: door.insideTile.tz } : null, state.gameTimeSec);
}

export function cancelBuildingSweep(body, state) {
  if (!state?.sweep?.buildingId) return;
  state.sweep = null;
}

export function hasZombieWithinSafeM(body, safeM, gameTimeSec, configOrClockSec = 300) {
  if (!body?.memory) return false;
  const cap = typeof configOrClockSec === 'object' && configOrClockSec !== null
    ? resolveDangerConfig(configOrClockSec).clockSec
    : Math.max(1, Number(configOrClockSec ?? 300));
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    if (Number.isFinite(gameTimeSec) && Number.isFinite(z.seenAt) && (gameTimeSec - z.seenAt) > cap) continue;
    if (Math.hypot(z.x - body.x, z.z - body.z) <= safeM) return true;
  }
  return false;
}

function isSweepCancelled(body, state, config, cfg, sweepMode = null) {
  const vc = resolveValuesConfig(config);
  const dCfg = resolveDangerConfig(config);
  if (hasZombieWithinSafeM(body, Math.max(vc.lookAroundSafeM, dCfg.enterM), state.gameTimeSec, dCfg.clockSec)) return true;
  const critAt = Number(cfg?.criticalAt ?? config?.needs?.criticalAt ?? 10);
  const hpCrit = Number(cfg?.ladder?.hpCriticalAt ?? config?.brain?.ladder?.hpCriticalAt ?? 25);
  const hasHeal = body.countItem('bandage') > 0 || body.countItem('medkit') > 0;
  // L3.20.19: a starving bot that came for food must search, not cancel on arrival (food-spot bounce)
  // L3.20.47: in AI mode, a critically thirsty bot that came for water must also search, not cancel on arrival
  const isAi = Boolean(state?.projects?.planSource === 'ai' || state?.aiCommitment);
  const forWater = isAi && (sweepMode === 'water' || sweepMode === 'drink' || (sweepMode === 'food' && (state?.needSweepName === 'drinkWater' || state?.sweep?.needName === 'drinkWater')));
  return (body.hunger <= critAt && sweepMode !== 'food') || (body.thirst <= critAt && !forWater) || (body.hp <= hpCrit && hasHeal);
}

export function scanRoomDirections(body, world, config, buildingId, gameTimeSec) {
  if (!body?.memory || !world) return;
  const bObj = buildingId ? world.getObject(buildingId) : null;
  if (bObj?.pose) body.facePoint(bObj.pose.x, bObj.pose.z);
  const baseFacing = Number(body.facing) || 0;
  for (const offset of [0, Math.PI * 0.5, -Math.PI * 0.5, Math.PI]) {
    body.facing = baseFacing + offset;
    body.memory.scan(body, world, world, gameTimeSec, config, { force: true });
  }
  body.facing = baseFacing;
}

export function findNextBuildingContainer(body, world, curTile, buildingId, isBlacklisted, state, config, { getTargetIp, isReachable }) {
  if (!body?.memory || !buildingId) return null;
  const searchedNow = state?.sweep?.searchedIds || [];
  const mode = state?.sweep?.mode || 'gear';
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const cands = [];
  for (const entry of body.memory.recall(null, body)) {
    if (isAvoided(state, entry.id, nowSec) || (isBlacklisted && isBlacklisted(entry.id))) continue;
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

// === EXECUTE_LOOK_AROUND_SCAN (used by home_scan_windows in secureHome) ===
export function executeLookAroundScan(state, body, world, config, buildingId) {
  scanRoomDirections(body, world, config, buildingId, state.gameTimeSec);
}

// === ADVANCE_BUILDING_SWEEP (steps to next container inside an active food/gear sweep) ===
export function advanceBuildingSweep(state, body, world, botLog, config, cfg, helpers) {
  const { clearGoal, getTargetIp, isReachable, isBlacklisted } = helpers;
  const sw = state.sweep;
  if (!sw || !sw.buildingId) { clearGoal(body); return; }
  const bldgId = sw.buildingId;
  const vc = resolveValuesConfig(config);
  const maxCont = sw.maxContainers || vc.lookAroundMaxContainers;
  const maxSec = sw.maxGameSec || vc.lookAroundMaxGameSec;
  const elapsed = (state.gameTimeSec || 0) - Number(sw.startedGameSec || 0);

  if (isSweepCancelled(body, state, config, cfg, sw.mode) || sw.count >= maxCont || elapsed >= maxSec) {
    const endMode = sw.mode; // L3.20.19: capture before markBuildingSwept clears state.sweep
    const didSearch = Boolean(sw.count > 0 || (sw.searchedIds && sw.searchedIds.length > 0));
    if (getBuildingSearchStats(body, world, bldgId, state).allSearched) markBuildingSwept(body, state, bldgId, state.gameTimeSec, world);
    else state.sweep = null;
    finishNeedSweepSpot(state, body, world, bldgId, endMode, didSearch);
    clearGoal(body);
    return;
  }

  const cur = body.getTile(world);
  const nextCont = findNextBuildingContainer(body, world, cur, bldgId, isBlacklisted, state, config, { getTargetIp, isReachable });
  if (!nextCont) {
    const endMode = sw.mode; // L3.20.19: capture before markBuildingSwept clears state.sweep
    const stats = getBuildingSearchStats(body, world, bldgId, state);
    const didSearch = Boolean(sw.count > 0 || (sw.searchedIds && sw.searchedIds.length > 0) || stats.allSearched);
    if (stats.allSearched) markBuildingSwept(body, state, bldgId, state.gameTimeSec, world);
    else state.sweep = null;
    finishNeedSweepSpot(state, body, world, bldgId, endMode, didSearch);
    clearGoal(body);
    return;
  }

  state.goal = {
    tier: 5,
    name: 'lookAround',
    score: sw.mode === 'gear' ? vc.gearTripGoalScore : vc.lookAroundGoalScore,
    need: 'sweep',
    needVal: sw.count,
    targetId: nextCont.id,
    buildingId: bldgId,
    projectId: sw.projectId || null,
    planVersion: Number(state.goal?.planVersion ?? state.projects?.planVersion ?? 0),
    ip: nextCont.ip,
    plan: 'look_around',
  };
  if (botLog) botLog.record(world.getTime(), body.id, 'goal', `lookAround [T5] (sweep ${sw.count})`, { ok: true, reason: 'lookAround' });

  if (cur.tx === nextCont.ip.tx && cur.tz === nextCont.ip.tz) {
    executeLookAroundArrival(state, body, world, botLog, config, cfg, helpers);
    return;
  }
  const mv = moveTo(body, world, nextCont.ip, { targetId: nextCont.id });
  if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${nextCont.ip.tx},${nextCont.ip.tz}`, mv.ok ? mv : { ...mv, targetId: nextCont.id, fromTile: cur, toTile: nextCont.ip, goal: 'lookAround', tier: 5, step: state.step });
  if (!mv.ok) {
    if (!sw.searchedIds.includes(nextCont.id)) sw.searchedIds.push(nextCont.id);
    avoid(state, nextCont.id, 'failed', state.gameTimeSec, { config, botLog, botId: body.id, world });
    advanceBuildingSweep(state, body, world, botLog, config, cfg, helpers);
    return;
  }
  state.step = 'moving';
}

// === EXECUTE_BUILDING_ENTER_ARRIVAL (gear_enter & food_enter -> immediate sweep) ===
export function executeBuildingEnterArrival(state, body, world, botLog, config, cfg, helpers, { isGearTrip = true, mode = null } = {}) {
  const { clearGoal } = helpers;
  const g = state.goal;
  const bldgId = g?.targetId || null;
  if (!bldgId) { clearGoal(body); return; }

  const vc = resolveValuesConfig(config);
  scanRoomDirections(body, world, config, bldgId, state.gameTimeSec);

  const effMode = mode || (isGearTrip ? 'gear' : 'food');
  if (g.name === 'drinkWater' || g.name === 'eatFood') state.needSweepName = g.name; // L3.20.19: drink also enters via food_enter
  if (isSweepCancelled(body, state, config, cfg, effMode)) {
    if (getBuildingSearchStats(body, world, bldgId, state).allSearched) markBuildingSwept(body, state, bldgId, state.gameTimeSec, world);
    else if (state.sweep && state.sweep.buildingId === bldgId) state.sweep = null;
    finishNeedSweepSpot(state, body, world, bldgId, effMode, false); // L3.20.47: cancelled on arrival before searching
    clearGoal(body);
    return;
  }

  state.sweep = {
    buildingId: bldgId,
    count: 0,
    startedGameSec: state.gameTimeSec,
    searchedIds: [],
    maxContainers: effMode === 'medical' ? Math.max(8, vc.gearTripMaxContainers) : (isGearTrip ? vc.gearTripMaxContainers : vc.lookAroundMaxContainers),
    maxGameSec: effMode === 'medical' ? vc.gearTripMaxGameSec : (isGearTrip ? vc.gearTripMaxGameSec : vc.lookAroundMaxGameSec),
    mode: effMode,
    needName: (g.name === 'drinkWater' || g.name === 'eatFood') ? g.name : null,
    projectId: g.projectId || null,
  };
  advanceBuildingSweep(state, body, world, botLog, config, cfg, helpers);
}

// === EXECUTE_LOOK_AROUND_ARRIVAL ===
export function executeLookAroundArrival(state, body, world, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure, recordSuccess } = helpers;
  const g = state.goal;
  if (!g || !g.targetId) { clearGoal(body); return; }
  const bldgId = g.buildingId || world.getObject(g.targetId)?.props?.buildingId || null;
  const vc = resolveValuesConfig(config);

  if (isSweepCancelled(body, state, config, cfg, state.sweep?.mode)) {
    const endMode = state.sweep?.mode || null; // L3.20.19: capture before markBuildingSwept clears state.sweep
    const didSearch = Boolean((state.sweep?.count || 0) > 0 || (state.sweep?.searchedIds?.length || 0) > 0);
    if (getBuildingSearchStats(body, world, bldgId, state).allSearched) markBuildingSwept(body, state, bldgId, state.gameTimeSec, world);
    else state.sweep = null;
    finishNeedSweepSpot(state, body, world, bldgId, endMode, didSearch);
    clearGoal(body);
    return;
  }

  if (!state.sweep || state.sweep.buildingId !== bldgId) {
    state.sweep = {
      buildingId: bldgId, count: 0, startedGameSec: state.gameTimeSec,
      searchedIds: [], maxContainers: vc.lookAroundMaxContainers, maxGameSec: vc.lookAroundMaxGameSec,
      mode: 'normal', projectId: g.projectId || null,
    };
  }

  const sRes = searchContainer(body, world, g.targetId);
  if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
  if (!sRes.ok) {
    if (!state.sweep.searchedIds.includes(g.targetId)) state.sweep.searchedIds.push(g.targetId);
    recordFailure(body, world, g.targetId, sRes.reason, cfg, config, true, 5);
    advanceBuildingSweep(state, body, world, botLog, config, cfg, helpers);
    return;
  }

  if (recordSuccess) recordSuccess(g.targetId);
  const found = Array.isArray(sRes.items) ? sRes.items.filter((c) => c && c.item && c.qty > 0) : [];
  const ranked = [...found].sort(
    (a, b) => valueNow(body, b.item, { config, containerContents: found }) - valueNow(body, a.item, { config, containerContents: found })
  );

  let tookAny = false;
  const droppedBack = new Set(); // L3.20.18
  for (const rec of ranked) {
    const isAmmo = rec.item === 'pistol_ammo' || rec.item === 'shotgun_ammo' || rec.item === 'rifle_ammo'; const maxTake = SINGLE_COPY_ITEMS.has(rec.item) ? (body.hasItem(rec.item, 1) ? 0 : 1) : (rec.item === 'antibiotics' ? Math.max(0, Math.min(rec.qty, 2 - body.countItem('antibiotics'))) : Math.min(rec.qty, isAmmo ? 30 : 10));
    for (let n = 0; n < maxTake; n += 1) {
      const liveCont = world.getObject(g.targetId)?.props?.contents || [];
      if (droppedBack.has(rec.item) || !liveCont.some((c) => c.item === rec.item && c.qty > 0)) break;
      const snap = floorPileSnapshot(body, g.targetId);
      if (!makeRoomFor(body, world, rec.item, config, { containerContents: liveCont }, botLog)) break;
      noteDropsIntoFloorPile(body, g.targetId, snap, droppedBack);
      if (droppedBack.has(rec.item)) break;
      const pRes = pickUp(body, world, rec.item, g.targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
      if (!pRes.ok) break; else notifyHighlightPickup(body.id, pRes.itemId, pRes.fromId, world);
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
  advanceBuildingSweep(state, body, world, botLog, config, cfg, helpers);
}
