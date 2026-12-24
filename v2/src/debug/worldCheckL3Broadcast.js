// === WORLD_CHECK_L3_BROADCAST ===
// Pure Layer 3.19.3 light startup checks (WC-L3-111..115), seed 1337, node-runnable.
// Verifies OpenRouter allowlist + headers, custom bot names/colors, short punchy chats (12/6/8w)
// with 60w diaries intact, cast scoreboard rows, and EPIC/DRAMA/CLIP filename tiers + category filters.

import { callProvider, OFFICIAL_ENDPOINTS, ALLOWED_ENDPOINTS } from '../ai/providers.js';
import { getBotIdentityMap, AI_CAST_PRESET } from '../ui/aiModal.js';
import { buildChatPrompt, buildMeetingPrompt, validateChatTurn1, validateChatTurn3, validateMeetingVote } from '../ai/chatAi.js';
import { buildDiaryPrompt, validateDiaryReply } from '../ai/diaryAi.js';
import { buildProjectPlanPrompt } from '../ai/prompt.js';
import { PROJECT_IDS } from '../bots/projects.js';
import { buildCastStripRows } from '../ui/castStrip.js';
import { tierForClipKind, buildClipFilename, createAutoClipStateMachine } from '../record/autoClipRecorder.js';
import { createBuildClipPicker } from '../record/buildClipPicker.js';
import { createBotBody } from '../bots/botBody.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey } from './worldCheckL3Step2Heavy.js';

const KEY_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');

export function checkL3OpenRouterProvider(options = {}) {
  const fk = makeFakeKey('OR111');
  const allowOk = OFFICIAL_ENDPOINTS.openrouter === 'https://openrouter.ai/api/v1/chat/completions' &&
    ALLOWED_ENDPOINTS.includes(OFFICIAL_ENDPOINTS.openrouter);
  let reqUrl = '', reqHeaders = null;
  const mockFetch = (url, init) => {
    reqUrl = url; reqHeaders = init?.headers || {};
    return { ok: true, status: 200, json: () => ({ choices: [{ message: { content: '{"plan":["localWeapon"],"note":"gear up"}' } }], usage: { prompt_tokens: 50, completion_tokens: 15 } }) };
  };
  let out = null;
  callProvider({ provider: 'openrouter', model: 'anthropic/claude-3.5-haiku', apiKey: fk, prompt: 'test', config: options.config, fetchImpl: mockFetch }).then((r) => { out = r; });
  const callOk = Boolean(out?.ok && reqUrl === OFFICIAL_ENDPOINTS.openrouter && reqHeaders.Authorization === `Bearer ${fk}` && reqHeaders['X-Title'] === 'Zombie Sim v2' && reqHeaders['HTTP-Referer']);
  const pass = allowOk && callOk;
  return { pass, details: pass ? 'openrouter endpoint allowed, polite headers sent, key isolated in Authorization' : `allow=${allowOk} call=${callOk} url=${reqUrl}` };
}

export function checkL3CustomBotIdentity(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const settings = { bots: { bot1: { ...AI_CAST_PRESET.bot1 }, bot2: { ...AI_CAST_PRESET.bot2 }, bot3: { ...AI_CAST_PRESET.bot3 }, bot4: { ...AI_CAST_PRESET.bot4 } } };
  const idMap = getBotIdentityMap(settings, config);
  const mapOk = idMap.bot1.name === 'Claude' && idMap.bot2.name === 'Gemini' && idMap.bot3.name === 'Grok' && idMap.bot4.name === 'DeepSeek';

  const list = bots.spawn();
  bots.applyBotIdentities(idMap);
  const bodyOk = list[0].name === 'Claude' && list[1].name === 'Gemini' && list[0].color === '#e08b67';

  const chatP = buildChatPrompt({ speaker: list[0], listener: list[1], world, clock, config, turn: 1 });
  const planP = buildProjectPlanPrompt({ body: list[0], world, clock, config, bots: list }, PROJECT_IDS);
  const diaryP = buildDiaryPrompt(list[0], { day: 2, events: ['quiet day'], trustDeltas: [], hp: 100, maxHp: 100, hungerWord: 'fed', thirstWord: 'hydrated', energyWord: 'rested', promises: 'none', projectsDone: [] });
  const promptOk = chatP.includes('Claude (bot1)') && chatP.includes('Gemini (bot2)') &&
    planP.includes('bot=bot1') && planP.includes('name=Claude') && diaryP.includes('Claude');

  const pass = mapOk && bodyOk && promptOk;
  return { pass, details: pass ? 'Claude/Gemini/Grok/DeepSeek applied to live bodies & prompts (bot=bot1 preserved)' : `map=${mapOk} body=${bodyOk} prompt=${promptOk}` };
}

export function checkL3ShortChatsAndFullDiary(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();

  const p1 = buildChatPrompt({ speaker: list[0], listener: list[1], world, clock, config, turn: 1 });
  const p3 = buildChatPrompt({ speaker: list[0], listener: list[1], world, clock, config, turn: 3, incomingSay: 'Sure.' });
  const pm = buildMeetingPrompt({ speaker: list[0], proposer: list[1], world, clock, config, role: 'vote', proposal: { kind: 'raid', target: 'police_station' } });
  const promptsShort = p1.includes('max 12 words') && p3.includes('max 6 words') && pm.includes('max 8 words');

  const twentyWords = Array.from({ length: 20 }, (_, i) => `w${i + 1}`).join(' ');
  const v1 = validateChatTurn1(JSON.stringify({ say: twentyWords, ask: null, feel: 'calm' }), { speaker: list[0], listener: list[1] });
  const v3 = validateChatTurn3(JSON.stringify({ say: twentyWords }));
  const vv = validateMeetingVote(JSON.stringify({ say: twentyWords, vote: 'yes' }));
  const trimOk = v1.ok && v1.say.split(' ').length === 12 && v3.ok && v3.say.split(' ').length === 6 && vv.ok && vv.say.split(' ').length === 8;

  const fiftyWords = Array.from({ length: 50 }, (_, i) => `d${i + 1}`).join(' ');
  const vd = validateDiaryReply(JSON.stringify({ diary: fiftyWords, tomorrow: 'none' }));
  const diaryIntact = vd.ok && vd.diary.split(' ').length === 50;

  const pass = promptsShort && trimOk && diaryIntact;
  return { pass, details: pass ? 'chats capped at 12/6/8 words in prompts & validators; 50-word diary preserved intact (cap 60)' : `p=${promptsShort} trim=${trimOk} diary=${diaryIntact}` };
}

export function checkL3CastStripRows(options = {}) {
  const fk = makeFakeKey('114');
  const b1 = createBotBody({ id: 'bot1', name: 'Claude', color: '#e08b67', config: options.config });
  b1.hp = 80; b1.heldItem = 'pistol';
  const b2 = createBotBody({ id: 'bot2', name: `Gemini ${fk}`, color: '#63b3ed', config: options.config });
  b2.dead = true; b2.hp = 0; b2.deathDay = 14;
  const b3 = createBotBody({ id: 'bot3', name: 'Grok', color: '#cbd5e0', config: options.config });
  b3.escaped = true; b3.escapedDay = 30;
  const fakeLog = { getCombatStats: () => ({ killsByBot: { bot1: 7, bot2: 2, bot3: 4 } }) };

  const rows = buildCastStripRows({ bots: [b1, b2, b3], botLog: fakeLog, apiKeys: fk });
  const ok1 = rows[0].name === 'Claude' && rows[0].hpPct === 80 && rows[0].weaponIcon === '🔫' && rows[0].kills === 7 && rows[0].status === 'alive';
  const ok2 = rows[1].status === 'dead' && rows[1].statusTag === '💀 D14' && !rows[1].name.includes(fk) && !KEY_RE.test(rows[1].name);
  const ok3 = rows[2].status === 'escaped' && rows[2].statusTag === '🚁 D30' && rows[2].kills === 4;
  const pass = ok1 && ok2 && ok3;
  return { pass, details: pass ? 'cast strip built alive(80% 🔫 7k), dead(💀 D14, 0 keys) & escaped(🚁 D30)' : `ok=${ok1}/${ok2}/${ok3}` };
}

export function checkL3BroadcastAutoClipTiers(options = {}) {
  const fk = makeFakeGroqKey();
  const fEpic = buildClipFilename({ day: 14, hour: 20, minute: 4, kind: 'death', tag: 'Grok', tier: tierForClipKind('death'), ext: 'mp4' });
  const fDrama = buildClipFilename({ day: 9, hour: 11, minute: 20, kind: 'chat', tag: `Claude ${fk}`, tier: tierForClipKind('chat'), ext: 'webm', apiKeys: fk });
  const fClip = buildClipFilename({ day: 4, hour: 15, minute: 10, kind: 'fight', tag: 'Gemini', tier: tierForClipKind('fight'), ext: 'mp4' });
  const tierOk = fEpic === 'EPIC-D14-2004-death-grok.mp4' && fDrama.startsWith('DRAMA-D09-1120-chat-') && !fDrama.includes(fk) && fClip === 'CLIP-D04-1510-fight-gemini.mp4';

  const sm = createAutoClipStateMachine(options.config);
  sm.setCategory('chats', false);
  sm.setCategory('loot', false);
  const rChatBlocked = sm.tick({ nowMs: 1000, chatActive: true, subjectTag: 'Claude' });
  const rLootBlocked = sm.noteEvent('loot', { nowMs: 2000, tag: 'Gemini-fire_axe' });
  const rFightAllowed = sm.tick({ nowMs: 3000, fightActive: true, subjectTag: 'Grok' });
  const catOk = rChatBlocked.action === 'none' && rLootBlocked.action === 'none' && rFightAllowed.action === 'start';

  const pass = tierOk && catOk;
  return { pass, details: pass ? `${fEpic}, ${fClip} verified (0 keys); disabled chats/loot categories filtered cleanly` : `tier=${tierOk}(${fEpic}) cat=${catOk}` };
}

// v2.L3.20.9: build clips (chop wood / board door-window / fence): one per day overall, round-robin bots, skip dead.
export function checkL3BuildClipPicker(options = {}) {
  const mk = () => ['A', 'B', 'C'].map((id) => ({ id, name: id, dead: false, escaped: false, currentAction: null }));
  const chop = (b, t) => { b.currentAction = { type: 'chopTree', targetId: t }; };
  const idle = (b) => { b.currentAction = null; };
  let bots = mk(); let p = createBuildClipPicker(options.config);
  chop(bots[1], 't1'); const d1 = p.poll({ bots, day: 1 });            // turn A, A idle -> next builder B
  chop(bots[2], 't2'); const d1b = p.poll({ bots, day: 1 });           // second clip same day blocked
  bots.forEach(idle); p.poll({ bots, day: 2 });
  const log = [{ seq: 1, botId: 'A', action: 'barricadeWindow', ok: true }];
  const d2 = p.poll({ bots, botLog: { getEntries: () => log }, day: 2 }); // turn C -> wraps to A boarding
  const onceOk = d1?.botId === 'B' && d1.label.endsWith('B chopping wood') && d1b === null && d2?.botId === 'A' && d2.label.endsWith('A boarding the window');

  bots = mk(); p = createBuildClipPicker(options.config); bots[0].dead = true; chop(bots[2], 't3');
  const deadOk = p.poll({ bots, day: 1 })?.botId === 'C';           // A dead (turn) and B idle -> C

  bots = mk(); p = createBuildClipPicker({ autoClip: { buildClipEveryDays: 2 } });
  chop(bots[0], 't4'); const e1 = p.poll({ bots, day: 1 }); idle(bots[0]); p.poll({ bots, day: 1 });
  chop(bots[1], 't5'); const e2 = p.poll({ bots, day: 2 }); idle(bots[1]); p.poll({ bots, day: 2 });
  chop(bots[2], 't6'); const e3 = p.poll({ bots, day: 3 });
  const everyOk = e1?.botId === 'A' && e2 === null && e3?.botId === 'C';

  const sm = createAutoClipStateMachine(options.config);
  sm.noteEvent('fight', { nowMs: 0 });
  const rf = sm.noteEvent('build', { nowMs: 100, label: 'build' });
  const prioOk = rf.clip?.kind === 'fight';
  const pass = Boolean(onceOk && deadOk && everyOk && prioOk);
  return { pass, details: pass ? 'one build clip/day overall, round-robin with fallback + dead skip, everyDays=2 gap, fight clip not overridden' : `once=${onceOk}(${d1?.botId},${d1b?.botId},${d2?.botId}) dead=${deadOk} every2=${everyOk} prio=${prioOk}` };
}

export function runL3BroadcastChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-111', 'L3: OpenRouter endpoint allowlist, polite headers & API key isolation', () => checkL3OpenRouterProvider(options)));
  results.push(runCheck('WC-L3-112', 'L3: custom bot names/colors applied to live bodies & AI prompts (bot=bot1 kept)', () => checkL3CustomBotIdentity(options)));
  results.push(runCheck('WC-L3-113', 'L3: short punchy chats (12/6/8 words) enforced while 60-word diaries stay intact', () => checkL3ShortChatsAndFullDiary(options)));
  results.push(runCheck('WC-L3-114', 'L3: top cast scoreboard strip formats HP/weapon/kills/dead/escaped with 0 keys', () => checkL3CastStripRows(options)));
  results.push(runCheck('WC-L3-115', 'L3: autoClip EPIC/DRAMA/CLIP filename prefixes, 0 keys & category toggles', () => checkL3BroadcastAutoClipTiers(options)));
  results.push(runCheck('WC-L3-168', 'L3: build auto-clips (chop/board) once per day overall, bots rotate round-robin, dead skipped', () => checkL3BuildClipPicker(options)));
}
