// === NAV_GRID ===
// Pure navigation grid generated dynamically from terrain + tagged blockers.
// Supports hollow building perimeters, locked/unlocked doors, broken/unboarded windows,
// multi-tile props derived from scale.targets, and survivor/zombie modes.

import { BLOCKED_TERRAIN_TYPES, isObjectBlockingMove, isWindowPassable, isClosedDoor, hasTag, TAGS } from './tags.js';

const CELL_WALKABLE = 0;
const CELL_BLOCKED = 1;
const CELL_CLOSED_DOOR = 2;

function isBuildingPerimeterTile(bldg, tx, tz) {
  const { tx: bx, tz: bz, w, d } = bldg.footprint;
  return tx === bx || tx === bx + w - 1 || tz === bz || tz === bz + d - 1;
}

export function createNavGrid(state) {
  const { size, terrain } = state.map;
  const closedDoorCost = Number(state.config?.bots?.closedDoorCost ?? 2.5);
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
    if (BLOCKED_TERRAIN_TYPES.has(terrain[tz][tx])) return CELL_BLOCKED;
    const objs = state.tileIndex.get(`${tx},${tz}`);
    if (!objs || objs.length === 0) return CELL_WALKABLE;

    let hasOpenPassage = false;
    let hasClosedDoorPassage = false;
    let hasWallSlot = false;
    let blocked = false;

    for (const obj of objs) {
      if (obj.kind === 'door' && hasTag(obj, TAGS.ENTRANCE)) {
        hasWallSlot = true;
        if (mode === 'survivor' && isClosedDoor(obj)) hasClosedDoorPassage = true;
        else if (isObjectBlockingMove(obj, mode)) blocked = true;
        else hasOpenPassage = true;
        continue;
      }
      if (obj.kind === 'window' && hasTag(obj, TAGS.CLIMBABLE)) {
        hasWallSlot = true;
        if (isWindowPassable(obj)) hasOpenPassage = true;
        else blocked = true;
        continue;
      }
      if (obj.kind === 'water_source' && Array.isArray(obj.props?.tiles)) {
        if (obj.props.tiles.some((pt) => pt[0] === tx && pt[1] === tz) && isObjectBlockingMove(obj, mode)) {
          blocked = true;
        }
        continue;
      }
      if (obj.kind === 'building') {
        if (obj.props?.hollow) {
          if (isBuildingPerimeterTile(obj, tx, tz)) blocked = true;
        } else if (isObjectBlockingMove(obj, mode)) {
          blocked = true;
        }
        continue;
      }
      if (isObjectBlockingMove(obj, mode)) blocked = true;
    }

    if (hasWallSlot && (hasOpenPassage || hasClosedDoorPassage)) {
      const extraBlocker = objs.some(
        (o) => o.kind !== 'building' && o.kind !== 'door' && o.kind !== 'window' && isObjectBlockingMove(o, mode)
      );
      if (extraBlocker) return CELL_BLOCKED;
      return hasOpenPassage ? CELL_WALKABLE : CELL_CLOSED_DOOR;
    }
    return blocked ? CELL_BLOCKED : CELL_WALKABLE;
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
    const grid = options?.mode === 'zombie' ? zombieGrid : survivorGrid;
    return grid[idx(tx, tz)] !== CELL_BLOCKED;
  }

  function getWalkableGrid(options = {}) {
    const grid = options?.mode === 'zombie' ? zombieGrid : survivorGrid;
    const out = new Array(size);
    for (let tz = 0; tz < size; tz += 1) {
      const row = new Array(size);
      for (let tx = 0; tx < size; tx += 1) row[tx] = grid[idx(tx, tz)] !== CELL_BLOCKED;
      out[tz] = row;
    }
    return out;
  }

  function getStats(options = {}) {
    const grid = options?.mode === 'zombie' ? zombieGrid : survivorGrid;
    let walkable = 0;
    let blocked = 0;
    for (let i = 0; i < grid.length; i += 1) {
      if (grid[i] !== CELL_BLOCKED) walkable += 1;
      else blocked += 1;
    }
    return { size, total: grid.length, walkable, blocked };
  }

  function getStepExtraCost(tx, tz, options = {}) {
    if (!inBounds(tx, tz)) return 0;
    const grid = options?.mode === 'zombie' ? zombieGrid : survivorGrid;
    return grid[idx(tx, tz)] === CELL_CLOSED_DOOR ? closedDoorCost : 0;
  }

  rebuild();
  return { rebuild, inBounds, isWalkable, getStepExtraCost, getWalkableGrid, getStats };
}
