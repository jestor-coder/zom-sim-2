// === COMBAT ===
// Pure survivor attack verb (melee & firearms) driven by settings.json -> combat.
// Guns consume 1 ammo, require LOS, roll hitChance via seeded RNG, and emit 60m gunshot noise.
// Every call returns { ok, reason, ... }. Zero Three.js, zero DOM, zero window.

import { getWeaponsTable } from './equip.js';
import { formatClockStamp } from './botLog.js';

const zombieLookupByWorld = new WeakMap();
const killHookByWorld = new WeakMap();
export function registerKillHook(world, fn) { if (world && typeof fn === 'function') killHookByWorld.set(world, fn); }

export function registerZombieLookup(world, fn) {
  if (world && typeof fn === 'function') {
    zombieLookupByWorld.set(world, fn);
  }
}

export function getZombiesForWorld(world) {
  const fn = world ? zombieLookupByWorld.get(world) : null;
  const list = fn ? fn() : [];
  return Array.isArray(list) ? list : [];
}

export function getWeaponSpec(weaponId, config = null) {
  const table = getWeaponsTable(config);
  const spec = table[weaponId] || null;
  if (!spec) return null;
  const meleeRange = Number(config?.combat?.meleeRangeM ?? 1.4);
  return {
    id: weaponId,
    damage: Math.max(0, Number(spec.damage ?? 8)),
    cooldownSec: Math.max(0.05, Number(spec.cooldownSec ?? 1.0)),
    rangeM: Number(spec.rangeM ?? meleeRange),
    hitChance: Math.max(0, Math.min(1, Number(spec.hitChance ?? 1.0))),
    ammo: spec.ammo || null,
  };
}

function resolveZombieTarget(world, zombieOrId, options = {}) {
  if (zombieOrId && typeof zombieOrId === 'object' && zombieOrId.id) return zombieOrId;
  const id = String(zombieOrId || '');
  if (!id) return null;
  if (Array.isArray(options.zombies)) {
    const hit = options.zombies.find((z) => z && z.id === id);
    if (hit) return hit;
  }
  if (options.zombieManager && typeof options.zombieManager.getZombie === 'function') {
    const hit = options.zombieManager.getZombie(id);
    if (hit) return hit;
  }
  const lookup = world ? zombieLookupByWorld.get(world) : null;
  if (lookup) {
    const list = lookup();
    if (Array.isArray(list)) return list.find((z) => z && z.id === id) || null;
  }
  return null;
}

// === ATTACK ===
export function attack(body, world, zombieId, config = null, options = {}) {
  if (!body || body.dead || body.hp <= 0) return { ok: false, reason: 'attacker_dead' };
  const zombie = resolveZombieTarget(world, zombieId, options);
  if (!zombie || zombie.dead || zombie.hp <= 0) return { ok: false, reason: 'target_dead' };

  if ((Number(body.attackCooldownSec) || 0) > 0) {
    return { ok: false, reason: 'cooldown' };
  }

  const reqWeapon = options.weapon !== undefined ? options.weapon : (body.heldItem || 'fists');
  if (reqWeapon === null || reqWeapon === '') return { ok: false, reason: 'no_weapon' };
  if (reqWeapon !== 'fists' && !body.hasItem(reqWeapon, 1)) {
    return { ok: false, reason: 'no_weapon' };
  }

  const spec = getWeaponSpec(reqWeapon, config);
  if (!spec) return { ok: false, reason: 'no_weapon' };

  const isGun = Boolean(spec.ammo);
  if (isGun && !body.hasItem(spec.ammo, 1)) {
    return { ok: false, reason: 'no_ammo', weapon: spec.id };
  }

  const dist = Math.hypot(zombie.x - body.x, zombie.z - body.z);
  if (dist > spec.rangeM) {
    return { ok: false, reason: 'out_of_range', dist, rangeM: spec.rangeM, weapon: spec.id };
  }

  const perc = options.perc || world;
  if (perc && typeof perc.hasLineOfSight === 'function') {
    const clear = perc.hasLineOfSight({ x: body.x, z: body.z }, { x: zombie.x, z: zombie.z });
    if (!clear) return { ok: false, reason: 'no_los', weapon: spec.id };
  }

  body.facePoint(zombie.x, zombie.z);
  body.attackCooldownSec = spec.cooldownSec;
  body.lastAttackSeq = (Number(body.lastAttackSeq) || 0) + 1;
  body.lastAttackWeapon = spec.id;

  let ammoUsed = 0;
  if (isGun) {
    const removed = body.removeItem(spec.ammo, 1);
    if (!removed.ok) return { ok: false, reason: 'no_ammo', weapon: spec.id };
    ammoUsed = 1;
    if (world && typeof world.emitNoise === 'function') {
      world.emitNoise({ x: body.x, z: body.z, kind: 'gunshot', sourceId: body.id });
    }
  }

  const rng = options.rng || null;
  const didHit = spec.hitChance >= 1 ? true : (rng ? rng.next() < spec.hitChance : true);
  const dmg = didHit ? spec.damage : 0;

  let killed = false;
  if (didHit && dmg > 0) {
    zombie.hp = Math.max(0, Number(zombie.hp) - dmg);
    zombie.lastHitSeq = (Number(zombie.lastHitSeq) || 0) + 1;
    if (zombie.hp <= 0) {
      zombie.dead = true;
      zombie.deathCause = body.id;
      zombie.state = 'DEAD';
      const kStamp = world?.getTime?.();
      zombie.killedAtSec = typeof world?.getGameTimeSec === 'function' ? world.getGameTimeSec() : null;
      zombie.killedStamp = formatClockStamp(kStamp);
      zombie.killedBy = `${body.id} (${spec.id})`;
      if (typeof zombie.clearPath === 'function') zombie.clearPath();
      killed = true;
      const kh = world ? killHookByWorld.get(world) : null; if (kh) kh(body, zombie);
    }
  }

  const botLog = options.botLog || null;
  const stamp = world?.getTime?.();
  if (botLog) {
    botLog.record(stamp, body.id, 'attack', `${zombie.id} ${spec.id} ${didHit ? 'hit' : 'miss'} ${dmg}`, {
      ok: true,
      reason: didHit ? 'hit' : 'miss',
      isGun,
      didHit,
      ammoUsed,
      weapon: spec.id,
      damage: dmg,
    });
    if (killed) {
      botLog.record(stamp, body.id, 'kill', `${zombie.id} ${spec.id}`, {
        ok: true,
        reason: 'killed',
        weapon: spec.id,
      });
    }
  }

  return {
    ok: true,
    reason: didHit ? 'hit' : 'miss',
    hit: didHit,
    damage: dmg,
    weapon: spec.id,
    ammoUsed,
    killed,
    zombieHp: zombie.hp,
  };
}

