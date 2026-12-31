// === SURVIVOR_MEMORY ===
// Per-survivor perception memory storing only objects actually seen in view cone + LOS
// and noises heard via perception.whoHears. Stale entries drop automatically; queries
// return copies sorted nearest-first. Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
const CONTAINER_KIND_TAGS = new Set(['fridge','cupboard','shelf','crate','locker','weapon_locker','weapon_rack','ammo_crate','medical_cabinet','wardrobe','team_stash','container']);

function isSightBlocker(obj) {
  if (!obj || !Array.isArray(obj.tags)) return false;
  if (obj.kind === 'tree' && obj.props?.alive === false) return false;
  if (obj.kind === 'furniture' && (obj.props?.state === 'broken' || obj.props?.broken === true)) return false;
  if (obj.tags.includes(TAGS.BREAKABLE) && obj.props?.broken === true) return false;
  return obj.tags.includes(TAGS.BLOCKS_SIGHT);
}

const DEFAULT_MEMORY = Object.freeze({
  scanEveryGameSec: 30,
  staleGameHours: 48,
  maxEntries: 300,
  maxNoises: 20,
});

function resolveMemConfig(config) {
  const m = config?.memory || {};
  return {
    scanEveryGameSec: Math.max(1, Number(m.scanEveryGameSec ?? DEFAULT_MEMORY.scanEveryGameSec)),
    staleGameHours: Math.max(0.1, Number(m.staleGameHours ?? DEFAULT_MEMORY.staleGameHours)),
    maxEntries: Math.max(1, Math.floor(Number(m.maxEntries ?? DEFAULT_MEMORY.maxEntries))),
    maxNoises: Math.max(1, Math.floor(Number(m.maxNoises ?? DEFAULT_MEMORY.maxNoises))),
  };
}

function deriveObjectKindAndState(obj) {
  const firstTag = (Array.isArray(obj.tags) && obj.tags.length > 0) ? String(obj.tags[0]) : String(obj.kind || 'object');

  if (obj.kind === 'tree') {
    if (obj.props?.alive === false) return { kind: 'stump', state: 'chopped' };
    return { kind: firstTag, state: 'intact' };
  }
  if (obj.kind === 'door') {
    if (obj.props?.state === 'broken') return { kind: firstTag, state: 'broken' };
    if (obj.props?.state === 'barricaded' || obj.props?.boarded) return { kind: firstTag, state: 'barricaded' };
    if (obj.props?.locked) return { kind: firstTag, state: 'locked' };
    if (obj.tags?.includes('door_open') || !obj.tags?.includes(TAGS.BLOCKS_MOVE)) return { kind: firstTag, state: 'open' };
    return { kind: firstTag, state: 'closed' };
  }
  if (obj.kind === 'window') {
    if (obj.props?.state === 'barricaded' || obj.props?.boarded) return { kind: firstTag, state: 'barricaded' };
    if (obj.props?.state === 'broken' || obj.props?.glass === 'broken') return { kind: firstTag, state: 'broken' };
    return { kind: firstTag, state: 'intact' };
  }
  if (obj.kind === 'furniture') {
    const isLoot = Boolean(obj.tags?.includes(TAGS.LOOTABLE) || Array.isArray(obj.props?.contents));
    const fType = String(obj.props?.furnitureType || '');
    const cTag = isLoot ? (CONTAINER_KIND_TAGS.has(fType) ? fType : (obj.tags.find((t) => CONTAINER_KIND_TAGS.has(t)) || 'container')) : firstTag;
    if (obj.props?.state === 'broken' || obj.props?.broken) return { kind: cTag, state: 'broken', lootable: isLoot };
    if (obj.props?.locked) return { kind: cTag, state: 'locked', lootable: isLoot };
    if (Array.isArray(obj.props?.contents)) {
      const c = obj.props.contents; // 'nofood' = loot but no food, so hungry bots skip it and explore
      return { kind: cTag, state: c.length === 0 ? 'empty' : (c.some((it) => it?.item === 'food') ? 'has_loot' : 'nofood'), lootable: isLoot };
    }
    return { kind: cTag, state: 'intact', lootable: isLoot };
  }
  if (obj.kind === 'vehicle' && Array.isArray(obj.props?.contents)) {
    const c = obj.props.contents; // match furniture 'nofood' so scans never reset searched cars to 'has_loot'
    return { kind: firstTag, state: c.length === 0 ? 'empty' : (c.some((it) => it?.item === 'food') ? 'has_loot' : 'nofood'), lootable: true };
  }
  if (obj.kind === 'garden_plot') return { kind: 'garden_plot', state: obj.props?.state === 'ripe' ? 'ripe' : 'growing', readyAtGameSec: Number.isFinite(obj.props?.readyAtGameSec) ? Number(obj.props.readyAtGameSec) : null };
  if (obj.kind === 'floor_drop') return { kind: firstTag, state: (Array.isArray(obj.props?.contents) && obj.props.contents.length > 0) ? 'has_loot' : 'empty' };
  const st = obj.props?.state ||
    (obj.props?.broken ? 'broken' : (obj.props?.open ? 'open' : (obj.props?.locked ? 'locked' : 'intact')));
  return { kind: firstTag, state: String(st) };
}

function getSightProbePoint(origin, obj, tileSizeM) {
  const ox = Number(obj.pose?.x ?? 0);
  const oz = Number(obj.pose?.z ?? 0);
  // Use the edge probe for anything tagged blocksSight (even a chopped tree), since LOS volumes may still contain it
  if (!isSightBlocker(obj) && !(Array.isArray(obj.tags) && obj.tags.includes(TAGS.BLOCKS_SIGHT))) return { x: ox, z: oz };

  let minX; let maxX; let minZ; let maxZ;
  if (obj.kind === 'building' && obj.footprint) {
    minX = obj.footprint.tx * tileSizeM;
    maxX = (obj.footprint.tx + obj.footprint.w) * tileSizeM;
    minZ = obj.footprint.tz * tileSizeM;
    maxZ = (obj.footprint.tz + obj.footprint.d) * tileSizeM;
  } else if (obj.meshBounds) {
    minX = obj.meshBounds.minX;
    maxX = obj.meshBounds.maxX;
    minZ = obj.meshBounds.minZ;
    maxZ = obj.meshBounds.maxZ;
  } else {
    const hx = (Number(obj.bounds?.sizeX) || 1) * 0.5;
    const hz = (Number(obj.bounds?.sizeZ) || 1) * 0.5;
    minX = ox - hx; maxX = ox + hx;
    minZ = oz - hz; maxZ = oz + hz;
  }

  // Closest point on the object's exterior box, stepped slightly outward so its own blocksSight AABB doesn't self-occlude
  const cx = Math.max(minX, Math.min(origin.x, maxX));
  const cz = Math.max(minZ, Math.min(origin.z, maxZ));
  const vx = origin.x - cx;
  const vz = origin.z - cz;
  const vLen = Math.hypot(vx, vz);
  if (vLen < 1e-5) return { x: origin.x, z: origin.z };
  const pad = Math.min(0.08, vLen * 0.5);
  return { x: cx + (vx / vLen) * pad, z: cz + (vz / vLen) * pad };
}

function isObjectVisible(origin, facingVec, obj, perc, opts, tileSizeM, closeM, halfConeCos, maxRange) {
  const ox = Number(obj.pose?.x);
  const oz = Number(obj.pose?.z);
  if (!Number.isFinite(ox) || !Number.isFinite(oz)) return false;

  const dx = ox - origin.x;
  const dz = oz - origin.z;
  const distCenter = Math.hypot(dx, dz);
  const objRadius = obj.kind === 'building' && obj.footprint
    ? Math.hypot(obj.footprint.w, obj.footprint.d) * tileSizeM * 0.5
    : Math.max(Number(obj.bounds?.sizeX) || 0, Number(obj.bounds?.sizeZ) || 0) * 0.5;

  if (distCenter > maxRange + objRadius) return false;

  // Preserve cone rejection when center is outside closeM (even if a large surface edge touches closeM)
  if (obj.kind !== 'building' && distCenter > closeM) {
    const cosAngle = (dx * facingVec.x + dz * facingVec.z) / distCenter;
    if (cosAngle < halfConeCos) return false;
  }

  const probe = getSightProbePoint(origin, obj, tileSizeM);
  return Boolean(perc.inViewCone(origin, facingVec, probe, opts));
}

function cloneEntry(e) {
  const o = { id: e.id, kind: e.kind, x: e.x, z: e.z, state: e.state, seenAt: e.seenAt };
  if (e.rep && typeof e.rep === 'object') o.rep = { ...e.rep };
  if (e.swept !== undefined) o.swept = Boolean(e.swept);
  if (e.searched !== undefined) o.searched = Boolean(e.searched);
  if (Array.isArray(e.contents)) o.contents = e.contents.map((c) => ({ item: c.item, qty: c.qty }));
  if (e.buildingId) o.buildingId = String(e.buildingId);
  if (e.lootable !== undefined) o.lootable = Boolean(e.lootable);
  if (e.localKnowledge) o.localKnowledge = true;
  if (Number.isFinite(e.readyAtGameSec)) o.readyAtGameSec = Number(e.readyAtGameSec);
  return o;
}

function cloneNoise(n) {
  return { kind: 'noise', source: n.source, x: n.x, z: n.z, heardAt: n.heardAt };
}

function cloneTeammate(t) {
  return {
    id: String(t.id),
    name: String(t.name || t.id),
    dead: Boolean(t.dead),
    escaped: Boolean(t.escaped),
    deathDay: Number.isFinite(t.deathDay) ? Math.floor(Number(t.deathDay)) : null,
    x: Number.isFinite(t.x) ? Number(t.x) : null,
    z: Number.isFinite(t.z) ? Number(t.z) : null,
    place: String(t.place || 'outdoors'),
    weapon: (t.weapon === null || t.weapon === undefined || t.weapon === '') ? null : String(t.weapon),
    seenAt: Number.isFinite(t.seenAt) ? Number(t.seenAt) : 0,
    day: Math.max(1, Math.floor(Number(t.day || 1))),
    via: String(t.via || 'seen'),
  };
}

export function resolveShortPlaceForPoint(world, x, z) {
  if (!world || !Number.isFinite(x) || !Number.isFinite(z)) return 'outdoors';
  const ts = Number(world.getMapInfo?.()?.tileSizeM) || 2;
  if (typeof world.objectsWith === 'function') {
    for (const b of world.objectsWith(TAGS.BUILDING)) {
      const fp = b?.footprint;
      if (fp && x >= fp.tx * ts && x <= (fp.tx + fp.w) * ts && z >= fp.tz * ts && z <= (fp.tz + fp.d) * ts) return String(b.id);
    }
  }
  if (typeof world.getPlaces === 'function') {
    const tx = Math.floor(x / ts); const tz = Math.floor(z / ts);
    for (const p of world.getPlaces()) {
      const b = p?.bounds;
      if (b && tx >= b.tx && tx < b.tx + b.w && tz >= b.tz && tz < b.tz + b.d) return String(p.id);
    }
  }
  return 'outdoors';
}

// === CREATE_MEMORY ===
export function createMemory(initial = null) {
  const objects = new Map(); // id -> { id, kind, x, z, state, seenAt }
  const noises = [];         // [{ kind: 'noise', source, x, z, heardAt }]
  const teammates = new Map(); // botId -> last-seen/last-heard/radio teammate info
  let lastScanAt = null;
  let lastOriginX = 0;
  let lastOriginZ = 0;
  let lastFacing = null;
  let lastWorldVersion = null;
  let lastSightKey = '';
  let lastSeenIds = [];

  function prune(gameTimeSec, memCfg) {
    const staleSec = memCfg.staleGameHours * 3600;
    const now = Number(gameTimeSec) || 0;

    const hasFoodOrMed = (e) => Array.isArray(e?.contents) && e.contents.some((c) => c && c.qty > 0 && (c.item === 'food' || c.item === 'water_bottle' || c.item === 'antibiotics' || c.item === 'bandage' || c.item === 'medkit'));
    const isPinned = (e) => Boolean(e.localKnowledge || e.kind === 'water_source' || e.searched || hasFoodOrMed(e));
    for (const [id, entry] of objects.entries()) {
      if (!isPinned(entry) && now - entry.seenAt > staleSec) objects.delete(id);
    }
    for (let i = noises.length - 1; i >= 0; i -= 1) if (now - noises[i].heardAt > staleSec) noises.splice(i, 1);
    while (noises.length > memCfg.maxNoises) noises.shift();

    const maxObjects = Math.max(0, memCfg.maxEntries - noises.length);
    if (objects.size > maxObjects) {
      const sorted = [...objects.values()].filter((e) => !isPinned(e)).sort((a, b) => a.seenAt - b.seenAt);
      for (let i = 0; i < objects.size - maxObjects && i < sorted.length; i += 1) objects.delete(sorted[i].id);
    }
  }

  // === SCAN ===
  function scan(body, world, perception, gameTimeSec, config = null, options = {}) {
    if (!body || !world) return { scanned: false, seen: 0 };
    const perc = perception || world;
    if (!perc || typeof perc.inViewCone !== 'function') return { scanned: false, seen: 0 };

    const memCfg = resolveMemConfig(config);
    const now = Number(gameTimeSec) || 0;
    const force = Boolean(options?.force);

    if (!force && lastScanAt !== null && (now - lastScanAt) < memCfg.scanEveryGameSec) {
      return { scanned: false, seen: 0 };
    }
    lastScanAt = now;

    const origin = { x: Number(body.x) || 0, z: Number(body.z) || 0 };
    lastOriginX = origin.x;
    lastOriginZ = origin.z;

    // botBody facing is atan2(dx, dz), so forward unit vector is (sin(facing), cos(facing))
    const facingRad = Number(body.facing) || 0;
    const facingVec = { x: Math.sin(facingRad), z: Math.cos(facingRad) };

    const tInfo = typeof world.getTime === 'function' ? world.getTime() : null;
    const nightStart = Number(config?.time?.nightStart ?? 20);
    const dawn = Number(config?.time?.dawn ?? 6);
    const isNight = tInfo
      ? (typeof tInfo.isNight === 'boolean' ? tInfo.isNight : (tInfo.hour >= nightStart || tInfo.hour < dawn))
      : false;
    const hasFlashlight = typeof body.hasItem === 'function' ? body.hasItem('flashlight', 1) : false;

    const survCfg = config?.perception?.survivor || { dayM: 40, coneDeg: 120, nightM: 15, flashlightM: 25, closeM: 3 };
    const maxRange = isNight
      ? (hasFlashlight ? Number(survCfg.flashlightM ?? 25) : Number(survCfg.nightM ?? 15))
      : Number(survCfg.dayM ?? 40);
    const closeM = Number(survCfg.closeM ?? 3);
    const halfConeCos = Math.cos(((Number(survCfg.coneDeg ?? 120) * 0.5) * Math.PI) / 180) - 1e-6;
    const tileSizeM = Number(world.getMapInfo?.()?.tileSizeM) || 2;
    const coneOpts = { kind: 'survivor', night: isNight, flashlight: hasFlashlight };

    const worldVersion = options?.worldVersion;
    const sightKey = `${isNight ? 1 : 0}:${hasFlashlight ? 1 : 0}`;
    let zombiesSeen = 0;
    const curDay = Math.max(1, Math.floor(Number(tInfo?.day ?? (Math.floor(now / 86400) + 1))));
    const liveSurvivors = Array.isArray(options?.survivors) ? options.survivors : [];
    for (const s of liveSurvivors) {
      if (!s || !s.id || s.id === body.id || s.escaped) continue;
      if (perc.inViewCone(origin, facingVec, { x: s.x, z: s.z }, coneOpts)) {
        const prevT = teammates.get(s.id);
        teammates.set(s.id, cloneTeammate({
          id: s.id, name: s.name || prevT?.name || s.id,
          dead: Boolean(s.dead || prevT?.dead),
          escaped: Boolean(s.escaped || prevT?.escaped),
          deathDay: s.dead ? (s.deathDay || prevT?.deathDay || curDay) : (prevT?.deathDay || null),
          x: Number(s.x), z: Number(s.z),
          place: resolveShortPlaceForPoint(world, s.x, s.z),
          weapon: s.heldItem || 'none',
          seenAt: now, day: curDay, via: 'seen',
        }));
      }
    }

    const liveZombies = Array.isArray(options?.zombies) ? options.zombies : [];
    const aliveZombieIds = new Set();
    const fleeTrackM = Math.min(maxRange, Number(config?.brain?.fleeDistM ?? 20));
    for (const z of liveZombies) {
      if (!z || z.dead || z.hp <= 0) continue;
      aliveZombieIds.add(z.id);
      if (perc.inViewCone(origin, facingVec, { x: z.x, z: z.z }, coneOpts)) {
        objects.set(z.id, { id: z.id, kind: 'zombie', x: Number(z.x), z: Number(z.z), state: String(z.state || 'WANDER'), seenAt: now });
        zombiesSeen += 1;
      } else if (body.running && objects.has(z.id) && Math.hypot(z.x - origin.x, z.z - origin.z) <= fleeTrackM && perc.hasLineOfSight(origin, { x: z.x, z: z.z })) {
        objects.set(z.id, { id: z.id, kind: 'zombie', x: Number(z.x), z: Number(z.z), state: String(z.state || 'WANDER'), seenAt: now });
      }
    }

    if (!force && worldVersion !== undefined && worldVersion === lastWorldVersion &&
        sightKey === lastSightKey && lastFacing !== null &&
        Math.hypot(origin.x - lastOriginX, origin.z - lastOriginZ) < 0.05 &&
        Math.abs(facingRad - lastFacing) < 0.02) {
      for (const id of lastSeenIds) {
        const entry = objects.get(id);
        if (!entry) continue;
        entry.seenAt = now;
        if (entry.kind === 'tree' && world.getObject?.(id)?.props?.alive === false) { entry.kind = 'stump'; entry.state = 'chopped'; }
      }
      prune(now, memCfg);
      return { scanned: true, seen: lastSeenIds.length + zombiesSeen, zombiesSeen };
    }
    lastFacing = facingRad;
    lastWorldVersion = worldVersion ?? null;
    lastSightKey = sightKey;

    const allObjects = Array.isArray(options?.cachedObjects) ? options.cachedObjects : world.getObjects();
    const presentIds = new Set();
    const seenIds = [];
    let seenCount = 0;

    for (const obj of allObjects) {
      if (!obj || !obj.id || obj.kind === 'spawn_marker' || obj.kind === 'bush' || obj.kind === 'streetlamp') continue;
      presentIds.add(obj.id);
      if (!isObjectVisible(origin, facingVec, obj, perc, coneOpts, tileSizeM, closeM, halfConeCos, maxRange)) {
        continue;
      }
      const prev = objects.get(obj.id);
      const d = deriveObjectKindAndState(obj);
      const rec = { id: obj.id, kind: d.kind, x: Number(obj.pose.x), z: Number(obj.pose.z), state: (prev?.swept && obj.kind === 'building') ? 'swept' : d.state, seenAt: now };
      if (obj.props?.buildingId) rec.buildingId = String(obj.props.buildingId);
      if (d.lootable !== undefined) rec.lootable = d.lootable;
      if (obj.kind === 'garden_plot' && Number.isFinite(d.readyAtGameSec)) { rec.readyAtGameSec = d.readyAtGameSec; rec.state = now >= d.readyAtGameSec ? 'ripe' : 'growing'; }
      if (prev?.rep) rec.rep = { ...prev.rep };
      if (prev?.swept !== undefined) rec.swept = prev.swept;
      if (prev?.searched !== undefined) rec.searched = prev.searched;
      if (Array.isArray(prev?.contents)) rec.contents = prev.contents.map((c) => ({ item: c.item, qty: c.qty }));
      if (prev?.localKnowledge) rec.localKnowledge = true;
      objects.set(obj.id, rec);
      seenIds.push(obj.id);
      seenCount += 1;
    }
    lastSeenIds = seenIds;

    for (const [id, entry] of objects.entries()) {
      if (entry.kind === 'tree' && world.getObject?.(id)?.props?.alive === false && perc.inViewCone(origin, facingVec, { x: entry.x, z: entry.z }, coneOpts)) {
        entry.kind = 'stump'; entry.state = 'chopped'; entry.seenAt = now; continue;
      }
      if (presentIds.has(id) || aliveZombieIds.has(id)) continue;
      if (perc.inViewCone(origin, facingVec, { x: entry.x, z: entry.z }, coneOpts)) objects.delete(id);
    }

    prune(now, memCfg);
    return { scanned: true, seen: seenCount + zombiesSeen, zombiesSeen };
  }

  function hear(event, gameTimeSec, config = null) {
    if (!event) return null;
    const memCfg = resolveMemConfig(config);
    const now = Number(gameTimeSec) || 0;
    const rec = {
      kind: 'noise',
      source: String(event.sourceId || event.source || event.kind || 'unknown'),
      x: Number(event.x) || 0,
      z: Number(event.z) || 0,
      heardAt: now,
    };
    noises.push(rec);
    prune(now, memCfg);
    return cloneNoise(rec);
  }

  function recall(kind = null, fromOrigin = null) {
    const ox = Number.isFinite(fromOrigin?.x) ? fromOrigin.x : lastOriginX;
    const oz = Number.isFinite(fromOrigin?.z) ? fromOrigin.z : lastOriginZ;
    const distSq = (pt) => (pt.x - ox) * (pt.x - ox) + (pt.z - oz) * (pt.z - oz);

    if (kind === 'noise') {
      return noises.map(cloneNoise).sort((a, b) => distSq(a) - distSq(b));
    }

    const list = [];
    for (const entry of objects.values()) {
      if (!kind || entry.kind === kind) list.push(cloneEntry(entry));
    }
    list.sort((a, b) => distSq(a) - distSq(b));
    return list;
  }

  const knows = (id) => objects.has(String(id));

  function get(id) {
    const found = objects.get(String(id));
    return found ? cloneEntry(found) : null;
  }

  const getNoises = () => noises.map(cloneNoise);

  const count = () => objects.size + noises.length;

  function update(id, patch, gameTimeSec = null) {
    const key = String(id || '');
    if (!key) return false;
    if (patch === null) {
      return objects.delete(key);
    }
    const existing = objects.get(key);
    if (!existing) return false;
    if (patch.kind !== undefined) existing.kind = String(patch.kind);
    if (patch.state !== undefined) existing.state = String(patch.state);
    if (patch.rep && typeof patch.rep === 'object') existing.rep = { ...patch.rep };
    if (patch.swept !== undefined) existing.swept = Boolean(patch.swept);
    if (patch.searched !== undefined) existing.searched = Boolean(patch.searched);
    if (Array.isArray(patch.contents)) existing.contents = patch.contents.map((c) => ({ item: c.item, qty: c.qty }));
    if (patch.buildingId !== undefined) existing.buildingId = patch.buildingId ? String(patch.buildingId) : undefined;
    if (patch.lootable !== undefined) existing.lootable = Boolean(patch.lootable);
    if (patch.readyAtGameSec !== undefined) existing.readyAtGameSec = Number.isFinite(patch.readyAtGameSec) ? Number(patch.readyAtGameSec) : undefined;
    if (Number.isFinite(patch.x)) existing.x = Number(patch.x);
    if (Number.isFinite(patch.z)) existing.z = Number(patch.z);
    if (Number.isFinite(gameTimeSec)) existing.seenAt = Number(gameTimeSec);
    return true;
  }
  function seed(entry) {
    if (!entry || !entry.id || objects.has(String(entry.id))) return false;
    objects.set(String(entry.id), cloneEntry(entry));
    return true;
  }

  function noteTeammate(id, patch = {}) {
    const key = String(id || '');
    if (!key) return false;
    const prev = teammates.get(key) || { id: key, name: key, dead: false, escaped: false, deathDay: null, x: null, z: null, place: 'outdoors', weapon: null, seenAt: 0, day: 1, via: 'heard' };
    const nextDead = Boolean(prev.dead || patch.dead);
    const nextRec = cloneTeammate({
      ...prev,
      ...patch,
      id: key,
      name: patch.name || prev.name || key,
      dead: nextDead,
      escaped: Boolean(prev.escaped || patch.escaped),
      deathDay: nextDead ? (patch.deathDay ?? prev.deathDay ?? patch.day ?? prev.day ?? 1) : null,
      x: patch.x !== undefined ? (Number.isFinite(patch.x) ? Number(patch.x) : null) : prev.x,
      z: patch.z !== undefined ? (Number.isFinite(patch.z) ? Number(patch.z) : null) : prev.z,
      weapon: patch.weapon !== undefined ? ((patch.weapon === null || patch.weapon === '') ? null : String(patch.weapon)) : prev.weapon,
      place: patch.place !== undefined ? String(patch.place || 'outdoors') : prev.place,
    });
    teammates.set(key, nextRec);
    return true;
  }

  function getTeammate(id) {
    const found = teammates.get(String(id || ''));
    return found ? cloneTeammate(found) : null;
  }

  const getTeammates = () => [...teammates.values()].map(cloneTeammate);

  function clear() { objects.clear(); noises.length = 0; teammates.clear(); lastScanAt = null; lastFacing = null; lastWorldVersion = null; lastSightKey = ''; lastSeenIds = []; }

  function serialize() {
    return {
      lastScanAt,
      lastOriginX,
      lastOriginZ,
      objects: [...objects.values()].map(cloneEntry),
      noises: noises.map(cloneNoise),
      ...(teammates.size ? { teammates: [...teammates.values()].map(cloneTeammate) } : {}),
    };
  }

  function restore(data) {
    clear();
    if (!data || typeof data !== 'object') return false;
    lastScanAt = Number.isFinite(data.lastScanAt) ? Number(data.lastScanAt) : null;
    lastOriginX = Number(data.lastOriginX ?? 0);
    lastOriginZ = Number(data.lastOriginZ ?? 0);
    if (Array.isArray(data.objects)) for (const e of data.objects) if (e && e.id) objects.set(String(e.id), cloneEntry(e));
    if (Array.isArray(data.noises)) for (const n of data.noises) if (n) noises.push(cloneNoise(n));
    if (Array.isArray(data.teammates)) for (const t of data.teammates) if (t && t.id) teammates.set(String(t.id), cloneTeammate(t));
    return true;
  }

  if (initial) restore(initial);

  return { scan, hear, recall, knows, get, update, seed, noteTeammate, getTeammate, getTeammates, getNoises, count, clear, serialize, restore, toJSON: serialize, load: restore };
}
