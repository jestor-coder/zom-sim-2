// === WORLD_CHECK_L3_LADDER_HEAVY ===
// Pure HEAVY Layer 3 Ladder check (WC-L3-50): 3 game days headless (4 bots, seed 1337,
// AI off) verifying NO bot exceeds brain.ladder.maxTierSwitchesPerHour (6) in any game
// hour AND no single continuous T1 hold exceeds danger.clockSec + 60 s past lastDangerSeenSec.
// Measured from brain.getLastDangerSeenSec() & getT1SinceSec() (never summed across holds).
// Attaches short FAIL TRACE focused on failing bot(s) on failure. Zero Three.js/DOM/window.

import { createFailTraceCollector } from './failTrace.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

// === WC-L3-50 (HEAVY): 3-DAY TIER-SWITCH CAP & NO STALE T1 HOLD ===
export function checkL3LadderThreeDaySwitches(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);

  const lCfg = config?.brain?.ladder || {};
  const maxSwPerHour = Math.max(1, Math.floor(Number(lCfg.maxTierSwitchesPerHour ?? 6)));
  const dangerClockSec = Math.max(5, Number(config?.brain?.danger?.clockSec ?? 300));
  const staleT1Limit = dangerClockSec + 60;

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((3 * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

  const maxStaleT1ByBot = new Map(sList.map((b) => [b.id, 0]));
  const maxStaleMetaByBot = new Map();
  const curDayWaitRun = new Map(sList.map((b) => [b.id, 0]));
  const maxDayWaitRun = new Map(sList.map((b) => [b.id, 0]));
  const dayWaitByBotDay = new Map(sList.map((b) => [b.id, {}]));
  const dayWaitRunLimit = 45 * 60;
  const dayWaitDayLimit = 2 * 3600;
  const deaths = [];
  const checkedDead = new Set();

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    const nowSec = bots.getElapsedGameSec();
    trace.sampleIfDue((i + 1) * gameSecPerCall, {
      world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id),
    });

    for (const b of bots.getBots()) {
      if (b.dead) {
        if (!checkedDead.has(b.id)) {
          checkedDead.add(b.id);
          deaths.push(`${b.id}:${b.deathCause || 'unknown'}`);
        }
        continue;
      }
      const g = bots.getBotGoal(b.id);
      const tNow = clock.getTime();
      const isDaytime = tNow.hourFloat >= 6 && tNow.hourFloat < 18;
      if (isDaytime && g && (g.plan === 'shelter_wait' || g.name === 'hide')) {
        const nextRun = (curDayWaitRun.get(b.id) || 0) + gameSecPerCall;
        curDayWaitRun.set(b.id, nextRun);
        if (nextRun > (maxDayWaitRun.get(b.id) || 0)) maxDayWaitRun.set(b.id, nextRun);
        const dm = dayWaitByBotDay.get(b.id);
        dm[tNow.day] = (dm[tNow.day] || 0) + gameSecPerCall;
      } else {
        curDayWaitRun.set(b.id, 0);
      }
      if (g && g.tier === 1) {
        const br = bots.getBotBrain(b.id);
        const lastDanger = typeof br?.getLastDangerSeenSec === 'function' ? br.getLastDangerSeenSec() : null;
        const t1Since = typeof br?.getT1SinceSec === 'function' ? br.getT1SinceSec() : null;
        const refDanger = Number.isFinite(lastDanger) ? lastDanger : (Number.isFinite(t1Since) ? t1Since : nowSec);
        if ((nowSec - refDanger) > dangerClockSec) {
          const holdOrigin = Number.isFinite(t1Since) ? Math.max(refDanger, t1Since) : refDanger;
          const staleNow = Math.max(0, nowSec - holdOrigin);
          if (staleNow > (maxStaleT1ByBot.get(b.id) || 0)) {
            maxStaleT1ByBot.set(b.id, staleNow);
            const step = br && typeof br.getStep === 'function' ? br.getStep() : '-';
            maxStaleMetaByBot.set(b.id, `${g.name}/${g.plan || '-'} step=${step}`);
          }
        }
      }
    }
  }

  const allBots = bots.getBots();
  let worstBotId = allBots[0]?.id || 'bot1';
  let worstHour = 0;
  let worstSwitches = 0;
  const badBots = new Set();

  for (const b of allBots) {
    const swMap = bots.getBotTierSwitches(b.id);
    for (const [hKey, count] of Object.entries(swMap)) {
      if (count > worstSwitches) { worstSwitches = count; worstBotId = b.id; worstHour = Number(hKey); }
      if (count > maxSwPerHour) badBots.add(b.id);
    }
  }

  let worstStaleBot = null;
  let worstStaleSec = 0;
  for (const [id, sec] of maxStaleT1ByBot.entries()) {
    if (sec > worstStaleSec) { worstStaleSec = sec; worstStaleBot = id; }
    if (sec > staleT1Limit) badBots.add(id);
  }

  let worstDayWaitRunSec = 0; let worstDayWaitRunBot = null;
  let worstDayWaitDaySec = 0; let worstDayWaitDayBot = null;
  for (const [id, sec] of maxDayWaitRun.entries()) {
    if (sec > worstDayWaitRunSec) { worstDayWaitRunSec = sec; worstDayWaitRunBot = id; }
    if (sec > dayWaitRunLimit) badBots.add(id);
  }
  for (const [id, dm] of dayWaitByBotDay.entries()) {
    for (const sec of Object.values(dm)) {
      if (sec > worstDayWaitDaySec) { worstDayWaitDaySec = sec; worstDayWaitDayBot = id; }
      if (sec > dayWaitDayLimit) badBots.add(id);
    }
  }

  const aliveCount = allBots.filter((b) => !b.dead).length;
  const dayWaitOk = worstDayWaitRunSec <= dayWaitRunLimit && worstDayWaitDaySec <= dayWaitDayLimit;
  const pass = worstSwitches <= maxSwPerHour && worstStaleSec <= staleT1Limit && dayWaitOk;
  const staleMeta = worstStaleBot ? (maxStaleMetaByBot.get(worstStaleBot) || '-') : '-';
  const staleDesc = worstStaleBot ? `${worstStaleBot}:${staleMeta}` : 'none';
  const details = `3d seed 1337: worst=${worstBotId}@h${worstHour} (${worstSwitches}/${maxSwPerHour} sw/hr) maxSingleStaleT1=${Math.round(worstStaleSec)}s/${staleT1Limit}s(${staleDesc}) dayWait=run:${Math.round(worstDayWaitRunSec / 60)}m/45m,day:${Math.round(worstDayWaitDaySec / 60)}m/120m alive=${aliveCount}/${allBots.length} deaths=[${deaths.join(',') || 'none'}]`;
  if (pass) return { pass, details };

  const focusBotIds = badBots.size ? [...badBots].slice(0, 2) : [worstBotId];
  return {
    pass,
    details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-50',
      details,
      world,
      bots: allBots,
      zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id),
      getBotSwitchJournal: (id) => bots.getBotSwitchJournal(id),
      getBotProjects: (id) => bots.getBotProjects(id),
      botLog: bots.botLog,
      focusBotIds,
      extraLines: [
        `worstSwitches: ${worstBotId} hour=${worstHour} count=${worstSwitches} (limit=${maxSwPerHour})`,
        `worstSingleStaleT1: ${worstStaleBot || '-'} ${Math.round(worstStaleSec)}s (${staleMeta}) (limit=${staleT1Limit}s)`,
        `worstDayShelterWait: run=${worstDayWaitRunBot || '-'}:${Math.round(worstDayWaitRunSec)}s/${dayWaitRunLimit}s day=${worstDayWaitDayBot || '-'}:${Math.round(worstDayWaitDaySec)}s/${dayWaitDayLimit}s`,
      ],
    }),
  };
}

