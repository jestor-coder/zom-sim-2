// === NEED_COMMIT ===
// Critical-need commitment (Task 1) + shelter-first indoor drink/eat helper (Task 2).
// Once a bot sets off on a T2 critical drink/eat goal, only a real threat (chasing THIS bot,
// non-starvation damage/bite, or zombie within breakAttackRangeM) breaks the commit, and the
// same need waits recommitQuietGameSec after the real threat is gone before re-committing.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { eat, drink, pickUp } from './botActions.js';
import { resolveDangerConfig, getFreshZombies } from './dangerModel.js';
import { isAvoided } from './avoidList.js';
import { getTargetIp, isReachable } from './targetFinders.js';
import { makeRoomFor } from './needsSteps.js';

const CHASE_STATES = new Set(['CHASE', 'ATTACK', 'BREAK_BARRICADE', 'ENTER_OPENING']);
const COMMITTABLE_PLANS = new Set(['fill_drink', 'drink_source', 'search_drink', 'search_eat', 'harvest_garden', 'food_enter']);

export function resolveNeedCommitConfig(config = null) {
  const nc = config?.brain?.needCommit || {};
  return {
    enabled: nc.enabled !== undefined ? Boolean(nc.enabled) : true,
    satisfiedAbove: Math.max(1, Number(nc.satisfiedAbove ?? 25)),
    breakAttackRangeM: Math.max(0.5, Number(nc.breakAttackRangeM ?? 2.0)),
    recommitQuietGameSec: Math.max(1, Number(nc.recommitQuietGameSec ?? 120)),
    maxCommitGameSec: Math.max(60, Number(nc.maxCommitGameSec ?? 1800)),
  };
}

export function createNeedCommitState() {
  return { active: null, blocked: {} };
}

export function restoreNeedCommitState(data) {
  const out = createNeedCommitState();
  if (!data || typeof data !== 'object') return out;
  if (data.active && typeof data.active === 'object' && data.active.need) {
    out.active = {
      need: data.active.need === 'hunger' ? 'hunger' : 'thirst',
      startedAtSec: Number(data.active.startedAtSec ?? 0),
      targetId: data.active.targetId ? String(data.active.targetId) : null,
      plan: data.active.plan ? String(data.active.plan) : null,
    };
  }
  if (data.blocked && typeof data.blocked === 'object') {
    for (const [k, rec] of Object.entries(data.blocked)) {
      if ((k === 'thirst' || k === 'hunger') && rec && Number.isFinite(rec.lastRealThreatSec)) {
        out.blocked[k] = {
          brokenAtSec: Number(rec.brokenAtSec ?? rec.lastRealThreatSec),
          lastRealThreatSec: Number(rec.lastRealThreatSec),
        };
      }
    }
  }
  return out;
}

function logNeedCommit(botLog, world, botId, detail, reason) {
  if (!botLog) return;
  botLog.record(world?.getTime?.(), botId, 'need_commit', detail, { ok: true, reason: reason || detail });
}

export function getCriticalNeedKind(picked) {
  if (!picked || Number(picked.tier) !== 2) return null;
  if (!COMMITTABLE_PLANS.has(picked.plan)) return null;
  if (picked.name === 'drinkWater' || picked.need === 'thirst') return 'thirst';
  if (picked.name === 'eatFood' || picked.need === 'hunger') return 'hunger';
  return null;
}

export function isNeedCommitBlocked(state, need, nowSec = null, config = null) {
  const ncCfg = resolveNeedCommitConfig(config);
  if (!ncCfg.enabled || !state?.needCommit?.blocked || !need) return false;
  const rec = state.needCommit.blocked[need];
  if (!rec) return false;
  const now = Number.isFinite(nowSec) ? Number(nowSec) : Number(state.gameTimeSec ?? 0);
  return (now - rec.lastRealThreatSec) < ncCfg.recommitQuietGameSec;
}

// === DETECT_REAL_THREAT (only damage/bite, zombie <= breakAttackRangeM, or zombie chasing THIS bot) ===
export function detectRealThreat(body, ctx = {}, config = null) {
  if (!body || body.dead) return { hit: false, reason: null };
  const ncCfg = resolveNeedCommitConfig(config);
  const dCfg = resolveDangerConfig(config);
  const stepGameSec = Math.max(0, Number(ctx.stepGameSec) || 0);
  const starveRate = Number(config?.needs?.starveHpPerGameHour ?? 5);
  const starveCount = (body.hunger <= 0 ? 1 : 0) + (body.thirst <= 0 ? 1 : 0);
  const expectedStarveDrop = starveCount > 0 ? starveRate * starveCount * (stepGameSec / 3600) : 0;
  const hpDrop = Number.isFinite(ctx.prevHp) ? (ctx.prevHp - body.hp) : 0;
  if (ctx.justBitten || hpDrop > expectedStarveDrop + 0.25) {
    return { hit: true, reason: 'damage' };
  }
  if (Array.isArray(ctx.zombies)) {
    for (const z of ctx.zombies) {
      if (!z || z.dead || z.hp <= 0) continue;
      if (Math.hypot(z.x - body.x, z.z - body.z) <= ncCfg.breakAttackRangeM) return { hit: true, reason: 'attack_range' };
    }
    for (const z of ctx.zombies) {
      if (!z || z.dead || z.hp <= 0) continue;
      const dist = Math.hypot(z.x - body.x, z.z - body.z);
      if (z.targetId === body.id && CHASE_STATES.has(String(z.state || '')) && dist <= dCfg.chaseEnterM) {
        return { hit: true, reason: 'chase' };
      }
    }
    return { hit: false, reason: null };
  }
  const nowSec = Number.isFinite(ctx.nowSec) ? Number(ctx.nowSec) : 0;
  const fresh = getFreshZombies(body, dCfg.chaseEnterM, nowSec, 30);
  if (fresh.some((z) => z.dist <= ncCfg.breakAttackRangeM)) return { hit: true, reason: 'attack_range' };
  if (fresh.some((z) => z.targetId === body.id && CHASE_STATES.has(String(z.state || '')))) return { hit: true, reason: 'chase' };
  return { hit: false, reason: null };
}

export function startNeedCommit(state, body, picked, world, botLog, config = null) {
  const ncCfg = resolveNeedCommitConfig(config);
  if (!ncCfg.enabled || !state || !body) return false;
  const need = getCriticalNeedKind(picked);
  if (!need) return false;
  const critAt = Number(config?.needs?.criticalAt ?? 10);
  const val = need === 'thirst' ? body.thirst : body.hunger;
  if (val > critAt) return false;
  state.needCommit ||= createNeedCommitState();
  if (isNeedCommitBlocked(state, need, state.gameTimeSec, config)) return false;
  if (state.needCommit.active && state.needCommit.active.need === need) {
    state.needCommit.active.targetId = picked.targetId || null;
    state.needCommit.active.plan = picked.plan || null;
    return true;
  }
  state.needCommit.active = {
    need,
    startedAtSec: Number(state.gameTimeSec ?? 0),
    targetId: picked.targetId || null,
    plan: picked.plan || null,
  };
  logNeedCommit(botLog, world, body.id, 'start', `start:${need}`);
  return true;
}

export function finishNeedCommitIfSatisfied(state, body, world, botLog, config = null) {
  const ncCfg = resolveNeedCommitConfig(config);
  const act = state?.needCommit?.active;
  if (!ncCfg.enabled || !act || !body) return false;
  const val = act.need === 'thirst' ? body.thirst : body.hunger;
  if (val <= ncCfg.satisfiedAbove) return false;
  state.needCommit.active = null;
  logNeedCommit(botLog, world, body.id, 'done', `done:${act.need}`);
  return true;
}

// === UPDATE_NEED_COMMIT (runs pre-ladder each tick) ===
export function updateNeedCommit(state, body, world, curTile, ctx = {}, config = null) {
  const ncCfg = resolveNeedCommitConfig(config);
  if (!ncCfg.enabled || !state || !body) {
    return { active: false, suppressDanger: false, broke: false, breakReason: null, unblocked: false, realThreat: { hit: false, reason: null } };
  }
  state.needCommit ||= createNeedCommitState();
  const nc = state.needCommit;
  const nowSec = Number.isFinite(ctx.nowSec) ? Number(ctx.nowSec) : Number(state.gameTimeSec ?? 0);
  const botLog = ctx.botLog || null;
  const realThreat = detectRealThreat(body, { ...ctx, nowSec }, config);

  let unblocked = false;
  for (const key of ['thirst', 'hunger']) {
    const rec = nc.blocked[key];
    if (!rec) continue;
    const val = key === 'thirst' ? body.thirst : body.hunger;
    if (val > ncCfg.satisfiedAbove) { delete nc.blocked[key]; continue; }
    if (realThreat.hit) rec.lastRealThreatSec = nowSec;
    else if ((nowSec - rec.lastRealThreatSec) >= ncCfg.recommitQuietGameSec) {
      delete nc.blocked[key];
      unblocked = true;
    }
  }

  const act = nc.active;
  if (act) {
    const val = act.need === 'thirst' ? body.thirst : body.hunger;
    if (val > ncCfg.satisfiedAbove) {
      nc.active = null;
      logNeedCommit(botLog, world, body.id, 'done', `done:${act.need}`);
    } else if (realThreat.hit) {
      nc.active = null;
      nc.blocked[act.need] = { brokenAtSec: nowSec, lastRealThreatSec: nowSec };
      logNeedCommit(botLog, world, body.id, `break:${realThreat.reason}`, realThreat.reason);
      return { active: false, suppressDanger: false, broke: true, breakReason: realThreat.reason, unblocked: false, realThreat };
    } else if ((nowSec - act.startedAtSec) >= ncCfg.maxCommitGameSec) {
      nc.active = null;
      logNeedCommit(botLog, world, body.id, 'timeout', 'timeout');
    } else if (!state.goal || state.step === 'idle' || (state.goal.tier !== 2 && state.step !== 'post_action') ||
        (state.step === 'moving' && (!body.path.length || (state.goal.ip && !isReachable(world, curTile, state.goal.ip))))) {
      nc.active = null;
      logNeedCommit(botLog, world, body.id, 'impossible', 'impossible');
    }
  }

  return {
    active: Boolean(nc.active),
    suppressDanger: Boolean(nc.active && !realThreat.hit),
    broke: false,
    breakReason: null,
    unblocked,
    realThreat,
  };
}

// === SHELTER-FIRST INDOOR SUPPLY & CONSUMPTION (Task 2) ===
export function findSameBuildingSupply(body, world, curTile, buildingId, itemId, isBlacklisted = null, state = null) {
  if (!body?.memory || !world || !buildingId || !itemId) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  let best = null;
  for (const e of body.memory.recall(null, body)) {
    if (isAvoided(state, e.id, nowSec) || (typeof isBlacklisted === 'function' && isBlacklisted(e.id))) continue;
    const obj = world.getObject(e.id);
    if (!obj || obj.props?.buildingId !== buildingId) continue;
    if (!obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    if (obj.props?.state === 'broken' || obj.props?.broken === true) continue;
    if (!Array.isArray(obj.props?.contents) || !obj.props.contents.some((c) => c && c.item === itemId && c.qty > 0)) continue;
    const ip = getTargetIp(world, obj.id, ['search']);
    if (!ip || !isReachable(world, curTile, ip)) continue;
    const dist = Math.hypot((Number(obj.pose?.x) || 0) - body.x, (Number(obj.pose?.z) || 0) - body.z);
    const adjacent = (Math.abs(curTile.tx - obj.tx) + Math.abs(curTile.tz - obj.tz) <= 1) ||
      (Math.abs(curTile.tx - ip.tx) + Math.abs(curTile.tz - ip.tz) <= 1);
    if (!best || (adjacent && !best.adjacent) || (adjacent === best.adjacent && dist < best.dist)) {
      best = { id: obj.id, ip, dist, adjacent };
    }
  }
  return best;
}

function consumeAdjacentSupply(state, body, world, sup, itemId, verb, botLog, config) {
  if (!sup || !sup.adjacent) return false;
  if (!makeRoomFor(body, world, itemId, config, {}, botLog)) return false;
  const pRes = pickUp(body, world, itemId, sup.id);
  if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', sup.id, pRes);
  if (!pRes.ok) return false;
  const left = (world.getObject(sup.id)?.props?.contents || []).map((c) => ({ item: c.item, qty: c.qty }));
  if (body.memory) {
    const st = left.length === 0 ? 'empty' : (left.some((c) => c.item === 'food') ? 'has_loot' : 'nofood');
    body.memory.update(sup.id, { searched: true, contents: left, state: st }, state.gameTimeSec);
  }
  const cRes = verb === 'drink' ? drink(body, world, config) : eat(body, world, config);
  if (cRes.ok) state.lastEatDrinkHarvestSec = state.gameTimeSec;
  if (botLog) botLog.record(world.getTime(), body.id, verb, 'self', cRes);
  return Boolean(cRes.ok);
}

export function tryShelterIndoorConsume(state, body, world, curTile, indoorsBldgId, cfg, botLog, config = null) {
  if (!state || !body || !world) return false;
  if (state.step !== 'hiding' && state.step !== 'sheltering') return false;
  const thresh = state.step === 'sheltering' ? Number(cfg?.lowAt ?? 30) : Math.max(Number(cfg?.hideBreakNeedAt ?? 10), Number(cfg?.criticalAt ?? 10));
  if (body.thirst <= thresh) {
    if (body.hasItem('water_bottle', 1)) {
      const r = drink(body, world, config);
      if (r.ok) state.lastEatDrinkHarvestSec = state.gameTimeSec;
      if (botLog) botLog.record(world.getTime(), body.id, 'drink', 'self', r);
      return Boolean(r.ok);
    }
    if (indoorsBldgId) {
      const sup = findSameBuildingSupply(body, world, curTile, indoorsBldgId, 'water_bottle', null, state);
      if (sup && sup.adjacent && consumeAdjacentSupply(state, body, world, sup, 'water_bottle', 'drink', botLog, config)) return true;
    }
  }
  if (body.hunger <= thresh) {
    if (body.hasItem('food', 1)) {
      const r = eat(body, world, config);
      if (r.ok) state.lastEatDrinkHarvestSec = state.gameTimeSec;
      if (botLog) botLog.record(world.getTime(), body.id, 'eat', 'self', r);
      return Boolean(r.ok);
    }
    if (indoorsBldgId) {
      const sup = findSameBuildingSupply(body, world, curTile, indoorsBldgId, 'food', null, state);
      if (sup && sup.adjacent && consumeAdjacentSupply(state, body, world, sup, 'food', 'eat', botLog, config)) return true;
    }
  }
  return false;
}
