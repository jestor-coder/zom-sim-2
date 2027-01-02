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
import { extractSpokenWeapon } from '../ai/chatAi.js';
import { formatClockStamp } from './botLog.js';
import { resolveShortPlaceForPoint } from './memory.js';
import { registerInfectionHooks } from './infection.js';
import { createSquadRaidSystem } from './squadRaids.js';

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
  const squads = createSquadRaidSystem({
    world, config, clock, talk,
    onSquadBail: ({ leaverName, targetPlace, remainingIds, reason }) => {
      const tNow = curTimeInfo();
      const stamp = formatClockStamp(tNow);
      const fact = `${leaverName} left ${targetPlace} squad (${reason}; ${remainingIds.length} left)`;
      for (const mid of remainingIds) {
        linkedBotManager?.getBotBrain?.(mid)?.recordAiEvent?.(stamp, fact);
        linkedAi?.notifyBigEvent?.('squad_bail', mid, fact, { priority: 'urgent', targetPlace, leaverName, reason });
      }
    },
  });
  const meeting = createMeetingSystem({ config, talk, memoryBook, promises, diary, chatLock, squads });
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
  const worldEventsByDay = new Map(); // day -> string[] (team-wide & world facts for diaries)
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

  function recordWorldEvent(day, fact) {
    const clean = String(fact || '').trim();
    if (!clean) return;
    const d = Math.max(1, Math.floor(Number(day) || 1));
    if (!worldEventsByDay.has(d)) worldEventsByDay.set(d, []);
    const arr = worldEventsByDay.get(d);
    if (!arr.includes(clean)) {
      arr.push(clean);
      if (arr.length > 10) arr.shift();
    }
    for (const k of [...worldEventsByDay.keys()]) if (d - k > 3) worldEventsByDay.delete(k);
  }
  const getWorldEventsForDay = (day) => [...(worldEventsByDay.get(Math.max(1, Math.floor(Number(day) || 1))) || [])];

  function recordAiMilestone(bots, timeInfo, text, filterFn = null) {
    if (!text || !linkedBotManager) return;
    const stamp = formatClockStamp(timeInfo);
    const list = Array.isArray(bots) ? bots : (linkedBotManager.getBots?.() || []);
    for (const b of list) {
      if (!b || b.dead || b.escaped) continue;
      if (filterFn && !filterFn(b)) continue;
      linkedBotManager.getBotBrain?.(b.id)?.recordAiEvent?.(stamp, text);
    }
  }

  function shareTeammateKnowledge(a, b, { gameTimeSec = 0, day = 1, via = 'chat', sayA = '', sayB = '' } = {}) {
    if (!a || !b || a.id === b.id) return;
    const placeA = resolveShortPlaceForPoint(world, a.x, a.z);
    const placeB = resolveShortPlaceForPoint(world, b.x, b.z);
    if (via === 'radio') {
      const wA = extractSpokenWeapon(sayA);
      const wB = extractSpokenWeapon(sayB);
      const patchForA = { name: b.name, dead: Boolean(b.dead), x: null, z: null, place: placeB, seenAt: gameTimeSec, day, via };
      const patchForB = { name: a.name, dead: Boolean(a.dead), x: null, z: null, place: placeA, seenAt: gameTimeSec, day, via };
      if (wB !== undefined) patchForA.weapon = wB;
      if (wA !== undefined) patchForB.weapon = wA;
      a.memory?.noteTeammate?.(b.id, patchForA);
      b.memory?.noteTeammate?.(a.id, patchForB);
    } else {
      a.memory?.noteTeammate?.(b.id, { name: b.name, dead: Boolean(b.dead), x: b.x, z: b.z, place: placeB, weapon: b.heldItem || 'none', seenAt: gameTimeSec, day, via });
      b.memory?.noteTeammate?.(a.id, { name: a.name, dead: Boolean(a.dead), x: a.x, z: a.z, place: placeA, weapon: a.heldItem || 'none', seenAt: gameTimeSec, day, via });
    }
    // Propagate confirmed deaths between teammates who talk/radio/meet
    const aKnown = a.memory?.getTeammates?.() || [];
    const bKnown = b.memory?.getTeammates?.() || [];
    for (const t of aKnown) if (t.dead && t.id !== b.id) b.memory?.noteTeammate?.(t.id, { name: t.name, dead: true, deathDay: t.deathDay, place: t.place, seenAt: gameTimeSec, day, via });
    for (const t of bKnown) if (t.dead && t.id !== a.id) a.memory?.noteTeammate?.(t.id, { name: t.name, dead: true, deathDay: t.deathDay, place: t.place, seenAt: gameTimeSec, day, via });
  }

  function confirmNearbyDeathMemory(deadBot, bots, { day = 1, gameTimeSec = 0 } = {}) {
    if (!deadBot) return;
    const place = resolveShortPlaceForPoint(world, deadBot.x, deadBot.z);
    for (const o of (Array.isArray(bots) ? bots : [])) {
      if (!o || o.dead || o.escaped || o.id === deadBot.id) continue;
      if (Math.hypot(o.x - deadBot.x, o.z - deadBot.z) <= 30) {
        o.memory?.noteTeammate?.(deadBot.id, { name: deadBot.name || deadBot.id, dead: true, deathDay: deadBot.deathDay || day, x: deadBot.x, z: deadBot.z, place, seenAt: gameTimeSec, day, via: 'seen' });
      }
    }
  }

  function onRadioBroadcast(ev) {
    if (!ev) return;
    const t = ev.time || curTimeInfo();
    const day = Math.max(1, Math.floor(Number(t?.day ?? ev.day ?? 1)));
    const rawTxt = String(ev.text || ev || '').trim();
    if (!rawTxt) return;
    const shortTxt = rawTxt.length > 88 ? `${rawTxt.slice(0, 85)}...` : rawTxt;
    recordWorldEvent(day, `radio: ${shortTxt}`);
    recordAiMilestone(linkedBotManager?.getBots?.() || [], t, `radio: ${shortTxt.slice(0, 65)}`);
  }
  if (events && typeof events.on === 'function') events.on('endgame:radio', onRadioBroadcast);

  // === EVENT HOOKS (called from combat, zombieVerbs, world:changed, wave:spawned) ===
  function onZombieKilled(killerBody, zombie, bots = [], gameTimeSec = 0) {
    const timeInfo = curTimeInfo();
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    resetDailyCountersIfNeeded(day);
    killsTodayByBot.set(killerBody.id, (killsTodayByBot.get(killerBody.id) || 0) + 1);
    linkedBotManager?.getBotBrain?.(killerBody.id)?.recordAiEvent?.(formatClockStamp(timeInfo), `killed zombie (${killerBody.heldItem || 'melee'})`);
    shouts.tryShout(killerBody.id, 'killed_zombie', {
      gameTimeSec, timeInfo, rng,
      onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble,
    });
    const saved = memoryBook.onZombieKilled(killerBody, zombie, bots, { day, gameTimeSec });
    for (const s of saved) {
      recordDramaAndEmit(drama.recordMoment({
        day, gameTimeSec, timeInfo, kind: 'savedLife',
        botIds: [s.victimId, s.killerId], fact: `${s.killerId} saved ${s.victimId}'s life`,
      }));
    }
    recordDramaAndEmit(drama.noteFightEvent(killerBody.id, { day, gameTimeSec, timeInfo, desc: 'a heavy fight' }));
  }

  registerInfectionHooks(world, {
    events,
    onInfected: (ev) => {
      const t = ev?.time || curTimeInfo(), gs = linkedBotManager?.getElapsedGameSec?.() || 0, d = Math.max(1, Math.floor(Number(t?.day ?? 1)));
      const allB = linkedBotManager?.getBots?.() || []; const aliveN = allB.filter((x) => x && !x.dead).length;
      const nm = ev.bot?.name || ev.botId;
      recordWorldEvent(d, `${nm} infected (alive ${aliveN}/${allB.length || 4})`);
      shouts.tryShout(ev.botId, 'infected', { gameTimeSec: gs, timeInfo: t, rng, onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble });
      recordDramaAndEmit(drama.recordMoment({ day: d, gameTimeSec: gs, timeInfo: t, kind: 'infected', score: 7, botIds: [ev.botId], fact: `${nm} got infected — needs antibiotics` }));
    },
    onCured: (ev) => {
      const t = ev?.time || curTimeInfo(), gs = linkedBotManager?.getElapsedGameSec?.() || 0, d = Math.max(1, Math.floor(Number(t?.day ?? 1)));
      const nm = ev.bot?.name || ev.botId;
      recordWorldEvent(d, `${nm} cured of infection`);
      linkedBotManager?.getBotBrain?.(ev.botId)?.recordAiEvent?.(formatClockStamp(t), 'cured of infection');
      recordAiMilestone(linkedBotManager?.getBots?.() || [], t, `${nm} cured`, (b) => b.id !== ev.botId);
      shouts.tryShout(ev.botId, 'cured', { gameTimeSec: gs, timeInfo: t, rng, onChatLine: (r) => talk.addChatLine(r), onBubble: emitBubble });
    },
    onTurned: (ev) => {
      const t = ev?.time || curTimeInfo(), gs = linkedBotManager?.getElapsedGameSec?.() || 0, d = Math.max(1, Math.floor(Number(t?.day ?? 1)));
      reportedDead.add(ev.botId);
      const allB = linkedBotManager?.getBots?.() || []; const aliveN = allB.filter((x) => x && !x.dead).length;
      const nm = ev.bot?.name || ev.botId;
      recordWorldEvent(d, `${nm} turned into a zombie (alive ${aliveN}/${allB.length || 4})`);
      meeting.noteSurvivorDeath({ botId: ev.botId, name: nm, cause: 'turned', day: d });
      recordAiMilestone(allB, t, `${nm} turned`, (b) => b.id !== ev.botId);
      confirmNearbyDeathMemory(ev.bot, allB, { day: d, gameTimeSec: gs });
      recordDramaAndEmit(drama.recordMoment({ day: d, gameTimeSec: gs, timeInfo: t, kind: 'death', score: 10, botIds: [ev.botId], fact: `${nm} turned into a zombie` }));
    },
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

  function onWaveStarted(bots = [], gameTimeSec = 0, waveEv = null) {
    const timeInfo = curTimeInfo();
    const day = Math.max(1, Math.floor(Number(waveEv?.night ?? timeInfo?.day ?? 1)));
    const kind = String(waveEv?.kind || 'night');
    const cnt = Number(waveEv?.count || 0);
    if (kind === 'horde') recordWorldEvent(day, `horde night ${day}${cnt ? ` (${cnt} zombies)` : ''}`);
    else if (kind === 'siege') recordWorldEvent(day, `siege night ${day}${cnt ? ` (${cnt} zombies)` : ''}`);
    else if (cnt > 0) recordWorldEvent(day, `night ${day} wave (${cnt} zombies)`);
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
    const day = Math.max(1, Math.floor(Number(timeInfo?.day ?? 1)));
    const breachFact = `base breached (${ev?.kind || 'barricade'})`;
    recordWorldEvent(day, breachFact);
    recordAiMilestone(bots, timeInfo, breachFact);
    const alive = bots.filter((b) => b && !b.dead);
    if (alive.length < 2) return;
    meeting.startMeeting(
      { eventKind: 'repair_base', proposerId: alive[0].id, target: ev?.buildingId || 'maple_house', fact: `${ev?.kind || 'barricade'} breached (${ev?.id || ''})` },
      { bots: alive, world, clock, botManager: linkedBotManager, aiController: linkedAi, decisionLog: linkedDecisionLog, gameTimeSec, onBubble: emitBubble }
    );
  }

  function ensureStartMeeting(gameTimeSec, { bots = [], zombies = [] } = {}) {
    if (!Array.isArray(bots) || bots.length < 2) return null;
    if (spawnGameSec === null) spawnGameSec = gameTimeSec;
    const timeInfo = curTimeInfo();
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    return meeting.tryStartOpeningMeeting({
      bots, zombies, world, clock, botManager: linkedBotManager,
      aiController: linkedAi, decisionLog: linkedDecisionLog, rng, gameTimeSec,
      onBubble: emitBubble,
      onMeetingAttendees: (atts, info) => {
        for (let i = 0; i < atts.length; i += 1) {
          for (let j = i + 1; j < atts.length; j += 1) {
            shareTeammateKnowledge(atts[i], atts[j], { gameTimeSec: info?.gameTimeSec ?? gameTimeSec, day: info?.day ?? day, via: 'meeting' });
          }
        }
      },
    });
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
    const wasConvActive = talk.isConversationActive();
    talk.tickActive(gameTimeSec, bots, liveSocialCtx);
    meeting.tickActive(gameTimeSec, bots, liveSocialCtx);
    if (wasConvActive && !talk.isConversationActive()) lastConvEndedSec = gameTimeSec;
    if (chatResume.isWalking()) chatResume.tickWalking(gameTimeSec, bots, liveSocialCtx);
    squads.tick(gameTimeSec, { bots, botManager: linkedBotManager, world });

    // Detect bot deaths for Drama score 10, world diary events, AI milestones & post-death meeting
    for (const b of bots) {
      if (b && b.dead && !reportedDead.has(b.id)) {
        reportedDead.add(b.id);
        const nm = b.name || b.id;
        const cause = b.deathCause || 'unknown';
        const aliveN = bots.filter((x) => x && !x.dead).length;
        recordWorldEvent(day, `${nm} died (${cause}) (alive ${aliveN}/${bots.length})`);
        if (b.deathCause || (gameTimeSec - spawnGameSec) >= 60) meeting.noteSurvivorDeath({ botId: b.id, name: nm, cause, day });
        recordAiMilestone(bots, timeInfo, `${nm} died (${cause})`, (o) => o.id !== b.id);
        confirmNearbyDeathMemory(b, bots, { day, gameTimeSec });
        recordDramaAndEmit(drama.recordMoment({
          day, gameTimeSec, timeInfo, kind: 'death', botIds: [b.id],
          fact: `${b.id} died (${cause})`,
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
    const todayWorldEvents = getWorldEventsForDay(day);
    const diaryCtx = { world, clock, botManager: linkedBotManager, aiController: linkedAi, gameTimeSec, worldEvents: todayWorldEvents };
    for (const b of bots) {
      if (!b || b.dead) continue;
      diary.pollNightlyDiaries([b], {
        ...diaryCtx,
        killsToday: killsTodayByBot.get(b.id) || 0,
        bittenToday: Boolean(bittenTodayByBot.get(b.id)),
      });
    }

    // 4. Meetings (postponed retries, hurt+antibiotics, post-death, pre-horde, pre-siege D25, eve D29)
    const socialCtx = {
      bots, zombies, world, clock, botManager: linkedBotManager,
      aiController: linkedAi, decisionLog: linkedDecisionLog, rng, gameTimeSec,
      onBubble: emitBubble,
      onExchange: (a, b, info) => shareTeammateKnowledge(a, b, { gameTimeSec: info?.gameTimeSec ?? gameTimeSec, day: info?.day ?? day, via: info?.isRadio ? 'radio' : 'chat', sayA: info?.starterSay || '', sayB: info?.listenerSay || '' }),
      onMeetingAttendees: (atts, info) => {
        for (let i = 0; i < atts.length; i += 1) {
          for (let j = i + 1; j < atts.length; j += 1) {
            shareTeammateKnowledge(atts[i], atts[j], { gameTimeSec: info?.gameTimeSec ?? gameTimeSec, day: info?.day ?? day, via: 'meeting' });
          }
        }
      },
      onSquadAgreed: (info) => {
        squads.createSquad({ ...info, world });
      },
      onRaidProposal: ({ proposerId, placeId }) => {
        meeting.startMeeting({ eventKind: 'raid', proposerId, target: placeId, fact: `Raid proposal for ${placeId}` }, socialCtx);
      },
    };
    meeting.pollMeetings(socialCtx);

    // 4b. Resume interrupted chat/meeting when possible (once per game minute; never same tick a chat ended)
    if ((gameTimeSec - lastConvEndedSec) >= 60) chatResume.poll(gameTimeSec, bots, socialCtx);

    // 5. Run-in chats (in-person <=5m or same building) & short-range radio check-ins (>15m, 1-2/day)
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
      if (!talk.isConversationActive()) {
        for (let i = 0; i < alive.length && !talk.isConversationActive(); i += 1) {
          for (let j = i + 1; j < alive.length && !talk.isConversationActive(); j += 1) {
            const rChk = talk.canStartRadioChat(alive[i], alive[j], { world, bots: alive, botManager: linkedBotManager, zombies, gameTimeSec, day });
            if (rChk.ok) {
              talk.startRadioChat(alive[i], alive[j], socialCtx);
              break;
            }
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
      squadFact: squads.getSquadPromptFact(botId),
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
      worldEventsByDay: Object.fromEntries([...worldEventsByDay.entries()].map(([k, v]) => [String(k), [...v]])),
      memoryBook: memoryBook.serialize(),
      promises: promises.serialize(),
      talk: talk.serialize(),
      meeting: meeting.serialize(),
      shouts: shouts.serialize(),
      diary: diary.serialize(),
      drama: drama.serialize(),
      chatLock: chatLock.serialize(),
      chatResume: chatResume.serialize(),
      squads: squads.serialize(),
    };
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return;
    spawnGameSec = Number.isFinite(data.spawnGameSec) ? Number(data.spawnGameSec) : null;
    lastPollMin = Number.isFinite(data.lastPollMin) ? Number(data.lastPollMin) : -1;
    trackDay = Number.isFinite(data.trackDay) ? Number(data.trackDay) : 0;
    reportedDead.clear(); if (Array.isArray(data.reportedDead)) for (const id of data.reportedDead) if (id) reportedDead.add(String(id));
    worldEventsByDay.clear();
    if (data.worldEventsByDay && typeof data.worldEventsByDay === 'object') {
      for (const [k, v] of Object.entries(data.worldEventsByDay)) if (Array.isArray(v)) worldEventsByDay.set(Number(k), v.map(String));
    }
    if (data.memoryBook) memoryBook.restore(data.memoryBook);
    if (data.promises) promises.restore(data.promises);
    if (data.talk) talk.restore(data.talk);
    if (data.meeting) meeting.restore(data.meeting);
    if (data.shouts) shouts.restore(data.shouts);
    if (data.diary) diary.restore(data.diary);
    if (data.drama) drama.restore(data.drama);
    if (data.chatLock) chatLock.restore(data.chatLock);
    if (data.chatResume) chatResume.restore(data.chatResume);
    if (data.squads) squads.restore(data.squads);
  }

  return {
    tick, ensureStartMeeting, onZombieKilled, onBotBitten, onWaveStarted, onBaseBreached, onRadioBroadcast, getWorldEventsForDay,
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
    getAiController: () => linkedAi,
    setDecisionLog: (dl) => { linkedDecisionLog = dl || null; },
    setBotManager: (bm) => { linkedBotManager = bm || null; },
    onBotAiPlanChanged: (botId, planIds, ctx = {}) => squads.onBotAiPlanChanged(botId, planIds, { bots: linkedBotManager?.getBots?.() || [], world, gameTimeSec: linkedBotManager?.getElapsedGameSec?.() || 0, ...ctx }),
    getSubsystems: () => ({ memoryBook, promises, talk, meeting, shouts, diary, drama, chatLock, chatResume, squads }),
    onBubble(fn) { if (typeof fn !== 'function') return () => {}; bubbleListeners.add(fn); return () => bubbleListeners.delete(fn); },
    onSpotlight(fn) { if (typeof fn !== 'function') return () => {}; spotlightListeners.add(fn); return () => spotlightListeners.delete(fn); },
    serialize, restore,
  };
}
