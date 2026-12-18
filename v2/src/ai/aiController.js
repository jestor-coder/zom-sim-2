// === AI_CONTROLLER ===
// Manages per-bot LLM daily project plan decisions (bot1..bot4) at dawn & big events ONLY.
// Legacy per-goal setAiGoal MENU path is disabled. T1-T4 and reflexes stay in code.
// Zero Three.js, zero DOM, zero window. Never touches localStorage directly.

import { formatClockStamp } from '../bots/botLog.js';
import { findNearestThreatZombie } from '../bots/targetFinders.js';
import { resolveDangerConfig } from '../bots/dangerModel.js';
import { buildObservation } from './observe.js';
import { validateProjectPlanReply } from './goals.js';
import { buildProjectPlanPrompt } from './prompt.js';
import { PROJECT_IDS, computeForecast, evaluateProjects } from '../bots/projects.js';
import { callProvider, testConnection } from './providers.js';
import { createAiStats, redact, summarizeObservationNeeds } from './aiStats.js';
import { createReplanTracker, pollReplanTriggers, computeNightInfo, isBarricadeThrottled } from './replanTriggers.js';
import { normalizePerBotSettings, stripJsonFence } from './chatAi.js';
import { isAiHelipadAllowed, resolveEndgameConfig } from '../endgame/helicopter.js';
import { applySafeAiDrops } from './aiDrop.js';
const PLAN_SYSTEM_RULES = 'Reply with a single JSON object {"plan":["id1","id2"],"drop":[],"note":"<max 15 words>"} and nothing else.';
function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// === CREATE_AI_CONTROLLER ===
export function createAiController({
  config = null, getSettings = null, fetchImpl = null,
  nowMs = null, setTimer = null, clearTimer = null, onDecision = null,
} = {}) {
  const clockNow = typeof nowMs === 'function' ? nowMs : () => Date.now();
  const aiCfg = config?.ai || {};
  const minGapMs = Math.max(0, Number(aiCfg.minGapRealSec ?? 20) * 1000);
  const backoffBaseSec = Math.max(1, Number(aiCfg.backoffBaseSec ?? 30));
  const backoffMaxSec = Math.max(backoffBaseSec, Number(aiCfg.backoffMaxSec ?? 300));
  const decisionLogMax = Math.max(10, Math.floor(Number(aiCfg.decisionLogMax ?? 200)));
  const maxEventCallsPerDay = Math.max(0, Math.floor(Number(config?.projects?.aiEventCallsPerDay ?? config?.projects?.aiPlanCallsPerDay ?? 2)));
  const teamCallsPerDayCap = Math.max(1, Math.floor(Number(config?.social?.aiCallsPerDayCap ?? 40)));
  const maxPlanLen = 4;
  let teamCallsDay = 0; let teamCallsToday = 0; let chatCapLoggedDay = 0;
  const replanCooldownSec = Math.max(60, Number(aiCfg.replanCooldownGameSec ?? config?.projects?.replanCooldownGameSec ?? 7200));
  const triggerIdCooldownSec = 14400;
  const stats = createAiStats(config);
  const decisions = [];
  const listeners = new Set();
  const botStates = new Map();
  let lastStamp = 'D1 08:00', lastGameSec = 0, lastNightInfo = { isNightWin: false, nightKey: 1, throttleKey: 'D1' };
  const deadBotIds = new Set(); const lastProviderSendMs = new Map();
  function getBotState(botId) {
    let bs = botStates.get(botId);
    if (!bs) {
      bs = {
        inFlight: false, lastRequestRealMs: -Infinity, backoffUntilRealMs: 0, consecutive429: 0,
        pausedStatus: null, pausedLogged: false, lastSettingsSig: '', lastSkipKey: '',
        lastDawnPlanDay: 0, lastHeliWakeDay: 0, eventCallsDay: 0, eventCallsToday: 0, pendingBigEvent: null, pendingBigFact: '', pendingBigMeta: null,
        lastBarricadeBrokenSec: -Infinity, lastBarricadeBrokenNightKey: null, barricadeThrottleLoggedKey: null,
        lastMiddayReplanSec: -Infinity, triggerLastFiredSec: {}, replanTracker: createReplanTracker(),
        trackDay: 0, dayStartHp: 100, dayStartKills: 0, bittenToday: false, bittenYesterday: false, prevHp: null,
        yesterdaySummary: 'none',
      };
      botStates.set(botId, bs);
    }
    return bs;
  }
  function logBarricadeThrottledOnce(bs, botId, stamp, nInfo, apiKey = '') {
    const key = nInfo?.throttleKey || 'D1';
    if (bs.barricadeThrottleLoggedKey === key) return;
    bs.barricadeThrottleLoggedKey = key;
    stats.addLog('THROTTLED', stamp, botId, 'barricade_broken throttled', apiKey);
    emitChange();
  }
  function emitChange() {
    const snap = stats.getSnapshot();
    for (const fn of [...listeners]) { try { fn(snap); } catch { /* ignore */ } }
  }
  function pushDecision(rec, apiKey = '') {
    const entry = {
      gameTime: String(rec.gameTime || lastStamp),
      gameTimeSec: Number.isFinite(rec.gameTimeSec) ? Math.round(Number(rec.gameTimeSec)) : 0,
      botId: String(rec.botId || '-'),
      goal: rec.goal ? String(rec.goal) : null,
      targetId: rec.targetId ? String(rec.targetId) : null,
      ...(rec.note ? { note: redact(String(rec.note), apiKey) } : {}),
      source: rec.source === 'ai' ? 'ai' : 'fallback',
      reason: redact(String(rec.reason || 'ok'), apiKey),
    };
    decisions.push(entry);
    if (decisions.length > decisionLogMax) decisions.shift();
    if (typeof onDecision === 'function') { try { onDecision({ ...entry }); } catch { /* ignore */ } }
  }
  function resetBotPause(bs) { bs.pausedStatus = null; bs.pausedLogged = false; bs.consecutive429 = 0; bs.backoffUntilRealMs = 0; }
  function applyErrorState(bs, reason, res, stamp, botId, apiKey) {
    if (reason === 'rate_limited') {
      bs.consecutive429 += 1;
      const expW = Math.min(backoffMaxSec, backoffBaseSec * (2 ** (bs.consecutive429 - 1)));
      bs.backoffUntilRealMs = clockNow() + Math.max(expW, Number(res?.retryAfterSec) || 0) * 1000;
    } else if (reason === 'out_of_credits' || reason === 'auth_failed') {
      bs.pausedStatus = reason === 'out_of_credits' ? 'paused_credits' : 'paused_auth';
      if (!bs.pausedLogged) { bs.pausedLogged = true; stats.addLog('PAUSED', stamp, botId, reason, apiKey); }
    }
  }
  const readSettings = () => (typeof getSettings === 'function' ? (getSettings() || {}) : {});
  const makeSig = (s) => `${s.enabled ? 1 : 0}|${s.provider || ''}|${s.model || ''}|${hashStr(String(s.apiKey || ''))}`;
  function syncBotSig(bs, bSet) {
    const sig = makeSig(bSet);
    if (bs.lastSettingsSig && sig !== bs.lastSettingsSig) { resetBotPause(bs); bs.lastSkipKey = ''; }
    bs.lastSettingsSig = sig;
  }
  function refreshAggregateStatus(botMap) {
    const enabledIds = Object.entries(botMap).filter(([, s]) => s && s.enabled && s.apiKey).map(([id]) => id);
    if (!enabledIds.length) { stats.setStatus('off'); return; }
    const activeStates = enabledIds.map((id) => getBotState(id));
    if (activeStates.some((bs) => bs.inFlight)) { stats.setStatus('waiting'); return; }
    if (activeStates.every((bs) => bs.pausedStatus === 'paused_credits')) { stats.setStatus('paused_credits'); return; }
    if (activeStates.every((bs) => bs.pausedStatus === 'paused_auth')) { stats.setStatus('paused_auth'); return; }
    if (activeStates.some((bs) => bs.pausedStatus)) { stats.setStatus(activeStates.find((bs) => bs.pausedStatus).pausedStatus); return; }
    const now = clockNow();
    if (activeStates.some((bs) => now < bs.backoffUntilRealMs)) { stats.setStatus('backoff'); return; }
    stats.setStatus('idle');
  }
  function updateYesterdayTracker(bs, body, brain, world, botManager, curDay) {
    const recentBite = botManager?.botLog?.getEntries?.(15)?.some((e) => e && e.action === 'bite' && String(e.target || '').startsWith(body.id));
    if (bs.prevHp !== null && body.hp < bs.prevHp - 0.5 && (recentBite || (body.hunger > 0 && body.thirst > 0 && !body.infected))) bs.bittenToday = true;
    bs.prevHp = body.hp;
    const killsNow = Number(botManager?.botLog?.getCombatStats?.()?.killsByBot?.[body.id] || 0);
    if (bs.trackDay === 0) {
      bs.bittenYesterday = bs.bittenToday; bs.trackDay = curDay; bs.dayStartHp = Math.round(body.hp); bs.dayStartKills = killsNow; bs.bittenToday = false;
      return;
    }
    if (curDay > bs.trackDay) {
      const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null;
      const ev = evaluateProjects(body, world, { gameTimeSec: botManager?.getElapsedGameSec?.() || 0, visited: [] }, config);
      const prevPlan = Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length ? ps.dailyPlan : [];
      const finished = prevPlan.filter((id) => ev.byId.get(id)?.done);
      const hpDelta = Math.round(body.hp) - bs.dayStartHp;
      const killsDelta = Math.max(0, killsNow - bs.dayStartKills);
      bs.yesterdaySummary = `plan=${prevPlan.join('>') || 'none'} finished=${finished.join(',') || 'none'} hp_delta=${hpDelta >= 0 ? `+${hpDelta}` : hpDelta} kills=${killsDelta} bitten=${bs.bittenToday ? 'yes' : 'no'}`;
      bs.bittenYesterday = Boolean(bs.bittenToday); bs.trackDay = curDay; bs.dayStartHp = Math.round(body.hp); bs.dayStartKills = killsNow; bs.bittenToday = false;
    }
  }
  function notifyBigEvent(kind, targetBotId = null, fact = '', meta = null) {
    if (!kind) return;
    const ev = String(kind);
    const cleanFact = String(fact || '').trim();
    const botMap = normalizePerBotSettings(readSettings(), config);
    const setFor = (id) => {
      const bs = getBotState(id);
      if (deadBotIds.has(id)) return false;
      if (ev === 'barricade_broken' && (bs.pendingBigEvent === 'barricade_broken' || isBarricadeThrottled(bs, lastGameSec, lastNightInfo))) { logBarricadeThrottledOnce(bs, id, lastStamp, lastNightInfo, botMap[id]?.apiKey || ''); return false; }
      if (ev === 'chased_unarmed' ? bs.inFlight : Boolean(bs.pendingBigEvent)) return false;
      bs.pendingBigEvent = ev; bs.pendingBigFact = cleanFact; bs.pendingBigMeta = meta || null; return true;
    };
    if (targetBotId) { setFor(targetBotId); return; }
    for (const id of Object.keys(botMap)) setFor(id);
  }

  // === UPDATE (loops over all enabled bots; daily plan calls only) ===
  function update({ bots = [], botManager = null, world = null, clock = null, gameTimeSec = null, forceProjectPlan = false, zombies = null } = {}) {
    const rawSettings = readSettings();
    const botMap = normalizePerBotSettings(rawSettings, config);
    const list = Array.isArray(bots) ? bots : (botManager ? botManager.getBots() : []);
    const stamp = formatClockStamp(clock?.getTime?.() || world?.getTime?.());
    lastStamp = stamp;
    const curGameSec = Number.isFinite(gameTimeSec) ? Number(gameTimeSec) : (typeof botManager?.getElapsedGameSec === 'function' ? botManager.getElapsedGameSec() : Number(clock?.getState?.()?.totalGameSeconds ?? 0));
    const tNow = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8 };
    const curDay = Math.max(1, Math.floor(Number(tNow.day ?? 1)));
    if (teamCallsDay !== curDay) { teamCallsDay = curDay; teamCallsToday = 0; }
    lastGameSec = curGameSec; lastNightInfo = computeNightInfo(tNow, config); deadBotIds.clear(); for (const b of list) if (b && (b.dead || b.escaped)) deadBotIds.add(b.id);
    pollReplanTriggers({
      list, world, botManager, clock, config, botMap, curGameSec, curDay, tNow,
      getBotState, notifyBigEvent, hasFetch: typeof fetchImpl === 'function',
      maxEventCallsPerDay, replanCooldownSec, triggerIdCooldownSec, zombies, teamCallsToday, teamCallsPerDayCap,
    });

    const anyEnabled = Object.values(botMap).some((s) => Boolean(s?.enabled));
    if (!anyEnabled) { stats.setStatus('off'); return { asked: false, reason: 'disabled' }; }
    stats.markEverEnabled();
    if (!list.length || !world) return { asked: false, reason: 'no_bots' };
    if (typeof fetchImpl !== 'function') { stats.setStatus('off'); return { asked: false, reason: 'no_fetch' }; }
    const curHour = Number.isFinite(tNow.hourFloat) ? tNow.hourFloat : Number(tNow.hour ?? 8);
    const dawnH = Number(config?.time?.dawn ?? 6);
    const dCfg = resolveDangerConfig(config);
    const criticalAt = Number(config?.needs?.criticalAt ?? 10);
    const now = clockNow();

    let askedAny = false;
    let lastTrigger = null;
    let lastReason = 'no_decision_point';

    for (const body of list) {
      if (!body || body.dead || body.escaped) continue;
      const bSet = botMap[body.id];
      if (!bSet || !bSet.enabled) continue;
      const bs = getBotState(body.id);
      syncBotSig(bs, bSet);

      const apiKey = bSet.apiKey;
      if (!apiKey) { lastReason = 'no_api_key'; continue; }
      const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : null;
      updateYesterdayTracker(bs, body, brain, world, botManager, curDay);

      if (bs.pausedStatus) { lastReason = bs.pausedStatus; continue; }
      if (now < bs.backoffUntilRealMs) { lastReason = 'backoff'; continue; }
      if (bs.inFlight) { lastReason = 'in_flight'; continue; }

      if (bs.eventCallsDay !== curDay) { bs.eventCallsDay = curDay; bs.eventCallsToday = 0; }
      const curGoal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(body.id) : null;
      const threatNearby = Boolean(findNearestThreatZombie(body, dCfg.chaseEnterM, curGameSec, dCfg.clockSec));
      const isHeliWakeDue = Boolean(isAiHelipadAllowed(tNow, config) && bs.lastHeliWakeDay !== curDay);
      const isWeaponChoicePending = bs.pendingBigEvent === 'chased_unarmed';
      const reflexActive = (isWeaponChoicePending || isHeliWakeDue)
        ? false
        : Boolean((curGoal && Number.isFinite(curGoal.tier) && curGoal.tier >= 1 && curGoal.tier <= 4) || threatNearby || body.hunger <= criticalAt || body.thirst <= criticalAt || body.energy <= criticalAt);
      if (reflexActive) { lastReason = 'reflex_active'; continue; }
      if (bs.pendingBigEvent === 'barricade_broken' && isBarricadeThrottled(bs, curGameSec, lastNightInfo)) {
        bs.pendingBigEvent = null; bs.pendingBigFact = ''; bs.pendingBigMeta = null;
        logBarricadeThrottledOnce(bs, body.id, stamp, lastNightInfo, apiKey);
      }
      // N3 / L9 / Task 2: dawn call is always reserved & never blocked by daily event cap
      const isDawnPlanDue = curHour >= dawnH && bs.lastDawnPlanDay !== curDay;
      const trigger = forceProjectPlan ? 'dawn_plan' : (isHeliWakeDue ? 'helipad_window' : (isWeaponChoicePending ? 'chased_unarmed' : (isDawnPlanDue ? 'dawn_plan' : bs.pendingBigEvent)));
      if (!trigger) continue;
      const isReservedDawn = (trigger === 'dawn_plan' && bs.lastDawnPlanDay !== curDay) || trigger === 'helipad_window', isWcPriority = trigger === 'chased_unarmed';
      if (!isReservedDawn && (isWcPriority ? (teamCallsToday >= teamCallsPerDayCap) : (bs.eventCallsToday >= maxEventCallsPerDay))) {
        if (bs.pendingBigEvent === trigger) { bs.pendingBigEvent = null; bs.pendingBigFact = ''; bs.pendingBigMeta = null; }
        const sk = `daycap|${curDay}|${trigger}`; if (sk !== bs.lastSkipKey) { bs.lastSkipKey = sk; stats.addLog('SKIPPED', stamp, body.id, `daily_cap=${maxEventCallsPerDay} trigger=${trigger}`, apiKey); emitChange(); }
        lastReason = 'daily_cap'; continue;
      }
      if ((now - bs.lastRequestRealMs) < minGapMs) {
        const sk = `gap|${Math.floor(bs.lastRequestRealMs)}|${trigger}`; if (sk !== bs.lastSkipKey) { bs.lastSkipKey = sk; stats.addLog('SKIPPED', stamp, body.id, `min_gap trigger=${trigger}`, apiKey); emitChange(); }
        lastReason = 'min_gap'; continue;
      }
      const provKey = String(bSet.provider || 'groq');
      if (provKey === 'groq' && (now - (lastProviderSendMs.get(provKey) ?? -Infinity)) < 1800) { lastReason = 'provider_stagger'; continue; }
      if (typeof brain?.setAiProjectPlan !== 'function') continue;
      const brainState = typeof brain.serialize === 'function' ? brain.serialize() : { gameTimeSec: curGameSec, visited: [], projects: brain.getProjectsState?.() };
      const fc = computeForecast(body, world, brainState, config);
      const ev = evaluateProjects(body, world, brainState, config, { forecast: fc, checkFeasibility: true });
      const isWcCall = trigger === 'chased_unarmed';
      const wcPlace = isWcCall ? (bs.pendingBigMeta?.weaponChoicePlace || null) : null;
      const wcFact = isWcCall ? String(bs.pendingBigFact || '') : '';
      const changedFact = trigger === 'helipad_window' ? `Day ${resolveEndgameConfig(config).day} extraction window open — go_helipad now!` : ((trigger === 'dawn_plan' || isWcCall) ? '' : String(bs.pendingBigFact || ''));
      const extras = typeof botManager?.getSocialSystem?.()?.getPromptExtras === 'function' ? botManager.getSocialSystem().getPromptExtras(body.id, curDay) : {};
      const prompt = buildProjectPlanPrompt({ body, world, clock, brainState, config, forecast: fc, projectsEval: ev, bots: list, bittenToday: bs.bittenToday, bittenYesterday: bs.bittenYesterday, yesterday: bs.yesterdaySummary, lastNote: brainState?.projects?.aiNote || '', ...extras, ...(changedFact ? { changedFact } : {}), ...(wcFact ? { weaponChoiceFact: wcFact, weaponChoicePlace: wcPlace } : {}) }, PROJECT_IDS);
      const obs = buildObservation(body, world, clock, config, { currentGoal: curGoal });
      const needsCtx = summarizeObservationNeeds(obs);
      if (trigger === 'helipad_window') bs.lastHeliWakeDay = curDay; else if (isReservedDawn) bs.lastDawnPlanDay = curDay; else if (!isWcPriority) bs.eventCallsToday += 1;
      teamCallsToday += 1; lastProviderSendMs.set(provKey, now);
      if (trigger === 'barricade_broken') { bs.lastBarricadeBrokenSec = curGameSec; if (lastNightInfo.isNightWin) bs.lastBarricadeBrokenNightKey = lastNightInfo.nightKey; }
      if (bs.pendingBigEvent === trigger) { bs.pendingBigEvent = null; bs.pendingBigFact = ''; bs.pendingBigMeta = null; }
      bs.inFlight = true;
      bs.lastRequestRealMs = now;
      bs.lastSkipKey = '';
      stats.recordSent(stamp, body.id, trigger, apiKey, needsCtx);
      const promptRec = stats.recordPromptSent(stamp, body.id, trigger, prompt, apiKey);
      askedAny = true; lastTrigger = trigger;

      const req = { botId: body.id, provider: bSet.provider, model: bSet.model, apiKey };
      callProvider({
        provider: req.provider, model: req.model, apiKey: req.apiKey, prompt,
        systemPrompt: PLAN_SYSTEM_RULES, maxTokens: Math.max(180, Number(aiCfg.maxTokens ?? 180)),
        config, fetchImpl, nowMs: clockNow, setTimer, clearTimer,
      }).then((res) => {
        bs.inFlight = false;
        const replyStamp = formatClockStamp(clock?.getTime?.() || world.getTime?.());
        lastStamp = replyStamp;
        const replyGameSec = Number.isFinite(gameTimeSec) ? curGameSec : (typeof botManager?.getElapsedGameSec === 'function' ? botManager.getElapsedGameSec() : Number(clock?.getState?.()?.totalGameSeconds ?? curGameSec));

        if (!res || !res.ok) {
          if (trigger === 'helipad_window') bs.lastHeliWakeDay = 0; const reason = redact(res?.reason || 'network_error', req.apiKey);
          stats.recordPromptReply(promptRec, `ERROR: ${reason}`, req.apiKey);
          stats.recordFallback(replyStamp, body.id, reason, res, req.apiKey, needsCtx, trigger);
          pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: null, source: 'fallback', reason }, req.apiKey);
          applyErrorState(bs, reason, res, replyStamp, body.id, req.apiKey);
          refreshAggregateStatus(normalizePerBotSettings(readSettings(), config));
          emitChange();
          return;
        }

        bs.consecutive429 = 0; bs.backoffUntilRealMs = 0;
        stats.recordPromptReply(promptRec, res.text || '', req.apiKey);
        const cleaned = stripJsonFence(res.text);
        const allowHeli = isAiHelipadAllowed(clock?.getTime?.() || world.getTime?.() || tNow, config);
        const allowedPlanIds = (isWcCall || allowHeli) ? [...PROJECT_IDS, ...(isWcCall ? ['get_weapon'] : []), ...(allowHeli ? ['go_helipad'] : [])] : null;
        const pChk = validateProjectPlanReply(cleaned, maxPlanLen, allowedPlanIds);
        if (!pChk.ok) {
          if (isWcCall && typeof brain?.recordWeaponChoice === 'function') brain.recordWeaponChoice('flee', null, replyGameSec);
          stats.recordFallback(replyStamp, body.id, pChk.reason || 'bad_json', res, req.apiKey, needsCtx, trigger);
          pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: null, source: 'fallback', reason: pChk.reason || 'bad_json' }, req.apiKey);
          refreshAggregateStatus(normalizePerBotSettings(readSettings(), config));
          emitChange();
          return;
        }
        const planStr = pChk.plan.join('>');
        const safeNote = redact(pChk.note || '', req.apiKey);
        stats.recordOk(replyStamp, body.id, 'projectPlan', planStr, res, req.apiKey, needsCtx, trigger);
        const targetBrain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : brain;
        if (isWcCall && targetBrain && typeof targetBrain.recordWeaponChoice === 'function') {
          const choseWeapon = pChk.plan.includes('get_weapon');
          targetBrain.recordWeaponChoice(choseWeapon ? 'get_weapon' : 'flee', choseWeapon ? (pChk.weaponPlaceId || wcPlace) : null, replyGameSec);
        }
        if (Array.isArray(pChk.drop) && pChk.drop.length && !body.dead) applySafeAiDrops(body, world, pChk.drop, botManager?.botLog || null, config);
        if (targetBrain && typeof targetBrain.setAiProjectPlan === 'function') targetBrain.setAiProjectPlan(pChk.plan, curDay, safeNote);
        pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: planStr, note: safeNote, source: 'ai', reason: 'ok', data: { drop: Array.isArray(pChk.drop) ? pChk.drop : null, weaponChoice: isWcCall ? (pChk.plan.includes('get_weapon') ? (pChk.weaponPlaceId || wcPlace) : 'flee') : null } }, req.apiKey);
        refreshAggregateStatus(normalizePerBotSettings(readSettings(), config));
        emitChange();
      });
    }

    refreshAggregateStatus(botMap);
    if (askedAny) emitChange();
    return askedAny ? { asked: true, trigger: lastTrigger } : { asked: false, reason: lastReason };
  }
  function runTestConnection(settingsOverride = null) {
    const raw = readSettings();
    const map = normalizePerBotSettings(raw, config);
    const firstKey = Object.keys(map)[0] || 'bot1';
    const baseSet = settingsOverride?.botId && map[settingsOverride.botId] ? map[settingsOverride.botId] : (map[firstKey] || {});
    const s = settingsOverride ? { ...baseSet, ...settingsOverride } : baseSet;
    const key = typeof s.apiKey === 'string' ? s.apiKey.trim() : '';
    return testConnection(s, config, fetchImpl, { nowMs: clockNow, setTimer, clearTimer }).then((res) => {
      stats.recordTestCall(res, key);
      if (res.ok) {
        const tid = settingsOverride?.botId || settingsOverride?.aiBotId || firstKey;
        if (botStates.has(tid)) resetBotPause(botStates.get(tid));
        refreshAggregateStatus(normalizePerBotSettings(readSettings(), config));
      }
      emitChange();
      return { ...res, message: redact(res.message, key), reason: redact(res.reason, key) };
    });
  }
  function notifySettingsChanged() {
    const botMap = normalizePerBotSettings(readSettings(), config);
    for (const [id, bSet] of Object.entries(botMap)) {
      const bs = getBotState(id);
      resetBotPause(bs); bs.lastSkipKey = ''; bs.lastSettingsSig = makeSig(bSet);
      if (bSet.enabled) stats.markEverEnabled();
    }
    refreshAggregateStatus(botMap);
    emitChange();
  }
  function resetAfterLoad({ bots = null, botManager = null, clock = null } = {}) {
    const now = clockNow(), curDay = Math.max(1, Math.floor(Number(clock?.getTime?.()?.day ?? 0)));
    const ids = new Set([...botStates.keys(), ...(Array.isArray(bots) ? bots.filter(Boolean).map((b) => b.id) : [])]);
    for (const bid of ids) { const bs = getBotState(bid), ps = botManager?.getBotBrain?.(bid)?.getProjectsState?.() || null; bs.inFlight = false; bs.lastRequestRealMs = now; bs.prevHp = null; if (Number.isFinite(ps?.aiSetDay)) bs.lastDawnPlanDay = ps.aiSetDay; bs.lastHeliWakeDay = (ps?.aiSetDay === curDay && ps?.dailyPlan?.includes('go_helipad')) ? curDay : 0; }
  }
  // === REQUEST_SOCIAL_CALL (Step B: per-bot chat/meeting/vote/diary under 40/day team cap) ===
  function requestSocialCall({ botId, kind = 'chat', prompt = '', systemPrompt = '', maxTokens = 110, clock = null, world = null } = {}) {
    const syncThen = (v) => ({ then(fn) { const r = typeof fn === 'function' ? fn(v) : v; return (r && typeof r.then === 'function') ? r : syncThen(r); } });
    const syncFail = (reason, extra = {}) => syncThen({ ok: false, reason, usedAi: false, ...extra });
    const botMap = normalizePerBotSettings(readSettings(), config);
    const bSet = botMap[botId];
    if (!bSet || !bSet.enabled || !bSet.apiKey || typeof fetchImpl !== 'function') return syncFail('ai_off');
    stats.markEverEnabled();
    const bs = getBotState(botId); syncBotSig(bs, bSet);
    const now = clockNow();
    if (bs.pausedStatus) return syncFail(bs.pausedStatus);
    if (now < bs.backoffUntilRealMs) return syncFail('backoff');
    const tNow = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const curDay = Math.max(1, Math.floor(Number(tNow.day ?? 1)));
    const stamp = formatClockStamp(tNow);
    if (teamCallsDay !== curDay) { teamCallsDay = curDay; teamCallsToday = 0; }
    if (teamCallsToday >= teamCallsPerDayCap) {
      if (chatCapLoggedDay !== curDay) { chatCapLoggedDay = curDay; stats.addLog('SKIPPED', stamp, botId, 'chat_cap', bSet.apiKey); emitChange(); }
      return syncFail('chat_cap', { capped: true });
    }
    teamCallsToday += 1; bs.lastSocialRealMs = now;
    stats.recordSent(stamp, botId, kind, bSet.apiKey, '');
    const promptRec = stats.recordPromptSent(stamp, botId, kind, prompt, bSet.apiKey);
    emitChange();
    return callProvider({ provider: bSet.provider, model: bSet.model, apiKey: bSet.apiKey, prompt, systemPrompt, maxTokens, config, fetchImpl, nowMs: clockNow, setTimer, clearTimer }).then((res) => {
      const rStamp = formatClockStamp(clock?.getTime?.() || world?.getTime?.() || tNow);
      if (!res || !res.ok) {
        const reason = redact(res?.reason || 'network_error', bSet.apiKey);
        stats.recordPromptReply(promptRec, `ERROR: ${reason}`, bSet.apiKey);
        stats.recordFallback(rStamp, botId, reason, res, bSet.apiKey, '', kind);
        applyErrorState(bs, reason, res, rStamp, botId, bSet.apiKey);
        refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange();
        return { ok: false, reason, usedAi: true, apiKey: bSet.apiKey };
      }
      bs.consecutive429 = 0; bs.backoffUntilRealMs = 0;
      stats.recordPromptReply(promptRec, res.text || '', bSet.apiKey);
      let reported = false;
      return {
        ok: true, text: res.text || '', usedAi: true, apiKey: bSet.apiKey,
        reportOk: (label = kind) => { if (reported) return; reported = true; stats.recordOk(rStamp, botId, kind, label, res, bSet.apiKey, '', kind); refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange(); },
        reportValidationFail: (reason = 'bad_json') => { if (reported) return; reported = true; stats.recordFallback(rStamp, botId, reason, res, bSet.apiKey, '', kind); refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange(); },
      };
    });
  }
  return {
    update, notifyBigEvent, requestSocialCall, runTestConnection, notifySettingsChanged, resetAfterLoad,
    getTeamCallsToday: () => ({ day: teamCallsDay, count: teamCallsToday, cap: teamCallsPerDayCap }),
    getStats: () => stats.getSnapshot(), getChangeSeq: () => stats.getChangeSeq(), getDecisionLog: () => decisions.map((d) => ({ ...d })),
    formatDebugText: () => stats.formatAiDebug(readSettings(), config),
    isInFlight: () => [...botStates.values()].some((bs) => bs.inFlight),
    onChange(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
  };
}
