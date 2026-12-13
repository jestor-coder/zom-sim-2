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
  JUNGLE_TREE: 'jungle_tree',
  LOOTABLE: 'lootable',
  CONTAINER: 'container',
  FLOOR_DROP: 'floor_drop',
  FURNITURE: 'furniture',
  SLEEPABLE: 'sleepable',
  MEDICAL_CABINET: 'medical_cabinet',
  WEAPON_LOCKER: 'weapon_locker',
  TEAM_STASH: 'team_stash',
  WATER_SOURCE: 'water_source',
  POND: 'pond',
  WELL: 'well',
  WATER_FILTER: 'water_filter',
  LANDING_ZONE: 'landing_zone',
  SPAWN_MARKER: 'spawn_marker',
  BREAKABLE: 'breakable',
  ARMY_WALL: 'army_wall',
  ARMY_GATE: 'army_gate',
  ARMY_BUILDING: 'army_building',
  FENCE: 'fence',
  BUILDABLE: 'buildable',
  ROOF: 'roof',
  RUG: 'rug',
  GARDEN: 'garden',
});

export const BLOCKED_TERRAIN_TYPES = Object.freeze(new Set(['jungle', 'water']));

export const REQUIRED_TAGS_BY_KIND = Object.freeze({
  building: [TAGS.BUILDING, TAGS.BLOCKS_MOVE, TAGS.BLOCKS_SIGHT],
  army_wall: [TAGS.ARMY_WALL, TAGS.BLOCKS_MOVE, TAGS.BREAKABLE],
  army_gate: [TAGS.ARMY_GATE, TAGS.ENTRANCE],
  tree: ['tree', TAGS.BLOCKS_MOVE],
  vehicle: [TAGS.BLOCKS_MOVE, TAGS.LOOTABLE],
  water_source: [TAGS.WATER_SOURCE],
  landing_zone: [TAGS.LANDING_ZONE],
  spawn_marker: [TAGS.SPAWN_MARKER],
  door: [TAGS.ENTRANCE],
  window: [TAGS.CLIMBABLE],
  furniture: [TAGS.FURNITURE],
  floor_drop: [TAGS.FLOOR_DROP, TAGS.LOOTABLE],
  fence_segment: [TAGS.FENCE, TAGS.BUILDABLE, TAGS.BREAKABLE],
  garden_plot: [TAGS.GARDEN],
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

export function isClosedDoor(obj) {
  if (!obj || obj.kind !== 'door') return false;
  if (obj.props?.state === 'broken') return false;
  if (obj.props?.state === 'barricaded' || obj.props?.boarded === true) return false;
  if (obj.props?.locked === true) return false;
  return hasTag(obj, TAGS.BLOCKS_MOVE);
}

export function isWindowPassable(obj) {
  if (!hasTag(obj, TAGS.CLIMBABLE)) return false;
  if (obj.props?.state === 'barricaded' || obj.props?.boarded === true) return false;
  return obj.props?.state === 'broken' || obj.props?.glass === 'broken';
}

export function isObjectBlockingMove(obj, mode = 'survivor') {
  if (!obj) return false;
  if (hasTag(obj, TAGS.RUG) || obj.kind === 'floor_drop' || obj.kind === 'garden_plot') return false;
  if (obj.kind === 'tree' && obj.props?.alive === false) return false;
  if (obj.kind === 'furniture' && (obj.props?.state === 'broken' || obj.props?.broken === true)) return false;
  if (hasTag(obj, TAGS.CLIMBABLE)) return !isWindowPassable(obj);
  if (hasTag(obj, TAGS.ENTRANCE)) {
    if (obj.props?.state === 'barricaded' || obj.props?.boarded === true) return true;
    if (obj.props?.state === 'broken') return false;
    if (obj.props?.locked === true) return true;
    if (mode === 'zombie' && obj.props?.zombieBlocked === true) return true;
    return hasTag(obj, TAGS.BLOCKS_MOVE);
  }
  if (hasTag(obj, TAGS.BREAKABLE) && (obj.props?.broken === true || obj.props?.state === 'broken')) return false;
  return hasTag(obj, TAGS.BLOCKS_MOVE);
}

export function isObjectBlockingSight(obj) {
  if (!obj) return false;
  if (obj.kind === 'tree' && obj.props?.alive === false) return false;
  if (obj.kind === 'furniture' && (obj.props?.state === 'broken' || obj.props?.broken === true)) return false;
  if (hasTag(obj, TAGS.BREAKABLE) && (obj.props?.broken === true || obj.props?.state === 'broken')) return false;
  return hasTag(obj, TAGS.BLOCKS_SIGHT);
}

export function getMissingRequiredTags(obj) {
  if (!obj || !obj.kind) return [];
  const required = REQUIRED_TAGS_BY_KIND[obj.kind];
  if (!required) return [];
  return required.filter((t) => !hasTag(obj, t));
}
