// === RUN_SAVE ===
// Saves and restores the full simulation state (world + bots + zombies + clock + seed + decisionLog)
// to IndexedDB when available, otherwise localStorage (or an injected store for headless tests).
// NEVER saves AI settings or API keys. Zero Three.js imports.

import { redact } from '../ai/aiStats.js';
import { serializeDifficulty, restoreDifficulty } from '../core/difficulty.js';

export const RUN_SAVE_FORMAT = 'zombieSim_runSave_v1';
export const DEFAULT_SAVE_KEY = 'zombieSim_runSave_v1';
export const DEFAULT_DB_NAME = 'zombieSim_runs_v1';

const FORBIDDEN_FIELDS = new Set(['apiKey', 'apiKeys', 'aiSettings', 'aiBots', 'zombieSim_aiSettings_v1', 'Authorization', 'authorization']);

export function sanitizeRunSave(obj, apiKey = '') {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') return redact(obj, apiKey);
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map((v) => sanitizeRunSave(v, apiKey));
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_FIELDS.has(k)) continue;
    out[k] = sanitizeRunSave(v, apiKey);
  }
  return out;
}

// === BUILD_RUN_SAVE ===
export function buildRunSave({
  world,
  botManager,
  zombieManager = null,
  clock = null,
  seed = null,
  decisionLog = null,
  version = 'v2.L3.19.0',
  savedAt = null,
} = {}) {
  if (!world || !botManager) return null;
  const worldSnap = world.getSnapshot();
  const botsData = typeof botManager.serialize === 'function'
    ? botManager.serialize()
    : (() => {
        const s = botManager.getSnapshot();
        return { spawned: s.spawned, brainType: s.brainType, elapsedGameSec: s.elapsedGameSec, bots: s.bots };
      })();
  const zombiesData = zombieManager
    ? (typeof zombieManager.serialize === 'function' ? zombieManager.serialize() : zombieManager.getSnapshot())
    : null;
  const payload = {
    format: RUN_SAVE_FORMAT,
    version: String(version || 'v2.L3.19.0'),
    savedAt: String(savedAt || new Date().toISOString()),
    seed: Number(seed ?? world.getSeed()),
    mapId: world.getMapInfo().id,
    clock: clock ? clock.getState() : worldSnap.clock,
    world: worldSnap,
    bots: botsData,
    zombies: zombiesData,
    difficulty: serializeDifficulty(),
    decisionLog: decisionLog && typeof decisionLog.toJSON === 'function'
      ? decisionLog.toJSON()
      : (decisionLog || null),
  };
  return sanitizeRunSave(payload);
}

// === VALIDATE_RUN_SAVE ===
export function validateRunSave(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'invalid_save_json' };
  if (!data.world || !Array.isArray(data.world.objects)) return { ok: false, reason: 'missing_world_snapshot' };
  if (!data.bots || typeof data.bots !== 'object') return { ok: false, reason: 'missing_bots_state' };
  return { ok: true, reason: 'ok' };
}

// === APPLY_RUN_SAVE ===
export function applyRunSave(save, { world, botManager, zombieManager = null, clock = null, decisionLog = null, silent = false } = {}) {
  const chk = validateRunSave(save);
  if (!chk.ok || !world || !botManager) return { ok: false, reason: chk.reason || 'missing_targets' };
  const mapId = world.getMapInfo().id;
  if (save.mapId && save.mapId !== mapId) return { ok: false, reason: `map_mismatch:${save.mapId}!=${mapId}` };

  const worldOk = world.loadSnapshot(save.world, { silent });
  if (!worldOk) return { ok: false, reason: 'world_load_failed' };
  if (clock && save.clock) clock.loadState(save.clock);

  const botsOk = typeof botManager.restore === 'function'
    ? botManager.restore(save.bots)
    : botManager.loadSnapshot({ ...save.bots, world: save.world }, { silent });
  if (!botsOk) return { ok: false, reason: 'bots_restore_failed' };

  if (zombieManager && save.zombies) {
    if (typeof zombieManager.restore === 'function') zombieManager.restore(save.zombies);
    else zombieManager.loadSnapshot(save.zombies);
  }
  if (save.difficulty) restoreDifficulty(save.difficulty);
  if (decisionLog && save.decisionLog && typeof decisionLog.load === 'function') {
    decisionLog.load(save.decisionLog);
  }
  return { ok: true, reason: 'loaded' };
}

function openIdb(dbName) {
  return new Promise((resolve, reject) => {
    try {
      const idb = typeof globalThis !== 'undefined' ? globalThis.indexedDB : null;
      if (!idb) { reject(new Error('no_idb')); return; }
      const req = idb.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('saves')) db.createObjectStore('saves');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('idb_open_err'));
    } catch (err) {
      reject(err);
    }
  });
}

function idbOp(dbName, mode, fn) {
  return openIdb(dbName).then((db) => new Promise((resolve, reject) => {
    try {
      const tx = db.transaction('saves', mode);
      const store = tx.objectStore('saves');
      const req = fn(store);
      req.onsuccess = () => { db.close(); resolve(req.result); };
      req.onerror = () => { db.close(); reject(req.error || new Error('idb_tx_err')); };
    } catch (err) {
      try { db.close(); } catch { /* ignore */ }
      reject(err);
    }
  }));
}

// === CREATE_RUN_SAVE_STORE ===
export function createRunSaveStore(config = null, opts = {}) {
  const storageKey = String(config?.save?.storageKey || DEFAULT_SAVE_KEY);
  const dbName = String(config?.save?.dbName || DEFAULT_DB_NAME);
  const memStore = opts.memoryStore || null;
  let inProgress = false;
  let lastSavedJson = null;

  function getLs() {
    try { return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null; }
    catch { return null; }
  }

  async function save(payload) {
    if (inProgress || !payload) return false;
    inProgress = true;
    try {
      const clean = sanitizeRunSave(payload);
      const jsonStr = JSON.stringify(clean);
      lastSavedJson = jsonStr;
      if (memStore) {
        memStore.set(storageKey, jsonStr);
        return true;
      }
      try {
        await idbOp(dbName, 'readwrite', (st) => st.put(jsonStr, storageKey));
        return true;
      } catch {
        const ls = getLs();
        if (!ls) return false;
        ls.setItem(storageKey, jsonStr);
        return true;
      }
    } catch {
      return false;
    } finally {
      inProgress = false;
    }
  }

  async function load() {
    try {
      let raw = null;
      if (memStore) {
        raw = memStore.get(storageKey) || null;
      } else {
        try {
          raw = await idbOp(dbName, 'readonly', (st) => st.get(storageKey));
        } catch {
          raw = null;
        }
        if (!raw) {
          const ls = getLs();
          if (ls) raw = ls.getItem(storageKey);
        }
      }
      if (!raw) return null;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return validateRunSave(parsed).ok ? parsed : null;
    } catch {
      return null;
    }
  }

  async function hasSave() {
    const found = await load();
    return found !== null;
  }

  async function clear() {
    lastSavedJson = null;
    if (memStore) { memStore.delete(storageKey); return true; }
    try { await idbOp(dbName, 'readwrite', (st) => st.delete(storageKey)); } catch { /* ignore */ }
    try { const ls = getLs(); if (ls) ls.removeItem(storageKey); } catch { /* ignore */ }
    return true;
  }

  return {
    save,
    load,
    hasSave,
    clear,
    isSaving: () => inProgress,
    getLastSavedJson: () => lastSavedJson,
    storageKey,
  };
}
