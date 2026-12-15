// === DECISION_LOG ===
// Pure deterministic AI decision log for run saves and ?replay= playback.
// Never contains API keys or browser storage settings. Zero Three.js, zero DOM, zero window.

import { redact } from '../ai/aiStats.js';

export const REPLAY_FORMAT = 'zombieSim_replay_v1';

export function createDecisionLog({
  version = 'v2.L3.17.0',
  seed = 1337,
  mapId = 'town',
  startDay = 1,
  startHour = 8,
  aiBotId = 'bot1',
  maxEntries = 200,
} = {}) {
  const cap = Math.max(10, Math.floor(Number(maxEntries) || 200));
  const meta = {
    format: REPLAY_FORMAT,
    version: String(version || 'v2.L3.17.0'),
    seed: Number(seed) || 1337,
    mapId: String(mapId || 'town'),
    startDay: Math.max(1, Math.floor(Number(startDay) || 1)),
    startHour: Number.isFinite(Number(startHour)) ? Number(startHour) : 8,
    aiBotId: String(aiBotId || 'bot1'),
  };
  let entries = [];
  let seq = 0;

  function record(rec, apiKey = '') {
    if (!rec || typeof rec !== 'object') return null;
    seq += 1;
    const clean = {
      seq,
      gameTimeSec: Math.max(0, Math.round(Number(rec.gameTimeSec ?? 0))),
      gameTime: String(rec.gameTime || 'D1 08:00'),
      botId: String(rec.botId || meta.aiBotId),
      goal: rec.goal ? String(rec.goal) : null,
      targetId: rec.targetId ? String(rec.targetId) : null,
      ...(rec.kind ? { kind: String(rec.kind) } : {}),
      ...(rec.data && typeof rec.data === 'object' ? { data: JSON.parse(redact(JSON.stringify(rec.data), apiKey)) } : {}),
      ...(rec.note ? { note: redact(String(rec.note), apiKey) } : {}),
      source: rec.source === 'ai' ? 'ai' : 'fallback',
      reason: redact(String(rec.reason || 'ok'), apiKey),
    };
    entries.push(clean);
    if (entries.length > cap) entries.shift();
    return { ...clean };
  }

  function setAiBotId(id) {
    if (typeof id === 'string' && id.trim()) meta.aiBotId = id.trim();
  }

  function toJSON() {
    return {
      ...meta,
      entries: entries.map((e) => ({ ...e })),
    };
  }

  function load(data) {
    const chk = validateReplayLog(data);
    if (!chk.ok) return false;
    const d = chk.log;
    meta.version = d.version;
    meta.seed = d.seed;
    meta.mapId = d.mapId;
    meta.startDay = d.startDay;
    meta.startHour = d.startHour;
    meta.aiBotId = d.aiBotId;
    entries = d.entries.map((e) => ({ ...e }));
    seq = entries.reduce((m, e) => Math.max(m, Number(e.seq) || 0), 0);
    return true;
  }

  function clear() {
    entries = [];
    seq = 0;
  }

  return {
    record,
    setAiBotId,
    getEntries: () => entries.map((e) => ({ ...e })),
    getMeta: () => ({ ...meta }),
    toJSON,
    load,
    clear,
  };
}

// === VALIDATE_REPLAY_LOG ===
export function validateReplayLog(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_replay_object', log: null };
  }
  const src = raw.decisionLog && typeof raw.decisionLog === 'object' ? raw.decisionLog : raw;
  if (!Array.isArray(src.entries)) {
    return { ok: false, reason: 'missing_entries', log: null };
  }
  const seed = Number(src.seed ?? raw.seed);
  if (!Number.isFinite(seed)) {
    return { ok: false, reason: 'missing_seed', log: null };
  }
  const cleanEntries = [];
  for (let i = 0; i < src.entries.length; i += 1) {
    const e = src.entries[i];
    if (!e || typeof e !== 'object') continue;
    cleanEntries.push({
      seq: Number.isFinite(Number(e.seq)) ? Number(e.seq) : (i + 1),
      gameTimeSec: Math.max(0, Math.round(Number(e.gameTimeSec ?? 0))),
      gameTime: String(e.gameTime || 'D1 08:00'),
      botId: String(e.botId || src.aiBotId || 'bot1'),
      goal: e.goal ? String(e.goal) : null,
      targetId: e.targetId ? String(e.targetId) : null,
      ...(e.kind ? { kind: String(e.kind) } : {}),
      ...(e.data && typeof e.data === 'object' ? { data: JSON.parse(redact(JSON.stringify(e.data))) } : {}),
      ...(e.note ? { note: redact(String(e.note)) } : {}),
      source: e.source === 'ai' ? 'ai' : 'fallback',
      reason: redact(String(e.reason || 'ok')),
    });
  }
  return {
    ok: true,
    reason: 'ok',
    log: {
      format: REPLAY_FORMAT,
      version: String(src.version || raw.version || 'v2.L3.17.0'),
      seed,
      mapId: String(src.mapId || raw.mapId || 'town'),
      startDay: Math.max(1, Math.floor(Number(src.startDay ?? 1))),
      startHour: Number.isFinite(Number(src.startHour)) ? Number(src.startHour) : 8,
      aiBotId: String(src.aiBotId || 'bot1'),
      entries: cleanEntries,
    },
  };
}


