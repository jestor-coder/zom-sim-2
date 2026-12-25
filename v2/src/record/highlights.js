// === HIGHLIGHTS_CATALOG ===
// Pure display/logging catalog of notable run moments (kills, deaths, nice loot, drama, endgame).
// Read-only hooks only (polls botLog by seq, reads drama.getMoments(), optional pickup hook).
// No video recording, no MediaRecorder, no API keys, zero gameplay impact. Zero Three/DOM/window.

import { TAGS } from '../world/worldIndex.js';
import { formatClockStamp } from '../bots/botLog.js';
import { resolveValuesConfig } from '../bots/itemValue.js';
import { redact } from '../ai/aiStats.js';

const NICE_LOOT_EXPLICIT = new Set(['fire_axe', 'bat', 'pistol', 'shotgun', 'rifle', 'grenade', 'antibiotics', 'military_armour', 'police_vest', 'backpack']);
const EXCLUDED_LOOT_ITEMS = new Set([
  'food', 'water_bottle', 'empty_bottle', 'pistol_ammo', 'shotgun_ammo', 'rifle_ammo',
  'wood', 'concrete', 'steel', 'bandage', 'flare',
]);
const ITEM_LABELS = Object.freeze({ fire_axe: 'Fire Axe', bat: 'Bat', pistol: 'Pistol', shotgun: 'Shotgun', rifle: 'Rifle', grenade: 'Grenade', antibiotics: 'Antibiotics', military_armour: 'Military Armour', police_vest: 'Police Vest', backpack: 'Backpack' });
const ITEM_ICONS = Object.freeze({ fire_axe: '🪓', bat: '🏏', pistol: '🔫', shotgun: '🔫', rifle: '🔫', grenade: '💣', antibiotics: '💊', military_armour: '🛡️', police_vest: '🦺', backpack: '🎒' });
const DRAMA_ICONS = Object.freeze({ bigFight: '🔥', savedLife: '🛡️', betrayal: '🗡️', refusedAntibiotics: '💊', infected: '☣️', goSolo: '🧭', bigPromiseKept: '🤝' });

let modulePickupHook = null;
export function setPickupHook(fn) { modulePickupHook = typeof fn === 'function' ? fn : null; }
export function notifyHighlightPickup(botId, itemId, fromId, world) {
  if (!modulePickupHook) return;
  try { modulePickupHook(botId, itemId, fromId, world); } catch { /* logging must never throw */ }
}

function redactAllKeys(text, apiKeys = '') {
  let out = redact(String(text ?? ''), '');
  if (Array.isArray(apiKeys)) {
    for (const k of apiKeys) if (k) out = redact(out, String(k));
  } else if (apiKeys) {
    out = redact(out, String(apiKeys));
  }
  return out;
}

export function resolveHighlightsConfig(config = null) {
  const h = config?.highlights || {};
  return {
    maxEntries: Math.max(1, Math.floor(Number(h.maxEntries ?? 300))),
    mergeWindowGameSec: Math.max(0, Number(h.mergeWindowGameSec ?? 300)),
    lootMinValue: Number(h.lootMinValue ?? 2),
  };
}

export function isNiceLootItem(itemId, config = null) {
  const id = String(itemId || '').trim();
  if (!id || EXCLUDED_LOOT_ITEMS.has(id)) return false;
  const hCfg = resolveHighlightsConfig(config);
  const vc = resolveValuesConfig(config);
  const baseVal = Number(vc.base?.[id] ?? 0);
  if (NICE_LOOT_EXPLICIT.has(id)) return baseVal >= hCfg.lootMinValue || baseVal === 0;
  const tags = config?.items?.[id]?.tags;
  return Boolean(Array.isArray(tags) && tags.includes('weapon') && baseVal >= hCfg.lootMinValue);
}

export function prettyItemName(itemId) {
  const id = String(itemId || '');
  return ITEM_LABELS[id] || id.split('_').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'Item';
}

const formatPlaceId = (id) => String(id || '').replace(/_/g, ' ').trim();

export function parseStampInfo(stamp) {
  const m = String(stamp || '').match(/D(\d+)\s+(\d{1,2}):(\d{2})/);
  if (!m) return { day: 1, gameTimeSec: 28800, gameTime: String(stamp || 'D1 08:00') };
  const day = Math.max(1, Number(m[1])), hr = Number(m[2]), min = Number(m[3]);
  return { day, gameTimeSec: (day - 1) * 86400 + hr * 3600 + min * 60, gameTime: `D${day} ${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}` };
}

export function resolvePlaceName(world, x, z, fromId = null) {
  if (!world) return '';
  if (fromId && typeof world.getObject === 'function') {
    const obj = world.getObject(fromId);
    if (obj?.props?.buildingId) {
      const b = world.getObject(obj.props.buildingId);
      if (b) return b.name || formatPlaceId(b.id);
    }
    if (obj && (obj.kind === 'building' || obj.kind === 'landing_zone')) return obj.name || formatPlaceId(obj.id);
  }
  if (!Number.isFinite(x) || !Number.isFinite(z)) return '';
  const ts = Number(world.getMapInfo?.()?.tileSizeM) || 2;
  if (typeof world.objectsWith === 'function') {
    for (const b of world.objectsWith(TAGS.BUILDING)) {
      const fp = b?.footprint;
      if (fp && x >= fp.tx * ts && x <= (fp.tx + fp.w) * ts && z >= fp.tz * ts && z <= (fp.tz + fp.d) * ts) {
        return b.name || formatPlaceId(b.id);
      }
    }
  }
  if (typeof world.getPlaces === 'function') {
    const tx = Math.floor(x / ts), tz = Math.floor(z / ts);
    for (const p of world.getPlaces()) {
      const b = p?.bounds;
      if (b && tx >= b.tx && tx < b.tx + b.w && tz >= b.tz && tz < b.tz + b.d) return p.name || formatPlaceId(p.id);
    }
  }
  return '';
}

function matchesFilter(entry, filter) {
  const f = String(filter || 'all').toLowerCase();
  if (f === 'all' || !f) return true;
  if (f === 'kill' || f === 'kills') return entry.kind === 'kill';
  if (f === 'loot') return entry.kind === 'loot';
  if (f === 'death' || f === 'deaths') return entry.kind === 'death';
  if (f === 'drama') return entry.kind === 'drama' || entry.kind === 'endgame';
  return entry.kind === f;
}

// === CREATE_HIGHLIGHTS ===
export function createHighlights({ config = null, world = null, botManager = null, clock = null, enabled = true, onNewEntry = null } = {}) {
  const cfg = resolveHighlightsConfig(config);
  let active = Boolean(enabled), nextId = 1, lastBotLogSeq = 0;
  const entries = [];
  const archivedLines = [];
  const seenDramaKeys = new Set();
  const listeners = new Set();
  const emitChange = () => { for (const fn of [...listeners]) { try { fn(); } catch { /* ignore */ } } };

  function botDisplay(botId, botsList) {
    const list = Array.isArray(botsList) ? botsList : (botManager?.getBots?.() || []);
    const b = botId ? list.find((o) => o && o.id === botId) : null;
    const n = String(b?.name || '').trim();
    return (n && !/^bot\s*\d+$/i.test(n)) ? n : String(botId || '');
  }

  function findBotPos(botId, botsList, fallbackObj = null) {
    const list = Array.isArray(botsList) ? botsList : (botManager?.getBots?.() || []);
    const b = botId ? list.find((o) => o && o.id === botId) : null;
    if (b && Number.isFinite(b.x) && Number.isFinite(b.z)) return { x: b.x, z: b.z };
    if (fallbackObj?.pose && Number.isFinite(fallbackObj.pose.x)) return { x: fallbackObj.pose.x, z: fallbackObj.pose.z };
    const home = world?.objectsWith?.(TAGS.HOME_BASE)?.[0];
    return home?.pose ? { x: home.pose.x, z: home.pose.z } : { x: 0, z: 0 };
  }

  function addEntry(raw) {
    if (!active || !raw || !raw.kind) return null;
    const kind = String(raw.kind);
    const botIds = Array.isArray(raw.botIds) ? raw.botIds.map(String).filter(Boolean) : [];
    const primaryBot = botIds[0] || '';
    const place = redactAllKeys(String(raw.place || '').trim());
    const gameTimeSec = Math.max(0, Math.round(Number(raw.gameTimeSec ?? 0)));
    const day = Math.max(1, Math.floor(Number(raw.day ?? (Math.floor(gameTimeSec / 86400) + 1))));
    const gameTime = String(raw.gameTime || `D${day} 00:00`);
    const itemId = raw.itemId ? String(raw.itemId) : null;
    const subKind = raw.subKind ? String(raw.subKind) : null;
    const icon = String(raw.icon || '⭐');
    const label = redactAllKeys(String(raw.label || '').trim());
    const x = Number.isFinite(raw.x) ? Math.round(Number(raw.x) * 100) / 100 : 0;
    const z = Number.isFinite(raw.z) ? Math.round(Number(raw.z) * 100) / 100 : 0;

    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const e = entries[i];
      if (e.kind !== kind || (e.botIds[0] || '') !== primaryBot || (e.place || '') !== place) continue;
      if (kind === 'loot' && itemId && e.itemId && e.itemId !== itemId) continue;
      if ((kind === 'drama' || kind === 'endgame') && subKind && e.subKind && e.subKind !== subKind) continue;
      if (Math.abs(gameTimeSec - e.gameTimeSec) <= cfg.mergeWindowGameSec) {
        e.count = (e.count || 1) + 1;
        e.gameTimeSec = Math.max(e.gameTimeSec, gameTimeSec);
        e.gameTime = gameTime; e.day = day; e.x = x; e.z = z;
        if (kind === 'kill' && primaryBot) e.label = `⚔️ ${botDisplay(primaryBot)} killed ${e.count} zombies`;
        else if (kind === 'loot' && primaryBot && e.itemId) {
          e.label = `${e.icon} ${botDisplay(primaryBot)} found ${e.count}x ${prettyItemName(e.itemId)}${place ? ` at ${place}` : ''}`;
        }
        emitChange();
        return { ...e, botIds: [...e.botIds] };
      }
    }

    const rec = { id: `hl_${nextId++}`, day, gameTime, gameTimeSec, kind, subKind, itemId, icon, botIds, x, z, place, label, count: 1 };
    entries.push(rec);
    while (entries.length > cfg.maxEntries) { const d = entries.shift(); archivedLines.push(`  [${d.gameTime}] [${d.kind}] ${d.label}${d.place ? ` @ ${d.place}` : ''}`); } // v2.L3.20.17
    if (typeof onNewEntry === 'function') { try { onNewEntry({ ...rec, botIds: [...rec.botIds] }); } catch { /* ignore */ } }
    emitChange();
    return { ...rec, botIds: [...rec.botIds] };
  }

  function notePickup(botId, itemId, fromId = null, liveWorld = null) {
    if (!active || !botId || !isNiceLootItem(itemId, config)) return null;
    const w = liveWorld || world;
    const tInfo = clock?.getTime?.() || w?.getTime?.();
    const stamp = formatClockStamp(tInfo);
    const parsed = parseStampInfo(stamp);
    const gameTimeSec = Number.isFinite(botManager?.getElapsedGameSec?.())
      ? botManager.getElapsedGameSec()
      : (typeof w?.getGameTimeSec === 'function' ? w.getGameTimeSec() : parsed.gameTimeSec);
    const fromObj = fromId && w?.getObject ? w.getObject(fromId) : null;
    const pos = findBotPos(botId, null, fromObj);
    const place = resolvePlaceName(w, pos.x, pos.z, fromId);
    const icon = ITEM_ICONS[itemId] || '🎒';
    return addEntry({
      day: Math.max(1, Math.floor(Number(tInfo?.day ?? parsed.day))), gameTime: stamp, gameTimeSec,
      kind: 'loot', itemId: String(itemId), icon, botIds: [String(botId)], x: pos.x, z: pos.z, place,
      label: `${icon} ${botDisplay(botId)} found a ${prettyItemName(itemId)}${place ? ` at ${place}` : ''}`,
    });
  }

  function noteHelicopterLanded(timeInfo = null, helipad = null) {
    if (!active) return null;
    const tInfo = timeInfo || clock?.getTime?.() || world?.getTime?.();
    const stamp = formatClockStamp(tInfo);
    const parsed = parseStampInfo(stamp);
    const place = helipad?.label || (helipad?.id ? formatPlaceId(helipad.id) : 'helipad');
    return addEntry({
      day: Math.max(1, Math.floor(Number(tInfo?.day ?? parsed.day))), gameTime: stamp, gameTimeSec: parsed.gameTimeSec,
      kind: 'endgame', subKind: 'helicopter', icon: '🚁', botIds: [],
      x: Number(helipad?.x ?? 0), z: Number(helipad?.z ?? 0), place,
      label: `🚁 Helicopter landed at ${place}`,
    });
  }

  function handleBotLogEntry(e, botsList, w) {
    if (!e || !e.ok) return;
    const info = parseStampInfo(e.time);
    const act = e.action;
    if (act === 'kill') {
      const weapon = String(e.target || '').trim().split(/\s+/)[1] || '';
      const pos = findBotPos(e.botId, botsList);
      const place = resolvePlaceName(w, pos.x, pos.z);
      addEntry({
        day: info.day, gameTime: info.gameTime, gameTimeSec: info.gameTimeSec,
        kind: 'kill', icon: '⚔️', botIds: [e.botId], x: pos.x, z: pos.z, place,
        label: `⚔️ ${botDisplay(e.botId, botsList)} killed a zombie${weapon ? ` (${weapon})` : ''}`,
      });
    } else if (act === 'death') {
      const pos = findBotPos(e.botId, botsList);
      const place = resolvePlaceName(w, pos.x, pos.z);
      addEntry({
        day: info.day, gameTime: info.gameTime, gameTimeSec: info.gameTimeSec,
        kind: 'death', icon: '💀', botIds: [e.botId], x: pos.x, z: pos.z, place,
        label: `💀 ${botDisplay(e.botId, botsList)} died`,
      });
    } else if (act === 'equip') {
      const wpn = String(e.target || '').trim();
      if (!wpn || wpn === 'none' || !isNiceLootItem(wpn, config)) return;
      const recentLoot = entries.find((h) => h.kind === 'loot' && h.botIds[0] === e.botId && Math.abs(info.gameTimeSec - h.gameTimeSec) <= 120);
      if (recentLoot) { recentLoot.equipped = true; emitChange(); }
    } else if (act === 'wave' && (e.reason === 'horde' || e.reason === 'siege')) {
      const home = w?.objectsWith?.(TAGS.HOME_BASE)?.[0];
      const pos = home?.pose ? { x: home.pose.x, z: home.pose.z } : { x: 0, z: 0 };
      const place = home ? (home.name || formatPlaceId(home.id)) : '';
      addEntry({
        day: info.day, gameTime: info.gameTime, gameTimeSec: info.gameTimeSec,
        kind: 'endgame', subKind: e.reason, icon: '🌊', botIds: [], x: pos.x, z: pos.z, place,
        label: `🌊 ${e.reason === 'horde' ? 'Horde' : 'Siege'} started (${e.target})`,
      });
    } else if (act === 'escape') {
      const pos = findBotPos(e.botId, botsList);
      const place = resolvePlaceName(w, pos.x, pos.z) || 'helipad';
      addEntry({
        day: info.day, gameTime: info.gameTime, gameTimeSec: info.gameTimeSec,
        kind: 'endgame', subKind: 'escape', icon: '🚁', botIds: [e.botId], x: pos.x, z: pos.z, place,
        label: `🚁 ${botDisplay(e.botId, botsList)} escaped on the helicopter`,
      });
    }
  }

  function poll({ botLog = null, bots = null, drama = null, world: pollWorld = null } = {}) {
    if (!active) return 0;
    const w = pollWorld || world;
    const botsList = Array.isArray(bots) ? bots : (botManager?.getBots?.() || []);
    const beforeLen = entries.length;
    const srcLog = botLog || botManager?.botLog || null;
    if (srcLog && typeof srcLog.getEntries === 'function') {
      const logRows = srcLog.getEntries();
      const maxSeq = logRows.length ? Number(logRows[logRows.length - 1]?.seq || 0) : 0;
      if (maxSeq < lastBotLogSeq) lastBotLogSeq = 0;
      for (const e of logRows) {
        if (!e || e.seq <= lastBotLogSeq) continue;
        lastBotLogSeq = e.seq;
        handleBotLogEntry(e, botsList, w);
      }
    }
    if (drama) {
      const mList = typeof drama.getMoments === 'function' ? drama.getMoments() : (typeof drama.getAllSpotlights === 'function' ? drama.getAllSpotlights() : []);
      for (const m of mList) {
        if (!m || !m.kind || m.kind === 'death') continue;
        const key = `${m.day}|${m.gameTimeSec}|${m.kind}|${(m.botIds || []).join(',')}|${m.fact}`;
        if (seenDramaKeys.has(key)) continue;
        seenDramaKeys.add(key);
        const pos = findBotPos(m.botIds?.[0] || '', botsList);
        const place = resolvePlaceName(w, pos.x, pos.z);
        const icon = DRAMA_ICONS[m.kind] || '⭐';
        let gTime = m.gameTime || `D${m.day || 1} 00:00`;
        if (gTime.endsWith('00:00') && Number.isFinite(m.gameTimeSec) && (m.gameTimeSec % 86400) > 60) {
          const rem = Math.floor(m.gameTimeSec % 86400), hh = String(Math.floor(rem / 3600)).padStart(2, '0'), mm = String(Math.floor((rem % 3600) / 60)).padStart(2, '0');
          gTime = `D${Math.max(1, Math.floor(m.gameTimeSec / 86400) + 1)} ${hh}:${mm}`;
        }
        let factTxt = String(m.fact || m.kind);
        for (const ob of botsList) if (ob?.id && ob?.name && ob.name !== ob.id) factTxt = factTxt.replace(new RegExp(`\\b${ob.id}\\b`, 'gi'), ob.name);
        addEntry({
          day: m.day, gameTime: gTime, gameTimeSec: m.gameTimeSec,
          kind: 'drama', subKind: m.kind, icon, botIds: m.botIds || [], x: pos.x, z: pos.z, place,
          label: `${icon} ${factTxt}`,
        });
      }
    }
    return entries.length - beforeLen;
  }

  function getEntries({ filter = 'all', order = 'newest' } = {}) {
    const filtered = entries.filter((e) => matchesFilter(e, filter)).map((e) => ({ ...e, botIds: [...e.botIds] }));
    return order === 'oldest' ? filtered : filtered.reverse();
  }

  function formatLogSection(apiKeys = '') {
    const lines = ['== HIGHLIGHTS =='];
    if (!entries.length) lines.push('  (no highlights recorded)');
    else { for (const ln of archivedLines) lines.push(ln); for (const e of entries) lines.push(`  [${e.gameTime}] [${e.kind}] ${e.label}${e.place ? ` @ ${e.place}` : ''}`); }
    return redactAllKeys(lines.join('\n'), apiKeys);
  }

  function serialize() {
    return { nextId, lastBotLogSeq, entries: entries.map((e) => ({ ...e, botIds: [...e.botIds] })) };
  }

  function restore(data) {
    entries.length = 0; seenDramaKeys.clear();
    if (!data || typeof data !== 'object') return;
    nextId = Math.max(1, Math.floor(Number(data.nextId ?? 1)));
    lastBotLogSeq = Math.max(0, Math.floor(Number(data.lastBotLogSeq ?? 0)));
    if (Array.isArray(data.entries)) {
      for (const e of data.entries.slice(-cfg.maxEntries)) {
        if (e && e.kind) entries.push({ ...e, label: redactAllKeys(e.label || ''), place: redactAllKeys(e.place || ''), botIds: Array.isArray(e.botIds) ? [...e.botIds] : [] });
      }
    }
    emitChange();
  }

  return {
    poll, notePickup, noteHelicopterLanded, addEntry, getEntries, getCount: () => entries.length,
    isEnabled: () => active, setEnabled: (v) => { active = Boolean(v); },
    formatLogSection, serialize, restore,
    onChange(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
  };
}
