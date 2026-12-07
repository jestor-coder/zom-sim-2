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

export function createWorldQueries(state) {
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
    const key = `${tx},${tz}`;
    const bucket = state.tileIndex.get(key);
    if (!bucket || bucket.length === 0) return [];
    return bucket.map(cloneDeep);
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
    getPlaces,
    resolvePlace,
    getHomeFocus,
  };
}
