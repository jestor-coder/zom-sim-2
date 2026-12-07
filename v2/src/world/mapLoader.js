// === MAP_LOADER ===
// Pure JSON map parser and fetch loader (no Three.js, no DOM, no window).
// Reads map size, tileSizeM, terrain grid, objects, and places purely from data.

function cloneDeep(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(cloneDeep);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = cloneDeep(v);
  }
  return out;
}

function expandTerrain(rawTerrain, size, legend = {}) {
  if (!Array.isArray(rawTerrain) || rawTerrain.length !== size) {
    throw new Error(`Invalid terrain rows: expected ${size}, got ${rawTerrain?.length}`);
  }

  const grid = new Array(size);
  for (let tz = 0; tz < size; tz += 1) {
    const row = rawTerrain[tz];
    if (typeof row === 'string') {
      if (row.length !== size) {
        throw new Error(`Invalid terrain row ${tz}: expected length ${size}, got ${row.length}`);
      }
      const expanded = new Array(size);
      for (let tx = 0; tx < size; tx += 1) {
        const ch = row[tx];
        expanded[tx] = legend[ch] || ch;
      }
      grid[tz] = expanded;
    } else if (Array.isArray(row)) {
      if (row.length !== size) {
        throw new Error(`Invalid terrain row ${tz}: expected length ${size}, got ${row.length}`);
      }
      grid[tz] = row.map((cell) => legend[cell] || String(cell));
    } else {
      throw new Error(`Invalid terrain row ${tz}: must be string or array`);
    }
  }
  return grid;
}

function normalizeObject(raw, tileSizeM, index) {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid object at index ${index}`);
  }
  const id = String(raw.id || `obj_${index}`);
  const tx = Number(raw.tx ?? raw.footprint?.tx ?? 0);
  const tz = Number(raw.tz ?? raw.footprint?.tz ?? 0);
  const w = Math.max(1, Number(raw.w ?? raw.footprint?.w ?? 1));
  const d = Math.max(1, Number(raw.d ?? raw.footprint?.d ?? 1));
  const facing = String(raw.facing || 'S').toUpperCase();

  const worldX = (tx + w * 0.5) * tileSizeM;
  const worldZ = (tz + d * 0.5) * tileSizeM;

  return {
    id,
    kind: String(raw.kind || 'prop'),
    name: raw.name ? String(raw.name) : null,
    tags: Array.isArray(raw.tags) ? [...new Set(raw.tags.map(String))] : [],
    tx,
    tz,
    w,
    d,
    facing,
    pose: {
      x: raw.pose?.x ?? worldX,
      y: raw.pose?.y ?? 0,
      z: raw.pose?.z ?? worldZ,
      facing,
    },
    footprint: { tx, tz, w, d },
    sizeId: raw.sizeId ?? null,
    asset: raw.asset ?? null,
    interactionPoints: cloneDeep(raw.interactionPoints || {}),
    props: cloneDeep(raw.props || {}),
  };
}

function normalizePlace(raw, index) {
  const bounds = raw.bounds
    ? {
        tx: Number(raw.bounds.tx),
        tz: Number(raw.bounds.tz),
        w: Math.max(1, Number(raw.bounds.w)),
        d: Math.max(1, Number(raw.bounds.d)),
      }
    : null;
  return {
    id: String(raw.id || `place_${index}`),
    name: String(raw.name || raw.id || `Place ${index}`),
    tags: Array.isArray(raw.tags) ? [...new Set(raw.tags.map(String))] : [],
    bounds,
    tiles: Array.isArray(raw.tiles) ? raw.tiles.map((t) => [...t]) : null,
  };
}

// === PARSE_MAP ===
export function parseMap(rawMap) {
  if (!rawMap || typeof rawMap !== 'object') {
    throw new Error('Map JSON must be an object');
  }
  const size = Number(rawMap.size);
  const tileSizeM = Number(rawMap.tileSizeM);
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error(`Invalid map.size: ${rawMap.size}`);
  }
  if (!Number.isFinite(tileSizeM) || tileSizeM <= 0) {
    throw new Error(`Invalid map.tileSizeM: ${rawMap.tileSizeM}`);
  }

  const terrain = expandTerrain(rawMap.terrain, size, rawMap.terrainLegend || {});
  const rawObjects = Array.isArray(rawMap.objects) ? rawMap.objects : [];
  const rawPlaces = Array.isArray(rawMap.places) ? rawMap.places : [];

  const seenIds = new Set();
  const objects = rawObjects.map((raw, idx) => {
    const obj = normalizeObject(raw, tileSizeM, idx);
    if (seenIds.has(obj.id)) {
      throw new Error(`Duplicate object id in map: "${obj.id}"`);
    }
    seenIds.add(obj.id);
    return obj;
  });

  const places = rawPlaces.map((raw, idx) => normalizePlace(raw, idx));

  return {
    id: String(rawMap.id || 'unnamed_map'),
    name: String(rawMap.name || rawMap.id || 'Unnamed Map'),
    seedDefault: Number.isFinite(rawMap.seedDefault) ? rawMap.seedDefault : 1337,
    size,
    tileSizeM,
    worldSizeM: size * tileSizeM,
    terrain,
    objects,
    places,
  };
}

// === LOAD_MAP ===
export async function loadMap(url, fetchImpl = fetch) {
  const response = await fetchImpl(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Failed to load map "${url}": HTTP ${response.status}`);
  }
  const rawJson = await response.json();
  return parseMap(rawJson);
}
