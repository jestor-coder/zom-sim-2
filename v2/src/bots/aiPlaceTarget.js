// === AI_PLACE_TARGET & RISK_STANCE ===
// Pure AI-mode <project>:<place> destination resolver, abandon-avoid helper,
// and AI-only risk stance (cautious / normal / bold -> disengage fleeHp).
// Read-only world queries only (never mutates live objects returned by world queries).
// Fallback (planSource !== 'ai') stays frozen at config.brain.fleeHp (35).
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { avoid, isAvoided, isGuardedByZombie } from './avoidList.js';
import { getTargetIp, isReachable } from './targetFinders.js';
import {
  findNextBuildingContainer, markBuildingSwept, getBuildingSearchStats, isBuildingSwept,
} from './lookAround.js';
import { buildChosenWeaponPlaceStep, splitPlanPlace } from './weaponChoice.js';

export const PLACE_PICK_PROJECTS = Object.freeze(new Set([
  'localWeapon', 'weapon', 'foodStock', 'waterStock',
  'gearUpgrade', 'raid_police', 'raid_army', 'explore',
]));

export const RISK_STANCES = Object.freeze({ cautious: 55, normal: 35, bold: 20 });
const ARMY_RE = /(?:army|armoury|barracks|watchtower)/i;

export function isArmyPlaceName(val) {
  return Boolean(val && ARMY_RE.test(String(val)));
}

export function normalizeRiskStance(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  return (s === 'cautious' || s === 'normal' || s === 'bold') ? s : null;
}

export function resolveRiskStancesConfig(config = null) {
  const rs = config?.brain?.riskStances || {};
  return {
    cautious: Math.max(10, Math.min(85, Math.round(Number(rs.cautious ?? RISK_STANCES.cautious)))),
    normal: Math.max(5, Math.min(75, Math.round(Number(rs.normal ?? config?.brain?.fleeHp ?? RISK_STANCES.normal)))),
    bold: Math.max(5, Math.min(60, Math.round(Number(rs.bold ?? RISK_STANCES.bold)))),
  };
}

// AI mode only: shifts disengage fleeHp by locked riskStance; fallback stays frozen at cfg.fleeHp (35).
export function resolveEffectiveFleeHp(state, cfg, config = null) {
  const base = Math.max(1, Number(cfg?.fleeHp ?? config?.brain?.fleeHp ?? 35));
  if (state?.projects?.planSource !== 'ai') return base;
  const stance = normalizeRiskStance(state?.projects?.riskStance);
  if (!stance) return base;
  const table = resolveRiskStancesConfig(config);
  return table[stance] ?? base;
}

function tileCenterSafe(world, tx, tz) {
  return typeof world?.tileToWorldCenter === 'function'
    ? world.tileToWorldCenter(tx, tz)
    : { x: tx * 2 + 1, z: tz * 2 + 1 };
}

function findBestBuildingDoorIp(body, world, curTile, bObj, state, config, { ignoreGuarded = false } = {}) {
  if (!bObj || bObj.props?.locked === true) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  let best = null;
  for (const d of (bObj.props?.doors || [])) {
    if (d.locked || !d.insideTile) continue;
    const dObj = d.id ? world.getObject(d.id) : null;
    if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
    const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
    if (!ignoreGuarded && isGuardedByZombie(body, world, ip, nowSec, config).guarded) continue;
    if (!isReachable(world, curTile, ip)) continue;
    const c = tileCenterSafe(world, ip.tx, ip.tz);
    const dist = Math.hypot(c.x - body.x, c.z - body.z);
    if (!best || dist < best.dist) best = { ip, dist, doorId: d.id || null };
  }
  return best;
}

function findWalkableTileInBounds(world, curTile, bounds) {
  if (!world || !bounds) return null;
  const { tx, tz, w, d } = bounds;
  const cx = tx + Math.floor(w / 2);
  const cz = tz + Math.floor(d / 2);
  const cands = [{ tx: cx, tz: cz }];
  for (let z = tz; z < tz + d; z += Math.max(1, Math.floor(d / 3))) {
    for (let x = tx; x < tx + w; x += Math.max(1, Math.floor(w / 3))) cands.push({ tx: x, tz: z });
  }
  for (const pt of cands) {
    if (world.inBounds(pt.tx, pt.tz) && world.isWalkable(pt.tx, pt.tz) && isReachable(world, curTile, pt)) return pt;
  }
  return null;
}

// Resolves an AI-named destination (building, water_source, vehicle, or map place) without mutating world objects.
export function resolveAiPlaceObject(world, body, placeId) {
  if (!world || !placeId) return null;
  const key = String(placeId).trim().replace(/[^a-z0-9_]/gi, '');
  if (!key) return null;
  const curDay = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
  if (curDay === 1 && isArmyPlaceName(key)) return null;

  const direct = world.getObject?.(key) || null;
  if (direct) {
    if (curDay === 1 && isArmyPlaceName(`${direct.id} ${direct.props?.buildingId || ''}`)) return null;
    return {
      kind: String(direct.kind || 'object'),
      id: direct.id,
      obj: direct,
      x: Number(direct.pose?.x ?? 0),
      z: Number(direct.pose?.z ?? 0),
    };
  }

  const place = typeof world.resolvePlace === 'function' ? world.resolvePlace(key) : null;
  if (place && place.bounds) {
    if (curDay === 1 && isArmyPlaceName(place.id)) return null;
    const ts = Number(world.getMapInfo?.()?.tileSizeM) || 2;
    const b = place.bounds;
    return {
      kind: 'place',
      id: place.id,
      obj: place,
      bounds: b,
      x: (b.tx + b.w * 0.5) * ts,
      z: (b.tz + b.d * 0.5) * ts,
    };
  }
  return null;
}

// L3.20.47: Find a remembered container inside a swept building that still has leftover items
function findLeftoverContainerInBuilding(body, world, curTile, bldgId, skipped, wantedItems = null) {
  if (!body?.memory || !world || !bldgId) return null;
  let best = null;
  for (const e of body.memory.recall(null, body)) {
    if (!e?.id || skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    if (!Array.isArray(e.contents) || !e.contents.length) continue;
    const hasMatch = e.contents.some((c) => c && c.qty > 0 && (!wantedItems || wantedItems.has(c.item)));
    if (!hasMatch) continue;
    const obj = world.getObject(e.id);
    if (!obj || obj.props?.buildingId !== bldgId || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    if (Array.isArray(obj.props?.contents) && !obj.props.contents.some((c) => c && c.qty > 0 && (!wantedItems || wantedItems.has(c.item)))) continue;
    const ip = getTargetIp(world, e.id, ['search']);
    if (!ip || !isReachable(world, curTile, ip)) continue;
    const dist = Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z);
    if (!best || dist < best.dist) best = { id: e.id, ip, dist };
  }
  return best;
}

function seedPlaceInMemory(body, resolved, nowSec = 0) {
  if (!body?.memory || !resolved || resolved.kind === 'place') return;
  if (body.memory.knows(resolved.id)) return;
  if (resolved.kind === 'building') {
    body.memory.seed({ id: resolved.id, kind: 'building', x: resolved.x, z: resolved.z, state: 'unvisited', seenAt: 0, swept: false, localKnowledge: true });
  } else if (resolved.kind === 'water_source') {
    body.memory.seed({ id: resolved.id, kind: 'water_source', x: resolved.x, z: resolved.z, state: 'intact', seenAt: nowSec, localKnowledge: true });
  } else if (resolved.kind === 'vehicle') {
    body.memory.seed({ id: resolved.id, kind: 'vehicle', x: resolved.x, z: resolved.z, state: 'has_loot', seenAt: 0, lootable: true });
  }
}

// === BUILD_AI_PLACE_STEP ===
// Returns a T5 step targeting the AI-picked destination, or null so caller falls back cleanly.
export function buildAiPlaceStep({
  body, world, curTile, state, config, isBlk, indoorsBldgId = null,
  projectId, placeId, ignoreGuarded = false,
} = {}) {
  if (!body || !world || !curTile || !placeId || !PLACE_PICK_PROJECTS.has(projectId)) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const curDay = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
  if (curDay === 1 && (projectId === 'raid_army' || isArmyPlaceName(placeId))) return null;

  if (projectId === 'weapon' || projectId === 'localWeapon') {
    const step = buildChosenWeaponPlaceStep(body, world, curTile, state, config, isBlk, indoorsBldgId, placeId, projectId);
    return step ? { ...step, aiPickedPlace: step.buildingId || step.targetId } : null;
  }

  const resolved = resolveAiPlaceObject(world, body, placeId);
  if (!resolved) return null;
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));
  if (skipped(resolved.id)) return null;
  const effIgnoreGuarded = Boolean(ignoreGuarded || state?.projects?.planSource === 'ai');

  if (projectId === 'waterStock') {
    if (resolved.kind === 'water_source') {
      const ip = getTargetIp(world, resolved.id, ['use', 'access']);
      if (!ip || (!effIgnoreGuarded && isGuardedByZombie(body, world, ip, nowSec, config).guarded) || !isReachable(world, curTile, ip)) return null;
      seedPlaceInMemory(body, resolved, nowSec);
      const hasEmpty = body.hasItem('empty_bottle', 1);
      return {
        tier: 5, name: 'drinkWater', score: 45, need: 'stock', needVal: body.countItem('water_bottle'),
        targetId: resolved.id, ip, plan: hasEmpty ? 'fill_stock' : 'drink_source',
        projectId: 'waterStock', aiPickedPlace: resolved.id,
      };
    }
    if (resolved.kind === 'place' && resolved.bounds) {
      const b = resolved.bounds;
      const ws = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) =>
        o && !skipped(o.id) && o.tx >= b.tx && o.tx < b.tx + b.w && o.tz >= b.tz && o.tz < b.tz + b.d
      );
      if (ws) return buildAiPlaceStep({ body, world, curTile, state, config, isBlk, indoorsBldgId, projectId, placeId: ws.id, ignoreGuarded: effIgnoreGuarded });
      return null;
    }
    if (resolved.kind === 'building') {
      seedPlaceInMemory(body, resolved, nowSec);
      // L3.20.47: waterStock:<building> with a working sink or attached filter (e.g. grocery_water_filter) is usable even if containers were swept
      const bFp = resolved.obj?.footprint || null;
      const bPrefix = `${resolved.id}_`;
      const bldgSink = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) => {
        if (!o || skipped(o.id) || o.props?.locked === true || o.props?.state === 'broken') return false;
        if (o.props?.buildingId === resolved.id || String(o.id || '').startsWith(bPrefix)) return true;
        return Boolean(bFp && Number.isFinite(o.tx) && Number.isFinite(o.tz) &&
          o.tx >= bFp.tx - 2 && o.tx < bFp.tx + bFp.w + 2 && o.tz >= bFp.tz - 2 && o.tz < bFp.tz + bFp.d + 2);
      });
      if (bldgSink) {
        const sinkIp = getTargetIp(world, bldgSink.id, ['use', 'access']);
        if (sinkIp && (effIgnoreGuarded || !isGuardedByZombie(body, world, sinkIp, nowSec, config).guarded) && isReachable(world, curTile, sinkIp)) {
          if (body.memory && !body.memory.knows(bldgSink.id)) {
            body.memory.seed({ id: bldgSink.id, kind: 'water_source', x: Number(bldgSink.pose?.x ?? 0), z: Number(bldgSink.pose?.z ?? 0), buildingId: resolved.id, state: 'intact', seenAt: nowSec, localKnowledge: true });
          }
          const hasEmpty = body.hasItem('empty_bottle', 1);
          return {
            tier: 5, name: 'drinkWater', score: 45, need: 'stock', needVal: body.countItem('water_bottle'),
            targetId: bldgSink.id, buildingId: resolved.id, ip: sinkIp,
            plan: hasEmpty ? 'fill_stock' : 'drink_source', projectId: 'waterStock', aiPickedPlace: resolved.id,
          };
        }
      }
      if (isBuildingSwept(body, state, resolved.id)) {
        const leftover = findLeftoverContainerInBuilding(body, world, curTile, resolved.id, skipped, new Set(['water_bottle', 'empty_bottle']));
        if (leftover) return { tier: 5, name: 'drinkWater', score: 45, need: 'stock', needVal: body.countItem('water_bottle'), targetId: leftover.id, buildingId: resolved.id, ip: leftover.ip, plan: 'search_drink', projectId: 'waterStock', aiPickedPlace: resolved.id };
        return null;
      }
      if (indoorsBldgId === resolved.id) {
        const cont = findNextBuildingContainer(body, world, curTile, resolved.id, isBlk, state, config, { getTargetIp, isReachable });
        if (cont) return { tier: 5, name: 'drinkWater', score: 45, need: 'stock', needVal: body.countItem('water_bottle'), targetId: cont.id, buildingId: resolved.id, ip: cont.ip, plan: 'look_around', projectId: 'waterStock', aiPickedPlace: resolved.id };
        if (getBuildingSearchStats(body, world, resolved.id, state).allSearched) markBuildingSwept(body, state, resolved.id, nowSec, world);
        return null;
      }
      const ent = findBestBuildingDoorIp(body, world, curTile, resolved.obj, state, config, { ignoreGuarded: effIgnoreGuarded });
      if (!ent) return null;
      return { tier: 5, name: 'drinkWater', score: 45, need: 'stock', needVal: body.countItem('water_bottle'), targetId: resolved.id, buildingId: resolved.id, ip: ent.ip, plan: 'food_enter', projectId: 'waterStock', aiPickedPlace: resolved.id };
    }
    return null;
  }

  if (projectId === 'foodStock') {
    if (body.countItem('food') >= 5) return null;
    if (resolved.kind !== 'building') return null;
    seedPlaceInMemory(body, resolved, nowSec);
    if (isBuildingSwept(body, state, resolved.id)) {
      const leftover = findLeftoverContainerInBuilding(body, world, curTile, resolved.id, skipped, new Set(['food']));
      if (leftover) return { tier: 5, name: 'eatFood', score: 47, need: 'stock', needVal: body.countItem('food'), targetId: leftover.id, buildingId: resolved.id, ip: leftover.ip, plan: 'search_eat', projectId: 'foodStock', aiPickedPlace: resolved.id };
      return null;
    }
    if (indoorsBldgId === resolved.id) {
      const cont = findNextBuildingContainer(body, world, curTile, resolved.id, isBlk, state, config, { getTargetIp, isReachable });
      if (cont) return { tier: 5, name: 'eatFood', score: 47, need: 'stock', needVal: body.countItem('food'), targetId: cont.id, buildingId: resolved.id, ip: cont.ip, plan: 'look_around', projectId: 'foodStock', aiPickedPlace: resolved.id };
      if (getBuildingSearchStats(body, world, resolved.id, state).allSearched) markBuildingSwept(body, state, resolved.id, nowSec, world);
      return null;
    }
    const ent = findBestBuildingDoorIp(body, world, curTile, resolved.obj, state, config, { ignoreGuarded: effIgnoreGuarded });
    if (!ent) return null;
    return { tier: 5, name: 'eatFood', score: 47, need: 'stock', needVal: body.countItem('food'), targetId: resolved.id, buildingId: resolved.id, ip: ent.ip, plan: 'food_enter', projectId: 'foodStock', aiPickedPlace: resolved.id };
  }

  if (projectId === 'gearUpgrade' || projectId === 'raid_police' || projectId === 'raid_army') {
    const isRaid = projectId === 'raid_police' || projectId === 'raid_army';
    if (resolved.kind === 'vehicle') {
      const mem = body.memory?.get?.(resolved.id);
      const hasLeftover = Boolean(mem?.searched && Array.isArray(mem.contents) && mem.contents.some((c) => c && c.qty > 0));
      if ((mem?.searched && !hasLeftover) || mem?.state === 'empty') return null;
      const ip = getTargetIp(world, resolved.id, ['search']);
      if (!ip || !isReachable(world, curTile, ip)) return null;
      seedPlaceInMemory(body, resolved, nowSec);
      return { tier: 5, name: isRaid ? 'gearUp' : 'upgradeGear', score: 52, need: isRaid ? 'raid' : 'upgrade', needVal: 0, targetId: resolved.id, ip, plan: 'gear_search', projectId, aiPickedPlace: resolved.id };
    }
    if (resolved.kind === 'building') {
      seedPlaceInMemory(body, resolved, nowSec);
      if (isBuildingSwept(body, state, resolved.id)) {
        const leftover = findLeftoverContainerInBuilding(body, world, curTile, resolved.id, skipped, null);
        if (leftover) return { tier: 5, name: isRaid ? 'gearUp' : 'upgradeGear', score: 54, need: isRaid ? 'raid' : 'upgrade', needVal: 0, targetId: leftover.id, buildingId: resolved.id, ip: leftover.ip, plan: 'gear_search', projectId, aiPickedPlace: resolved.id };
        return null;
      }
      if (indoorsBldgId === resolved.id) {
        const cont = findNextBuildingContainer(body, world, curTile, resolved.id, isBlk, state, config, { getTargetIp, isReachable });
        if (cont) return { tier: 5, name: isRaid ? 'gearUp' : 'upgradeGear', score: 54, need: isRaid ? 'raid' : 'upgrade', needVal: 0, targetId: cont.id, buildingId: resolved.id, ip: cont.ip, plan: 'gear_search', projectId, aiPickedPlace: resolved.id };
        if (getBuildingSearchStats(body, world, resolved.id, state).allSearched) markBuildingSwept(body, state, resolved.id, nowSec, world);
        return null;
      }
      if (resolved.obj.props?.locked === true && projectId === 'raid_army') {
        for (const d of (resolved.obj.props?.doors || [])) {
          const dObj = d.id ? world.getObject(d.id) : null;
          if (!dObj || dObj.props?.state === 'broken' || !d.outsideTile) continue;
          const oIp = { tx: d.outsideTile.tx, tz: d.outsideTile.tz };
          if (isReachable(world, curTile, oIp)) {
            return { tier: 5, name: 'breachDoor', score: 53, need: 'raid', needVal: 0, targetId: resolved.id, buildingId: resolved.id, doorId: dObj.id, ip: oIp, plan: 'break_out', projectId, aiPickedPlace: resolved.id };
          }
        }
        return null;
      }
      // AI explicitly picked this destination: do not silently veto it for zombies (avoidList still respected).
      const ent = findBestBuildingDoorIp(body, world, curTile, resolved.obj, state, config, { ignoreGuarded: true });
      if (!ent) return null;
      return { tier: 5, name: isRaid ? 'gearUp' : 'upgradeGear', score: 54, need: isRaid ? 'raid' : 'upgrade', needVal: 0, targetId: resolved.id, buildingId: resolved.id, ip: ent.ip, plan: 'gear_enter', projectId, aiPickedPlace: resolved.id };
    }
    return null;
  }

  if (projectId === 'explore') {
    let ip = null;
    if (resolved.kind === 'building') {
      const ent = findBestBuildingDoorIp(body, world, curTile, resolved.obj, state, config, { ignoreGuarded: true });
      ip = ent?.ip || world.getEntranceTile?.(resolved.obj) || null;
      if (ip && !isReachable(world, curTile, ip)) ip = null;
      seedPlaceInMemory(body, resolved, nowSec);
    } else if (resolved.kind === 'place' && resolved.bounds) {
      ip = findWalkableTileInBounds(world, curTile, resolved.bounds);
    }
    if (!ip) return null;
    return { tier: 5, name: 'explore', score: 30, need: 'explore', needVal: 0, targetId: resolved.kind === 'building' ? resolved.id : null, ip, plan: 'explore', preferBuildings: resolved.kind === 'building', projectId: 'explore', aiPickedPlace: resolved.id };
  }
  return null;
}

// === RECORD_ABANDON_AVOID ===
// Records a temporary avoid on any non-home place the AI actively targeted and now abandons.
export function recordAbandonAvoid(state, body, world, nextPlanIds, config = null, botLog = null) {
  if (!state || !body || !world || !Array.isArray(nextPlanIds) || !nextPlanIds.length) return null;
  const prevPlan = Array.isArray(state.projects?.dailyPlan) ? state.projects.dailyPlan : [];
  const prevFirst = prevPlan[0] || '';
  const [prevBase, prevExplicitPlace] = splitPlanPlace(prevFirst);
  const g = state.goal;
  let prevPlace = g?.aiPickedPlace || g?.buildingId || null;
  if (!prevPlace && g?.targetId) {
    const tObj = world.getObject?.(g.targetId);
    if (tObj?.kind === 'building' || tObj?.kind === 'vehicle' || tObj?.kind === 'water_source') prevPlace = tObj.id;
    else if (tObj?.props?.buildingId) prevPlace = tObj.props.buildingId;
  }
  if (!prevPlace && prevExplicitPlace) prevPlace = prevExplicitPlace;
  if (!prevPlace) return null;

  const pObj = world.getObject?.(prevPlace);
  if (pObj?.tags?.includes(TAGS.HOME_BASE)) return null;

  const stillTargetingSamePlace = nextPlanIds.some((entry) => {
    const [b, pl] = splitPlanPlace(entry);
    if (pl && pl === prevPlace) return true;
    if (!pl && prevBase && b === prevBase) return true;
    return false;
  });
  if (stillTargetingSamePlace) return null;

  avoid(state, prevPlace, 'abandoned', Number(state.gameTimeSec ?? 0), { config, botLog, botId: body.id, world });
  return prevPlace;
}
