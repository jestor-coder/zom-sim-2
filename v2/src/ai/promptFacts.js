// === AI_PROMPT_FACTS ===
// Pure live factual lines for dawn/rethink and tactical prompts (facts & numbers only).
// Compact wording keeps D22 plan prompt under 1900 chars and tactical prompt under 320 words.
// Zero hints, zero advice, zero banned/forbidden words. Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { resolveDangerConfig, getFreshZombies } from '../bots/dangerModel.js';
import { splitPlanPlace } from '../bots/weaponChoice.js';
import { isArmyPlaceName, resolveRiskStancesConfig, normalizeRiskStance } from '../bots/aiPlaceTarget.js';

function formatAgeShort(ageSec) {
  const m = Math.max(0, Math.round(Number(ageSec || 0) / 60));
  if (m < 120) return `${m}m`;
  return `${Math.round(m / 60)}h`;
}

export function computeRecentHpLoss(brainState, body, nowSec, windowSec = 1800) {
  const curHp = Number(body?.hp ?? 100);
  const hist = Array.isArray(brainState?.hpHistory) ? brainState.hpHistory : [];
  let maxHp = curHp;
  for (const s of hist) {
    if (!s || !Number.isFinite(s.hp)) continue;
    if (Number.isFinite(nowSec) && Number.isFinite(s.sec) && (nowSec - s.sec) > windowSec) continue;
    if (s.hp > maxHp) maxHp = s.hp;
  }
  return Math.max(0, Math.round(maxHp - curHp));
}

export function countZombiesNearPoint(body, px, pz, nowSec, radiusM = 20) {
  if (!body?.memory || !Number.isFinite(px) || !Number.isFinite(pz)) return { count: 0, newestAgeSec: null };
  let count = 0;
  let newestAge = Infinity;
  for (const z of body.memory.recall('zombie', body)) {
    if (!z || z.state === 'DEAD') continue;
    if (Math.hypot((Number(z.x) || 0) - px, (Number(z.z) || 0) - pz) > radiusM) continue;
    count += 1;
    if (Number.isFinite(nowSec) && Number.isFinite(z.seenAt)) {
      const age = Math.max(0, nowSec - z.seenAt);
      if (age < newestAge) newestAge = age;
    }
  }
  return { count, newestAgeSec: Number.isFinite(newestAge) ? newestAge : null };
}

export function computeDarkAndWalkHome(body, world, clock, config = null) {
  const t = clock?.getTime?.() || world?.getTime?.() || { hour: 8, minute: 0, isNight: false };
  const hr = Number.isFinite(t.hourFloat) ? t.hourFloat : (Number(t.hour ?? 8) + Number(t.minute ?? 0) / 60);
  const nightStart = Number(config?.time?.nightStart ?? 20);
  const dawn = Number(config?.time?.dawn ?? 6);
  const isDark = Boolean(t.isNight || hr >= nightStart || hr < dawn);
  const minsToDark = isDark ? 0 : Math.max(0, Math.round((nightStart - hr) * 60));

  let homeDistM = 0;
  const home = world?.objectsWith?.(TAGS.HOME_BASE)?.[0] || null;
  if (body && home?.pose) {
    homeDistM = Math.round(Math.hypot(Number(home.pose.x) - Number(body.x), Number(home.pose.z) - Number(body.z)));
  }
  const walkSpeedMps = Math.max(0.5, Number(config?.bots?.walkSpeedMps ?? 2.4));
  const dayReal = Math.max(30, Number(config?.time?.dayRealSeconds ?? 240));
  const gameMinPerRealSec = (86400 / dayReal) / 60;
  const walkHomeMin = homeDistM <= 4 ? 0 : Math.max(1, Math.round((homeDistM / walkSpeedMps) * gameMinPerRealSec));
  return { isDark, minsToDark, walkHomeMin, homeDistM };
}

function resolveCurrentTaskAndTarget(body, world, brainState) {
  const g = brainState?.goal || null;
  const ps = brainState?.projects || null;
  const task = g?.name || ps?.activeId || 'idle';
  let targetPlace = g?.aiPickedPlace || g?.buildingId || null;
  if (!targetPlace && g?.targetId) {
    const obj = world?.getObject?.(g.targetId);
    if (obj?.kind === 'building' || obj?.kind === 'water_source' || obj?.kind === 'vehicle') targetPlace = obj.id;
    else if (obj?.props?.buildingId) targetPlace = obj.props.buildingId;
  }
  if (!targetPlace && Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length) {
    const [, pl] = splitPlanPlace(ps.dailyPlan[0]);
    if (pl) targetPlace = pl;
  }
  let targetPos = null;
  let distM = null;
  if (targetPlace && world) {
    const obj = world.getObject?.(targetPlace);
    if (obj?.pose) targetPos = { x: Number(obj.pose.x), z: Number(obj.pose.z) };
    else {
      const m = body?.memory?.get?.(targetPlace);
      if (m && Number.isFinite(m.x)) targetPos = { x: Number(m.x), z: Number(m.z) };
    }
    if (targetPos && body) distM = Math.round(Math.hypot(targetPos.x - body.x, targetPos.z - body.z));
  }
  return { task, targetPlace, targetPos, distM };
}

function buildNearbyTeammatesList(body, bots, nowSec) {
  if (!body) return 'none';
  const list = Array.isArray(bots) ? bots.filter((b) => b && b.id !== body.id) : [];
  const entries = [];
  for (const o of list) {
    const mem = body.memory?.getTeammate?.(o.id) || null;
    if (!mem || mem.dead || mem.escaped) continue;
    if (!Number.isFinite(mem.x) || !Number.isFinite(mem.z)) continue;
    if (Number.isFinite(nowSec) && Number.isFinite(mem.seenAt) && (nowSec - mem.seenAt) > 1800) continue;
    const dist = Math.round(Math.hypot(mem.x - body.x, mem.z - body.z));
    if (dist > 25) continue;
    const nm = (o.name && !/^bot\s*\d+$/i.test(o.name)) ? o.name : o.id;
    entries.push({ nm, dist });
  }
  entries.sort((a, b) => a.dist - b.dist);
  return entries.length ? entries.slice(0, 3).map((e) => `${e.nm}(${e.dist}m)`).join(',') : 'none';
}

// === BUILD_LIVE_PROMPT_FACTS (for buildProjectPlanPrompt) ===
export function buildLivePromptFacts({ body, world, clock, brainState, config, bots = [], squadFact = null } = {}) {
  if (!body || !world) return [];
  const nowSec = Math.max(Number(brainState?.gameTimeSec ?? 0), typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const t = clock?.getTime?.() || world.getTime?.() || { day: 1, hour: 8, minute: 0 };
  const day = Math.max(1, Math.floor(Number(t.day ?? 1)));

  const { task, targetPlace, targetPos, distM } = resolveCurrentTaskAndTarget(body, world, brainState);
  const hpLoss = computeRecentHpLoss(brainState, body, nowSec, 1800);
  const bCnt = body.countItem?.('bandage') || 0;
  const mCnt = body.countItem?.('medkit') || 0;
  const aCnt = body.countItem?.('antibiotics') || 0;
  const darkInfo = computeDarkAndWalkHome(body, world, clock, config);
  const darkTxt = darkInfo.isDark ? '0m(dark)' : `${darkInfo.minsToDark}m`;
  const taskTxt = targetPlace ? `${task}@${targetPlace}(${distM ?? '?'}m)` : task;
  const nowLine = `NOW: task=${taskTxt}; hp_loss_30m=${hpLoss}; meds: b=${bCnt} m=${mCnt} abx=${aCnt}; dark_in=${darkTxt}, walk_home=~${darkInfo.walkHomeMin}m`;

  const dCfg = resolveDangerConfig(config);
  const zHereNow = getFreshZombies(body, dCfg.exitM, nowSec, dCfg.clockSec).length;
  const zParts = [`here_now=${zHereNow}`];
  if (targetPlace && targetPos) {
    const tz = countZombiesNearPoint(body, targetPos.x, targetPos.z, nowSec, 20);
    const ageStr = tz.newestAgeSec !== null ? `(${formatAgeShort(tz.newestAgeSec)})` : '';
    zParts.push(`target(${targetPlace}): z=${tz.count}${ageStr}`);
  }
  const otherPlaces = [];
  if (body.memory) {
    for (const b of body.memory.recall('building', body)) {
      if (!b?.id || b.id === targetPlace || b.swept || b.state === 'swept') continue;
      if (day === 1 && isArmyPlaceName(b.id)) continue;
      const obj = world.getObject?.(b.id);
      if (obj?.tags?.includes(TAGS.HOME_BASE) || obj?.props?.locked === true) continue;
      const d = Math.round(Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z));
      const zc = countZombiesNearPoint(body, Number(b.x), Number(b.z), nowSec, 20);
      otherPlaces.push({ id: b.id, d, zc });
    }
    otherPlaces.sort((a, b) => a.d - b.d);
  }
  if (otherPlaces.length) {
    const pStr = otherPlaces.slice(0, 3).map((p) => `${p.id}(${p.d}m,z${p.zc.count}${p.zc.newestAgeSec !== null ? `/${formatAgeShort(p.zc.newestAgeSec)}` : ''})`).join(', ');
    zParts.push(`places: ${pStr}`);
  }
  const zpLine = `ZOMBIES & PLACES: ${zParts.join('; ')}`;

  const nearbyTxt = buildNearbyTeammatesList(body, bots, nowSec);
  const sqTxt = squadFact ? String(squadFact) : 'none';
  const nsLine = `NEARBY & SQUAD: nearby=${nearbyTxt}; squad=${sqTxt}`;

  const stances = resolveRiskStancesConfig(config);
  const curStance = normalizeRiskStance(brainState?.projects?.riskStance) || 'normal';
  const stanceLine = `STANCE (now=${curStance}): cautious=fleeHp ${stances.cautious}, normal=${stances.normal}, bold=${stances.bold}.`;

  return [nowLine, zpLine, nsLine, stanceLine];
}

// === BUILD_TACTICAL_LIVE_FACTS (compact 1-line addition for buildTacticalPrompt) ===
export function buildTacticalLiveFacts({ body, world, clock, brainState, config, bots = [], squadFact = null } = {}) {
  if (!body || !world) return [];
  const nowSec = Math.max(Number(brainState?.gameTimeSec ?? 0), typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const { task, targetPlace, distM } = resolveCurrentTaskAndTarget(body, world, brainState);
  const hpLoss = computeRecentHpLoss(brainState, body, nowSec, 1800);
  const bCnt = body.countItem?.('bandage') || 0;
  const mCnt = body.countItem?.('medkit') || 0;
  const aCnt = body.countItem?.('antibiotics') || 0;
  const darkInfo = computeDarkAndWalkHome(body, world, clock, config);
  const darkTxt = darkInfo.isDark ? '0m(dark)' : `${darkInfo.minsToDark}m`;
  const taskTxt = targetPlace ? `${task}@${targetPlace}(${distM ?? '?'}m)` : task;
  const nearbyTxt = buildNearbyTeammatesList(body, bots, nowSec);
  const sqTxt = squadFact ? String(squadFact) : 'none';
  return [
    `LIVE: task=${taskTxt}; hp_loss_30m=${hpLoss}; meds: b=${bCnt} m=${mCnt} abx=${aCnt}; dark_in=${darkTxt}, walk_home=~${darkInfo.walkHomeMin}m; nearby=${nearbyTxt}; squad=${sqTxt}.`,
  ];
}
