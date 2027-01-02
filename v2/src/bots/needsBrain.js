// === NEEDS_BRAIN ===
// Clean 3-owner survivor brain: BODY (T1-T4 + physical steps), AI (dailyPlan), BACKUP (fallbackPlan).
// Single danger owner (dangerModel.js), single avoid list (avoidList.js), simplified commit gate (goalCommit.js),
// single dailyPlan with holding T5 steps (N3), and N7 starvation bug tracking. Zero Three/DOM/window.
import { moveTo, eat, drink, useBandage } from './botActions.js';
import { formatClockStamp } from './botLog.js';
import { executeBotAction } from './testScript.js';
import { rest } from './rest.js';
import { equipBest, hasUsableWeapon, hasGunWithAmmo, getBestWeaponId, getWeaponsTable } from './equip.js';
import { getTargetIp, isReachable, pickExploreTile, findIndoorsBuilding } from './targetFinders.js';
import { isCommitted, canInterrupt, getHeldTicks, shouldKeepCriticalNeedTarget, noteNeedSpotStart, releaseNeedSpot, lockedNeedSpotGoal, rememberEmptyNeedSpot, getNeedSpotLock } from './goalCommit.js';
import { FALLBACK_PLAN, tryDepositHomeStash } from './fallbackPlan.js';
import { resolveLadderConfig, isInShelterWindow, pickGoalFromLadder, isIndoorsDoorClosed } from './goalLadder.js';
import { buildHelipadStep } from '../endgame/raidProjects.js'; import { updateAiHeliRunLock } from '../endgame/helicopter.js';
import { executeArrivalStep, executeFightStep, executeChoppingStep, executeBuildingStep, executeHidingStep, executeMovingStep } from './needsSteps.js';
import { executeLookAroundScan, cancelBuildingSweep } from './lookAround.js';
import { createProjectState, normalizeProjectState, updateProjectPlanning, buildProjectsSummary, rememberAiMainGoal } from './projects.js';
import { evaluateDanger, checkFleeProgress, isDangerClockRunning, isIndoorChaseWaitActive, updateShelterStay } from './dangerModel.js';
import { createAvoidState, pruneAvoid, avoid, recordFail, isAvoided, clear as clearAvoid, serializeAvoidState, restoreAvoidState } from './avoidList.js';
import { createNeedCommitState, restoreNeedCommitState, updateNeedCommit, startNeedCommit, finishNeedCommitIfSatisfied, tryShelterIndoorConsume, getCriticalNeedKind } from './needCommit.js';
import { createWeaponChoiceState, restoreWeaponChoiceState, resetWeaponChoiceCounters, recordFleeStart, trackFleeShelterTime, recordWeaponChoiceDecision } from './weaponChoice.js';
import { useAntibiotics, clearDoorwayTile, isTileADoor } from './infection.js'; import { stepAwayFromDoorIfBlocking } from './doorClearance.js'; import { tryCriticalBottleDrink, THIRST_TOP_UP_TARGET } from './thirstHelper.js';
import { computeExpectedPassiveDrain, createAiDecisionState, restoreAiDecisionState, applyAiCommitment, checkAiCommitmentExit, shouldRethinkAiCommitment, recordAiEvent, recordAiFailure } from './aiDecision.js';
import { recordAbandonAvoid, normalizeRiskStance } from './aiPlaceTarget.js';
const SECONDS_PER_GAME_DAY = 24 * 60 * 60, INSTANT_PLANS = new Set(['drink', 'eat', 'use_bandage', 'use_medkit', 'use_antibiotics', 'look_around_scan']);
function resolveBrainConfig(config) {
  const b = config?.brain || {}; const n = config?.needs || {};
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  return {
    rethinkEveryGameSec: Math.max(10, Number(b.rethinkEveryGameSec ?? 120)),
    exploreRadiusM: Math.max(6, Number(b.exploreRadiusM ?? 60)), exploreMinTiles: Math.max(1, Math.floor(Number(b.exploreMinTiles ?? 4))),
    maxRetries: Math.max(1, Math.floor(Number(b.maxRetries ?? 2))), avoidSec: Math.max(30, Number(b.avoidSec ?? 1800)),
    restUntil: Math.max(30, Math.min(100, Number(b.restUntil ?? 90))), fleeDistM: Math.max(4, Number(b.fleeDistM ?? 20)),
    barricadeWood: Math.max(1, Math.floor(Number(b.barricadeWood ?? 2))), fightDistM: Math.max(2, Number(b.fightDistM ?? 12)),
    fleeHp: Math.max(1, Number(b.fleeHp ?? 35)), maxZombiesToFight: Math.max(1, Math.floor(Number(b.maxZombiesToFight ?? 3))),
    escapeDoorThreatM: Math.max(1.5, Number(b.escapeDoorThreatM ?? 4.5)), escapeMinAwayM: Math.max(1.0, Number(b.escapeMinAwayM ?? 2.0)),
    hideBreakNeedAt: Number(b.hideBreakNeedAt ?? n.criticalAt ?? 10), hideBreakSafeM: Math.max(1, Number(b.hideBreakSafeM ?? 12)),
    hideBreakRecentSec: Math.max(10, Number(b.hideBreakRecentSec ?? 120)), fightWhenBittenSec: Math.max(10, Number(b.fightWhenBittenSec ?? 720)),
    meleeFightMaxZombies: Math.max(1, Math.floor(Number(b.meleeFightMaxZombies ?? 2))), gunFightMaxZombies: Math.max(1, Math.floor(Number(b.gunFightMaxZombies ?? 6))),
    fightMinWeaponValue: Math.max(0, Number(b.fightMinWeaponValue ?? 2)), restProactiveAt: Math.max(0, Number(b.restProactiveAt ?? 45)),
    restProactiveAtNight: Math.max(0, Number(b.restProactiveAtNight ?? 60)), fenceWood: Math.max(1, Math.floor(Number(config?.fence?.woodPerSegment ?? 2))),
    lowAt: Number(n.lowAt ?? 30), criticalAt: Number(n.criticalAt ?? 10), ladder: resolveLadderConfig(config),
    gameSecPerRealSec: SECONDS_PER_GAME_DAY / dayReal,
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
    goal: null, step: 'idle', nextVerb: null, rethinkTimer: 0, buildTimerSec: 0, chopTimerSec: 0, gameTimeSec: 0,
    overrideTask: null, overrideMoving: false, visited: [], avoidList: createAvoidState(),
    lastPick: null, switchJournal: [], lastTileKey: '', sameTileGameSec: 0,
    dangerActive: false, fleeMoveRealSec: 0, fleeSameTileRealSec: 0, fleeBestDist: null, fleeBestGoalDist: null,
    sweptBuildings: {}, sweep: null, stepWalkSec: 0, resumableStep: null,
    lastHp: null, lastBittenGameSec: null, lastFleeGameSec: null, lastDangerSeenSec: null, lastChaseSeenSec: null, doorStallSec: 0,
    shelterStayBldgId: null, shelterStayStartSec: null, shelterStaySec: 0, shelterNonHideSec: 0, shelterStayCapped: false, shelterCapPending: false, dayWaitDay: null, dayWaitSec: 0, corneredAtSec: null, corneredBldgId: null,
    t1SinceGameSec: null, lastPathFailGameSec: null, lastActiveTier: null, tierSwitches: {}, chatSwitchPending: false, chatBreakReturnTier: null,
    criticalSinceSec: null, lastEatDrinkHarvestSec: null,
    tickCount: 0, goalStartTick: null, commitLogTick: -1, thirstTopUp: false, seenBiteSeq: 0, needCommit: createNeedCommitState(), weaponChoice: createWeaponChoiceState(), woodGuessDay: null, woodGuessCount: 0, hpHistory: [], disengagingFromCombat: false, projects: createProjectState(), ...createAiDecisionState(),
  };
  let visitedSet = new Set();
  const markVisited = (tx, tz) => { const k = `${tx},${tz}`; if (visitedSet.has(k)) return; visitedSet.add(k); state.visited.push(k); if (state.visited.length > 800) visitedSet.delete(state.visited.shift()); };
  const isBlacklisted = (id) => isAvoided(state, id, state.gameTimeSec);
  function recordFailure(body, world, targetId, reason, cfg, config, terminal = false, goalTier = null) {
    if (targetId && body.memory) {
      if (reason === 'already_chopped' || reason === 'not_choppable_tree') body.memory.update(targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
      else if (reason === 'container_locked' || reason === 'door_barricaded') body.memory.update(targetId, { state: 'locked' }, state.gameTimeSec);
      else if (reason === 'item_not_found' || reason === 'empty') body.memory.update(targetId, { state: 'empty' }, state.gameTimeSec);
      body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    }
    if (targetId) { recordFail(state, targetId, state.gameTimeSec, { config, botId: body.id, world, failReason: reason, terminal, goalTier, objKind: world?.getObject?.(targetId)?.kind || '' }); recordAiFailure(state, formatClockStamp(world?.getTime?.()), `${targetId} ${reason}`); }
  }
  const recordSuccess = (targetId) => { if (targetId) clearAvoid(state, targetId); };
  function clearGoal(body, { keepDanger = false } = {}) {
    state.goal = null; state.step = 'idle'; state.nextVerb = null; state.rethinkTimer = 0; state.sameTileGameSec = 0; state.fleeMoveRealSec = 0; state.fleeSameTileRealSec = 0; state.fleeBestDist = null; state.fleeBestGoalDist = null; state.stepWalkSec = 0; state.doorStallSec = 0; state.goalStartTick = null; state.commitLogTick = -1;
    if (!keepDanger && !state.dangerActive) state.t1SinceGameSec = null; if (body) { body.running = false; body.clearPath(); body.currentAction = null; }
  }
  const helpers = { clearGoal, recordFailure, recordSuccess, getTargetIp, isReachable, isBlacklisted };
  function pushJournal(world, fromT, toT, picked, why, tag = null) { state.switchJournal.push({ time: formatClockStamp(world?.getTime?.()), from: fromT, to: toT, name: picked?.name || 'idle', plan: picked?.plan || '-', why: String(why || ''), ...(tag ? { tag } : {}) }); if (state.switchJournal.length > 30) state.switchJournal.shift(); }
  function recordTierSwitch(nextTier, world, picked, why) {
    if (!Number.isFinite(nextTier) || (picked && INSTANT_PLANS.has(picked.plan))) return;
    const isChatGoal = nextTier === 2.5 || Boolean(picked && (picked.plan === 'chat_hold' || picked.name === 'chat_hold' || picked.plan === 'chat_resume_walk' || picked.name === 'chat_resume_walk'));
    if (isChatGoal) { pushJournal(world, state.lastActiveTier, nextTier, picked, why || 'chat', 'chat'); return; }
    const usedPending = Boolean(state.chatSwitchPending);
    const usedReturn = !usedPending && state.chatBreakReturnTier !== null && state.chatBreakReturnTier === nextTier;
    const isChatTagged = usedPending || usedReturn;
    state.chatSwitchPending = false;
    if (!usedPending && state.chatBreakReturnTier !== null) state.chatBreakReturnTier = null;
    if (Number.isFinite(state.lastActiveTier) && state.lastActiveTier !== nextTier) {
      if (!isChatTagged) { const hk = String(Math.floor(Math.max(0, state.gameTimeSec) / 3600)); state.tierSwitches[hk] = (state.tierSwitches[hk] || 0) + 1; }
      pushJournal(world, state.lastActiveTier, nextTier, picked, why, isChatTagged ? 'chat' : null);
    }
    state.lastActiveTier = nextTier;
  }
  function startGoal(body, world, rng, botLog, config, cfg, picked, switchWhy = '') {
    if (!picked) return;
    const tier = inferGoalTier(picked);
    state.lastPick = { tier, name: picked.name, plan: picked.plan || null, targetId: picked.targetId || null };
    if (state.goal && state.goal.name === picked.name && state.goal.targetId === picked.targetId && state.goal.plan === picked.plan && (state.step !== 'idle' || state.goal.name === 'waitAiPlan')) {
      state.goal.tier = tier; state.goal.score = picked.score; state.goal.needVal = picked.needVal;
      if (tier === 2 && !state.needCommit?.active) startNeedCommit(state, body, state.goal, world, botLog, config);
      return;
    }
    const prevTier = inferGoalTier(state.goal);
    if (tier < 5 && prevTier === 5 && state.goal) {
      if (state.sweep) cancelBuildingSweep(body, state);
      else if (state.goal.plan !== 'shelter_wait') state.resumableStep = { ...state.goal };
    }
    if (tier === 1 && prevTier !== null && prevTier >= 2) {
      if (state.goal?.targetId) {
        avoid(state, state.goal.targetId, 'fled', state.gameTimeSec, { config, botLog, botId: body.id, world });
        if ((state.projects?.planSource === 'ai' || state.aiCommitment) && (prevTier === 2 || prevTier === 4) && (state.goal.name === 'eatFood' || state.goal.name === 'drinkWater')) releaseNeedSpot(state, state.goal.name);
      }
      if (state.goal?.name === 'cureInfection' && state.goal?.buildingId) avoid(state, state.goal.buildingId, 'fled', state.gameTimeSec, { config, botLog, botId: body.id, world });
    }
    const prevActiveTier = state.lastActiveTier;
    const inPlace = INSTANT_PLANS.has(picked.plan) || picked.plan === 'fight' || picked.plan === 'rest_here' || picked.plan === 'hide_here' || picked.plan === 'shelter_wait' || picked.plan === 'helipad_wait' || picked.plan === 'squad_wait';
    const destIp = inPlace ? null : (picked.plan === 'explore' ? (picked.ip || pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, Boolean(picked.preferBuildings), state, config)) : picked.ip);
    clearGoal(body, { keepDanger: tier === 1 });
    if (picked.name === 'waitAiPlan' && state.projects?.waitLogged) { /* L3.20.12: log the wait once */ } else { if (picked.name === 'waitAiPlan') { state.projects ||= createProjectState(); state.projects.waitLogged = true; }
    if (botLog) botLog.record(world.getTime(), body.id, 'goal', `${picked.name} [T${tier}] (${picked.need} ${picked.needVal})`, { ok: true, reason: picked.name }); }
    if (!inPlace && !destIp) { if (picked.targetId) recordFailure(body, world, picked.targetId, 'unreachable', cfg, config, true, tier); if (picked.name === 'eatFood' || picked.name === 'drinkWater') releaseNeedSpot(state, picked.name); return; }
    state.goal = { ...picked, tier, ip: destIp }; state.goalStartTick = state.tickCount; state.commitLogTick = -1;
    noteNeedSpotStart(state, state.goal); // L3.20.19
    if (tier === 1 && !Number.isFinite(state.t1SinceGameSec)) state.t1SinceGameSec = state.gameTimeSec;
    if (picked.name === 'flee') { state.lastFleeGameSec = state.gameTimeSec; recordFleeStart(state, state.gameTimeSec, config); state.fleeMoveRealSec = 0; state.fleeSameTileRealSec = 0; state.fleeBestDist = null; state.fleeBestGoalDist = null; }
    if (picked.isWoodGuess) { const d = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1))); if (state.woodGuessDay !== d) { state.woodGuessDay = d; state.woodGuessCount = 0; } state.woodGuessCount += 1; }
    state.rethinkTimer = cfg.rethinkEveryGameSec;
    if (picked.plan === 'drink' || picked.plan === 'eat' || picked.plan === 'use_bandage' || picked.plan === 'use_medkit' || picked.plan === 'use_antibiotics') {
      const v = picked.plan === 'use_bandage' ? 'useBandage' : (picked.plan === 'use_medkit' ? 'useMedkit' : (picked.plan === 'use_antibiotics' ? 'useAntibiotics' : picked.plan));
      const useMk = () => (body.removeItem('medkit', 1).ok ? { ok: true, reason: 'medkit', hp: (body.hp = Math.min(body.maxHp, body.hp + 60)) } : { ok: false, reason: 'no_medkit' });
      stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex }); const res = v === 'drink' ? drink(body, world, config) : (v === 'eat' ? eat(body, world, config) : (v === 'useAntibiotics' ? useAntibiotics(body, world, config, { botLog }) : (v === 'useMedkit' ? useMk() : useBandage(body, world, config))));
      if (res.ok && (v === 'drink' || v === 'eat')) { state.lastEatDrinkHarvestSec = state.gameTimeSec; finishNeedCommitIfSatisfied(state, body, world, botLog, config); if (v === 'drink' && body.thirst < THIRST_TOP_UP_TARGET && body.hasItem('water_bottle', 1)) state.thirstTopUp = true; }
      if (botLog && v !== 'useAntibiotics') botLog.record(world.getTime(), body.id, v, 'self', res);
      clearGoal(body); state.goal = { ...picked, tier, ip: null }; return;
    }
    if (picked.plan === 'fight') { recordTierSwitch(tier, world, picked, switchWhy); equipBest(body, config, { botLog, world }); state.step = 'fighting'; body.currentAction = { type: 'fight', targetId: picked.targetId }; return; }
    if (picked.plan === 'rest_here') { recordTierSwitch(tier, world, picked, switchWhy); state.step = 'resting'; body.currentAction = { type: 'idle', resting: true, targetId: picked.targetId }; return; }
    if (picked.plan === 'hide_here') { recordTierSwitch(tier, world, picked, switchWhy); state.step = 'hiding'; body.currentAction = { type: 'idle', hiding: true, targetId: picked.targetId }; return; }
    if (picked.plan === 'shelter_wait' || picked.plan === 'helipad_wait') { recordTierSwitch(tier, world, picked, switchWhy); state.step = picked.plan === 'helipad_wait' ? 'idle' : 'sheltering'; body.currentAction = { type: 'idle', sheltering: picked.plan === 'shelter_wait', targetId: picked.targetId }; return; }
    if (picked.plan === 'squad_wait') { recordTierSwitch(tier, world, picked, switchWhy); state.step = 'squad_waiting'; body.running = false; body.currentAction = { type: 'idle', targetId: picked.targetId }; state.rethinkTimer = Math.min(cfg.rethinkEveryGameSec, 30); return; }
    if (picked.plan === 'look_around_scan') { executeLookAroundScan(state, body, world, config, picked.buildingId || picked.targetId); clearGoal(body); return; }
    const aiThirstRun = Boolean((state.projects?.planSource === 'ai' || state.aiCommitment) && tier === 2 && picked.name === 'drinkWater' && Number(body.thirst ?? 100) <= 0);
    body.running = picked.name === 'flee' || picked.plan === 'go_helipad' || picked.projectId === 'raid_army' || picked.projectId === 'raid_police' || aiThirstRun;
    const cur = body.getTile(world);
    if (cur.tx === destIp.tx && cur.tz === destIp.tz) {
      recordTierSwitch(tier, world, picked, switchWhy); executeArrivalStep(state, body, world, botLog, config, cfg, helpers);
      // L3.20.19: arrived, but the spot ended without a search or a sweep. Drop the lock and skip this spot for a while so it is not restarted every tick.
      if ((picked.name === 'eatFood' || picked.name === 'drinkWater') && Boolean(getNeedSpotLock(state, picked.name)) && !state.sweep && (!state.goal || state.step === 'idle')) rememberEmptyNeedSpot(state, picked.name, picked.targetId, destIp, state.gameTimeSec);
      return;
    }
    const mv = moveTo(body, world, destIp, { targetId: picked.targetId });
    const mvTarget = picked.targetId || `${destIp.tx},${destIp.tz}`;
    if (!mv.ok) state.lastPathFailGameSec = state.gameTimeSec;
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${destIp.tx},${destIp.tz}`, mv.ok ? mv : { ...mv, targetId: mvTarget, fromTile: cur, toTile: destIp, goal: picked.name, tier, step: 'moving', gameTimeSec: state.gameTimeSec });
    if (!mv.ok) { recordFailure(body, world, picked.targetId, mv.reason, cfg, config, true, tier); if (picked.name === 'eatFood' || picked.name === 'drinkWater') releaseNeedSpot(state, picked.name); state.lastActiveTier = prevActiveTier; clearGoal(body, { keepDanger: tier === 1 }); return; }
    recordTierSwitch(tier, world, picked, switchWhy); state.step = 'moving'; startNeedCommit(state, body, picked, world, botLog, config);
  }
  function setAiProjectPlan(ids, day = null, note = null, opts = null) {
    if (!Array.isArray(ids) || !ids.length) return false;
    if (Math.floor(Number(day)) === 1) { ids = ids.filter((x) => String(x).split(':')[0] !== 'raid_army' && !/army|armoury|barracks|watchtower/i.test(String(x).split(':')[1] || '')); if (!ids.length) return false; } // L3.20.12: no army on day 1
    state.projects ||= createProjectState();
    if (opts?.body && opts?.world) recordAbandonAvoid(state, opts.body, opts.world, ids, opts.config || null, opts.botLog || null);
    state.projects.dailyPlan = ids.map(String); state.projects.planSource = 'ai'; state.projects.aiSetDay = Number.isFinite(day) ? Math.floor(day) : null;
    const nextStance = normalizeRiskStance(opts?.stance);
    if (nextStance) state.projects.riskStance = nextStance;
    state.disengagingFromCombat = false;
    state.projects.stepCursor = 0; state.projects.skippedToday = {}; state.projects.planVersion = (Number(state.projects.planVersion) || 0) + 1; state.resumableStep = null;
    state.projects.everAiPlan = true; rememberAiMainGoal(state.projects, state.projects.dailyPlan);
    if (state.goal?.tier === 5 && state.step !== 'chat_hold') { if (state.sweep) cancelBuildingSweep(opts?.body || null, state); clearGoal(opts?.body || null, { keepDanger: state.dangerActive }); }
    if (typeof note === 'string') state.projects.aiNote = note.trim().split(/\s+/).filter(Boolean).slice(0, 15).join(' ');
    return true;
  }
  function clearSideTripEnded() { if (state.projects) { state.projects.sideTripEndedPending = false; state.projects.sideTripDoneFact = ''; } } // L3.20.14
  function setWaitFirstAiPlan(on) { state.projects ||= createProjectState(); state.projects.waitFirstAi = Boolean(on); } // L3.20.11
  function recheckPlan() { state.projects ||= createProjectState(); if (!Array.isArray(state.projects.dailyPlan) || !state.projects.dailyPlan.length) state.projects.dailyPlan = [...FALLBACK_PLAN]; state.projects.planVersion = (Number(state.projects.planVersion) || 0) + 1; state.resumableStep = null; state.rethinkTimer = 0; }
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
      else if (st.blocked) { if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', task.targetId || '-', { ok: false, reason: 'path_blocked', targetId: task.targetId || '-', fromTile: body.getTile(world), toTile: task.ip || null, goal: 'override', tier: null, step: 'override' }); body.currentAction = null; state.overrideTask = null; state.overrideMoving = false; }
      return true;
    }
    const cur = body.getTile(world);
    if (!task.ip || (cur.tx === task.ip.tx && cur.tz === task.ip.tz)) { body.clearPath(); runTask(); return true; }
    const mv = moveTo(body, world, task.ip, { targetId: task.targetId });
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', `${task.ip.tx},${task.ip.tz}`, mv.ok ? mv : { ...mv, targetId: task.targetId || `${task.ip.tx},${task.ip.tz}`, fromTile: cur, toTile: task.ip, goal: 'override', tier: null, step: 'override' });
    if (!mv.ok) { state.overrideTask = null; return true; }
    body.currentAction = { type: task.action, targetId: task.targetId || null, targetIp: task.ip }; state.overrideMoving = true; return true;
  }
  function ensureT1Active(body, world, rng, botLog, config, cfg, danger, nc = null) {
    if (!danger.inDanger || nc?.suppressDanger || state.aiCommitment || state.aiPendingTactical || body.dead || body.vault || (state.goal && state.step !== 'idle')) return;
    const p1 = pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, botLog, danger, nc);
    if (p1 && inferGoalTier(p1) === 1) startGoal(body, world, rng, botLog, config, cfg, p1, 't1_hold');
    if ((!state.goal || state.step === 'idle') && (!state.shelterStayCapped || danger.bite)) {
      state.goal = { tier: 1, name: 'hide', score: 50, need: 'danger', needVal: 0, targetId: null, ip: null, plan: 'hide_here' };
      state.step = 'hiding'; body.running = false; body.currentAction = { type: 'idle', hiding: true, targetId: null };
    }
  }
  function tick(body, world, dt, ctx = {}) {
    if (!body || body.dead || body.escaped) return;
    const { rng = null, botLog = null, config = null, gameTimeSec = null, gameSec = null } = ctx;
    if (body.vault) { body.stepMovement(world, dt, { botLog }); return; }
    const cfg = resolveBrainConfig(config); const lc = cfg.ladder;
    const stepGameSec = Number.isFinite(gameSec) ? Math.max(0, gameSec) : Math.max(0, (Number(dt) || 0) * cfg.gameSecPerRealSec);
    state.tickCount += 1; state.gameTimeSec = Number.isFinite(gameTimeSec) ? Number(gameTimeSec) : (state.gameTimeSec + stepGameSec);
    pruneAvoid(state, state.gameTimeSec);
    if (body.hunger <= cfg.criticalAt || body.thirst <= cfg.criticalAt) { if (!Number.isFinite(state.criticalSinceSec)) state.criticalSinceSec = state.gameTimeSec; } else state.criticalSinceSec = null;
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const cur = body.getTile(world); markVisited(cur.tx, cur.tz);
    const tileKey = `${cur.tx},${cur.tz}`; const tileChanged = tileKey !== state.lastTileKey;
    if (tileChanged) { state.lastTileKey = tileKey; state.sameTileGameSec = 0; } else if (state.step === 'moving') state.sameTileGameSec += stepGameSec;
    // === HELI_RUN_LOCK (L3.20.15): AI chose go_helipad -> run straight to the pad; only death or the pad ends it ===
    if (updateAiHeliRunLock(state, body, world, config)) {
      body.heliRunLock = true;
      state.aiCommitment = null; state.aiPendingTactical = null; state.overrideTask = null; state.overrideMoving = false;
      const hStep = buildHelipadStep(body, world, cur, state, config, { isBackup: false });
      if (hStep && (!state.goal || state.goal.projectId !== 'go_helipad' || state.goal.plan !== hStep.plan || (state.step !== 'moving' && hStep.plan === 'go_helipad'))) startGoal(body, world, rng, botLog, config, cfg, { ...hStep, tier: 5 }, 'heli_lock');
      if (state.step === 'moving' && state.goal?.plan === 'go_helipad') executeMovingStep(state, body, world, dt, stepGameSec, botLog, config, cfg, helpers);
      else if (state.goal?.plan === 'helipad_wait') { body.running = false; body.currentAction = { type: 'idle', targetId: state.goal.targetId || null }; }
      return;
    }
    if (tickOverride(body, world, dt, botLog, config)) return;
    if (state.step !== 'chat_resume_walk' && state.goal?.targetId && body.memory && (!body.memory.knows(state.goal.targetId) || (state.goal.plan === 'chop' && body.memory.get(state.goal.targetId)?.state === 'chopped'))) { if (state.goal.name === 'eatFood' || state.goal.name === 'drinkWater') releaseNeedSpot(state, state.goal.name); clearGoal(body); }
    if (state.step === 'moving' && state.sameTileGameSec >= 1800) {
      if (botLog) botLog.record(world.getTime(), body.id, 'stuck', `${cur.tx},${cur.tz}`, { ok: false, reason: 'stuck_30m', goal: state.goal?.name || 'idle', tier: state.goal?.tier ?? null, step: state.step, gameTimeSec: state.gameTimeSec });
      const sOpts = { config, botLog, botId: body.id, world };
      if (state.goal?.targetId) avoid(state, state.goal.targetId, 'stuck', state.gameTimeSec, sOpts);
      if (state.goal?.doorId) avoid(state, state.goal.doorId, 'stuck', state.gameTimeSec, sOpts);
      if (state.goal?.name === 'eatFood' || state.goal?.name === 'drinkWater') releaseNeedSpot(state, state.goal.name);
      clearGoal(body);
    }
    const prevHp = state.lastHp, hpDrop = prevHp !== null ? (prevHp - body.hp) : 0; state.lastHp = body.hp;
    if (!state.hpHistory) state.hpHistory = [];
    const lastHpSample = state.hpHistory[state.hpHistory.length - 1];
    if (!lastHpSample || (state.gameTimeSec - lastHpSample.sec) >= 60 || Math.abs(body.hp - lastHpSample.hp) >= 1) {
      state.hpHistory.push({ sec: state.gameTimeSec, hp: body.hp });
      while (state.hpHistory.length > 1 && (state.gameTimeSec - state.hpHistory[0].sec) > 1800) state.hpHistory.shift();
      if (state.hpHistory.length > 35) state.hpHistory.shift();
    }
    const curBiteSeq = Math.max(0, Math.floor(Number(body.lastBiteSeq || 0))), realBite = curBiteSeq !== state.seenBiteSeq; state.seenBiteSeq = curBiteSeq;
    const extDmg = hpDrop > computeExpectedPassiveDrain(body, stepGameSec, config) + 1.0;
    const bitingZ = (realBite || extDmg) && Array.isArray(ctx.zombies) ? ((body.lastBiteBy && ctx.zombies.find((z) => z && !z.dead && z.id === body.lastBiteBy)) || ctx.zombies.find((z) => z && !z.dead && Math.hypot(z.x - body.x, z.z - body.z) <= lc.gunCloseKeepFightM)) : null;
    const justBitten = Boolean(realBite || (extDmg && bitingZ));
    if (justBitten) { state.lastBittenGameSec = state.gameTimeSec; recordAiEvent(state, formatClockStamp(world.getTime?.()), `bitten by ${bitingZ?.id || body.lastBiteBy || 'zombie'} (HP ${Math.round(body.hp)})`); if (bitingZ && body.memory && !body.memory.update(bitingZ.id, { x: bitingZ.x, z: bitingZ.z, state: 'ATTACK' }, state.gameTimeSec)) body.memory.seed({ id: bitingZ.id, kind: 'zombie', x: bitingZ.x, z: bitingZ.z, state: 'ATTACK', seenAt: state.gameTimeSec }); }
    state._justBittenThisTick = justBitten;
    const indoorsRec = findIndoorsBuilding(body, world, cur);
    const indoorsBldgId = indoorsRec?.obj?.id || null;
    // === N1: SINGLE DANGER MODEL + NEED COMMIT ===
    const indoorsClosed = isIndoorsDoorClosed(world, indoorsRec);
    const gunArmed = hasGunWithAmmo(body, config);
    const effFightDistM = gunArmed ? Math.max(cfg.fightDistM, Number(getWeaponsTable(config)[getBestWeaponId(body, config)]?.rangeM ?? cfg.fightDistM)) : cfg.fightDistM;
    if (hasUsableWeapon(body, config)) resetWeaponChoiceCounters(state);
    else trackFleeShelterTime(state, state.gameTimeSec, stepGameSec, Boolean(state.goal?.name === 'flee' || state.step === 'hiding' || state.step === 'sheltering'), config);
    const danger = evaluateDanger(body, world, state, { nowSec: state.gameTimeSec, indoors: Boolean(indoorsRec), indoorsClosed, justBitten, liveZombies: ctx.zombies, effFightDistM, botLog, commit: true }, config);
    if (!danger.inDanger || state.step === 'hiding' || state.step === 'sheltering') state.disengagingFromCombat = false;
    if (danger.ended) {
      if (danger.staleStop && state.step === 'moving' && (state.fleeSameTileRealSec >= 1.5 || state.sameTileGameSec >= 900)) { const aOpts = { config, botLog, botId: body.id, world }; if (state.goal?.doorId) avoid(state, state.goal.doorId, 'timeout', state.gameTimeSec, aOpts); if (state.goal?.targetId) avoid(state, state.goal.targetId, 'timeout', state.gameTimeSec, aOpts); }
      if (state.aiCommitment && (state.aiCommitment.action === 'stay_hidden' || state.aiCommitment.action === 'flee_away')) checkAiCommitmentExit(state, body, world, cur, danger, state.gameTimeSec, config, ctx.zombies);
      const keepHideForDrink = (state.step === 'hiding' || state.step === 'sheltering') && !state.aiPendingTactical && (!state.aiCommitment || state.aiCommitment.action === 'indoor_consume') && body.thirst <= cfg.criticalAt && body.hasItem('water_bottle', 1);
      const aiMoveCommit = Boolean(state.aiCommitment && state.goal?.fromAiCommitment && ['escape_exit', 'sprint_building', 'flee_away'].includes(state.aiCommitment.action)); // L3.20.15: keep AI escape/sprint goal so it is not restarted every tick
      if (inferGoalTier(state.goal) === 1 && (!state.aiPendingTactical || danger.staleStop) && !keepHideForDrink && !aiMoveCommit) clearGoal(body);
    }
    if (!state.aiPendingTactical && (!state.aiCommitment || state.aiCommitment.action === 'indoor_consume')) {
      if (tryCriticalBottleDrink(state, body, world, cfg, botLog, config, ctx.zombies, { drinkFn: drink, onDrank: () => finishNeedCommitIfSatisfied(state, body, world, botLog, config) }) && (state.step === 'hiding' || state.step === 'sheltering')) { if (state.aiCommitment) checkAiCommitmentExit(state, body, world, cur, danger, state.gameTimeSec, config, ctx.zombies); return; }
      if ((state.step === 'hiding' || state.step === 'sheltering' || (indoorsBldgId && (body.thirst <= cfg.criticalAt || body.hunger <= cfg.criticalAt))) && tryShelterIndoorConsume(state, body, world, cur, indoorsBldgId, cfg, botLog, config)) { if (state.aiCommitment) checkAiCommitmentExit(state, body, world, cur, danger, state.gameTimeSec, config, ctx.zombies); return; }
    }
    if (state.step === 'moving' && state.goal?.tier === 2 && !state.needCommit?.active && getCriticalNeedKind(state.goal)) startNeedCommit(state, body, state.goal, world, botLog, config);
    const nc = updateNeedCommit(state, body, world, cur, { nowSec: state.gameTimeSec, stepGameSec, prevHp, justBitten, zombies: ctx.zombies, botLog }, config);
    if (nc.timedOut && (state.projects?.planSource === 'ai' || state.aiCommitment)) clearGoal(body, { keepDanger: danger.inDanger });
    const stay = updateShelterStay(state, state.gameTimeSec, stepGameSec, indoorsBldgId, indoorsClosed, world.getTime?.(), config);
    if (state.aiCommitment && checkAiCommitmentExit(state, body, world, cur, danger, state.gameTimeSec, config, ctx.zombies)) {
      const keepNeedWalk = state.goal?.name === 'eatFood' || state.goal?.name === 'drinkWater' || (state.goal?.name === 'lookAround' && state.sweep && (state.sweep.mode === 'food' || state.sweep.needName === 'eatFood' || state.sweep.needName === 'drinkWater'));
      if (!keepNeedWalk) clearGoal(body, { keepDanger: danger.inDanger }); // L3.20.19: AI commitment end must not wipe a food/water walk or sweep
    }
    if (stay.capJustHit && !state.aiCommitment && !state.aiPendingTactical && (state.step === 'sheltering' || state.step === 'hiding' || state.step === 'idle')) { if (state.step === 'sheltering' || state.step === 'hiding') clearGoal(body); state.rethinkTimer = 0; }
    if (checkFleeProgress(state, body, safeDt, tileChanged, danger.threat, world).stuck) {
      const aOpts = { config, botLog, botId: body.id, world };
      if (state.goal?.doorId) avoid(state, state.goal.doorId, 'stuck', state.gameTimeSec, aOpts);
      if (state.goal?.targetId) avoid(state, state.goal.targetId, 'stuck', state.gameTimeSec, aOpts);
      clearGoal(body, { keepDanger: true });
    }
    const curTier = inferGoalTier(state.goal);
    if ((danger.inDanger && !nc.suppressDanger && (curTier === null || curTier > 1 || (state.goal?.name === 'flee' && hasUsableWeapon(body, config)))) || nc.broke || nc.unblocked) state.rethinkTimer = 0;
    else if ((curTier === 5 || state.step === 'hiding') && (body.hunger <= cfg.criticalAt || body.thirst <= cfg.criticalAt || (body.infected && state.goal?.name !== 'cureInfection') || (body.hp <= lc.hpCriticalAt && (body.hasItem('bandage', 1) || body.hasItem('medkit', 1))))) state.rethinkTimer = 0;
    else if ((curTier === 2 || curTier === 4) && (((state.goal?.name === 'drinkWater' || state.goal?.need === 'thirst') && state.goal?.need !== 'water_bottle' && body.thirst > cfg.lowAt) || ((state.goal?.name === 'eatFood' || state.goal?.need === 'hunger') && body.hunger > cfg.lowAt) || ((state.goal?.name === 'heal' || state.goal?.need === 'hp') && body.hp >= lc.hpLowAt))) { releaseNeedSpot(state, state.goal?.name); clearGoal(body); }
    if (state.step === 'chat_resume_walk' && state.goal?.plan === 'chat_resume_walk') {
      if (danger.inDanger || body.hunger <= cfg.criticalAt || body.thirst <= cfg.criticalAt || (body.hp <= lc.hpCriticalAt && (body.hasItem('bandage', 1) || body.hasItem('medkit', 1)))) { clearGoal(body); }
      else { body.running = false; const stWalk = body.stepMovement(world, dt, { botLog }); if (stWalk.arrived || stWalk.blocked) clearGoal(body); return; }
    }
    if (state.step === 'post_action' && state.nextVerb) {
      const v = state.nextVerb; stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex });
      const useMk = () => (body.removeItem('medkit', 1).ok ? { ok: true, reason: 'medkit', hp: (body.hp = Math.min(body.maxHp, body.hp + 60)) } : { ok: false, reason: 'no_medkit' });
      const res = v === 'drink' ? drink(body, world, config) : (v === 'useBandage' ? useBandage(body, world, config) : (v === 'useMedkit' ? useMk() : (v === 'useAntibiotics' ? useAntibiotics(body, world, config, { botLog }) : eat(body, world, config))));
      if (res.ok && (v === 'drink' || v === 'eat')) { state.lastEatDrinkHarvestSec = state.gameTimeSec; if (v === 'drink' && body.thirst < THIRST_TOP_UP_TARGET && body.hasItem('water_bottle', 1)) state.thirstTopUp = true; }
      if (botLog && v !== 'useAntibiotics') botLog.record(world.getTime(), body.id, v, 'self', res);
      clearGoal(body, { keepDanger: danger.inDanger }); if (!danger.inDanger) return;
    }
    if (state.step === 'sheltering') {
      const keepWait = state.goal?.need === 'danger_wait'
        ? (!stay.capped && (isDangerClockRunning(state, state.gameTimeSec, config) || isIndoorChaseWaitActive(state, state.gameTimeSec, indoorsClosed, config, stay.isDaytime)))
        : isInShelterWindow(world, cfg, config);
      if (!keepWait) clearGoal(body);
    }
    updateProjectPlanning(body, world, state, botLog, config, { isBlacklisted });
    // === LADDER GATE ===
    state.rethinkTimer -= stepGameSec;
    const hasCritNeedNow = body.hunger <= cfg.criticalAt || body.thirst <= cfg.criticalAt || (body.hp <= lc.hpCriticalAt && body.hasItem('bandage', 1));
    const holdNc = Boolean(!state.aiCommitment && ((nc.needSuppress && curTier === 2) || (nc.weaponTripSuppress && !hasCritNeedNow)) && state.step === 'moving' && state.goal?.ip && isReachable(world, cur, state.goal.ip));
    if (!state.aiPendingTactical && !holdNc && (!state.goal || state.step === 'idle' || state.rethinkTimer <= 0 || shouldRethinkAiCommitment(state, body, world, state.gameTimeSec, ctx.zombies, config))) {
      state.rethinkTimer = cfg.rethinkEveryGameSec;
      let picked = pickGoalFromLadder(body, world, rng, cfg, state, isBlacklisted, config, visitedSet, botLog, danger, nc, ctx.zombies, ctx.squads || null, ctx.survivors || null);
      const isAiPick = Boolean(picked && (picked.fromAiCommitment || picked.aiNamedBuilding || picked.aiPickedPlace)); // L3.20.46: AI pick beats old need spot lock
      const lockedSpot = isAiPick ? null : lockedNeedSpotGoal(state, body, world, picked); // L3.20.19: same need keeps the spot chosen for this trip, even after a clear
      if (lockedSpot) picked = lockedSpot;
      const pickedTier = inferGoalTier(picked); const activeTier = inferGoalTier(state.goal);
      const wantsSwitch = !state.goal || state.step === 'idle' || pickedTier !== activeTier || picked.name !== state.goal.name || picked.plan !== state.goal.plan || (picked.targetId && picked.targetId !== state.goal.targetId);
      const keepNeedTarget = isAiPick ? false : Boolean(wantsSwitch && picked && shouldKeepCriticalNeedTarget(state, body, world, picked, cur)); // L3.20.18
      const sweepNeed = !state.sweep ? null : (state.sweep.needName || (state.sweep.mode === 'food' ? (state.needSweepName === 'drinkWater' ? 'drinkWater' : 'eatFood') : null));
      const keepNeedSweep = isAiPick ? false : Boolean(sweepNeed && picked && state.goal?.name === 'lookAround' && state.step !== 'idle' && picked.name === sweepNeed && Number(picked.tier) !== 1 && picked.plan !== 'eat' && picked.plan !== 'drink'); // L3.20.19: same-need pick must not cancel a running food/water sweep
      const blockedByCommit = keepNeedSweep || keepNeedTarget || Boolean(!isAiPick && wantsSwitch && isCommitted(state, body, cfg) && !canInterrupt(state.goal, picked));
      if (blockedByCommit && state.commitLogTick !== state.goalStartTick) {
        state.commitLogTick = state.goalStartTick;
        if (botLog) botLog.record(world.getTime(), body.id, 'commit', `hold ${state.goal?.name || 'sweep'} blocked ${picked.name} ticks=${getHeldTicks(state)}/${lc.commitMinTicks}`, { ok: true, reason: 'commit_hold' });
      }
      if (wantsSwitch && !blockedByCommit) {
        if (isAiPick) {
          if (picked.name === 'eatFood' || picked.name === 'drinkWater') releaseNeedSpot(state, picked.name);
          if (state.needCommit?.active && (state.needCommit.active.targetId !== (picked.targetId || null) || state.needCommit.active.plan !== (picked.plan || null))) state.needCommit.active = null;
        }
        const why = `${danger.inDanger ? 'dng ' : ''}${justBitten ? 'bit ' : ''}H=${Math.round(body.hunger)} T=${Math.round(body.thirst)} E=${Math.round(body.energy)} HP=${Math.round(body.hp)} st=${state.step}`;
        if (state.step === 'resting' && state.goal?.name === 'rest' && picked.name !== 'rest' && botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal.targetId || 'shelter', { ok: true, reason: 'interrupted' });
        startGoal(body, world, rng, botLog, config, cfg, picked, why);
        { const dt0 = body.getTile(world); if (isTileADoor(world, dt0.tx, dt0.tz)) stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex }); }
        ensureT1Active(body, world, rng, botLog, config, cfg, danger, nc);
        return;
      }
      if (state.goal) { state.goal.tier = pickedTier; state.goal.score = picked.score; state.goal.needVal = picked.needVal; }
    }
    if (state.step === 'fighting') executeFightStep(state, body, world, dt, ctx, cfg, helpers);
    else if (state.step === 'chopping') executeChoppingStep(state, body, world, stepGameSec, ctx, cfg, helpers);
    else if (state.step === 'building') executeBuildingStep(state, body, world, stepGameSec, ctx, cfg, helpers);
    else if (state.step === 'hiding') executeHidingStep(state, body, world, cur, botLog, config, cfg);
    else if (state.step === 'sheltering') { stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex }); clearDoorwayTile(body, world, { botIndex: state.botIndex, includeDoorPad: true }); body.running = false; body.currentAction = { type: 'idle', sheltering: true, targetId: state.goal?.targetId || null }; }
    else if (state.step === 'squad_waiting') { body.running = false; body.currentAction = { type: 'idle', targetId: state.goal?.targetId || null }; }
    else if (state.step === 'resting') {
      stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex }); clearDoorwayTile(body, world, { botIndex: state.botIndex, includeDoorPad: true }); body.running = false; body.currentAction = { type: 'idle', resting: true, targetId: state.goal?.targetId || null };
      if (indoorsBldgId && state.projects?.planSource !== 'ai') tryDepositHomeStash(body, world, indoorsBldgId, botLog);
      const res = rest(body, stepGameSec, config, { indoors: Boolean(indoorsBldgId), recoverHp: state.goal?.need === 'injury' });
      if (res.done || !res.ok) { if (botLog) botLog.record(world.getTime(), body.id, 'rest', state.goal?.targetId || 'shelter', res); clearGoal(body); }
    } else if (state.step === 'moving') { executeMovingStep(state, body, world, dt, stepGameSec, botLog, config, cfg, helpers); finishNeedCommitIfSatisfied(state, body, world, botLog, config); }
    if (state.step === 'idle') { stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex }); clearDoorwayTile(body, world, { botIndex: state.botIndex, includeDoorPad: true }); }
    ensureT1Active(body, world, rng, botLog, config, cfg, danger, nc);
  }
  function getGoal() { return state.goal ? { tier: inferGoalTier(state.goal), name: state.goal.name, plan: state.goal.plan || null, score: Math.round(state.goal.score), targetId: state.goal.targetId || null, need: state.goal.need, needVal: state.goal.needVal } : null; }
  const serialize = () => { const c = JSON.parse(JSON.stringify(state)); c.avoidList = serializeAvoidState(state); delete c._justBittenThisTick; delete c.aiPendingTactical; return c; };
  function restore(data) {
    if (!data || typeof data !== 'object') return;
    state.botIndex = Number(data.botIndex ?? 0); state.goal = data.goal ? JSON.parse(JSON.stringify(data.goal)) : null;
    if (state.goal && !Number.isFinite(state.goal.tier)) state.goal.tier = inferGoalTier(state.goal);
    state.step = String(data.step || 'idle'); state.nextVerb = data.nextVerb || null;
    state.rethinkTimer = Number(data.rethinkTimer ?? 0); state.buildTimerSec = Number(data.buildTimerSec ?? 0); state.chopTimerSec = Number(data.chopTimerSec ?? 0); state.gameTimeSec = Number(data.gameTimeSec ?? 0);
    state.overrideTask = data.overrideTask ? JSON.parse(JSON.stringify(data.overrideTask)) : null; state.overrideMoving = Boolean(data.overrideMoving);
    state.visited = Array.isArray(data.visited) ? data.visited.map(String) : []; visitedSet = new Set(state.visited);
    state.avoidList = restoreAvoidState(data.avoidList);
    state.sweptBuildings = data.sweptBuildings && typeof data.sweptBuildings === 'object' ? { ...data.sweptBuildings } : {};
    state.tierSwitches = data.tierSwitches && typeof data.tierSwitches === 'object' ? { ...data.tierSwitches } : {};
    state.lastPick = data.lastPick ? { ...data.lastPick } : null;
    state.switchJournal = Array.isArray(data.switchJournal) ? data.switchJournal.map((j) => ({ ...j })) : [];
    state.tickCount = Number.isFinite(data.tickCount) ? Math.max(0, Math.floor(data.tickCount)) : 0; state.goalStartTick = Number.isFinite(data.goalStartTick) ? Math.floor(data.goalStartTick) : null; state.commitLogTick = Number.isFinite(data.commitLogTick) ? Math.floor(data.commitLogTick) : -1;
    state.lastTileKey = String(data.lastTileKey || ''); state.sameTileGameSec = Number(data.sameTileGameSec ?? 0); state.dangerActive = data.dangerActive !== undefined ? Boolean(data.dangerActive) : (state.goal?.tier === 1);
    state.fleeMoveRealSec = Number.isFinite(data.fleeMoveRealSec) ? Number(data.fleeMoveRealSec) : 0; state.fleeSameTileRealSec = Number.isFinite(data.fleeSameTileRealSec) ? Number(data.fleeSameTileRealSec) : 0; state.fleeBestDist = Number.isFinite(data.fleeBestDist) ? Number(data.fleeBestDist) : null; state.fleeBestGoalDist = Number.isFinite(data.fleeBestGoalDist) ? Number(data.fleeBestGoalDist) : null;
    state.stepWalkSec = Number.isFinite(data.stepWalkSec) ? Number(data.stepWalkSec) : 0; state.doorStallSec = Number.isFinite(data.doorStallSec) ? Number(data.doorStallSec) : 0;
    state.resumableStep = data.resumableStep && typeof data.resumableStep === 'object' ? JSON.parse(JSON.stringify(data.resumableStep)) : null;
    state.sweep = data.sweep && typeof data.sweep === 'object' ? JSON.parse(JSON.stringify(data.sweep)) : null;
    state.shelterStayBldgId = data.shelterStayBldgId ? String(data.shelterStayBldgId) : null; state.shelterStaySec = Number.isFinite(data.shelterStaySec) ? Number(data.shelterStaySec) : 0; state.shelterNonHideSec = Number.isFinite(data.shelterNonHideSec) ? Number(data.shelterNonHideSec) : 0; state.shelterStayCapped = Boolean(data.shelterStayCapped); state.shelterCapPending = Boolean(data.shelterCapPending); state.corneredBldgId = data.corneredBldgId ? String(data.corneredBldgId) : null; state.dayWaitSec = Number.isFinite(data.dayWaitSec) ? Number(data.dayWaitSec) : 0;
    for (const k of ['lastHp', 'lastBittenGameSec', 'lastFleeGameSec', 'lastDangerSeenSec', 'lastChaseSeenSec', 'shelterStayStartSec', 'dayWaitDay', 'corneredAtSec', 't1SinceGameSec', 'lastPathFailGameSec', 'criticalSinceSec', 'lastEatDrinkHarvestSec']) state[k] = Number.isFinite(data[k]) ? Number(data[k]) : null;
    state.lastActiveTier = data.lastActiveTier === null ? null : (Number.isFinite(data.lastActiveTier) ? Number(data.lastActiveTier) : (state.goal ? state.goal.tier : null));
    state.chatSwitchPending = Boolean(data.chatSwitchPending); state.chatBreakReturnTier = Number.isFinite(data.chatBreakReturnTier) ? Number(data.chatBreakReturnTier) : null;
    state.needCommit = restoreNeedCommitState(data.needCommit); state.weaponChoice = restoreWeaponChoiceState(data.weaponChoice); state.woodGuessDay = Number.isFinite(data.woodGuessDay) ? Number(data.woodGuessDay) : null; state.woodGuessCount = Number.isFinite(data.woodGuessCount) ? Math.max(0, Math.floor(data.woodGuessCount)) : 0;
    state.projects = normalizeProjectState(data.projects);
    state.thirstTopUp = Boolean(data.thirstTopUp); state.seenBiteSeq = Math.max(0, Math.floor(Number(data.seenBiteSeq || 0))); state.disengagingFromCombat = Boolean(data.disengagingFromCombat); state.hpHistory = Array.isArray(data.hpHistory) ? data.hpHistory.slice(-35).map((s) => ({ sec: Number(s?.sec || 0), hp: Number(s?.hp ?? 100) })) : []; Object.assign(state, restoreAiDecisionState(data));
  }
  function enterChatHold(holdGoal, world = null) { pushJournal(world, state.lastActiveTier, 2.5, holdGoal || { name: 'chat_hold', plan: 'chat_hold' }, 'chat_enter', 'chat'); state.goal = holdGoal ? { ...holdGoal } : null; state.step = 'chat_hold'; state.nextVerb = null; state.rethinkTimer = 0; }
  function enterChatResumeWalk(walkGoal, body, world) {
    if (!walkGoal || !walkGoal.ip || !body || !world) return false;
    const prevT = inferGoalTier(state.goal);
    if (prevT === 5 && state.goal && state.goal.plan !== 'shelter_wait') state.resumableStep = { ...state.goal };
    const mv = moveTo(body, world, walkGoal.ip, { adjacent: true, targetId: walkGoal.targetId });
    if (!mv.ok) return false;
    pushJournal(world, state.lastActiveTier, 2.5, walkGoal, 'chat_resume_walk', 'chat');
    body.running = false; state.goal = { ...walkGoal, tier: 2.5 }; state.step = 'chat_resume_walk'; state.nextVerb = null; state.rethinkTimer = 0;
    return true;
  }
  function cancelChatResumeWalk(body) { if (state.step === 'chat_resume_walk') clearGoal(body); }
  function getResumeSnapshot() { return { goal: state.goal ? JSON.parse(JSON.stringify(state.goal)) : null, step: state.step, resumableStep: state.resumableStep ? JSON.parse(JSON.stringify(state.resumableStep)) : null }; }
  function onChatLockReleased(savedState, reason, { body = null, world = null, zombies = [], gameTimeSec = 0, config = null } = {}) {
    state.goal = null; state.step = 'idle'; state.nextVerb = null; state.rethinkTimer = 0;
    state.goalStartTick = null; state.commitLogTick = -1;
    state.chatSwitchPending = true;
    state.chatBreakReturnTier = (reason && reason !== 'end' && Number.isFinite(state.lastActiveTier)) ? state.lastActiveTier : null;
    const indoorsRec = body && world ? findIndoorsBuilding(body, world, body.getTile(world)) : null;
    const indoorsClosed = isIndoorsDoorClosed(world, indoorsRec);
    const dNow = body && world ? evaluateDanger(body, world, state, { nowSec: gameTimeSec, indoorsClosed, justBitten: false, liveZombies: zombies, commit: false }, config) : { inDanger: false };
    if (!dNow.inDanger) {
      const clockSec = Math.max(5, Number(config?.brain?.danger?.clockSec ?? 300));
      const chaseWaitSec = Math.max(clockSec, Number(config?.brain?.danger?.chaseWaitSec ?? clockSec * 4));
      state.dangerActive = false; state.t1SinceGameSec = null;
      if (!Number.isFinite(state.lastDangerSeenSec) || (gameTimeSec - state.lastDangerSeenSec) >= clockSec) state.lastDangerSeenSec = null;
      if (!Number.isFinite(state.lastChaseSeenSec) || (gameTimeSec - state.lastChaseSeenSec) >= chaseWaitSec) {
        state.lastChaseSeenSec = null; state.shelterStayStartSec = null; state.shelterStaySec = 0; state.shelterNonHideSec = 0; state.shelterStayCapped = false; state.shelterCapPending = false;
      }
      state.fleeMoveRealSec = 0; state.fleeSameTileRealSec = 0; state.fleeBestDist = null; state.fleeBestGoalDist = null;
    }
    const curVer = Number(state.projects?.planVersion ?? 0);
    const prevGoal = savedState?.goal; const prevRes = savedState?.resumableStep;
    const cand = (prevGoal && prevGoal.tier === 5 && prevGoal.plan !== 'shelter_wait' && prevGoal.plan !== 'chat_hold') ? prevGoal : prevRes;
    if (cand && cand.tier === 5 && cand.plan !== 'shelter_wait' && cand.plan !== 'chat_hold') state.resumableStep = { ...cand, planVersion: Number(cand.planVersion ?? curVer) }; // L3.20.11: keep old plan version so a step from a replaced plan is not resumed after chat
  }
  function setAiPendingTactical(meta) { state.aiPendingTactical = meta ? { ...meta } : null; }
  function applyAiTacticalDecision(body, decision, nowSec, config, world) { state.disengagingFromCombat = false; return applyAiCommitment(state, body, decision, nowSec, config, world); }
  return {
    type: 'needs', tick, queueOverride, setAiProjectPlan, recheckPlan, resetPlanToFallback: recheckPlan, notifyWave, setAiPendingTactical, applyAiTacticalDecision, getAiCommitment: () => (state.aiCommitment ? { ...state.aiCommitment } : null), getAiPendingTactical: () => (state.aiPendingTactical ? { ...state.aiPendingTactical } : null), recordAiEvent: (st, txt) => recordAiEvent(state, st, txt), recordAiFailure: (st, txt) => recordAiFailure(state, st, txt), markTriggerCooldown: (kind, nowSec) => { if (!kind) return; if (nowSec === null) { if (state.aiTriggerCooldowns) delete state.aiTriggerCooldowns[kind]; return; } (state.aiTriggerCooldowns ||= {})[kind] = Number(nowSec || 0); }, clearTriggerCooldown: (kind) => { if (kind && state.aiTriggerCooldowns) delete state.aiTriggerCooldowns[kind]; },
    enterChatHold, enterChatResumeWalk, cancelChatResumeWalk, getResumeSnapshot, onChatLockReleased,
    recordWeaponChoice: (choice, placeId, gameSec) => { recordWeaponChoiceDecision(state, choice, placeId, gameSec); state.rethinkTimer = 0; }, getWeaponChoiceState: () => JSON.parse(JSON.stringify(state.weaponChoice || createWeaponChoiceState())),
    getStep: () => state.step, getGoal, getLastPick: () => (state.lastPick ? { ...state.lastPick } : null), getNeedCommitState: () => JSON.parse(JSON.stringify(state.needCommit || createNeedCommitState())),
    setWaitFirstAiPlan, clearSideTripEnded,
    getProjectsState: () => JSON.parse(JSON.stringify(state.projects || createProjectState())),
    syncHeliRunLock: (b, w, c) => { const on = updateAiHeliRunLock(state, b, w, c); if (on && b) b.heliRunLock = true; return on; },
    getProjectsSummary: (b, w, c) => buildProjectsSummary(b, w, state, c),
    getTierSwitches: () => ({ ...state.tierSwitches }), getSwitchJournal: () => state.switchJournal.map((j) => ({ ...j })),
    getLastDangerSeenSec: () => state.lastDangerSeenSec, getT1SinceSec: () => state.t1SinceGameSec,
    getDiagnostics: () => ({ step: state.step, sameTileGameSec: state.sameTileGameSec, t1HeldSec: (inferGoalTier(state.goal) === 1 && Number.isFinite(state.t1SinceGameSec)) ? (state.gameTimeSec - state.t1SinceGameSec) : 0, lastPathFailGameSec: state.lastPathFailGameSec, criticalSinceSec: state.criticalSinceSec, lastEatDrinkHarvestSec: state.lastEatDrinkHarvestSec }),
    serialize, restore,
  };
}
