// === MEMORY_BOOK ===
// Per-bot personal relationship memory & trust (-100..100). Filled strictly by game CODE,
// NEVER by AI. Asymmetric per pair: bot3's view of bot1 is independent of bot1's view of bot3.
// Small events fade after social.smallEventFadeDays (3); big events NEVER fade.
// Zero Three.js, zero DOM, zero window.

import { hasUsableWeapon } from './equip.js';

export const BIG_EVENT_KINDS = Object.freeze(new Set(['saved', 'abandoned', 'broke_promise_danger']));

const DEFAULT_TRUST_WEIGHTS = Object.freeze({
  gave: 8,
  keptPromise: 10,
  saved: 25,
  refused: -8,
  tookLast: -10,
  abandoned: -30,
  brokePromise: -15,
  brokePromiseDanger: -30,
});

export function resolveSocialConfig(config = null) {
  const s = config?.social || {};
  const t = { ...DEFAULT_TRUST_WEIGHTS, ...(s.trust || {}) };
  const d = { death: 10, betrayal: 8, savedLife: 7, refusedAntibiotics: 7, goSolo: 6, bigFight: 5, bigPromiseKept: 3, ...(s.drama || {}) };
  return {
    aiCallsPerDayCap: Math.max(1, Math.floor(Number(s.aiCallsPerDayCap ?? 40))),
    chatDistM: Math.max(1.5, Number(s.chatDistM ?? 5)),
    chatAlertM: Math.max(4, Number(s.chatAlertM ?? 12)),
    chatPairCooldownGameSec: Math.max(60, Number(s.chatPairCooldownGameSec ?? 7200)),
    chatMaxPerDay: Math.max(1, Math.floor(Number(s.chatMaxPerDay ?? 6))),
    chatTurnGameSec: Math.max(5, Number(s.chatTurnGameSec ?? 60)),
    chatResumeMaxDistM: Math.max(2, Number(s.chatResumeMaxDistM ?? 15)),
    chatResumeMaxGameSec: Math.max(60, Number(s.chatResumeMaxGameSec ?? 1800)),
    chatResumeMax: Math.max(0, Math.floor(Number(s.chatResumeMax ?? 1))),
    chatMaxWords: Math.max(6, Math.floor(Number(s.chatMaxWords ?? 12))),
    chatCloseMaxWords: Math.max(4, Math.floor(Number(s.chatCloseMaxWords ?? 6))),
    meetingVoteMaxWords: Math.max(4, Math.floor(Number(s.meetingVoteMaxWords ?? 8))),
    radioMaxPerDay: Math.max(0, Math.floor(Number(s.radioMaxPerDay ?? 2))),
    radioMinDistM: Math.max(8, Number(s.radioMinDistM ?? 15)),
    radioCooldownGameSec: Math.max(600, Number(s.radioCooldownGameSec ?? 18000)),
    meetingDistM: Math.max(4, Number(s.meetingDistM ?? 15)),
    meetingMaxPerDay: Math.max(1, Math.floor(Number(s.meetingMaxPerDay ?? 3))),
    meetingPostponeGameSec: Math.max(60, Number(s.meetingPostponeGameSec ?? 7200)),
    startMeetingTurnGameSec: Math.max(60, Number(s.startMeetingTurnGameSec ?? 1800)),
    startMeetingMaxGameSec: Math.max(300, Number(s.startMeetingMaxGameSec ?? 10800)),
    shoutCooldownGameSec: Math.max(60, Number(s.shoutCooldownGameSec ?? 1800)),
    diaryHour: Math.max(0, Math.min(23.9, Number(s.diaryHour ?? 21))),
    diaryMaxWords: Math.max(15, Math.floor(Number(s.diaryMaxWords ?? 60))),
    promiseDefaultHours: Math.max(1, Number(s.promiseDefaultHours ?? 12)),
    smallEventFadeDays: Math.max(1, Math.floor(Number(s.smallEventFadeDays ?? 3))),
    saveRadiusM: Math.max(3, Number(s.saveRadiusM ?? 10)),
    chatLogMaxLines: Math.max(50, Math.floor(Number(s.chatLogMaxLines ?? 1500))),
    bubbleRealSec: Math.max(1, Number(s.bubbleRealSec ?? 4.5)),
    spotlightBubbleRealSec: Math.max(2, Number(s.spotlightBubbleRealSec ?? 8.0)),
    spotlightFollowRealSec: Math.max(2, Number(s.spotlightFollowRealSec ?? 10.0)),
    spotlightIdleRealSec: Math.max(2, Number(s.spotlightIdleRealSec ?? 10.0)),
    spotlightMinScore: Math.max(1, Number(s.spotlightMinScore ?? 5)),
    trust: t,
    drama: d,
  };
}

export function getTrustWeight(kind, config = null) {
  const tw = resolveSocialConfig(config).trust;
  if (kind === 'gave') return Number(tw.gave);
  if (kind === 'kept_promise') return Number(tw.keptPromise);
  if (kind === 'saved') return Number(tw.saved);
  if (kind === 'refused') return Number(tw.refused);
  if (kind === 'took_last') return Number(tw.tookLast);
  if (kind === 'abandoned') return Number(tw.abandoned);
  if (kind === 'broke_promise') return Number(tw.brokePromise);
  if (kind === 'broke_promise_danger') return Number(tw.brokePromiseDanger);
  return 0;
}

export function getTrustLabel(score) {
  const n = Number(score) || 0;
  if (n <= -60) return 'very low';
  if (n <= -25) return 'low';
  if (n < 25) return 'mixed';
  if (n < 60) return 'good';
  return 'high';
}

function clampTrust(n) {
  return Math.max(-100, Math.min(100, Math.round(Number(n) || 0)));
}

function trimWords(text, maxWords) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  return words.length <= maxWords ? words.join(' ') : words.slice(0, maxWords).join(' ');
}

export function isEventLive(ev, currentDay, fadeDays = 3) {
  if (!ev) return false;
  if (ev.big) return true;
  const ageDays = Math.max(0, Math.floor(Number(currentDay || 1)) - Math.floor(Number(ev.day || 1)));
  return ageDays < fadeDays;
}

// === CREATE_MEMORY_BOOK ===
export function createMemoryBook(config = null) {
  const cfg = resolveSocialConfig(config);
  const books = new Map(); // botId -> Map(otherId -> { events: [] })
  const abandonCooldown = new Map(); // "victim|other" -> lastGameSec

  function ensurePair(botId, otherId) {
    const b = String(botId || '');
    const o = String(otherId || '');
    if (!b || !o || b === o) return null;
    if (!books.has(b)) books.set(b, new Map());
    const map = books.get(b);
    if (!map.has(o)) map.set(o, { events: [] });
    return map.get(o);
  }

  function recordEvent(botId, otherId, { kind, day = 1, gameTimeSec = 0, fact = '', big = null, weight = null } = {}) {
    const rec = ensurePair(botId, otherId);
    if (!rec || !kind) return null;
    const isBig = big !== null ? Boolean(big) : BIG_EVENT_KINDS.has(kind);
    const w = Number.isFinite(weight) ? Number(weight) : getTrustWeight(kind, config);
    const ev = {
      kind: String(kind),
      day: Math.max(1, Math.floor(Number(day) || 1)),
      gameTimeSec: Math.max(0, Math.round(Number(gameTimeSec) || 0)),
      weight: w,
      fact: trimWords(fact || `${kind} D${Math.max(1, Math.floor(Number(day) || 1))}`, 10),
      big: isBig,
    };
    rec.events.push(ev);
    if (rec.events.length > 40) {
      const dropIdx = rec.events.findIndex((e) => !e.big);
      if (dropIdx >= 0) rec.events.splice(dropIdx, 1);
      else rec.events.shift();
    }
    return { ...ev };
  }

  function getLiveEvents(botId, otherId, currentDay = 1) {
    const rec = books.get(String(botId))?.get(String(otherId));
    if (!rec || !rec.events.length) return [];
    return rec.events.filter((ev) => isEventLive(ev, currentDay, cfg.smallEventFadeDays));
  }

  function getTrust(botId, otherId, currentDay = 1) {
    const live = getLiveEvents(botId, otherId, currentDay);
    let sum = 0;
    for (const ev of live) sum += Number(ev.weight) || 0;
    return clampTrust(sum);
  }

  // Returns ONE short line (<= 35 words) or '' when there is no live history for that pair
  function summaryLine(botId, otherId, currentDay = 1) {
    const live = getLiveEvents(botId, otherId, currentDay);
    if (!live.length) return '';
    const ranked = [...live].sort((a, b) => {
      if (a.big !== b.big) return a.big ? -1 : 1;
      if (a.day !== b.day) return b.day - a.day;
      return b.gameTimeSec - a.gameTimeSec;
    }).slice(0, 3);
    const score = getTrust(botId, otherId, currentDay);
    const label = getTrustLabel(score);
    const facts = ranked.map((e) => e.fact).join(', ');
    return trimWords(`Your history with ${otherId}: ${facts}. Trust: ${label} (${score}).`, 35);
  }

  function getBook(botId, currentDay = 1) {
    const out = {};
    const map = books.get(String(botId));
    if (!map) return out;
    for (const [otherId, rec] of map.entries()) {
      const live = rec.events.filter((ev) => isEventLive(ev, currentDay, cfg.smallEventFadeDays));
      const score = clampTrust(live.reduce((s, e) => s + (Number(e.weight) || 0), 0));
      out[otherId] = {
        trust: score,
        label: getTrustLabel(score),
        events: rec.events.map((e) => ({ ...e, live: isEventLive(e, currentDay, cfg.smallEventFadeDays) })),
      };
    }
    return out;
  }

  function getDayChanges(botId, day) {
    const out = [];
    const map = books.get(String(botId));
    if (!map) return out;
    for (const [otherId, rec] of map.entries()) {
      for (const ev of rec.events) {
        if (ev.day === day) out.push({ otherId, ...ev });
      }
    }
    return out;
  }

  // === CODE DETECTORS (called by combat / zombieVerbs / talk hooks) ===
  function onZombieKilled(killerBody, zombie, bots = [], { day = 1, gameTimeSec = 0 } = {}) {
    if (!killerBody || !zombie || !Array.isArray(bots)) return [];
    const savedList = [];
    for (const b of bots) {
      if (!b || b.dead || b.id === killerBody.id) continue;
      const zChasingVictim = zombie.targetId === b.id || Math.hypot(zombie.x - b.x, zombie.z - b.z) <= cfg.saveRadiusM;
      const killerNear = Math.hypot(killerBody.x - b.x, killerBody.z - b.z) <= cfg.saveRadiusM;
      const zNearVictim = Math.hypot(zombie.x - b.x, zombie.z - b.z) <= cfg.saveRadiusM;
      if (zChasingVictim && zNearVictim && killerNear) {
        const ev = recordEvent(b.id, killerBody.id, {
          kind: 'saved', day, gameTimeSec, big: true, fact: `saved your life D${day}`,
        });
        if (ev) savedList.push({ victimId: b.id, killerId: killerBody.id, event: ev });
      }
    }
    return savedList;
  }

  function onBotBitten(victimBody, zombie, bots = [], getBotGoal = null, { day = 1, gameTimeSec = 0 } = {}) {
    if (!victimBody || !Array.isArray(bots)) return [];
    const abandonedList = [];
    for (const other of bots) {
      if (!other || other.dead || other.id === victimBody.id) continue;
      if (Math.hypot(other.x - victimBody.x, other.z - victimBody.z) > cfg.saveRadiusM) continue;
      const g = typeof getBotGoal === 'function' ? getBotGoal(other.id) : null;
      if (!hasUsableWeapon(other, config)) continue;
      const fleeingOrHiding = Boolean(other.running || g?.name === 'flee' || g?.name === 'hide' || other.currentAction?.hiding);
      if (!fleeingOrHiding) continue;
      const cdKey = `${victimBody.id}|${other.id}`;
      const lastSec = abandonCooldown.get(cdKey);
      if (Number.isFinite(lastSec) && (gameTimeSec - lastSec) < 14400) continue;
      abandonCooldown.set(cdKey, gameTimeSec);
      const ev = recordEvent(victimBody.id, other.id, {
        kind: 'abandoned', day, gameTimeSec, big: true, fact: `ran when you were bitten D${day}`,
      });
      if (ev) abandonedList.push({ victimId: victimBody.id, otherId: other.id, event: ev });
    }
    return abandonedList;
  }

  function onTookLastShared(takerId, itemId, affectedBotIds = [], { day = 1, gameTimeSec = 0 } = {}) {
    const out = [];
    for (const bid of affectedBotIds) {
      if (!bid || bid === takerId) continue;
      const ev = recordEvent(bid, takerId, {
        kind: 'took_last', day, gameTimeSec, big: false, fact: `took last ${itemId} D${day}`,
      });
      if (ev) out.push({ botId: bid, takerId, event: ev });
    }
    return out;
  }

  function formatTrustSection(botIds = [], currentDay = 1) {
    const ids = botIds.length ? botIds : [...books.keys()].sort();
    const lines = ['== TRUST =='];
    let anyRow = false;
    for (const bid of ids) {
      const book = getBook(bid, currentDay);
      const entries = Object.entries(book);
      if (!entries.length) continue;
      anyRow = true;
      for (const [oid, info] of entries) {
        const evStr = info.events.map((e) => `${e.fact}(${e.weight >= 0 ? `+${e.weight}` : e.weight}${e.big ? ',BIG' : ''}${e.live ? '' : ',faded'})`).join('; ');
        lines.push(`  ${bid} -> ${oid}: ${info.trust} (${info.label}) | ${evStr || 'none'}`);
      }
    }
    if (!anyRow) lines.push('  (no relationship events yet)');
    return lines;
  }

  function serialize() {
    const out = {};
    for (const [b, map] of books.entries()) {
      out[b] = {};
      for (const [o, rec] of map.entries()) out[b][o] = rec.events.map((e) => ({ ...e }));
    }
    return { books: out };
  }

  function restore(data) {
    books.clear();
    abandonCooldown.clear();
    const src = data?.books && typeof data.books === 'object' ? data.books : null;
    if (!src) return;
    for (const [b, map] of Object.entries(src)) {
      if (!map || typeof map !== 'object') continue;
      const bm = new Map();
      for (const [o, evs] of Object.entries(map)) {
        if (Array.isArray(evs)) bm.set(o, { events: evs.map((e) => ({ ...e })) });
      }
      books.set(b, bm);
    }
  }

  return {
    recordEvent, getTrust, getTrustLabel, summaryLine, getBook, getDayChanges,
    onZombieKilled, onBotBitten, onTookLastShared, formatTrustSection, serialize, restore,
  };
}

