// === WORLD_CHECK_L3_STEP_A ===
// Pure Layer 3 Step A light startup checks (WC-L3-65..68), seed 1337, mocked fetch only.
// Zero multi-day headless runs, zero real network, zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { equipBest } from '../bots/equip.js';
import { PROJECT_IDS, computeForecast, evaluateProjects } from '../bots/projects.js';
import { buildProjectPlanPrompt } from '../ai/prompt.js';
import { createAiController } from '../ai/aiController.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { makeL3Sandbox, makeFakeKey, makeFakeClockAndTimers, makeMockResp } from './worldCheckL3Step2Heavy.js';

const FORBIDDEN_PROMPT_RE = /\b(?:must|urgent|should|critical|dangerous|important|hurry)\b/i;
const KEY_LEAK_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');

// === WC-L3-65: ORGANIZED PROMPT ORDER, NO FORBIDDEN WORDS, WATER CARRY LIMIT, FILTERED MENU ===
export function checkL3StepAPrompt(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const list = bots.spawn();
  zombies.spawn(list);
  const bot = list[0];
  bot.hp = 83; bot.hunger = 80; bot.thirst = 75; bot.energy = 52;
  while (bot.hasItem('wood', 1)) bot.removeItem('wood', 1);
  bot.addItem('wood', 1);
  bot.addItem('food', 12);
  bot.addItem('water_bottle', 3);

  const well = world.objectsWith(TAGS.WATER_SOURCE)[0];
  if (well) bot.memory.seed({ id: well.id, kind: 'water_source', x: well.pose.x, z: well.pose.z, state: 'intact', seenAt: 0 });
  const zNear = createZombieBody({ id: 'z_p65', x: bot.x + 7.8, z: bot.z, state: 'CHASE', config });
  bot.memory.seed({ id: zNear.id, kind: 'zombie', x: zNear.x, z: zNear.z, state: 'CHASE', seenAt: 100 });

  clock.setTime({ day: 3, hour: 4, minute: 25 });
  const brainState = { gameTimeSec: 120, visited: Array.from({ length: 125 }, (_, i) => `${i},0`), projects: { aiNote: '' } };
  const fc = computeForecast(bot, world, brainState, config);
  const ev = evaluateProjects(bot, world, brainState, config, { forecast: fc, checkFeasibility: true });
  const prompt = buildProjectPlanPrompt({
    body: bot, world, clock, brainState, config, forecast: fc, projectsEval: ev, bots: list,
    bittenYesterday: true, yesterday: 'plan=waterStock>explore>secureHome finished=none kills=0 bitten=yes',
  }, PROJECT_IDS);

  const markers = ['RULES:', 'SITUATION', 'DANGER NOW:', 'BIG PROBLEMS:', 'DAILY NEEDS:', 'WHERE THINGS ARE:', 'DONE:', 'NOT POSSIBLE NOW:', 'YESTERDAY:', 'PICK 1-3 from:'];
  const idxs = markers.map((m) => prompt.indexOf(m));
  const orderOk = idxs.every((v, i) => v >= 0 && (i === 0 || v > idxs[i - 1]));
  const noForbidden = !FORBIDDEN_PROMPT_RE.test(prompt);
  const hasCarryLimit = /DAILY NEEDS:[^\n]*max carry/i.test(prompt);
  const pickLine = prompt.split('\n').find((l) => l.startsWith('PICK 1-3 from:')) || '';
  const menuClean = !pickLine.includes('foodStock') && !pickLine.includes('explore') && !pickLine.includes('secureHome') && pickLine.includes('collectWood');
  const woodHintOk = /NOT POSSIBLE NOW:[^\n]*secureHome[^\n]*needs \d+ wood -> collectWood/.test(prompt);
  const lenOk = prompt.length < 1500;

  // Healthy & calm state omits empty DANGER NOW section and stays compact (<1500 chars)
  const bCalm = list[1];
  bCalm.hp = bCalm.maxHp; bCalm.hunger = 90; bCalm.thirst = 90; bCalm.energy = 90;
  const calmPrompt = buildProjectPlanPrompt({ body: bCalm, world, clock, brainState: { gameTimeSec: 120, visited: [] }, config, bots: list }, PROJECT_IDS);
  const omitsEmptyDanger = !calmPrompt.includes('DANGER NOW:') && calmPrompt.length < 1500;

  const pass = orderOk && noForbidden && hasCarryLimit && menuClean && woodHintOk && lenOk && omitsEmptyDanger;
  return {
    pass,
    details: pass
      ? `order OK, 0 forbidden words, carry limit shown, menu filtered, needs N wood -> collectWood, len=${prompt.length}/${calmPrompt.length}c`
      : `ord=${orderOk} forb=${noForbidden} carry=${hasCarryLimit} menu=${menuClean} wood=${woodHintOk} len=${prompt.length} calm=${omitsEmptyDanger}`,
  };
}

// === WC-L3-66: BARRICADE_BROKEN THROTTLE (5x -> <=1 CALL) + DAWN RESERVE + CAP = DAWN + 2 EVENTS ===
export function checkL3StepATriggers(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  const bot = list[0];
  bot.hunger = 90; bot.thirst = 90; bot.energy = 90; bot.fear = 0;
  bot.addItem('food', 12); bot.addItem('water_bottle', 6);
  const fc = makeFakeClockAndTimers();
  const settings = { bots: { bot1: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeKey('66') } } };

  let calls = 0;
  const mockFetch = () => {
    calls += 1;
    return makeMockResp({ content: '{"plan":["localWeapon","collectWood"],"note":"arm and gather"}', promptTokens: 80, completionTokens: 16 });
  };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  // 1. Night (Day 2 01:00): fire barricade_broken 5 times in a row -> at most 1 call goes out & <=1 throttled line
  clock.setTime({ day: 2, hour: 1, minute: 0 });
  for (let i = 0; i < 5; i += 1) {
    ctrl.notifyBigEvent('barricade_broken', 'bot1');
    fc.advance(30000);
    ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 90000 + i * 300 });
  }
  const callsAfter5Bar = calls;
  const throttledLines = ctrl.getStats().logs.filter((l) => l.includes('barricade_broken throttled')).length;

  // 2. Use 2nd event call (hits aiEventCallsPerDay = 2), then verify 3rd event is blocked by daily_cap
  clock.setTime({ day: 2, hour: 3, minute: 0 });
  ctrl.notifyBigEvent('wave_arrived', 'bot1');
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 97200 });
  const callsAtEventCap = calls;

  clock.setTime({ day: 2, hour: 4, minute: 0 });
  ctrl.notifyBigEvent('wave_arrived', 'bot1');
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 100800 });
  const callsAfter3rdEvent = calls;

  // 3. Dawn (Day 2 06:15): daily event cap is ALREADY full (2/2), yet dawn_plan STILL goes out!
  clock.setTime({ day: 2, hour: 6, minute: 15 });
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 108900 });
  const callsAfterDawn = calls;

  // 4. Day 3: 1 dawn + 2 event calls = 3; 3rd event blocked
  const beforeD3 = calls;
  clock.setTime({ day: 3, hour: 6, minute: 15 });
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 195300 });
  for (let e = 0; e < 3; e += 1) {
    ctrl.notifyBigEvent('wave_arrived', 'bot1');
    fc.advance(30000);
    ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 196000 + e * 600 });
  }
  const d3Calls = calls - beforeD3;

  const pass = callsAfter5Bar === 1 && throttledLines === 1 && callsAtEventCap === 2 &&
    callsAfter3rdEvent === 2 && callsAfterDawn === 3 && d3Calls === 3;
  return {
    pass,
    details: pass
      ? `5x barricade_broken->1 call (1 throttled log); dawn ran past 2/2 event cap; D3 cap=dawn+2 events (${d3Calls})`
      : `bar5=${callsAfter5Bar} thr=${throttledLines} evCap=${callsAtEventCap}/${callsAfter3rdEvent} dawn=${callsAfterDawn} d3=${d3Calls}`,
  };
}

// === WC-L3-67: COLLECT_WOOD RISES WOOD COUNT, MATCHES PROGRESS/DONE & UNBLOCKS SECURE_HOME ===
export function checkL3StepACollectWood(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  const bot = list[0];
  for (let i = 1; i < list.length; i += 1) { list[i].dead = true; list[i].hp = 0; list[i].clearPath(); }
  clock.setTime({ day: 1, hour: 10, minute: 0 });

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const woodCont = world.objectsWith(TAGS.LOOTABLE).find(
    (o) => o.kind === 'furniture' && o.props?.buildingId && /(?:house|maple_house)/i.test(o.props.buildingId) && o.props?.locked !== true && o.interactionPoints?.search
  );
  if (!home || !woodCont) return { pass: false, details: 'missing home or house container' };

  world.putInContainer(woodCont.id, 'wood', 4, { silent: true });
  while (bot.hasItem('wood', 1)) bot.removeItem('wood', 1);
  bot.addItem('fire_axe', 1); equipBest(bot, config);
  bot.hunger = 95; bot.thirst = 95; bot.energy = 95; bot.fear = 0;

  const ip = woodCont.interactionPoints.search;
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);
  bot.x = pos.x; bot.z = pos.z; bot.clearPath();
  bot.memory.seed({ id: woodCont.id, kind: 'cupboard', x: woodCont.pose.x, z: woodCont.pose.z, state: 'has_loot', buildingId: woodCont.props.buildingId, lootable: true, seenAt: 0 });

  const brain = bots.getBotBrain(bot.id);
  const ev0 = evaluateProjects(bot, world, brain.serialize(), config, { checkFeasibility: true });
  const needTotal = ev0.forecast.homeSec.woodNeeded;
  const secImpBefore = Boolean(ev0.byId.get('secureHome')?.impossible && /needs \d+ wood -> collectWood/.test(ev0.byId.get('secureHome')?.impossibleReason || ''));
  const cwBeforeOk = ev0.byId.get('collectWood')?.done === false && ev0.byId.get('collectWood')?.progress() === 0 && !ev0.byId.get('collectWood')?.impossible;

  // Run collectWood steps for a short time -> wood count rises
  brain.setAiProjectPlan(['collectWood'], 1, 'gather wood');
  clock.setSpeed(1);
  for (let i = 0; i < 150; i += 1) {
    clock.advance(0.05);
    bots.update(0.05);
    if (bot.countItem('wood') > 0) break;
  }
  const woodMid = bot.countItem('wood');
  const evMid = evaluateProjects(bot, world, brain.serialize(), config, { checkFeasibility: true });
  const expectedProg = needTotal > 0 ? Math.min(1, woodMid / needTotal) : 1;
  const midProgOk = woodMid > 0 && Math.abs(evMid.byId.get('collectWood').progress() - expectedProg) < 0.001 &&
    evMid.byId.get('collectWood').done === (woodMid >= needTotal);

  // Give wood >= need -> collectWood done=true & secureHome becomes possible
  const addQty = Math.max(0, needTotal - woodMid);
  for (let k = 0; k < addQty; k += 1) bot.addItem('wood', 1);
  // If 8-slot pack capped wood below needTotal, drop non-wood items to fit full needTotal
  while (bot.countItem('wood') < needTotal) {
    const spare = bot.getInventory().find((s) => s.item !== 'wood');
    if (!spare) break;
    bot.removeItem(spare.item, spare.qty);
    bot.addItem('wood', Math.min(10, needTotal - bot.countItem('wood')));
  }
  const evAfter = evaluateProjects(bot, world, brain.serialize(), config, { checkFeasibility: true });
  const cwDoneAfter = evAfter.byId.get('collectWood').done === true && evAfter.byId.get('collectWood').progress() === 1;
  const secPossibleAfter = !evAfter.byId.get('secureHome').impossible;

  const pass = needTotal > 0 && secImpBefore && cwBeforeOk && midProgOk && cwDoneAfter && secPossibleAfter;
  return {
    pass,
    details: pass
      ? `wood 0->${woodMid}/${needTotal} (prog=${expectedProg.toFixed(2)}), wood>=${needTotal}->collectWood done & secureHome possible`
      : `need=${needTotal} imp0=${secImpBefore} cw0=${cwBeforeOk} mid=${woodMid}/${midProgOk} done=${cwDoneAfter} secOk=${secPossibleAfter}`,
  };
}

// === WC-L3-68: DOWNLOAD LOG LISTS >13 PER-BOT AI CALLS (1 LINE EACH) WITH ZERO KEYS ===
export function checkL3StepADownloadLog(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  for (const b of list) { b.hunger = 90; b.thirst = 90; b.energy = 90; b.fear = 0; b.addItem('food', 12); b.addItem('water_bottle', 6); }
  const fc = makeFakeClockAndTimers();
  const key1 = makeFakeKey('68A');
  const key2 = makeFakeKey('68B');
  const settings = {
    bots: {
      bot1: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: key1 },
      bot2: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: key2 },
    },
  };
  const testCfg = { ...(config || {}), ai: { ...(config?.ai || {}), minGapRealSec: 1 }, projects: { ...(config?.projects || {}), aiEventCallsPerDay: 30 } };
  const ctrl = createAiController({
    config: testCfg, getSettings: () => settings,
    fetchImpl: () => makeMockResp({ content: '{"plan":["localWeapon","collectWood"],"note":"ok"}', promptTokens: 120, completionTokens: 20 }),
    nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer,
  });

  // Fire 9 rounds x 2 bots = 18 per-bot calls (> 13!)
  for (let i = 0; i < 9; i += 1) {
    clock.setTime({ day: 1 + Math.floor(i / 3), hour: 8 + (i % 3) * 3, minute: 0 });
    fc.advance(5000);
    ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: i * 10000, forceProjectPlan: true });
  }

  const dl = bots.botLog.formatDownloadLog({
    version: 'v2.L3.17.0', seed: 1337, mapId: world.getMapInfo().id,
    aiDebugText: ctrl.formatDebugText(), config: testCfg,
  });
  const callLines = dl.split('\n').filter((ln) => /^\s+\[D\d+\s+\d{2}:\d{2}\]\s+bot[12]\s+\S+\s+plan=\S+\s+tok=\d+\/\d+\s+\d+ms\s+(?:ok|error:)/.test(ln));
  const hasAll18 = dl.includes('== AI CALLS (18) ==') && callLines.length === 18;
  const hasPrompts = dl.includes('== LAST 3 FULL SENT PROMPTS (3) ==');
  const noKeys = !dl.includes(key1) && !dl.includes(key2) && !dl.includes(key1.slice(-4)) && !KEY_LEAK_RE.test(dl);

  const pass = hasAll18 && hasPrompts && noKeys;
  return {
    pass,
    details: pass
      ? `18/18 AI calls listed 1-line each in Download Log, LAST 3 FULL SENT PROMPTS kept, 0 keys`
      : `calls=${callLines.length}/18 prompts=${hasPrompts} noKeys=${noKeys}`,
  };
}

export function runL3StepAChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-65', 'L3: Step A organized prompt order, neutral facts, carry limit, filtered menu & length', () => checkL3StepAPrompt(options)));
  results.push(runCheck('WC-L3-66', 'L3: Step A barricade_broken throttle (<=1/night/6h) & dawn reserved past 2-event cap', () => checkL3StepATriggers(options)));
  results.push(runCheck('WC-L3-67', 'L3: Step A collectWood raises wood, matches progress/done & unblocks secureHome', () => checkL3StepACollectWood(options)));
  results.push(runCheck('WC-L3-68', 'L3: Step A Download Log lists >13 per-bot AI calls 1-line each with 0 keys', () => checkL3StepADownloadLog(options)));
}

