// === AI_PROMPT_FACTS ===
// Pure compact live factual lines for dawn/rethink and tactical prompts (facts & numbers only).
// Omits zero/empty optional clauses so every plan prompt stays under 1900 chars.
// Zero hints, zero advice, zero banned/forbidden words. Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { resolveDangerConfig, getFreshZombies } from '../bots/dangerModel.js';
import { splitPlanPlace } from '../bots/weaponChoice.js';
import { isArmyPlaceName, resolveRiskStancesConfig, normalizeRiskStance } from '../bots/aiPlaceTarget.js';
import { getPlaceRep } from '../bots/placeRep.js';
import { getBuildingSearchStats } from '../bots/lookAround.js';

function formatAgeShort(ageSec) {
  const m = Math.max(0, Math.round(Number(ageSec || 0) / 60));
  return m < 120 ? `${m}m` : `${Math.round(m / 60)}h`;
}

function formatMedsCompact(body) {
  const b = body?.countItem?.('bandage') || 0;
  const m = body?.countItem?.('medkit') || 0;
  const a = body?.countItem?.('antibiotics') || 0;
  if (!b && !m && !a) return '0';
  const parts = [];
  if (b) parts.push(`b${b}`);
  if (m) parts.push(`m${m}`);
  if (a) parts.push(`abx${a}`);
  return parts.join(',');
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
  if (!body) return '';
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
  return entries.length ? entries.slice(0, 3).map((e) => `${e.nm}(${e.dist}m)`).join(',') : '';
}

// === BUILD_LIVE_PROMPT_FACTS (for buildProjectPlanPrompt; compact & omits empty/zero defaults) ===
export function buildLivePromptFacts({ body, world, clock, brainState, config, bots = [], squadFact = null } = {}) {
  if (!body || !world) return [];
  const nowSec = Math.max(Number(brainState?.gameTimeSec ?? 0), typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const t = clock?.getTime?.() || world.getTime?.() || { day: 1, hour: 8, minute: 0 };
  const day = Math.max(1, Math.floor(Number(t.day ?? 1)));

  const { task, targetPlace, targetPos, distM } = resolveCurrentTaskAndTarget(body, world, brainState);
  const hpLoss = computeRecentHpLoss(brainState, body, nowSec, 1800);
  const medsTxt = formatMedsCompact(body);
  const darkInfo = computeDarkAndWalkHome(body, world, clock, config);
  const darkTxt = darkInfo.isDark ? 'now' : `${darkInfo.minsToDark}m`;
  const taskTxt = targetPlace ? `${task}@${targetPlace}(${distM ?? '?'}m)` : task;

  const dCfg = resolveDangerConfig(config);
  const zHereNow = getFreshZombies(body, dCfg.exitM, nowSec, dCfg.clockSec).length;
  let zPart = `z:${zHereNow}`;
  if (targetPlace && targetPos) {
    const tz = countZombiesNearPoint(body, targetPos.x, targetPos.z, nowSec, 20);
    const ageStr = tz.newestAgeSec !== null ? `/${formatAgeShort(tz.newestAgeSec)}` : '';
    zPart += `,tgt_z:${tz.count}${ageStr}`;
  }

  const nearbyTxt = buildNearbyTeammatesList(body, bots, nowSec);
  const sqTxt = (squadFact && squadFact !== 'none') ? String(squadFact) : '';

  const nowParts = [
    `task=${taskTxt}`,
    ...(hpLoss > 0 ? [`hp-${hpLoss}/30m`] : []),
    `meds:${medsTxt}`,
    `dark:${darkTxt},home:~${darkInfo.walkHomeMin}m`,
    zPart,
    ...(nearbyTxt ? [`near:${nearbyTxt}`] : []),
    ...(sqTxt ? [`squad:${sqTxt}`] : []),
  ];
  const out = [`NOW: ${nowParts.join('; ')}`];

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
    otherPlaces.sort((a, b) => ((b.zc.count > 0 ? 1 : 0) - (a.zc.count > 0 ? 1 : 0)) || (a.d - b.d));
  }
  if (otherPlaces.length) {
    const pStr = otherPlaces.slice(0, 2).map((p) => `${p.id}(${p.d}m,z${p.zc.count}${p.zc.newestAgeSec !== null ? `/${formatAgeShort(p.zc.newestAgeSec)}` : ''})`).join(', ');
    out.push(`PLACES: ${pStr}`);
  }

  const stances = resolveRiskStancesConfig(config);
  const curStance = normalizeRiskStance(brainState?.projects?.riskStance) || 'normal';
  out.push(`STANCE(${curStance}): fleeHp cautious=${stances.cautious} normal=${stances.normal} bold=${stances.bold}`);

  return out;
}

// === BUILD_TACTICAL_LIVE_FACTS (compact 1-line addition for buildTacticalPrompt) ===
export function buildTacticalLiveFacts({ body, world, clock, brainState, config, bots = [], squadFact = null } = {}) {
  if (!body || !world) return [];
  const nowSec = Math.max(Number(brainState?.gameTimeSec ?? 0), typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const { task, targetPlace, distM } = resolveCurrentTaskAndTarget(body, world, brainState);
  const hpLoss = computeRecentHpLoss(brainState, body, nowSec, 1800);
  const medsTxt = formatMedsCompact(body);
  const darkInfo = computeDarkAndWalkHome(body, world, clock, config);
  const darkTxt = darkInfo.isDark ? 'now' : `${darkInfo.minsToDark}m`;
  const taskTxt = targetPlace ? `${task}@${targetPlace}(${distM ?? '?'}m)` : task;
  const nearbyTxt = buildNearbyTeammatesList(body, bots, nowSec);
  const sqTxt = (squadFact && squadFact !== 'none') ? String(squadFact) : '';
  const parts = [
    `task=${taskTxt}`,
    ...(hpLoss > 0 ? [`hp-${hpLoss}/30m`] : []),
    `meds:${medsTxt}`,
    `dark:${darkTxt},home:~${darkInfo.walkHomeMin}m`,
    ...(nearbyTxt ? [`near:${nearbyTxt}`] : []),
    ...(sqTxt ? [`squad:${sqTxt}`] : []),
  ];
  return [`LIVE: ${parts.join('; ')}.`];
}

// === BUILD_KNOWN_WATER_SUMMARY (L3.20.46: facts-only known water sources + unswept buildings + avoided/fled) ===
export function buildKnownWaterSummary(body, world, config = null, brainState = null) {
  if (!body?.memory) return '';
  const nowSec = Math.max(Number(brainState?.gameTimeSec ?? 0), typeof world?.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const day = Math.max(1, Math.floor(Number(world?.getTime?.()?.day ?? 1)));
  const avoidEntries = brainState?.avoidList?.entries || null;
  const avoidTag = (id, bldgId = null) => {
    if (!avoidEntries) return '';
    const rec = (id && avoidEntries[String(id)] && nowSec < Number(avoidEntries[String(id)].until || 0))
      ? avoidEntries[String(id)]
      : (bldgId && avoidEntries[String(bldgId)] && nowSec < Number(avoidEntries[String(bldgId)].until || 0) ? avoidEntries[String(bldgId)] : null);
    if (!rec) return '';
    const r = String(rec.reason || 'avoided');
    return r === 'fled' ? ',fled' : `,avoided:${r}`;
  };

  const sources = [];
  for (const e of body.memory.recall('water_source', body)) {
    if (!e?.id || e.state === 'broken' || e.state === 'locked') continue;
    const obj = world?.getObject?.(e.id);
    if (obj && (obj.props?.locked === true || obj.props?.state === 'broken')) continue;
    const dist = Math.round(Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z));
    const bldg = obj?.props?.buildingId || e.buildingId || null;
    sources.push({ id: e.id, bldg, dist, tag: avoidTag(e.id, bldg) });
  }
  sources.sort((a, b) => a.dist - b.dist);

  const places = [];
  for (const b of body.memory.recall('building', body)) {
    if (!b?.id) continue;
    if (day === 1 && isArmyPlaceName(b.id)) continue;
    const obj = world?.getObject?.(b.id);
    if (obj && obj.props?.locked === true) continue;
    const rep = b.rep || getPlaceRep(b.id, config, obj);
    if (Number(rep?.water ?? 0) < 0.3 && Number(rep?.food ?? 0) < 0.4) continue;
    const st = world ? getBuildingSearchStats(body, world, b.id, brainState) : null;
    const unswept = st ? (st.unsearched > 0 || !b.swept) : (!b.swept && b.state !== 'swept');
    if (!unswept) continue;
    const dist = Math.round(Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z));
    places.push({ id: b.id, dist, st, tag: avoidTag(b.id) });
  }
  places.sort((a, b) => a.dist - b.dist);

  const out = [];
  if (sources.length) {
    out.push(`sources: ${sources.slice(0, 3).map((s) => (s.bldg ? `${s.id}(${s.bldg},${s.dist}m${s.tag})` : `${s.id}(${s.dist}m${s.tag})`)).join(', ')}`);
  }
  if (places.length) {
    out.push(`places: ${places.slice(0, 2).map((p) => `${p.id} ${p.dist}m${p.st?.total ? `(${p.st.searched}/${p.st.total}${p.tag})` : (p.tag ? `(${p.tag.slice(1)})` : '')}`).join(', ')}`);
  }
  return out.join('; ');
}
