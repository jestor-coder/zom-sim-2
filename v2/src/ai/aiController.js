// === AI_CONTROLLER ===
// Per-bot LLM dawn plans, event replans, tactical survival decisions & social calls
// under an independent per-bot daily budget (40/bot/day, last 8 reserved for survival/tactical).
// Zero Three.js, zero DOM, zero window. Never touches localStorage directly.

import { formatClockStamp } from '../bots/botLog.js';
import { findNearestThreatZombie } from '../bots/targetFinders.js';
import { getZombiesForWorld } from '../bots/combat.js';
import { resolveDangerConfig } from '../bots/dangerModel.js';
import { resolveAiDecisionConfig, detectTacticalTrigger, validateTacticalReply, isTacticalReplyStale } from '../bots/aiDecision.js';
import { buildObservation } from './observe.js';
import { validateProjectPlanReply } from './goals.js';
import { buildProjectPlanPrompt, buildTacticalPrompt } from './prompt.js';
import { PROJECT_IDS, computeForecast, evaluateProjects } from '../bots/projects.js';
import { hasUsableWeapon } from '../bots/equip.js';
import { callProvider, testConnection } from './providers.js';
import { createAiStats, redact, summarizeObservationNeeds } from './aiStats.js';
import { createReplanTracker, pollReplanTriggers, computeNightInfo, isBarricadeThrottled, isUrgentReplanId } from './replanTriggers.js';
import { normalizePerBotSettings, stripJsonFence } from './chatAi.js';
import { isAiHelipadAllowed, resolveEndgameConfig } from '../endgame/helicopter.js';
import { applySafeAiDrops } from './aiDrop.js';

const PLAN_SYSTEM_RULES = 'Reply with a single JSON object {"plan":["id1","id2"],"stance":"cautious|normal|bold","drop":[],"note":"<max 15 words>"} and nothing else.';
const TACTICAL_SYSTEM_RULES = 'Reply with a single JSON object {"action":"<id>","target":"<optional_id>","note":"<max 15 words>"} and nothing else.';
function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export function createAiController({
  config = null, getSettings = null, fetchImpl = null,
  nowMs = null, setTimer = null, clearTimer = null, onDecision = null,
} = {}) {
  const clockNow = typeof nowMs === 'function' ? nowMs : () => Date.now();
  const aiCfg = config?.ai || {};
  const decCfg = resolveAiDecisionConfig(config);
  const minGapMs = Math.max(0, Number(aiCfg.minGapRealSec ?? 20) * 1000);
  const firstPlanRetryMinGapMs = Math.max(0, Number(aiCfg.firstPlanRetryMinGapSec ?? 5) * 1000); // L3.20.13
  const tacGapMs = Math.max(0, decCfg.tacticalMinGapRealSec * 1000);
  const backoffBaseSec = Math.max(1, Number(aiCfg.backoffBaseSec ?? 30));
  const backoffMaxSec = Math.max(backoffBaseSec, Number(aiCfg.backoffMaxSec ?? 300));
  const decisionLogMax = Math.max(10, Math.floor(Number(aiCfg.decisionLogMax ?? 200)));
  const callsPerBotPerDay = decCfg.callsPerBotPerDay;
  const socialCapPerBot = decCfg.socialCapPerBot;
  const survivalReserveCalls = decCfg.survivalReserveCalls;
  const maxPlanLen = 4;
  const replanCooldownSec = Math.max(60, Number(aiCfg.replanCooldownGameSec ?? config?.projects?.replanCooldownGameSec ?? 7200));
  const triggerIdCooldownSec = 14400;
  const stats = createAiStats(config);
  const decisions = []; const listeners = new Set(); const botStates = new Map();
  let lastStamp = 'D1 08:00', lastGameSec = 0, lastNightInfo = { isNightWin: false, nightKey: 1, throttleKey: 'D1' };
  const deadBotIds = new Set(); const lastProviderSendMs = new Map();

  function getBotState(botId) {
    let bs = botStates.get(botId);
    if (!bs) {
      bs = {
        inFlight: false, lastRequestRealMs: -Infinity, lastTacticalRealMs: -Infinity, backoffUntilRealMs: 0, consecutive429: 0,
        pausedStatus: null, pausedLogged: false, lastSettingsSig: '', lastSkipKey: '',
        lastDawnPlanDay: 0, lastHeliWakeDay: 0, botCallsDay: 0, botCallsToday: 0, socialCapLoggedDay: 0,
        pendingBigEvent: null, pendingBigFact: '', pendingBigMeta: null, pendingBigPriority: null,
        lastBarricadeBrokenSec: -Infinity, lastBarricadeBrokenNightKey: null, barricadeThrottleLoggedKey: null,
        lastMiddayReplanSec: -Infinity, triggerLastFiredSec: {}, replanTracker: createReplanTracker(),
        lineCross: { water: false, food: false, unarmedNight: false }, // L3.20.14
        trackDay: 0, dayStartHp: 100, dayStartKills: 0, bittenToday: false, bittenYesterday: false, seenBiteSeq: 0, yesterdaySummary: 'none',
      };
      botStates.set(botId, bs);
    }
    return bs;
  }
  const syncBotDay = (bs, curDay) => { if (bs.botCallsDay !== curDay) { bs.botCallsDay = curDay; bs.botCallsToday = 0; } };
  function logBarricadeThrottledOnce(bs, botId, stamp, nInfo, apiKey = '') {
    const key = nInfo?.throttleKey || 'D1';
    if (bs.barricadeThrottleLoggedKey === key) return;
    bs.barricadeThrottleLoggedKey = key;
    stats.addLog('THROTTLED', stamp, botId, 'barricade_broken throttled', apiKey); emitChange();
  }
  function emitChange() { const snap = stats.getSnapshot(); for (const fn of [...listeners]) { try { fn(snap); } catch { /* ignore */ } } }
  function pushDecision(rec, apiKey = '') {
    const entry = {
      gameTime: String(rec.gameTime || lastStamp), gameTimeSec: Number.isFinite(rec.gameTimeSec) ? Math.round(Number(rec.gameTimeSec)) : 0,
      botId: String(rec.botId || '-'), goal: rec.goal ? String(rec.goal) : null, targetId: rec.targetId ? String(rec.targetId) : null,
      ...(rec.note ? { note: redact(String(rec.note), apiKey) } : {}),
      source: rec.source === 'ai' ? 'ai' : 'fallback', reason: redact(String(rec.reason || 'ok'), apiKey),
    };
    decisions.push(entry); if (decisions.length > decisionLogMax) decisions.shift();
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
  function syncBotSig(bs, bSet) { const sig = makeSig(bSet); if (bs.lastSettingsSig && sig !== bs.lastSettingsSig) { resetBotPause(bs); bs.lastSkipKey = ''; } bs.lastSettingsSig = sig; }
  function refreshAggregateStatus(botMap) {
    const enabledIds = Object.entries(botMap).filter(([, s]) => s && s.enabled && s.apiKey).map(([id]) => id);
    if (!enabledIds.length) { stats.setStatus('off'); return; }
    const activeStates = enabledIds.map((id) => getBotState(id));
    if (activeStates.some((bs) => bs.inFlight)) { stats.setStatus('waiting'); return; }
    if (activeStates.every((bs) => bs.pausedStatus === 'paused_credits')) { stats.setStatus('paused_credits'); return; }
    if (activeStates.every((bs) => bs.pausedStatus === 'paused_auth')) { stats.setStatus('paused_auth'); return; }
    if (activeStates.some((bs) => bs.pausedStatus)) { stats.setStatus(activeStates.find((bs) => bs.pausedStatus).pausedStatus); return; }
    const now = clockNow();
    stats.setStatus(activeStates.some((bs) => now < bs.backoffUntilRealMs) ? 'backoff' : 'idle');
  }
  function updateYesterdayTracker(bs, body, brain, world, botManager, curDay) {
    const biteSeq = Math.max(0, Math.floor(Number(body.lastBiteSeq || 0)));
    if (biteSeq > bs.seenBiteSeq) { bs.bittenToday = true; bs.seenBiteSeq = biteSeq; }
    const killsNow = Number(botManager?.botLog?.getCombatStats?.()?.killsByBot?.[body.id] || 0);
    if (bs.trackDay === 0) { bs.bittenYesterday = bs.bittenToday; bs.trackDay = curDay; bs.dayStartHp = Math.round(body.hp); bs.dayStartKills = killsNow; bs.bittenToday = false; return; }
    if (curDay > bs.trackDay) {
      const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null;
      const ev = evaluateProjects(body, world, { gameTimeSec: botManager?.getElapsedGameSec?.() || 0, visited: [] }, config);
      const prevPlan = Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length ? ps.dailyPlan : [];
      const finished = prevPlan.filter((id) => ev.byId.get(id)?.done);
      const hpDelta = Math.round(body.hp) - bs.dayStartHp; const killsDelta = Math.max(0, killsNow - bs.dayStartKills);
      bs.yesterdaySummary = `plan=${prevPlan.join('>') || 'none'} finished=${finished.join(',') || 'none'} hp_delta=${hpDelta >= 0 ? `+${hpDelta}` : hpDelta} kills=${killsDelta} bitten=${bs.bittenToday ? 'yes' : 'no'}`;
      bs.bittenYesterday = bs.bittenToday; bs.trackDay = curDay; bs.dayStartHp = Math.round(body.hp); bs.dayStartKills = killsNow; bs.bittenToday = false;
    }
  }
  function notifyBigEvent(kind, targetBotId = null, fact = '', meta = null) {
    if (!kind) return;
    const ev = String(kind); const cleanFact = String(fact || '').trim();
    const incomingPriority = (meta?.priority === 'urgent' || isUrgentReplanId(ev)) ? 'urgent' : 'routine';
    const botMap = normalizePerBotSettings(readSettings(), config);
    const setFor = (id) => {
      const bs = getBotState(id);
      if (deadBotIds.has(id)) return false;
      if (ev === 'barricade_broken' && (bs.pendingBigEvent === 'barricade_broken' || isBarricadeThrottled(bs, lastGameSec, lastNightInfo))) { logBarricadeThrottledOnce(bs, id, lastStamp, lastNightInfo, botMap[id]?.apiKey || ''); return false; }
      const curPri = bs.pendingBigEvent ? (bs.pendingBigPriority || 'routine') : null;
      if (incomingPriority === 'routine') {
        if (curPri === 'urgent') return false;
        if (ev === 'chased_unarmed' ? bs.inFlight : Boolean(bs.pendingBigEvent)) return false;
      } else if (curPri === 'urgent') {
        if (!(ev === 'hp_band_35' && bs.pendingBigEvent === 'hp_band_60')) return false;
      }
      bs.pendingBigEvent = ev; bs.pendingBigFact = cleanFact; bs.pendingBigMeta = meta || null; bs.pendingBigPriority = incomingPriority; return true;
    };
    if (targetBotId) { setFor(targetBotId); return; }
    for (const id of Object.keys(botMap)) setFor(id);
  }

  function dispatchTacticalCall({ body, brain, bSet, bs, trig, world, clock, botManager, curGameSec, stamp, now, zombies }) {
    const apiKey = bSet.apiKey;
    const brainState = typeof brain.serialize === 'function' ? brain.serialize() : { gameTimeSec: curGameSec, visited: [] };
    const squadFact = botManager?.getSocialSystem?.()?.getPromptExtras?.(body.id)?.squadFact || null;
    const prompt = buildTacticalPrompt({ body, world, clock, brainState, config, trigger: trig, zombies, bots: botManager?.getBots?.() || [], squadFact });
    const reqMeta = { triggerKind: trig.triggerKind, biteSeqAtSend: Math.max(0, Math.floor(Number(body.lastBiteSeq || 0))), sentGameSec: curGameSec };
    const allowedActions = (trig.options || []).map((o) => o.id);
    bs.botCallsToday += 1; bs.inFlight = true; bs.lastTacticalRealMs = now; bs.lastSkipKey = '';
    lastProviderSendMs.set(String(bSet.provider || 'groq'), now);
    if (typeof brain.markTriggerCooldown === 'function') brain.markTriggerCooldown(trig.triggerKind, curGameSec);
    if (typeof brain.setAiPendingTactical === 'function') brain.setAiPendingTactical(reqMeta);
    stats.recordSent(stamp, body.id, trig.triggerKind, apiKey, '');
    const promptRec = stats.recordPromptSent(stamp, body.id, trig.triggerKind, prompt, apiKey);

    callProvider({ provider: bSet.provider, model: bSet.model, apiKey, prompt, systemPrompt: TACTICAL_SYSTEM_RULES, maxTokens: decCfg.tacticalMaxTokens, config, fetchImpl, nowMs: clockNow, setTimer, clearTimer }).then((res) => {
      bs.inFlight = false;
      const targetBrain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : brain;
      if (targetBrain && typeof targetBrain.setAiPendingTactical === 'function') targetBrain.setAiPendingTactical(null);
      const replyStamp = formatClockStamp(clock?.getTime?.() || world.getTime?.()); lastStamp = replyStamp;
      const rawReplySec = typeof botManager?.getElapsedGameSec === 'function' ? botManager.getElapsedGameSec() : Number(clock?.getState?.()?.totalGameSeconds ?? curGameSec);
      const replyGameSec = Math.max(curGameSec, Number.isFinite(rawReplySec) ? rawReplySec : curGameSec);
      const finishFb = (reason, targetId = null) => {
        stats.recordFallback(replyStamp, body.id, reason, res, apiKey, '', trig.triggerKind);
        pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'tactical', targetId, source: 'fallback', reason }, apiKey);
        refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange();
      };
      if (!res || !res.ok) {
        const reason = redact(res?.reason || 'network_error', apiKey);
        if (targetBrain && typeof targetBrain.clearTriggerCooldown === 'function') targetBrain.clearTriggerCooldown(trig.triggerKind);
        if (reason !== 'rate_limited') {
          bs.lastTacticalRealMs = -Infinity;
          lastProviderSendMs.delete(String(bSet.provider || 'groq'));
        }
        stats.recordPromptReply(promptRec, `ERROR: ${reason}`, apiKey); applyErrorState(bs, reason, res, replyStamp, body.id, apiKey);
        finishFb(reason); return;
      }
      bs.consecutive429 = 0; bs.backoffUntilRealMs = 0; stats.recordPromptReply(promptRec, res.text || '', apiKey);
      const chk = validateTacticalReply(stripJsonFence(res.text), allowedActions);
      if (!chk.ok) { if (targetBrain && typeof targetBrain.markTriggerCooldown === 'function') targetBrain.markTriggerCooldown(trig.triggerKind, replyGameSec - Math.max(0, decCfg.tacticalCooldownGameSec - decCfg.tacticalRejectCooldownGameSec)); finishFb(chk.reason || 'bad_json'); return; }
      const curBs = typeof targetBrain?.serialize === 'function' ? targetBrain.serialize() : brainState;
      const liveZNow = getZombiesForWorld(world);
      if (isTacticalReplyStale(body, curBs, reqMeta, replyGameSec, liveZNow.length ? liveZNow : zombies, config, world)) {
        if (targetBrain && typeof targetBrain.clearTriggerCooldown === 'function') targetBrain.clearTriggerCooldown(trig.triggerKind);
        bs.lastTacticalRealMs = -Infinity;
        lastProviderSendMs.delete(String(bSet.provider || 'groq'));
        finishFb('stale_reply', chk.action); return;
      }
      const safeNote = redact(chk.note || '', apiKey);
      const label = chk.target ? `${chk.action}:${chk.target}` : chk.action;
      stats.recordOk(replyStamp, body.id, 'tactical', label, res, apiKey, '', trig.triggerKind);
      if (targetBrain && typeof targetBrain.applyAiTacticalDecision === 'function') targetBrain.applyAiTacticalDecision(body, { action: chk.action, target: chk.target, note: safeNote, triggerKind: trig.triggerKind }, replyGameSec, config, world);
      pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'tactical', targetId: label, note: safeNote, source: 'ai', reason: 'ok' }, apiKey);
      refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange();
    });
  }


  // === L3.20.14 CHOICE MOMENTS ===
  // Fresh AI choice when a side trip ends, or when water/food drops under 1 day, or unarmed within 2 h of dusk.
  // Each line crossing fires once; flags reset when the line is crossed back.
  function peekChoiceMoment(bs, body, brain, world, brainState, tNow, curDay) {
    const ps = brainState?.projects || (typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null);
    const fc = computeForecast(body, world, brainState, config);
    const lc = bs.lineCross;
    const waterLow = Number(fc.waterDays) < 1.0; const foodLow = Number(fc.foodDays) < 1.0;
    if (!waterLow) lc.water = false;
    if (!foodLow) lc.food = false;
    const hr = Number.isFinite(tNow?.hourFloat) ? tNow.hourFloat : Number(tNow?.hour ?? 8);
    const duskH = Number(config?.time?.dusk ?? 18);
    const nearNight = hr >= duskH - 2 && hr < duskH;
    const unarmed = !hasUsableWeaponSafe(body);
    if (!nearNight || !unarmed) lc.unarmedNight = false;
    if (ps?.sideTripEndedPending) return { id: 'side_trip_done', fact: String(ps.sideTripDoneFact || 'side trip done') };
    if (waterLow && !lc.water) return { id: 'water_low', fact: `water ${Number(fc.waterDays).toFixed(1)} days left` };
    if (foodLow && !lc.food) return { id: 'food_low', fact: `food ${Number(fc.foodDays).toFixed(1)} days left` };
    if (nearNight && unarmed && !lc.unarmedNight) return { id: 'unarmed_night_near', fact: `unarmed, ${Math.max(0, duskH - hr).toFixed(1)} h to dusk` };
    return null;
  }
  function hasUsableWeaponSafe(body) { try { return hasUsableWeapon(body, config); } catch { return false; } }
  function commitChoiceMoment(bs, body, brain, trigger, sentFact = '') {
    if (trigger === 'water_low') bs.lineCross.water = true;
    else if (trigger === 'food_low') bs.lineCross.food = true;
    else if (trigger === 'unarmed_night_near') bs.lineCross.unarmedNight = true;
    else if (trigger === 'need_low') { const f = String(sentFact || bs.pendingBigFact || ''); if (/^water /.test(f)) bs.lineCross.water = true; if (/^food /.test(f)) bs.lineCross.food = true; }
    else if (trigger === 'side_trip_done') {
      const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null;
      if (ps && typeof brain.clearSideTripEnded === 'function') brain.clearSideTripEnded();
    }
  }

  let botManager = null; // L3.20.11
  function update({ bots = [], botManager: botManagerArg = null, world = null, clock = null, gameTimeSec = null, forceProjectPlan = false, zombies = null } = {}) {
    botManager = botManagerArg;    const botMap = normalizePerBotSettings(readSettings(), config);
    const list = Array.isArray(bots) ? bots : (botManager ? botManager.getBots() : []);
    const stamp = formatClockStamp(clock?.getTime?.() || world?.getTime?.()); lastStamp = stamp;
    const curGameSec = Number.isFinite(gameTimeSec) ? Number(gameTimeSec) : (typeof botManager?.getElapsedGameSec === 'function' ? botManager.getElapsedGameSec() : Number(clock?.getState?.()?.totalGameSeconds ?? 0));
    const tNow = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8 };
    const curDay = Math.max(1, Math.floor(Number(tNow.day ?? 1)));
    lastGameSec = curGameSec; lastNightInfo = computeNightInfo(tNow, config);
    deadBotIds.clear(); for (const b of list) if (b && (b.dead || b.escaped)) deadBotIds.add(b.id);
    pollReplanTriggers({
      list, world, botManager, clock, config, botMap, curGameSec, curDay, tNow,
      getBotState, notifyBigEvent, hasFetch: typeof fetchImpl === 'function', callsPerBotPerDay, replanCooldownSec, triggerIdCooldownSec, zombies,
    });
    if (!Object.values(botMap).some((s) => Boolean(s?.enabled))) { stats.setStatus('off'); return { asked: false, reason: 'disabled' }; }
    stats.markEverEnabled();
    if (!list.length || !world) return { asked: false, reason: 'no_bots' };
    if (typeof fetchImpl !== 'function') { stats.setStatus('off'); return { asked: false, reason: 'no_fetch' }; }
    const curHour = Number.isFinite(tNow.hourFloat) ? tNow.hourFloat : Number(tNow.hour ?? 8);
    const dawnH = Number(config?.time?.dawn ?? 6); const dCfg = resolveDangerConfig(config);
    const criticalAt = Number(config?.needs?.criticalAt ?? 10); const now = clockNow();

    let askedAny = false; let lastTrigger = null; let lastReason = 'no_decision_point';
    for (const body of list) {
      if (!body || body.dead || body.escaped) continue;
      const bSet = botMap[body.id]; if (!bSet || !bSet.enabled) continue;
      const bs = getBotState(body.id); syncBotSig(bs, bSet); syncBotDay(bs, curDay);
      const apiKey = bSet.apiKey; if (!apiKey) { lastReason = 'no_api_key'; continue; }
      const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : null;
      updateYesterdayTracker(bs, body, brain, world, botManager, curDay);
      if (bs.pausedStatus) { lastReason = bs.pausedStatus; continue; }
      if (now < bs.backoffUntilRealMs) { lastReason = 'backoff'; continue; }
      if (bs.inFlight) { lastReason = 'in_flight'; continue; }

      const provKey = String(bSet.provider || 'groq');
      const brainState = typeof brain?.serialize === 'function' ? brain.serialize() : { gameTimeSec: curGameSec, visited: [], projects: brain?.getProjectsState?.() };
      const tacTrig = (!forceProjectPlan && brain && typeof brain.applyAiTacticalDecision === 'function')
        ? detectTacticalTrigger(body, world, brainState, { nowSec: curGameSec, zombies, skipUnarmedStalled: bs.pendingBigEvent === 'chased_unarmed' }, config) : null;
      if (tacTrig) {
        if (bs.botCallsToday >= callsPerBotPerDay) {
          const sk = `daycap|${curDay}|${tacTrig.triggerKind}`; if (sk !== bs.lastSkipKey) { bs.lastSkipKey = sk; stats.addLog('SKIPPED', stamp, body.id, `daily_cap=${callsPerBotPerDay} trigger=${tacTrig.triggerKind}`, apiKey); emitChange(); }
          lastReason = 'daily_cap'; continue;
        }
        if ((now - bs.lastTacticalRealMs) < tacGapMs) { lastReason = 'min_gap'; continue; }
        if (provKey === 'groq' && (now - (lastProviderSendMs.get(provKey) ?? -Infinity)) < 1800) { lastReason = 'provider_stagger'; continue; }
        dispatchTacticalCall({ body, brain, bSet, bs, trig: tacTrig, world, clock, botManager, curGameSec, stamp, now, zombies });
        askedAny = true; lastTrigger = tacTrig.triggerKind; continue;
      }

      const curGoal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(body.id) : null;
      const threatNearby = Boolean(findNearestThreatZombie(body, dCfg.chaseEnterM, curGameSec, dCfg.clockSec));
      const isHeliWakeDue = Boolean(isAiHelipadAllowed(tNow, config) && bs.lastHeliWakeDay !== curDay);
      const isWeaponChoicePending = bs.pendingBigEvent === 'chased_unarmed';
      const isUrgentPending = Boolean(bs.pendingBigEvent && bs.pendingBigPriority === 'urgent');
      const isCritFoodWater = body.hunger <= criticalAt || body.thirst <= criticalAt;
      const reflexActive = (isWeaponChoicePending || isHeliWakeDue || isUrgentPending) ? false // L3.20.42: urgent rethink lane bypasses reflex hold
        : (isCritFoodWater ? Boolean(threatNearby || curGoal?.tier === 1) : Boolean((curGoal && curGoal.name !== 'chat_hold' && Number.isFinite(curGoal.tier) && curGoal.tier >= 1 && curGoal.tier <= 4) || threatNearby || body.energy <= criticalAt));
      if (reflexActive) { lastReason = 'reflex_active'; continue; }
      if (bs.pendingBigEvent === 'barricade_broken' && isBarricadeThrottled(bs, curGameSec, lastNightInfo)) {
        bs.pendingBigEvent = null; bs.pendingBigFact = ''; bs.pendingBigMeta = null; bs.pendingBigPriority = null; logBarricadeThrottledOnce(bs, body.id, stamp, lastNightInfo, apiKey);
      }
      const isDawnPlanDue = curHour >= dawnH && bs.lastDawnPlanDay !== curDay;
      if (bs.pendingBigEvent === 'need_low' && ((bs.lineCross.water && /^water /.test(bs.pendingBigFact)) || (bs.lineCross.food && /^food /.test(bs.pendingBigFact)))) { bs.pendingBigEvent = null; bs.pendingBigFact = ''; bs.pendingBigMeta = null; bs.pendingBigPriority = null; } // L3.20.14: one ask per line crossing
      let trigger = forceProjectPlan ? 'dawn_plan' : (isHeliWakeDue ? 'helipad_window' : (isUrgentPending ? bs.pendingBigEvent : (isWeaponChoicePending ? 'chased_unarmed' : (isDawnPlanDue ? 'dawn_plan' : bs.pendingBigEvent))));
      let choiceFact = '';
      if (!trigger) { const ch = peekChoiceMoment(bs, body, brain, world, brainState, tNow, curDay); if (ch) { trigger = ch.id; choiceFact = ch.fact; } } // L3.20.14
      if (!trigger) continue;
      const isReservedDawn = (trigger === 'dawn_plan' && bs.lastDawnPlanDay !== curDay) || trigger === 'helipad_window';
      if (bs.botCallsToday >= callsPerBotPerDay && trigger !== 'hp_band_35') { // L3.20.42: hp_band_35 preserves hp_low cap exemption
        if (bs.pendingBigEvent === trigger) { bs.pendingBigEvent = null; bs.pendingBigFact = ''; bs.pendingBigMeta = null; bs.pendingBigPriority = null; }
        const sk = `daycap|${curDay}|${trigger}`; if (sk !== bs.lastSkipKey) { bs.lastSkipKey = sk; stats.addLog('SKIPPED', stamp, body.id, `daily_cap=${callsPerBotPerDay} trigger=${trigger}`, apiKey); emitChange(); }
        lastReason = 'daily_cap'; continue;
      }
      const gapMs = trigger === 'hp_band_35' ? 0 : (isUrgentPending ? tacGapMs : ((trigger === 'dawn_plan' && waitingFirstPlan(body.id)) ? firstPlanRetryMinGapMs : minGapMs));
      if (gapMs > 0 && (now - bs.lastRequestRealMs) < gapMs) {
        const sk = `gap|${Math.floor(bs.lastRequestRealMs)}|${trigger}`; if (sk !== bs.lastSkipKey) { bs.lastSkipKey = sk; stats.addLog('SKIPPED', stamp, body.id, `min_gap trigger=${trigger}`, apiKey); emitChange(); }
        lastReason = 'min_gap'; continue;
      }
      if (provKey === 'groq' && (now - (lastProviderSendMs.get(provKey) ?? -Infinity)) < 1800) { lastReason = 'provider_stagger'; continue; }
      if (typeof brain?.setAiProjectPlan !== 'function') continue;

      const fc = computeForecast(body, world, brainState, config);
      const ev = evaluateProjects(body, world, brainState, config, { forecast: fc, checkFeasibility: true, forAiMenu: true });
      const isWcCall = trigger === 'chased_unarmed';
      const wcPlace = isWcCall ? (bs.pendingBigMeta?.weaponChoicePlace || null) : null;
      const wcFact = isWcCall ? String(bs.pendingBigFact || '') : '';
      const changedFact = choiceFact || (trigger === 'helipad_window' ? `Day ${resolveEndgameConfig(config).day} extraction window open` : ((trigger === 'dawn_plan' || isWcCall) ? '' : String(bs.pendingBigFact || '')));
      const extras = typeof botManager?.getSocialSystem?.()?.getPromptExtras === 'function' ? botManager.getSocialSystem().getPromptExtras(body.id, curDay) : {};
      const prompt = buildProjectPlanPrompt({ body, world, clock, brainState, config, forecast: fc, projectsEval: ev, bots: list, bittenToday: bs.bittenToday, bittenYesterday: bs.bittenYesterday, yesterday: bs.yesterdaySummary, lastNote: brainState?.projects?.aiNote || '', ...extras, ...(changedFact ? { changedFact } : {}), ...(wcFact ? { weaponChoiceFact: wcFact, weaponChoicePlace: wcPlace } : {}) }, PROJECT_IDS);
      const needsCtx = summarizeObservationNeeds(buildObservation(body, world, clock, config, { currentGoal: curGoal }));
      if (trigger === 'helipad_window') bs.lastHeliWakeDay = curDay; else if (isReservedDawn) bs.lastDawnPlanDay = curDay;
      bs.botCallsToday += 1; lastProviderSendMs.set(provKey, now);
      if (trigger === 'barricade_broken') { bs.lastBarricadeBrokenSec = curGameSec; if (lastNightInfo.isNightWin) bs.lastBarricadeBrokenNightKey = lastNightInfo.nightKey; }
      if (bs.pendingBigEvent === trigger) { bs.pendingBigEvent = null; bs.pendingBigFact = ''; bs.pendingBigMeta = null; bs.pendingBigPriority = null; }
      bs.inFlight = true; bs.lastRequestRealMs = now; bs.lastSkipKey = '';
      commitChoiceMoment(bs, body, brain, trigger, changedFact); // L3.20.14
      stats.recordSent(stamp, body.id, trigger, apiKey, needsCtx);
      const promptRec = stats.recordPromptSent(stamp, body.id, trigger, prompt, apiKey);
      askedAny = true; lastTrigger = trigger;

      const req = { botId: body.id, provider: bSet.provider, model: bSet.model, apiKey };
      callProvider({ provider: req.provider, model: req.model, apiKey: req.apiKey, prompt, systemPrompt: PLAN_SYSTEM_RULES, maxTokens: Math.max(180, Number(aiCfg.maxTokens ?? 180)), config, fetchImpl, nowMs: clockNow, setTimer, clearTimer }).then((res) => {
        bs.inFlight = false;
        const replyStamp = formatClockStamp(clock?.getTime?.() || world.getTime?.()); lastStamp = replyStamp;
        const replyGameSec = Number.isFinite(gameTimeSec) ? curGameSec : (typeof botManager?.getElapsedGameSec === 'function' ? botManager.getElapsedGameSec() : Number(clock?.getState?.()?.totalGameSeconds ?? curGameSec));
        if (!res || !res.ok) {
          const reason = redact(res?.reason || 'network_error', req.apiKey);
          stats.recordPromptReply(promptRec, `ERROR: ${reason}`, req.apiKey); stats.recordFallback(replyStamp, body.id, reason, res, req.apiKey, needsCtx, trigger);
          pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: null, source: 'fallback', reason }, req.apiKey);
          if (waitingFirstPlan(req.botId)) bs.lastDawnPlanDay = 0; // L3.20.11: retry first plan
          applyErrorState(bs, reason, res, replyStamp, body.id, req.apiKey); refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange(); return;
        }
        bs.consecutive429 = 0; bs.backoffUntilRealMs = 0; stats.recordPromptReply(promptRec, res.text || '', req.apiKey);
        const allowHeli = isAiHelipadAllowed(clock?.getTime?.() || world.getTime?.() || tNow, config);
        let allowedPlanIds = (isWcCall || allowHeli) ? [...PROJECT_IDS, ...(isWcCall ? ['get_weapon'] : []), ...(allowHeli ? ['go_helipad'] : [])] : null; if (curDay === 1) allowedPlanIds = (allowedPlanIds || [...PROJECT_IDS]).filter((x) => x !== 'raid_army'); // L3.20.12
        const pChk = validateProjectPlanReply(stripJsonFence(res.text), maxPlanLen, allowedPlanIds, curDay);
        if (!pChk.ok) {
          stats.recordFallback(replyStamp, body.id, pChk.reason || 'bad_json', res, req.apiKey, needsCtx, trigger);
          pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: null, source: 'fallback', reason: pChk.reason || 'bad_json' }, req.apiKey);
          if (waitingFirstPlan(req.botId)) bs.lastDawnPlanDay = 0; // L3.20.11: retry first plan
          refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange(); return;
        }
        const planStr = pChk.plan.join('>'); const safeNote = redact(pChk.note || '', req.apiKey);
        stats.recordOk(replyStamp, body.id, 'projectPlan', planStr, res, req.apiKey, needsCtx, trigger);
        const targetBrain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : brain;
        if (Array.isArray(pChk.dropped) && pChk.dropped.length && targetBrain?.recordAiFailure) {
          targetBrain.recordAiFailure(replyStamp, `ignored invalid plan id: ${pChk.dropped.join(', ')}`);
        }
        if (isWcCall && targetBrain && typeof targetBrain.recordWeaponChoice === 'function') {
          const choseWeapon = pChk.plan.includes('get_weapon');
          targetBrain.recordWeaponChoice(choseWeapon ? 'get_weapon' : 'flee', choseWeapon ? (pChk.weaponPlaceId || wcPlace) : null, replyGameSec);
        }
        if (Array.isArray(pChk.drop) && pChk.drop.length && !body.dead) {
          const dropRes = applySafeAiDrops(body, world, pChk.drop, botManager?.botLog || null, config);
          if (Array.isArray(dropRes?.failureFacts) && dropRes.failureFacts.length && targetBrain?.recordAiFailure) {
            for (const ff of dropRes.failureFacts) targetBrain.recordAiFailure(replyStamp, ff);
          }
        }
        if (targetBrain && typeof targetBrain.setAiProjectPlan === 'function') targetBrain.setAiProjectPlan(pChk.plan, curDay, safeNote, { stance: pChk.stance, world, body, config, botLog: botManager?.botLog || null });
        botManager?.getSocialSystem?.()?.onBotAiPlanChanged?.(body.id, pChk.plan, { bots: list, world, gameTimeSec: replyGameSec });
        pushDecision({ gameTime: replyStamp, gameTimeSec: replyGameSec, botId: body.id, goal: 'projectPlan', targetId: planStr, note: safeNote, source: 'ai', reason: 'ok' }, req.apiKey);
        refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange();
      });
    }
    refreshAggregateStatus(botMap); if (askedAny) emitChange();
    return askedAny ? { asked: true, trigger: lastTrigger } : { asked: false, reason: lastReason };
  }

  function runTestConnection(settingsOverride = null) {
    const map = normalizePerBotSettings(readSettings(), config); const firstKey = Object.keys(map)[0] || 'bot1';
    const baseSet = settingsOverride?.botId && map[settingsOverride.botId] ? map[settingsOverride.botId] : (map[firstKey] || {});
    const s = settingsOverride ? { ...baseSet, ...settingsOverride } : baseSet; const key = typeof s.apiKey === 'string' ? s.apiKey.trim() : '';
    return testConnection(s, config, fetchImpl, { nowMs: clockNow, setTimer, clearTimer }).then((res) => {
      stats.recordTestCall(res, key);
      if (res.ok) { const tid = settingsOverride?.botId || settingsOverride?.aiBotId || firstKey; if (botStates.has(tid)) resetBotPause(botStates.get(tid)); refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); }
      emitChange(); return { ...res, message: redact(res.message, key), reason: redact(res.reason, key) };
    });
  }
  function notifySettingsChanged() {
    const botMap = normalizePerBotSettings(readSettings(), config);
    for (const [id, bSet] of Object.entries(botMap)) { const bs = getBotState(id); resetBotPause(bs); bs.lastSkipKey = ''; bs.lastSettingsSig = makeSig(bSet); if (bSet.enabled) stats.markEverEnabled(); }
    refreshAggregateStatus(botMap); emitChange();
  }
  function resetAfterLoad() { const now = clockNow(); for (const bs of botStates.values()) { bs.inFlight = false; bs.lastRequestRealMs = now; bs.lastTacticalRealMs = now; } }

  function requestSocialCall({ botId, kind = 'chat', prompt = '', systemPrompt = '', maxTokens = 110, clock = null, world = null } = {}) {
    const syncThen = (v) => ({ then(fn) { const r = typeof fn === 'function' ? fn(v) : v; return (r && typeof r.then === 'function') ? r : syncThen(r); } });
    const syncFail = (reason, extra = {}) => syncThen({ ok: false, reason, usedAi: false, ...extra });
    const bSet = normalizePerBotSettings(readSettings(), config)[botId];
    if (!bSet || !bSet.enabled || !bSet.apiKey || typeof fetchImpl !== 'function') return syncFail('ai_off');
    stats.markEverEnabled();
    const bs = getBotState(botId); syncBotSig(bs, bSet); const now = clockNow();
    if (bs.pausedStatus) return syncFail(bs.pausedStatus);
    if (now < bs.backoffUntilRealMs) return syncFail('backoff');
    const tNow = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const curDay = Math.max(1, Math.floor(Number(tNow.day ?? 1))); const stamp = formatClockStamp(tNow);
    syncBotDay(bs, curDay);
    if (bs.botCallsToday >= socialCapPerBot) {
      if (bs.socialCapLoggedDay !== curDay) { bs.socialCapLoggedDay = curDay; stats.addLog('SKIPPED', stamp, botId, 'chat_cap', bSet.apiKey); emitChange(); }
      return syncFail('chat_cap', { capped: true });
    }
    bs.botCallsToday += 1; bs.lastSocialRealMs = now;
    stats.recordSent(stamp, botId, kind, bSet.apiKey, '');
    const promptRec = stats.recordPromptSent(stamp, botId, kind, prompt, bSet.apiKey); emitChange();
    return callProvider({ provider: bSet.provider, model: bSet.model, apiKey: bSet.apiKey, prompt, systemPrompt, maxTokens, config, fetchImpl, nowMs: clockNow, setTimer, clearTimer }).then((res) => {
      const rStamp = formatClockStamp(clock?.getTime?.() || world?.getTime?.() || tNow);
      if (!res || !res.ok) {
        const reason = redact(res?.reason || 'network_error', bSet.apiKey);
        stats.recordPromptReply(promptRec, `ERROR: ${reason}`, bSet.apiKey); stats.recordFallback(rStamp, botId, reason, res, bSet.apiKey, '', kind);
        applyErrorState(bs, reason, res, rStamp, botId, bSet.apiKey); refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange();
        return { ok: false, reason, usedAi: true, apiKey: bSet.apiKey };
      }
      bs.consecutive429 = 0; bs.backoffUntilRealMs = 0; stats.recordPromptReply(promptRec, res.text || '', bSet.apiKey);
      let reported = false;
      return {
        ok: true, text: res.text || '', usedAi: true, apiKey: bSet.apiKey,
        reportOk: (label = kind) => { if (reported) return; reported = true; stats.recordOk(rStamp, botId, kind, label, res, bSet.apiKey, '', kind); refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange(); },
        reportValidationFail: (reason = 'bad_json') => { if (reported) return; reported = true; stats.recordFallback(rStamp, botId, reason, res, bSet.apiKey, '', kind); refreshAggregateStatus(normalizePerBotSettings(readSettings(), config)); emitChange(); },
      };
    });
  }
  const getBotCallsToday = (botId) => { const bs = getBotState(botId); return { day: bs.botCallsDay, count: bs.botCallsToday, cap: callsPerBotPerDay, socialCap: socialCapPerBot, reserve: survivalReserveCalls }; };
  const getTeamCallsToday = () => { let count = 0; let day = 0; for (const bs of botStates.values()) { count += bs.botCallsToday; day = Math.max(day, bs.botCallsDay); } return { day, count, cap: callsPerBotPerDay * Math.max(1, botStates.size) }; };
  // L3.20.11; L3.20.18: a bot whose AI is paused (auth/credits) is not active, so it stops waiting for its first AI plan and uses the backup moves
  const isBotAiActive = (botId) => { const s = normalizePerBotSettings(readSettings(), config)[botId]; if (!(s && s.enabled && s.apiKey && typeof fetchImpl === 'function')) return false; const bs = getBotState(botId); syncBotSig(bs, s); return !bs.pausedStatus; };
  const waitingFirstPlan = (botId) => { const ps = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(botId)?.getProjectsState?.() : null; return Boolean(ps && !ps.everAiPlan); };
  return {
    isBotAiActive,
    update, notifyBigEvent, requestSocialCall, runTestConnection, notifySettingsChanged, resetAfterLoad,
    getBotCallsToday, getTeamCallsToday, getPendingEvent: (botId) => { const bs = botStates.get(botId); return bs?.pendingBigEvent ? { event: bs.pendingBigEvent, priority: bs.pendingBigPriority || 'routine', fact: bs.pendingBigFact } : null; }, getStats: () => stats.getSnapshot(), getChangeSeq: () => stats.getChangeSeq(),
    getDecisionLog: () => decisions.map((d) => ({ ...d })), formatDebugText: () => stats.formatAiDebug(readSettings(), config),
    isInFlight: () => [...botStates.values()].some((bs) => bs.inFlight),
    onChange(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
  };
}
