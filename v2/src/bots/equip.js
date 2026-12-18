// === EQUIP ===
// Pure survivor weapon & armour selection driven by settings.json -> combat.
// A gun with matching ammo always beats melee; a gun without ammo counts as nothing.
// Zero Three.js, zero DOM, zero window.

export const WEAPON_ITEM_IDS = Object.freeze(['rifle', 'shotgun', 'pistol', 'fire_axe', 'bat']);
export const AMMO_ITEM_IDS = Object.freeze(['rifle_ammo', 'shotgun_ammo', 'pistol_ammo']);
export const ARMOUR_ITEM_IDS = Object.freeze(['military_armour', 'police_vest']);
export const COMBAT_LOOT_ITEMS = Object.freeze([
  ...WEAPON_ITEM_IDS,
  'grenade',
  ...AMMO_ITEM_IDS,
  ...ARMOUR_ITEM_IDS,
]);

const DEFAULT_WEAPONS = Object.freeze({
  fists: { damage: 8, cooldownSec: 1.0, rangeM: 1.4, hitChance: 1.0, ammo: null },
  bat: { damage: 25, cooldownSec: 1.0, rangeM: 1.4, hitChance: 1.0, ammo: null },
  fire_axe: { damage: 50, cooldownSec: 1.3, rangeM: 1.4, hitChance: 1.0, ammo: null },
  pistol: { damage: 35, cooldownSec: 0.6, rangeM: 25, hitChance: 0.7, ammo: 'pistol_ammo' },
  shotgun: { damage: 70, cooldownSec: 1.2, rangeM: 10, hitChance: 0.85, ammo: 'shotgun_ammo' },
  rifle: { damage: 60, cooldownSec: 1.0, rangeM: 45, hitChance: 0.8, ammo: 'rifle_ammo' },
});

const DEFAULT_ARMOUR = Object.freeze({
  police_vest: 0.3,
  military_armour: 0.5,
});

export function getWeaponsTable(config = null) {
  return config?.combat?.weapons || DEFAULT_WEAPONS;
}

export function isGunWeapon(weaponId, config = null) {
  const spec = getWeaponsTable(config)[weaponId];
  return Boolean(spec && spec.ammo);
}

export function getBestWeaponId(body, config = null) {
  if (!body || typeof body.hasItem !== 'function') return null;
  const weapons = getWeaponsTable(config);
  let bestId = null;
  let bestScore = -1;

  for (const [id, spec] of Object.entries(weapons)) {
    if (id === 'fists' || !spec) continue;
    if (!body.hasItem(id, 1)) continue;
    if (spec.ammo && !body.hasItem(spec.ammo, 1)) continue;
    const isGun = Boolean(spec.ammo);
    const dmg = Number(spec.damage ?? 0);
    const hit = Number(spec.hitChance ?? 1);
    const rngBonus = isGun ? Math.min(45, Number(spec.rangeM ?? 0)) * 0.4 : 0;
    const score = (isGun ? 1000 : 0) + dmg * hit + rngBonus;
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId;
}

export function hasUsableWeapon(body, config = null) {
  return getBestWeaponId(body, config) !== null || Boolean(body && typeof body.hasItem === 'function' && body.hasItem('grenade', 1));
}

export function hasGunWithAmmo(body, config = null) {
  const best = getBestWeaponId(body, config);
  return Boolean(best && isGunWeapon(best, config));
}

export function getArmourReduction(body, config = null) {
  if (!body || typeof body.hasItem !== 'function') return 0;
  const table = config?.combat?.armour || DEFAULT_ARMOUR;
  let best = 0;
  for (const [itemId, share] of Object.entries(table)) {
    const val = Math.max(0, Math.min(0.95, Number(share) || 0));
    if (val > best && body.hasItem(itemId, 1)) best = val;
  }
  return best;
}

// === EQUIP_BEST ===
export function equipBest(body, config = null, { botLog = null, world = null } = {}) {
  if (!body) return null;
  const prev = body.heldItem || null;
  const next = getBestWeaponId(body, config);
  body.heldItem = next;
  if (next !== prev && botLog) {
    botLog.record(world?.getTime?.(), body.id, 'equip', next || 'none', { ok: true, reason: 'equipped' });
  }
  return next;
}
