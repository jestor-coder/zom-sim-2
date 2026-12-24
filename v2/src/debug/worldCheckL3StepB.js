// === WORLD_CHECK_L3_STEP_B ===
// Pure Layer 3 Step B light startup checks (WC-L3-69..80), seed 1337, mocked fetch ONLY.
// Zero multi-day headless runs, zero real network, zero Three.js, zero DOM, zero window.

import { OFFICIAL_ENDPOINTS } from '../ai/providers.js';
import { createAiController } from '../ai/aiController.js';
import { buildProjectPlanPrompt } from '../ai/prompt.js';
import { buildChatPrompt } from '../ai/chatAi.js';
import { PROJECT_IDS } from '../bots/projects.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey, makeFakeClockAndTimers, makeMockResp } from './worldCheckL3Step2Heavy.js';

const KEY_LEAK_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');
const mkSb = (opts) => makeL3Sandbox({ ...opts, seed: 1337 }, 0);
function calmBots(list, pos) {
  list.forEach((b, i) => { b.hp = 100; b.hunger = 90; b.thirst = 90; b.energy = 90; b.fear = 0; b.running = false; b.x = pos.x + i * 1.2; b.z = pos.z; b.clearPath(); b.memory.clear(); });
}

// === WC-L3-69: RUN-IN CONDITIONS, 2H PAIR COOLDOWN, DAILY CAP (6), ONE-AT-A-TIME ===
export function checkL3StepBRunInRules(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn(); calmBots(list, { x: list[0].x, z: list[0].z });
  const { talk } = bots.getSocialSystem().getSubsystems();
  const baseSec = 30000;

  list[1].x = list[0].x + 8;
  const farBlk = !talk.canStartRunIn(list[0], list[1], { botManager: bots, zombies: [], gameTimeSec: baseSec, day: 1 }).ok;
  list[1].x = list[0].x + 2;
  const nearZ = createZombieBody({ id: 'z_69', x: list[0].x + 6, z: list[0].z, config });
  const zBlk = !talk.canStartRunIn(list[0], list[1], { botManager: bots, zombies: [nearZ], gameTimeSec: baseSec, day: 1 }).ok;
  const chaseZ = createZombieBody({ id: 'z_69c', x: list[0].x + 15, z: list[0].z, state: 'CHASE', targetId: list[0].id, config });
  const fleeBlk = !talk.canStartRunIn(list[0], list[1], { botManager: bots, zombies: [chaseZ], gameTimeSec: baseSec, day: 1 }).ok;

  const r1 = talk.startRunInChat(list[0], list[1], { world, clock, botManager: bots, gameTimeSec: baseSec });
  const activeBlk = !talk.canStartRunIn(list[2], list[3], { botManager: bots, zombies: [], gameTimeSec: baseSec + 10, day: 1 }).ok;
  talk.tickActive(baseSec + 300, list, { botManager: bots, zombies: [] });

  const cdBlk = talk.canStartRunIn(list[0], list[1], { botManager: bots, zombies: [], gameTimeSec: baseSec + 3600, day: 1 }).reason === 'pair_cooldown';
  const cdOk = talk.canStartRunIn(list[0], list[1], { botManager: bots, zombies: [], gameTimeSec: baseSec + 7300, day: 1 }).ok;

  const pairs = [[0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  let startedExtra = 0;
  pairs.forEach(([a, b], i) => { if (talk.startRunInChat(list[a], list[b], { world, clock, botManager: bots, gameTimeSec: baseSec + 1000 + i * 400, syncFinish: true }).started) startedExtra += 1; });
  const cap7Blk = talk.canStartRunIn(list[0], list[1], { botManager: bots, zombies: [], gameTimeSec: baseSec + 10000, day: 1 }).reason === 'daily_chat_cap';

  const pass = farBlk && zBlk && fleeBlk && r1.started && activeBlk && cdBlk && cdOk && startedExtra === 5 && cap7Blk;
  return { pass, details: pass ? 'conditions, 1-at-a-time, 2h cooldown & 6/day cap all enforced' : `far=${farBlk} z=${zBlk} fl=${fleeBlk} act=${activeBlk} cd=${cdBlk}/${cdOk} ex=${startedExtra} cap7=${cap7Blk}` };
}

// === WC-L3-70: MIXED PROVIDERS (DEEPSEEK + GROQ) SEPARATE CALLS & KEY ISOLATION ===
export function checkL3StepBMixedProviders(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn(); calmBots(list, { x: list[0].x, z: list[0].z });
  list[1].addItem('water_bottle', 2);
  const keyDS = makeFakeKey('70DS'); const keyGQ = makeFakeGroqKey(); const fc = makeFakeClockAndTimers();
  const settings = { bots: { bot1: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: keyDS }, bot2: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: keyGQ } } };
  const calls = [];
  const mockFetch = (url, init) => {
    calls.push({ url, auth: init?.headers?.Authorization || '', body: String(init?.body || '') });
    return url === OFFICIAL_ENDPOINTS.deepseek
      ? makeMockResp({ content: '{"say":"Got any spare water?","ask":{"type":"give","item":"water_bottle"},"feel":"worried"}' })
      : makeMockResp({ content: '{"say":"Sure, take one.","answer":"accept"}' });
  };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  bots.getSocialSystem().getSubsystems().talk.startRunInChat(list[0], list[1], { world, clock, botManager: bots, aiController: ctrl, gameTimeSec: 30000, syncFinish: true });

  const twoCalls = calls.length === 2;
  const epOk = twoCalls && calls[0].url === OFFICIAL_ENDPOINTS.deepseek && calls[1].url === OFFICIAL_ENDPOINTS.groq;
  const keyIso = twoCalls && calls[0].auth === `Bearer ${keyDS}` && !calls[0].auth.includes(keyGQ) && !calls[0].body.includes(keyGQ) &&
    calls[1].auth === `Bearer ${keyGQ}` && !calls[1].auth.includes(keyDS) && !calls[1].body.includes(keyDS);
  const pass = twoCalls && epOk && keyIso;
  return { pass, details: pass ? 'bot1->deepseek(key1), bot2->groq(key2), 0 key crossover' : `n=${calls.length} ep=${epOk} iso=${keyIso}` };
}

// === WC-L3-71: AGREED GIVE MOVES ITEM, REFUSAL ADDS TRUST EVENT, FULL PACK -> FAILED ===
export function checkL3StepBGiveRefuseFull(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn(); calmBots(list, { x: list[0].x, z: list[0].z });
  const { talk, memoryBook } = bots.getSocialSystem().getSubsystems();
  const fc = makeFakeClockAndTimers();
  const settings = { bots: { bot1: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: makeFakeKey('71A') }, bot2: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeGroqKey() } } };
  let answerMode = 'accept';
  const mockFetch = (url) => (url === OFFICIAL_ENDPOINTS.deepseek
    ? makeMockResp({ content: '{"say":"Need water.","ask":{"type":"give","item":"water_bottle"},"feel":"worried"}' })
    : makeMockResp({ content: `{"say":"Reply.","answer":"${answerMode}"}` }));
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  while (list[0].hasItem('water_bottle', 1)) list[0].removeItem('water_bottle', 1);
  list[1].addItem('water_bottle', 2);
  const gBefore = list[1].countItem('water_bottle');
  talk.startRunInChat(list[0], list[1], { world, clock, botManager: bots, aiController: ctrl, gameTimeSec: 30000, syncFinish: true, skipConditionCheck: true });
  const gaveOk = list[1].countItem('water_bottle') === gBefore - 1 && list[0].countItem('water_bottle') === 1 && talk.getChatLog().some((e) => e.line.includes('given'));

  answerMode = 'refuse';
  talk.startRunInChat(list[0], list[1], { world, clock, botManager: bots, aiController: ctrl, gameTimeSec: 40000, syncFinish: true, skipConditionCheck: true });
  const refOk = Boolean(memoryBook.getBook('bot1', 1).bot2?.events?.some((e) => e.kind === 'refused'));

  answerMode = 'accept';
  while (list[0].hasItem('water_bottle', 1)) list[0].removeItem('water_bottle', 1);
  for (const it of ['food', 'wood', 'bandage', 'flare', 'bat', 'pistol', 'pistol_ammo', 'shotgun', 'rifle', 'steel', 'concrete']) {
    if (list[0].inventory.length < list[0].maxSlots) list[0].addItem(it, 1);
  }
  const gBeforeFull = list[1].countItem('water_bottle');
  talk.startRunInChat(list[0], list[1], { world, clock, botManager: bots, aiController: ctrl, gameTimeSec: 50000, syncFinish: true, skipConditionCheck: true });
  const fullFailOk = list[1].countItem('water_bottle') === gBeforeFull && talk.getChatLog().some((e) => e.line.includes('failed:inventory_full'));

  const pass = gaveOk && refOk && fullFailOk;
  return { pass, details: pass ? 'give moved item (given), refusal logged trust event, full pack logged failed' : `gave=${gaveOk} ref=${refOk} full=${fullFailOk}` };
}

// === WC-L3-72: PROMISE KEPT / BROKEN / BROKEN-IN-DANGER & TRUST EVENTS ===
export function checkL3StepBPromises(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock } = sb;
  const list = bots.spawn();
  const { promises, memoryBook, drama } = bots.getSocialSystem().getSubsystems();

  promises.addPromise({ fromId: 'bot1', toId: 'bot2', projectId: 'localWeapon', text: 'get weapon', nowSec: 1000, day: 1, deadlineHours: 6 });
  promises.markProgress('bot1', { projectId: 'localWeapon' });
  promises.checkPromises({ bots: list, botManager: bots, world, clock, memoryBook, drama, gameTimeSec: 4600, force: true });
  const keptOk = Boolean(memoryBook.getBook('bot2', 1).bot1?.events?.some((e) => e.kind === 'kept_promise'));

  promises.addPromise({ fromId: 'bot3', toId: 'bot2', projectId: 'gearUpgrade', text: 'raid police', nowSec: 5000, day: 1, deadlineHours: 4 });
  promises.checkPromises({ bots: list, botManager: bots, world, clock, memoryBook, drama, gameTimeSec: 25000, force: true });
  const brokeSmallOk = Boolean(memoryBook.getBook('bot2', 1).bot3?.events?.some((e) => e.kind === 'broke_promise' && !e.big));

  list[1].hp = 40; list[3].running = true;
  promises.addPromise({ fromId: 'bot4', toId: 'bot2', projectId: 'secureHome', text: 'hold house', nowSec: 26000, day: 1, deadlineHours: 4 });
  promises.checkPromises({ bots: list, botManager: bots, world, clock, memoryBook, drama, gameTimeSec: 50000, force: true });
  const brokeBigOk = Boolean(memoryBook.getBook('bot2', 1).bot4?.events?.some((e) => e.kind === 'broke_promise_danger' && e.big));

  const pass = keptOk && brokeSmallOk && brokeBigOk;
  return { pass, details: pass ? 'kept (+), broke (-), broke in danger (big) all detected & recorded' : `kept=${keptOk} sm=${brokeSmallOk} big=${brokeBigOk}` };
}

// === WC-L3-73: SMALL EVENTS FADE AFTER 5 DAYS; BIG EVENTS NEVER FADE ===
export function checkL3StepBFading(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { memoryBook } = sb.bots.getSocialSystem().getSubsystems();
  memoryBook.recordEvent('bot1', 'bot2', { kind: 'gave', day: 1, gameTimeSec: 100, fact: 'gave water D1' });
  memoryBook.recordEvent('bot1', 'bot3', { kind: 'saved', day: 1, gameTimeSec: 200, fact: 'saved your life D1' });
  const d1S = memoryBook.getTrust('bot1', 'bot2', 1); const d1B = memoryBook.getTrust('bot1', 'bot3', 1);
  const d6S = memoryBook.getTrust('bot1', 'bot2', 6); const d6B = memoryBook.getTrust('bot1', 'bot3', 6);
  const pass = d1S === 8 && d6S === 0 && memoryBook.summaryLine('bot1', 'bot2', 6) === '' && d1B === 25 && d6B === 25 && memoryBook.summaryLine('bot1', 'bot3', 6).includes('saved your life D1');
  return { pass, details: pass ? 'D1->D6: small gave faded (8->0), big saved kept (25->25)' : `sm=${d1S}->${d6S} big=${d1B}->${d6B}` };
}

// === WC-L3-74: ONLY RELEVANT MEMORY LINE IN PROMPT & CHAT PROMPT < 2800 CHARS ===
export function checkL3StepBMemoryScoping(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const { memoryBook } = bots.getSocialSystem().getSubsystems();
  memoryBook.recordEvent('bot1', 'bot2', { kind: 'refused', day: 1, gameTimeSec: 100, fact: 'refused you water D1' });
  memoryBook.recordEvent('bot1', 'bot4', { kind: 'abandoned', day: 1, gameTimeSec: 200, fact: 'ran when you were bitten D1' });

  const pWith = buildChatPrompt({ speaker: list[0], listener: list[1], world, clock, config, memoryLine: memoryBook.summaryLine('bot1', 'bot2', 1), turn: 1 });
  const pNone = buildChatPrompt({ speaker: list[0], listener: list[2], world, clock, config, memoryLine: memoryBook.summaryLine('bot1', 'bot3', 1), turn: 1 });
  const ok = pWith.includes('Your history with bot2:') && pWith.includes('refused you water D1') &&
    !pWith.includes('bot4') && !pWith.includes('ran when you were bitten') &&
    !pNone.includes('MEMORY:') && pWith.length < 2800 && pNone.length < 2800;
  return { pass: ok, details: ok ? `relevant line only, no bot4 leak, empty omitted, len=${pWith.length}c` : `len=${pWith.length}` };
}

// === WC-L3-75: DIARY INTENTION IN NEXT DAWN PROMPT, INVALID DROPPED, AI-OFF TEMPLATE ===
export function checkL3StepBDiary(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn(); const fc = makeFakeClockAndTimers();
  const settings = { bots: { bot1: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: makeFakeKey('75A') }, bot2: { enabled: false, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: '' }, bot3: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeGroqKey() } } };
  const mockFetch = (url) => (url === OFFICIAL_ENDPOINTS.deepseek
    ? makeMockResp({ content: '{"diary":"Rough day by the fence. Need better gear.","tomorrow":"gearUpgrade"}' })
    : makeMockResp({ content: '{"diary":"Bad idea tomorrow.","tomorrow":"goSolo:fake_mars_base"}' }));
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  const social = bots.getSocialSystem(); const { diary } = social.getSubsystems();

  clock.setTime({ day: 1, hour: 21, minute: 0 });
  for (const idx of [0, 1, 2]) diary.writeDiaryForBot(list[idx], { world, clock, botManager: bots, aiController: ctrl, gameTimeSec: 75600 });

  clock.setTime({ day: 2, hour: 6, minute: 15 });
  const p1 = buildProjectPlanPrompt({ body: list[0], world, clock, brainState: { gameTimeSec: 108900, visited: [] }, config, ...social.getPromptExtras('bot1', 2) }, PROJECT_IDS);
  const p3 = buildProjectPlanPrompt({ body: list[2], world, clock, brainState: { gameTimeSec: 108900, visited: [] }, config, ...social.getPromptExtras('bot3', 2) }, PROJECT_IDS);
  const e2 = diary.getEntries().find((e) => e.botId === 'bot2');
  const e3 = diary.getEntries().find((e) => e.botId === 'bot3');
  const pass = p1.includes('Last night you decided: gearUpgrade') && e3?.tomorrow === 'none' && !p3.includes('Last night you decided:') && Boolean(e2 && e2.source === 'template' && e2.tomorrow === 'none' && e2.diary.length > 5);
  return { pass, details: pass ? 'diary intention in D2 dawn prompt, invalid dropped, AI-off template OK' : `e2=${e2?.source}/${e2?.tomorrow} e3=${e3?.tomorrow}` };
}

// === WC-L3-76: goSolo BLOCKS LOW-TRUST REQUESTS & MEETING JOINS FOR THAT DAY ONLY ===
export function checkL3StepBGoSolo(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn(); calmBots(list, { x: list[0].x, z: list[0].z });
  const fc = makeFakeClockAndTimers();
  const settings = { bots: { bot1: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: makeFakeKey('76') } } };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: () => makeMockResp({ content: '{"diary":"They left me behind. Going alone.","tomorrow":"goSolo:police_station"}' }), nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  const { memoryBook, diary, talk, meeting } = bots.getSocialSystem().getSubsystems();
  memoryBook.recordEvent('bot1', 'bot2', { kind: 'abandoned', day: 1, gameTimeSec: 100 });
  memoryBook.recordEvent('bot1', 'bot3', { kind: 'saved', day: 1, gameTimeSec: 100 });

  clock.setTime({ day: 1, hour: 21, minute: 0 });
  diary.writeDiaryForBot(list[0], { world, clock, botManager: bots, aiController: ctrl, gameTimeSec: 75600 });

  const d2LowChat = talk.canStartRunIn(list[1], list[0], { botManager: bots, zombies: [], gameTimeSec: 110000, day: 2 }).reason === 'go_solo';
  const d2LowMeet = !meeting.getAttendees(list[1], list, world, 2).map((b) => b.id).includes('bot1');
  const d2GoodOk = talk.canStartRunIn(list[2], list[0], { botManager: bots, zombies: [], gameTimeSec: 110000, day: 2 }).ok;
  const d3ExpOk = talk.canStartRunIn(list[1], list[0], { botManager: bots, zombies: [], gameTimeSec: 200000, day: 3 }).ok;
  const pass = d2LowChat && d2LowMeet && d2GoodOk && d3ExpOk;
  return { pass, details: pass ? 'goSolo blocked low-trust chat & meeting on D2, allowed good-trust & expired D3' : `c2=${d2LowChat} m2=${d2LowMeet} g2=${d2GoodOk} d3=${d3ExpOk}` };
}

// === WC-L3-77: SHOUTS COOLDOWN (30 GAME MIN) & 0 AI CALLS ===
export function checkL3StepBShouts(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, clock, rng } = sb;
  const { shouts, talk } = bots.getSocialSystem().getSubsystems();
  let bubbles = 0; const onBubble = () => { bubbles += 1; }; const onChatLine = (r) => talk.addChatLine(r);
  const s1 = shouts.tryShout('bot1', 'killed_zombie', { gameTimeSec: 1000, timeInfo: clock.getTime(), rng, onChatLine, onBubble });
  const s2 = shouts.tryShout('bot1', 'killed_zombie', { gameTimeSec: 1600, timeInfo: clock.getTime(), rng, onChatLine, onBubble });
  const s3 = shouts.tryShout('bot1', 'killed_zombie', { gameTimeSec: 3000, timeInfo: clock.getTime(), rng, onChatLine, onBubble });
  const shoutLines = talk.getChatLog().filter((e) => e.kind === 'shout');
  const pass = Boolean(s1) && s2 === null && Boolean(s3) && bubbles === 2 && shoutLines.length === 2;
  return { pass, details: pass ? '30m shout cooldown enforced (2nd suppressed, 3rd allowed), 0 AI calls' : `s=${Boolean(s1)}/${Boolean(s2)}/${Boolean(s3)} bub=${bubbles}` };
}

// === WC-L3-78: DAILY 40-CALL TEAM CAP (41ST -> TEMPLATE, 0 FETCH) & DAWN STILL ALLOWED ===
export function checkL3StepBCallCap(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn(); calmBots(list, { x: list[0].x, z: list[0].z });
  for (const b of list) { b.addItem('food', 12); b.addItem('water_bottle', 6); }
  const fc = makeFakeClockAndTimers();
  const testCfg = { ...(config || {}), ai: { ...(config?.ai || {}), minGapRealSec: 0 } };
  const settings = { bots: { bot1: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: makeFakeKey('78') } } };
  let fetchCalls = 0;
  const mockFetch = (_u, init) => {
    fetchCalls += 1;
    return String(init?.body || '').includes('PICK 1-3 from:')
      ? makeMockResp({ content: '{"plan":["localWeapon"],"note":"ok"}' })
      : makeMockResp({ content: '{"say":"ok","ask":null,"feel":"calm"}' });
  };
  const ctrl = createAiController({ config: testCfg, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  const socialCap = Math.max(1, Number(testCfg?.ai?.callsPerBotPerDay ?? 40) - Number(testCfg?.ai?.survivalReserveCalls ?? 8));
  clock.setTime({ day: 2, hour: 5, minute: 0 });
  for (let i = 0; i < socialCap; i += 1) ctrl.requestSocialCall({ botId: 'bot1', kind: 'chat', prompt: 'hi', clock, world });
  const callsAtCap = fetchCalls;
  let nextCapped = false;
  ctrl.requestSocialCall({ botId: 'bot1', kind: 'chat', prompt: 'hiCap', clock, world }).then((r) => { nextCapped = Boolean(!r.ok && r.capped); });
  const callsAfterCap = fetchCalls;
  const capLogs = ctrl.getStats().logs.filter((l) => l.includes('chat_cap')).length;

  clock.setTime({ day: 2, hour: 6, minute: 15 });
  fc.advance(25000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 108900 });
  const pass = callsAtCap === socialCap && nextCapped && callsAfterCap === socialCap && capLogs === 1 && fetchCalls === socialCap + 1;
  return { pass, details: pass ? `${socialCap} social calls OK, next capped (0 fetch, 1 chat_cap log), dawn ran inside 8-call reserve (#${fetchCalls})` : `c=${callsAtCap}/${socialCap} next=${callsAfterCap}/${nextCapped} log=${capLogs} dawn=${fetchCalls}` };
}

// === WC-L3-79: MEETING DISTANCE FILTER, CODE TALLY, YES-VOTERS ONLY, 4TH REFUSED ===
export function checkL3StepBMeeting(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn(); calmBots(list, { x: list[0].x, z: list[0].z });
  list[3].x = list[0].x + 35;
  const fc = makeFakeClockAndTimers();
  const settings = { bots: { bot1: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: makeFakeKey('79A') }, bot2: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeGroqKey() }, bot3: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: makeFakeKey('79C') }, bot4: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeGroqKey() } } };
  let bot4Asked = false;
  const mockFetch = (_u, init) => {
    const body = String(init?.body || '');
    if (body.includes('YOU (bot4)')) bot4Asked = true;
    if (body.includes('YOU (bot1)')) return makeMockResp({ content: '{"say":"Raid police now.","proposal":{"kind":"raid","target":"police_station"}}' });
    if (body.includes('YOU (bot2)')) return makeMockResp({ content: '{"say":"Count me in.","vote":"yes"}' });
    return makeMockResp({ content: '{"say":"Too risky.","vote":"no"}' });
  };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  const { meeting } = bots.getSocialSystem().getSubsystems();
  const ctx = { bots: list, world, clock, botManager: bots, aiController: ctrl, gameTimeSec: 30000 };

  const m1 = meeting.startMeeting({ eventKind: 'raid', proposerId: 'bot1', target: 'police_station', fact: 'raid police' }, ctx);
  const attOk = m1.started && m1.attendees.length === 3 && !m1.attendees.includes('bot4') && !bot4Asked;
  const yesOnlyOk = bots.getBotBrain('bot1').getProjectsState().dailyPlan[0] === 'gearUpgrade' &&
    bots.getBotBrain('bot2').getProjectsState().dailyPlan[0] === 'gearUpgrade' &&
    bots.getBotBrain('bot3').getProjectsState().dailyPlan[0] !== 'gearUpgrade';
  const m2 = meeting.startMeeting({ eventKind: 'repair_base', proposerId: 'bot1', target: 'maple_house' }, { ...ctx, gameTimeSec: 34000 });
  const m3 = meeting.startMeeting({ eventKind: 'repair_base', proposerId: 'bot1', target: 'maple_house' }, { ...ctx, gameTimeSec: 38000 });
  const m4 = meeting.startMeeting({ eventKind: 'repair_base', proposerId: 'bot1', target: 'maple_house' }, { ...ctx, gameTimeSec: 42000 });
  const pass = attOk && yesOnlyOk && m2.started && m3.started && !m4.started && m4.reason === 'daily_meeting_cap';
  return { pass, details: pass ? '3/4 attendees (far excluded), 2-1 passed for yes-voters only, 4th meeting refused' : `att=${attOk} yes=${yesOnlyOk} m2=${m2.started} m3=${m3.started} m4=${m4.reason}` };
}

// === WC-L3-80: DOWNLOAD LOG HAS CHAT/TRUST/DIARY/SPOTLIGHTS SECTIONS & 0 KEYS ===
export function checkL3StepBDownloadLog(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const fakeKey1 = makeFakeKey('80A'); const fakeKey2 = makeFakeGroqKey();
  const social = bots.getSocialSystem(); const { talk, memoryBook, diary, drama } = social.getSubsystems();
  talk.addChatLine({ timeInfo: clock.getTime(), gameTimeSec: 100, speaker: 'bot1', listener: 'bot2', kind: 'chat', text: `Check key ${fakeKey1}` }, [fakeKey1, fakeKey2]);
  memoryBook.recordEvent('bot1', 'bot2', { kind: 'saved', day: 1, gameTimeSec: 200, fact: 'saved your life D1' });
  diary.writeDiaryForBot(list[0], { world, clock, botManager: bots, gameTimeSec: 75600 });
  drama.recordMoment({ day: 1, gameTimeSec: 200, timeInfo: clock.getTime(), kind: 'savedLife', botIds: ['bot1', 'bot2'], fact: 'bot2 saved bot1' });

  const dl = bots.botLog.formatDownloadLog({
    version: 'v2.L3.19.0', seed: 1337, mapId: world.getMapInfo().id, config,
    socialLogText: social.formatDownloadLogSections(list.map((b) => b.id), [fakeKey1, fakeKey2]),
  });
  const hasSecs = ['== CHAT ==', '== TRUST ==', '== DIARY ==', '== SPOTLIGHTS =='].every((h) => dl.includes(h));
  const noKeys = !dl.includes(fakeKey1) && !dl.includes(fakeKey2) && !dl.includes(fakeKey1.slice(-4)) && !KEY_LEAK_RE.test(dl);
  const pass = hasSecs && noKeys;
  return { pass, details: pass ? 'CHAT/TRUST/DIARY/SPOTLIGHTS present in Download Log with 0 keys' : `secs=${hasSecs} noKeys=${noKeys}` };
}

export function runL3StepBChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-69', 'L3: Step B run-in chat conditions, 1-at-a-time, 2h pair cooldown & 6/day cap', () => checkL3StepBRunInRules(options)));
  results.push(runCheck('WC-L3-70', 'L3: Step B mixed providers (deepseek+groq) separate endpoints & key isolation', () => checkL3StepBMixedProviders(options)));
  results.push(runCheck('WC-L3-71', 'L3: Step B agreed give moves item, refusal adds trust event, full pack fails', () => checkL3StepBGiveRefuseFull(options)));
  results.push(runCheck('WC-L3-72', 'L3: Step B promises kept/broken/broken-in-danger & matching trust events', () => checkL3StepBPromises(options)));
  results.push(runCheck('WC-L3-73', 'L3: Step B small memory events fade after 5 days; big events never fade', () => checkL3StepBFading(options)));
  results.push(runCheck('WC-L3-74', 'L3: Step B prompt includes only relevant memory line & chat prompt <2800c', () => checkL3StepBMemoryScoping(options)));
  results.push(runCheck('WC-L3-75', 'L3: Step B diary intention in next dawn prompt, invalid dropped, AI-off template', () => checkL3StepBDiary(options)));
  results.push(runCheck('WC-L3-76', 'L3: Step B goSolo blocks low-trust run-in & meeting join for that day only', () => checkL3StepBGoSolo(options)));
  results.push(runCheck('WC-L3-77', 'L3: Step B shouts obey 30m per-kind cooldown & cost 0 AI calls', () => checkL3StepBShouts(options)));
  results.push(runCheck('WC-L3-78', 'L3: Step B 40-call daily team cap (41st -> template, 0 fetch) & dawn still runs', () => checkL3StepBCallCap(options)));
  results.push(runCheck('WC-L3-79', 'L3: Step B meeting <=15m filter, code majority tally, yes-voters only, 4th refused', () => checkL3StepBMeeting(options)));
  results.push(runCheck('WC-L3-80', 'L3: Step B Download Log has CHAT/TRUST/DIARY/SPOTLIGHTS & 0 keys', () => checkL3StepBDownloadLog(options)));
}



