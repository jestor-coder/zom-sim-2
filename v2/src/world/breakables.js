// === BREAKABLES ===
// Pure initializer for breakable windows, doors, and furniture from settings.json -> breakables.
// Walls, trees, and vehicles are NOT breakable (trees use chop).

import { TAGS } from './tags.js';

export const BREAKABLE_KINDS = Object.freeze(new Set(['window', 'door', 'furniture']));

function cloneContents(list) {
  if (!Array.isArray(list)) return null;
  return list.map((entry) => ({ item: entry.item, qty: entry.qty }));
}

export function isBreakableObject(obj) {
  return Boolean(obj && BREAKABLE_KINDS.has(obj.kind));
}

export function getFurnitureWoodDrop(obj, breakCfg = {}) {
  const furnCfg = breakCfg.furniture || {};
  const fType = obj?.props?.furnitureType || obj?.sizeId || '';
  const byType = furnCfg.byType || {};
  if (Number.isFinite(byType[fType])) return Math.max(1, Math.floor(byType[fType]));
  return Math.max(1, Math.floor(Number(furnCfg.woodDrop) || 2));
}

export function initBreakables(objects, config) {
  const breakCfg = config?.breakables || {};
  const winCfg = breakCfg.window || { hp: 30, state: 'intact', climbDelaySec: 1.2, brokenClimbDelaySec: 0, barricadeHp: 60 };
  const doorCfg = breakCfg.door || { hp: 50, state: 'intact', barricadeHp: 80 };
  const furnCfg = breakCfg.furniture || { hp: 40, state: 'intact', woodDrop: 2, byType: {} };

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
    } else if (obj.kind === 'furniture') {
      const hp = Number(furnCfg.hp) || 40;
      obj.props.hp = hp;
      obj.props.maxHp = hp;
      obj.props.state = obj.props.state || furnCfg.state || 'intact';
      obj.props.broken = obj.props.state === 'broken';
      obj.props.woodDrop = getFurnitureWoodDrop(obj, breakCfg);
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
