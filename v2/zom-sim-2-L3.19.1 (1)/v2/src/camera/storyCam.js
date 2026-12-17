// === STORY_CAMERA ===
// Display-only real-time Story auto-director in the camera cycle (Free -> bots -> Story -> Free).
// Decides WHO, WHICH SHOT (wide / overShoulder / midLow), and WHEN using real time (performance.now),
// never touching gameplay, RNG, or recorder files. Zero Three.js, zero DOM, zero window.

import { formatClockStamp } from '../bots/botLog.js';
import { findFightPair } from './fightCam.js';

const DEFAULT_SHOTS = Object.freeze({
  wide: { backM: 6.2, heightM: 4.2, pitch: 0.42, sideM: 0.0 },
  overShoulder: { backM: 2.4, heightM: 1.65, pitch: 0.12, sideM: 0.65 },
  midLow: { backM: 2.1, heightM: 1.15, pitch: -0.08, sideM: 0.45 },
});

export function resolveStoryConfig(config = null) {
  const s = config?.camera?.story || {};
  const sh = s.shots || {};
  return {
    evalIntervalRealSec: Math.max(0.1, Number(s.evalIntervalRealSec ?? 0.5)),
    minHoldRealSec: Math.max(0.5, Number(s.minHoldRealSec ?? 4.0)),
    manualPauseRealSec: Math.max(1.0, Number(s.manualPauseRealSec ?? 10.0)),
    idleRotateRealSec: Math.max(4.0, Number(s.idleRotateRealSec ?? 24.0)),
    hardCutDistM: Math.max(5.0, Number(s.hardCutDistM ?? 25.0)),
    logMaxLines: Math.max(20, Math.floor(Number(s.logMaxLines ?? 300))),
    shots: {
      wide: { ...DEFAULT_SHOTS.wide, ...(sh.wide || {}) },
      overShoulder: { ...DEFAULT_SHOTS.overShoulder, ...(sh.overShoulder || {}) },
      midLow: { ...DEFAULT_SHOTS.midLow, ...(sh.midLow || {}) },
    },
  };
}

// === CREATE_STORY_CAM ===
export function createStoryCam({ config = null, followCam = null, clock = null, fightCam = null } = {}) {
  const cfg = resolveStoryConfig(config);
  let enabled = false;
  let usedEver = false;
  let currentShot = null;
  let lastEvalRealMs = -Infinity;
  let idleIndex = 0;
  let lastIdleRotateMs = -Infinity;
  let nextEventSeq = 1;
  const queuedEvents = [];
  const prevBotSnap = new Map();
  const shotLog = [];
  const latestFrame = { nowMs: 0, bots: [], zombies: [], botManager: null, volumes: [], buildings: [], tileSizeM: 2 };

  function logShot(subjectId, shotType, reason, timeInfo = null) {
    const stamp = formatClockStamp(timeInfo || clock?.getTime?.());
    shotLog.push(`[${stamp}] subject=${subjectId} shot=${shotType} reason=${reason}`);
    if (shotLog.length > cfg.logMaxLines) shotLog.shift();
  }

  const realNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

  function pushEvent({ priority = 4, kind = 'event', subjectId = null, shotType = 'wide', reason = 'event', holdMs = 8000, isDeath = false }, nowMs = realNow()) {
    const id = nextEventSeq++;
    queuedEvents.push({
      id,
      priority: Number(priority) || 4,
      kind: String(kind),
      subjectId: subjectId ? String(subjectId) : null,
      shotType: String(shotType || 'wide'),
      reason: String(reason || kind),
      expiresRealMs: nowMs + Math.max(2000, holdMs),
      isDeath: Boolean(isDeath),
    });
    if (queuedEvents.length > 24) queuedEvents.shift();
    return id;
  }

  function notifySpotlight(moment, nowMs = realNow()) {
    if (!moment) return;
    const isFight = moment.kind === 'bigFight' || moment.kind === 'savedLife';
    pushEvent({
      priority: 5,
      kind: 'spotlight',
      subjectId: moment.botIds?.[0] || null,
      shotType: isFight ? 'midLow' : 'wide',
      reason: `spotlight:${moment.kind || 'drama'}`,
      holdMs: 9000,
      isDeath: moment.kind === 'death',
    }, nowMs);
  }

  function notifyBigEvent({ kind = 'event', subjectId = null, reason = 'big_event', isDeath = false } = {}, nowMs = realNow()) {
    pushEvent({
      priority: isDeath ? 5 : 4,
      kind: String(kind),
      subjectId,
      shotType: 'wide',
      reason: String(reason || kind),
      holdMs: 7500,
      isDeath: Boolean(isDeath),
    }, nowMs);
  }

  function pickSubject(preferredId, aliveBots) {
    if (!aliveBots.length) return null;
    if (preferredId) {
      const hit = aliveBots.find((b) => b.id === preferredId);
      if (hit) return hit;
    }
    return aliveBots[0];
  }

  function detectFightOrChase(aliveBots, zombies, botManager) {
    let best = null;
    for (const b of aliveBots) {
      const prev = prevBotSnap.get(b.id);
      const attacked = prev && (b.lastAttackSeq || 0) !== prev.lastAttackSeq;
      const hurt = prev && b.hp < prev.hp - 0.1;
      prevBotSnap.set(b.id, { hp: b.hp, dead: b.dead, lastAttackSeq: b.lastAttackSeq || 0 });

      const goal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(b.id) : null;
      if (attacked || hurt || goal?.name === 'fight') {
        return { priority: 3, kind: 'fight', subjectId: b.id, shotType: 'midLow', reason: attacked ? 'attack' : (hurt ? 'bitten' : 'fight'), isDeath: false };
      }
      for (const z of zombies) {
        if (!z || z.dead || z.hp <= 0) continue;
        const d = Math.hypot(z.x - b.x, z.z - b.z);
        if (d <= 2.2) {
          return { priority: 3, kind: 'fight', subjectId: b.id, shotType: 'midLow', reason: 'melee_range', isDeath: false };
        }
        if (z.targetId === b.id && (z.state === 'CHASE' || z.state === 'ATTACK' || z.state === 'BREAK_BARRICADE') && d <= 20) {
          if (!best || d < best.dist) {
            best = { dist: d, cand: { priority: 3, kind: 'chase', subjectId: b.id, shotType: 'midLow', reason: 'chase', isDeath: false } };
          }
        }
      }
    }
    return best ? best.cand : null;
  }

  function evaluateBestCandidate({ bots = [], zombies = [], botManager = null, socialSystem = null, nowMs = 0 }) {
    const alive = bots.filter((b) => b && !b.dead && b.hp > 0);
    if (!alive.length) return null;

    for (const b of bots) {
      if (!b) continue;
      const prev = prevBotSnap.get(b.id);
      if (b.dead && prev && !prev.dead) {
        prevBotSnap.set(b.id, { hp: 0, dead: true, lastAttackSeq: b.lastAttackSeq || 0 });
        notifyBigEvent({ kind: 'death', subjectId: alive[0].id, reason: `death:${b.id}`, isDeath: true }, nowMs);
      }
    }

    for (let i = queuedEvents.length - 1; i >= 0; i -= 1) {
      if (nowMs >= queuedEvents[i].expiresRealMs) queuedEvents.splice(i, 1);
    }
    if (queuedEvents.length) {
      queuedEvents.sort((a, b) => (b.priority - a.priority) || (b.id - a.id));
      const top = queuedEvents[0];
      const subj = pickSubject(top.subjectId, alive);
      if (subj) {
        return {
          priority: top.priority,
          kind: top.kind,
          subjectId: subj.id,
          shotType: top.shotType,
          reason: top.reason,
          eventId: top.id,
          isDeath: top.isDeath,
        };
      }
    }

    const fc = detectFightOrChase(alive, zombies, botManager);
    if (fc) return fc;

    const talk = socialSystem?.getSubsystems?.()?.talk;
    const conv = talk?.getActiveConversation?.() || null;
    if (conv && Array.isArray(conv.participants) && conv.participants.length) {
      const speaker = pickSubject(conv.participants[0], alive);
      if (speaker) {
        return {
          priority: 2,
          kind: 'chat',
          subjectId: speaker.id,
          shotType: 'overShoulder',
          reason: conv.kind === 'meeting' ? 'meeting' : 'chat',
          isDeath: false,
        };
      }
    }

    if (!Number.isFinite(lastIdleRotateMs)) lastIdleRotateMs = nowMs;
    if (currentShot?.kind === 'idle' && (nowMs - lastIdleRotateMs) >= cfg.idleRotateRealSec * 1000 && alive.length > 1) {
      idleIndex = (idleIndex + 1) % alive.length;
      lastIdleRotateMs = nowMs;
    }
    const idleBot = alive[idleIndex % alive.length];
    return { priority: 1, kind: 'idle', subjectId: idleBot.id, shotType: 'wide', reason: 'idle_rotate', isDeath: false };
  }

  function applyShot(cand, nowMs, aliveBots, timeInfo = null) {
    const nextBody = aliveBots.find((b) => b.id === cand.subjectId) || aliveBots[0];
    if (!nextBody) return;
    const prevFollowed = followCam?.getFollowed?.()?.body || null;
    const hardCut = !prevFollowed || !currentShot ||
      Math.hypot(nextBody.x - prevFollowed.x, nextBody.z - prevFollowed.z) > cfg.hardCutDistM;

    currentShot = { ...cand, subjectId: nextBody.id, startedRealMs: nowMs };
    if (cand.kind === 'idle') lastIdleRotateMs = nowMs;
    if (cand.eventId) {
      const idx = queuedEvents.findIndex((e) => e.id === cand.eventId);
      if (idx >= 0) queuedEvents.splice(idx, 1);
    }

    const wantFightCam = Boolean(fightCam && (cand.kind === 'fight' || (cand.kind === 'spotlight' && cand.shotType === 'midLow')) && findFightPair(nextBody, latestFrame.zombies, latestFrame.botManager));
    currentShot.usesFightCam = wantFightCam;
    if (followCam) {
      followCam.follow('bot', nextBody.id, { silent: true, hardCut });
      if (wantFightCam && typeof followCam.setExternalPoseProvider === 'function') {
        const targetId = nextBody.id;
        followCam.setExternalPoseProvider((dt) => {
          const liveBot = latestFrame.bots.find((b) => b && b.id === targetId) || nextBody;
          return fightCam.step(dt, { nowMs: latestFrame.nowMs, bot: liveBot, bots: latestFrame.bots, zombies: latestFrame.zombies, botManager: latestFrame.botManager, volumes: latestFrame.volumes, buildings: latestFrame.buildings, tileSizeM: latestFrame.tileSizeM });
        });
      } else {
        if (fightCam) fightCam.stop();
        if (typeof followCam.setExternalPoseProvider === 'function') followCam.setExternalPoseProvider(null);
        if (typeof followCam.setShotPreset === 'function') followCam.setShotPreset(cfg.shots[cand.shotType] || cfg.shots.wide, { hardCut });
      }
    }
    logShot(nextBody.id, wantFightCam ? 'fightCam' : cand.shotType, cand.reason, timeInfo);
  }

  function update({ nowMs = realNow(), bots = [], zombies = [], botManager = null, socialSystem = null, isDialogueSpeaking = false, timeInfo = null, volumes = [], buildings = [], tileSizeM = 2 } = {}) {
    latestFrame.nowMs = nowMs; latestFrame.bots = bots; latestFrame.zombies = zombies;
    latestFrame.botManager = botManager; latestFrame.volumes = volumes; latestFrame.buildings = buildings; latestFrame.tileSizeM = tileSizeM;
    if (!enabled) return currentShot;
    const alive = (Array.isArray(bots) ? bots : []).filter((b) => b && !b.dead && b.hp > 0);
    if (!alive.length) return currentShot;

    const lastTouch = typeof followCam?.getLastUserInputMs === 'function' ? followCam.getLastUserInputMs() : -Infinity;
    if ((nowMs - lastTouch) < cfg.manualPauseRealSec * 1000) return currentShot;

    if ((nowMs - lastEvalRealMs) < cfg.evalIntervalRealSec * 1000 && currentShot) return currentShot;
    lastEvalRealMs = nowMs;

    const cand = evaluateBestCandidate({ bots, zombies, botManager, socialSystem, nowMs });
    if (!cand) return currentShot;

    if (!currentShot || !alive.some((b) => b.id === currentShot.subjectId)) {
      applyShot(cand, nowMs, alive, timeInfo);
      return currentShot;
    }

    const talk = socialSystem?.getSubsystems?.()?.talk;
    const convActive = Boolean(talk?.getActiveConversation?.());
    if (currentShot.kind === 'chat' && (isDialogueSpeaking || convActive)) {
      const chatBrokenByZombie = !convActive && cand.kind === 'fight';
      if (!cand.isDeath && cand.priority < 5 && !chatBrokenByZombie) return currentShot;
    }

    if (fightCam && currentShot.usesFightCam && fightCam.isHolding(nowMs) && !cand.isDeath && cand.priority < 5) return currentShot;

    const heldSec = (nowMs - currentShot.startedRealMs) / 1000;
    if (heldSec < cfg.minHoldRealSec && !cand.isDeath) return currentShot;

    if (cand.priority > currentShot.priority) {
      applyShot(cand, nowMs, alive, timeInfo);
    } else if (cand.priority === currentShot.priority) {
      if (cand.kind === 'idle' && cand.subjectId !== currentShot.subjectId) applyShot(cand, nowMs, alive, timeInfo);
      else if (cand.kind === 'spotlight' && cand.eventId && cand.eventId !== currentShot.eventId) applyShot(cand, nowMs, alive, timeInfo);
    } else if (currentShot.priority >= 4 && cand.eventId !== currentShot.eventId) {
      applyShot(cand, nowMs, alive, timeInfo);
    } else if (currentShot.kind === 'chat' && !convActive && !isDialogueSpeaking) {
      applyShot(cand, nowMs, alive, timeInfo);
    } else if (currentShot.kind === 'fight' && cand.priority < 3) {
      applyShot(cand, nowMs, alive, timeInfo);
    }

    return currentShot;
  }

  function setEnabled(next, { nowMs = realNow(), bots = [], zombies = [], botManager = null, socialSystem = null, timeInfo = null } = {}) {
    const flag = Boolean(next);
    if (flag === enabled) return enabled;
    enabled = flag;
    if (enabled) {
      usedEver = true;
      currentShot = null;
      idleIndex = 0;
      lastIdleRotateMs = -Infinity;
      lastEvalRealMs = -Infinity;
      update({ nowMs, bots, zombies, botManager, socialSystem, timeInfo });
    } else {
      currentShot = null;
      if (fightCam) fightCam.stop();
      if (typeof followCam?.setExternalPoseProvider === 'function') followCam.setExternalPoseProvider(null);
      if (typeof followCam?.setShotPreset === 'function') followCam.setShotPreset(null);
    }
    return enabled;
  }

  function formatStoryCamSection() {
    if (!usedEver) return '';
    const lines = ['== STORY CAM =='];
    if (!shotLog.length) lines.push('  (no shots logged)');
    else for (const ln of shotLog) lines.push(`  ${ln}`);
    return lines.join('\n');
  }

  return {
    setEnabled,
    isEnabled: () => enabled,
    wasUsed: () => usedEver,
    update,
    notifySpotlight,
    notifyBigEvent,
    getCurrentShot: () => (currentShot ? { ...currentShot } : null),
    getShotLog: () => [...shotLog],
    formatStoryCamSection,
  };
}
