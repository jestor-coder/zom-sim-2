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
import { resolveEffectiveFleeHp } from './aiPlaceTarget.js';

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
  if (body.countItem('wood') >= 1 && world.getObject(indoorsBldgId)?.tags?.includes(TAGS.HOME_BASE)) {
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
  const effFleeHp = resolveEffectiveFleeHp(state, cfg, ctx.config);
  if (ctx.usefulWeapon && camping.length === 1 && body.hp > effFleeHp) {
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
const TREE_PLACE_RE = /(?:forest|park|wood|tree)/i;

function getWoodGuessesToday(state, world) {
  const day = Math.max(1, Math.floor(Number(world?.getTime?.()?.day ?? 1)));
  if (!state) return 0;
  return state.woodGuessDay === day ? Math.max(0, Math.floor(Number(state.woodGuessCount || 0))) : 0;
}

// Step 4: nearest walkable tile in a tree area (forest_edge / park_and_pond / any map place with trees)
// L3.20.19: skip areas with no live choppable trees in the map and areas this bot already saw empty; if the bot is already
// inside such an area, remember the whole area as empty and walk to a farther area that has trees (no same-area tile ping-pong).
function areaHasLiveTrees(world, b) {
  const trees = typeof world.objectsWith === 'function' ? world.objectsWith(TAGS.CHOPPABLE) : [];
  return trees.some((t) => t && t.kind === 'tree' && t.tags?.includes(TAGS.CHOPPABLE) && t.props?.alive !== false && Number.isFinite(t.tx) && t.tx >= b.tx && t.tx < b.tx + b.w && t.tz >= b.tz && t.tz < b.tz + b.d);
}
function tileInBounds(tile, b) { return Boolean(tile && b && tile.tx >= b.tx && tile.tx < b.tx + b.w && tile.tz >= b.tz && tile.tz < b.tz + b.d); }
export function findNearestTreeAreaTile(body, world, curTile, state = null, config = null) {
  if (!body || !world || !curTile) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const { size, tileSizeM } = world.getMapInfo();
  const emptyAreas = state ? (state.emptyTreeAreas ||= {}) : {};
  const cands = [];
  for (const pl of (world.getPlaces?.() || [])) {
    if (!pl?.bounds) continue;
    const tagStr = Array.isArray(pl.tags) ? pl.tags.join(' ') : '';
    if (!TREE_PLACE_RE.test(pl.id || '') && !TREE_PLACE_RE.test(pl.name || '') && !TREE_PLACE_RE.test(tagStr)) continue;
    const { tx, tz, w, d } = pl.bounds;
    const cx = (tx + w * 0.5) * tileSizeM;
    const cz = (tz + d * 0.5) * tileSizeM;
    cands.push({ id: pl.id, bounds: pl.bounds, dist: Math.hypot(cx - body.x, cz - body.z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  for (const pl of cands) {
    if (emptyAreas[pl.id]) continue;
    if (!areaHasLiveTrees(world, pl.bounds)) { emptyAreas[pl.id] = true; continue; } // no trees in the map data (playground, garden)
    const inside = tileInBounds(curTile, pl.bounds);
    if (inside) {
      // already inside: walk to the nearest live choppable tree of this area (seen or not); none reachable -> area seen empty
      const treeSpots = [];
      for (const t of (world.objectsWith?.(TAGS.CHOPPABLE) || [])) {
        if (!t || t.kind !== 'tree' || t.props?.alive === false || !tileInBounds({ tx: t.tx, tz: t.tz }, pl.bounds)) continue;
        const ip = getTargetIp(world, t.id, ['chop']);
        if (!ip || (ip.tx === curTile.tx && ip.tz === curTile.tz)) continue;
        treeSpots.push({ ip, dist: Math.hypot(ip.tx - curTile.tx, ip.tz - curTile.tz) });
      }
      treeSpots.sort((a, b) => a.dist - b.dist);
      const spot = treeSpots.find((c) => !isGuardedByZombie(body, world, c.ip, nowSec, config).guarded && isReachable(world, curTile, c.ip));
      if (spot) return { id: null, ip: { tx: spot.ip.tx, tz: spot.ip.tz }, plan: 'explore', treeArea: pl.id };
      emptyAreas[pl.id] = true; continue;
    }
    const { tx, tz, w, d } = pl.bounds;
    const samples = [];
    const stepX = Math.max(1, Math.floor(w / 4));
    const stepZ = Math.max(1, Math.floor(d / 4));
    for (let z = tz; z < tz + d; z += stepZ) {
      for (let x = tx; x < tx + w; x += stepX) {
        if (!world.inBounds(x, z) || !world.isWalkable(x, z)) continue;
        if (x === curTile.tx && z === curTile.tz) continue;
        const c = world.tileToWorldCenter(x, z);
        samples.push({ tx: x, tz: z, dist: Math.hypot(c.x - body.x, c.z - body.z) });
      }
    }
    samples.sort((a, b) => a.dist - b.dist);
    for (const s of samples.slice(0, 8)) {
      if (!isGuardedByZombie(body, world, s, nowSec, config).guarded && isReachable(world, curTile, s)) {
        return { id: null, ip: { tx: s.tx, tz: s.tz }, plan: 'explore', treeArea: pl.id };
      }
    }
  }
  const grid = world.getTerrainGrid?.();
  if (Array.isArray(grid)) {
    const places = (world.getPlaces?.() || []).filter((pl) => pl?.bounds);
    const tCands = [];
    for (let z = 2; z < size - 2; z += 3) {
      for (let x = 2; x < size - 2; x += 3) {
        if ((grid[z][x] !== 'forest_edge' && grid[z][x] !== 'park') || !world.isWalkable(x, z)) continue;
        if (x === curTile.tx && z === curTile.tz) continue;
        if (places.some((pl) => emptyAreas[pl.id] && tileInBounds({ tx: x, tz: z }, pl.bounds))) continue; // L3.20.19
        const c = world.tileToWorldCenter(x, z);
        tCands.push({ tx: x, tz: z, dist: Math.hypot(c.x - body.x, c.z - body.z) });
      }
    }
    tCands.sort((a, b) => a.dist - b.dist);
    for (const s of tCands.slice(0, 10)) {
      if (!isGuardedByZombie(body, world, s, nowSec, config).guarded && isReachable(world, curTile, s)) {
        return { id: null, ip: { tx: s.tx, tz: s.tz }, plan: 'explore', treeArea: 'forest_edge' };
      }
    }
  }
  return null;
}

// === FIND_WOOD_SOURCE_TARGET (Fix 4: 1. known wood -> 2. known tree -> 3. capped house guess -> 4. tree area) ===
export function findWoodSourceTarget(body, world, curTile, isBlk, state = null, config = null, opts = null) {
  if (!body?.memory || !world) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const indoorsBldgId = opts?.indoorsBldgId || null;
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));

  // 1. Containers or floor drops KNOWN to hold wood
  const knownWood = [];
  const guessConts = [];
  for (const e of body.memory.recall(null, body)) {
    if (skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    const obj = world.getObject(e.id);
    if (!obj || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const hasWoodMem = Array.isArray(e.contents) && e.contents.some((c) => c && c.item === 'wood' && c.qty > 0);
    const isDropWood = obj.kind === 'floor_drop' && Array.isArray(obj.props?.contents) && obj.props.contents.some((c) => c.item === 'wood' && c.qty > 0);
    const dist = Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z);
    if (hasWoodMem || isDropWood) {
      const ip = getTargetIp(world, e.id, ['search']);
      if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        knownWood.push({ id: e.id, ip, plan: 'search_wood', dist });
      }
    } else if (!e.searched) {
      const bId = obj.props?.buildingId || e.buildingId || '';
      if (WOOD_BLDG_RE.test(`${bId} ${e.id}`)) guessConts.push({ id: e.id, dist });
    }
  }
  if (knownWood.length) {
    knownWood.sort((a, b) => a.dist - b.dist);
    return pickForBot(knownWood, body);
  }

  // 2. Nearest reachable known tree (chop)
  const tree = findTreeTarget(body, world, curTile, isBlk, config, state);
  if (tree) return { id: tree.id, ip: tree.ip, plan: 'chop' };

  // 3. Unsearched house furniture guess ONLY if no tree is known & under brain.woodGuessPerDay cap (3)
  const anyTreeKnown = body.memory.recall('tree', body).some((t) => t.state === 'intact');
  const guessCap = Math.max(0, Math.floor(Number(config?.brain?.woodGuessPerDay ?? 3)));
  if (!anyTreeKnown && getWoodGuessesToday(state, world) < guessCap) {
    guessConts.sort((a, b) => a.dist - b.dist);
    const validGuess = [];
    for (const c of guessConts.slice(0, 12)) {
      const ip = getTargetIp(world, c.id, ['search']);
      if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        validGuess.push({ id: c.id, ip, plan: 'search_wood', dist: c.dist, isWoodGuess: true });
      }
    }
    if (validGuess.length) return pickForBot(validGuess, body);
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
          bldgCands.push({ id: bE.id, ip, plan: 'gear_enter', dist: Math.hypot((Number(bE.x) || 0) - body.x, (Number(bE.z) || 0) - body.z), isWoodGuess: true });
          break;
        }
      }
    }
    if (bldgCands.length) { bldgCands.sort((a, b) => a.dist - b.dist); return pickForBot(bldgCands, body); }
  }

  // 4. Walk to the nearest tree area (forest_edge / park_and_pond) so trees enter memory; then step 2
  return findNearestTreeAreaTile(body, world, curTile, state, config);
}

// === NEXT_STEP_COLLECT_WOOD (Task 3 + Fix 4: outdoor T5 work, obeys shelter wait) ===
export function nextStepCollectWood(ctx, homeSec, isBlk) {
  const { body, world, curTile, state, config } = ctx;
  if (ctx.inShelterWin || ctx.isNight || ctx.dangerClockRunning) return null;
  if (!body.canAddItem('wood', 1)) return null;
  const woodQty = body.countItem('wood');
  const src = findWoodSourceTarget(body, world, curTile, isBlk, state, config, { indoorsBldgId: ctx.indoorsBldgId });
  if (src) {
    return {
      tier: 5, name: src.plan === 'chop' ? 'gatherWood' : 'collectWood', score: 48,
      need: 'wood', needVal: woodQty, targetId: src.id, ip: src.ip, plan: src.plan,
      ...(src.isWoodGuess ? { isWoodGuess: true } : {}), projectId: 'collectWood',
    };
  }
  return breakOutGoal(world, curTile, ctx.indoors, 'wood', woodQty, 40, 5) || null;
}

// === FIND_FORTIFY_MATERIAL_TARGET (warehouse / hardware / known concrete & steel for wall upgrades) ===
export function findFortifyMaterialTarget(body, world, curTile, isBlk, state = null, config = null) {
  if (!body?.memory || !world || !curTile || !body.canAddItem('concrete', 1)) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));
  const conts = [];
  for (const e of body.memory.recall(null, body)) {
    if (skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
    if (!Array.isArray(e.contents) || !e.contents.some((c) => (c.item === 'concrete' || c.item === 'steel') && c.qty > 0)) continue;
    const obj = world.getObject(e.id);
    if (!obj || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, e.id, ['search']);
    if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
      conts.push({ id: e.id, ip, plan: 'search_wood', dist: Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z) });
    }
  }
  if (conts.length) { conts.sort((a, b) => a.dist - b.dist); return pickForBot(conts, body); }
  for (const bId of ['warehouse', 'hardware_store']) {
    if (skipped(bId) || state?.sweptBuildings?.[bId]) continue;
    const bObj = world.getObject(bId); if (!bObj || bObj.props?.locked === true) continue;
    const mem = body.memory.get(bId); if (mem && (mem.swept || mem.state === 'swept')) continue;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (!isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        if (!body.memory.knows(bId)) body.memory.seed({ id: bId, kind: 'building', x: Number(bObj.pose?.x) || 0, z: Number(bObj.pose?.z) || 0, state: 'unvisited', swept: false, seenAt: 0, localKnowledge: true });
        return { id: bId, ip, plan: 'gear_enter' };
      }
    }
  }
  return null;
}

// Deposits surplus food/water/antibiotics into Maple House team_stash when indoors at home.
export function tryDepositHomeStash(body, world, indoorsBldgId, botLog = null) {
  if (!body || !world || !indoorsBldgId) return 0;
  const bObj = world.getObject(indoorsBldgId);
  if (!bObj?.tags?.includes(TAGS.HOME_BASE)) return 0;
  const stash = world.objectsWith(TAGS.LOOTABLE).find((o) => o.props?.buildingId === indoorsBldgId && (o.tags?.includes('team_stash') || o.props?.furnitureType === 'team_stash') && !o.props?.locked);
  if (!stash || typeof world.putInContainer !== 'function') return 0;
  let moved = 0;
  for (const [itemId, keepMax] of [['food', 4], ['water_bottle', 4], ['antibiotics', 2]]) {
    const excess = body.countItem(itemId) - keepMax;
    if (excess <= 0) continue;
    if (body.removeItem(itemId, excess).ok) {
      world.putInContainer(stash.id, itemId, excess);
      moved += excess;
    }
  }
  if (moved > 0) {
    const cur = (world.getObject(stash.id)?.props?.contents || []).map((c) => ({ item: c.item, qty: c.qty }));
    if (body.memory) body.memory.update(stash.id, { searched: true, contents: cur, state: 'has_loot' }, world.getGameTimeSec?.() || 0);
    if (botLog) botLog.record(world.getTime?.(), body.id, 'drop', `team_stash(+${moved})`, { ok: true, reason: 'stash_deposit' });
  }
  return moved;
}

// === ANNOTATE_PROJECT_FEASIBILITY (Task 1 & 3: marks impossible projects for AI PICK menu) ===
export function annotateProjectFeasibility(list, { body, world, curTile, state, config, isBlk, indoorsBldgId = null, visitedSet = null }) {
  const fCtx = { body, world, curTile, state, config, isBlacklisted: isBlk, indoorsBldgId, inShelterWin: false, isNight: false, dangerClockRunning: false, visitedSet, ignoreGuarded: true };
  for (const p of list) {
    if (p.done || p.impossible) continue;
    if (p.id === 'collectWood') {
      if (!findWoodSourceTarget(body, world, curTile, isBlk, state, config, { indoorsBldgId })) { p.impossible = true; p.impossibleReason = 'no wood source left'; }
    } else if (p.id !== 'secureHome' && p.id !== 'explore' && !p.nextStep(fCtx)) {
      p.impossible = true; p.impossibleReason = 'no reachable target';
    }
  }
}

