// === WORLD_CHECK_L3_BRAIN ===
// Pure Layer 3 Project Brain + Night Waves light checks (WC-L3-56..61, WC-L3-64)
// and registration of HEAVY WC-L3-62 & WC-L3-63. Zero network, Three.js, DOM, window.

import { TAGS, computePerimeterLayout } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { equipBest } from '../bots/equip.js';
import { attack } from '../bots/combat.js';
import { seedLocalTownKnowledge } from '../bots/placeRep.js';
import { evaluateProjects, measureHomeSecurity, updateProjectPlanning, getProgressPhase } from '../bots/projects.js';
import { planWave } from '../zombies/waves.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createAiController } from '../ai/aiController.js';
import { makeL3Sandbox, makeFakeKey, makeFakeClockAndTimers, makeMockResp } from './worldCheckL3Step2Heavy.js';
import { checkL3BrainFiveDayBase, checkL3BrainTenDayWaves } from './worldCheckL3BrainHeavy.js';

export { checkL3BrainFiveDayBase, checkL3BrainTenDayWaves };

function getHomeDoorOutside(world) {
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const tile = door?.props?.outsideTile || (home ? world.getEntranceTile(home) : null);
  return { home, door, pos: tile ? world.tileToWorldCenter(tile.tx, tile.tz) : null };
}

// === WC-L3-56: PROJECT PROGRESS MEASURED FROM WORLD STATE & REOPENS WHEN UNDONE ===
export function checkL3ProjectWorldProgress(options = {}) {
  const sb = makeL3Sandbox(options, 1356);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;
  const { home, pos } = getHomeDoorOutside(world);
  if (!home || !pos) return { pass: false, details: 'missing home' };

  const bot = createBotBody({ id: 'b_p56', x: pos.x, z: pos.z, hp: 100, hunger: 80, thirst: 80, energy: 90, config });
  seedLocalTownKnowledge(bot, world, config);

  const s0 = measureHomeSecurity(world, home, config);
  const ev0 = evaluateProjects(bot, world, { gameTimeSec: 0, visited: [] }, config);
  const w0 = ev0.byId.get('weapon').progress();
  const fDays0 = ev0.forecast.foodDays;

  // Add 1 fence segment & barricade 1 window -> progress rises
  const lay = computePerimeterLayout(world, home.id);
  const fSlot = lay.fences.find((pt) => world.isWalkable(pt.tx, pt.tz));
  if (fSlot) world.addFenceSegment({ tx: fSlot.tx, tz: fSlot.tz, facing: fSlot.facing, material: 'wood', hp: 60, buildingId: home.id }, { silent: true });
  const winId = home.props?.windowIds?.[0];
  if (winId) world.barricade(winId, { silent: true });
  const s1 = measureHomeSecurity(world, home, config);

  // Break the window barricade -> progress drops & project reopens
  if (winId) world.breakObject(winId, { silent: true });
  const s2 = measureHomeSecurity(world, home, config);

  bot.addItem('bat', 1); bot.addItem('food', 3); bot.addItem('water_bottle', 2); equipBest(bot, config);
  const ev1 = evaluateProjects(bot, world, { gameTimeSec: 0, visited: [] }, config);
  const w1 = ev1.byId.get('weapon').progress();
  const fDays1 = ev1.forecast.foodDays;

  const pass = s1.fenceBuilt === s0.fenceBuilt + 1 && s1.progress > s0.progress && s2.progress < s1.progress &&
    !ev1.byId.get('secureHome').done && w1 > w0 && fDays1 > fDays0;
  return {
    pass,
    details: pass
      ? `secureHome ${(s0.progress * 100).toFixed(0)}%->${(s1.progress * 100).toFixed(0)}%->${(s2.progress * 100).toFixed(0)}% (reopened); wpn ${w0}->${w1}; food ${fDays0}d->${fDays1}d`
      : `s=${s0.progress.toFixed(2)}/${s1.progress.toFixed(2)}/${s2.progress.toFixed(2)} w=${w0}/${w1} f=${fDays0}/${fDays1}`,
  };
}

// === WC-L3-57: INTERRUPTED PROJECT PAUSES ON T1 AND RESUMES AFTER DANGER CLEARS ===
export function checkL3ProjectPauseAndResume(options = {}) {
  const sb = makeL3Sandbox(options, 1357);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const { home, pos } = getHomeDoorOutside(world);
  const tree = world.objectsWith(TAGS.CHOPPABLE).find((t) => t.props?.alive !== false && t.interactionPoints?.chop);
  if (!home || !pos || !tree) return { pass: false, details: 'missing home or tree' };

  const bot = createBotBody({ id: 'b_p57', x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config });
  bot.addItem('fire_axe', 1); equipBest(bot, config);
  seedLocalTownKnowledge(bot, world, config);
  bot.memory.seed({ id: tree.id, kind: 'tree', x: tree.pose.x, z: tree.pose.z, state: 'intact', seenAt: 0 });
  const br = createNeedsBrain(0);

  // 1. Calm T5 tick -> starts secureHome
  br.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const activeBefore = br.getProjectsState().activeId;

  // 2. Fresh zombie appears -> T1 preempts & pauses secureHome
  const z = createZombieBody({ id: 'z_p57', x: bot.x + 5, z: bot.z, config });
  bot.memory.seed({ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 30 });
  br.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 36, gameSec: 18, zombies: [z] });
  const t1Hit = br.getGoal()?.tier === 1;
  const pausedDuring = br.getProjectsState().pausedId;

  // 3. Danger clears (> dangerClearSec + fleeCalmSec) -> same project resumes
  bot.memory.update(z.id, null);
  bot.fear = 0;
  const clearAt = 36 + Number(config?.brain?.fleeCalmSec ?? 600) + 120;
  br.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: clearAt, gameSec: 18 });
  const resumedId = br.getProjectsState().activeId;
  const resumedGoal = br.getGoal();

  const pass = activeBefore === 'secureHome' && t1Hit && pausedDuring === 'secureHome' && resumedId === 'secureHome' && resumedGoal?.tier === 5;
  return {
    pass,
    details: pass
      ? `active=${activeBefore} -> T1 paused=${pausedDuring} -> resumed=${resumedId}(${resumedGoal.name})`
      : `before=${activeBefore} t1=${t1Hit} paused=${pausedDuring} resumed=${resumedId}/${resumedGoal?.tier}`,
  };
}

// === WC-L3-58: WOOD GATHERING CONTINUES PAST woodTarget UNTIL PROJECT NEED COVERED ===
export function checkL3ProjectWoodBatching(options = {}) {
  const sb = makeL3Sandbox(options, 1358);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const { home, pos } = getHomeDoorOutside(world);
  const tree = world.objectsWith(TAGS.CHOPPABLE).find((t) => t.props?.alive !== false && t.interactionPoints?.chop);
  if (!home || !pos || !tree) return { pass: false, details: 'missing home or tree' };

  // Barricade home windows so secureHome moves directly to wood + fence steps
  for (const wid of (home.props?.windowIds || [])) world.barricade(wid, { silent: true });

  const woodTarget = Number(config?.brain?.woodTarget ?? 6);
  const batchTarget = Number(config?.projects?.woodBatchTarget ?? 10);

  // 1. Carrying wood > woodTarget (7) but < batchTarget (10) -> still picks gatherWood
  const b1 = createBotBody({ id: 'b_w58a', x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config });
  b1.addItem('fire_axe', 1); equipBest(b1, config);
  seedLocalTownKnowledge(b1, world, config);
  b1.memory.seed({ id: tree.id, kind: 'tree', x: tree.pose.x, z: tree.pose.z, state: 'intact', seenAt: 0 });
  b1.addItem('wood', woodTarget + 1);
  const br1 = createNeedsBrain(0);
  br1.tick(b1, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const g1 = br1.getLastPick();
  const stillChops = Boolean(g1 && g1.name === 'gatherWood');

  // 2. Carrying wood >= batchTarget (10) -> stops chopping and picks buildFence
  const b2 = createBotBody({ id: 'b_w58b', x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 95, energy: 95, fear: 0, config });
  b2.addItem('fire_axe', 1); equipBest(b2, config);
  seedLocalTownKnowledge(b2, world, config);
  b2.memory.seed({ id: tree.id, kind: 'tree', x: tree.pose.x, z: tree.pose.z, state: 'intact', seenAt: 0 });
  b2.addItem('wood', batchTarget);
  const br2 = createNeedsBrain(1);
  br2.tick(b2, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const g2 = br2.getLastPick();
  const buildsNow = Boolean(g2 && g2.name === 'buildFence');

  const pass = stillChops && buildsNow;
  return {
    pass,
    details: pass
      ? `wood=${woodTarget + 1}(>${woodTarget})->gatherWood; wood=${batchTarget}->buildFence`
      : `w${woodTarget + 1}=${g1?.name}/${g1?.plan} w${batchTarget}=${g2?.name}/${g2?.plan}`,
  };
}

// === WC-L3-59: PROGRESS PHASE FOLLOWS BASE STATE, NOT CALENDAR DAY ===
export function checkL3ProgressPhaseNotDay(options = {}) {
  const sb = makeL3Sandbox(options, 1359);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, clock, config } = sb;
  const { home, pos } = getHomeDoorOutside(world);
  if (!home || !pos) return { pass: false, details: 'missing home' };

  // Day 4 with UNSECURED home -> secureHome is top project for BOTH armed and unarmed bots
  clock.setTime({ day: 4, hour: 10, minute: 0 });
  const mk = (id, armed) => {
    const b = createBotBody({ id, x: pos.x, z: pos.z, hp: 100, hunger: 95, thirst: 95, energy: 95, config });
    seedLocalTownKnowledge(b, world, config);
    if (armed) { b.addItem('fire_axe', 1); equipBest(b, config); }
    return b;
  };
  const bArm = mk('b_59a', true);
  const bUn = mk('b_59u', false);
  const topOf = (b) => {
    const ev = evaluateProjects(b, world, { gameTimeSec: world.getGameTimeSec(), visited: [] }, config);
    const top = [...ev.list].filter((p) => !p.done && p.id !== 'explore').sort((a, c) => c.score - a.score)[0];
    return { phase: getProgressPhase(b, world, config, ev.forecast), topId: top?.id || null };
  };
  const d4Arm = topOf(bArm);
  const d4Un = topOf(bUn);

  // Day 1 with SECURED home -> secureHome is NOT top project
  clock.setTime({ day: 1, hour: 10, minute: 0 });
  for (const wid of (home.props?.windowIds || [])) world.barricade(wid, { silent: true });
  const lay = computePerimeterLayout(world, home.id);
  for (const pt of [...lay.fences, ...lay.gates]) {
    if (world.isWalkable(pt.tx, pt.tz)) world.addFenceSegment({ tx: pt.tx, tz: pt.tz, facing: pt.facing, material: 'wood', hp: 60, buildingId: home.id, isGate: Boolean(pt.isGate) }, { silent: true });
  }
  const d1Sec = topOf(bArm);

  const pass = d4Arm.phase === 'secureHome' && d4Arm.topId === 'secureHome' &&
    d4Un.phase === 'secureHome' && d4Un.topId === 'secureHome' &&
    d1Sec.phase !== 'secureHome' && d1Sec.topId !== 'secureHome';
  return {
    pass,
    details: pass
      ? `D4 unsecured->${d4Arm.topId}(armed) & ${d4Un.topId}(unarmed); D1 secured->${d1Sec.topId}(phase=${d1Sec.phase})`
      : `d4a=${d4Arm.phase}/${d4Arm.topId} d4u=${d4Un.phase}/${d4Un.topId} d1s=${d1Sec.phase}/${d1Sec.topId}`,
  };
}

// === WC-L3-60: NIGHT WAVES RULES (NIGHT >= 3, ALIVE <= 2, WEEK SIZE, CAP 12, NO DOUBLE-SPAWN) ===
export function checkL3NightWavesRules(options = {}) {
  const sb = makeL3Sandbox({ ...options, wavesEnabled: true }, 1360, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, zombies, clock, config } = sb;

  const wCfg = { ...(config?.waves || {}), enabled: true };
  const noPre = planWave(2, 20, 0, wCfg) === null;
  const noThreeAlive = planWave(3, 20, 3, wCfg) === null;
  const wk1 = planWave(3, 20, 2, wCfg)?.size === 3;
  const wk2 = planWave(10, 20, 0, wCfg)?.size === 4;
  const wk3 = planWave(17, 20, 1, wCfg)?.size === 5;
  const wk4 = planWave(24, 20, 0, wCfg)?.size === 6;
  const capOk = planWave(24, 20, 11, { ...wCfg, maxAliveToSpawn: 12, maxAlive: 12 })?.size === 1;

  // Live manager check: kill all 6 initial zombies, advance to Night 3 20:00, update twice -> spawns 3 ONCE
  const sList = bots.spawn();
  const zInit = zombies.spawn(sList);
  for (const z of zInit) { z.hp = 0; z.dead = true; z.state = 'DEAD'; }
  clock.setTime({ day: 3, hour: 20, minute: 0 });
  zombies.update(0.05, sList);
  const afterFirst = zombies.getZombies().filter((z) => !z.dead).length;
  zombies.update(0.05, sList);
  const afterSecond = zombies.getZombies().filter((z) => !z.dead).length;
  const waveLogged = bots.botLog.getEntries().some((e) => e.action === 'wave' && e.line.includes('[wave] night 3: spawned 3 (alive before 0)'));

  const pass = noPre && noThreeAlive && wk1 && wk2 && wk3 && wk4 && capOk && afterFirst === 3 && afterSecond === 3 && waveLogged;
  return {
    pass,
    details: pass
      ? 'no<N3, no@3alive, sizes [3,4,5,6], cap=12, N3 spawned 3 once & logged'
      : `pre=${noPre} a3=${noThreeAlive} wk=${wk1}/${wk2}/${wk3}/${wk4} cap=${capOk} live=${afterFirst}/${afterSecond} log=${waveLogged}`,
  };
}

// === WC-L3-61: [plan] & [review] EXACT FORMATS + --- Projects --- & EXTENDED --- Zombies --- ===
export function checkL3PlanReviewAndDownloadLog(options = {}) {
  const sb = makeL3Sandbox({ ...options, wavesEnabled: true }, 1361, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, rng, clock, config } = sb;

  const sList = bots.spawn();
  const zList = zombies.spawn(sList);
  const bot = sList[0];
  const brain = bots.getBotBrain(bot.id);

  // Dawn D5 plan + Dusk D5 review
  clock.setTime({ day: 5, hour: 7, minute: 0 });
  const st = { gameTimeSec: world.getGameTimeSec(), visited: [] };
  updateProjectPlanning(bot, world, st, bots.botLog, config, { force: true });
  clock.setTime({ day: 5, hour: 19, minute: 0 });
  st.gameTimeSec = world.getGameTimeSec();
  updateProjectPlanning(bot, world, st, bots.botLog, config, { force: true });

  // Record first threat + kill zombie1 with pistol so extended --- Zombies --- has full details
  zombies.recordFirstThreat(bot.id, zList[0].id, clock.getTime(), 9.2);
  bot.addItem('pistol', 1); bot.addItem('pistol_ammo', 5); equipBest(bot, config);
  zList[0].x = bot.x + 2; zList[0].z = bot.z; zList[0].hp = 10;
  attack(bot, world, zList[0], config, { rng: { next: () => 0.01 }, botLog: bots.botLog });

  const entries = bots.botLog.getEntries();
  const planOk = entries.some((e) => /^\[plan\] bot1 D5: .+ > .+/.test(e.line));
  const reviewOk = entries.some((e) => /^\[review\] bot1 D5: \w+ \d+%->\d+%/.test(e.line));

  // Sync brain project state for Download Log
  brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: st.gameTimeSec, gameSec: 18 });
  const txt = bots.botLog.formatDownloadLog({
    version: 'v2.L3.13', seed: 1361, mapId: world.getMapInfo().id, config,
    zombieStats: zombies.getStats(),
    projectsLines: bots.getProjectsLogLines(),
  });
  const hasProjSec = txt.includes('--- Projects ---') && txt.includes('secureHome=');
  const hasZombSec = txt.includes('--- Zombies ---') && txt.includes('firstThreat:') && txt.includes('lastZombieDead:') && txt.includes('killed ') && txt.includes('bot1 (pistol)');

  const pass = planOk && reviewOk && hasProjSec && hasZombSec;
  return {
    pass,
    details: pass
      ? '[plan]/[review] exact format + --- Projects --- & extended --- Zombies --- in Download Log'
      : `plan=${planOk} rev=${reviewOk} proj=${hasProjSec} zomb=${hasZombSec}`,
  };
}

// === WC-L3-64: AI PROJECT PLAN (MOCK FETCH ONLY): APPLY AT DAWN, BAD REPLY FALLBACK, NO CALL ON CRITICAL ===
export function checkL3AiProjectPlanMock(options = {}) {
  const sb = makeL3Sandbox(options, 1364);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  const bot = list[0];
  bot.hunger = 90; bot.thirst = 90; bot.energy = 90; bot.fear = 0;
  const fc = makeFakeClockAndTimers();
  const settings = { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeKey('64'), aiBotId: 'bot1' };

  let mode = 'good';
  let calls = 0;
  const mockFetch = () => {
    calls += 1;
    if (mode === 'good') return makeMockResp({ content: '{"plan":["foodStock","secureHome","weapon"]}', promptTokens: 60, completionTokens: 15 });
    return makeMockResp({ content: '{"plan":["teleportToMars"]}', promptTokens: 60, completionTokens: 10 });
  };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  // 1. Dawn call applies valid ordered project plan
  clock.setTime({ day: 2, hour: 6, minute: 30 });
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 100 });
  const planAfterGood = bots.getBotBrain('bot1').getProjectsState().dailyPlan;
  const appliedOk = JSON.stringify(planAfterGood) === JSON.stringify(['foodStock', 'secureHome', 'weapon']);

  // 2. Bad reply on big event falls back without overwriting the valid plan
  mode = 'bad';
  ctrl.notifyBigEvent('barricade_broken');
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 300 });
  const stAfterBad = ctrl.getStats();
  const keptPlanOk = JSON.stringify(bots.getBotBrain('bot1').getProjectsState().dailyPlan) === JSON.stringify(['foodStock', 'secureHome', 'weapon']);
  const fallbackOk = stAfterBad.fallbacks === 1 && keptPlanOk;

  // 3. Critical need -> AI is NOT asked (0 extra calls)
  const callsBeforeCrit = calls;
  bot.thirst = 5;
  ctrl.notifyBigEvent('wave_arrived');
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 500 });
  const noCritCall = calls === callsBeforeCrit;

  const pass = appliedOk && fallbackOk && noCritCall;
  return {
    pass,
    details: pass
      ? 'dawn AI plan applied [foodStock,secureHome,weapon]; bad reply fell back cleanly; critical need=0 calls'
      : `applied=${appliedOk}(${planAfterGood}) fb=${fallbackOk} noCrit=${noCritCall}`,
  };
}

export function runL3BrainChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-56', 'L3: project progress measured from world state & reopens when broken', () => checkL3ProjectWorldProgress(options)));
  results.push(runCheck('WC-L3-57', 'L3: interrupted project pauses on T1 danger & resumes after clear', () => checkL3ProjectPauseAndResume(options)));
  results.push(runCheck('WC-L3-58', 'L3: wood gathering continues past woodTarget until fence need covered', () => checkL3ProjectWoodBatching(options)));
  results.push(runCheck('WC-L3-59', 'L3: progress phase follows base state, not calendar day (armed & unarmed)', () => checkL3ProgressPhaseNotDay(options)));
  results.push(runCheck('WC-L3-60', 'L3: night waves spawn from N3 when alive<=2, week sizes, cap 12, 1x/night', () => checkL3NightWavesRules(options)));
  results.push(runCheck('WC-L3-61', 'L3: [plan]/[review] formats + --- Projects --- & extended --- Zombies --- log', () => checkL3PlanReviewAndDownloadLog(options)));
  results.push(runCheck('WC-L3-62', 'L3: 5d headless (seed 1337, waves ON, AI off): safe room barricaded & >=50% fenced', () => checkL3BrainFiveDayBase(options)));
  results.push(runCheck('WC-L3-63', 'L3: 10d headless (seed 1337, waves ON, AI off): 0 starve/thirst deaths & <=6 sw/hr', () => checkL3BrainTenDayWaves(options)));
  results.push(runCheck('WC-L3-64', 'L3: AI project plan (mock fetch): applies at dawn, bad reply fallback, 0 on critical', () => checkL3AiProjectPlanMock(options)));
}
