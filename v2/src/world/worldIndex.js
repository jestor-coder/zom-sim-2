// === WORLD_INDEX ===
// Public world API facade (PURE: no Three.js, no DOM, no window).
// Later layers import world functionality exclusively from this module.

import { loadMap, parseMap } from './mapLoader.js';
import { TAGS, hasTag, hasAnyTag, hasAllTags, getMissingRequiredTags, isObjectBlockingMove } from './tags.js';
import { createNavGrid } from './navGrid.js';
import { createPathfinder } from './pathfinding.js';
import { createCollisionWorld, resolveObjectBounds, applyScaleFootprints } from './collision.js';
import { createWorldMutators } from './mutators.js';
import { createWorldQueries } from './query.js';

export {
  loadMap,
  parseMap,
  TAGS,
  hasTag,
  hasAnyTag,
  hasAllTags,
  getMissingRequiredTags,
  isObjectBlockingMove,
  resolveObjectBounds,
};

function buildIndexes(objects) {
  const objectsById = new Map();
  const tileIndex = new Map();

  for (const obj of objects) {
    objectsById.set(obj.id, obj);
    const { tx, tz, w, d } = obj.footprint;
    for (let z = tz; z < tz + d; z += 1) {
      for (let x = tx; x < tx + w; x += 1) {
        const key = `${x},${z}`;
        if (!tileIndex.has(key)) tileIndex.set(key, []);
        tileIndex.get(key).push(obj);
      }
    }
  }
  return { objectsById, tileIndex };
}

export function createWorld(mapData, { config = null, clock = null, rng = null, events = null, log = null } = {}) {
  const scaleTargets = config?.scale?.targets || {};
  applyScaleFootprints(mapData.objects, scaleTargets, mapData.tileSizeM);

  const { objectsById, tileIndex } = buildIndexes(mapData.objects);
  const state = {
    map: mapData,
    objects: mapData.objects,
    places: mapData.places,
    objectsById,
    tileIndex,
    config,
    clock,
    rng,
    events,
    log,
  };

  const navGrid = createNavGrid(state);
  const pathfinder = createPathfinder(navGrid, mapData.size);
  const collision = createCollisionWorld(state, navGrid);
  const mutators = createWorldMutators(state, { navGrid, collision });
  const queries = createWorldQueries(state, { navGrid, pathfinder, collision });

  if (log) {
    const navStats = navGrid.getStats();
    log.info(
      'WORLD',
      `Loaded "${mapData.id}" (${mapData.size}x${mapData.size}, ${navStats.walkable} walkable / ${navStats.blocked} blocked tiles, ${collision.getRuleVolumes().length} rule volumes)`
    );
  }

  return {
    ...queries,
    ...mutators,
    getTime: () => (clock ? clock.getTime() : null),
    getSeed: () => (rng ? rng.getSeed() : mapData.seedDefault),
  };
}
