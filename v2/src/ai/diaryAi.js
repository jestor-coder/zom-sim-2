// === DIARY_AI ===
// Builds the ~150-token code-written day summary, nightly diary prompt, JSON validator
// (validates project ids or goSolo:<existing place>, trims to <= 60 words), and AI-off template.
// Zero Three.js, zero DOM, zero window.

import { PROJECT_IDS } from '../bots/projects.js';
import { resolveWavesConfig } from '../zombies/waves.js';
import { resolveEndgameConfig } from '../endgame/helicopter.js';
import { cleanSpeech, stripJsonFence } from './chatAi.js';

const PROJECT_SET = new Set(PROJECT_IDS);

function plainState(val, low, ok) {
  const n = Number(val ?? 100);
  if (n <= 20) return `very ${low}`;
  if (n <= 45) return low;
  return ok;
}

function buildDiaryCountdown(day, config = null) {
  const d = Math.max(1, Math.floor(Number(day) || 1));
  const wCfg = resolveWavesConfig(config);
  const eCfg = resolveEndgameConfig(config);
  const parts = [];
  if (d < wCfg.siege.firstNight) parts.push(`siege nights ${wCfg.siege.firstNight}-${wCfg.siege.lastNight} in ${wCfg.siege.firstNight - d}d`);
  else if (d <= wCfg.siege.lastNight) parts.push(`siege active (nights ${wCfg.siege.firstNight}-${wCfg.siege.lastNight})`);
  const toHeli = Math.max(0, eCfg.day - d);
  parts.push(toHeli > 0 ? `Day ${eCfg.day} helicopter in ${toHeli}d` : `Day ${eCfg.day} helicopter 06:00-08:00`);
  return parts.join('; ');
}

// === BUILD_DAY_SUMMARY (~100-150 tokens, code-written) ===
export function buildDaySummary(bot, {
  day = 1, memoryBook = null, promises = null, drama = null,
  killsToday = 0, bittenToday = false, projectsDone = [], bots = [],
  worldEvents = [], planSummary = '', weaponSummary = '', config = null,
} = {}) {
  const nmOf = (id) => { const f = Array.isArray(bots) ? bots.find((x) => x && x.id === id) : null; return (f?.name && !/^bot\s*\d+$/i.test(f.name)) ? f.name : id; };
  const topDrama = drama ? drama.getTopEventsForBotDay(bot.id, day, 3) : [];
  const trustEvs = memoryBook ? memoryBook.getDayChanges(bot.id, day) : [];
  const promList = promises ? promises.getDayPromises(bot.id, day) : [];

  const toFirstPerson = (s) => {
    let out = String(s || '');
    const names = [bot?.id, bot?.name].filter((v) => v && String(v).trim()).map((v) => String(v).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    for (const nm of names) out = out.replace(new RegExp(`\\b${nm}\\b`, 'gi'), 'I');
    return out.replace(/\bI in getting mauled\b/gi, 'I got mauled').replace(/\bI in a heavy fight\b/gi, 'I fought a heavy battle');
  };
  const dramaFacts = topDrama.map((m) => toFirstPerson(m.fact));
  for (const te of trustEvs) {
    if (dramaFacts.length >= 3) break;
    dramaFacts.push(`${nmOf(te.otherId)}: ${te.fact}`);
  }
  if (bittenToday && dramaFacts.length < 3) dramaFacts.push('bitten by a zombie');
  if (killsToday > 0 && dramaFacts.length < 3) dramaFacts.push(`killed ${killsToday} zombie(s)`);

  const trustDeltaMap = new Map();
  for (const te of trustEvs) {
    trustDeltaMap.set(te.otherId, (trustDeltaMap.get(te.otherId) || 0) + (Number(te.weight) || 0));
  }
  const trustDeltas = [...trustDeltaMap.entries()].map(([oid, w]) => `${nmOf(oid)} ${w >= 0 ? `+${w}` : w}`);
  const promStr = promList.slice(0, 2).map((p) => `${nmOf(p.fromId)}->${nmOf(p.toId)}:${p.text}(${p.status})`).join('; ');

  return {
    day,
    botId: bot.id,
    events: dramaFacts.slice(0, 3),
    trustDeltas,
    trustChangesRaw: trustEvs.map((e) => ({ ...e, otherName: nmOf(e.otherId) })),
    hp: Math.round(Number(bot.hp ?? 100)),
    maxHp: Math.round(Number(bot.maxHp ?? 100)),
    hungerWord: plainState(bot.hunger, 'hungry', 'fed'),
    thirstWord: plainState(bot.thirst, 'thirsty', 'hydrated'),
    energyWord: plainState(bot.energy, 'tired', 'rested'),
    promises: promStr || 'none',
    projectsDone: Array.isArray(projectsDone) ? projectsDone : [],
    worldEvents: Array.isArray(worldEvents) ? worldEvents.slice(-5).map(String) : [],
    planSummary: String(planSummary || ''),
    weaponSummary: String(weaponSummary || ''),
    countdown: buildDiaryCountdown(day, config),
    killsToday,
    bittenToday,
  };
}

export function buildDiaryPrompt(bot, summary, { validPlaces = [] } = {}) {
  const placesShort = (Array.isArray(validPlaces) ? validPlaces : []).slice(0, 8).join(', ');
  const worldEvs = Array.isArray(summary.worldEvents) ? summary.worldEvents.filter(Boolean) : [];
  const todayParts = [];
  if (summary.planSummary) todayParts.push(`plan=${summary.planSummary}`);
  if (summary.weaponSummary) todayParts.push(`weapon=${summary.weaponSummary}`);
  const lines = [
    `DAY ${summary.day} DIARY (${bot.name && !/^bot\s*\d+$/i.test(bot.name) ? `${bot.name} / ${bot.id}` : bot.id})`,
    `EVENTS: ${summary.events.length ? summary.events.join('; ') : 'no fights or trades today'}`,
    ...(worldEvs.length ? [`TEAM/WORLD: ${worldEvs.join('; ')}`] : []),
    ...(todayParts.length ? [`ACTIVITY: ${todayParts.join('; ')}`] : []),
    ...(summary.countdown ? [`SCHEDULE: ${summary.countdown}`] : []),
    `TRUST CHANGES: ${summary.trustDeltas.length ? summary.trustDeltas.join(', ') : 'none'}`,
    `CONDITION: HP ${summary.hp}/${summary.maxHp}, ${summary.hungerWord}, ${summary.thirstWord}, ${summary.energyWord}`,
    `PROMISES: ${summary.promises} | DONE: ${summary.projectsDone.length ? summary.projectsDone.join(', ') : 'none'}`,
    `TOMORROW OPTIONS: ${PROJECT_IDS.join(', ')}${placesShort ? `, or goSolo:<place> (${placesShort})` : ''}, or none`,
    'Reply JSON only: {"diary":"<2-3 emotional sentences, max 60 words>","tomorrow":"<project id>|goSolo:<place>|none"}',
  ];
  return lines.join('\n');
}

// === VALIDATE_DIARY_REPLY (invalid tomorrow drops to 'none', diary trimmed to <= 60 words) ===
export function validateDiaryReply(raw, { validPlaces = [], maxWords = 60, apiKeys = '' } = {}) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(stripJsonFence(raw)) : raw;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'bad_json' };
    const diary = cleanSpeech(parsed.diary, maxWords, apiKeys);
    if (!diary) return { ok: false, reason: 'empty_reply' };

    let tomorrow = 'none';
    const rawTom = typeof parsed.tomorrow === 'string' ? parsed.tomorrow.trim() : '';
    if (PROJECT_SET.has(rawTom)) {
      tomorrow = rawTom;
    } else if (rawTom.startsWith('goSolo:')) {
      const placeId = rawTom.slice(7).trim();
      const placeSet = new Set(Array.isArray(validPlaces) ? validPlaces : []);
      if (placeId && placeSet.has(placeId)) tomorrow = `goSolo:${placeId}`;
    }
    return { ok: true, diary, tomorrow };
  } catch {
    return { ok: false, reason: 'bad_json' };
  }
}

// === BUILD_TEMPLATE_DIARY (AI-off / fallback; tomorrow is ALWAYS 'none') ===
export function buildTemplateDiary(bot, summary) {
  const parts = [];
  if (summary.bittenToday) parts.push('Took a bad bite today and barely held on.');
  else if (summary.killsToday > 0) parts.push(`Put down ${summary.killsToday} walker${summary.killsToday > 1 ? 's' : ''} today.`);
  else parts.push('No fights or trades today.');

  const badEv = summary.trustChangesRaw?.find((e) => e.weight < 0);
  const goodEv = summary.trustChangesRaw?.find((e) => e.weight > 0);
  if (badEv) parts.push(`${badEv.otherName || badEv.otherId} ${badEv.fact}, I will not forget it.`);
  else if (goodEv) parts.push(`${goodEv.otherName || goodEv.otherId} ${goodEv.fact}, good to have backup.`);
  else if (summary.projectsDone.length) parts.push(`Finished ${summary.projectsDone[0]}.`);
  else if (bot.heldItem) parts.push(`Still holding onto my ${bot.heldItem}.`);

  return { diary: parts.slice(0, 3).join(' '), tomorrow: 'none' };
}
