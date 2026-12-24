// === INFECTION_SYSTEM ===
// Pure bite-damage infection, antibiotics cure, turning into a zombie, and medical target finder.
// Triggers ONLY once cumulative zombie bite damage reaches settings.infection.triggerBiteDamage (default 24).
// Infected survivors get turnHours (default 18 game hours) to find or ask for antibiotics before turning.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { scaled } from '../core/difficulty.js';
import { formatClockStamp } from './botLog.js';
import { searchContainer, pickUp, drop } from './botActions.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { getTargetIp, isReachable } from './targetFinders.js';
import { isBuildingSwept, markBuildingSwept, getBuildingSearchStats } from './lookAround.js';
import { notifyHighlightPickup } from '../record/highlights.js';

const MED_BLDG_RE = /(?:pharmacy|hospital)/i;
const hooksByWorld = new WeakMap();

export function registerInfectionHooks(world, hooks = {}) {
  if (!world || !hooks || typeof hooks !== 'object') return;
  const cur = hooksByWorld.get(world) || { onInfected: [], onCured: [], onTurned: [], events: null };
  for (const key of ['onInfected', 'onCured', 'onTurned']) {
    if (typeof hooks[key] === 'function' && !cur[key].includes(hooks[key])) cur[key].push(hooks[key]);
  }
  if (hooks.events && typeof hooks.events.emit === 'function') cur.events = hooks.events;
  hooksByWorld.set(world, cur);
}

function emitInfectionHook(world, hookKey, eventName, ev, explicitEvents = null) {
  const cur = world ? (hooksByWorld.get(world) || null) : null;
  const bus = (explicitEvents && typeof explicitEvents.emit === 'function') ? explicitEvents : cur?.events;
  if (bus && typeof bus.emit === 'function') bus.emit(eventName, ev);
  for (const fn of (cur?.[hookKey] || [])) { try { fn(ev); } catch { /* ignore */ } }
}

export function resolveInfectionConfig(config = null) {
  const inf = config?.infection || {};
  return {
    enabled: inf.enabled !== undefined ? Boolean(inf.enabled) : true,
    triggerBiteDamage: Math.max(1, Number(scaled('infection.triggerBiteDamage', config) ?? inf.triggerBiteDamage ?? 40)),
    turnHours: Math.max(1, Number(inf.turnHours ?? 18)),
    hpDrainPerGameHour: Math.max(0, Number(inf.hpDrainPerGameHour ?? 2.5)),
    cureHealHp: Math.max(0, Number(inf.cureHealHp ?? 25)),
    biteDecayPerGameHour: Math.max(0, Number(inf.biteDecayPerGameHour ?? 0.5)),
  };
}

export function getInfectionHoursLeft(body, config = null) {
  if (!body?.infected) return null;
  const cfg = resolveInfectionConfig(config);
  const remPct = Math.max(0, 100 - Math.max(0, Math.min(100, Number(body.infectionProgress ?? 0))));
  return Math.max(0.1, Math.round((remPct / 100) * cfg.turnHours * 10) / 10);
}

export function isTileADoor(world, tx, tz) {
  if (!world || typeof world.objectsWith !== 'function') return false;
  for (const d of world.objectsWith(TAGS.ENTRANCE)) {
    if (d && d.kind === 'door' && d.tx === tx && d.tz === tz) return true;
  }
  return false;
}

// Moves a corpse or stationary survivor off any doorway tile (and door-close margin pad) onto a clear free tile.
export function clearDoorwayTile(body, world, { isCorpse = false, botIndex = 0, includeDoorPad = false, stepDeeperDoorId = null } = {}) {
  if (!body || !world || typeof world.objectsWith !== 'function') return false;
  const bt = typeof body.getTile === 'function' ? body.getTile(world) : world.worldToTile(body.x, body.z);
  const ts = world.getMapInfo?.()?.tileSizeM || 2;
  const pad = Math.max(0.15, Number(body.radiusM ?? 0.35)) + 0.2;
  const doors = world.objectsWith(TAGS.ENTRANCE).filter((o) => o && o.kind === 'door');
  const hitDoor = doors.find((d) => {
    if (d.tx === bt.tx && d.tz === bt.tz) return true;
    if (stepDeeperDoorId && d.id === stepDeeperDoorId && d.props?.insideTile && d.props.insideTile.tx === bt.tx && d.props.insideTile.tz === bt.tz) return true;
    if (!includeDoorPad && !isCorpse) return false;
    if (!isCorpse && d.props?.state !== 'intact') return false;
    const minX = d.tx * ts, maxX = (d.tx + 1) * ts, minZ = d.tz * ts, maxZ = (d.tz + 1) * ts;
    return body.x >= minX - pad && body.x <= maxX + pad && body.z >= minZ - pad && body.z <= maxZ + pad;
  });
  if (!hitDoor) return false;

  const doorKeys = new Set(doors.map((d) => `${d.tx},${d.tz}`));
  const bObj = hitDoor.props?.buildingId ? world.getObject(hitDoor.props.buildingId) : null;
  const fp = bObj?.footprint || null;
  const clearOfDoors = (tx, tz) => {
    if (doorKeys.has(`${tx},${tz}`) || !world.inBounds(tx, tz) || !world.isWalkable(tx, tz)) return false;
    const c = world.tileToWorldCenter(tx, tz);
    if (typeof world.isCircleClear === 'function' && !world.isCircleClear(c.x, c.z, Number(body.radiusM ?? 0.35))) return false;
    for (const d of doors) {
      const minX = d.tx * ts, maxX = (d.tx + 1) * ts, minZ = d.tz * ts, maxZ = (d.tz + 1) * ts;
      if (c.x >= minX - pad && c.x <= maxX + pad && c.z >= minZ - pad && c.z <= maxZ + pad) return false;
    }
    return true;
  };
  const deepCands = []; const fallbackCands = [];
  if (fp) {
    for (let tz = fp.tz + 1; tz < fp.tz + fp.d - 1; tz += 1) {
      for (let tx = fp.tx + 1; tx < fp.tx + fp.w - 1; tx += 1) {
        if (!clearOfDoors(tx, tz)) continue;
        const dDoor = Math.abs(tx - hitDoor.tx) + Math.abs(tz - hitDoor.tz);
        (dDoor >= 2 ? deepCands : fallbackCands).push({ tx, tz, d: dDoor });
      }
    }
  }
  for (let r = 1; r <= 2 && !deepCands.length && !fallbackCands.length; r += 1) {
    for (let dz = -r; dz <= r; dz += 1) for (let dx = -r; dx <= r; dx += 1) {
      const tx = hitDoor.tx + dx, tz = hitDoor.tz + dz;
      if (clearOfDoors(tx, tz)) fallbackCands.push({ tx, tz, d: Math.abs(dx) + Math.abs(dz) });
    }
  }
  const pool = deepCands.length ? deepCands : fallbackCands;
  if (!pool.length) return false;
  pool.sort((a, b) => a.d - b.d || (a.tx - b.tx) || (a.tz - b.tz));
  const pick = pool[Math.abs(Math.floor(Number(botIndex) || 0)) % Math.min(4, pool.length)];
  const dest = world.tileToWorldCenter(pick.tx, pick.tz);
  body.x = dest.x; body.z = dest.z;
  return true;
}

// Drops a fallen survivor's inventory as a recoverable floor_drop so teammates can claim guns/meds.
export function dropCorpseLoot(body, world, botLog = null) {
  if (!body || !world || typeof body.getInventory !== 'function') return 0;
  let count = 0;
  const inv = body.getInventory();
  for (const slot of inv) {
    if (!slot?.item || !(slot.qty > 0)) continue;
    for (let k = 0; k < slot.qty; k += 1) {
      const res = drop(body, world, slot.item, null);
      if (!res.ok) break;
      count += 1;
    }
  }
  body.heldItem = null;
  if (count > 0 && botLog) botLog.record(world.getTime?.(), body.id, 'drop', `corpse_loot(${count})`, { ok: true, reason: 'corpse_loot' });
  return count;
}

// Direct cure helper for full-bag antibiotics handoffs (when an infected teammate receives a dose).
export function applyAntibioticsDose(body, world = null, config = null, { botLog = null, events = null } = {}) {
  if (!body || body.dead || body.escaped) return { ok: false, reason: 'dead' };
  const cfg = resolveInfectionConfig(config);
  const wasInfected = Boolean(body.infected);
  body.infected = false; body.infectionProgress = 0; body.biteDamageAccum = 0;
  if (cfg.cureHealHp > 0) body.hp = Math.min(Number(body.maxHp ?? 100), Number(body.hp ?? 0) + cfg.cureHealHp);
  const tNow = world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
  if (botLog) botLog.record(tNow, body.id, 'cure', 'antibiotics', { ok: true, reason: wasInfected ? 'cured_infection' : 'took_antibiotics' });
  if (wasInfected) emitInfectionHook(world, 'onCured', 'bot:cured', { bot: body, botId: body.id, time: tNow }, events);
  return { ok: true, reason: 'cured', hp: body.hp };
}

export function turnSurvivorIntoZombie(body, { world = null, config = null, botLog = null, stamp = null, events = null, reason = 'infection' } = {}) {
  if (!body || body.turned) return false;
  const alreadyDead = Boolean(body.dead);
  const tNow = stamp || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
  body.dead = true;
  body.turned = true;
  body.infected = true;
  body.infectionProgress = 100;
  body.hp = 0;
  body.deathDay = Math.max(1, Math.floor(Number(tNow.day ?? 1)));
  body.deathCause = 'turned';
  body.running = false;
  if (typeof body.clearPath === 'function') body.clearPath();
  if (world) { clearDoorwayTile(body, world, { isCorpse: true }); dropCorpseLoot(body, world, botLog); }
  body.currentAction = { type: 'death' };
  const stTxt = formatClockStamp(tNow);
  const dLine = `[death] ${body.id} ${stTxt} by turned (${reason}) at (${Math.round(body.x ?? 0)},${Math.round(body.z ?? 0)})`;
  body.deathDiagLine = dLine;
  if (botLog) {
    if (!alreadyDead) botLog.record(tNow, body.id, 'death', 'turned', { ok: true, reason: 'turned', deathDiag: dLine });
    botLog.record(tNow, body.id, 'turned', `${body.name || body.id} rose as zombie`, { ok: true, reason });
  }
  const ev = { bot: body, botId: body.id, x: body.x, z: body.z, facing: body.facing || 0, time: tNow, reason };
  emitInfectionHook(world, 'onTurned', 'bot:turned', ev, events);
  return true;
}

export function recordBiteDamage(body, dmg, { world = null, config = null, botLog = null, events = null } = {}) {
  const cfg = resolveInfectionConfig(config);
  if (!cfg.enabled || !body || body.escaped) return { infectedNow: false, turnedNow: false };
  const add = Math.max(0, Number(dmg) || 0);
  body.biteDamageAccum = Math.max(0, Number(body.biteDamageAccum || 0)) + add;

  let infectedNow = false;
  if (!body.dead && body.hp > 0 && !body.infected && body.biteDamageAccum >= cfg.triggerBiteDamage) {
    const tNow = world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    body.infected = true;
    body.infectionProgress = 0;
    infectedNow = true;
    if (botLog) botLog.record(tNow, body.id, 'infect', `biteDmg=${Math.round(body.biteDamageAccum)}/${cfg.triggerBiteDamage}`, { ok: true, reason: 'infected' });
    const ev = { bot: body, botId: body.id, time: tNow, biteDamage: Math.round(body.biteDamageAccum), turnHours: cfg.turnHours };
    emitInfectionHook(world, 'onInfected', 'bot:infected', ev, events);
  }
  return { infectedNow, turnedNow: false };
}

export function tickInfection(body, gameSec, { world = null, config = null, botLog = null, stamp = null, events = null } = {}) {
  const cfg = resolveInfectionConfig(config);
  if (!cfg.enabled || !body || body.dead || body.escaped) return { infected: Boolean(body?.infected), turned: false };
  const sec = Math.max(0, Number(gameSec) || 0);
  if (sec <= 0) return { infected: Boolean(body.infected), turned: false };
  const hours = sec / 3600;

  if (!body.infected) {
    if (body.biteDamageAccum > 0) body.biteDamageAccum = Math.max(0, Number(body.biteDamageAccum) - cfg.biteDecayPerGameHour * hours);
    return { infected: false, turned: false };
  }

  const prevPct = Math.max(0, Number(body.infectionProgress || 0));
  const nextPct = Math.min(100, prevPct + (100 / cfg.turnHours) * hours);
  body.infectionProgress = nextPct;
  if (cfg.hpDrainPerGameHour > 0 && Number(body.hp ?? body.maxHp ?? 100) > 1) {
    body.hp = Math.max(1, Number(body.hp ?? body.maxHp ?? 100) - cfg.hpDrainPerGameHour * hours);
  }
  if (prevPct < 50 && nextPct >= 50 && botLog) {
    botLog.record(stamp || world?.getTime?.(), body.id, 'need', 'infection 50%', { ok: true, reason: 'infection_halfway' });
  }
  if (nextPct >= 100) {
    const turned = turnSurvivorIntoZombie(body, {
      world, config, botLog, stamp, events,
      reason: 'infection_100',
    });
    return { infected: true, turned };
  }
  return { infected: true, turned: false, progress: nextPct, hoursLeft: getInfectionHoursLeft(body, config) };
}

export function useAntibiotics(body, world = null, config = null, { botLog = null, events = null } = {}) {
  if (!body || body.dead || body.escaped) return { ok: false, reason: 'dead' };
  if (!body.hasItem || !body.hasItem('antibiotics', 1)) return { ok: false, reason: 'no_antibiotics' };
  const cfg = resolveInfectionConfig(config);
  body.removeItem('antibiotics', 1);
  const wasInfected = Boolean(body.infected);
  body.infected = false;
  body.infectionProgress = 0;
  body.biteDamageAccum = 0;
  if (cfg.cureHealHp > 0) {
    body.hp = Math.min(Number(body.maxHp ?? 100), Number(body.hp ?? 0) + cfg.cureHealHp);
  }
  const tNow = world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
  if (botLog) botLog.record(tNow, body.id, 'cure', 'antibiotics', { ok: true, reason: wasInfected ? 'cured_infection' : 'took_antibiotics' });
  if (wasInfected) {
    const ev = { bot: body, botId: body.id, time: tNow };
    emitInfectionHook(world, 'onCured', 'bot:cured', ev, events);
  }
  return { ok: true, reason: 'cured', hp: body.hp };
}

export function findAntibioticsTarget(body, world, curTile, isBlk = null, state = null, config = null, indoorsBldgId = null) {
  if (!body || !world || !curTile) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);
  const skipped = (id) => Boolean(!id || isAvoided(state, id, nowSec) || (typeof isBlk === 'function' && isBlk(id)));

  // 1. Maple House team_stash first (if home known, reachable, unguarded, holds antibiotics)
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  if (home && (!body.memory || body.memory.knows(home.id))) {
    const stash = world.objectsWith(TAGS.LOOTABLE).find((o) => o.props?.buildingId === home.id && (o.tags?.includes('team_stash') || o.props?.furnitureType === 'team_stash') && !o.props?.locked && !skipped(o.id) && Array.isArray(o.props?.contents) && o.props.contents.some((c) => c.item === 'antibiotics' && c.qty > 0));
    const sip = stash ? getTargetIp(world, stash.id, ['search']) : null;
    if (stash && sip && (indoorsBldgId === home.id || !isGuardedByZombie(body, world, sip, nowSec, config).guarded) && isReachable(world, curTile, sip)) {
      if (body.memory && !body.memory.knows(stash.id)) body.memory.seed({ id: stash.id, kind: 'team_stash', x: Number(stash.pose?.x) || 0, z: Number(stash.pose?.z) || 0, buildingId: home.id, state: 'has_loot', lootable: true, seenAt: nowSec });
      return { id: stash.id, buildingId: home.id, ip: sip, plan: 'search_antibiotics' };
    }
  }

  // 2. Known lootable container in memory holding antibiotics (skip avoided & guarded/pack-blocked)
  const knownConts = [];
  if (body.memory) {
    for (const e of body.memory.recall(null, body)) {
      if (skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
      if (!Array.isArray(e.contents) || !e.contents.some((c) => c && c.item === 'antibiotics' && c.qty > 0)) continue;
      const obj = world.getObject(e.id);
      if (!obj || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
      const ip = getTargetIp(world, e.id, ['search']);
      if (ip && !isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        knownConts.push({ id: e.id, buildingId: obj.props?.buildingId || null, ip, plan: 'search_antibiotics', dist: Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z) });
      }
    }
  }
  if (knownConts.length) { knownConts.sort((a, b) => a.dist - b.dist); return knownConts[0]; }

  // 3. Nearest reachable unswept medical building (pharmacy & hospital); fallback to unguarded avoided if chased off both
  const bldgs = []; const retryBldgs = [];
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    if (!b || !b.id || b.props?.locked === true || !MED_BLDG_RE.test(b.id)) continue;
    const mStats = getBuildingSearchStats(body, world, b.id, state);
    if (isBuildingSwept(body, state, b.id) && mStats.unsearched === 0 && !mStats.hasAntibiotics) continue;
    const isSkip = skipped(b.id);
    if (!isSkip && indoorsBldgId === b.id) {
      for (const o of world.objectsWith(TAGS.LOOTABLE)) {
        if (o.props?.buildingId !== b.id || o.props?.locked === true || skipped(o.id)) continue;
        const mem = body.memory?.get?.(o.id);
        if (mem?.searched && !(Array.isArray(mem.contents) && mem.contents.some((c) => c.item === 'antibiotics' && c.qty > 0))) continue;
        const ip = getTargetIp(world, o.id, ['search']);
        if (ip && isReachable(world, curTile, ip)) {
          if (body.memory && !body.memory.knows(o.id)) body.memory.seed({ id: o.id, kind: o.kind || 'cupboard', x: Number(o.pose?.x) || 0, z: Number(o.pose?.z) || 0, buildingId: b.id, state: 'has_loot', lootable: true, seenAt: nowSec });
          return { id: o.id, buildingId: b.id, ip, plan: 'search_antibiotics' };
        }
      }
      if (getBuildingSearchStats(body, world, b.id, state).allSearched) markBuildingSwept(body, state, b.id, nowSec);
      continue;
    }
    let bestDoor = null;
    for (const d of (b.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (!isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        const dp = world.tileToWorldCenter(ip.tx, ip.tz);
        const dist = Math.hypot(dp.x - body.x, dp.z - body.z);
        if (!bestDoor || dist < bestDoor.dist) bestDoor = { ip, dist };
      }
    }
    if (!bestDoor) continue;
    if (body.memory && !body.memory.knows(b.id)) {
      body.memory.seed({ id: b.id, kind: 'building', x: Number(b.pose?.x) || 0, z: Number(b.pose?.z) || 0, state: 'unvisited', swept: false, seenAt: 0, localKnowledge: true });
    }
    const rec = { id: b.id, buildingId: b.id, ip: bestDoor.ip, plan: 'antibiotics_enter', dist: bestDoor.dist, until: Number(state?.avoidList?.entries?.[b.id]?.until ?? 0) };
    (isSkip ? retryBldgs : bldgs).push(rec);
  }
  if (bldgs.length) { bldgs.sort((a, b) => a.dist - b.dist); return bldgs[0]; }
  if (retryBldgs.length) { retryBldgs.sort((a, b) => a.until - b.until || a.dist - b.dist); return retryBldgs[0]; }
  return null;
}

export function executeSearchAntibioticsArrival(state, body, world, botLog, config, cfg, helpers, makeRoomFn) {
  const { clearGoal, recordFailure, recordSuccess } = helpers;
  const g = state.goal;
  if (!g?.targetId) { clearGoal(body); return; }
  const sRes = searchContainer(body, world, g.targetId);
  if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
  if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); clearGoal(body); return; }
  const hasAbx = Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'antibiotics' && it.qty > 0);
  if (hasAbx && makeRoomFn(body, world, 'antibiotics', config, { containerContents: sRes.items }, botLog)) {
    const pRes = pickUp(body, world, 'antibiotics', g.targetId);
    if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
    if (pRes.ok) {
      notifyHighlightPickup(body.id, pRes.itemId, pRes.fromId, world);
      if (recordSuccess) recordSuccess(g.targetId);
      const left = (world.getObject(g.targetId)?.props?.contents || []).map((c) => ({ item: c.item, qty: c.qty }));
      if (body.memory) body.memory.update(g.targetId, { searched: true, contents: left, state: left.length ? 'has_loot' : 'empty' }, state.gameTimeSec);
      state.step = 'post_action';
      state.nextVerb = 'useAntibiotics';
      return;
    }
  }
  const left = (world.getObject(g.targetId)?.props?.contents || []).map((c) => ({ item: c.item, qty: c.qty }));
  if (body.memory) body.memory.update(g.targetId, { searched: true, contents: left, state: left.length ? 'has_loot' : 'empty' }, state.gameTimeSec);
  clearGoal(body);
}

