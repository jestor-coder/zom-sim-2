// === PROJECT_BRAIN ===
// Tier 5 plan executor (N3 / N6 / A3 / A17 / L4 / L7 / L8 / L13 / L14):
// ONE plan list (dailyPlan + planSource), dawn reset to FALLBACK_PLAN, N6 real-contents runway,
// strict plan order (KEEP 13) with plan_skip done|impossible, and BACKUP rules from fallbackPlan.js.
// Zero Three.js, zero DOM, zero window.
import { TAGS, computePerimeterLayout, isClosedDoor, isPlotRipe, resolveGardenConfig } from '../world/worldIndex.js';
import { hasUsableWeapon, hasGunWithAmmo, getWeaponsTable } from './equip.js';
import { findFenceBuildTarget, findFenceUpgradeTarget, findSeenWindowToBarricade, resolveFenceConfig } from './buildFence.js';
import { bestWeaponValue, resolveValuesConfig } from './itemValue.js';
import { findBestUpgradeTarget } from './placeRep.js';
import { isDangerClockRunning, isIndoorChaseWaitActive } from './dangerModel.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { FALLBACK_PLAN, isBackupEvening, isBackupProjectAllowed, isStepBlockedByDangerClock, pickIndoorWaitWork, pickShelterCapResolution, buildBackupEveningHomeGoal, nextStepCollectWood, findFortifyMaterialTarget, annotateProjectFeasibility } from './fallbackPlan.js';
import { buildGetWeaponStep, isLocalWeaponExhausted, buildChosenWeaponPlaceStep, splitPlanPlace, planBaseId } from './weaponChoice.js';
import { buildAiPlaceStep, PLACE_PICK_PROJECTS, normalizeRiskStance } from './aiPlaceTarget.js';
import { recordAiFailure } from './aiDecision.js';
import { createRaidProjectEntries, createHelipadProjectEntry, buildHelipadStep } from '../endgame/raidProjects.js';
import { isBackupHelipadAllowed } from '../endgame/helicopter.js';
import {
  getTargetIp, isReachable, findFoodContainerTarget, findWaterTarget, findWaterContainerTarget,
  findGardenTarget, findTendGardenTarget, findGearContainerTarget, findTreeTarget,
  getBuildingDoors, canCloseDoor, findRestTarget, breakOutGoal,
} from './targetFinders.js';
export const PROJECT_IDS = Object.freeze(['localWeapon', 'collectWood', 'secureHome', 'weapon', 'foodStock', 'waterStock', 'gardenUpkeep', 'gearUpgrade', 'raid_police', 'raid_army', 'explore']);
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
export function resolveProjectsConfig(config = null) {
  const p = config?.projects || {}; const w = p.secureHomeWeights || {};
  return {
    forecastEveryGameHour: Math.max(1, Math.floor(Number(p.forecastEveryGameHour ?? 1))),
    woodBatchTarget: Math.max(4, Math.floor(Number(p.woodBatchTarget ?? 10))),
    stockDaysTarget: Math.max(0.5, Number(p.stockDaysTarget ?? 3.0)),
    waterDaysTarget: Math.max(0.5, Number(p.waterDaysTarget ?? 1.0)),
    secureHomeDonePct: clamp01(p.secureHomeDonePct ?? 0.65),
    checkFenceMinPct: Math.max(10, Math.min(100, Number(p.checkFenceMinPct ?? 50))),
    threatMemoryHours: Math.max(1, Number(p.threatMemoryHours ?? 6)),
    aiEventCallsPerDay: Math.max(0, Math.floor(Number(p.aiEventCallsPerDay ?? p.aiPlanCallsPerDay ?? 2))),
    secureHomeWeights: { home: Number(w.home ?? 0.1), barricade: Number(w.barricade ?? 0.3), fence: Number(w.fence ?? 0.6) },
  };
}
export function createProjectState() {
  return {
    activeId: null, dailyPlan: [...FALLBACK_PLAN], planSource: 'fallback', planVersion: 0,
    stepCursor: 0, aiSetDay: null, aiNote: '', stepIndex: 1, stepTotal: FALLBACK_PLAN.length,
    skippedToday: {}, everAiPlan: false, waitFirstAi: false, planDay: null, reviewDay: null, startProgress: {}, lastForecastHour: null,
    forecast: null, snapshot: {}, recentWaveAtSec: null, buildingFenceBatch: false,
    mainGoal: null, sideTripId: null, sideTripActive: false, sideTripEndedPending: false, sideTripDoneFact: '', // L3.20.14 saved AI main goal
    riskStance: 'normal', // L3.20.42 AI-only disengage stance (cautious|normal|bold)
  };
}
export function normalizeProjectState(raw) {
  const ps = { ...createProjectState(), ...(raw && typeof raw === 'object' ? JSON.parse(JSON.stringify(raw)) : {}) };
  if ((!Array.isArray(ps.dailyPlan) || !ps.dailyPlan.length) && Array.isArray(raw?.aiPlan) && raw.aiPlan.length) {
    ps.dailyPlan = raw.aiPlan.map(String); ps.planSource = 'ai';
  }
  if (!Array.isArray(ps.dailyPlan) || !ps.dailyPlan.length) { ps.dailyPlan = [...FALLBACK_PLAN]; ps.planSource = 'fallback'; }
  if (ps.planSource !== 'ai' && ps.planSource !== 'fallback') ps.planSource = raw?.usingFallback === false ? 'ai' : 'fallback';
  ps.planVersion = Number.isFinite(ps.planVersion) ? Math.floor(ps.planVersion) : 0;
  ps.stepCursor = Number.isFinite(ps.stepCursor) ? Math.max(0, Math.floor(ps.stepCursor)) : 0;
  ps.riskStance = normalizeRiskStance(ps.riskStance) || 'normal';
  delete ps.aiPlan; delete ps.aiPlanDay; delete ps.pausedId; delete ps.pausedAtSec; delete ps.usingFallback;
  return ps;
}
export function findHomeBuilding(body, world) {
  if (!body?.memory || !world) return null; const bldgs = body.memory.recall('building', body);
  for (const e of bldgs) { const o = world.getObject(e.id); if (o && o.tags?.includes(TAGS.HOME_BASE) && !o.props?.locked) return o; }
  for (const e of bldgs) { const o = world.getObject(e.id); if (o && o.kind === 'building' && !o.props?.locked) return o; }
  return null; }
export function measureHomeSecurity(world, homeObj, config = null) {
  if (!world || !homeObj) {
    return { homeChosen: false, homeId: null, fenceBuilt: 0, fenceTotal: 0, fencePct: 0, barricadedCount: 0, barricadeTotal: 0, doorBarricaded: 0, doorTotal: 0, winBarricaded: 0, winTotal: 0, safeRoomBarricaded: false, missingFence: 0, missingBar: 0, woodNeeded: 0, progress: 0 };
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
  const effMinPct = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1))) >= 6 ? Math.max(pc.checkFenceMinPct, 80) : pc.checkFenceMinPct;
  const targetFence = Math.ceil(fenceTotal * (effMinPct / 100));
  const missingFence = Math.max(0, fenceTotal - fenceBuilt); const missingBar = Math.max(0, barricadeTotal - barricadedCount);
  return {
    homeChosen: true, homeId: homeObj.id, fenceBuilt, fenceTotal, targetFence,
    fenceTargetMet: fenceTotal === 0 || fenceBuilt >= targetFence, fencePct: Math.round(fRatio * 100),
    barricadedCount, barricadeTotal, doorBarricaded: bDoor, doorTotal: doorIds.length,
    winBarricaded: bWin, winTotal: winIds.length, safeRoomBarricaded, missingFence, missingBar,
    woodNeeded: Math.max(0, targetFence - fenceBuilt) * fCfg.woodPerSegment + missingBar, progress,
  };
}
// === N6: RUNWAY = CARRIED + SEARCHED HOME CONTAINERS + GARDENS RIPE <= 24H ===
export function estimateSupplyDays(body, world, config = null, nowSec = 0) {
  const hRate = Math.max(0.5, Number(config?.needs?.hungerPerGameHour ?? 2)) * 24;
  const tRate = Math.max(0.5, Number(config?.needs?.thirstPerGameHour ?? 6)) * 24;
  let foodUnits = body ? body.countItem('food') : 0;
  let waterUnits = body ? body.countItem('water_bottle') : 0;
  const gCfg = resolveGardenConfig(config);
  const homeId = findHomeBuilding(body, world)?.id || null;
  let knownWaterSrc = false;
  if (body?.memory) {
    for (const e of body.memory.recall(null, body)) {
      if (e.kind === 'water_source') knownWaterSrc = true;
      else if (e.kind === 'garden_plot') {
        const o = world?.getObject?.(e.id);
        if ((o && isPlotRipe(o, nowSec + 86400)) || e.state === 'ripe' || (Number.isFinite(e.readyAtGameSec) && e.readyAtGameSec <= nowSec + 86400)) foodUnits += gCfg.yield * 0.5;
      } else if (homeId && e.buildingId === homeId && e.searched && Array.isArray(e.contents) && e.state !== 'empty' && e.state !== 'broken' && e.state !== 'locked') {
        for (const c of e.contents) {
          if (c.item === 'food' && c.qty > 0) foodUnits += c.qty * 0.5;
          if (c.item === 'water_bottle' && c.qty > 0) waterUnits += c.qty * 0.5;
        }
      }
    }
  }
  const foodDays = Math.round(((foodUnits * 35 + Math.max(0, Number(body?.hunger ?? 50))) / hRate) * 10) / 10;
  const wBonus = knownWaterSrc ? (body?.hasItem?.('empty_bottle', 1) ? 0.45 : 0.25) : 0;
  const waterDays = Math.round(((waterUnits * 40 + Math.max(0, Number(body?.thirst ?? 50))) / tRate + wBonus) * 10) / 10;
  return { foodDays, waterDays, foodUnits, waterUnits };
}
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
function nextStepSecureHome(ctx, homeSec, pc, isBlk, isGuarded) {
  const { body, world, curTile, state, config } = ctx;
  const homeObj = homeSec.homeChosen ? world.getObject(homeSec.homeId) : null;
  if (!homeObj) return null;
  const woodQty = body.countItem('wood'); const fCfg = resolveFenceConfig(config);
  const canOut = !ctx.dangerClockRunning && !ctx.inShelterWin && !ctx.isNight;
  if (homeSec.missingBar > 0 && woodQty >= 1 && (canOut || ctx.indoorsBldgId === homeObj.id)) {
    const win = findSeenWindowToBarricade(body, world, curTile, homeObj.id, isBlk);
    if (win && !isGuarded(win.ip)) return { tier: 5, name: 'barricadeHome', score: 50, need: 'base', needVal: Math.round(homeSec.progress * 100), targetId: win.id, windowId: win.id, ip: win.ip, plan: 'home_barricade_window', projectId: 'secureHome' };
    const doors = getBuildingDoors(world, homeObj);
    if (doors.length > 1) {
      const extraD = doors.slice(1).find((d) => !d.props?.boarded && d.props?.state !== 'barricaded' && !d.props?.locked && !isBlk(d.id) && body.memory.knows(d.id) && (isClosedDoor(d) || canCloseDoor(body, world, d.id)) && (() => { const ip = getTargetIp(world, d.id, ['exit']); return Boolean(ip && !isGuarded(ip) && isReachable(world, curTile, ip)); })());
      if (extraD) return { tier: 5, name: 'barricadeHome', score: 50, need: 'base', needVal: Math.round(homeSec.progress * 100), targetId: extraD.id, doorId: extraD.id, ip: getTargetIp(world, extraD.id, ['exit']), plan: 'home_barricade_door', projectId: 'secureHome' };
    }
    if (ctx.indoorsBldgId === homeObj.id) return { tier: 5, name: 'lookAround', score: 50, need: 'base', needVal: 0, targetId: homeObj.id, buildingId: homeObj.id, ip: null, plan: 'look_around_scan', projectId: 'secureHome' };
    const eDoor = doors.find((d) => !d.props?.locked && !d.props?.boarded && d.props?.state !== 'barricaded' && d.props?.insideTile && !isGuarded(d.props.insideTile) && isReachable(world, curTile, d.props.insideTile));
    if (eDoor) return { tier: 5, name: 'barricadeHome', score: 50, need: 'base', needVal: 0, targetId: homeObj.id, ip: { tx: eDoor.props.insideTile.tx, tz: eDoor.props.insideTile.tz }, plan: 'home_scan_windows', projectId: 'secureHome' };
  }
  const ps = state?.projects || null; const batchNeed = Math.min(homeSec.woodNeeded, pc.woodBatchTarget);
  if (ps) { if (woodQty >= batchNeed && woodQty >= fCfg.woodPerSegment) ps.buildingFenceBatch = true; else if (woodQty < fCfg.woodPerSegment) ps.buildingFenceBatch = false; }
  const preferBuildNow = Boolean(ps?.buildingFenceBatch && woodQty >= fCfg.woodPerSegment);
  if (canOut && !preferBuildNow && homeSec.woodNeeded > 0 && woodQty < batchNeed && body.canAddItem('wood', 1)) {
    const tree = findTreeTarget(body, world, curTile, isBlk, config, state);
    if (tree) return { tier: 5, name: 'gatherWood', score: 50, need: 'wood', needVal: woodQty, targetId: tree.id, ip: tree.ip, plan: 'chop', projectId: 'secureHome' };
    const cw = nextStepCollectWood(ctx, homeSec, isBlk); if (cw) return { ...cw, projectId: 'secureHome' };
  }
  if (canOut && homeSec.fenceBuilt > 0 && (body.hasItem('concrete', fCfg.upgradeCost) || body.hasItem('steel', fCfg.upgradeCost))) { const uTarget = findFenceUpgradeTarget(body, world, curTile, homeObj.id, isBlk, config); if (uTarget && !isGuarded(uTarget.ip)) return { tier: 5, name: 'upgradeFence', score: 52, need: 'base', needVal: Math.round(homeSec.progress * 100), targetId: uTarget.baseId, segmentId: uTarget.segmentId, fenceTile: uTarget.tile, fenceKey: uTarget.key, material: uTarget.material, ip: uTarget.ip, plan: 'upgrade_fence', projectId: 'secureHome' }; }
  if (canOut && homeSec.missingFence > 0 && woodQty >= fCfg.woodPerSegment) {
    const fTarget = findFenceBuildTarget(body, world, curTile, isBlk);
    if (fTarget && !isGuarded(fTarget.ip)) return { tier: 5, name: 'buildFence', score: 50, need: 'wood', needVal: woodQty, targetId: fTarget.baseId, fenceTile: fTarget.tile, fenceKey: fTarget.key, ip: fTarget.ip, plan: 'build_fence', projectId: 'secureHome' };
  }
  if (canOut && homeSec.fenceTargetMet && homeSec.fenceBuilt > 0) { const matSrc = findFortifyMaterialTarget(body, world, curTile, isBlk, state, config); if (matSrc) return { tier: 5, name: 'collectWood', score: 49, need: 'fortify', needVal: 0, targetId: matSrc.id, ip: matSrc.ip, plan: matSrc.plan, projectId: 'secureHome' }; }
  if (canOut && homeSec.woodNeeded > 0 && woodQty < fCfg.woodPerSegment) {
    return breakOutGoal(world, curTile, ctx.indoors, 'wood', woodQty, 45, 5) ||
      (hasUsableWeapon(body, config) ? { tier: 5, name: 'explore', score: 45, need: 'wood', needVal: woodQty, targetId: null, ip: null, plan: 'explore', preferBuildings: false, projectId: 'secureHome' } : null);
  }
  return null;
}
// === L3.20.14 SAVED MAIN GOAL (AI path only) ===
// The AI's main goal stays saved on the bot; side trips (water/food/weapon/gear) do not erase it.
export const SIDE_TRIP_IDS = Object.freeze(['waterStock', 'foodStock', 'localWeapon', 'weapon', 'gearUpgrade', 'get_weapon']);
export function isAiFullHomeGoal(state) {
  const ps = state?.projects;
  return Boolean(ps && ps.planSource === 'ai' && planBaseId(ps.mainGoal) === 'secureHome');
}
export function rememberAiMainGoal(ps, ids) {
  if (!ps || !Array.isArray(ids) || !ids.length) return;
  const clean = ids.map(String);
  const mainPick = clean.find((entry) => !SIDE_TRIP_IDS.includes(planBaseId(entry)));
  if (mainPick) ps.mainGoal = mainPick; else if (!ps.mainGoal) ps.mainGoal = clean[0];
}
function hasEmptyCarriedGun(body, config) {
  if (!body || typeof body.hasItem !== 'function') return false;
  const tbl = getWeaponsTable(config);
  for (const gId of ['pistol', 'shotgun', 'rifle']) {
    const ammo = tbl[gId]?.ammo;
    if (ammo && body.hasItem(gId, 1) && !body.hasItem(ammo, 1)) return true;
  }
  return false;
}
function hasLowCarriedGunAmmo(body, config) {
  if (!body || typeof body.hasItem !== 'function') return false;
  const tbl = getWeaponsTable(config);
  for (const gId of ['pistol', 'shotgun', 'rifle']) {
    const ammo = tbl[gId]?.ammo;
    if (ammo && body.hasItem(gId, 1) && body.countItem(ammo) < 15) return true;
  }
  return false;
}
function findAiSupportGearTarget(body, world, curTile, isBlk, state, config, indoorsBldgId, ignoreGuarded = false) {
  if (!body?.memory || !world) return null;
  const tbl = getWeaponsTable(config);
  const wanted = new Set();
  for (const gId of ['pistol', 'shotgun', 'rifle']) {
    const ammo = tbl[gId]?.ammo;
    if (ammo && body.hasItem(gId, 1) && body.countItem(ammo) < 15) wanted.add(ammo);
  }
  if (!body.hasItem('police_vest', 1) && !body.hasItem('military_armour', 1)) { wanted.add('police_vest'); wanted.add('military_armour'); }
  if (!body.hasItem('bandage', 1) && !body.hasItem('antibiotics', 1)) { wanted.add('bandage'); wanted.add('antibiotics'); }
  if (!body.hasItem('grenade', 1)) wanted.add('grenade');
  if (!wanted.size) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const day = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));
  for (const e of body.memory.recall(null, body)) {
    if (skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    if (!Array.isArray(e.contents) || !e.contents.some((c) => c && wanted.has(c.item) && c.qty > 0)) continue;
    const obj = world.getObject(e.id);
    if (!obj || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    if (day === 1 && /(?:army|armoury|barracks|watchtower)/i.test(`${e.id} ${obj.props?.buildingId || ''}`)) continue;
    const ip = getTargetIp(world, e.id, ['search']);
    if (ip && (ignoreGuarded || !isGuardedByZombie(body, world, ip, nowSec, config).guarded) && isReachable(world, curTile, ip)) {
      return { tier: 5, name: 'upgradeGear', score: 42, need: 'gear', needVal: 0, targetId: e.id, ip, plan: 'gear_search', projectId: 'gearUpgrade' };
    }
  }
  const bldgs = day === 1
    ? ['police_station', 'pharmacy', 'st_jude_hospital', 'hardware_store', 'warehouse', 'auto_garage']
    : ['police_station', 'pharmacy', 'st_jude_hospital', 'hardware_store', 'warehouse', 'auto_garage', 'army_armoury', 'army_barracks', 'army_watchtower'];
  for (const bId of bldgs) {
    if ((indoorsBldgId && indoorsBldgId === bId) || skipped(bId) || state?.sweptBuildings?.[bId]) continue;
    const bMem = body.memory.get(bId);
    if (bMem && (bMem.swept || bMem.state === 'swept')) continue;
    const bObj = world.getObject(bId);
    if (!bObj || bObj.props?.locked === true) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if ((ignoreGuarded || !isGuardedByZombie(body, world, ip, nowSec, config).guarded) && isReachable(world, curTile, ip)) {
        if (!body.memory.knows(bId)) body.memory.seed({ id: bId, kind: 'building', x: Number(bObj.pose?.x) || 0, z: Number(bObj.pose?.z) || 0, state: 'unvisited', seenAt: 0, swept: false, localKnowledge: true });
        return { tier: 5, name: 'upgradeGear', score: 42, need: 'gear', needVal: 0, targetId: bId, ip, plan: 'gear_enter', projectId: 'gearUpgrade' };
      }
    }
  }
  return null;
}
function findAmmoForEmptyGunTarget(body, world, curTile, isBlk, state, config, indoorsBldgId) {
  if (!body?.memory || !world) return null;
  const tbl = getWeaponsTable(config);
  const wantedAmmo = new Set();
  for (const gId of ['pistol', 'shotgun', 'rifle']) {
    const ammo = tbl[gId]?.ammo;
    if (ammo && body.hasItem(gId, 1) && !body.hasItem(ammo, 1)) wantedAmmo.add(ammo);
  }
  if (!wantedAmmo.size) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const day = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));
  for (const e of body.memory.recall(null, body)) {
    if (skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    if (!Array.isArray(e.contents) || !e.contents.some((c) => c && wantedAmmo.has(c.item) && c.qty > 0)) continue;
    const obj = world.getObject(e.id);
    if (!obj || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    if (day === 1 && /(?:army|armoury|barracks|watchtower)/i.test(`${e.id} ${obj.props?.buildingId || ''}`)) continue;
    const ip = getTargetIp(world, e.id, ['search']);
    if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
      return { tier: 5, name: 'upgradeGear', score: 42, need: 'ammo', needVal: 0, targetId: e.id, ip, plan: 'gear_search', projectId: 'gearUpgrade' };
    }
  }
  const ammoBldgs = day === 1 ? ['police_station'] : ['police_station', 'army_armoury', 'army_barracks', 'army_watchtower'];
  for (const bId of ammoBldgs) {
    if ((indoorsBldgId && indoorsBldgId === bId) || skipped(bId) || state?.sweptBuildings?.[bId]) continue;
    const bMem = body.memory.get(bId);
    if (bMem && (bMem.swept || bMem.state === 'swept')) continue;
    const bObj = world.getObject(bId);
    if (!bObj || bObj.props?.locked === true) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (!isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        return { tier: 5, name: 'upgradeGear', score: 42, need: 'ammo', needVal: 0, targetId: bId, ip, plan: 'gear_enter', projectId: 'gearUpgrade' };
      }
    }
  }
  return null;
}
function countUpgradeableFences(world, homeId) {
  if (!world || !homeId) return 0;
  let n = 0;
  const { fences, gates } = computePerimeterLayout(world, homeId);
  for (const pt of [...fences, ...gates]) for (const o of world.objectAt(pt.tx, pt.tz)) {
    if (o.kind === 'fence_segment' && !o.props?.broken && o.props?.state !== 'broken') {
      const m = String(o.props?.material || 'wood');
      if (m === 'wood' || m === 'concrete') n += 1;
    }
  }
  return n;
}
function makeAiFullHomeSec(world, hs, config) {
  if (!hs?.homeChosen) return hs;
  const fCfg = resolveFenceConfig(config); const counts = {};
  const { fences, gates } = computePerimeterLayout(world, hs.homeId);
  for (const pt of [...fences, ...gates]) for (const o of world.objectAt(pt.tx, pt.tz)) {
    if (o.kind === 'fence_segment' && !o.props?.broken && o.props?.state !== 'broken') { const m = String(o.props?.material || 'wood'); counts[m] = (counts[m] || 0) + 1; }
  }
  const upgradeLeft = (counts.wood || 0) + (counts.concrete || 0);
  const fenceMaterial = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || 'none';
  return { ...hs, woodNeeded: hs.missingFence * fCfg.woodPerSegment + hs.missingBar, fenceTargetMet: hs.missingFence === 0, upgradeLeft, fenceMaterial, fenceCounts: counts };
}
export function evaluateProjects(body, world, state, config = null, opts = {}) {
  const pc = resolveProjectsConfig(config); const fc = opts.forecast || computeForecast(body, world, state, config);
  const nowSec = fc.nowSec; const curTile = body.getTile(world);
  const aiFullHome = isAiFullHomeGoal(state); // L3.20.14
  const forAiMenu = Boolean(opts.forAiMenu || state?.projects?.planSource === 'ai');
  const homeSec = aiFullHome ? makeAiFullHomeSec(world, fc.homeSec, config) : fc.homeSec;
  const isBlk = opts.isBlacklisted || ((id) => isAvoided(state, id, nowSec));
  const vc = resolveValuesConfig(config); const gCfg = resolveGardenConfig(config);
  const isGuarded = (ip) => isGuardedByZombie(body, world, ip, nowSec, config).guarded;
  const armed = hasUsableWeapon(body, config); const gunArmed = hasGunWithAmmo(body, config);
  const weaponProg = gunArmed ? 1.0 : (armed ? 0.65 : 0);
  const knownPlots = body?.memory ? body.memory.recall('garden_plot', body) : [];
  let plotsGood = 0;
  for (const pe of knownPlots) {
    const po = world.getObject(pe.id);
    if (!po || isPlotRipe(po, nowSec) || (Number.isFinite(po.props?.lastTendedAtGameSec) && (nowSec - po.props.lastTendedAtGameSec) < gCfg.tendCooldownSec)) plotsGood += 1;
  }
  const gardenProg = knownPlots.length ? clamp01(plotsGood / knownPlots.length) : 1;
  const upgGap = Math.max(0, 9 - bestWeaponValue(body, config));
  const fCfg = resolveFenceConfig(config); const woodCarried = body.countItem('wood'); const woodNeed = homeSec.homeChosen ? homeSec.woodNeeded : 0;
  const batchTarget = woodNeed > 0 ? Math.min(woodNeed, pc.woodBatchTarget) : 0;
  const totalHomeWood = homeSec.homeChosen ? (Number(homeSec.targetFence || 0) * fCfg.woodPerSegment + Number(homeSec.barricadeTotal || 0)) : 0;
  const totalBatches = Math.max(1, Math.ceil(Math.max(woodNeed, totalHomeWood) / pc.woodBatchTarget));
  const curBatch = Math.min(totalBatches, Math.floor(Math.max(0, totalHomeWood - woodNeed) / pc.woodBatchTarget) + 1);
  const hasUpgMat = homeSec.fenceBuilt > 0 && (body.hasItem('concrete', fCfg.upgradeCost) || body.hasItem('steel', fCfg.upgradeCost));
  const fenceUpgLeft = (forAiMenu && homeSec.homeChosen && homeSec.fenceBuilt > 0) ? (aiFullHome ? homeSec.upgradeLeft : countUpgradeableFences(world, homeSec.homeId)) : 0;
  const cwDone = woodNeed <= 0 || woodCarried >= batchTarget;
  const secDone = homeSec.homeChosen && homeSec.safeRoomBarricaded && homeSec.fenceTargetMet && !hasUpgMat && !(aiFullHome && homeSec.upgradeLeft > 0) && !(forAiMenu && fenceUpgLeft > 0);
  const secWoodShort = !secDone && !hasUpgMat && homeSec.homeChosen && woodNeed > 0 && woodCarried < Math.min(woodNeed, fCfg.woodPerSegment);
  const emptyCarriedGun = forAiMenu && hasEmptyCarriedGun(body, config);
  const aiNeedsSupportGear = forAiMenu && (emptyCarriedGun || hasLowCarriedGunAmmo(body, config) || (!body.hasItem('police_vest', 1) && !body.hasItem('military_armour', 1)) || (!body.hasItem('bandage', 1) && !body.hasItem('antibiotics', 1)) || !body.hasItem('grenade', 1));
  const list = [
    {
      id: 'localWeapon', progress: () => weaponProg, done: armed, impossible: false, // L3.20.10: no houses-swept gate on localWeapon
      impossibleReason: 'no weapons in nearby houses', needs: () => (armed ? 'armed' : 'find local weapon'),
      label: () => (weaponProg > 0 ? `localWeapon(${Math.round(weaponProg * 100)}%)` : 'localWeapon'),
      nextStep: (ctx) => { if (armed) return null; if (ctx.weaponPlace) return buildChosenWeaponPlaceStep(body, world, curTile, state, config, isBlk, ctx.indoorsBldgId, ctx.weaponPlace, 'localWeapon'); const gear = findGearContainerTarget(body, world, curTile, isBlk, ctx.visitedSet, state, ctx.indoorsBldgId, config, { localOnly: true }); return gear ? { tier: 5, name: 'gearUp', score: 50, need: 'weapon', needVal: 0, targetId: gear.id, ip: gear.ip, plan: gear.plan, projectId: 'localWeapon' } : (breakOutGoal(world, curTile, ctx.indoors, 'weapon', 0, 40, 5) || null); },
    },
    { id: 'collectWood', progress: () => (batchTarget > 0 ? clamp01(woodCarried / batchTarget) : 1), done: cwDone, needs: () => (cwDone ? 'enough wood' : `needs ${Math.max(0, batchTarget - woodCarried)} wood (batch ${curBatch} of ${totalBatches})`), label: () => `collectWood(${woodCarried}/${batchTarget})`, nextStep: (ctx) => (cwDone ? null : nextStepCollectWood(ctx, homeSec, isBlk)) },
    {
      id: 'secureHome', progress: () => homeSec.progress, meta: homeSec, done: secDone, impossible: !secDone && (!homeSec.homeChosen || secWoodShort),
      impossibleReason: !homeSec.homeChosen ? 'no home known' : (secWoodShort ? `have ${woodCarried}, needs ${batchTarget} wood -> collectWood (batch ${curBatch} of ${totalBatches})` : ''),
      needs: () => (!homeSec.homeChosen ? 'find home' : (woodNeed > 0 ? `${woodNeed} wood` : 'secured')), label: () => `secureHome(${Math.round(homeSec.progress * 100)}%)`,
      nextStep: (ctx) => nextStepSecureHome(ctx, homeSec, pc, isBlk, isGuarded),
    },
    {
      id: 'weapon', progress: () => weaponProg, done: armed, needs: () => (gunArmed ? 'armed(gun)' : (armed ? 'armed(melee)' : 'find weapon')),
      label: () => (weaponProg > 0 ? `weapon(${Math.round(weaponProg * 100)}%)` : 'weapon'),
      nextStep: (ctx) => {
        if (armed) return null;
        const chosenWpn = buildChosenWeaponPlaceStep(body, world, curTile, state, config, isBlk, ctx.indoorsBldgId, ctx.weaponPlace || 'gear', 'weapon');
        if (chosenWpn) return chosenWpn;
        const gear = findGearContainerTarget(body, world, curTile, isBlk, ctx.visitedSet, state, ctx.indoorsBldgId, config);
        if (gear) return { tier: 5, name: 'gearUp', score: 50, need: 'weapon', needVal: 0, targetId: gear.id, ip: gear.ip, plan: gear.plan, projectId: 'weapon' };
        return breakOutGoal(world, curTile, ctx.indoors, 'weapon', 0, 40, 5) || { tier: 5, name: 'explore', score: 40, need: 'weapon', needVal: 0, targetId: null, ip: null, plan: 'explore', preferBuildings: true, projectId: 'weapon' };
      },
    },
    {
      id: 'foodStock', progress: () => clamp01(fc.foodDays / pc.stockDaysTarget), done: fc.foodDays >= pc.stockDaysTarget && (!forAiMenu || body.countItem('food') > 0),
      needs: () => (fc.foodDays >= pc.stockDaysTarget ? 'stocked' : `${Math.max(0, pc.stockDaysTarget - fc.foodDays).toFixed(1)}d food`),
      label: () => `foodStock(${fc.foodDays.toFixed(1)}d)`,
      nextStep: (ctx) => {
        if (body.countItem('food') >= 5) return null;
        const cont = findFoodContainerTarget(body, world, curTile, isBlk, config, state, ctx.indoorsBldgId, { isCritical: false });
        const garden = findGardenTarget(body, world, curTile, isBlk, nowSec, config, { isCritical: false }, state);
        const stock = (garden && (!cont || !Number.isFinite(cont.dist) || garden.dist <= cont.dist + 10)) ? garden : (cont || garden);
        return stock ? { tier: 5, name: 'eatFood', score: 46, need: 'stock', needVal: body.countItem('food'), targetId: stock.id, ip: stock.ip, plan: stock.plan, projectId: 'foodStock' } : null;
      },
    },
    {
      id: 'waterStock', progress: () => clamp01(fc.waterDays / pc.waterDaysTarget),
      done: fc.waterDays >= pc.waterDaysTarget && body.countItem('water_bottle') >= Math.min(2, vc.waterCarryMax),
      needs: () => (fc.waterDays >= pc.waterDaysTarget ? 'stocked' : `${Math.max(0, pc.waterDaysTarget - fc.waterDays).toFixed(1)}d water`),
      label: () => `waterStock(${fc.waterDays.toFixed(1)}d)`,
      nextStep: (ctx) => {
        if (ctx.inShelterWin) return null;
        if (body.hasItem('empty_bottle', 1) && body.countItem('water_bottle') < vc.waterCarryMax) {
          const ws = findWaterTarget(body, world, curTile, isBlk, config, state, { isCritical: false });
          if (ws) return { tier: 5, name: 'drinkWater', score: 44, need: 'stock', needVal: body.countItem('water_bottle'), targetId: ws.id, ip: ws.ip, plan: 'fill_stock', projectId: 'waterStock' };
        }
        if (!body.hasItem('water_bottle', 1)) {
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
      nextStep: (ctx) => {
        if (ctx.inShelterWin || ctx.isNight) return null;
        if (body.countItem('food') < 4) {
          const ripe = findGardenTarget(body, world, curTile, isBlk, nowSec, config, { isCritical: false }, state);
          if (ripe) return { tier: 5, name: 'eatFood', score: 42, need: 'garden', needVal: 0, targetId: ripe.id, ip: ripe.ip, plan: 'harvest_garden', projectId: 'gardenUpkeep' };
        }
        const tend = findTendGardenTarget(body, world, curTile, isBlk, nowSec, config, state);
        return tend ? { tier: 5, name: 'tendGarden', score: 38, need: 'garden', needVal: 0, targetId: tend.id, ip: tend.ip, plan: 'tend_garden', projectId: 'gardenUpkeep' } : null;
      },
    },
    {
      id: 'gearUpgrade', progress: () => clamp01(bestWeaponValue(body, config) / 9), done: !emptyCarriedGun && upgGap < vc.upgradeGapMin && !aiNeedsSupportGear,
      needs: () => (emptyCarriedGun ? 'gun ammo' : (upgGap >= vc.upgradeGapMin ? `weapon +${Math.round(upgGap)}` : (aiNeedsSupportGear ? 'ammo/gear/meds' : 'maxed'))),
      label: () => `gearUpgrade(${Math.round(clamp01(bestWeaponValue(body, config) / 9) * 100)}%)`,
      nextStep: (ctx) => {
        const upg = findBestUpgradeTarget(body, world, curTile, config, isBlk, state, { isReachable, getTargetIp, indoorsBuildingId: ctx.indoorsBldgId, isGuarded });
        if (upg) return { tier: 5, name: 'upgradeGear', score: upg.score, need: 'upgrade', needVal: Math.round(upg.rawGap), targetId: upg.id, ip: upg.ip, plan: upg.plan, projectId: 'gearUpgrade' };
        if (emptyCarriedGun) {
          const ammoStep = findAmmoForEmptyGunTarget(body, world, curTile, isBlk, state, config, ctx.indoorsBldgId);
          if (ammoStep) return ammoStep;
        }
        if (forAiMenu) return findAiSupportGearTarget(body, world, curTile, isBlk, state, config, ctx.indoorsBldgId, Boolean(ctx?.ignoreGuarded));
        return null;
      },
    },
    {
      id: 'explore', progress: () => clamp01((state?.visited?.length || 0) / 120), done: !forAiMenu && (state?.visited?.length || 0) >= 120,
      needs: () => 'scout', label: () => `explore(${Math.round(clamp01((state?.visited?.length || 0) / 120) * 100)}%)`,
      nextStep: (ctx) => breakOutGoal(world, curTile, ctx.indoors, 'explore', state?.visited?.length || 0, 15, 5) || { tier: 5, name: 'explore', score: 15, need: 'explore', needVal: state?.visited?.length || 0, targetId: null, ip: null, plan: 'explore', preferBuildings: false, projectId: 'explore' },
    },
  ];
  list.push(...createRaidProjectEntries({ body, world, curTile, state, config, isBlk }));
  if (opts.checkFeasibility) annotateProjectFeasibility(list, { body, world, curTile, state, config, isBlk, indoorsBldgId: opts.indoorsBldgId || null, visitedSet: opts.visitedSet || null });
  const byId = new Map(list.map((p) => [p.id, p]));
  byId.set('get_weapon', { id: 'get_weapon', progress: () => weaponProg, done: armed, needs: () => (armed ? 'armed' : `get weapon (${state?.weaponChoice?.chosenPlaceId || 'place'})`), label: () => `get_weapon(${state?.weaponChoice?.chosenPlaceId || '-'})`, nextStep: (ctx) => (armed ? null : buildGetWeaponStep(body, world, curTile, state, config, isBlk, ctx.indoorsBldgId, { ignoreGuarded: Boolean(ctx?.ignoreGuarded) })) });
  byId.set('go_helipad', createHelipadProjectEntry({ body, world, curTile, state, config }));
  return { list, byId, forecast: fc };
}
export function updateProjectPlanning(body, world, state, botLog, config = null, opts = {}) {
  if (!state.projects) state.projects = createProjectState();
  const ps = state.projects; const pc = resolveProjectsConfig(config);
  const t = world?.getTime?.(); const day = Math.max(1, Math.floor(Number(t?.day ?? 1)));
  const hour = Number.isFinite(t?.hourFloat) ? t.hourFloat : Number(t?.hour ?? 8);
  const dawnHour = Number(config?.time?.dawn ?? 6);
  const duskHour = Math.max(0, Number(config?.brain?.ladder?.shelterHour ?? 19) - Number(config?.brain?.ladder?.shelterLeadHours ?? 1));
  const absHour = Math.floor(Math.max(0, Number(state.gameTimeSec ?? 0)) / 3600);
  const needDawnReset = ps.planDay === null || (ps.planDay !== day && hour >= dawnHour);
  if (!opts.force && ps.lastForecastHour !== null && absHour - ps.lastForecastHour < pc.forecastEveryGameHour && !needDawnReset && (ps.reviewDay === day || hour < duskHour)) return null;
  const ev = evaluateProjects(body, world, state, config, opts);
  ps.lastForecastHour = absHour;
  ps.forecast = { foodHoursLeft: ev.forecast.foodHoursLeft, waterHoursLeft: ev.forecast.waterHoursLeft, foodDays: ev.forecast.foodDays, waterDays: ev.forecast.waterDays, baseSafetyPct: ev.forecast.baseSafetyPct, hoursToNight: ev.forecast.hoursToNight, recentThreatLevel: ev.forecast.recentThreatLevel };
  for (const p of ev.list) ps.snapshot[p.id] = { progress: Math.round(p.progress() * 100), needs: p.needs(), status: p.done ? 'done' : (p.id === ps.activeId ? 'active' : 'open') };
  if (needDawnReset) {
    ps.planDay = day; ps.skippedToday = {};
    const keepTodayAi = ps.planSource === 'ai' && ps.aiSetDay === day && Array.isArray(ps.dailyPlan) && ps.dailyPlan.length > 0;
    if (!keepTodayAi && ps.everAiPlan) { // L3.20.47: dawn keeps yesterday's full AI plan (with :place) until the new dawn reply arrives
      if (!(ps.planSource === 'ai' && Array.isArray(ps.dailyPlan) && ps.dailyPlan.length > 0)) {
        ps.dailyPlan = ps.mainGoal ? [ps.mainGoal] : [...FALLBACK_PLAN];
      }
      ps.planSource = 'ai'; ps.stepCursor = 0;
      ps.planVersion = (Number(ps.planVersion) || 0) + 1;
      if (state) state.resumableStep = null;
    } else if (!keepTodayAi) {
      ps.dailyPlan = [...FALLBACK_PLAN]; ps.planSource = 'fallback'; ps.stepCursor = 0;
      ps.planVersion = (Number(ps.planVersion) || 0) + 1;
      if (state) state.resumableStep = null;
    }
    ps.startProgress = {};
    for (const p of ev.list) ps.startProgress[p.id] = Math.round(p.progress() * 100);
    if (botLog) botLog.record(t, body.id, 'plan', `D${day}: ${ps.dailyPlan.map((id) => ev.byId.get(id)?.label?.() || id).join(' > ')}`, { ok: true, reason: 'daily_plan' });
  }
  if (ps.reviewDay !== day && hour >= duskHour && ps.planDay === day) {
    ps.reviewDay = day;
    const parts = [];
    for (const id of (ps.dailyPlan.length ? ps.dailyPlan : FALLBACK_PLAN)) {
      const p = ev.byId.get(id); if (!p) continue;
      const before = Number(ps.startProgress?.[id] ?? 0); const after = Math.round(p.progress() * 100);
      if (after !== before || !parts.length) parts.push(`${id} ${before}%->${after}%`);
    }
    if (botLog && parts.length) botLog.record(t, body.id, 'review', `D${day}: ${parts.slice(0, 2).join(', ')}`, { ok: true, reason: 'dusk_review' });
  } return ev;
}
function pickProjectGoalInner(ctx) {
  const { body, world, curTile, state, config, isBlacklisted, botLog, indoors } = ctx;
  if (!state.projects) state.projects = createProjectState();
  const ps = state.projects;
  if (!ps.skippedToday || typeof ps.skippedToday !== 'object') ps.skippedToday = {};
  const planVer = Number(ps.planVersion || 0);
  if (ps.waitFirstAi && !ps.everAiPlan && ps.planSource !== 'ai') return { tier: 5, name: 'waitAiPlan', score: 1, need: 'wait', needVal: 0, targetId: null, ip: null, plan: 'helipad_wait', planVersion: planVer }; // L3.20.11: stand until the first AI plan
  if (state.shelterCapPending && indoors) { const capStep = pickShelterCapResolution(ctx, planVer, { getBuildingDoors, isReachable }); if (capStep) return capStep; }
  const capBlocked = Boolean(indoors && (state.shelterStayCapped || (ctx.isDaytime && Number(state.dayWaitSec || 0) >= Number(ctx.dCfg?.chaseWaitDayCapSec ?? 6900))));
  const isAiPlan = ps.planSource === 'ai';
  const dangerClock = !isAiPlan && !state.aiCommitment && !capBlocked && (isDangerClockRunning(state, state.gameTimeSec, config) || isIndoorChaseWaitActive(state, state.gameTimeSec, ctx.indoorsClosed, config, ctx.isDaytime));
  const stepCtx = { ...ctx, dangerClockRunning: dangerClock };
  if (state.resumableStep && state.resumableStep.planVersion === planVer) {
    const r = state.resumableStep; state.resumableStep = null;
    const targetGone = r.targetId && ((body.memory && !body.memory.knows(r.targetId)) || isAvoided(state, r.targetId, state.gameTimeSec));
    if (!targetGone && !isStepBlockedByDangerClock(r, dangerClock, stepCtx)) return { ...r, tier: 5 };
  }
  const ev = evaluateProjects(body, world, state, config, { isBlacklisted });
  const day = Math.max(1, Math.floor(Number(world?.getTime?.()?.day ?? 1)));
  const logSkip = (id, reason) => { const key = `${day}|${id}|${reason}`; if (ps.skippedToday[key]) return; ps.skippedToday[key] = true; if (botLog) botLog.record(world?.getTime?.(), body.id, 'plan_skip', `${id} ${reason}`, { ok: true, reason }); if (reason === 'impossible') recordAiFailure(state, '', `${id} impossible`); };
  const isFallback = ps.planSource !== 'ai';
  if (isFallback && isBackupHelipadAllowed(world?.getTime?.(), config)) { const hStep = buildHelipadStep(body, world, curTile, state, config, { isBackup: true }); if (hStep && !isStepBlockedByDangerClock(hStep, dangerClock, stepCtx)) { ps.activeId = 'go_helipad'; return { ...hStep, tier: 5, planVersion: planVer }; } }
  const evening = isFallback && isBackupEvening(world, config);
  if (evening && !indoors && !dangerClock) {
    const goHome = buildBackupEveningHomeGoal(body, world, curTile, state, config, { findRestTarget, isReachable });
    if (goHome) return { ...goHome, planVersion: planVer };
  }
  // L3.20.42: Active squad raid (rally -> travel -> raid on shared targetPlace)
  const activeSquad = ctx.squads?.getSquadForBot?.(body.id) || null;
  if (activeSquad && !dangerClock && !ctx.inShelterWin) {
    if (activeSquad.phase === 'rally' || activeSquad.phase === 'travel') {
      const sqStep = ctx.squads.getSquadStepForBot(body, world, curTile, state, config, isBlacklisted, ctx.survivors || []);
      if (sqStep) { ps.activeId = activeSquad.projectId; return { ...sqStep, tier: 5, planVersion: planVer }; }
    } else if (activeSquad.phase === 'raid') {
      const rStep = buildAiPlaceStep({
        body, world, curTile, state, config, isBlk: isBlacklisted,
        indoorsBldgId: ctx.indoorsBldgId, projectId: activeSquad.projectId, placeId: activeSquad.targetPlace, ignoreGuarded: true,
      });
      if (rStep) { ps.activeId = activeSquad.projectId; return { ...rStep, tier: 5, squadId: activeSquad.id, planVersion: planVer }; }
    }
  }
  const planList = (Array.isArray(ps.dailyPlan) && ps.dailyPlan.length ? ps.dailyPlan : FALLBACK_PLAN).filter((id) => ev.byId.has(planBaseId(id)));
  const startIdx = isFallback && Number.isFinite(ps.stepCursor) ? Math.min(planList.length, Math.max(0, ps.stepCursor)) : 0;
  const tryList = (list, fromIdx, source) => {
    const useEv = source === 'fallback' && isBackupEvening(world, config);
    for (let i = fromIdx; i < list.length; i += 1) {
      const [id, chosenPlace] = splitPlanPlace(list[i]); const p = ev.byId.get(id); if (!p) continue;
      const isExplicitAiPlace = Boolean(chosenPlace && ps.planSource === 'ai' && PLACE_PICK_PROJECTS.has(id));
      if (p.done && (!isExplicitAiPlace || id === 'weapon' || id === 'localWeapon')) { logSkip(id, 'done'); continue; }
      if (useEv && !isBackupProjectAllowed(id, { evening: true })) continue;
      let step = null;
      if (isExplicitAiPlace) {
        step = buildAiPlaceStep({ body, world, curTile, state, config, isBlk: isBlacklisted, indoorsBldgId: ctx.indoorsBldgId, projectId: id, placeId: chosenPlace, ignoreGuarded: true });
      }
      if (!step) {
        if (p.done) { logSkip(id, 'done'); continue; }
        const aiIgnoreGuarded = Boolean(ps.planSource === 'ai' && (id === 'raid_police' || id === 'raid_army' || id === 'get_weapon' || id === 'weapon' || id === 'localWeapon'));
        const nextCtx = { ...stepCtx, ...(aiIgnoreGuarded ? { ignoreGuarded: true } : {}), ...(chosenPlace && (id === 'weapon' || id === 'localWeapon') ? { weaponPlace: chosenPlace } : {}) };
        step = p.nextStep(nextCtx);
      }
      if (!step) { logSkip(id, 'impossible'); continue; }
      if (isStepBlockedByDangerClock(step, dangerClock, stepCtx)) continue;
      ps.activeId = id; ps.stepIndex = i + 1; ps.stepTotal = list.length; ps.stepCursor = i;
      return { ...step, tier: 5, projectId: id, planVersion: planVer };
    }
    return null;
  };
  const hit = tryList(planList, startIdx, ps.planSource) || (startIdx > 0 ? tryList(planList, 0, ps.planSource) : null);
  if (hit) return hit; if (indoors && (dangerClock || ctx.inShelterWin || evening)) {
    if (dangerClock && !ctx.inShelterWin) { const work = pickIndoorWaitWork(stepCtx, planVer, { getTargetIp, isReachable }); if (work) return work; }
    return { tier: 5, name: 'shelter', score: 1, need: dangerClock ? 'danger_wait' : 'night', needVal: 0, targetId: indoors.id, ip: null, plan: 'shelter_wait', planVersion: planVer };
  }
  ps.activeId = 'explore'; ps.stepIndex = planList.length; ps.stepTotal = planList.length;
  const exp = ev.byId.get('explore').nextStep(stepCtx);
  return isStepBlockedByDangerClock(exp, dangerClock, stepCtx)
    ? { tier: 5, name: 'shelter', score: 1, need: 'danger_wait', needVal: 0, targetId: indoors?.id || null, ip: null, plan: 'shelter_wait', planVersion: planVer }
    : { ...exp, planVersion: planVer };
}
export function buildProjectsSummary(body, world, state, config = null) {
  const ev = evaluateProjects(body, world, state, config);
  const ps = state?.projects || createProjectState();
  const rows = ev.list.filter((p) => p.id !== 'explore').map((p) => ({ id: p.id, progressPct: Math.round(p.progress() * 100), needs: p.needs(), status: p.done ? 'done' : (p.id === ps.activeId ? 'active' : 'open') }));
  const activePlan = (Array.isArray(ps.dailyPlan) && ps.dailyPlan.length) ? ps.dailyPlan : FALLBACK_PLAN;
  const isFallback = ps.planSource !== 'ai';
  const logLines = [`  ${body.id} [plan=${activePlan.join('>')} active=${ps.activeId || '-'}${isFallback ? ' (fallback)' : ''}]: ${rows.map((r) => `${r.id}=${r.progressPct}%(${r.status}${r.needs && r.status !== 'done' ? `:${r.needs}` : ''})`).join(' | ')}`];
  const aiLine = `projects: ${rows.map((r) => `${r.id}:${r.progressPct}%[${r.status}]`).join(', ')} | food:${ev.forecast.foodDays.toFixed(1)}d water:${ev.forecast.waterDays.toFixed(1)}d nightIn:${ev.forecast.hoursToNight}h threats:${ev.forecast.recentThreatLevel}`;
  return { plan: [...activePlan], planSource: ps.planSource || 'fallback', activeId: ps.activeId, aiNote: ps.aiNote || '', stepIndex: ps.stepIndex || 1, stepTotal: ps.stepTotal || activePlan.length, forecast: ev.forecast, rows, logLines, aiLine };
}


// === L3.20.14 SIDE TRIP TRACKING ===
// Marks when an AI bot leaves its saved main goal for a side trip (plan side step, or a drink/eat/gear need),
// and flags the end of that side trip so the AI gets one fresh choice.
export function pickProjectGoal(ctx) {
  const picked = pickProjectGoalInner(ctx);
  const ps = ctx?.state?.projects;
  if (!ps || !ps.mainGoal || !ps.everAiPlan || !picked) return picked;
  const tier = Number(picked.tier ?? 5);
  const pid = picked.projectId ? planBaseId(picked.projectId) : null;
  const needTrip = tier >= 2 && tier <= 4 && /drink|eat|water|food|weapon|gear/i.test(String(picked.name || ''));
  const mainBase = planBaseId(ps.mainGoal);
  const onSide = needTrip || (tier === 5 && pid && pid !== mainBase && SIDE_TRIP_IDS.includes(pid));
  const onMain = tier === 5 && pid === mainBase;
  if (onSide) { ps.sideTripActive = true; ps.sideTripId = needTrip ? String(picked.name) : pid; }
  else if (onMain && ps.sideTripActive) {
    ps.sideTripActive = false; ps.sideTripEndedPending = true;
    ps.sideTripDoneFact = `side trip ${ps.sideTripId || ''} done, back on main goal`.replace('  ', ' ');
  }
  return picked;
}
