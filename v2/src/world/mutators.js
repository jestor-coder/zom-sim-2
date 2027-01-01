// === MUTATORS ===
// Single writer for all world state mutations (PURE: no Three.js, no DOM, no window).
// Every mutator validates, logs one line, refreshes nav/collision caches, and emits world:changed.

import { TAGS } from './tags.js';
import { isBreakableObject, getFurnitureBreakDrop } from './breakables.js';
import { makeFenceSegmentObject } from './fencePerimeter.js';
import { makeWreckVehicleObject } from './clutterPlacement.js';
import { makeGardenPlotObject } from './gardens.js';

function addItemToList(list, item, qty) {
  const n = Math.max(1, Math.floor(Number(qty) || 1));
  const hit = list.find((e) => e.item === item);
  if (hit) hit.qty += n;
  else list.push({ item, qty: n });
}

export function createWorldMutators(state, { navGrid, collision }) {
  const tileSizeM = state.map.tileSizeM;
  const breakCfg = state.config?.breakables || {};
  function commitChange(type, id, details = {}, options = {}) {
    if (!options.skipRebuild) {
      navGrid.rebuild();
      collision.rebuildVolumes();
    }
    if (!options.silent) {
      if (state.log) state.log.info('MUTATE', `${type} ${id}`, details);
      if (state.events) state.events.emit('world:changed', { type, id, ...details });
    }
  }
  function getMutable(id) {
    return state.objectsById.get(id) || null;
  }
  const mapSize = state.map.size;
  function addTagIndexEntry(tag, obj) {
    if (!state.tagIndex) return;
    let list = state.tagIndex.get(tag);
    if (!list) { list = []; state.tagIndex.set(tag, list); }
    if (!list.includes(obj)) list.push(obj);
  }
  function removeTagIndexEntry(tag, obj) {
    if (!state.tagIndex) return;
    const list = state.tagIndex.get(tag);
    if (!list) return;
    const idx = list.indexOf(obj);
    if (idx !== -1) list.splice(idx, 1);
  }
  function addDynamicObject(obj) {
    state.objects.push(obj);
    state.objectsById.set(obj.id, obj);
    if (Array.isArray(obj.tags)) {
      for (let i = 0; i < obj.tags.length; i += 1) addTagIndexEntry(obj.tags[i], obj);
    }
    const { tx, tz, w, d } = obj.footprint;
    for (let z = tz; z < tz + d; z += 1) {
      for (let x = tx; x < tx + w; x += 1) {
        const key = `${x},${z}`;
        let bucket = state.tileIndex.get(key);
        if (!bucket) { bucket = []; state.tileIndex.set(key, bucket); }
        bucket.push(obj);
        if (state.tileGrid && x >= 0 && x < mapSize && z >= 0 && z < mapSize) {
          state.tileGrid[z * mapSize + x] = bucket;
        }
      }
    }
  }
  function removeDynamicObject(id) {
    const obj = state.objectsById.get(id);
    if (!obj) return;
    state.objectsById.delete(id);
    const idx = state.objects.indexOf(obj);
    if (idx !== -1) state.objects.splice(idx, 1);
    if (Array.isArray(obj.tags)) {
      for (let i = 0; i < obj.tags.length; i += 1) removeTagIndexEntry(obj.tags[i], obj);
    }
    const { tx, tz, w, d } = obj.footprint;
    for (let z = tz; z < tz + d; z += 1) {
      for (let x = tx; x < tx + w; x += 1) {
        const key = `${x},${z}`;
        const bucket = state.tileIndex.get(key);
        if (!bucket) continue;
        const bi = bucket.indexOf(obj);
        if (bi !== -1) bucket.splice(bi, 1);
      }
    }
  }
  function syncDoorBuildingLock(doorObj, locked) {
    if (doorObj.kind !== 'door' || !doorObj.props.buildingId) return;
    const bldg = getMutable(doorObj.props.buildingId);
    if (bldg && Array.isArray(bldg.props.doors)) {
      for (const d of bldg.props.doors) {
        if (d.id === doorObj.id) d.locked = locked;
      }
      bldg.props.locked = bldg.props.doors.every((d) => Boolean(d.locked));
    }
  }
  function setTag(id, tag, enabled = true, options = {}) {
    const obj = getMutable(id);
    if (!obj || typeof tag !== 'string' || !tag) return false;
    const has = obj.tags.includes(tag);
    if (enabled && !has) {
      obj.tags.push(tag);
      addTagIndexEntry(tag, obj);
      commitChange('setTag', id, { tag, enabled: true }, options);
      return true;
    }
    if (!enabled && has) {
      obj.tags = obj.tags.filter((t) => t !== tag);
      removeTagIndexEntry(tag, obj);
      commitChange('setTag', id, { tag, enabled: false }, options);
      return true;
    }
    return false;
  }
  function setLocked(id, locked, options = {}) {
    const obj = getMutable(id);
    if (!obj) return false;
    const next = Boolean(locked);
    if (obj.props.locked === next) return true;
    obj.props.locked = next;
    if (obj.kind === 'door') {
      syncDoorBuildingLock(obj, next);
    } else if (obj.kind === 'building' && Array.isArray(obj.props.doorIds)) {
      for (const doorId of obj.props.doorIds) {
        const d = getMutable(doorId);
        if (d) d.props.locked = next;
      }
      if (Array.isArray(obj.props.doors)) {
        for (const d of obj.props.doors) d.locked = next;
      }
    }
    commitChange('setLocked', id, { locked: next, buildingId: obj.props.buildingId || obj.id }, options);
    return true;
  }
  function setGlass(id, glassState, options = {}) {
    const obj = getMutable(id);
    if (!obj || (glassState !== 'intact' && glassState !== 'broken')) return false;
    obj.props.glass = glassState;
    if (obj.kind === 'window' && obj.props.state !== 'barricaded') {
      obj.props.state = glassState;
      obj.props.climbDelaySec = glassState === 'broken'
        ? (Number(breakCfg.window?.brokenClimbDelaySec) || 0)
        : (Number(breakCfg.window?.climbDelaySec) || 1.2);
    }
    commitChange('setGlass', id, { glass: glassState, buildingId: obj.props.buildingId || null }, options);
    return true;
  }
  function setBoarded(id, boarded, options = {}) {
    const obj = getMutable(id);
    if (!obj) return false;
    const next = Boolean(boarded);
    obj.props.boarded = next;
    if (obj.kind === 'window' || obj.kind === 'door') {
      if (next) obj.props.state = 'barricaded';
      else obj.props.state = obj.props.hp === 0 || obj.props.glass === 'broken' ? 'broken' : 'intact';
    }
    commitChange('setBoarded', id, { kind: obj.kind, boarded: next, buildingId: obj.props.buildingId || null }, options);
    return true;
  }
  function setTreeAlive(id, alive, options = {}) {
    const obj = getMutable(id);
    if (!obj || obj.kind !== 'tree') return false;
    const next = Boolean(alive);
    if (obj.props.alive === next) return true;
    obj.props.alive = next;
    commitChange('setTreeAlive', id, { alive: next }, options);
    return true;
  }
  function setSegmentState(id, segmentState, options = {}) {
    const obj = getMutable(id);
    if (!obj) return false;
    const broken = segmentState === 'broken' || segmentState === 'destroyed';
    obj.props.state = String(segmentState);
    obj.props.broken = broken;
    commitChange('setSegmentState', id, { state: obj.props.state, broken }, options);
    return true;
  }

  // === BREAK_OBJECT ===
  function breakObject(id, options = {}) {
    const obj = getMutable(id);
    if (!isBreakableObject(obj)) return false;

    const buildingId = obj.props?.buildingId || null;
    const droppedItems = [];

    if (obj.kind === 'window') {
      Object.assign(obj.props, { state: 'broken', hp: 0, glass: 'broken', boarded: false, barricadeHp: 0, climbDelaySec: Number(breakCfg.window?.brokenClimbDelaySec) || 0 });
    } else if (obj.kind === 'door') {
      Object.assign(obj.props, { state: 'broken', hp: 0, locked: false, boarded: false, barricadeHp: 0 });
      syncDoorBuildingLock(obj, false);
    } else if (obj.kind === 'fence_segment') {
      Object.assign(obj.props, { state: 'broken', hp: 0, broken: true });
    } else if (obj.kind === 'furniture') {
      if (obj.props.state === 'broken') return true;
      obj.props.state = 'broken';
      obj.props.hp = 0;
      obj.props.broken = true;

      const matDrop = getFurnitureBreakDrop(obj, breakCfg);
      addItemToList(droppedItems, matDrop.item, matDrop.qty);
      if (Array.isArray(obj.props.contents) && obj.props.contents.length > 0) {
        for (const entry of obj.props.contents) {
          addItemToList(droppedItems, entry.item, entry.qty);
        }
        obj.props.contents = [];
      }

      const dropId = `drop_${obj.id}`;
      removeDynamicObject(dropId);
      const dropTx = obj.tx;
      const dropTz = obj.tz;
      addDynamicObject({
        id: dropId, kind: 'floor_drop', name: `${obj.name || 'Debris'} Drops`,
        tags: [TAGS.FLOOR_DROP, TAGS.LOOTABLE], anchorTx: dropTx, anchorTz: dropTz,
        tx: dropTx, tz: dropTz, w: 1, d: 1, facing: 'S',
        pose: { x: (dropTx + 0.5) * tileSizeM, y: 0, z: (dropTz + 0.5) * tileSizeM, facing: 'S' },
        footprint: { tx: dropTx, tz: dropTz, w: 1, d: 1 }, bounds: { sizeX: 0.7, sizeY: 0.25, sizeZ: 0.7 },
        sizeId: null, asset: null, interactionPoints: { search: { tx: dropTx, tz: dropTz, facing: 'S' } },
        props: { buildingId, sourceObjectId: obj.id, contents: droppedItems.map((e) => ({ ...e })) },
      });
    }

    commitChange('breakObject', id, { kind: obj.kind, buildingId, state: 'broken', droppedItems }, options);
    return true;
  }
  function barricade(id, options = {}) {
    const obj = getMutable(id);
    if (!obj || (obj.kind !== 'window' && obj.kind !== 'door')) return false;
    obj.props.state = 'barricaded';
    obj.props.boarded = true;
    obj.props.barricadeHp = Number(breakCfg[obj.kind]?.barricadeHp) || 60;
    commitChange('barricade', id, { kind: obj.kind, buildingId: obj.props.buildingId || null, state: 'barricaded' }, options);
    return true;
  }
  function resetBreakable(id, options = {}) {
    const obj = getMutable(id);
    if (!isBreakableObject(obj)) return false;
    const init = obj.props?._initialBreakable;
    if (!init) return false;

    obj.props.hp = init.hp;
    obj.props.maxHp = init.maxHp;
    obj.props.state = init.state;
    obj.props.boarded = init.boarded;
    obj.props.barricadeHp = 0;

    if (obj.kind === 'window') {
      obj.props.glass = init.glass || 'intact';
      obj.props.climbDelaySec = init.climbDelaySec ?? 1.2;
    } else if (obj.kind === 'door') {
      obj.props.locked = init.locked;
      syncDoorBuildingLock(obj, init.locked);
    } else if (obj.kind === 'furniture') {
      obj.props.broken = init.broken;
      if (init.contents) {
        obj.props.contents = init.contents.map((e) => ({ item: e.item, qty: e.qty }));
      }
      removeDynamicObject(`drop_${obj.id}`);
    }

    commitChange('resetBreakable', id, { kind: obj.kind, buildingId: obj.props.buildingId || null, state: obj.props.state }, options);
    return true;
  }
  function syncMeshBounds(boundsList, options = {}) {
    if (!Array.isArray(boundsList)) return 0;
    let updated = 0;
    for (const entry of boundsList) {
      if (!entry || !entry.id) continue;
      const obj = getMutable(entry.id);
      if (!obj) continue;
      obj.meshBounds = {
        minX: entry.minX, minY: entry.minY, minZ: entry.minZ,
        maxX: entry.maxX, maxY: entry.maxY, maxZ: entry.maxZ,
      };
      updated += 1;
    }
    collision.rebuildVolumes();
    if (!options.silent && state.log) {
      state.log.info('COLLISION', `Synced ${updated} rendered mesh bounds into collision world`);
    }
    return updated;
  }
  function putInContainer(id, itemId, qty = 1, options = {}) {
    const obj = getMutable(id);
    const amount = Math.floor(Number(qty) || 0);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || typeof itemId !== 'string' || !itemId || amount <= 0) return false;
    if (!Array.isArray(obj.props.contents)) obj.props.contents = [];
    addItemToList(obj.props.contents, itemId, amount);
    commitChange('putInContainer', id, { item: itemId, qty: amount }, { ...options, skipRebuild: true });
    return true;
  }
  function takeFromContainer(id, itemId, qty = 1, options = {}) {
    const obj = getMutable(id);
    const amount = Math.floor(Number(qty) || 0);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || !Array.isArray(obj.props.contents) || amount <= 0) return 0;
    const idx = obj.props.contents.findIndex((e) => e.item === itemId);
    if (idx === -1) return 0;
    const taken = Math.min(amount, obj.props.contents[idx].qty);
    obj.props.contents[idx].qty -= taken;
    if (obj.props.contents[idx].qty <= 0) obj.props.contents.splice(idx, 1);
    commitChange('takeFromContainer', id, { item: itemId, qty: taken }, { ...options, skipRebuild: true });
    return taken;
  }
  function damageBreakable(id, amount, options = {}) {
    const obj = getMutable(id);
    if (!isBreakableObject(obj)) return { ok: false, reason: 'not_breakable' };
    const dmg = Math.max(0, Number(amount) || 0);
    if (dmg <= 0) return { ok: false, reason: 'invalid_damage' };

    if (obj.props.state === 'barricaded' || obj.props.boarded) {
      const curB = Math.max(0, Number(obj.props.barricadeHp ?? breakCfg[obj.kind]?.barricadeHp ?? 60));
      const nextB = Math.max(0, curB - dmg);
      obj.props.barricadeHp = nextB;
      if (nextB <= 0) {
        setBoarded(id, false, options);
        return { ok: true, unboarded: true, broken: obj.props.state === 'broken', hp: obj.props.hp, barricadeHp: 0 };
      }
      return { ok: true, unboarded: false, broken: false, hp: obj.props.hp, barricadeHp: nextB };
    }

    if (obj.props.state === 'broken') {
      return { ok: true, broken: true, hp: 0, barricadeHp: 0, reason: 'already_broken' };
    }

    const curHp = Math.max(0, Number(obj.props.hp ?? breakCfg[obj.kind]?.hp ?? 30));
    const nextHp = Math.max(0, curHp - dmg);
    obj.props.hp = nextHp;
    if (nextHp <= 0) {
      breakObject(id, options);
      return { ok: true, broken: true, hp: 0, barricadeHp: 0 };
    }
    if (obj.kind === 'fence_segment') {
      commitChange('damageBreakable', id, { kind: 'fence_segment', hp: nextHp, maxHp: obj.props.maxHp }, { ...options, skipRebuild: true });
    }
    return { ok: true, broken: false, hp: nextHp, barricadeHp: 0 };
  }
  function addFenceSegment({ tx, tz, facing = 'N', material = 'wood', hp = 60, buildingId = null, isGate = false }, options = {}) {
    const fx = Math.floor(Number(tx));
    const fz = Math.floor(Number(tz));
    if (!Number.isInteger(fx) || !Number.isInteger(fz) || !navGrid.inBounds(fx, fz)) return null;
    let id = `fence_${fx}_${fz}`;
    if (state.objectsById.has(id)) {
      const existing = state.objectsById.get(id);
      if (existing.kind === 'fence_segment' && existing.props?.broken) removeDynamicObject(id);
      else return null;
    }
    const obj = makeFenceSegmentObject(
      { id, tx: fx, tz: fz, facing, material, hp, buildingId, isGate: Boolean(isGate) },
      tileSizeM,
      state.config?.scale?.targets?.fence || null
    );
    addDynamicObject(obj);
    commitChange('addFenceSegment', id, { kind: 'fence_segment', tx: fx, tz: fz, material: obj.props.material, isGate: Boolean(isGate) }, options);
    return id;
  }
  function upgradeFenceSegmentObj(id, nextMaterial, nextHp, options = {}) {
    const obj = getMutable(id);
    if (!obj || obj.kind !== 'fence_segment') return false;
    obj.props.material = String(nextMaterial);
    obj.props.hp = Math.max(1, Number(nextHp) || 120);
    obj.props.maxHp = obj.props.hp;
    obj.props.state = 'intact';
    obj.props.broken = false;
    obj.name = obj.props.isGate ? `${obj.props.material} gate` : `${obj.props.material} fence`;
    if (!obj.props.isGate && !obj.tags.includes(TAGS.BLOCKS_MOVE)) { obj.tags.push(TAGS.BLOCKS_MOVE); addTagIndexEntry(TAGS.BLOCKS_MOVE, obj); }
    commitChange('upgradeFenceSegment', id, { kind: 'fence_segment', material: obj.props.material, hp: obj.props.hp }, options);
    return true;
  }
  function addWreckVehicle(spec, options = {}) {
    if (!spec?.id || state.objectsById.has(spec.id) || !spec.searchIp) return null;
    const obj = makeWreckVehicleObject(spec, tileSizeM, state.config);
    addDynamicObject(obj); commitChange('addWreckVehicle', obj.id, { kind: 'vehicle', isWreck: true }, options); return obj.id;
  }
  function removeWreckVehicle(id, options = {}) {
    const obj = getMutable(id); if (!obj || !obj.props?.isWreck) return false;
    removeDynamicObject(id); commitChange('removeWreckVehicle', id, { kind: 'vehicle', isWreck: true }, options); return true;
  }
  function addGardenPlot(spec, options = {}) {
    if (!spec?.id || state.objectsById.has(spec.id) || !spec.searchIp) return null;
    const obj = makeGardenPlotObject(spec, tileSizeM);
    addDynamicObject(obj); commitChange('addGardenPlot', obj.id, { kind: 'garden_plot', buildingId: obj.props.buildingId }, { ...options, skipRebuild: true }); return obj.id;
  }
  function updateGardenPlot(id, patch, options = {}) {
    const obj = getMutable(id); if (!obj || obj.kind !== 'garden_plot' || !patch) return false;
    if (patch.state !== undefined) obj.props.state = String(patch.state);
    if (Number.isFinite(patch.readyAtGameSec)) obj.props.readyAtGameSec = Number(patch.readyAtGameSec);
    if (patch.lastTendedAtGameSec !== undefined) obj.props.lastTendedAtGameSec = patch.lastTendedAtGameSec;
    if (Number.isFinite(patch.harvests)) obj.props.harvests = Math.max(0, Math.floor(patch.harvests));
    if (Array.isArray(patch.contents)) obj.props.contents = patch.contents.map((c) => ({ item: c.item, qty: c.qty }));
    commitChange('updateGardenPlot', id, { kind: 'garden_plot', state: obj.props.state }, { ...options, skipRebuild: true }); return true;
  }
  function setHelicopterCollider(spec, options = {}) {
    if (!spec || !Number.isFinite(spec.x) || !Number.isFinite(spec.z)) return null;
    const id = String(spec.id || 'endgame_helicopter'); removeDynamicObject(id);
    const tx = Math.floor(Number(spec.tx ?? Math.floor(spec.x / tileSizeM))), tz = Math.floor(Number(spec.tz ?? Math.floor(spec.z / tileSizeM)));
    const w = Math.max(1, Math.floor(Number(spec.w ?? 3))), d = Math.max(1, Math.floor(Number(spec.d ?? 1)));
    addDynamicObject({ id, kind: 'helicopter', name: 'Extraction Helicopter', tags: ['helicopter', TAGS.BLOCKS_MOVE], anchorTx: tx, anchorTz: tz, tx, tz, w, d, facing: 'E', pose: { x: Number(spec.x), y: 0, z: Number(spec.z), facing: 'E' }, footprint: { tx, tz, w, d }, bounds: { sizeX: Number(spec.sizeX ?? 7.2), sizeY: Number(spec.sizeY ?? 3.6), sizeZ: Number(spec.sizeZ ?? 2.8) }, meshBounds: spec.meshBounds ? { ...spec.meshBounds } : null, sizeId: 'helicopter', asset: null, interactionPoints: {}, props: { landed: true } });
    commitChange('setHelicopterCollider', id, { kind: 'helicopter', landed: true }, options); return id;
  }
  function clearHelicopterCollider(id = 'endgame_helicopter', options = {}) {
    if (!state.objectsById.has(id)) return false; removeDynamicObject(id);
    commitChange('clearHelicopterCollider', id, { kind: 'helicopter', landed: false }, options); return true;
  }
  return {
    setTag, setLocked, setGlass, setBoarded, setTreeAlive, setSegmentState, breakObject, barricade, resetBreakable, damageBreakable,
    addFenceSegment, upgradeFenceSegmentObj, addWreckVehicle, removeWreckVehicle, addGardenPlot, updateGardenPlot, setHelicopterCollider, clearHelicopterCollider, syncMeshBounds, putInContainer, takeFromContainer,
  };
}


