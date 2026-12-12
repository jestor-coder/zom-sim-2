// === WORLD_CHECK_L3_STEP2 ===
// Pure Layer 3 Step 2 light startup checks (WC-L3-08..17) + registers HEAVY WC-L3-18.
// Uses ONLY mocked fetch, fake clock, and runtime-assembled fake keys. ZERO real network.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { callProvider, testConnection, createSyncDeferred, OFFICIAL_ENDPOINTS, formatProviderErrorMessage } from '../ai/providers.js';
import { createAiController } from '../ai/aiController.js';
import { redact } from '../ai/aiStats.js';
import { makeFakeKey, makeFakeGroqKey, makeFakeClockAndTimers, makeMockResp, makeL3Sandbox, findTreeWithStandAway, checkL3OneDayMockAiRun } from './worldCheckL3Step2Heavy.js';

export { checkL3OneDayMockAiRun };

// === WC-L3-08: CALL_PROVIDER SUCCESS FOR BOTH PROVIDERS ===
export function checkL3ProviderSuccess(options = {}) {
  const fakeKey = makeFakeKey('08');
  const checks = [];
  for (const prov of ['deepseek', 'groq']) {
    const seen = [];
    const mockFetch = (url, init) => {
      seen.push({ url, init });
      return makeMockResp({ content: '{"goal":"explore","targetId":null}', promptTokens: 55, completionTokens: 14 });
    };
    const model = options.config?.ai?.providers?.[prov]?.defaultModel || (prov === 'deepseek' ? 'deepseek-chat' : 'llama-3.3-70b-versatile');
    let res = null;
    callProvider({ provider: prov, model, apiKey: fakeKey, prompt: 'Pick a goal', config: options.config, fetchImpl: mockFetch }).then((r) => { res = r; });

    const req = seen[0];
    const bodyObj = req?.init?.body ? JSON.parse(req.init.body) : null;
    const ok = seen.length === 1 &&
      req.url === OFFICIAL_ENDPOINTS[prov] &&
      req.init.method === 'POST' &&
      req.init.headers?.Authorization === `Bearer ${fakeKey}` &&
      !req.url.includes(fakeKey) && !String(req.init.body).includes(fakeKey) &&
      bodyObj?.model === model && Array.isArray(bodyObj?.messages) && bodyObj.messages.length === 2 &&
      Boolean(res?.ok) && res.text.includes('explore') &&
      res.usage?.promptTokens === 55 && res.usage?.completionTokens === 14;
    checks.push({ prov, ok });
  }
  const pass = checks.every((c) => c.ok);
  return { pass, details: pass ? 'deepseek+groq POST official endpoints, header-only auth, usage parsed' : JSON.stringify(checks) };
}

// === WC-L3-09: ENDPOINT ALLOWLIST + OFF-BY-DEFAULT / NO-KEY / NO-FETCH (0 CALLS) ===
export function checkL3AllowlistAndOffDefault(options = {}) {
  const sb = makeL3Sandbox(options, 1309);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const fakeKey = makeFakeKey('09');
  let fetchCalls = 0;
  const mockFetch = () => { fetchCalls += 1; return makeMockResp(); };

  let badRes = null;
  callProvider({
    provider: 'groq', model: 'm', apiKey: fakeKey, prompt: 'hi', config,
    endpoint: 'https://evil.example.com/v1/chat/completions', fetchImpl: mockFetch,
  }).then((r) => { badRes = r; });

  const list = bots.spawn();
  const fc = makeFakeClockAndTimers();
  let curSet = { enabled: false, provider: 'groq', model: 'm', apiKey: fakeKey, aiBotId: 'bot1' };
  const ctrl = createAiController({ config, getSettings: () => curSet, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  for (let i = 0; i < 12; i += 1) { fc.advance(30000); ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: i * 100 }); }

  curSet = { enabled: true, provider: 'groq', model: 'm', apiKey: '', aiBotId: 'bot1' };
  for (let i = 0; i < 12; i += 1) { fc.advance(30000); ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 2000 + i * 100 }); }

  const noFetchCtrl = createAiController({ config, getSettings: () => ({ enabled: true, provider: 'groq', model: 'm', apiKey: fakeKey, aiBotId: 'bot1' }), nowMs: fc.nowMs });
  const noFetchOut = noFetchCtrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 5000 });

  const pass = !badRes?.ok && badRes?.reason === 'endpoint_not_allowed' && fetchCalls === 0 && !noFetchOut.asked;
  return { pass, details: pass ? 'non-official URL refused; off/no-key/no-fetch -> 0 calls' : `reason=${badRes?.reason} calls=${fetchCalls}` };
}

// === WC-L3-10: BAD REPLIES FALLBACK CLEANLY WITHOUT THROWING ===
export function checkL3BadRepliesFallback(options = {}) {
  const sb = makeL3Sandbox(options, 1310);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  bot.memory.scan(bot, world, world, 0, config, { force: true });
  bots.update(0.05);
  const beforeGoal = bots.getBotGoal(bot.id)?.name || null;

  const replies = [
    makeMockResp({ content: '{not json' }),
    makeMockResp({ content: '' }),
    makeMockResp({ content: '{"goal":"teleportMoon","targetId":null}' }),
    makeMockResp({ content: '{"goal":"gatherWood","targetId":"tree_nonexistent_999"}' }),
  ];
  let idx = 0;
  const fc = makeFakeClockAndTimers();
  const settings = { enabled: true, provider: 'groq', model: 'm', apiKey: makeFakeKey('10'), aiBotId: 'bot1' };
  const ctrl = createAiController({
    config, getSettings: () => settings, fetchImpl: () => replies[idx++],
    nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer,
  });

  for (let i = 0; i < replies.length; i += 1) {
    fc.advance(30000);
    ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: i * 4000 });
  }
  const st = ctrl.getStats();
  const afterGoal = bots.getBotGoal(bot.id)?.name || null;
  const pass = st.calls === 4 && st.fallbacks === 4 &&
    st.errors.bad_json === 1 && st.errors.empty_reply === 1 && st.errors.not_in_menu === 2 &&
    afterGoal === beforeGoal;
  return { pass, details: pass ? '4 bad replies -> 4 fallbacks (bad_json=1 empty=1 not_in_menu=2), rule goal kept' : JSON.stringify(st) };
}

// === WC-L3-11: 429 BACKOFF, RETRY-AFTER & RECOVERY ===
export function checkL3RateLimitBackoff(options = {}) {
  const sb = makeL3Sandbox(options, 1311);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const fc = makeFakeClockAndTimers();
  const settings = { enabled: true, provider: 'groq', model: 'm', apiKey: makeFakeKey('11'), aiBotId: 'bot1' };
  let calls = 0;
  const mockFetch = () => {
    calls += 1;
    if (calls === 1) return makeMockResp({ ok: false, status: 429, headers: { 'Retry-After': '45' } });
    return makeMockResp({ content: '{"goal":"explore","targetId":null}' });
  };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0 });
  const statusAfter429 = ctrl.getStats().status;
  fc.advance(25000);
  bots.update(0.05);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 4000 });
  const callsDuringBackoff = calls;

  fc.advance(25000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 8000 });
  const st = ctrl.getStats();
  const pass = statusAfter429 === 'backoff' && callsDuringBackoff === 1 && calls === 2 && st.ok === 1 && st.status === 'idle';
  return { pass, details: pass ? '429 Retry-After=45s held backoff (0 calls), recovered & reset on OK' : `st=${statusAfter429} mid=${callsDuringBackoff} tot=${calls} ok=${st.ok}` };
}

// === WC-L3-12: 402 & 401 PAUSE AI UNTIL NEW KEY / TOGGLE / TEST ===
export function checkL3PauseOn402And401(options = {}) {
  const sb = makeL3Sandbox(options, 1312);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const fc = makeFakeClockAndTimers();
  let curSet = { enabled: true, provider: 'groq', model: 'm', apiKey: makeFakeKey('12A'), aiBotId: 'bot1' };
  let mode = 402;
  let calls = 0;
  const mockFetch = () => {
    calls += 1;
    if (mode === 402) return makeMockResp({ ok: false, status: 402 });
    if (mode === 401) return makeMockResp({ ok: false, status: 401 });
    return makeMockResp({ content: '{"goal":"explore","targetId":null}' });
  };
  const ctrl = createAiController({ config, getSettings: () => curSet, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0 });
  for (let i = 1; i <= 5; i += 1) { fc.advance(30000); ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: i * 4000 }); }
  const st402 = ctrl.getStats();
  const pausedLines402 = st402.logs.filter((l) => l.includes(' PAUSED ')).length;
  const callsAfter402 = calls;

  curSet = { ...curSet, apiKey: makeFakeKey('12B') };
  mode = 401;
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 30000 });
  for (let i = 1; i <= 5; i += 1) { fc.advance(30000); ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 30000 + i * 4000 }); }
  const st401 = ctrl.getStats();
  const callsAfter401 = calls;

  mode = 200;
  let testOk = false;
  ctrl.runTestConnection(curSet).then((r) => { testOk = Boolean(r?.ok); });
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 60000 });

  const pass = st402.status === 'paused_credits' && pausedLines402 === 1 && callsAfter402 === 1 &&
    st401.status === 'paused_auth' && callsAfter401 === 2 && testOk && calls === 4;
  return { pass, details: pass ? '402 paused_credits (1 log), 401 paused_auth, unpaused on new key & test OK' : `402=${st402.status}/${callsAfter402} 401=${st401.status}/${callsAfter401} test=${testOk} tot=${calls}` };
}

// === WC-L3-13: TIMEOUT ENDS AS TIMEOUT ONCE WITH FALLBACK ===
export function checkL3TimeoutFallback(options = {}) {
  const sb = makeL3Sandbox(options, 1313);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const fc = makeFakeClockAndTimers();
  const shortCfg = { ...(config || {}), ai: { ...(config?.ai || {}), timeoutMs: 250 } };
  const settings = { enabled: true, provider: 'groq', model: 'm', apiKey: makeFakeKey('13'), aiBotId: 'bot1' };
  const ctrl = createAiController({ config: shortCfg, getSettings: () => settings, fetchImpl: () => createSyncDeferred(), nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0 });
  const waitingBefore = ctrl.isInFlight();
  fc.advance(300);
  const st = ctrl.getStats();
  const pass = waitingBefore && !ctrl.isInFlight() && st.errors.timeout === 1 && st.fallbacks === 1 && st.lastReason === 'timeout';
  return { pass, details: pass ? 'hanging fetch aborted at 250ms -> timeout counted once + fallback' : `wait=${waitingBefore} inFlight=${ctrl.isInFlight()} err=${st.errors.timeout}` };
}

// === WC-L3-14: DECISION POINTS, RATE LIMIT & REFLEX GUARD ===
export function checkL3RateLimitAndReflex(options = {}) {
  const sb = makeL3Sandbox(options, 1314);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const fc = makeFakeClockAndTimers();
  const testCfg = { ...(config || {}), ai: { ...(config?.ai || {}), minGapRealSec: 20, maxCallsPerGameHour: 2 } };
  const settings = { enabled: true, provider: 'groq', model: 'm', apiKey: makeFakeKey('14'), aiBotId: 'bot1' };
  let calls = 0;
  const ctrl = createAiController({ config: testCfg, getSettings: () => settings, fetchImpl: () => { calls += 1; return makeMockResp(); }, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  bot.thirst = 5;
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0 });
  const callsCritical = calls;

  bot.thirst = 90; bot.fear = 80;
  const z = createZombieBody({ id: 'z_ref', x: bot.x + 4, z: bot.z, config: testCfg });
  bot.memory.restore({ lastScanAt: 0, lastOriginX: bot.x, lastOriginZ: bot.z, objects: [{ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 0 }], noises: [] });
  bots.update(0.05, [z]);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 10 });
  const callsThreat = calls;

  bot.fear = 0; bot.memory.clear();
  const br = bots.getBotBrain('bot1');
  br.restore({ ...br.serialize(), goal: null, step: 'idle' });
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 100 });
  fc.advance(5000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 120 });
  const callsInsideMinGap = calls;

  fc.advance(25000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 200 });
  fc.advance(25000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 300 });
  const callsAtCap = calls;

  const pass = callsCritical === 0 && callsThreat === 0 && callsInsideMinGap === 1 && callsAtCap === 2;
  return { pass, details: pass ? 'reflex=0 calls; minGap=1 call; hourlyCap=2 respected' : `crit=${callsCritical} thr=${callsThreat} gap=${callsInsideMinGap} cap=${callsAtCap}` };
}

// === WC-L3-15: SUCCESS PATH, EXPIRY & STALE TARGET REJECTION ===
export function checkL3SuccessApplyAndStale(options = {}) {
  const sb = makeL3Sandbox(options, 1315);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const pick = findTreeWithStandAway(world, TAGS.CHOPPABLE);
  if (!pick) return { pass: false, details: 'no visible choppable tree w/ stand tile' };
  const { tree, standPos } = pick;

  const list = bots.spawn();
  const bot = list[0];
  bot.x = standPos.x; bot.z = standPos.z; bot.clearPath();
  bot.hunger = 90; bot.thirst = 90; bot.energy = 90; bot.fear = 0;
  bot.facePoint(tree.pose.x, tree.pose.z);
  bot.memory.clear();
  bot.memory.scan(bot, world, world, 0, config, { force: true });

  const testCfg = { ...(config || {}), ai: { ...(config?.ai || {}), minGapRealSec: 1, goalTtlGameSec: 120 } };
  const settings = { enabled: true, provider: 'groq', model: 'm', apiKey: makeFakeKey('15'), aiBotId: 'bot1' };
  const fc = makeFakeClockAndTimers();
  let mode = 'valid';
  let deferred = null;
  const mockFetch = () => {
    if (mode === 'valid') return makeMockResp({ content: JSON.stringify({ goal: 'gatherWood', targetId: tree.id }) });
    deferred = createSyncDeferred();
    return deferred;
  };
  const ctrl = createAiController({ config: testCfg, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0 });
  const brain = bots.getBotBrain('bot1');
  brain.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config: testCfg, gameTimeSec: 10, gameSec: 10 });
  const curG = bots.getBotGoal('bot1');
  const appliedGoalOk = curG?.name === 'gatherWood' && curG?.targetId === tree.id;
  const appliedLogOk = ctrl.getDecisionLog().some((d) => d.source === 'ai' && d.goal === 'gatherWood' && d.targetId === tree.id);

  // Advance past goalTtlGameSec -> active AI goal expires cleanly
  brain.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config: testCfg, gameTimeSec: 200, gameSec: 190 });
  const expiredOk = brain.serialize().goal?.source !== 'ai';

  // Stale target forgotten while request is in flight -> rejected at reply time
  bot.x = standPos.x; bot.z = standPos.z; bot.clearPath(); bot.facePoint(tree.pose.x, tree.pose.z);
  bot.memory.clear();
  bot.memory.scan(bot, world, world, 250, config, { force: true });
  brain.restore({ ...brain.serialize(), goal: null, step: 'idle' });
  mode = 'stale';
  fc.advance(5000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 250 });
  bot.memory.update(tree.id, null);
  deferred.resolve(makeMockResp({ content: JSON.stringify({ goal: 'gatherWood', targetId: tree.id }) }));
  const staleRejected = ctrl.getDecisionLog().some((d) => d.source === 'fallback' && String(d.reason).includes('not_in_menu'));

  const pass = appliedGoalOk && appliedLogOk && expiredOk && staleRejected;
  return { pass, details: pass ? `applied ${tree.id} (source=ai), TTL expired, stale target rejected` : `g=${appliedGoalOk} log=${appliedLogOk} exp=${expiredOk} stale=${staleRejected}` };
}

// === WC-L3-16: COUNTERS & == AI DEBUG == SECTION ===
export function checkL3CountersAndDebugText(options = {}) {
  const sb = makeL3Sandbox(options, 1316);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const fc = makeFakeClockAndTimers();
  const settings = { enabled: true, provider: 'groq', model: 'llama-3.3-70b-versatile', apiKey: makeFakeKey('16'), aiBotId: 'bot1' };
  let n = 0;
  const mockFetch = () => (++n === 1 ? makeMockResp({ promptTokens: 100, completionTokens: 20 }) : makeMockResp({ ok: false, status: 500 }));
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0 });
  fc.advance(25000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 4000 });
  const st = ctrl.getStats();
  const dbg = ctrl.formatDebugText();
  const pass = st.calls === 2 && st.ok === 1 && st.fallbacks === 1 && st.errors.http_other === 1 &&
    st.promptTokens === 100 && st.completionTokens === 20 &&
    dbg.includes('== AI DEBUG ==') && dbg.includes('calls: 2') && dbg.includes('SENT') && dbg.includes('REPLY') && dbg.includes('FALLBACK');
  return { pass, details: pass ? 'calls=2 ok=1 fb=1 tok=100+20; AI DEBUG has counters + SENT/REPLY/FALLBACK' : `calls=${st.calls} ok=${st.ok} fb=${st.fallbacks}` };
}

// === WC-L3-17: KEYS NEVER LEAK ===
export function checkL3KeysNeverLeak(options = {}) {
  const sb = makeL3Sandbox(options, 1317);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const fakeKey = makeFakeKey('17');
  const fakeGroq = makeFakeGroqKey();
  const fc = makeFakeClockAndTimers();
  const settings = { enabled: true, provider: 'groq', model: 'llama-3.3-70b-versatile', apiKey: fakeKey, aiBotId: 'bot1' };

  const scenarios = [
    { ok: true, status: 200, content: '{"goal":"explore","targetId":null}' },
    { ok: false, status: 401, content: `Invalid key ${fakeKey}` },
    { ok: false, status: 402, content: `No credits for Bearer ${fakeKey}` },
    { ok: false, status: 429, content: `Rate limit ${fakeKey}`, headers: { 'Retry-After': '10' } },
    { ok: false, status: 500, content: `Echo ${fakeGroq}` },
  ];

  const collected = [];
  for (const sc of scenarios) {
    let tr = null;
    testConnection(settings, config, () => makeMockResp(sc), { nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer }).then((r) => { tr = r; });
    collected.push(JSON.stringify(tr));
  }
  for (const r of ['ok', 'auth_failed', 'out_of_credits', 'rate_limited', 'timeout', 'network_error']) {
    collected.push(formatProviderErrorMessage(r));
  }

  let i = 0;
  const ctrl = createAiController({
    config, getSettings: () => settings, fetchImpl: () => makeMockResp(scenarios[i++ % scenarios.length]),
    nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer,
  });
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0 });
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 4000 });

  const dbgText = ctrl.formatDebugText();
  const dlLog = bots.botLog.formatDownloadLog({ version: 'v2.L3.11', seed: 1317, mapId: world.getMapInfo().id, aiDebugText: dbgText, config });
  collected.push(dbgText, dlLog, JSON.stringify(ctrl.getStats()), JSON.stringify(ctrl.getDecisionLog()));

  const redactedSample = redact(`err ${fakeKey} / ${fakeGroq} / Bearer ${fakeKey}`, fakeKey);
  const allText = collected.join('\n') + '\n' + redactedSample;
  const keyPat = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,})');
  const leaked = allText.includes(fakeKey) || allText.includes(fakeGroq) || allText.includes(fakeKey.slice(-4)) || keyPat.test(allText);
  const pass = !leaked && dbgText.includes('key saved: yes') && redactedSample.includes('[REDACTED]');
  return { pass, details: pass ? '0 key leaks across errors/debug/downloadLog/decisions/testConnection; redact() OK' : `leaked=${leaked}` };
}

export function runL3Step2Checks(results, runCheck, options) {
  results.push(runCheck('WC-L3-08', 'L3: callProvider POSTs official endpoints w/ header-only auth & usage', () => checkL3ProviderSuccess(options)));
  results.push(runCheck('WC-L3-09', 'L3: allowlist rejects non-official URL; off/no-key/no-fetch makes 0 calls', () => checkL3AllowlistAndOffDefault(options)));
  results.push(runCheck('WC-L3-10', 'L3: bad/empty/unknown/off-menu replies fallback cleanly', () => checkL3BadRepliesFallback(options)));
  results.push(runCheck('WC-L3-11', 'L3: 429 backs off (Retry-After) & recovers/resets on success', () => checkL3RateLimitBackoff(options)));
  results.push(runCheck('WC-L3-12', 'L3: 402/401 pause AI (1 log) until new key/toggle/test OK', () => checkL3PauseOn402And401(options)));
  results.push(runCheck('WC-L3-13', 'L3: hanging fetch times out once w/ fallback', () => checkL3TimeoutFallback(options)));
  results.push(runCheck('WC-L3-14', 'L3: decision points respect minGap, hourlyCap & reflex guard', () => checkL3RateLimitAndReflex(options)));
  results.push(runCheck('WC-L3-15', 'L3: valid AI goal applies once, expires at TTL, rejects stale target', () => checkL3SuccessApplyAndStale(options)));
  results.push(runCheck('WC-L3-16', 'L3: counters & tokens sum accurately; == AI DEBUG == formatted', () => checkL3CountersAndDebugText(options)));
  results.push(runCheck('WC-L3-17', 'L3: keys never leak across error echoes, logs, modal or redact()', () => checkL3KeysNeverLeak(options)));
  results.push(runCheck('WC-L3-18', 'L3: 1d headless mock-AI run within caps & <= base+1 anomalies', () => checkL3OneDayMockAiRun(options)));
}
