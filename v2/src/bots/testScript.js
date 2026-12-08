// === TEST_SCRIPT ===
// Dumb scripted brain for Layer 1.5 test bots (replaced by AI brain in Layer 3).
// Cycles through every action on the nearest matching IP, then picks random IPs via seeded RNG.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import {
  moveTo,
  openDoor,
  closeDoor,
  breakDoor,
  barricadeDoor,
  breakWindow,
  barricadeWindow,
  climbWindow,
  chopTree,
  fillWater,
  searchContainer,
  pickUp,
  drop,
  eat,
  drink,
} from './botActions.js';

export const SCRIPT_ACTION_LIST = Object.freeze([
  'chopTree',
  'searchContainer',
  'pickUp',
  'drop',
  'fillWater',
  'drink',
  'eat',
  'openDoor',
  'closeDoor',
  'breakWindow',
  'climbWindow',
  'barricadeWindow',
  'breakDoor',
  'barricadeDoor',
]);

function ipDistanceSq(body, world, ip) {
  const c = world.tileToWorldCenter(ip.tx, ip.tz);
  const dx = c.x - body.x;
  const dz = c.z - body.z;
  return dx * dx + dz * dz;
}

export function inferActionForIp(world, obj, useKey) {
  if (!obj) return 'moveTo';
  if (obj.kind === 'tree') return 'chopTree';
  if (obj.kind === 'water_source') return 'fillWater';
  if (obj.kind === 'door') {
    if (obj.props?.state === 'barricaded' || obj.props?.boarded) return 'breakDoor';
    if (obj.props?.locked || obj.tags.includes(TAGS.BLOCKS_MOVE)) return 'openDoor';
    return 'openDoor';
  }
  if (obj.kind === 'window') {
    if (obj.props?.state === 'broken' || obj.props?.glass === 'broken') return 'climbWindow';
    return 'breakWindow';
  }
  if (obj.tags.includes(TAGS.LOOTABLE) || useKey === 'search') return 'searchContainer';
  return 'moveTo';
}

function getHomeStartTile(world) {
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home) return null;
  const ent = world.getEntranceTile(home);
  return ent && world.isWalkable(ent.tx, ent.tz) ? ent : null;
}

function getHomeReachSet(world) {
  const start = getHomeStartTile(world);
  return start ? world.floodFill(start) : new Set();
}

function isReachableFromBoth(world, homeReach, curTile, ip) {
  if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) return false;
  if (!world.isWalkable(ip.tx, ip.tz)) return false;
  if (homeReach.size > 0 && !homeReach.has(`${ip.tx},${ip.tz}`)) return false;
  const p = world.findPath(curTile, ip);
  return Boolean(p && p.length > 0);
}

function findNearestMatchingTask(body, world, action, botLog) {
  const candidates = [];
  const objs = world.getObjects();

  for (const obj of objs) {
    if (action === 'chopTree') {
      if (obj.kind === 'tree' && obj.tags.includes(TAGS.CHOPPABLE) && obj.props?.alive !== false) {
        const ip = obj.interactionPoints?.chop;
        if (ip && world.isWalkable(ip.tx, ip.tz)) candidates.push({ action, targetId: obj.id, ip });
      }
    } else if (action === 'fillWater') {
      if (obj.tags.includes(TAGS.WATER_SOURCE)) {
        const ip = obj.interactionPoints?.use || obj.interactionPoints?.access;
        if (ip && world.isWalkable(ip.tx, ip.tz)) candidates.push({ action, targetId: obj.id, ip });
      }
    } else if (action === 'searchContainer' || action === 'pickUp') {
      if (obj.tags.includes(TAGS.LOOTABLE) && obj.props?.locked !== true) {
        const ip = obj.interactionPoints?.search;
        const hasItems = Array.isArray(obj.props?.contents) && obj.props.contents.length > 0;
        if (ip && world.isWalkable(ip.tx, ip.tz) && (action === 'searchContainer' || hasItems)) {
          const itemId = hasItems ? obj.props.contents[0].item : null;
          candidates.push({ action, targetId: obj.id, ip, itemId });
        }
      }
    } else if (action === 'openDoor' || action === 'closeDoor' || action === 'breakDoor' || action === 'barricadeDoor') {
      if (obj.kind === 'door') {
        const st = obj.props?.state || 'intact';
        const valid =
          (action === 'openDoor' && st !== 'barricaded') ||
          (action === 'closeDoor' && st === 'intact') ||
          (action === 'breakDoor' && st !== 'broken') ||
          (action === 'barricadeDoor' && st !== 'barricaded');
        if (!valid) continue;
        for (const ip of [obj.interactionPoints?.enter, obj.interactionPoints?.exit]) {
          if (ip && world.isWalkable(ip.tx, ip.tz)) candidates.push({ action, targetId: obj.id, ip });
        }
      }
    } else if (action === 'breakWindow' || action === 'climbWindow' || action === 'barricadeWindow') {
      if (obj.kind === 'window') {
        const st = obj.props?.state || 'intact';
        const valid =
          (action === 'breakWindow' && st === 'intact') ||
          (action === 'climbWindow' && st === 'broken') ||
          (action === 'barricadeWindow' && st !== 'barricaded');
        if (!valid) continue;
        for (const ip of [obj.interactionPoints?.outside, obj.interactionPoints?.inside]) {
          if (ip && world.isWalkable(ip.tx, ip.tz)) candidates.push({ action, targetId: obj.id, ip });
        }
      }
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => ipDistanceSq(body, world, a.ip) - ipDistanceSq(body, world, b.ip));

  const homeReach = getHomeReachSet(world);
  const curTile = body.getTile(world);
  let skipped = 0;

  for (const cand of candidates.slice(0, 24)) {
    if (isReachableFromBoth(world, homeReach, curTile, cand.ip)) {
      return cand;
    }
    skipped += 1;
  }

  if (skipped > 0 && botLog) {
    const first = candidates[0];
    botLog.record(world.getTime(), body.id, action, `${first.ip.tx},${first.ip.tz}`, {
      ok: false,
      reason: 'skipped_unreachable',
    });
  }
  return null;
}

function pickRandomIpTask(body, world, rng, botLog) {
  const homeReach = getHomeReachSet(world);
  const pool = [];
  for (const obj of world.getObjects()) {
    if (!obj.interactionPoints) continue;
    for (const [useKey, ip] of Object.entries(obj.interactionPoints)) {
      if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) continue;
      if (!world.isWalkable(ip.tx, ip.tz)) continue;
      if (homeReach.size > 0 && !homeReach.has(`${ip.tx},${ip.tz}`)) continue;
      pool.push({ obj, useKey, ip });
    }
  }
  if (!pool.length) return null;
  const curTile = body.getTile(world);
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const picked = rng ? rng.pick(pool) : pool[attempt % pool.length];
    if (!picked) continue;
    const p = world.findPath(curTile, picked.ip);
    if (p && p.length > 0) {
      const action = inferActionForIp(world, picked.obj, picked.useKey);
      return { action, targetId: picked.obj.id, ip: { tx: picked.ip.tx, tz: picked.ip.tz } };
    }
  }
  if (botLog) {
    botLog.record(world.getTime(), body.id, 'moveTo', '-', { ok: false, reason: 'skipped_unreachable_15_tries' });
  }
  return null;
}

export function executeBotAction(body, world, task, config) {
  const a = task.action;
  if (a === 'moveTo') return { ok: true, reason: 'arrived' };
  if (a === 'openDoor') return openDoor(body, world, task.targetId);
  if (a === 'closeDoor') return closeDoor(body, world, task.targetId);
  if (a === 'breakDoor') return breakDoor(body, world, task.targetId);
  if (a === 'barricadeDoor') return barricadeDoor(body, world, task.targetId);
  if (a === 'breakWindow') return breakWindow(body, world, task.targetId);
  if (a === 'barricadeWindow') return barricadeWindow(body, world, task.targetId);
  if (a === 'climbWindow') return climbWindow(body, world, task.targetId);
  if (a === 'chopTree') return chopTree(body, world, task.targetId, config);
  if (a === 'fillWater') return fillWater(body, world, task.targetId);
  if (a === 'searchContainer') return searchContainer(body, world, task.targetId);
  if (a === 'pickUp') {
    const itemId = task.itemId || world.getObject(task.targetId)?.props?.contents?.[0]?.item || 'food';
    return pickUp(body, world, itemId, task.targetId);
  }
  if (a === 'drop') {
    const itemId = task.itemId || body.inventory[body.inventory.length - 1]?.item || 'wood';
    return drop(body, world, itemId, null);
  }
  if (a === 'eat') return eat(body, world, config);
  if (a === 'drink') return drink(body, world, config);
  return { ok: false, reason: `unknown_action:${a}` };
}

// === CREATE_TEST_SCRIPT ===
export function createTestScript(startIndex = 0) {
  const state = {
    actionIdx: startIndex % SCRIPT_ACTION_LIST.length,
    completedCycle: false,
    phase: 'idle', // 'idle' | 'moving' | 'cooldown'
    cooldownSec: 0,
    pendingTask: null,
    overrideTask: null,
  };

  function queueOverride(task) {
    state.overrideTask = task ? JSON.parse(JSON.stringify(task)) : null;
    state.phase = 'idle';
    state.cooldownSec = 0;
  }

  function startTask(body, world, task, botLog) {
    state.pendingTask = task;
    if (!task.ip) {
      const res = executeBotAction(body, world, task, null);
      if (botLog) botLog.record(world.getTime(), body.id, task.action, task.targetId || task.itemId || 'self', res);
      body.currentAction = null;
      state.pendingTask = null;
      state.phase = 'cooldown';
      return res;
    }

    const bt = body.getTile(world);
    if (bt.tx === task.ip.tx && bt.tz === task.ip.tz) {
      body.clearPath();
      const res = executeBotAction(body, world, task, null);
      if (botLog) botLog.record(world.getTime(), body.id, task.action, task.targetId || `${task.ip.tx},${task.ip.tz}`, res);
      body.currentAction = null;
      state.pendingTask = null;
      state.phase = 'cooldown';
      return res;
    }

    const mv = moveTo(body, world, task.ip, { targetId: task.targetId });
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${task.ip.tx},${task.ip.tz}`, mv);
    if (!mv.ok) {
      state.pendingTask = null;
      state.phase = 'cooldown';
      return mv;
    }
    body.currentAction = { type: task.action, targetId: task.targetId || null, targetIp: task.ip };
    state.phase = 'moving';
    return mv;
  }

  function tick(body, world, dt, { rng, botLog, config }) {
    const cooldownDefault = Number(config?.bots?.actionCooldownSec ?? 0.45);

    if (state.phase === 'cooldown') {
      state.cooldownSec -= dt;
      if (state.cooldownSec > 0) return;
      state.phase = 'idle';
    }

    if (state.phase === 'moving') {
      const step = body.stepMovement(world, dt);
      if (step.arrived && state.pendingTask) {
        const res = executeBotAction(body, world, state.pendingTask, config);
        const targetLabel = state.pendingTask.targetId ||
          (state.pendingTask.ip ? `${state.pendingTask.ip.tx},${state.pendingTask.ip.tz}` : 'self');
        if (botLog) botLog.record(world.getTime(), body.id, state.pendingTask.action, targetLabel, res);
        body.currentAction = null;
        state.pendingTask = null;
        state.phase = 'cooldown';
        state.cooldownSec = cooldownDefault;
      } else if (step.blocked) {
        if (botLog && state.pendingTask) {
          botLog.record(world.getTime(), body.id, 'moveTo', state.pendingTask.targetId || '-', { ok: false, reason: 'path_blocked' });
        }
        body.currentAction = null;
        state.pendingTask = null;
        state.phase = 'cooldown';
        state.cooldownSec = cooldownDefault;
      }
      return;
    }

    // === UNSTUCK ===
    // A bot can trap itself (e.g. walks into a house, then closes the door behind it).
    // If its tile can't be reached from home base, log it and snap it to the nearest tile that can.
    {
      const reach = getHomeReachSet(world);
      const cur = body.getTile(world);
      if (reach.size > 0 && cur && !reach.has(`${cur.tx},${cur.tz}`)) {
        let best = null;
        let bestD = Infinity;
        for (const key of reach) {
          const [tx, tz] = key.split(',').map(Number);
          const d = (tx - cur.tx) ** 2 + (tz - cur.tz) ** 2;
          if (d < bestD) { bestD = d; best = { tx, tz }; }
        }
        if (best) {
          const pos = world.tileToWorldCenter(best.tx, best.tz);
          body.x = pos.x;
          body.z = pos.z;
          body.clearPath();
          if (botLog) botLog.record(world.getTime(), body.id, 'unstuck', `${cur.tx},${cur.tz}`, { ok: false, reason: `trapped_moved_to_${best.tx},${best.tz}` });
        }
      }
    }

    // Idle: check manual tap-to-send override first
    if (state.overrideTask) {
      const task = state.overrideTask;
      state.overrideTask = null;
      startTask(body, world, task, botLog);
      state.cooldownSec = cooldownDefault;
      return;
    }

    // Scripted brain: run action cycle on nearest matching IP, then pick random IPs via seeded RNG
    let nextTask = null;
    if (!state.completedCycle) {
      const actName = SCRIPT_ACTION_LIST[state.actionIdx];
      state.actionIdx += 1;
      if (state.actionIdx >= SCRIPT_ACTION_LIST.length) {
        state.completedCycle = true;
        state.actionIdx = 0;
      }
      if (actName === 'eat' || actName === 'drink' || actName === 'drop') {
        nextTask = { action: actName, targetId: null, ip: null };
      } else {
        nextTask = findNearestMatchingTask(body, world, actName, botLog);
        if (!nextTask && botLog) {
          botLog.record(world.getTime(), body.id, actName, '-', { ok: false, reason: 'no_matching_ip' });
          state.phase = 'cooldown';
          state.cooldownSec = cooldownDefault;
          return;
        }
      }
    } else {
      nextTask = pickRandomIpTask(body, world, rng, botLog);
    }

    if (nextTask) {
      startTask(body, world, nextTask, botLog);
      state.cooldownSec = cooldownDefault;
    } else {
      state.phase = 'cooldown';
      state.cooldownSec = cooldownDefault;
    }
  }

  return {
    tick,
    queueOverride,
    serialize: () => JSON.parse(JSON.stringify(state)),
    restore: (data) => {
      if (!data || typeof data !== 'object') return;
      state.actionIdx = Number(data.actionIdx ?? 0);
      state.completedCycle = Boolean(data.completedCycle);
      state.phase = String(data.phase || 'idle');
      state.cooldownSec = Number(data.cooldownSec ?? 0);
      state.pendingTask = data.pendingTask ? JSON.parse(JSON.stringify(data.pendingTask)) : null;
      state.overrideTask = data.overrideTask ? JSON.parse(JSON.stringify(data.overrideTask)) : null;
    },
  };
}
