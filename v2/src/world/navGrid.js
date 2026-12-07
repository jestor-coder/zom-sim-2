// === NAV_GRID ===
// Pure navigation grid generated dynamically from terrain + tagged blockers.
// Encodes terrain walkability, object blocksMove, locked doors, and broken/unboarded windows.

import { BLOCKED_TERRAIN_TYPES, isObjectBlockingMove, isWindowPassable, hasTag, TAGS } from './tags.js';

const CELL_WALKABLE = 0;
const CELL_BLOCKED = 1;

export function createNavGrid(state) {
  const { size, terrain } = state.map;

  const survivorGrid = new Uint8Array(size * size);
  const zombieGrid = new Uint8Array(size * size);

  function inBounds(tx, tz) {
    return Number.isInteger(tx) && Number.isInteger(tz) &&
      tx >= 0 && tx < size && tz >= 0 && tz < size;
  }

  function idx(tx, tz) {
    return tz * size + tx;
  }

  function evaluateTile(tx, tz, mode) {
    const terrainType = terrain[tz][tx];
    if (BLOCKED_TERRAIN_TYPES.has(terrainType)) {
      return CELL_BLOCKED;
    }

    const objs = state.tileIndex.get(`${tx},${tz}`);
    if (!objs || objs.length === 0) {
      return CELL_WALKABLE;
    }

    // If a building has explicit interior/wall layout (Step 5/6+), check open doorways & windows
    let hasOpenPassage = false;
    let blocked = false;

    for (const obj of objs) {
      if (obj.kind === 'door' && hasTag(obj, TAGS.ENTRANCE) && obj.props?.locked !== true) {
        hasOpenPassage = true;
        continue;
      }
      if (obj.kind === 'window' && isWindowPassable(obj)) {
        hasOpenPassage = true;
        continue;
      }
      if (obj.kind === 'building') {
        // Locked buildings always block their footprint/interior
        if (obj.props?.locked === true) {
          blocked = true;
          continue;
        }
        // Step 5/6+ hollow buildings store interiorTiles/wallTiles; Step 4 solid boxes block footprint
        if (Array.isArray(obj.props?.interiorTiles) || Array.isArray(obj.props?.wallTiles)) {
          const wallSet = obj.props._wallTileSet;
          if (wallSet && wallSet.has(`${tx},${tz}`)) {
            blocked = true;
          }
          continue;
        }
      }
      if (isObjectBlockingMove(obj, mode)) {
        blocked = true;
      }
    }

    if (blocked && !hasOpenPassage) {
      return CELL_BLOCKED;
    }
    return CELL_WALKABLE;
  }

  function rebuild() {
    for (let tz = 0; tz < size; tz += 1) {
      for (let tx = 0; tx < size; tx += 1) {
        const i = idx(tx, tz);
        survivorGrid[i] = evaluateTile(tx, tz, 'survivor');
        zombieGrid[i] = evaluateTile(tx, tz, 'zombie');
      }
    }
  }

  function isWalkable(tx, tz, options = {}) {
    if (!inBounds(tx, tz)) return false;
    const mode = options?.mode === 'zombie' ? 'zombie' : 'survivor';
    const grid = mode === 'zombie' ? zombieGrid : survivorGrid;
    return grid[idx(tx, tz)] === CELL_WALKABLE;
  }

  function getWalkableGrid(options = {}) {
    const mode = options?.mode === 'zombie' ? 'zombie' : 'survivor';
    const grid = mode === 'zombie' ? zombieGrid : survivorGrid;
    const out = new Array(size);
    for (let tz = 0; tz < size; tz += 1) {
      const row = new Array(size);
      for (let tx = 0; tx < size; tx += 1) {
        row[tx] = grid[idx(tx, tz)] === CELL_WALKABLE;
      }
      out[tz] = row;
    }
    return out;
  }

  function getStats(options = {}) {
    const mode = options?.mode === 'zombie' ? 'zombie' : 'survivor';
    const grid = mode === 'zombie' ? zombieGrid : survivorGrid;
    let walkable = 0;
    let blocked = 0;
    for (let i = 0; i < grid.length; i += 1) {
      if (grid[i] === CELL_WALKABLE) walkable += 1;
      else blocked += 1;
    }
    return { size, total: grid.length, walkable, blocked };
  }

  rebuild();

  return {
    rebuild,
    inBounds,
    isWalkable,
    getWalkableGrid,
    getStats,
  };
}
