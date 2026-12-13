// === WORLD_CHECK_L3_GARDEN_HEAVY ===
// Pure HEAVY Layer 3 Garden check (WC-L3-55): 20 game days headless (4 bots, seed 1337, AI off).
// Asserts 0 starvation/dehydration deaths (zombie deaths reported but do not fail) AND no living
// bot at hunger=0 for >6 game hours. Reports alive, deaths, harvests, foodStart, foodEaten,
// foodLeftKnown. Attaches short FAIL TRACE focused on failing bot(s) on failure. Zero Three/DOM/window.

import { TAGS, getGardenStats } from '../world/worldIndex.js';
import { createFailTraceCollector } from './failTrace.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

function countWorldFood(world, bots) {
  let total = 0;
  for (const o of world.objectsWith(TAGS.LOOTABLE)) {
    for (const c of (o.props?.contents || [])) if (c.item === 'food' && c.qty > 0) total += c.qty;
  }
  for (const b of bots) if (b && !b.dead) total += b.countItem('food');
  return total;
}

function countKnownContainerFood(world, bots) {
  const seenIds = new Set();
  for (const b of bots) {
    if (!b?.memory) continue;
    for (const e of b.memory.recall(null, b)) if (e?.id) seenIds.add(e.id);
  }
  let left = 0;
  for (const id of seenIds) {
    const o = world.getObject(id);
    if (!o || !o.tags.includes(TAGS.LOOTABLE) || o.props?.locked === true) continue;
    for (const c of (o.props?.contents || [])) if (c.item === 'food' && c.qty > 0) left += c.qty;
  }
  return left;
}

// === WC-L3-55 (HEAVY): 20-DAY SURVIVAL WITH VEGETABLE GARDENS ===
export function checkL3GardenTwentyDaySurvival(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);
  const foodStart = countWorldFood(world, sList);

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((20 * 86400) / gameSecPerCall);
  const maxZeroHungerSec = 6 * 3600;
  const trace = createFailTraceCollector(config);

  const zeroHungerSec = new Map(sList.map((b) => [b.id, 0]));
  const maxZeroByBot = new Map(sList.map((b) => [b.id, 0]));
  const deaths = [];
  const starveDeathIds = [];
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
      if (b.dead) {
        if (!checkedDead.has(b.id)) {
          checkedDead.add(b.id);
          const cause = b.deathCause || 'unknown';
          deaths.push(`${b.id}:${cause}@D${clock.getTime().day}`);
          if (cause === 'starvation' || cause === 'dehydration') starveDeathIds.push(b.id);
        }
        zeroHungerSec.set(b.id, 0);
        continue;
      }
      const nextZ = b.hunger <= 0 ? ((zeroHungerSec.get(b.id) || 0) + gameSecPerCall) : 0;
      zeroHungerSec.set(b.id, nextZ);
      if (nextZ > (maxZeroByBot.get(b.id) || 0)) maxZeroByBot.set(b.id, nextZ);
    }
  }

  const allBots = bots.getBots();
  const alive = allBots.filter((b) => !b.dead).length;
  let worstZeroBot = null; let worstZeroSec = 0;
  for (const [id, sec] of maxZeroByBot.entries()) {
    if (sec > worstZeroSec) { worstZeroSec = sec; worstZeroBot = id; }
  }
  const gStats = getGardenStats(world);
  const totalHarvests = gStats.reduce((t, g) => t + g.harvests, 0);
  const counts = bots.botLog.getCounts();
  const foodEaten = Number(counts.eat?.pass || 0);
  const foodLeftKnown = countKnownContainerFood(world, allBots);

  const pass = starveDeathIds.length === 0 && worstZeroSec <= maxZeroHungerSec;
  const details = `20d seed 1337: alive=${alive}/${allBots.length} deaths=[${deaths.join(',') || 'none'}] maxZeroH=${(worstZeroSec / 3600).toFixed(1)}h harvests=${totalHarvests} foodStart=${foodStart} eaten=${foodEaten} foodLeftKnown=${foodLeftKnown}`;
  if (pass) return { pass, details };

  const focusBotIds = starveDeathIds.length
    ? [...new Set(starveDeathIds)].slice(0, 2)
    : (worstZeroBot ? [worstZeroBot] : [allBots[0]?.id].filter(Boolean));
  return {
    pass,
    details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-55', details, world, bots: allBots, zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotSwitchJournal: (id) => bots.getBotSwitchJournal(id), getBotProjects: (id) => bots.getBotProjects(id),
      botLog: bots.botLog, focusBotIds,
      extraLines: [
        `foodAudit: start=${foodStart} eaten=${foodEaten} harvests=${totalHarvests} foodLeftKnown=${foodLeftKnown}`,
        `gardens: ${gStats.map((g) => `${g.id}:${g.state}(h=${g.harvests})`).join(', ')}`,
      ],
    }),
  };
}
