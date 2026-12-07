// === WORLD_INDEX ===
// Public world API facade (PURE: no Three.js, no DOM, no window).
// Later layers import world functionality exclusively from this module.

import { loadMap, parseMap } from './mapLoader.js';
import { createWorldQueries } from './query.js';

export { loadMap, parseMap };

function buildIndexes(objects) {
  const objectsById = new Map();
  const tileIndex = new Map();

  for (const obj of objects) {
    objectsById.set(obj.id, obj);
    const { tx, tz, w, d } = obj.footprint;
    for (let z = tz; z < tz + d; z += 1) {
      for (let x = tx; x < tx + w; x += 1) {
        const key = `${x},${z}`;
        if (!tileIndex.has(key)) {
          tileIndex.set(key, []);
        }
        tileIndex.get(key).push(obj);
      }
    }
  }

  return { objectsById, tileIndex };
}

export function createWorld(mapData, { config = null, clock = null, rng = null, events = null, log = null } = {}) {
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

  const queries = createWorldQueries(state);

  if (log) {
    log.info(
      'WORLD',
      `Loaded map "${mapData.id}" (${mapData.size}x${mapData.size}, ${mapData.tileSizeM}m tiles, ${mapData.objects.length} objects)`
    );
  }

  return {
    ...queries,
    getTime: () => (clock ? clock.getTime() : null),
    getSeed: () => (rng ? rng.getSeed() : mapData.seedDefault),
  };
}
