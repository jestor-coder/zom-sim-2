// === ITEM_VALUE ===
// Pure data-driven item valuation, weapon upgrade gaps, inventory swap selection,
// and Layer 4 trade readiness (keepOrGive). Numbers come from settings.json -> values.
// Day phases (L3) and progress phase stubs (L4) deleted. Zero Three.js, zero DOM, zero window.

import { DEFAULT_SETTINGS } from '../core/config.js';
import { WEAPON_ITEM_IDS, AMMO_ITEM_IDS, getWeaponsTable } from './equip.js';

const AMMO_TO_GUN = Object.freeze({
  pistol_ammo: 'pistol',
  shotgun_ammo: 'shotgun',
  rifle_ammo: 'rifle',
});
const WEAPON_SET = new Set(WEAPON_ITEM_IDS);
const AMMO_SET = new Set(AMMO_ITEM_IDS);
const MEDICAL_SET = new Set(['bandage', 'antibiotics']);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

export function resolveValuesConfig(config = null) {
  const def = DEFAULT_SETTINGS.values;
  const v = config?.values || {};
  return {
    base: { ...def.base, ...(v.base || {}) },
    unknownBase: Number(v.unknownBase ?? def.unknownBase ?? 1),
    ammoMatchBase: Number(v.ammoMatchBase ?? def.ammoMatchBase ?? 4),
    ammoNoGunBase: Number(v.ammoNoGunBase ?? def.ammoNoGunBase ?? 1),
    gunNoAmmoMult: Number(v.gunNoAmmoMult ?? def.gunNoAmmoMult ?? 0.5),
    needMaxMult: Math.max(1, Number(v.needMaxMult ?? def.needMaxMult ?? 2.0)),
    medicalNeedMult: Math.max(1, Number(v.medicalNeedMult ?? def.medicalNeedMult ?? 2.0)),
    injuryNeedThreshold: Number(v.injuryNeedThreshold ?? def.injuryNeedThreshold ?? 20),
    ownMult: Array.isArray(v.ownMult) && v.ownMult.length >= 3 ? v.ownMult.map(Number) : def.ownMult,
    upgradeGapMin: Number(v.upgradeGapMin ?? def.upgradeGapMin ?? 3),
    upgradeGoalBaseScore: Number(v.upgradeGoalBaseScore ?? def.upgradeGoalBaseScore ?? 32),
    upgradeGoalPerGap: Number(v.upgradeGoalPerGap ?? def.upgradeGoalPerGap ?? 2),
    upgradeDistPenaltyPerTile: Number(v.upgradeDistPenaltyPerTile ?? def.upgradeDistPenaltyPerTile ?? 0.08),
    foodRepWeight: Number(v.foodRepWeight ?? def.foodRepWeight ?? 2.5),
    foodMenuTopK: Math.max(1, Math.floor(Number(v.foodMenuTopK ?? def.foodMenuTopK ?? 3))),
    lookAroundSafeM: Math.max(1, Number(v.lookAroundSafeM ?? def.lookAroundSafeM ?? 8)),
    lookAroundMaxContainers: Math.max(1, Math.floor(Number(v.lookAroundMaxContainers ?? def.lookAroundMaxContainers ?? 4))),
    lookAroundMaxGameSec: Math.max(30, Number(v.lookAroundMaxGameSec ?? def.lookAroundMaxGameSec ?? 5400)),
    lookAroundGoalScore: Number(v.lookAroundGoalScore ?? def.lookAroundGoalScore ?? 38),
    gearTripMaxContainers: Math.max(1, Math.floor(Number(v.gearTripMaxContainers ?? def.gearTripMaxContainers ?? 6))),
    gearTripMaxGameSec: Math.max(60, Number(v.gearTripMaxGameSec ?? def.gearTripMaxGameSec ?? 7200)),
    gearTripGoalScore: Number(v.gearTripGoalScore ?? def.gearTripGoalScore ?? 48),
    nightNoNewLoot: v.nightNoNewLoot !== undefined ? Boolean(v.nightNoNewLoot) : Boolean(def.nightNoNewLoot ?? true),
    waterCarryMax: Math.max(0, Math.floor(Number(v.waterCarryMax ?? def.waterCarryMax ?? 4))),
    waterKeepMin: Math.max(0, Math.floor(Number(v.waterKeepMin ?? def.waterKeepMin ?? 2))),
    drinkDirectFromSource: v.drinkDirectFromSource !== undefined ? Boolean(v.drinkDirectFromSource) : Boolean(def.drinkDirectFromSource ?? true),
    drinkDirectThirst: Math.max(5, Number(v.drinkDirectThirst ?? def.drinkDirectThirst ?? 40)),
    upgradeTargetMaxGameSec: Math.max(60, Number(v.upgradeTargetMaxGameSec ?? def.upgradeTargetMaxGameSec ?? 43200)),
    nearbyTilesFromBase: Math.max(1, Number(v.nearbyTilesFromBase ?? def.nearbyTilesFromBase ?? 25)),
    movingOneShotMaxSec: Math.max(0.1, Number(v.movingOneShotMaxSec ?? def.movingOneShotMaxSec ?? 0.5)),
    placeRep: v.placeRep && typeof v.placeRep === 'object' ? v.placeRep : def.placeRep,
  };
}

function hasAmmoForGun(body, gunId, config, ctx = null) {
  const spec = getWeaponsTable(config)[gunId];
  if (!spec || !spec.ammo) return true;
  if (ctx?.assumeAmmo === true) return true;
  if (ctx?.assumeAmmo === false) return false;
  if (body && typeof body.hasItem === 'function' && body.hasItem(spec.ammo, 1)) return true;
  if (Array.isArray(ctx?.containerContents) && ctx.containerContents.some((c) => c?.item === spec.ammo && c.qty > 0)) return true;
  return false;
}

export function getItemBaseValue(body, itemId, config = null, ctx = null) {
  const vc = resolveValuesConfig(config);
  const id = String(itemId || '');
  if (AMMO_SET.has(id)) {
    const gunId = AMMO_TO_GUN[id];
    const hasGun = Boolean(
      (body && typeof body.hasItem === 'function' && body.hasItem(gunId, 1)) ||
      (Array.isArray(ctx?.containerContents) && ctx.containerContents.some((c) => c?.item === gunId && c.qty > 0))
    );
    return hasGun ? vc.ammoMatchBase : vc.ammoNoGunBase;
  }
  const raw = Number.isFinite(vc.base[id]) ? Number(vc.base[id]) : vc.unknownBase;
  const spec = getWeaponsTable(config)[id];
  if (spec && spec.ammo && !hasAmmoForGun(body, id, config, ctx)) return raw * vc.gunNoAmmoMult;
  return raw;
}

function getNeedMult(body, itemId, config, ctx) {
  const vc = resolveValuesConfig(config);
  const lowAt = Number(config?.needs?.lowAt ?? 30);
  const critAt = Number(config?.needs?.criticalAt ?? 10);
  const span = Math.max(1, lowAt - critAt);

  if (itemId === 'food') {
    const h = Number(ctx?.hunger ?? body?.hunger ?? 100);
    if (h >= lowAt) return 1.0;
    return 1.0 + (vc.needMaxMult - 1.0) * clamp((lowAt - h) / span, 0, 1);
  }
  if (itemId === 'water_bottle' || itemId === 'empty_bottle') {
    const th = Number(ctx?.thirst ?? body?.thirst ?? 100);
    if (th >= lowAt) return 1.0;
    const scale = itemId === 'water_bottle' ? 1.0 : 0.6;
    return 1.0 + (vc.needMaxMult - 1.0) * clamp((lowAt - th) / span, 0, 1) * scale;
  }
  if (MEDICAL_SET.has(itemId)) {
    const maxHp = Math.max(1, Number(body?.maxHp ?? 100));
    const hp = clamp(Number(ctx?.hp ?? body?.hp ?? maxHp), 0, maxHp);
    const injury = 100 - (hp * 100) / maxHp;
    const sick = Boolean(ctx?.sick || body?.sick || body?.infected);
    return (sick || injury >= vc.injuryNeedThreshold) ? vc.medicalNeedMult : 1.0;
  }
  return 1.0;
}

function getOwnMult(body, itemId, config, ctx) {
  const vc = resolveValuesConfig(config);
  const owned = Number.isFinite(ctx?.ownedCount)
    ? Math.max(0, Math.floor(ctx.ownedCount))
    : (body && typeof body.countItem === 'function' ? body.countItem(itemId) : 0);
  const idx = ctx?.evaluatingCarried ? Math.max(0, owned - 1) : owned;
  const table = vc.ownMult;
  return Number(table[Math.min(idx, table.length - 1)] ?? 0.3);
}

// === VALUE_NOW ===
export function valueNow(body, itemId, ctx = {}) {
  const config = ctx?.config || null;
  return round2(
    getItemBaseValue(body, itemId, config, ctx) *
    getNeedMult(body, itemId, config, ctx) *
    getOwnMult(body, itemId, config, ctx)
  );
}

// === BEST_WEAPON_VALUE & UPGRADE_GAP ===
export function bestWeaponInfo(body, config = null) {
  const vc = resolveValuesConfig(config);
  let bestId = 'fists';
  let bestVal = Number(vc.base.fists ?? 0);
  if (!body || typeof body.hasItem !== 'function') return { id: bestId, value: bestVal };
  for (const wId of WEAPON_ITEM_IDS) {
    if (!body.hasItem(wId, 1)) continue;
    const val = getItemBaseValue(body, wId, config, null);
    if (val > bestVal) { bestVal = val; bestId = wId; }
  }
  return { id: bestId, value: round2(bestVal) };
}

export function bestWeaponValue(body, config = null) {
  return bestWeaponInfo(body, config).value;
}

export function upgradeGap(body, candidateItemId, config = null, ctx = null) {
  return round2(getItemBaseValue(body, candidateItemId, config, ctx) - bestWeaponValue(body, config));
}

// === KEEP_OR_GIVE (pure Layer 4 trade helper — not wired to gameplay yet) ===
export function keepOrGive(body, itemId, askerNeedValue, likeBonus = 0, ctx = {}) {
  if (!body || typeof body.hasItem !== 'function' || !body.hasItem(itemId, 1)) return false;
  const myVal = valueNow(body, itemId, { ...ctx, evaluatingCarried: true });
  return Number(askerNeedValue) > (myVal - Number(likeBonus || 0));
}

// === PICK_LOWEST_VALUE_DROP (data-driven inventory swap when pack is full) ===
export function pickLowestValueDrop(body, candidateItemId, config = null, ctx = {}) {
  if (!body || typeof body.canAddItem !== 'function' || body.canAddItem(candidateItemId, 1)) return null;
  const candVal = valueNow(body, candidateItemId, { ...ctx, config, evaluatingCarried: false });
  const vc = resolveValuesConfig(config);
  const bestWpn = bestWeaponInfo(body, config);
  const inv = typeof body.getInventory === 'function' ? body.getInventory() : (body.inventory || []);

  const pickFrom = (onlySingle) => {
    let lowestItem = null, lowestVal = Infinity;
    for (const slot of inv) {
      if (!slot || !slot.item || slot.qty <= 0 || slot.item === candidateItemId) continue;
      if (onlySingle && slot.qty > 1) continue;
      if (slot.item === 'backpack') continue;
      if (AMMO_SET.has(slot.item) && body.hasItem(AMMO_TO_GUN[slot.item], 1)) continue;
      if (slot.item === 'antibiotics' && (body.infected || body.countItem('antibiotics') <= 1)) continue;
      if (slot.item === bestWpn.id && body.countItem(slot.item) <= 1) {
        if (!(WEAPON_SET.has(candidateItemId) && upgradeGap(body, candidateItemId, config, ctx) > 0)) continue;
      }
      if (slot.item === 'water_bottle' && body.countItem('water_bottle') <= vc.waterKeepMin) continue;
      if (slot.item === 'food' && body.countItem('food') <= 1 && candidateItemId !== 'food') continue;
      if (slot.item === 'empty_bottle' && body.countItem('empty_bottle') <= 1 && !body.hasItem('water_bottle', 1) && candidateItemId !== 'water_bottle') continue;
      const v = valueNow(body, slot.item, { ...ctx, config, evaluatingCarried: true });
      if (v < lowestVal) { lowestVal = v; lowestItem = slot.item; }
    }
    return lowestItem && candVal > lowestVal ? { dropItem: lowestItem, dropVal: lowestVal, candVal } : null;
  };
  return pickFrom(true) || pickFrom(false);
}

export function mostValuableCarried(body, config = null, ctx = {}) {
  const inv = typeof body?.getInventory === 'function' ? body.getInventory() : (body?.inventory || []);
  let best = null;
  for (const slot of inv) {
    if (!slot || !slot.item || slot.qty <= 0) continue;
    const val = valueNow(body, slot.item, { ...ctx, config, evaluatingCarried: true });
    if (!best || val > best.value) best = { item: slot.item, qty: slot.qty, value: val };
  }
  return best;
}
