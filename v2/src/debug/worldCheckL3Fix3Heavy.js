// === WORLD_CHECK_L3_FIX3_HEAVY ===
// Pure HEAVY Layer 3 Fix Round 3 check (WC-L3-42): 5-day headless run (4 bots, seed 1337,
// AI off) verifying >=1 survivor stays alive at Day 5 AND zero bots die while resting
// under zombie attack. Attaches FAIL TRACE focused on failing bot(s) if it fails.
// Zero Three.js, zero DOM, zero window.

import { createFailTraceCollector } from './failTrace.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

// === WC-L3-42 (HEAVY): 5-DAY AI-OFF SURVIVAL & NO REST-UNDER-ATTACK DEATH ===
export function checkL3Fix3FiveDayRun(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((5 * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

  const lastGoalBeforeDeath = new Map();
  const lastBiteTickByBot = new Map();
  const lastHpByBot = new Map(sList.map((b) => [b.id, b.hp]));
  const deaths = [];
  const restUnderAttackDeaths = [];
  const deadIds = [];
  const checkedDead = new Set();

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    for (const b of bots.getBots()) {
      if (!b.dead) {
        const g = bots.getBotGoal(b.id);
        if (g?.name && g.name !== 'dead') lastGoalBeforeDeath.set(b.id, g.name);
      }
    }

    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    trace.sampleIfDue((i + 1) * gameSecPerCall, {
      world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id),
    });

    for (const b of bots.getBots()) {
      const prevHp = lastHpByBot.get(b.id) ?? b.hp;
      if (b.hp < prevHp) {
        const zNear = zombies.getZombies().some((z) => !z.dead && Math.hypot(z.x - b.x, z.z - b.z) <= 2.5);
        if (zNear) lastBiteTickByBot.set(b.id, i);
      }
      lastHpByBot.set(b.id, b.hp);

      if (b.dead && !checkedDead.has(b.id)) {
        checkedDead.add(b.id);
        deadIds.push(b.id);
        const cause = b.deathCause || 'unknown';
        deaths.push(`${b.id}:${cause}`);
        const lastG = lastGoalBeforeDeath.get(b.id);
        const biteTick = lastBiteTickByBot.get(b.id);
        const bittenNow = biteTick !== undefined && (i - biteTick) <= 40;
        if (lastG === 'rest' && (bittenNow || String(cause).startsWith('zombie'))) {
          restUnderAttackDeaths.push(`${b.id}(${cause})`);
        }
      }
    }
  }

  const allBots = bots.getBots();
  const aliveCount = allBots.filter((b) => !b.dead).length;
  const kills = zombies.getZombies().filter((z) => z.dead).length;
  const pass = aliveCount >= 1 && restUnderAttackDeaths.length === 0;
  const details = `5d seed 1337: alive=${aliveCount}/${allBots.length} deaths=[${deaths.join(',') || 'none'}] kills=${kills}`;
  if (pass) return { pass, details };

  const focusBotIds = restUnderAttackDeaths.length
    ? restUnderAttackDeaths.map((s) => s.split('(')[0])
    : (deadIds.length ? deadIds.slice(0, 2) : [allBots[0]?.id].filter(Boolean));
  return {
    pass,
    details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-42',
      details,
      world,
      bots: allBots,
      zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id),
      botLog: bots.botLog,
      focusBotIds,
      extraLines: restUnderAttackDeaths.length ? [`restUnderAttackDeaths: ${restUnderAttackDeaths.join(', ')}`] : [],
    }),
  };
}
