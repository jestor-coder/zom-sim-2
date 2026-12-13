// === ITEM_VALUE ===
// Pure data-driven item valuation, day-phase multipliers, weapon upgrade gaps,
// inventory swap selection, and Layer 4 trade readiness (keepOrGive).
// Every number comes from settings.json -> values. Zero Three.js, zero DOM, zero window.

import { DEFAULT_SETTINGS } from '../core/config.js';
import { TAGS, computePerimeterLayout } from '../world/worldIndex.js';
import { WEAPON_ITEM_IDS, AMMO_ITEM_IDS, ARMOUR_ITEM_IDS, getWeaponsTable, hasUsableWeapon } from './equip.js';

const AMMO_TO_GUN = Object.freeze({
  pistol_ammo: 'pistol',
  shotgun_ammo: 'shotgun',
  rifle_ammo: 'rifle',
});
const WEAPON_SET = new Set(WEAPON_ITEM_IDS);
const AMMO_SET = new Set(AMMO_ITEM_IDS);
const ARMOUR_SET = new Set(ARMOUR_ITEM_IDS);
const BUILD_SET = new Set(['wood', 'concrete', 'steel']);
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
    waterZombieSafeTiles: Math.max(1, Number(v.waterZombieSafeTiles ?? def.waterZombieSafeTiles ?? 10)),
    drinkDirectFromSource: v.drinkDirectFromSource !== undefined ? Boolean(v.drinkDirectFromSource) : Boolean(def.drinkDirectFromSource ?? true),
    drinkDirectThirst: Math.max(5, Number(v.drinkDirectThirst ?? def.drinkDirectThirst ?? 40)),
    upgradeMaxFails: Math.max(1, Math.floor(Number(v.upgradeMaxFails ?? def.upgradeMaxFails ?? 2))),
    upgradeTargetMaxGameSec: Math.max(60, Number(v.upgradeTargetMaxGameSec ?? def.upgradeTargetMaxGameSec ?? 18000)),
    nearbyTilesFromBase: Math.max(1, Number(v.nearbyTilesFromBase ?? def.nearbyTilesFromBase ?? 25)),
    movingOneShotMaxSec: Math.max(0.1, Number(v.movingOneShotMaxSec ?? def.movingOneShotMaxSec ?? 0.5)),
    phases: {
      settle: { ...def.phases.settle, ...(v.phases?.settle || {}) },
      upgrade: { ...def.phases.upgrade, ...(v.phases?.upgrade || {}) },
      expand: { ...def.phases.expand, ...(v.phases?.expand || {}) },
    },
    placeRep: v.placeRep && typeof v.placeRep === 'object' ? v.placeRep : def.placeRep,
  };
}

// === DAY_PHASE ===
export function getDayPhase(dayOrClock = 1, config = null) {
  const vc = resolveValuesConfig(config);
  let day = 1;
  if (typeof dayOrClock === 'number' && Number.isFinite(dayOrClock)) {
    day = Math.max(1, Math.floor(dayOrClock));
  } else if (dayOrClock && typeof dayOrClock.getTime === 'function') {
    day = Math.max(1, Math.floor(Number(dayOrClock.getTime()?.day ?? 1)));
  } else if (dayOrClock && Number.isFinite(dayOrClock.day)) {
    day = Math.max(1, Math.floor(Number(dayOrClock.day)));
  }
  const settleMax = Number(vc.phases.settle?.maxDay ?? 2);
  const upgradeMax = Number(vc.phases.upgrade?.maxDay ?? 5);
  if (day <= settleMax) return { name: 'settle', day, cfg: vc.phases.settle };
  if (day <= upgradeMax) return { name: 'upgrade', day, cfg: vc.phases.upgrade };
  return { name: 'expand', day, cfg: vc.phases.expand };
}

// === PROGRESS_PHASE (replaces calendar phase in Tier 5; getDayPhase kept for compatibility) ===
export function getProgressPhase(body, world, config = null) {
  const vc = resolveValuesConfig(config);
  const donePct = Number(config?.projects?.secureHomeDonePct ?? 0.8);
  let homeSecured = true;
  if (body?.memory && world) {
    const homeMem = body.memory.recall('building', body).find((e) => world.getObject(e.id)?.tags?.includes(TAGS.HOME_BASE));
    const home = homeMem ? world.getObject(homeMem.id) : null;
    if (home) {
      const { fences, gates } = computePerimeterLayout(world, home.id);
      let built = 0; let total = 0;
      for (const pt of [...fences, ...gates]) {
        const objs = world.objectAt(pt.tx, pt.tz);
        if (objs.some((o) => o.kind === 'fence_segment' && !o.props?.broken)) { built += 1; total += 1; }
        else if (world.isWalkable(pt.tx, pt.tz) || objs.some((o) => o.kind === 'tree')) total += 1;
      }
      const wIds = home.props?.windowIds || [];
      const bWin = wIds.filter((id) => { const w = world.getObject(id); return w && (w.props?.boarded || w.props?.state === 'barricaded'); }).length;
      homeSecured = (0.1 + 0.3 * (wIds.length ? bWin / wIds.length : 1) + 0.6 * (total ? built / total : 1)) >= donePct;
    }
  }
  if (!homeSecured) return { name: 'settle', essential: 'secureHome', cfg: vc.phases.settle };
  if (!hasUsableWeapon(body, config)) return { name: 'weapon', essential: 'weapon', cfg: vc.phases.settle };
  const hRate = Math.max(0.5, Number(config?.needs?.hungerPerGameHour ?? 2)) * 24;
  const tRate = Math.max(0.5, Number(config?.needs?.thirstPerGameHour ?? 6)) * 24;
  const foodDays = ((body?.countItem?.('food') || 0) * 35 + Number(body?.hunger ?? 50)) / hRate;
  const waterDays = ((body?.countItem?.('water_bottle') || 0) * 40 + Number(body?.thirst ?? 50)) / tRate;
  if (foodDays < 1.0 || waterDays < 0.75) return { name: 'stock', essential: 'stock', cfg: vc.phases.upgrade };
  if (bestWeaponValue(body, config) < 6) return { name: 'upgrade', essential: 'gearUpgrade', cfg: vc.phases.upgrade };
  return { name: 'expand', essential: 'explore', cfg: vc.phases.expand };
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
    const sick = Boolean(ctx?.sick || body?.sick);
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

function getPhaseMult(itemId, config, ctx) {
  if (ctx?.ignorePhase) return 1.0;
  const phase = ctx?.phase && typeof ctx.phase === 'object'
    ? ctx.phase
    : getDayPhase(ctx?.day ?? ctx?.clock ?? 1, config);
  const p = phase.cfg || {};
  if (WEAPON_SET.has(itemId) || AMMO_SET.has(itemId) || ARMOUR_SET.has(itemId) || itemId === 'grenade') {
    return Number(p.weaponMult ?? 1.0);
  }
  if (itemId === 'food' || itemId === 'water_bottle') return Number(p.foodWaterMult ?? 1.0);
  if (BUILD_SET.has(itemId)) return Number(p.barricadeWoodFenceMult ?? 1.0);
  return 1.0;
}

// === VALUE_NOW ===
export function valueNow(body, itemId, ctx = {}) {
  const config = ctx?.config || null;
  return round2(
    getItemBaseValue(body, itemId, config, ctx) *
    getNeedMult(body, itemId, config, ctx) *
    getOwnMult(body, itemId, config, ctx) *
    getPhaseMult(itemId, config, ctx)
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

  let lowestItem = null;
  let lowestVal = Infinity;
  for (const slot of inv) {
    if (!slot || !slot.item || slot.qty <= 0 || slot.item === candidateItemId) continue;
    if (slot.item === bestWpn.id && body.countItem(slot.item) <= 1) {
      if (!(WEAPON_SET.has(candidateItemId) && upgradeGap(body, candidateItemId, config, ctx) > 0)) continue;
    }
    if (slot.item === 'water_bottle' && body.countItem('water_bottle') <= vc.waterKeepMin) continue;
    if (slot.item === 'food' && body.countItem('food') <= 1 && candidateItemId !== 'food') continue;
    if (slot.item === 'empty_bottle' && body.countItem('empty_bottle') <= 1 && !body.hasItem('water_bottle', 1) && candidateItemId !== 'water_bottle') {
      continue;
    }
    const v = valueNow(body, slot.item, { ...ctx, config, evaluatingCarried: true });
    if (v < lowestVal) { lowestVal = v; lowestItem = slot.item; }
  }
  if (!lowestItem || candVal <= lowestVal) return null;
  return { dropItem: lowestItem, dropVal: lowestVal, candVal };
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
