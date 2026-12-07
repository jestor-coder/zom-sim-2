// === WORLD_CHECK_BREAKABLES ===
// Pure WC-19 verification: on 5 seeds, breaks 1 door, 1 window, and 1 furniture piece
// in the home_base building and verifies nav/collision updates, wood + loot drops,
// barricade blocking, non-breakable rejection, and full Reset restoration.

import { createRng } from '../core/rng.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';

const DEFAULT_SEEDS = [1337, 42, 999, 2026, 7];

function hasBlockingVolumeFor(world, objId) {
  return world.getRuleVolumes().some((v) => v.blocksMove && v.objectId === objId);
}

function testOneSeed(rawMap, config, lootTables, seed) {
  const mapData = parseMap(rawMap);
  const rng = createRng(seed);
  const w = createWorld(mapData, { config, lootTables, rng });

  const home = w.objectsWith(TAGS.HOME_BASE)[0];
  if (!home) return `seed ${seed}: missing home_base`;

  const doors = w.objectsWith(TAGS.ENTRANCE).filter((o) => o.kind === 'door' && o.props?.buildingId === home.id);
  const wins = w.objectsWith(TAGS.CLIMBABLE).filter((o) => o.kind === 'window' && o.props?.buildingId === home.id);
  const furns = w.objectsWith(TAGS.FURNITURE).filter(
    (o) => o.props?.buildingId === home.id && o.tags.includes(TAGS.BLOCKS_MOVE) && !o.tags.includes(TAGS.RUG)
  );
  if (!doors.length || !wins.length || !furns.length) {
    return `seed ${seed}: missing home door/window/furniture`;
  }

  // Prefer a container furniture piece if available so we verify BOTH wood AND container drops!
  const door = doors[0];
  const win = wins[0];
  const furn = furns.find((f) => f.tags.includes(TAGS.CONTAINER) && f.props?.contents?.length > 0) || furns[0];

  // 1. Door: break -> passable & no blocking vol; barricade -> blocked & vol; reset -> intact
  if (!w.breakObject(door.id, { silent: true })) return `seed ${seed}: breakObject(door) failed`;
  if (w.getObject(door.id)?.props?.state !== 'broken' || !w.isWalkable(door.tx, door.tz) || hasBlockingVolumeFor(w, door.id)) {
    return `seed ${seed}: broken door state/nav/collision mismatch`;
  }
  if (!w.barricade(door.id, { silent: true })) return `seed ${seed}: barricade(door) failed`;
  if (w.getObject(door.id)?.props?.state !== 'barricaded' || w.isWalkable(door.tx, door.tz) || !hasBlockingVolumeFor(w, door.id)) {
    return `seed ${seed}: barricaded door did not block`;
  }
  if (!w.resetBreakable(door.id, { silent: true })) return `seed ${seed}: resetBreakable(door) failed`;
  if (w.getObject(door.id)?.props?.state !== 'intact' || !w.isWalkable(door.tx, door.tz)) {
    return `seed ${seed}: door reset failed`;
  }

  // 2. Window: intact blocked -> break walkable (0 delay, no vol) -> barricade blocked -> reset intact blocked
  if (w.isWalkable(win.tx, win.tz) || !hasBlockingVolumeFor(w, win.id)) {
    return `seed ${seed}: intact window not initially blocking`;
  }
  if (!w.breakObject(win.id, { silent: true })) return `seed ${seed}: breakObject(window) failed`;
  const brokenWin = w.getObject(win.id);
  if (brokenWin?.props?.state !== 'broken' || brokenWin?.props?.climbDelaySec !== 0 ||
      !w.isWalkable(win.tx, win.tz) || hasBlockingVolumeFor(w, win.id)) {
    return `seed ${seed}: broken window state/delay/nav/collision mismatch`;
  }
  if (!w.barricade(win.id, { silent: true })) return `seed ${seed}: barricade(window) failed`;
  if (w.isWalkable(win.tx, win.tz) || !hasBlockingVolumeFor(w, win.id)) {
    return `seed ${seed}: barricaded window did not block`;
  }
  if (!w.resetBreakable(win.id, { silent: true })) return `seed ${seed}: resetBreakable(window) failed`;
  if (w.getObject(win.id)?.props?.state !== 'intact' || w.isWalkable(win.tx, win.tz) || !hasBlockingVolumeFor(w, win.id)) {
    return `seed ${seed}: window reset failed`;
  }

  // 3. Furniture: intact blocked -> break removes collision/nav & drops wood + contents -> reset restores all
  const origContents = (w.getObject(furn.id)?.props?.contents || []).map((c) => ({ ...c }));
  const expectedWood = w.getObject(furn.id)?.props?.woodDrop || 1;
  if (w.isWalkable(furn.tx, furn.tz) || !hasBlockingVolumeFor(w, furn.id)) {
    return `seed ${seed}: intact furniture not initially blocking`;
  }
  if (!w.breakObject(furn.id, { silent: true })) return `seed ${seed}: breakObject(furniture) failed`;
  if (w.getObject(furn.id)?.props?.state !== 'broken' || !w.isWalkable(furn.tx, furn.tz) || hasBlockingVolumeFor(w, furn.id)) {
    return `seed ${seed}: broken furniture nav/collision not cleared`;
  }
  const drop = w.getObject(`drop_${furn.id}`);
  const dropContents = drop?.props?.contents || [];
  const woodDropped = dropContents.find((e) => e.item === 'wood')?.qty || 0;
  if (!drop || woodDropped < expectedWood) {
    return `seed ${seed}: expected wood drop >= ${expectedWood}, got ${woodDropped}`;
  }
  for (const origItem of origContents) {
    const foundQty = dropContents.find((e) => e.item === origItem.item)?.qty || 0;
    if (foundQty < origItem.qty) {
      return `seed ${seed}: container item ${origItem.item} not dropped on floor`;
    }
  }
  if (!w.resetBreakable(furn.id, { silent: true })) return `seed ${seed}: resetBreakable(furniture) failed`;
  if (w.getObject(furn.id)?.props?.state !== 'intact' || w.isWalkable(furn.tx, furn.tz) ||
      !hasBlockingVolumeFor(w, furn.id) || w.getObject(`drop_${furn.id}`) !== null) {
    return `seed ${seed}: furniture reset failed`;
  }

  // 4. Non-breakables check: walls, trees, vehicles must reject breakObject
  const tree = w.objectsWith(TAGS.CHOPPABLE)[0];
  const veh = w.getObjects().find((o) => o.kind === 'vehicle');
  const wall = w.objectsWith(TAGS.ARMY_WALL)[0];
  if ((tree && w.breakObject(tree.id, { silent: true })) ||
      (veh && w.breakObject(veh.id, { silent: true })) ||
      (wall && w.breakObject(wall.id, { silent: true }))) {
    return `seed ${seed}: non-breakable wall/tree/vehicle accepted breakObject`;
  }

  return null;
}

export function checkBreakablesMultiSeed(world, options = {}) {
  const { rawMap, config, lootTables } = options;
  const seeds = Array.isArray(options.seeds) && options.seeds.length >= 5 ? options.seeds : DEFAULT_SEEDS;

  if (!rawMap) {
    return { pass: false, details: 'rawMap missing for 5-seed breakable test' };
  }

  const fails = [];
  for (const s of seeds) {
    const err = testOneSeed(rawMap, config, lootTables, s);
    if (err) fails.push(err);
  }
  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.slice(0, 3).join('; ')
      : `5 seeds (${seeds.join(',')}) passed: door, window & furniture break/barricade/wood+loot drop/reset OK`,
  };
}
