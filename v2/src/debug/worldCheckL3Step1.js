// === WORLD_CHECK_L3_STEP1 ===
// Pure Layer 3 Step 1 verification checks (light on startup, NO network calls):
// WC-L3-01: buildObservation uses only needs, inventory & perceived/remembered objects.
// (WC-L3-02 & WC-L3-03 removed in v2.L3.15.0 — legacy per-goal AI menu removed in L5.)
// WC-L3-04: buildProjectPlanPrompt has neutral sections, no key-like text; getAiSettings defaults enabled:false.
// WC-L3-05: enabled:true vs enabled:false produces identical 1h headless bot goals & positions.
// WC-L3-06: N1 dangerModel enters <=12m, holds indoors <=20m inside clockSec, clears past clockSec.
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
import { buildProjectPlanPrompt } from '../ai/prompt.js';
import { PROJECT_IDS } from '../bots/projects.js';
import { resolveDangerConfig } from '../bots/dangerModel.js';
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

// === WC-L3-04: DAWN PROMPT HAS 8 NEUTRAL SECTIONS, NO KEY-LIKE TEXT; DEFAULTS DISABLED ===
export function checkL3PromptAndDefaults(options = {}) {
  const sb = makeSandbox(options, 1304);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const bot = bots.spawn()[0];
  bot.memory.scan(bot, world, world, 0, config, { force: true });
  const br = bots.getBotBrain(bot.id);
  const brainState = typeof br?.serialize === 'function' ? br.serialize() : null;
  const prompt = buildProjectPlanPrompt({ body: bot, world, clock, brainState, config }, PROJECT_IDS);

  const hasSections = ['RULES:', 'SITUATION', 'BIG PROBLEMS:', 'DAILY NEEDS:', 'YESTERDAY:', 'PICK 1-3 from:'].every((s) => prompt.includes(s));
  const hasBot = prompt.includes(`bot=${bot.id}`) && prompt.includes('hunger=');
  const noKeys = !KEY_LIKE_RE.test(prompt);

  const defCheck = withPreservedAiStorage(config, (hasStore) => {
    if (hasStore) clearAiSettings(config);
    const s = getAiSettings(config);
    return { ok: s.enabled === false, hasStore };
  });

  const pass = hasSections && hasBot && noKeys && defCheck.ok;
  return {
    pass,
    details: pass
      ? `dawn prompt(${prompt.length}c) has organized sections, no keys; default enabled=false (${defCheck.hasStore ? 'storage' : 'headless'})`
      : `sec=${hasSections} bot=${hasBot} noKeys=${noKeys} def=${defCheck.ok}`,
  };
}

// === WC-L3-05: SAVED AI ENABLED=TRUE WITHOUT FETCH CHANGES ZERO BEHAVIOUR (1 GAME HOUR) ===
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

// === WC-L3-06: N1 DANGER MODEL HOLDS T1 WITHIN danger.clockSec & EXITS CLEANLY ON CLEAR ===
export function checkL3DangerModelClockHold(options = {}) {
  const sb = makeSandbox(options, 1306);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile) return { pass: false, details: 'missing home_base/door' };

  const inW = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const bot = createBotBody({ id: 'bot3', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 0, config });
  while (bot.hasItem('wood', 1)) bot.removeItem('wood', 1);
  world.setTag(door.id, 'door_open', false, { silent: true });
  world.setTag(door.id, TAGS.BLOCKS_MOVE, true, { silent: true });

  const dCfg = resolveDangerConfig(config);
  const zNear = createZombieBody({ id: 'z_dng', x: inW.x + 3.0, z: inW.z, config });
  bot.memory.restore({
    lastScanAt: 0, lastOriginX: inW.x, lastOriginZ: inW.z,
    objects: [
      { id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 },
      { id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'closed', seenAt: 0 },
      { id: zNear.id, kind: 'zombie', x: zNear.x, z: zNear.z, state: 'CHASE', seenAt: 10 },
    ],
    noises: [],
  });

  const brain = createNeedsBrain(2);
  // 1. Enter T1 at t=10 (3m <= escapeDoorThreatM)
  brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 10, gameSec: 10, zombies: [zNear] });
  const enteredT1 = brain.getGoal()?.tier === 1;

  // 2. Zombie moves back to 10m (inside indoorKeepM=20) & stays within clockSec -> T1 holds
  bot.memory.update(zNear.id, { x: inW.x + 10.0, z: inW.z }, 10);
  brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 10 + Math.floor(dCfg.clockSec * 0.5), gameSec: 10 });
  const heldT1 = brain.getGoal()?.tier === 1;

  // 3. Past clockSec with no fresh zombie -> T1 exits cleanly & logs [danger] end
  brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 10 + dCfg.clockSec + 20, gameSec: 10 });
  const exitedT1 = brain.getGoal()?.tier !== 1;
  const dLogs = bots.botLog.getBotEntries('bot3', 20).filter((e) => e.action === 'danger');
  const loggedStartEnd = dLogs.some((e) => e.line.includes('[danger] bot3 start')) && dLogs.some((e) => e.line.includes('[danger] bot3 end'));

  const pass = enteredT1 && heldT1 && exitedT1 && loggedStartEnd;
  return {
    pass,
    details: pass
      ? `N1 danger entered, held inside ${dCfg.clockSec}s clock, cleared past clockSec, [danger] start/end logged`
      : `enter=${enteredT1} hold=${heldT1} exit=${exitedT1} log=${loggedStartEnd}`,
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
  results.push(runCheck('WC-L3-04', 'L3: dawn prompt has organized neutral sections, no keys; getAiSettings defaults enabled:false', () => checkL3PromptAndDefaults(options)));
  results.push(runCheck('WC-L3-05', 'L3: AI enabled vs disabled gives identical 1h headless bot state', () => checkL3NoBehaviourChange(options)));
  results.push(runCheck('WC-L3-06', 'L3: N1 dangerModel enters <=12m, holds inside danger.clockSec & clears cleanly', () => checkL3DangerModelClockHold(options)));
  results.push(runCheck('WC-L3-07', 'L3: forced-fail sample produces capped FAIL TRACE w/ hourly+logs, no keys', () => checkL3FailTraceSample(options)));
}

