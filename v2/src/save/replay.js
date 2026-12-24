// === REPLAY ===
// Pure deterministic ?replay= driver: feeds logged AI projectPlan decisions at their recorded
// gameTimeSec with ZERO API calls and ZERO key reads. Works at any clock speed (1x / 2x / 4x).
// Old logs with legacy goal entries load cleanly and are safely ignored. Zero Three/DOM/window.

import { validateReplayLog } from './decisionLog.js';
import { executeAgreedGive } from '../bots/talk.js';
import { applySafeAiDrops } from '../ai/aiDrop.js';

// === CREATE_REPLAY_DRIVER ===
export function createReplayDriver(rawLog) {
  const chk = validateReplayLog(rawLog);
  if (!chk.ok) return null;

  const log = chk.log;
  const queue = log.entries
    .filter((e) => e.source === 'ai' && e.goal)
    .map((e) => ({ ...e }))
    .sort((a, b) => (a.gameTimeSec !== b.gameTimeSec ? a.gameTimeSec - b.gameTimeSec : a.seq - b.seq));

  let cursor = 0;
  let appliedCount = 0;

  function getBootParams() {
    return {
      seed: log.seed,
      mapId: log.mapId,
      startDay: log.startDay,
      startHour: log.startHour,
      aiBotId: log.aiBotId,
    };
  }

  function step({ bots = [], botManager = null, world = null, config = null, gameTimeSec = 0 } = {}) {
    if (cursor >= queue.length || !botManager) return 0;
    const nowSec = Number(gameTimeSec) || 0;
    let appliedNow = 0;

    while (cursor < queue.length && queue[cursor].gameTimeSec <= nowSec) {
      const entry = queue[cursor];
      cursor += 1;
      const list = Array.isArray(bots) && bots.length ? bots : botManager.getBots();
      const body = list.find((b) => b && b.id === entry.botId) || list[0];
      if (!body || body.dead) continue;
      const brain = typeof botManager.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : null;
      const dm = String(entry.gameTime || '').match(/^D(\d+)/);
      const dayNum = dm ? Math.max(1, Number(dm[1])) : (Math.floor(Number(entry.gameTimeSec || 0) / 86400) + 1);
      const useWorld = world || botManager?.getWorld?.() || null;
      if (entry.kind === 'social_give' && entry.data) {
        const g = list.find((b) => b && b.id === entry.data.giverId), t = list.find((b) => b && b.id === entry.data.takerId);
        if (g && t && executeAgreedGive(g, t, entry.data.item, config, { botLog: botManager?.botLog, world: useWorld }).ok) { appliedCount += 1; appliedNow += 1; }
      } else if (entry.kind === 'social_meeting' && entry.data?.projectId && Array.isArray(entry.data.yesIds)) {
        for (const yid of entry.data.yesIds) {
          const yb = typeof botManager.getBotBrain === 'function' ? botManager.getBotBrain(yid) : null;
          if (yb && typeof yb.setAiProjectPlan === 'function') {
            const cur = yb.getProjectsState?.()?.dailyPlan || [];
            yb.setAiProjectPlan([entry.data.projectId, ...cur.filter((x) => x !== entry.data.projectId)].slice(0, 4), dayNum, `meeting: ${entry.data.kind || ''}`);
          }
        }
        appliedCount += 1; appliedNow += 1;
      } else if (entry.kind === 'social_plan' && entry.targetId && brain && typeof brain.setAiProjectPlan === 'function') {
        const cur = brain.getProjectsState?.()?.dailyPlan || [];
        brain.setAiProjectPlan([entry.targetId, ...cur.filter((x) => x !== entry.targetId)].slice(0, 4), dayNum, entry.note || null);
        appliedCount += 1; appliedNow += 1;
      } else if (entry.goal === 'projectPlan' && entry.targetId && brain && typeof brain.setAiProjectPlan === 'function') {
        const ids = String(entry.targetId).split('>').map((s) => s.trim()).filter(Boolean);
        if (entry.data?.weaponChoice && typeof brain.recordWeaponChoice === 'function') brain.recordWeaponChoice(entry.data.weaponChoice === 'flee' ? 'flee' : 'get_weapon', entry.data.weaponChoice === 'flee' ? null : entry.data.weaponChoice, nowSec);
        if (Array.isArray(entry.data?.drop) && entry.data.drop.length && useWorld) applySafeAiDrops(body, useWorld, entry.data.drop, botManager?.botLog || null, config);
        if (ids.length) { brain.setAiProjectPlan(ids, dayNum, entry.note || null); appliedCount += 1; appliedNow += 1; }
      } else if (entry.goal === 'tactical' && entry.targetId && brain && typeof brain.applyAiTacticalDecision === 'function') {
        const raw = String(entry.targetId); const idx = raw.indexOf(':');
        const action = idx >= 0 ? raw.slice(0, idx).trim() : raw.trim(); const target = idx >= 0 ? raw.slice(idx + 1).trim() : null;
        if (action && brain.applyAiTacticalDecision(body, { action, target, note: entry.note || '', triggerKind: 'replay' }, nowSec, config, useWorld)) { appliedCount += 1; appliedNow += 1; }
      }
    }
    return appliedNow;
  }

  function getStatus() {
    return {
      active: true,
      applied: appliedCount,
      cursor,
      total: queue.length,
      done: cursor >= queue.length,
      seed: log.seed,
      mapId: log.mapId,
    };
  }

  return { getBootParams, step, getStatus };
}

// === LOAD_REPLAY_SOURCE ===
export async function loadReplaySource(replayParam, { runSaveStore = null, fetchImpl = null } = {}) {
  const param = typeof replayParam === 'string' ? replayParam.trim() : '';
  if (!param) return { ok: false, reason: 'empty_replay_param', log: null };

  if (param === 'last') {
    if (!runSaveStore) return { ok: false, reason: 'no_saved_run', log: null };
    const saved = await runSaveStore.load();
    if (!saved || !saved.decisionLog) return { ok: false, reason: 'no_saved_replay_log', log: null };
    return validateReplayLog(saved.decisionLog);
  }

  if (/^[a-z]+:/i.test(param) || param.startsWith('//')) {
    return { ok: false, reason: 'replay_url_must_be_relative', log: null };
  }

  const fn = fetchImpl || (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
    ? globalThis.fetch.bind(globalThis)
    : null);
  if (typeof fn !== 'function') return { ok: false, reason: 'fetch_unavailable', log: null };

  try {
    const res = await fn(param, { cache: 'no-cache' });
    if (!res || !res.ok) return { ok: false, reason: `replay_http_${res?.status || 0}`, log: null };
    const data = await res.json();
    return validateReplayLog(data);
  } catch {
    return { ok: false, reason: 'replay_load_failed', log: null };
  }
}


