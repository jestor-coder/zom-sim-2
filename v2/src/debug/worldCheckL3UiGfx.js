// === WORLD_CHECK_L3_UI_GFX ===
// Pure Layer 3.19.5 light startup checks (WC-L3-121..125), seed 1337, node-runnable.
// Verifies Horde countdown, Single-Survivor Corner Monitor data, 3 retractable HUD drawer groups,
// shared Broadcast Manual Rec filename redaction, and High/Low graphics config presets.

import { computeHordeCountdown, buildSingleBotMonitorData } from '../ui/castStrip.js';
import { HUD_DRAWER_GROUPS } from '../ui/hud.js';
import { buildManualRecFilename } from '../record/broadcastCanvas.js';
import { V2_VERSION } from '../version.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey } from './worldCheckL3Step2Heavy.js';

const KEY_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');

// === WC-L3-121: HORDE COUNTDOWN & SINGLE-SURVIVOR CORNER MONITOR DATA ===
export function checkL3SingleBotMonitorAndCountdown(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, config } = sb;
  const list = bots.spawn();
  list[0].name = 'Claude'; list[0].color = '#e08b67'; list[0].hp = 85; list[0].hunger = 62; list[0].thirst = 78; list[0].energy = 45; list[0].fear = 20;
  list[0].heldItem = 'pistol'; list[0].addItem('water_bottle', 1); list[0].addItem('bandage', 1);
  list[1].name = 'Gemini'; list[2].name = 'Grok';
  bots.botLog.record({ day: 4, hour: 12, minute: 0 }, 'bot1', 'kill', 'z1 pistol', { ok: true, reason: 'killed' });
  const fk = makeFakeKey('121');
  const { memoryBook } = bots.getSocialSystem().getSubsystems();
  memoryBook.recordEvent('bot1', 'bot2', { kind: 'saved', day: 4, gameTimeSec: 500, big: true, fact: 'saved life' });
  memoryBook.recordEvent('bot1', 'bot3', { kind: 'abandoned', day: 4, gameTimeSec: 600, big: true, fact: 'ran away' });

  const cd1 = computeHordeCountdown({ day: 1, hour: 11 }, config);
  const cd7 = computeHordeCountdown({ day: 7, hour: 15 }, config);
  const cd30 = computeHordeCountdown({ day: 30, hour: 6 }, config);
  const cdOk = cd1.text.includes('6D') && cd7.text.includes('TONIGHT') && cd30.text.includes('EXTRACTION');

  const sd = buildSingleBotMonitorData({
    bot: list[0], bots: list, botManager: bots, socialSystem: bots.getSocialSystem(),
    aiSettings: { bots: { bot1: { enabled: true, provider: 'openrouter', model: 'anthropic/claude-3.5-haiku' } } },
    currentDay: 4, config, apiKeys: fk,
  });
  const monOk = Boolean(sd && sd.name === 'Claude' && sd.modelBadge === 'Claude 3.5 Haiku' && sd.kills === 1 &&
    sd.bars.length === 5 && sd.bars[0].pct === 85 && sd.bars[2].pct === 78 &&
    sd.gear.some((g) => g.includes('🔫')) && sd.gear.some((g) => g.includes('💧')) &&
    sd.bonds.some((b) => b.name === 'Gemini' && b.trust > 0) && sd.bonds.some((b) => b.name === 'Grok' && b.trust < 0) &&
    !KEY_RE.test(JSON.stringify(sd)));

  const pass = cdOk && monOk;
  return { pass, details: pass ? `cd="${cd1.text}", Claude[Claude 3.5 Haiku] 5 bars + gear + 2 bonds verified (0 keys)` : `cd=${cdOk}(${cd1.text}) mon=${monOk}` };
}

// === WC-L3-122: RETRACTABLE HUD DRAWER GROUPS ===
export function checkL3RetractableHudGroups() {
  const ok = Array.isArray(HUD_DRAWER_GROUPS) && HUD_DRAWER_GROUPS.length === 3 &&
    HUD_DRAWER_GROUPS[0] === 'sim' && HUD_DRAWER_GROUPS[1] === 'rec' && HUD_DRAWER_GROUPS[2] === 'story';
  return { pass: ok, details: ok ? `3 grouped retractable drawers [${HUD_DRAWER_GROUPS.join(', ')}]` : `groups=${JSON.stringify(HUD_DRAWER_GROUPS)}` };
}

// === WC-L3-123: BROADCAST MANUAL REC FILENAME & ZERO KEY LEAKS ===
export function checkL3BroadcastManualRecName() {
  const fk = makeFakeGroqKey();
  const f1 = buildManualRecFilename({ day: 4, hour: 14, minute: 20, tag: 'broadcast', ext: 'mp4' });
  const f2 = buildManualRecFilename({ day: 9, hour: 8, minute: 5, tag: `claude ${fk}`, ext: 'webm', apiKeys: fk });
  const ok = f1 === 'REC-D04-1420-broadcast.mp4' && f2.startsWith('REC-D09-0805-') && !f2.includes(fk) && !KEY_RE.test(f2);
  return { pass: ok, details: ok ? `manual Broadcast Rec filename "${f1}" verified with 0 key leaks` : `f1=${f1} f2=${f2}` };
}

// === WC-L3-124: STYLIZED LOW-POLY GRAPHICS PRESET CONFIG ===
export function checkL3GraphicsConfig(options = {}) {
  const g = options.config?.graphics || {};
  const ok = (g.defaultQuality === 'high' || g.defaultQuality === 'low') &&
    Number(g.shadowMapSize) >= 1024 && Number(g.shadowFrustumM) >= 30 &&
    Number(g.exposure) >= 0.8 && Number(g.fogDensity) > 0 && Number(g.grassTuftMax) >= 200;
  return { pass: ok, details: ok ? `graphics default=${g.defaultQuality}, shadow=${g.shadowMapSize}px, fog=${g.fogDensity}, grass=${g.grassTuftMax}` : `gfx=${JSON.stringify(g)}` };
}

// === WC-L3-125: V2.L3.19.5 VERSION & CONFIG SYNC ===
export function checkL3UiGfxVersionSync(options = {}) {
  const cfgVer = options.config?.version || '';
  const ok = Boolean(V2_VERSION && cfgVer && V2_VERSION === cfgVer);
  return { pass: ok, details: ok ? `version synced (${V2_VERSION})` : `V2_VERSION=${V2_VERSION} config=${cfgVer}` };
}

export function runL3UiGfxChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-121', 'L3: Horde countdown & Single-Survivor Corner Monitor (5 bars, kills, gear, bonds, 0 keys)', () => checkL3SingleBotMonitorAndCountdown(options)));
  results.push(runCheck('WC-L3-122', 'L3: 3 retractable HUD drawer groups (sim, rec, story) configured cleanly', () => checkL3RetractableHudGroups()));
  results.push(runCheck('WC-L3-123', 'L3: manual Broadcast Rec filenames formatted chronologically with 0 keys', () => checkL3BroadcastManualRecName()));
  results.push(runCheck('WC-L3-124', 'L3: stylized low-poly graphics config (shadows, fog, exposure, grass tufts) valid', () => checkL3GraphicsConfig(options)));
  results.push(runCheck('WC-L3-125', 'L3: v2.L3.19.5 version & settings synchronized', () => checkL3UiGfxVersionSync(options)));
}
