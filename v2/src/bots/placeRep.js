// === PLACE_REPUTATION ===
// Pure local town reputation knowledge, weapon upgrade target finder, food-place fallback,
// and one-line AI observation values summary. Strictly reads settings.values & body.memory.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import {
  resolveValuesConfig, getDayPhase, bestWeaponInfo, upgradeGap, mostValuableCarried,
} from './itemValue.js';

const DEFAULT_CAT_REP = Object.freeze({
  police: { weapons: 0.9, ammo: 0.9, armour: 0.6, bestWeapon: 'pistol', tier: 'town' },
  army: { weapons: 0.8, ammo: 0.8, armour: 0.8, bestWeapon: 'rifle', tier: 'army' },
  hospital: { medical: 0.9, water: 0.3, tier: 'town' },
  house: { food: 0.4, weapons: 0.2, tier: 'home' },
  maple_house: { food: 0.4, water: 0.4, weapons: 0.2, tier: 'home' },
  shop: { food: 0.4, water: 0.3, tier: 'town' },
  warehouse: { weapons: 0.4, food: 0.4, tools: 0.6, bestWeapon: 'fire_axe', tier: 'town' },
  civic: { food: 0.2, water: 0.3, tier: 'town' },
});

export function getPlaceRep(buildingId, config = null, bldgObj = null) {
  const vc = resolveValuesConfig(config);
  const id = String(buildingId || '');
  if (id && vc.placeRep && vc.placeRep[id]) return { ...vc.placeRep[id] };
  const cat = String(bldgObj?.props?.category || bldgObj?.sizeId || '').toLowerCase();
  if (cat && DEFAULT_CAT_REP[cat]) return { ...DEFAULT_CAT_REP[cat] };
  return { tier: 'town' };
}

const GEAR_CONTAINER_VALUE = Object.freeze({
  weapon_rack: 10,
  weapon_locker: 9.5,
  ammo_crate: 9,
  locker: 7,
  team_stash: 6,
  medical_cabinet: 5,
  crate: 4.5,
  shelf: 3.5,
  cupboard: 3,
  wardrobe: 2.5,
  fridge: 2,
});

// === SCORE_CONTAINER_FOR_SWEEP ===
export function scoreContainerForSweep(obj, mode = 'gear', config = null) {
  if (!obj) return 0;
  const fType = String(obj.props?.furnitureType || '');
  const bId = obj.props?.buildingId || null;
  const rep = bId ? getPlaceRep(bId, config) : {};
  if (mode === 'food') return getFoodRepForObject(obj, config) * 10;
  const base = Number(GEAR_CONTAINER_VALUE[fType] ?? 2);
  const wBonus = Number(rep.weapons ?? 0) * 3 + Number(rep.ammo ?? 0) * 2 + Number(rep.armour ?? 0);
  return base + wBonus;
}

export function getFoodRepForObject(obj, config = null) {
  if (!obj) return 0.1;
  if (obj.kind === 'vehicle') return 0.15;
  const bId = obj.props?.buildingId || (obj.kind === 'building' ? obj.id : null);
  const rep = bId ? getPlaceRep(bId, config, obj.kind === 'building' ? obj : null) : {};
  let score = Number(rep.food ?? 0.2);
  const fType = String(obj.props?.furnitureType || '');
  if (fType === 'fridge' || obj.tags?.includes('fridge')) score += 0.35;
  else if (fType === 'cupboard' || fType === 'shelf') score += 0.15;
  return score;
}

// === SEED_LOCAL_TOWN_KNOWLEDGE ===
// Survivors are locals: at spawn they know each landmark building's location & reputation,
// NEVER any container or container contents until they look.
export function seedLocalTownKnowledge(body, world, config = null) {
  if (!body?.memory || !world || typeof world.objectsWith !== 'function') return 0;
  let seeded = 0;
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    if (!b || !b.id || !b.pose) continue;
    const ok = body.memory.seed({
      id: b.id,
      kind: 'building',
      x: Number(b.pose.x) || 0,
      z: Number(b.pose.z) || 0,
      state: 'unvisited',
      seenAt: 0,
      rep: getPlaceRep(b.id, config, b),
      swept: false,
      localKnowledge: true,
    });
    if (ok) seeded += 1;
  }
  for (const g of world.objectsWith(TAGS.GARDEN)) {
    if (!g || !g.id || !g.pose) continue;
    if (body.memory.seed({ id: g.id, kind: 'garden_plot', x: Number(g.pose.x) || 0, z: Number(g.pose.z) || 0, state: 'unknown', seenAt: 0, buildingId: g.props?.buildingId || undefined, localKnowledge: true })) seeded += 1;
  }
  return seeded;
}

export function isPlaceAllowedInPhase(rep, phase) {
  const tier = String(rep?.tier || 'town');
  const pCfg = phase?.cfg || {};
  if (tier === 'army') return Boolean(pCfg.allowArmyTrips);
  if (tier === 'town') return Boolean(pCfg.allowTownTrips);
  return true;
}

// === FIND_BEST_UPGRADE_TARGET ===
export function findBestUpgradeTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, getTargetIp, indoorsBuildingId = null, isGuarded = null, progressPhase = null }) {
  if (!body?.memory || !world) return null;
  const vc = resolveValuesConfig(config);
  const phase = progressPhase
    ? { name: progressPhase, cfg: progressPhase === 'expand' ? vc.phases.expand : (progressPhase === 'upgrade' || progressPhase === 'stock' ? vc.phases.upgrade : vc.phases.settle) }
    : getDayPhase(world.getTime?.()?.day ?? 1, config);
  const tileSizeM = Math.max(1, Number(world.getMapInfo?.()?.tileSizeM ?? 2));
  const isUpgradeDropped = (id) => Boolean(
    !id || state?.upgradeDone?.[id] ||
    Number(state?.upgradeFails?.[id] || 0) >= vc.upgradeMaxFails ||
    Number(state?.upgradeWalkSec?.[id] || 0) >= vc.upgradeTargetMaxGameSec
  );
  const candidates = [];

  for (const entry of body.memory.recall(null, body)) {
    if (!entry.searched || !Array.isArray(entry.contents) || !entry.contents.length) continue;
    if ((isBlacklisted && isBlacklisted(entry.id)) || isUpgradeDropped(entry.id)) continue;
    if (entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (!ip || (isGuarded && isGuarded(ip)) || !isReachable(world, curTile, ip)) continue;

    for (const itemRec of entry.contents) {
      if (!itemRec || !itemRec.item || itemRec.qty <= 0) continue;
      const rawGap = upgradeGap(body, itemRec.item, config, { containerContents: entry.contents });
      if (rawGap < vc.upgradeGapMin) continue;
      const distTiles = Math.hypot(entry.x - body.x, entry.z - body.z) / tileSizeM;
      const weightedGap = rawGap * Number(phase.cfg.weaponMult ?? 1.0);
      const rank = weightedGap - distTiles * vc.upgradeDistPenaltyPerTile;
      const score = Math.min(48, (vc.upgradeGoalBaseScore + rawGap * vc.upgradeGoalPerGap) * Number(phase.cfg.weaponMult ?? 1.0));
      candidates.push({ id: entry.id, ip, plan: 'gear_search', weaponId: itemRec.item, rawGap, weightedGap, rank, score });
    }
  }

  for (const bEntry of body.memory.recall('building', body)) {
    if (indoorsBuildingId && bEntry.id === indoorsBuildingId) continue;
    if (bEntry.swept || bEntry.state === 'swept' || state?.sweptBuildings?.[bEntry.id]) continue;
    if ((isBlacklisted && isBlacklisted(bEntry.id)) || isUpgradeDropped(bEntry.id)) continue;
    const bObj = world.getObject(bEntry.id);
    if (!bObj || bObj.props?.locked === true) continue;
    const rep = bEntry.rep || getPlaceRep(bEntry.id, config, bObj);
    if (!rep || !rep.bestWeapon || !(Number(rep.weapons) > 0)) continue;
    if (!isPlaceAllowedInPhase(rep, phase)) continue;

    const rawGap = upgradeGap(body, rep.bestWeapon, config, { assumeAmmo: true });
    if (rawGap <= 0) continue;
    const weightedGap = rawGap * Number(rep.weapons) * Number(phase.cfg.weaponMult ?? 1.0);
    if (weightedGap < vc.upgradeGapMin) continue;

    let entryIp = null;
    for (const d of (bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const candIp = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if ((!isGuarded || !isGuarded(candIp)) && isReachable(world, curTile, candIp)) { entryIp = candIp; break; }
    }
    if (!entryIp) continue;

    const distTiles = Math.hypot(bEntry.x - body.x, bEntry.z - body.z) / tileSizeM;
    const tierPenalty = rep.tier === 'army' ? 1.5 : 0;
    const rank = weightedGap - distTiles * vc.upgradeDistPenaltyPerTile - tierPenalty;
    const score = Math.min(48, (vc.upgradeGoalBaseScore + rawGap * vc.upgradeGoalPerGap) * Number(phase.cfg.weaponMult ?? 1.0));
    candidates.push({ id: bEntry.id, ip: entryIp, plan: 'gear_enter', weaponId: rep.bestWeapon, rawGap, weightedGap, rank, score });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.rank - a.rank);
  return candidates[0];
}

// === FIND_FOOD_PLACE_TARGET ===
export function findFoodPlaceTarget(body, world, curTile, config, isBlacklisted, state, { isReachable, indoorsBuildingId = null, isGuarded = null }) {
  if (!body?.memory || !world) return null;
  const tileSizeM = Math.max(1, Number(world.getMapInfo?.()?.tileSizeM ?? 2));
  const cands = [];
  for (const bEntry of body.memory.recall('building', body)) {
    if (indoorsBuildingId && bEntry.id === indoorsBuildingId) continue;
    if (bEntry.swept || bEntry.state === 'swept' || state?.sweptBuildings?.[bEntry.id]) continue;
    if (isBlacklisted && isBlacklisted(bEntry.id)) continue;
    const bObj = world.getObject(bEntry.id);
    if (!bObj || bObj.props?.locked === true) continue;
    const rep = bEntry.rep || getPlaceRep(bEntry.id, config, bObj);
    const foodRep = Math.max(Number(rep?.food ?? 0), Number(rep?.water ?? 0) * 0.6);
    if (foodRep <= 0) continue;
    const distTiles = Math.hypot(bEntry.x - body.x, bEntry.z - body.z) / tileSizeM;
    cands.push({ bEntry, bObj, score: foodRep / (distTiles + 6) });
  }
  cands.sort((a, b) => b.score - a.score);
  for (const c of cands.slice(0, 6)) {
    for (const d of (c.bObj.props?.doors || [])) {
      if (d.locked || !d.insideTile) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.locked || dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if ((!isGuarded || !isGuarded(ip)) && isReachable(world, curTile, ip)) return { id: c.bEntry.id, ip, plan: 'food_enter' };
    }
  }
  return null;
}

// === BUILD_VALUES_SUMMARY_LINE (Section F — ONE line for observe.js) ===
export function buildValuesSummaryLine(body, world, clock, config = null) {
  if (!body) return '';
  const vc = resolveValuesConfig(config);
  const timeInfo = (clock && typeof clock.getTime === 'function')
    ? clock.getTime()
    : (world && typeof world.getTime === 'function' ? world.getTime() : null);
  const phase = getDayPhase(Number(timeInfo?.day ?? 1), config);
  const bestW = bestWeaponInfo(body, config);

  let bestUpg = null;
  if (body.memory) {
    for (const e of body.memory.recall(null, body)) {
      if (e.kind === 'building') {
        if (e.swept || e.state === 'swept') continue;
        const rep = e.rep || getPlaceRep(e.id, config);
        if (!rep?.bestWeapon || !(Number(rep.weapons) > 0)) continue;
        if (rep.tier === 'army' && !phase.cfg.allowArmyTrips) continue;
        const gap = upgradeGap(body, rep.bestWeapon, config, { assumeAmmo: true });
        if (gap < vc.upgradeGapMin) continue;
        const dist = Math.hypot((e.x || 0) - body.x, (e.z || 0) - body.z);
        const rank = gap * Number(rep.weapons) - dist * 0.01;
        if (!bestUpg || rank > bestUpg.rank) bestUpg = { item: rep.bestWeapon, place: e.id, gap: Math.round(gap), rank };
      } else if (e.searched && Array.isArray(e.contents) && e.contents.length) {
        for (const c of e.contents) {
          const gap = upgradeGap(body, c.item, config, { containerContents: e.contents });
          if (gap < vc.upgradeGapMin) continue;
          const dist = Math.hypot((e.x || 0) - body.x, (e.z || 0) - body.z);
          const rank = gap - dist * 0.01;
          if (!bestUpg || rank > bestUpg.rank) bestUpg = { item: c.item, place: e.id, gap: Math.round(gap), rank };
        }
      }
    }
  }

  const top = mostValuableCarried(body, config, { day: phase.day });
  const upgStr = bestUpg ? `${bestUpg.item} @ ${bestUpg.place} (+${bestUpg.gap})` : 'none';
  const topStr = top ? `${top.item} x${top.qty}` : 'none';
  return `values: best weapon ${bestW.id}(${bestW.value}) | best upgrade known: ${upgStr} | most valuable carried: ${topStr} | phase: ${phase.name}`;
}
