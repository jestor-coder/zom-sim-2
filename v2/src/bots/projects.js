// === PROJECT_BRAIN ===
// Human-like Tier 5 project brain: measures progress from world state, forecasts
// supply/safety/nightfall hourly, builds a daily plan at dawn and reviews at dusk,
// pauses & resumes across T1-T4 interruptions, and accepts optional AI project plans.
// Zero Three.js, zero DOM, zero window.

import { TAGS, computePerimeterLayout, isClosedDoor, isPlotRipe, resolveGardenConfig } from '../world/worldIndex.js';
import { hasUsableWeapon, hasGunWithAmmo } from './equip.js';
import { findFenceBuildTarget, findSeenWindowToBarricade, resolveFenceConfig } from './buildFence.js';
import { bestWeaponValue, resolveValuesConfig } from './itemValue.js';
import { findBestUpgradeTarget } from './placeRep.js';
import {
  getTargetIp, isReachable, isTargetGuarded, findFoodContainerTarget, findWaterTarget,
  findWaterContainerTarget, findGardenTarget, findTendGardenTarget, findGearContainerTarget,
  findTreeTarget, getBuildingDoors, canCloseDoor, breakOutGoal,
} from './targetFinders.js';

export const PROJECT_IDS = Object.freeze(['secureHome', 'weapon', 'foodStock', 'waterStock', 'gardenUpkeep', 'gearUpgrade', 'explore']);
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

export function resolveProjectsConfig(config = null) {
  const p = config?.projects || {}; const w = p.secureHomeWeights || {}; const imp = p.importance || {}; const urg = p.urgency || {};
  return {
    forecastEveryGameHour: Math.max(1, Math.floor(Number(p.forecastEveryGameHour ?? 1))),
    planSize: Math.max(1, Math.min(5, Math.floor(Number(p.planSize ?? 3)))),
    commitBonus: Number(p.commitBonus ?? 18), nearCompleteBonus: Number(p.nearCompleteBonus ?? 22),
    nearCompleteStart: clamp01(p.nearCompleteStart ?? 0.5), woodBatchTarget: Math.max(4, Math.floor(Number(p.woodBatchTarget ?? 10))),
    stockDaysTarget: Math.max(0.5, Number(p.stockDaysTarget ?? 3.0)), waterDaysTarget: Math.max(0.5, Number(p.waterDaysTarget ?? 1.5)),
    secureHomeDonePct: clamp01(p.secureHomeDonePct ?? 0.65), checkFenceMinPct: Math.max(10, Math.min(100, Number(p.checkFenceMinPct ?? 50))),
    threatMemoryHours: Math.max(1, Number(p.threatMemoryHours ?? 6)), aiPlanCallsPerDay: Math.max(1, Math.floor(Number(p.aiPlanCallsPerDay ?? 3))),
    secureHomeWeights: { home: Number(w.home ?? 0.1), barricade: Number(w.barricade ?? 0.3), fence: Number(w.fence ?? 0.6) },
    importance: {
      secureHome: Number(imp.secureHome ?? 48), weapon: Number(imp.weapon ?? 44), foodStock: Number(imp.foodStock ?? 40),
      waterStock: Number(imp.waterStock ?? 38), gardenUpkeep: Number(imp.gardenUpkeep ?? 32), gearUpgrade: Number(imp.gearUpgrade ?? 42), explore: Number(imp.explore ?? 12),
    },
    urgency: {
      nightWindowHours: Math.max(1, Number(urg.nightWindowHours ?? 6)), nightSafetyBoost: Number(urg.nightSafetyBoost ?? 0.45),
      threatSafetyBoost: Number(urg.threatSafetyBoost ?? 0.35), foodCriticalDays: Math.max(0.1, Number(urg.foodCriticalDays ?? 0.5)), waterCriticalDays: Math.max(0.1, Number(urg.waterCriticalDays ?? 0.4)),
    },
  };
}

export function createProjectState() {
  return {
    activeId: null, pausedId: null, pausedAtSec: null, dailyPlan: [], aiPlan: null, aiPlanDay: null,
    planDay: null, reviewDay: null, startProgress: {}, lastForecastHour: null, forecast: null, snapshot: {}, recentWaveAtSec: null, buildingFenceBatch: false,
  };
}

export function findHomeBuilding(body, world) {
  if (!body?.memory || !world) return null;
  const bldgs = body.memory.recall('building', body);
  for (const e of bldgs) { const o = world.getObject(e.id); if (o && o.tags?.includes(TAGS.HOME_BASE) && !o.props?.locked) return o; }
  for (const e of bldgs) { const o = world.getObject(e.id); if (o && o.kind === 'building' && !o.props?.locked) return o; }
  return null;
}

// === MEASURE_HOME_SECURITY ===
export function measureHomeSecurity(world, homeObj, config = null) {
  if (!world || !homeObj) {
    return { homeChosen: false, homeId: null, fenceBuilt: 0, fenceTotal: 0, fencePct: 0, barricadedCount: 0, barricadeTotal: 0, safeRoomBarricaded: false, missingFence: 0, missingBar: 0, woodNeeded: 0, progress: 0 };
  }
  const pc = resolveProjectsConfig(config); const fCfg = resolveFenceConfig(config);
  const { fences, gates } = computePerimeterLayout(world, homeObj.id);
  let fenceBuilt = 0; let fenceTotal = 0;
  for (const pt of [...fences, ...gates]) {
    const objs = world.objectAt(pt.tx, pt.tz);
    if (objs.some((o) => o.kind === 'fence_segment' && !o.props?.broken && o.props?.state !== 'broken')) { fenceBuilt += 1; fenceTotal += 1; continue; }
    if (world.isWalkable(pt.tx, pt.tz) || objs.some((o) => o.kind === 'tree' && o.tags?.includes(TAGS.CHOPPABLE))) fenceTotal += 1;
  }
  const winIds = Array.isArray(homeObj.props?.windowIds) ? homeObj.props.windowIds : [];
  const doorIds = Array.isArray(homeObj.props?.doorIds) ? homeObj.props.doorIds : [];
  const countBar = (ids) => ids.reduce((n, id) => { const o = world.getObject(id); return n + (o && (o.props?.boarded || o.props?.state === 'barricaded') ? 1 : 0); }, 0);
  const bWin = countBar(winIds); const bDoor = countBar(doorIds);
  const barricadeTotal = Math.max(winIds.length + Math.max(0, doorIds.length - 1), winIds.length > 0 ? 1 : 0);
  const barricadedCount = Math.min(barricadeTotal, bWin + bDoor);
  const safeRoomBarricaded = barricadeTotal > 0 ? barricadedCount >= barricadeTotal : bDoor >= 1;
  const fRatio = fenceTotal > 0 ? clamp01(fenceBuilt / fenceTotal) : 1;
  const bRatio = barricadeTotal > 0 ? clamp01(barricadedCount / barricadeTotal) : 1;
  const w = pc.secureHomeWeights;
  const progress = clamp01((w.home + w.barricade * bRatio + w.fence * fRatio) / Math.max(1e-4, w.home + w.barricade + w.fence));
  const targetFence = Math.ceil(fenceTotal * (pc.checkFenceMinPct / 100));
  const missingFence = Math.max(0, fenceTotal - fenceBuilt); const missingBar = Math.max(0, barricadeTotal - barricadedCount);
  const fenceTargetMet = fenceTotal === 0 || fenceBuilt >= targetFence;
  const woodNeeded = Math.max(0, targetFence - fenceBuilt) * fCfg.woodPerSegment + missingBar;
  return { homeChosen: true, homeId: homeObj.id, fenceBuilt, fenceTotal, targetFence, fenceTargetMet, fencePct: Math.round(fRatio * 100), barricadedCount, barricadeTotal, safeRoomBarricaded, missingFence, missingBar, woodNeeded, progress };
}

export function estimateSupplyDays(body, world, config = null, nowSec = 0) {
  const hRate = Math.max(0.5, Number(config?.needs?.hungerPerGameHour ?? 2)) * 24;
  const tRate = Math.max(0.5, Number(config?.needs?.thirstPerGameHour ?? 6)) * 24;
  let foodUnits = body ? body.countItem('food') : 0; let waterUnits = body ? body.countItem('water_bottle') : 0;
  const gCfg = resolveGardenConfig(config); let knownWaterSrc = false;
  if (body?.memory) {
    for (const e of body.memory.recall(null, body)) {
      if (e.kind === 'water_source') knownWaterSrc = true;
      else if (e.kind === 'garden_plot') { const o = world?.getObject?.(e.id); if ((o && isPlotRipe(o, nowSec)) || e.state === 'ripe') foodUnits += gCfg.yield * 0.5; }
      else if (e.searched && Array.isArray(e.contents)) {
        for (const c of e.contents) { if (c.item === 'food' && c.qty > 0) foodUnits += c.qty * 0.5; if (c.item === 'water_bottle' && c.qty > 0) waterUnits += c.qty * 0.5; }
      }
    }
  }
  const foodDays = Math.round(((foodUnits * 35 + Math.max(0, Number(body?.hunger ?? 50))) / hRate) * 10) / 10;
  const wBonus = knownWaterSrc ? (body?.hasItem?.('empty_bottle', 1) ? 0.45 : 0.25) : 0;
  const waterDays = Math.round(((waterUnits * 40 + Math.max(0, Number(body?.thirst ?? 50))) / tRate + wBonus) * 10) / 10;
  return { foodDays, waterDays, foodUnits, waterUnits };
}

// === COMPUTE_FORECAST ===
export function computeForecast(body, world, state, config = null) {
  const pc = resolveProjectsConfig(config);
  const nowSec = Math.max(Number(state?.gameTimeSec ?? 0), typeof world?.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const homeSec = measureHomeSecurity(world, findHomeBuilding(body, world), config);
  const sup = estimateSupplyDays(body, world, config, nowSec);
  const t = world?.getTime?.(); const hFloat = Number.isFinite(t?.hourFloat) ? t.hourFloat : Number(t?.hour ?? 8);
  const shStart = Math.max(0, Number(config?.brain?.ladder?.shelterHour ?? 19) - Number(config?.brain?.ladder?.shelterLeadHours ?? 1));
  const hoursToNight = hFloat <= shStart ? (shStart - hFloat) : (24 - hFloat + shStart);
  const threatAgeSec = pc.threatMemoryHours * 3600;
  let recentThreats = 0;
  if (body?.memory) for (const z of body.memory.recall('zombie', body)) if (z.state !== 'DEAD' && (nowSec - z.seenAt) <= threatAgeSec) recentThreats += 1;
  const waveRecent = Boolean(Number.isFinite(state?.projects?.recentWaveAtSec) && (nowSec - state.projects.recentWaveAtSec) <= 86400);
  return {
    foodHoursLeft: Math.round(sup.foodDays * 24), waterHoursLeft: Math.round(sup.waterDays * 24),
    foodDays: sup.foodDays, waterDays: sup.waterDays, baseSafetyPct: Math.round(homeSec.progress * 100),
    hoursToNight: Math.round(hoursToNight * 10) / 10, recentThreatLevel: recentThreats + (waveRecent ? 2 : 0), homeSec, nowSec,
  };
}

export function getProgressPhase(body, world, config = null, fcIn = null) {
  const pc = resolveProjectsConfig(config);
  const fc = fcIn?.homeSec ? fcIn : computeForecast(body, world, null, config);
  if (fc.homeSec.homeChosen && fc.homeSec.progress < pc.secureHomeDonePct) return 'secureHome';
  if (!hasUsableWeapon(body, config)) return 'weapon';
  if (fc.foodDays < 1.0 || fc.waterDays < 0.75) return 'stock';
  if (bestWeaponValue(body, config) < 6) return 'upgrade';
  return 'expand';
}

function nextStepSecureHome(ctx, homeSec, pc, isBlk, isGuarded) {
  const { body, world, curTile, state, config } = ctx;
  const homeObj = homeSec.homeChosen ? world.getObject(homeSec.homeId) : null;
  if (!homeObj) return null;
  const woodQty = body.countItem('wood'); const fCfg = resolveFenceConfig(config);
  const canOut = !ctx.inFleeCalm && !ctx.inShelterWin && !ctx.isNight;

  if (homeSec.missingBar > 0 && woodQty >= 1) {
    const win = findSeenWindowToBarricade(body, world, curTile, homeObj.id, isBlk);
    if (win && !isGuarded(win.ip)) return { tier: 5, name: 'barricadeHome', score: 60, need: 'base', needVal: Math.round(homeSec.progress * 100), targetId: win.id, windowId: win.id, ip: win.ip, plan: 'home_barricade_window', projectId: 'secureHome' };
    const doors = getBuildingDoors(world, homeObj);
    if (doors.length > 1) {
      const extraD = doors.slice(1).find((d) => {
        if (d.props?.boarded || d.props?.state === 'barricaded' || d.props?.locked || isBlk(d.id) || !body.memory.knows(d.id)) return false;
        if (!isClosedDoor(d) && !canCloseDoor(body, world, d.id)) return false;
        const ip = getTargetIp(world, d.id, ['exit']); return Boolean(ip && !isGuarded(ip) && isReachable(world, curTile, ip));
      });
      if (extraD) return { tier: 5, name: 'barricadeHome', score: 58, need: 'base', needVal: Math.round(homeSec.progress * 100), targetId: extraD.id, doorId: extraD.id, ip: getTargetIp(world, extraD.id, ['exit']), plan: 'home_barricade_door', projectId: 'secureHome' };
    }
    if (ctx.indoorsBldgId === homeObj.id) return { tier: 5, name: 'lookAround', score: 55, need: 'base', needVal: 0, targetId: homeObj.id, buildingId: homeObj.id, ip: null, plan: 'look_around_scan', projectId: 'secureHome' };
    const eDoor = doors.find((d) => !d.props?.locked && !d.props?.boarded && d.props?.state !== 'barricaded' && d.props?.insideTile && !isGuarded(d.props.insideTile) && isReachable(world, curTile, d.props.insideTile));
    if (eDoor) return { tier: 5, name: 'barricadeHome', score: 55, need: 'base', needVal: 0, targetId: homeObj.id, ip: { tx: eDoor.props.insideTile.tx, tz: eDoor.props.insideTile.tz }, plan: 'home_scan_windows', projectId: 'secureHome' };
  }

  const ps = state?.projects || null; const batchNeed = Math.min(homeSec.woodNeeded, pc.woodBatchTarget);
  if (ps) { if (woodQty >= batchNeed && woodQty >= fCfg.woodPerSegment) ps.buildingFenceBatch = true; else if (woodQty < fCfg.woodPerSegment) ps.buildingFenceBatch = false; }
  const preferBuildNow = Boolean(ps?.buildingFenceBatch && woodQty >= fCfg.woodPerSegment);
  if (canOut && !preferBuildNow && homeSec.woodNeeded > 0 && woodQty < batchNeed && body.canAddItem('wood', 1)) {
    const tree = findTreeTarget(body, world, curTile, isBlk, config, state);
    if (tree) return { tier: 5, name: 'gatherWood', score: 54, need: 'wood', needVal: woodQty, targetId: tree.id, ip: tree.ip, plan: 'chop', projectId: 'secureHome' };
  }
  if (canOut && homeSec.missingFence > 0 && woodQty >= fCfg.woodPerSegment) {
    const fTarget = findFenceBuildTarget(body, world, curTile, isBlk);
    if (fTarget && !isGuarded(fTarget.ip)) return { tier: 5, name: 'buildFence', score: 56, need: 'wood', needVal: woodQty, targetId: fTarget.baseId, fenceTile: fTarget.tile, fenceKey: fTarget.key, ip: fTarget.ip, plan: 'build_fence', projectId: 'secureHome' };
  }
  if (canOut && homeSec.woodNeeded > 0 && woodQty < fCfg.woodPerSegment) {
    const bo = breakOutGoal(world, curTile, ctx.indoors, 'wood', woodQty, 45, 5);
    if (bo) return bo;
    if (hasUsableWeapon(body, config)) return { tier: 5, name: 'explore', score: 45, need: 'wood', needVal: woodQty, targetId: null, ip: null, plan: 'explore', preferBuildings: false, projectId: 'secureHome' };
  }
  return null;
}

// === EVALUATE_PROJECTS ===
export function evaluateProjects(body, world, state, config = null, opts = {}) {
  const pc = resolveProjectsConfig(config); const fc = opts.forecast || computeForecast(body, world, state, config);
  const { homeSec, nowSec } = fc; const curTile = body.getTile(world);
  const isBlk = opts.isBlacklisted || (() => false); const lc = config?.brain?.ladder || {};
  const vc = resolveValuesConfig(config); const gCfg = resolveGardenConfig(config);
  const isGuarded = (ip) => isTargetGuarded(body, world, ip, nowSec, lc);
  const armed = hasUsableWeapon(body, config); const gunArmed = hasGunWithAmmo(body, config);
  const weaponProg = gunArmed ? 1.0 : (armed ? 0.65 : 0);
  const dayNow = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
  const hasWeaponSpot = !armed && dayNow <= 3 && Boolean(findGearContainerTarget(body, world, curTile, isBlk, null, (id) => Boolean(state?.gearSearched?.[id]), state, null, config));

  const knownPlots = body?.memory ? body.memory.recall('garden_plot', body) : [];
  let plotsGood = 0;
  for (const pe of knownPlots) {
    const po = world.getObject(pe.id);
    if (!po || isPlotRipe(po, nowSec) || (Number.isFinite(po.props?.lastTendedAtGameSec) && (nowSec - po.props.lastTendedAtGameSec) < gCfg.tendCooldownSec)) plotsGood += 1;
  }
  const gardenProg = knownPlots.length ? clamp01(plotsGood / knownPlots.length) : 1;
  const upgGap = Math.max(0, 9 - bestWeaponValue(body, config));
  const phase = getProgressPhase(body, world, config, fc); const activeId = state?.projects?.activeId || null;

  const list = [
    {
      id: 'secureHome', progress: () => homeSec.progress, meta: homeSec,
      done: homeSec.homeChosen && homeSec.safeRoomBarricaded && homeSec.fenceTargetMet,
      needs: () => (!homeSec.homeChosen ? 'find home' : (homeSec.woodNeeded > 0 ? `${homeSec.woodNeeded} wood` : 'secured')),
      label: () => `secureHome(${Math.round(homeSec.progress * 100)}%)`,
      urgency: () => {
        if (!homeSec.homeChosen) return 0.2;
        if (homeSec.safeRoomBarricaded && homeSec.fenceTargetMet) return 0;
        let u = homeSec.progress < pc.secureHomeDonePct ? 1.25 : 0.75;
        if (fc.hoursToNight <= pc.urgency.nightWindowHours) u += pc.urgency.nightSafetyBoost;
        if (fc.recentThreatLevel > 0) u += pc.urgency.threatSafetyBoost;
        return u;
      },
      nextStep: (ctx) => nextStepSecureHome(ctx, homeSec, pc, isBlk, isGuarded),
    },
    {
      id: 'weapon', progress: () => weaponProg, done: armed,
      needs: () => (gunArmed ? 'armed(gun)' : (armed ? 'armed(melee)' : 'find weapon')),
      label: () => (weaponProg > 0 ? `weapon(${Math.round(weaponProg * 100)}%)` : 'weapon'),
      urgency: () => (armed ? 0 : (hasWeaponSpot ? 1.65 : 1.0)),
      nextStep: (ctx) => {
        if (armed || ctx.inFleeCalm || ctx.blockNewLootAtNight) return null;
        const gear = findGearContainerTarget(body, world, curTile, isBlk, ctx.visitedSet, ctx.isGearSearched, state, ctx.indoorsBldgId, config);
        if (gear) return { tier: 5, name: 'gearUp', score: 50, need: 'weapon', needVal: 0, targetId: gear.id, ip: gear.ip, plan: gear.plan, projectId: 'weapon' };
        return breakOutGoal(world, curTile, ctx.indoors, 'weapon', 0, 40, 5) || { tier: 5, name: 'explore', score: 40, need: 'weapon', needVal: 0, targetId: null, ip: null, plan: 'explore', preferBuildings: true, projectId: 'weapon' };
      },
    },
    {
      id: 'foodStock', progress: () => clamp01(fc.foodDays / pc.stockDaysTarget), done: fc.foodDays >= pc.stockDaysTarget,
      needs: () => (fc.foodDays >= pc.stockDaysTarget ? 'stocked' : `${Math.max(0, pc.stockDaysTarget - fc.foodDays).toFixed(1)}d food`),
      label: () => `foodStock(${fc.foodDays.toFixed(1)}d)`,
      urgency: () => (fc.foodDays >= pc.stockDaysTarget ? 0 : (fc.foodDays <= pc.urgency.foodCriticalDays ? 1.45 : 0.55 + 0.75 * (1 - clamp01(fc.foodDays / pc.stockDaysTarget)))),
      nextStep: (ctx) => {
        if (ctx.inFleeCalm || ctx.blockNewLootAtNight || body.countItem('food') >= 4) return null;
        const stock = findGardenTarget(body, world, curTile, isBlk, nowSec, config, { isCritical: false }) || findFoodContainerTarget(body, world, curTile, isBlk, config, state, ctx.indoorsBldgId, { isCritical: false });
        return stock ? { tier: 5, name: 'eatFood', score: 46, need: 'stock', needVal: body.countItem('food'), targetId: stock.id, ip: stock.ip, plan: stock.plan, projectId: 'foodStock' } : null;
      },
    },
    {
      id: 'waterStock', progress: () => clamp01(fc.waterDays / pc.waterDaysTarget),
      done: fc.waterDays >= pc.waterDaysTarget && body.countItem('water_bottle') >= Math.min(2, vc.waterCarryMax),
      needs: () => (fc.waterDays >= pc.waterDaysTarget ? 'stocked' : `${Math.max(0, pc.waterDaysTarget - fc.waterDays).toFixed(1)}d water`),
      label: () => `waterStock(${fc.waterDays.toFixed(1)}d)`,
      urgency: () => ((fc.waterDays >= pc.waterDaysTarget && body.countItem('water_bottle') >= 2) ? 0 : (fc.waterDays <= pc.urgency.waterCriticalDays ? 1.35 : 0.45 + 0.7 * (1 - clamp01(fc.waterDays / pc.waterDaysTarget)))),
      nextStep: (ctx) => {
        if (ctx.inFleeCalm || ctx.inShelterWin) return null;
        if (body.hasItem('empty_bottle', 1) && body.countItem('water_bottle') < vc.waterCarryMax) {
          const ws = findWaterTarget(body, world, curTile, isBlk, config, state, { isCritical: false });
          if (ws) return { tier: 5, name: 'drinkWater', score: 44, need: 'stock', needVal: body.countItem('water_bottle'), targetId: ws.id, ip: ws.ip, plan: 'fill_stock', projectId: 'waterStock' };
        }
        if (!ctx.blockNewLootAtNight && !body.hasItem('water_bottle', 1)) {
          const wc = findWaterContainerTarget(body, world, curTile, isBlk, config, state, ctx.indoorsBldgId, { isCritical: false });
          if (wc) return { tier: 5, name: 'drinkWater', score: 40, need: 'stock', needVal: 0, targetId: wc.id, ip: wc.ip, plan: wc.plan, projectId: 'waterStock' };
        }
        return null;
      },
    },
    {
      id: 'gardenUpkeep', progress: () => gardenProg, done: knownPlots.length === 0 || gardenProg >= 1,
      needs: () => (knownPlots.length ? `${knownPlots.length - plotsGood} plots` : 'none'),
      label: () => `gardenUpkeep(${Math.round(gardenProg * 100)}%)`,
      urgency: () => {
        if (!knownPlots.length) return 0;
        if (body.countItem('food') < 4 && knownPlots.some((pe) => { const po = world.getObject(pe.id); return po && isPlotRipe(po, nowSec); })) return 1.25;
        return gardenProg < 1 ? (fc.foodDays < pc.stockDaysTarget ? 1.15 : 0.65) : 0;
      },
      nextStep: (ctx) => {
        if (ctx.inFleeCalm || ctx.inShelterWin || ctx.isNight) return null;
        if (body.countItem('food') < 4) {
          const ripe = findGardenTarget(body, world, curTile, isBlk, nowSec, config, { isCritical: false });
          if (ripe) return { tier: 5, name: 'eatFood', score: 42, need: 'garden', needVal: 0, targetId: ripe.id, ip: ripe.ip, plan: 'harvest_garden', projectId: 'gardenUpkeep' };
        }
        const tend = findTendGardenTarget(body, world, curTile, isBlk, nowSec, config);
        return tend ? { tier: 5, name: 'tendGarden', score: 38, need: 'garden', needVal: 0, targetId: tend.id, ip: tend.ip, plan: 'tend_garden', projectId: 'gardenUpkeep' } : null;
      },
    },
    {
      id: 'gearUpgrade', progress: () => clamp01(bestWeaponValue(body, config) / 9), done: upgGap < vc.upgradeGapMin,
      needs: () => (upgGap >= vc.upgradeGapMin ? `weapon +${Math.round(upgGap)}` : 'maxed'),
      label: () => `gearUpgrade(${Math.round(clamp01(bestWeaponValue(body, config) / 9) * 100)}%)`,
      urgency: () => (!armed || upgGap < vc.upgradeGapMin ? 0 : ((phase === 'upgrade' || phase === 'expand' || (homeSec.safeRoomBarricaded && Number(world.getTime?.()?.day ?? 1) >= 3)) ? 1.25 : 0.25)),
      nextStep: (ctx) => {
        if (!armed || ctx.inFleeCalm || ctx.blockNewLootAtNight) return null;
        const effPhase = (homeSec.safeRoomBarricaded && Number(world.getTime?.()?.day ?? 1) >= 3 && phase !== 'expand') ? 'upgrade' : phase;
        const upg = findBestUpgradeTarget(body, world, curTile, config, isBlk, state, { isReachable, getTargetIp, indoorsBuildingId: ctx.indoorsBldgId, isGuarded, progressPhase: effPhase });
        return upg ? { tier: 5, name: 'upgradeGear', score: upg.score, need: 'upgrade', needVal: Math.round(upg.rawGap), targetId: upg.id, ip: upg.ip, plan: upg.plan, projectId: 'gearUpgrade' } : null;
      },
    },
    {
      id: 'explore', progress: () => clamp01((state?.visited?.length || 0) / 120), done: false,
      needs: () => 'scout', label: () => `explore(${Math.round(clamp01((state?.visited?.length || 0) / 120) * 100)}%)`, urgency: () => 1.0,
      nextStep: (ctx) => breakOutGoal(world, curTile, ctx.indoors, 'explore', state?.visited?.length || 0, 15, 5) || { tier: 5, name: 'explore', score: 15, need: 'explore', needVal: state?.visited?.length || 0, targetId: null, ip: null, plan: 'explore', preferBuildings: false, projectId: 'explore' },
    },
  ];

  for (const p of list) {
    const prog = p.progress();
    const near = (!p.done && prog >= pc.nearCompleteStart && prog < 1) ? pc.nearCompleteBonus * ((prog - pc.nearCompleteStart) / Math.max(0.05, 1 - pc.nearCompleteStart)) : 0;
    const commit = (!p.done && activeId && p.id === activeId) ? pc.commitBonus : 0;
    p.score = p.done ? 0 : Math.round(((pc.importance[p.id] ?? 10) * p.urgency() + near + commit) * 10) / 10;
  }
  return { list, byId: new Map(list.map((p) => [p.id, p])), forecast: fc, phase };
}

// === DAILY_PLAN_AND_REVIEW_TICK ===
export function updateProjectPlanning(body, world, state, botLog, config = null, opts = {}) {
  if (!state.projects) state.projects = createProjectState();
  const ps = state.projects; const pc = resolveProjectsConfig(config);
  const t = world?.getTime?.(); const day = Math.max(1, Math.floor(Number(t?.day ?? 1)));
  const hour = Number.isFinite(t?.hourFloat) ? t.hourFloat : Number(t?.hour ?? 8);
  const dawnHour = Number(config?.time?.dawn ?? 6);
  const duskHour = Math.max(0, Number(config?.brain?.ladder?.shelterHour ?? 19) - Number(config?.brain?.ladder?.shelterLeadHours ?? 1));
  const absHour = Math.floor(Math.max(0, Number(state.gameTimeSec ?? 0)) / 3600);
  const needEval = Boolean(opts.force || ps.lastForecastHour === null || absHour - ps.lastForecastHour >= pc.forecastEveryGameHour || ps.planDay === null);
  if (!needEval && (ps.reviewDay === day || hour < duskHour)) return null;

  const ev = evaluateProjects(body, world, state, config, opts);
  ps.lastForecastHour = absHour;
  ps.forecast = { foodHoursLeft: ev.forecast.foodHoursLeft, waterHoursLeft: ev.forecast.waterHoursLeft, foodDays: ev.forecast.foodDays, waterDays: ev.forecast.waterDays, baseSafetyPct: ev.forecast.baseSafetyPct, hoursToNight: ev.forecast.hoursToNight, recentThreatLevel: ev.forecast.recentThreatLevel, phase: ev.phase };
  for (const p of ev.list) {
    ps.snapshot[p.id] = { progress: Math.round(p.progress() * 100), needs: p.needs(), status: p.done ? 'done' : (p.id === ps.pausedId ? 'paused' : (p.id === ps.activeId ? 'active' : 'open')), score: p.score };
  }
  if (ps.planDay !== day && (hour >= dawnHour || ps.planDay === null)) {
    ps.planDay = day;
    const ranked = [...ev.list].filter((p) => !p.done && p.id !== 'explore').sort((a, b) => b.score - a.score);
    const aiValid = Array.isArray(ps.aiPlan) && ps.aiPlan.length && ps.aiPlanDay === day ? ps.aiPlan.filter((id) => ev.byId.has(id) && !ev.byId.get(id).done) : [];
    const ordered = [];
    for (const id of aiValid) if (!ordered.includes(id)) ordered.push(id);
    for (const p of ranked) if (!ordered.includes(p.id) && ordered.length < pc.planSize) ordered.push(p.id);
    ps.dailyPlan = ordered.length ? ordered.slice(0, pc.planSize) : ['explore'];
    ps.startProgress = {};
    for (const p of ev.list) ps.startProgress[p.id] = Math.round(p.progress() * 100);
    if (botLog) botLog.record(t, body.id, 'plan', `D${day}: ${ps.dailyPlan.map((id) => ev.byId.get(id)?.label?.() || id).join(' > ')}`, { ok: true, reason: 'daily_plan' });
  }
  if (ps.reviewDay !== day && hour >= duskHour && ps.planDay === day) {
    ps.reviewDay = day;
    const parts = [];
    for (const id of (ps.dailyPlan.length ? ps.dailyPlan : ['secureHome'])) {
      const p = ev.byId.get(id); if (!p) continue;
      const before = Number(ps.startProgress?.[id] ?? 0); const after = Math.round(p.progress() * 100);
      if (after !== before || parts.length === 0) parts.push(`${id} ${before}%->${after}%`);
    }
    if (botLog && parts.length) botLog.record(t, body.id, 'review', `D${day}: ${parts.slice(0, 2).join(', ')}`, { ok: true, reason: 'dusk_review' });
  }
  return ev;
}

// === PICK_PROJECT_GOAL ===
export function pickProjectGoal(ctx) {
  const { body, world, state, config, isBlacklisted } = ctx;
  if (!state.projects) state.projects = createProjectState();
  const ps = state.projects;
  const ev = evaluateProjects(body, world, state, config, { isBlacklisted });
  const order = [];
  const push = (id) => { if (id && ev.byId.has(id) && !order.includes(id)) order.push(id); };
  if (ps.pausedId && !ev.byId.get(ps.pausedId)?.done) push(ps.pausedId);
  if (Array.isArray(ps.aiPlan)) for (const id of ps.aiPlan) push(id);
  for (const id of (ps.dailyPlan || [])) push(id);
  const byScore = [...ev.list].sort((a, b) => b.score - a.score);
  for (const p of byScore) push(p.id);
  if (!ps.pausedId && !(Array.isArray(ps.aiPlan) && ps.aiPlan.length) && byScore.length && !byScore[0].done) {
    const idx = order.indexOf(byScore[0].id);
    if (idx > 0) { order.splice(idx, 1); order.unshift(byScore[0].id); }
  }
  for (const id of order) {
    const p = ev.byId.get(id); if (!p || p.done) continue;
    const step = p.nextStep(ctx);
    if (step) { ps.activeId = id; if (ps.pausedId === id) { ps.pausedId = null; ps.pausedAtSec = null; } return { ...step, tier: 5, projectId: id }; }
  }
  ps.activeId = 'explore';
  return ev.byId.get('explore').nextStep(ctx);
}

// === BUILD_PROJECTS_SUMMARY ===
export function buildProjectsSummary(body, world, state, config = null) {
  const ev = evaluateProjects(body, world, state, config);
  const ps = state?.projects || createProjectState();
  const rows = ev.list.filter((p) => p.id !== 'explore').map((p) => ({
    id: p.id, progressPct: Math.round(p.progress() * 100), needs: p.needs(),
    status: p.done ? 'done' : (p.id === ps.pausedId ? 'paused' : (p.id === ps.activeId ? 'active' : 'open')), score: p.score,
  }));
  const logLines = [`  ${body.id} [phase=${ev.phase} plan=${(ps.dailyPlan || []).join('>') || '-'} active=${ps.activeId || '-'}${ps.pausedId ? ` paused=${ps.pausedId}` : ''}]: ${rows.map((r) => `${r.id}=${r.progressPct}%(${r.status}${r.needs && r.status !== 'done' ? `:${r.needs}` : ''})`).join(' | ')}`];
  const aiLine = `projects: ${rows.map((r) => `${r.id}:${r.progressPct}%[${r.needs}]`).join(', ')} | food:${ev.forecast.foodDays.toFixed(1)}d water:${ev.forecast.waterDays.toFixed(1)}d nightIn:${ev.forecast.hoursToNight}h threats:${ev.forecast.recentThreatLevel}`;
  return { phase: ev.phase, plan: [...(ps.dailyPlan || [])], activeId: ps.activeId, pausedId: ps.pausedId, forecast: ev.forecast, rows, logLines, aiLine };
}
