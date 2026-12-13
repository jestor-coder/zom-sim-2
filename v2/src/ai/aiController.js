// === AI_CONTROLLER ===
// Manages LLM goal decisions for ONE survivor (settings.aiBotId) at decision points only.
// Reflexes stay in code; any error/timeout/bad reply falls back silently to needsBrain.
// Zero Three.js, zero DOM, zero window. Never touches localStorage directly.

import { formatClockStamp } from '../bots/botLog.js';
import { findNearestThreatZombie } from '../bots/needsTargets.js';
import { buildObservation } from './observe.js';
import { buildGoalMenu, validateGoalReply, validateProjectPlanReply } from './goals.js';
import { buildPrompt, buildProjectPlanPrompt } from './prompt.js';
import { PROJECT_IDS } from '../bots/projects.js';
import { callProvider, testConnection } from './providers.js';
import { createAiStats, redact, summarizeObservationNeeds } from './aiStats.js';

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function stripJsonFence(text) {
  const t = String(text || '').trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return m ? m[1].trim() : t;
}

// === CREATE_AI_CONTROLLER ===
export function createAiController({
  config = null, getSettings = null, fetchImpl = null,
  nowMs = null, setTimer = null, clearTimer = null, onDecision = null,
} = {}) {
  const clockNow = typeof nowMs === 'function' ? nowMs : () => Date.now();
  const aiCfg = config?.ai || {};
  const minGapMs = Math.max(0, Number(aiCfg.minGapRealSec ?? 20) * 1000);
  const maxPerHour = Math.max(1, Math.floor(Number(aiCfg.maxCallsPerGameHour ?? 6)));
  const maxSilenceSec = Math.max(60, Number(aiCfg.maxSilenceGameMin ?? 60) * 60);
  const goalTtlSec = Math.max(30, Number(aiCfg.goalTtlGameSec ?? 600));
  const backoffBaseSec = Math.max(1, Number(aiCfg.backoffBaseSec ?? 30));
  const backoffMaxSec = Math.max(backoffBaseSec, Number(aiCfg.backoffMaxSec ?? 300));
  const decisionLogMax = Math.max(10, Math.floor(Number(aiCfg.decisionLogMax ?? 200)));
  const maxPlanCallsPerDay = Math.max(1, Math.floor(Number(config?.projects?.aiPlanCallsPerDay ?? 3)));
  const planSize = Math.max(1, Math.min(5, Math.floor(Number(config?.projects?.planSize ?? 3))));

  const stats = createAiStats(config);
  const decisions = [];
  const listeners = new Set();

  let inFlight = false;
  let lastRequestRealMs = -Infinity;
  let callGameTimes = [];
  let lastAttemptGameSec = null;
  let backoffUntilRealMs = 0;
  let consecutive429 = 0;
  let pausedStatus = null;
  let pausedLogged = false;
  let lastSettingsSig = '';
  let lastBotId = null;
  let prevGoalKey = null;
  let prevKnownZombies = new Set();
  let lastSkipKey = '';
  let lastStamp = 'D1 08:00';
  let boundBrain = null;
  let lastDawnPlanDay = 0;
  let planCallsDay = 0;
  let planCallsToday = 0;
  let pendingBigEvent = null;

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
      source: rec.source === 'ai' ? 'ai' : 'fallback',
      reason: redact(String(rec.reason || 'ok'), apiKey),
    };
    decisions.push(entry);
    if (decisions.length > decisionLogMax) decisions.shift();
    if (typeof onDecision === 'function') {
      try { onDecision({ ...entry }); } catch { /* ignore */ }
    }
  }

  function resetPauseAndBackoff() {
    pausedStatus = null;
    pausedLogged = false;
    consecutive429 = 0;
    backoffUntilRealMs = 0;
  }

  const readSettings = () => (typeof getSettings === 'function' ? (getSettings() || {}) : {});
  const makeSig = (s) => `${s.enabled ? 1 : 0}|${s.provider || ''}|${s.model || ''}|${s.aiBotId || ''}|${hashStr(String(s.apiKey || ''))}`;

  function syncSettingsSignature(s) {
    const sig = makeSig(s);
    if (lastSettingsSig && sig !== lastSettingsSig) { resetPauseAndBackoff(); lastSkipKey = ''; }
    lastSettingsSig = sig;
  }

  function bindBrainEvents(brain, botId, apiKey) {
    if (!brain || typeof brain.setAiEventHandler !== 'function' || boundBrain === brain) return;
    boundBrain = brain;
    brain.setAiEventHandler((ev) => {
      if (!ev) return;
      if (ev.status === 'applied') {
        pushDecision({ gameTime: lastStamp, gameTimeSec: ev.gameTimeSec, botId, goal: ev.goal, targetId: ev.targetId, source: 'ai', reason: 'ok' }, apiKey);
      } else if (ev.status === 'dropped') {
        stats.recordFallback(lastStamp, botId, ev.reason || 'resolve_failed', null, apiKey);
        pushDecision({ gameTime: lastStamp, gameTimeSec: ev.gameTimeSec, botId, goal: ev.goal, targetId: ev.targetId, source: 'fallback', reason: ev.reason || 'resolve_failed' }, apiKey);
      }
      emitChange();
    });
  }

  function notifyBigEvent(kind) { if (kind) pendingBigEvent = String(kind); }

  // === UPDATE ===
  function update({ bots = [], botManager = null, world = null, clock = null, gameTimeSec = null, forceProjectPlan = false } = {}) {
    const settings = readSettings();
    syncSettingsSignature(settings);

    if (!settings.enabled) { stats.setStatus('off'); return { asked: false, reason: 'disabled' }; }
    stats.markEverEnabled();

    const apiKey = typeof settings.apiKey === 'string' ? settings.apiKey.trim() : '';
    if (!apiKey || typeof fetchImpl !== 'function') {
      stats.setStatus('off');
      return { asked: false, reason: !apiKey ? 'no_api_key' : 'no_fetch' };
    }

    const list = Array.isArray(bots) ? bots : (botManager ? botManager.getBots() : []);
    if (!list.length || !world) return { asked: false, reason: 'no_bots' };
    const body = list.find((b) => b && b.id === settings.aiBotId) || list[0];
    if (!body || body.dead) return { asked: false, reason: 'bot_dead' };

    if (lastBotId !== body.id) {
      lastBotId = body.id; prevGoalKey = null; prevKnownZombies = new Set(); boundBrain = null;
    }

    const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : null;
    bindBrainEvents(brain, body.id, apiKey);

    const stamp = formatClockStamp(clock?.getTime?.() || world.getTime?.());
    lastStamp = stamp;
    const curGameSec = Number.isFinite(gameTimeSec)
      ? Number(gameTimeSec)
      : (typeof botManager?.getElapsedGameSec === 'function' ? botManager.getElapsedGameSec() : Number(clock?.getState?.()?.totalGameSeconds ?? 0));

    if (pausedStatus) { stats.setStatus(pausedStatus); return { asked: false, reason: pausedStatus }; }

    const now = clockNow();
    const curGoal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(body.id) : null;
    const brainStep = typeof brain?.getStep === 'function' ? brain.getStep() : (curGoal ? 'active' : 'idle');
    const goalKey = curGoal ? `${curGoal.name}|${curGoal.targetId || ''}|${brainStep}` : 'idle';

    const remZombies = body.memory ? body.memory.recall('zombie', body).filter((z) => z.state !== 'DEAD') : [];
    const newThreatSeen = remZombies.some((z) => !prevKnownZombies.has(z.id));
    prevKnownZombies = new Set(remZombies.map((z) => z.id));

    const fleeDistM = Number(config?.brain?.fleeDistM ?? 20);
    const freshSec = Number(config?.brain?.ladder?.threatFreshSec ?? 30);
    const threatNearby = Boolean(findNearestThreatZombie(body, fleeDistM, curGameSec, freshSec));
    const criticalAt = Number(config?.needs?.criticalAt ?? 10);
    const reflexActive = Boolean(
      (curGoal && Number.isFinite(curGoal.tier) && curGoal.tier <= 2) ||
      (threatNearby && ((curGoal && (curGoal.name === 'flee' || curGoal.name === 'hide' || curGoal.name === 'fight')) || body.fear > Number(config?.needs?.lowAt ?? 30))) ||
      body.hunger < criticalAt || body.thirst < criticalAt
    );

    if (now < backoffUntilRealMs) { prevGoalKey = goalKey; stats.setStatus('backoff'); return { asked: false, reason: 'backoff' }; }
    if (inFlight) { prevGoalKey = goalKey; stats.setStatus('waiting'); return { asked: false, reason: 'in_flight' }; }
    stats.setStatus('idle');

    const tNow = clock?.getTime?.() || world.getTime?.() || { day: 1, hour: 8 };
    const curDay = Math.max(1, Math.floor(Number(tNow.day ?? 1)));
    const curHour = Number.isFinite(tNow.hourFloat) ? tNow.hourFloat : Number(tNow.hour ?? 8);
    if (planCallsDay !== curDay) { planCallsDay = curDay; planCallsToday = 0; }
    const dawnH = Number(config?.time?.dawn ?? 6); const dayStartH = Number(config?.time?.dayStart ?? 8);
    const isDawnPlanDue = curHour >= dawnH && curHour < dayStartH && lastDawnPlanDay !== curDay;
    const wantPlan = Boolean((forceProjectPlan || isDawnPlanDue || pendingBigEvent) && planCallsToday < maxPlanCallsPerDay && typeof brain?.setAiProjectPlan === 'function');
    let trigger = null;
    if (wantPlan) trigger = forceProjectPlan ? 'dawn_plan' : (pendingBigEvent || 'dawn_plan');
    else if (prevGoalKey === null || !curGoal || brainStep === 'idle') trigger = 'idle';
    else if (newThreatSeen) trigger = 'new_threat';
    else if (lastAttemptGameSec !== null && (curGameSec - lastAttemptGameSec) >= maxSilenceSec) trigger = 'silence_timer';
    prevGoalKey = goalKey;

    if (reflexActive) return { asked: false, reason: 'reflex_active' };
    if (!trigger) return { asked: false, reason: 'no_decision_point' };

    callGameTimes = callGameTimes.filter((t) => (curGameSec - t) < 3600);
    if ((now - lastRequestRealMs) < minGapMs) {
      const sk = `gap|${Math.floor(lastRequestRealMs)}|${trigger}`;
      if (sk !== lastSkipKey) { lastSkipKey = sk; stats.addLog('SKIPPED', stamp, body.id, `min_gap trigger=${trigger}`, apiKey); emitChange(); }
      return { asked: false, reason: 'min_gap' };
    }
    if (callGameTimes.length >= maxPerHour) {
      const sk = `cap|${Math.floor(curGameSec / 600)}|${trigger}`;
      if (sk !== lastSkipKey) { lastSkipKey = sk; stats.addLog('SKIPPED', stamp, body.id, `hourly_cap=${maxPerHour} trigger=${trigger}`, apiKey); emitChange(); }
      return { asked: false, reason: 'hourly_cap' };
    }

    const projSum = typeof botManager?.getBotProjects === 'function' ? botManager.getBotProjects(body.id)?.aiLine : null;
    const obs = buildObservation(body, world, clock, config, { currentGoal: curGoal, projectsSummary: projSum });
    const isPlanReq = wantPlan;
    const prompt = isPlanReq ? buildProjectPlanPrompt(obs, PROJECT_IDS) : buildPrompt(obs, buildGoalMenu(obs, config));
    if (isPlanReq) { planCallsToday += 1; if (trigger === 'dawn_plan') lastDawnPlanDay = curDay; pendingBigEvent = null; }
    const needsCtx = summarizeObservationNeeds(obs);

    inFlight = true;
    lastRequestRealMs = now;
    lastAttemptGameSec = curGameSec;
    lastSkipKey = '';
    callGameTimes.push(curGameSec);
    stats.recordSent(stamp, body.id, trigger, apiKey, needsCtx);
    const promptRec = stats.recordPromptSent(stamp, body.id, trigger, prompt, apiKey);
    emitChange();

    const req = { botId: body.id, provider: settings.provider, model: settings.model, apiKey };
    callProvider({
      provider: req.provider, model: req.model, apiKey: req.apiKey, prompt,
      config, fetchImpl, nowMs: clockNow, setTimer, clearTimer,
    }).then((res) => {
      inFlight = false;
      const replyStamp = formatClockStamp(clock?.getTime?.() || world.getTime?.());
      lastStamp = replyStamp;
      const replyGameSec = Number.isFinite(gameTimeSec) ? curGameSec : typeof botManager?.getElapsedGameSec === 'function'
        ? botManager.getElapsedGameSec()
        : Number(clock?.getState?.()?.totalGameSeconds ?? curGameSec);
      const goalNow = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(body.id) : null;

      if (!res || !res.ok) {
        const reason = res?.reason || 'network_error';
        stats.recordPromptReply(promptRec, `ERROR: ${reason}`, req.apiKey);
        stats.recordFallback(replyStamp, body.id, reason, res, req.apiKey, needsCtx);
        pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: goalNow?.name || null, targetId: goalNow?.targetId || null, source: 'fallback', reason }, req.apiKey);
        if (reason === 'rate_limited') {
          consecutive429 += 1;
          const expWait = Math.min(backoffMaxSec, backoffBaseSec * (2 ** (consecutive429 - 1)));
          backoffUntilRealMs = clockNow() + Math.max(expWait, Number(res?.retryAfterSec) || 0) * 1000;
          stats.setStatus('backoff');
        } else if (reason === 'out_of_credits' || reason === 'auth_failed') {
          pausedStatus = reason === 'out_of_credits' ? 'paused_credits' : 'paused_auth';
          stats.setStatus(pausedStatus);
          if (!pausedLogged) { pausedLogged = true; stats.addLog('PAUSED', replyStamp, body.id, reason, req.apiKey); }
        } else {
          stats.setStatus('idle');
        }
        emitChange();
        return;
      }

      consecutive429 = 0;
      backoffUntilRealMs = 0;

      stats.recordPromptReply(promptRec, res.text || '', req.apiKey);
      const freshObs = buildObservation(body, world, clock, config, { currentGoal: goalNow });
      const replyNeedsCtx = summarizeObservationNeeds(freshObs) || needsCtx;
      const cleaned = stripJsonFence(res.text);
      const targetBrain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : brain;
      if (isPlanReq) {
        const pChk = validateProjectPlanReply(cleaned, planSize);
        if (!pChk.ok) {
          stats.recordFallback(replyStamp, body.id, pChk.reason || 'bad_json', res, req.apiKey, replyNeedsCtx);
          pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: null, source: 'fallback', reason: pChk.reason || 'bad_json' }, req.apiKey);
          stats.setStatus('idle'); emitChange(); return;
        }
        const planStr = pChk.plan.join('>');
        stats.recordOk(replyStamp, body.id, 'projectPlan', planStr, res, req.apiKey, replyNeedsCtx);
        stats.setStatus('idle');
        if (targetBrain && typeof targetBrain.setAiProjectPlan === 'function') targetBrain.setAiProjectPlan(pChk.plan, curDay);
        pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: planStr, source: 'ai', reason: 'ok' }, req.apiKey);
        emitChange(); return;
      }
      const check = validateGoalReply(cleaned, buildGoalMenu(freshObs, config));
      if (!check.ok) {
        stats.recordFallback(replyStamp, body.id, check.reason || 'bad_json', res, req.apiKey, replyNeedsCtx);
        pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: goalNow?.name || null, targetId: goalNow?.targetId || null, source: 'fallback', reason: check.reason || 'bad_json' }, req.apiKey);
        stats.setStatus('idle'); emitChange(); return;
      }
      stats.recordOk(replyStamp, body.id, check.goal, check.targetId, res, req.apiKey, replyNeedsCtx);
      stats.setStatus('idle');
      if (targetBrain && typeof targetBrain.setAiGoal === 'function') {
        bindBrainEvents(targetBrain, body.id, req.apiKey);
        targetBrain.setAiGoal({ goal: check.goal, targetId: check.targetId, queuedGameSec: replyGameSec, expiresGameSec: replyGameSec + goalTtlSec });
      }
      emitChange();
    });

    return { asked: true, trigger };
  }

  function runTestConnection(settingsOverride = null) {
    const s = settingsOverride ? { ...readSettings(), ...settingsOverride } : readSettings();
    const key = typeof s.apiKey === 'string' ? s.apiKey.trim() : '';
    return testConnection(s, config, fetchImpl, { nowMs: clockNow, setTimer, clearTimer }).then((res) => {
      stats.recordTestCall(res, key);
      if (res.ok) { resetPauseAndBackoff(); stats.setStatus(s.enabled ? 'idle' : 'off'); }
      emitChange();
      return { ...res, message: redact(res.message, key), reason: redact(res.reason, key) };
    });
  }

  function notifySettingsChanged() {
    const s = readSettings();
    resetPauseAndBackoff();
    lastSkipKey = '';
    lastSettingsSig = makeSig(s);
    if (s.enabled) stats.markEverEnabled();
    stats.setStatus(s.enabled && s.apiKey ? 'idle' : 'off');
    emitChange();
  }

  function resetAfterLoad({ bots = [], botManager = null, clock = null } = {}) {
    inFlight = false;
    boundBrain = null;
    lastRequestRealMs = clockNow();
    const s = readSettings();
    const list = Array.isArray(bots) ? bots : (botManager ? botManager.getBots() : []);
    const body = list.find((b) => b && b.id === s.aiBotId) || list[0] || null;
    if (body) {
      lastBotId = body.id;
      const g = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(body.id) : null;
      const br = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : null;
      const stp = typeof br?.getStep === 'function' ? br.getStep() : (g ? 'active' : 'idle');
      prevGoalKey = g ? `${g.name}|${g.targetId || ''}|${stp}` : 'idle';
      const remZ = body.memory ? body.memory.recall('zombie', body).filter((z) => z.state !== 'DEAD') : [];
      prevKnownZombies = new Set(remZ.map((z) => z.id));
    } else {
      prevGoalKey = 'idle';
      prevKnownZombies = new Set();
    }
    lastAttemptGameSec = typeof botManager?.getElapsedGameSec === 'function'
      ? botManager.getElapsedGameSec()
      : Number(clock?.getState?.()?.totalGameSeconds ?? 0);
  }

  return {
    update, notifyBigEvent, runTestConnection, notifySettingsChanged, resetAfterLoad,
    getStats: () => stats.getSnapshot(),
    getChangeSeq: () => stats.getChangeSeq(),
    getDecisionLog: () => decisions.map((d) => ({ ...d })),
    formatDebugText: () => stats.formatAiDebug(readSettings(), config),
    isInFlight: () => inFlight,
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
