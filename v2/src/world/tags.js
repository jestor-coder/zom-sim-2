// === TAGS ===
// Canonical world object tags and pure tag/blocker predicates (no Three.js, no DOM).

export const TAGS = Object.freeze({
  BLOCKS_MOVE: 'blocksMove',
  BLOCKS_SIGHT: 'blocksSight',
  BUILDING: 'building',
  HOME_BASE: 'home_base',
  ENTRANCE: 'entrance',
  CLIMBABLE: 'climbable',
  CHOPPABLE: 'choppable',
  LOOTABLE: 'lootable',
  CONTAINER: 'container',
  WATER_SOURCE: 'water_source',
  LANDING_ZONE: 'landing_zone',
  BREAKABLE: 'breakable',
  ARMY_WALL: 'army_wall',
  ARMY_GATE: 'army_gate',
  ARMY_BUILDING: 'army_building',
  FENCE: 'fence',
  ROOF: 'roof',
  RUG: 'rug',
});

export const BLOCKED_TERRAIN_TYPES = Object.freeze(new Set(['jungle', 'water']));

export const REQUIRED_TAGS_BY_KIND = Object.freeze({
  building: [TAGS.BUILDING, TAGS.BLOCKS_MOVE, TAGS.BLOCKS_SIGHT],
  army_wall: [TAGS.ARMY_WALL, TAGS.BLOCKS_MOVE, TAGS.BREAKABLE],
  army_gate: [TAGS.ARMY_GATE, TAGS.ENTRANCE],
  tree: [TAGS.CHOPPABLE, TAGS.BLOCKS_MOVE],
  vehicle: [TAGS.BLOCKS_MOVE, TAGS.LOOTABLE],
  water_source: [TAGS.WATER_SOURCE],
  landing_zone: [TAGS.LANDING_ZONE],
  door: [TAGS.ENTRANCE],
  window: [TAGS.CLIMBABLE],
});

export function hasTag(obj, tag) {
  return Boolean(obj && Array.isArray(obj.tags) && obj.tags.includes(tag));
}

export function hasAnyTag(obj, tags) {
  if (!obj || !Array.isArray(obj.tags) || !Array.isArray(tags)) return false;
  return tags.some((t) => obj.tags.includes(t));
}

export function hasAllTags(obj, tags) {
  if (!obj || !Array.isArray(obj.tags) || !Array.isArray(tags)) return false;
  return tags.every((t) => obj.tags.includes(t));
}

export function isWindowPassable(obj) {
  if (!hasTag(obj, TAGS.CLIMBABLE)) return false;
  return obj.props?.glass === 'broken' && !obj.props?.boarded;
}

export function isObjectBlockingMove(obj, mode = 'survivor') {
  if (!obj) return false;
  if (hasTag(obj, TAGS.RUG)) return false;

  // Chopped tree stumps do not block movement
  if (obj.kind === 'tree' && obj.props?.alive === false) {
    return false;
  }

  // Climbable windows become walkable only when glass is broken AND not boarded
  if (hasTag(obj, TAGS.CLIMBABLE)) {
    return !isWindowPassable(obj);
  }

  // Doors / gates block if explicitly locked or closed-and-locked
  if (hasTag(obj, TAGS.ENTRANCE)) {
    if (obj.props?.locked === true) return true;
    if (mode === 'zombie' && obj.props?.zombieBlocked === true) return true;
    return hasTag(obj, TAGS.BLOCKS_MOVE);
  }

  // Broken breakable segments (e.g. breached army wall / fence) stop blocking
  if (hasTag(obj, TAGS.BREAKABLE) && obj.props?.broken === true) {
    return false;
  }

  return hasTag(obj, TAGS.BLOCKS_MOVE);
}

export function isObjectBlockingSight(obj) {
  if (!obj) return false;
  if (obj.kind === 'tree' && obj.props?.alive === false) return false;
  if (hasTag(obj, TAGS.BREAKABLE) && obj.props?.broken === true) return false;
  return hasTag(obj, TAGS.BLOCKS_SIGHT);
}

export function getMissingRequiredTags(obj) {
  if (!obj || !obj.kind) return [];
  const required = REQUIRED_TAGS_BY_KIND[obj.kind];
  if (!required) return [];
  return required.filter((t) => !hasTag(obj, t));
}
