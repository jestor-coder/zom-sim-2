// === WORLD_CHECK_L3_AGENCY ===
// Light World Check tests for v2.L3.20.42 (WC-L3-195..199):
// - WC-L3-195: AI <project>:<place> used by engine, Day-1 army excluded, bad/unknown places fall back, live prompt facts neutral & <1900 chars
// - WC-L3-196: Urgent rethink lane fires once per edge, bypasses reflex hold, overwrites routine (never vice versa), routine keeps 2h cooldown
// - WC-L3-197: Risk stance shifts disengage fleeHp in AI mode only (55/35/20), one-way disengage, fallback stays frozen at 35
// - WC-L3-198: Abandon-avoid records temporary avoid on abandoned non-home place so bot does not walk straight back in
// - WC-L3-199: Squad raids rally -> travel (timeout + ~8m leash) -> raid (same targetPlace), free drop-out notifies squadmates, snapshot round-trip
// Works with mock AI and with AI off (zero live API calls). Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { equipBest } from '../bots/equip.js';
import { isAvoided } from '../bots/avoidList.js';
import { validateProjectPlanReply } from '../ai/goals.js';
import { buildProjectPlanPrompt } from '../ai/prompt.js';
import { createAiController } from '../ai/aiController.js';
import { pickProjectGoal } from '../bots/projects.js';
import { pickTier1Danger } from '../bots/goalLadder.js';
import { resolveEffectiveFleeHp, isArmyPlaceName } from '../bots/aiPlaceTarget.js';
import { makeL3Sandbox, makeFakeClockAndTimers } from './worldCheckL3Step2Heavy.js';
import { createMockAiRig, BANNED_PROMPT_RE } from './mockAiHelper.js';

const FORBIDDEN_PROMPT_RE = /\b(?:you should|should|must|urgent|critical|dangerous|important|hurry)\b/i;

function pickSampleBuildings(world) {
  const bldgs = (world?.objectsWith?.(TAGS.BUILDING) || []).filter((b) =>
    b && b.id && !b.tags?.includes(TAGS.HOME_BASE) && b.props?.locked !== true && !isArmyPlaceName(b.id) &&
    (b.props?.doors || []).some((d) => d && !d.locked && d.insideTile)
  );
  const byId = (id) => bldgs.find((b) => b.id === id) || null;
  const foodB = byId('grocery') || bldgs[0] || null;
  const altB = byId('hardware_store') || bldgs.find((b) => b.id !== foodB?.id) || foodB;
  const raidB = byId('police_station') || bldgs.find((b) => b.id !== foodB?.id && b.id !== altB?.id) || altB || foodB;
  return { foodB, altB, raidB };
}

// === WC-L3-195: AI PLACE PICKING + DAY-1 ARMY EXCLUSION + CLEAN FALLBACK + LIVE PROMPT FACTS ===
export function checkL3AiPlacePickAndLiveFacts(options = {}) {
  const sb = makeL3Sandbox(options, 1495);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const brain = bots.getBotBrain(bot.id);
  const { foodB, raidB } = pickSampleBuildings(world);
  if (!foodB || !raidB) return { pass: false, details: 'missing sample buildings' };

  bot.hp = 85; bot.hunger = 80; bot.thirst = 80; bot.energy = 90;
  if (bot.hasItem('food', 1)) bot.removeItem('food', 1);

  // 1. Valid <project>:<place> parses; Day-1 army excluded; bad place parses cleanly
  const chkGood = validateProjectPlanReply(JSON.stringify({ plan: [`foodStock:${foodB.id}`, `raid_police:${raidB.id}`], stance: 'cautious', note: 'hit target' }), 4, null, 2);
  const chkArmyD1 = validateProjectPlanReply('{"plan":["raid_army:army_armoury"],"note":"army"}', 4, null, 1);
  const chkArmySubD1 = validateProjectPlanReply('{"plan":["gearUpgrade:army_armoury"],"note":"army"}', 4, null, 1);
  const chkBadPlace = validateProjectPlanReply('{"plan":["foodStock:nowhere_mall_xyz"],"note":"bad place"}', 4, null, 2);

  clock.setTime({ day: 2, hour: 9, minute: 0 });
  brain.setAiProjectPlan([`foodStock:${foodB.id}`], 2, 'go food', { stance: 'normal', world, body: bot, config });
  const curTile = bot.getTile(world);
  const pickedFood = pickProjectGoal({
    body: bot, world, curTile, state: brain.serialize(), config,
    isBlacklisted: () => false, botLog: bots.botLog, indoors: null, indoorsBldgId: null,
    inShelterWin: false, isNight: false, isDaytime: true, visitedSet: new Set(),
  });
  const engineUsedPlace = Boolean(pickedFood && pickedFood.targetId === foodB.id && pickedFood.aiPickedPlace === foodB.id);

  // 2. Bad/unknown place falls back cleanly (never stalls on nonexistent place)
  brain.setAiProjectPlan(['foodStock:nowhere_mall_xyz'], 2, 'fallback test', { world, body: bot, config });
  const pickedFallback = pickProjectGoal({
    body: bot, world, curTile, state: brain.serialize(), config,
    isBlacklisted: () => false, botLog: bots.botLog, indoors: null, indoorsBldgId: null,
    inShelterWin: false, isNight: false, isDaytime: true, visitedSet: new Set(),
  });
  const badPlaceFellBack = Boolean(pickedFallback && pickedFallback.targetId !== 'nowhere_mall_xyz');

  // 3. Live facts present in prompt, zero banned/forbidden words, D22 length < 1900
  clock.setTime({ day: 22, hour: 6, minute: 15 });
  const bs = brain.serialize();
  bs.gameTimeSec = 21 * 86400 + 6 * 3600 + 900;
  bs.hpHistory = [{ sec: 21 * 86400 + 5 * 3600 + 2700, hp: 100 }];
  const prompt = buildProjectPlanPrompt({ body: bot, world, clock, brainState: bs, config, bots: list, squadFact: 'none' }, null);
  const factsOk = prompt.includes('NOW: task=') && prompt.includes('hp_loss_30m=15') && prompt.includes('dark_in=') &&
    prompt.includes('walk_home=') && prompt.includes('ZOMBIES & PLACES: here_now=') &&
    prompt.includes('NEARBY & SQUAD:') && prompt.includes('STANCE (now=');
  const neutralOk = !BANNED_PROMPT_RE.test(prompt) && !FORBIDDEN_PROMPT_RE.test(prompt) && prompt.length < 1900;

  const pass = chkGood.ok && chkGood.stance === 'cautious' && !chkArmyD1.ok && !chkArmySubD1.ok && chkBadPlace.ok && engineUsedPlace && badPlaceFellBack && factsOk && neutralOk;
  return {
    pass,
    details: `parse=${chkGood.ok} noArmyD1=${!chkArmyD1.ok && !chkArmySubD1.ok} engine=${pickedFood?.targetId} fb=${badPlaceFellBack} facts=${factsOk} neutral=${neutralOk} len=${prompt.length}`,
  };
}

// === WC-L3-196: URGENT RETHINK LANE (EDGE-TRIGGERED, OVERWRITES ROUTINE, BYPASSES REFLEX) ===
export function checkL3UrgentRethinkLane(options = {}) {
  const sb = makeL3Sandbox(options, 1496);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  bot.hp = 100; bot.hunger = 90; bot.thirst = 90; bot.energy = 90;
  const fc = makeFakeClockAndTimers();
  const rig = createMockAiRig({ bots: ['bot1'], policy: () => '{"plan":["secureHome"],"stance":"cautious","note":"regroup"}' });
  const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  // 0. Clear dawn plan cleanly on Day 2 at 100 HP so subsequent calls are purely from urgent triggers
  clock.setTime({ day: 2, hour: 9, minute: 0 });
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 3000, zombies: [] });
  fc.advance(25000);

  // 1. Queue precedence: urgent overwrites routine; routine NEVER overwrites urgent
  ctrl.notifyBigEvent('need_low', 'bot1', 'water 0.5d', { priority: 'routine' });
  const p1 = ctrl.getPendingEvent('bot1');
  ctrl.notifyBigEvent('squad_bail', 'bot1', 'mate left squad', { priority: 'urgent' });
  const p2 = ctrl.getPendingEvent('bot1');
  ctrl.notifyBigEvent('key_item', 'bot1', 'guns 0->1', { priority: 'routine' });
  const p3 = ctrl.getPendingEvent('bot1');
  const queueRulesOk = p1?.event === 'need_low' && p2?.event === 'squad_bail' && p2?.priority === 'urgent' && p3?.event === 'squad_bail';

  // Flush the queued squad_bail call first with a threat nearby (proves urgent bypasses reflex hold!)
  const zNear = createZombieBody({ id: 'z_u196', x: bot.x + 8, z: bot.z, state: 'CHASE', targetId: bot.id, config });
  bot.memory.seed({ id: zNear.id, kind: 'zombie', x: zNear.x, z: zNear.z, state: 'CHASE', seenAt: 3540 });
  clock.setTime({ day: 2, hour: 9, minute: 59 });
  const callsBeforeBail = rig.getCalls().length;
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 3540, zombies: [zNear] });
  const bailBypassedReflex = rig.getCalls().length === callsBeforeBail + 1;

  // 2. Edge-triggered HP bands (~60 and ~35): each fires ONCE per crossing even with threat nearby
  fc.advance(5000);
  bot.hp = 58;
  clock.setTime({ day: 2, hour: 10, minute: 0 });
  const c0 = rig.getCalls().length;
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 3600, zombies: [zNear] });
  const c1 = rig.getCalls().length;
  // Next game minute, still 58 HP -> must NOT re-fire
  fc.advance(5000);
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 3660, zombies: [zNear] });
  const c2 = rig.getCalls().length;
  // Drop past 35 (stay >= 30 so tactical infected_or_injured does not intercept) -> fires hp_band_35 once
  bot.hp = 32;
  fc.advance(5000);
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 3720, zombies: [zNear] });
  const c3 = rig.getCalls().length;
  // Next minute still 32 HP -> must NOT re-fire
  fc.advance(5000);
  ctrl.update({ bots: [bot], botManager: bots, world, clock, gameTimeSec: 3780, zombies: [zNear] });
  const c4 = rig.getCalls().length;

  const edgeOk = (c1 === c0 + 1) && (c2 === c1) && (c3 === c2 + 1) && (c4 === c3);
  const pass = queueRulesOk && bailBypassedReflex && edgeOk;
  return { pass, details: `queue=${queueRulesOk} bypass=${bailBypassedReflex} edges=${c0}->${c1}->${c2}->${c3}->${c4}` };
}

// === WC-L3-197: RISK STANCE (AI-ONLY DISENGAGE HP + ONE-WAY DISENGAGE; FALLBACK FROZEN AT 35) ===
export function checkL3RiskStanceAndFallbackFrozen(options = {}) {
  const sb = makeL3Sandbox(options, 1497);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const brain = bots.getBotBrain(bot.id);
  bot.addItem('fire_axe', 1); equipBest(bot, config);
  const cfg = { fleeHp: 35, fightDistM: 12, fleeDistM: 20, maxZombiesToFight: 3, meleeFightMaxZombies: 2, gunFightMaxZombies: 6, fightMinWeaponValue: 2, escapeDoorThreatM: 4.5, escapeMinAwayM: 2, barricadeWood: 2, ladder: { gunCloseKeepFightM: 3.5 } };

  // 1. Fallback (AI off): even if riskStance were set, disengage HP stays frozen at 35
  const fbState = brain.serialize();
  fbState.projects.planSource = 'fallback';
  fbState.projects.riskStance = 'cautious';
  const fbHp = resolveEffectiveFleeHp(fbState, cfg, config);

  // 2. AI mode: cautious=55, normal=35, bold=20
  brain.setAiProjectPlan(['localWeapon'], 2, 'cautious test', { stance: 'cautious', world, body: bot, config });
  const sCautious = brain.serialize();
  const cHp = resolveEffectiveFleeHp(sCautious, cfg, config);
  brain.setAiProjectPlan(['localWeapon'], 2, 'bold test', { stance: 'bold', world, body: bot, config });
  const bHp = resolveEffectiveFleeHp(brain.serialize(), cfg, config);

  // 3. One-way disengage in AI cautious mode: at 50 HP (< 55), bot disengages (not fight),
  //    and even if HP ticks up to 58 mid-retreat, disengagingFromCombat prevents turning back to fight
  const z = createZombieBody({ id: 'z_st197', x: bot.x + 4, z: bot.z, state: 'CHASE', targetId: bot.id, config });
  const threat = { id: z.id, x: z.x, z: z.z, dist: 4, state: 'CHASE' };
  const makeCtx = (st, hp) => {
    bot.hp = hp;
    return {
      body: bot, world, curTile: bot.getTile(world), cfg, lc: cfg.ladder, state: st,
      isBlacklisted: () => false, config, indoors: null, indoorsClosed: false, indoorsBldgId: null,
      danger: { inDanger: true, threat, nearbyZombies: [threat], bite: false },
      armed: true, usefulWeapon: true, gunArmed: false, gunRangeM: 0, beingBitten: false, isDaytime: true,
    };
  };
  const g50 = pickTier1Danger(makeCtx(sCautious, 50));
  const disengagedAt50 = Boolean(g50 && g50.name !== 'fight' && sCautious.disengagingFromCombat === true);
  const g58 = pickTier1Danger(makeCtx(sCautious, 58));
  const staysDisengaged = Boolean(g58 && g58.name !== 'fight');

  // Fallback at 50 HP still fights (> 35)
  const gFb50 = pickTier1Danger(makeCtx(fbState, 50));
  const fallbackStillFightsAt50 = Boolean(gFb50 && gFb50.name === 'fight');

  const pass = fbHp === 35 && cHp === 55 && bHp === 20 && disengagedAt50 && staysDisengaged && fallbackStillFightsAt50;
  return { pass, details: `fb=${fbHp} cautious=${cHp} bold=${bHp} dis50=${disengagedAt50} oneWay=${staysDisengaged} fbFight50=${fallbackStillFightsAt50}` };
}

// === WC-L3-198: ABANDON-AVOID ON AI PLAN SWITCH ===
export function checkL3AbandonAvoid(options = {}) {
  const sb = makeL3Sandbox(options, 1498);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const brain = bots.getBotBrain(bot.id);
  const { foodB, altB } = pickSampleBuildings(world);
  if (!foodB || !altB || foodB.id === altB.id) return { pass: false, details: 'need 2 sample buildings' };
  clock.setTime({ day: 2, hour: 10, minute: 0 });

  // Bot starts AI plan targeting foodB, then AI switches away to altB -> foodB is temporarily avoided
  brain.setAiProjectPlan([`foodStock:${foodB.id}`], 2, 'go first', { world, body: bot, config });
  brain.setAiProjectPlan([`weapon:${altB.id}`], 2, 'abandon first', { world, body: bot, config });
  const stAfter = brain.serialize();
  const firstAvoided = isAvoided(stAfter, foodB.id, stAfter.gameTimeSec);

  // Re-confirming altB must NOT avoid altB
  brain.setAiProjectPlan([`weapon:${altB.id}`], 2, 'stay alt', { world, body: bot, config });
  const altNotAvoided = !isAvoided(brain.serialize(), altB.id, stAfter.gameTimeSec);

  const pass = firstAvoided && altNotAvoided;
  return { pass, details: `abandoned(${foodB.id})=${firstAvoided} kept(${altB.id})=${altNotAvoided}` };
}

// === WC-L3-199: SQUAD RAIDS (RALLY -> TRAVEL -> RAID, FREE DROP-OUT, SNAPSHOT ROUND-TRIP) ===
export function checkL3SquadRaidsLifecycle(options = {}) {
  const sb = makeL3Sandbox(options, 1499);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const [b1, b2] = list;
  const social = bots.getSocialSystem();
  const squads = social?.getSubsystems?.()?.squads;
  const { raidB } = pickSampleBuildings(world);
  if (!squads || !raidB) return { pass: false, details: 'squads or raid building missing' };

  clock.setTime({ day: 2, hour: 9, minute: 0 });
  const sq = squads.createSquad({
    targetPlace: raidB.id, projectId: 'raid_police',
    members: [b1.id, b2.id], proposer: b1, bots: list, world, gameTimeSec: 1000,
  });
  const createdOk = Boolean(sq && sq.phase === 'rally' && sq.targetPlace === raidB.id && sq.members.length === 2);

  // 1. Rally timeout advances rally -> travel
  squads.tick(1000 + sq.rallyTimeoutSec + 10, { bots: list, botManager: bots, world });
  const travelPhaseOk = squads.getSquadForBot(b1.id)?.phase === 'travel';

  // 2. Travel loose leash (~8m): leader > 8m ahead of trailer pauses briefly
  if (raidB.pose) {
    b1.x = raidB.pose.x - 14; b1.z = raidB.pose.z;
    b2.x = raidB.pose.x - 28; b2.z = raidB.pose.z;
  }
  const leadStep = squads.getSquadStepForBot(b1, world, b1.getTile(world), bots.getBotBrain(b1.id).serialize(), config, () => false, list);
  const leashWaitsOk = Boolean(leadStep && leadStep.plan === 'squad_wait' && leadStep.need === 'squad_leash');

  // 3. Snapshot round-trip preserves active squad (works with AI off too)
  const snap = bots.getSnapshot();
  const sb2 = makeL3Sandbox(options, 1499);
  sb2.bots.loadSnapshot(snap);
  const restoredSq = sb2.bots.getSocialSystem()?.getSubsystems?.()?.squads?.getSquadForBot(b1.id);
  const snapOk = Boolean(restoredSq && restoredSq.targetPlace === raidB.id && restoredSq.phase === 'travel' && restoredSq.members.length === 2);

  // 4. Arrival transitions travel -> raid (both target same building independently)
  if (raidB.pose) { b1.x = raidB.pose.x; b1.z = raidB.pose.z; b2.x = raidB.pose.x + 2; b2.z = raidB.pose.z; }
  squads.tick(3000, { bots: list, botManager: bots, world });
  const raidPhaseOk = squads.getSquadForBot(b1.id)?.phase === 'raid' && squads.getSquadForBot(b2.id)?.targetPlace === raidB.id;

  // 5. Free drop-out: b1's AI switches away -> b1 dropped, squadmate notified via urgent squad_bail
  const fc = makeFakeClockAndTimers();
  const rig = createMockAiRig({ bots: ['bot1', 'bot2'] });
  const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  social.setAiController(ctrl);
  social.onBotAiPlanChanged(b1.id, ['secureHome'], { bots: list, world, gameTimeSec: 3100 });
  const bailEv = ctrl.getPendingEvent(b2.id);
  const bailOk = !squads.getSquadForBot(b1.id) && bailEv?.event === 'squad_bail' && bailEv?.priority === 'urgent';

  const pass = createdOk && travelPhaseOk && leashWaitsOk && snapOk && raidPhaseOk && bailOk;
  return { pass, details: `create=${createdOk} travel=${travelPhaseOk} leash=${leashWaitsOk} snap=${snapOk} raid=${raidPhaseOk} bail=${bailOk}` };
}

export function runL3AgencyChecks(results, runCheck, options = {}) {
  results.push(runCheck('WC-L3-195', 'L3: AI <project>:<place> pick, Day-1 army excluded, bad place fallback & neutral live prompt facts', () => checkL3AiPlacePickAndLiveFacts(options)));
  results.push(runCheck('WC-L3-196', 'L3: urgent rethink lane fires once per edge, bypasses reflex & overwrites routine (not vice versa)', () => checkL3UrgentRethinkLane(options)));
  results.push(runCheck('WC-L3-197', 'L3: risk stance shifts disengage fleeHp in AI mode only (55/35/20), one-way disengage, fallback frozen at 35', () => checkL3RiskStanceAndFallbackFrozen(options)));
  results.push(runCheck('WC-L3-198', 'L3: abandon-avoid records temporary avoid on abandoned non-home place', () => checkL3AbandonAvoid(options)));
  results.push(runCheck('WC-L3-199', 'L3: squad raids rally -> travel (leash) -> raid, free drop-out & snapshot round-trip', () => checkL3SquadRaidsLifecycle(options)));
}
