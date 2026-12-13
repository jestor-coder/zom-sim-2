// === WORLD_CHECK_L3_STEP3_HEAVY ===
// Pure HEAVY Layer 3 Step 3 check (WC-L3-25): multi-day headless run verifies at least one
// survivor gets armed after looting a weapon container and stays clean on STUCK/PATH_FAIL.
// Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import { createZombieManager } from '../zombies/zombieManager.js';
import { hasUsableWeapon, WEAPON_ITEM_IDS } from '../bots/equip.js';
import { createFailTraceCollector } from './failTrace.js';

// === WC-L3-25 (HEAVY): MULTI-DAY RUN ARMS AT LEAST ONE BOT VIA LOOTING ===
export function checkL3MultiDayWeaponsRun(options = {}) {
  const { rawMap, config: rawConfig, lootTables } = options;
  if (!rawMap) return { pass: false, details: 'rawMap missing' };
  const config = rawConfig ? { ...rawConfig, waves: { ...(rawConfig.waves || {}), enabled: false } } : { waves: { enabled: false } };

  const seed = (Number(options.seed) || 1337) + 1325;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  const zombies = createZombieManager(world, { config, clock, rng, events, botLog: bots.botLog, enabled: true });

  const sList = bots.spawn();
  zombies.spawn(sList);

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((2 * 86400) / gameSecPerCall); // 2 game days
  const trace = createFailTraceCollector(config);
  const armedEver = new Set();

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    trace.sampleIfDue((i + 1) * gameSecPerCall, {
      world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id),
    });
    for (const b of bots.getBots()) {
      if (!b.dead && hasUsableWeapon(b, config) && b.heldItem && WEAPON_ITEM_IDS.includes(b.heldItem)) {
        armedEver.add(`${b.id}:${b.heldItem}`);
      }
    }
  }

  const analysis = bots.botLog.getAnalysis();
  const a = analysis.anomalies;
  const armedOk = armedEver.size >= 1;
  const anomaliesOk = a.STUCK <= 1 && a.PATH_FAIL <= 3;
  const pass = armedOk && anomaliesOk;
  const details = `2d weapons run (seed ${seed}): armed=[${[...armedEver].join(',') || 'none'}] STUCK=${a.STUCK} PATH_FAIL=${a.PATH_FAIL}`;
  if (pass) return { pass, details };
  const failCounts = new Map();
  const failSrc = typeof bots.botLog.getFailureEntries === 'function' ? bots.botLog.getFailureEntries() : bots.botLog.getEntries();
  for (const e of failSrc) {
    if (!e || !e.botId) continue;
    if (e.action === 'stuck' || (e.action === 'moveTo' && !e.ok)) {
      failCounts.set(e.botId, (failCounts.get(e.botId) || 0) + 1);
    }
  }
  const rankedFail = [...failCounts.entries()].sort((x, y) => y[1] - x[1]).map((x) => x[0]).slice(0, 2);
  const worstBot = [...bots.getBots()].sort((x, y) => (x.hp + x.hunger + x.thirst) - (y.hp + y.hunger + y.thirst))[0];
  const focusBotIds = rankedFail.length ? rankedFail : [worstBot?.id || sList[0]?.id].filter(Boolean);
  return {
    pass,
    details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-25', details, world, bots: bots.getBots(), zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotProjects: (id) => bots.getBotProjects(id), botLog: bots.botLog,
      focusBotIds,
    }),
  };
}
