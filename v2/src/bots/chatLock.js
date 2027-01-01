// === CHAT_LOCK ===
// Firm "stay here and talk" lock during active run-in chats and meetings.
// Holds locked bots still, facing each other, with no path, using goal { name: 'chat_hold', tier: 2.5 }.
// Breaks ONLY when the brain itself would pick a Tier-1 or Tier-2 goal (wouldPickCriticalTier),
// on death/downed, or on safety timeout (social.chatLockMaxGameSec). Zero Three.js/DOM/window.

import { wouldPickCriticalTier, captureBaseBarrierSnapshot } from './goalLadder.js';
import { resolveSocialConfig } from './memoryBook.js';
import { stepAwayFromDoorIfBlocking } from './doorClearance.js';

export const CHAT_HOLD_TIER = 2.5;

// === SHOULD_BREAK (single unified test used by lock tick, isBotCalmForTalk & abortActiveIfDanger) ===
export function shouldBreakChatLock(body, ctx = {}) {
  const brain = ctx.botManager?.getBotBrain?.(body?.id);
  const brainState = ctx.brainState || (typeof brain?.serialize === 'function' ? brain.serialize() : null);
  const getBotGoal = ctx.getBotGoal || (typeof ctx.botManager?.getBotGoal === 'function' ? (id) => ctx.botManager.getBotGoal(id) : null);
  return wouldPickCriticalTier(body, ctx.world || ctx.botManager?.getWorld?.() || null, brainState, { ...ctx, brainState, getBotGoal });
}

// === CREATE_CHAT_LOCK_MANAGER ===
export function createChatLockManager(config = null) {
  const sCfg = resolveSocialConfig(config);
  const lockMaxSec = Math.max(30, Number(config?.social?.chatLockMaxGameSec ?? 300));
  const locks = new Map();
  const counts = { start: 0, end: 0, timeout: 0, died: 0, breaksByReason: {} };

  function logLock(botLog, world, botId, detail, ok = true) {
    if (!botLog) return;
    botLog.record(world?.getTime?.(), botId, 'chat_lock', detail, { ok, reason: detail });
  }

  function acquireForParticipants(bodies = [], {
    kind = 'chat', gameTimeSec = 0, endAtSec = null, maxLockSec = null, botManager = null, botLog = null, world = null,
  } = {}) {
    const valid = bodies.filter((b) => b && !b.dead && b.hp > 0);
    if (valid.length < 2) return false;
    const effMaxSec = Number.isFinite(maxLockSec) ? Math.max(lockMaxSec, Number(maxLockSec)) : lockMaxSec;
    const maxEnd = gameTimeSec + effMaxSec;
    const safeEnd = Number.isFinite(endAtSec) ? Math.min(Number(endAtSec), maxEnd) : (gameTimeSec + sCfg.chatTurnGameSec * 2);

    for (const b of valid) {
      if (locks.has(b.id)) continue;
      const partners = valid.filter((o) => o.id !== b.id);
      const partnerIds = partners.map((o) => o.id);
      const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(b.id) : null;
      const savedState = typeof brain?.getResumeSnapshot === 'function' ? brain.getResumeSnapshot() : null;

      b.running = false;
      b.clearPath();
      stepAwayFromDoorIfBlocking(b, world, { botIndex: valid.indexOf(b) });
      if (partners[0]) b.facePoint(partners[0].x, partners[0].z);
      b.currentAction = { type: 'idle', talking: true, targetId: partnerIds[0] || null };

      const holdGoal = {
        tier: CHAT_HOLD_TIER,
        name: 'chat_hold',
        plan: 'chat_hold',
        score: 95,
        need: 'talk',
        needVal: 0,
        targetId: null,
        partnerId: partnerIds[0] || null,
        ip: null,
      };
      if (typeof brain?.enterChatHold === 'function') brain.enterChatHold(holdGoal, world);

      locks.set(b.id, {
        botId: b.id,
        partnerIds,
        kind: String(kind || 'chat'),
        startedSec: gameTimeSec,
        endAtSec: safeEnd,
        maxLockSec: effMaxSec,
        durationSec: Math.max(1, safeEnd - gameTimeSec),
        heldGameSec: 0,
        startHp: Number(b.hp ?? 100),
        biteSeqAtStart: Math.max(0, Math.floor(Number(b.lastBiteSeq || 0))),
        baseBarrierSnap: captureBaseBarrierSnapshot(world, b),
        savedState,
      });
      counts.start += 1;
      logLock(botLog, world, b.id, `start (${kind} with ${partnerIds.join(',')})`, true);
    }
    return true;
  }

  function releaseOne(botId, reason = 'end', {
    bots = [], botManager = null, botLog = null, world = null, zombies = [], gameTimeSec = 0,
  } = {}) {
    const lock = locks.get(botId);
    if (!lock) return false;
    locks.delete(botId);

    const isNormalEnd = reason === 'end';
    const label = isNormalEnd ? 'end' : `break:${reason}`;
    if (isNormalEnd) counts.end += 1;
    else if (reason === 'timeout' || reason === 'died') counts[reason] += 1;
    else counts.breaksByReason[reason] = (counts.breaksByReason[reason] || 0) + 1;

    const body = bots.find((b) => b && b.id === botId) || (typeof botManager?.getBot === 'function' ? botManager.getBot(botId) : null);
    if (body) {
      body.running = false;
      body.clearPath();
      if (!body.dead) body.currentAction = null;
    }

    const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(botId) : null;
    if (brain && typeof brain.onChatLockReleased === 'function') {
      brain.onChatLockReleased(lock.savedState, reason, { body, world, zombies, gameTimeSec, config });
    }
    logLock(botLog, world, botId, label, isNormalEnd);
    return true;
  }

  function releaseGroup(botIds = [], reason = 'end', ctx = {}) {
    let any = false;
    for (const id of [...botIds]) {
      if (releaseOne(id, reason, ctx)) any = true;
    }
    return any;
  }

  function tickLockedBot(body, world, dt, ctx = {}) {
    if (!body) return false;
    const lock = locks.get(body.id);
    if (!lock) return false;
    if (body.heliRunLock) { releaseGroup([body.id, ...lock.partnerIds], 'heli_run', { ...ctx, world }); return false; } // L3.20.15

    const gameTimeSec = Number(ctx.gameTimeSec ?? 0);
    const zombies = Array.isArray(ctx.zombies) ? ctx.zombies : [];
    const bots = Array.isArray(ctx.bots) ? ctx.bots : (typeof ctx.botManager?.getBots === 'function' ? ctx.botManager.getBots() : [body]);
    const groupIds = [body.id, ...lock.partnerIds];

    const stepGameSec = Number.isFinite(ctx.gameSec) ? Math.max(0, Number(ctx.gameSec)) : Math.max(0, (Number(dt) || 0) * (86400 / (Number(config?.time?.dayRealSeconds) || 240)));
    const awaitingAi = Boolean(typeof ctx.isAwaitingAi === 'function' && ctx.isAwaitingAi());
    if (!awaitingAi) lock.heldGameSec = (Number(lock.heldGameSec) || 0) + stepGameSec;
    const effLockCap = Number.isFinite(lock.maxLockSec) ? lock.maxLockSec : lockMaxSec;
    if (!awaitingAi && (gameTimeSec >= lock.endAtSec || (Number.isFinite(lock.durationSec) && lock.heldGameSec >= lock.durationSec))) {
      const timedOut = (gameTimeSec - lock.startedSec) >= effLockCap || lock.heldGameSec >= effLockCap;
      releaseGroup(groupIds, timedOut ? 'timeout' : 'end', { ...ctx, bots, world, zombies, gameTimeSec });
      if (typeof ctx.onConversationBroken === 'function') ctx.onConversationBroken(timedOut ? 'timeout' : 'end');
      return false;
    }

    const brk = shouldBreakChatLock(body, {
      world, zombies, gameTimeSec, config, partnerIds: lock.partnerIds, botManager: ctx.botManager,
      bots, startHp: lock.startHp, biteSeqAtStart: lock.biteSeqAtStart, heldGameSec: lock.heldGameSec, lockStartedSec: lock.startedSec, baseBarrierSnap: lock.baseBarrierSnap,
    });
    if (brk.break) {
      releaseGroup(groupIds, brk.reason, { ...ctx, bots, world, zombies, gameTimeSec });
      if (typeof ctx.onConversationBroken === 'function') ctx.onConversationBroken(brk.reason);
      return false;
    }

    body.running = false;
    if (body.path.length > 0) body.clearPath();
    const partner = bots.find((b) => b && !b.dead && lock.partnerIds.includes(b.id));
    if (partner) body.facePoint(partner.x, partner.z);
    body.currentAction = { type: 'idle', talking: true, targetId: lock.partnerIds[0] || null };
    return true;
  }

  function formatLockFooter() {
    const parts = Object.entries(counts.breaksByReason).map(([k, v]) => `${k}=${v}`);
    if (counts.timeout) parts.push(`timeout=${counts.timeout}`);
    if (counts.died) parts.push(`died=${counts.died}`);
    return `chat_lock: start=${counts.start} end=${counts.end} break(${parts.join(' ') || 'none'})`;
  }

  function serialize() {
    const active = {};
    for (const [id, rec] of locks.entries()) {
      active[id] = {
        botId: rec.botId,
        partnerIds: [...rec.partnerIds],
        kind: rec.kind,
        startedSec: rec.startedSec,
        endAtSec: rec.endAtSec,
        ...(Number.isFinite(rec.maxLockSec) ? { maxLockSec: rec.maxLockSec } : {}),
        ...(Number.isFinite(rec.durationSec) ? { durationSec: rec.durationSec } : {}),
        ...(Number.isFinite(rec.heldGameSec) ? { heldGameSec: rec.heldGameSec } : {}),
        startHp: rec.startHp,
        biteSeqAtStart: Math.max(0, Math.floor(Number(rec.biteSeqAtStart || 0))),
      };
    }
    return { active, counts: { ...counts, breaksByReason: { ...counts.breaksByReason } } };
  }

  function restore(data) {
    locks.clear();
    if (!data || typeof data !== 'object') return;
    if (data.counts && typeof data.counts === 'object') {
      counts.start = Number(data.counts.start || 0);
      counts.end = Number(data.counts.end || 0);
      counts.timeout = Number(data.counts.timeout || 0);
      counts.died = Number(data.counts.died || 0);
      counts.breaksByReason = data.counts.breaksByReason && typeof data.counts.breaksByReason === 'object'
        ? { ...data.counts.breaksByReason } : {};
    }
    if (data.active && typeof data.active === 'object') {
      for (const [id, rec] of Object.entries(data.active)) {
        if (rec && rec.botId) locks.set(id, { ...rec, baseBarrierSnap: null, savedState: null });
      }
    }
  }

  function extendGroup(botIds = [], nextEndAtSec, curGameSec = null) {
    for (const id of botIds) {
      const lock = locks.get(id);
      if (!lock) continue;
      if (Number.isFinite(nextEndAtSec)) lock.endAtSec = Math.max(lock.endAtSec, Number(nextEndAtSec));
      const base = Number.isFinite(curGameSec) ? Number(curGameSec) : lock.startedSec;
      lock.startedSec = Math.max(lock.startedSec, base);
      lock.heldGameSec = 0;
      lock.durationSec = Math.max(30, lock.endAtSec - base);
    }
  }

  return {
    shouldBreak: (body, ctx = {}) => shouldBreakChatLock(body, { ...ctx, config }),
    acquireForParticipants,
    extendGroup,
    releaseOne,
    releaseGroup,
    tickLockedBot,
    isLocked: (botId) => locks.has(String(botId)),
    getLock: (botId) => locks.get(String(botId)) || null,
    getCounts: () => ({ ...counts, breaksByReason: { ...counts.breaksByReason } }),
    formatLockFooter,
    serialize,
    restore,
  };
}





