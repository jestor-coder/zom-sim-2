// === GOAL_LADDER ===
// Fixed 5-tier survivor priority ladder (B17):
//   T1 Danger (N1) -> T2 Critical Needs (B22) -> T3 Safety & Rest (B24-B26)
//   -> T4 Normal Needs (B23) -> T5 Current Plan Step (N3).
// Fear is never used in any ladder score (L12). Zero Three.js, zero DOM, zero window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';
import { hasGunWithAmmo, getBestWeaponId, getWeaponsTable, getArmourReduction } from './equip.js';
import { findSeenWindowToBarricade } from './buildFence.js';
import { findEscapeOtherExit } from './escapeExit.js';
import { resolveValuesConfig } from './itemValue.js';
import { pickProjectGoal } from './projects.js';
import { isRunningNeedErrand } from './goalCommit.js';
import { evaluateDanger, resolveDangerConfig, isDangerClockRunning, isIndoorChaseWaitActive } from './dangerModel.js';
import { isOutdoorPlanStep } from './fallbackPlan.js';
import { isHelipadWindowActive } from '../endgame/helicopter.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { findSameBuildingSupply, isNeedCommitBlocked, getCriticalNeedKind, resolveNeedCommitConfig } from './needCommit.js';
import { findAntibioticsTarget } from './infection.js';
import { findCriticalKnownWaterTarget } from './thirstHelper.js';
import { buildGoalFromAiCommitment, failAiCommitment, computeExpectedPassiveDrain } from './aiDecision.js';
import { resolveEffectiveFleeHp } from './aiPlaceTarget.js';
import {
  getTargetIp, isReachable, findWaterTarget, findFoodContainerTarget,
  findWaterContainerTarget, findGardenTarget, findBandageContainerTarget,
  findIndoorsBuilding, getBuildingDoors, isHideSafeToBreak, canCloseDoor,
  findRestTarget, isFleeSpotOk, findFleeShelterTarget, pickFleeAwayTile, breakOutGoal,
} from './targetFinders.js';
export function resolveLadderConfig(config = null) {
  const l = config?.brain?.ladder || {};
  return {
    gunCloseKeepFightM: Math.max(1, Number(l.gunCloseKeepFightM ?? 3.5)), closeShelterDoorAtNight: l.closeShelterDoorAtNight !== undefined ? Boolean(l.closeShelterDoorAtNight) : true,
    hpCriticalAt: Math.max(1, Number(l.hpCriticalAt ?? 25)), hpLowAt: Math.max(10, Number(l.hpLowAt ?? 60)),
    shelterHour: Math.max(0, Math.min(23.9, Number(l.shelterHour ?? 19))), shelterLeadHours: Math.max(0, Number(l.shelterLeadHours ?? 1)),
    maxTierSwitchesPerHour: Math.max(1, Math.floor(Number(l.maxTierSwitchesPerHour ?? 6))), guardedTargetM: Math.max(2, Number(l.guardedTargetM ?? 12)), commitMinTicks: Math.max(1, Math.floor(Number(l.commitMinTicks ?? 10))),
  };
}
// === B25 / L11: BODY HARD GUARD "HOME BY DARK" (19:00 to dawn; 18:00 lead lives in fallbackPlan.js) ===
export function isInShelterWindow(world, cfg, config = null) {
  const t = world?.getTime?.();
  if (!t) return false;
  const lc = cfg?.ladder || resolveLadderConfig(config);
  const hourFloat = Number.isFinite(t.hourFloat) ? t.hourFloat : (Number(t.hour ?? 8) + Number(t.minute ?? 0) / 60);
  const dawn = Number(config?.time?.dawn ?? 6);
  return Boolean(t.isNight || hourFloat >= lc.shelterHour || hourFloat < dawn);
}
function buildDrinkGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state, indoors, indoorsBldgId, vc } = ctx;
  const val = Math.round(body.thirst); const isCritical = tier === 2;
  if (body.hasItem('water_bottle', 1)) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'drink' };
  const inSup = indoorsBldgId ? findSameBuildingSupply(body, world, curTile, indoorsBldgId, 'water_bottle', isBlacklisted, state) : null;
  if (inSup) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: inSup.id, buildingId: indoorsBldgId, ip: inSup.ip, plan: 'search_drink' };
  const hasBottle = body.hasItem('empty_bottle', 1);
  const ws = (hasBottle || vc.drinkDirectFromSource) ? findWaterTarget(body, world, curTile, isBlacklisted, config, state, { isCritical }) : null;
  if (ws) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: ws.id, ip: ws.ip, plan: hasBottle ? 'fill_drink' : 'drink_source' };
  const wCont = findWaterContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId, { isCritical });
  if (wCont) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: wCont.id, ip: wCont.ip, plan: wCont.plan };
  const knownW = isCritical ? findCriticalKnownWaterTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId) : null;
  if (knownW) return { tier, name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: knownW.id, buildingId: knownW.buildingId, ip: knownW.ip, plan: knownW.plan };
  const bo = breakOutGoal(world, curTile, indoors, 'thirst', val, score, tier);
  if (bo) return bo;
  if (tier === 4 && ctx.inShelterWin && indoors) return null;
  return { tier, name: 'explore', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
}
// === BUILD_EAT_GOAL (A11: ripe garden only if <= food target dist + 10 m) ===
function buildEatGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state, indoors, indoorsBldgId } = ctx;
  const val = Math.round(body.hunger); const isCritical = tier === 2;
  if (body.hasItem('food', 1)) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'eat' };
  const inSup = indoorsBldgId ? findSameBuildingSupply(body, world, curTile, indoorsBldgId, 'food', isBlacklisted, state) : null;
  if (inSup) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: inSup.id, buildingId: indoorsBldgId, ip: inSup.ip, plan: 'search_eat' };
  const cont = findFoodContainerTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId, { isCritical });
  const nowSec = Math.max(typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0, Number(state?.gameTimeSec ?? 0));
  const garden = findGardenTarget(body, world, curTile, isBlacklisted, nowSec, config, { isCritical }, state);
  if (garden && (!cont || !Number.isFinite(cont.dist) || garden.dist <= cont.dist + 10)) {
    return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: garden.id, ip: garden.ip, plan: 'harvest_garden' };
  }
  if (cont) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: cont.id, ip: cont.ip, plan: cont.plan };
  const bo = breakOutGoal(world, curTile, indoors, 'hunger', val, score, tier);
  if (bo) return bo;
  if (tier === 4 && ctx.inShelterWin && indoors) return null;
  return { tier, name: 'explore', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
}
function buildHealGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state } = ctx, val = Math.round(body.hp);
  if (body.hasItem('medkit', 1)) return { tier, name: 'heal', score, need: 'hp', needVal: val, targetId: null, ip: null, plan: 'use_medkit' };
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
// === TIER 1: DANGER (owned by dangerModel.js; always returns a T1 goal while inDanger) ===
export function pickTier1Danger(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, danger, armed, usefulWeapon, gunArmed, gunRangeM, beingBitten } = ctx;
  if (!danger || !danger.inDanger) return null;
  const threat = danger.threat;
  const nearbyZombies = danger.nearbyZombies || [];
  const dVal = threat ? Math.round(threat.dist) : 0;
  // 1. B18: Fight when armed and in range (never melee 3+ pack or close-range <=5m 3+ pack)
  const closePack = nearbyZombies.filter((z) => z.dist <= 12).length;
  const meleeCountOk = nearbyZombies.length <= Math.min(2, (beingBitten ? cfg.maxZombiesToFight : cfg.meleeFightMaxZombies) + (getArmourReduction(body, config) > 0 ? 1 : 0)) && closePack < 3;
  const gunCountOk = (threat && threat.dist > 5.0) || beingBitten || nearbyZombies.length <= cfg.gunFightMaxZombies || (closePack < 3 && threat && threat.dist <= lc.gunCloseKeepFightM);
  const effFleeHp = resolveEffectiveFleeHp(state, cfg, config);
  const isAiMode = state?.projects?.planSource === 'ai';
  if (isAiMode && body.hp <= effFleeHp) state.disengagingFromCombat = true;
  const disengaging = Boolean(isAiMode && state?.disengagingFromCombat);
  const hpOkForFight = !disengaging && (body.hp > effFleeHp || (gunArmed && (beingBitten || (threat && threat.dist <= lc.gunCloseKeepFightM))));
  const inFightRange = Boolean(threat && (threat.dist <= cfg.fightDistM || (gunArmed && threat.dist <= gunRangeM && (threat.dist <= cfg.fleeDistM || world.hasLineOfSight({ x: body.x, z: body.z }, { x: threat.x, z: threat.z })))));
  const fpIn = indoors?.obj?.footprint, tTile = threat ? world.worldToTile(threat.x, threat.z) : null;
  const sameBldgThreat = Boolean(fpIn && tTile && tTile.tx > fpIn.tx && tTile.tx < fpIn.tx + fpIn.w - 1 && tTile.tz > fpIn.tz && tTile.tz < fpIn.tz + fpIn.d - 1);
  const stayCapped = Boolean(indoors && (state?.shelterStayCapped || (ctx.isDaytime && Number(state?.dayWaitSec || 0) >= Number(ctx.dCfg?.chaseWaitDayCapSec ?? 6900))));
  const lockedDoorHold = Boolean(ctx.indoorsClosed && !stayCapped && !sameBldgThreat && !gunArmed && !beingBitten && threat && threat.dist > lc.gunCloseKeepFightM);
  if (!lockedDoorHold && usefulWeapon && inFightRange && hpOkForFight && (gunArmed ? gunCountOk : meleeCountOk) &&
      canEngageTarget(body, world, curTile, threat, gunArmed)) {
    return { tier: 1, name: 'fight', score: 100 - threat.dist, need: beingBitten ? 'bitten' : 'zombie', needVal: dVal, targetId: threat.id, ip: null, plan: 'fight' };
  }
  // 2. B20 / P12: Running escape-exit sequence holds (not broken by hide)
  if (state.goal?.name === 'flee' && state.step === 'moving' && state.goal.ip &&
      (state.goal.plan === 'flee_escape_door' || state.goal.plan === 'flee_escape_window') &&
      isReachable(world, curTile, state.goal.ip)) {
    return { ...state.goal, tier: 1, score: 80, need: 'danger', needVal: dVal };
  }
  if (indoors && threat && threat.dist <= cfg.escapeDoorThreatM) {
    const escExit = findEscapeOtherExit(body, world, curTile, indoors, threat, cfg, isBlacklisted, { getBuildingDoors, isReachable });
    if (escExit && isReachable(world, curTile, escExit.ip)) {
      return { ...escExit, tier: 1, name: 'flee', score: 80, need: 'danger', needVal: dVal };
    }
  }
  // 3. B21 / N5 / P24 / P30: Hide indoors (critical need & shelter-cap always beat hiding)
  if (indoors && (!threat || threat.dist > lc.gunCloseKeepFightM)) {
    const hideBreakAt = Number(cfg.hideBreakNeedAt ?? cfg.criticalAt ?? 10), meleeNow = Boolean(beingBitten || (threat && threat.dist <= 2.5));
    if (!meleeNow && isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config) && ((body.thirst <= hideBreakAt && body.hasItem('water_bottle', 1)) || (body.hunger <= hideBreakAt && body.hasItem('food', 1)) || (body.infected && body.hasItem('antibiotics', 1)))) return null;
    const critT = body.thirst <= hideBreakAt && !body.hasItem('water_bottle', 1), critH = body.hunger <= hideBreakAt && !body.hasItem('food', 1);
    if (!meleeNow && isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config) && ctx.indoorsBldgId && ((critT && findSameBuildingSupply(body, world, curTile, ctx.indoorsBldgId, 'water_bottle', isBlacklisted, state)) || (critH && findSameBuildingSupply(body, world, curTile, ctx.indoorsBldgId, 'food', isBlacklisted, state)))) return null;
    if (!meleeNow && body.infected && !isNeedCommitBlocked(state, 'infection', state.gameTimeSec, config) && ((ctx.indoorsBldgId && findSameBuildingSupply(body, world, curTile, ctx.indoorsBldgId, 'antibiotics', isBlacklisted, state)) || isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config))) return null;
    const critOut = (critT && !isNeedCommitBlocked(state, 'thirst', state.gameTimeSec, config)) || (critH && !isNeedCommitBlocked(state, 'hunger', state.gameTimeSec, config));
    if (critOut && ((!meleeNow && Number(body.hp ?? 100) <= 85) || isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config))) return null;
    if (stayCapped) {
      const escCap = threat ? findEscapeOtherExit(body, world, curTile, indoors, threat, { ...cfg, escapeDoorThreatM: Math.max(cfg.escapeDoorThreatM, threat.dist + 2) }, isBlacklisted, { getBuildingDoors, isReachable }) : null;
      return (escCap && isReachable(world, curTile, escCap.ip)) ? { ...escCap, tier: 1, name: 'flee', score: 80, need: 'danger', needVal: dVal } : null;
    }
    const doors = getBuildingDoors(world, indoors.obj);
    const openDoor = doors.find((d) => canCloseDoor(body, world, d.id) && (() => { const ip = getTargetIp(world, d.id, ['exit']); return Boolean(ip && isReachable(world, curTile, ip)); })());
    const closedDoor = doors.find((d) => {
      if (!isClosedDoor(d) || d.props?.locked || d.props?.state !== 'intact') return false;
      const ip = getTargetIp(world, d.id, ['exit']);
      return Boolean(ip && isReachable(world, curTile, ip));
    });
    // KEEP 8 / P30: never barricade a building's only door
    const wantBarricade = Boolean(doors.length > 1 && closedDoor && body.countItem('wood') >= cfg.barricadeWood);
    const seenWin = (!openDoor && !wantBarricade && body.countItem('wood') >= cfg.barricadeWood)
      ? findSeenWindowToBarricade(body, world, curTile, indoors.obj?.id, isBlacklisted) : null;
    const actDoor = openDoor || (wantBarricade ? closedDoor : null);
    const actIp = seenWin ? seenWin.ip : (actDoor ? getTargetIp(world, actDoor.id, ['exit']) : null);
    const ipOk = !actIp || isReachable(world, curTile, actIp);
    return {
      tier: 1, name: 'hide', score: 60, need: 'danger', needVal: dVal,
      targetId: seenWin ? seenWin.id : indoors.id, doorId: actDoor?.id || doors[0]?.id || null,
      windowId: seenWin ? seenWin.id : null, ip: ipOk ? actIp : null,
      plan: (openDoor && ipOk) ? 'hide_close' : ((wantBarricade && ipOk) ? 'hide_barricade' : ((seenWin && ipOk) ? 'hide_barricade_window' : 'hide_here')),
    };
  }
  // 4. B19 / P9 / P11 / P13 / FIX B: Flee outdoors (keep shelter target until arrival/stuck/blocked; never hop doors)
  if (state.goal?.name === 'flee' && state.step === 'moving' && state.goal.ip && isReachable(world, curTile, state.goal.ip)) {
    if (state.goal.plan === 'flee_shelter') {
      const dObj = state.goal.doorId ? world.getObject(state.goal.doorId) : null;
      const doorUsable = !dObj || (!dObj.props?.locked && dObj.props?.state !== 'barricaded' && !dObj.props?.boarded);
      const ipW = world.tileToWorldCenter(state.goal.ip.tx, state.goal.ip.tz);
      const zombieOnDoor = Boolean(threat && Math.hypot(ipW.x - threat.x, ipW.z - threat.z) < 1.5);
      if (doorUsable && !zombieOnDoor) return { ...state.goal, tier: 1, score: 70, need: 'danger', needVal: dVal };
    } else if (!threat || isFleeSpotOk(body, world, threat, state.goal.ip)) {
      return { ...state.goal, tier: 1, score: 70, need: 'danger', needVal: dVal };
    }
  }
  const shelter = findFleeShelterTarget(body, world, curTile, threat, isBlacklisted, state, config);
  if (shelter) return { tier: 1, name: 'flee', score: 70, need: 'danger', needVal: dVal, targetId: shelter.id, doorId: shelter.doorId, ip: shelter.ip, plan: 'flee_shelter' };
  const fleeRef = nearbyZombies.length >= 2 ? { x: nearbyZombies.reduce((s, z) => s + z.x, 0) / nearbyZombies.length, z: nearbyZombies.reduce((s, z) => s + z.z, 0) / nearbyZombies.length } : threat;
  const awayTile = pickFleeAwayTile(body, world, fleeRef);
  if (awayTile) return { tier: 1, name: 'flee', score: 70, need: 'danger', needVal: dVal, targetId: null, doorId: null, ip: awayTile, plan: 'flee_away' };
  if (!disengaging && armed && closePack < 3 && threat && threat.dist <= cfg.fightDistM && body.hp > effFleeHp) return { tier: 1, name: 'fight', score: 80, need: 'cornered', needVal: dVal, targetId: threat.id, ip: null, plan: 'fight' };
  return stayCapped ? null : { tier: 1, name: 'hide', score: 50, need: 'danger', needVal: dVal, targetId: indoors?.id || null, doorId: null, ip: null, plan: 'hide_here' };
}
// === TIER 2: CRITICAL NEEDS (B22 / P33 / KEEP fix 4; Fix 3 skips outdoor exit while chaser cooldown holds) ===
export function pickTier2Critical(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoorsClosed, indoorsBldgId } = ctx;
  const critT = body.thirst <= cfg.criticalAt, critH = body.hunger <= cfg.criticalAt;
  const okOut = (g, need) => (g && !(indoorsClosed && !state?.shelterStayCapped && isNeedCommitBlocked(state, need, state.gameTimeSec, config) && isOutdoorPlanStep(g, ctx)) ? g : null);
  if (body.infected) {
    if (body.hasItem('antibiotics', 1)) return { tier: 2, name: 'cureInfection', score: 105, need: 'infection', needVal: Math.round(body.infectionProgress || 0), targetId: null, ip: null, plan: 'use_antibiotics' };
    if (!critT && !critH) { const abx = findAntibioticsTarget(body, world, curTile, isBlacklisted, state, config, indoorsBldgId); const ag = abx ? okOut({ tier: 2, name: 'cureInfection', score: 98, need: 'infection', needVal: Math.round(body.infectionProgress || 0), targetId: abx.id, buildingId: abx.buildingId || null, ip: abx.ip, plan: abx.plan }, 'infection') : null; if (ag) return ag; }
  }
  const hasHealItem = body.countItem('bandage') > 0 || body.countItem('medkit') > 0;
  if ((body.hp <= lc.hpCriticalAt || (body.hp < 30 && hasHealItem)) && (hasHealItem || (!critT && !critH))) { const heal = buildHealGoal(ctx, 2, 100 - body.hp); if (heal) return heal; }
  if (!critT && !critH) return null;
  if (critT && (!critH || body.thirst <= body.hunger)) return okOut(buildDrinkGoal(ctx, 2, 100 - body.thirst), 'thirst') || (critH ? okOut(buildEatGoal(ctx, 2, 100 - body.hunger), 'hunger') : null);
  return okOut(buildEatGoal(ctx, 2, 100 - body.hunger), 'hunger') || (critT ? okOut(buildDrinkGoal(ctx, 2, 100 - body.thirst), 'thirst') : null);
}
// === TIER 3: SAFETY & REST (B24, B25 home-by-dark 19:00, B26 stationary night door, N5 errand hold) ===
export function pickTier3Safety(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, inShelterWin, isNight, danger } = ctx;
  if (danger?.inDanger) return null;
  if (isRunningNeedErrand(state, body)) return null; // N5 / P1: running T2/T4 errand finishes before T3 (400-tick cap)

  const isAiMode = state?.projects?.planSource === 'ai';
  const heliWin = isHelipadWindowActive(world, state, config) || Boolean(indoors && (state.goal?.projectId === 'raid_army' || state.goal?.projectId === 'raid_police'));
  if (!indoors && !heliWin && state.goal?.tier === 3 && state.step === 'moving' &&
      (state.goal.plan === 'enter_shelter' || state.goal.plan === 'enter_rest') &&
      state.goal.ip && isReachable(world, curTile, state.goal.ip)) {
    const gDoor = state.goal.doorId, gBldg = state.goal.targetId;
    const dObj = gDoor ? world.getObject(gDoor) : null;
    const doorOk = !dObj || (!dObj.props?.locked && dObj.props?.state !== 'barricaded' && !dObj.props?.boarded);
    const keepFor = state.goal.plan === 'enter_shelter' ? inShelterWin : (isAiMode ? body.energy <= 0 : (body.energy < ((isNight || inShelterWin) ? cfg.restProactiveAtNight : cfg.restProactiveAt)));
    if (keepFor && doorOk && !isAvoided(state, gBldg, state.gameTimeSec) && !isAvoided(state, gDoor, state.gameTimeSec) && !isGuardedByZombie(body, world, state.goal.ip, state.gameTimeSec, config).guarded) return state.goal;
  }
  if (inShelterWin && !indoors && !heliWin) {
    const sh = findRestTarget(body, world, curTile, isBlacklisted, state, config);
    if (sh && sh.ip && isReachable(world, curTile, sh.ip)) {
      return { tier: 3, name: 'shelter', score: 90, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: 'enter_shelter' };
    }
  }
  const activeRest = state.goal?.name === 'rest' && state.step === 'resting' && (state.goal.need === 'injury' ? body.hp < 45 : body.energy < cfg.restUntil);
  const needHpRest = !isAiMode && !body.infected && body.hunger > 40 && body.thirst > 40 && (body.hp < 30 || (state.goal?.need === 'injury' && state.step === 'resting' && body.hp < 45));
  const proactiveThresh = (isNight || inShelterWin) ? cfg.restProactiveAtNight : cfg.restProactiveAt;
  const needEnergyRest = isAiMode ? (body.energy <= 0 || activeRest) : (body.energy < cfg.lowAt || activeRest || body.energy < proactiveThresh);
  if (needEnergyRest || needHpRest) {
    const val = needHpRest ? Math.round(body.hp) : Math.round(body.energy);
    const sh = findRestTarget(body, world, curTile, isBlacklisted, state, config);
    if (sh && (!sh.ip || isReachable(world, curTile, sh.ip))) return { tier: 3, name: 'rest', score: needHpRest ? (100 - body.hp) : (100 - body.energy), need: needHpRest ? 'injury' : 'energy', needVal: val, targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: sh.insideNow ? 'rest_here' : 'enter_rest' };
    if (isAiMode ? body.energy <= 0 : body.energy < cfg.lowAt) return breakOutGoal(world, curTile, indoors, 'energy', val, 100 - body.energy, 3) || { tier: 3, name: 'explore', score: 100 - body.energy, need: 'energy', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true };
  }
  // FIX C + FIX 2: hold only night close_shelter_door walk (never enter_shelter) until arrival, close, fail, stall, or T1/T2
  if (inShelterWin && state.goal?.tier === 3 && state.step === 'moving' &&
      state.goal.plan === 'close_shelter_door' &&
      state.goal.ip && isReachable(world, curTile, state.goal.ip)) {
    const gDoor = state.goal.doorId;
    const closeOk = !gDoor || (canCloseDoor(body, world, gDoor) && !isAvoided(state, `close:${gDoor}`, state.gameTimeSec));
    if (lc.closeShelterDoorAtNight && indoors && closeOk) return state.goal;
  }
  // B26 / P31 / FIX C: start close_shelter_door at night ONLY when stationary inside; skip doors avoided on close fail
  const isStationary = state.step === 'idle' || state.step === 'resting' || state.step === 'hiding' || state.step === 'sheltering';
  if (inShelterWin && !heliWin && lc.closeShelterDoorAtNight && indoors && isStationary) {
    const openDoor = getBuildingDoors(world, indoors.obj).find((d) => {
      if (!canCloseDoor(body, world, d.id) || isAvoided(state, `close:${d.id}`, state.gameTimeSec)) return false;
      const ip = getTargetIp(world, d.id, ['exit']);
      return Boolean(ip && isReachable(world, curTile, ip));
    });
    if (openDoor) {
      return { tier: 3, name: 'shelter', score: 50, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: indoors.id, doorId: openDoor.id, ip: getTargetIp(world, openDoor.id, ['exit']), plan: 'close_shelter_door' };
    }
  }
  return null;
}
// === TIER 4: NORMAL NEEDS (B23; indoor chase wait keeps T4 inside current shelter) ===
export function pickTier4Needs(ctx) {
  const { body, cfg, lc, state, config, indoorsClosed, isDaytime } = ctx;
  const indoorWait = Boolean(indoorsClosed && !state.shelterStayCapped && (isDangerClockRunning(state, state.gameTimeSec, config) || isIndoorChaseWaitActive(state, state.gameTimeSec, indoorsClosed, config, isDaytime)));
  const cands = [];
  const pushOk = (g, need) => { if (g && !(indoorsClosed && !state.shelterStayCapped && isOutdoorPlanStep(g, ctx) && (indoorWait || (need && isNeedCommitBlocked(state, need, state.gameTimeSec, config))))) cands.push(g); };
  if (body.thirst < cfg.lowAt) pushOk(buildDrinkGoal(ctx, 4, 100 - body.thirst + 0.01), 'thirst');
  if (body.hunger < cfg.lowAt) pushOk(buildEatGoal(ctx, 4, 100 - body.hunger), 'hunger');
  if (body.hp < lc.hpLowAt) pushOk(buildHealGoal(ctx, 4, 100 - body.hp), null);
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);
  return cands[0];
}
// === TIER 5: PLAN STEP (N3: steps hold until done/failed/impossible/timeout/planChange; A15 deleted) ===
export function pickTier5Progress(ctx) {
  const { state, indoors, inShelterWin, lc, world, config } = ctx;
  if (inShelterWin && indoors && state.goal?.plan !== 'home_barricade_window' && !isHelipadWindowActive(world, state, config)) {
    return { tier: 5, name: 'shelter', score: 1, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: indoors.id, ip: null, plan: 'shelter_wait', planVersion: Number(state?.projects?.planVersion ?? 0) };
  }
  const curPlanVer = Number(state?.projects?.planVersion ?? 0);
  if (state.goal?.tier === 5 && (state.step !== 'idle' || state.goal.name === 'waitAiPlan') && state.goal.plan !== 'shelter_wait' && state.goal.planVersion === curPlanVer) {
    return state.goal;
  }
  return pickProjectGoal(ctx);
}

const TIERS = [pickTier1Danger, pickTier2Critical, pickTier3Safety, pickTier4Needs, pickTier5Progress];
export function isIndoorsDoorClosed(world, indoors) {
  if (!world || !indoors?.obj) return false;
  const doors = getBuildingDoors(world, indoors.obj);
  return doors.length > 0 && doors.every((d) => isClosedDoor(d) || d.props?.locked || d.props?.state === 'barricaded' || d.props?.boarded);
}
function buildLadderCtx(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, botLog, preDanger, extra = {}) {
  const lc = cfg?.ladder || resolveLadderConfig(config);
  const vc = resolveValuesConfig(config);
  const curTile = world && typeof body.getTile === 'function' ? body.getTile(world) : { tx: 0, tz: 0 };
  const indoors = world ? findIndoorsBuilding(body, world, curTile) : null;
  const indoorsClosed = isIndoorsDoorClosed(world, indoors);
  const bestWpnId = getBestWeaponId(body, config);
  const armed = bestWpnId !== null;
  const gunArmed = hasGunWithAmmo(body, config);
  const wpnSpec = bestWpnId ? getWeaponsTable(config)[bestWpnId] : null;
  const usefulWeapon = armed && Number(vc.base[bestWpnId] ?? 0) >= cfg.fightMinWeaponValue;
  const gunRangeM = gunArmed ? Number(wpnSpec?.rangeM ?? cfg.fightDistM) : 0;
  const effFightDistM = gunArmed ? Math.max(cfg.fightDistM, gunRangeM) : cfg.fightDistM;
  const nowSec = Number.isFinite(extra.nowSec) ? extra.nowSec : Number(state?.gameTimeSec ?? 0);
  const danger = preDanger || evaluateDanger(body, world, state, {
    nowSec, indoors: Boolean(indoors), indoorsClosed, justBitten: Boolean(extra.justBitten ?? state?._justBittenThisTick),
    liveZombies: extra.zombies, partnerIds: extra.partnerIds, effFightDistM, commit: false,
  }, config);
  const biteReachM = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
  const recentlyBitten = Number.isFinite(state?.lastBittenGameSec) && (nowSec - state.lastBittenGameSec) <= cfg.fightWhenBittenSec;
  const beingBitten = Boolean(danger.bite || (danger.threat && (recentlyBitten || danger.threat.dist <= biteReachM)));
  const t = world?.getTime?.();
  const h = Number.isFinite(t?.hourFloat) ? t.hourFloat : Number(t?.hour ?? 8);
  return {
    body, world, rng, curTile, cfg, lc, vc, state, isBlacklisted, config, visitedSet, botLog,
    indoors, indoorsClosed, indoorsBldgId: indoors?.obj?.id || null,
    armed, usefulWeapon, gunArmed, gunRangeM, danger, beingBitten, dCfg: danger.dCfg || resolveDangerConfig(config),
    isNight: Boolean(t?.isNight), isDaytime: h >= 6 && h < 18, inShelterWin: isInShelterWindow(world, cfg, config),
    squads: extra.squads || null, survivors: Array.isArray(extra.survivors) ? extra.survivors : [],
  };
}
export function pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config = null, visitedSet = null, botLog = null, preDanger = null, needCommitInfo = null, liveZombies = null, squads = null, survivors = null) {
  const ctx = buildLadderCtx(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, botLog, preDanger, { zombies: liveZombies, squads, survivors });
  if (state?.aiCommitment) { const aiG = buildGoalFromAiCommitment({ ...ctx, liveZombies }, { pickTier2Critical }); if (aiG) return aiG; failAiCommitment(state, world, 'impossible'); }
  const ncOn = resolveNeedCommitConfig(config).enabled;
  const skipT1 = Boolean(needCommitInfo?.suppressDanger);
  if (!skipT1 && ncOn && state.step !== 'hiding' && needCommitInfo && !needCommitInfo.realThreat?.hit && ((body.thirst <= cfg.criticalAt && !body.hasItem('water_bottle', 1) && !isNeedCommitBlocked(state, 'thirst', state.gameTimeSec, config)) || (body.hunger <= cfg.criticalAt && !body.hasItem('food', 1) && !isNeedCommitBlocked(state, 'hunger', state.gameTimeSec, config)) || (body.infected && !isNeedCommitBlocked(state, 'infection', state.gameTimeSec, config)))) {
    const t2 = pickTier2Critical(ctx);
    if (t2 && getCriticalNeedKind(t2)) return t2;
  }
  for (const pickTier of TIERS) { if (skipT1 && pickTier === pickTier1Danger) continue; const picked = pickTier(ctx); if (picked) return picked; }
  return { tier: 5, name: 'explore', score: 1, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false, planVersion: Number(state?.projects?.planVersion ?? 0) };
}
// === BASE_BARRIER_SNAPSHOT (tracks home-base doors/windows/fences for breach detection) ===
export function captureBaseBarrierSnapshot(world, body) {
  if (!world || !body) return null;
  const home = world.objectsWith?.(TAGS.HOME_BASE)?.[0] || findIndoorsBuilding(body, world, body.getTile(world))?.obj || null;
  if (!home) return null;
  const snap = {};
  for (const id of [...(home.props?.doorIds || []), ...(home.props?.windowIds || [])]) {
    const o = world.getObject?.(id);
    if (o) snap[id] = { state: String(o.props?.state || 'intact'), boarded: Boolean(o.props?.boarded) };
  }
  for (const f of (world.objectsWith?.(TAGS.FENCE) || [])) {
    if (f && (!f.props?.buildingId || f.props.buildingId === home.id)) snap[f.id] = { state: String(f.props?.state || 'intact'), broken: Boolean(f.props?.broken) };
  }
  return snap;
}
function isBaseBarricadeBreached(world, baseBarrierSnap) {
  if (!world || !baseBarrierSnap || typeof baseBarrierSnap !== 'object') return false;
  for (const [id, prev] of Object.entries(baseBarrierSnap)) {
    const o = world.getObject?.(id);
    if (!o) continue;
    const st = String(o.props?.state || 'intact');
    if (prev.state !== 'broken' && !prev.broken && (st === 'broken' || o.props?.broken === true)) return true;
    if ((prev.boarded || prev.state === 'barricaded') && !o.props?.boarded && st !== 'barricaded') return true;
  }
  return false;
}
// === WOULD_PICK_CRITICAL_TIER (single all-round T1/T2 check; commit:false, 0 side effects, 0 rng) ===
export function wouldPickCriticalTier(body, world, state, ctx = {}) {
  if (!body || body.dead || body.hp <= 0) return { break: true, tier: 1, goalName: 'died', reason: 'died' };
  const config = ctx.config || null;
  const bCfg = config?.brain || {}; const nCfg = config?.needs || {};
  const cfg = {
    criticalAt: Number(nCfg.criticalAt ?? 10), lowAt: Number(nCfg.lowAt ?? 30), fleeDistM: Math.max(4, Number(bCfg.fleeDistM ?? 20)),
    barricadeWood: Math.max(1, Math.floor(Number(bCfg.barricadeWood ?? 2))), fightDistM: Math.max(2, Number(bCfg.fightDistM ?? 12)),
    fleeHp: Math.max(1, Number(bCfg.fleeHp ?? 35)), maxZombiesToFight: Math.max(1, Math.floor(Number(bCfg.maxZombiesToFight ?? 2))),
    escapeDoorThreatM: Math.max(1.5, Number(bCfg.escapeDoorThreatM ?? 4.5)), escapeMinAwayM: Math.max(1.0, Number(bCfg.escapeMinAwayM ?? 2.0)),
    hideBreakNeedAt: Number(bCfg.hideBreakNeedAt ?? nCfg.criticalAt ?? 10), hideBreakSafeM: Math.max(1, Number(bCfg.hideBreakSafeM ?? 12)),
    fightWhenBittenSec: Math.max(10, Number(bCfg.fightWhenBittenSec ?? 720)), meleeFightMaxZombies: Math.max(1, Math.floor(Number(bCfg.meleeFightMaxZombies ?? 1))),
    gunFightMaxZombies: Math.max(1, Math.floor(Number(bCfg.gunFightMaxZombies ?? 3))), fightMinWeaponValue: Math.max(0, Number(bCfg.fightMinWeaponValue ?? 2)),
    ladder: resolveLadderConfig(config),
  };
  const nowSec = Number.isFinite(ctx.gameTimeSec) ? Number(ctx.gameTimeSec) : Number(state?.gameTimeSec ?? 0);
  const dummyState = state || { gameTimeSec: nowSec, visited: [], projects: { planVersion: 0 } };
  const ladderCtx = buildLadderCtx(body, world, null, cfg, dummyState, typeof ctx.isBlacklisted === 'function' ? ctx.isBlacklisted : (() => false), config, null, null, null, {
    nowSec, justBitten: Boolean(ctx.justBitten), zombies: ctx.zombies, partnerIds: ctx.partnerIds,
  });
  const t1 = pickTier1Danger(ladderCtx);
  if (t1) return { break: true, tier: 1, goalName: t1.name, goal: t1, reason: `T1:${t1.name}` };
  const t2 = pickTier2Critical(ladderCtx);
  if (t2) return { break: true, tier: 2, goalName: t2.name, goal: t2, reason: `T2:${t2.name}` };
  // Critical thirst/hunger is always T2 even when no target is currently known/reachable
  if (body.thirst <= cfg.criticalAt) return { break: true, tier: 2, goalName: 'critical_thirst', reason: 'T2:critical_thirst' };
  if (body.hunger <= cfg.criticalAt) return { break: true, tier: 2, goalName: 'critical_hunger', reason: 'T2:critical_hunger' };
  // Extra input 1: real bite OR external damage > passive drain + 1.0 since lock started
  const _biteHit = Number.isFinite(ctx.biteSeqAtStart) && Math.floor(Number(body.lastBiteSeq || 0)) > ctx.biteSeqAtStart;
  const _passDr = computeExpectedPassiveDrain(body, Number(ctx.heldGameSec || 0), config);
  if (_biteHit || (Number.isFinite(ctx.startHp) && (ctx.startHp - body.hp) > _passDr + 1.0)) return { break: true, tier: 1, goalName: 'flee', reason: 'T1:flee' };
  // Extra input 2: barricade broken or base breached at bot's home base
  if (ctx.barricadeBroken === true || isBaseBarricadeBreached(world, ctx.baseBarrierSnap)) return { break: true, tier: 1, goalName: 'barricade_broken', reason: 'T1:barricade_broken' };
  // Extra input 3: horde at base fence OR horde / wave / siege started during lock
  const homeForHorde = world?.objectsWith?.(TAGS.HOME_BASE)?.[0];
  if (homeForHorde?.pose && Array.isArray(ctx.zombies) && ctx.zombies.some((z) => z && !z.dead && z.hp > 0 && z.headsToBase && (z.baseReachedLogged || Math.hypot(z.x - homeForHorde.pose.x, z.z - homeForHorde.pose.z) <= 14))) return { break: true, tier: 1, goalName: 'horde_at_fence', reason: 'T1:horde_at_fence' };
  if (ctx.waveStarted === true || (Number.isFinite(state?.projects?.recentWaveAtSec) && Number.isFinite(ctx.lockStartedSec) && state.projects.recentWaveAtSec >= ctx.lockStartedSec)) return { break: true, tier: 1, goalName: 'wave', reason: 'T1:wave' };
  // Extra input 4: nearby teammate in live T1 danger (live zombie near teammate) or critical HP
  const liveZs = Array.isArray(ctx.zombies) ? ctx.zombies.filter((z) => z && !z.dead && z.hp > 0) : [];
  if (Array.isArray(ctx.bots) && ctx.bots.some((o) => {
    if (!o || o.dead || o.id === body.id || Math.hypot(o.x - body.x, o.z - body.z) > ladderCtx.dCfg.chaseEnterM) return false;
    if (o.hp <= ladderCtx.lc.hpCriticalAt) return true;
    return ctx.getBotGoal?.(o.id)?.tier === 1 && liveZs.some((z) => Math.hypot(z.x - o.x, z.z - o.z) <= ladderCtx.dCfg.chaseEnterM);
  })) return { break: true, tier: 1, goalName: 'flee', reason: 'T1:flee' };
  return { break: false, tier: null, goalName: null, reason: null };
}
