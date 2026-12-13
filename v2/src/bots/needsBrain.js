// === NEEDS_BRAIN ===
// Pure 5-tier priority ladder brain for survivors. Picks ONE goal at a time strictly
// from body needs and perceived/remembered objects (memory.js) via goalLadder.js.
// Tier 1-4 are deterministic survival; AI & future L4 talk/trade act ONLY inside Tier 5.
// Zero Three.js, zero DOM, zero window.

import { moveTo, eat, drink, useBandage } from './botActions.js';
import { formatClockStamp } from './botLog.js';
import { executeBotAction } from './testScript.js';
import { rest } from './rest.js';
import { equipBest, hasUsableWeapon, hasGunWithAmmo, getBestWeaponId, getWeaponsTable } from './equip.js';
import { getTargetIp, isReachable, findNearestThreatZombie, getRecentZombieDanger, pickExploreTile } from './targetFinders.js';
import { resolveLadderConfig, isInShelterWindow, pickGoalFromLadder } from './goalLadder.js';
import { executeArrivalStep, executeFightStep, executeBuildingStep, executeHidingStep, executeMovingStep } from './needsSteps.js';
import { resolveAiGoalCandidate } from './aiGoalResolve.js';
import { resolveValuesConfig } from './itemValue.js';
import { executeLookAroundScan, markBuildingSwept } from './lookAround.js';
import { createProjectState, updateProjectPlanning, buildProjectsSummary } from './projects.js';

const SECONDS_PER_GAME_DAY = 24 * 60 * 60;
const DOOR_CENTER_PLANS = new Set(['flee_shelter', 'hide_close', 'hide_barricade', 'enter_rest', 'enter_shelter', 'close_shelter_door', 'home_barricade_door']);

function resolveBrainConfig(config) {
  const b = config?.brain || {}; const n = config?.needs || {};
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  return {
    rethinkEveryGameSec: Math.max(10, Number(b.rethinkEveryGameSec ?? 120)), commitBonus: Number(b.commitBonus ?? 15),
    woodWish: Number(b.woodWish ?? 25), woodTarget: Math.max(1, Number(b.woodTarget ?? 6)),
    exploreBase: Number(b.exploreBase ?? 15), exploreRadiusM: Math.max(6, Number(b.exploreRadiusM ?? 60)),
    maxRetries: Math.max(1, Math.floor(Number(b.maxRetries ?? 2))), blacklistGameSec: Math.max(60, Number(b.blacklistGameMin ?? 60) * 60),
    restUntil: Math.max(30, Math.min(100, Number(b.restUntil ?? 90))), fleeDistM: Math.max(4, Number(b.fleeDistM ?? 20)),
    barricadeWood: Math.max(1, Math.floor(Number(b.barricadeWood ?? 2))), fightDistM: Math.max(2, Number(b.fightDistM ?? 12)),
    fleeHp: Math.max(1, Number(b.fleeHp ?? 35)), maxZombiesToFight: Math.max(1, Math.floor(Number(b.maxZombiesToFight ?? 2))),
    gearUpWish: Number(b.gearUpWish ?? 30), gearUpExploreWish: Number(b.gearUpExploreWish ?? 29),
    exploreMinTiles: Math.max(1, Math.floor(Number(b.exploreMinTiles ?? 4))), buildFenceWish: Number(b.buildFenceWish ?? 28),
    fleeHideHoldSec: Math.max(0, Number(b.fleeHideHoldSec ?? 20)), gearUpPriorityBonus: Number(b.gearUpPriorityBonus ?? 10),
    escapeDoorThreatM: Math.max(1.5, Number(b.escapeDoorThreatM ?? 4.5)), escapeMinAwayM: Math.max(1.0, Number(b.escapeMinAwayM ?? 2.0)),
    hideBreakNeedAt: Number(b.hideBreakNeedAt ?? n.criticalAt ?? 10), hideBreakSafeM: Math.max(1, Number(b.hideBreakSafeM ?? 12)),
    hideBreakRecentSec: Math.max(10, Number(b.hideBreakRecentSec ?? 120)),
    fightWhenBittenSec: Math.max(10, Number(b.fightWhenBittenSec ?? 720)), meleeFightMaxZombies: Math.max(1, Math.floor(Number(b.meleeFightMaxZombies ?? 1))),
    gunFightMaxZombies: Math.max(1, Math.floor(Number(b.gunFightMaxZombies ?? 3))), fightMinWeaponValue: Math.max(0, Number(b.fightMinWeaponValue ?? 2)),
    fleeCalmSec: Math.max(0, Number(b.fleeCalmSec ?? 600)), restProactiveAt: Math.max(0, Number(b.restProactiveAt ?? 45)),
    restProactiveAtNight: Math.max(0, Number(b.restProactiveAtNight ?? 60)),
    fenceWood: Math.max(1, Math.floor(Number(config?.fence?.woodPerSegment ?? 2))),
    lowAt: Number(n.lowAt ?? 30), criticalAt: Number(n.criticalAt ?? 10),
    ladder: resolveLadderConfig(config), gameSecPerRealSec: SECONDS_PER_GAME_DAY / dayReal,
  };
}

function inferGoalTier(goal) {
  if (!goal) return null;
  if (Number.isFinite(goal.tier)) return Number(goal.tier);
  if (goal.name === 'fight' || goal.name === 'flee' || goal.name === 'hide') return 1;
  if (goal.name === 'rest' || goal.name === 'shelter') return 3;
  if (goal.name === 'drinkWater' || goal.name === 'eatFood' || goal.name === 'heal') return 4;
  return 5;
}

export function createNeedsBrain(botIndex = 0) {
  const state = {
    botIndex: Math.max(0, Math.floor(Number(botIndex) || 0)),
    goal: null, step: 'idle', nextVerb: null, rethinkTimer: 0, buildTimerSec: 0, gameTimeSec: 0,
    overrideTask: null, overrideMoving: false, visited: [], blacklist: {}, failStreaks: {},
    tileGoalFails: {}, failCooldowns: {}, lastPick: null, switchJournal: [],
    lastTileKey: '', sameTileGameSec: 0, fleeHideSinceSec: null, fleeMoveRealSec: 0, fleeSameTileRealSec: 0, aiGoal: null, gearSearched: {},
    sweptBuildings: {}, sweep: null, upgradeDone: {}, upgradeFails: {}, upgradeWalkSec: {},
    lastHp: null, lastBittenGameSec: null, lastFleeGameSec: null, lastThreatSeenSec: null,
    lastDangerSeenSec: null, lastActiveTier: null, tierSwitches: {}, targetAttemptsHour: { h: -1, counts: {} }, t4ErrandUntilSec: null, projects: createProjectState(),
  };
  let aiEventHandler = null; let visitedSet = new Set();

  const markVisited = (tx, tz) => { const k = `${tx},${tz}`; if (visitedSet.has(k)) return; visitedSet.add(k); state.visited.push(k); if (state.visited.length > 800) visitedSet.delete(state.visited.shift()); };
  const pruneBlacklist = () => { for (const [id, e] of Object.entries(state.blacklist)) if (state.gameTimeSec >= e) delete state.blacklist[id]; for (const [k, e] of Object.entries(state.failCooldowns)) if (state.gameTimeSec >= e) delete state.failCooldowns[k]; };
  const isBlacklisted = (id) => Boolean(id && ((state.blacklist[id] && state.gameTimeSec < state.blacklist[id]) || (state.failCooldowns[id] && state.gameTimeSec < state.failCooldowns[id])));
  const blacklistId = (id, cfg, durSec = null) => { if (!id) return; state.blacklist[id] = Math.max(Number(state.blacklist[id] || 0), state.gameTimeSec + (Number.isFinite(durSec) ? Math.max(10, Number(durSec)) : cfg.blacklistGameSec)); delete state.failStreaks[id]; };
  function noteTileGoalFail(tile, gName, tId, cfg) {
    const fk = `${tile ? `${tile.tx},${tile.tz}` : state.lastTileKey}|${gName || ''}|${tId || ''}`;
    if ((state.tileGoalFails[fk] = (state.tileGoalFails[fk] || 0) + 1) >= 2) { if (tId) state.failCooldowns[tId] = Math.max(Number(state.failCooldowns[tId] || 0), state.gameTimeSec + Number(cfg?.ladder?.failCooldownSec ?? 300)); state.tileGoalFails[fk] = 0; }
  }
  function recordFailure(body, world, targetId, reason, cfg, config, terminal = false, goalTier = null) {
    if (targetId && body.memory) {
      if (reason === 'already_chopped' || reason === 'not_choppable_tree') body.memory.update(targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
      else if (reason === 'container_locked' || reason === 'door_barricaded') body.memory.update(targetId, { state: 'locked' }, state.gameTimeSec);
      else if (reason === 'item_not_found' || reason === 'empty') body.memory.update(targetId, { state: 'empty' }, state.gameTimeSec);
      body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    }
    if (!targetId || reason === 'inventory_full') return;
    const k = world?.getObject?.(targetId)?.kind;
    if (reason === 'path_blocked' && Number.isFinite(goalTier) && goalTier <= 3 && (k === 'door' || k === 'building')) return;
    if (terminal || (state.failStreaks[targetId] = (state.failStreaks[targetId] || 0) + 1) >= cfg.maxRetries) blacklistId(targetId, cfg);
  }
  function clearGoal(body) {
    state.goal = null; state.step = 'idle'; state.nextVerb = null; state.rethinkTimer = 0; state.sameTileGameSec = 0; state.fleeHideSinceSec = null; state.fleeMoveRealSec = 0; state.fleeSameTileRealSec = 0;
    if (body) { body.running = false; body.clearPath(); body.currentAction = null; }
  }
  const isGearSearched = (id) => Boolean(id && state.gearSearched[id]);
  const markGearSearched = (id) => { if (id) state.gearSearched[id] = true; };
  const markUpgradeDone = (id) => { if (!id) return; state.upgradeDone[id] = true; delete state.upgradeWalkSec[id]; };
  const recordUpgradeFail = (id, vc, body = null, world = null) => { if (id && (state.upgradeFails[id] = (state.upgradeFails[id] || 0) + 1) >= (vc?.upgradeMaxFails ?? 2)) { markUpgradeDone(id); if (world && world.getObject(id)?.kind === 'building') markBuildingSwept(body, state, id, state.gameTimeSec); } };
  const helpers = { clearGoal, recordFailure, blacklistId, noteTileGoalFail, markGearSearched, markUpgradeDone, recordUpgradeFail, getTargetIp, isReachable, isBlacklisted };

  function recordTierSwitch(nextTier, world, picked, why) {
    if (!Number.isFinite(nextTier)) return;
    if (Number.isFinite(state.lastActiveTier) && state.lastActiveTier !== nextTier) {
      const hk = String(Math.floor(Math.max(0, state.gameTimeSec) / 3600)); state.tierSwitches[hk] = (state.tierSwitches[hk] || 0) + 1;
      state.switchJournal.push({ time: formatClockStamp(world?.getTime?.()), from: state.lastActiveTier, to: nextTier, name: picked?.name || 'idle', plan: picked?.plan || '-', why: String(why || '') });
      if (state.switchJournal.length > 30) state.switchJournal.shift();
    }
    state.lastActiveTier = nextTier;
  }

  function startGoal(body, world, rng, botLog, config, cfg, picked, switchWhy = '') {
    if (!picked) return;
    const tier = inferGoalTier(picked);
    state.lastPick = { tier, name: picked.name, plan: picked.plan || null, targetId: picked.targetId || null };
    if (state.goal && state.goal.name === picked.name && state.goal.targetId === picked.targetId && state.goal.plan === picked.plan && state.step !== 'idle') {
      state.goal.tier = tier; state.goal.score = picked.score; state.goal.needVal = picked.needVal; return;
    }
    const prevTier = inferGoalTier(state.goal);
    if (tier < 5 && state.projects?.activeId && !state.projects.pausedId) { state.projects.pausedId = state.projects.activeId; state.projects.pausedAtSec = state.gameTimeSec; }
    if (tier === 1 && prevTier !== null && prevTier >= 2 && state.goal?.targetId) blacklistId(state.goal.targetId, cfg, cfg.ladder.fledTargetBlacklistSec);
    const prevName = state.goal?.name; const prevSince = state.fleeHideSinceSec; const prevActiveTier = state.lastActiveTier;

    const inPlace = picked.plan === 'drink' || picked.plan === 'eat' || picked.plan === 'use_bandage' ||
      picked.plan === 'fight' || picked.plan === 'rest_here' || picked.plan === 'hide_here' || picked.plan === 'shelter_wait' || picked.plan === 'look_around_scan';
    const destIp = inPlace ? null : (picked.plan === 'explore' ? pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, Boolean(picked.preferBuildings), state) : picked.ip);

    clearGoal(body);
    if (botLog) botLog.record(world.getTime(), body.id, 'goal', `${picked.name} [T${tier}] (${picked.need} ${picked.needVal})`, { ok: true, reason: picked.name });
    if (!inPlace && !destIp) {
      noteTileGoalFail(body.getTile(world), picked.name, picked.targetId, cfg);
      if (picked.name === 'upgradeGear') recordUpgradeFail(picked.targetId, resolveValuesConfig(config), body, world);
      if (picked.targetId) recordFailure(body, world, picked.targetId, 'unreachable', cfg, config, true, tier);
      return;
    }

    const curH = Math.floor(Math.max(0, state.gameTimeSec) / 3600);
    if (!state.targetAttemptsHour || state.targetAttemptsHour.h !== curH) state.targetAttemptsHour = { h: curH, counts: {} };
    const loopId = picked.doorId || picked.targetId;
    if (tier >= 2 && loopId && picked.plan !== 'shelter_wait' && picked.plan !== 'rest_here') {
      const ak = `${picked.name}|${loopId}`;
      const cnt = (state.targetAttemptsHour.counts[ak] || 0) + 1;
      state.targetAttemptsHour.counts[ak] = cnt;
      if (cnt >= cfg.ladder.maxAttemptsPerTargetPerHour) {
        state.failCooldowns[loopId] = Math.max(Number(state.failCooldowns[loopId] || 0), state.gameTimeSec + (tier >= 4 ? Math.max(900, cfg.ladder.failCooldownSec) : cfg.ladder.failCooldownSec));
      }
    }
    if (tier === 4 && (picked.name === 'drinkWater' || picked.name === 'eatFood' || picked.name === 'heal') && isInShelterWindow(world, cfg, config)) {
      if (!Number.isFinite(state.t4ErrandUntilSec) || state.gameTimeSec >= state.t4ErrandUntilSec) state.t4ErrandUntilSec = state.gameTimeSec + 1800;
    } else if (tier === 1) { state.t4ErrandUntilSec = null; }
    state.goal = { ...picked, tier, ip: destIp };
    if (picked.name === 'flee') { state.lastFleeGameSec = state.gameTimeSec; state.fleeMoveRealSec = 0; state.fleeSameTileRealSec = 0; }
    state.fleeHideSinceSec = (picked.name === 'flee' || picked.name === 'hide') ? (prevName === picked.name && prevSince !== null ? prevSince : state.gameTimeSec) : null;
    state.rethinkTimer = cfg.rethinkEveryGameSec;

    if (picked.plan === 'drink' || picked.plan === 'eat' || picked.plan === 'use_bandage') {
      recordTierSwitch(tier, world, picked, switchWhy); const v = picked.plan === 'use_bandage' ? 'useBandage' : picked.plan;
      const res = v === 'drink' ? drink(body, world, config) : (v === 'eat' ? eat(body, world, config) : useBandage(body, world, config));
      if (botLog) botLog.record(world.getTime(), body.id, v, 'self', res); clearGoal(body); return;
    }
    if (picked.plan === 'fight') { recordTierSwitch(tier, world, picked, switchWhy); equipBest(body, config, { botLog, world }); state.step = 'fighting'; body.currentAction = { type: 'fight', targetId: picked.targetId }; return; }
    if (picked.plan === 'rest_here') { recordTierSwitch(tier, world, picked, switchWhy); state.step = 'resting'; body.currentAction = { type: 'idle', resting: true, targetId: picked.targetId }; return; }
    if (picked.plan === 'hide_here') { recordTierSwitch(tier, world, picked, switchWhy); state.step = 'hiding'; body.currentAction = { type: 'idle', hiding: true, targetId: picked.targetId }; return; }
    if (picked.plan === 'shelter_wait') { recordTierSwitch(tier, world, picked, switchWhy); state.step = 'sheltering'; body.currentAction = { type: 'idle', sheltering: true, targetId: picked.targetId }; return; }
    if (picked.plan === 'look_around_scan') { recordTierSwitch(tier, world, picked, switchWhy); executeLookAroundScan(state, body, world, config, picked.buildingId || picked.targetId); clearGoal(body); return; }

    body.running = picked.name === 'flee';
    const cur = body.getTile(world);
    const destC = world.tileToWorldCenter(destIp.tx, destIp.tz);
    const atCenter = !DOOR_CENTER_PLANS.has(picked.plan) || Math.hypot(body.x - destC.x, body.z - destC.z) <= 0.25;
    if (cur.tx === destIp.tx && cur.tz === destIp.tz && atCenter) {
      recordTierSwitch(tier, world, picked, switchWhy);
      const prevNm = state.goal?.name;
      executeArrivalStep(state, body, world, botLog, config, cfg, helpers);
      if (prevNm === 'flee' && state.goal?.name === 'hide') state.fleeHideSinceSec = state.gameTimeSec;
      return;
    }
    const mv = moveTo(body, world, destIp, { targetId: picked.targetId });
    const mvTarget = picked.targetId || `${destIp.tx},${destIp.tz}`;
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${destIp.tx},${destIp.tz}`, mv.ok ? mv : { ...mv, targetId: mvTarget, fromTile: cur, toTile: destIp, goal: picked.name, tier, step: 'moving' });
    if (!mv.ok) {
      noteTileGoalFail(cur, picked.name, picked.targetId, cfg);
      if (picked.name === 'upgradeGear') recordUpgradeFail(picked.targetId, resolveValuesConfig(config), body, world);
      recordFailure(body, world, picked.targetId, mv.reason, cfg, config, true, tier);
      state.lastActiveTier = prevActiveTier; clearGoal(body); return;
    }
    recordTierSwitch(tier, world, picked, switchWhy);
    state.step = 'moving';
  }

  // === AI_GOAL_HOOK (resolves ONLY inside Tier 5) ===
  function setAiGoal(spec) {
    if (!spec || typeof spec !== 'object' || !spec.goal) { state.aiGoal = null; return false; }
    state.aiGoal = { goal: String(spec.goal), targetId: spec.targetId ? String(spec.targetId) : null, queuedGameSec: Number.isFinite(spec.queuedGameSec) ? Number(spec.queuedGameSec) : state.gameTimeSec, expiresGameSec: Number.isFinite(spec.expiresGameSec) ? Number(spec.expiresGameSec) : (state.gameTimeSec + 600) };
    return true;
  }
  function setAiEventHandler(fn) { aiEventHandler = typeof fn === 'function' ? fn : null; }
  function setAiProjectPlan(ids, day = null) { if (!Array.isArray(ids) || !ids.length) return false; state.projects ||= createProjectState(); state.projects.aiPlan = ids.map(String); state.projects.aiPlanDay = Number.isFinite(day) ? Math.floor(day) : null; state.projects.dailyPlan = [...state.projects.aiPlan]; return true; }
  function notifyWave() { state.projects ||= createProjectState(); state.projects.recentWaveAtSec = state.gameTimeSec; state.projects.lastForecastHour = null; }
  function queueOverride(task) { state.overrideTask = task ? JSON.parse(JSON.stringify(task)) : null; state.overrideMoving = false; state.goal = null; state.step = 'idle'; state.nextVerb = null; }

  function tickOverride(body, world, dt, botLog, config) {
    const task = state.overrideTask; if (!task) return false;
    const runTask = () => {
      const res = executeBotAction(body, world, task, config);
      if (botLog) botLog.record(world.getTime(), body.id, task.action, task.targetId || (task.ip ? `${task.ip.tx},${task.ip.tz}` : 'self'), res);
      body.currentAction = null; state.overrideTask = null; state.overrideMoving = false;
    };
    if (state.overrideMoving) {
      const st = body.stepMovement(world, dt, { botLog });
      if (st.arrived) runTask();
      else if (st.blocked) {
        if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', task.targetId || '-', { ok: false, reason: 'path_blocked', targetId: task.targetId || '-', fromTile: body.getTile(world), toTile: task.ip || null, goal: 'override', tier: null, step: 'override' });
        body.currentAction = null; state.overrideTask = null; state.overrideMoving = false;
      }
      return true;
    }
    const cur = body.getTile(world);
    if (!task.ip || (cur.tx === task.ip.tx && cur.tz === task.ip.tz)) { body.clearPath(); runTask(); return true; }
    const mv = moveTo(body, world, task.ip, { targetId: task.targetId });
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${task.ip.tx},${task.ip.tz}`, mv.ok ? mv : { ...mv, targetId: task.targetId || `${task.ip.tx},${task.ip.tz}`, fromTile: cur, toTile: task.ip, goal: 'override', tier: null, step: 'override' });
    if (!mv.ok) { state.overrideTask = null; return true; }
    body.currentAction = { type: task.action, targetId: task.targetId || null, targetIp: task.ip }; state.overrideMoving = true; return true;
  }

  function tick(body, world, dt, ctx = {}) {
    if (!body || body.dead) return;
    const { rng = null, botLog = null, config = null, gameTimeSec = null, gameSec = null } = ctx;
    if (body.vault) { body.stepMovement(world, dt, { botLog }); return; }
    const cfg = resolveBrainConfig(config); const lc = cfg.ladder;
    const stepGameSec = Number.isFinite(gameSec) ? Math.max(0, gameSec) : Math.max(0, (Number(dt) || 0) * cfg.gameSecPerRealSec);
    state.gameTimeSec = Number.isFinite(gameTimeSec) ? Number(gameTimeSec) : (state.gameTimeSec + stepGameSec);
    pruneBlacklist();

    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const cur = body.getTile(world); markVisited(cur.tx, cur.tz);
    const tileKey = `${cur.tx},${cur.tz}`;
    const tileChanged = tileKey !== state.lastTileKey;
    if (tileChanged) { state.lastTileKey = tileKey; state.sameTileGameSec = 0; state.fleeSameTileRealSec = 0; }
    else if (state.step === 'moving') state.sameTileGameSec += stepGameSec;

    if (tickOverride(body, world, dt, botLog, config)) return;
    if (state.goal?.targetId && body.memory && !body.memory.knows(state.goal.targetId)) clearGoal(body);
    if (state.step === 'moving' && state.sameTileGameSec >= 1800) {
      if (botLog) botLog.record(world.getTime(), body.id, 'stuck', `${cur.tx},${cur.tz}`, { ok: false, reason: 'stuck_30m', goal: state.goal?.name || 'idle', tier: state.goal?.tier ?? null, step: state.step });
      if (state.goal?.name === 'upgradeGear') recordUpgradeFail(state.goal.targetId, resolveValuesConfig(config), body, world);
      if (state.goal?.targetId) blacklistId(state.goal.targetId, cfg);
      clearGoal(body);
    }

    const threatNear = findNearestThreatZombie(body, cfg.fleeDistM, state.gameTimeSec, lc.threatFreshSec);
    const dangerProbe = getRecentZombieDanger(body, lc.dangerClearM, state.gameTimeSec, lc.threatFreshSec);
    if (threatNear) state.lastThreatSeenSec = state.gameTimeSec;
    if (dangerProbe.detected) {
      const ts = Number.isFinite(dangerProbe.latestAt) ? dangerProbe.latestAt : state.gameTimeSec;
      if (!Number.isFinite(state.lastDangerSeenSec) || ts > state.lastDangerSeenSec) state.lastDangerSeenSec = ts;
    }
    const dangerHeld = Number.isFinite(state.lastDangerSeenSec) && (state.gameTimeSec - state.lastDangerSeenSec) < lc.dangerClearSec;
    const hpDropped = state.lastHp !== null && body.hp < state.lastHp - 0.01; state.lastHp = body.hp;
    const biteReach = Math.max(1.6, Number(config?.zombies?.attackRangeM ?? 1.1) * 1.6);
    const bitingZ = hpDropped && Array.isArray(ctx.zombies) ? ctx.zombies.find((z) => z && !z.dead && Math.hypot(z.x - body.x, z.z - body.z) <= lc.gunCloseKeepFightM) : null;
    const justBitten = Boolean(hpDropped && (threatNear || bitingZ));
    if (justBitten) {
      state.lastBittenGameSec = state.gameTimeSec; state.lastDangerSeenSec = state.gameTimeSec;
      if (bitingZ && body.memory) { if (!body.memory.update(bitingZ.id, { x: bitingZ.x, z: bitingZ.z, state: 'ATTACK' }, state.gameTimeSec)) body.memory.seed({ id: bitingZ.id, kind: 'zombie', x: bitingZ.x, z: bitingZ.z, state: 'ATTACK', seenAt: state.gameTimeSec }); }
    }
    state._justBittenThisTick = justBitten;

    if (state.step === 'hiding') {
      if (body.thirst <= cfg.hideBreakNeedAt && body.hasItem('water_bottle', 1)) { const r = drink(body, world, config); if (botLog) botLog.record(world.getTime(), body.id, 'drink', 'self', r); return; }
      if (body.hunger <= cfg.hideBreakNeedAt && body.hasItem('food', 1)) { const r = eat(body, world, config); if (botLog) botLog.record(world.getTime(), body.id, 'eat', 'self', r); return; }
    }

    // === ONE PRE-LADDER FLEE PROGRESS GUARD (REAL SECONDS) + ONE STALE-T1 RELEASE OWNER ===
    if (state.goal?.tier === 1 && state.goal.name === 'flee' && state.step === 'moving') {
      state.fleeMoveRealSec += safeDt;
      if (!tileChanged) state.fleeSameTileRealSec += safeDt;
      if (state.fleeMoveRealSec >= lc.fleeMaxMoveRealSec || state.fleeSameTileRealSec >= lc.fleeStuckRealSec) {
        if (state.goal.plan === 'flee_shelter') { if (state.goal.doorId) blacklistId(state.goal.doorId, cfg, lc.fledTargetBlacklistSec); if (state.goal.targetId) blacklistId(state.goal.targetId, cfg, lc.fledTargetBlacklistSec); }
        clearGoal(body);
      }
    }
    const curTier = inferGoalTier(state.goal);
    if (state.step === 'resting' && (threatNear || justBitten)) { if (botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal?.targetId || 'shelter', { ok: true, reason: 'interrupted' }); clearGoal(body); }
    else if (curTier === 1 && !dangerProbe.detected && !dangerHeld && !justBitten) clearGoal(body);
    else if (state.goal?.name === 'flee' && hasUsableWeapon(body, config)) {
      const gun = hasGunWithAmmo(body, config);
      const rngM = gun ? Number(getWeaponsTable(config)[getBestWeaponId(body, config)]?.rangeM ?? cfg.fightDistM) : cfg.fightDistM;
      if (justBitten || (threatNear && (threatNear.dist <= biteReach || (gun && threatNear.dist <= rngM)))) state.rethinkTimer = 0;
    } else if ((curTier === null || curTier > 1) && (justBitten || (threatNear && state.step !== 'sheltering'))) state.rethinkTimer = 0;
    else if (curTier === 5 && (body.hunger <= cfg.criticalAt || body.thirst <= cfg.criticalAt || (body.hp <= lc.hpCriticalAt && body.hasItem('bandage', 1)))) state.rethinkTimer = 0;

    if (state.step === 'post_action' && state.nextVerb) {
      const v = state.nextVerb;
      const res = v === 'drink' ? drink(body, world, config) : (v === 'useBandage' ? useBandage(body, world, config) : eat(body, world, config));
      if (botLog) botLog.record(world.getTime(), body.id, v, 'self', res);
      clearGoal(body); if (!threatNear && !justBitten) return;
    }
    if (state.goal?.source === 'ai' && Number.isFinite(state.goal.aiExpiresGameSec) && state.gameTimeSec >= state.goal.aiExpiresGameSec) clearGoal(body);
    if (state.step === 'sheltering' && state.goal?.need !== 'calm' && !isInShelterWindow(world, cfg, config)) clearGoal(body);
    updateProjectPlanning(body, world, state, botLog, config, { isBlacklisted });

    // === LADDER GATE ===
    state.rethinkTimer -= stepGameSec;
    if (!state.goal || state.step === 'idle' || state.rethinkTimer <= 0) {
      state.rethinkTimer = cfg.rethinkEveryGameSec;
      const aiHook = () => {
        if (!state.aiGoal) return null;
        if (state.gameTimeSec >= state.aiGoal.expiresGameSec) { state.aiGoal = null; return null; }
        const spec = state.aiGoal; state.aiGoal = null;
        const aiPicked = resolveAiGoalCandidate(spec, body, world, cfg, state, isBlacklisted);
        if (aiPicked) {
          aiPicked.aiExpiresGameSec = spec.expiresGameSec;
          if (aiEventHandler) aiEventHandler({ status: 'applied', goal: aiPicked.name, targetId: aiPicked.targetId, gameTimeSec: Number.isFinite(spec.queuedGameSec) ? spec.queuedGameSec : state.gameTimeSec });
          return aiPicked;
        }
        if (aiEventHandler) aiEventHandler({ status: 'dropped', goal: spec.goal, targetId: spec.targetId, reason: 'resolve_failed', gameTimeSec: state.gameTimeSec });
        return null;
      };

      const picked = pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, isGearSearched, aiHook);
      const pickedTier = inferGoalTier(picked); const activeTier = inferGoalTier(state.goal);
      // === FLEE_HIDE_HYSTERESIS (only within T1; never extends T1 past dangerClear) ===
      const curG = state.goal?.name;
      const flipFleeHide = activeTier === 1 && pickedTier === 1 && ((curG === 'flee' && picked.name === 'hide') || (curG === 'hide' && picked.name === 'flee'));
      const escapingExit = Boolean(activeTier === 1 && pickedTier === 1 && threatNear && (state.goal?.plan === 'flee_escape_door' || state.goal?.plan === 'flee_escape_window') && state.step === 'moving' && body.path.length > 0);
      const holdFleeHide = Boolean((escapingExit && picked.name === 'hide') || (flipFleeHide && state.step !== 'idle' && state.fleeHideSinceSec !== null && (state.gameTimeSec - state.fleeHideSinceSec) < cfg.fleeHideHoldSec && threatNear && (state.step === 'hiding' || (state.step === 'moving' && body.path.length > 0))));
      const shouldSwitch = !holdFleeHide && (!state.goal || state.step === 'idle' || pickedTier !== activeTier || picked.name !== state.goal.name || picked.plan !== state.goal.plan || (picked.targetId && picked.targetId !== state.goal.targetId && picked.score > (state.goal.score ?? 0) + cfg.commitBonus));
      if (shouldSwitch) {
        const why = `${threatNear ? 'thr ' : ''}${dangerHeld ? 'held ' : ''}${justBitten ? 'bit ' : ''}H=${Math.round(body.hunger)} T=${Math.round(body.thirst)} E=${Math.round(body.energy)} HP=${Math.round(body.hp)} st=${state.step}`;
        if (state.step === 'resting' && state.goal?.name === 'rest' && picked.name !== 'rest' && botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal.targetId || 'shelter', { ok: true, reason: 'interrupted' });
        startGoal(body, world, rng, botLog, config, cfg, picked, why);
        if (!state.goal && (threatNear || justBitten)) { const p1 = pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, isGearSearched, null); if (p1 && inferGoalTier(p1) === 1) startGoal(body, world, rng, botLog, config, cfg, p1, 't1_retry'); if (!state.goal) { state.goal = { tier: 1, name: 'hide', score: Math.max(10, body.fear), need: 'fear', needVal: Math.round(body.fear), targetId: null, ip: null, plan: 'hide_here' }; state.step = 'hiding'; body.currentAction = { type: 'idle', hiding: true, targetId: null }; } }
        return;
      }
      state.goal.tier = pickedTier; state.goal.score = picked.score; state.goal.needVal = picked.needVal;
    }

    const enforceT1Invariant = () => {
      if (body.dead || body.vault || (state.goal && state.step !== 'idle')) return;
      const freshThr = findNearestThreatZombie(body, cfg.fleeDistM, state.gameTimeSec, lc.threatFreshSec);
      if (!freshThr && !justBitten) return;
      const p1 = pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, isGearSearched, null);
      if (p1 && inferGoalTier(p1) === 1) startGoal(body, world, rng, botLog, config, cfg, p1, 't1_invariant');
      if (!state.goal || state.step === 'idle') {
        state.goal = { tier: 1, name: 'hide', score: Math.max(10, body.fear), need: 'fear', needVal: Math.round(body.fear), targetId: null, ip: null, plan: 'hide_here' };
        state.step = 'hiding'; body.running = false; body.currentAction = { type: 'idle', hiding: true, targetId: null };
      }
    };
    if (state.step === 'fighting') executeFightStep(state, body, world, dt, ctx, cfg, helpers);
    else if (state.step === 'building') executeBuildingStep(state, body, world, stepGameSec, ctx, cfg, helpers);
    else if (state.step === 'hiding') executeHidingStep(state, body, world, cur, botLog, config, cfg, helpers);
    else if (state.step === 'sheltering') { body.running = false; body.currentAction = { type: 'idle', sheltering: true, targetId: state.goal?.targetId || null }; }
    else if (state.step === 'resting') {
      body.running = false; body.currentAction = { type: 'idle', resting: true, targetId: state.goal?.targetId || null };
      const res = rest(body, stepGameSec, config);
      if (res.done || !res.ok) { if (botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal?.targetId || 'shelter', res); clearGoal(body); }
    } else if (state.step === 'moving') executeMovingStep(state, body, world, dt, stepGameSec, botLog, config, cfg, helpers);
    enforceT1Invariant();
  }

  function getGoal() {
    if (!state.goal) return null;
    return { tier: inferGoalTier(state.goal), name: state.goal.name, plan: state.goal.plan || null, score: Math.round(state.goal.score), targetId: state.goal.targetId || null, need: state.goal.need, needVal: state.goal.needVal };
  }
  const serialize = () => { const c = JSON.parse(JSON.stringify(state)); delete c._justBittenThisTick; return c; };
  function restore(data) {
    if (!data || typeof data !== 'object') return;
    state.botIndex = Number(data.botIndex ?? 0); state.goal = data.goal ? JSON.parse(JSON.stringify(data.goal)) : null;
    if (state.goal && !Number.isFinite(state.goal.tier)) state.goal.tier = inferGoalTier(state.goal);
    state.step = String(data.step || 'idle'); state.nextVerb = data.nextVerb || null;
    state.rethinkTimer = Number(data.rethinkTimer ?? 0); state.buildTimerSec = Number(data.buildTimerSec ?? 0); state.gameTimeSec = Number(data.gameTimeSec ?? 0);
    state.overrideTask = data.overrideTask ? JSON.parse(JSON.stringify(data.overrideTask)) : null; state.overrideMoving = Boolean(data.overrideMoving);
    state.visited = Array.isArray(data.visited) ? data.visited.map(String) : []; visitedSet = new Set(state.visited);
    for (const k of ['blacklist', 'failStreaks', 'tileGoalFails', 'failCooldowns', 'gearSearched', 'sweptBuildings', 'upgradeDone', 'upgradeFails', 'upgradeWalkSec', 'tierSwitches']) state[k] = data[k] && typeof data[k] === 'object' ? { ...data[k] } : {};
    state.lastPick = data.lastPick ? { ...data.lastPick } : null;
    state.switchJournal = Array.isArray(data.switchJournal) ? data.switchJournal.map((j) => ({ ...j })) : [];
    state.lastTileKey = String(data.lastTileKey || ''); state.sameTileGameSec = Number(data.sameTileGameSec ?? 0);
    state.fleeHideSinceSec = Number.isFinite(data.fleeHideSinceSec) ? Number(data.fleeHideSinceSec) : null;
    state.fleeMoveRealSec = Number.isFinite(data.fleeMoveRealSec) ? Number(data.fleeMoveRealSec) : 0;
    state.fleeSameTileRealSec = Number.isFinite(data.fleeSameTileRealSec) ? Number(data.fleeSameTileRealSec) : 0;
    state.aiGoal = data.aiGoal && typeof data.aiGoal === 'object' ? JSON.parse(JSON.stringify(data.aiGoal)) : null;
    state.sweep = data.sweep && typeof data.sweep === 'object' ? JSON.parse(JSON.stringify(data.sweep)) : null;
    for (const k of ['lastHp', 'lastBittenGameSec', 'lastFleeGameSec', 'lastThreatSeenSec', 'lastDangerSeenSec']) state[k] = Number.isFinite(data[k]) ? Number(data[k]) : null;
    state.lastActiveTier = Number.isFinite(data.lastActiveTier) ? Number(data.lastActiveTier) : (state.goal ? state.goal.tier : null);
    state.targetAttemptsHour = data.targetAttemptsHour && typeof data.targetAttemptsHour === 'object' ? JSON.parse(JSON.stringify(data.targetAttemptsHour)) : { h: -1, counts: {} };
    state.t4ErrandUntilSec = Number.isFinite(data.t4ErrandUntilSec) ? Number(data.t4ErrandUntilSec) : null;
    state.projects = data.projects && typeof data.projects === 'object' ? { ...createProjectState(), ...JSON.parse(JSON.stringify(data.projects)) } : createProjectState();
  }

  return {
    type: 'needs', tick, queueOverride, setAiGoal, setAiProjectPlan, setAiEventHandler, notifyWave,
    getStep: () => state.step, getGoal, getLastPick: () => (state.lastPick ? { ...state.lastPick } : null),
    getProjectsState: () => JSON.parse(JSON.stringify(state.projects || createProjectState())),
    getProjectsSummary: (b, w, c) => buildProjectsSummary(b, w, state, c),
    getTierSwitches: () => ({ ...state.tierSwitches }), getSwitchJournal: () => state.switchJournal.map((j) => ({ ...j })),
    getLastDangerSeenSec: () => state.lastDangerSeenSec, serialize, restore,
  };
}
