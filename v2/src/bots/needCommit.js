// === NEED_COMMIT ===
// Critical-need commitment + daytime weapon-trip real-threat-only commit + shelter-first indoor drink/eat.
// Shared isRealThreat(body, ctx, config) blocks EVERY non-real-threat T1 pick (flee, flee_shelter,
// hide, hide_close, hide_barricade, hide_here) while a critical need commit or daytime weapon trip runs.
// Timeout tracks forward walking progress (maxCommitGameSec stalled or 5x hard cap) so >12m walks finish.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { eat, drink, pickUp } from './botActions.js';
import { resolveDangerConfig, getFreshZombies } from './dangerModel.js';
import { avoid, isAvoided } from './avoidList.js';
import { releaseNeedSpot } from './goalCommit.js';
import { getTargetIp, isReachable } from './targetFinders.js';
import { makeRoomFor, consumeFromContainer } from './needsSteps.js';
import { notifyHighlightPickup } from '../record/highlights.js';

const CHASE_STATES = new Set(['CHASE', 'ATTACK', 'BREAK_BARRICADE', 'ENTER_OPENING']);
const COMMITTABLE_PLANS = new Set(['fill_drink', 'drink_source', 'search_drink', 'search_eat', 'harvest_garden', 'food_enter', 'search_antibiotics', 'antibiotics_enter']);
const WEAPON_TRIP_PROJECTS = new Set(['localWeapon', 'weapon', 'gearUpgrade', 'get_weapon']);
const WEAPON_TRIP_NAMES = new Set(['gearUp', 'upgradeGear', 'getWeapon', 'get_weapon']);
const WEAPON_TRIP_PLANS = new Set(['gear_search', 'gear_enter']);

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
    const started = Number(data.active.startedAtSec ?? 0);
    out.active = {
      need: data.active.need === 'hunger' ? 'hunger' : (data.active.need === 'infection' ? 'infection' : 'thirst'),
      startedAtSec: started,
      lastProgressSec: Number.isFinite(data.active.lastProgressSec) ? Number(data.active.lastProgressSec) : started,
      bestTargetDist: Number.isFinite(data.active.bestTargetDist) ? Number(data.active.bestTargetDist) : null,
      targetId: data.active.targetId ? String(data.active.targetId) : null,
      plan: data.active.plan ? String(data.active.plan) : null,
    };
  }
  if (data.blocked && typeof data.blocked === 'object') {
    for (const [k, rec] of Object.entries(data.blocked)) {
      if ((k === 'thirst' || k === 'hunger' || k === 'infection') && rec && Number.isFinite(rec.lastRealThreatSec)) {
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
  if (picked.name === 'cureInfection' || picked.need === 'infection') return 'infection';
  return null;
}

export function isDaytimeWeaponTripGoal(goal, world = null, config = null) {
  if (!goal) return false;
  const isWpnGoal = Boolean(
    WEAPON_TRIP_PROJECTS.has(goal.projectId) ||
    WEAPON_TRIP_NAMES.has(goal.name) ||
    WEAPON_TRIP_PLANS.has(goal.plan)
  );
  if (!isWpnGoal) return false;
  const t = world?.getTime?.();
  if (!t) return true;
  const dawn = Number(config?.time?.dawn ?? 6);
  const shelterHour = Number(config?.brain?.ladder?.shelterHour ?? 19);
  const hourFloat = Number.isFinite(t.hourFloat) ? t.hourFloat : (Number(t.hour ?? 8) + Number(t.minute ?? 0) / 60);
  return !t.isNight && hourFloat >= dawn && hourFloat < shelterHour;
}

export function isNeedCommitBlocked(state, need, nowSec = null, config = null) {
  const ncCfg = resolveNeedCommitConfig(config);
  if (!ncCfg.enabled || !state?.needCommit?.blocked || !need) return false;
  const rec = state.needCommit.blocked[need];
  if (!rec) return false;
  const now = Number.isFinite(nowSec) ? Number(nowSec) : Number(state.gameTimeSec ?? 0);
  return (now - rec.lastRealThreatSec) < ncCfg.recommitQuietGameSec;
}

// === IS_REAL_THREAT (shared by critical need commit AND daytime weapon trips) ===
// Real threat = non-starvation damage/bite, zombie <= breakAttackRangeM (2.0m), or zombie chasing THIS bot.
export function isRealThreat(body, ctx = {}, config = null) {
  if (!body || body.dead) return { hit: false, reason: null };
  const ncCfg = resolveNeedCommitConfig(config);
  const dCfg = resolveDangerConfig(config);
  const stepGameSec = Math.max(0, Number(ctx.stepGameSec) || 0);
  const starveRate = Number(config?.needs?.starveHpPerGameHour ?? 5);
  const starveCount = (body.hunger <= 0 ? 1 : 0) + (body.thirst <= 0 ? 1 : 0);
  const feverRate = body.infected ? Number(config?.infection?.hpDrainPerGameHour ?? 2.5) : 0;
  const expectedPassiveDrop = (starveRate * starveCount + feverRate) * (stepGameSec / 3600);
  const hpDrop = Number.isFinite(ctx.prevHp) ? (ctx.prevHp - body.hp) : 0;
  if (ctx.justBitten || hpDrop > expectedPassiveDrop + 1.0) {
    return { hit: true, reason: 'damage' };
  }
  const desperateNeed = (Number(body.thirst ?? 100) <= 10 || Number(body.hunger ?? 100) <= 10) && Number(body.hp ?? 100) <= 85;
  const atkRange = desperateNeed ? Math.max(ncCfg.breakAttackRangeM, 2.5) : ncCfg.breakAttackRangeM;
  if (Array.isArray(ctx.zombies)) {
    for (const z of ctx.zombies) {
      if (!z || z.dead || z.hp <= 0) continue;
      if (Math.hypot(z.x - body.x, z.z - body.z) <= atkRange) return { hit: true, reason: 'attack_range' };
    }
    if (desperateNeed) return { hit: false, reason: null };
    for (const z of ctx.zombies) {
      if (!z || z.dead || z.hp <= 0) continue;
      const dist = Math.hypot(z.x - body.x, z.z - body.z);
      if (z.targetId === body.id && CHASE_STATES.has(String(z.state || '')) && dist <= dCfg.chaseEnterM) return { hit: true, reason: 'chase' };
    }
    return { hit: false, reason: null };
  }
  const nowSec = Number.isFinite(ctx.nowSec) ? Number(ctx.nowSec) : 0;
  const fresh = getFreshZombies(body, dCfg.chaseEnterM, nowSec, 30);
  if (fresh.some((z) => z.dist <= atkRange)) return { hit: true, reason: 'attack_range' };
  if (!desperateNeed && fresh.some((z) => z.targetId === body.id && CHASE_STATES.has(String(z.state || '')))) return { hit: true, reason: 'chase' };
  return { hit: false, reason: null };
}

export const detectRealThreat = isRealThreat;

export function startNeedCommit(state, body, picked, world, botLog, config = null) {
  const ncCfg = resolveNeedCommitConfig(config);
  if (!ncCfg.enabled || !state || !body) return false;
  const need = getCriticalNeedKind(picked);
  if (!need) return false;
  const critAt = Number(config?.needs?.criticalAt ?? 10);
  if (need === 'infection') { if (!body.infected) return false; }
  else { const val = need === 'thirst' ? body.thirst : body.hunger; if (val > critAt) return false; }
  state.needCommit ||= createNeedCommitState();
  if (isNeedCommitBlocked(state, need, state.gameTimeSec, config)) return false;
  const nowSec = Number(state.gameTimeSec ?? 0);
  const initDist = (picked.ip && world)
    ? (() => { const c = world.tileToWorldCenter(picked.ip.tx, picked.ip.tz); return Math.hypot(body.x - c.x, body.z - c.z); })()
    : null;
  if (state.needCommit.active && state.needCommit.active.need === need) {
    state.needCommit.active.targetId = picked.targetId || null;
    state.needCommit.active.plan = picked.plan || null;
    state.needCommit.active.bestTargetDist = initDist;
    state.needCommit.active.lastProgressSec = nowSec;
    return true;
  }
  state.needCommit.active = {
    need,
    startedAtSec: nowSec,
    lastProgressSec: nowSec,
    bestTargetDist: initDist,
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
  if (act.need === 'infection') { if (body.infected) return false; }
  else { const val = act.need === 'thirst' ? body.thirst : body.hunger; if (val <= ncCfg.satisfiedAbove) return false; }
  state.needCommit.active = null;
  logNeedCommit(botLog, world, body.id, 'done', `done:${act.need}`);
  return true;
}

// === UPDATE_NEED_COMMIT (runs pre-ladder each tick; covers critical needs AND daytime weapon trips) ===
export function updateNeedCommit(state, body, world, curTile, ctx = {}, config = null) {
  const ncCfg = resolveNeedCommitConfig(config);
  const nowSec = Number.isFinite(ctx.nowSec) ? Number(ctx.nowSec) : Number(state?.gameTimeSec ?? 0);
  const realThreat = isRealThreat(body, { ...ctx, nowSec }, config);
  const weaponTripActive = Boolean(
    state && state.step === 'moving' && isDaytimeWeaponTripGoal(state.goal, world, config) &&
    Array.isArray(body?.path) && body.path.length > 0 && (!state.goal?.ip || isReachable(world, curTile, state.goal.ip))
  );
  const weaponTripSuppress = Boolean(weaponTripActive && !realThreat.hit);

  if (!ncCfg.enabled || !state || !body) {
    return {
      active: false, suppressDanger: weaponTripSuppress, needSuppress: false, weaponTripSuppress,
      broke: false, breakReason: null, timedOut: false, unblocked: false, realThreat,
    };
  }
  state.needCommit ||= createNeedCommitState();
  const nc = state.needCommit;
  const botLog = ctx.botLog || null;

  let unblocked = false;
  for (const key of ['thirst', 'hunger', 'infection']) {
    const rec = nc.blocked[key];
    if (!rec) continue;
    if (key === 'infection') { if (!body.infected) { delete nc.blocked[key]; continue; } }
    else {
      const val = key === 'thirst' ? body.thirst : body.hunger;
      if (val > ncCfg.satisfiedAbove) { delete nc.blocked[key]; continue; }
      if (val <= 10 && Number(body.hp ?? 100) <= 85 && !realThreat.hit) { delete nc.blocked[key]; unblocked = true; continue; }
    }
    if (realThreat.hit) rec.lastRealThreatSec = nowSec;
    else if ((nowSec - rec.lastRealThreatSec) >= ncCfg.recommitQuietGameSec) {
      delete nc.blocked[key];
      unblocked = true;
    }
  }

  const act = nc.active;
  if (act) {
    if (state.step === 'moving' && state.goal?.ip && world) {
      const c = world.tileToWorldCenter(state.goal.ip.tx, state.goal.ip.tz);
      const dist = Math.hypot(body.x - c.x, body.z - c.z);
      if (!Number.isFinite(act.bestTargetDist) || dist < act.bestTargetDist - 0.5) {
        act.bestTargetDist = dist;
        act.lastProgressSec = nowSec;
      }
    }
    const lastProg = Number.isFinite(act.lastProgressSec) ? act.lastProgressSec : act.startedAtSec;
    const hardMaxSec = ncCfg.maxCommitGameSec * (act.need === 'infection' ? 12 : 5);
    const isDone = act.need === 'infection' ? !body.infected : ((act.need === 'thirst' ? body.thirst : body.hunger) > ncCfg.satisfiedAbove);
    if (isDone) {
      nc.active = null;
      logNeedCommit(botLog, world, body.id, 'done', `done:${act.need}`);
    } else if (realThreat.hit) {
      const needName = act.need === 'thirst' ? 'drinkWater' : (act.need === 'hunger' ? 'eatFood' : null);
      if (needName && (state.projects?.planSource === 'ai' || state.aiCommitment)) releaseNeedSpot(state, needName);
      nc.active = null;
      nc.blocked[act.need] = { brokenAtSec: nowSec, lastRealThreatSec: nowSec };
      logNeedCommit(botLog, world, body.id, `break:${realThreat.reason}`, realThreat.reason);
      return {
        active: false, suppressDanger: false, needSuppress: false, weaponTripSuppress: false,
        broke: true, breakReason: realThreat.reason, timedOut: false, unblocked: false, realThreat,
      };
    } else if ((nowSec - lastProg) >= ncCfg.maxCommitGameSec || (nowSec - act.startedAtSec) >= hardMaxSec) {
      const timedOutTarget = act.targetId || state.goal?.targetId || null;
      const timedOutNeed = act.need === 'thirst' ? 'drinkWater' : (act.need === 'hunger' ? 'eatFood' : null);
      nc.active = null;
      logNeedCommit(botLog, world, body.id, 'timeout', 'timeout');
      if (state.projects?.planSource === 'ai' || state.aiCommitment) {
        if (timedOutNeed) releaseNeedSpot(state, timedOutNeed);
        if (timedOutTarget) avoid(state, timedOutTarget, 'timeout', nowSec, { config, botLog, botId: body.id, world });
        state.goal = null;
        state.step = 'idle';
        state.nextVerb = null;
        state.rethinkTimer = 0;
        if (body) { body.running = false; body.clearPath?.(); body.currentAction = null; }
        return {
          active: false, suppressDanger: Boolean(weaponTripSuppress), needSuppress: false, weaponTripSuppress,
          broke: false, breakReason: null, timedOut: true, unblocked, realThreat,
        };
      }
    } else if (!state.goal || state.step === 'idle' || (state.goal.tier !== 2 && state.step !== 'post_action') ||
        (state.step === 'moving' && (!body.path.length || (state.goal.ip && !isReachable(world, curTile, state.goal.ip))))) {
      const wasInf = act.need === 'infection';
      nc.active = null;
      if (!wasInf) logNeedCommit(botLog, world, body.id, 'impossible', 'impossible');
    }
  }

  const needSuppress = Boolean(nc.active && !realThreat.hit);
  return {
    active: Boolean(nc.active),
    suppressDanger: Boolean(needSuppress || weaponTripSuppress),
    needSuppress,
    weaponTripSuppress,
    broke: false,
    breakReason: null,
    timedOut: false,
    unblocked,
    realThreat,
  };
}

// === SHELTER-FIRST INDOOR SUPPLY & CONSUMPTION (KEEP part J) ===
export function findSameBuildingSupply(body, world, curTile, buildingId, itemId, isBlacklisted = null, state = null) {
  if (!body?.memory || !world || !buildingId || !itemId) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  let best = null;
  const consider = (obj) => {
    if (!obj || obj.props?.buildingId !== buildingId) return;
    if (isAvoided(state, obj.id, nowSec) || (typeof isBlacklisted === 'function' && isBlacklisted(obj.id))) return;
    if (!obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) return;
    if (obj.props?.state === 'broken' || obj.props?.broken === true) return;
    if (!Array.isArray(obj.props?.contents) || !obj.props.contents.some((c) => c && c.item === itemId && c.qty > 0)) return;
    const ip = getTargetIp(world, obj.id, ['search']);
    if (!ip || !isReachable(world, curTile, ip)) return;
    const dist = Math.hypot((Number(obj.pose?.x) || 0) - body.x, (Number(obj.pose?.z) || 0) - body.z);
    const adjacent = (Math.abs(curTile.tx - obj.tx) + Math.abs(curTile.tz - obj.tz) <= 1) ||
      (Math.abs(curTile.tx - ip.tx) + Math.abs(curTile.tz - ip.tz) <= 1);
    if (!best || (adjacent && !best.adjacent) || (adjacent === best.adjacent && dist < best.dist)) {
      best = { id: obj.id, ip, dist, adjacent, obj };
    }
  };
  for (const e of body.memory.recall(null, body)) consider(world.getObject(e.id));
  const bObj = world.getObject?.(buildingId);
  if (bObj?.tags?.includes(TAGS.HOME_BASE) && body.memory.knows(buildingId)) {
    for (const o of (world.objectsWith?.(TAGS.LOOTABLE) || [])) {
      if (o?.props?.buildingId === buildingId && (o.tags?.includes('team_stash') || o.props?.furnitureType === 'team_stash')) consider(o);
    }
  }
  if (best && !body.memory.knows(best.id)) {
    const o = best.obj;
    const left = (o.props?.contents || []).map((c) => ({ item: c.item, qty: c.qty }));
    body.memory.seed({ id: o.id, kind: o.kind || 'team_stash', x: Number(o.pose?.x) || 0, z: Number(o.pose?.z) || 0, buildingId, searched: true, contents: left, state: 'has_loot', lootable: true, seenAt: nowSec });
  }
  return best ? { id: best.id, ip: best.ip, dist: best.dist, adjacent: best.adjacent } : null;
}

function consumeAdjacentSupply(state, body, world, sup, itemId, verb, botLog, config) {
  if (!sup || !sup.adjacent) return false;
  if (!makeRoomFor(body, world, itemId, config, {}, botLog)) { // L3.20.18: full bag and nothing droppable -> eat/drink straight from the container
    if (!consumeFromContainer(body, world, sup.id, itemId, botLog, config)) return false;
    state.lastEatDrinkHarvestSec = state.gameTimeSec; return true;
  }
  const pRes = pickUp(body, world, itemId, sup.id);
  if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', sup.id, pRes);
  if (!pRes.ok) return false; notifyHighlightPickup(body.id, pRes.itemId, pRes.fromId, world);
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
  const critAt = Math.max(Number(cfg?.hideBreakNeedAt ?? 10), Number(cfg?.criticalAt ?? 10));
  const inHideOrShelter = state.step === 'hiding' || state.step === 'sheltering';
  if (!inHideOrShelter && !(indoorsBldgId && (body.thirst <= critAt || body.hunger <= critAt))) return false;
  const thresh = state.step === 'sheltering' ? Number(cfg?.lowAt ?? 30) : critAt;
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


