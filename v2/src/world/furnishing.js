// === FURNISHING ===
// Pure map-agnostic seeded interior furnisher & loot container roller.
// Zero Three.js, zero DOM, zero hardcoded town coordinates or building names.

import { TAGS } from './tags.js';
import { resolveObjectBounds } from './collision.js';

const TYPE_PRIORITY = [
  'maple_house', 'hospital', 'police', 'pharmacy', 'grocery', 'diner', 'cafe',
  'motel', 'hardware', 'garage', 'gas_station', 'warehouse', 'barracks',
  'armoury', 'watchtower', 'church', 'town_hall', 'house', 'shop', 'civic',
];
const CARDINALS = [[0, -1, 'S'], [0, 1, 'N'], [-1, 0, 'E'], [1, 0, 'W']];
const keyOf = (tx, tz) => `${tx},${tz}`;

function addItemToContents(contents, item, qty) {
  const amount = Math.max(1, Math.floor(Number(qty) || 1));
  const existing = contents.find((e) => e.item === item);
  if (existing) existing.qty += amount;
  else contents.push({ item, qty: amount });
}

function pickWeighted(entries, rng) {
  if (!Array.isArray(entries) || !entries.length) return null;
  let total = 0;
  for (const e of entries) total += Math.max(0, Number(e.weight) || 0);
  if (total <= 0) return entries[0].item;
  let roll = (rng ? rng.next() : 0.5) * total;
  for (const e of entries) {
    roll -= Math.max(0, Number(e.weight) || 0);
    if (roll <= 0) return e;
  }
  return entries[entries.length - 1];
}

function shuffleWithRng(list, rng) {
  const arr = [...list];
  if (!rng) return arr;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.next() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function resolveBuildingFurnishingKey(bldg, furnishingTable) {
  if (!bldg || !furnishingTable) return null;
  const cands = new Set([bldg.props?.category, bldg.sizeId, ...(Array.isArray(bldg.tags) ? bldg.tags : [])]);
  return TYPE_PRIORITY.find((k) => cands.has(k) && Array.isArray(furnishingTable[k])) || null;
}

function bfsInterior(start, innerSet, blockedSet) {
  const startKey = keyOf(start.tx, start.tz);
  if (!innerSet.has(startKey) || blockedSet.has(startKey)) return new Set();
  const visited = new Set([startKey]);
  const queue = [start.tx, start.tz];
  for (let head = 0; head < queue.length; head += 2) {
    const cx = queue[head];
    const cz = queue[head + 1];
    for (const [dx, dz] of CARDINALS) {
      const nx = cx + dx;
      const nz = cz + dz;
      const k = keyOf(nx, nz);
      if (innerSet.has(k) && !blockedSet.has(k) && !visited.has(k)) {
        visited.add(k);
        queue.push(nx, nz);
      }
    }
  }
  return visited;
}

function findAdjacentReachableIP(fp, reachSet) {
  for (let x = fp.tx; x < fp.tx + fp.w; x += 1) {
    if (reachSet.has(keyOf(x, fp.tz - 1))) return { tx: x, tz: fp.tz - 1, facing: 'S' };
    if (reachSet.has(keyOf(x, fp.tz + fp.d))) return { tx: x, tz: fp.tz + fp.d, facing: 'N' };
  }
  for (let z = fp.tz; z < fp.tz + fp.d; z += 1) {
    if (reachSet.has(keyOf(fp.tx - 1, z))) return { tx: fp.tx - 1, tz: z, facing: 'E' };
    if (reachSet.has(keyOf(fp.tx + fp.w, z))) return { tx: fp.tx + fp.w, tz: z, facing: 'W' };
  }
  return null;
}

function buildCandidateSlots(bldg) {
  const { tx, tz, w, d } = bldg.footprint;
  const x0 = tx + 1; const x1 = tx + w - 2;
  const z0 = tz + 1; const z1 = tz + d - 2;
  const wallSlots = []; const centerSlots = [];
  for (let z = z0; z <= z1; z += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const facings = [];
      if (z === z0) facings.push('S');
      if (z === z1) facings.push('N');
      if (x === x0) facings.push('E');
      if (x === x1) facings.push('W');
      if (facings.length) facings.forEach((facing) => wallSlots.push({ tx: x, tz: z, facing }));
      else centerSlots.push({ tx: x, tz: z, facing: 'S' });
    }
  }
  return { wallSlots, centerSlots };
}

const formatLabel = (s) => String(s || 'furniture').split('_').map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');

function furnishBuilding(bldg, existingObjs, recipe, scaleTargets, tileSizeM, rng) {
  const { tx, tz, w, d } = bldg.footprint;
  const doors = Array.isArray(bldg.props?.doors) ? bldg.props.doors : [];
  if (w < 3 || d < 3 || !doors.length) return [];

  const innerSet = new Set();
  for (let z = tz + 1; z <= tz + d - 2; z += 1) {
    for (let x = tx + 1; x <= tx + w - 2; x += 1) innerSet.add(keyOf(x, z));
  }

  const entryInside = doors[0].insideTile;
  const reservedNoBlock = new Set();
  const mustStayReachable = new Set();
  const blocked = new Set();

  for (const dr of doors) {
    if (dr.insideTile) { const k = keyOf(dr.insideTile.tx, dr.insideTile.tz); reservedNoBlock.add(k); mustStayReachable.add(k); }
  }
  for (const wi of bldg.props?.windows || []) {
    if (wi.insideTile) { const k = keyOf(wi.insideTile.tx, wi.insideTile.tz); reservedNoBlock.add(k); mustStayReachable.add(k); }
  }
  for (const obj of existingObjs) {
    if (obj.kind === 'building' || obj.kind === 'door' || obj.kind === 'window') continue;
    const ok = keyOf(obj.tx, obj.tz);
    if (!innerSet.has(ok)) continue;
    if (obj.kind === 'spawn_marker') {
      reservedNoBlock.add(ok); mustStayReachable.add(ok);
    } else if (obj.tags.includes(TAGS.BLOCKS_MOVE)) {
      blocked.add(ok); reservedNoBlock.add(ok);
      for (const ip of Object.values(obj.interactionPoints || {})) {
        if (ip && innerSet.has(keyOf(ip.tx, ip.tz))) {
          const ik = keyOf(ip.tx, ip.tz);
          reservedNoBlock.add(ik); mustStayReachable.add(ik);
        }
      }
    }
  }

  const { wallSlots, centerSlots } = buildCandidateSlots(bldg);
  const orderedWall = shuffleWithRng(wallSlots, rng);
  const orderedCenter = shuffleWithRng(centerSlots, rng);
  const sortedRecipe = [...recipe].sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2));

  const placed = [];
  const placedBlocking = [];
  let idxCounter = 0;

  for (const item of sortedRecipe) {
    const isRug = Boolean(item.nonBlocking) || (Array.isArray(item.tags) && item.tags.includes(TAGS.RUG));
    if (isRug) {
      const reachNow = bfsInterior(entryInside, innerSet, blocked);
      const spot = [...orderedCenter, ...orderedWall].find((s) => reachNow.has(keyOf(s.tx, s.tz)));
      if (!spot) continue;
      idxCounter += 1;
      placed.push({
        id: `furn_${bldg.id}_${idxCounter}`,
        kind: 'furniture',
        name: formatLabel(item.type),
        tags: [...new Set([TAGS.FURNITURE, ...(item.tags || [TAGS.RUG])])],
        anchorTx: spot.tx, anchorTz: spot.tz, tx: spot.tx, tz: spot.tz, w: 1, d: 1,
        facing: spot.facing,
        pose: { x: (spot.tx + 0.5) * tileSizeM, y: 0.08, z: (spot.tz + 0.5) * tileSizeM, facing: spot.facing },
        footprint: { tx: spot.tx, tz: spot.tz, w: 1, d: 1 },
        bounds: null,
        sizeId: item.sizeId || 'rug',
        asset: null,
        interactionPoints: {},
        props: { buildingId: bldg.id, furnitureType: item.type },
      });
      continue;
    }

    const pool = innerSet.size >= 24 ? [...orderedWall, ...orderedCenter] : orderedWall;
    let chosen = null;

    for (const slot of pool) {
      const probe = {
        kind: 'furniture', anchorTx: slot.tx, anchorTz: slot.tz, tx: slot.tx, tz: slot.tz, w: 1, d: 1,
        facing: slot.facing, sizeId: item.sizeId, footprint: { tx: slot.tx, tz: slot.tz, w: 1, d: 1 },
      };
      const fp = resolveObjectBounds(probe, scaleTargets, tileSizeM).footprint;
      let fits = true;
      const fpKeys = [];
      for (let z = fp.tz; z < fp.tz + fp.d && fits; z += 1) {
        for (let x = fp.tx; x < fp.tx + fp.w; x += 1) {
          const k = keyOf(x, z);
          if (!innerSet.has(k) || reservedNoBlock.has(k) || blocked.has(k)) { fits = false; break; }
          fpKeys.push(k);
        }
      }
      if (!fits) continue;

      const nextBlocked = new Set(blocked);
      fpKeys.forEach((k) => nextBlocked.add(k));
      const nextReach = bfsInterior(entryInside, innerSet, nextBlocked);

      let ok = true;
      for (const reqKey of mustStayReachable) if (!nextReach.has(reqKey)) { ok = false; break; }
      if (!ok) continue;

      const walkableCount = innerSet.size - nextBlocked.size;
      if (walkableCount <= 0 || nextReach.size < walkableCount) continue;
      if (innerSet.size > 2 && nextReach.size < Math.ceil(innerSet.size * 0.5)) continue;

      const myIp = findAdjacentReachableIP(fp, nextReach);
      if (!myIp) continue;
      for (const prev of placedBlocking) {
        if (prev.isContainer && !findAdjacentReachableIP(prev.fp, nextReach)) { ok = false; break; }
      }
      if (!ok) continue;

      chosen = { slot, fp, fpKeys, myIp };
      break;
    }

    if (!chosen) continue;
    chosen.fpKeys.forEach((k) => blocked.add(k));
    idxCounter += 1;
    const isContainer = Boolean(item.lootTable) || (Array.isArray(item.tags) && item.tags.includes(TAGS.CONTAINER));
    const isSleepable = Array.isArray(item.tags) && item.tags.includes(TAGS.SLEEPABLE);
    const ips = isContainer ? { search: chosen.myIp } : (isSleepable ? { sleep: chosen.myIp } : { use: chosen.myIp });

    const furnObj = {
      id: `furn_${bldg.id}_${idxCounter}`,
      kind: 'furniture',
      name: formatLabel(item.type),
      tags: [...new Set([TAGS.FURNITURE, TAGS.BLOCKS_MOVE, ...(item.tags || [item.type])])],
      anchorTx: chosen.slot.tx, anchorTz: chosen.slot.tz,
      tx: chosen.fp.tx, tz: chosen.fp.tz, w: chosen.fp.w, d: chosen.fp.d,
      facing: chosen.slot.facing,
      pose: {
        x: (chosen.fp.tx + chosen.fp.w * 0.5) * tileSizeM,
        y: 0,
        z: (chosen.fp.tz + chosen.fp.d * 0.5) * tileSizeM,
        facing: chosen.slot.facing,
      },
      footprint: chosen.fp,
      bounds: null,
      sizeId: item.sizeId,
      asset: null,
      interactionPoints: ips,
      props: {
        buildingId: bldg.id,
        furnitureType: item.type,
        ...(isContainer ? { lootTable: item.lootTable || 'house_cupboard', contents: [] } : {}),
        ...(item.locked ? { locked: true } : {}),
      },
    };
    placed.push(furnObj);
    placedBlocking.push({ obj: furnObj, fp: chosen.fp, isContainer });
  }

  const finalReach = bfsInterior(entryInside, innerSet, blocked);
  for (const entry of placedBlocking) {
    const ip = findAdjacentReachableIP(entry.fp, finalReach);
    if (!ip) continue;
    if (entry.isContainer) entry.obj.interactionPoints.search = ip;
    else if (entry.obj.tags.includes(TAGS.SLEEPABLE)) entry.obj.interactionPoints.sleep = ip;
    else entry.obj.interactionPoints.use = ip;
  }
  return placed;
}

// === POPULATE_LOOT ===
function populateLoot(allObjects, lootTables, rng) {
  if (!lootTables || typeof lootTables !== 'object') return;
  const tables = lootTables.tables || {};
  const guaranteedByPlace = lootTables.guaranteedByPlace || {};

  for (const obj of allObjects) {
    if (!obj.tags.includes(TAGS.LOOTABLE)) continue;
    if (!obj.props) obj.props = {};
    if (obj.kind === 'vehicle' && !obj.props.lootTable) {
      if (obj.sizeId === 'police_car') obj.props.lootTable = 'police_trunk';
      else if (obj.tags.includes('military') || obj.sizeId === 'army_truck') obj.props.lootTable = 'army_trunk';
      else obj.props.lootTable = 'vehicle_trunk';
    }
    if (!Array.isArray(obj.props.contents)) obj.props.contents = [];
    const td = obj.props.lootTable ? tables[obj.props.lootTable] : null;
    if (!td || !Array.isArray(td.entries)) continue;
    const minR = Array.isArray(td.rolls) ? td.rolls[0] : 1;
    const maxR = Array.isArray(td.rolls) ? td.rolls[1] : minR;
    const count = rng ? rng.int(minR, maxR) : minR;
    for (let r = 0; r < count; r += 1) {
      const picked = pickWeighted(td.entries, rng);
      if (picked?.item) {
        const qSpec = picked.qty;
        const q = Array.isArray(qSpec) ? (rng ? rng.int(qSpec[0], qSpec[1]) : qSpec[0]) : (Number.isFinite(qSpec) ? qSpec : 1);
        addItemToContents(obj.props.contents, picked.item, q);
      }
    }
  }

  const containersByBldg = new Map();
  for (const obj of allObjects) {
    if (obj.kind !== 'furniture' || !obj.tags.includes(TAGS.LOOTABLE)) continue;
    const bid = obj.props?.buildingId;
    if (!bid) continue;
    if (!containersByBldg.has(bid)) containersByBldg.set(bid, []);
    containersByBldg.get(bid).push(obj);
  }

  for (const [placeId, rules] of Object.entries(guaranteedByPlace)) {
    const containers = containersByBldg.get(placeId);
    if (!containers?.length || !Array.isArray(rules)) continue;
    for (const rule of rules) {
      const tag = rule.containerTag;
      const matching = containers.filter((c) => !tag || c.tags.includes(tag) || c.props?.furnitureType === tag);
      const targets = matching.length ? matching : containers;
      const qty = Math.max(1, Math.floor(Number(rule.qty) || 1));
      for (let u = 0; u < qty; u += 1) addItemToContents(targets[u % targets.length].props.contents, rule.item, 1);
    }
  }
}

// === GENERATE_FURNISHINGS ===
export function generateFurnishings(mapData, config, lootTables, rng) {
  const furnTable = config?.furnishing || {};
  const scaleTargets = config?.scale?.targets || {};
  const existing = mapData.objects;
  const generated = [];

  for (const obj of existing) {
    if (obj.kind !== 'building' || !obj.props?.hollow) continue;
    const typeKey = resolveBuildingFurnishingKey(obj, furnTable);
    if (!typeKey) continue;
    const items = furnishBuilding(obj, existing, furnTable[typeKey], scaleTargets, mapData.tileSizeM, rng ? rng.fork(`furnish_${obj.id}`) : null);
    obj.props.furnitureIds = items.map((f) => f.id);
    obj.props.furnishingType = typeKey;
    generated.push(...items);
  }

  populateLoot([...existing, ...generated], lootTables, rng ? rng.fork('loot') : null);
  return generated;
}
