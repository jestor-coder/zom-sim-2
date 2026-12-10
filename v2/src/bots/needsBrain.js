// === NEEDS_BRAIN ===
// Pure needs/utility brain for survivors. Picks ONE goal at a time strictly from
// body needs and perceived/remembered objects (memory.js) — never reads full map lists.
// Turns goals into botActions/rest steps with memory updates and retry blacklisting.
// Zero Three.js, zero DOM, zero window.

import { moveTo, chopTree, fillWater, searchContainer, pickUp, eat, drink } from './botActions.js';
import { executeBotAction } from './testScript.js';
import { rest } from './rest.js';
import {
  findWaterTarget,
  findFoodContainerTarget,
  findTreeTarget,
  findRestTarget,
  pickExploreTile,
} from './needsTargets.js';

const SECONDS_PER_GAME_DAY = 24 * 60 * 60;

function resolveBrainConfig(config) {
  const b = config?.brain || {};
  const n = config?.needs || {};
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  return {
    rethinkEveryGameSec: Math.max(10, Number(b.rethinkEveryGameSec ?? 120)),
    criticalBonus: Number(b.criticalBonus ?? 30),
    commitBonus: Number(b.commitBonus ?? 15),
    woodWish: Number(b.woodWish ?? 25),
    woodTarget: Math.max(1, Number(b.woodTarget ?? 6)),
    exploreBase: Number(b.exploreBase ?? 15),
    exploreRadiusM: Math.max(6, Number(b.exploreRadiusM ?? 60)),
    maxRetries: Math.max(1, Math.floor(Number(b.maxRetries ?? 2))),
    blacklistGameSec: Math.max(60, Number(b.blacklistGameMin ?? 60) * 60),
    restUntil: Math.max(30, Math.min(100, Number(b.restUntil ?? 90))),
    lowAt: Number(n.lowAt ?? 30),
    criticalAt: Number(n.criticalAt ?? 10),
    gameSecPerRealSec: SECONDS_PER_GAME_DAY / dayReal,
  };
}

// === CREATE_NEEDS_BRAIN ===
export function createNeedsBrain(botIndex = 0) {
  const state = {
    botIndex: Math.max(0, Math.floor(Number(botIndex) || 0)),
    goal: null,         // { name, score, need, needVal, targetId, ip, plan, preferBuildings }
    step: 'idle',       // 'idle' | 'moving' | 'resting' | 'post_action'
    nextVerb: null,     // queued follow-up verb ('drink' | 'eat')
    rethinkTimer: 0,
    gameTimeSec: 0,
    overrideTask: null,
    overrideMoving: false,
    visited: [],
    blacklist: {},      // { [id]: expireGameSec }
    failStreaks: {},    // { [id]: consecutiveFails }
    lastTileKey: '',
    sameTileGameSec: 0,
  };
  let visitedSet = new Set();

  function markVisited(tx, tz) {
    const key = `${tx},${tz}`;
    if (visitedSet.has(key)) return;
    visitedSet.add(key);
    state.visited.push(key);
    if (state.visited.length > 800) visitedSet.delete(state.visited.shift());
  }

  function pruneBlacklist() {
    for (const [id, exp] of Object.entries(state.blacklist)) {
      if (state.gameTimeSec >= exp) delete state.blacklist[id];
    }
  }

  const isBlacklisted = (id) => Boolean(id && state.blacklist[id] && state.gameTimeSec < state.blacklist[id]);

  function blacklistId(id, cfg) {
    if (!id) return;
    state.blacklist[id] = state.gameTimeSec + cfg.blacklistGameSec;
    delete state.failStreaks[id];
  }

  function recordFailure(body, world, targetId, reason, cfg, config, terminal = false) {
    if (targetId && body.memory) {
      if (reason === 'already_chopped' || reason === 'not_choppable_tree') {
        body.memory.update(targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
      } else if (reason === 'container_locked' || reason === 'door_barricaded') {
        body.memory.update(targetId, { state: 'locked' }, state.gameTimeSec);
      } else if (reason === 'item_not_found' || reason === 'empty') {
        body.memory.update(targetId, { state: 'empty' }, state.gameTimeSec);
      }
      body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    }
    if (targetId) {
      const count = (state.failStreaks[targetId] || 0) + 1;
      state.failStreaks[targetId] = count;
      if (terminal || count >= cfg.maxRetries) blacklistId(targetId, cfg);
    }
  }

  function clearGoal(body) {
    state.goal = null;
    state.step = 'idle';
    state.nextVerb = null;
    state.rethinkTimer = 0;
    if (body) { body.clearPath(); body.currentAction = null; }
  }

  function scoreAndPickGoal(body, world, rng, cfg) {
    const curTile = body.getTile(world);
    const candidates = [];

    if (body.thirst < cfg.lowAt) {
      const score = (100 - body.thirst) + (body.thirst <= cfg.criticalAt ? cfg.criticalBonus : 0);
      const val = Math.round(body.thirst);
      if (body.hasItem('water_bottle', 1)) {
        candidates.push({ name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'drink' });
      } else {
        const ws = body.hasItem('empty_bottle', 1) ? findWaterTarget(body, world, curTile, isBlacklisted) : null;
        candidates.push(ws
          ? { name: 'drinkWater', score, need: 'thirst', needVal: val, targetId: ws.id, ip: ws.ip, plan: 'fill_drink' }
          : { name: 'explore', score, need: 'thirst', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true });
      }
    }

    if (body.hunger < cfg.lowAt) {
      const score = (100 - body.hunger) + (body.hunger <= cfg.criticalAt ? cfg.criticalBonus : 0);
      const val = Math.round(body.hunger);
      if (body.hasItem('food', 1)) {
        candidates.push({ name: 'eatFood', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'eat' });
      } else {
        const cont = findFoodContainerTarget(body, world, curTile, isBlacklisted);
        candidates.push(cont
          ? { name: 'eatFood', score, need: 'hunger', needVal: val, targetId: cont.id, ip: cont.ip, plan: 'search_eat' }
          : { name: 'explore', score, need: 'hunger', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: true });
      }
    }

    const activeRest = state.goal?.name === 'rest' && state.step === 'resting' && body.energy < cfg.restUntil;
    if (body.energy < cfg.lowAt || activeRest) {
      let score = (100 - body.energy) + (body.energy <= cfg.criticalAt ? cfg.criticalBonus : 0);
      if (activeRest) score = Math.max(score, Math.max(cfg.woodWish, cfg.exploreBase) + 5);
      const val = Math.round(body.energy);
      const shelter = findRestTarget(body, world, curTile, isBlacklisted);
      candidates.push(shelter
        ? { name: 'rest', score, need: 'energy', needVal: val, targetId: shelter.id, ip: shelter.ip, plan: shelter.insideNow ? 'rest_here' : 'enter_rest' }
        : { name: 'explore', score, need: 'energy', needVal: val, targetId: null, ip: null, plan: 'explore', preferBuildings: false });
    }

    const woodQty = body.countItem('wood');
    if (woodQty < cfg.woodTarget) {
      const tree = findTreeTarget(body, world, curTile, isBlacklisted);
      if (tree) candidates.push({ name: 'gatherWood', score: cfg.woodWish, need: 'wood', needVal: woodQty, targetId: tree.id, ip: tree.ip, plan: 'chop' });
    }

    candidates.push({ name: 'explore', score: cfg.exploreBase, need: 'explore', needVal: state.visited.length, targetId: null, ip: null, plan: 'explore', preferBuildings: false });

    // === COMMIT: keep the running goal unless something clearly beats it (stops goal flip-flop) ===
    if (state.goal && state.step !== 'idle') {
      for (const c of candidates) if (c.name === state.goal.name) c.score += cfg.commitBonus;
    }
    let bestScore = -Infinity;
    for (const c of candidates) if (c.score > bestScore) bestScore = c.score;
    const tied = candidates.filter((c) => Math.abs(c.score - bestScore) < 1e-6);
    return tied.length > 1 && rng ? rng.pick(tied) : tied[0];
  }

  function finishArrival(body, world, botLog, config, cfg) {
    const g = state.goal;
    if (!g) return;

    if (g.plan === 'explore') {
      if (body.memory) body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
      clearGoal(body);
      return;
    }
    if (g.plan === 'enter_rest') {
      state.step = 'resting';
      body.clearPath();
      body.currentAction = { type: 'idle', resting: true, targetId: g.targetId };
      return;
    }
    if (g.plan === 'fill_drink') {
      const res = fillWater(body, world, g.targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'fillWater', g.targetId, res);
      if (!res.ok) { recordFailure(body, world, g.targetId, res.reason, cfg, config); clearGoal(body); return; }
      delete state.failStreaks[g.targetId];
      state.step = 'post_action';
      state.nextVerb = 'drink';
      return;
    }
    if (g.plan === 'chop') {
      const res = chopTree(body, world, g.targetId, config);
      if (botLog) botLog.record(world.getTime(), body.id, 'chopTree', g.targetId, res);
      if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, res.reason === 'already_chopped');
      else {
        delete state.failStreaks[g.targetId];
        if (body.memory) body.memory.update(g.targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
      }
      clearGoal(body);
      return;
    }
    if (g.plan === 'search_eat') {
      const sRes = searchContainer(body, world, g.targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
      if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked'); clearGoal(body); return; }
      const hasFood = Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'food' && it.qty > 0);
      if (!hasFood) {
        if (body.memory && (!sRes.items || sRes.items.length === 0)) body.memory.update(g.targetId, { state: 'empty' }, state.gameTimeSec);
        blacklistId(g.targetId, cfg);
        clearGoal(body);
        return;
      }
      const pRes = pickUp(body, world, 'food', g.targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
      if (!pRes.ok) { recordFailure(body, world, g.targetId, pRes.reason, cfg, config); clearGoal(body); return; }
      delete state.failStreaks[g.targetId];
      // === STOCK UP: take the rest of the food and water from this container ===
      for (const extra of ['food', 'water_bottle', 'empty_bottle']) {
        for (let n = 0; n < 10; n += 1) {
          const r = pickUp(body, world, extra, g.targetId);
          if (!r.ok) break;
          if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, r);
        }
      }
      const afterObj = world.getObject(g.targetId);
      if (body.memory && (!afterObj || !afterObj.props?.contents?.length)) body.memory.update(g.targetId, { state: 'empty' }, state.gameTimeSec);
      state.step = 'post_action';
      state.nextVerb = 'eat';
    }
  }

  function startGoal(body, world, rng, botLog, config, cfg, picked) {
    if (!picked) return;
    if (state.goal && state.goal.name === picked.name && state.goal.targetId === picked.targetId && state.step !== 'idle') {
      state.goal.score = picked.score;
      state.goal.needVal = picked.needVal;
      return;
    }
    clearGoal(body);
    state.goal = { ...picked };
    state.rethinkTimer = cfg.rethinkEveryGameSec;
    if (botLog) botLog.record(world.getTime(), body.id, 'goal', `${picked.name} (${picked.need} ${picked.needVal})`, { ok: true, reason: picked.name });

    if (picked.plan === 'drink' || picked.plan === 'eat') {
      const res = picked.plan === 'drink' ? drink(body, world, config) : eat(body, world, config);
      if (botLog) botLog.record(world.getTime(), body.id, picked.plan, 'self', res);
      clearGoal(body);
      return;
    }
    if (picked.plan === 'rest_here') {
      state.step = 'resting';
      body.currentAction = { type: 'idle', resting: true, targetId: picked.targetId };
      return;
    }
    const destIp = picked.plan === 'explore'
      ? pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, Boolean(picked.preferBuildings))
      : picked.ip;
    state.goal.ip = destIp;
    if (!destIp) {
      if (picked.targetId) recordFailure(body, world, picked.targetId, 'unreachable', cfg, config, true);
      clearGoal(body);
      return;
    }
    const cur = body.getTile(world);
    if (cur.tx === destIp.tx && cur.tz === destIp.tz) { finishArrival(body, world, botLog, config, cfg); return; }
    const mv = moveTo(body, world, destIp, { targetId: picked.targetId });
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${destIp.tx},${destIp.tz}`, mv);
    if (!mv.ok) { recordFailure(body, world, picked.targetId, mv.reason, cfg, config, true); clearGoal(body); return; }
    state.step = 'moving';
  }

  function queueOverride(task) {
    state.overrideTask = task ? JSON.parse(JSON.stringify(task)) : null;
    state.overrideMoving = false;
    state.goal = null;
    state.step = 'idle';
    state.nextVerb = null;
  }

  function tickOverride(body, world, dt, botLog, config) {
    const task = state.overrideTask;
    if (!task) return false;
    const runTask = () => {
      const res = executeBotAction(body, world, task, config);
      const lbl = task.targetId || (task.ip ? `${task.ip.tx},${task.ip.tz}` : 'self');
      if (botLog) botLog.record(world.getTime(), body.id, task.action, lbl, res);
      body.currentAction = null;
      state.overrideTask = null;
      state.overrideMoving = false;
    };
    if (state.overrideMoving) {
      const st = body.stepMovement(world, dt, { botLog });
      if (st.arrived) runTask();
      else if (st.blocked) {
        if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', task.targetId || '-', { ok: false, reason: 'path_blocked' });
        body.currentAction = null; state.overrideTask = null; state.overrideMoving = false;
      }
      return true;
    }
    const cur = body.getTile(world);
    if (!task.ip || (cur.tx === task.ip.tx && cur.tz === task.ip.tz)) { body.clearPath(); runTask(); return true; }
    const mv = moveTo(body, world, task.ip, { targetId: task.targetId });
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${task.ip.tx},${task.ip.tz}`, mv);
    if (!mv.ok) { state.overrideTask = null; return true; }
    body.currentAction = { type: task.action, targetId: task.targetId || null, targetIp: task.ip };
    state.overrideMoving = true;
    return true;
  }

  function tick(body, world, dt, { rng = null, botLog = null, config = null, gameTimeSec = null, gameSec = null } = {}) {
    const cfg = resolveBrainConfig(config);
    const stepGameSec = Number.isFinite(gameSec) ? Math.max(0, gameSec) : Math.max(0, (Number(dt) || 0) * cfg.gameSecPerRealSec);
    state.gameTimeSec = Number.isFinite(gameTimeSec) ? Number(gameTimeSec) : (state.gameTimeSec + stepGameSec);
    pruneBlacklist();

    const cur = body.getTile(world);
    markVisited(cur.tx, cur.tz);
    const tileKey = `${cur.tx},${cur.tz}`;
    if (tileKey !== state.lastTileKey) { state.lastTileKey = tileKey; state.sameTileGameSec = 0; }
    else if (state.step !== 'resting') state.sameTileGameSec += stepGameSec;

    if (tickOverride(body, world, dt, botLog, config)) return;

    if (state.goal?.targetId && body.memory && !body.memory.knows(state.goal.targetId)) clearGoal(body);
    if (state.step !== 'resting' && state.sameTileGameSec >= 1800) {
      if (state.goal?.targetId) blacklistId(state.goal.targetId, cfg);
      clearGoal(body);
      state.sameTileGameSec = 0;
    }

    if (state.step === 'post_action' && state.nextVerb) {
      const v = state.nextVerb;
      const res = v === 'drink' ? drink(body, world, config) : eat(body, world, config);
      if (botLog) botLog.record(world.getTime(), body.id, v, 'self', res);
      clearGoal(body);
      return;
    }

    state.rethinkTimer -= stepGameSec;
    if (!state.goal || state.step === 'idle' || state.rethinkTimer <= 0) {
      state.rethinkTimer = cfg.rethinkEveryGameSec;
      const picked = scoreAndPickGoal(body, world, rng, cfg);
      if (!state.goal || state.step === 'idle' || picked.name !== state.goal.name ||
          (picked.targetId && picked.targetId !== state.goal.targetId && picked.score > state.goal.score + 10)) {
        if (state.step === 'resting' && state.goal?.name === 'rest' && picked.name !== 'rest' && botLog) {
          botLog.record(world.getTime(), body.id, 'rest', state.goal.targetId || 'shelter', { ok: true, reason: 'interrupted' });
        }
        startGoal(body, world, rng, botLog, config, cfg, picked);
        return;
      }
      state.goal.score = picked.score;
      state.goal.needVal = picked.needVal;
    }

    if (state.step === 'resting') {
      body.currentAction = { type: 'idle', resting: true, targetId: state.goal?.targetId || null };
      const res = rest(body, stepGameSec, config);
      if (res.done || !res.ok) {
        if (botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal?.targetId || 'shelter', res);
        clearGoal(body);
      }
      return;
    }

    if (state.step === 'moving') {
      const st = body.stepMovement(world, dt, { botLog });
      if (st.arrived) finishArrival(body, world, botLog, config, cfg);
      else if (st.blocked) {
        if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', state.goal?.targetId || '-', { ok: false, reason: 'path_blocked' });
        recordFailure(body, world, state.goal?.targetId, 'path_blocked', cfg, config, false);
        clearGoal(body);
      }
    }
  }

  function getGoal() {
    if (!state.goal) return null;
    return {
      name: state.goal.name, score: Math.round(state.goal.score),
      targetId: state.goal.targetId || null, need: state.goal.need, needVal: state.goal.needVal,
    };
  }

  function serialize() { return JSON.parse(JSON.stringify(state)); }

  function restore(data) {
    if (!data || typeof data !== 'object') return;
    state.botIndex = Number(data.botIndex ?? 0);
    state.goal = data.goal ? JSON.parse(JSON.stringify(data.goal)) : null;
    state.step = String(data.step || 'idle');
    state.nextVerb = data.nextVerb || null;
    state.rethinkTimer = Number(data.rethinkTimer ?? 0);
    state.gameTimeSec = Number(data.gameTimeSec ?? 0);
    state.overrideTask = data.overrideTask ? JSON.parse(JSON.stringify(data.overrideTask)) : null;
    state.overrideMoving = Boolean(data.overrideMoving);
    state.visited = Array.isArray(data.visited) ? data.visited.map(String) : [];
    visitedSet = new Set(state.visited);
    state.blacklist = data.blacklist && typeof data.blacklist === 'object' ? { ...data.blacklist } : {};
    state.failStreaks = data.failStreaks && typeof data.failStreaks === 'object' ? { ...data.failStreaks } : {};
    state.lastTileKey = String(data.lastTileKey || '');
    state.sameTileGameSec = Number(data.sameTileGameSec ?? 0);
  }

  return { type: 'needs', tick, queueOverride, getGoal, serialize, restore };
}
