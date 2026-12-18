// === DRAMA_SPOTLIGHT ===
// Scores daily drama moments from gameplay/social events, picks the top moment per day
// (min score 5), manages non-locking followCam auto-spotlight timing, and formats
// == SPOTLIGHTS == for the Download Log / replay editing. Zero Three.js, zero DOM, zero window.

import { formatClockStamp } from './botLog.js';
import { resolveSocialConfig } from './memoryBook.js';

export function createDramaTracker(config = null) {
  const cfg = resolveSocialConfig(config);
  const moments = []; // all scored moments
  const fightTracker = new Map(); // botId -> [gameTimeSec, ...]
  let activeSpotlight = null; // { moment, startedRealMs, botId }
  let onMomentHook = null;

  function scoreForKind(kind) {
    return Number(cfg.drama[kind] ?? 0);
  }

  function recordMoment({ day = 1, gameTimeSec = 0, timeInfo = null, kind = '', botIds = [], fact = '', score = null } = {}) {
    const s = Number.isFinite(score) ? Number(score) : scoreForKind(kind);
    if (s <= 0) return null;
    const stamp = timeInfo ? formatClockStamp(timeInfo) : `D${day} 00:00`;
    const rec = {
      day: Math.max(1, Math.floor(Number(day) || 1)),
      gameTimeSec: Math.max(0, Math.round(Number(gameTimeSec) || 0)),
      gameTime: stamp,
      score: s,
      kind: String(kind || 'event'),
      botIds: Array.isArray(botIds) ? botIds.map(String).filter(Boolean) : [],
      fact: String(fact || kind).trim().slice(0, 140),
    };
    moments.push(rec);
    if (moments.length > 200) moments.shift();
    if (typeof onMomentHook === 'function') { try { onMomentHook({ ...rec }); } catch { /* ignore */ } }
    return { ...rec };
  }

  // Track rapid combat kills/bites -> bigFight (score 5) when >= 2 events in 10 game min
  function noteFightEvent(botId, { day = 1, gameTimeSec = 0, timeInfo = null, desc = 'heavy fight', botName = null } = {}) {
    if (!botId) return null;
    const arr = fightTracker.get(botId) || [];
    arr.push(gameTimeSec);
    while (arr.length && (gameTimeSec - arr[0]) > 600) arr.shift();
    fightTracker.set(botId, arr);
    if (arr.length === 2) {
      return recordMoment({ day, gameTimeSec, timeInfo, kind: 'bigFight', botIds: [botId], fact: `${botName || botId} in ${desc}` });
    }
    return null;
  }

  function getSpotlightForDay(day) {
    const d = Math.max(1, Math.floor(Number(day) || 1));
    const dayMoments = moments.filter((m) => m.day === d && m.score >= cfg.spotlightMinScore);
    if (!dayMoments.length) return null;
    dayMoments.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.gameTimeSec - a.gameTimeSec));
    return { ...dayMoments[0] };
  }

  function getAllSpotlights() {
    const days = [...new Set(moments.map((m) => m.day))].sort((a, b) => a - b);
    const out = [];
    for (const d of days) {
      const top = getSpotlightForDay(d);
      if (top) out.push(top);
    }
    return out;
  }

  function getTopEventsForBotDay(botId, day, limit = 3) {
    return moments
      .filter((m) => m.day === day && m.botIds.includes(botId))
      .sort((a, b) => b.score - a.score || b.gameTimeSec - a.gameTimeSec)
      .slice(0, limit)
      .map((m) => ({ ...m }));
  }

  // Non-locking camera spotlight gate: only triggers when user idle >= 10 s OR recording
  function shouldAutoFollow({ lastUserInputMs = -Infinity, nowMs = 0, isRecording = false } = {}) {
    if (isRecording) return true;
    return (nowMs - lastUserInputMs) >= cfg.spotlightIdleRealSec * 1000;
  }

  function triggerLiveSpotlight(moment, nowMs = 0) {
    if (!moment || moment.score < cfg.spotlightMinScore || !moment.botIds.length) return null;
    activeSpotlight = { moment: { ...moment }, botId: moment.botIds[0], startedRealMs: nowMs };
    return activeSpotlight;
  }

  function tickSpotlight({ nowMs = 0, followCam = null, isRecording = false } = {}) {
    if (!activeSpotlight) return null;
    const elapsedMs = nowMs - activeSpotlight.startedRealMs;
    if (elapsedMs >= cfg.spotlightFollowRealSec * 1000) {
      const ended = activeSpotlight;
      activeSpotlight = null;
      if (followCam && typeof followCam.isActive === 'function' && followCam.isActive()) {
        const cur = followCam.getFollowed?.();
        if (cur && cur.id === ended.botId && !isRecording) followCam.setOverview();
      }
      return null;
    }
    return activeSpotlight;
  }

  function formatSpotlightsSection() {
    const tops = getAllSpotlights();
    const lines = ['== SPOTLIGHTS =='];
    if (!tops.length) {
      lines.push('  (no high-drama spotlights recorded)');
      return lines;
    }
    for (const m of tops) {
      lines.push(`  [D${m.day} ${m.gameTime}] score=${m.score} ${m.kind} (${m.botIds.join(',') || '-'}): ${m.fact}`);
    }
    return lines;
  }

  function serialize() {
    return { moments: moments.map((m) => ({ ...m })) };
  }

  function restore(data) {
    moments.length = 0;
    fightTracker.clear();
    activeSpotlight = null;
    if (Array.isArray(data?.moments)) {
      for (const m of data.moments) if (m && m.kind) moments.push({ ...m });
    }
  }

  return {
    recordMoment, noteFightEvent, setOnMoment: (fn) => { onMomentHook = typeof fn === 'function' ? fn : null; }, getSpotlightForDay, getAllSpotlights, getTopEventsForBotDay,
    shouldAutoFollow, triggerLiveSpotlight, tickSpotlight, formatSpotlightsSection,
    getActiveSpotlight: () => (activeSpotlight ? { ...activeSpotlight } : null),
    getMoments: () => moments.map((m) => ({ ...m, botIds: [...(m.botIds || [])] })),
    serialize, restore,
  };
}
