// === WEAPON_CHOICE ===
// Pure AI weapon-choice tracker & fact builder (Fix 2):
// Tracks per-bot flee starts and flee/shelter time within brain.weaponChoice.windowGameSec (10 h).
// When unarmed, fled >= afterFlees (2) in window, and still chased, emits ONE replan trigger
// 'chased_unarmed' with a plain fact line (zero commands/urgency) and optional get_weapon pick.
// Backup (AI off) never calls or triggers this; army base is strictly excluded. Zero Three/DOM/window.

import { TAGS } from '../world/worldIndex.js';
import { hasUsableWeapon } from './equip.js';
import { getZombiesForWorld } from './combat.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { getTargetIp, isReachable } from './targetFinders.js';
import { findNextBuildingContainer, markBuildingSwept, getBuildingSearchStats, isBuildingSwept } from './lookAround.js';

const CHASE_STATES = new Set(['CHASE', 'ATTACK', 'BREAK_BARRICADE', 'ENTER_OPENING']);
const ARMY_RE = /(?:army|armoury|barracks|watchtower)/i;
const WEAPON_BLDG_RE = /(?:police|hardware|pharmacy|garage)/i;
const MELEE_ITEMS = new Set(['bat', 'fire_axe']);

export function resolveWeaponChoiceConfig(config = null) {
  const wc = config?.brain?.weaponChoice || {};
  return {
    enabled: wc.enabled !== undefined ? Boolean(wc.enabled) : true,
    afterFlees: Math.max(1, Math.floor(Number(wc.afterFlees ?? 2))),
    windowGameSec: Math.max(600, Number(wc.windowGameSec ?? 36000)),
    repeatAfterGameSec: Math.max(600, Number(wc.repeatAfterGameSec ?? 28800)),
    maxDistM: Math.max(20, Number(wc.maxDistM ?? 150)),
  };
}

export function createWeaponChoiceState() {
  return { fleeTimesSec: [], fleeShelterSpans: [], lastChoice: null, chosenPlaceId: null };
}

export function ensureWeaponChoiceState(state) {
  if (!state || typeof state !== 'object') return createWeaponChoiceState();
  if (!state.weaponChoice || typeof state.weaponChoice !== 'object') state.weaponChoice = createWeaponChoiceState();
  const wc = state.weaponChoice;
  if (!Array.isArray(wc.fleeTimesSec)) wc.fleeTimesSec = [];
  if (!Array.isArray(wc.fleeShelterSpans)) wc.fleeShelterSpans = [];
  return wc;
}

export function restoreWeaponChoiceState(data) {
  const out = createWeaponChoiceState();
  if (!data || typeof data !== 'object') return out;
  if (Array.isArray(data.fleeTimesSec)) out.fleeTimesSec = data.fleeTimesSec.filter(Number.isFinite).map(Number);
  if (Array.isArray(data.fleeShelterSpans)) {
    out.fleeShelterSpans = data.fleeShelterSpans
      .filter((s) => s && Number.isFinite(s.startSec) && Number.isFinite(s.endSec))
      .map((s) => ({ startSec: Number(s.startSec), endSec: Number(s.endSec) }));
  }
  if (data.lastChoice && typeof data.lastChoice === 'object' && data.lastChoice.choice) {
    out.lastChoice = {
      choice: data.lastChoice.choice === 'get_weapon' ? 'get_weapon' : 'flee',
      placeId: data.lastChoice.placeId ? String(data.lastChoice.placeId) : null,
      gameSec: Number(data.lastChoice.gameSec ?? 0),
    };
  }
  out.chosenPlaceId = data.chosenPlaceId ? String(data.chosenPlaceId) : null;
  return out;
}

export function resetWeaponChoiceCounters(state) {
  if (!state) return;
  state.weaponChoice = createWeaponChoiceState();
}

export function recordFleeStart(state, nowSec, config = null) {
  if (!state || !Number.isFinite(nowSec)) return;
  const wc = ensureWeaponChoiceState(state);
  const cfg = resolveWeaponChoiceConfig(config);
  const cutoff = nowSec - cfg.windowGameSec;
  wc.fleeTimesSec = wc.fleeTimesSec.filter((t) => t >= cutoff);
  wc.fleeTimesSec.push(Number(nowSec));
  if (wc.fleeTimesSec.length > 40) wc.fleeTimesSec.shift();
}

export function trackFleeShelterTime(state, nowSec, stepGameSec, isFleeOrShelter, config = null) {
  if (!state || !Number.isFinite(nowSec)) return;
  const wc = ensureWeaponChoiceState(state);
  const cfg = resolveWeaponChoiceConfig(config);
  const dt = Math.max(0, Number(stepGameSec) || 0);
  if (isFleeOrShelter && dt > 0) {
    const startSec = Math.max(0, nowSec - dt);
    const last = wc.fleeShelterSpans[wc.fleeShelterSpans.length - 1];
    if (last && startSec <= last.endSec + 120) last.endSec = Math.max(last.endSec, nowSec);
    else wc.fleeShelterSpans.push({ startSec, endSec: nowSec });
  }
  const cutoff = nowSec - cfg.windowGameSec;
  while (wc.fleeShelterSpans.length && wc.fleeShelterSpans[0].endSec <= cutoff) wc.fleeShelterSpans.shift();
  if (wc.fleeShelterSpans.length > 80) wc.fleeShelterSpans.shift();
}

export function countFleesInWindow(wcState, nowSec, windowGameSec = 36000) {
  if (!wcState || !Array.isArray(wcState.fleeTimesSec)) return 0;
  const cutoff = Number(nowSec) - Math.max(60, Number(windowGameSec) || 36000);
  let n = 0;
  for (const t of wcState.fleeTimesSec) if (Number.isFinite(t) && t >= cutoff) n += 1;
  return n;
}

export function getFleeShelterWindowSec(wcState, nowSec, windowGameSec = 36000) {
  if (!wcState || !Array.isArray(wcState.fleeShelterSpans)) return 0;
  const win = Math.max(60, Number(windowGameSec) || 36000);
  const lo = Number(nowSec) - win;
  const hi = Number(nowSec);
  let total = 0;
  for (const sp of wcState.fleeShelterSpans) {
    const a = Math.max(lo, Number(sp.startSec));
    const b = Math.min(hi, Number(sp.endSec));
    if (b > a) total += (b - a);
  }
  return Math.min(win, total);
}

export function recordWeaponChoiceDecision(state, choice, placeId, gameSec) {
  if (!state) return;
  const wc = ensureWeaponChoiceState(state);
  const cleanChoice = choice === 'get_weapon' ? 'get_weapon' : 'flee';
  const cleanPlace = cleanChoice === 'get_weapon' && placeId ? String(placeId) : null;
  wc.lastChoice = { choice: cleanChoice, placeId: cleanPlace, gameSec: Number(gameSec) || 0 };
  wc.chosenPlaceId = cleanPlace;
}

export function isArmyPlace(objOrId) {
  if (!objOrId) return false;
  if (typeof objOrId === 'string') return ARMY_RE.test(objOrId);
  const tags = Array.isArray(objOrId.tags) ? objOrId.tags.join(' ') : '';
  return ARMY_RE.test(`${objOrId.id || ''} ${objOrId.props?.category || ''} ${objOrId.sizeId || ''} ${tags}`);
}

function isLikelyWeaponBuilding(bObj) {
  if (!bObj || bObj.kind !== 'building' || bObj.props?.locked === true || isArmyPlace(bObj)) return false;
  const tags = Array.isArray(bObj.tags) ? bObj.tags.join(' ') : '';
  return WEAPON_BLDG_RE.test(`${bObj.id || ''} ${bObj.props?.category || ''} ${bObj.sizeId || ''} ${tags}`);
}

function isPlaceSweptEmpty(placeId, body, state, obj = null) {
  if (!placeId) return true;
  if (state?.sweptBuildings?.[placeId]) return true;
  const mem = body?.memory ? body.memory.get(placeId) : null;
  if (mem && (mem.swept === true || mem.state === 'swept' || mem.state === 'empty')) return true;
  if (obj?.kind === 'vehicle' && mem?.searched) {
    const hasMelee = Array.isArray(mem.contents) && mem.contents.some((c) => c && MELEE_ITEMS.has(c.item) && c.qty > 0);
    if (!hasMelee) return true;
  }
  return false;
}

export function findChasingZombie(body, world, zombies = null) {
  if (!body) return null;
  const list = Array.isArray(zombies) && zombies.length ? zombies : (world ? getZombiesForWorld(world) : []);
  let best = null;
  for (const z of list) {
    if (!z || z.dead || z.hp <= 0) continue;
    if (z.targetId !== body.id || !CHASE_STATES.has(String(z.state || ''))) continue;
    const dist = Math.hypot(z.x - body.x, z.z - body.z);
    if (!best || dist < best.dist) best = { id: z.id, dist, x: z.x, z: z.z, state: String(z.state) };
  }
  return best;
}

function findNearestShelterFact(body, world) {
  if (!body || !world) return null;
  let best = null;
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    if (!b || b.props?.locked === true || !b.pose) continue;
    const hasUsableDoor = (b.props?.doors || []).some((d) => !d.locked && d.insideTile);
    if (!hasUsableDoor) continue;
    const distM = Math.round(Math.hypot((Number(b.pose.x) || 0) - body.x, (Number(b.pose.z) || 0) - body.z));
    const cat = String(b.props?.category || b.sizeId || 'building');
    const label = cat.includes('house') ? 'house' : b.id;
    if (!best || distM < best.distM) best = { id: b.id, label, distM };
  }
  return best;
}

// === FIND_NEAREST_LIKELY_WEAPON_PLACE (police, hardware, pharmacy, garage, melee cars; never army) ===
export function findNearestLikelyWeaponPlace(body, world, state = null, config = null) {
  if (!body || !world) return null;
  const cfg = resolveWeaponChoiceConfig(config);
  const cands = [];
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    if (!isLikelyWeaponBuilding(b) || !b.pose) continue;
    if (isPlaceSweptEmpty(b.id, body, state, b)) continue;
    const hasDoor = (b.props?.doors || []).some((d) => !d.locked && d.insideTile);
    if (!hasDoor) continue;
    const distM = Math.round(Math.hypot((Number(b.pose.x) || 0) - body.x, (Number(b.pose.z) || 0) - body.z));
    if (distM > cfg.maxDistM) continue;
    const mem = body.memory ? body.memory.get(b.id) : null;
    const status = (!mem || mem.state === 'unvisited') ? 'unvisited' : 'known';
    cands.push({ id: b.id, kind: 'building', distM, status });
  }
  for (const o of world.objectsWith(TAGS.LOOTABLE)) {
    if (!o || o.kind !== 'vehicle' || o.props?.locked === true || !o.pose || isArmyPlace(o)) continue;
    const contents = Array.isArray(o.props?.contents) ? o.props.contents : [];
    if (!contents.some((c) => c && MELEE_ITEMS.has(c.item) && c.qty > 0)) continue;
    if (isPlaceSweptEmpty(o.id, body, state, o)) continue;
    const distM = Math.round(Math.hypot((Number(o.pose.x) || 0) - body.x, (Number(o.pose.z) || 0) - body.z));
    if (distM > cfg.maxDistM) continue;
    const mem = body.memory ? body.memory.get(o.id) : null;
    const status = mem ? 'known' : 'unvisited';
    cands.push({ id: o.id, kind: 'vehicle', distM, status });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.distM - b.distM);
  return cands[0];
}

// === EVALUATE_WEAPON_CHOICE_TRIGGER (fires chased_unarmed fact line for AI-on bots only) ===
export function evaluateWeaponChoiceTrigger(body, world, brainState, config = null, { zombies = null, nowSec = null } = {}) {
  const cfg = resolveWeaponChoiceConfig(config);
  if (!cfg.enabled || !body || body.dead || !world) return null;
  if (hasUsableWeapon(body, config)) return null;
  const now = Number.isFinite(nowSec) ? Number(nowSec) : Number(brainState?.gameTimeSec ?? 0);
  const wc = brainState?.weaponChoice || createWeaponChoiceState();
  if (countFleesInWindow(wc, now, cfg.windowGameSec) < cfg.afterFlees) return null;
  const chaser = findChasingZombie(body, world, zombies);
  if (!chaser) return null;
  if (wc.lastChoice) {
    if (wc.lastChoice.choice === 'get_weapon' && wc.chosenPlaceId && !isPlaceSweptEmpty(wc.chosenPlaceId, body, brainState)) return null;
    if ((now - Number(wc.lastChoice.gameSec || 0)) < cfg.repeatAfterGameSec) return null;
  }
  const wpnPlace = findNearestLikelyWeaponPlace(body, world, brainState, config);
  if (!wpnPlace) return null;
  const sh = findNearestShelterFact(body, world);
  const fleeH = (getFleeShelterWindowSec(wc, now, cfg.windowGameSec) / 3600).toFixed(1);
  const winH = Math.round(cfg.windowGameSec / 3600);
  const shText = sh ? `${sh.label} ${sh.distM} m` : 'none';
  const repeatSuffix = wc.lastChoice
    ? ` | last time (${Math.max(1, Math.round((now - Number(wc.lastChoice.gameSec || 0)) / 3600))} h ago) you chose: ${wc.lastChoice.choice}`
    : '';
  const fact = `chased now: zombie ${Math.round(chaser.dist)} m behind | fleeing/hiding in shelters: ${fleeH} h of the last ${winH} h | nearest shelter: ${shText} | nearest likely weapon place: ${wpnPlace.id} ${wpnPlace.distM} m (${wpnPlace.status})${repeatSuffix}`;
  return {
    id: 'chased_unarmed',
    reason: 'chased_unarmed',
    fact,
    placeId: wpnPlace.id,
    placeKind: wpnPlace.kind,
    distM: wpnPlace.distM,
    chaserDistM: Math.round(chaser.dist),
  };
}

// === BUILD_GET_WEAPON_STEP (AI-only step reusing gear_enter / gear_search / look_around) ===
// Returns true when nearby non-police/non-army houses have been swept with 0 weapons found.
export function isLocalWeaponExhausted(body, world, state = null, config = null) {
  if (!body?.memory || !world || hasUsableWeapon(body, config)) return false;
  const wpnSet = new Set(['bat', 'fire_axe', 'pistol', 'shotgun', 'rifle']);
  for (const e of body.memory.recall(null, body)) {
    if (Array.isArray(e?.contents) && e.contents.some((c) => c && wpnSet.has(c.item) && c.qty > 0)) return false;
  }
  let sweptHouses = 0, unsearchedHouseConts = 0, knownLocalHouses = 0;
  for (const b of body.memory.recall('building', body)) {
    if (!b?.id || isArmyPlace(b.id) || /police|hardware|pharmacy|garage|warehouse/i.test(b.id)) continue;
    const d = Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z);
    if (d > 48) continue;
    knownLocalHouses += 1;
    if (b.swept || b.state === 'swept' || state?.sweptBuildings?.[b.id]) sweptHouses += 1;
  }
  for (const e of body.memory.recall(null, body)) {
    if (e.kind === 'building' || e.kind === 'door' || e.kind === 'window' || e.kind === 'zombie' || e.kind === 'tree' || e.kind === 'water_source' || e.kind === 'garden_plot') continue;
    if (e.searched || e.state === 'empty' || e.state === 'locked') continue;
    const o = world.getObject?.(e.id);
    if (!o || !o.tags?.includes(TAGS.LOOTABLE) || o.props?.locked === true) continue;
    const bid = String(o.props?.buildingId || e.buildingId || '');
    if (!/house/i.test(bid)) continue;
    if (Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z) <= 48) unsearchedHouseConts += 1;
  }
  if (unsearchedHouseConts > 0) return false;
  if (sweptHouses >= 2) return true;
  const curDay = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
  return knownLocalHouses > 0 && sweptHouses >= knownLocalHouses && curDay >= 2;
}

export function buildGetWeaponStep(body, world, curTile, state, config, isBlk, indoorsBldgId = null, opts = null) {
  if (!body || !world || !state || hasUsableWeapon(body, config)) return null;
  const wc = state.weaponChoice;
  const placeId = wc?.chosenPlaceId || null;
  if (!placeId) return null;
  const obj = world.getObject(placeId);
  if (!obj || isArmyPlace(obj) || isPlaceSweptEmpty(placeId, body, state, obj)) {
    wc.chosenPlaceId = null;
    return null;
  }
  const nowSec = Number(state.gameTimeSec ?? 0);
  const ignoreGuarded = Boolean(opts?.ignoreGuarded || state?.projects?.planSource === 'ai');
  if (isAvoided(state, placeId, nowSec) || (typeof isBlk === 'function' && isBlk(placeId))) return null;

  if (obj.kind === 'building') {
    if (body.memory && !body.memory.knows(placeId)) {
      body.memory.seed({ id: placeId, kind: 'building', x: Number(obj.pose?.x) || 0, z: Number(obj.pose?.z) || 0, state: 'unvisited', seenAt: 0, swept: false, localKnowledge: true });
    }
    if (indoorsBldgId === placeId) {
      const cont = findNextBuildingContainer(body, world, curTile, placeId, isBlk, state, config, { getTargetIp, isReachable });
      if (cont) return { tier: 5, name: 'getWeapon', score: 52, need: 'weapon', needVal: 0, targetId: cont.id, buildingId: placeId, ip: cont.ip, plan: 'look_around', projectId: 'get_weapon' };
      if (getBuildingSearchStats(body, world, placeId, state).allSearched) markBuildingSwept(body, state, placeId, nowSec);
      wc.chosenPlaceId = null;
      return null;
    }
    for (const d of (obj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if ((ignoreGuarded || !isGuardedByZombie(body, world, ip, nowSec, config).guarded) && isReachable(world, curTile, ip)) {
        return { tier: 5, name: 'getWeapon', score: 52, need: 'weapon', needVal: 0, targetId: placeId, ip, plan: 'gear_enter', projectId: 'get_weapon' };
      }
    }
    return null;
  }
  if (obj.kind === 'vehicle') {
    if (body.memory && !body.memory.knows(placeId)) {
      body.memory.seed({ id: placeId, kind: 'vehicle', x: Number(obj.pose?.x) || 0, z: Number(obj.pose?.z) || 0, state: 'has_loot', seenAt: 0, lootable: true });
    }
    const ip = getTargetIp(world, placeId, ['search']);
    if (ip && (ignoreGuarded || !isGuardedByZombie(body, world, ip, nowSec, config).guarded) && isReachable(world, curTile, ip)) {
      return { tier: 5, name: 'getWeapon', score: 52, need: 'weapon', needVal: 0, targetId: placeId, ip, plan: 'gear_search', projectId: 'get_weapon' };
    }
  }
  return null;
}


// === AI-CHOSEN WEAPON BUILDING (L3.20.10): plan ids "weapon:<building|type>" / "localWeapon:<building|type>" ===
export const splitPlanPlace = (id) => { const s = String(id || ''); const i = s.indexOf(':'); return i > 0 ? [s.slice(0, i), s.slice(i + 1).trim()] : [s, null]; };
export const planBaseId = (id) => splitPlanPlace(id)[0];
const FOCUS_TYPES = { gear: /^(hardware_store|auto_garage|warehouse)$/, guns: /^(police_station|army_)/ };
const WEAPON_TYPE_RE = { house: /house/i, houses: /house/i, army: /army/i, hospital: /hospital/i };
export function resolveWeaponPlaceBuilding(world, body, place, s0 = null) {
  if (!world || !place) return null;
  const key = String(place).replace(/[^a-z0-9_]/gi, '');
  if (!key) return null;
  const direct = world.getObject(key);
  const typeRe = WEAPON_TYPE_RE[key.toLowerCase()] || null;
  if (direct && direct.kind === 'building' && !typeRe) return direct;
  const noArmyD1 = Math.floor(Number(world?.getTime?.()?.day ?? 1)) === 1; // L3.20.12
  if (!typeRe && FOCUS_TYPES[key.toLowerCase()]) {
    let fb = null; let fd = Infinity;
    for (const b of world.objectsWith(TAGS.BUILDING)) {
      if (!b || !FOCUS_TYPES[key.toLowerCase()].test(b.id) || b.props?.locked === true || isBuildingSwept(body, s0, b.id)) continue;
      if (noArmyD1 && /army/i.test(b.id)) continue;
      const d = Math.hypot((Number(b.pose?.x) || 0) - (body?.x || 0), (Number(b.pose?.z) || 0) - (body?.z || 0));
      if (d < fd) { fd = d; fb = b; }
    }
    return fb;
  }
  const re = typeRe || (direct ? null : new RegExp(key, 'i'));
  if (!re) return null;
  let best = null; let bestD = Infinity;
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    if (!b || !re.test(b.id + ' ' + (b.props?.category || ''))) continue;
    if (noArmyD1 && /army/i.test(b.id)) continue;
    const d = Math.hypot((Number(b.pose?.x) || 0) - (body?.x || 0), (Number(b.pose?.z) || 0) - (body?.z || 0));
    if (d < bestD) { bestD = d; best = b; }
  }
  return best;
}
export function buildChosenWeaponPlaceStep(body, world, curTile, state, config, isBlk, indoorsBldgId, place, projectId) {
  if (!world || !body || !place) return null;
  const curDay = Math.floor(Number(world?.getTime?.()?.day ?? 1));
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const cleanKey = String(place).replace(/[^a-z0-9_]/gi, '');
  const directObj = cleanKey ? world.getObject?.(cleanKey) : null;
  // L3.20.47: weapon:<vehicle> / localWeapon:<vehicle> support in AI mode
  if (directObj && directObj.kind === 'vehicle' && directObj.tags?.includes(TAGS.LOOTABLE) && directObj.props?.locked !== true) {
    if (curDay === 1 && (isArmyPlace(directObj) || directObj.tags?.includes('military'))) return null;
    if (isAvoided(state, directObj.id, nowSec) || (typeof isBlk === 'function' && isBlk(directObj.id))) return null;
    const vMem = body.memory?.get?.(directObj.id);
    const hasLeftover = Boolean(vMem?.searched && Array.isArray(vMem.contents) && vMem.contents.some((c) => c && c.qty > 0));
    if ((vMem?.searched && !hasLeftover) || vMem?.state === 'empty') return null;
    const ip = getTargetIp(world, directObj.id, ['search']);
    if (!ip || !isReachable(world, curTile, ip)) return null;
    if (body.memory && !body.memory.knows(directObj.id)) body.memory.seed({ id: directObj.id, kind: 'vehicle', x: Number(directObj.pose?.x) || 0, z: Number(directObj.pose?.z) || 0, state: 'has_loot', seenAt: 0, lootable: true });
    return { tier: 5, name: 'gearUp', score: 52, need: 'weapon', needVal: 0, targetId: directObj.id, ip, plan: 'gear_search', projectId };
  }
  const obj = resolveWeaponPlaceBuilding(world, body, place, state);
  if (!obj) return null;
  if (/army/i.test(obj.id) && curDay === 1) return null; // L3.20.12: no army weapon trips on day 1
  const placeId = obj.id;
  if (isAvoided(state, placeId, nowSec) || (typeof isBlk === 'function' && isBlk(placeId))) return null;
  if (isBuildingSwept(body, state, placeId)) {
    if (state?.projects?.planSource === 'ai' && body.memory) {
      let best = null;
      for (const e of body.memory.recall(null, body)) {
        if (!e?.id || isAvoided(state, e.id, nowSec) || (typeof isBlk === 'function' && isBlk(e.id))) continue;
        if (!Array.isArray(e.contents) || !e.contents.some((c) => c && c.qty > 0)) continue;
        const cObj = world.getObject(e.id);
        if (!cObj || cObj.props?.buildingId !== placeId || !cObj.tags?.includes(TAGS.LOOTABLE) || cObj.props?.locked === true) continue;
        const ip = getTargetIp(world, e.id, ['search']);
        if (!ip || !isReachable(world, curTile, ip)) continue;
        const dist = Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z);
        if (!best || dist < best.dist) best = { id: e.id, ip, dist };
      }
      if (best) return { tier: 5, name: 'gearUp', score: 52, need: 'weapon', needVal: 0, targetId: best.id, buildingId: placeId, ip: best.ip, plan: 'gear_search', projectId };
    }
    return null;
  }
  if (body.memory && !body.memory.knows(placeId)) body.memory.seed({ id: placeId, kind: 'building', x: Number(obj.pose?.x) || 0, z: Number(obj.pose?.z) || 0, state: 'unvisited', seenAt: 0, swept: false, localKnowledge: true });
  if (indoorsBldgId === placeId) {
    const cont = findNextBuildingContainer(body, world, curTile, placeId, isBlk, state, config, { getTargetIp, isReachable });
    if (cont) return { tier: 5, name: 'gearUp', score: 52, need: 'weapon', needVal: 0, targetId: cont.id, buildingId: placeId, ip: cont.ip, plan: 'look_around', projectId };
    if (getBuildingSearchStats(body, world, placeId, state).allSearched) markBuildingSwept(body, state, placeId, nowSec);
    return null;
  }
  for (const d of (obj.props?.doors || [])) {
    if (d.locked || !d.insideTile) continue;
    const dObj = d.id ? world.getObject(d.id) : null;
    if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
    const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
    if (isReachable(world, curTile, ip)) return { tier: 5, name: 'gearUp', score: 52, need: 'weapon', needVal: 0, targetId: placeId, ip, plan: 'gear_enter', projectId };
  }
  return null;
}
