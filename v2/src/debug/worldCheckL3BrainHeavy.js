// === WORLD_CHECK_L3_BRAIN_HEAVY ===
// Pure HEAVY Layer 3 Engine & Fact Integrity checks (WC-L3-62 5d, WC-L3-63 10d, seed 1337, waves ON):
// Verifies zero crashes/NaN, 0 stuck_30m loops, 0 fake-bite loops, 0 stale T1 holds, and honest swept memory.
// Bot deaths, alive counts, and fence % are reported for visibility and NEVER fail these checks. Zero Three/DOM/window.

import { TAGS } from '../world/worldIndex.js';
import { measureHomeSecurity } from '../bots/projects.js';
import { getBuildingSearchStats } from '../bots/lookAround.js';
import { createFailTraceCollector } from './failTrace.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

function runEngineIntegrityDays(options, days, wcId) {
  const sb = makeL3Sandbox({ ...options, seed: 1337, wavesEnabled: true }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const dangerClockSec = Math.max(5, Number(config?.brain?.danger?.clockSec ?? 300));
  const staleT1Limit = dangerClockSec + 60;
  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((days * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

  const deaths = []; const checkedDead = new Set();
  let nanFound = false; let fakeBiteLoops = 0; let worstStaleSec = 0; let worstStaleBot = null;

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    const nowSec = bots.getElapsedGameSec();
    trace.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id) });

    for (const b of bots.getBots()) {
      if (!Number.isFinite(b.x) || !Number.isFinite(b.z) || !Number.isFinite(b.hp)) nanFound = true;
      if (b.dead) { if (!checkedDead.has(b.id)) { checkedDead.add(b.id); deaths.push(`${b.id}:${b.deathCause || 'unknown'}@D${clock.getTime().day}`); } continue; }
      const br = bots.getBotBrain(b.id);
      if (b.lastBiteSeq === 0 && br?.serialize?.().lastBittenGameSec !== null && (b.hunger <= 0 || b.thirst <= 0)) fakeBiteLoops += 1;
      const g = bots.getBotGoal(b.id);
      if (g && g.tier === 1) {
        const lastDanger = typeof br?.getLastDangerSeenSec === 'function' ? br.getLastDangerSeenSec() : null;
        const t1Since = typeof br?.getT1SinceSec === 'function' ? br.getT1SinceSec() : null;
        const refDanger = Number.isFinite(lastDanger) ? lastDanger : (Number.isFinite(t1Since) ? t1Since : nowSec);
        if ((nowSec - refDanger) > dangerClockSec) {
          const staleNow = Math.max(0, nowSec - (Number.isFinite(t1Since) ? Math.max(refDanger, t1Since) : refDanger));
          if (staleNow > worstStaleSec) { worstStaleSec = staleNow; worstStaleBot = b.id; }
        }
      }
    }
  }

  const allBots = bots.getBots();
  let dishonestSwept = 0;
  for (const b of allBots) {
    const st = bots.getBotBrain(b.id)?.serialize?.();
    for (const [bId, isSw] of Object.entries(st?.sweptBuildings || {})) {
      if (isSw && getBuildingSearchStats(b, world, bId, st).unsearched > 0) dishonestSwept += 1;
    }
  }
  const sec = measureHomeSecurity(world, home, config);
  const stuckCount = Number(bots.botLog.getAnalysis()?.anomalies?.STUCK || 0);
  const alive = allBots.filter((b) => !b.dead).length;
  const zStats = zombies.getStats();
  const killed = zombies.getZombies().filter((z) => z.dead).length;
  const pass = !nanFound && stuckCount === 0 && fakeBiteLoops === 0 && worstStaleSec <= staleT1Limit && dishonestSwept === 0;
  const details = `${days}d engine/facts (waves ON): nan=${nanFound} stuck=${stuckCount} fakeBites=${fakeBiteLoops} maxStaleT1=${Math.round(worstStaleSec)}s/${staleT1Limit}s badSwept=${dishonestSwept} | info: fence=${sec.fencePct}% alive=${alive}/${allBots.length} kills=${killed} waves=${zStats.wavesSpawned} deaths=[${deaths.join(',') || 'none'}]`;
  if (pass) return { pass, details };
  return {
    pass, details,
    failTrace: trace.buildTrace({
      wcId, details, world, bots: allBots, zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotSwitchJournal: (id) => bots.getBotSwitchJournal(id),
      getBotProjects: (id) => bots.getBotProjects(id), botLog: bots.botLog, focusBotIds: [worstStaleBot || allBots[0]?.id].filter(Boolean),
    }),
  };
}

export function checkL3BrainFiveDayBase(options = {}) { return runEngineIntegrityDays(options, 5, 'WC-L3-62'); }
export function checkL3BrainTenDayWaves(options = {}) { return runEngineIntegrityDays(options, 10, 'WC-L3-63'); }
