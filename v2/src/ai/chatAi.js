// === CHAT_AI ===
// Compact neutral prompts (~500-700 tokens), JSON reply validators, and code/template
// fallbacks for turn-based run-in chats (Task 3) and meetings (Task 4).
// Uses ONLY plain facts (zero hints/urgency/forbidden words). Never exposes keys.
// Zero Three.js, zero DOM, zero window.

import { hasUsableWeapon } from '../bots/equip.js';
import { valueNow, keepOrGive } from '../bots/itemValue.js';
import { PROJECT_IDS, computeForecast } from '../bots/projects.js';
import { getInfectionHoursLeft } from '../bots/infection.js';
import { redact } from './aiStats.js';
import { resolveShortPlaceForPoint } from '../bots/memory.js';

export const ALLOWED_TRADE_ITEMS = Object.freeze([
  'water_bottle', 'food', 'bandage', 'antibiotics',
  'bat', 'fire_axe', 'pistol', 'shotgun', 'rifle',
  'pistol_ammo', 'shotgun_ammo', 'rifle_ammo',
]);
const TRADE_ITEM_SET = new Set(ALLOWED_TRADE_ITEMS);
const PROJECT_SET = new Set(PROJECT_IDS);
const FEEL_SET = new Set(['calm', 'worried', 'angry', 'friendly']);
const ANSWER_SET = new Set(['accept', 'refuse', 'none']);
const PROPOSAL_KINDS = new Set(['give_antibiotics', 'raid', 'repair_base', 'prepare_horde', 'discuss']);
const URL_RE = /https?:\/\/\S+|www\.\S+/gi;
const pad2 = (n) => String(Math.floor(Math.max(0, Number(n) || 0))).padStart(2, '0');

export function stripJsonFence(text) {
  const t = String(text || '').trim();
  const m = t.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const inner = m ? m[1].trim() : t;
  if (inner.startsWith('{') && inner.endsWith('}')) return inner;
  const a = inner.indexOf('{'), b = inner.lastIndexOf('}');
  return (a >= 0 && b > a) ? inner.slice(a, b + 1).trim() : inner;
}

export function normalizePerBotSettings(raw, config = null) {
  const aiCfg = config?.ai || {};
  const defProv = String(aiCfg.defaultProvider || 'groq');
  const defBotId = String(aiCfg.defaultBotId || 'bot1');
  const out = {};
  if (raw && typeof raw === 'object' && raw.bots && typeof raw.bots === 'object') {
    for (const [id, entry] of Object.entries(raw.bots)) {
      if (!entry || typeof entry !== 'object') continue;
      const prov = String(entry.provider || defProv);
      out[id] = {
        enabled: Boolean(entry.enabled),
        provider: prov,
        model: String(entry.model || aiCfg.providers?.[prov]?.defaultModel || ''),
        apiKey: typeof entry.apiKey === 'string' ? entry.apiKey.trim() : '',
      };
    }
    return out;
  }
  if (raw && typeof raw === 'object') {
    const id = String(raw.aiBotId || defBotId);
    const prov = String(raw.provider || defProv);
    out[id] = {
      enabled: Boolean(raw.enabled),
      provider: prov,
      model: String(raw.model || aiCfg.providers?.[prov]?.defaultModel || ''),
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    };
  }
  return out;
}

export function cleanSpeech(text, maxWords = 12, apiKeys = '') {
  const scrubbed = redact(String(text || '').replace(URL_RE, ''), apiKeys).replace(/\s+/g, ' ').trim();
  if (!scrubbed) return '';
  const words = scrubbed.split(' ');
  return words.length <= maxWords ? scrubbed : words.slice(0, maxWords).join(' ');
}

const SPOKEN_WEAPON_RULES = [
  { id: 'rifle', re: /\brifle\b(?!\s*ammo)/i },
  { id: 'shotgun', re: /\bshotgun\b(?!\s*ammo)/i },
  { id: 'pistol', re: /\b(?:pistol|handgun|sidearm)\b(?!\s*ammo)/i },
  { id: 'fire_axe', re: /\b(?:fire[\s_-]?axe|axe)\b/i },
  { id: 'bat', re: /\b(?:baseball\s+)?bat\b/i },
];
const NON_OWN_WEAPON_RE = /\b(?:need|needs|want|wants|find|finding|hunt(?:ing)?\s+for|look(?:ing)?\s+for|search(?:ing)?\s+for|bring|grab|share|spare|your|you\s+(?:got|have)|got\s+any|have\s+any)\b/i;

export function extractSpokenWeapon(text) {
  const s = String(text || '');
  if (!s.trim()) return undefined;
  for (const { id, re } of SPOKEN_WEAPON_RULES) {
    const m = re.exec(s);
    if (!m) continue;
    const prefix = s.slice(0, m.index).split(/[.!?,;:]/).pop() || '';
    if (NON_OWN_WEAPON_RE.test(prefix)) continue;
    return id;
  }
  if (/\b(?:unarmed|no\s+weapons?|empty[- ]handed)\b/i.test(s)) return 'none';
  return undefined;
}

function plainNeedWord(val, lowWord, okWord) {
  const n = Number(val ?? 100);
  if (n <= 20) return `very ${lowWord}`;
  if (n <= 45) return lowWord;
  return okWord;
}

function summarizeNotableCarry(body) {
  if (!body || typeof body.countItem !== 'function') return 'none';
  const parts = [];
  for (const id of ALLOWED_TRADE_ITEMS) {
    const q = body.countItem(id);
    if (q > 0) parts.push(`${id}x${q}`);
  }
  return parts.length ? parts.join(', ') : 'none';
}

function buildSituationLines(speaker, other, world, clock, config, { isRadio = false } = {}) {
  const t = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0, phase: 'day' };
  const fc = world ? computeForecast(speaker, world, { gameTimeSec: 0, visited: [] }, config) : { baseSafetyPct: 0 };
  const armed = hasUsableWeapon(speaker, config);
  const hWord = plainNeedWord(speaker.hunger, 'hungry', 'fed');
  const tWord = plainNeedWord(speaker.thirst, 'thirsty', 'hydrated');
  const eWord = plainNeedWord(speaker.energy, 'tired', 'rested');
  const otherArmed = other ? (hasUsableWeapon(other, config) ? 'yes' : 'no') : 'unknown';
  const otherCarry = other ? summarizeNotableCarry(other) : 'none';
  const fmtWho = (b) => (b?.name && b.name !== b.id && !/^bot\s*\d+$/i.test(b.name) ? `${b.name} (${b.id})` : (b?.id || 'bot1'));
  const otherLine = !other ? [] : (isRadio
    ? [`OTHER (${fmtWho(other)}): on walkie-talkie radio (out of sight)`]
    : [`OTHER (${fmtWho(other)}): HP ${Math.round(other.hp)}/${Math.round(other.maxHp ?? 100)}, armed=${otherArmed}${other.infected ? `, INFECTED ${Math.round(other.infectionProgress || 0)}%` : ''}, carries: ${otherCarry}`]);
  const speakerPlace = isRadio && world ? resolveShortPlaceForPoint(world, speaker.x, speaker.z) : null;
  const placePart = speakerPlace ? (speakerPlace === 'outdoors' ? ', outdoors' : `, at ${speakerPlace}`) : '';
  return [
    `TIME: Day ${t.day ?? 1} ${pad2(t.hour ?? 8)}:${pad2(t.minute ?? 0)} (${t.phase || 'day'}) | house safety ${fc.baseSafetyPct ?? 0}%`,
    `YOU (${fmtWho(speaker)}): HP ${Math.round(speaker.hp)}/${Math.round(speaker.maxHp ?? 100)}, ${hWord}, ${tWord}, ${eWord}, armed=${armed ? `yes(${speaker.heldItem})` : 'no'}${placePart}${speaker.infected ? `, INFECTED ${Math.round(speaker.infectionProgress || 0)}% (${getInfectionHoursLeft(speaker, config)}h to turn!)` : ''}`,
    `YOUR BAG: ${summarizeNotableCarry(speaker)}`,
    ...otherLine,
  ];
}

// === BUILD_CHAT_PROMPT (Task 3: small, factual, ONLY 1 memory line when history exists) ===
export function buildChatPrompt({
  speaker, listener, world, clock, config = null, memoryLine = '',
  turn = 1, incomingSay = '', incomingAsk = null, places = [], isRadio = false,
}) {
  const sit = buildSituationLines(speaker, listener, world, clock, config, { isRadio });
  const placeSample = (Array.isArray(places) ? places : []).slice(0, 6).join(', ');
  const lines = [
    ...sit,
    ...(isRadio ? ['CHANNEL: short-range radio check-in (cannot hand over items)'] : []),
    ...(memoryLine ? [`MEMORY: ${memoryLine}`] : []),
  ];
  const maxW = Math.max(6, Math.floor(Number(config?.social?.chatMaxWords ?? 12)));
  const closeW = Math.max(4, Math.floor(Number(config?.social?.chatCloseMaxWords ?? 6)));
  const otherLbl = listener?.name && !/^bot\s*\d+$/i.test(listener.name) ? listener.name : (listener?.id || 'partner');
  if (turn === 1) {
    if (isRadio) {
      lines.push(
        `PROJECTS: ${PROJECT_IDS.join(', ')}${placeSample ? ` | PLACES: ${placeSample}` : ''}`,
        `Reply JSON only (1 ultra-short punchy radio line, max ${maxW} words): {"say":"<max ${maxW} words>","ask":null|{"type":"plan","project":"<id>","place":"<id or null>","forWho":"me|you"},"feel":"calm|worried|angry|friendly"}`,
      );
    } else {
      lines.push(
        `ITEMS: ${ALLOWED_TRADE_ITEMS.join(', ')}`,
        `PROJECTS: ${PROJECT_IDS.join(', ')}${placeSample ? ` | PLACES: ${placeSample}` : ''}`,
        `Reply JSON only (1 ultra-short punchy spoken line, fewest words possible, max ${maxW} words): {"say":"<max ${maxW} words>","ask":null|{"type":"give","item":"<id>"}|{"type":"offer","item":"<id>"}|{"type":"plan","project":"<id>","place":"<id or null>","forWho":"me|you"},"feel":"calm|worried|angry|friendly"}`,
      );
    }
  } else if (turn === 2) {
    const askDesc = incomingAsk ? JSON.stringify(incomingAsk) : 'none';
    lines.push(
      `INCOMING from ${otherLbl}: "${incomingSay}" | ask=${askDesc}`,
      `Reply JSON only (1 punchy spoken reply, fewest words possible, max ${maxW} words): {"say":"<max ${maxW} words>","answer":"accept|refuse|none"}`,
    );
  } else {
    lines.push(
      `REPLY from ${otherLbl}: "${incomingSay}"`,
      `Reply JSON only (tiny closing line, max ${closeW} words): {"say":"<max ${closeW} words>"}`,
    );
  }
  return lines.join('\n');
}

// === BUILD_MEETING_PROMPT (Task 4: proposer or voter, memory line ONLY when relevant) ===
export function buildMeetingPrompt({
  speaker, proposer = null, eventKind = 'repair_base', eventFact = '', proposal = null,
  attendees = [], world, clock, config = null, memoryLines = [], role = 'vote',
}) {
  const sit = buildSituationLines(speaker, proposer && proposer.id !== speaker.id ? proposer : null, world, clock, config);
  const lines = [
    ...sit,
    `MEETING (${eventKind}): ${eventFact} | attendees: ${attendees.map((b) => b.id).join(', ')}`,
    ...memoryLines.filter(Boolean).map((m) => `MEMORY: ${m}`),
  ];
  const maxW = Math.max(6, Math.floor(Number(config?.social?.chatMaxWords ?? 12)));
  const voteW = Math.max(4, Math.floor(Number(config?.social?.meetingVoteMaxWords ?? 8)));
  const propLbl = proposer?.name && !/^bot\s*\d+$/i.test(proposer.name) ? `${proposer.name} (${proposer.id})` : (proposer?.id || 'bot1');
  if (role === 'propose') {
    lines.push(`Reply JSON only (1 short punchy spoken pitch, max ${maxW} words): {"say":"<max ${maxW} words>","proposal":{"kind":"give_antibiotics|raid|repair_base|prepare_horde|discuss","target":"<botId or place>"}}`);
  } else {
    lines.push(
      `PROPOSAL by ${propLbl}: ${JSON.stringify(proposal || {})}`,
      `Reply JSON only (tiny spoken vote, max ${voteW} words): {"say":"<max ${voteW} words>","vote":"yes|no"}`,
    );
  }
  return lines.join('\n');
}

// === VALIDATORS ===
function parseJsonObj(raw) {
  try {
    if (typeof raw === 'string') {
      const clean = stripJsonFence(raw);
      if (!clean) return null;
      const obj = JSON.parse(clean);
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
    }
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch { return null; }
}

export function validateChatTurn1(raw, { speaker, listener, places = [], maxWords = 12, apiKeys = '', isRadio = false } = {}) {
  const obj = parseJsonObj(raw);
  if (!obj) return { ok: false, reason: 'bad_json' };
  const say = cleanSpeech(obj.say, maxWords, apiKeys);
  if (!say) return { ok: false, reason: 'empty_reply' };
  const feel = FEEL_SET.has(obj.feel) ? obj.feel : 'calm';
  let ask = null;
  if (obj.ask !== null && obj.ask !== undefined) {
    if (typeof obj.ask !== 'object' || Array.isArray(obj.ask)) return { ok: false, reason: 'bad_ask' };
    const t = String(obj.ask.type || '');
    if (isRadio && (t === 'give' || t === 'offer')) {
      ask = null;
    } else if (t === 'give') {
      const item = String(obj.ask.item || '');
      if (!TRADE_ITEM_SET.has(item)) return { ok: false, reason: `invalid_item:${item}` };
      if (listener && typeof listener.hasItem === 'function' && !listener.hasItem(item, 1)) return { ok: false, reason: `listener_lacks:${item}` };
      ask = { type: 'give', item };
    } else if (t === 'offer') {
      const item = String(obj.ask.item || '');
      if (!TRADE_ITEM_SET.has(item)) return { ok: false, reason: `invalid_item:${item}` };
      if (speaker && typeof speaker.hasItem === 'function' && !speaker.hasItem(item, 1)) return { ok: false, reason: `speaker_lacks:${item}` };
      ask = { type: 'offer', item };
    } else if (t === 'plan') {
      const project = String(obj.ask.project || '');
      if (!PROJECT_SET.has(project)) return { ok: false, reason: `invalid_project:${project}` };
      const placeRaw = obj.ask.place ? String(obj.ask.place) : null;
      const placeSet = new Set(Array.isArray(places) ? places : []);
      const place = placeRaw && (!placeSet.size || placeSet.has(placeRaw)) ? placeRaw : null;
      const forWho = obj.ask.forWho === 'you' ? 'you' : 'me';
      ask = { type: 'plan', project, place, forWho };
    } else {
      return { ok: false, reason: `invalid_ask_type:${t}` };
    }
  }
  return { ok: true, say, ask, feel };
}

export function validateChatTurn2(raw, { maxWords = 12, apiKeys = '' } = {}) {
  const obj = parseJsonObj(raw);
  if (!obj) return { ok: false, reason: 'bad_json' };
  const say = cleanSpeech(obj.say, maxWords, apiKeys);
  if (!say) return { ok: false, reason: 'empty_reply' };
  const answer = ANSWER_SET.has(obj.answer) ? obj.answer : 'none';
  return { ok: true, say, answer };
}

export function validateChatTurn3(raw, { maxWords = 6, apiKeys = '' } = {}) {
  const obj = parseJsonObj(raw);
  if (!obj) return { ok: false, reason: 'bad_json' };
  const say = cleanSpeech(obj.say, maxWords, apiKeys);
  if (!say) return { ok: false, reason: 'empty_reply' };
  return { ok: true, say };
}

export function validateMeetingProposal(raw, { maxWords = 12, apiKeys = '' } = {}) {
  const obj = parseJsonObj(raw);
  if (!obj || !obj.proposal || typeof obj.proposal !== 'object') return { ok: false, reason: 'bad_json' };
  const say = cleanSpeech(obj.say, maxWords, apiKeys);
  const kind = String(obj.proposal.kind || '');
  const target = String(obj.proposal.target || '').trim();
  if (!say || !PROPOSAL_KINDS.has(kind)) return { ok: false, reason: 'invalid_proposal' };
  return { ok: true, say, proposal: { kind, target: target || 'maple_house' } };
}

export function validateMeetingVote(raw, { maxWords = 8, apiKeys = '' } = {}) {
  const obj = parseJsonObj(raw);
  if (!obj) return { ok: false, reason: 'bad_json' };
  const say = cleanSpeech(obj.say, maxWords, apiKeys);
  const vote = obj.vote === 'yes' ? 'yes' : (obj.vote === 'no' ? 'no' : null);
  if (!say || !vote) return { ok: false, reason: 'invalid_vote' };
  return { ok: true, say, vote };
}

// === AI-OFF / FALLBACK TEMPLATES (uses keepOrGive with trust as small likeBonus) ===
export function templateChatTurn1(speaker, listener, { config = null, rng = null } = {}) {
  const critAt = Number(config?.needs?.criticalAt ?? 10), lNm = listener?.name || listener?.id || 'partner';
  if ((speaker.infected || speaker.hp < 55) && listener.hasItem('antibiotics', 1) && !speaker.hasItem('antibiotics', 1)) {
    const say = speaker.infected ? `${lNm}, I'm infected—please spare antibiotics!` : `Hey ${lNm}, I am hurt—could you spare antibiotics?`;
    return { say, ask: { type: 'give', item: 'antibiotics' }, feel: 'worried' };
  }
  if (speaker.thirst <= critAt && !speaker.hasItem('water_bottle', 1) && listener.hasItem('water_bottle', 1)) {
    return { say: `${lNm}, I am running dry. Can I get a water bottle?`, ask: { type: 'give', item: 'water_bottle' }, feel: 'worried' };
  }
  if (speaker.hunger <= critAt && !speaker.hasItem('food', 1) && listener.hasItem('food', 1)) {
    return { say: `${lNm}, could you share some food?`, ask: { type: 'give', item: 'food' }, feel: 'worried' };
  }
  if (speaker.hp < 70 && !speaker.hasItem('bandage', 1) && listener.hasItem('bandage', 1)) {
    return { say: `${lNm}, got a spare bandage?`, ask: { type: 'give', item: 'bandage' }, feel: 'worried' };
  }
  if (speaker.countItem('water_bottle') >= 3 && !listener.hasItem('water_bottle', 1)) {
    return { say: `I have extra water, ${lNm}. Want a bottle?`, ask: { type: 'offer', item: 'water_bottle' }, feel: 'friendly' };
  }
  const lines = [
    `Stay alert out here, ${lNm}.`,
    `Quiet stretch right now, ${lNm}. Keep moving.`,
    `Checking in, ${lNm}—holding up alright?`,
  ];
  const idx = rng && typeof rng.int === 'function' ? rng.int(0, lines.length - 1) : 0;
  return { say: lines[idx], ask: null, feel: 'calm' };
}

export function templateChatTurn2(responder, starter, ask, { trust = 0, config = null, responderPlan = [] } = {}) {
  const sNm = starter?.name || starter?.id || 'partner';
  if (!ask) return { say: `Doing alright, ${sNm}. Watch the corners.`, answer: 'none' };
  if (ask.type === 'give') {
    if (!responder.hasItem(ask.item, 1)) return { say: `Sorry ${sNm}, I don't have ${ask.item}.`, answer: 'refuse' };
    const askerNeed = valueNow(starter, ask.item, { config, evaluatingCarried: false });
    const likeBonus = Number(trust || 0) * 0.04;
    const ok = keepOrGive(responder, ask.item, askerNeed, likeBonus, { config });
    return ok
      ? { say: `Here, take this ${ask.item}, ${sNm}.`, answer: 'accept' }
      : { say: `I need my ${ask.item} right now, ${sNm}.`, answer: 'refuse' };
  }
  if (ask.type === 'offer') {
    const fits = responder.canAddItem(ask.item, 1);
    return fits
      ? { say: `Thanks ${sNm}, I'll take the ${ask.item}.`, answer: 'accept' }
      : { say: `My pack is full, ${sNm}, keep it.`, answer: 'refuse' };
  }
  if (ask.type === 'plan') {
    const matches = !responderPlan.length || responderPlan.includes(ask.project);
    return matches && Number(trust || 0) > -25
      ? { say: `Deal, ${sNm}. I'm on ${ask.project}.`, answer: 'accept' }
      : { say: `Can't do ${ask.project} right now, ${sNm}.`, answer: 'refuse' };
  }
  return { say: 'Got it.', answer: 'none' };
}

export function templateMeetingProposal(proposer, { eventKind = 'repair_base', target = 'maple_house', targetName = null } = {}) {
  if (eventKind === 'hurt_antibiotics' || eventKind === 'give_antibiotics') {
    return { say: `${targetName || target} is hurt bad—we should give them antibiotics.`, proposal: { kind: 'give_antibiotics', target } };
  }
  if (eventKind === 'raid') {
    return { say: `Let's raid ${target} for better weapons.`, proposal: { kind: 'raid', target } };
  }
  if (eventKind === 'pre_horde' || eventKind === 'prepare_horde') {
    return { say: `Wave coming soon—everyone fortify the base.`, proposal: { kind: 'prepare_horde', target: 'maple_house' } };
  }
  return { say: `Base defenses took damage—let's repair and fortify.`, proposal: { kind: 'repair_base', target: target || 'maple_house' } };
}

export function templateMeetingVote(voter, proposal, { trust = 0, config = null, targetBody = null } = {}) {
  const kind = proposal?.kind || 'repair_base';
  if (kind === 'give_antibiotics') {
    if (!voter.hasItem('antibiotics', 1)) return { say: 'I agree, help them.', vote: 'yes' };
    const needVal = targetBody ? valueNow(targetBody, 'antibiotics', { config, sick: true, evaluatingCarried: false }) : 16;
    const give = keepOrGive(voter, 'antibiotics', needVal, Number(trust || 0) * 0.05, { config });
    return give ? { say: 'Alright, I will give my antibiotics.', vote: 'yes' } : { say: 'I have to hold onto mine.', vote: 'no' };
  }
  if (kind === 'raid') {
    const ok = hasUsableWeapon(voter, config) && Number(voter.hp) > 60;
    return ok ? { say: 'I am armed and ready—count me in.', vote: 'yes' } : { say: 'Too risky for me right now.', vote: 'no' };
  }
  return { say: 'Agreed, let us lock down the base.', vote: 'yes' };
}

// === START_MEETING (Day 1 game-start planning meeting: neutral facts only, Day-1 army excluded) ===
export function buildStartMeetingPrompt({
  speaker, attendees = [], world, clock, config = null,
  currentPlan = [], aiNote = '', alreadySaid = [],
}) {
  const sit = buildSituationLines(speaker, null, world, clock, config);
  const maxW = Math.max(6, Math.floor(Number(config?.social?.chatMaxWords ?? 12)));
  const day1Plans = [...PROJECT_IDS].filter((id) => id !== 'raid_army').sort();
  const saidLines = (Array.isArray(alreadySaid) ? alreadySaid : [])
    .filter((x) => x && x.say)
    .map((x) => `${x.name || x.botId}: "${x.say}"`);
  const cleanPlan = (Array.isArray(currentPlan) ? currentPlan : []).filter((id) => id && !/army/i.test(String(id)));
  const lines = [
    ...sit,
    `MEETING (start_plan): Day 1 start inside maple_house | attendees: ${attendees.map((b) => b.id).join(', ')}`,
    ...(cleanPlan.length ? [`CURRENT PLAN: ${cleanPlan.join(', ')}${aiNote ? ` (${aiNote})` : ''}`] : []),
    ...(saidLines.length ? [`ALREADY SAID: ${saidLines.join(' ; ')}`] : []),
    `DAY 1 PLANS: ${day1Plans.join(', ')}`,
    `Reply JSON only (1 short spoken line stating your Day 1 plan, max ${maxW} words): {"say":"<max ${maxW} words>"}`,
  ];
  return lines.join('\n');
}

export function validateStartMeetingTurn(raw, { maxWords = 12, apiKeys = '', day = 1 } = {}) {
  const obj = parseJsonObj(raw);
  if (!obj) return { ok: false, reason: 'bad_json' };
  const say = cleanSpeech(obj.say, maxWords, apiKeys);
  if (!say) return { ok: false, reason: 'empty_reply' };
  let plan = null;
  if (Array.isArray(obj.plan) && obj.plan.length) {
    const clean = [];
    for (const rawId of obj.plan) {
      if (typeof rawId !== 'string') continue;
      const id = rawId.trim();
      const base = id.split(':')[0];
      if (day === 1 && (base === 'raid_army' || /army/i.test(id))) continue;
      if (PROJECT_SET.has(base) && !clean.includes(id)) clean.push(id);
    }
    if (clean.length) plan = clean.slice(0, 3);
  }
  const rawStance = typeof obj.stance === 'string' ? obj.stance.trim().toLowerCase() : '';
  const stance = (rawStance === 'cautious' || rawStance === 'normal' || rawStance === 'bold') ? rawStance : null;
  return { ok: true, say, plan, stance };
}

export function templateStartMeetingLine(speaker, { plan = [], speakerIdx = 0 } = {}) {
  const first = String(Array.isArray(plan) && plan.length ? plan[0] : '').split(':')[0];
  if (first === 'localWeapon' || first === 'weapon') return { say: 'I will check nearby for a weapon first.', plan: null };
  if (first === 'secureHome' || first === 'collectWood') return { say: 'I will gather wood and fortify the house.', plan: null };
  if (first === 'foodStock') return { say: 'I will look for food supplies today.', plan: null };
  if (first === 'waterStock') return { say: 'I will secure water bottles for us.', plan: null };
  if (first === 'gardenUpkeep') return { say: 'I will check on the garden plots.', plan: null };
  if (first === 'gearUpgrade' || first === 'raid_police') return { say: 'I will scout for better gear.', plan: null };
  if (first === 'explore') return { say: 'I will scout the neighborhood first.', plan: null };
  const defaults = [
    'I will check nearby for gear first.',
    'I will help secure the house today.',
    'I will look for food and water.',
    'I will scout the street and check back.',
  ];
  return { say: defaults[Math.abs(Math.floor(Number(speakerIdx) || 0)) % defaults.length], plan: null };
}
