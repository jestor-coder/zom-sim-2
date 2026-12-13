// === WORLD_CHECK_L3_VALUE_HEAVY ===
// Pure HEAVY Layer 3 Value Step check (WC-L3-33): 5-day headless run (AI off) verifies:
// - at least one bot visits police_station by Day 5
// - no bot dies of starvation/dehydration while unsearched reachable containers exist <= 30 tiles
// - no STUCK/PATH_FAIL regression vs v2.L3.7 (FAIL TRACE attached on failure).
// Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import { createZombieManager } from '../zombies/zombieManager.js';
import { createFailTraceCollector } from './failTrace.js';

function isInsideBuilding(bldg, tile) {
  if (!bldg?.footprint || !tile) return false;
  const fp = bldg.footprint;
  return tile.tx >= fp.tx && tile.tx < fp.tx + fp.w && tile.tz >= fp.tz && tile.tz < fp.tz + fp.d;
}

function hasUnsearchedReachableNearby(world, bot, maxTiles = 30) {
  const cur = bot.getTile(world);
  for (const o of world.objectsWith(TAGS.LOOTABLE)) {
    if (o.props?.locked === true || !o.interactionPoints?.search) continue;
    const contents = o.props?.contents || [];
    if (!contents.length) continue;
    const mem = bot.memory?.get(o.id);
    if (mem && (mem.searched || mem.state === 'empty')) continue;
    const ip = o.interactionPoints.search;
    if (Math.hypot(ip.tx - cur.tx, ip.tz - cur.tz) > maxTiles) continue;
    if (world.findPath(cur, ip)) return o.id;
  }
  return null;
}

// === WC-L3-33 (HEAVY): 5-DAY VALUE RUN (AI OFF) ===
export function checkL3ValueMultiDayRun(options = {}) {
  const { rawMap, config: rawConfig, lootTables } = options;
  if (!rawMap) return { pass: false, details: 'rawMap missing' };
  const config = rawConfig ? { ...rawConfig, waves: { ...(rawConfig.waves || {}), enabled: false } } : { waves: { enabled: false } };

  const seed = (Number(options.seed) || 1337) + 1333;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  const zombies = createZombieManager(world, { config, clock, rng, events, botLog: bots.botLog, enabled: true });

  const sList = bots.spawn();
  zombies.spawn(sList);

  const police = world.getObject('police_station');
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((5 * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

  let policeVisitedBy = null;
  const badDeaths = [];
  const badDeathBotIds = [];
  const deadOrder = [];
  const checkedDead = new Set();

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    trace.sampleIfDue((i + 1) * gameSecPerCall, {
      world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id),
    });

    for (const b of bots.getBots()) {
      if (!policeVisitedBy && police && isInsideBuilding(police, b.getTile(world))) {
        policeVisitedBy = `${b.id}@D${clock.getTime().day}`;
      }
      if (b.dead && !checkedDead.has(b.id)) {
        checkedDead.add(b.id);
        deadOrder.push(b.id);
        if (b.deathCause === 'starvation' || b.deathCause === 'dehydration') {
          const nearby = hasUnsearchedReachableNearby(world, b, 30);
          if (nearby) { badDeaths.push(`${b.id}:${b.deathCause}(near ${nearby})`); badDeathBotIds.push(b.id); }
        }
      }
    }
  }

  const a = bots.botLog.getAnalysis().anomalies;
  const policeOk = Boolean(policeVisitedBy);
  const starveOk = badDeaths.length === 0;
  const anomaliesOk = a.STUCK <= 2 && a.PATH_FAIL <= 4;
  const pass = policeOk && starveOk && anomaliesOk;
  const details = `5d value run (seed ${seed}): police=${policeVisitedBy || 'none'} badDeaths=${badDeaths.length} STUCK=${a.STUCK} PATH_FAIL=${a.PATH_FAIL}`;
  if (pass) return { pass, details };
  const allBots = bots.getBots();
  const failCounts = new Map();
  const failSrc = typeof bots.botLog.getFailureEntries === 'function' ? bots.botLog.getFailureEntries() : [];
  for (const e of failSrc) {
    if (e?.botId && (e.action === 'stuck' || e.action === 'pinDiag' || (e.action === 'moveTo' && !e.ok))) {
      failCounts.set(e.botId, (failCounts.get(e.botId) || 0) + 1);
    }
  }
  const rankedFail = [...failCounts.entries()].sort((x, y) => y[1] - x[1]).map((x) => x[0]).slice(0, 2);
  const livingBots = allBots.filter((b) => !b.dead);
  const worstAlive = [...(livingBots.length ? livingBots : allBots)].sort((x, y) => (x.hp + x.hunger + x.thirst) - (y.hp + y.hunger + y.thirst))[0];
  const focusBotIds = badDeathBotIds.length
    ? [...new Set(badDeathBotIds)]
    : (rankedFail.length ? rankedFail : (worstAlive ? [worstAlive.id] : (deadOrder.length ? [deadOrder[0]] : [])));
  return {
    pass,
    details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-33', details, world, bots: allBots, zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotProjects: (id) => bots.getBotProjects(id), botLog: bots.botLog,
      focusBotIds,
      extraLines: badDeaths.length ? [`unneededStarveDeaths: ${badDeaths.join(', ')}`] : [],
    }),
  };
}
