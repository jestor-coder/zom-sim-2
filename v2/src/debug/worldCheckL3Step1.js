// === WORLD_CHECK_L3_STEP1 ===
// Pure Layer 3 Step 1 verification checks (all light on startup, NO network calls):
// WC-L3-01: buildObservation uses only needs, inventory & perceived/remembered objects.
// WC-L3-02: buildGoalMenu lists only observed targetIds; tree -> gatherWood; chopped/forgotten absent.
// WC-L3-03: validateGoalReply accepts valid menu JSON & rejects invalid JSON/goal/target without throwing.
// WC-L3-04: buildPrompt contains menu + observation, no key-like text; getAiSettings defaults enabled:false.
// WC-L3-05: enabled:true vs enabled:false produces identical 1h headless bot goals & positions.
// WC-L3-06: flee/hide hysteresis keeps flee or hide >= 20 game-seconds while threat stays.
// WC-L3-07: forced-fail sample produces FAIL TRACE with hourly samples & last logs under cap, no keys.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createBotManager } from '../bots/botManager.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { buildObservation } from '../ai/observe.js';
import { buildGoalMenu, validateGoalReply } from '../ai/goals.js';
import { buildPrompt } from '../ai/prompt.js';
import { getAiSettings, saveAiSettings, clearAiSettings, hasAiStorage, hasSavedAiSettings } from '../ui/aiModal.js';
import { createFailTraceCollector, formatFailTracesFromReport } from './failTrace.js';

const KEY_LIKE_RE = /(?:sk-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}|zombieSim_aiSettings_v1|apiKey)/i;

function makeSandbox(options, seedOffset = 0) {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return null;
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  return { world, bots, rng, clock, events, config };
}

function withPreservedAiStorage(config, fn) {
  if (!hasAiStorage()) return fn(false);
  const hadSaved = hasSavedAiSettings(config);
  const prev = hadSaved ? getAiSettings(config) : null;
  try {
    return fn(true);
  } finally {
    if (hadSaved && prev) saveAiSettings(prev, config);
    else clearAiSettings(config);
  }
}

// === WC-L3-01: OBSERVE CONTAINS NEEDS/INV/REMEMBERED & EXCLUDES UNSEEN OBJECTS ===
export function checkL3ObservationMemoryOnly(options = {}) {
  const sb = makeSandbox(options, 1301);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const bot = bots.spawn()[0];
  bot.memory.clear();
  bot.memory.scan(bot, world, world, 0, config, { force: true });

  const unseen = world.getObjects().find((o) =>
    o && o.id && (o.kind === 'tree' || o.kind === 'building' || o.kind === 'furniture') &&
    Math.hypot((o.pose?.x ?? 0) - bot.x, (o.pose?.z ?? 0) - bot.z) > 80 &&
    !bot.memory.knows(o.id)
  );
  if (!unseen) return { pass: false, details: 'no unseen far object found' };

  const obs = buildObservation(bot, world, clock, config, { currentGoal: bots.getBotGoal(bot.id) });
  const hasNeeds = Boolean(obs?.needs && Number.isFinite(obs.needs.hunger) && Number.isFinite(obs.needs.thirst));
  const hasInv = Array.isArray(obs?.inventory) && obs.inventory.length > 0;
  const hasRem = Array.isArray(obs?.remembered) && obs.remembered.length > 0;
  const capOk = obs.remembered.length <= Number(config?.ai?.maxRemembered ?? 20) &&
    obs.noises.length <= Number(config?.ai?.maxNoises ?? 5);
  const allKnown = obs.remembered.every((r) => bot.memory.knows(r.id));
  const unseenExcluded = !obs.remembered.some((r) => r.id === unseen.id) && !JSON.stringify(obs).includes(unseen.id);

  const pass = hasNeeds && hasInv && hasRem && capOk && allKnown && unseenExcluded;
  return {
    pass,
    details: pass
      ? `needs+inv+${obs.remembered.length} remembered; unseen ${unseen.id} excluded`
      : `needs=${hasNeeds} inv=${hasInv} rem=${hasRem} cap=${capOk} known=${allKnown} excl=${unseenExcluded}`,
  };
}

// === WC-L3-02: GOAL MENU LISTS ONLY OBSERVED TARGETS; CHOPPED/FORGOTTEN TREE DROPPED ===
export function checkL3GoalMenuValidity(options = {}) {
  const sb = makeSandbox(options, 1302);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const tree = world.objectsWith(TAGS.CHOPPABLE).find((t) => t.props?.alive !== false && t.interactionPoints?.chop);
  if (!tree) return { pass: false, details: 'no choppable tree found' };

  const bot = bots.spawn()[0];
  const ip = tree.interactionPoints.chop;
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);
  bot.x = pos.x; bot.z = pos.z; bot.clearPath();
  bot.facePoint(tree.pose.x, tree.pose.z);
  bot.memory.clear();
  bot.memory.scan(bot, world, world, 0, config, { force: true });

  const obs1 = buildObservation(bot, world, clock, config);
  const menu1 = buildGoalMenu(obs1, config);
  const remIds1 = new Set(obs1.remembered.map((r) => r.id));
  const onlyObsTargets = menu1.every((m) => m.targetId === null || remIds1.has(m.targetId));
  const hasTreeGoal = menu1.some((m) => m.goal === 'gatherWood' && m.targetId === tree.id);

  world.setTreeAlive(tree.id, false, { silent: true });
  bot.memory.scan(bot, world, world, 60, config, { force: true });
  const menuChopped = buildGoalMenu(buildObservation(bot, world, clock, config), config);
  const choppedGone = !menuChopped.some((m) => m.goal === 'gatherWood' && m.targetId === tree.id);

  bot.memory.update(tree.id, null);
  const menuForgotten = buildGoalMenu(buildObservation(bot, world, clock, config), config);
  const forgottenGone = !menuForgotten.some((m) => m.targetId === tree.id);

  const pass = onlyObsTargets && hasTreeGoal && choppedGone && forgottenGone;
  return {
    pass,
    details: pass
      ? `menu(${menu1.length}) targets subset of obs; ${tree.id} listed->chopped/forgotten removed`
      : `subset=${onlyObsTargets} tree=${hasTreeGoal} chop=${choppedGone} forget=${forgottenGone}`,
  };
}

// === WC-L3-03: VALIDATE_GOAL_REPLY ACCEPTS VALID & REJECTS INVALID WITHOUT THROWING ===
export function checkL3ValidateGoalReply() {
  const menu = [
    { goal: 'gatherWood', targetId: 'tree_01' },
    { goal: 'explore', targetId: null },
  ];
  const rOk = validateGoalReply(JSON.stringify({ goal: 'gatherWood', targetId: 'tree_01' }), menu);
  const rOkNull = validateGoalReply(JSON.stringify({ goal: 'explore', targetId: null }), menu);
  const rBadJson = validateGoalReply('{not valid json', menu);
  const rBadGoal = validateGoalReply(JSON.stringify({ goal: 'flyToMars', targetId: null }), menu);
  const rBadTarget = validateGoalReply(JSON.stringify({ goal: 'gatherWood', targetId: 'tree_999' }), menu);
  const rMissTarget = validateGoalReply(JSON.stringify({ goal: 'gatherWood', targetId: null }), menu);

  const pass =
    rOk.ok && rOk.goal === 'gatherWood' && rOk.targetId === 'tree_01' &&
    rOkNull.ok && rOkNull.goal === 'explore' && rOkNull.targetId === null &&
    !rBadJson.ok && Boolean(rBadJson.reason) &&
    !rBadGoal.ok && Boolean(rBadGoal.reason) &&
    !rBadTarget.ok && Boolean(rBadTarget.reason) &&
    !rMissTarget.ok && Boolean(rMissTarget.reason);
  return {
    pass,
    details: pass
      ? 'valid accepted; invalid JSON, unknown goal, bad/missing target rejected with reasons'
      : `ok=${rOk.ok}/${rOkNull.ok} bad=${rBadJson.reason}|${rBadGoal.reason}|${rBadTarget.reason}|${rMissTarget.reason}`,
  };
}

// === WC-L3-04: PROMPT CONTAINS MENU + OBSERVATION, NO KEY-LIKE TEXT; SETTINGS DEFAULT DISABLED ===
export function checkL3PromptAndDefaults(options = {}) {
  const sb = makeSandbox(options, 1304);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const bot = bots.spawn()[0];
  bot.memory.scan(bot, world, world, 0, config, { force: true });
  const obs = buildObservation(bot, world, clock, config, { currentGoal: bots.getBotGoal(bot.id) });
  const menu = buildGoalMenu(obs, config);
  const prompt = buildPrompt(obs, menu);

  const hasObs = prompt.includes('OBSERVATION:') && prompt.includes(obs.botId) && prompt.includes('hunger:');
  const hasMenu = prompt.includes('MENU') && prompt.includes('"explore"');
  const noKeys = !KEY_LIKE_RE.test(prompt);

  const defCheck = withPreservedAiStorage(config, (hasStore) => {
    if (hasStore) clearAiSettings(config);
    const s = getAiSettings(config);
    return { ok: s.enabled === false, hasStore };
  });

  const pass = hasObs && hasMenu && noKeys && defCheck.ok;
  return {
    pass,
    details: pass
      ? `prompt(${prompt.length}c) has obs+menu, no keys; default enabled=false (${defCheck.hasStore ? 'storage' : 'headless'})`
      : `obs=${hasObs} menu=${hasMenu} noKeys=${noKeys} def=${defCheck.ok}`,
  };
}

// === WC-L3-05: SAVED AI ENABLED=TRUE CHANGES ZERO BEHAVIOUR IN STEP 1 (1 GAME HOUR) ===
export function checkL3NoBehaviourChange(options = {}) {
  const runOneHour = () => {
    const sb = makeSandbox(options, 1305);
    if (!sb) return null;
    const { bots, clock, config } = sb;
    const list = bots.spawn();
    const gameSecPerCall = 0.05 * 4 * (86400 / (Number(config?.time?.dayRealSeconds) || 240));
    const calls = Math.ceil(3600 / gameSecPerCall);
    clock.setSpeed(4);
    for (let i = 0; i < calls; i += 1) {
      clock.advance(0.05);
      bots.update(0.05);
    }
    return JSON.stringify(list.map((b) => ({
      id: b.id,
      x: Math.round(b.x * 1000) / 1000,
      z: Math.round(b.z * 1000) / 1000,
      goal: bots.getBotGoal(b.id)?.name || null,
      targetId: bots.getBotGoal(b.id)?.targetId || null,
    })));
  };

  const { config } = options;
  const res = withPreservedAiStorage(config, (hasStore) => {
    if (hasStore) saveAiSettings({ enabled: false, provider: 'deepseek', model: 'deepseek-chat', apiKey: '', aiBotId: 'bot1' }, config);
    const offState = runOneHour();
    if (hasStore) saveAiSettings({ enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: '', aiBotId: 'bot1' }, config);
    const onState = runOneHour();
    return { offState, onState, hasStore };
  });

  const pass = Boolean(res.offState) && res.offState === res.onState;
  return {
    pass,
    details: pass
      ? `1h run identical with AI enabled vs disabled (${res.hasStore ? 'storage' : 'headless'})`
      : '1h bot goals/positions differed when AI enabled',
  };
}

// === WC-L3-06: FLEE/HIDE HYSTERESIS HOLDS >= 20 GAME-SECONDS WHILE THREAT STAYS ===
export function checkL3FleeHideHysteresis(options = {}) {
  const sb = makeSandbox(options, 1306);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile) return { pass: false, details: 'missing home_base/door' };

  const inTile = door.props.insideTile;
  const fp = home.footprint;
  let startTile = inTile;
  let bestDist = -1;
  for (let z = fp.tz + 1; z < fp.tz + fp.d - 1; z += 1) {
    for (let x = fp.tx + 1; x < fp.tx + fp.w - 1; x += 1) {
      if (!world.isWalkable(x, z)) continue;
      const d = Math.abs(x - inTile.tx) + Math.abs(z - inTile.tz);
      if (d > bestDist && world.findPath({ tx: x, tz: z }, inTile)) {
        bestDist = d;
        startTile = { tx: x, tz: z };
      }
    }
  }

  const startW = world.tileToWorldCenter(startTile.tx, startTile.tz);
  const bot = createBotBody({ id: 'bot3', x: startW.x, z: startW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 100, config });
  while (bot.hasItem('wood', 1)) bot.removeItem('wood', 1);
  world.setTag(door.id, 'door_open', false, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, true, { silent: true });

  const dirX = home.pose.x >= startW.x ? 1 : -1;
  const zThreat = createZombieBody({ id: 'z_hyst', x: startW.x + dirX * 5.0, z: startW.z, config });
  bot.memory.restore({
    lastScanAt: 0,
    lastOriginX: startW.x,
    lastOriginZ: startW.z,
    objects: [
      { id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'intact', seenAt: 0 },
      { id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'closed', seenAt: 0 },
      { id: zThreat.id, kind: 'zombie', x: startW.x + dirX * 5.0, z: startW.z, state: 'CHASE', seenAt: 0 },
    ],
    noises: [],
  });

  const holdSec = Number(config?.brain?.fleeHideHoldSec ?? 20);
  const fastCfg = { ...(config || {}), brain: { ...(config?.brain || {}), rethinkEveryGameSec: 4, fleeHideHoldSec: holdSec } };
  const brain = createNeedsBrain(2);

  let prevGoal = null;
  const switchTimes = [];
  let tSec = 0;
  // Step 4 game-sec over 60 game-sec: start at 5m (hide), hold 2.5m until switch to flee, then 5m to test flee->hide hold
  for (let step = 0; step < 15; step += 1) {
    tSec += 4;
    bot.fear = 100;
    const wantFlee = prevGoal === 'hide';
    const zDist = step === 0 ? 5.0 : (wantFlee ? 2.5 : 5.0);
    bot.memory.update(zThreat.id, { x: bot.x + dirX * zDist, z: bot.z }, tSec);
    brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config: fastCfg, gameTimeSec: tSec, gameSec: 4, zombies: [zThreat] });
    const g = brain.getGoal()?.name || null;
    if ((prevGoal === 'flee' && g === 'hide') || (prevGoal === 'hide' && g === 'flee')) {
      switchTimes.push(tSec);
    }
    if (g === 'flee' || g === 'hide') prevGoal = g;
  }

  let minGap = Infinity;
  for (let i = 1; i < switchTimes.length; i += 1) {
    minGap = Math.min(minGap, switchTimes[i] - switchTimes[i - 1]);
  }
  const firstSwitchOk = switchTimes.length >= 1 && switchTimes[0] >= 4 + holdSec;
  const gapsOk = minGap >= holdSec;
  const pass = Boolean(prevGoal) && firstSwitchOk && gapsOk;
  return {
    pass,
    details: pass
      ? `fear=100 hold>=${holdSec}s: switches=${switchTimes.length} at [${switchTimes.join(',')}]`
      : `prev=${prevGoal} switches=[${switchTimes.join(',')}] minGap=${minGap}`,
  };
}

// === WC-L3-07: FORCED-FAIL SAMPLE PRODUCES CAPPED FAIL TRACE WITH HOURLY SAMPLES & LOGS ===
export function checkL3FailTraceSample(options = {}) {
  const sb = makeSandbox(options, 1307);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  const collector = createFailTraceCollector(config);
  const gameSecPerCall = 0.05 * 4 * (86400 / (Number(config?.time?.dayRealSeconds) || 240));
  const calls = Math.ceil((3 * 3600) / gameSecPerCall);
  clock.setSpeed(4);
  for (let i = 0; i < calls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05);
    collector.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: list, getBotGoal: (id) => bots.getBotGoal(id) });
  }

  const fakeFail = {
    id: 'WC-SAMPLE-FAIL',
    title: 'synthetic sample failure',
    pass: false,
    details: 'forced-fail trace check',
    failTrace: collector.buildTrace({
      wcId: 'WC-SAMPLE-FAIL',
      details: 'forced-fail trace check',
      world,
      bots: list,
      getBotGoal: (id) => bots.getBotGoal(id),
      botLog: bots.botLog,
      focusBotIds: [list[0].id],
    }),
  };

  const cap = Number(config?.debug?.failTraceMaxLines ?? 400);
  const traceLines = formatFailTracesFromReport({ results: [fakeFail] }, config);
  const text = traceLines.join('\n');
  const passOnly = formatFailTracesFromReport({ results: [{ id: 'WC-OK', pass: true, details: 'ok' }] }, config);

  const hasHeader = text.includes('== FAIL TRACE WC-SAMPLE-FAIL ==');
  const hasHourly = text.includes('hourly (') && /H=\d+ T=\d+ E=\d+ F=\d+/.test(text);
  const hasLogs = text.includes('lastLogs (');
  const underCap = traceLines.length > 0 && traceLines.length <= cap;
  const noKeys = !KEY_LIKE_RE.test(text);
  const passEmpty = passOnly.length === 0;

  const pass = hasHeader && hasHourly && hasLogs && underCap && noKeys && passEmpty;
  return {
    pass,
    details: pass
      ? `trace=${traceLines.length}/${cap} lines, hourly+logs OK, 0 keys, PASS adds 0 lines`
      : `hdr=${hasHeader} hr=${hasHourly} logs=${hasLogs} cap=${traceLines.length}/${cap} noKeys=${noKeys} pass0=${passEmpty}`,
  };
}

export function runL3Step1Checks(results, runCheck, options) {
  results.push(runCheck('WC-L3-01', 'L3: observe has needs/inv/remembered & excludes unseen objects', () => checkL3ObservationMemoryOnly(options)));
  results.push(runCheck('WC-L3-02', 'L3: goal menu targets subset of obs; tree listed, chopped/forgotten absent', () => checkL3GoalMenuValidity(options)));
  results.push(runCheck('WC-L3-03', 'L3: validateGoalReply accepts valid & rejects invalid JSON/goal/target', () => checkL3ValidateGoalReply()));
  results.push(runCheck('WC-L3-04', 'L3: prompt has obs+menu, no keys; getAiSettings defaults enabled:false', () => checkL3PromptAndDefaults(options)));
  results.push(runCheck('WC-L3-05', 'L3: AI enabled vs disabled gives identical 1h headless bot state', () => checkL3NoBehaviourChange(options)));
  results.push(runCheck('WC-L3-06', 'L3: flee/hide hysteresis holds >= 20 game-sec while threat stays', () => checkL3FleeHideHysteresis(options)));
  results.push(runCheck('WC-L3-07', 'L3: forced-fail sample produces capped FAIL TRACE w/ hourly+logs, no keys', () => checkL3FailTraceSample(options)));
}
