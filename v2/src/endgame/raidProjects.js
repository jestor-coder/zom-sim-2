// === RAID_AND_ENDGAME_PROJECTS ===
// Pure AI-only raid projects (raid_police, raid_army), Day 30 go_helipad step builder,
// and debug time-jump helper. Reuses existing gear_enter / gear_search / equipBest flow.
// Zero Three.js, zero DOM, zero window.

import { TAGS, syncGardenPlotsRipeness } from '../world/worldIndex.js';
import { isAvoided, isGuardedByZombie } from '../bots/avoidList.js';
import { getTargetIp, isReachable } from '../bots/targetFinders.js';
import { findNextBuildingContainer, markBuildingSwept, isBuildingSwept, getBuildingSearchStats } from '../bots/lookAround.js';
import {
  resolveEndgameConfig, resolveHelipad, isAiHelipadAllowed, isBackupHelipadAllowed, findHelipadWalkTarget,
} from './helicopter.js';

const POLICE_RE = /(?:^police_station$|police)/i;
const ARMY_BLDG_RE = /(?:army_armoury|army_barracks|army_watchtower|army)/i;

function getRaidBuildings(world, kind) {
  if (!world) return [];
  const re = kind === 'army' ? ARMY_BLDG_RE : POLICE_RE;
  return world.objectsWith(TAGS.BUILDING).filter((b) => {
    if (!b || !b.id) return false;
    const tags = Array.isArray(b.tags) ? b.tags.join(' ') : '';
    return re.test(`${b.id} ${b.props?.category || ''} ${b.sizeId || ''} ${tags}`);
  });
}

export function isRaidDone(body, world, state, kind) {
  const bldgs = getRaidBuildings(world, kind);
  if (!bldgs.length) return true;
  const unlocked = bldgs.filter((b) => b.props?.locked !== true);
  const pool = kind === 'army' ? bldgs : (unlocked.length ? unlocked : bldgs);
  if (!pool.every((b) => isBuildingSwept(body, state, b.id))) return false;
  if (kind === 'army') {
    for (const o of world.objectsWith(TAGS.LOOTABLE)) {
      if (o.kind !== 'vehicle' || !o.tags?.includes('military')) continue;
      const mem = body.memory?.get(o.id);
      if (!mem || (!mem.searched && mem.state !== 'empty')) return false;
    }
  }
  return true;
}

export function buildRaidStep(body, world, curTile, state, config, isBlk, indoorsBldgId, kind, opts = null) {
  if (!body || !world || !curTile) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const ignoreGuarded = Boolean(opts?.ignoreGuarded || state?.projects?.planSource === 'ai');
  const projectId = kind === 'army' ? 'raid_army' : 'raid_police';
  if (kind === 'army' && Math.floor(Number(world?.getTime?.()?.day ?? 1)) === 1) return null; // L3.20.12
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));
  const bldgs = getRaidBuildings(world, kind);

  // 1. If already inside one of the raid buildings, search its next container
  if (indoorsBldgId && bldgs.some((b) => b.id === indoorsBldgId) && !isBuildingSwept(body, state, indoorsBldgId)) {
    const cont = findNextBuildingContainer(body, world, curTile, indoorsBldgId, isBlk, state, config, { getTargetIp, isReachable });
    if (cont) {
      return { tier: 5, name: 'gearUp', score: 54, need: 'raid', needVal: 0, targetId: cont.id, buildingId: indoorsBldgId, ip: cont.ip, plan: 'gear_search', projectId };
    }
    if (getBuildingSearchStats(body, world, indoorsBldgId, state).allSearched) markBuildingSwept(body, state, indoorsBldgId, nowSec);
  }

  // 2. Travel to nearest unswept reachable raid building (raid_army may breach locked army_armoury door)
  const cands = [];
  const breachCands = [];
  for (const b of bldgs) {
    if (isBuildingSwept(body, state, b.id) || skipped(b.id)) continue;
    if (b.props?.locked === true) {
      if (kind === 'army') {
        for (const d of (b.props?.doors || [])) {
          const dObj = d.id ? world.getObject(d.id) : null;
          if (!dObj || dObj.props?.state === 'broken' || !d.outsideTile) continue;
          const oIp = { tx: d.outsideTile.tx, tz: d.outsideTile.tz };
          if ((ignoreGuarded || !isGuardedByZombie(body, world, oIp, nowSec, config).guarded) && isReachable(world, curTile, oIp)) {
            breachCands.push({ id: b.id, doorId: dObj.id, ip: oIp, dist: Math.hypot((Number(b.pose?.x) || 0) - body.x, (Number(b.pose?.z) || 0) - body.z) });
            break;
          }
        }
      }
      continue;
    }
    if (body.memory && !body.memory.knows(b.id)) {
      body.memory.seed({ id: b.id, kind: 'building', x: Number(b.pose?.x) || 0, z: Number(b.pose?.z) || 0, state: 'unvisited', seenAt: 0, swept: false, localKnowledge: true });
    }
    for (const d of (b.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if ((ignoreGuarded || !isGuardedByZombie(body, world, ip, nowSec, config).guarded) && isReachable(world, curTile, ip)) {
        cands.push({ id: b.id, ip, dist: Math.hypot((Number(b.pose?.x) || 0) - body.x, (Number(b.pose?.z) || 0) - body.z) });
        break;
      }
    }
  }
  cands.sort((a, b) => a.dist - b.dist);
  if (cands.length) {
    return { tier: 5, name: 'gearUp', score: 54, need: 'raid', needVal: 0, targetId: cands[0].id, ip: cands[0].ip, plan: 'gear_enter', projectId };
  }
  if (breachCands.length) {
    breachCands.sort((a, b) => a.dist - b.dist);
    const bc = breachCands[0];
    if (body.memory && !body.memory.knows(bc.id)) body.memory.seed({ id: bc.id, kind: 'building', x: Number(world.getObject(bc.id)?.pose?.x) || 0, z: Number(world.getObject(bc.id)?.pose?.z) || 0, state: 'locked', seenAt: 0, swept: false, localKnowledge: true });
    return { tier: 5, name: 'breachDoor', score: 53, need: 'raid', needVal: 0, targetId: bc.id, doorId: bc.doorId, ip: bc.ip, plan: 'break_out', projectId };
  }

  // 3. Fallback for raid_army: military trucks if army buildings are locked/swept
  if (kind === 'army') {
    for (const o of world.objectsWith(TAGS.LOOTABLE)) {
      if (o.kind !== 'vehicle' || !o.tags?.includes('military') || skipped(o.id)) continue;
      const mem = body.memory?.get(o.id);
      if (mem?.searched || mem?.state === 'empty') continue;
      const ip = getTargetIp(world, o.id, ['search']);
      if (ip && (ignoreGuarded || !isGuardedByZombie(body, world, ip, nowSec, config).guarded) && isReachable(world, curTile, ip)) {
        if (body.memory && !body.memory.knows(o.id)) body.memory.seed({ id: o.id, kind: 'vehicle', x: Number(o.pose?.x) || 0, z: Number(o.pose?.z) || 0, state: 'has_loot', seenAt: 0, lootable: true });
        return { tier: 5, name: 'gearUp', score: 52, need: 'raid', needVal: 0, targetId: o.id, ip, plan: 'gear_search', projectId };
      }
    }
  }
  return null;
}

export function buildHelipadStep(body, world, curTile, state, config, { isBackup = false } = {}) {
  if (!body || !world || !curTile) return null;
  const t = world.getTime?.();
  if (!t) return null;
  const allowed = isBackup ? isBackupHelipadAllowed(t, config) : isAiHelipadAllowed(t, config);
  if (!allowed) return null;
  const cfg = resolveEndgameConfig(config);
  const pad = resolveHelipad(world, config);
  if (!pad) return null;
  if (body.memory && !body.memory.knows(pad.id)) {
    body.memory.seed({ id: pad.id, kind: 'landing_zone', x: pad.x, z: pad.z, state: 'intact', seenAt: Number(state?.gameTimeSec ?? 0), localKnowledge: true });
  }
  if (Math.hypot(body.x - pad.x, body.z - pad.z) <= cfg.escapeRadiusM - 0.5) {
    return { tier: 5, name: 'goHelipad', score: 95, need: 'escape', needVal: 0, targetId: pad.id, ip: null, plan: 'helipad_wait', projectId: 'go_helipad' };
  }
  const hit = findHelipadWalkTarget(world, curTile, config);
  if (!hit) return null;
  return {
    tier: 5, name: 'goHelipad', score: 95, need: 'escape', needVal: 0,
    targetId: pad.id, ip: hit.onPad ? null : hit.ip,
    plan: hit.onPad ? 'helipad_wait' : 'go_helipad', projectId: 'go_helipad',
  };
}

export function createRaidProjectEntries({ body, world, curTile, state, config, isBlk }) {
  const mkRaid = (id, kind, label) => {
    const done = isRaidDone(body, world, state, kind);
    return {
      id, progress: () => (done ? 1 : 0), done,
      needs: () => (done ? 'swept' : `raid ${label}`),
      label: () => (done ? `${id}(100%)` : id),
      nextStep: (ctx) => (done ? null : buildRaidStep(body, world, curTile, state, config, isBlk, ctx.indoorsBldgId, kind, { ignoreGuarded: Boolean(ctx?.ignoreGuarded) })),
    };
  };
  return [mkRaid('raid_police', 'police', 'police_station'), mkRaid('raid_army', 'army', 'army base')];
}

export function createHelipadProjectEntry({ body, world, curTile, state, config }) {
  const t = world?.getTime?.();
  const allowed = isAiHelipadAllowed(t, config);
  const done = Boolean(body?.escaped);
  return {
    id: 'go_helipad', progress: () => (done ? 1 : 0), done, impossible: !done && !allowed,
    impossibleReason: 'available D30 from 04:00',
    needs: () => (done ? 'escaped' : 'helipad'),
    label: () => (done ? 'go_helipad(100%)' : 'go_helipad'),
    nextStep: () => (done ? null : buildHelipadStep(body, world, curTile, state, config, { isBackup: false })),
  };
}

// === APPLY_DEBUG_TIME_JUMP (reuses gameClock.setTime + spawns due waves/gardens/helicopter) ===
export function applyDebugTimeJump({ day, hour, minute = 0 }, { clock, world, botManager, zombieManager, helicopter, config }) {
  if (!clock || !world) return null;
  if (botManager && !botManager.isSpawned()) {
    botManager.spawn();
    if (zombieManager && !zombieManager.isSpawned()) zombieManager.spawn(botManager.getBots());
  }
  const timeInfo = clock.setTime({ day, hour, minute });
  const totalSec = Number(clock.getState().totalGameSeconds || 0);
  if (botManager && typeof botManager.setElapsedGameSec === 'function') botManager.setElapsedGameSec(totalSec);
  syncGardenPlotsRipeness(world.getObjects(), totalSec, config, null);
  const bots = botManager ? botManager.getBots() : [];
  if (zombieManager && typeof zombieManager.syncToClockJump === 'function') {
    zombieManager.syncToClockJump(day, hour, bots);
  }
  if (helicopter) {
    helicopter.resetForTimeJump(timeInfo);
    helicopter.update(timeInfo, bots);
  }
  return timeInfo;
}

