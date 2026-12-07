// === WORLD_CHECK_BREAKABLES ===
// Pure WC-19 verification: on 5 seeds, breaks 1 door, 1 window, and 1 wooden furniture
// piece in the home_base building (plus checks a metal shelf/locker drops steel), verifying
// nav/collision updates, wood/steel + loot drops within the 22 v2 IDs, barricade blocking,
// non-breakable rejection, and full Reset restoration.

import { createRng } from '../core/rng.js';
import { createWorld, parseMap, TAGS, APPROVED_ITEM_IDS, APPROVED_ITEM_SET } from '../world/worldIndex.js';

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
  if (!doors.length || !wins.length || !furns.length) return `seed ${seed}: missing home door/window/furniture`;

  const door = doors[0];
  const win = wins[0];
  // Pick a wooden container in home_base first (e.g. cupboard / team_stash) so both wood + container contents are tested
  const furn = furns.find((f) => f.props?.dropItem === 'wood' && f.tags.includes(TAGS.CONTAINER) && f.props?.contents?.length > 0) ||
    furns.find((f) => f.props?.dropItem === 'wood') ||
    furns[0];

  // 1. Door: break -> passable & no vol; barricade -> blocked & vol; reset -> intact
  if (!w.breakObject(door.id, { silent: true })) return `seed ${seed}: breakObject(door) failed`;
  if (w.getObject(door.id)?.props?.state !== 'broken' || !w.isWalkable(door.tx, door.tz) || hasBlockingVolumeFor(w, door.id)) {
    return `seed ${seed}: broken door state/nav/collision mismatch`;
  }
  if (!w.barricade(door.id, { silent: true })) return `seed ${seed}: barricade(door) failed`;
  if (w.getObject(door.id)?.props?.state !== 'barricaded' || w.isWalkable(door.tx, door.tz) || !hasBlockingVolumeFor(w, door.id)) {
    return `seed ${seed}: barricaded door did not block`;
  }
  if (!w.resetBreakable(door.id, { silent: true })) return `seed ${seed}: resetBreakable(door) failed`;
  if (w.getObject(door.id)?.props?.state !== 'intact' || !w.isWalkable(door.tx, door.tz)) return `seed ${seed}: door reset failed`;

  // 2. Window: intact blocked -> break walkable (0 delay, no vol) -> barricade blocked -> reset intact blocked
  if (w.isWalkable(win.tx, win.tz) || !hasBlockingVolumeFor(w, win.id)) return `seed ${seed}: intact window not blocking`;
  if (!w.breakObject(win.id, { silent: true })) return `seed ${seed}: breakObject(window) failed`;
  const bWin = w.getObject(win.id);
  if (bWin?.props?.state !== 'broken' || bWin?.props?.climbDelaySec !== 0 || !w.isWalkable(win.tx, win.tz) || hasBlockingVolumeFor(w, win.id)) {
    return `seed ${seed}: broken window mismatch`;
  }
  if (!w.barricade(win.id, { silent: true })) return `seed ${seed}: barricade(window) failed`;
  if (w.isWalkable(win.tx, win.tz) || !hasBlockingVolumeFor(w, win.id)) return `seed ${seed}: barricaded window did not block`;
  if (!w.resetBreakable(win.id, { silent: true })) return `seed ${seed}: resetBreakable(window) failed`;
  if (w.getObject(win.id)?.props?.state !== 'intact' || w.isWalkable(win.tx, win.tz) || !hasBlockingVolumeFor(w, win.id)) {
    return `seed ${seed}: window reset failed`;
  }

  // 3. Wooden furniture: break -> clears nav/collision, drops wood + contents (all in 22 IDs) -> reset restores
  const origContents = (w.getObject(furn.id)?.props?.contents || []).map((c) => ({ ...c }));
  const expectedItem = w.getObject(furn.id)?.props?.dropItem || 'wood';
  const expectedQty = w.getObject(furn.id)?.props?.dropQty || 1;
  if (w.isWalkable(furn.tx, furn.tz) || !hasBlockingVolumeFor(w, furn.id)) return `seed ${seed}: intact furniture not blocking`;
  if (!w.breakObject(furn.id, { silent: true })) return `seed ${seed}: breakObject(furniture) failed`;
  if (w.getObject(furn.id)?.props?.state !== 'broken' || !w.isWalkable(furn.tx, furn.tz) || hasBlockingVolumeFor(w, furn.id)) {
    return `seed ${seed}: broken furniture nav/collision not cleared`;
  }
  const drop = w.getObject(`drop_${furn.id}`);
  const dropContents = drop?.props?.contents || [];
  if (!drop || (dropContents.find((e) => e.item === expectedItem)?.qty || 0) < expectedQty) {
    return `seed ${seed}: missing ${expectedItem} drop on ${furn.id}`;
  }
  for (const e of dropContents) {
    if (!APPROVED_ITEM_SET.has(e.item)) return `seed ${seed}: unapproved drop item ${e.item}`;
  }
  for (const origItem of origContents) {
    if ((dropContents.find((e) => e.item === origItem.item)?.qty || 0) < origItem.qty) {
      return `seed ${seed}: container item ${origItem.item} not dropped`;
    }
  }
  if (!w.resetBreakable(furn.id, { silent: true })) return `seed ${seed}: resetBreakable(furniture) failed`;
  if (w.getObject(furn.id)?.props?.state !== 'intact' || w.isWalkable(furn.tx, furn.tz) ||
      !hasBlockingVolumeFor(w, furn.id) || w.getObject(`drop_${furn.id}`) !== null) {
    return `seed ${seed}: furniture reset failed`;
  }

  // 4. Metal locker/shelf drops steel & resets cleanly
  const metalFurn = w.objectsWith(TAGS.FURNITURE).find((f) => f.props?.dropItem === 'steel' && f.tags.includes(TAGS.BLOCKS_MOVE));
  if (metalFurn) {
    w.breakObject(metalFurn.id, { silent: true });
    const mDrop = w.getObject(`drop_${metalFurn.id}`)?.props?.contents || [];
    if ((mDrop.find((e) => e.item === 'steel')?.qty || 0) < 1) return `seed ${seed}: metal ${metalFurn.id} did not drop steel`;
    w.resetBreakable(metalFurn.id, { silent: true });
  }

  // 5. Non-breakables reject breakObject
  const tree = w.objectsWith(TAGS.CHOPPABLE)[0];
  const veh = w.getObjects().find((o) => o.kind === 'vehicle');
  const wall = w.objectsWith(TAGS.ARMY_WALL)[0];
  if ((tree && w.breakObject(tree.id, { silent: true })) ||
      (veh && w.breakObject(veh.id, { silent: true })) ||
      (wall && w.breakObject(wall.id, { silent: true }))) {
    return `seed ${seed}: non-breakable accepted breakObject`;
  }
  return null;
}

export function checkBreakablesMultiSeed(world, options = {}) {
  const { rawMap, config, lootTables } = options;
  const seeds = Array.isArray(options.seeds) && options.seeds.length >= 5 ? options.seeds : DEFAULT_SEEDS;
  if (!rawMap) return { pass: false, details: 'rawMap missing for 5-seed breakable test' };
  const fails = [];
  for (const s of seeds) {
    const err = testOneSeed(rawMap, config, lootTables, s);
    if (err) fails.push(err);
  }
  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.slice(0, 3).join('; ')
      : `5 seeds (${seeds.join(',')}) passed: door, window, wood/steel furniture break/barricade/drop/reset OK`,
  };
}

// === WC-06B: STRICT 22-ITEM v2 LOOT CHART ALLOWLIST ===
export function checkItemChartAllowlist(world, config, lootTables) {
  const fails = [];
  let checkedRefs = 0;

  const verifyId = (ctxLabel, id) => {
    checkedRefs += 1;
    if (!APPROVED_ITEM_SET.has(id)) fails.push(`${ctxLabel}:${id}`);
  };

  // 1. settings.json -> items must match the exact 22 approved IDs
  const cfgItems = Object.keys(config?.items || {});
  if (cfgItems.length !== APPROVED_ITEM_IDS.length) {
    fails.push(`settingsItemsCount=${cfgItems.length}!=${APPROVED_ITEM_IDS.length}`);
  }
  for (const id of cfgItems) verifyId('settings.items', id);
  for (const reqId of APPROVED_ITEM_IDS) {
    if (!cfgItems.includes(reqId)) fails.push(`missingInSettings:${reqId}`);
  }

  // 2. settings.json -> breakables.furniture drops (wood or steel only, both in 22)
  const furnBreak = config?.breakables?.furniture || {};
  if (furnBreak.dropItem) verifyId('breakables.dropItem', furnBreak.dropItem);
  for (const [fType, spec] of Object.entries(furnBreak.byType || {})) {
    const dropItem = typeof spec === 'object' ? spec.item : (furnBreak.dropItem || 'wood');
    verifyId(`breakables.${fType}`, dropItem);
    if (dropItem !== 'wood' && dropItem !== 'steel') fails.push(`nonWoodSteelDrop:${fType}=${dropItem}`);
  }

  // 3. lootTables.json -> guaranteedByPlace & tables
  for (const [placeId, rules] of Object.entries(lootTables?.guaranteedByPlace || {})) {
    for (const rule of rules || []) verifyId(`guaranteed.${placeId}`, rule.item);
  }
  for (const [tableId, def] of Object.entries(lootTables?.tables || {})) {
    for (const entry of def?.entries || []) verifyId(`table.${tableId}`, entry.item);
  }

  // 4. Live world containers & floor drops
  for (const obj of world.getObjects()) {
    if (!Array.isArray(obj.props?.contents)) continue;
    for (const entry of obj.props.contents) verifyId(`container.${obj.id}`, entry.item);
  }

  return {
    pass: checkedRefs > 0 && fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `${checkedRefs} item references across settings, lootTables, break drops & containers strictly within the 22 v2 IDs`,
  };
}
