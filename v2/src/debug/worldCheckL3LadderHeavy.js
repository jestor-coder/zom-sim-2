// === WORLD_CHECK_L3_LADDER_HEAVY ===
// Pure HEAVY Layer 3 Engine & Fact Integrity check (WC-L3-50): 3 game days headless (4 bots, seed 1337).
// Verifies zero crashes/NaN, 0 stuck_30m loops, 0 fake-bite loops, 0 stale T1 holds, and honest swept memory.
// Bot deaths and AI-off reaction counts are logged for info only and do NOT fail the check. Zero Three/DOM/window.

import { createFailTraceCollector } from './failTrace.js';
import { getBuildingSearchStats } from '../bots/lookAround.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

export function checkL3LadderThreeDaySwitches(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);
  const dangerClockSec = Math.max(5, Number(config?.brain?.danger?.clockSec ?? 300));
  const staleT1Limit = dangerClockSec + 60;
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((3 * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

  const maxStaleT1ByBot = new Map(sList.map((b) => [b.id, 0]));
  const maxStaleMetaByBot = new Map();
  const deaths = []; const checkedDead = new Set();
  let nanFound = false; let fakeBiteLoops = 0;

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    const nowSec = bots.getElapsedGameSec();
    trace.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id) });

    for (const b of bots.getBots()) {
      if (!Number.isFinite(b.x) || !Number.isFinite(b.z) || !Number.isFinite(b.hp)) nanFound = true;
      if (b.dead) { if (!checkedDead.has(b.id)) { checkedDead.add(b.id); deaths.push(`${b.id}:${b.deathCause || 'unknown'}`); } continue; }
      const br = bots.getBotBrain(b.id);
      if (b.lastBiteSeq === 0 && br?.serialize?.().lastBittenGameSec !== null && (b.hunger <= 0 || b.thirst <= 0)) fakeBiteLoops += 1;
      const g = bots.getBotGoal(b.id);
      if (g && g.tier === 1) {
        const lastDanger = typeof br?.getLastDangerSeenSec === 'function' ? br.getLastDangerSeenSec() : null;
        const t1Since = typeof br?.getT1SinceSec === 'function' ? br.getT1SinceSec() : null;
        const refDanger = Number.isFinite(lastDanger) ? lastDanger : (Number.isFinite(t1Since) ? t1Since : nowSec);
        if ((nowSec - refDanger) > dangerClockSec) {
          const holdOrigin = Number.isFinite(t1Since) ? Math.max(refDanger, t1Since) : refDanger;
          const staleNow = Math.max(0, nowSec - holdOrigin);
          if (staleNow > (maxStaleT1ByBot.get(b.id) || 0)) {
            maxStaleT1ByBot.set(b.id, staleNow);
            maxStaleMetaByBot.set(b.id, `${g.name}/${g.plan || '-'} step=${br?.getStep?.() || '-'}`);
          }
        }
      }
    }
  }

  const allBots = bots.getBots();
  let worstStaleBot = null; let worstStaleSec = 0;
  for (const [id, sec] of maxStaleT1ByBot.entries()) if (sec > worstStaleSec) { worstStaleSec = sec; worstStaleBot = id; }
  let dishonestSwept = 0;
  for (const b of allBots) {
    const st = bots.getBotBrain(b.id)?.serialize?.();
    for (const [bId, isSw] of Object.entries(st?.sweptBuildings || {})) {
      if (isSw && getBuildingSearchStats(b, world, bId, st).unsearched > 0) dishonestSwept += 1;
    }
  }
  const stuckCount = Number(bots.botLog.getAnalysis()?.anomalies?.STUCK || 0);
  const aliveCount = allBots.filter((b) => !b.dead).length;
  const pass = !nanFound && stuckCount === 0 && fakeBiteLoops === 0 && worstStaleSec <= staleT1Limit && dishonestSwept === 0;
  const staleDesc = worstStaleBot ? `${worstStaleBot}:${maxStaleMetaByBot.get(worstStaleBot) || '-'}` : 'none';
  const details = `3d engine/facts: nan=${nanFound} stuck=${stuckCount} fakeBites=${fakeBiteLoops} maxStaleT1=${Math.round(worstStaleSec)}s/${staleT1Limit}s(${staleDesc}) badSwept=${dishonestSwept} alive=${aliveCount}/${allBots.length} deaths=[${deaths.join(',') || 'none'}]`;
  if (pass) return { pass, details };
  return {
    pass, details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-50', details, world, bots: allBots, zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotSwitchJournal: (id) => bots.getBotSwitchJournal(id),
      getBotProjects: (id) => bots.getBotProjects(id), botLog: bots.botLog, focusBotIds: [worstStaleBot || allBots[0]?.id].filter(Boolean),
    }),
  };
}
