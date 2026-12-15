// === GOAL_LADDER ===
// Fixed 5-tier survivor priority ladder (B17):
//   T1 Danger (N1) -> T2 Critical Needs (B22) -> T3 Safety & Rest (B24-B26)
//   -> T4 Normal Needs (B23) -> T5 Current Plan Step (N3).
// Fear is never used in any ladder score (L12). Zero Three.js, zero DOM, zero window.

import { isClosedDoor } from '../world/worldIndex.js';
import { hasGunWithAmmo, getBestWeaponId, getWeaponsTable } from './equip.js';
import { findSeenWindowToBarricade } from './buildFence.js';
import { findEscapeOtherExit } from './escapeExit.js';
import { resolveValuesConfig } from './itemValue.js';
import { pickProjectGoal } from './projects.js';
import { isRunningNeedErrand } from './goalCommit.js';
import { evaluateDanger, resolveDangerConfig, isDangerClockRunning, isIndoorChaseWaitActive } from './dangerModel.js';
import { isOutdoorPlanStep } from './fallbackPlan.js';
import { isAvoided } from './avoidList.js';
import {
  getTargetIp, isReachable, findWaterTarget, findFoodContainerTarget,
  findWaterContainerTarget, findGardenTarget, findBandageContainerTarget,
  findIndoorsBuilding, getBuildingDoors, isHideSafeToBreak, canCloseDoor,
  findRestTarget, isFleeSpotOk, findFleeShelterTarget, pickFleeAwayTile, breakOutGoal,
} from './targetFinders.js';

export function resolveLadderConfig(config = null) {
  const l = config?.brain?.ladder || {};
  return {
    gunCloseKeepFightM: Math.max(1, Number(l.gunCloseKeepFightM ?? 3.5)),
    closeShelterDoorAtNight: l.closeShelterDoorAtNight !== undefined ? Boolean(l.closeShelterDoorAtNight) : true,
    hpCriticalAt: Math.max(1, Number(l.hpCriticalAt ?? 25)),
    hpLowAt: Math.max(10, Number(l.hpLowAt ?? 60)),
    shelterHour: Math.max(0, Math.min(23.9, Number(l.shelterHour ?? 19))),
    shelterLeadHours: Math.max(0, Number(l.shelterLeadHours ?? 1)),
    maxTierSwitchesPerHour: Math.max(1, Math.floor(Number(l.maxTierSwitchesPerHour ?? 6))),
    guardedTargetM: Math.max(2, Number(l.guardedTargetM ?? 12)),
    commitMinTicks: Math.max(1, Math.floor(Number(l.commitMinTicks ?? 10))),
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

// === BUILD_EAT_GOAL (A11: ripe garden only if <= food target dist + 10 m) ===
function buildEatGoal(ctx, tier, score) {
  const { body, world, curTile, isBlacklisted, config, state, indoors, indoorsBldgId } = ctx;
  const val = Math.round(body.hunger); const isCritical = tier === 2;
  if (body.hasItem('food', 1)) return { tier, name: 'eatFood', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'eat' };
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

// === TIER 1: DANGER (owned by dangerModel.js; always returns a T1 goal while inDanger) ===
export function pickTier1Danger(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, danger, armed, usefulWeapon, gunArmed, gunRangeM, beingBitten } = ctx;
  if (!danger || !danger.inDanger) return null;
  const threat = danger.threat;
  const nearbyZombies = danger.nearbyZombies || [];
  const dVal = threat ? Math.round(threat.dist) : 0;

  // 1. B18: Fight when armed and in range (never unarmed)
  const meleeCountOk = nearbyZombies.length <= (beingBitten ? cfg.maxZombiesToFight : cfg.meleeFightMaxZombies);
  const gunCountOk = nearbyZombies.length <= cfg.gunFightMaxZombies || beingBitten || (threat && threat.dist <= lc.gunCloseKeepFightM);
  const hpOkForFight = body.hp > cfg.fleeHp || (gunArmed && (beingBitten || (threat && threat.dist <= lc.gunCloseKeepFightM)));
  const inFightRange = Boolean(
    threat && (threat.dist <= cfg.fightDistM || (gunArmed && threat.dist <= gunRangeM &&
      (threat.dist <= cfg.fleeDistM || world.hasLineOfSight({ x: body.x, z: body.z }, { x: threat.x, z: threat.z }))))
  );
  if (usefulWeapon && inFightRange && hpOkForFight && (gunArmed ? gunCountOk : meleeCountOk) &&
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

  // 3. B21 / N5 / P24 / P30: Hide indoors (one sequence: hide_close -> hide_barricade -> hide_barricade_window -> hide_here)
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
  const awayTile = pickFleeAwayTile(body, world, threat);
  if (awayTile) return { tier: 1, name: 'flee', score: 70, need: 'danger', needVal: dVal, targetId: null, doorId: null, ip: awayTile, plan: 'flee_away' };
  if (armed && threat && threat.dist <= cfg.fightDistM && body.hp > cfg.fleeHp) {
    return { tier: 1, name: 'fight', score: 80, need: 'cornered', needVal: dVal, targetId: threat.id, ip: null, plan: 'fight' };
  }
  return { tier: 1, name: 'hide', score: 50, need: 'danger', needVal: dVal, targetId: indoors?.id || null, doorId: null, ip: null, plan: 'hide_here' };
}

// === TIER 2: CRITICAL NEEDS (B22 / P33 / KEEP fix 4) ===
export function pickTier2Critical(ctx) {
  const { body, cfg, lc } = ctx;
  const critT = body.thirst <= cfg.criticalAt;
  const critH = body.hunger <= cfg.criticalAt;
  const hasHealItem = body.countItem('bandage') > 0 || body.countItem('medkit') > 0;
  if (body.hp <= lc.hpCriticalAt && (hasHealItem || (!critT && !critH))) {
    const heal = buildHealGoal(ctx, 2, 100 - body.hp);
    if (heal) return heal;
  }
  if (!critT && !critH) return null;
  if (critT && (!critH || body.thirst <= body.hunger)) return buildDrinkGoal(ctx, 2, 100 - body.thirst);
  return buildEatGoal(ctx, 2, 100 - body.hunger);
}

// === TIER 3: SAFETY & REST (B24, B25 home-by-dark 19:00, B26 stationary night door, N5 errand hold) ===
export function pickTier3Safety(ctx) {
  const { body, world, curTile, cfg, lc, state, isBlacklisted, config, indoors, inShelterWin, isNight, danger } = ctx;
  if (danger?.inDanger) return null;
  if (isRunningNeedErrand(state, body)) return null; // N5 / P1: running T2/T4 errand finishes before T3 (400-tick cap)

  if (inShelterWin && !indoors) {
    const sh = findRestTarget(body, world, curTile, isBlacklisted, state, config);
    if (sh && sh.ip && isReachable(world, curTile, sh.ip)) {
      return { tier: 3, name: 'shelter', score: 90, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: 'enter_shelter' };
    }
  }

  const activeRest = state.goal?.name === 'rest' && state.step === 'resting' && body.energy < cfg.restUntil;
  const proactiveThresh = (isNight || inShelterWin) ? cfg.restProactiveAtNight : cfg.restProactiveAt;
  if (body.energy < cfg.lowAt || activeRest || body.energy < proactiveThresh) {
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

  // FIX C + FIX 2: hold only night close_shelter_door walk (never enter_shelter) until arrival, close, fail, stall, or T1/T2
  if (inShelterWin && state.goal?.tier === 3 && state.step === 'moving' &&
      state.goal.plan === 'close_shelter_door' &&
      state.goal.ip && isReachable(world, curTile, state.goal.ip)) {
    const gDoor = state.goal.doorId;
    const closeOk = !gDoor || (canCloseDoor(body, world, gDoor) && !isAvoided(state, `close:${gDoor}`, state.gameTimeSec));
    if (lc.closeShelterDoorAtNight && indoors && closeOk) {
      return state.goal;
    }
  }

  // B26 / P31 / FIX C: start close_shelter_door at night ONLY when stationary inside; skip doors avoided on close fail
  const isStationary = state.step === 'idle' || state.step === 'resting' || state.step === 'hiding' || state.step === 'sheltering';
  if (inShelterWin && lc.closeShelterDoorAtNight && indoors && isStationary) {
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
  const pushOk = (g) => { if (g && !(indoorWait && isOutdoorPlanStep(g, ctx))) cands.push(g); };
  if (body.thirst < cfg.lowAt) pushOk(buildDrinkGoal(ctx, 4, 100 - body.thirst + 0.01));
  if (body.hunger < cfg.lowAt) pushOk(buildEatGoal(ctx, 4, 100 - body.hunger));
  if (body.hp < lc.hpLowAt) pushOk(buildHealGoal(ctx, 4, 100 - body.hp));
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);
  return cands[0];
}

// === TIER 5: PLAN STEP (N3: steps hold until done/failed/impossible/timeout/planChange; A15 deleted) ===
export function pickTier5Progress(ctx) {
  const { state, indoors, inShelterWin, lc, world } = ctx;
  if (inShelterWin && indoors && state.goal?.plan !== 'home_barricade_window') {
    return { tier: 5, name: 'shelter', score: 1, need: 'night', needVal: Math.round(Number(world.getTime?.()?.hourFloat ?? lc.shelterHour)), targetId: indoors.id, ip: null, plan: 'shelter_wait', planVersion: Number(state?.projects?.planVersion ?? 0) };
  }
  const curPlanVer = Number(state?.projects?.planVersion ?? 0);
  if (state.goal?.tier === 5 && state.step !== 'idle' && state.goal.plan !== 'shelter_wait' && state.goal.planVersion === curPlanVer) {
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

export function pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config = null, visitedSet = null, botLog = null, preDanger = null) {
  const lc = cfg?.ladder || resolveLadderConfig(config);
  const vc = resolveValuesConfig(config);
  const curTile = body.getTile(world);
  const indoors = findIndoorsBuilding(body, world, curTile);
  const indoorsClosed = isIndoorsDoorClosed(world, indoors);
  const bestWpnId = getBestWeaponId(body, config);
  const armed = bestWpnId !== null;
  const gunArmed = hasGunWithAmmo(body, config);
  const wpnSpec = bestWpnId ? getWeaponsTable(config)[bestWpnId] : null;
  const usefulWeapon = armed && Number(vc.base[bestWpnId] ?? 0) >= cfg.fightMinWeaponValue;
  const gunRangeM = gunArmed ? Number(wpnSpec?.rangeM ?? cfg.fightDistM) : 0;
  const effFightDistM = gunArmed ? Math.max(cfg.fightDistM, gunRangeM) : cfg.fightDistM;

  const danger = preDanger || evaluateDanger(body, world, state, {
    nowSec: state.gameTimeSec, indoorsClosed, justBitten: Boolean(state._justBittenThisTick),
    effFightDistM, commit: false,
  }, config);
  const biteReachM = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
  const recentlyBitten = Number.isFinite(state.lastBittenGameSec) && (state.gameTimeSec - state.lastBittenGameSec) <= cfg.fightWhenBittenSec;
  const beingBitten = Boolean(danger.bite || (danger.threat && (recentlyBitten || danger.threat.dist <= biteReachM)));

  const ctx = {
    body, world, rng, curTile, cfg, lc, vc, state, isBlacklisted, config, visitedSet, botLog,
    indoors, indoorsClosed, indoorsBldgId: indoors?.obj?.id || null,
    armed, usefulWeapon, gunArmed, gunRangeM, danger, beingBitten,
    dCfg: danger.dCfg || resolveDangerConfig(config),
    isNight: Boolean(world.getTime?.()?.isNight),
    isDaytime: (() => { const t = world.getTime?.(); const h = Number.isFinite(t?.hourFloat) ? t.hourFloat : Number(t?.hour ?? 8); return h >= 6 && h < 18; })(),
    inShelterWin: isInShelterWindow(world, cfg, config),
  };
  for (const pickTier of TIERS) { const picked = pickTier(ctx); if (picked) return picked; }
  return { tier: 5, name: 'explore', score: 1, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false, planVersion: Number(state?.projects?.planVersion ?? 0) };
}

