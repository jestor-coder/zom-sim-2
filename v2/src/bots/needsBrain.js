// === NEEDS_BRAIN ===
// Pure needs/utility brain for survivors. Picks ONE goal at a time strictly from
// body needs and perceived/remembered objects (memory.js) — never reads full map lists.
// Supports fight, flee, hide, gearUp, rest, eatFood, drinkWater, gatherWood, explore.
// Zero Three.js, zero DOM, zero window.

import { moveTo, eat, drink } from './botActions.js';
import { executeBotAction } from './testScript.js';
import { rest } from './rest.js';
import { equipBest, hasUsableWeapon, hasGunWithAmmo, getBestWeaponId, getWeaponsTable } from './equip.js';
import { getTargetIp, isReachable, findNearestThreatZombie, pickExploreTile, scoreAndPickGoal } from './needsTargets.js';
import { executeArrivalStep, executeFightStep, executeBuildingStep, executeHidingStep, executeMovingStep } from './needsSteps.js';
import { resolveAiGoalCandidate } from './aiGoalResolve.js';
import { resolveValuesConfig } from './itemValue.js';
import { executeLookAroundScan, markBuildingSwept } from './lookAround.js';

const SECONDS_PER_GAME_DAY = 24 * 60 * 60;

function resolveBrainConfig(config) {
  const b = config?.brain || {};
  const n = config?.needs || {};
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  return {
    rethinkEveryGameSec: Math.max(10, Number(b.rethinkEveryGameSec ?? 120)),
    criticalBonus: Number(b.criticalBonus ?? 30), commitBonus: Number(b.commitBonus ?? 15),
    woodWish: Number(b.woodWish ?? 25), woodTarget: Math.max(1, Number(b.woodTarget ?? 6)),
    exploreBase: Number(b.exploreBase ?? 15), exploreRadiusM: Math.max(6, Number(b.exploreRadiusM ?? 60)),
    maxRetries: Math.max(1, Math.floor(Number(b.maxRetries ?? 2))), blacklistGameSec: Math.max(60, Number(b.blacklistGameMin ?? 60) * 60),
    restUntil: Math.max(30, Math.min(100, Number(b.restUntil ?? 90))), fleeDistM: Math.max(4, Number(b.fleeDistM ?? 20)),
    barricadeWood: Math.max(1, Math.floor(Number(b.barricadeWood ?? 2))), fightDistM: Math.max(2, Number(b.fightDistM ?? 12)),
    fleeHp: Math.max(1, Number(b.fleeHp ?? 35)), maxZombiesToFight: Math.max(1, Math.floor(Number(b.maxZombiesToFight ?? 2))),
    fightBonusArmed: Number(b.fightBonusArmed ?? 20), gearUpWish: Number(b.gearUpWish ?? 30),
    gearUpExploreWish: Number(b.gearUpExploreWish ?? 29), exploreMinTiles: Math.max(1, Math.floor(Number(b.exploreMinTiles ?? 4))),
    buildFenceWish: Number(b.buildFenceWish ?? 28), fleeHideHoldSec: Math.max(0, Number(b.fleeHideHoldSec ?? 20)),
    gearUpPriorityBonus: Number(b.gearUpPriorityBonus ?? 10), escapeDoorThreatM: Math.max(1.5, Number(b.escapeDoorThreatM ?? 4.5)),
    escapeMinAwayM: Math.max(1.0, Number(b.escapeMinAwayM ?? 2.0)),
    hideBreakNeedAt: Number(b.hideBreakNeedAt ?? n.criticalAt ?? 10), hideBreakSafeM: Math.max(1, Number(b.hideBreakSafeM ?? 12)),
    hideBreakRecentSec: Math.max(10, Number(b.hideBreakRecentSec ?? 120)),
    fightWhenBittenSec: Math.max(10, Number(b.fightWhenBittenSec ?? 720)), meleeFightMaxZombies: Math.max(1, Math.floor(Number(b.meleeFightMaxZombies ?? 1))),
    gunFightMaxZombies: Math.max(1, Math.floor(Number(b.gunFightMaxZombies ?? 3))), fightMinWeaponValue: Math.max(0, Number(b.fightMinWeaponValue ?? 2)),
    fleeCalmSec: Math.max(0, Number(b.fleeCalmSec ?? 600)), restProactiveAt: Math.max(0, Number(b.restProactiveAt ?? 45)),
    restProactiveAtNight: Math.max(0, Number(b.restProactiveAtNight ?? 60)),
    fenceWood: Math.max(1, Math.floor(Number(config?.fence?.woodPerSegment ?? 4))),
    lowAt: Number(n.lowAt ?? 30), criticalAt: Number(n.criticalAt ?? 10), gameSecPerRealSec: SECONDS_PER_GAME_DAY / dayReal,
  };
}

export function createNeedsBrain(botIndex = 0) {
  const state = {
    botIndex: Math.max(0, Math.floor(Number(botIndex) || 0)),
    goal: null, step: 'idle', nextVerb: null, rethinkTimer: 0, buildTimerSec: 0, gameTimeSec: 0,
    overrideTask: null, overrideMoving: false, visited: [], blacklist: {}, failStreaks: {},
    lastTileKey: '', sameTileGameSec: 0, fleeHideSinceSec: null, aiGoal: null, gearSearched: {},
    sweptBuildings: {}, sweep: null, upgradeDone: {}, upgradeFails: {}, upgradeWalkSec: {},
    lastHp: null, lastBittenGameSec: null, lastFleeGameSec: null, lastThreatSeenSec: null,
  };
  let aiEventHandler = null;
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
      if (reason === 'already_chopped' || reason === 'not_choppable_tree') body.memory.update(targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
      else if (reason === 'container_locked' || reason === 'door_barricaded') body.memory.update(targetId, { state: 'locked' }, state.gameTimeSec);
      else if (reason === 'item_not_found' || reason === 'empty') body.memory.update(targetId, { state: 'empty' }, state.gameTimeSec);
      body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    }
    if (targetId) {
      const count = (state.failStreaks[targetId] || 0) + 1;
      state.failStreaks[targetId] = count;
      if (terminal || count >= cfg.maxRetries) blacklistId(targetId, cfg);
    }
  }
  function clearGoal(body) {
    state.goal = null; state.step = 'idle'; state.nextVerb = null; state.rethinkTimer = 0; state.fleeHideSinceSec = null;
    if (body) { body.running = false; body.clearPath(); body.currentAction = null; }
  }

  const isGearSearched = (id) => Boolean(id && state.gearSearched[id]);
  const markGearSearched = (id) => { if (id) state.gearSearched[id] = true; };
  const markUpgradeDone = (id) => { if (!id) return; state.upgradeDone[id] = true; delete state.upgradeWalkSec[id]; };
  function recordUpgradeFail(id, vc, body = null, world = null) {
    if (!id) return;
    const n = (state.upgradeFails[id] || 0) + 1;
    state.upgradeFails[id] = n;
    if (n >= (vc?.upgradeMaxFails ?? 2)) {
      markUpgradeDone(id);
      if (world && world.getObject(id)?.kind === 'building') markBuildingSwept(body, state, id, state.gameTimeSec);
    }
  }
  const helpers = { clearGoal, recordFailure, blacklistId, markGearSearched, markUpgradeDone, recordUpgradeFail, getTargetIp, isReachable, isBlacklisted };

  function startGoal(body, world, rng, botLog, config, cfg, picked) {
    if (!picked) return;
    if (state.goal && state.goal.name === picked.name && state.goal.targetId === picked.targetId && state.goal.plan === picked.plan && state.step !== 'idle') {
      state.goal.score = picked.score;
      state.goal.needVal = picked.needVal;
      return;
    }
    const prevName = state.goal?.name;
    const prevSince = state.fleeHideSinceSec;
    clearGoal(body);
    state.goal = { ...picked };
    if (picked.name === 'flee') state.lastFleeGameSec = state.gameTimeSec;
    state.fleeHideSinceSec = (picked.name === 'flee' || picked.name === 'hide')
      ? (prevName === picked.name && prevSince !== null ? prevSince : state.gameTimeSec)
      : null;
    state.rethinkTimer = cfg.rethinkEveryGameSec;
    if (botLog) botLog.record(world.getTime(), body.id, 'goal', `${picked.name} (${picked.need} ${picked.needVal})`, { ok: true, reason: picked.name });

    if (picked.plan === 'drink' || picked.plan === 'eat') {
      const res = picked.plan === 'drink' ? drink(body, world, config) : eat(body, world, config);
      if (botLog) botLog.record(world.getTime(), body.id, picked.plan, 'self', res);
      clearGoal(body);
      return;
    }
    if (picked.plan === 'fight') {
      equipBest(body, config, { botLog, world });
      state.step = 'fighting';
      body.currentAction = { type: 'fight', targetId: picked.targetId };
      return;
    }
    if (picked.plan === 'rest_here') {
      state.step = 'resting';
      body.currentAction = { type: 'idle', resting: true, targetId: picked.targetId };
      return;
    }
    if (picked.plan === 'hide_here') {
      state.step = 'hiding';
      body.currentAction = { type: 'idle', hiding: true, targetId: picked.targetId };
      return;
    }
    if (picked.plan === 'look_around_scan') {
      executeLookAroundScan(state, body, world, config, picked.buildingId || picked.targetId);
      clearGoal(body);
      return;
    }
    const destIp = picked.plan === 'explore'
      ? pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, Boolean(picked.preferBuildings))
      : picked.ip;
    state.goal.ip = destIp;
    if (!destIp) {
      if (picked.name === 'upgradeGear') recordUpgradeFail(picked.targetId, resolveValuesConfig(config), body, world);
      if (picked.targetId) recordFailure(body, world, picked.targetId, 'unreachable', cfg, config, true);
      clearGoal(body);
      return;
    }
    body.running = picked.name === 'flee';
    const cur = body.getTile(world);
    if (cur.tx === destIp.tx && cur.tz === destIp.tz) {
      const prevNm = state.goal?.name;
      executeArrivalStep(state, body, world, botLog, config, cfg, helpers);
      if (prevNm === 'flee' && state.goal?.name === 'hide') state.fleeHideSinceSec = state.gameTimeSec;
      return;
    }
    const mv = moveTo(body, world, destIp, { targetId: picked.targetId });
    const mvTarget = picked.targetId || `${destIp.tx},${destIp.tz}`;
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${destIp.tx},${destIp.tz}`, mv.ok ? mv : { ...mv, targetId: mvTarget, fromTile: cur, toTile: destIp, goal: picked.name });
    if (!mv.ok) { if (picked.name === 'upgradeGear') recordUpgradeFail(picked.targetId, resolveValuesConfig(config), body, world); recordFailure(body, world, picked.targetId, mv.reason, cfg, config, true); clearGoal(body); return; }
    state.step = 'moving';
  }

  // === AI_GOAL_HOOK ===
  function setAiGoal(spec) {
    if (!spec || typeof spec !== 'object' || !spec.goal) { state.aiGoal = null; return false; }
    state.aiGoal = {
      goal: String(spec.goal),
      targetId: spec.targetId ? String(spec.targetId) : null,
      queuedGameSec: Number.isFinite(spec.queuedGameSec) ? Number(spec.queuedGameSec) : state.gameTimeSec,
      expiresGameSec: Number.isFinite(spec.expiresGameSec) ? Number(spec.expiresGameSec) : (state.gameTimeSec + 600),
    };
    return true;
  }
  function setAiEventHandler(fn) { aiEventHandler = typeof fn === 'function' ? fn : null; }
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
      body.currentAction = null; state.overrideTask = null; state.overrideMoving = false;
    };
    if (state.overrideMoving) {
      const st = body.stepMovement(world, dt, { botLog });
      if (st.arrived) runTask();
      else if (st.blocked) {
        const curT = body.getTile(world);
        if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', task.targetId || '-', { ok: false, reason: 'path_blocked', targetId: task.targetId || '-', fromTile: curT, toTile: task.ip || null, goal: 'override' });
        body.currentAction = null; state.overrideTask = null; state.overrideMoving = false;
      }
      return true;
    }
    const cur = body.getTile(world);
    if (!task.ip || (cur.tx === task.ip.tx && cur.tz === task.ip.tz)) { body.clearPath(); runTask(); return true; }
    const mv = moveTo(body, world, task.ip, { targetId: task.targetId });
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${task.ip.tx},${task.ip.tz}`, mv.ok ? mv : { ...mv, targetId: task.targetId || `${task.ip.tx},${task.ip.tz}`, fromTile: cur, toTile: task.ip, goal: 'override' });
    if (!mv.ok) { state.overrideTask = null; return true; }
    body.currentAction = { type: task.action, targetId: task.targetId || null, targetIp: task.ip };
    state.overrideMoving = true;
    return true;
  }

  function tick(body, world, dt, ctx = {}) {
    if (!body || body.dead) return;
    const { rng = null, botLog = null, config = null, gameTimeSec = null, gameSec = null } = ctx;
    if (body.vault) { body.stepMovement(world, dt, { botLog }); return; }
    const cfg = resolveBrainConfig(config);
    const stepGameSec = Number.isFinite(gameSec) ? Math.max(0, gameSec) : Math.max(0, (Number(dt) || 0) * cfg.gameSecPerRealSec);
    state.gameTimeSec = Number.isFinite(gameTimeSec) ? Number(gameTimeSec) : (state.gameTimeSec + stepGameSec);
    pruneBlacklist();

    const cur = body.getTile(world);
    markVisited(cur.tx, cur.tz);
    const tileKey = `${cur.tx},${cur.tz}`;
    if (tileKey !== state.lastTileKey) { state.lastTileKey = tileKey; state.sameTileGameSec = 0; }
    else if (state.step !== 'resting' && state.step !== 'hiding' && state.step !== 'fighting' && state.step !== 'building') state.sameTileGameSec += stepGameSec;

    if (tickOverride(body, world, dt, botLog, config)) return;

    if (state.goal?.targetId && body.memory && !body.memory.knows(state.goal.targetId)) clearGoal(body);
    if (state.step !== 'resting' && state.step !== 'hiding' && state.step !== 'fighting' && state.step !== 'building' && state.sameTileGameSec >= 1800) {
      if (botLog) botLog.record(world.getTime(), body.id, 'stuck', `${cur.tx},${cur.tz}`, { ok: false, reason: 'stuck_30m' });
      if (state.goal?.name === 'upgradeGear') recordUpgradeFail(state.goal.targetId, resolveValuesConfig(config), body, world);
      if (state.goal?.targetId) blacklistId(state.goal.targetId, cfg);
      clearGoal(body);
      state.sameTileGameSec = 0;
    }

    const threatNear = findNearestThreatZombie(body, cfg.fleeDistM, state.gameTimeSec);
    if (threatNear) state.lastThreatSeenSec = state.gameTimeSec;
    const hpDropped = state.lastHp !== null && body.hp < state.lastHp - 0.01;
    state.lastHp = body.hp;
    const biteReach = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
    if (hpDropped && (threatNear || (Array.isArray(ctx.zombies) && ctx.zombies.some((z) => z && !z.dead && Math.hypot(z.x - body.x, z.z - body.z) <= 3.5)))) {
      state.lastBittenGameSec = state.gameTimeSec;
    }
    const justBitten = hpDropped && state.lastBittenGameSec === state.gameTimeSec;
    if (state.step === 'resting' && (threatNear || justBitten)) {
      if (botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal?.targetId || 'shelter', { ok: true, reason: 'interrupted' });
      clearGoal(body);
    } else if (state.goal?.name === 'flee' && hasUsableWeapon(body, config)) {
      const gun = hasGunWithAmmo(body, config);
      const rngM = gun ? Number(getWeaponsTable(config)[getBestWeaponId(body, config)]?.rangeM ?? cfg.fightDistM) : cfg.fightDistM;
      if (justBitten || (threatNear && (threatNear.dist <= biteReach || (gun && threatNear.dist <= rngM)))) state.rethinkTimer = 0;
    } else if (state.goal?.name !== 'flee' && state.goal?.name !== 'hide' && state.goal?.name !== 'fight') {
      if (threatNear || justBitten) state.rethinkTimer = 0;
    }
    if (state.step === 'hiding') {
      if (body.thirst <= cfg.hideBreakNeedAt && body.hasItem('water_bottle', 1)) {
        const res = drink(body, world, config);
        if (botLog) botLog.record(world.getTime(), body.id, 'drink', 'self', res);
      } else if (body.hunger <= cfg.hideBreakNeedAt && body.hasItem('food', 1)) {
        const res = eat(body, world, config);
        if (botLog) botLog.record(world.getTime(), body.id, 'eat', 'self', res);
      }
    }

    if (state.step === 'post_action' && state.nextVerb) {
      const v = state.nextVerb;
      const res = v === 'drink' ? drink(body, world, config) : eat(body, world, config);
      if (botLog) botLog.record(world.getTime(), body.id, v, 'self', res);
      clearGoal(body);
      return;
    }

    if (state.goal?.source === 'ai' && Number.isFinite(state.goal.aiExpiresGameSec) && state.gameTimeSec >= state.goal.aiExpiresGameSec) {
      clearGoal(body);
    }

    state.rethinkTimer -= stepGameSec;
    if (!state.goal || state.step === 'idle' || state.rethinkTimer <= 0) {
      state.rethinkTimer = cfg.rethinkEveryGameSec;
      // === AI_GOAL_HOOK_APPLY ===
      if (state.aiGoal) {
        if (state.gameTimeSec >= state.aiGoal.expiresGameSec) {
          state.aiGoal = null;
        } else {
          const threatNow = findNearestThreatZombie(body, cfg.fleeDistM, state.gameTimeSec);
          const reflexBusy = Boolean(
            (threatNow && (state.goal?.name === 'flee' || state.goal?.name === 'hide' || state.goal?.name === 'fight' || body.fear > cfg.lowAt)) ||
            body.hunger < cfg.criticalAt || body.thirst < cfg.criticalAt
          );
          if (!reflexBusy) {
            const spec = state.aiGoal;
            state.aiGoal = null;
            const aiPicked = resolveAiGoalCandidate(spec, body, world, cfg, state, isBlacklisted);
            if (aiPicked) {
              aiPicked.aiExpiresGameSec = spec.expiresGameSec;
              startGoal(body, world, rng, botLog, config, cfg, aiPicked);
              if (aiEventHandler) aiEventHandler({ status: 'applied', goal: aiPicked.name, targetId: aiPicked.targetId, gameTimeSec: Number.isFinite(spec.queuedGameSec) ? spec.queuedGameSec : state.gameTimeSec });
              return;
            }
            if (aiEventHandler) aiEventHandler({ status: 'dropped', goal: spec.goal, targetId: spec.targetId, reason: 'resolve_failed', gameTimeSec: state.gameTimeSec });
          }
        }
      }
      const picked = scoreAndPickGoal(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, isGearSearched);
      // === FLEE_HIDE_HYSTERESIS ===
      const curG = state.goal?.name;
      const flipFleeHide = (curG === 'flee' && picked.name === 'hide') || (curG === 'hide' && picked.name === 'flee');
      const escapingExit = Boolean(
        (state.goal?.plan === 'flee_escape_door' || state.goal?.plan === 'flee_escape_window') &&
        state.step === 'moving' && body.path.length > 0
      );
      const holdFleeHide = Boolean(
        (escapingExit && picked.name === 'hide') ||
        (flipFleeHide && state.step !== 'idle' && state.fleeHideSinceSec !== null &&
        (state.gameTimeSec - state.fleeHideSinceSec) < cfg.fleeHideHoldSec &&
        findNearestThreatZombie(body, cfg.fleeDistM, state.gameTimeSec) &&
        (state.step === 'hiding' || (state.step === 'moving' && body.path.length > 0)))
      );
      if (!holdFleeHide && (!state.goal || state.step === 'idle' || picked.name !== state.goal.name || picked.plan !== state.goal.plan ||
          (picked.targetId && picked.targetId !== state.goal.targetId && picked.score > state.goal.score + 10))) {
        if (state.step === 'resting' && state.goal?.name === 'rest' && picked.name !== 'rest' && botLog) {
          botLog.record(world.getTime(), body.id, 'rest', state.goal.targetId || 'shelter', { ok: true, reason: 'interrupted' });
        }
        startGoal(body, world, rng, botLog, config, cfg, picked);
        return;
      }
      state.goal.score = picked.score;
      state.goal.needVal = picked.needVal;
    }

    if (state.step === 'fighting') { executeFightStep(state, body, world, dt, ctx, cfg, helpers); return; }
    if (state.step === 'building') { executeBuildingStep(state, body, world, stepGameSec, ctx, cfg, helpers); return; }
    if (state.step === 'hiding') { executeHidingStep(state, body, world, cur, botLog, config, cfg, helpers); return; }
    if (state.step === 'resting') {
      body.running = false;
      body.currentAction = { type: 'idle', resting: true, targetId: state.goal?.targetId || null };
      const res = rest(body, stepGameSec, config);
      if (res.done || !res.ok) {
        if (botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal?.targetId || 'shelter', res);
        clearGoal(body);
      }
      return;
    }
    if (state.step === 'moving') { executeMovingStep(state, body, world, dt, stepGameSec, botLog, config, cfg, helpers); }
  }

  function getGoal() {
    if (!state.goal) return null;
    return { name: state.goal.name, score: Math.round(state.goal.score), targetId: state.goal.targetId || null, need: state.goal.need, needVal: state.goal.needVal };
  }
  const serialize = () => JSON.parse(JSON.stringify(state));
  function restore(data) {
    if (!data || typeof data !== 'object') return;
    state.botIndex = Number(data.botIndex ?? 0); state.goal = data.goal ? JSON.parse(JSON.stringify(data.goal)) : null;
    state.step = String(data.step || 'idle'); state.nextVerb = data.nextVerb || null;
    state.rethinkTimer = Number(data.rethinkTimer ?? 0); state.buildTimerSec = Number(data.buildTimerSec ?? 0); state.gameTimeSec = Number(data.gameTimeSec ?? 0);
    state.overrideTask = data.overrideTask ? JSON.parse(JSON.stringify(data.overrideTask)) : null; state.overrideMoving = Boolean(data.overrideMoving);
    state.visited = Array.isArray(data.visited) ? data.visited.map(String) : []; visitedSet = new Set(state.visited);
    state.blacklist = data.blacklist && typeof data.blacklist === 'object' ? { ...data.blacklist } : {};
    state.failStreaks = data.failStreaks && typeof data.failStreaks === 'object' ? { ...data.failStreaks } : {};
    state.lastTileKey = String(data.lastTileKey || ''); state.sameTileGameSec = Number(data.sameTileGameSec ?? 0);
    state.fleeHideSinceSec = Number.isFinite(data.fleeHideSinceSec) ? Number(data.fleeHideSinceSec) : null;
    state.aiGoal = data.aiGoal && typeof data.aiGoal === 'object' ? JSON.parse(JSON.stringify(data.aiGoal)) : null;
    state.gearSearched = data.gearSearched && typeof data.gearSearched === 'object' ? { ...data.gearSearched } : {};
    state.sweptBuildings = data.sweptBuildings && typeof data.sweptBuildings === 'object' ? { ...data.sweptBuildings } : {};
    state.sweep = data.sweep && typeof data.sweep === 'object' ? JSON.parse(JSON.stringify(data.sweep)) : null;
    state.upgradeDone = data.upgradeDone && typeof data.upgradeDone === 'object' ? { ...data.upgradeDone } : {};
    state.upgradeFails = data.upgradeFails && typeof data.upgradeFails === 'object' ? { ...data.upgradeFails } : {};
    state.upgradeWalkSec = data.upgradeWalkSec && typeof data.upgradeWalkSec === 'object' ? { ...data.upgradeWalkSec } : {};
    state.lastHp = Number.isFinite(data.lastHp) ? Number(data.lastHp) : null;
    state.lastBittenGameSec = Number.isFinite(data.lastBittenGameSec) ? Number(data.lastBittenGameSec) : null;
    state.lastFleeGameSec = Number.isFinite(data.lastFleeGameSec) ? Number(data.lastFleeGameSec) : null;
    state.lastThreatSeenSec = Number.isFinite(data.lastThreatSeenSec) ? Number(data.lastThreatSeenSec) : null;
  }

  return { type: 'needs', tick, queueOverride, setAiGoal, setAiEventHandler, getStep: () => state.step, getGoal, serialize, restore };
}
