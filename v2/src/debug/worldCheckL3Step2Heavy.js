// === WORLD_CHECK_L3_STEP2_HEAVY ===
// Shared pure mock-fetch helpers for Layer 3 Step 2 checks + HEAVY WC-L3-18 (1-day mock-AI run).
// ZERO real network calls ever. Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import { createZombieManager } from '../zombies/zombieManager.js';
import { createSyncDeferred } from '../ai/providers.js';
import { createAiController } from '../ai/aiController.js';
import { createFailTraceCollector } from './failTrace.js';

export function makeFakeKey(tag = 'A') {
  return ['s' + 'k', 'TESTKEY' + tag, '0123456789abcdeZ9X8'].join('-');
}

export function makeFakeGroqKey() {
  return ['gs' + 'k', 'TESTGROQ0123456789Q7W6'].join('_');
}

export function makeFakeClockAndTimers(startMs = 100000) {
  let now = startMs;
  let nextId = 1;
  const timers = new Map();
  return {
    nowMs: () => now,
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers.entries()]) {
        if (t.at <= now) { timers.delete(id); t.fn(); }
      }
    },
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, ms), fn });
      return id;
    },
    clearTimer(id) { timers.delete(id); },
  };
}

export function makeMockResp({
  ok = true, status = 200, content = '{"goal":"explore","targetId":null}',
  promptTokens = 40, completionTokens = 12, headers = {}, badJson = false,
} = {}) {
  return {
    ok,
    status,
    headers,
    json() {
      if (badJson) throw new SyntaxError('bad json');
      return {
        choices: content === null ? [] : [{ message: { content } }],
        usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
      };
    },
  };
}

export function makeL3Sandbox(options, seedOffset = 0, withZombies = false) {
  const { rawMap, config: rawConfig, lootTables } = options;
  if (!rawMap) return null;
  const wavesOn = options.wavesEnabled === true;
  const config = rawConfig ? { ...rawConfig, waves: { ...(rawConfig.waves || {}), enabled: wavesOn } } : { waves: { enabled: wavesOn } };
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  const zombies = withZombies ? createZombieManager(world, { config, clock, rng, events, botLog: bots.botLog, enabled: true }) : null;
  if (zombies) bots.setFirstThreatHandler((bId, zId, st, d) => zombies.recordFirstThreat(bId, zId, st, d));
  return { world, bots, zombies, rng, clock, events, config };
}

export function findTreeWithStandAway(world, treeTag) {
  // Stand 1 tile NEXT TO the chop tile: the bot still sees the tree, but does not chop it instantly.
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const t of world.objectsWith(treeTag)) {
    if (t.props?.alive === false || !t.interactionPoints?.chop) continue;
    const ip = t.interactionPoints.chop;
    for (const [dx, dz] of dirs) {
      const tx = ip.tx + dx; const tz = ip.tz + dz;
      if (!world.isWalkable(tx, tz) || !world.findPath({ tx, tz }, ip)) continue;
      return { tree: t, standPos: world.tileToWorldCenter(tx, tz) };
    }
  }
  return null;
}

// === WC-L3-18 (HEAVY): 1-DAY HEADLESS MOCK-AI RUN VS AI-OFF BASELINE ===
export function checkL3OneDayMockAiRun(options = {}) {
  const runDay = (withAi) => {
    const sb = makeL3Sandbox(options, 1318, true);
    if (!sb) return null;
    const { world, bots, zombies, clock, config, rng } = sb;
    const sList = bots.spawn();
    zombies.spawn(sList);
    const dayReal = Number(config?.time?.dayRealSeconds) || 240;
    const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
    const totalCalls = Math.ceil(86400 / gameSecPerCall);
    const fc = makeFakeClockAndTimers();
    const trace = createFailTraceCollector(config);
    let ctrl = null;
    if (withAi) {
      const settings = { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeKey('18'), aiBotId: 'bot1' };
      const mockFetch = () => {
        const roll = rng.next();
        if (roll < 0.12) return makeMockResp({ ok: false, status: 429, headers: { 'Retry-After': '30' } });
        if (roll < 0.22) return makeMockResp({ content: '{broken json' });
        if (roll < 0.30) return createSyncDeferred();
        return makeMockResp({ content: '{"plan":["localWeapon","secureHome","foodStock"],"note":"arm and fortify"}', promptTokens: 90, completionTokens: 16 });
      };
      ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
    }
    clock.setSpeed(4);
    for (let i = 0; i < totalCalls; i += 1) {
      clock.advance(0.05);
      bots.update(0.05, zombies.getZombies());
      zombies.update(0.05, bots.getBots());
      if (ctrl) {
        fc.advance(500);
        ctrl.update({ bots: bots.getBots(), botManager: bots, world, clock, gameTimeSec: (i + 1) * gameSecPerCall, forceProjectPlan: i === 0 });
      }
      trace.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id) });
    }
    return { analysis: bots.botLog.getAnalysis(), stats: ctrl ? ctrl.getStats() : null, decisions: ctrl ? ctrl.getDecisionLog() : [], trace, world, bots, zombies };
  };

  const baseRun = runDay(false);
  const aiRun = runDay(true);
  if (!baseRun || !aiRun) return { pass: false, details: 'rawMap missing' };

  const maxPerDay = 1 + Math.max(0, Math.floor(Number(options.config?.projects?.aiEventCallsPerDay ?? options.config?.projects?.aiPlanCallsPerDay ?? 2)));
  const st = aiRun.stats;
  const aBase = baseRun.analysis.anomalies;
  const aAi = aiRun.analysis.anomalies;
  const callsByDay = {}; for (const d of aiRun.decisions) { const dk = String(d.gameTime || '').split(' ')[0]; callsByDay[dk] = (callsByDay[dk] || 0) + 1; }
  const maxDayCalls = Math.max(0, ...Object.values(callsByDay));
  const capsOk = st.calls > 0 && maxDayCalls <= maxPerDay;
  const survOk = aAi.STUCK <= aBase.STUCK + 1 && aAi.PATH_FAIL <= aBase.PATH_FAIL + 1;
  const pass = capsOk && survOk;
  const details = `1d mock-AI: calls=${st.calls} total, max ${maxDayCalls}/day of ${maxPerDay} ok=${st.ok} fb=${st.fallbacks} STUCK=${aAi.STUCK}(base ${aBase.STUCK}) PATH_FAIL=${aAi.PATH_FAIL}(base ${aBase.PATH_FAIL})`;
  if (pass) return { pass, details };
  return {
    pass,
    details,
    failTrace: aiRun.trace.buildTrace({
      wcId: 'WC-L3-18', details, world: aiRun.world, bots: aiRun.bots.getBots(),
      zombies: aiRun.zombies.getZombies(), getBotGoal: (id) => aiRun.bots.getBotGoal(id),
      botLog: aiRun.bots.botLog, focusBotIds: ['bot1'],
    }),
  };
}

