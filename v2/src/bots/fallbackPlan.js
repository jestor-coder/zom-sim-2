// === FALLBACK_PLAN ===
// Single BACKUP project order (KEEP 12) plus its 3 written rules (N3 / A4 / L11 / P26 / P28),
// indoor-wait work (Limit 3), and shelter-cap escape/fight/cornered resolution (Limit 4).
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { findSeenWindowToBarricade } from './buildFence.js';
import { findEscapeOtherExit } from './escapeExit.js';
import { findNextBuildingContainer } from './lookAround.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { pickForBot, getTargetIp, isReachable, findTreeTarget, breakOutGoal } from './targetFinders.js';

export const FALLBACK_PLAN = Object.freeze([
  'localWeapon',
  'secureHome',
  'foodStock',
  'waterStock',
  'gardenUpkeep',
]);

export const BACKUP_HOME_PROJECTS = Object.freeze(new Set(['secureHome', 'gardenUpkeep']));
export const BACKUP_LOOT_PROJECTS = Object.freeze(new Set(['localWeapon', 'foodStock', 'gearUpgrade', 'explore']));
const IN_PLACE_PLANS = new Set(['shelter_wait', 'look_around_scan', 'drink', 'eat', 'use_bandage']);
const SAME_BLDG_PLANS = new Set(['home_barricade_window', 'home_barricade_door', 'home_scan_windows', 'look_around', 'gear_search', 'search_eat', 'search_drink']);

// Rule (a)/(b) clock: 18:00 (shelterHour - shelterLeadHours) through night until dawn (06:00)
export function isBackupEvening(world, config = null) {
  const t = world?.getTime?.();
  if (!t) return false;
  const lc = config?.brain?.ladder || {};
  const shelterHour = Number(lc.shelterHour ?? 19);
  const leadHours = Number(lc.shelterLeadHours ?? 1);
  const dawn = Number(config?.time?.dawn ?? 6);
  const hourFloat = Number.isFinite(t.hourFloat) ? t.hourFloat : (Number(t.hour ?? 8) + Number(t.minute ?? 0) / 60);
  return Boolean(t.isNight || hourFloat >= Math.max(0, shelterHour - leadHours) || hourFloat < dawn);
}

// Rule (a) & (b): from 18:00 on fallback, block new loot trips and allow only home projects
export function isBackupProjectAllowed(projectId, { evening = false } = {}) {
  if (!evening) return true;
  if (BACKUP_LOOT_PROJECTS.has(projectId)) return false;
  return BACKUP_HOME_PROJECTS.has(projectId);
}

// Rule (c) / N1 / L3.15.3: any step whose target is outside the bot's current building is outdoor
export function isOutdoorPlanStep(step, ctx = null) {
  if (!step || !step.plan) return false;
  if (IN_PLACE_PLANS.has(step.plan)) return false;
  if (!SAME_BLDG_PLANS.has(step.plan)) return true;
  if (!ctx) return false;
  const curBldg = ctx.indoorsBldgId || null;
  if (!curBldg) return true;
  const objId = step.windowId || step.doorId || step.targetId;
  const targetBldg = step.buildingId ||
    (step.plan === 'home_scan_windows' ? step.targetId : ctx.world?.getObject?.(objId)?.props?.buildingId) || null;
  return targetBldg !== curBldg;
}

export function isStepBlockedByDangerClock(step, dangerClockRunning, ctx = null) {
  return Boolean(dangerClockRunning && isOutdoorPlanStep(step, ctx));
}

// Limit 3 (L3.15.3): useful indoor work inside CURRENT shelter while waiting (existing steps only)
export function pickIndoorWaitWork(ctx, planVer, { getTargetIp, isReachable }) {
  const { body, world, curTile, state, config, isBlacklisted, indoorsBldgId } = ctx;
  if (!indoorsBldgId || !body || !world) return null;
  const cont = findNextBuildingContainer(body, world, curTile, indoorsBldgId, isBlacklisted, state, config, { getTargetIp, isReachable });
  if (cont) {
    return { tier: 5, name: 'lookAround', score: 38, need: 'sweep', needVal: 0, targetId: cont.id, buildingId: indoorsBldgId, ip: cont.ip, plan: 'look_around', planVersion: planVer };
  }
  if (body.countItem('wood') >= 1) {
    const win = findSeenWindowToBarricade(body, world, curTile, indoorsBldgId, isBlacklisted);
    if (win && !isGuardedByZombie(body, world, win.ip, state.gameTimeSec, config).guarded) {
      return { tier: 5, name: 'barricadeHome', score: 50, need: 'shelter', needVal: 0, targetId: win.id, windowId: win.id, buildingId: indoorsBldgId, ip: win.ip, plan: 'home_barricade_window', planVersion: planVer };
    }
  }
  return null;
}

// Limit 4 (L3.15.3): when 45-min cap hits with camping zombie: fight if armed+alone -> else escape other exit -> else trigger 2 cornered
export function pickShelterCapResolution(ctx, planVer, { getBuildingDoors, isReachable }) {
  const { body, world, curTile, state, cfg, dCfg, indoors, indoorsBldgId, isBlacklisted } = ctx;
  if (state) state.shelterCapPending = false;
  if (!body?.memory || !world || !indoors) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const camping = [];
  for (const z of body.memory.recall('zombie', body)) {
    if (!z || z.state === 'DEAD') continue;
    if (Number.isFinite(z.seenAt) && (nowSec - z.seenAt) > dCfg.chaseWaitSec) continue;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (dist <= dCfg.chaseEnterM) camping.push({ ...z, dist });
  }
  if (!camping.length) return null;
  camping.sort((a, b) => a.dist - b.dist);
  const z0 = camping[0];
  if (ctx.usefulWeapon && camping.length === 1 && body.hp > cfg.fleeHp) {
    const hasLos = typeof world.hasLineOfSight === 'function' ? world.hasLineOfSight({ x: body.x, z: body.z }, { x: z0.x, z: z0.z }) : true;
    const p = world.findPath(curTile, world.worldToTile(z0.x, z0.z), { adjacent: true });
    if ((ctx.gunArmed && hasLos) || (p && p.length > 0)) {
      return { tier: 5, name: 'fight', score: 90, need: 'cap_fight', needVal: Math.round(z0.dist), targetId: z0.id, ip: null, plan: 'fight', planVersion: planVer };
    }
  }
  const escCfg = { ...cfg, escapeDoorThreatM: Math.max(cfg.escapeDoorThreatM, Math.min(dCfg.chaseEnterM, z0.dist + 2)) };
  const esc = findEscapeOtherExit(body, world, curTile, indoors, z0, escCfg, isBlacklisted, { getBuildingDoors, isReachable });
  if (esc && isReachable(world, curTile, esc.ip)) {
    return { ...esc, tier: 5, name: 'flee', score: 80, need: 'cap_escape', needVal: Math.round(z0.dist), planVersion: planVer };
  }
  state.corneredAtSec = nowSec;
  state.corneredBldgId = indoorsBldgId || indoors.id || null;
  return null;
}

// Rule (a): from 18:00 on fallback, if outdoors, head home
export function buildBackupEveningHomeGoal(body, world, curTile, state, config, { findRestTarget, isReachable }) {
  if (!body || !world || !curTile) return null;
  const sh = findRestTarget(body, world, curTile, null, state, config);
  if (!sh || !sh.ip || !isReachable(world, curTile, sh.ip)) return null;
  const hourNow = Math.round(Number(world.getTime?.()?.hourFloat ?? 18));
  return {
    tier: 5,
    name: 'shelter',
    score: 50,
    need: 'evening',
    needVal: hourNow,
    targetId: sh.id,
    doorId: sh.doorId,
    ip: sh.ip,
    plan: 'enter_shelter',
    projectId: 'secureHome',
  };
}

const WOOD_BLDG_RE = /(?:house|maple_house|hardware|garage|warehouse)/i;

// === FIND_WOOD_SOURCE_TARGET (Task 3: houses/containers/drops first, then trees; KEEP N4 pickForBot) ===
export function findWoodSourceTarget(body, world, curTile, isBlk, state = null, config = null, opts = null) {
  if (!body?.memory || !world) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const indoorsBldgId = opts?.indoorsBldgId || null;
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));
  const contCands = [];
  for (const e of body.memory.recall(null, body)) {
    if (skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    const obj = world.getObject(e.id);
    if (!obj || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const hasWoodMem = Array.isArray(e.contents) && e.contents.some((c) => c && c.item === 'wood' && c.qty > 0);
    if (e.searched && !hasWoodMem) continue;
    const isDropWood = obj.kind === 'floor_drop' && Array.isArray(obj.props?.contents) && obj.props.contents.some((c) => c.item === 'wood' && c.qty > 0);
    const bId = obj.props?.buildingId || e.buildingId || '';
    if (!hasWoodMem && !isDropWood && !WOOD_BLDG_RE.test(`${bId} ${e.id}`)) continue;
    const ip = getTargetIp(world, e.id, ['search']);
    if (!ip || isGuardedByZombie(body, world, ip, nowSec, config).guarded || !isReachable(world, curTile, ip)) continue;
    const dist = Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z);
    contCands.push({ id: e.id, ip, plan: 'search_wood', prio: (hasWoodMem || isDropWood) ? 0 : 1, dist });
  }
  if (contCands.length) {
    contCands.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.dist - b.dist));
    return pickForBot(contCands, body);
  }
  const bldgCands = [];
  for (const bE of body.memory.recall('building', body)) {
    if ((indoorsBldgId && bE.id === indoorsBldgId) || skipped(bE.id) || bE.swept || bE.state === 'swept' || state?.sweptBuildings?.[bE.id]) continue;
    const bObj = world.getObject(bE.id);
    if (!bObj || bObj.props?.locked === true || !WOOD_BLDG_RE.test(`${bE.id} ${bObj.props?.category || ''}`)) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (!isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        bldgCands.push({ id: bE.id, ip, plan: 'gear_enter', dist: Math.hypot((Number(bE.x) || 0) - body.x, (Number(bE.z) || 0) - body.z) });
        break;
      }
    }
  }
  bldgCands.sort((a, b) => a.dist - b.dist);
  if (bldgCands.length && bldgCands[0].dist <= 30) return pickForBot(bldgCands, body);
  const tree = findTreeTarget(body, world, curTile, isBlk, config, state);
  if (tree) return { id: tree.id, ip: tree.ip, plan: 'chop' };
  if (bldgCands.length) return pickForBot(bldgCands, body);
  return null;
}

// === NEXT_STEP_COLLECT_WOOD (Task 3: outdoor T5 work, obeys shelter wait) ===
export function nextStepCollectWood(ctx, homeSec, isBlk) {
  const { body, world, curTile, state, config } = ctx;
  if (ctx.inShelterWin || ctx.isNight || ctx.dangerClockRunning) return null;
  if (!body.canAddItem('wood', 1)) return null;
  const woodQty = body.countItem('wood');
  const src = findWoodSourceTarget(body, world, curTile, isBlk, state, config, { indoorsBldgId: ctx.indoorsBldgId });
  if (src) {
    return {
      tier: 5, name: src.plan === 'chop' ? 'gatherWood' : 'collectWood', score: 48,
      need: 'wood', needVal: woodQty, targetId: src.id, ip: src.ip, plan: src.plan, projectId: 'collectWood',
    };
  }
  return breakOutGoal(world, curTile, ctx.indoors, 'wood', woodQty, 40, 5) || null;
}

// === ANNOTATE_PROJECT_FEASIBILITY (Task 1 & 3: marks impossible projects for AI PICK menu) ===
export function annotateProjectFeasibility(list, { body, world, curTile, state, config, isBlk, indoorsBldgId = null, visitedSet = null }) {
  const fCtx = { body, world, curTile, state, config, isBlacklisted: isBlk, indoorsBldgId, inShelterWin: false, isNight: false, dangerClockRunning: false, visitedSet };
  for (const p of list) {
    if (p.done || p.impossible) continue;
    if (p.id === 'collectWood') {
      if (!findWoodSourceTarget(body, world, curTile, isBlk, state, config, { indoorsBldgId })) { p.impossible = true; p.impossibleReason = 'no wood source left'; }
    } else if (p.id !== 'secureHome' && p.id !== 'explore' && !p.nextStep(fCtx)) {
      p.impossible = true; p.impossibleReason = 'no reachable target';
    }
  }
}
