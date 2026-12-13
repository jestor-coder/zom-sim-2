// === WORLD_CHECK_L2_STEP3 ===
// Pure Layer 2 Step 3 verification checks (NO Three.js, NO DOM, NO window):
// - WC-L2-14: thirsty bot (thirst 10) w/ empty_bottle & remembered water fills & drinks <= 2h.
// - WC-L2-15: hungry bot w/ no food & no remembered container picks explore; after seeing one searches it.
// - WC-L2-16: brain never targets an object id not in the bot's memory over 1 game day.
// - WC-L2-17: headless 3 game days (4 bots): no 0 hunger/thirst > 6h, no stuck > 2h, fails <= maxRetries.
// - WC-L2-18: ?brain=test still drives bots with testScript and keeps WC-21..27 passing.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { createFailTraceCollector } from './failTrace.js';
import { checkBotsSpawnAndReach, checkBotActionsMatrix, checkBotInventoryRoundTrip, checkBotSnapshotMidAction } from './worldCheckBots.js';

function makeSandbox(options, seedOffset = 0, brain = 'needs') {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return null;
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const manager = createBotManager(world, { config, clock, rng, events, brain });
  return { world, manager, rng, clock, events, config };
}

function findVisibleStandNearWater(world, bot, ws, config) {
  const ip = ws.interactionPoints?.use || ws.interactionPoints?.access;
  if (!ip) return null;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let steps = 2; steps <= 6; steps += 1) {
    for (const [dx, dz] of dirs) {
      const tx = ip.tx + dx * steps;
      const tz = ip.tz + dz * steps;
      if (!world.isWalkable(tx, tz)) continue;
      if (!world.findPath({ tx, tz }, ip)) continue;
      const pos = world.tileToWorldCenter(tx, tz);
      bot.x = pos.x;
      bot.z = pos.z;
      bot.facePoint(ws.pose.x, ws.pose.z);
      bot.memory.clear();
      bot.memory.scan(bot, world, world, 0, config, { force: true });
      if (bot.memory.knows(ws.id)) return pos;
    }
  }
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);
  bot.x = pos.x;
  bot.z = pos.z;
  bot.facePoint(ws.pose.x, ws.pose.z);
  bot.memory.clear();
  bot.memory.scan(bot, world, world, 0, config, { force: true });
  return bot.memory.knows(ws.id) ? pos : null;
}

// === WC-L2-14: THIRSTY BOT WITH EMPTY BOTTLE & REMEMBERED WATER FILLS & DRINKS <= 2H ===
export function checkL2DrinkWaterGoal(options = {}) {
  const sb = makeSandbox(options, 814, 'needs');
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-14' };
  const { world, manager, clock, config } = sb;

  const ws = world.objectsWith(TAGS.WATER_SOURCE).find((o) => o.interactionPoints?.use || o.interactionPoints?.access);
  if (!ws) return { pass: false, details: 'no water source found' };

  const bot = manager.spawn()[0];
  const stand = findVisibleStandNearWater(world, bot, ws, config);
  if (!stand) return { pass: false, details: `no visible stand tile near ${ws.id}` };

  bot.clearPath();
  bot.thirst = 10;
  bot.hunger = 90;
  bot.energy = 90;
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
  if (!bot.hasItem('empty_bottle', 1)) bot.addItem('empty_bottle', 1);

  // Simulate up to 2 game hours (20 real seconds @ 1x = 400 steps @ 0.05s)
  clock.setSpeed(1);
  let drank = false;
  let filled = false;
  for (let i = 0; i < 400; i += 1) {
    clock.advance(0.05);
    manager.update(0.05);
    const logs = manager.botLog.getBotEntries(bot.id, 20);
    if (!filled) filled = logs.some((e) => e.action === 'fillWater' && e.ok);
    if (!drank) drank = logs.some((e) => e.action === 'drink' && e.ok);
    if (filled && drank && bot.thirst > 10) break;
  }

  const pass = filled && drank && bot.thirst > 10;
  return {
    pass,
    details: pass
      ? `filled ${ws.id}, drank, thirst 10->${Math.round(bot.thirst)}`
      : `filled=${filled} drank=${drank} thirst=${Math.round(bot.thirst)}`,
  };
}

// === WC-L2-15: HUNGRY BOT EXPLORES WHEN NO CONTAINER KNOWN, SEARCHES AFTER SEEING ONE ===
export function checkL2HungryExploreThenSearch(options = {}) {
  const sb = makeSandbox(options, 815, 'needs');
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-15' };
  const { world, manager, rng, clock, config } = sb;

  const bot = manager.spawn()[0];
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1);
  bot.hunger = 15;
  bot.thirst = 90;
  bot.energy = 90;
  bot.memory.clear();

  // Phase 1: with empty memory (no remembered container), needsBrain must pick explore
  const brain = createNeedsBrain(0);
  brain.tick(bot, world, 0.05, { rng, botLog: manager.botLog, config, gameTimeSec: 0, gameSec: 18 });
  const firstGoal = brain.getGoal();
  const pickedExplore = Boolean(firstGoal && firstGoal.name === 'explore');

  // Phase 2: place bot (with 0 carried food) facing an unlocked container holding food, scan, then tick
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1);
  const cont = world.objectsWith(TAGS.LOOTABLE).find(
    (o) => o.props?.locked !== true && o.interactionPoints?.search && o.props?.contents?.some((c) => c.item === 'food' && c.qty > 0)
  ) || world.objectsWith(TAGS.LOOTABLE).find(
    (o) => o.props?.locked !== true && o.interactionPoints?.search && o.props?.contents?.length > 0
  );
  if (!cont) return { pass: false, details: 'no lootable container found' };
  if (!cont.props.contents.some((c) => c.item === 'food' && c.qty > 0)) world.putInContainer(cont.id, 'food', 1, { silent: true });
  const stand = world.tileToWorldCenter(cont.interactionPoints.search.tx, cont.interactionPoints.search.tz);
  bot.x = stand.x;
  bot.z = stand.z;
  bot.clearPath();
  bot.facePoint(cont.pose.x, cont.pose.z);
  bot.memory.clear();
  bot.memory.scan(bot, world, world, 100, config, { force: true });
  const sawCont = bot.memory.knows(cont.id);

  // Force rethink by running up to 1 game hour (200 ticks @ 1x)
  let searched = false;
  let pickedEat = false;
  clock.setSpeed(1);
  for (let i = 0; i < 200; i += 1) {
    const gSec = 18;
    brain.tick(bot, world, 0.05, { rng, botLog: manager.botLog, config, gameTimeSec: 100 + (i + 1) * gSec, gameSec: gSec });
    const g = brain.getGoal();
    if (g && g.name === 'eatFood') pickedEat = true;
    if (manager.botLog.getBotEntries(bot.id, 15).some((e) => e.action === 'searchContainer' && e.ok)) {
      searched = true;
      break;
    }
  }

  const pass = pickedExplore && sawCont && (pickedEat || searched) && searched;
  return {
    pass,
    details: pass
      ? `no-mem->explore, after seeing ${cont.id}->searched`
      : `explore=${pickedExplore}(${firstGoal?.name}) saw=${sawCont} eat=${pickedEat} searched=${searched}`,
  };
}

// === WC-L2-16: BRAIN NEVER TARGETS AN OBJECT ID NOT IN THE BOT'S MEMORY (1 GAME DAY) ===
export function checkL2MemoryOnlyTargets(options = {}) {
  const sb = makeSandbox(options, 816, 'needs');
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-16' };
  const { manager, clock } = sb;

  const bots = manager.spawn();
  clock.setSpeed(4);
  const violations = [];
  let checkedTargets = 0;

  // 1 game day = 240 real sec @ 1x = 60 real sec @ 4x = 1200 calls @ 0.05s
  for (let i = 0; i < 1200; i += 1) {
    clock.advance(0.05);
    manager.update(0.05);
    for (const bot of bots) {
      const g = manager.getBotGoal(bot.id);
      if (g && g.targetId) {
        checkedTargets += 1;
        if (!bot.memory.knows(g.targetId)) {
          violations.push(`${bot.id}:${g.name}:${g.targetId}`);
          if (violations.length >= 4) break;
        }
      }
    }
    if (violations.length >= 4) break;
  }

  const pass = violations.length === 0 && checkedTargets > 0;
  return {
    pass,
    details: pass
      ? `1d run: ${checkedTargets} goal target checks, 0 unremembered`
      : `checked=${checkedTargets} violations=${violations.join(',')}`,
  };
}

// === WC-L2-17: HEADLESS 3 GAME DAYS (4 BOTS, NEEDS BRAIN) ===
export function checkL2ThreeDaySurvival(options = {}) {
  const sb = makeSandbox(options, 817, 'needs');
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-17' };
  const { world, manager, clock, config } = sb;

  const bots = manager.spawn();
  const maxRetries = Math.max(1, Math.floor(Number(config?.brain?.maxRetries ?? 2)));
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerStep = 0.05 * 4 * (86400 / dayReal); // 72 game sec per 4x call
  const totalCalls = Math.ceil((3 * 86400) / gameSecPerStep); // 3600 calls = 3 game days

  const trackers = new Map();
  for (const b of bots) {
    const t = b.getTile(world);
    trackers.set(b.id, {
      zeroHungerSec: 0, maxZeroHungerSec: 0,
      zeroThirstSec: 0, maxZeroThirstSec: 0,
      lastKey: `${t.tx},${t.tz}`,
      sameTileSec: 0, maxSameTileSec: 0,
    });
  }

  const trace = createFailTraceCollector(config);
  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    manager.update(0.05);
    trace.sampleIfDue((i + 1) * gameSecPerStep, { world, clock, bots, getBotGoal: (id) => manager.getBotGoal(id) });
    for (const b of bots) {
      const tr = trackers.get(b.id);
      tr.zeroHungerSec = b.hunger <= 0 ? (tr.zeroHungerSec + gameSecPerStep) : 0;
      tr.zeroThirstSec = b.thirst <= 0 ? (tr.zeroThirstSec + gameSecPerStep) : 0;
      if (tr.zeroHungerSec > tr.maxZeroHungerSec) tr.maxZeroHungerSec = tr.zeroHungerSec;
      if (tr.zeroThirstSec > tr.maxZeroThirstSec) tr.maxZeroThirstSec = tr.zeroThirstSec;

      const t = b.getTile(world);
      const key = `${t.tx},${t.tz}`;
      const isResting = Boolean(b.currentAction?.resting === true || b.currentAction?.hiding === true || b.currentAction?.sheltering === true);
      if (key === tr.lastKey && !isResting) {
        tr.sameTileSec += gameSecPerStep;
        if (tr.sameTileSec > tr.maxSameTileSec) tr.maxSameTileSec = tr.sameTileSec;
      } else {
        tr.lastKey = key;
        tr.sameTileSec = 0;
      }
    }
  }

  // Check consecutive failures on the same target in log
  let maxFailStreak = 0;
  const streakByBot = new Map();
  for (const e of manager.botLog.getEntries()) {
    if (e.action === 'need' || e.action === 'goal' || e.action === 'vault') continue;
    const prev = streakByBot.get(e.botId) || { target: null, count: 0 };
    if (!e.ok && e.target && e.target !== '-') {
      const count = prev.target === e.target ? (prev.count + 1) : 1;
      streakByBot.set(e.botId, { target: e.target, count });
      if (count > maxFailStreak) maxFailStreak = count;
    } else if (e.ok) {
      streakByBot.set(e.botId, { target: null, count: 0 });
    }
  }

  let worstZeroH = 0;
  let worstZeroT = 0;
  let worstStuckH = 0;
  for (const tr of trackers.values()) {
    worstZeroH = Math.max(worstZeroH, tr.maxZeroHungerSec / 3600);
    worstZeroT = Math.max(worstZeroT, tr.maxZeroThirstSec / 3600);
    worstStuckH = Math.max(worstStuckH, tr.maxSameTileSec / 3600);
  }

  const pass = worstZeroH <= 6 && worstZeroT <= 6 && worstStuckH <= 2 && maxFailStreak <= maxRetries;
  const details = `3d 4-bot: zeroH=${worstZeroH.toFixed(1)}h zeroT=${worstZeroT.toFixed(1)}h stuck=${worstStuckH.toFixed(1)}h maxFails=${maxFailStreak}/${maxRetries}`;
  if (pass) return { pass, details };
  let worstId = bots[0]?.id || 'bot1';
  let worstScore = -1;
  for (const [id, tr] of trackers.entries()) {
    const sc = tr.maxZeroHungerSec + tr.maxZeroThirstSec + tr.maxSameTileSec;
    if (sc > worstScore) { worstScore = sc; worstId = id; }
  }
  return {
    pass,
    details,
    failTrace: trace.buildTrace({ wcId: 'WC-L2-17', details, world, bots, getBotGoal: (id) => manager.getBotGoal(id), botLog: manager.botLog, focusBotIds: [worstId] }),
  };
}

// === WC-L2-18: ?brain=test STILL DRIVES BOTS WITH testScript & WC-21..24 PASS ===
export function checkL2TestBrainSwitch(options = {}) {
  const sb = makeSandbox(options, 818, 'test');
  if (!sb) return { pass: false, details: 'rawMap missing for WC-L2-18' };
  const { manager, clock } = sb;

  manager.spawn();
  const isTest = manager.getBrainType() === 'test';
  clock.setSpeed(1);
  for (let i = 0; i < 40; i += 1) manager.update(0.05);
  const actionsLogged = manager.botLog.getTotals().total > 0;
  const noGoals = !manager.botLog.getEntries().some((e) => e.action === 'goal');

  // Verify snapshot preserves brainType='test'
  const snap = manager.getSnapshot();
  const snapOk = snap.brainType === 'test' && manager.loadSnapshot(snap, { silent: true }) && manager.getBrainType() === 'test';

  // Verify existing WC-21..24 pass cleanly under brain='test'
  const testOpts = { ...options, config: { ...(options.config || {}), brain: { ...(options.config?.brain || {}), default: 'test' } } };
  const subOk = checkBotsSpawnAndReach(testOpts).pass &&
    checkBotActionsMatrix(testOpts).pass &&
    checkBotInventoryRoundTrip(testOpts).pass &&
    checkBotSnapshotMidAction(testOpts).pass;

  const pass = isTest && actionsLogged && noGoals && snapOk && subOk;
  return {
    pass,
    details: pass
      ? 'brain=test drives testScript, snapshot preserved, WC-21..24 PASS'
      : `isTest=${isTest} logs=${actionsLogged} noGoals=${noGoals} snap=${snapOk} wc21_24=${subOk}`,
  };
}
