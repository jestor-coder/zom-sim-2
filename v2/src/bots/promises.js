// === PROMISES ===
// Tracks agreed plan/meeting promises between bots (who, what, by when) and checks
// once per game hour whether each promise was kept or broken (feeding memoryBook + drama).
// Zero Three.js, zero DOM, zero window.

import { evaluateProjects } from './projects.js';
import { resolveSocialConfig } from './memoryBook.js';

const pad2 = (n) => String(Math.floor(Math.max(0, Number(n) || 0))).padStart(2, '0');

export function formatDeadlineStamp(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const day = Math.floor(s / 86400) + 1;
  const rem = s % 86400;
  const hr = Math.floor(rem / 3600);
  const min = Math.floor((rem % 3600) / 60);
  return `D${day} ${pad2(hr)}:${pad2(min)}`;
}

// === CREATE_PROMISE_STORE ===
export function createPromiseStore(config = null) {
  const cfg = resolveSocialConfig(config);
  const list = [];
  let nextId = 1;
  let lastCheckedHour = -1;

  function addPromise({ fromId, toId, projectId = null, placeId = null, text = '', nowSec = 0, day = 1, deadlineHours = null } = {}) {
    if (!fromId || !toId || fromId === toId) return null;
    const hrs = Number.isFinite(deadlineHours) ? Math.max(1, Number(deadlineHours)) : cfg.promiseDefaultHours;
    const deadlineSec = Math.round((Number(nowSec) || 0) + hrs * 3600);
    const what = String(text || projectId || placeId || 'help').trim();
    const rec = {
      id: `prom_${nextId++}`,
      fromId: String(fromId),
      toId: String(toId),
      projectId: projectId ? String(projectId) : null,
      placeId: placeId ? String(placeId) : null,
      text: what,
      createdDay: Math.max(1, Math.floor(Number(day) || 1)),
      createdSec: Math.round(Number(nowSec) || 0),
      deadlineSec,
      status: 'open', // 'open' | 'kept' | 'broken'
      resolvedDay: null,
      inDanger: false,
      progressSeen: false,
    };
    list.push(rec);
    if (list.length > 80) {
      const doneIdx = list.findIndex((p) => p.status !== 'open');
      if (doneIdx >= 0) list.splice(doneIdx, 1);
      else list.shift();
    }
    return { ...rec };
  }

  function isPromiseSatisfied(p, body, brain, world, configObj) {
    if (!body || body.dead) return false;
    if (p.progressSeen) return true;
    const goal = typeof brain?.getGoal === 'function' ? brain.getGoal() : null;
    const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null;
    if (p.placeId && world) {
      const obj = world.getObject?.(p.placeId);
      if (obj?.pose && Math.hypot(body.x - obj.pose.x, body.z - obj.pose.z) <= 10) return true;
      if (goal?.targetId === p.placeId) return true;
    }
    if (p.projectId && world) {
      const brainState = typeof brain?.serialize === 'function' ? brain.serialize() : { gameTimeSec: 0, visited: [] };
      const ev = evaluateProjects(body, world, brainState, configObj);
      if (ev.byId.get(p.projectId)?.done) return true;
      if (ps?.activeId === p.projectId && goal && goal.tier === 5 && goal.name !== 'shelter') return true;
    }
    return false;
  }

  function markProgress(botId, { projectId = null, placeId = null } = {}) {
    for (const p of list) {
      if (p.status !== 'open' || p.fromId !== botId) continue;
      if ((projectId && p.projectId === projectId) || (placeId && p.placeId === placeId)) {
        p.progressSeen = true;
      }
    }
  }

  function checkPromises({ bots = [], botManager = null, world = null, clock = null, memoryBook = null, drama = null, gameTimeSec = 0, force = false } = {}) {
    const nowSec = Math.max(0, Number(gameTimeSec) || 0);
    const curHour = Math.floor(nowSec / 3600);
    if (!force && curHour === lastCheckedHour) return [];
    lastCheckedHour = curHour;

    const tNow = clock?.getTime?.() || world?.getTime?.() || { day: Math.floor(nowSec / 86400) + 1, hour: 8, minute: 0 };
    const curDay = Math.max(1, Math.floor(Number(tNow.day ?? 1)));
    const byId = new Map(bots.filter(Boolean).map((b) => [b.id, b]));
    const resolved = [];

    for (const p of list) {
      if (p.status !== 'open') continue;
      const fromBody = byId.get(p.fromId);
      const toBody = byId.get(p.toId);
      const fromBrain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(p.fromId) : null;
      const toGoal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(p.toId) : null;
      const fromGoal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(p.fromId) : null;

      if (nowSec <= p.deadlineSec && isPromiseSatisfied(p, fromBody, fromBrain, world, config)) {
        p.status = 'kept';
        p.resolvedDay = curDay;
        if (memoryBook) {
          memoryBook.recordEvent(p.toId, p.fromId, {
            kind: 'kept_promise', day: curDay, gameTimeSec: nowSec, big: false,
            fact: `kept promise (${p.text}) D${curDay}`,
          });
        }
        if (drama) {
          drama.recordMoment({
            day: curDay, gameTimeSec: nowSec, kind: 'bigPromiseKept',
            botIds: [p.fromId, p.toId], fact: `${fromBody?.name || p.fromId} kept promise to ${toBody?.name || p.toId}: ${p.text}`,
          });
        }
        resolved.push({ ...p });
      } else if (nowSec > p.deadlineSec) {
        p.status = 'broken';
        p.resolvedDay = curDay;
        const inDanger = Boolean(
          toGoal?.tier === 1 || fromGoal?.tier === 1 ||
          (toBody && Number(toBody.hp) < Number(toBody.maxHp ?? 100) * 0.75) ||
          (fromBody && fromBody.running)
        );
        p.inDanger = inDanger;
        if (memoryBook) {
          memoryBook.recordEvent(p.toId, p.fromId, {
            kind: inDanger ? 'broke_promise_danger' : 'broke_promise',
            day: curDay, gameTimeSec: nowSec, big: inDanger,
            fact: `${inDanger ? 'broke promise in danger' : 'broke promise'} (${p.text}) D${curDay}`,
          });
        }
        if (drama && inDanger) {
          drama.recordMoment({
            day: curDay, gameTimeSec: nowSec, kind: 'betrayal',
            botIds: [p.fromId, p.toId], fact: `${fromBody?.name || p.fromId} broke promise to ${toBody?.name || p.toId} in danger (${p.text})`,
          });
        }
        resolved.push({ ...p });
      }
    }
    return resolved;
  }

  function getPromptLineForBot(botId) {
    const open = list.filter((p) => p.status === 'open' && p.fromId === botId);
    if (!open.length) return '';
    const p = open[open.length - 1];
    return `You promised ${p.toId}: ${p.text} by ${formatDeadlineStamp(p.deadlineSec)}`;
  }

  function getDayPromises(botId, day) {
    return list.filter((p) => (p.fromId === botId || p.toId === botId) && (p.createdDay === day || p.resolvedDay === day || p.status === 'open'))
      .map((p) => ({ ...p }));
  }

  function getAll() {
    return list.map((p) => ({ ...p }));
  }

  function serialize() {
    return { nextId, lastCheckedHour, list: list.map((p) => ({ ...p })) };
  }

  function restore(data) {
    list.length = 0;
    if (!data || typeof data !== 'object') return;
    nextId = Math.max(1, Math.floor(Number(data.nextId ?? 1)));
    lastCheckedHour = Number.isFinite(data.lastCheckedHour) ? Number(data.lastCheckedHour) : -1;
    if (Array.isArray(data.list)) for (const p of data.list) if (p && p.fromId && p.toId) list.push({ ...p });
  }

  return { addPromise, markProgress, checkPromises, getPromptLineForBot, getDayPromises, getAll, serialize, restore };
}
