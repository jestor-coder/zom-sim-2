// === GOAL_LADDER ===
// Fixed 5-tier survivor priority ladder:
//   T1 Danger -> T2 Critical Needs -> T3 Safety & Rest -> T4 Normal Needs -> T5 Progress (AI / L4)
// A higher tier ALWAYS preempts a lower tier; scores only rank siblings within the same tier.
// Zero Three.js, zero DOM, zero window.

import { isClosedDoor } from '../world/worldIndex.js';
import { hasGunWithAmmo, getBestWeaponId, getWeaponsTable } from './equip.js';
import { findSeenWindowToBarricade } from './buildFence.js';
import { findEscapeOtherExit } from './escapeExit.js';
import { resolveValuesConfig } from './itemValue.js';
import { findLookAroundCandidate, isBuildingSwept, hasZombieWithinSafeM } from './lookAround.js';
import { pickProjectGoal } from './projects.js';
import { isCommitted, isGoalPathUsingDoor } from './goalCommit.js';
import {
  getTargetIp, isReachable, findWaterTarget, findFoodContainerTarget,
  findWaterContainerTarget, findGardenTarget, findBandageContainerTarget,
  findIndoorsBuilding, getBuildingDoors,
  getNearbyRememberedZombies, getRecentZombieDanger, isHideSafeToBreak, canCloseDoor, findRestTarget,
  isFleeSpotOk, findFleeShelterTarget, pickFleeAwayTile, breakOutGoal,
} from './targetFinders.js';

export function resolveLadderConfig(config = null) {
  const l = config?.brain?.ladder || {};
  return {
    hideSafeSweep: l.hideSafeSweep !== undefined ? Boolean(l.hideSafeSweep) : true,
    gunCloseKeepFightM: Math.max(1, Number(l.gunCloseKeepFightM ?? 3.5)),
    closeShelterDoorAtNight: l.closeShelterDoorAtNight !== undefined ? Boolean(l.closeShelterDoorAtNight) : true,
    dangerClearM: Math.max(5, Number(l.dangerClearM ?? 25)),
    dangerClearSec: Math.max(5, Number(l.dangerClearSec ?? 300)),
    threatFreshSec: Math.max(5, Number(l.threatFreshSec ?? 300)),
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
    fleeMaxMoveRealSec: Math.max(1, Number(l.fleeMaxMoveRealSec ?? 8)),
    fleeStuckRealSec: Math.max(0.5, Number(l.fleeStuckRealSec ?? 1.5)),
    staleT1Sec: Math.max(10, Number(l.staleT1Sec ?? (Math.max(5, Number(l.dangerClearSec ?? 300)) + 30))),
    commitMinTicks: Math.max(1, Math.floor(Number(l.commitMinTicks ?? 10))),
    commitInterruptM: Math.max(2, Number(l.commitInterruptM ?? 12)),
    indoorDangerKeepM: Math.max(4, Number(l.indoorDangerKeepM ?? 20)),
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
  const bo = breakOutGoal(world, curTile, indoors, 'thirst', val, score, tier);
  if (bo) return bo;
  if (tier === 4 && ctx.inShelterWin && indoors) return null;
  return { tier, name: 'explore', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
}

function buildEatGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state, indoors, indoorsBldgId } = ctx;
  const val = Math.round(body.hunger); const isCritical = tier === 2;
  if (body.hasItem('food', 1)) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'eat' };
  const cont = findFoodContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId, { isCritical });
  const nowSec = Math.max(typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0, Number(state?.gameTimeSec ?? 0));
  const garden = findGardenTarget(body, world, curTile, isBlacklisted, nowSec, config, { isCritical });
  if (garden && (!cont || cont.plan === 'food_enter' || cont.searched || (Number.isFinite(garden.dist) && Number.isFinite(cont.dist) && garden.dist <= cont.dist))) {
    return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: garden.id, ip: garden.ip, plan: 'harvest_garden' };
  }
  if (cont) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: cont.id, ip: cont.ip, plan: cont.plan };
  const bo = breakOutGoal(world, curTile, indoors, 'hunger', val, score, tier);
  if (bo) return bo;
  if (tier === 4 && ctx.inShelterWin && indoors) return null;
  return { tier, name: 'explore', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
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
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, indoorsClosed, threat, nearbyZombies, armed, usefulWeapon, gunArmed, gunRangeM, beingBitten, dangerHeld } = ctx;
  const canHoldT1 = !indoorsClosed || state.goal?.tier === 1;
  if (!threat && !beingBitten && !(dangerHeld && canHoldT1)) return null;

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

  if (indoors && threat && threat.dist <= cfg.escapeDoorThreatM) {
    const keepEsc = (state.goal?.name === 'flee' && state.step === 'moving' && state.goal.ip &&
      (state.goal.plan === 'flee_escape_door' || state.goal.plan === 'flee_escape_window') && isReachable(world, curTile, state.goal.ip)) ? state.goal : null;
    const escExit = keepEsc || findEscapeOtherExit(body, world, curTile, indoors, threat, cfg, isBlacklisted, { getBuildingDoors, isReachable });
    if (escExit && isReachable(world, curTile, escExit.ip)) return { ...escExit, tier: 1, name: 'flee', score: Math.max(body.fear, 15), need: 'fear', needVal: Math.round(body.fear) };
  }

  if (indoors && (!threat || threat.dist > lc.gunCloseKeepFightM)) {
    const hideBreakAt = Number(cfg.hideBreakNeedAt ?? cfg.criticalAt ?? 10);
    const critNoCarry = (body.thirst <= hideBreakAt && !body.hasItem('water_bottle', 1)) || (body.hunger <= hideBreakAt && !body.hasItem('food', 1));
    if (critNoCarry && isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config)) return null;

    const doors = getBuildingDoors(world, indoors.obj);
    const openDoor = doors.find((d) => canCloseDoor(body, world, d.id) && (() => { const ip = getTargetIp(world, d.id, ['exit']); return Boolean(ip && isReachable(world, curTile, ip)); })());
    const closedDoor = doors.find((d) => {
      if (!isClosedDoor(d) || d.props?.locked || d.props?.state !== 'intact') return false;
      const ip = getTargetIp(world, d.id, ['exit']);
      return Boolean(ip && isReachable(world, curTile, ip));
    });

    if (lc.hideSafeSweep && !openDoor && !threat && indoors.obj?.id &&
        !isBuildingSwept(body, state, indoors.obj.id) &&
        !hasZombieWithinSafeM(body, ctx.vc.lookAroundSafeM, state.gameTimeSec, lc.dangerClearSec) &&
        body.hunger >= cfg.lowAt && body.thirst >= cfg.lowAt && body.energy >= cfg.lowAt) return null;

    const activeDanger = Boolean(threat || dangerHeld);
    // Never barricade a building's ONLY door (prevents locking teammates outside)
    const wantBarricade = Boolean(doors.length > 1 && closedDoor && activeDanger && body.countItem('wood') >= cfg.barricadeWood);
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

    const shelter = findFleeShelterTarget(body, world, curTile, threat, isBlacklisted, state, config);
    if (shelter) return { tier: 1, name: 'flee', score: Math.max(body.fear, 15), need: 'fear', needVal: Math.round(body.fear), targetId: shelter.id, doorId: shelter.doorId, ip: shelter.ip, plan: 'flee_shelter' };
    const awayTile = pickFleeAwayTile(body, world, threat);
    if (awayTile) return { tier: 1, name: 'flee', score: Math.max(body.fear, 15), need: 'fear', needVal: Math.round(body.fear), targetId: null, doorId: null, ip: awayTile, plan: 'flee_away' };
    if (armed && threat.dist <= cfg.fightDistM && body.hp > cfg.fleeHp) {
      return { tier: 1, name: 'fight', score: 80, need: 'cornered', needVal: Math.round(threat.dist), targetId: threat.id, ip: null, plan: 'fight' };
    }
    return { tier: 1, name: 'hide', score: Math.max(10, body.fear), need: 'fear', needVal: Math.round(body.fear), targetId: indoors?.id || null, doorId: null, ip: null, plan: 'hide_here' };
  }
  if (!indoors && dangerHeld && state.goal?.tier === 1 && state.goal.name === 'flee' && state.step === 'moving' && state.goal.ip && isReachable(world, curTile, state.goal.ip)) {
    return { ...state.goal, tier: 1, score: Math.max(body.fear, 15), needVal: Math.round(body.fear) };
  }
  return null;
}

export function pickTier2Critical(ctx) {
  const { body, cfg, lc } = ctx;
  const critT = body.thirst <= cfg.criticalAt;
  const critH = body.hunger <= cfg.criticalAt;
  const hasHealItem = body.countItem('bandage') > 0 || body.countItem('medkit') > 0;
  if (body.hp <= lc.hpCriticalAt && (hasHealItem || (!critT && !critH))) { const heal = buildHealGoal(ctx, 2, 100 - body.hp); if (heal) return heal; } // critical thirst/hunger first unless a heal item is in the bag
  if (!critT && !critH) return null;
  if (critT && (!critH || body.thirst <= body.hunger)) return buildDrinkGoal(ctx, 2, 100 - body.thirst);
  return buildEatGoal(ctx, 2, 100 - body.hunger);
}

export function pickTier3Safety(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, inShelterWin, isNight, threat, beingBitten } = ctx;
  if ((threat && threat.dist <= cfg.fleeDistM) || beingBitten) return null;
  const committedT4 = isCommitted(state, body, ctx, cfg) && state.goal?.tier === 4;

  if (inShelterWin && !indoors && !committedT4) {
    const sh = findRestTarget(body, world, curTile, isBlacklisted, state, config);
    if (sh && sh.ip && isReachable(world, curTile, sh.ip)) {
      return { tier: 3, name: 'shelter', score: 90, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: 'enter_shelter' };
    }
  }

  const activeRest = state.goal?.name === 'rest' && state.step === 'resting' && body.energy < cfg.restUntil;
  const proactiveThresh = (isNight || inShelterWin) ? cfg.restProactiveAtNight : cfg.restProactiveAt;
  if (body.energy < cfg.lowAt || activeRest || (!committedT4 && body.energy < proactiveThresh)) {
    const val = Math.round(body.energy);
    const sh = findRestTarget(body, world, curTile, isBlacklisted, state, config);
    if (sh && (!sh.ip || isReachable(world, curTile, sh.ip))) {
      return { tier: 3, name: 'rest', score: 100 - body.energy, need: 'energy', needVal: val, targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: sh.insideNow ? 'rest_here' : 'enter_rest' };
    }
    if (body.energy < cfg.lowAt) {
      return breakOutGoal(world, curTile, indoors, 'energy', val, 100 - body.energy, 3) ||
        { tier: 3, name: 'explore', score: 100 - body.energy, need: 'energy', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
    }
  }

  if (inShelterWin && lc.closeShelterDoorAtNight && indoors && !committedT4) {
    const openDoor = getBuildingDoors(world, indoors.obj).find((d) => {
      if (!canCloseDoor(body, world, d.id)) return false; // shared door-close check (skips doorCloseWaitUntil)
      if (isGoalPathUsingDoor(body, d)) return false;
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
  if (body.thirst < cfg.lowAt) { const g = buildDrinkGoal(ctx, 4, 100 - body.thirst + 0.01); if (g) cands.push(g); }
  if (body.hunger < cfg.lowAt) { const g = buildEatGoal(ctx, 4, 100 - body.hunger); if (g) cands.push(g); }
  if (body.hp < lc.hpLowAt) { const heal = buildHealGoal(ctx, 4, 100 - body.hp); if (heal) cands.push(heal); }
  if (!cands.length) return null;
  if (state.goal && state.goal.tier === 4 && state.step !== 'idle') {
    for (const c of cands) if (c.name === state.goal.name) c.score += cfg.commitBonus;
  }
  cands.sort((a, b) => b.score - a.score);
  return cands[0];
}

export function pickTier5Progress(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, vc, inShelterWin, isNight } = ctx;
  if (indoors) {
    const sweepCand = findLookAroundCandidate(body, world, curTile, indoors, cfg, state, isBlacklisted, config, { getTargetIp, isReachable });
    if (sweepCand) return { ...sweepCand, tier: 5 };
  }
  if (inShelterWin && indoors) {
    return { tier: 5, name: 'shelter', score: 1, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: indoors.id, ip: null, plan: 'shelter_wait' };
  }
  const lastCalmRef = Math.max(Number.isFinite(state.lastFleeGameSec) ? state.lastFleeGameSec : -Infinity, Number.isFinite(state.lastThreatSeenSec) ? state.lastThreatSeenSec : -Infinity);
  const inFleeCalm = Number.isFinite(state.lastFleeGameSec) && (state.gameTimeSec - lastCalmRef) < cfg.fleeCalmSec;
  const blockNewLootAtNight = Boolean((isNight || inShelterWin) && vc.nightNoNewLoot);
  const zOutsideRecent = Boolean(indoors && inFleeCalm && hasZombieWithinSafeM(body, cfg.fleeDistM, state.gameTimeSec, cfg.fleeCalmSec));
  const projectGoal = pickProjectGoal({ ...ctx, inFleeCalm, blockNewLootAtNight });
  if (zOutsideRecent && projectGoal && projectGoal.plan !== 'home_barricade_window' && projectGoal.plan !== 'home_barricade_door' && projectGoal.plan !== 'look_around_scan') {
    return { tier: 5, name: 'shelter', score: 1, need: 'calm', needVal: Math.round(body.fear), targetId: indoors.id, ip: null, plan: 'shelter_wait' };
  }
  return projectGoal;
}
const TIERS = [pickTier1Danger, pickTier2Critical, pickTier3Safety, pickTier4Needs, pickTier5Progress];

export function isIndoorsDoorClosed(world, indoors) {
  if (!world || !indoors?.obj) return false;
  const doors = getBuildingDoors(world, indoors.obj);
  return doors.length > 0 && doors.every((d) => isClosedDoor(d) || d.props?.locked || d.props?.state === 'barricaded' || d.props?.boarded);
}

export function isIndoorNearThreat(body, world, z, cfg) {
  if (!z || !Number.isFinite(z.dist) || z.dist > cfg.fleeDistM) return false;
  if (z.dist <= cfg.escapeDoorThreatM) return true;
  return Boolean(typeof world?.hasLineOfSight === 'function' && world.hasLineOfSight({ x: body.x, z: body.z }, { x: z.x, z: z.z }));
}

export function pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config = null, visitedSet = null, isGearSearched = null, aiHook = null, botLog = null) {
  const lc = cfg?.ladder || resolveLadderConfig(config); const vc = resolveValuesConfig(config);
  const curTile = body.getTile(world); const indoors = findIndoorsBuilding(body, world, curTile);
  const indoorsClosed = isIndoorsDoorClosed(world, indoors);
  const bestWpnId = getBestWeaponId(body, config); const armed = bestWpnId !== null;
  const gunArmed = hasGunWithAmmo(body, config);
  const wpnSpec = bestWpnId ? getWeaponsTable(config)[bestWpnId] : null;
  const usefulWeapon = armed && Number(vc.base[bestWpnId] ?? 0) >= cfg.fightMinWeaponValue;
  const gunRangeM = gunArmed ? Number(wpnSpec?.rangeM ?? cfg.fightDistM) : 0;
  const effFightDistM = gunArmed ? Math.max(cfg.fightDistM, gunRangeM) : cfg.fightDistM;

  const rawNearby = getNearbyRememberedZombies(body, Math.max(cfg.fleeDistM, effFightDistM), state.gameTimeSec, lc.threatFreshSec);
  const nearbyZombies = indoorsClosed ? rawNearby.filter((z) => isIndoorNearThreat(body, world, z, cfg)) : rawNearby;
  const threat = nearbyZombies.length ? nearbyZombies[0] : null;
  const dangerProbe = indoorsClosed
    ? getRecentZombieDanger(body, cfg.escapeDoorThreatM, state.gameTimeSec, lc.threatFreshSec)
    : getRecentZombieDanger(body, lc.dangerClearM, state.gameTimeSec, lc.threatFreshSec);
  const indoorDetected = indoorsClosed ? Boolean(threat || dangerProbe.detected) : dangerProbe.detected;
  if (indoorDetected) {
    const ts = Number.isFinite(threat?.seenAt) ? threat.seenAt : (Number.isFinite(dangerProbe.latestAt) ? dangerProbe.latestAt : state.gameTimeSec);
    if (!Number.isFinite(state.lastDangerSeenSec) || ts > state.lastDangerSeenSec) state.lastDangerSeenSec = ts;
  }
  const indoorKeepZ = indoorsClosed && getNearbyRememberedZombies(body, lc.indoorDangerKeepM, state.gameTimeSec, lc.threatFreshSec).length > 0;
  const dangerHeld = (!indoorsClosed || indoorKeepZ) && Number.isFinite(state.lastDangerSeenSec) && (state.gameTimeSec - state.lastDangerSeenSec) < lc.dangerClearSec;
  const biteReachM = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
  const recentlyBitten = Number.isFinite(state.lastBittenGameSec) && (state.gameTimeSec - state.lastBittenGameSec) <= cfg.fightWhenBittenSec;
  const beingBitten = Boolean((threat && (recentlyBitten || threat.dist <= biteReachM)) || state._justBittenThisTick);

  const ctx = {
    body, world, rng, curTile, cfg, lc, vc, state, isBlacklisted, config, visitedSet, isGearSearched, aiHook: null, botLog,
    indoors, indoorsClosed, indoorsBldgId: indoors?.obj?.id || null, armed, usefulWeapon, gunArmed, gunRangeM, threat, nearbyZombies, beingBitten, dangerHeld,
    isNight: Boolean(world.getTime?.()?.isNight), inShelterWin: isInShelterWindow(world, cfg, config),
  };
  for (const pickTier of TIERS) { const picked = pickTier(ctx); if (picked) return picked; }
  return { tier: 5, name: 'explore', score: 1, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false };
}
