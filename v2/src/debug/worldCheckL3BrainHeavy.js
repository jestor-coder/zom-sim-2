// === WORLD_CHECK_L3_BRAIN_HEAVY ===
// Pure HEAVY Layer 3 Project Brain + Night Waves checks:
// - WC-L3-62: 5d headless (seed 1337, waves ON, AI off, 4 bots): home safe room barricaded & >=checkFenceMinPct (50%) fenced
// - WC-L3-63: 10d headless (seed 1337, waves ON, AI off, 4 bots): 0 starve/thirst deaths & <=6 sw/hr
// Attaches short FAIL TRACE with focus bots + projects on failure. Zero Three/DOM/window.

import { TAGS } from '../world/worldIndex.js';
import { measureHomeSecurity, resolveProjectsConfig } from '../bots/projects.js';
import { createFailTraceCollector } from './failTrace.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

// === WC-L3-62 (HEAVY): 5-DAY BASE COMPLETION (WAVES ON, AI OFF) ===
export function checkL3BrainFiveDayBase(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337, wavesEnabled: true }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const treesStart = world.objectsWith(TAGS.CHOPPABLE).filter((t) => t.props?.alive !== false).length;
  const pc = resolveProjectsConfig(config);
  const minFencePct = pc.checkFenceMinPct;

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((5 * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    trace.sampleIfDue((i + 1) * gameSecPerCall, {
      world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id),
    });
  }

  const sec = measureHomeSecurity(world, home, config);
  const treesLeft = world.objectsWith(TAGS.CHOPPABLE).filter((t) => t.props?.alive !== false).length;
  const allBots = bots.getBots();
  const alive = allBots.filter((b) => !b.dead).length;
  const pass = sec.safeRoomBarricaded && sec.fencePct >= minFencePct;
  const details = `5d seed 1337 (waves ON): fence=${sec.fenceBuilt}/${sec.fenceTotal}(${sec.fencePct}%/${minFencePct}%) bar=${sec.barricadedCount}/${sec.barricadeTotal} safeRoom=${sec.safeRoomBarricaded} woodNeed=${sec.woodNeeded} trees=${treesStart - treesLeft}/${treesStart}chopped alive=${alive}/${allBots.length}`;
  if (pass) return { pass, details };

  const focusBotIds = allBots.filter((b) => !b.dead).slice(0, 2).map((b) => b.id);
  return {
    pass,
    details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-62', details, world, bots: allBots, zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotSwitchJournal: (id) => bots.getBotSwitchJournal(id),
      getBotProjects: (id) => bots.getBotProjects(id), botLog: bots.botLog,
      focusBotIds: focusBotIds.length ? focusBotIds : [allBots[0]?.id].filter(Boolean),
      extraLines: [
        `homeSecurity: fence=${sec.fenceBuilt}/${sec.fenceTotal} (${sec.fencePct}%) bar=${sec.barricadedCount}/${sec.barricadeTotal} woodNeeded=${sec.woodNeeded}`,
        `trees: start=${treesStart} chopped=${treesStart - treesLeft} left=${treesLeft}`,
      ],
    }),
  };
}

// === WC-L3-63 (HEAVY): 10-DAY SURVIVAL WITH NIGHT WAVES ON ===
export function checkL3BrainTenDayWaves(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337, wavesEnabled: true }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);
  const maxSwPerHour = Math.max(1, Math.floor(Number(config?.brain?.ladder?.maxTierSwitchesPerHour ?? 6)));

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((10 * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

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
      if (b.dead && !checkedDead.has(b.id)) {
        checkedDead.add(b.id);
        const cause = b.deathCause || 'unknown';
        deaths.push(`${b.id}:${cause}@D${clock.getTime().day}`);
        if (cause === 'starvation' || cause === 'dehydration') starveDeathIds.push(b.id);
      }
    }
  }

  const allBots = bots.getBots();
  const alive = allBots.filter((b) => !b.dead).length;
  let worstBot = allBots[0]?.id || 'bot1'; let worstHour = 0; let worstSw = 0;
  const badSwBots = new Set();
  for (const b of allBots) {
    for (const [hKey, cnt] of Object.entries(bots.getBotTierSwitches(b.id))) {
      if (cnt > worstSw) { worstSw = cnt; worstBot = b.id; worstHour = Number(hKey); }
      if (cnt > maxSwPerHour) badSwBots.add(b.id);
    }
  }

  const zStats = zombies.getStats();
  const killed = zombies.getZombies().filter((z) => z.dead).length;
  const donePerBot = allBots.map((b) => {
    const ps = bots.getBotProjects(b.id);
    const doneCount = ps ? ps.rows.filter((r) => r.status === 'done').length : 0;
    return `${b.id}:${doneCount}`;
  }).join(',');

  const pass = starveDeathIds.length === 0 && worstSw <= maxSwPerHour;
  const details = `10d waves ON: alive=${alive}/${allBots.length} deaths=[${deaths.join(',') || 'none'}] waves=${zStats.wavesSpawned} kills=${killed} worstSw=${worstBot}@h${worstHour}(${worstSw}/${maxSwPerHour}) projDone=[${donePerBot}]`;
  if (pass) return { pass, details };

  const focusBotIds = starveDeathIds.length ? starveDeathIds.slice(0, 2) : (badSwBots.size ? [...badSwBots].slice(0, 2) : [worstBot]);
  return {
    pass,
    details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-63', details, world, bots: allBots, zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotSwitchJournal: (id) => bots.getBotSwitchJournal(id),
      getBotProjects: (id) => bots.getBotProjects(id), botLog: bots.botLog,
      focusBotIds,
      extraLines: [
        `waves: ${zStats.wavesSpawned} | zKilled=${killed} | zAlive=${zStats.alive}`,
        `worstSwitches: ${worstBot}@h${worstHour} (${worstSw}/${maxSwPerHour})`,
      ],
    }),
  };
}

