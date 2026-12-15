// === TALK_SYSTEM ===
// Turn-based run-in chats (max 3 turns, each bot uses ITS OWN AI call or template),
// shared 1-conversation-at-a-time lock (run-in or meeting), pair cooldown (2h),
// daily cap (6), 12m zombie alert cancel, real item transfer, and capped == CHAT == log.
// Zero Three.js, zero DOM, zero window.

import { formatClockStamp } from './botLog.js';
import { equipBest } from './equip.js';
import { resolveDangerConfig, getFreshZombies } from './dangerModel.js';
import { resolveSocialConfig } from './memoryBook.js';
import {
  buildChatPrompt, validateChatTurn1, validateChatTurn2, validateChatTurn3,
  templateChatTurn1, templateChatTurn2,
} from '../ai/chatAi.js';
import { redact } from '../ai/aiStats.js';

const CHAT_SYS_PROMPT = 'You are a survivor speaking briefly in character. Reply with a single JSON object only.';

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
  if (!taker.canAddItem(itemId, 1)) return { ok: false, reason: 'inventory_full' };
  const rem = giver.removeItem(itemId, 1);
  if (!rem.ok) return { ok: false, reason: rem.reason || 'remove_failed' };
  const add = taker.addItem(itemId, 1);
  if (!add.ok) { giver.addItem(itemId, 1); return { ok: false, reason: add.reason || 'add_failed' }; }
  equipBest(giver, config, { botLog, world });
  equipBest(taker, config, { botLog, world });
  return { ok: true, reason: 'given' };
}

// === CREATE_TALK_SYSTEM ===
export function createTalkSystem({ config = null, memoryBook = null, promises = null, drama = null, diary = null } = {}) {
  const cfg = resolveSocialConfig(config);
  const dCfg = resolveDangerConfig(config);
  let activeConv = null; // shared single-conversation lock: { kind: 'chat'|'meeting', participants: [...], ... }
  const lastTalkByPair = new Map(); // "bot1|bot2" -> gameTimeSec
  let chatsDay = 0;
  let chatsToday = 0;
  const chatLog = [];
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
      chatLog.shift();
      droppedLines += 1;
    }
    for (const fn of [...listeners]) { try { fn(entry); } catch { /* ignore */ } }
    return entry;
  }

  function isBotCalmForTalk(body, { botManager = null, zombies = [], gameTimeSec = 0 } = {}) {
    if (!body || body.dead || body.vault) return false;
    const critAt = Number(config?.needs?.criticalAt ?? 10);
    if (body.hunger <= critAt || body.thirst <= critAt || body.energy <= critAt) return false;
    if (body.running || body.currentAction?.hiding) return false;
    const goal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(body.id) : null;
    if (goal && Number.isFinite(goal.tier) && goal.tier <= 2) return false;
    if (goal && (goal.name === 'flee' || goal.name === 'hide' || goal.name === 'fight')) return false;
    for (const z of (Array.isArray(zombies) ? zombies : [])) {
      if (z && !z.dead && z.hp > 0 && Math.hypot(z.x - body.x, z.z - body.z) <= cfg.chatAlertM) return false;
    }
    const freshZ = getFreshZombies(body, cfg.chatAlertM, gameTimeSec, dCfg.clockSec);
    if (freshZ.length > 0) return false;
    return true;
  }

  function isBlockedByGoSolo(botA, botB, day) {
    if (!diary || !memoryBook) return false;
    const soloB = diary.getGoSoloForDay(botB.id, day);
    if (soloB?.active && memoryBook.getTrust(botB.id, botA.id, day) <= -25) return true;
    const soloA = diary.getGoSoloForDay(botA.id, day);
    if (soloA?.active && memoryBook.getTrust(botA.id, botB.id, day) <= -25) return true;
    return false;
  }

  function canStartRunIn(a, b, { botManager = null, zombies = [], gameTimeSec = 0, day = 1 } = {}) {
    if (activeConv) return { ok: false, reason: 'conv_active' };
    if (!a || !b || a.id === b.id || a.dead || b.dead) return { ok: false, reason: 'invalid_pair' };
    if (chatsDay !== day) { chatsDay = day; chatsToday = 0; }
    if (chatsToday >= cfg.chatMaxPerDay) return { ok: false, reason: 'daily_chat_cap' };
    if (Math.hypot(a.x - b.x, a.z - b.z) > cfg.chatDistM) return { ok: false, reason: 'too_far' };
    const lastSec = lastTalkByPair.get(pairKey(a.id, b.id));
    if (Number.isFinite(lastSec) && (gameTimeSec - lastSec) < cfg.chatPairCooldownGameSec) return { ok: false, reason: 'pair_cooldown' };
    if (isBlockedByGoSolo(a, b, day)) return { ok: false, reason: 'go_solo' };
    if (!isBotCalmForTalk(a, { botManager, zombies, gameTimeSec }) || !isBotCalmForTalk(b, { botManager, zombies, gameTimeSec })) {
      return { ok: false, reason: 'not_calm' };
    }
    return { ok: true, reason: 'ok' };
  }

  function abortActiveIfDanger(bots = [], { botManager = null, zombies = [], gameTimeSec = 0 } = {}) {
    if (!activeConv) return false;
    const byId = new Map(bots.filter(Boolean).map((b) => [b.id, b]));
    for (const pid of activeConv.participants) {
      const b = byId.get(pid);
      if (!b || !isBotCalmForTalk(b, { botManager, zombies, gameTimeSec })) {
        activeConv = null;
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

    if (!aiController || typeof aiController.requestSocialCall !== 'function') {
      return { then(fn) { return fn(makeFallback()); } };
    }
    const callP = aiController.requestSocialCall({
      botId: bot.id, kind: 'chat', prompt, systemPrompt: CHAT_SYS_PROMPT, maxTokens: 110, clock, world,
    });
    return callP.then((res) => {
      if (!res || !res.ok) return makeFallback();
      const chk = turn === 1
        ? validateChatTurn1(res.text, { speaker: bot, listener: other, places, maxWords: cfg.chatMaxWords, apiKeys: res.apiKey })
        : (turn === 2
          ? validateChatTurn2(res.text, { maxWords: cfg.chatMaxWords, apiKeys: res.apiKey })
          : validateChatTurn3(res.text, { maxWords: 30, apiKeys: res.apiKey }));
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
        if (drama && ask.item === 'antibiotics' && starter.hp < 75) {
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

  // === START_RUN_IN_CHAT (turn-based: turn 1 -> turn 2 -> optional short turn 3) ===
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

    if (chatsDay !== day) { chatsDay = day; chatsToday = 0; }
    chatsToday += 1;
    lastTalkByPair.set(pairKey(starter.id, listener.id), gameTimeSec);
    starter.clearPath(); listener.clearPath();
    starter.facePoint(listener.x, listener.z); listener.facePoint(starter.x, starter.z);

    const conv = {
      kind: 'chat', participants: [starter.id, listener.id], startedSec: gameTimeSec,
      endAtSec: gameTimeSec + cfg.chatTurnGameSec * 2, turn: 1, prompts: [], result: null,
    };
    activeConv = conv;
    const places = getKnownPlaceIds(world);
    const turnCtx = { ...ctx, day, places };

    runBotTurn({ bot: starter, other: listener, turn: 1, ctx: turnCtx }).then((t1) => {
      if (activeConv !== conv) return;
      conv.prompts.push({ botId: starter.id, prompt: t1.prompt });
      const meta1 = t1.ask ? (t1.ask.type === 'plan' ? `proposes: ${t1.ask.project}` : `${t1.ask.type}: ${t1.ask.item}`) : t1.feel;
      addChatLine({ timeInfo, gameTimeSec, speaker: starter.id, listener: listener.id, kind: 'chat', text: t1.say, meta: meta1 });
      if (typeof onBubble === 'function') onBubble({ botId: starter.id, text: t1.say, kind: 'chat', durationSec: cfg.bubbleRealSec });

      conv.turn = 2;
      runBotTurn({ bot: listener, other: starter, turn: 2, incomingSay: t1.say, incomingAsk: t1.ask, ctx: turnCtx }).then((t2) => {
        if (activeConv !== conv) return;
        conv.prompts.push({ botId: listener.id, prompt: t2.prompt });
        const out = applyTurn2Outcome(starter, listener, t1.ask, t2.answer, { ...ctx, gameTimeSec, day });
        addChatLine({ timeInfo, gameTimeSec: gameTimeSec + cfg.chatTurnGameSec, speaker: listener.id, listener: starter.id, kind: 'chat', text: t2.say, meta: out.detail || t2.answer });
        if (typeof onBubble === 'function') onBubble({ botId: listener.id, text: t2.say, kind: 'chat', durationSec: cfg.bubbleRealSec });
        conv.result = { turn1: t1, turn2: t2, outcome: out };
        if (ctx.syncFinish) activeConv = null;
      });
    });

    return { started: true, conv };
  }

  function tickActive(gameTimeSec, bots, ctx = {}) {
    if (!activeConv) return;
    if (abortActiveIfDanger(bots, { ...ctx, gameTimeSec })) return;
    if (activeConv.kind === 'chat' && gameTimeSec >= activeConv.endAtSec) {
      activeConv = null;
    }
  }

  function formatChatSection() {
    const lines = ['== CHAT =='];
    if (droppedLines > 0) lines.push(`  (older ${droppedLines} lines dropped)`);
    if (!chatLog.length) { lines.push('  (no chat lines)'); return lines; }
    for (const e of chatLog) lines.push(`  ${e.line}`);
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
    canStartRunIn, startRunInChat, tickActive, abortActiveIfDanger, addChatLine, isBotCalmForTalk,
    isConversationActive: () => activeConv !== null,
    getActiveConversation: () => activeConv,
    setActiveConversation: (c) => { activeConv = c; },
    isBotInTalk: (botId) => Boolean(activeConv && activeConv.participants?.includes(botId)),
    getChatLog: () => chatLog.map((e) => ({ ...e })),
    formatChatSection,
    onChatLine(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
    serialize, restore,
  };
}
