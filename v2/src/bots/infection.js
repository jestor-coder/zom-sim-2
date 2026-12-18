// === INFECTION_SYSTEM ===
// Pure bite-damage infection, antibiotics cure, turning into a zombie, and medical target finder.
// Triggers ONLY once cumulative zombie bite damage reaches settings.infection.triggerBiteDamage (default 24).
// Infected survivors get turnHours (default 18 game hours) to find or ask for antibiotics before turning.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { formatClockStamp } from './botLog.js';
import { searchContainer, pickUp, drop } from './botActions.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { getTargetIp, isReachable } from './targetFinders.js';
import { isBuildingSwept, markBuildingSwept } from './lookAround.js';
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
    triggerBiteDamage: Math.max(8, Number(inf.triggerBiteDamage ?? 40)),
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
  if (world) dropCorpseLoot(body, world, botLog);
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
  if (!body.dead && !body.infected && body.biteDamageAccum >= cfg.triggerBiteDamage) {
    const tNow = world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    body.infected = true;
    body.infectionProgress = 0;
    infectedNow = true;
    if (botLog) botLog.record(tNow, body.id, 'infect', `biteDmg=${Math.round(body.biteDamageAccum)}/${cfg.triggerBiteDamage}`, { ok: true, reason: 'infected' });
    const ev = { bot: body, botId: body.id, time: tNow, biteDamage: Math.round(body.biteDamageAccum), turnHours: cfg.turnHours };
    emitInfectionHook(world, 'onInfected', 'bot:infected', ev, events);
  }

  let turnedNow = false;
  if (body.infected && (body.dead || body.hp <= 0) && !body.turned) {
    turnedNow = turnSurvivorIntoZombie(body, { world, config, botLog, stamp: world?.getTime?.(), events, reason: 'bitten_while_infected' });
  }
  return { infectedNow, turnedNow };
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
  if (cfg.hpDrainPerGameHour > 0) {
    body.hp = Math.max(0, Number(body.hp ?? body.maxHp ?? 100) - cfg.hpDrainPerGameHour * hours);
  }
  if (prevPct < 50 && nextPct >= 50 && botLog) {
    botLog.record(stamp || world?.getTime?.(), body.id, 'need', 'infection 50%', { ok: true, reason: 'infection_halfway' });
  }
  if (nextPct >= 100 || body.hp <= 0) {
    const turned = turnSurvivorIntoZombie(body, {
      world, config, botLog, stamp, events,
      reason: nextPct >= 100 ? 'infection_100' : 'fever_death',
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

  // 1. Known lootable container in memory that holds antibiotics
  const knownConts = [];
  if (body.memory) {
    for (const e of body.memory.recall(null, body)) {
      if (skipped(e.id) || e.state === 'empty' || e.state === 'broken' || e.state === 'locked') continue;
      if (!Array.isArray(e.contents) || !e.contents.some((c) => c && c.item === 'antibiotics' && c.qty > 0)) continue;
      const obj = world.getObject(e.id);
      if (!obj || !obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
      const ip = getTargetIp(world, e.id, ['search']);
      if (ip && isReachable(world, curTile, ip)) {
        knownConts.push({ id: e.id, ip, plan: 'search_antibiotics', dist: Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z) });
      }
    }
  }
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  if (home && (!body.memory || body.memory.knows(home.id))) {
    const stash = world.objectsWith(TAGS.LOOTABLE).find((o) => o.props?.buildingId === home.id && (o.tags?.includes('team_stash') || o.props?.furnitureType === 'team_stash') && !o.props?.locked && !skipped(o.id) && Array.isArray(o.props?.contents) && o.props.contents.some((c) => c.item === 'antibiotics' && c.qty > 0));
    const sip = stash ? getTargetIp(world, stash.id, ['search']) : null;
    if (stash && sip && isReachable(world, curTile, sip)) {
      if (body.memory && !body.memory.knows(stash.id)) body.memory.seed({ id: stash.id, kind: 'team_stash', x: Number(stash.pose?.x) || 0, z: Number(stash.pose?.z) || 0, buildingId: home.id, state: 'has_loot', lootable: true, seenAt: nowSec });
      knownConts.push({ id: stash.id, ip: sip, plan: 'search_antibiotics', dist: Math.hypot((Number(stash.pose?.x) || 0) - body.x, (Number(stash.pose?.z) || 0) - body.z) });
    }
  }
  if (knownConts.length) {
    knownConts.sort((a, b) => a.dist - b.dist);
    return knownConts[0];
  }

  // 2. Nearest reachable unswept medical building (pharmacy & hospital ONLY — never houses)
  const bldgs = [];
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    if (!b || !b.id || b.props?.locked === true || !MED_BLDG_RE.test(b.id)) continue;
    if (skipped(b.id) || isBuildingSwept(body, state, b.id)) continue;
    if (indoorsBldgId === b.id) {
      // Search next unsearched container inside this medical building
      for (const o of world.objectsWith(TAGS.LOOTABLE)) {
        if (o.props?.buildingId !== b.id || o.props?.locked === true || skipped(o.id)) continue;
        const mem = body.memory?.get?.(o.id);
        if (mem?.searched && !(Array.isArray(mem.contents) && mem.contents.some((c) => c.item === 'antibiotics' && c.qty > 0))) continue;
        const ip = getTargetIp(world, o.id, ['search']);
        if (ip && isReachable(world, curTile, ip)) {
          if (body.memory && !body.memory.knows(o.id)) body.memory.seed({ id: o.id, kind: o.kind || 'cupboard', x: Number(o.pose?.x) || 0, z: Number(o.pose?.z) || 0, buildingId: b.id, state: 'has_loot', lootable: true, seenAt: nowSec });
          return { id: o.id, ip, plan: 'search_antibiotics' };
        }
      }
      markBuildingSwept(body, state, b.id, nowSec);
      continue;
    }
    for (const d of (b.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (!isGuardedByZombie(body, world, ip, nowSec, config).guarded && isReachable(world, curTile, ip)) {
        if (body.memory && !body.memory.knows(b.id)) {
          body.memory.seed({ id: b.id, kind: 'building', x: Number(b.pose?.x) || 0, z: Number(b.pose?.z) || 0, state: 'unvisited', swept: false, seenAt: 0, localKnowledge: true });
        }
        bldgs.push({ id: b.id, ip, plan: 'antibiotics_enter', dist: Math.hypot((Number(b.pose?.x) || 0) - body.x, (Number(b.pose?.z) || 0) - body.z) });
        break;
      }
    }
  }
  if (!bldgs.length) return null;
  bldgs.sort((a, b) => a.dist - b.dist);
  return bldgs[0];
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
