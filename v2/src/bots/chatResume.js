// === CHAT_RESUME ===
// Stores a chat or meeting interrupted by a critical chatLock break (wouldPickCriticalTier)
// and resumes the SAME chat (remaining turns only, same partner/ask, no new Turn-1 call,
// no daily chat count use, ignoring 2h pair cooldown) once all participants are calm, alive,
// within social.chatResumeMaxDistM (15 m), and within social.chatResumeMaxGameSec (1800 s).
// Max social.chatResumeMax (1) resume per chat; drops quietly with chat_resume drop:<reason>.
// Zero Three.js, zero DOM, zero window.

import { resolveSocialConfig } from './memoryBook.js';

const RESUME_MEET_DIST_M = 2.5;

export function createChatResume({ config = null, talk = null, meeting = null, chatLock = null } = {}) {
  const cfg = resolveSocialConfig(config);
  let pending = null;
  const logEvents = [];

  function logResume(botLog, world, botId, detail, reason) {
    logEvents.push({ botId: String(botId || 'chat'), detail: String(detail), reason: String(reason || detail) });
    if (logEvents.length > 50) logEvents.shift();
    if (botLog) botLog.record(world?.getTime?.(), botId || 'chat', 'chat_resume', detail, { ok: true, reason: reason || detail });
  }

  function cancelWalkFor(ids, bots, botManager) {
    const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));
    for (const id of ids) {
      const br = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(id) : null;
      if (br && typeof br.cancelChatResumeWalk === 'function') br.cancelChatResumeWalk(byId.get(id) || null);
    }
  }

  function dropPending(reason, { bots = [], botManager = null, botLog = null, world = null } = {}) {
    if (!pending) return false;
    const ids = [...pending.participants];
    if (pending.walking) cancelWalkFor(ids, bots, botManager);
    const leadId = ids[0] || 'chat';
    pending = null;
    logResume(botLog, world, leadId, `drop:${reason}`, reason);
    return true;
  }

  function clearForParticipants(ids = []) {
    if (!pending || !Array.isArray(ids) || !ids.length) return;
    if (ids.some((id) => pending.participants.includes(id))) pending = null;
  }

  // Called when a chat or meeting lock breaks for a critical reason (wouldPickCriticalTier)
  function onConversationBroken(conv, reason, { bots = [], botManager = null, botLog = null, world = null, gameTimeSec = 0 } = {}) {
    if (!conv || conv.isRadio || conv.kind === 'radio' || conv.eventKind === 'start_plan') return false;
    if (!Array.isArray(conv.participants) || conv.participants.length < 2) return false;
    if (reason === 'end' || reason === 'timeout') return false;
    const leadId = conv.participants[0] || 'chat';
    if (reason === 'died') {
      pending = null;
      logResume(botLog, world, leadId, 'drop:dead', 'dead');
      return false;
    }
    const curResumes = Math.max(0, Math.floor(Number(conv.resumeCount || 0)));
    if (curResumes >= cfg.chatResumeMax) {
      pending = null;
      logResume(botLog, world, leadId, 'drop:cap', 'cap');
      return false;
    }
    const turnsLeft = Math.max(0, Math.floor(Number(conv.turnsLeft ?? 0)));
    if (turnsLeft <= 0) return false;

    pending = {
      kind: String(conv.kind || 'chat'),
      participants: [...conv.participants],
      starterId: conv.participants[0],
      listenerId: conv.participants[1] || null,
      topic: String(conv.topic || conv.eventKind || (conv.pendingAsk ? (conv.pendingAsk.item || conv.pendingAsk.project || conv.pendingAsk.type) : 'chat')),
      pendingAsk: conv.pendingAsk ? JSON.parse(JSON.stringify(conv.pendingAsk)) : null,
      pendingSay: String(conv.pendingSay || ''),
      turn1: conv.turn1 ? JSON.parse(JSON.stringify(conv.turn1)) : null,
      proposal: conv.proposal ? JSON.parse(JSON.stringify(conv.proposal)) : null,
      eventKind: conv.eventKind || null,
      eventFact: conv.eventFact || '',
      votes: Array.isArray(conv.votes) ? conv.votes.map((v) => ({ ...v })) : [],
      remainingVoterIds: Array.isArray(conv.remainingVoterIds) ? [...conv.remainingVoterIds] : [],
      turnsDone: Math.max(1, Math.floor(Number(conv.turnsDone ?? 1))),
      turnsLeft,
      brokenAtSec: Number(gameTimeSec) || 0,
      resumeCount: curResumes,
      walking: false,
    };
    return true;
  }

  function resolveParticipants(bots) {
    if (!pending) return null;
    const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));
    const list = pending.participants.map((id) => byId.get(id)).filter(Boolean);
    if (list.length < pending.participants.length || list.some((b) => b.dead || b.hp <= 0)) return { dead: true, list };
    let maxDist = 0;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const d = Math.hypot(list[i].x - list[j].x, list[i].z - list[j].z);
        if (d > maxDist) maxDist = d;
      }
    }
    return { dead: false, list, maxDist };
  }

  function allParticipantsCalm(list, ctx) {
    const { world = null, zombies = [], gameTimeSec = 0, botManager = null, bots = [] } = ctx;
    const ids = list.map((b) => b.id);
    for (const b of list) {
      if (b.vault) return false;
      if (chatLock && chatLock.shouldBreak(b, { world, zombies, gameTimeSec, partnerIds: ids, botManager, bots }).break) return false;
      if (talk && !talk.isBotCalmForTalk(b, { world, zombies, gameTimeSec, partnerIds: ids, botManager, bots })) return false;
    }
    return true;
  }

  function launchResume(list, ctx) {
    const rec = pending;
    if (!rec) return false;
    if (rec.walking) cancelWalkFor(rec.participants, ctx.bots, ctx.botManager);
    pending = null;
    const ok = rec.kind === 'meeting' && meeting && typeof meeting.resumeMeeting === 'function'
      ? Boolean(meeting.resumeMeeting(rec, ctx)?.started)
      : Boolean(talk && typeof talk.resumeRunInChat === 'function' && talk.resumeRunInChat(list[0], list[1], rec, ctx)?.started);
    if (ok) logResume(ctx.botManager?.botLog, ctx.world, rec.participants[0], `resume (${rec.participants.join(',')})`, 'resume');
    return ok;
  }

  function startWalkBack(list, ctx) {
    const { world, botManager } = ctx;
    if (!world || !botManager || list.length < 2) return false;
    const b0 = list[0]; const b1 = list[1];
    const br0 = botManager.getBotBrain?.(b0.id);
    const br1 = botManager.getBotBrain?.(b1.id);
    const t0 = b0.getTile(world); const t1 = b1.getTile(world);
    let anyStarted = false;
    if (br0 && typeof br0.enterChatResumeWalk === 'function') {
      if (br0.enterChatResumeWalk({ name: 'chat_resume_walk', plan: 'chat_resume_walk', targetId: b1.id, ip: t1, score: 90, need: 'talk', needVal: 0 }, b0, world)) anyStarted = true;
    }
    if (br1 && typeof br1.enterChatResumeWalk === 'function') {
      if (br1.enterChatResumeWalk({ name: 'chat_resume_walk', plan: 'chat_resume_walk', targetId: b0.id, ip: t0, score: 90, need: 'talk', needVal: 0 }, b1, world)) anyStarted = true;
    }
    if (anyStarted) pending.walking = true;
    return anyStarted;
  }

  // Called every tick ONLY while pending.walking is true (zero cost when idle)
  function tickWalking(gameTimeSec, bots, ctx = {}) {
    if (!pending || !pending.walking) return false;
    const checkCtx = { ...ctx, bots, gameTimeSec, botLog: ctx.botManager?.botLog };
    const info = resolveParticipants(bots);
    if (!info || info.dead) { dropPending('dead', checkCtx); return false; }
    if ((gameTimeSec - pending.brokenAtSec) > cfg.chatResumeMaxGameSec) { dropPending('timeout', checkCtx); return false; }
    if (info.maxDist > cfg.chatResumeMaxDistM) { dropPending('too_far', checkCtx); return false; }
    if (talk && talk.isConversationActive()) { cancelWalkFor(pending.participants, bots, ctx.botManager); pending.walking = false; return false; }

    // Non-critical walk: any T1/T2 situation cancels the walk without burning the 1-resume cap
    if (!allParticipantsCalm(info.list, checkCtx)) {
      cancelWalkFor(pending.participants, bots, ctx.botManager);
      pending.walking = false;
      return false;
    }
    if (info.maxDist <= RESUME_MEET_DIST_M) return launchResume(info.list, checkCtx);
    const stillWalking = info.list.some((b) => ctx.botManager?.getBotBrain?.(b.id)?.getStep?.() === 'chat_resume_walk');
    if (!stillWalking) pending.walking = false;
    return true;
  }

  // Called cheaply once per game minute from socialSystem.tick
  function poll(gameTimeSec, bots, ctx = {}) {
    if (!pending) return false;
    const checkCtx = { ...ctx, bots, gameTimeSec, botLog: ctx.botManager?.botLog };
    const info = resolveParticipants(bots);
    if (!info || info.dead) { dropPending('dead', checkCtx); return false; }
    if ((gameTimeSec - pending.brokenAtSec) > cfg.chatResumeMaxGameSec) { dropPending('timeout', checkCtx); return false; }
    if (info.maxDist > cfg.chatResumeMaxDistM) { dropPending('too_far', checkCtx); return false; }
    if (pending.walking) return tickWalking(gameTimeSec, bots, ctx);
    if (talk && talk.isConversationActive()) return false;
    if ((gameTimeSec - pending.brokenAtSec) < 60) return false;
    if (!allParticipantsCalm(info.list, checkCtx)) return false;
    if (info.maxDist <= RESUME_MEET_DIST_M) return launchResume(info.list, checkCtx);
    return startWalkBack(info.list, checkCtx);
  }

  return {
    onConversationBroken, clearForParticipants, poll, tickWalking,
    isWalking: () => Boolean(pending && pending.walking),
    hasPending: () => pending !== null,
    getPending: () => (pending ? JSON.parse(JSON.stringify(pending)) : null),
    getEvents: () => logEvents.map((e) => ({ ...e })),
    serialize: () => ({ pending: pending ? JSON.parse(JSON.stringify(pending)) : null }),
    restore: (data) => { pending = data?.pending ? JSON.parse(JSON.stringify(data.pending)) : null; },
  };
}

