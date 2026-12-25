// === TALK_SYSTEM ===
// Turn-based run-in chats (max 3 turns, each bot uses ITS OWN AI call or template),
// shared 1-conversation-at-a-time lock (run-in or meeting), pair cooldown (2h),
// daily cap (6), 12m zombie alert cancel, real item transfer, and capped == CHAT == log.
// Zero Three.js, zero DOM, zero window.

import { formatClockStamp } from './botLog.js';
import { equipBest } from './equip.js';
import { applyAntibioticsDose } from './infection.js';
import { shouldBreakChatLock } from './chatLock.js';
import { resolveSocialConfig } from './memoryBook.js';
import {
  buildChatPrompt, validateChatTurn1, validateChatTurn2, validateChatTurn3,
  templateChatTurn1, templateChatTurn2,
} from '../ai/chatAi.js';
import { redact } from '../ai/aiStats.js';

const CHAT_SYS_PROMPT = 'You are a survivor speaking in ultra-short, punchy dialogue (fewest words possible, 1 tiny sentence). Reply with a single JSON object only.';

function pairKey(aId, bId) {
  return [String(aId), String(bId)].sort().join('|');
}

function getKnownPlaceIds(world) {
  if (!world || typeof world.getPlaces !== 'function') return [];
  return world.getPlaces().map((p) => p.id).filter(Boolean);
}

// === EXECUTE_AGREED_GIVE (re-checks live inventory; moves item for real) ===
export function executeAgreedGive(giver, taker, itemId, config = null, { botLog = null, world = null } = {}) {
  if (!giver || !taker || !itemId) return { ok: false, reason: 'invalid' };
  if (!giver.hasItem(itemId, 1)) return { ok: false, reason: 'missing_item' };
  if (!taker.canAddItem(itemId, 1)) {
    if (itemId === 'antibiotics' && taker.infected) { const rem0 = giver.removeItem(itemId, 1); if (!rem0.ok) return { ok: false, reason: rem0.reason || 'remove_failed' }; applyAntibioticsDose(taker, world, config, { botLog }); return { ok: true, reason: 'given_and_used' }; }
    return { ok: false, reason: 'inventory_full' };
  }
  const rem = giver.removeItem(itemId, 1);
  if (!rem.ok) return { ok: false, reason: rem.reason || 'remove_failed' };
  const add = taker.addItem(itemId, 1);
  if (!add.ok) { giver.addItem(itemId, 1); return { ok: false, reason: add.reason || 'add_failed' }; }
  equipBest(giver, config, { botLog, world });
  equipBest(taker, config, { botLog, world });
  return { ok: true, reason: 'given' };
}

// === CREATE_TALK_SYSTEM ===
export function createTalkSystem({ config = null, memoryBook = null, promises = null, drama = null, diary = null, chatLock = null, onBroken = null } = {}) {
  const cfg = resolveSocialConfig(config);
  let activeConv = null; // shared single-conversation lock: { kind: 'chat'|'meeting', participants: [...], ... }
  const lastTalkByPair = new Map(); // "bot1|bot2" -> gameTimeSec
  let chatsDay = 0;
  let chatsToday = 0;
  const chatLog = [];
  const archivedChatLines = [];
  let droppedLines = 0;
  const listeners = new Set();

  function addChatLine({ timeInfo = null, gameTimeSec = 0, speaker = '-', listener = 'all', kind = 'chat', text = '', meta = '' }, apiKeys = '') {
    const stamp = formatClockStamp(timeInfo);
    const cleanText = redact(String(text || '').trim(), apiKeys);
    const cleanMeta = meta ? ` [${redact(String(meta), apiKeys)}]` : '';
    const line = `${stamp} ${speaker} -> ${listener} (${kind}): ${cleanText}${cleanMeta}`;
    const entry = { stamp, gameTimeSec: Math.round(Number(gameTimeSec) || 0), speaker: String(speaker), listener: String(listener), kind: String(kind), text: cleanText, meta: String(meta || ''), line };
    chatLog.push(entry);
    if (chatLog.length > cfg.chatLogMaxLines) {
      archivedChatLines.push(chatLog.shift().line); // v2.L3.20.17: keep for the Download Log
      droppedLines += 1;
    }
    for (const fn of [...listeners]) { try { fn(entry); } catch { /* ignore */ } }
    return entry;
  }

  function isBotCalmForTalk(body, { zombies = [], gameTimeSec = 0, partnerIds = [], world = null, botManager = null, bots = [] } = {}) {
    if (!body || body.dead || body.vault || body.heliRunLock) return false; // L3.20.15: heli run lock keeps bot out of chat
    const chk = chatLock
      ? chatLock.shouldBreak(body, { world, zombies, gameTimeSec, partnerIds, botManager, bots })
      : shouldBreakChatLock(body, { world, zombies, gameTimeSec, config, partnerIds, botManager, bots });
    return !chk.break;
  }

  function isBlockedByGoSolo(botA, botB, day) {
    if (!diary || !memoryBook) return false;
    const soloB = diary.getGoSoloForDay(botB.id, day);
    if (soloB?.active && memoryBook.getTrust(botB.id, botA.id, day) <= -25) return true;
    const soloA = diary.getGoSoloForDay(botA.id, day);
    if (soloA?.active && memoryBook.getTrust(botA.id, botB.id, day) <= -25) return true;
    return false;
  }

  function canStartRunIn(a, b, { world = null, bots = [], botManager = null, zombies = [], gameTimeSec = 0, day = 1 } = {}) {
    if (activeConv) return { ok: false, reason: 'conv_active' };
    if (!a || !b || a.id === b.id || a.dead || b.dead) return { ok: false, reason: 'invalid_pair' };
    if (chatsDay !== day) { chatsDay = day; chatsToday = 0; }
    if (chatsToday >= cfg.chatMaxPerDay) return { ok: false, reason: 'daily_chat_cap' };
    if (Math.hypot(a.x - b.x, a.z - b.z) > cfg.chatDistM) return { ok: false, reason: 'too_far' };
    const tNow = world?.getTime?.(); const hrNow = Number.isFinite(tNow?.hourFloat) ? tNow.hourFloat : Number(tNow?.hour ?? 12);
    const effPairCd = (hrNow >= 22 || hrNow < 6) ? Math.round(cfg.chatPairCooldownGameSec * 2.5) : cfg.chatPairCooldownGameSec;
    const lastSec = lastTalkByPair.get(pairKey(a.id, b.id));
    if (Number.isFinite(lastSec) && (gameTimeSec - lastSec) < effPairCd) return { ok: false, reason: 'pair_cooldown' };
    if (isBlockedByGoSolo(a, b, day)) return { ok: false, reason: 'go_solo' };
    const useWorld = world || botManager?.getWorld?.() || null;
    const useBots = Array.isArray(bots) && bots.length ? bots : (botManager?.getBots?.() || []);
    if (!isBotCalmForTalk(a, { world: useWorld, bots: useBots, botManager, zombies, gameTimeSec, partnerIds: [b.id] }) || !isBotCalmForTalk(b, { world: useWorld, bots: useBots, botManager, zombies, gameTimeSec, partnerIds: [a.id] })) {
      return { ok: false, reason: 'not_calm' };
    }
    return { ok: true, reason: 'ok' };
  }

  function abortActiveIfDanger(bots = [], { botManager = null, zombies = [], gameTimeSec = 0, world = null } = {}) {
    if (!activeConv) return false;
    const byId = new Map(bots.filter(Boolean).map((b) => [b.id, b]));
    for (const pid of activeConv.participants) {
      const b = byId.get(pid);
      const lock = chatLock?.getLock?.(pid) || null;
      const chk = chatLock
        ? chatLock.shouldBreak(b, { world, zombies, gameTimeSec, partnerIds: activeConv.participants, botManager, bots, startHp: lock?.startHp, lockStartedSec: lock?.startedSec, baseBarrierSnap: lock?.baseBarrierSnap })
        : shouldBreakChatLock(b, { world, zombies, gameTimeSec, config, partnerIds: activeConv.participants, botManager, bots });
      if (chk.break) {
        const brokenConv = activeConv;
        const parts = [...brokenConv.participants];
        activeConv = null;
        if (chatLock) chatLock.releaseGroup(parts, chk.reason, { bots, botManager, botLog: botManager?.botLog, world, zombies, gameTimeSec });
        if (typeof onBroken === 'function') onBroken(brokenConv, chk.reason, { bots, botManager, botLog: botManager?.botLog, world, gameTimeSec });
        return true;
      }
    }
    return false;
  }

  // Run one turn via bot's OWN AI call (or template fallback if AI-off/capped/invalid)
  function runBotTurn({ bot, other, turn, incomingSay = '', incomingAsk = null, ctx }) {
    const { world, clock, aiController = null, botManager = null, rng = null, day = 1, places = [] } = ctx;
    const memLine = memoryBook ? memoryBook.summaryLine(bot.id, other.id, day) : '';
    const prompt = buildChatPrompt({ speaker: bot, listener: other, world, clock, config, memoryLine: memLine, turn, incomingSay, incomingAsk, places });
    const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(bot.id) : null;
    const respPlan = brain?.getProjectsState?.()?.dailyPlan || [];
    const trust = memoryBook ? memoryBook.getTrust(bot.id, other.id, day) : 0;

    const makeFallback = () => {
      if (turn === 1) return { ...templateChatTurn1(bot, other, { config, rng }), usedAi: false, prompt };
      if (turn === 2) return { ...templateChatTurn2(bot, other, incomingAsk, { trust, config, responderPlan: respPlan }), usedAi: false, prompt };
      return { say: 'Alright, stay safe.', usedAi: false, prompt };
    };

    const syncThen = (v) => ({ then(fn) { const r = typeof fn === 'function' ? fn(v) : v; return (r && typeof r.then === 'function') ? r : syncThen(r); } });
    if (!aiController || typeof aiController.requestSocialCall !== 'function') return syncThen(makeFallback());
    const callP = aiController.requestSocialCall({
      botId: bot.id, kind: 'chat', prompt, systemPrompt: CHAT_SYS_PROMPT, maxTokens: 85, clock, world,
    });
    return callP.then((res) => {
      if (!res || !res.ok) return makeFallback();
      const chk = turn === 1
        ? validateChatTurn1(res.text, { speaker: bot, listener: other, places, maxWords: cfg.chatMaxWords, apiKeys: res.apiKey })
        : (turn === 2
          ? validateChatTurn2(res.text, { maxWords: cfg.chatMaxWords, apiKeys: res.apiKey })
          : validateChatTurn3(res.text, { maxWords: cfg.chatCloseMaxWords, apiKeys: res.apiKey }));
      if (!chk.ok) {
        if (typeof res.reportValidationFail === 'function') res.reportValidationFail(chk.reason);
        return makeFallback();
      }
      if (typeof res.reportOk === 'function') {
        const tag = turn === 1 ? (chk.ask ? `${chk.ask.type}:${chk.ask.item || chk.ask.project}` : 'talk') : (chk.answer || 'reply');
        res.reportOk(tag);
      }
      return { ...chk, usedAi: true, prompt };
    });
  }

  function applyTurn2Outcome(starter, responder, ask, answer, ctx) {
    const { world, clock, botManager = null, decisionLog = null, gameTimeSec = 0, day = 1, onRaidProposal = null } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.();
    if (!ask) return { outcome: 'none' };
    if (ask.type === 'give' || ask.type === 'offer') {
      const giver = ask.type === 'give' ? responder : starter;
      const taker = ask.type === 'give' ? starter : responder;
      if (answer === 'accept') {
        const gRes = executeAgreedGive(giver, taker, ask.item, config, { botLog: botManager?.botLog, world });
        if (gRes.ok) {
          if (memoryBook) memoryBook.recordEvent(taker.id, giver.id, { kind: 'gave', day, gameTimeSec, big: false, fact: `gave you ${ask.item} D${day}` });
          if (decisionLog) decisionLog.record({ gameTime: formatClockStamp(timeInfo), gameTimeSec, botId: giver.id, kind: 'social_give', goal: 'social_give', targetId: `${taker.id}:${ask.item}`, source: 'ai', reason: 'given', data: { giverId: giver.id, takerId: taker.id, item: ask.item } });
          return { outcome: 'given', detail: `asks: ${ask.item} -> ACCEPT (given)` };
        }
        return { outcome: 'failed', reason: gRes.reason, detail: `asks: ${ask.item} -> ACCEPT (failed:${gRes.reason})` };
      }
      if (answer === 'refuse' && ask.type === 'give') {
        if (memoryBook) memoryBook.recordEvent(starter.id, responder.id, { kind: 'refused', day, gameTimeSec, big: false, fact: `refused you ${ask.item} D${day}` });
        if (drama && ask.item === 'antibiotics' && (starter.infected || starter.hp < 75)) {
          drama.recordMoment({ day, gameTimeSec, timeInfo, kind: 'refusedAntibiotics', botIds: [starter.id, responder.id], fact: `${responder.id} refused ${starter.id} antibiotics` });
        }
        return { outcome: 'refused', detail: `asks: ${ask.item} -> REFUSE` };
      }
      return { outcome: 'refused', detail: `offers: ${ask.item} -> REFUSE` };
    }
    if (ask.type === 'plan') {
      if (answer === 'accept') {
        const promiser = ask.forWho === 'you' ? responder : starter;
        const other = promiser.id === starter.id ? responder : starter;
        if (promises) promises.addPromise({ fromId: promiser.id, toId: other.id, projectId: ask.project, placeId: ask.place, text: ask.place ? `${ask.project} at ${ask.place}` : ask.project, nowSec: gameTimeSec, day });
        const pBrain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(promiser.id) : null;
        if (pBrain && typeof pBrain.setAiProjectPlan === 'function') {
          const curPs = pBrain.getProjectsState?.();
          if (!curPs || curPs.planSource !== 'ai' || !curPs.dailyPlan?.includes(ask.project)) {
            const nextPlan = [ask.project, ...(curPs?.dailyPlan || []).filter((id) => id !== ask.project)].slice(0, 4);
            pBrain.setAiProjectPlan(nextPlan, day, curPs?.aiNote || `agreed with ${other.id}`);
          }
        }
        if (decisionLog) decisionLog.record({ gameTime: formatClockStamp(timeInfo), gameTimeSec, botId: promiser.id, kind: 'social_plan', goal: 'projectPlan', targetId: ask.project, source: 'ai', reason: 'agreed_plan', data: { botId: promiser.id, projectId: ask.project, placeId: ask.place } });
        if (typeof onRaidProposal === 'function' && ask.place && /(?:police|army)/i.test(ask.place)) {
          onRaidProposal({ proposerId: starter.id, placeId: ask.place, gameTimeSec, day });
        }
        return { outcome: 'agreed_plan', detail: `plan: ${ask.project} -> ACCEPT` };
      }
      return { outcome: 'refused_plan', detail: `plan: ${ask.project} -> REFUSE` };
    }
    return { outcome: 'none' };
  }

  function runTurn2ForConv(conv, starter, listener, ctx, nowSec) {
    if (!conv || conv.turn2Started || activeConv !== conv) return;
    conv.turn2Started = true;
    conv.turn = 2;
    const { world, clock, onBubble = null } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    const turnCtx = { ...ctx, day, places: getKnownPlaceIds(world) };
    conv.pendingAiCount = (Number(conv.pendingAiCount) || 0) + 1;
    conv.pendingAiSinceMs = Date.now();
    runBotTurn({ bot: listener, other: starter, turn: 2, incomingSay: conv.pendingSay || '', incomingAsk: conv.pendingAsk || null, ctx: turnCtx }).then((t2) => {
      conv.pendingAiCount = Math.max(0, (Number(conv.pendingAiCount) || 1) - 1);
      if (activeConv !== conv) return;
      const liveSec = Math.max(nowSec, Number(ctx.botManager?.getElapsedGameSec?.() ?? nowSec));
      const liveTime = clock?.getTime?.() || world?.getTime?.() || timeInfo;
      conv.prompts.push({ botId: listener.id, prompt: t2.prompt });
      const out = applyTurn2Outcome(starter, listener, conv.pendingAsk || null, t2.answer, { ...ctx, gameTimeSec: liveSec, day: Math.max(1, Math.floor(Number(liveTime?.day ?? day))) });
      addChatLine({ timeInfo: liveTime, gameTimeSec: liveSec, speaker: listener.id, listener: starter.id, kind: 'chat', text: t2.say, meta: out.detail || t2.answer });
      if (typeof onBubble === 'function') onBubble({ botId: listener.id, text: t2.say, kind: 'chat', durationSec: cfg.bubbleRealSec });
      conv.turnsDone = 2; conv.turnsLeft = 0;
      conv.result = { turn1: conv.turn1 || null, turn2: t2, outcome: out };
      if (!ctx.syncFinish && liveSec > nowSec + 1) {
        conv.endAtSec = Math.max(conv.endAtSec, liveSec + cfg.chatTurnGameSec);
        if (chatLock?.extendGroup) chatLock.extendGroup(conv.participants, conv.endAtSec, liveSec);
      }
      if (ctx.syncFinish) {
        activeConv = null;
        if (chatLock) chatLock.releaseGroup([starter.id, listener.id], 'end', { bots: [starter, listener], botManager: ctx.botManager, botLog: ctx.botManager?.botLog, world, gameTimeSec: liveSec });
      }
    });
  }

  // === START_RUN_IN_CHAT (turn-based: turn 1 -> turn 2; deferred turn 2 allows mid-chat resume) ===
  function startRunInChat(starter, listener, ctx = {}) {
    const { world, clock, gameTimeSec = 0, onBubble = null, skipConditionCheck = false } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    if (!skipConditionCheck) {
      const chk = canStartRunIn(starter, listener, { ...ctx, gameTimeSec, day });
      if (!chk.ok) return { started: false, reason: chk.reason };
    } else if (activeConv) {
      return { started: false, reason: 'conv_active' };
    }
    if (typeof ctx.onChatStarted === 'function') ctx.onChatStarted([starter.id, listener.id]);

    if (chatsDay !== day) { chatsDay = day; chatsToday = 0; }
    chatsToday += 1;
    lastTalkByPair.set(pairKey(starter.id, listener.id), gameTimeSec);
    const conv = {
      kind: 'chat', participants: [starter.id, listener.id], startedSec: gameTimeSec,
      endAtSec: gameTimeSec + cfg.chatTurnGameSec * 2, turn: 1, turnsDone: 0, turnsLeft: 2,
      turn2AtSec: gameTimeSec + cfg.chatTurnGameSec, turn2Started: false, resumeCount: 0,
      pendingAsk: null, pendingSay: '', turn1: null, topic: 'chat', _ctx: ctx, prompts: [], result: null,
    };
    activeConv = conv;
    if (chatLock) {
      chatLock.acquireForParticipants([starter, listener], {
        kind: 'chat', gameTimeSec, endAtSec: conv.endAtSec, botManager: ctx.botManager, botLog: ctx.botManager?.botLog, world,
      });
    } else {
      starter.clearPath(); listener.clearPath();
      starter.facePoint(listener.x, listener.z); listener.facePoint(starter.x, starter.z);
    }
    const turnCtx = { ...ctx, day, places: getKnownPlaceIds(world) };

    conv.pendingAiCount = 1; conv.pendingAiSinceMs = Date.now();
    runBotTurn({ bot: starter, other: listener, turn: 1, ctx: turnCtx }).then((t1) => {
      conv.pendingAiCount = Math.max(0, (Number(conv.pendingAiCount) || 1) - 1);
      if (activeConv !== conv) return;
      const liveSec = Math.max(gameTimeSec, Number(ctx.botManager?.getElapsedGameSec?.() ?? gameTimeSec));
      const liveTime = clock?.getTime?.() || world?.getTime?.() || timeInfo;
      conv.turn1 = t1; conv.pendingAsk = t1.ask || null; conv.pendingSay = t1.say || '';
      conv.topic = t1.ask ? (t1.ask.item || t1.ask.project || t1.ask.type) : (t1.feel || 'chat');
      conv.turnsDone = 1; conv.turnsLeft = 1;
      conv.prompts.push({ botId: starter.id, prompt: t1.prompt });
      const meta1 = t1.ask ? (t1.ask.type === 'plan' ? `proposes: ${t1.ask.project}` : `${t1.ask.type}: ${t1.ask.item}`) : t1.feel;
      addChatLine({ timeInfo: liveTime, gameTimeSec: liveSec, speaker: starter.id, listener: listener.id, kind: 'chat', text: t1.say, meta: meta1 });
      if (typeof onBubble === 'function') onBubble({ botId: starter.id, text: t1.say, kind: 'chat', durationSec: cfg.bubbleRealSec });
      if (!ctx.syncFinish && liveSec > gameTimeSec + 1) {
        conv.turn2AtSec = liveSec + Math.min(36, cfg.chatTurnGameSec);
        conv.endAtSec = liveSec + cfg.chatTurnGameSec * 2;
        if (chatLock?.extendGroup) chatLock.extendGroup(conv.participants, conv.endAtSec, liveSec);
      }
      if (ctx.syncFinish) runTurn2ForConv(conv, starter, listener, ctx, liveSec + cfg.chatTurnGameSec);
    });
    return { started: true, conv };
  }

  // === RESUME_RUN_IN_CHAT (remaining turns only, no Turn-1 call, no daily cap, ignores 2h cooldown) ===
  function resumeRunInChat(starter, listener, rec, ctx = {}) {
    if (activeConv || !starter || !listener || !rec) return { started: false, reason: 'cannot_resume' };
    const { world, gameTimeSec = 0 } = ctx;
    const remTurns = Math.max(1, Math.floor(Number(rec.turnsLeft || 1)));
    const conv = {
      kind: 'chat', participants: [starter.id, listener.id], startedSec: gameTimeSec,
      endAtSec: gameTimeSec + cfg.chatTurnGameSec * remTurns, turn: 2, turnsDone: Number(rec.turnsDone || 1),
      turnsLeft: remTurns, turn2AtSec: gameTimeSec + Math.min(36, cfg.chatTurnGameSec), turn2Started: false,
      resumed: true, resumeCount: Number(rec.resumeCount || 0) + 1,
      pendingAsk: rec.pendingAsk ? JSON.parse(JSON.stringify(rec.pendingAsk)) : null,
      pendingSay: String(rec.pendingSay || ''), turn1: rec.turn1 || null, topic: String(rec.topic || 'chat'),
      _ctx: ctx, prompts: [], result: null,
    };
    activeConv = conv;
    if (chatLock) {
      chatLock.acquireForParticipants([starter, listener], {
        kind: 'chat', gameTimeSec, endAtSec: conv.endAtSec, botManager: ctx.botManager, botLog: ctx.botManager?.botLog, world,
      });
    } else {
      starter.clearPath(); listener.clearPath();
      starter.facePoint(listener.x, listener.z); listener.facePoint(starter.x, starter.z);
    }
    if (ctx.syncFinish) runTurn2ForConv(conv, starter, listener, ctx, gameTimeSec);
    return { started: true, conv };
  }

  function tickActive(gameTimeSec, bots, ctx = {}) {
    if (!activeConv) return;
    if (abortActiveIfDanger(bots, { ...ctx, gameTimeSec })) return;
    if (activeConv.kind === 'chat' && !activeConv.turn2Started && activeConv.turnsDone >= 1 && activeConv.turnsLeft > 0) {
      const lock0 = chatLock?.getLock?.(activeConv.participants[0]);
      const dueByTime = gameTimeSec >= activeConv.turn2AtSec || (lock0 && lock0.heldGameSec >= Math.max(18, activeConv.turn2AtSec - activeConv.startedSec));
      if (dueByTime) {
        const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));
        const s = byId.get(activeConv.participants[0]); const l = byId.get(activeConv.participants[1]);
        if (s && l) runTurn2ForConv(activeConv, s, l, { ...(activeConv._ctx || {}), ...ctx }, gameTimeSec);
      }
    }
    const awaitingAi = Boolean(activeConv && Number(activeConv.pendingAiCount) > 0 && (Date.now() - Number(activeConv.pendingAiSinceMs || 0)) < 20000);
    if (activeConv && activeConv.kind === 'chat' && !awaitingAi && gameTimeSec >= activeConv.endAtSec) {
      const parts = [...activeConv.participants];
      activeConv = null;
      if (chatLock) chatLock.releaseGroup(parts, 'end', { ...ctx, bots, gameTimeSec });
    }
  }

  function formatChatSection() {
    const lines = ['== CHAT =='];
    if (droppedLines > 0) lines.push(archivedChatLines.length ? `  (older ${droppedLines} lines kept below from the full archive)` : `  (older ${droppedLines} lines dropped)`);
    for (const ln of archivedChatLines) lines.push(`  ${ln}`);
    if (!chatLog.length) { lines.push('  (no chat lines)'); return lines; }
    for (const e of chatLog) lines.push(`  ${e.line}`);
    if (chatLock) lines.push(`  ${chatLock.formatLockFooter()}`);
    return lines;
  }

  function serialize() {
    return {
      chatsDay, chatsToday, droppedLines,
      lastTalkByPair: Object.fromEntries(lastTalkByPair.entries()),
      chatLog: chatLog.slice(-cfg.chatLogMaxLines).map((e) => ({ ...e })),
    };
  }

  function restore(data) {
    activeConv = null;
    lastTalkByPair.clear();
    chatLog.length = 0;
    archivedChatLines.length = 0;
    if (!data || typeof data !== 'object') return;
    chatsDay = Number(data.chatsDay || 0);
    chatsToday = Number(data.chatsToday || 0);
    droppedLines = Number(data.droppedLines || 0);
    if (data.lastTalkByPair && typeof data.lastTalkByPair === 'object') {
      for (const [k, v] of Object.entries(data.lastTalkByPair)) if (Number.isFinite(v)) lastTalkByPair.set(k, Number(v));
    }
    if (Array.isArray(data.chatLog)) for (const e of data.chatLog) if (e && e.line) chatLog.push({ ...e });
  }

  return {
    canStartRunIn, startRunInChat, resumeRunInChat, tickActive, abortActiveIfDanger, addChatLine, isBotCalmForTalk,
    getChatsToday: () => chatsToday,
    isConversationActive: () => activeConv !== null,
    isAwaitingAi: () => Boolean(activeConv && Number(activeConv.pendingAiCount) > 0 && (Date.now() - Number(activeConv.pendingAiSinceMs || 0)) < 20000),
    getActiveConversation: () => activeConv,
    setActiveConversation: (c) => { activeConv = c; },
    isBotInTalk: (botId) => Boolean(activeConv && activeConv.participants?.includes(botId)),
    getChatLog: () => chatLog.map((e) => ({ ...e })),
    formatChatSection,
    onChatLine(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
    serialize, restore,
  };
}
