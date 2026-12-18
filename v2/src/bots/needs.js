import { classifyDeathCause } from '../debug/deathTag.js';
import { tickInfection, dropCorpseLoot, turnSurvivorIntoZombie } from './infection.js';

// === SURVIVOR_NEEDS ===
// Pure survivor needs simulation scaled by game seconds (0..100 scale).
// hunger/thirst/energy: 100 = fine, 0 = depleted. fear: 0 = calm, 100 = panicked.
// injury is computed on read from hp/maxHp (never stored separately).
// Zero Three.js, zero DOM, zero window.

const DEFAULT_NEEDS = Object.freeze({
  hungerPerGameHour: 4,
  thirstPerGameHour: 6,
  energyPerGameHour: 3,
  fearDecayPerGameHour: 20,
  fearPerZombieSeen: 60,
  starveHpPerGameHour: 5,
  restPerGameHour: 20,
  lowAt: 30,
  criticalAt: 10,
});

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function resolveNeedsConfig(config) {
  const n = config?.needs || {};
  return {
    hungerPerGameHour: Number(n.hungerPerGameHour ?? DEFAULT_NEEDS.hungerPerGameHour),
    thirstPerGameHour: Number(n.thirstPerGameHour ?? DEFAULT_NEEDS.thirstPerGameHour),
    energyPerGameHour: Number(n.energyPerGameHour ?? DEFAULT_NEEDS.energyPerGameHour),
    fearDecayPerGameHour: Number(n.fearDecayPerGameHour ?? DEFAULT_NEEDS.fearDecayPerGameHour),
    fearPerZombieSeen: Number(n.fearPerZombieSeen ?? DEFAULT_NEEDS.fearPerZombieSeen),
    starveHpPerGameHour: Number(n.starveHpPerGameHour ?? DEFAULT_NEEDS.starveHpPerGameHour),
    restPerGameHour: Number(n.restPerGameHour ?? DEFAULT_NEEDS.restPerGameHour),
    lowAt: Number(n.lowAt ?? DEFAULT_NEEDS.lowAt),
    criticalAt: Number(n.criticalAt ?? DEFAULT_NEEDS.criticalAt),
  };
}

// === GET_NEEDS ===
// Returns rounded copies: { hunger, thirst, energy, fear, injury }.
export function getNeeds(body) {
  const maxHp = Math.max(1, Number(body?.maxHp ?? 100));
  const hp = clamp(Number(body?.hp ?? maxHp), 0, maxHp);
  const hunger = clamp(Number(body?.hunger ?? 100), 0, 100);
  const thirst = clamp(Number(body?.thirst ?? 100), 0, 100);
  const energy = clamp(Number(body?.energy ?? 100), 0, 100);
  const fear = clamp(Number(body?.fear ?? 0), 0, 100);
  const injury = clamp(100 - (hp * 100) / maxHp, 0, 100);

  return {
    hunger: Math.round(hunger),
    thirst: Math.round(thirst),
    energy: Math.round(energy),
    fear: Math.round(fear),
    injury: Math.round(injury),
  };
}

function logNeedThreshold(botLog, stamp, bodyId, name, level) {
  if (!botLog) return;
  botLog.record(stamp, bodyId, 'need', `${name} ${level}`, { ok: true, reason: level });
}

function checkDropThreshold(prev, next, lowAt, criticalAt, botLog, stamp, bodyId, name) {
  if (prev > criticalAt && next <= criticalAt) {
    logNeedThreshold(botLog, stamp, bodyId, name, 'critical');
  } else if (prev > lowAt && next <= lowAt) {
    logNeedThreshold(botLog, stamp, bodyId, name, 'low');
  }
}

function checkRiseThreshold(prev, next, highAt, criticalAt, botLog, stamp, bodyId, name) {
  if (prev < criticalAt && next >= criticalAt) {
    logNeedThreshold(botLog, stamp, bodyId, name, 'critical');
  } else if (prev < highAt && next >= highAt) {
    logNeedThreshold(botLog, stamp, bodyId, name, 'high');
  }
}

// === TICK_NEEDS ===
export function tickNeeds(body, gameSec, config = null, botLog = null, stamp = null, opts = null) {
  if (!body || body.dead || body.escaped) return getNeeds(body);
  const sec = Number(gameSec) || 0;
  if (sec <= 0) return getNeeds(body);

  const cfg = resolveNeedsConfig(config);
  const hours = sec / 3600;

  const prevHunger = clamp(Number(body.hunger ?? 100), 0, 100);
  const prevThirst = clamp(Number(body.thirst ?? 100), 0, 100);
  const prevEnergy = clamp(Number(body.energy ?? 100), 0, 100);
  const prevFear = clamp(Number(body.fear ?? 0), 0, 100);

  body.hunger = clamp(prevHunger - cfg.hungerPerGameHour * hours, 0, 100);
  body.thirst = clamp(prevThirst - cfg.thirstPerGameHour * hours, 0, 100);
  const isResting = Boolean(body.currentAction && body.currentAction.resting === true);
  body.energy = isResting ? prevEnergy : clamp(prevEnergy - cfg.energyPerGameHour * hours, 0, 100);
  const zombiesSeen = Math.max(0, Number(opts?.zombiesSeen || 0));
  const fearGain = zombiesSeen > 0 ? cfg.fearPerZombieSeen * zombiesSeen * (sec / 60) : 0;
  const fearDecay = zombiesSeen > 0 ? 0 : cfg.fearDecayPerGameHour * hours;
  body.fear = clamp(prevFear + fearGain - fearDecay, 0, 100);

  let starveCount = 0;
  if (body.hunger <= 0) starveCount += 1;
  if (body.thirst <= 0) starveCount += 1;
  if (starveCount > 0) {
    const curHp = Math.max(0, Number(body.hp ?? body.maxHp ?? 100));
    body.hp = Math.max(0, curHp - cfg.starveHpPerGameHour * starveCount * hours);
    if (body.hp <= 0 && !body.dead) {
      body.dead = true;
      body.deathDay = Math.max(1, Math.floor(Number(stamp?.day ?? 1)));
      body.deathCause = body.thirst <= 0 ? 'dehydration' : 'starvation';
      body.running = false;
      if (typeof body.clearPath === 'function') body.clearPath();
      body.currentAction = { type: 'death' };
      const dc = typeof body.getDeathContext === 'function' ? body.getDeathContext() : null;
      const stTxt = stamp ? `D${stamp.day ?? 1} ${String(Math.floor(stamp.hour ?? 8)).padStart(2, '0')}:${String(Math.floor(stamp.minute ?? 0)).padStart(2, '0')}` : 'D1 08:00';
      const causeTag = classifyDeathCause(dc, config);
      const dLine = `[death] ${body.id} ${stTxt} by ${body.deathCause} at (${Math.round(body.x ?? 0)},${Math.round(body.z ?? 0)}) goal=${dc?.goal || 'idle'} tier=${dc?.tier ?? '-'} project=${dc?.project || '-'} lastSeenZombieSecAgo=${dc?.lastSeenZombieSecAgo ?? 'none'} cause=${causeTag}`;
      body.deathDiagLine = dLine;
      if (opts?.world) dropCorpseLoot(body, opts.world, botLog);
      if (botLog) botLog.record(stamp, body.id, 'death', body.deathCause, { ok: true, reason: body.deathCause, deathDiag: dLine });
      if (body.infected && !body.turned) turnSurvivorIntoZombie(body, { world: opts?.world || null, config, botLog, stamp, events: opts?.events || null, reason: `${body.deathCause}_while_infected` });
    }
  }

  tickInfection(body, sec, { world: opts?.world || null, config, botLog, stamp, events: opts?.events || null });
  checkDropThreshold(prevHunger, body.hunger, cfg.lowAt, cfg.criticalAt, botLog, stamp, body.id, 'hunger');
  checkDropThreshold(prevThirst, body.thirst, cfg.lowAt, cfg.criticalAt, botLog, stamp, body.id, 'thirst');
  checkDropThreshold(prevEnergy, body.energy, cfg.lowAt, cfg.criticalAt, botLog, stamp, body.id, 'energy');
  checkRiseThreshold(prevFear, body.fear, 100 - cfg.lowAt, 100 - cfg.criticalAt, botLog, stamp, body.id, 'fear');

  return getNeeds(body);
}

