// === DIFFICULTY_SYSTEM ===
// Single pure owner of live difficulty scaling (1 Very Easy .. 5 Brutal).
// Scales ONLY world parameters (zombies, waves/hordes/siege, infection threshold, needs drain).
// Never touches bot brain, ladder, thresholds, AI prompts, loot, weapons, or day schedules.
// Zero Three.js, zero DOM, zero window dependency (localStorage accessed safely via globalThis).

import { DEFAULT_SETTINGS } from './config.js';

export const DIFFICULTY_STORAGE_KEY = 'zombieSim_difficulty_v1';
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 5;

const COUNT_OR_SIZE_PATHS = Object.freeze(new Set([
  'zombies.count',
  'waves.sizeByWeek',
  'waves.hordes.sizes',
  'waves.siege.size',
  'waves.maxAlive',
  'waves.hordes.maxAlive',
  'waves.siege.maxAlive',
]));

export const DIFFICULTY_SCALED_PATHS = Object.freeze([
  'zombies.damage',
  'zombies.attackEverySec',
  'zombies.hp',
  'zombies.chaseSpeedMps',
  'zombies.barricadeDamage',
  'zombies.count',
  'waves.sizeByWeek',
  'waves.hordes.sizes',
  'waves.siege.size',
  'waves.maxAlive',
  'waves.hordes.maxAlive',
  'waves.siege.maxAlive',
  'infection.triggerBiteDamage',
  'needs.hungerPerGameHour',
  'needs.thirstPerGameHour',
]);

let activeConfig = DEFAULT_SETTINGS;
let currentLevel = 3;
let hoursByLevel = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
let changeLog = [];
const listeners = new Set();
let scaledReadCount = 0;

function getStorageSafe(overrideStorage = null) {
  if (overrideStorage) return overrideStorage;
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch { /* ignore */ }
  return null;
}

function getDiffCfg(configOverride = null) {
  return configOverride?.difficulty || activeConfig?.difficulty || DEFAULT_SETTINGS.difficulty;
}

function getDefaultLevel(configOverride = null) {
  const raw = Number(getDiffCfg(configOverride)?.default ?? 3);
  return Number.isInteger(raw) && raw >= MIN_LEVEL && raw <= MAX_LEVEL ? raw : 3;
}

export function parseDifficultyLevel(raw, fallback = 3) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= MIN_LEVEL && raw <= MAX_LEVEL ? raw : fallback;
  }
  const s = String(raw).trim();
  if (!/^[1-5]$/.test(s)) return fallback;
  return Number(s);
}

function getByPath(obj, path) {
  if (!obj || typeof obj !== 'object' || !path) return undefined;
  let cur = obj;
  for (const part of String(path).split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function getLevelEntry(level, configOverride = null) {
  const dCfg = getDiffCfg(configOverride);
  const lvls = dCfg?.levels || DEFAULT_SETTINGS.difficulty.levels;
  const lv = parseDifficultyLevel(level, getDefaultLevel(configOverride));
  return lvls[String(lv)] || lvls[lv] || DEFAULT_SETTINGS.difficulty.levels[lv];
}

export function getLevel() {
  return currentLevel;
}

export function getLevelName(level = currentLevel, configOverride = null) {
  return String(getLevelEntry(level, configOverride)?.name || 'Normal');
}

export function getLevels(configOverride = null) {
  const out = [];
  for (let lv = MIN_LEVEL; lv <= MAX_LEVEL; lv += 1) {
    const entry = getLevelEntry(lv, configOverride);
    out.push({
      level: lv,
      name: String(entry?.name || `Level ${lv}`),
      multipliers: { ...(entry?.multipliers || {}) },
    });
  }
  return out;
}

export function getMultiplier(path, level = currentLevel, configOverride = null) {
  const entry = getLevelEntry(level, configOverride);
  const m = entry?.multipliers?.[path];
  return Number.isFinite(Number(m)) ? Number(m) : 1;
}

function applyScaleValue(raw, mult, isCountOrSize) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  if (mult === 1) return num;
  if (isCountOrSize) return Math.max(1, Math.round(num * mult));
  return Math.round(num * mult * 10000) / 10000;
}

// === SCALED (returns base setting * current-level multiplier at moment of use) ===
export function getScaledCallCount() { return scaledReadCount; }

export function scaled(path, configOverride = null) {
  scaledReadCount += 1;
  const baseFromOverride = configOverride ? getByPath(configOverride, path) : undefined;
  const baseFromActive = baseFromOverride !== undefined ? baseFromOverride : getByPath(activeConfig, path);
  const baseVal = baseFromActive !== undefined ? baseFromActive : getByPath(DEFAULT_SETTINGS, path);
  if (baseVal === undefined) return undefined;

  const mult = getMultiplier(path, currentLevel, configOverride);
  const isCount = COUNT_OR_SIZE_PATHS.has(path);

  if (Array.isArray(baseVal)) {
    return baseVal.map((v) => applyScaleValue(v, mult, isCount));
  }
  return applyScaleValue(baseVal, mult, isCount);
}

// === RESOLVE_INITIAL_LEVEL (?diff= overrides localStorage; invalid falls back to default 3) ===
export function resolveInitialLevel({ urlParam = undefined, storage = null, config = null } = {}) {
  const def = getDefaultLevel(config);
  const key = String(getDiffCfg(config)?.storageKey || DIFFICULTY_STORAGE_KEY);
  if (urlParam !== undefined && urlParam !== null && String(urlParam).trim() !== '') {
    return parseDifficultyLevel(urlParam, def);
  }
  const store = getStorageSafe(storage);
  if (store && typeof store.getItem === 'function') {
    try {
      const saved = store.getItem(key);
      if (saved !== null && saved !== undefined && String(saved).trim() !== '') {
        return parseDifficultyLevel(saved, def);
      }
    } catch { /* ignore */ }
  }
  return def;
}

// === INIT_DIFFICULTY (called at boot or test setup; resets tracking cleanly) ===
export function initDifficulty(config = null, { urlParam = undefined, storage = null, resetStats = true } = {}) {
  activeConfig = config || DEFAULT_SETTINGS;
  const resolved = resolveInitialLevel({ urlParam, storage, config: activeConfig });
  currentLevel = resolved;
  if (resetStats) {
    hoursByLevel = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    changeLog = [];
  }
  return currentLevel;
}

// === SET_LEVEL (live mid-run change; notifies listeners & persists unless persist:false) ===
export function setLevel(nextLevel, { persist = true, storage = null, stamp = null, silent = false } = {}) {
  const def = getDefaultLevel(activeConfig);
  const next = parseDifficultyLevel(nextLevel, def);
  const prev = currentLevel;
  const prevName = getLevelName(prev);
  const nextName = getLevelName(next);
  currentLevel = next;

  if (persist) {
    const store = getStorageSafe(storage);
    const key = String(getDiffCfg(activeConfig)?.storageKey || DIFFICULTY_STORAGE_KEY);
    if (store && typeof store.setItem === 'function') {
      try { store.setItem(key, String(next)); } catch { /* ignore */ }
    }
  }

  const changed = next !== prev;
  const ev = { prev, level: next, prevName, name: nextName, stamp: stamp || null, changed };
  if (changed && !silent) {
    changeLog.push({ stamp: stamp ? String(stamp) : null, from: prev, to: next, fromName: prevName, toName: nextName });
    if (changeLog.length > 100) changeLog.shift();
  }
  if (changed) {
    for (const fn of [...listeners]) {
      try { fn(ev); } catch { /* ignore */ }
    }
  }
  return ev;
}

export function onChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function tickDifficultyHours(gameSec) {
  const sec = Number(gameSec);
  if (!Number.isFinite(sec) || sec <= 0) return;
  hoursByLevel[currentLevel] = (Number(hoursByLevel[currentLevel]) || 0) + sec / 3600;
}

export function getHoursByLevel() {
  const out = {};
  for (let lv = MIN_LEVEL; lv <= MAX_LEVEL; lv += 1) {
    out[lv] = Math.round((Number(hoursByLevel[lv]) || 0) * 10) / 10;
  }
  return out;
}

export function getChangeLog() {
  return changeLog.map((e) => ({ ...e }));
}

export function formatStartLine(level = currentLevel) {
  const lv = parseDifficultyLevel(level, getDefaultLevel(activeConfig));
  return `difficulty: ${getLevelName(lv)} (${lv})`;
}

export function formatChangeLine(stamp, fromLevel, toLevel) {
  const s = stamp ? `${stamp} ` : '';
  return `${s}difficulty ${getLevelName(fromLevel)} → ${getLevelName(toLevel)}`;
}

export function formatSummaryLine() {
  const hrs = getHoursByLevel();
  const parts = [];
  for (let lv = MIN_LEVEL; lv <= MAX_LEVEL; lv += 1) {
    if (hrs[lv] > 0 || lv === currentLevel) {
      parts.push(`${getLevelName(lv)}=${hrs[lv].toFixed(1)}h`);
    }
  }
  return `difficulty: ${getLevelName(currentLevel)} (${currentLevel}) | time: ${parts.join(', ')}`;
}

export function serializeDifficulty() {
  return {
    level: currentLevel,
    hoursByLevel: { ...hoursByLevel },
    changeLog: changeLog.map((e) => ({ ...e })),
  };
}

export function restoreDifficulty(data) {
  if (!data || typeof data !== 'object') return false;
  currentLevel = parseDifficultyLevel(data.level, getDefaultLevel(activeConfig));
  hoursByLevel = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  if (data.hoursByLevel && typeof data.hoursByLevel === 'object') {
    for (let lv = MIN_LEVEL; lv <= MAX_LEVEL; lv += 1) {
      const v = Number(data.hoursByLevel[lv] ?? data.hoursByLevel[String(lv)] ?? 0);
      hoursByLevel[lv] = Number.isFinite(v) && v >= 0 ? v : 0;
    }
  }
  changeLog = Array.isArray(data.changeLog) ? data.changeLog.slice(-100).map((e) => ({ ...e })) : [];
  return true;
}

export function resetDifficulty(config = null) {
  activeConfig = config || DEFAULT_SETTINGS;
  currentLevel = getDefaultLevel(activeConfig);
  hoursByLevel = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  changeLog = [];
}
