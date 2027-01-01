// === WORLD_INDEX ===
// Public world API facade (PURE: no Three.js, no DOM, no window).
// Later layers import world functionality exclusively from this module.

import { loadMap, parseMap } from './mapLoader.js';
import { TAGS, hasTag, hasAnyTag, hasAllTags, getMissingRequiredTags, isObjectBlockingMove, isClosedDoor } from './tags.js';
import { createNavGrid } from './navGrid.js';
import { createPathfinder } from './pathfinding.js';
import {
  createCollisionWorld,
  resolveObjectBounds,
  applyScaleFootprints,
  computeWallSlotPose,
  buildHollowWallSegments,
} from './collision.js';
import { createLineOfSight } from './los.js';
import { createPerception } from './perception.js';
import { createSnapshotManager } from './snapshot.js';
import { generateFurnishings, resolveBuildingFurnishingKey } from './furnishing.js';
import {
  initBreakables,
  isBreakableObject,
  getFurnitureBreakDrop,
  APPROVED_ITEM_IDS,
  APPROVED_ITEM_SET,
} from './breakables.js';
import { createWorldMutators } from './mutators.js';
import { createWorldQueries } from './query.js';
import { computePerimeter, computePerimeterGates, computePerimeterLayout } from './fencePerimeter.js';
import { planGardenPlots, syncGardenPlotsRipeness, isPlotRipe, resolveGardenConfig, getGardenStats, formatGardensSection } from './gardens.js';

export {
  loadMap,
  parseMap,
  TAGS,
  hasTag,
  hasAnyTag,
  hasAllTags,
  getMissingRequiredTags,
  isObjectBlockingMove,
  isClosedDoor,
  resolveObjectBounds,
  computeWallSlotPose,
  buildHollowWallSegments,
  generateFurnishings,
  resolveBuildingFurnishingKey,
  isBreakableObject,
  getFurnitureBreakDrop,
  APPROVED_ITEM_IDS,
  APPROVED_ITEM_SET,
  computePerimeter, computePerimeterGates, computePerimeterLayout,
  planGardenPlots, syncGardenPlotsRipeness, isPlotRipe, resolveGardenConfig, getGardenStats, formatGardensSection,
};

function populateIndexes(objects, objectsById, tileIndex, tileGrid, tagIndex, size) {
  objectsById.clear();
  tileIndex.clear();
  tileGrid.fill(null);
  tagIndex.clear();
  for (let i = 0; i < objects.length; i += 1) {
    const obj = objects[i];
    objectsById.set(obj.id, obj);
    if (Array.isArray(obj.tags)) {
      for (let t = 0; t < obj.tags.length; t += 1) {
        const tag = obj.tags[t];
        let list = tagIndex.get(tag);
        if (!list) { list = []; tagIndex.set(tag, list); }
        list.push(obj);
      }
    }
    const { tx, tz, w, d } = obj.footprint;
    for (let z = tz; z < tz + d; z += 1) {
      for (let x = tx; x < tx + w; x += 1) {
        const key = `${x},${z}`;
        let bucket = tileIndex.get(key);
        if (!bucket) {
          bucket = [];
          tileIndex.set(key, bucket);
        }
        bucket.push(obj);
        if (x >= 0 && x < size && z >= 0 && z < size) {
          tileGrid[z * size + x] = bucket;
        }
      }
    }
  }
}

export function createWorld(
  mapData,
  { config = null, lootTables = null, clock = null, rng = null, events = null, log = null } = {}
) {
  const scaleTargets = config?.scale?.targets || {};
  const wallThicknessM = Number(config?.collision?.wallThicknessM) || 0.34;
  const wallHeightM = Number(config?.buildings?.wallHeightM) || 3.0;
  const workingObjects = mapData.objects.map((o) => ({
    ...o,
    tags: [...o.tags],
    interactionPoints: JSON.parse(JSON.stringify(o.interactionPoints || {})),
    props: JSON.parse(JSON.stringify(o.props || {})),
  }));
  const workingMap = { ...mapData, objects: workingObjects };

  const furnishings = generateFurnishings(workingMap, config, lootTables, rng);
  workingObjects.push(...furnishings);

  applyScaleFootprints(workingObjects, scaleTargets, mapData.tileSizeM, wallThicknessM, wallHeightM, config?.windows || null);
  initBreakables(workingObjects, config, rng);

  const objectsById = new Map();
  const tileIndex = new Map();
  const tileGrid = new Array(mapData.size * mapData.size).fill(null);
  const tagIndex = new Map();
  const rebuildIndexes = () => populateIndexes(workingObjects, objectsById, tileIndex, tileGrid, tagIndex, mapData.size);
  rebuildIndexes();

  const state = {
    map: workingMap,
    objects: workingObjects,
    places: mapData.places,
    objectsById,
    tileIndex,
    tileGrid,
    tagIndex,
    config,
    lootTables,
    clock,
    rng,
    events,
    log,
  };

  const navGrid = createNavGrid(state);
  const pathfinder = createPathfinder(navGrid, mapData.size);
  const collision = createCollisionWorld(state, navGrid);
  const los = createLineOfSight(state, collision);
  const perception = createPerception(state, los);
  const snapshot = createSnapshotManager(state, { rebuildIndexes, navGrid, collision });
  const mutators = createWorldMutators(state, { navGrid, collision });
  const queries = createWorldQueries(state, { navGrid, pathfinder, collision });

  const origSyncMeshBounds = mutators.syncMeshBounds;
  mutators.syncMeshBounds = (boundsList, opts = {}) => {
    const n = origSyncMeshBounds(boundsList, opts);
    snapshot.captureBaseline();
    return n;
  };

  if (log) {
    const navStats = navGrid.getStats();
    log.info(
      'WORLD',
      `Loaded "${mapData.id}" (${mapData.size}x${mapData.size}, ${furnishings.length} furnishings, ${navStats.walkable} walkable / ${navStats.blocked} blocked tiles)`
    );
  }

  const getGameTimeSec = () => (clock ? Number(clock.getState().totalGameSeconds || 0) : 28800);
  const worldApi = {
    ...queries, ...mutators, ...los, ...perception,
    getSnapshot: snapshot.getSnapshot, loadSnapshot: snapshot.loadSnapshot, resetWorld: snapshot.resetWorld,
    getTime: () => (clock ? clock.getTime() : null), getGameTimeSec, getSeed: () => (rng ? rng.getSeed() : mapData.seedDefault),
  };

  // === VEGETABLE_GARDENS_INIT (deterministic per world seed, persisted in snapshots) ===
  const plannedGardens = planGardenPlots(worldApi, config, rng ? rng.getSeed() : mapData.seedDefault);
  for (const spec of plannedGardens) mutators.addGardenPlot(spec, { silent: true });
  if (plannedGardens.length > 0) snapshot.captureBaseline();
  if (events && typeof events.on === 'function') {
    events.on('clock:hour', () => syncGardenPlotsRipeness(state.objects, getGameTimeSec(), config, events));
  }
  return worldApi;
}

