// === AI_DECISION ===
// Pure per-bot tactical AI trigger detection, aiCommitment hold/execution/exit,
// staleness checks, passive-drain math, and bounded factual history. Zero Three/DOM/window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';
import { resolveValuesConfig } from './itemValue.js';
import { hasUsableWeapon, hasGunWithAmmo } from './equip.js';
import { resolveDangerConfig, getFreshZombies } from './dangerModel.js';
import {
  findIndoorsBuilding, getBuildingDoors, getTargetIp, isReachable,
  findFleeShelterTarget, pickFleeAwayTile, pickFarthestTile,
} from './targetFinders.js';
import { findEscapeOtherExit } from './escapeExit.js';
import { findSameBuildingSupply } from './needCommit.js';
import { isAvoided } from './avoidList.js';
import { PLACE_PICK_PROJECTS, isArmyPlaceName } from './aiPlaceTarget.js';
import { releaseNeedSpot } from './goalCommit.js';

export const TACTICAL_ACTIONS = Object.freeze([
  'sprint_building', 'escape_exit', 'flee_away', 'stay_hidden',
  'kite_shoot', 'stand_fight', 'throw_grenade',
  'indoor_consume', 'go_outside_need', 'rest_indoors', 'switch_project',
]);
const TACTICAL_ACTION_SET = new Set(TACTICAL_ACTIONS);
const THREAT_ONLY_TRIGGERS = new Set(['close_pack_contact', 'shelter_cap_reached', 'critical_need_hiding', 'cornered_or_breached']);
const CHASE_STATES = new Set(['CHASE', 'ATTACK', 'BREAK_BARRICADE', 'ENTER_OPENING']);
const SWITCH_PROJECT_IDS = Object.freeze(['localWeapon', 'collectWood', 'secureHome', 'weapon', 'foodStock', 'waterStock', 'gardenUpkeep', 'gearUpgrade', 'raid_police', 'raid_army', 'explore', 'go_helipad']);
const SWITCH_PROJECT_BY_LOWER = new Map(SWITCH_PROJECT_IDS.map((id) => [id.toLowerCase(), id]));
function validateSwitchProjectTarget(rawTarget, day = 2) {
  if (typeof rawTarget !== 'string' || !rawTarget.trim()) return null;
  const id = rawTarget.trim();
  const pm = id.match(/^([a-z_]+):([a-z0-9_]+)$/i);
  if (pm) {
    const normBase = SWITCH_PROJECT_BY_LOWER.get(pm[1].toLowerCase()) || null;
    const subPlace = pm[2];
    if (!normBase || normBase === 'go_helipad') return null;
    if (day === 1 && (normBase === 'raid_army' || isArmyPlaceName(subPlace))) return null;
    return PLACE_PICK_PROJECTS.has(normBase) ? `${normBase}:${subPlace}` : normBase;
  }
  const normBase = SWITCH_PROJECT_BY_LOWER.get(id.toLowerCase()) || null;
  if (!normBase) return null;
  if (day === 1 && normBase === 'raid_army') return null;
  return normBase;
}

export function computeExpectedPassiveDrain(body, elapsedGameSec, config = null) {
  const sec = Math.max(0, Number(elapsedGameSec) || 0);
  if (!body || sec <= 0) return 0;
  const starveRate = Number(config?.needs?.starveHpPerGameHour ?? 5);
  const starveCount = (Number(body.hunger ?? 100) <= 0 ? 1 : 0) + (Number(body.thirst ?? 100) <= 0 ? 1 : 0);
  const feverRate = body.infected ? Number(config?.infection?.hpDrainPerGameHour ?? 2.5) : 0;
  return (starveRate * starveCount + feverRate) * (sec / 3600);
}

export function resolveAiDecisionConfig(config = null) {
  const ai = config?.ai || {};
  const callsPerBotPerDay = Math.max(1, Math.floor(Number(ai.callsPerBotPerDay ?? config?.social?.aiCallsPerDayCap ?? 40)));
  const survivalReserveCalls = Math.max(0, Math.min(callsPerBotPerDay - 1, Math.floor(Number(ai.survivalReserveCalls ?? 8))));
  return {
    callsPerBotPerDay, survivalReserveCalls,
    socialCapPerBot: Math.max(1, callsPerBotPerDay - survivalReserveCalls),
    tacticalCooldownGameSec: Math.max(30, Number(ai.tacticalCooldownGameSec ?? 600)),
    tacticalRejectCooldownGameSec: Math.max(10, Number(ai.tacticalRejectCooldownGameSec ?? 60)),
    tacticalExpireGameSec: Math.max(60, Number(ai.tacticalExpireGameSec ?? 1800)),
    tacticalMaxTokens: Math.max(60, Math.floor(Number(ai.tacticalMaxTokens ?? 120))),
    tacticalMinGapRealSec: Math.max(0, Number(ai.tacticalMinGapRealSec ?? 2)),
  };
}

export function createAiDecisionState() {
  return { aiCommitment: null, aiPendingTactical: null, aiHistory: { recentEvents: [], recentDecisions: [], recentFailures: [] }, aiTriggerCooldowns: {} };
}

export function restoreAiDecisionState(data) {
  const out = createAiDecisionState();
  if (!data || typeof data !== 'object') return out;
  if (data.aiCommitment && typeof data.aiCommitment === 'object' && TACTICAL_ACTION_SET.has(String(data.aiCommitment.action || ''))) {
    const c = data.aiCommitment;
    out.aiCommitment = {
      kind: String(c.kind || 'tactical'), action: String(c.action),
      targetId: c.targetId ? String(c.targetId) : null, originBldgId: c.originBldgId ? String(c.originBldgId) : null,
      plan: c.plan ? String(c.plan) : null, startedAtSec: Number.isFinite(c.startedAtSec) ? Number(c.startedAtSec) : 0,
      expiresAtSec: Number.isFinite(c.expiresAtSec) ? Number(c.expiresAtSec) : 1800,
      triggerKind: c.triggerKind ? String(c.triggerKind) : 'tactical',
      biteSeqAtStart: Math.max(0, Math.floor(Number(c.biteSeqAtStart || 0))),
      grenadesAtStart: Math.max(0, Math.floor(Number(c.grenadesAtStart || 0))),
      note: typeof c.note === 'string' ? c.note : '',
    };
  }
  out.aiPendingTactical = null;
  const h = data.aiHistory && typeof data.aiHistory === 'object' ? data.aiHistory : {};
  out.aiHistory = {
    recentEvents: Array.isArray(h.recentEvents) ? h.recentEvents.map(String).slice(-8) : [],
    recentDecisions: Array.isArray(h.recentDecisions) ? h.recentDecisions.map(String).slice(-5) : [],
    recentFailures: Array.isArray(h.recentFailures) ? h.recentFailures.map(String).slice(-5) : [],
  };
  if (data.aiTriggerCooldowns && typeof data.aiTriggerCooldowns === 'object') {
    for (const [k, v] of Object.entries(data.aiTriggerCooldowns)) if (Number.isFinite(v)) out.aiTriggerCooldowns[String(k)] = Number(v);
  }
  return out;
}

function pushBounded(arr, line, cap) {
  if (!Array.isArray(arr) || !line) return;
  const clean = String(line).trim();
  if (!clean || arr[arr.length - 1] === clean) return;
  arr.push(clean);
  while (arr.length > cap) arr.shift();
}
const RECENT_EVENT_MAX_AGE_HOURS = 60; // 2.5 game days (expires events older than 2-3 game days)
function parseEventTimeHours(line) {
  const m = String(line || '').match(/^D(\d+)(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const d = Math.max(1, Number(m[1]));
  const hr = m[2] !== undefined ? Number(m[2]) : 12;
  const mn = m[3] !== undefined ? Number(m[3]) : 0;
  return { day: d, hours: (d - 1) * 24 + hr + mn / 60, hasTime: m[2] !== undefined };
}
export function filterRecentEvents(events, curDay = 1, timeInfo = null, maxAgeHours = RECENT_EVENT_MAX_AGE_HOURS) {
  if (!Array.isArray(events) || !events.length) return [];
  const dNow = Math.max(1, Math.floor(Number(timeInfo?.day ?? curDay ?? 1)));
  const hNow = Number.isFinite(timeInfo?.hourFloat) ? Number(timeInfo.hourFloat) : (Number(timeInfo?.hour ?? 8) + Number(timeInfo?.minute ?? 0) / 60);
  const nowHours = (dNow - 1) * 24 + hNow;
  return events.filter((line) => {
    const parsed = parseEventTimeHours(line);
    if (!parsed) return true;
    if (parsed.hasTime && timeInfo) return (nowHours - parsed.hours) <= maxAgeHours;
    return (dNow - parsed.day) <= 2;
  });
}
export function recordAiEvent(state, stamp, text) {
  if (!state || !text) return;
  state.aiHistory ||= { recentEvents: [], recentDecisions: [], recentFailures: [] };
  const parsedNow = parseEventTimeHours(stamp);
  if (parsedNow) {
    state.aiHistory.recentEvents = filterRecentEvents(state.aiHistory.recentEvents, parsedNow.day, { day: parsedNow.day, hourFloat: parsedNow.hours - (parsedNow.day - 1) * 24 });
  }
  pushBounded(state.aiHistory.recentEvents, `${stamp ? `${stamp} ` : ''}${text}`, 8);
}
export function recordAiDecision(state, stamp, text) { if (!state || !text) return; state.aiHistory ||= { recentEvents: [], recentDecisions: [], recentFailures: [] }; pushBounded(state.aiHistory.recentDecisions, `${stamp ? `${stamp} ` : ''}${text}`, 5); }
export function recordAiFailure(state, stamp, text) { if (!state || !text) return; state.aiHistory ||= { recentEvents: [], recentDecisions: [], recentFailures: [] }; pushBounded(state.aiHistory.recentFailures, `${stamp ? `${stamp} ` : ''}${text}`, 5); }

function isZombieInsideBuilding(world, z, indoorsRec) {
  const fp = indoorsRec?.obj?.footprint;
  if (!fp || !world || !z) return false;
  const zt = world.worldToTile(z.x, z.z);
  return zt.tx > fp.tx && zt.tx < fp.tx + fp.w - 1 && zt.tz > fp.tz && zt.tz < fp.tz + fp.d - 1;
}

export function collectNearbyZombies(body, world, nowSec, liveZombies = null, config = null) {
  const dCfg = resolveDangerConfig(config);
  const byId = new Map();
  if (body?.memory) {
    for (const z of getFreshZombies(body, dCfg.exitM, nowSec, dCfg.clockSec)) {
      byId.set(z.id, { id: z.id, x: z.x, z: z.z, dist: z.dist, state: String(z.state || 'WANDER'), targetId: z.targetId || null });
    }
  }
  if (Array.isArray(liveZombies)) {
    for (const z of liveZombies) {
      if (!z || z.dead || z.hp <= 0) { byId.delete(z?.id); continue; }
      const dist = Math.hypot(z.x - body.x, z.z - body.z);
      if (dist > dCfg.exitM) { byId.delete(z.id); continue; }
      if (byId.has(z.id)) byId.set(z.id, { id: z.id, x: z.x, z: z.z, dist, state: String(z.state || 'WANDER'), targetId: z.targetId || null });
    }
  }
  return [...byId.values()].sort((a, b) => a.dist - b.dist);
}

function listOtherKnownBuildings(body, world, indoorsBldgId, state = null, isBlk = null) {
  if (!body?.memory || !world) return [];
  const nowSec = Number(state?.gameTimeSec ?? 0), skip = (id) => Boolean(isAvoided(state, id, nowSec) || isBlk?.(id));
  const out = [];
  for (const b of body.memory.recall('building', body)) {
    if (!b?.id || b.id === indoorsBldgId || skip(b.id)) continue;
    if (/army/i.test(b.id) && Math.floor(Number(world.getTime?.()?.day ?? 1)) === 1) continue; // L3.20.12
    const obj = world.getObject(b.id);
    if (!obj || obj.props?.locked === true) continue;
    const doors = getBuildingDoors(world, obj).filter((d) => !d.props?.locked && d.props?.state !== 'barricaded' && !d.props?.boarded && !skip(d.id));
    if (!doors.length) continue;
    out.push({ id: b.id, dist: Math.round(Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z)) });
  }
  out.sort((a, b) => a.dist - b.dist);
  return out.slice(0, 4);
}

function buildOptionsForContext(body, world, state, curTile, indoorsRec, zombies, triggerKind, config) {
  const indoorsBldgId = indoorsRec?.obj?.id || null;
  const options = [];
  const otherBldgs = listOtherKnownBuildings(body, world, indoorsBldgId, state);
  const gunArmed = hasGunWithAmmo(body, config);
  const hasGrenade = Boolean(body.hasItem?.('grenade', 1) && zombies.some((z) => z.dist >= 3.0 && z.dist <= 14.0));
  const threat = zombies[0] || null;
  const escExit = indoorsRec && threat
    ? findEscapeOtherExit(body, world, curTile, indoorsRec, threat, { escapeDoorThreatM: Math.max(6, threat.dist + 2), escapeMinAwayM: 1.5 }, (id) => isAvoided(state, id, state?.gameTimeSec ?? 0), { getBuildingDoors, isReachable })
    : null;
  const hasCarrySupply = Boolean(body.hasItem?.('food', 1) || body.hasItem?.('water_bottle', 1) || body.hasItem?.('antibiotics', 1) || body.hasItem?.('bandage', 1) || body.hasItem?.('medkit', 1));
  const hasLocalSupply = hasCarrySupply || Boolean(indoorsBldgId && (
    findSameBuildingSupply(body, world, curTile, indoorsBldgId, 'food', null, state) ||
    findSameBuildingSupply(body, world, curTile, indoorsBldgId, 'water_bottle', null, state) ||
    findSameBuildingSupply(body, world, curTile, indoorsBldgId, 'antibiotics', null, state)
  ));
  const isNeedTrig = triggerKind === 'critical_need_hiding' || triggerKind === 'critical_need' || triggerKind === 'infected_or_injured';
  if (gunArmed && zombies.length) options.push({ id: 'kite_shoot', desc: 'back away to open distance and shoot from range' });
  if (zombies.length && hasUsableWeapon(body, config)) options.push({ id: 'stand_fight', desc: 'hold position and attack nearest zombie' });
  if (hasGrenade) options.push({ id: 'throw_grenade', desc: 'throw grenade at zombies (>=3m away)' });
  if (otherBldgs.length) options.push({ id: 'sprint_building', desc: `run to another known building (target: ${otherBldgs.map((b) => b.id).join(', ')})` });
  if (escExit) options.push({ id: 'escape_exit', desc: 'exit via alternate door or window' });
  if (zombies.length) options.push({ id: 'flee_away', desc: 'disengage and sprint away from nearby zombies' });
  if (indoorsBldgId) options.push({ id: 'stay_hidden', desc: 'remain inside current building' });
  if (hasLocalSupply && isNeedTrig) options.push({ id: 'indoor_consume', desc: 'use carried or same-building food, water, or medicine' });
  if (isNeedTrig) options.push({ id: 'go_outside_need', desc: 'seek food, water, or medicine from known places' });
  if (indoorsBldgId && (triggerKind === 'infected_or_injured' || Number(body.hp ?? 100) < 45 || Number(body.energy ?? 100) < 45)) options.push({ id: 'rest_indoors', desc: 'rest indoors to recover energy or HP' });
  options.push({ id: 'switch_project', desc: 'resume or change daily project (target: project id)' });
  options.sort((a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
  return { options, otherBldgs };
}

export function detectTacticalTrigger(body, world, state, ctx = {}, config = null) {
  if (!body || body.dead || body.escaped || !world || !state || state.aiCommitment || state.aiPendingTactical) return null;
  const nowSec = Number.isFinite(ctx.nowSec) ? Number(ctx.nowSec) : Number(state.gameTimeSec ?? 0);
  const aiCfg = resolveAiDecisionConfig(config);
  const coolMap = state.aiTriggerCooldowns || {};
  const canFire = (kind) => !Number.isFinite(coolMap[kind]) || (nowSec - coolMap[kind]) >= aiCfg.tacticalCooldownGameSec;
  const curTile = body.getTile(world);
  const indoorsRec = findIndoorsBuilding(body, world, curTile);
  const indoorsBldgId = indoorsRec?.obj?.id || null;
  const zombies = collectNearbyZombies(body, world, nowSec, ctx.zombies, config);
  const within5 = zombies.filter((z) => z.dist <= 5.0), within12 = zombies.filter((z) => z.dist <= 12.0);
  const critAt = Number(config?.needs?.criticalAt ?? 10), hpCrit = Number(config?.brain?.ladder?.hpCriticalAt ?? 25);

  let triggerKind = null; let fact = '';
  if (indoorsBldgId && (state.shelterStayCapped || state.shelterCapPending) && zombies.length && canFire('shelter_cap_reached')) {
    triggerKind = 'shelter_cap_reached';
    fact = `hiding ${Math.round(Number(state.shelterStaySec || 0) / 60)} min continuous; ${Math.round(Number(state.dayWaitSec || 0) / 60)}/120 min today`;
  } else if (zombies.length && ((within12.length >= 2 && within5.length >= 1) || within12.length >= 3 || (within5.length >= 1 && Number(body.hp ?? 100) <= 50)) && canFire('close_pack_contact')) {
    triggerKind = 'close_pack_contact';
    fact = `${zombies.length} zombies spotted, ${within5.length} within 5m`;
  } else if (indoorsBldgId && zombies.length && (body.hunger <= critAt || body.thirst <= critAt || body.infected || body.hp <= hpCrit) && canFire('critical_need_hiding')) {
    triggerKind = 'critical_need_hiding';
    fact = `indoors with ${zombies.length} zombie(s) nearby; hunger=${Math.round(body.hunger)} thirst=${Math.round(body.thirst)} hp=${Math.round(body.hp)}${body.infected ? ' infected=yes' : ''}`;
  } else if ((body.hunger <= critAt || body.thirst <= critAt) && canFire('critical_need')) {
    triggerKind = 'critical_need';
    fact = `hunger=${Math.round(body.hunger)} thirst=${Math.round(body.thirst)} hp=${Math.round(body.hp)} ${indoorsBldgId ? `indoors=${indoorsBldgId}` : 'outdoors'}`;
  } else if (Number.isFinite(state.corneredAtSec) && (nowSec - state.corneredAtSec) <= 600 && canFire('cornered_or_breached')) {
    triggerKind = 'cornered_or_breached';
    fact = `cornered in ${state.corneredBldgId || indoorsBldgId || 'shelter'}`;
  } else if (((body.infected && !body.hasItem?.('antibiotics', 1)) || (!body.infected && Number(body.hp ?? 100) < 30)) && canFire('infected_or_injured')) {
    triggerKind = 'infected_or_injured';
    fact = body.infected ? `infected ${Math.round(body.infectionProgress || 0)}%, antibiotics=0` : `HP ${Math.round(body.hp)}/${Math.round(body.maxHp || 100)}`;
  } else if (!ctx.skipUnarmedStalled && !hasUsableWeapon(body, config) && (state.weaponChoice?.fleeStarts?.length || 0) >= 2 && zombies.length && canFire('unarmed_stalled')) {
    triggerKind = 'unarmed_stalled';
    fact = `unarmed after ${state.weaponChoice.fleeStarts.length} flees`;
  }
  if (!triggerKind) return null;
  const { options, otherBldgs } = buildOptionsForContext(body, world, state, curTile, indoorsRec, zombies, triggerKind, config);
  return { triggerKind, fact, options, otherBldgs, zombies, indoorsRec };
}

export function validateTacticalReply(reply, allowedActions = null) {
  try {
    let parsed = null;
    if (typeof reply === 'string') { const trimmed = reply.trim(); if (!trimmed) return { ok: false, reason: 'invalid_json' }; parsed = JSON.parse(trimmed); }
    else if (reply && typeof reply === 'object' && !Array.isArray(reply)) parsed = reply;
    else return { ok: false, reason: 'invalid_json' };
    const action = typeof parsed.action === 'string' ? parsed.action.trim() : '';
    const validSet = Array.isArray(allowedActions) && allowedActions.length ? new Set(allowedActions) : TACTICAL_ACTION_SET;
    if (!action || !TACTICAL_ACTION_SET.has(action) || !validSet.has(action)) return { ok: false, reason: action ? `unknown_action:${action}` : 'missing_action' };
    const target = typeof parsed.target === 'string' && parsed.target.trim() ? parsed.target.trim() : null;
    const note = typeof parsed.note === 'string' ? parsed.note.trim().split(/\s+/).filter(Boolean).slice(0, 15).join(' ') : '';
    return { ok: true, action, target, note, reason: 'ok' };
  } catch { return { ok: false, reason: 'invalid_json' }; }
}

export function isTacticalReplyStale(body, state, reqMeta, nowSec, liveZombies = null, config = null, world = null) {
  if (!body || body.dead || body.escaped || !reqMeta) return true;
  const aiCfg = resolveAiDecisionConfig(config);
  if ((nowSec - Number(reqMeta.sentGameSec ?? nowSec)) > aiCfg.tacticalExpireGameSec) return true;
  if (Math.floor(Number(body.lastBiteSeq || 0)) > Math.floor(Number(reqMeta.biteSeqAtSend || 0))) return true;
  if (THREAT_ONLY_TRIGGERS.has(String(reqMeta.triggerKind || '')) && world && !collectNearbyZombies(body, world, nowSec, liveZombies, config).length) return true;
  return false;
}

export function applyAiCommitment(state, body, decision, nowSec, config = null, world = null) {
  if (!state || !body || !decision?.action) return false;
  const aiCfg = resolveAiDecisionConfig(config);
  const indoorsRec = world ? findIndoorsBuilding(body, world, body.getTile(world)) : null;
  const t = world?.getTime?.();
  const stamp = t ? `D${t.day} ${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}` : '';
  if (decision.action === 'switch_project') {
    const curDay = Math.max(1, Math.floor(Number(t?.day ?? 2)));
    const canonTarget = validateSwitchProjectTarget(decision.target, curDay);
    if (!canonTarget) {
      recordAiFailure(state, stamp, `switch_project(${decision.target || 'empty'}) invalid`);
      recordAiDecision(state, stamp, `switch_project(${decision.target || 'empty'}) -> invalid`);
      state.aiCommitment = null; state.aiPendingTactical = null; state.rethinkTimer = 0;
      return false;
    }
    state.projects ||= { dailyPlan: [], planSource: 'ai', planVersion: 0, stepCursor: 0, skippedToday: {} };
    const rest = (Array.isArray(state.projects.dailyPlan) ? state.projects.dailyPlan : []).filter((p) => p !== canonTarget);
    state.projects.dailyPlan = [canonTarget, ...rest].slice(0, 4);
    state.projects.planSource = 'ai'; state.projects.everAiPlan = true;
    if (Number.isFinite(t?.day)) state.projects.aiSetDay = Math.floor(t.day);
    state.projects.stepCursor = 0; state.projects.planVersion = (Number(state.projects.planVersion) || 0) + 1;
    state.resumableStep = null; state.aiCommitment = null; state.aiPendingTactical = null; state.rethinkTimer = 0;
    if (state.needCommit) state.needCommit.active = null;
    releaseNeedSpot(state);
    if (state.sweep) state.sweep = null;
    if (state.goal && state.step !== 'chat_hold') {
      state.goal = null; state.step = 'idle'; state.nextVerb = null;
      if (body) { body.running = false; body.clearPath?.(); body.currentAction = null; }
    }
    recordAiDecision(state, stamp, `switch_project(${canonTarget}) -> applied`);
    return true;
  }
  state.aiCommitment = {
    kind: 'tactical', action: decision.action, targetId: decision.target || null, originBldgId: indoorsRec?.obj?.id || null,
    plan: decision.action, startedAtSec: nowSec, expiresAtSec: nowSec + aiCfg.tacticalExpireGameSec,
    triggerKind: decision.triggerKind || 'tactical', biteSeqAtStart: Math.max(0, Math.floor(Number(body.lastBiteSeq || 0))),
    grenadesAtStart: body.countItem ? body.countItem('grenade') : 0, note: decision.note || '',
  };
  state.aiPendingTactical = null; state.rethinkTimer = 0;
  recordAiDecision(state, stamp, `${decision.action}${decision.target ? `(${decision.target})` : ''} -> active`);
  return true;
}

export function checkAiCommitmentExit(state, body, world, curTile, danger, nowSec, config = null, liveZombies = null) {
  const c = state?.aiCommitment;
  if (!c || !body || !world) return null;
  const finish = (reason) => {
    const t = world.getTime?.();
    const stamp = t ? `D${t.day} ${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}` : '';
    recordAiDecision(state, stamp, `${c.action}${c.targetId ? `(${c.targetId})` : ''} -> ${reason}`);
    if (reason === 'impossible') recordAiFailure(state, stamp, `${c.action} impossible`);
    state.aiCommitment = null; state.rethinkTimer = 0; return reason;
  };
  if (nowSec >= Number(c.expiresAtSec || 0)) return finish('expired');
  if (Math.floor(Number(body.lastBiteSeq || 0)) > Math.floor(Number(c.biteSeqAtStart || 0))) return finish('real_bite');
  const indoorsRec = findIndoorsBuilding(body, world, curTile);
  const indoorsBldgId = indoorsRec?.obj?.id || null;
  const zombies = collectNearbyZombies(body, world, nowSec, liveZombies, config);
  const critAt = Number(config?.needs?.criticalAt ?? 10), dCfg = resolveDangerConfig(config);
  const quietSec = Number.isFinite(state.lastDangerSeenSec) ? Math.max(0, nowSec - state.lastDangerSeenSec) : Math.max(0, nowSec - Number(c.startedAtSec ?? nowSec));
  if (indoorsRec && (c.action === 'stay_hidden' || c.action === 'indoor_consume' || c.action === 'rest_indoors') && zombies.some((z) => isZombieInsideBuilding(world, z, indoorsRec))) return finish('big_event');
  if (c.action === 'sprint_building') {
    if (c.targetId && indoorsBldgId === c.targetId) return finish('done');
    if (!c.targetId && indoorsBldgId && indoorsBldgId !== c.originBldgId) return finish('done');
    if (c.targetId) { const bObj = world.getObject(c.targetId); if (!bObj || bObj.props?.locked === true) return finish('impossible'); if (isAvoided(state, c.targetId, nowSec)) c.targetId = null; }
  } else if (c.action === 'escape_exit') { if (!indoorsBldgId || (c.originBldgId && indoorsBldgId !== c.originBldgId)) return finish('done'); }
  else if (c.action === 'flee_away') { if (!zombies.length || danger?.ended || quietSec >= dCfg.staleT1Sec) return finish('done'); }
  else if (c.action === 'stand_fight') { if (!zombies.length) return finish('done'); }
  else if (c.action === 'stay_hidden') { if (!indoorsBldgId) return finish('impossible'); if (danger?.ended || quietSec >= dCfg.staleT1Sec || (!zombies.length && !danger?.inDanger)) return finish('done'); }
  else if (c.action === 'kite_shoot') { if (!zombies.length) return finish('done'); if (!hasGunWithAmmo(body, config)) return finish('impossible'); }
  else if (c.action === 'throw_grenade') { const nowG = body.countItem ? body.countItem('grenade') : 0; if (nowG < c.grenadesAtStart) return finish('done'); if (nowG <= 0 || !zombies.length) return finish('impossible'); }
  else if (c.action === 'indoor_consume' || c.action === 'go_outside_need') { if (!(body.hunger <= critAt || body.thirst <= critAt || body.infected || body.hp <= Number(config?.brain?.ladder?.hpCriticalAt ?? 25))) return finish('done'); }
  else if (c.action === 'rest_indoors') { if (!indoorsBldgId) return finish('impossible'); if (body.energy >= Number(config?.brain?.restUntil ?? 90) && body.hp >= 45) return finish('done'); }
  return null;
}

export function failAiCommitment(state, world, reason = 'impossible') {
  const c = state?.aiCommitment; if (!c) return;
  const t = world?.getTime?.(); const stamp = t ? `D${t.day} ${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}` : '';
  recordAiDecision(state, stamp, `${c.action}${c.targetId ? `(${c.targetId})` : ''} -> ${reason}`);
  recordAiFailure(state, stamp, `${c.action} ${reason}`);
  state.aiCommitment = null; state.rethinkTimer = 0;
}
export function shouldRethinkAiCommitment(state, body, world, nowSec, liveZombies = null, config = null) {
  const c = state?.aiCommitment; if (!c) return false;
  if (state.goal?.aiAction !== c.action) return true;
  if (c.action === 'kite_shoot') {
    const z0 = collectNearbyZombies(body, world, nowSec, liveZombies, config)[0];
    if (!z0) return false;
    if (state.goal?.plan === 'fight' && z0.dist <= 5.5) return true;
    if (state.goal?.plan === 'flee_away' && z0.dist >= 7.5 && (!world?.hasLineOfSight || world.hasLineOfSight({ x: body.x, z: body.z }, { x: z0.x, z: z0.z }))) return true;
  }
  return false;
}
function findBuildingEntry(world, curTile, bldgObj, state = null, isBlk = null) {
  if (!world || !bldgObj || bldgObj.props?.locked === true) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0); let best = null;
  for (const d of getBuildingDoors(world, bldgObj)) {
    if (d.props?.locked || d.props?.state === 'barricaded' || d.props?.boarded || isAvoided(state, d.id, nowSec) || isBlk?.(d.id)) continue;
    const ip = getTargetIp(world, d.id, ['exit']) || d.props?.insideTile || null;
    if (!ip || !isReachable(world, curTile, ip)) continue;
    const dist = Math.hypot(ip.tx - curTile.tx, ip.tz - curTile.tz);
    if (!best || dist < best.dist) best = { doorId: d.id, ip, dist };
  }
  return best;
}

// === L3.20.18 / L3.20.46: AI-NAMED NEED BUILDING OR OUTDOOR WATER SOURCE ===
// go_outside_need with a named building or outdoor water source (well, pond, grocery_water_filter, or map place):
// handles outdoor TAGS.WATER_SOURCE directly without buildingId, and falls back to an unsearched building's door/entry.
export function findAiNamedNeedSource(body, world, curTile, targetId, state = null, isBlacklisted = null, config = null) {
  if (!body?.memory || !world || !targetId) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const vc = resolveValuesConfig(config);
  const blocked = (id) => Boolean(isAvoided(state, id, nowSec) || isBlacklisted?.(id));
  const rawId = String(targetId).trim();
  let tObj = world.getObject(rawId);
  if (!tObj && typeof world.resolvePlace === 'function') {
    const pl = world.resolvePlace(rawId);
    if (pl?.bounds) {
      const b = pl.bounds;
      tObj = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) =>
        o && !blocked(o.id) && o.tx >= b.tx && o.tx < b.tx + b.w && o.tz >= b.tz && o.tz < b.tz + b.d
      ) || null;
    }
  }
  if (!tObj) return null;

  // L3.20.46: Outdoor TAGS.WATER_SOURCE (well, pond, grocery_water_filter) works without buildingId
  if (tObj.tags?.includes(TAGS.WATER_SOURCE) && !tObj.props?.buildingId) {
    if (blocked(tObj.id) || tObj.props?.locked === true || tObj.props?.state === 'broken') return null;
    if (body.hasItem('water_bottle', 1)) return null;
    const hasBottle = body.hasItem('empty_bottle', 1);
    if (!hasBottle && !vc.drinkDirectFromSource) return null;
    const ip = getTargetIp(world, tObj.id, ['use', 'access']);
    if (!ip || !isReachable(world, curTile, ip)) return null;
    if (!body.memory.knows(tObj.id)) {
      body.memory.seed({ id: tObj.id, kind: 'water_source', x: Number(tObj.pose?.x ?? 0), z: Number(tObj.pose?.z ?? 0), state: 'intact', seenAt: nowSec, localKnowledge: true });
    }
    return {
      tier: 2, name: 'drinkWater', score: 96, need: 'thirst', needVal: Math.round(body.thirst),
      targetId: tObj.id, buildingId: null, ip, plan: hasBottle ? 'fill_drink' : 'drink_source',
      aiNamedBuilding: tObj.id,
    };
  }

  const bldgId = tObj.kind === 'building' ? tObj.id : (tObj.props?.buildingId || null);
  if (!bldgId) return null;
  const isMedPlace = /(?:pharmacy|hospital|clinic)/i.test(bldgId);
  const wantAbx = Boolean(body.infected && !body.hasItem('antibiotics', 1));
  const wantHeal = Boolean(Number(body.hp ?? 100) < Number(body.maxHp ?? 100) && !body.hasItem('medkit', 1) && !body.hasItem('bandage', 1));
  const wantMed = wantAbx || (wantHeal && (isMedPlace || Number(body.hp ?? 100) <= 45));
  const order = [];
  if (wantMed && (isMedPlace || (body.thirst > 10 && body.hunger > 10))) order.push('medicine');
  if (body.thirst <= body.hunger) {
    order.push('water');
    if (body.hunger <= 30) order.push('food');
  } else {
    order.push('food');
    if (body.thirst <= 30) order.push('water');
  }
  if (wantMed && !order.includes('medicine')) order.push('medicine');
  const indoorsBldgId = findIndoorsBuilding(body, world, curTile)?.obj?.id || null;
  const memById = new Map(body.memory.recall(null, body).map((e) => [e.id, e]));
  const inBldgObjs = (world.objectsWith?.(TAGS.LOOTABLE) || []).concat(world.objectsWith?.(TAGS.WATER_SOURCE) || []).filter((o) => o && (o.props?.buildingId === bldgId || o.id === rawId));
  const mem = [...new Map(inBldgObjs.map((o) => [o.id, { id: o.id, ...(memById.get(o.id) || {}) }])).values()];
  for (const kind of order) {
    if (kind === 'food' && body.hasItem('food', 1)) continue;
    if (kind === 'water' && body.hasItem('water_bottle', 1)) continue;
    if (kind === 'medicine' && !wantAbx && !wantHeal) continue;
    let best = null;
    for (const e of mem) {
      const o = world.getObject(e.id);
      if (!o || blocked(o.id)) continue;
      if (!memById.has(o.id) && o.id !== rawId && indoorsBldgId !== bldgId) continue;
      const inBldg = o.props?.buildingId === bldgId || o.id === rawId;
      if (!inBldg) continue;
      if (e.state === 'empty' || e.state === 'broken' || e.state === 'locked' || o.props?.locked === true || o.props?.state === 'broken') continue;
      let plan = null;
      let medKind = null;
      if (kind === 'medicine') {
        if (!o.tags?.includes(TAGS.LOOTABLE)) continue;
        const hasAbxMem = !e.searched || (Array.isArray(e.contents) && e.contents.some((x) => x.item === 'antibiotics' && x.qty > 0));
        const hasHealMem = !e.searched || (Array.isArray(e.contents) && e.contents.some((x) => (x.item === 'medkit' || x.item === 'bandage') && x.qty > 0));
        if (wantAbx && hasAbxMem) { plan = 'search_antibiotics'; medKind = 'abx'; }
        else if (wantHeal && hasHealMem) { plan = 'search_heal'; medKind = 'heal'; }
        else continue;
      } else if (kind === 'food') {
        if (!o.tags?.includes(TAGS.LOOTABLE) || e.state === 'nofood') continue;
        if (e.searched && Array.isArray(e.contents) && !e.contents.some((x) => x.item === 'food' && x.qty > 0)) continue;
        plan = 'search_eat';
      } else if (o.tags?.includes(TAGS.WATER_SOURCE)) {
        const hasBottle = body.hasItem('empty_bottle', 1);
        if (!hasBottle && !vc.drinkDirectFromSource) continue;
        plan = hasBottle ? 'fill_drink' : 'drink_source';
      } else {
        if (!o.tags?.includes(TAGS.LOOTABLE)) continue;
        if (e.searched && Array.isArray(e.contents) && !e.contents.some((x) => (x.item === 'water_bottle' || x.item === 'empty_bottle') && x.qty > 0)) continue;
        plan = 'search_drink';
      }
      const ip = plan === 'fill_drink' || plan === 'drink_source' ? getTargetIp(world, o.id, ['use', 'access']) : getTargetIp(world, o.id, ['search']);
      if (!ip || !isReachable(world, curTile, ip)) continue;
      const dist = Math.hypot((Number(o.pose?.x) || 0) - body.x, (Number(o.pose?.z) || 0) - body.z);
      if (!best || dist < best.dist) best = { id: o.id, ip, dist, plan, obj: o, medKind };
    }
    if (best) {
      if (!body.memory.knows(best.id)) {
        body.memory.seed({ id: best.id, kind: best.obj.kind || 'container', x: Number(best.obj.pose?.x ?? 0), z: Number(best.obj.pose?.z ?? 0), buildingId: bldgId, state: 'intact', seenAt: nowSec });
      }
      if (kind === 'medicine') {
        const isAbx = best.medKind === 'abx';
        return { tier: 2, name: isAbx ? 'cureInfection' : 'heal', score: isAbx ? 98 : 96, need: isAbx ? 'infection' : 'hp', needVal: Math.round(isAbx ? (body.infectionProgress || 0) : body.hp), targetId: best.id, buildingId: bldgId, ip: best.ip, plan: best.plan, aiNamedBuilding: bldgId };
      }
      const water = kind === 'water';
      return { tier: 2, name: water ? 'drinkWater' : 'eatFood', score: water ? 96 : 95, need: water ? 'thirst' : 'hunger', needVal: Math.round(water ? body.thirst : body.hunger), targetId: best.id, buildingId: bldgId, ip: best.ip, plan: best.plan, aiNamedBuilding: bldgId };
    }
  }
  // L3.20.46 / L3.20.47: Unsearched building whose containers aren't remembered/reachable from outside yet -> go to its door/entry
  const bldgObj = world.getObject(bldgId);
  const bMem = memById.get(bldgId);
  const swept = Boolean(bMem?.swept || bMem?.state === 'swept' || state?.sweptBuildings?.[bldgId]);
  const hasCandidate = mem.some((e) => e.state !== 'empty' && e.state !== 'broken' && e.state !== 'locked');
  if (bldgObj && bldgObj.kind === 'building' && bldgObj.props?.locked !== true && indoorsBldgId !== bldgId && !blocked(bldgId) && !swept && hasCandidate) {
    const ent = findBuildingEntry(world, curTile, bldgObj, state, isBlacklisted);
    if (ent) {
      if (!body.memory.knows(bldgId)) {
        body.memory.seed({ id: bldgId, kind: 'building', x: Number(bldgObj.pose?.x ?? 0), z: Number(bldgObj.pose?.z ?? 0), state: 'unvisited', seenAt: 0, swept: false, localKnowledge: true });
      }
      if (order[0] === 'medicine') {
        return {
          tier: 2, name: wantAbx ? 'cureInfection' : 'heal', score: wantAbx ? 98 : 96,
          need: wantAbx ? 'infection' : 'hp', needVal: Math.round(wantAbx ? (body.infectionProgress || 0) : body.hp),
          targetId: bldgId, buildingId: bldgId, doorId: ent.doorId, ip: ent.ip,
          plan: 'antibiotics_enter', aiNamedBuilding: bldgId,
        };
      }
      const water = order[0] === 'water';
      return {
        tier: 2, name: water ? 'drinkWater' : 'eatFood', score: water ? 96 : 95,
        need: water ? 'thirst' : 'hunger', needVal: Math.round(water ? body.thirst : body.hunger),
        targetId: bldgId, buildingId: bldgId, doorId: ent.doorId, ip: ent.ip,
        plan: 'food_enter', aiNamedBuilding: bldgId,
      };
    }
  }
  return null;
}

export function buildGoalFromAiCommitment(ctx, callbacks = {}) {
  const { body, world, curTile, state, config, indoors, indoorsBldgId, isBlacklisted } = ctx;
  const c = state?.aiCommitment;
  if (!c) return null;
  const zombies = collectNearbyZombies(body, world, Number(state.gameTimeSec ?? 0), ctx.liveZombies || ctx.danger?.nearbyZombies, config);
  const threat = zombies[0] || ctx.danger?.threat || null;
  const base = { fromAiCommitment: true, aiAction: c.action };
  if (c.action === 'sprint_building') {
    const nowS = Number(state.gameTimeSec ?? 0);
    if (c.targetId && c.targetId !== indoorsBldgId && body.memory?.knows(c.targetId) && !isAvoided(state, c.targetId, nowS) && !isBlacklisted?.(c.targetId)) {
      const bObj = world.getObject(c.targetId); const ent = findBuildingEntry(world, curTile, bObj, state, isBlacklisted);
      if (ent) return { ...base, tier: 1, name: 'flee', score: 95, need: 'ai_sprint', needVal: 0, targetId: bObj.id, doorId: ent.doorId, ip: ent.ip, plan: 'flee_shelter' };
    }
    for (const o of listOtherKnownBuildings(body, world, indoorsBldgId, state, isBlacklisted)) {
      const bObj = world.getObject(o.id); const ent = findBuildingEntry(world, curTile, bObj, state, isBlacklisted);
      if (ent) return { ...base, tier: 1, name: 'flee', score: 95, need: 'ai_sprint', needVal: 0, targetId: bObj.id, doorId: ent.doorId, ip: ent.ip, plan: 'flee_shelter' };
    }
    const away = pickFleeAwayTile(body, world, threat) || pickFarthestTile(body, world, threat);
    return away ? { ...base, tier: 1, name: 'flee', score: 90, need: 'ai_sprint', needVal: 0, targetId: null, ip: away, plan: 'flee_away' } : null;
  }
  if (c.action === 'escape_exit' && indoors) {
    const esc = findEscapeOtherExit(body, world, curTile, indoors, threat || { x: body.x + 1, z: body.z }, { ...ctx.cfg, escapeDoorThreatM: 30 }, isBlacklisted, { getBuildingDoors, isReachable });
    if (esc && isReachable(world, curTile, esc.ip)) return { ...base, ...esc, tier: 1, name: 'flee', score: 95, need: 'ai_escape', needVal: 0 };
    const away = pickFleeAwayTile(body, world, threat);
    return away ? { ...base, tier: 1, name: 'flee', score: 90, need: 'ai_escape', needVal: 0, targetId: null, ip: away, plan: 'flee_away' } : null;
  }
  if (c.action === 'flee_away') {
    const away = pickFleeAwayTile(body, world, threat) || pickFarthestTile(body, world, threat);
    if (away) return { ...base, tier: 1, name: 'flee', score: 95, need: 'ai_flee', needVal: 0, targetId: null, ip: away, plan: 'flee_away' };
    const sh = findFleeShelterTarget(body, world, curTile, threat, isBlacklisted, state, config);
    return sh ? { ...base, tier: 1, name: 'flee', score: 90, need: 'ai_flee', needVal: 0, targetId: sh.id, doorId: sh.doorId, ip: sh.ip, plan: 'flee_shelter' } : null;
  }
  if (c.action === 'stay_hidden' && indoors) {
    const openDoor = getBuildingDoors(world, indoors.obj).find((d) => !isClosedDoor(d) && d.props?.state === 'intact' && !d.props?.locked && !d.props?.boarded);
    const dip = openDoor ? getTargetIp(world, openDoor.id, ['exit']) : null;
    if (openDoor && dip && isReachable(world, curTile, dip)) return { ...base, tier: 1, name: 'hide', score: 95, need: 'ai_hide', needVal: 0, targetId: indoors.id, doorId: openDoor.id, ip: dip, plan: 'hide_close' };
    return { ...base, tier: 1, name: 'hide', score: 95, need: 'ai_hide', needVal: 0, targetId: indoors.id, doorId: null, ip: null, plan: 'hide_here' };
  }
  if (c.action === 'stand_fight' && threat) return { ...base, tier: 1, name: 'fight', score: 100, need: 'ai_fight', needVal: Math.round(threat.dist), targetId: threat.id, ip: null, plan: 'fight' };
  if (c.action === 'kite_shoot' && threat) {
    if (threat.dist <= 5.5) {
      const away = pickFleeAwayTile(body, world, threat, 14) || pickFarthestTile(body, world, threat);
      if (away) return { ...base, tier: 1, name: 'flee', score: 96, need: 'ai_kite', needVal: Math.round(threat.dist), targetId: null, ip: away, plan: 'flee_away' };
    }
    return { ...base, tier: 1, name: 'fight', score: 100, need: 'ai_kite', needVal: Math.round(threat.dist), targetId: threat.id, ip: null, plan: 'fight' };
  }
  if (c.action === 'throw_grenade' && threat) {
    const farZ = zombies.find((z) => z.dist >= 3.0 && z.dist <= 14.0) || threat;
    return { ...base, tier: 1, name: 'fight', score: 100, need: 'ai_grenade', needVal: Math.round(farZ.dist), targetId: farZ.id, ip: null, plan: 'fight', forceGrenade: true };
  }
  if (c.action === 'indoor_consume') {
    if (body.infected && body.hasItem('antibiotics', 1)) return { ...base, tier: 2, name: 'cureInfection', score: 105, need: 'infection', needVal: Math.round(body.infectionProgress || 0), targetId: null, ip: null, plan: 'use_antibiotics' };
    if (body.hp <= 45 && body.hasItem('medkit', 1)) return { ...base, tier: 2, name: 'heal', score: 100, need: 'hp', needVal: Math.round(body.hp), targetId: null, ip: null, plan: 'use_medkit' };
    if (body.hp <= 45 && body.hasItem('bandage', 1)) return { ...base, tier: 2, name: 'heal', score: 98, need: 'hp', needVal: Math.round(body.hp), targetId: null, ip: null, plan: 'use_bandage' };
    if (body.thirst <= body.hunger && body.hasItem('water_bottle', 1)) return { ...base, tier: 2, name: 'drinkWater', score: 96, need: 'thirst', needVal: Math.round(body.thirst), targetId: null, ip: null, plan: 'drink' };
    if (body.hasItem('food', 1)) return { ...base, tier: 2, name: 'eatFood', score: 95, need: 'hunger', needVal: Math.round(body.hunger), targetId: null, ip: null, plan: 'eat' };
    if (body.hasItem('water_bottle', 1)) return { ...base, tier: 2, name: 'drinkWater', score: 94, need: 'thirst', needVal: Math.round(body.thirst), targetId: null, ip: null, plan: 'drink' };
    if (indoorsBldgId) {
      const checks = body.infected ? [['antibiotics', 'cureInfection', 'search_antibiotics']] : [];
      checks.push(...(body.thirst <= body.hunger ? [['water_bottle', 'drinkWater', 'search_drink'], ['food', 'eatFood', 'search_eat']] : [['food', 'eatFood', 'search_eat'], ['water_bottle', 'drinkWater', 'search_drink']]));
      for (const [itemId, name, plan] of checks) {
        const sup = findSameBuildingSupply(body, world, curTile, indoorsBldgId, itemId, isBlacklisted, state);
        if (sup) return { ...base, tier: 2, name, score: 95, need: itemId, needVal: 0, targetId: sup.id, buildingId: indoorsBldgId, ip: sup.ip, plan };
      }
    }
    return null;
  }
  if (c.action === 'go_outside_need' && typeof callbacks.pickTier2Critical === 'function') {
    const named = findAiNamedNeedSource(body, world, curTile, c.targetId, state, isBlacklisted, config); // L3.20.18: go to the building the AI named
    if (named) return { ...base, ...named };
    if (c.targetId) {
      const t = world?.getTime?.();
      const stamp = t ? `D${t.day} ${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}` : '';
      recordAiFailure(state, stamp, `go_outside_need(${c.targetId}) unavailable`);
      recordAiDecision(state, stamp, `go_outside_need(${c.targetId}) -> fallback`);
      state.aiCommitment = null;
      const g = callbacks.pickTier2Critical({ ...ctx, indoorsClosed: false });
      return g ? { ...g } : null;
    }
    const g = callbacks.pickTier2Critical({ ...ctx, indoorsClosed: false });
    return g ? { ...base, ...g } : null;
  }
  if (c.action === 'rest_indoors' && indoors) return { ...base, tier: 3, name: 'rest', score: 90, need: body.hp < 45 ? 'injury' : 'energy', needVal: Math.round(body.hp < 45 ? body.hp : body.energy), targetId: indoors.id, doorId: null, ip: null, plan: 'rest_here' };
  return null;
}
