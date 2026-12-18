// === SOCIAL_SYSTEM ===
// Pure coordinator wiring memoryBook, promises, talk, meeting, shouts, diary, and drama.
// Keeps hooks inside botManager.js and main.js tiny (1-5 lines). Zero Three.js, DOM, window.

import { TAGS } from '../world/worldIndex.js';
import { hasUsableWeapon } from './equip.js';
import { createMemoryBook, resolveSocialConfig } from './memoryBook.js';
import { createPromiseStore } from './promises.js';
import { createDramaTracker } from './drama.js';
import { createShoutSystem } from './shouts.js';
import { createTalkSystem } from './talk.js';
import { createChatLockManager } from './chatLock.js';
import { createChatResume } from './chatResume.js';
import { createMeetingSystem } from './meeting.js';
import { createDiarySystem } from './diary.js';
import { redact } from '../ai/aiStats.js';
import { registerInfectionHooks } from './infection.js';

export function createSocialSystem({
  world = null, config = null, clock = null, rng = null, events = null,
  botManager = null, aiController = null, decisionLog = null,
} = {}) {
  const cfg = resolveSocialConfig(config);
  const memoryBook = createMemoryBook(config);
  const promises = createPromiseStore(config);
  const drama = createDramaTracker(config);
  const shouts = createShoutSystem(config);
  const chatLock = createChatLockManager(config);
  const diary = createDiarySystem({ config, memoryBook, promises, drama });
  let chatResume = null;
  const talk = createTalkSystem({ config, memoryBook, promises, drama, diary, chatLock, onBroken: (conv, reason, ctx) => { if (chatResume) chatResume.onConversationBroken(conv, reason, ctx); } });
  const meeting = createMeetingSystem({ config, talk, memoryBook, promises, diary, chatLock });
  chatResume = createChatResume({ config, talk, meeting, chatLock });

  let linkedAi = aiController || null;
  let linkedDecisionLog = decisionLog || null;
  let linkedBotManager = botManager || null;
  let spawnGameSec = null;
  let lastPollMin = -1;
  let lastConvEndedSec = -Infinity;
  const killsTodayByBot = new Map();
  const bittenTodayByBot = new Map();
  const reportedDead = new Set();
  let trackDay = 0;

  const bubbleListeners = new Set();
  const spotlightListeners = new Set();
  const emitBubble = (b) => { for (const fn of [...bubbleListeners]) { try { fn(b); } catch { /* ignore */ } } };
  const emitSpotlight = (m) => { for (const fn of [...spotlightListeners]) { try { fn(m); } catch { /* ignore */ } } };

  const curTimeInfo = () => clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
  const curDayNum = () => Math.max(1, Math.floor(Number(curTimeInfo().day ?? 1)));
  const getHomePos = () => {
    const h = world?.objectsWith?.(TAGS.HOME_BASE)?.[0];
    return h?.pose ? { x: h.pose.x, z: h.pose.z } : null;
  };

  function resetDailyCountersIfNeeded(day) {
    if (trackDay !== day) {
      trackDay = day;
      killsTodayByBot.clear();
      bittenTodayByBot.clear();
    }
  }

  drama.setOnMoment((rec) => { if (rec && rec.score >= cfg.spotlightMinScore) emitSpotlight(rec); });
  function recordDramaAndEmit(rec) { return rec; }

  // === EVENT HOOKS (called from combat, zombieVerbs, world:changed, wave:spawned) ===
  function onZombieKilled(killerBody, zombie, bots = [], gameTimeSec = 0) {
    const timeInfo = curTimeInfo();
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    resetDailyCountersIfNeeded(day);
    killsTodayByBot.set(killerBody.id, (killsTodayByBot.get(killerBody.id) || 0) + 1);
    shouts.tryShout(killerBody.id, 'killed_zombie', {
      gameTimeSec, timeInfo, rng,
      onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble,
    });
    const saved = memoryBook.onZombieKilled(killerBody, zombie, bots, { day, gameTimeSec });
    for (const s of saved) {
      recordDramaAndEmit(drama.recordMoment({
        day, gameTimeSec, timeInfo, kind: 'savedLife',
        botIds: [s.victimId, s.killerId], fact: `${killerBody?.name || s.killerId} saved ${bots.find((x) => x && x.id === s.victimId)?.name || s.victimId}'s life`,
      }));
    }
    recordDramaAndEmit(drama.noteFightEvent(killerBody.id, { day, gameTimeSec, timeInfo, desc: 'a heavy fight', botName: killerBody.name }));
  }

  registerInfectionHooks(world, {
    events,
    onInfected: (ev) => { const t = ev?.time || curTimeInfo(), gs = linkedBotManager?.getElapsedGameSec?.() || 0; shouts.tryShout(ev.botId, 'infected', { gameTimeSec: gs, timeInfo: t, rng, onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble }); recordDramaAndEmit(drama.recordMoment({ day: t.day || 1, gameTimeSec: gs, timeInfo: t, kind: 'infected', score: 7, botIds: [ev.botId], fact: `${ev.bot?.name || ev.botId} got infected — needs antibiotics` })); },
    onCured: (ev) => { const t = ev?.time || curTimeInfo(), gs = linkedBotManager?.getElapsedGameSec?.() || 0; shouts.tryShout(ev.botId, 'cured', { gameTimeSec: gs, timeInfo: t, rng, onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble }); },
    onTurned: (ev) => { const t = ev?.time || curTimeInfo(), gs = linkedBotManager?.getElapsedGameSec?.() || 0; reportedDead.add(ev.botId); recordDramaAndEmit(drama.recordMoment({ day: t.day || 1, gameTimeSec: gs, timeInfo: t, kind: 'death', score: 10, botIds: [ev.botId], fact: `${ev.bot?.name || ev.botId} turned into a zombie` })); },
  });

  function onBotBitten(victimBody, zombie, bots = [], gameTimeSec = 0) {
    const timeInfo = curTimeInfo();
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    resetDailyCountersIfNeeded(day);
    bittenTodayByBot.set(victimBody.id, true);
    shouts.tryShout(victimBody.id, 'bitten', {
      gameTimeSec, timeInfo, rng,
      onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble,
    });
    const getGoal = (id) => linkedBotManager?.getBotGoal?.(id) || null;
    const abandoned = memoryBook.onBotBitten(victimBody, zombie, bots, getGoal, { day, gameTimeSec });
    for (const ab of abandoned) {
      recordDramaAndEmit(drama.recordMoment({
        day, gameTimeSec, timeInfo, kind: 'betrayal',
        botIds: [ab.victimId, ab.otherId], fact: `${ab.otherId} ran away while ${ab.victimId} was bitten`,
      }));
    }
    recordDramaAndEmit(drama.noteFightEvent(victimBody.id, { day, gameTimeSec, timeInfo, desc: 'getting mauled' }));
  }

  function onWaveStarted(bots = [], gameTimeSec = 0) {
    const timeInfo = curTimeInfo();
    const firstAlive = bots.find((b) => b && !b.dead);
    if (firstAlive) {
      shouts.tryShout(firstAlive.id, 'wave_starting', {
        gameTimeSec, timeInfo, rng,
        onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble,
      });
    }
  }

  function onBaseBreached(ev, bots = [], gameTimeSec = 0) {
    const timeInfo = curTimeInfo();
    const alive = bots.filter((b) => b && !b.dead);
    if (alive.length < 2) return;
    meeting.startMeeting(
      { eventKind: 'repair_base', proposerId: alive[0].id, target: ev?.buildingId || 'maple_house', fact: `${ev?.kind || 'barricade'} breached (${ev?.id || ''})` },
      { bots: alive, world, clock, botManager: linkedBotManager, aiController: linkedAi, decisionLog: linkedDecisionLog, gameTimeSec, onBubble: emitBubble }
    );
  }

  // === TICK (called from botManager.update each sub-step; cheap ~1x/game-min polls) ===
  function tick(gameTimeSec, { bots = [], zombies = [] } = {}) {
    if (!Array.isArray(bots) || !bots.length) return;
    if (spawnGameSec === null) spawnGameSec = gameTimeSec;
    const timeInfo = curTimeInfo();
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    resetDailyCountersIfNeeded(day);

    // Always abort active talk immediately if any break rule fires!
    const liveSocialCtx = { bots, zombies, world, clock, botManager: linkedBotManager, aiController: linkedAi, decisionLog: linkedDecisionLog, rng, gameTimeSec, onBubble: emitBubble };
    const prevConv = talk.getActiveConversation();
    talk.tickActive(gameTimeSec, bots, liveSocialCtx);
    if (prevConv && !talk.isConversationActive()) {
      lastConvEndedSec = gameTimeSec;
      if (prevConv.pendingRaidProposal) { const rp = prevConv.pendingRaidProposal; meeting.startMeeting({ eventKind: 'raid', proposerId: rp.proposerId, target: rp.placeId, fact: `Raid proposal for ${rp.placeId}` }, liveSocialCtx); }
    }
    if (chatResume.isWalking()) chatResume.tickWalking(gameTimeSec, bots, liveSocialCtx);

    // Detect bot deaths for Drama score 10
    for (const b of bots) {
      if (b && b.dead && !reportedDead.has(b.id)) {
        reportedDead.add(b.id);
        recordDramaAndEmit(drama.recordMoment({
          day, gameTimeSec, timeInfo, kind: 'death', botIds: [b.id],
          fact: `${b.name || b.id} died (${b.deathCause || 'unknown'})`,
        }));
      }
    }

    const curMin = Math.floor(gameTimeSec / 60);
    if (curMin === lastPollMin) return;
    lastPollMin = curMin;

    // 1. Hourly promise check
    promises.checkPromises({ bots, botManager: linkedBotManager, world, clock, memoryBook, drama, gameTimeSec });

    // 2. Free shouts (0 AI)
    shouts.pollBotShouts(bots, {
      gameTimeSec, timeInfo, rng, zombies, homePos: getHomePos(),
      hasUsableWeaponFn: (b) => hasUsableWeapon(b, config),
      onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble,
    });

    // 3. Nightly diary (21:00 or sleep)
    const diaryCtx = { world, clock, botManager: linkedBotManager, aiController: linkedAi, gameTimeSec };
    for (const b of bots) {
      if (!b || b.dead || b.escaped) continue;
      diary.pollNightlyDiaries([b], {
        ...diaryCtx,
        killsToday: killsTodayByBot.get(b.id) || 0,
        bittenToday: Boolean(bittenTodayByBot.get(b.id)),
      });
    }

    // 4. Meetings (postponed retries, hurt+antibiotics, pre-horde)
    const socialCtx = {
      bots, zombies, world, clock, botManager: linkedBotManager,
      aiController: linkedAi, decisionLog: linkedDecisionLog, rng, gameTimeSec,
      onBubble: emitBubble,
      onRaidProposal: ({ proposerId, placeId }) => {
        meeting.startMeeting({ eventKind: 'raid', proposerId, target: placeId, fact: `Raid proposal for ${placeId}` }, socialCtx);
      },
    };
    meeting.pollMeetings(socialCtx);

    // 4b. Resume interrupted chat/meeting when possible (once per game minute; never same tick a chat ended)
    if ((gameTimeSec - lastConvEndedSec) >= 60) chatResume.poll(gameTimeSec, bots, socialCtx);

    // 5. Run-in chats (wait 3 game min after spawn so bots fan out cleanly first)
    if (!talk.isConversationActive() && !chatResume.isWalking() && (gameTimeSec - spawnGameSec) >= 180 && (gameTimeSec - lastConvEndedSec) >= 60) {
      const alive = bots.filter((b) => b && !b.dead && !b.escaped);
      for (let i = 0; i < alive.length && !talk.isConversationActive(); i += 1) {
        for (let j = i + 1; j < alive.length && !talk.isConversationActive(); j += 1) {
          const chk = talk.canStartRunIn(alive[i], alive[j], { world, bots: alive, botManager: linkedBotManager, zombies, gameTimeSec, day });
          if (chk.ok) {
            talk.startRunInChat(alive[i], alive[j], { ...socialCtx, onChatStarted: (ids) => chatResume.clearForParticipants(ids) });
            break;
          }
        }
      }
    }
  }

  function getPromptExtras(botId, currentDay = null) {
    const day = Number.isFinite(currentDay) ? currentDay : curDayNum();
    return {
      promiseLine: promises.getPromptLineForBot(botId),
      diaryIntentionLine: diary.getDawnIntentionLine(botId, day),
    };
  }

  function formatDownloadLogSections(botIds = [], apiKeys = '') {
    const day = curDayNum();
    const parts = [
      ...talk.formatChatSection(),
      '',
      ...memoryBook.formatTrustSection(botIds, day),
      '',
      ...diary.formatDiarySection(),
      '',
      ...drama.formatSpotlightsSection(),
    ];
    return redact(parts.join('\n'), apiKeys);
  }

  function serialize() {
    return {
      spawnGameSec, lastPollMin, trackDay, reportedDead: [...reportedDead],
      memoryBook: memoryBook.serialize(),
      promises: promises.serialize(),
      talk: talk.serialize(),
      meeting: meeting.serialize(),
      shouts: shouts.serialize(),
      diary: diary.serialize(),
      drama: drama.serialize(),
      chatLock: chatLock.serialize(),
      chatResume: chatResume.serialize(),
    };
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return;
    spawnGameSec = Number.isFinite(data.spawnGameSec) ? Number(data.spawnGameSec) : null;
    lastPollMin = Number.isFinite(data.lastPollMin) ? Number(data.lastPollMin) : -1;
    trackDay = Number.isFinite(data.trackDay) ? Number(data.trackDay) : 0;
    reportedDead.clear(); if (Array.isArray(data.reportedDead)) for (const id of data.reportedDead) if (id) reportedDead.add(String(id));
    if (data.memoryBook) memoryBook.restore(data.memoryBook);
    if (data.promises) promises.restore(data.promises);
    if (data.talk) talk.restore(data.talk);
    if (data.meeting) meeting.restore(data.meeting);
    if (data.shouts) shouts.restore(data.shouts);
    if (data.diary) diary.restore(data.diary);
    if (data.drama) drama.restore(data.drama);
    if (data.chatLock) chatLock.restore(data.chatLock);
    if (data.chatResume) chatResume.restore(data.chatResume);
  }

  return {
    tick, onZombieKilled, onBotBitten, onWaveStarted, onBaseBreached,
    getPromptExtras, formatDownloadLogSections,
    isBotInTalk: (botId) => chatLock.isLocked(botId) || talk.isBotInTalk(botId),
    tickChatLock: (body, dt, { zombies = [], gameTimeSec = 0, gameSec = null } = {}) => chatLock.tickLockedBot(body, world, dt, {
      bots: linkedBotManager?.getBots?.() || [], botManager: linkedBotManager, botLog: linkedBotManager?.botLog, zombies, gameTimeSec, gameSec, isAwaitingAi: () => talk.isAwaitingAi(),
      onConversationBroken: (reason) => {
        lastConvEndedSec = gameTimeSec;
        const brokenConv = talk.getActiveConversation();
        talk.setActiveConversation(null);
        if (brokenConv && reason && reason !== 'end' && reason !== 'timeout') {
          chatResume.onConversationBroken(brokenConv, reason, { bots: linkedBotManager?.getBots?.() || [], botManager: linkedBotManager, botLog: linkedBotManager?.botLog, world, gameTimeSec });
        }
      },
    }),
    setAiController: (ctrl) => { linkedAi = ctrl || null; },
    setDecisionLog: (dl) => { linkedDecisionLog = dl || null; },
    setBotManager: (bm) => { linkedBotManager = bm || null; },
    getSubsystems: () => ({ memoryBook, promises, talk, meeting, shouts, diary, drama, chatLock, chatResume }),
    onBubble(fn) { if (typeof fn !== 'function') return () => {}; bubbleListeners.add(fn); return () => bubbleListeners.delete(fn); },
    onSpotlight(fn) { if (typeof fn !== 'function') return () => {}; spotlightListeners.add(fn); return () => spotlightListeners.delete(fn); },
    serialize, restore,
  };
}


