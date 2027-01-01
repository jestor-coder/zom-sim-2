// === WORLD_QUERY ===
// Pure read-only world query layer (no Three.js, no DOM, no window).
// L3.20.36: zero-clone read-only references + O(1) tileGrid & tagIndex lookups to eliminate
// per-frame cloneDeep / GC churn. Callers must treat returned objects as read-only;
// snapshots (snapshot.js) still deep-clone for full save/load isolation.

const EMPTY_ARRAY = Object.freeze([]);

export function createWorldQueries(state, { navGrid, pathfinder, collision }) {
  const { size, tileSizeM, worldSizeM, terrain } = state.map;

  function inBounds(tx, tz) {
    return Number.isInteger(tx) && Number.isInteger(tz) &&
      tx >= 0 && tx < size && tz >= 0 && tz < size;
  }

  function getMapInfo() {
    return {
      id: state.map.id,
      name: state.map.name,
      size,
      tileSizeM,
      worldSizeM,
      seedDefault: state.map.seedDefault,
    };
  }

  function tileToWorldCenter(tx, tz) {
    return {
      x: tx * tileSizeM + tileSizeM * 0.5,
      z: tz * tileSizeM + tileSizeM * 0.5,
    };
  }

  function worldToTile(x, z) {
    return {
      tx: Math.floor(x / tileSizeM),
      tz: Math.floor(z / tileSizeM),
    };
  }

  function getTileType(tx, tz) {
    if (!inBounds(tx, tz)) return null;
    return terrain[tz][tx];
  }

  function getTerrainGrid() {
    return terrain;
  }

  function getObject(id) {
    return state.objectsById.get(id) || null;
  }

  function getObjects() {
    return state.objects.slice();
  }

  function objectsWith(tag) {
    if (!tag) return [];
    const bucket = state.tagIndex?.get(tag);
    if (bucket) return bucket.length ? bucket.slice() : [];
    const results = [];
    for (let i = 0; i < state.objects.length; i += 1) {
      const obj = state.objects[i];
      if (obj.tags.includes(tag)) results.push(obj);
    }
    return results;
  }

  function objectAt(tx, tz) {
    if (!inBounds(tx, tz)) return EMPTY_ARRAY;
    const bucket = state.tileGrid
      ? state.tileGrid[tz * size + tx]
      : state.tileIndex.get(`${tx},${tz}`);
    if (!bucket || bucket.length === 0) return EMPTY_ARRAY;
    return bucket;
  }

  function interactionPoint(id, use) {
    const obj = state.objectsById.get(id);
    if (!obj || !obj.interactionPoints) return null;
    return obj.interactionPoints[use] || null;
  }

  function getEntranceTile(obj) {
    if (!obj) return null;
    if (Array.isArray(obj.props?.doors) && obj.props.doors.length > 0 && obj.props.doors[0].outsideTile) {
      return { ...obj.props.doors[0].outsideTile };
    }
    const { tx, tz, w, d } = obj.footprint;
    const f = (obj.facing || 'S').toUpperCase();
    if (f === 'N') return { tx: tx + Math.floor(w / 2), tz: tz - 1 };
    if (f === 'S') return { tx: tx + Math.floor(w / 2), tz: tz + d };
    if (f === 'E') return { tx: tx + w, tz: tz + Math.floor(d / 2) };
    if (f === 'W') return { tx: tx - 1, tz: tz + Math.floor(d / 2) };
    return { tx: tx + Math.floor(w / 2), tz: tz + d };
  }

  function getPlaces() {
    return state.places.slice();
  }

  function resolvePlace(name) {
    if (typeof name !== 'string' || !name.trim()) return null;
    const needle = name.trim().toLowerCase();
    for (const place of state.places) {
      if (place.id.toLowerCase() === needle || place.name.toLowerCase() === needle) {
        return place;
      }
    }
    return null;
  }

  function getHomeFocus() {
    const homeObjects = objectsWith('home_base');
    if (homeObjects.length > 0) {
      return { x: homeObjects[0].pose.x, z: homeObjects[0].pose.z };
    }
    return { x: worldSizeM * 0.5, z: worldSizeM * 0.5 };
  }

  return {
    inBounds,
    getMapInfo,
    tileToWorldCenter,
    worldToTile,
    getTileType,
    getTerrainGrid,
    getObject,
    getObjects,
    objectsWith,
    objectAt,
    interactionPoint,
    getEntranceTile,
    getPlaces,
    resolvePlace,
    getHomeFocus,
    isWalkable: (tx, tz, opts) => navGrid.isWalkable(tx, tz, opts),
    getWalkableGrid: (opts) => navGrid.getWalkableGrid(opts),
    getNavStats: (opts) => navGrid.getStats(opts),
    findPath: (from, to, opts) => pathfinder.findPath(from, to, opts),
    floodFill: (start, opts) => pathfinder.floodFill(start, opts),
    sweepMove: (from, to, radius, opts) => collision.sweepMove(from, to, radius, opts),
    isSegmentClear: (a, b, radius, opts) => collision.isSegmentClear(a, b, radius, opts),
    isCircleClear: (x, z, radius, opts) => collision.isCircleClear(x, z, radius, opts),
    getRuleVolumes: () => collision.getRuleVolumes(),
    getRuleVolumesRaw: () => collision.getRuleVolumesRaw(),
  };
}
