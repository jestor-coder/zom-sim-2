// === GOAL_LADDER ===
// Fixed 5-tier survivor priority ladder:
//   T1 Danger -> T2 Critical Needs -> T3 Safety & Rest -> T4 Normal Needs -> T5 Progress (AI / L4)
// A higher tier ALWAYS preempts a lower tier; scores only rank siblings within the same tier.
// Zero Three.js, zero DOM, zero window.

import { TAGS, isClosedDoor, resolveGardenConfig } from '../world/worldIndex.js';
import { hasGunWithAmmo, getBestWeaponId, getWeaponsTable } from './equip.js';
import { findFenceBuildTarget, findSeenWindowToBarricade } from './buildFence.js';
import { findEscapeOtherExit } from './escapeExit.js';
import { resolveValuesConfig, getDayPhase } from './itemValue.js';
import { findBestUpgradeTarget } from './placeRep.js';
import { findLookAroundCandidate, isBuildingSwept, hasZombieWithinSafeM } from './lookAround.js';
import {
  getTargetIp, isReachable, isTargetGuarded, findWaterTarget, findFoodContainerTarget,
  findWaterContainerTarget, findGardenTarget, findTendGardenTarget, findBandageContainerTarget,
  findGearContainerTarget, findTreeTarget, findIndoorsBuilding, getBuildingDoors,
  getNearbyRememberedZombies, getRecentZombieDanger, isHideSafeToBreak, findRestTarget,
  isFleeSpotOk, findFleeShelterTarget, pickFleeAwayTile, breakOutGoal,
} from './targetFinders.js';

export function resolveLadderConfig(config = null) {
  const l = config?.brain?.ladder || {};
  return {
    hideSafeSweep: l.hideSafeSweep !== undefined ? Boolean(l.hideSafeSweep) : true,
    gunCloseKeepFightM: Math.max(1, Number(l.gunCloseKeepFightM ?? 3.5)),
    closeShelterDoorAtNight: l.closeShelterDoorAtNight !== undefined ? Boolean(l.closeShelterDoorAtNight) : true,
    dangerClearM: Math.max(5, Number(l.dangerClearM ?? 25)),
    dangerClearSec: Math.max(5, Number(l.dangerClearSec ?? 60)),
    threatFreshSec: Math.max(5, Number(l.threatFreshSec ?? 30)),
    memoryRouteSec: Math.max(30, Number(l.memoryRouteSec ?? 600)),
    hpCriticalAt: Math.max(1, Number(l.hpCriticalAt ?? 25)),
    hpLowAt: Math.max(10, Number(l.hpLowAt ?? 60)),
    shelterHour: Math.max(0, Math.min(23.9, Number(l.shelterHour ?? 19))),
    shelterLeadHours: Math.max(0, Number(l.shelterLeadHours ?? 1)),
    maxTierSwitchesPerHour: Math.max(1, Math.floor(Number(l.maxTierSwitchesPerHour ?? 6))),
    guardedTargetM: Math.max(2, Number(l.guardedTargetM ?? 12)),
    guardedMemorySec: Math.max(30, Number(l.guardedMemorySec ?? 600)),
    guardedGraceSec: Math.max(10, Number(l.guardedGraceSec ?? 120)),
    fledTargetBlacklistSec: Math.max(30, Number(l.fledTargetBlacklistSec ?? 300)),
    failCooldownSec: Math.max(30, Number(l.failCooldownSec ?? 300)),
  };
}

export function isInShelterWindow(world, cfg, config = null) {
  const t = world?.getTime?.();
  if (!t) return false;
  const lc = cfg?.ladder || resolveLadderConfig(config);
  const hourFloat = Number.isFinite(t.hourFloat) ? t.hourFloat : (Number(t.hour ?? 8) + Number(t.minute ?? 0) / 60);
  const dawn = Number(config?.time?.dawn ?? 6);
  return Boolean(t.isNight || hourFloat >= Math.max(0, lc.shelterHour - lc.shelterLeadHours) || hourFloat < dawn);
}

function buildDrinkGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state, indoors, indoorsBldgId, vc } = ctx;
  const val = Math.round(body.thirst); const isCritical = tier === 2;
  if (body.hasItem('water_bottle', 1)) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'drink' };
  const hasBottle = body.hasItem('empty_bottle', 1);
  const ws = (hasBottle || vc.drinkDirectFromSource) ? findWaterTarget(body, world, curTile, isBlacklisted, config, state, { isCritical }) : null;
  if (ws) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: ws.id, ip: ws.ip, plan: hasBottle ? 'fill_drink' : 'drink_source' };
  const wCont = findWaterContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId, { isCritical });
  if (wCont) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: wCont.id, ip: wCont.ip, plan: wCont.plan };
  return breakOutGoal(world, curTile, indoors, 'thirst', val, score, tier) ||
    { tier, name: 'explore', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
}

function buildEatGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state, indoors, indoorsBldgId } = ctx;
  const val = Math.round(body.hunger); const isCritical = tier === 2;
  if (body.hasItem('food', 1)) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'eat' };
  const cont = findFoodContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId, { isCritical });
  const nowSec = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : state.gameTimeSec;
  const garden = findGardenTarget(body, world, curTile, isBlacklisted, nowSec, config, { isCritical });
  if (garden && (!cont || cont.plan === 'food_enter' || cont.searched || (Number.isFinite(garden.dist) && Number.isFinite(cont.dist) && garden.dist <= cont.dist))) {
    return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: garden.id, ip: garden.ip, plan: 'harvest_garden' };
  }
  if (cont) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: cont.id, ip: cont.ip, plan: cont.plan };
  return breakOutGoal(world, curTile, indoors, 'hunger', val, score, tier) ||
    { tier, name: 'explore', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
}

function buildHealGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state } = ctx;
  const val = Math.round(body.hp);
  if (body.hasItem('bandage', 1)) return { tier, name: 'heal', score, need: 'hp', needVal: val, targetId: null, ip: null, plan: 'use_bandage' };
  const bCont = findBandageContainerTarget(body, world, curTile, isBlacklisted, config, state);
  return bCont ? { tier, name: 'heal', score, need: 'hp', needVal: val, targetId: bCont.id, ip: bCont.ip, plan: 'search_heal' } : null;
}

function canEngageTarget(body, world, curTile, threat, gunArmed) {
  const hasLos = typeof world.hasLineOfSight === 'function' ? world.hasLineOfSight({ x: body.x, z: body.z }, { x: threat.x, z: threat.z }) : true;
  if (gunArmed && hasLos) return true;
  const p = world.findPath(curTile, world.worldToTile(threat.x, threat.z), { adjacent: true });
  return Boolean(p && p.length > 0);
}

// === TIER 1: DANGER (fight if armed, hide, flee; fear alone NEVER enters/holds T1) ===
export function pickTier1Danger(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, threat, nearbyZombies, armed, usefulWeapon, gunArmed, gunRangeM, beingBitten, dangerHeld } = ctx;
  if (!threat && !beingBitten && !dangerHeld) return null;

  const meleeCountOk = nearbyZombies.length <= (beingBitten ? cfg.maxZombiesToFight : cfg.meleeFightMaxZombies);
  const gunCountOk = nearbyZombies.length <= cfg.gunFightMaxZombies || beingBitten || (threat && threat.dist <= lc.gunCloseKeepFightM);
  const hpOkForFight = body.hp > cfg.fleeHp || (gunArmed && (beingBitten || (threat && threat.dist <= lc.gunCloseKeepFightM)));
  const inFightRange = Boolean(
    threat && (threat.dist <= cfg.fightDistM || (gunArmed && threat.dist <= gunRangeM &&
      (threat.dist <= cfg.fleeDistM || world.hasLineOfSight({ x: body.x, z: body.z }, { x: threat.x, z: threat.z }))))
  );
  if (usefulWeapon && inFightRange && hpOkForFight && (gunArmed ? gunCountOk : meleeCountOk) &&
      canEngageTarget(body, world, curTile, threat, gunArmed)) {
    return { tier: 1, name: 'fight', score: 100 - threat.dist, need: beingBitten ? 'bitten' : 'zombie', needVal: Math.round(threat.dist), targetId: threat.id, ip: null, plan: 'fight' };
  }

  if (indoors && (!threat || threat.dist > lc.gunCloseKeepFightM)) {
    const hideBreakAt = Number(cfg.hideBreakNeedAt ?? cfg.criticalAt ?? 10);
    const critNoCarry = (body.thirst <= hideBreakAt && !body.hasItem('water_bottle', 1)) || (body.hunger <= hideBreakAt && !body.hasItem('food', 1));
    if (critNoCarry && isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config)) return null;

    const doors = getBuildingDoors(world, indoors.obj);
    const pickDoor = (wantClosed) => doors.find((d) => {
      if (Boolean(isClosedDoor(d)) !== wantClosed || d.props?.locked || d.props?.state !== 'intact') return false;
      const ip = getTargetIp(world, d.id, ['exit']);
      return Boolean(ip && isReachable(world, curTile, ip));
    });
    const openDoor = pickDoor(false); const closedDoor = pickDoor(true);

    if (lc.hideSafeSweep && !openDoor && !threat && indoors.obj?.id &&
        !isBuildingSwept(body, state, indoors.obj.id) &&
        !hasZombieWithinSafeM(body, ctx.vc.lookAroundSafeM, state.gameTimeSec, lc.dangerClearSec) &&
        body.hunger >= cfg.lowAt && body.thirst >= cfg.lowAt && body.energy >= cfg.lowAt) return null;

    const activeDanger = Boolean(threat || dangerHeld);
    const wantBarricade = Boolean(closedDoor && activeDanger && body.countItem('wood') >= cfg.barricadeWood);
    const seenWin = (!openDoor && !wantBarricade && activeDanger && body.countItem('wood') >= cfg.barricadeWood)
      ? findSeenWindowToBarricade(body, world, curTile, indoors.obj?.id, isBlacklisted) : null;
    const actDoor = openDoor || (wantBarricade ? closedDoor : null);
    const actIp = seenWin ? seenWin.ip : (actDoor ? getTargetIp(world, actDoor.id, ['exit']) : null);
    const ipOk = !actIp || isReachable(world, curTile, actIp);
    return {
      tier: 1, name: 'hide', score: Math.max(10, body.fear), need: 'fear', needVal: Math.round(body.fear),
      targetId: seenWin ? seenWin.id : indoors.id, doorId: actDoor?.id || doors[0]?.id || null,
      windowId: seenWin ? seenWin.id : null, ip: ipOk ? actIp : null,
      plan: (openDoor && ipOk) ? 'hide_close' : ((wantBarricade && ipOk) ? 'hide_barricade' : ((seenWin && ipOk) ? 'hide_barricade_window' : 'hide_here')),
    };
  }

  if (threat && threat.dist <= cfg.fleeDistM) {
    const keepEsc = (state.goal?.name === 'flee' && state.step === 'moving' && state.goal.ip &&
      (state.goal.plan === 'flee_escape_door' || state.goal.plan === 'flee_escape_window') && isReachable(world, curTile, state.goal.ip)) ? state.goal : null;
    const escExit = keepEsc || (indoors ? findEscapeOtherExit(body, world, curTile, indoors, threat, cfg, isBlacklisted, { getBuildingDoors, isReachable }) : null);
    if (escExit && isReachable(world, curTile, escExit.ip)) return { ...escExit, tier: 1, name: 'flee', score: Math.max(body.fear, 15), need: 'fear', needVal: Math.round(body.fear) };
    const keep = (state.goal?.name === 'flee' && state.step === 'moving' && state.goal.ip &&
      isFleeSpotOk(body, world, threat, state.goal.ip) && isReachable(world, curTile, state.goal.ip)) ? state.goal : null;
    if (keep) return { ...keep, tier: 1, score: Math.max(body.fear, 15), needVal: Math.round(body.fear) };

    const shelter = findFleeShelterTarget(body, world, curTile, threat, isBlacklisted);
    if (shelter) return { tier: 1, name: 'flee', score: Math.max(body.fear, 15), need: 'fear', needVal: Math.round(body.fear), targetId: shelter.id, doorId: shelter.doorId, ip: shelter.ip, plan: 'flee_shelter' };
    const awayTile = pickFleeAwayTile(body, world, threat);
    if (awayTile) return { tier: 1, name: 'flee', score: Math.max(body.fear, 15), need: 'fear', needVal: Math.round(body.fear), targetId: null, doorId: null, ip: awayTile, plan: 'flee_away' };
    if (armed && threat.dist <= cfg.fightDistM && body.hp > cfg.fleeHp) {
      return { tier: 1, name: 'fight', score: 80, need: 'cornered', needVal: Math.round(threat.dist), targetId: threat.id, ip: null, plan: 'fight' };
    }
    return { tier: 1, name: 'hide', score: Math.max(10, body.fear), need: 'fear', needVal: Math.round(body.fear), targetId: indoors?.id || null, doorId: null, ip: null, plan: 'hide_here' };
  }
  return null;
}

export function pickTier2Critical(ctx) {
  const { body, cfg, lc } = ctx;
  if (body.hp <= lc.hpCriticalAt) { const heal = buildHealGoal(ctx, 2, 100 - body.hp); if (heal) return heal; }
  const critT = body.thirst <= cfg.criticalAt;
  const critH = body.hunger <= cfg.criticalAt;
  if (!critT && !critH) return null;
  if (critT && (!critH || body.thirst <= body.hunger)) return buildDrinkGoal(ctx, 2, 100 - body.thirst);
  return buildEatGoal(ctx, 2, 100 - body.hunger);
}

export function pickTier3Safety(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, indoors, inShelterWin, isNight, threat, beingBitten } = ctx;
  if ((threat && threat.dist <= cfg.fleeDistM) || beingBitten) return null;

  if (inShelterWin && !indoors) {
    const sh = findRestTarget(body, world, curTile, isBlacklisted);
    if (sh && sh.ip && isReachable(world, curTile, sh.ip)) {
      return { tier: 3, name: 'shelter', score: 90, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: 'enter_shelter' };
    }
  }

  const activeRest = state.goal?.name === 'rest' && state.step === 'resting' && body.energy < cfg.restUntil;
  const proactiveThresh = (isNight || inShelterWin) ? cfg.restProactiveAtNight : cfg.restProactiveAt;
  if (body.energy < cfg.lowAt || activeRest || body.energy < proactiveThresh) {
    const val = Math.round(body.energy);
    const sh = findRestTarget(body, world, curTile, isBlacklisted);
    if (sh && (!sh.ip || isReachable(world, curTile, sh.ip))) {
      return { tier: 3, name: 'rest', score: 100 - body.energy, need: 'energy', needVal: val, targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: sh.insideNow ? 'rest_here' : 'enter_rest' };
    }
    if (body.energy < cfg.lowAt) {
      return breakOutGoal(world, curTile, indoors, 'energy', val, 100 - body.energy, 3) ||
        { tier: 3, name: 'explore', score: 100 - body.energy, need: 'energy', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
    }
  }

  if (inShelterWin && lc.closeShelterDoorAtNight && indoors) {
    const openDoor = getBuildingDoors(world, indoors.obj).find((d) => {
      if (isClosedDoor(d) || d.props?.locked || d.props?.state !== 'intact') return false;
      const t = world.getTime?.(); if (t && (body.doorCloseWaitUntil?.[d.id] ?? 0) > t.day * 24 + t.hourFloat) return false; // door blocked by a body recently: wait
      const ip = getTargetIp(world, d.id, ['exit']);
      return Boolean(ip && isReachable(world, curTile, ip));
    });
    if (openDoor) {
      return { tier: 3, name: 'shelter', score: 50, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: indoors.id, doorId: openDoor.id, ip: getTargetIp(world, openDoor.id, ['exit']), plan: 'close_shelter_door' };
    }
  }
  return null;
}

export function pickTier4Needs(ctx) {
  const { body, cfg, lc, state } = ctx;
  const cands = [];
  if (body.thirst < cfg.lowAt) cands.push(buildDrinkGoal(ctx, 4, 100 - body.thirst + 0.01));
  if (body.hunger < cfg.lowAt) cands.push(buildEatGoal(ctx, 4, 100 - body.hunger));
  if (body.hp < lc.hpLowAt) { const heal = buildHealGoal(ctx, 4, 100 - body.hp); if (heal) cands.push(heal); }
  if (!cands.length) return null;
  if (state.goal && state.goal.tier === 4 && state.step !== 'idle') {
    for (const c of cands) if (c.name === state.goal.name) c.score += cfg.commitBonus;
  }
  cands.sort((a, b) => b.score - a.score);
  return cands[0];
}

export function pickTier5Progress(ctx) {
  const { body, world, rng, curTile, cfg, lc, state, isBlacklisted, config, visitedSet, isGearSearched, indoors, indoorsBldgId, vc, armed, inShelterWin, isNight, aiHook } = ctx;
  if (typeof aiHook === 'function') { const aiGoal = aiHook(); if (aiGoal) return { ...aiGoal, tier: 5 }; }

  const cands = [];
  const phase = getDayPhase(world.getTime?.()?.day ?? 1, config);
  const pCfg = phase.cfg;
  const homeMem = body.memory ? (body.memory.recall('building', body).find((e) => world.getObject(e.id)?.tags?.includes(TAGS.HOME_BASE)) || null) : null;
  const tileSizeM = Math.max(1, Number(world.getMapInfo?.()?.tileSizeM ?? 2));
  const tripMultFor = (ip) => {
    if (!homeMem || !ip || phase.name !== 'settle') return 1.0;
    return Math.hypot(ip.tx - homeMem.x / tileSizeM, ip.tz - homeMem.z / tileSizeM) <= vc.nearbyTilesFromBase ? Number(pCfg.nearbyLootMult ?? 1.3) : Number(pCfg.longTripMult ?? 0.5);
  };

  if (indoors) {
    const sweepCand = findLookAroundCandidate(body, world, curTile, indoors, cfg, state, isBlacklisted, config, { getTargetIp, isReachable });
    if (sweepCand) cands.push({ ...sweepCand, tier: 5 });
  }
  if (inShelterWin && indoors) {
    return cands.length ? cands[0] : { tier: 5, name: 'shelter', score: 1, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: indoors.id, ip: null, plan: 'shelter_wait' };
  }

  const lastCalmRef = Math.max(Number.isFinite(state.lastFleeGameSec) ? state.lastFleeGameSec : -Infinity, Number.isFinite(state.lastThreatSeenSec) ? state.lastThreatSeenSec : -Infinity);
  const inFleeCalm = Number.isFinite(state.lastFleeGameSec) && (state.gameTimeSec - lastCalmRef) < cfg.fleeCalmSec;
  const blockNewLootAtNight = Boolean((isNight || inShelterWin) && vc.nightNoNewLoot);
  const isGuarded = (ip) => isTargetGuarded(body, world, ip, state.gameTimeSec, lc);
  const clockNow = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : state.gameTimeSec;

  if (!armed && !inFleeCalm) {
    const gear = findGearContainerTarget(body, world, curTile, isBlacklisted, visitedSet, isGearSearched, state, indoorsBldgId, config);
    if (gear && !(blockNewLootAtNight && gear.plan === 'gear_enter')) {
      const baseG = cfg.gearUpWish + (gear.prio === 0 ? (cfg.gearUpPriorityBonus ?? 10) : 0);
      cands.push({ tier: 5, name: 'gearUp', score: baseG * Math.max(1.0, tripMultFor(gear.ip)), need: 'weapon', needVal: 0, targetId: gear.id, ip: gear.ip, plan: gear.plan });
    } else if (!blockNewLootAtNight) {
      cands.push(breakOutGoal(world, curTile, indoors, 'weapon', 0, cfg.gearUpExploreWish ?? 29, 5) || { tier: 5, name: 'explore', score: cfg.gearUpExploreWish ?? 29, need: 'weapon', needVal: 0, targetId: null, ip: null, plan: 'explore', preferBuildings: true });
    }
  } else if (armed && !inFleeCalm && !blockNewLootAtNight) {
    const upg = findBestUpgradeTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, getTargetIp, indoorsBuildingId: indoorsBldgId, isGuarded });
    if (upg) cands.push({ tier: 5, name: 'upgradeGear', score: upg.score * tripMultFor(upg.ip), need: 'upgrade', needVal: Math.round(upg.rawGap), targetId: upg.id, ip: upg.ip, plan: upg.plan });
  }

  if (!inFleeCalm && !blockNewLootAtNight && (phase.name === 'expand' || body.countItem('food') < 1) && (body.countItem('food') < 2 || body.countItem('water_bottle') < 1)) {
    const ripeG = findGardenTarget(body, world, curTile, isBlacklisted, clockNow, config, { isCritical: false });
    const stock = ripeG || findFoodContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId, { isCritical: false });
    if (stock) cands.push({ tier: 5, name: 'eatFood', score: cfg.woodWish * Number(pCfg.foodWaterMult ?? 1.5), need: 'stock', needVal: body.countItem('food'), targetId: stock.id, ip: stock.ip, plan: stock.plan });
  }

  if (!inFleeCalm && !inShelterWin && !isNight) {
    const gCfg = resolveGardenConfig(config);
    const tend = findTendGardenTarget(body, world, curTile, isBlacklisted, clockNow, config);
    if (tend) cands.push({ tier: 5, name: 'tendGarden', score: gCfg.tendWish, need: 'garden', needVal: 0, targetId: tend.id, ip: tend.ip, plan: 'tend_garden' });
  }

  const woodQty = body.countItem('wood');
  const buildPhaseMult = armed ? Number(pCfg.barricadeWoodFenceMult ?? 1.0) : 1.0;
  if (!inFleeCalm && woodQty >= cfg.fenceWood) {
    const fTarget = findFenceBuildTarget(body, world, curTile, isBlacklisted);
    if (fTarget && !isGuarded(fTarget.ip)) cands.push({ tier: 5, name: 'buildFence', score: cfg.buildFenceWish * buildPhaseMult, need: 'wood', needVal: woodQty, targetId: fTarget.baseId, fenceTile: fTarget.tile, fenceKey: fTarget.key, ip: fTarget.ip, plan: 'build_fence' });
  }
  if (!inFleeCalm && woodQty < cfg.woodTarget) {
    const tree = findTreeTarget(body, world, curTile, isBlacklisted, config, state);
    if (tree) cands.push({ tier: 5, name: 'gatherWood', score: cfg.woodWish * buildPhaseMult, need: 'wood', needVal: woodQty, targetId: tree.id, ip: tree.ip, plan: 'chop' });
  }

  cands.push(breakOutGoal(world, curTile, indoors, 'explore', state.visited.length, cfg.exploreBase, 5) || { tier: 5, name: 'explore', score: cfg.exploreBase, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false });

  if (state.goal && state.goal.tier === 5 && state.step !== 'idle') {
    for (const c of cands) if (c.name === state.goal.name) c.score += cfg.commitBonus;
  }
  let bestScore = -Infinity;
  for (const c of cands) if (c.score > bestScore) bestScore = c.score;
  const tied = cands.filter((c) => Math.abs(c.score - bestScore) < 1e-6);
  return tied.length > 1 && rng ? rng.pick(tied) : tied[0];
}

const TIERS = [pickTier1Danger, pickTier2Critical, pickTier3Safety, pickTier4Needs, pickTier5Progress];

export function pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config = null, visitedSet = null, isGearSearched = null, aiHook = null) {
  const lc = cfg?.ladder || resolveLadderConfig(config); const vc = resolveValuesConfig(config);
  const curTile = body.getTile(world); const indoors = findIndoorsBuilding(body, world, curTile);
  const bestWpnId = getBestWeaponId(body, config); const armed = bestWpnId !== null;
  const gunArmed = hasGunWithAmmo(body, config);
  const wpnSpec = bestWpnId ? getWeaponsTable(config)[bestWpnId] : null;
  const usefulWeapon = armed && Number(vc.base[bestWpnId] ?? 0) >= cfg.fightMinWeaponValue;
  const gunRangeM = gunArmed ? Number(wpnSpec?.rangeM ?? cfg.fightDistM) : 0;
  const effFightDistM = gunArmed ? Math.max(cfg.fightDistM, gunRangeM) : cfg.fightDistM;

  const nearbyZombies = getNearbyRememberedZombies(body, Math.max(cfg.fleeDistM, effFightDistM), state.gameTimeSec, lc.threatFreshSec);
  const threat = nearbyZombies.length ? nearbyZombies[0] : null;
  const dangerProbe = getRecentZombieDanger(body, lc.dangerClearM, state.gameTimeSec, lc.threatFreshSec);
  if (dangerProbe.detected) {
    const ts = Number.isFinite(dangerProbe.latestAt) ? dangerProbe.latestAt : state.gameTimeSec;
    if (!Number.isFinite(state.lastDangerSeenSec) || ts > state.lastDangerSeenSec) state.lastDangerSeenSec = ts;
  }
  const dangerHeld = Number.isFinite(state.lastDangerSeenSec) && (state.gameTimeSec - state.lastDangerSeenSec) < lc.dangerClearSec;
  const biteReachM = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
  const recentlyBitten = Number.isFinite(state.lastBittenGameSec) && (state.gameTimeSec - state.lastBittenGameSec) <= cfg.fightWhenBittenSec;
  const beingBitten = Boolean((threat && (recentlyBitten || threat.dist <= biteReachM)) || state._justBittenThisTick);

  const ctx = {
    body, world, rng, curTile, cfg, lc, vc, state, isBlacklisted, config, visitedSet, isGearSearched, aiHook,
    indoors, indoorsBldgId: indoors?.obj?.id || null, armed, usefulWeapon, gunArmed, gunRangeM, threat, nearbyZombies, beingBitten, dangerHeld,
    isNight: Boolean(world.getTime?.()?.isNight), inShelterWin: isInShelterWindow(world, cfg, config),
  };
  for (const pickTier of TIERS) { const picked = pickTier(ctx); if (picked) return picked; }
  return { tier: 5, name: 'explore', score: 1, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false };
}
