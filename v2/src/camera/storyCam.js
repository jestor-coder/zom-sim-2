// === STORY_CAMERA ===
// Display-only real-time Story auto-director in the camera cycle (Free -> bots -> Story -> Free).
// Combines v0.9.15 Story Mode choreography with v2's 3D wall-safe cameras:
// - Chase/Fight multi-subject shot (fightCam, triggers early on incoming zombie chase <= 14 m)
// - Two-Shot & Group Meetings (storyShots 'twoShot' framing 2+ speakers)
// - Helicopter LZ swaying shot & Night Base Wide orbit when all survivors rest indoors at night
// - Outdoor-first awake survivor rotation, 4 s min hold, dialogue lock, and lower-third caption state.
// Zero gameplay/RNG impact. Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { formatClockStamp } from '../bots/botLog.js';
import { findContainingBuilding } from './followCamMath.js';
import { findFightPair } from './fightCam.js';
import { redact } from '../ai/aiStats.js';

const KEY_FALLBACK_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'gi');
const cleanCap = (t) => redact(String(t || '')).replace(KEY_FALLBACK_RE, '[REDACTED]');

const DEFAULT_SHOTS = Object.freeze({
  wide: { backM: 6.2, heightM: 4.2, pitch: 0.42, sideM: 0.0 },
  overShoulder: { backM: 2.4, heightM: 1.65, pitch: 0.12, sideM: 0.65 },
  midLow: { backM: 2.1, heightM: 1.15, pitch: -0.08, sideM: 0.45 },
});

export function resolveStoryConfig(config = null) {
  const s = config?.camera?.story || {}, sh = s.shots || {};
  return {
    evalIntervalRealSec: Math.max(0.1, Number(s.evalIntervalRealSec ?? 0.5)),
    minHoldRealSec: Math.max(0.5, Number(s.minHoldRealSec ?? 4.0)),
    manualPauseRealSec: Math.max(1.0, Number(s.manualPauseRealSec ?? 10.0)),
    idleRotateRealSec: Math.max(4.0, Number(s.idleRotateRealSec ?? 24.0)),
    hardCutDistM: Math.max(5.0, Number(s.hardCutDistM ?? 25.0)),
    logMaxLines: Math.max(20, Math.floor(Number(s.logMaxLines ?? 300))),
    chaseEngageM: Math.max(6.0, Number(config?.camera?.fight?.chaseEngageM ?? 14.0)),
    shots: {
      wide: { ...DEFAULT_SHOTS.wide, ...(sh.wide || {}) },
      overShoulder: { ...DEFAULT_SHOTS.overShoulder, ...(sh.overShoulder || {}) },
      midLow: { ...DEFAULT_SHOTS.midLow, ...(sh.midLow || {}) },
    },
  };
}

function isBotResting(bot, botManager) {
  if (!bot) return false;
  if (bot.currentAction?.type === 'rest' || bot.currentAction?.resting || bot.currentAction?.sheltering || bot.currentAction?.hiding) return true;
  const g = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(bot.id) : null;
  return Boolean(g && (g.name === 'rest' || g.plan === 'rest_safe' || g.plan === 'shelter_wait' || g.plan === 'hide_here'));
}

export function createStoryCam({ config = null, followCam = null, clock = null, fightCam = null, storyShots = null } = {}) {
  const cfg = resolveStoryConfig(config);
  let enabled = false, usedEver = false, currentShot = null;
  let lastEvalRealMs = -Infinity, idleIndex = 0, lastIdleRotateMs = -Infinity, nextEventSeq = 1;
  const queuedEvents = [], prevBotSnap = new Map(), shotLog = [], archivedShots = [];
  const latestFrame = { nowMs: 0, bots: [], zombies: [], botManager: null, socialSystem: null, volumes: [], buildings: [], tileSizeM: 2, world: null, helicopter: null, timeInfo: null };
  let captionState = { title: 'STORY MODE', sub: '', thought: '', speakerId: null, kind: 'idle' };

  const realNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
  function logShot(subjectId, shotType, reason, timeInfo = null) {
    shotLog.push(`[${formatClockStamp(timeInfo || clock?.getTime?.())}] subject=${subjectId} shot=${shotType} reason=${reason}`);
    if (shotLog.length > cfg.logMaxLines) archivedShots.push(shotLog.shift()); // v2.L3.20.17: keep for the Download Log
  }

  function pushEvent({ priority = 4, kind = 'event', subjectId = null, shotType = 'wide', reason = 'event', holdMs = 8000, isDeath = false, captionTitle = '', captionSub = '' }, nowMs = realNow()) {
    const id = nextEventSeq++;
    queuedEvents.push({
      id, priority: Number(priority) || 4, kind: String(kind), subjectId: subjectId ? String(subjectId) : null,
      shotType: String(shotType || 'wide'), reason: String(reason || kind),
      holdMs: Math.max(2000, Number(holdMs) || 8000), expiresRealMs: nowMs + Math.max(2000, holdMs), isDeath: Boolean(isDeath),
      captionTitle: String(captionTitle || ''), captionSub: String(captionSub || ''),
    });
    if (queuedEvents.length > 24) queuedEvents.shift();
    return id;
  }

  function notifySpotlight(moment, nowMs = realNow()) {
    if (!moment) return;
    const isFight = moment.kind === 'bigFight' || moment.kind === 'savedLife';
    pushEvent({
      priority: 5, kind: 'spotlight', subjectId: moment.botIds?.[0] || null,
      shotType: isFight ? 'midLow' : 'wide', reason: `spotlight:${moment.kind || 'drama'}`,
      holdMs: 9000, isDeath: moment.kind === 'death',
      captionTitle: moment.kind === 'death' ? '💀 SURVIVOR LOST' : `⭐ ${moment.kind || 'SPOTLIGHT'}`,
      captionSub: moment.fact || '',
    }, nowMs);
  }

  function notifyBigEvent({ kind = 'event', subjectId = null, reason = 'big_event', isDeath = false, captionTitle = '', captionSub = '', holdMs = 7500 } = {}, nowMs = realNow()) {
    pushEvent({
      priority: isDeath || kind === 'helicopter' ? 5 : 4, kind: String(kind), subjectId, shotType: 'wide',
      reason: String(reason || kind), holdMs, isDeath: Boolean(isDeath), captionTitle, captionSub,
    }, nowMs);
  }

  const pickSubject = (preferredId, alive) => (preferredId && alive.find((b) => b.id === preferredId)) || alive[0] || null;

  function detectFightOrChase(aliveBots, zombies, botManager) {
    let bestChase = null;
    for (const b of aliveBots) {
      const prev = prevBotSnap.get(b.id);
      const attacked = prev && (b.lastAttackSeq || 0) !== prev.lastAttackSeq;
      const nearZ = zombies.some((z) => z && !z.dead && z.hp > 0 && Math.hypot(z.x - b.x, z.z - b.z) <= 3.5);
      const hurt = Boolean(prev && b.hp < prev.hp - 0.5 && (nearZ || b.hp < prev.hp - 3.0));
      prevBotSnap.set(b.id, { hp: b.hp, dead: b.dead, lastAttackSeq: b.lastAttackSeq || 0 });
      const goal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(b.id) : null;
      if (attacked || hurt || goal?.name === 'fight') {
        return { priority: 3, kind: 'fight', subjectId: b.id, shotType: 'midLow', reason: attacked ? 'attack' : (hurt ? 'bitten' : 'fight'), isDeath: false };
      }
      for (const z of zombies) {
        if (!z || z.dead || z.hp <= 0) continue;
        const d = Math.hypot(z.x - b.x, z.z - b.z);
        if (d <= 5.2) return { priority: 3, kind: 'fight', subjectId: b.id, shotType: 'midLow', reason: 'melee_range', isDeath: false };
        if (z.targetId === b.id && (z.state === 'CHASE' || z.state === 'ATTACK' || z.state === 'BREAK_BARRICADE') && d <= cfg.chaseEngageM) {
          if (!bestChase || d < bestChase.dist) bestChase = { dist: d, cand: { priority: 3, kind: 'chase', subjectId: b.id, shotType: 'midLow', reason: 'chase', isDeath: false } };
        }
      }
    }
    return bestChase ? bestChase.cand : null;
  }

  function evaluateBestCandidate({ bots = [], zombies = [], botManager = null, socialSystem = null, nowMs = 0, buildings = [], tileSizeM = 2, timeInfo = null }) {
    const alive = bots.filter((b) => b && !b.dead && !b.escaped && b.hp > 0);
    for (const b of bots) {
      if (!b) continue;
      const prev = prevBotSnap.get(b.id);
      if (b.dead && prev && !prev.dead) {
        prevBotSnap.set(b.id, { hp: 0, dead: true, lastAttackSeq: b.lastAttackSeq || 0 });
        const sub = b.deathCause === 'turned' ? 'Turned into a zombie' : (b.deathCause ? `Cause: ${b.deathCause}` : (b.deathTag || 'Lost to the horde'));
        notifyBigEvent({ kind: 'death', subjectId: b.id, reason: `death:${b.id}`, isDeath: true, holdMs: 8000, captionTitle: `${b.turned ? '🧟' : '💀'} ${b.name || b.id} ${b.turned ? 'TURNED' : 'DIED'}`, captionSub: sub }, nowMs);
      } else if (!prev) prevBotSnap.set(b.id, { hp: b.hp, dead: b.dead, lastAttackSeq: b.lastAttackSeq || 0 });
    }

    for (let i = queuedEvents.length - 1; i >= 0; i -= 1) if (nowMs >= queuedEvents[i].expiresRealMs) queuedEvents.splice(i, 1);
    if (queuedEvents.length) {
      queuedEvents.sort((a, b) => (b.priority - a.priority) || (b.id - a.id));
      const top = queuedEvents[0];
      const subj = (top.isDeath && top.subjectId && bots.find((b) => b && b.id === top.subjectId)) || pickSubject(top.subjectId, alive) || bots.find(Boolean) || null;
      if (subj) return { priority: top.priority, kind: top.kind, subjectId: subj.id, shotType: top.shotType, reason: top.reason, eventId: top.id, holdMs: top.holdMs, isDeath: top.isDeath, captionTitle: top.captionTitle, captionSub: top.captionSub };
    }
    if (!alive.length) return null;

    const fc = detectFightOrChase(alive, zombies, botManager);
    if (fc) return fc;

    const conv = socialSystem?.getSubsystems?.()?.talk?.getActiveConversation?.() || null;
    if (conv && Array.isArray(conv.participants) && conv.participants.length) {
      const speaker = pickSubject(conv.participants[0], alive);
      if (speaker) return { priority: 2, kind: 'chat', subjectId: speaker.id, shotType: 'overShoulder', reason: conv.kind === 'meeting' ? 'meeting' : 'chat', participants: [...conv.participants], isDeath: false };
    }

    const hr = Number(timeInfo?.hourFloat ?? timeInfo?.hour ?? 12);
    const isNight = hr >= 21 || hr < 5;
    if (storyShots && isNight && buildings.length > 0 && alive.every((b) => isBotResting(b, botManager) && Boolean(findContainingBuilding(b, buildings, tileSizeM)))) {
      return { priority: 1, kind: 'nightBaseWide', subjectId: alive[0].id, shotType: 'wide', reason: 'night_base_wide', isDeath: false };
    }

    const awake = alive.filter((b) => !isBotResting(b, botManager));
    const awakePool = awake.length ? awake : alive;
    const outdoorPool = buildings.length ? awakePool.filter((b) => !findContainingBuilding(b, buildings, tileSizeM)) : awakePool;
    const pool = outdoorPool.length ? outdoorPool : awakePool;
    if (!Number.isFinite(lastIdleRotateMs)) lastIdleRotateMs = nowMs;
    if (currentShot?.kind === 'idle' && (nowMs - lastIdleRotateMs) >= cfg.idleRotateRealSec * 1000 && pool.length > 1) {
      idleIndex = (idleIndex + 1) % pool.length; lastIdleRotateMs = nowMs;
    }
    return { priority: 1, kind: 'idle', subjectId: pool[idleIndex % pool.length].id, shotType: 'wide', reason: 'idle_rotate', isDeath: false };
  }

  function updateCaptionFor(shot, aliveBots) {
    if (!shot) return;
    const b = aliveBots.find((o) => o.id === shot.subjectId) || aliveBots[0] || null;
    const brain = b && typeof latestFrame.botManager?.getBotBrain === 'function' ? latestFrame.botManager.getBotBrain(b.id) : null;
    const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null;
    const note = redact(String(ps?.aiNote || '').trim()).slice(0, 110);
    const goal = b && typeof latestFrame.botManager?.getBotGoal === 'function' ? latestFrame.botManager.getBotGoal(b.id) : null;
    const day = Number(latestFrame.timeInfo?.day ?? clock?.getTime?.()?.day ?? 1);

    if (shot.kind === 'helicopter') captionState = { title: cleanCap(shot.captionTitle || '🚁 RESCUE HELICOPTER'), sub: cleanCap(shot.captionSub || 'Extraction LZ'), thought: '', speakerId: null, kind: 'helicopter' };
    else if (shot.kind === 'nightBaseWide') captionState = { title: `🌙 NIGHT ${day}`, sub: 'Survivors resting inside base', thought: '', speakerId: null, kind: 'nightBaseWide' };
    else if (shot.kind === 'chat') {
      const names = (shot.participants || []).map((id) => aliveBots.find((o) => o.id === id)?.name || id).join(' & ');
      captionState = { title: shot.reason === 'meeting' ? `🗣️ GROUP MEETING · ${names}` : `💬 ${names || (b?.name || 'Survivors')}`, sub: shot.reason === 'meeting' ? 'Coordinating plan' : 'Talking', thought: note, speakerId: b?.id || null, kind: 'chat' };
    } else if (shot.kind === 'fight' || shot.kind === 'chase') {
      captionState = { title: `⚔️ ${b?.name || b?.id || 'Survivor'} · ${shot.kind === 'chase' ? 'PURSUIT' : 'COMBAT'}`, sub: b ? `HP ${Math.round(b.hp)} · ${b.heldItem || 'unarmed'}` : 'Engaging threat', thought: note, speakerId: b?.id || null, kind: shot.kind };
    } else if (shot.captionTitle) {
      captionState = { title: cleanCap(shot.captionTitle), sub: cleanCap(shot.captionSub || ''), thought: note, speakerId: b?.id || null, kind: shot.kind };
    } else if (b) {
      captionState = { title: `${b.name || b.id}${ps?.planSource === 'ai' ? ' [AI]' : ''}`, sub: `${goal?.name || 'scouting'} · HP ${Math.round(b.hp)} · Water ${Math.round(b.thirst)}%`, thought: note, speakerId: b.id, kind: shot.kind };
    }
  }

  function applyShot(cand, nowMs, aliveBots, timeInfo = null) {
    const nextBody = aliveBots.find((b) => b.id === cand.subjectId) || (cand.isDeath ? latestFrame.bots.find((b) => b && b.id === cand.subjectId) : null) || aliveBots[0] || latestFrame.bots.find(Boolean);
    if (!nextBody) return;
    const prevFollowed = followCam?.getFollowed?.()?.body || null;
    const prevHadExternal = Boolean(currentShot?.usesFightCam || currentShot?.usesStoryShots);
    const prevBldgId = (prevFollowed && latestFrame.buildings.length) ? (findContainingBuilding(prevFollowed, latestFrame.buildings, latestFrame.tileSizeM)?.id || null) : null;
    const nextBldgId = latestFrame.buildings.length ? (findContainingBuilding(nextBody, latestFrame.buildings, latestFrame.tileSizeM)?.id || null) : null;
    const switchedBuilding = Boolean(prevFollowed && prevFollowed.id !== nextBody.id && latestFrame.buildings.length > 0 && prevBldgId !== nextBldgId);
    const hardCut = !prevFollowed || !currentShot || switchedBuilding || Math.hypot(nextBody.x - prevFollowed.x, nextBody.z - prevFollowed.z) > cfg.hardCutDistM;
    const extHold = (cand.isDeath || cand.kind === 'helicopter') && Number.isFinite(cand.holdMs) ? cand.holdMs : (cfg.minHoldRealSec * 1000);
    currentShot = { ...cand, subjectId: nextBody.id, startedRealMs: nowMs, holdUntilMs: nowMs + Math.max(cfg.minHoldRealSec * 1000, extHold) };
    if (cand.kind === 'idle') lastIdleRotateMs = nowMs;
    if (cand.eventId) { const idx = queuedEvents.findIndex((e) => e.id === cand.eventId); if (idx >= 0) queuedEvents.splice(idx, 1); }

    const wantFightCam = Boolean(fightCam && (cand.kind === 'fight' || cand.kind === 'chase' || (cand.kind === 'spotlight' && cand.shotType === 'midLow')) && findFightPair(nextBody, latestFrame.zombies, latestFrame.botManager, config));
    const wantTwoShot = Boolean(!wantFightCam && storyShots && cand.kind === 'chat' && Array.isArray(cand.participants) && cand.participants.length >= 2);
    const wantHeli = Boolean(!wantFightCam && storyShots && cand.kind === 'helicopter');
    const wantNightWide = Boolean(!wantFightCam && storyShots && cand.kind === 'nightBaseWide');
    currentShot.usesFightCam = wantFightCam; currentShot.usesStoryShots = wantTwoShot || wantHeli || wantNightWide;
    const effHardCut = hardCut || (prevHadExternal && !currentShot.usesFightCam && !currentShot.usesStoryShots);

    let loggedShot = cand.shotType;
    if (followCam) {
      followCam.follow('bot', nextBody.id, { silent: true, hardCut: effHardCut });
      if (wantFightCam && typeof followCam.setExternalPoseProvider === 'function') {
        if (storyShots) storyShots.reset();
        const targetId = nextBody.id;
        followCam.setExternalPoseProvider((dt) => fightCam.step(dt, { nowMs: latestFrame.nowMs, bot: latestFrame.bots.find((b) => b && b.id === targetId) || nextBody, bots: latestFrame.bots, zombies: latestFrame.zombies, botManager: latestFrame.botManager, volumes: latestFrame.volumes, buildings: latestFrame.buildings, tileSizeM: latestFrame.tileSizeM }));
        loggedShot = cand.kind === 'chase' ? 'fightCam:chase' : 'fightCam';
      } else if (wantTwoShot && typeof followCam.setExternalPoseProvider === 'function') {
        if (fightCam) fightCam.stop();
        const pIds = [...cand.participants], key = `chat:${pIds.join(',')}`;
        followCam.setExternalPoseProvider((dt) => {
          const subjs = pIds.map((id) => latestFrame.bots.find((b) => b && b.id === id && !b.dead)).filter(Boolean);
          return subjs.length >= 2 ? storyShots.step('twoShot', dt, { nowMs: latestFrame.nowMs, subjects: subjs, volumes: latestFrame.volumes, buildings: latestFrame.buildings, tileSizeM: latestFrame.tileSizeM, key }) : null;
        });
        loggedShot = 'twoShot';
      } else if (wantHeli && typeof followCam.setExternalPoseProvider === 'function') {
        if (fightCam) fightCam.stop();
        followCam.setExternalPoseProvider((dt) => {
          const pad = latestFrame.helicopter?.getState?.()?.helipad || null;
          if (!pad) return null;
          const nearBots = latestFrame.bots.filter((b) => b && !b.dead && !b.escaped && Math.hypot(b.x - pad.x, b.z - pad.z) <= 22);
          return storyShots.step('helicopter', dt, { nowMs: latestFrame.nowMs, target: { x: pad.x, z: pad.z, alt: 1.5 }, subjects: nearBots, volumes: latestFrame.volumes, buildings: latestFrame.buildings, tileSizeM: latestFrame.tileSizeM, key: 'heli' });
        });
        loggedShot = 'helicopter';
      } else if (wantNightWide && typeof followCam.setExternalPoseProvider === 'function') {
        if (fightCam) fightCam.stop();
        followCam.setExternalPoseProvider((dt) => {
          const home = latestFrame.world?.objectsWith?.(TAGS.HOME_BASE)?.[0] || latestFrame.buildings?.[0];
          return storyShots.step('nightBaseWide', dt, { nowMs: latestFrame.nowMs, target: { x: home?.pose?.x ?? 96, z: home?.pose?.z ?? 96 }, key: 'nightBase' });
        });
        loggedShot = 'nightBaseWide';
      } else {
        if (fightCam) fightCam.stop();
        if (storyShots) storyShots.reset();
        if (typeof followCam.setExternalPoseProvider === 'function') followCam.setExternalPoseProvider(null);
        if (typeof followCam.setShotPreset === 'function') followCam.setShotPreset(cfg.shots[cand.shotType] || cfg.shots.wide, { hardCut: effHardCut });
      }
    }
    updateCaptionFor(currentShot, aliveBots);
    logShot(nextBody.id, loggedShot, cand.reason, timeInfo);
  }

  function update({ nowMs = realNow(), bots = [], zombies = [], botManager = null, socialSystem = null, isDialogueSpeaking = false, timeInfo = null, volumes = [], buildings = [], tileSizeM = 2, world = null, helicopter = null } = {}) {
    Object.assign(latestFrame, { nowMs, bots, zombies, botManager, socialSystem, volumes, buildings, tileSizeM, world, helicopter, timeInfo });
    if (!enabled) return currentShot;
    const alive = (Array.isArray(bots) ? bots : []).filter((b) => b && !b.dead && !b.escaped && b.hp > 0);
    if (!alive.length && !(Array.isArray(bots) && bots.length)) return currentShot;

    const lastTouch = typeof followCam?.getLastUserInputMs === 'function' ? followCam.getLastUserInputMs() : -Infinity;
    if ((nowMs - lastTouch) < cfg.manualPauseRealSec * 1000) return currentShot;
    if ((nowMs - lastEvalRealMs) < cfg.evalIntervalRealSec * 1000 && currentShot) { updateCaptionFor(currentShot, alive); return currentShot; }
    lastEvalRealMs = nowMs;

    const cand = evaluateBestCandidate({ bots, zombies, botManager, socialSystem, nowMs, buildings, tileSizeM, timeInfo });
    if (!cand) return currentShot;
    const curAlive = alive.some((b) => b.id === currentShot?.subjectId) || Boolean(currentShot?.isDeath && nowMs < (currentShot.holdUntilMs || 0));
    if (!currentShot || !curAlive) { applyShot(cand, nowMs, alive, timeInfo); return currentShot; }

    const convActive = Boolean(socialSystem?.getSubsystems?.()?.talk?.getActiveConversation?.());
    if (currentShot.kind === 'chat' && (isDialogueSpeaking || convActive)) {
      const chatBrokenByZombie = !convActive && (cand.kind === 'fight' || cand.kind === 'chase');
      if (!cand.isDeath && cand.priority < 5 && !chatBrokenByZombie) { updateCaptionFor(currentShot, alive); return currentShot; }
    }
    if (fightCam && currentShot.usesFightCam && fightCam.isHolding(nowMs) && !cand.isDeath && cand.priority < 5) { updateCaptionFor(currentShot, alive); return currentShot; }
    const holdEnd = Math.max(currentShot.startedRealMs + cfg.minHoldRealSec * 1000, Number(currentShot.holdUntilMs || 0));
    if (nowMs < holdEnd && !cand.isDeath) { updateCaptionFor(currentShot, alive); return currentShot; }

    if (cand.priority > currentShot.priority) applyShot(cand, nowMs, alive, timeInfo);
    else if (cand.priority === currentShot.priority) {
      if (cand.kind === 'idle' && cand.subjectId !== currentShot.subjectId) applyShot(cand, nowMs, alive, timeInfo);
      else if (cand.kind === 'spotlight' && cand.eventId && cand.eventId !== currentShot.eventId) applyShot(cand, nowMs, alive, timeInfo);
      else if (currentShot.kind === 'chase' && cand.kind === 'fight' && cand.subjectId === currentShot.subjectId) { currentShot.kind = 'fight'; currentShot.reason = cand.reason; }
      else if (cand.kind === 'fight' && currentShot.kind === 'fight' && cand.subjectId !== currentShot.subjectId) applyShot(cand, nowMs, alive, timeInfo);
      else if (cand.kind === 'nightBaseWide' && currentShot.kind !== 'nightBaseWide') applyShot(cand, nowMs, alive, timeInfo);
      else if (currentShot.kind === 'nightBaseWide' && cand.kind !== 'nightBaseWide') applyShot(cand, nowMs, alive, timeInfo);
    } else if (currentShot.priority >= 4 && cand.eventId !== currentShot.eventId) applyShot(cand, nowMs, alive, timeInfo);
    else if (currentShot.kind === 'chat' && !convActive && !isDialogueSpeaking) applyShot(cand, nowMs, alive, timeInfo);
    else if ((currentShot.kind === 'fight' || currentShot.kind === 'chase') && cand.priority < 3) applyShot(cand, nowMs, alive, timeInfo);
    else if (currentShot.kind === 'nightBaseWide' && cand.kind !== 'nightBaseWide') applyShot(cand, nowMs, alive, timeInfo);

    updateCaptionFor(currentShot, alive);
    return currentShot;
  }

  function setEnabled(next, opts = {}) {
    const flag = Boolean(next);
    if (flag === enabled) return enabled;
    enabled = flag;
    if (enabled) { usedEver = true; currentShot = null; idleIndex = 0; lastIdleRotateMs = -Infinity; lastEvalRealMs = -Infinity; update(opts); }
    else {
      currentShot = null;
      if (fightCam) fightCam.stop();
      if (storyShots) storyShots.reset();
      if (typeof followCam?.setExternalPoseProvider === 'function') followCam.setExternalPoseProvider(null);
      if (typeof followCam?.setShotPreset === 'function') followCam.setShotPreset(null);
    }
    return enabled;
  }

  function getActiveSceneInfo() {
    const conv = latestFrame.socialSystem?.getSubsystems?.()?.talk?.getActiveConversation?.() || null;
    const shot = currentShot;
    return {
      fightActive: Boolean(shot?.kind === 'fight' || (fightCam?.isActive?.() && fightCam.getDebugInfo()?.phase === 'fight')),
      chaseActive: Boolean(shot?.kind === 'chase' || (fightCam?.isActive?.() && fightCam.getDebugInfo()?.phase === 'chase')),
      chatActive: Boolean(conv || shot?.kind === 'chat'),
      heliActive: Boolean(shot?.kind === 'helicopter' || latestFrame.helicopter?.getState?.()?.status === 'landed'),
      subjectTag: shot?.subjectId || '',
    };
  }

  function formatStoryCamSection() {
    if (!usedEver) return '';
    const lines = ['== STORY CAM =='];
    if (!shotLog.length) lines.push('  (no shots logged)');
    else for (const ln of archivedShots.concat(shotLog)) lines.push(`  ${ln}`);
    return lines.join('\n');
  }

  return {
    setEnabled, isEnabled: () => enabled, wasUsed: () => usedEver, update, notifySpotlight, notifyBigEvent,
    getCurrentShot: () => (currentShot ? { ...currentShot } : null),
    getCaptionState: () => ({ ...captionState }), getActiveSceneInfo,
    getShotLog: () => [...shotLog], formatStoryCamSection,
  };
}


