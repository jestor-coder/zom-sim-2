// === WORLD_QUERY ===
// Pure read-only world query layer (no Three.js, no DOM, no window).
// Every query returns copies so callers cannot mutate world state directly.

function cloneDeep(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(cloneDeep);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = cloneDeep(v);
  }
  return out;
}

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
    return terrain.map((row) => [...row]);
  }

  function getObject(id) {
    const found = state.objectsById.get(id);
    return found ? cloneDeep(found) : null;
  }

  function getObjects() {
    return state.objects.map(cloneDeep);
  }

  function objectsWith(tag) {
    if (!tag) return [];
    const results = [];
    for (const obj of state.objects) {
      if (obj.tags.includes(tag)) {
        results.push(cloneDeep(obj));
      }
    }
    return results;
  }

  function objectAt(tx, tz) {
    if (!inBounds(tx, tz)) return [];
    const bucket = state.tileIndex.get(`${tx},${tz}`);
    if (!bucket || bucket.length === 0) return [];
    return bucket.map(cloneDeep);
  }

  function interactionPoint(id, use) {
    const obj = state.objectsById.get(id);
    if (!obj || !obj.interactionPoints) return null;
    const pt = obj.interactionPoints[use];
    return pt ? cloneDeep(pt) : null;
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
    return state.places.map(cloneDeep);
  }

  function resolvePlace(name) {
    if (typeof name !== 'string' || !name.trim()) return null;
    const needle = name.trim().toLowerCase();
    for (const place of state.places) {
      if (place.id.toLowerCase() === needle || place.name.toLowerCase() === needle) {
        return cloneDeep(place);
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
