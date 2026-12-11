// === BREAKABLES ===
// Pure initializer for breakable windows, doors, and furniture from settings.json -> breakables,
// plus the locked v2 22-item chart allowlist. Walls, trees, and vehicles are NOT breakable.

import { TAGS } from './tags.js';
import { createRng } from '../core/rng.js';

export const BREAKABLE_KINDS = Object.freeze(new Set(['window', 'door', 'furniture', 'fence_segment']));

export const APPROVED_ITEM_IDS = Object.freeze([
  'food',
  'water_bottle',
  'empty_bottle',
  'bandage',
  'antibiotics',
  'flashlight',
  'flare',
  'backpack',
  'police_vest',
  'military_armour',
  'bat',
  'fire_axe',
  'pistol',
  'shotgun',
  'rifle',
  'grenade',
  'pistol_ammo',
  'shotgun_ammo',
  'rifle_ammo',
  'wood',
  'concrete',
  'steel',
]);

export const APPROVED_ITEM_SET = Object.freeze(new Set(APPROVED_ITEM_IDS));

function cloneContents(list) {
  if (!Array.isArray(list)) return null;
  return list.map((entry) => ({ item: entry.item, qty: entry.qty }));
}

export function isBreakableObject(obj) {
  return Boolean(obj && BREAKABLE_KINDS.has(obj.kind));
}

export function getFurnitureBreakDrop(obj, breakCfg = {}) {
  const furnCfg = breakCfg.furniture || {};
  const fType = obj?.props?.furnitureType || obj?.sizeId || '';
  const entry = furnCfg.byType ? furnCfg.byType[fType] : null;
  const fallbackItem = furnCfg.dropItem === 'steel' ? 'steel' : 'wood';
  const fallbackQty = Math.max(1, Math.floor(Number(furnCfg.woodDrop) || 2));

  if (entry && typeof entry === 'object') {
    const item = entry.item === 'steel' ? 'steel' : 'wood';
    const qty = Math.max(1, Math.floor(Number(entry.qty) || fallbackQty));
    return { item, qty };
  }
  if (Number.isFinite(entry)) {
    return { item: fallbackItem, qty: Math.max(1, Math.floor(entry)) };
  }
  return { item: fallbackItem, qty: fallbackQty };
}

export function initBreakables(objects, config, rng = null) {
  const closedDoorChance = Math.max(0, Math.min(1, Number(config?.world?.doorsClosedAtStart ?? 0.5)));
  const doorRng = rng && typeof rng.fork === 'function'
    ? rng.fork('doors_start')
    : createRng(Number(config?.seedDefault) || 1337);
  const breakCfg = config?.breakables || {};
  const winCfg = breakCfg.window || { hp: 30, state: 'intact', climbDelaySec: 1.2, brokenClimbDelaySec: 0, barricadeHp: 60 };
  const doorCfg = breakCfg.door || { hp: 50, state: 'intact', barricadeHp: 80 };
  const furnCfg = breakCfg.furniture || { hp: 40, state: 'intact', dropItem: 'wood', woodDrop: 2, byType: {} };

  for (const obj of objects) {
    if (!BREAKABLE_KINDS.has(obj.kind)) continue;
    if (!obj.props) obj.props = {};
    if (!obj.tags.includes(TAGS.BREAKABLE)) obj.tags.push(TAGS.BREAKABLE);

    if (obj.kind === 'window') {
      const hp = Number(winCfg.hp) || 30;
      const state = obj.props.state || winCfg.state || 'intact';
      obj.props.hp = hp;
      obj.props.maxHp = hp;
      obj.props.state = state;
      obj.props.climbDelaySec = state === 'broken'
        ? (Number(winCfg.brokenClimbDelaySec) || 0)
        : (Number(winCfg.climbDelaySec) || 1.2);
      obj.props.barricadeHp = 0;
    } else if (obj.kind === 'door') {
      const hp = Number(doorCfg.hp) || 50;
      obj.props.hp = hp;
      obj.props.maxHp = hp;
      obj.props.state = obj.props.state || doorCfg.state || 'intact';
      obj.props.boarded = Boolean(obj.props.boarded);
      obj.props.barricadeHp = 0;
      if (!obj.props.locked && obj.props.state === 'intact' && closedDoorChance > 0) {
        if (doorRng.next() < closedDoorChance) {
          if (!obj.tags.includes(TAGS.BLOCKS_MOVE)) obj.tags.push(TAGS.BLOCKS_MOVE);
          obj.tags = obj.tags.filter((t) => t !== 'door_open');
        }
      }
    } else if (obj.kind === 'furniture') {
      const hp = Number(furnCfg.hp) || 40;
      const drop = getFurnitureBreakDrop(obj, breakCfg);
      obj.props.hp = hp;
      obj.props.maxHp = hp;
      obj.props.state = obj.props.state || furnCfg.state || 'intact';
      obj.props.broken = obj.props.state === 'broken';
      obj.props.dropItem = drop.item;
      obj.props.dropQty = drop.qty;
      obj.props.woodDrop = drop.item === 'wood' ? drop.qty : 0;
    }

    obj.props._initialBreakable = {
      hp: obj.props.hp,
      maxHp: obj.props.maxHp,
      state: obj.props.state,
      glass: obj.props.glass ?? null,
      boarded: Boolean(obj.props.boarded),
      locked: Boolean(obj.props.locked),
      broken: Boolean(obj.props.broken),
      climbDelaySec: obj.props.climbDelaySec ?? null,
      contents: cloneContents(obj.props.contents),
    };
  }
}
