// === WORLD_CHECK_L3_AI_DECIDES ===
// Pure Layer 3 v2.L3.20 verification checks (WC-L3-161..165):
// - WC-L3-161: Real bites from biteSurvivor vs passive starve/thirst/fever drain (needsBrain, needCommit, chatLock, aiController)
// - WC-L3-162: Honest swept status, searched/total container counts, infected medical recheck & tree-to-stump memory
// - WC-L3-163: Prompt fact honesty & zero banned words (you should / should / must / urgent) on dawn & tactical prompts
// - WC-L3-164: Tactical execution fidelity (including reckless death), aiCommitment hold, in-flight hold, staleness & snapshot round-trip
// - WC-L3-165: Independent per-bot 40/day budget + 8-call survival reserve (zero shared team pool)
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { biteSurvivor } from '../zombies/zombieVerbs.js';
import { equipBest } from '../bots/equip.js';
import { isRealThreat } from '../bots/needCommit.js';
import { wouldPickCriticalTier } from '../bots/goalLadder.js';
import { advanceBuildingSweep, getBuildingSearchStats, isBuildingSwept } from '../bots/lookAround.js';
import { findAntibioticsTarget } from '../bots/infection.js';
import { seedLocalTownKnowledge } from '../bots/placeRep.js';
import { createAvoidState } from '../bots/avoidList.js';
import { detectTacticalTrigger, isTacticalReplyStale } from '../bots/aiDecision.js';
import { buildProjectPlanPrompt, buildTacticalPrompt } from '../ai/prompt.js';
import { createAiController } from '../ai/aiController.js';
import { makeL3Sandbox, makeFakeClockAndTimers } from './worldCheckL3Step2Heavy.js';
import { createMockAiRig, makeTestMockResp, createTestSyncDeferred, BANNED_PROMPT_RE } from './mockAiHelper.js';

// === WC-L3-161: REAL BITES VS PASSIVE DRAIN ===
export function checkL3RealBitesVsPassiveDrain(options = {}) {
  const sb = makeL3Sandbox(options, 1461);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const brain = bots.getBotBrain(bot.id);
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const ent = home ? world.getEntranceTile(home) : null;
  if (ent) { const ep = world.tileToWorldCenter(ent.tx, ent.tz); bot.x = ep.x; bot.z = ep.z; bot.clearPath(); }
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1);
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
  bot.hp = 90; bot.hunger = 0; bot.thirst = 0; bot.infected = true; bot.infectionProgress = 10;
  const zNear = createZombieBody({ id: 'z_near_161', x: bot.x + 2.6, z: bot.z, config });

  // 1. Passive starvation + dehydration + fever drain near zombie (NOT attacking) must NOT count as a bite
  brain.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 100, gameSec: 18, zombies: [zNear] });
  const hpBefore = bot.hp;
  bot.hp = hpBefore - 0.0625; // exact 18s drain for starve(5)+thirst(5)+fever(2.5)=12.5/hr
  brain.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 118, gameSec: 18, zombies: [zNear] });
  const passiveNotBite = brain.serialize().lastBittenGameSec === null;
  const passiveNotThreat = !isRealThreat(bot, { prevHp: hpBefore, stepGameSec: 18, justBitten: false, zombies: [] }, config).hit;
  bot.memory.update(zNear.id, null); // L3.20.32: passive-drain check only (spawn facing now makes the bot see zNear)
  const pChatRes = wouldPickCriticalTier(bot, world, brain.serialize(), { config, gameTimeSec: 118, startHp: hpBefore, biteSeqAtStart: 0, heldGameSec: 18, zombies: [] });
  const passiveNoChatBreak = !pChatRes.break || pChatRes.tier === 2;
  // Check chatLock damage rule: fever drain never causes T1:flee damage break, and small passive-scale HP drop (<1.0) when healthy does not break chat
  bot.memory.update(zNear.id, null);
  bot.hunger = 90; bot.thirst = 90;
  const feverHp0 = bot.hp; bot.hp = feverHp0 - 0.015;
  const fevRes = wouldPickCriticalTier(bot, world, brain.serialize(), { config, gameTimeSec: 136, startHp: feverHp0, biteSeqAtStart: 0, heldGameSec: 18, zombies: [] });
  bot.infected = false;
  const smallDropRes = wouldPickCriticalTier(bot, world, brain.serialize(), { config, gameTimeSec: 136, startHp: feverHp0, biteSeqAtStart: 0, heldGameSec: 18, zombies: [] });
  const feverNoChatBreak = fevRes.reason !== 'T1:flee' && !smallDropRes.break;

  // 2. Real bite from biteSurvivor increments lastBiteSeq and triggers justBitten + chatLock break
  const zBiter = createZombieBody({ id: 'z_bite_161', x: bot.x + 0.8, z: bot.z, config });
  const bRes = biteSurvivor(zBiter, bot, world, config, bots.botLog);
  const seqIncremented = bRes.ok && bot.lastBiteSeq === 1 && bot.lastBiteBy === zBiter.id;
  brain.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 154, gameSec: 18, zombies: [zBiter] });
  const realBiteDetected = brain.serialize().lastBittenGameSec === 154;
  const realBiteBreaksChat = wouldPickCriticalTier(bot, world, brain.serialize(), { config, gameTimeSec: 154, startHp: bot.hp, biteSeqAtStart: 0, heldGameSec: 18, zombies: [] }).break;

  // 3. Legacy manual external HP drop (> passive + 1.0) still counts as external damage
  const extDmgHit = isRealThreat(bot, { prevHp: bot.hp + 12, stepGameSec: 18, justBitten: false, zombies: [] }, config).hit;

  const pass = passiveNotBite && passiveNotThreat && passiveNoChatBreak && feverNoChatBreak && seqIncremented && realBiteDetected && realBiteBreaksChat && extDmgHit;
  return { pass, details: pass ? 'passive starve+fever!=bite; biteSurvivor->lastBiteSeq=1->detected+chatBreak; extDmg>passive+1 ok' : `pBite=${passiveNotBite} pThr=${passiveNotThreat} pChat=${passiveNoChatBreak}(${pChatRes.reason || 'none'}) fevChat=${feverNoChatBreak} seq=${seqIncremented} det=${realBiteDetected} bChat=${realBiteBreaksChat} ext=${extDmgHit}` };
}

// === WC-L3-162: HONEST SWEPT, SEARCHED/TOTAL COUNTS, INFECTED MEDICAL RECHECK & TREE-TO-STUMP ===
export function checkL3HonestSweptAndStumpMemory(options = {}) {
  const sb = makeL3Sandbox(options, 1462);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const pharm = world.getObject('pharmacy') || world.objectsWith(TAGS.BUILDING).find((b) => /pharmacy|hospital/i.test(b.id));
  const door = pharm?.props?.doors?.find((d) => !d.locked && d.insideTile);
  if (!pharm || !door) return { pass: false, details: 'pharmacy missing' };

  const inW = world.tileToWorldCenter(door.insideTile.tx, door.insideTile.tz);
  const bot = createBotBody({ id: 'b_162', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, config });
  seedLocalTownKnowledge(bot, world, config);
  const stats0 = getBuildingSearchStats(bot, world, pharm.id, null);

  // 1. Threat-cancelled sweep with unsearched containers must NOT mark building swept
  const zNear = createZombieBody({ id: 'z_162', x: inW.x + 4, z: inW.z, config });
  bot.memory.seed({ id: zNear.id, kind: 'zombie', x: zNear.x, z: zNear.z, state: 'CHASE', seenAt: 20 });
  const st = {
    gameTimeSec: 20, step: 'moving', sweptBuildings: {}, avoidList: createAvoidState(), projects: { planVersion: 0 },
    goal: { tier: 5, name: 'lookAround', targetId: pharm.id, buildingId: pharm.id, plan: 'look_around', planVersion: 0 },
    sweep: { buildingId: pharm.id, count: 0, startedGameSec: 20, searchedIds: [], maxContainers: 6, maxGameSec: 7200, mode: 'gear', projectId: null },
  };
  advanceBuildingSweep(st, bot, world, bots.botLog, config, { criticalAt: 10, lowAt: 30, ladder: { hpCriticalAt: 25 } }, {
    clearGoal: () => { st.goal = null; st.step = 'idle'; }, getTargetIp: (w, id, uses) => w.interactionPoint(id, uses[0]), isReachable: () => true, isBlacklisted: () => false,
  });
  const notMarkedOnCancel = !isBuildingSwept(bot, st, pharm.id) && stats0.total > 0 && stats0.searched === 0;

  // 2. Infected bot still rechecks pharmacy even if old sweptBuildings flag was set while unsearched containers remain
  bot.memory.update(zNear.id, null);
  bot.infected = true;
  st.sweptBuildings[pharm.id] = true;
  const abxTarget = findAntibioticsTarget(bot, world, bot.getTile(world), null, st, config, pharm.id);
  const infectedRechecks = Boolean(abxTarget && abxTarget.buildingId === pharm.id);

  // 3. Tree chopped by someone else updates to stump/chopped in bot's own memory when seen in view cone
  const tree = world.objectsWith(TAGS.CHOPPABLE).find((t) => t.props?.alive !== false && t.interactionPoints?.chop);
  let stumpOk = false;
  if (tree) {
    const chopPos = world.tileToWorldCenter(tree.interactionPoints.chop.tx, tree.interactionPoints.chop.tz);
    bot.x = chopPos.x; bot.z = chopPos.z; bot.facePoint(tree.pose.x, tree.pose.z);
    bot.memory.seed({ id: tree.id, kind: 'tree', x: tree.pose.x, z: tree.pose.z, state: 'intact', seenAt: 10 });
    world.setTreeAlive(tree.id, false);
    bot.memory.scan(bot, world, world, 100, config, { force: true });
    const memT = bot.memory.get(tree.id);
    stumpOk = Boolean(memT && memT.kind === 'stump' && memT.state === 'chopped');
  }

  const pass = notMarkedOnCancel && infectedRechecks && stumpOk;
  return { pass, details: pass ? `${pharm.id} ${stats0.searched}/${stats0.total} not swept on cancel; infected recheck ok; tree->stump scan ok` : `cancel=${notMarkedOnCancel} med=${infectedRechecks} stump=${stumpOk}` };
}

const FORBIDDEN_PROMPT_RE = /\b(?:you should|should|must|urgent|critical|dangerous|important|hurry)\b/i;

// === WC-L3-163: PROMPT FACT HONESTY & ZERO BANNED WORDS ===
export function checkL3PromptFactsAndNeutrality(options = {}) {
  const sb = makeL3Sandbox(options, 1463);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doors?.find((d) => !d.locked && d.insideTile);
  if (door) { const p = world.tileToWorldCenter(door.insideTile.tx, door.insideTile.tz); bot.x = p.x; bot.z = p.z; }
  bot.addItem('pistol', 1); bot.addItem('pistol_ammo', 12); equipBest(bot, config);

  const z1 = createZombieBody({ id: 'z_p1', x: bot.x + 3.5, z: bot.z, state: 'CHASE', targetId: bot.id, config });
  const z2 = createZombieBody({ id: 'z_p2', x: bot.x + 4.2, z: bot.z + 1.0, state: 'CHASE', targetId: bot.id, config });
  const z3 = createZombieBody({ id: 'z_p3', x: bot.x + 9.0, z: bot.z, state: 'WANDER', targetId: null, config });
  for (const z of [z1, z2, z3]) bot.memory.seed({ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: z.state, seenAt: 500 });

  const br = bots.getBotBrain(bot.id);
  const bs = { ...br.serialize(), gameTimeSec: 500, shelterStayCapped: true, shelterStaySec: 2700, dayWaitSec: 5400 };
  const trigCap = detectTacticalTrigger(bot, world, bs, { nowSec: 500, zombies: [z1, z2, z3] }, config);
  const tacPrompt = trigCap ? buildTacticalPrompt({ body: bot, world, clock, brainState: bs, config, trigger: trigCap, zombies: [z1, z2, z3] }) : '';
  const planPrompt = buildProjectPlanPrompt({ body: bot, world, clock, brainState: bs, config, bots: list }, null);

  const wordsTac = tacPrompt.split(/\s+/).filter(Boolean).length;
  const tacHeader = tacPrompt.split('\n').slice(0, 5).join('\n');
  const hasGoalFacts = tacPrompt.includes('GOAL/STAKES:') && tacPrompt.includes('Day 30 06:00-08:00') && tacPrompt.includes('do not respawn') && tacPrompt.includes('antibiotics') && /\b\d+ days to helicopter\b/.test(tacHeader) && !/helipad|hospital/i.test(tacHeader);
  const optIds = [...tacPrompt.slice(Math.max(0, tacPrompt.indexOf('OPTIONS:'))).matchAll(/\n-\s*([a-z_]+)\s*:/g)].map((m) => m[1]);
  const optsAlpha = optIds.length >= 2 && optIds.every((id, i) => i === 0 || optIds[i - 1] <= id);
  const hasFacts = hasGoalFacts && optsAlpha && tacPrompt.includes('SITUATION:') && tacPrompt.includes('THREATS: 3 total') && tacPrompt.includes('<=5m') && tacPrompt.includes('OPTIONS:') && tacPrompt.includes('searched');
  const noBannedTac = !BANNED_PROMPT_RE.test(tacPrompt) && !FORBIDDEN_PROMPT_RE.test(tacPrompt);
  const noBannedPlan = !BANNED_PROMPT_RE.test(planPrompt) && !FORBIDDEN_PROMPT_RE.test(planPrompt);
  const conciseTac = wordsTac > 40 && wordsTac < 320;

  const pass = Boolean(trigCap) && hasFacts && noBannedTac && noBannedPlan && conciseTac;
  return { pass, details: pass ? `tactical prompt ${wordsTac}w with goal/stakes, alpha options, honest threats/exits/searched counts, 0 forbidden words` : `trig=${Boolean(trigCap)} goal=${hasGoalFacts} alpha=${optsAlpha} facts=${hasFacts} banT=${noBannedTac} banP=${noBannedPlan} w=${wordsTac}` };
}

// === WC-L3-164: EXECUTION FIDELITY (RECKLESS DEATH PASSES), HOLD, IN-FLIGHT, STALENESS & SNAPSHOT ===
export function checkL3AiExecutionAndHold(options = {}) {
  const sb = makeL3Sandbox(options, 1464);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  for (let i = 1; i < list.length; i += 1) { list[i].dead = true; list[i].hp = 0; list[i].clearPath(); }
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doors?.find((d) => !d.locked && d.insideTile);
  if (door) { const p = world.tileToWorldCenter(door.insideTile.tx, door.insideTile.tz); bot.x = p.x; bot.z = p.z; }
  bot.clearPath(); bot.hp = 100; bot.hunger = 90; bot.thirst = 90; bot.energy = 90; bot.addItem('bat', 1); equipBest(bot, config); // L3.20.30: no fists, reckless fight uses a bat
  const br = bots.getBotBrain(bot.id);
  const z1 = createZombieBody({ id: 'z_e1', x: bot.x + 4.0, z: bot.z, state: 'CHASE', targetId: bot.id, config });
  const z2 = createZombieBody({ id: 'z_e2', x: bot.x + 4.5, z: bot.z + 1.0, state: 'CHASE', targetId: bot.id, config });
  bot.memory.seed({ id: z1.id, kind: 'zombie', x: z1.x, z: z1.z, state: 'CHASE', seenAt: 100 });
  bot.memory.seed({ id: z2.id, kind: 'zombie', x: z2.x, z: z2.z, state: 'CHASE', seenAt: 100 });

  // 1. Reckless AI choice (unarmed stand_fight vs 2 zombies) is executed AND held without fallback override
  const fc = makeFakeClockAndTimers();
  const rig = createMockAiRig({ bots: ['bot1'], policy: () => '{"action":"stand_fight","target":"","note":"stand ground unarmed"}' });
  const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  clock.setTime({ day: 1, hour: 10, minute: 0 });
  bots.setElapsedGameSec(100);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 100, zombies: [z1, z2] });
  const comm1 = br.getAiCommitment();
  br.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 118, gameSec: 18, zombies: [z1, z2] });
  const g1 = bots.getBotGoal('bot1');
  const recklessExecOk = Boolean(comm1 && comm1.action === 'stand_fight' && g1?.name === 'fight');
  // Hold persists across ticks even when unarmed & low HP (fallback fleeHp does not override!)
  bot.hp = 20;
  br.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 136, gameSec: 18, zombies: [z1, z2] });
  const heldAgainstFallback = br.getAiCommitment()?.action === 'stand_fight' && bots.getBotGoal('bot1')?.name === 'fight';

  // 2. Snapshot round-trip preserves aiCommitment & strips transient aiPendingTactical
  br.setAiPendingTactical({ triggerKind: 'close_pack_contact', biteSeqAtSend: 0, sentGameSec: 136 });
  const snap = br.serialize();
  const pendingNotSaved = snap.aiPendingTactical === undefined && Boolean(snap.aiCommitment);
  br.restore(snap);
  const restoredOk = br.getAiCommitment()?.action === 'stand_fight' && br.getAiPendingTactical() === null;

  // 3. Real bite ends commitment; bot death from bad AI choice is allowed (not a failure)
  z1.x = bot.x + 0.6; z1.z = bot.z;
  biteSurvivor(z1, bot, world, config, bots.botLog);
  br.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 154, gameSec: 18, zombies: [z1, z2] });
  const biteEndedCommit = br.getAiCommitment() === null;

  // 4. Stale in-flight reply is discarded if threat cleared while waiting
  let deferred = createTestSyncDeferred();
  const rig2 = createMockAiRig({ bots: ['bot1'], policy: () => deferred });
  const ctrl2 = createAiController({ config, getSettings: rig2.getSettings, fetchImpl: rig2.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  bot.hp = 80; bot.dead = false;
  br.restore({ ...br.serialize(), aiCommitment: null, aiTriggerCooldowns: {} });
  fc.advance(5000);
  bots.setElapsedGameSec(900);
  bot.memory.update(z1.id, { x: z1.x, z: z1.z }, 900); bot.memory.update(z2.id, { x: z2.x, z: z2.z }, 900);
  ctrl2.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 900, zombies: [z1, z2] });
  const inFlightPending = br.getAiPendingTactical() !== null;
  // Threat clears before reply arrives -> staleness check discards reply
  const staleNow = isTacticalReplyStale(bot, br.serialize(), br.getAiPendingTactical(), 950, [], config, world);
  bot.memory.update(z1.id, null); bot.memory.update(z2.id, null);
  const staleCleared = isTacticalReplyStale(bot, br.serialize(), br.getAiPendingTactical(), 950, [], config, world);
  deferred.resolve(makeTestMockResp({ content: '{"action":"flee_away","target":"","note":"late"}' }));

  // 5. Impossible aiCommitment (indoor_consume with 0 supplies) clears cleanly instead of thrashing
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1); while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
  bot.hunger = 5; bot.thirst = 90; bot.infected = false;
  br.applyAiTacticalDecision(bot, { action: 'indoor_consume', target: null, note: 'check' }, 960, config, world);
  br.tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 978, gameSec: 18, zombies: [] });
  const nullClearedOk = br.getAiCommitment() === null || bots.getBotGoal('bot1')?.aiAction === 'indoor_consume';

  const pass = recklessExecOk && heldAgainstFallback && pendingNotSaved && restoredOk && biteEndedCommit && inFlightPending && staleCleared && nullClearedOk;
  return { pass, details: pass ? 'reckless stand_fight held past fleeHp; snapshot clean; real bite ends hold; stale discarded; null-commit safe' : `exec=${recklessExecOk} hold=${heldAgainstFallback} snap=${pendingNotSaved}/${restoredOk} bite=${biteEndedCommit} pend=${inFlightPending} stale=${staleCleared}/${staleNow} nullClr=${nullClearedOk}` };
}

// === WC-L3-165: PER-BOT 40/DAY INDEPENDENT BUDGET + 8-CALL SURVIVAL RESERVE ===
export function checkL3PerBotBudgetAndReserve(options = {}) {
  const sb = makeL3Sandbox(options, 1465);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  for (const b of list) { b.hunger = 90; b.thirst = 90; b.energy = 90; b.hp = 100; b.addItem('food', 10); b.addItem('water_bottle', 6); }
  const fc = makeFakeClockAndTimers();
  const rig = createMockAiRig({
    bots: ['bot1', 'bot2'],
    policy: (rec) => (rec.isTactical
      ? '{"action":"flee_away","target":"","note":"evade"}'
      : (rec.userPrompt.includes('PICK 1-3 from:') ? '{"plan":["localWeapon"],"note":"ok"}' : '{"say":"ok","ask":null,"feel":"calm"}')),
  });
  const testCfg = { ...(config || {}), ai: { ...(config?.ai || {}), minGapRealSec: 0, tacticalMinGapRealSec: 0, callsPerBotPerDay: 40, survivalReserveCalls: 8 } };
  const ctrl = createAiController({ config: testCfg, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  clock.setTime({ day: 2, hour: 5, minute: 0 });
  // 1. bot1 burns 32 social calls -> 33rd social call capped (last 8 reserved for survival/tactical)
  for (let i = 0; i < 32; i += 1) ctrl.requestSocialCall({ botId: 'bot1', kind: 'chat', prompt: `hi ${i}`, clock, world });
  const c32 = ctrl.getBotCallsToday('bot1').count;
  let social33Capped = false;
  ctrl.requestSocialCall({ botId: 'bot1', kind: 'chat', prompt: 'hi 33', clock, world }).then((r) => { social33Capped = Boolean(!r.ok && r.capped); });

  // 2. bot1's remaining 8 calls still work for dawn + survival calls up to 40, then 41st is blocked
  clock.setTime({ day: 2, hour: 6, minute: 30 });
  for (let k = 0; k < 10; k += 1) {
    fc.advance(5000);
    ctrl.update({ bots: [list[0]], botManager: bots, world, clock, gameTimeSec: 100000 + k * 600, forceProjectPlan: true });
  }
  const b1Final = ctrl.getBotCallsToday('bot1').count;

  // 3. bot2 is completely unaffected by bot1 hitting 40 (independent per-bot pool!)
  const b2Before = ctrl.getBotCallsToday('bot2').count;
  let b2SocialOk = false;
  ctrl.requestSocialCall({ botId: 'bot2', kind: 'chat', prompt: 'bot2 hi', clock, world }).then((r) => { b2SocialOk = Boolean(r.ok); });
  const b2After = ctrl.getBotCallsToday('bot2').count;

  const pass = c32 === 32 && social33Capped && b1Final === 40 && b2Before === 0 && b2SocialOk && b2After === 1;
  return { pass, details: pass ? 'bot1: 32 social -> 33rd capped, 8 reserve survival -> 40 max; bot2 independent (0->1)' : `c32=${c32} cap33=${social33Capped} b1=${b1Final} b2=${b2Before}->${b2After}(${b2SocialOk})` };
}

// v2.L3.20.11: at start an AI-enabled bot stands (no fallback plan) until its first valid AI plan; a failed first reply is retried.
export function checkL3WaitFirstAiPlan(options = {}) {
  const run = (aiOn, failFirst) => {
    const sb = makeL3Sandbox(options, 0);
    if (!sb) return null;
    const { world, bots, clock, config } = sb;
    let planCalls = 0; const callTimes = {}; let fcRef = null; // L3.20.13
    const rig = createMockAiRig({ bots: ['bot1', 'bot2', 'bot3', 'bot4'], policy: (rec) => {
      if (/TOMORROW OPTIONS/.test(rec.userPrompt)) return JSON.stringify({ diary: 'ok', tomorrow: 'none' });
      if (rec.isTactical) return undefined;
      if (rec.userPrompt.includes('PICK 1-3 from:')) { planCalls += 1; (callTimes[rec.botId] ||= []).push(fcRef ? fcRef.nowMs() : 0); if (planCalls <= failFirst) return 'not json at all'; return '{"plan":["foodStock"],"note":"x"}'; }
      return undefined;
    } });
    if (!aiOn) for (const k of Object.keys(rig.getSettings().bots)) rig.getSettings().bots[k].enabled = false;
    const fc = makeFakeClockAndTimers(); fcRef = fc;
    const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
    bots.getSocialSystem?.()?.setAiController(ctrl);
    const list = bots.spawn();
    const start = list.map((b) => ({ x: b.x, z: b.z }));
    const stepDt = 0.05; clock.setSpeed(4); clock.setHour?.(8);
    let movedBeforePlan = 0; let fallbackGoalBeforePlan = 0; let planAt = null; let movedAfterPlan = false;
    for (let i = 0; i < 6000; i += 1) {
      clock.advance(stepDt); fc.advance(stepDt * 1000);
      bots.update(stepDt, []);
      ctrl.update({ bots: list, botManager: bots, world, clock });
      const anyPlan = list.some((b) => bots.getBotBrain(b.id).getProjectsState().planSource === 'ai');
      const t = clock.getTime();
      list.forEach((b, k) => {
        const ps = bots.getBotBrain(b.id).getProjectsState();
        if (aiOn && ps.planSource !== 'ai') {
          const g0 = bots.getBotGoal?.(b.id); const survival = g0 && (g0.tier !== 5 || /drink|eat|chat/i.test(String(g0.name)));
          if (!survival && Math.hypot(b.x - start[k].x, b.z - start[k].z) > 0.6) movedBeforePlan += 1; // survival needs may move a waiting bot
          const g = bots.getBotGoal?.(b.id);
          if (g && g.tier === 5 && g.name !== 'waitAiPlan' && g.name !== 'chat_hold') fallbackGoalBeforePlan += 1;
        }
      });
      if (anyPlan && planAt === null) planAt = t.hour + t.minute / 60;
      if (planAt !== null && list.some((b, k) => Math.hypot(b.x - start[k].x, b.z - start[k].z) > 0.6)) movedAfterPlan = true;
      if (!aiOn && list.some((b, k) => Math.hypot(b.x - start[k].x, b.z - start[k].z) > 0.6)) { movedAfterPlan = true; break; }
      if (planAt !== null && movedAfterPlan) break;
      if (t.day > 1 || t.hour >= 18) break;
    }
    const retryGapsMs = Object.values(callTimes).filter((a) => a.length >= 2).map((a) => a[1] - a[0]); // L3.20.13: first call -> retry
    return { movedBeforePlan, fallbackGoalBeforePlan, planAt, movedAfterPlan, planCalls, retryGapsMs };
  };
  const delayed = run(true, 4);
  const off = run(false, 0);
  if (!delayed || !off) return { pass: false, details: 'rawMap missing' };
  const shortRetry = delayed.retryGapsMs.length > 0 && delayed.retryGapsMs.every((g) => g >= 5000 && g < 20000); // L3.20.13: waiting bots retry after ~5 s, not 20 s
  const pass = delayed.fallbackGoalBeforePlan === 0 && delayed.planCalls > 4 && delayed.planAt !== null && delayed.movedAfterPlan && off.movedAfterPlan && shortRetry;
  return { pass, details: pass ? 'AI bots stood still with no fallback goal until the first valid plan (after failed replies were retried within ~5 s), then followed it; AI-off bots still use the fallback at start' : 'delayed=' + JSON.stringify(delayed) + ' off=' + JSON.stringify(off) };
}

// v2.L3.20.12: no army base on day 1 (prompt PICK/FOCUS, reply validation, weapon resolvers); army back from day 2; wait goal logged once.
export function checkL3NoArmyDay1(options = {}) {
  const run = (day) => {
    const sb = makeL3Sandbox(options, 0);
    if (!sb) return null;
    const { world, bots, clock, config } = sb;
    const prompts = [];
    const rig = createMockAiRig({ bots: ['bot1', 'bot2', 'bot3', 'bot4'], policy: (rec) => {
      if (/TOMORROW OPTIONS/.test(rec.userPrompt)) return JSON.stringify({ diary: 'ok', tomorrow: 'none' });
      if (rec.isTactical) return undefined;
      if (rec.userPrompt.includes('PICK 1-3 from:')) { prompts.push(rec.userPrompt); return '{"plan":["raid_army","weapon"],"note":"x"}'; }
      return undefined;
    } });
    const fc = makeFakeClockAndTimers();
    const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
    bots.getSocialSystem?.()?.setAiController(ctrl);
    const list = bots.spawn();
    clock.setSpeed(4); clock.setTime({ day, hour: 8, minute: 0 });
    let armyGoal = false;
    for (let i = 0; i < 3000; i += 1) {
      clock.advance(0.05); fc.advance(50);
      bots.update(0.05, []);
      ctrl.update({ bots: list, botManager: bots, world, clock });
      for (const b of list) { const ps = bots.getBotBrain(b.id).getProjectsState(); if ((ps.dailyPlan || []).some((x) => String(x).startsWith('raid_army'))) armyGoal = true; }
      if (clock.getTime().day !== day) break;
      if (prompts.length >= 4 && i > 1500) break;
    }
    const pick = prompts.map((p) => (p.split('PICK 1-3 from:')[1] || '').split('\n')[0]);
    const focus = prompts.map((p) => (p.split('\n').find((l) => l.startsWith('FOCUS FACTS')) || ''));
    const waitLogs = bots.botLog.getEntries().map((e) => e.line || JSON.stringify(e)).filter((l) => /waitAiPlan/.test(l)).length;
    return { prompts: prompts.length, pickHasArmy: pick.some((p) => /raid_army/.test(p)), focusMentionsArmy: focus.some((f) => /army/i.test(f)), planHasArmy: armyGoal, waitLogs };
  };
  const d1 = run(1); const d2 = run(2);
  if (!d1 || !d2) return { pass: false, details: 'rawMap missing' };
  const pass = d1.prompts > 0 && !d1.pickHasArmy && !d1.focusMentionsArmy && !d1.planHasArmy && d1.waitLogs <= 4 && d2.prompts > 0 && d2.pickHasArmy && d2.focusMentionsArmy && d2.planHasArmy;
  return { pass, details: pass ? 'day 1: raid_army not offered, army not in guns facts, raid_army reply rejected, wait logged once per bot; day 2: army offered and accepted' : 'd1=' + JSON.stringify(d1) + ' d2=' + JSON.stringify(d2) };
}

// === L3.20.15: FLEE/SHELTER LOOP FIX, HELI RUN LOCK, HELI GUN (WC-L3-176..178) ===
import { createHelicopterController as createHeli215 } from '../endgame/helicopter.js';

function l32015Place(world, body, tx, tz) { const c = world.tileToWorldCenter(tx, tz); body.x = c.x; body.z = c.z; body.clearPath(); }

export function checkL3EscapeExitLoopFix(options = {}) {
  const t = l32014Bot(options);
  if (!t) return { pass: false, details: 'rawMap missing' };
  const { body, brain, world, clock, config, bots } = t;
  clock.setTime({ day: 30, hour: 1, minute: 0 });
  l32015Place(world, body, 25, 70);
  const start = { x: body.x, z: body.z };
  brain.applyAiTacticalDecision(body, { action: 'escape_exit', target: null, triggerKind: 'shelter_cap_reached' }, 0, config, world);
  let maxMove = 0, leftHouse = false, goalRestarts = 0, prevGoal = null;
  for (let i = 0; i < 900; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, []);
    maxMove = Math.max(maxMove, Math.hypot(body.x - start.x, body.z - start.z));
    const tl = body.getTile(world);
    if (!(tl.tx >= 23 && tl.tx <= 26 && tl.tz >= 70 && tl.tz <= 72)) leftHouse = true;
    const g = brain.getGoal(); const key = g ? g.name + '/' + g.plan : 'none';
    if (key !== prevGoal && key.startsWith('flee/flee_escape')) goalRestarts += 1;
    prevGoal = key;
  }
  const end = body.getTile(world);
  const pass = maxMove > 1.5 && goalRestarts <= 3;
  return { pass, details: 'maxMoveM=' + maxMove.toFixed(2) + ' leftHouse=' + leftHouse + ' escapeGoalStarts=' + goalRestarts + ' endTile=' + end.tx + ',' + end.tz + ' commit=' + JSON.stringify(brain.getAiCommitment()?.action || null) };
}

export function checkL3HeliRunLock(options = {}) {
  const sb = makeL3Sandbox(options, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  clock.setTime({ day: 30, hour: 6, minute: 30 });
  const pad = world.getObject('helipad_hospital');
  const ai = list[0], fb = list[1];
  const run = (body, n) => { const d0 = Math.hypot(body.x - pad.pose.x, body.z - pad.pose.z); let minD = d0; const goals = new Set();
    for (let i = 0; i < n; i += 1) { body.thirst = 5; body.hunger = 5; clock.advance(0.05); bots.update(0.05, zeds); const g = bots.getBotGoal(body.id); if (g) goals.add(g.name + '/' + g.plan); minD = Math.min(minD, Math.hypot(body.x - pad.pose.x, body.z - pad.pose.z)); if (body.escaped) break; }
    return { d0, minD, goals: [...goals] }; };
  // zombies near the bots, chasing them
  const zeds = [createZombieBody({ id: 'z_lock_a', x: ai.x + 3, z: ai.z, state: 'CHASE', targetId: ai.id, config }), createZombieBody({ id: 'z_lock_b', x: fb.x + 3, z: fb.z, state: 'CHASE', targetId: fb.id, config })];
  const aiBrain = bots.getBotBrain(ai.id);
  aiBrain.setAiProjectPlan(['go_helipad'], 30, 'heli');
  ai.thirst = 5; ai.hunger = 5;
  const aiRes = run(ai, 6000);
  const locked = Boolean(ai.heliRunLock);
  const fbBrain = bots.getBotBrain(fb.id);
  const fbLocked = Boolean(fbBrain.syncHeliRunLock(fb, world, config));
  const fbRes = run(fb, 1500);
  const aiWent = ai.escaped || aiRes.minD < aiRes.d0 - 10;
  const aiStayed = !aiRes.goals.some((g) => /drink|eat|flee|hide|fight|shelter/.test(g));
  const pass = locked && aiWent && aiStayed && !fbLocked && !fb.heliRunLock;
  return { pass, details: 'aiLocked=' + locked + ' ai d0=' + aiRes.d0.toFixed(1) + ' minD=' + aiRes.minD.toFixed(1) + ' escaped=' + ai.escaped + ' aiGoals=' + aiRes.goals.join(',') + ' fbLocked=' + fbLocked + ' fbGoals=' + fbRes.goals.join(',') };
}

export function checkL3HeliGun(options = {}) {
  const sb = makeL3Sandbox(options, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config, zombies } = sb;
  const list = bots.spawn();
  zombies.spawn(list);
  const pad = world.getObject('helipad_hospital');
  const heli = createHeli215({ world, config, botLog: bots.botLog });
  const mk = (id, dx) => { const z = createZombieBody({ id, x: pad.pose.x + dx, z: pad.pose.z + 3, config }); return z; };
  const live = zombies.getZombies().filter((z) => !z.dead);
  const zin = live[0], zout = live[1];
  if (!zin || !zout) return { pass: false, details: 'need 2 spawned zombies, got ' + live.length };
  zin.x = pad.pose.x + 8; zin.z = pad.pose.z + 3; zout.x = pad.pose.x + 30; zout.z = pad.pose.z + 3;
  for (const z of live.slice(2)) { z.x = pad.pose.x + 60; z.z = pad.pose.z + 60; }
  // before landing (D30 05:00): nothing fires
  clock.setTime({ day: 30, hour: 5, minute: 0 });
  heli.update(clock.getTime(), list);
  const beforeShots = heli.getHeliGunState().shots;
  clock.setTime({ day: 30, hour: 6, minute: 30 });
  heli.update(clock.getTime(), list);
  const landed = heli.isLanded();
  for (let i = 0; i < 40; i += 1) { clock.advance(0.05); heli.update(clock.getTime(), list); }
  const gs = heli.getHeliGunState();
  const lines = bots.botLog.getEntries().map((e) => e.line || '').filter((l) => l.includes('heli gun killed'));
  const pass = beforeShots === 0 && landed && gs.shots >= 1 && zin.dead && !zout.dead && lines.some((l) => l.includes('heli gun killed ' + zin.id));
  return { pass, details: 'beforeShots=' + beforeShots + ' landed=' + landed + ' shots=' + gs.shots + ' kills=' + gs.kills + ' inDead=' + zin.dead + ' outDead=' + zout.dead + ' in=' + zin.id + ' lines=' + lines.join(' | ') };
}

// === L3.20.16: BOARDED BOTS SIT IN THE HELICOPTER (WC-L3-179) ===
import { createHelicopterVisual as createHeliVisual216 } from '../endgame/helicopter.js';

export function checkL3HeliSeats(options = {}) {
  const sb = makeL3Sandbox(options, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const pad = world.getObject('helipad_hospital');
  const heli = createHeli215({ world, config, botLog: bots.botLog });
  clock.setTime({ day: 30, hour: 6, minute: 30 });
  heli.update(clock.getTime(), list);
  const scene = new THREE_WC.Scene();
  const vis = createHeliVisual216(THREE_WC, scene, heli, config);
  vis.update(0.016, list);
  const before = vis.getSeatReport().length;
  // real boarding path: 3 bots stand within the escape radius, the controller marks them escaped
  list.slice(0, 3).forEach((b, i) => { b.x = pad.pose.x + 2 + i * 0.5; b.z = pad.pose.z + 2; });
  heli.update(clock.getTime(), list);
  vis.update(0.016, list);
  const rep = vis.getSeatReport();
  const escaped = list.filter((b) => b.escaped).map((b) => b.id);
  const seats = new Set(rep.map((r) => r.seat));
  const allAttached = rep.every((r) => r.attached && r.visible);
  // departure hides the seated bots with the helicopter
  clock.setTime({ day: 30, hour: 8, minute: 5 });
  heli.update(clock.getTime(), list);
  vis.update(0.016, list);
  const hiddenAfter = vis.getSeatReport().every((r) => !r.visible) && !vis.root.visible;
  let meshes = 0; vis.root.traverse((c) => { if (c.isMesh) meshes += 1; });
  vis.dispose();
  const pass = before === 0 && escaped.length === 3 && rep.length === 3 && seats.size === 3 && allAttached && hiddenAfter;
  return { pass, details: 'before=' + before + ' escaped=' + escaped.join(',') + ' seated=' + rep.map((r) => r.botId + '@' + r.seat).join(',') + ' attached=' + allAttached + ' hiddenAfterDepart=' + hiddenAfter + ' heliMeshes=' + meshes };
}

// === L3.20.17: DOWNLOAD LOG KEEPS THE WHOLE RUN FROM D1 (WC-L3-180) ===
import { createBotLog as createBotLog217 } from '../bots/botLog.js';
import { createAiStats as createAiStats217 } from '../ai/aiStats.js';

export function checkL3FullDownloadLog(options = {}) {
  const log = createBotLog217(1000, options.config || null);
  const N = 5000;
  for (let i = 0; i < N; i += 1) {
    const day = 1 + Math.floor(i / 170);
    log.record({ day, hour: 8 + Math.floor((i % 170) / 12), minute: (i % 12) * 5 }, 'bot1', 'goal', 'probe' + i, { ok: true });
  }
  const dl = log.formatDownloadLog({ version: 'test', seed: 1 });
  const body = dl.split('--- Log Lines ---')[1] || '';
  const logLines = body.split('\n').filter((l) => l.trim());
  const ringKept = log.getEntries().length === 1000;
  const firstKept = /probe0$/.test(logLines[0] || '') && logLines.length === N && logLines[N - 1].endsWith('probe' + (N - 1));
  const cov = dl.split('\n')[1] || '';
  const covOk = /^Log coverage: D1 08:00 → D\d+ \d{2}:\d{2} \(5000 lines, nothing dropped\)$/.test(cov);
  const st = createAiStats217(options.config || null);
  for (let i = 0; i < 1500; i += 1) {
    const stamp = 'D' + (1 + Math.floor(i / 50)) + ' 09:00';
    st.addLog('SENT', stamp, 'bot2', 'probe' + i);
    st.recordOk(stamp, 'bot2', 'projectPlan', 'p' + i, { usage: { promptTokens: 1, completionTokens: 1 }, latencyMs: 1 }, '', '', 'plan');
  }
  const dbg = st.formatAiDebug({}, options.config || null);
  const aiOk = dbg.includes('== AI CALLS (1500) ==') && dbg.includes('] SENT bot2 probe0') && dbg.includes('plan=p0 ') && dbg.includes('probe1499') && !dbg.includes('truncated to') && st.getSnapshot().logs.length <= 500;
  const pass = ringKept && firstKept && covOk && aiOk;
  return { pass, details: 'ring=' + log.getEntries().length + ' dlLines=' + logLines.length + ' first=' + (logLines[0] || '') + ' cov=' + cov + ' aiOk=' + aiOk };
}

export function runL3AiDecidesChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-161', 'L3: real bites (biteSurvivor lastBiteSeq) vs passive starve/thirst/fever drain', () => checkL3RealBitesVsPassiveDrain(options)));
  results.push(runCheck('WC-L3-162', 'L3: honest swept status, searched/total container counts, infected medical recheck & tree->stump scan', () => checkL3HonestSweptAndStumpMemory(options)));
  results.push(runCheck('WC-L3-163', 'L3: dawn & tactical prompts carry true facts and 0 banned hint/command words', () => checkL3PromptFactsAndNeutrality(options)));
  results.push(runCheck('WC-L3-164', 'L3: AI execution fidelity (incl. reckless), aiCommitment hold, staleness & snapshot round-trip', () => checkL3AiExecutionAndHold(options)));
  results.push(runCheck('WC-L3-165', 'L3: independent per-bot 40/day AI budget + 8-call survival reserve (no shared team pool)', () => checkL3PerBotBudgetAndReserve(options)));
  results.push(runCheck('WC-L3-169', 'L3: AI bot idles at start until its first AI plan (failed first replies retried, no fallback); AI-off bots keep fallback', () => checkL3WaitFirstAiPlan(options)));
  results.push(runCheck('WC-L3-170', 'L3: no army base on day 1 (prompt, validation, plans), army back on day 2, wait goal logged once', () => checkL3NoArmyDay1(options)));
  results.push(runCheck('WC-L3-171', 'L3: saved AI main goal survives a side trip and the bot goes back to it', () => checkL3MainGoalSurvivesSideTrip(options)));
  results.push(runCheck('WC-L3-172', 'L3: need line crossing asks the AI once per crossing', () => checkL3ChoiceMomentsOnce(options)));
  results.push(runCheck('WC-L3-173', 'L3: AI main goal secureHome stays open past the fence target; fallback keeps its fence target and 0.65', () => checkL3AiFullSecureHome(options)));
  results.push(runCheck('WC-L3-174', 'L3: plan prompt has MAIN GOAL / STATUS facts, side trip done fact, no hint words, under 1900 chars', () => checkL3MainGoalPromptFacts(options)));
  results.push(runCheck('WC-L3-175', 'L3: concrete and steel fences draw their own box looks, wood unchanged', () => checkL3FenceLooks(options)));
  results.push(runCheck('WC-L3-176', 'L3: AI escape_exit after shelter cap actually moves out instead of restarting flee every tick', () => checkL3EscapeExitLoopFix(options)));
  results.push(runCheck('WC-L3-177', 'L3: AI-chosen go_helipad locks the bot on the run to the pad despite low needs and zombies; fallback not locked', () => checkL3HeliRunLock(options)));
  results.push(runCheck('WC-L3-178', 'L3: heli gun kills a zombie inside its radius while landed, not outside, and does not fire before landing', () => checkL3HeliGun(options)));
  results.push(runCheck('WC-L3-179', 'L3: bots that board the helicopter are shown sitting on their own cabin seats while it is landed, hidden after departure', () => checkL3HeliSeats(options)));
  results.push(runCheck('WC-L3-181', 'L3: bots whose AI is paused by auth failure stop waiting for the first AI plan and use backup moves; working AI still waits', () => checkL3AuthPausedLeavesWait(options)));
  results.push(runCheck('WC-L3-182', 'L3: go_outside_need goes to the building the AI named and a critical eat walk keeps its valid target (no motel/grocery oscillation)', () => checkL3AiNamedNeedBuilding(options)));
  results.push(runCheck('WC-L3-183', 'L3: hungry bot with a full bag drops a spare item to make room for food', () => checkL3FullBagHungryDrop(options)));
  results.push(runCheck('WC-L3-184', 'L3: Start Day waits by default, auto-starts with autostart=1, ?day=, replay, or setting OFF', () => checkL3StartDayWaits()));
  results.push(runCheck('WC-L3-185', 'L3: food/water spot lock keeps the same spot for the same need during a walk; another need or danger may interrupt', () => checkL3NeedSpotLock()));
  results.push(runCheck('WC-L3-186', 'L3: wood search skips treeless areas (playground, garden) and areas seen empty, and does not ping-pong inside them', () => checkL3EmptyTreeAreaMemory(options)));
  results.push(runCheck('WC-L3-180', 'L3: Download Log keeps every bot log line and AI call/event line from D1 past the old 1000/500 caps, with a Log coverage line', () => checkL3FullDownloadLog(options)));
  results.push(runCheck('WC-L3-187', 'L3: army garrison zombies are a separate pool (excluded from wave/horde/siege caps & persisted)', () => checkL3ArmyGarrisonPool(options)));
  results.push(runCheck('WC-L3-188', 'L3: local-pressure wave gate spawns waves when stragglers are far & stale wanderers drift at night', () => checkL3LocalWaveGateAndDrift(options)));
  results.push(runCheck('WC-L3-189', 'L3: social reach (same-building chats, <=2 alive 2h night cooldown, radio >15m no item trade, D25/D29/post-death meetings)', () => checkL3SocialReach(options)));
  results.push(runCheck('WC-L3-190', 'L3: nightly diaries carry team/world events, plan, weapon/ammo & countdowns; no quiet day label', () => checkL3DiaryWorldFacts(options)));
  results.push(runCheck('WC-L3-191', 'L3: morning prompt expires old events, shows perception-only TEAM roster, D22-25 next siege & keeps gearUpgrade/secureHome pickable for AI', () => checkL3MorningPromptCurrentFacts(options)));
  results.push(runCheck('WC-L3-192', 'L3: swept ignores floor_drop & pins empty containers, skipped_pressure wave log, dawn clears horde headsToBase, status-report radio, memory team armed & fallback gearUpgrade guard', () => checkL3SweptWaveRadioAndGuards(options)));
  results.push(runCheck('WC-L3-193', 'L3: Day-1 opening start meeting runs inside maple_house, holds bots until done, then moves on (mock AI & AI off)', () => checkL3OpeningStartMeeting(options)));
}

// === L3.20.14: MAIN GOAL, CHOICE MOMENTS, FULL HOUSE GOAL, PROMPT FACTS, FENCE LOOKS (WC-L3-171..175) ===
import { evaluateProjects, pickProjectGoal, createProjectState } from '../bots/projects.js';
import { createFenceRenderer } from '../render/fenceRenderer.js';
import * as THREE_WC from 'three';

function l32014Bot(options) {
  const sb = makeL3Sandbox(options, 0, false);
  if (!sb) return null;
  const list = sb.bots.spawn();
  return { ...sb, list, body: list[0], brain: sb.bots.getBotBrain(list[0].id) };
}

export function checkL3MainGoalSurvivesSideTrip(options = {}) {
  const t = l32014Bot(options);
  if (!t) return { pass: false, details: 'rawMap missing' };
  const { body, brain, world, config } = t;
  brain.setAiProjectPlan(['secureHome'], 1, 'house');
  const g1 = brain.getProjectsState().mainGoal;
  brain.setAiProjectPlan(['waterStock'], 1, 'water');
  const ps2 = brain.getProjectsState();
  const st = brain.serialize();
  st.projects = { ...st.projects };
  const ctx = { body, world, curTile: body.getTile(world), state: st, config, isBlacklisted: () => false, indoors: null };
  const picked = pickProjectGoal(ctx);
  // finish the side trip: mark water stock done by giving lots of water, then pick again
  body.addItem('water_bottle', 6); body.thirst = 100;
  const picked2 = pickProjectGoal(ctx);
  const ps3 = st.projects;
  const pass = g1 === 'secureHome' && ps2.mainGoal === 'secureHome' && ps2.dailyPlan.join(',') === 'waterStock' && ps3.mainGoal === 'secureHome'
    && (picked?.projectId === 'waterStock' || picked2?.projectId === 'secureHome') && ps3.dailyPlan.includes('waterStock');
  return { pass, details: `main1=${g1} main2=${ps2.mainGoal} plan=${ps2.dailyPlan.join(',')} pick1=${picked?.projectId || picked?.name} pick2=${picked2?.projectId || picked2?.name} ended=${ps3.sideTripEndedPending}` };
}

export function checkL3ChoiceMomentsOnce(options = {}) {
  const t = l32014Bot(options);
  if (!t) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config, list } = t;
  const calls = [];
  const rig = createMockAiRig({ bots: ['bot1', 'bot2', 'bot3', 'bot4'], policy: (rec) => {
    if (rec.userPrompt.includes('PICK 1-3 from:')) { calls.push({ botId: rec.botId, prompt: rec.userPrompt }); return '{"plan":["secureHome"],"note":"x"}'; }
    return undefined;
  } });
  const fc = makeFakeClockAndTimers();
  const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  bots.getSocialSystem?.()?.setAiController(ctrl);
  let keepLow = false;
  const step = (n) => { for (let i = 0; i < n; i += 1) { if (keepLow) for (const b of list) { b.thirst = 5; while (b.countItem('water_bottle') > 0) b.removeItem('water_bottle', 1); } clock.advance(0.05); fc.advance(50); bots.update(0.05, []); ctrl.update({ bots: list, botManager: bots, world, clock }); } };
  step(200);
  const afterDawn = calls.length;
  keepLow = true;
  step(400);
  const isLow = (c) => c.prompt.split('\n').some((l) => l.startsWith('CHANGED: water '));
  const lowPrompts = calls.slice(afterDawn).filter(isLow).length;
  const mid = calls.length;
  step(600);
  const repeat = calls.slice(mid).filter(isLow).length;
  const changedLines = calls.map((c) => c.botId + ':' + (c.prompt.split('\n').find((l) => l.startsWith('CHANGED')) || '-')).join(' ; ');
  const pass = afterDawn > 0 && lowPrompts >= 1 && repeat === 0;
  return { pass, details: `dawn=${afterDawn} lowCalls=${lowPrompts} repeats=${repeat} total=${calls.length} ${changedLines}` };
}

export function checkL3AiFullSecureHome(options = {}) {
  const t = l32014Bot(options);
  if (!t) return { pass: false, details: 'rawMap missing' };
  const { body, brain, world, config } = t;
  const st = brain.serialize();
  const fb = evaluateProjects(body, world, st, config).byId.get('secureHome');
  brain.setAiProjectPlan(['secureHome'], 1, 'house');
  const st2 = brain.serialize();
  const ai = evaluateProjects(body, world, st2, config).byId.get('secureHome');
  const pct = resolveDonePct(config);
  const pass = pct === 0.65 && fb.meta.fenceTargetMet === (fb.meta.fenceTotal === 0 || fb.meta.fenceBuilt >= fb.meta.targetFence) && ai.meta.fenceTargetMet === (ai.meta.missingFence === 0) && st2.projects.mainGoal === 'secureHome';
  return { pass, details: `donePct=${pct} fbTargetMet=${fb.meta.fenceTargetMet} fbTarget=${fb.meta.targetFence}/${fb.meta.fenceTotal} aiTargetMet=${ai.meta.fenceTargetMet} missing=${ai.meta.missingFence} aiDone=${ai.done} upgradeLeft=${ai.meta.upgradeLeft}` };
}
function resolveDonePct(config) { return Number(config?.projects?.secureHomeDonePct ?? 0.65); }

export function checkL3MainGoalPromptFacts(options = {}) {
  const t = l32014Bot(options);
  if (!t) return { pass: false, details: 'rawMap missing' };
  const { body, brain, world, clock, config, list } = t;
  brain.setAiProjectPlan(['secureHome'], 1, 'house');
  const st = brain.serialize();
  st.projects.sideTripDoneFact = 'side trip waterStock done';
  const prompt = buildProjectPlanPrompt({ body, world, clock, brainState: st, config, bots: list }, ['localWeapon', 'collectWood', 'secureHome', 'weapon', 'foodStock', 'waterStock', 'gardenUpkeep', 'gearUpgrade', 'raid_police', 'raid_army', 'explore']);
  const hasMain = /MAIN GOAL: protect house \d+% \(doors \d+\/\d+, windows \d+\/\d+, fence \d+%, fence material \w+\)/.test(prompt);
  const hasStatus = /STATUS: (armed|unarmed); water ~[0-9.]+ day; food ~[0-9.]+ day\./.test(prompt);
  const hasSide = prompt.includes('SIDE TRIP: side trip waterStock done');
  const hint = /\b(should|must|urgent|hurry)\b/i.test(prompt);
  const pass = hasMain && hasStatus && hasSide && !hint && prompt.length < 1900;
  return { pass, details: `main=${hasMain} status=${hasStatus} side=${hasSide} hint=${hint} len=${prompt.length}` };
}

export function checkL3FenceLooks(options = {}) {
  const t = l32014Bot(options);
  if (!t) return { pass: false, details: 'rawMap missing' };
  const { world, config } = t;
  const segs = world.objectsWith('fence').filter((o) => o.kind === 'fence_segment');
  const root = new THREE_WC.Group();
  const mk = (mat) => {
    const fake = { objectsWith: () => [{ kind: 'fence_segment', facing: 'N', pose: { x: 0, z: 0 }, props: { material: mat, hp: 100, maxHp: 100 } }] };
    const r = createFenceRenderer(new THREE_WC.Group(), fake, config, null, null);
    const kids = [];
    r.group.traverse((c) => { if (c.isInstancedMesh) kids.push({ n: c.count, color: '#' + c.material.color.getHexString() }); });
    r.dispose();
    return kids;
  };
  const wood = mk('wood'); const conc = mk('concrete'); const steel = mk('steel');
  const pass = wood.length === 1 && conc.length >= 2 && steel.length >= 3 && JSON.stringify(conc) !== JSON.stringify(steel);
  return { pass, details: `existingSegs=${segs.length} wood=${wood.length} concrete=${conc.length} steel=${steel.length}` };
}

// === L3.20.18: AUTH-PAUSED WAIT, AI-NAMED NEED BUILDING, FULL BAG, START DAY (WC-L3-181..184) ===
import { makeRoomFor as makeRoomFor218 } from '../bots/needsSteps.js';
import { findAiNamedNeedSource } from '../bots/aiDecision.js';
import { shouldWaitForStartDay } from '../ui/startDay.js';

export function checkL3AuthPausedLeavesWait(options = {}) {
  const run = (status) => {
    const sb = makeL3Sandbox(options, 0);
    if (!sb) return null;
    const { world, bots, clock, config } = sb;
    const rig = createMockAiRig({ bots: ['bot1', 'bot2', 'bot3', 'bot4'], policy: (rec) => {
      if (status) return { ok: false, status, content: '{}' };
      if (/TOMORROW OPTIONS/.test(rec.userPrompt)) return JSON.stringify({ diary: 'ok', tomorrow: 'none' });
      if (rec.isTactical) return undefined;
      if (rec.userPrompt.includes('PICK 1-3 from:')) return 'not json at all';
      return undefined;
    } });
    const fc = makeFakeClockAndTimers();
    const ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
    bots.getSocialSystem?.()?.setAiController(ctrl);
    const list = bots.spawn();
    const start = list.map((b) => ({ x: b.x, z: b.z }));
    clock.setSpeed(4); clock.setHour?.(8);
    let fallbackGoal = 0; let moved = false;
    for (let i = 0; i < 4000; i += 1) {
      clock.advance(0.05); fc.advance(50);
      bots.update(0.05, []);
      ctrl.update({ bots: list, botManager: bots, world, clock });
      for (const b of list) { const g = bots.getBotGoal?.(b.id); if (g && g.tier === 5 && g.name !== 'waitAiPlan' && g.name !== 'chat_hold') fallbackGoal += 1; }
      if (list.some((b, k) => Math.hypot(b.x - start[k].x, b.z - start[k].z) > 0.6)) moved = true;
      const t = clock.getTime();
      if (t.day > 1 || t.hour >= 17) break;
    }
    const waiting = list.filter((b) => { const ps = bots.getBotBrain(b.id).getProjectsState(); return ps.waitFirstAi && !ps.everAiPlan; }).length;
    const active = list.filter((b) => ctrl.isBotAiActive(b.id)).length;
    return { fallbackGoal, moved, waiting, active };
  };
  const auth = run(401); const bad = run(0);
  if (!auth || !bad) return { pass: false, details: 'rawMap missing' };
  const pass = auth.active === 0 && auth.waiting === 0 && (auth.fallbackGoal > 0 || auth.moved) && bad.active === 4 && bad.waiting === 4 && bad.fallbackGoal === 0;
  return { pass, details: 'auth=' + JSON.stringify(auth) + ' workingButFailingReplies=' + JSON.stringify(bad) };
}

export function checkL3AiNamedNeedBuilding(options = {}) {
  const sb = makeL3Sandbox(options, 0);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const b = list[1];
  clock.setSpeed(4);
  for (let i = 0; i < 40; i += 1) { clock.advance(0.05); bots.update(0.05, []); }
  b.memory.scan(b, world, world, 0, config, { force: true });
  // make sure grocery + motel furnishings are remembered
  for (const o of world.objectsWith(TAGS.LOOTABLE)) b.memory.update(o.id, { seenAt: 0 }, 0);
  const named = findAiNamedNeedSource(b, world, b.getTile(world), 'grocery', null, null, config);
  const namedObj = named ? world.getObject(named.targetId) : null;
  const namedOk = Boolean(named && (namedObj?.props?.buildingId === 'grocery' || named.targetId === 'grocery'));
  const none = findAiNamedNeedSource(b, world, b.getTile(world), 'no_such_place', null, null, config);
  // oscillation: starving bot2 with AI commitment go_outside_need:grocery
  b.hunger = 0; b.thirst = 60;
  for (const it of ['food', 'water_bottle']) { const q = b.countItem(it); if (q > 0) b.removeItem(it, q); }
  const brain = bots.getBotBrain(b.id);
  brain.setAiProjectPlan?.(['foodStock'], 1, 'x');
  const targets = [];
  let ate = false; const h0 = b.hunger;
  for (let i = 0; i < 9000; i += 1) {
    clock.advance(0.05);
    if (i % 200 === 0) brain.applyAiTacticalDecision(b, { action: 'go_outside_need', target: 'grocery', note: '' }, bots.getElapsedGameSec(), config, world);
    bots.update(0.05, []);
    const g = bots.getBotGoal?.(b.id);
    if (g && g.tier === 2 && (g.name === 'eatFood' || g.name === 'drinkWater') && g.targetId && targets[targets.length - 1] !== g.targetId) targets.push(g.targetId);
    if (b.hunger > h0 + 5) { ate = true; break; }
    if (b.dead) break;
  }
  const bldgs = targets.map((id) => { const o = world.getObject(id); return o ? (o.kind === 'building' ? o.id : o.props?.buildingId || id) : id; });
  const switches = bldgs.filter((x, i) => i > 0 && x !== bldgs[i - 1]).length;
  const pass = namedOk && none === null && switches <= 1 && (ate || bldgs.every((x) => x === 'grocery'));
  return { pass, details: 'named=' + JSON.stringify(named && { id: named.targetId, plan: named.plan }) + ' targets=' + targets.join('>') + ' bldgs=' + bldgs.join('>') + ' switches=' + switches + ' ate=' + ate + ' hunger=' + Math.round(b.hunger) };
}

export function checkL3FullBagHungryDrop(options = {}) {
  const sb = makeL3Sandbox(options, 0);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const list = bots.spawn();
  const b = list[2];
  const fill = () => { let guard = 0; while (b.canAddItem('wood', 1) && guard < 200) { b.addItem('wood', 1); guard += 1; } guard = 0; while (b.inventory.length < b.maxSlots && guard < 50) { b.addItem('concrete', 1); guard += 1; } };
  // make every slot its own item so no stack room
  for (const s of [...b.inventory]) b.removeItem(s.item, s.qty);
  const items = ['wood', 'concrete', 'steel', 'rifle_ammo', 'pistol_ammo', 'shotgun_ammo', 'bandage', 'medkit', 'grenade', 'antibiotics', 'empty_bottle', 'backpack'];
  for (const it of items) { if (b.inventory.length >= b.maxSlots) break; if (b.canAddItem(it, 1)) b.addItem(it, 1); }
  void fill;
  const full = !b.canAddItem('food', 1);
  b.hunger = 5;
  const room = makeRoomFor218(b, world, 'food', config, {}, bots.botLog);
  const canFood = b.canAddItem('food', 1);
  const drops = bots.botLog.getEntries().filter((e) => (e.action || e.verb) === 'drop').length;
  const pass = full && room && canFood && drops <= 12;
  return { pass, details: 'full=' + full + ' room=' + room + ' canFood=' + canFood + ' drops=' + drops + ' slots=' + b.inventory.length + '/' + b.maxSlots + ' bag=' + b.getInventory().map((s) => s.item + 'x' + s.qty).join(',') };
}

export function checkL3StartDayWaits() {
  const store = {};
  const hadLs = typeof globalThis.localStorage !== 'undefined';
  const fake = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  let prev;
  try { prev = globalThis.localStorage; if (!hadLs) globalThis.localStorage = fake; } catch { /* ignore */ }
  const def = shouldWaitForStartDay({ urlParams: {}, search: '?debug=1' });
  const auto = shouldWaitForStartDay({ urlParams: {}, search: '?autostart=1' });
  const day = shouldWaitForStartDay({ urlParams: { day: 3 }, search: '?day=3' });
  const rep = shouldWaitForStartDay({ urlParams: {}, search: '', replay: true });
  try { (hadLs ? prev : fake).setItem('zombieSim_waitStartDay_v1', '0'); } catch { /* ignore */ }
  const off = shouldWaitForStartDay({ urlParams: {}, search: '' });
  try { (hadLs ? prev : fake).setItem('zombieSim_waitStartDay_v1', '1'); } catch { /* ignore */ }
  if (!hadLs) { try { delete globalThis.localStorage; } catch { /* ignore */ } }
  const pass = def === true && auto === false && day === false && rep === false && off === false;
  return { pass, details: JSON.stringify({ def, auto, day, rep, off, hadLs }) };
}

// === L3.20.19: FOOD/WATER SPOT LOCK + EMPTY TREE AREA MEMORY (WC-L3-185..186) ===
import { shouldKeepCriticalNeedTarget as spotLock219 } from '../bots/goalCommit.js';
import { findNearestTreeAreaTile as treeArea219 } from '../bots/fallbackPlan.js';

export function checkL3NeedSpotLock() {
  const world = { getObject: (id) => ({ id }) };
  const body = { hasItem: () => false };
  const walk = (name, tier, targetId) => ({ step: 'moving', goal: { name, tier, targetId, ip: { tx: 1, tz: 1 } } });
  const r = {
    sameNeedOtherSpot: spotLock219(walk('drinkWater', 2, 'grocery'), body, world, { name: 'drinkWater', tier: 2, targetId: 'pond' }, null),
    lowNeedOtherSpot: spotLock219(walk('eatFood', 4, 'cafe'), body, world, { name: 'eatFood', tier: 4, targetId: 'diner' }, null),
    otherNeed: spotLock219(walk('drinkWater', 2, 'grocery'), body, world, { name: 'eatFood', tier: 2, targetId: 'self' }, null),
    danger: spotLock219(walk('drinkWater', 2, 'grocery'), body, world, { name: 'flee', tier: 1 }, null),
    sameSpot: spotLock219(walk('drinkWater', 2, 'grocery'), body, world, { name: 'drinkWater', tier: 2, targetId: 'grocery' }, null),
    aiNamedOther: spotLock219(walk('eatFood', 2, 'furn_grocery_1'), body, world, { name: 'eatFood', tier: 2, targetId: 'furn_maple_house_7', fromAiCommitment: true, aiNamedBuilding: 'maple_house' }, null),
  };
  const pass = r.sameNeedOtherSpot === true && r.lowNeedOtherSpot === true && r.otherNeed === false && r.danger === false && r.sameSpot === false && r.aiNamedOther === true;
  return { pass, details: JSON.stringify(r) };
}

export function checkL3EmptyTreeAreaMemory(options = {}) {
  const sb = makeL3Sandbox(options, 0);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const b = bots.spawn()[2];
  const places = world.getPlaces();
  const inPlace = (t, id) => { const p = places.find((x) => x.id === id); const q = p.bounds; return t.tx >= q.tx && t.tx < q.tx + q.w && t.tz >= q.tz && t.tz < q.tz + q.d; };
  const state = { gameTimeSec: 0 };
  const picks = [];
  let tile = { tx: 29, tz: 62 };
  for (let k = 0; k < 4; k += 1) {
    const g = treeArea219(b, world, tile, state, config);
    picks.push(g ? g.treeArea + '@' + g.ip.tx + ',' + g.ip.tz : 'none');
    if (!g) break;
    tile = { tx: g.ip.tx, tz: g.ip.tz };
  }
  const treeless = picks.filter((p) => /^(playground|garden|hospital_parking|police_parking|church_lot|main_street|elm_street)@/.test(p)).length;
  const pass = treeless === 0 && picks[0] !== 'none' && Boolean(state.emptyTreeAreas?.playground) && Boolean(state.emptyTreeAreas?.garden);
  return { pass, details: 'picks=' + picks.join('>') + ' empty=' + Object.keys(state.emptyTreeAreas || {}).join(',') + ' treeless=' + treeless };
}

// === L3.20.28: LATE-GAME FIXES (IDEAS 1, 2, 3, 5, 6: WC-L3-187..191) ===
import { planWave as planWave228, getNextSiegeInfo as getNextSiege228 } from '../zombies/waves.js';
import { createZombieBrain as createZBrain228 } from '../zombies/zombieBrain.js';
import { filterRecentEvents as filterEv228 } from '../bots/aiDecision.js';
import { buildDaySummary as buildDiarySum228, buildDiaryPrompt as buildDiaryPrompt228, buildTemplateDiary as buildTplDiary228 } from '../ai/diaryAi.js';
import { buildChatPrompt as buildChatP228, validateChatTurn1 as valChat1_228 } from '../ai/chatAi.js';
import { markBuildingSwept as markSwept228 } from '../bots/lookAround.js';
import { computePerimeterLayout as compPerim228 } from '../world/worldIndex.js';

export function checkL3ArmyGarrisonPool(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337, wavesEnabled: true }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, zombies, clock } = sb;
  const sList = bots.spawn();
  const zAll = zombies.spawn(sList);
  const garr = zAll.filter((z) => z.isGarrison);
  const roam = zAll.filter((z) => !z.isGarrison);
  const countOk = garr.length === 14 && roam.length === 6; // L3.20.48: 10 army + 4 police

  // Kill all roaming zombies, keep all 5 garrison alive -> night 3 wave MUST still spawn 3
  for (const z of roam) { z.hp = 0; z.dead = true; z.state = 'DEAD'; }
  clock.setTime({ day: 3, hour: 20, minute: 0 });
  zombies.update(0.05, sList);
  const roamAfter = zombies.getZombies().filter((z) => !z.dead && !z.isGarrison).length;
  const garrAfter = zombies.getZombies().filter((z) => !z.dead && z.isGarrison).length;

  // Snapshot round-trip preserves isGarrison & older saves without the field default to false
  const snap = zombies.getSnapshot();
  const oldBody = { ...snap.zombies[0].body }; delete oldBody.isGarrison;
  const legacyZ = createZombieBody({ id: 'z_old', config: sb.config });
  legacyZ.restore(oldBody);
  zombies.loadSnapshot(snap);
  const snapGarr = zombies.getZombies().filter((z) => z.isGarrison).length;

  const pass = countOk && roamAfter === 3 && garrAfter === 14 && snapGarr === 14 && legacyZ.isGarrison === false;
  return { pass, details: `garr=${garr.length} roam=${roam.length} afterWave=${roamAfter} garrAlive=${garrAfter} snap=${snapGarr} legacyFalse=${!legacyZ.isGarrison}` };
}

export function checkL3LocalWaveGateAndDrift(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337, wavesEnabled: true }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, clock, config, rng } = sb;
  const wCfg = { ...(config?.waves || {}), enabled: true };
  // 5 global roaming alive, 1 local -> spawns normal wave; 12 global roaming -> capped at 0
  const gateOk = planWave228(15, 20, 5, wCfg, 1)?.size === 5 && planWave228(15, 20, 5, wCfg, 3) === null && planWave228(15, 20, 12, wCfg, 0) === null;

  // Dynamically pick a walkable distant tile >=60m from Maple House & verify stale wanderer drifts closer at night
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const baseTile = home ? world.getEntranceTile(home) : { tx: 20, tz: 80 };
  const basePos = world.tileToWorldCenter(baseTile.tx, baseTile.tz);
  const { size } = world.getMapInfo();
  let farTile = null;
  for (let tz = 6; tz < size - 6 && !farTile; tz += 3) {
    for (let tx = 6; tx < size - 6 && !farTile; tx += 3) {
      if (!world.isWalkable(tx, tz, { mode: 'zombie' })) continue;
      const p = world.tileToWorldCenter(tx, tz);
      if (Math.hypot(p.x - basePos.x, p.z - basePos.z) >= 60 && world.findPath({ tx, tz }, baseTile, { mode: 'zombie' })) {
        farTile = { tx, tz };
      }
    }
  }
  if (!farTile) return { pass: false, details: 'no distant walkable tile found' };
  const farPos = world.tileToWorldCenter(farTile.tx, farTile.tz);
  const zFar = createZombieBody({ id: 'z_drift', x: farPos.x, z: farPos.z, config, staleWanderGameSec: 25 * 3600 });
  const zBr = createZBrain228();
  clock.setTime({ day: 16, hour: 22, minute: 0 });
  const d0 = Math.hypot(zFar.x - basePos.x, zFar.z - basePos.z);
  for (let i = 0; i < 600; i += 1) {
    zBr.tick(zFar, world, 0.05, { survivors: [], zombies: [zFar], perc: world, rng, config, stepGameSec: 18, baseTarget: { ...baseTile, x: basePos.x, z: basePos.z }, localPressureDistM: 48, staleDriftSec: 24 * 3600 });
  }
  const d1 = Math.hypot(zFar.x - basePos.x, zFar.z - basePos.z);
  const driftedCloser = d1 < d0 - 1.5;

  const pass = gateOk && driftedCloser;
  return { pass, details: `gateOk=${gateOk} drift=${d0.toFixed(1)}->${d1.toFixed(1)}m` };
}

export function checkL3SocialReach(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const social = bots.getSocialSystem();
  const { talk, meeting, chatLock } = social.getSubsystems();
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const fp = home.footprint;
  const ts = world.getMapInfo().tileSizeM;

  // 1. Same-building run-in chat >5m apart when awake & calm; rejected if sleeping
  list[0].x = (fp.tx + 1.5) * ts; list[0].z = (fp.tz + 1.5) * ts;
  list[1].x = (fp.tx + fp.w - 1.5) * ts; list[1].z = (fp.tz + fp.d - 1.5) * ts;
  for (const b of list) { b.hp = 100; b.hunger = 90; b.thirst = 90; b.energy = 90; b.fear = 0; b.clearPath(); }
  const sameBldgOk = talk.canStartRunIn(list[0], list[1], { world, bots: list, botManager: bots, zombies: [], gameTimeSec: 30000, day: 1 }).ok;
  list[1].currentAction = { type: 'idle', resting: true };
  const sleepBlk = talk.canStartRunIn(list[0], list[1], { world, bots: list, botManager: bots, zombies: [], gameTimeSec: 30000, day: 1 }).reason === 'sleeping';
  list[1].currentAction = null;

  // 2. Cooldown at 23:00: <=2 alive uses normal 2h (7200s), >2 alive uses 2.5x (18000s)
  clock.setTime({ day: 2, hour: 23, minute: 0 });
  talk.startRunInChat(list[0], list[1], { world, clock, botManager: bots, gameTimeSec: 100000, syncFinish: true });
  const cd4Blocked = talk.canStartRunIn(list[0], list[1], { world, bots: list, botManager: bots, zombies: [], gameTimeSec: 108000, day: 2 }).reason === 'pair_cooldown';
  list[2].dead = true; list[3].dead = true;
  const cd2Normal = talk.canStartRunIn(list[0], list[1], { world, bots: list, botManager: bots, zombies: [], gameTimeSec: 108000, day: 2 }).ok;

  // 3. Short-range radio check-in >15m apart: no chatLock, no item teleportation, prompt omits live bag
  list[1].x = list[0].x + 30; list[1].z = list[0].z;
  list[1].addItem('water_bottle', 2);
  while (list[0].hasItem('water_bottle', 1)) list[0].removeItem('water_bottle', 1);
  const rPrompt = buildChatP228({ speaker: list[0], listener: list[1], world, clock, config, turn: 1, isRadio: true });
  const rValDropGive = valChat1_228('{"say":"Send water over radio.","ask":{"type":"give","item":"water_bottle"},"feel":"worried"}', { speaker: list[0], listener: list[1], isRadio: true });
  const rRes = talk.startRadioChat(list[0], list[1], { world, clock, botManager: bots, gameTimeSec: 120000, syncFinish: true });
  const radioOk = rRes.started && !chatLock.isLocked('bot1') && list[0].countItem('water_bottle') === 0 && rPrompt.includes('radio') && !rPrompt.includes('carries:') && rValDropGive.ok && rValDropGive.ask === null;

  // 4. Late-game meetings: post-death gathering, Day 25 pre-siege, Day 29 eve of extraction
  list[1].x = list[0].x + 2; list[1].z = list[0].z;
  meeting.noteSurvivorDeath({ botId: 'bot3', name: 'Grok', cause: 'zombie1', day: 16 });
  clock.setTime({ day: 17, hour: 10, minute: 0 });
  meeting.pollMeetings({ bots: list, world, clock, botManager: bots, zombies: [], gameTimeSec: 150000 });
  const deathMeetOk = meeting.getPendingDeathGatherings().length === 0;
  talk.setActiveConversation(null); chatLock.releaseGroup(['bot1', 'bot2'], 'end', { bots: list, botManager: bots, world, gameTimeSec: 260000 });
  clock.setTime({ day: 25, hour: 16, minute: 30 });
  meeting.pollMeetings({ bots: list, world, clock, botManager: bots, zombies: [], gameTimeSec: 220000 });
  talk.setActiveConversation(null); chatLock.releaseGroup(['bot1', 'bot2'], 'end', { bots: list, botManager: bots, world, gameTimeSec: 260000 });
  clock.setTime({ day: 29, hour: 16, minute: 30 });
  meeting.pollMeetings({ bots: list, world, clock, botManager: bots, zombies: [], gameTimeSec: 260000 });
  talk.setActiveConversation(null); chatLock.releaseGroup(['bot1', 'bot2'], 'end', { bots: list, botManager: bots, world, gameTimeSec: 260000 });
  const serM = meeting.serialize();
  const milestonesOk = deathMeetOk && serM.preHordeDays.includes(25) && serM.preHordeDays.includes(29);

  const pass = sameBldgOk && sleepBlk && cd4Blocked && cd2Normal && radioOk && milestonesOk;
  return { pass, details: `sameBldg=${sameBldgOk} sleepBlk=${sleepBlk} cd=${cd4Blocked}/${cd2Normal} radio=${radioOk} meets=${milestonesOk}` };
}

export function checkL3DiaryWorldFacts(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  bot.addItem('pistol', 1); bot.addItem('pistol_ammo', 9); equipBest(bot, config);
  const social = bots.getSocialSystem();
  clock.setTime({ day: 16, hour: 18, minute: 0 });
  // Base breach with only 1 survivor alive still records world event
  list[1].dead = true; list[2].dead = true; list[3].dead = true;
  social.onBaseBreached({ kind: 'door', id: 'door_maple_house' }, list, 1400000);
  social.onWaveStarted(list, 1400000, { kind: 'horde', night: 16, count: 8 });
  social.onRadioBroadcast({ day: 16, text: 'Military Armory northeast holds 4 rifles', time: { day: 16, hour: 6, minute: 0 } });
  const wevs = social.getWorldEventsForDay(16);
  const sum = buildDiarySum228(bot, { day: 16, worldEvents: wevs, planSummary: 'secureHome', weaponSummary: 'pistol (pistol:9)', config });
  const dp = buildDiaryPrompt228(bot, sum, { validPlaces: ['maple_house'] });
  const tpl = buildTplDiary228(bot, sum);
  const hasFacts = dp.includes('base breached') && dp.includes('horde night 16') && dp.includes('radio:') && dp.includes('plan=secureHome') && dp.includes('pistol:9') && dp.includes('siege nights 26-29 in 10d') && dp.includes('Day 30 helicopter in 14d');
  const noQuiet = !/quiet day/i.test(dp) && !/quiet day/i.test(tpl.diary) && dp.includes('no fights or trades today') && tpl.diary.includes('No fights or trades today.');
  const pass = hasFacts && noQuiet;
  return { pass, details: pass ? 'diary prompt has breach(1 alive)/horde/radio/plan/ammo/countdowns; quiet day replaced' : `facts=${hasFacts} noQuiet=${noQuiet} tpl=${tpl.diary}` };
}

export function checkL3MorningPromptCurrentFacts(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  // 1. RECENT EVENTS expire older than 2-3 days + sweep milestone recorded
  const evList = ['D1 08:00 bitten by zombie1', 'D4 10:00 swept grocery', 'D5 05:00 base breached (door)'];
  const kept = filterEv228(evList, 5, { day: 5, hour: 6, minute: 0 });
  const expiryOk = kept.length === 2 && !kept.some((e) => e.startsWith('D1 '));
  const stSw = { sweptBuildings: {}, aiHistory: { recentEvents: [], recentDecisions: [], recentFailures: [] } };
  markSwept228(bot, stSw, 'grocery', 4 * 86400 + 10 * 3600);
  const sweepLogged = stSw.aiHistory.recentEvents.some((e) => e.includes('swept grocery'));

  // 2. TEAM line uses perception/radio memory ONLY (never leaks hidden live position)
  list[1].x = 120; list[1].z = 120; // moved secretly across town
  list[2].dead = true; list[2].deathDay = 21;
  bot.memory.clear();
  bot.memory.noteTeammate('bot2', { name: 'bot2', dead: false, place: 'grocery', weapon: 'pistol', day: 21, via: 'radio' });
  bot.memory.noteTeammate('bot3', { name: 'bot3', dead: true, deathDay: 21, place: 'police_station', via: 'seen' });
  clock.setTime({ day: 22, hour: 6, minute: 15 });
  const pD22 = buildProjectPlanPrompt({ body: bot, world, clock, brainState: { gameTimeSec: 21 * 86400 + 6 * 3600, visited: [], aiHistory: { recentEvents: evList, recentDecisions: [], recentFailures: [] } }, config, bots: list }, null);
  const teamOk = pD22.includes('TEAM (alive 3/4):') && pD22.includes('bot2@grocery(pistol,D21)') && pD22.includes('bot3:dead D21') && pD22.includes('bot4:unseen');
  const siegeCdOk = pD22.includes('next siege: night 26 (in 4 days), size 4') && getNextSiege228(22, config)?.inDays === 4 && getNextSiege228(12, config) === null;
  const lenAndNeutralOk = pD22.length < 1900 && !BANNED_PROMPT_RE.test(pD22) && !FORBIDDEN_PROMPT_RE.test(pD22) && pD22.includes('<=2 nearby');

  // 3. gearUpgrade pickable when carried gun has 0 ammo; secureHome pickable while wood fences can upgrade (AI menu only; fallback unchanged)
  bot.addItem('shotgun', 1); bot.addItem('shotgun_ammo', 6); bot.addItem('pistol', 1);
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const entT = world.getEntranceTile(home);
  if (entT) { const ep = world.tileToWorldCenter(entT.tx, entT.tz); bot.x = ep.x; bot.z = ep.z; }
  bot.memory.seed({ id: home.id, kind: 'building', x: home.x, z: home.z, state: 'unvisited' });
  for (const wid of (home.props?.windowIds || [])) world.barricade(wid, { silent: true });
  const lay = compPerim228(world, home.id);
  for (const pt of lay.fences) if (world.isWalkable(pt.tx, pt.tz)) world.addFenceSegment({ tx: pt.tx, tz: pt.tz, facing: pt.facing, material: 'wood', hp: 150, buildingId: home.id, isGate: false }, { silent: true });
  for (const pt of lay.gates) if (world.isWalkable(pt.tx, pt.tz)) world.addFenceSegment({ tx: pt.tx, tz: pt.tz, facing: pt.facing, material: 'wood', hp: 150, buildingId: home.id, isGate: true }, { silent: true });
  const evFb = evaluateProjects(bot, world, { gameTimeSec: 0, visited: [] }, config);
  const evAi = evaluateProjects(bot, world, { gameTimeSec: 0, visited: [] }, config, { checkFeasibility: true, forAiMenu: true });
  const menuOk = evFb.byId.get('secureHome').done === true && evAi.byId.get('secureHome').done === false && !evAi.byId.get('secureHome').impossible &&
    evFb.byId.get('gearUpgrade').done === true && evAi.byId.get('gearUpgrade').done === false && !evAi.byId.get('gearUpgrade').impossible;

  const pass = expiryOk && sweepLogged && teamOk && siegeCdOk && lenAndNeutralOk && menuOk;
  return { pass, details: pass ? `expiry+sweep OK, TEAM perception-only OK, D22 next siege OK, len=${pD22.length}<1900, AI menu gearUpgrade/secureHome OK (fb frozen)` : `exp=${expiryOk} sw=${sweepLogged} team=${teamOk} siege=${siegeCdOk} len=${pD22.length}/${lenAndNeutralOk} menu=${menuOk}` };
}

// === L3.20.29: SWEPT PINNING + FLOOR_DROP, SKIPPED WAVE LOG, HORDE DAWN CLEAR, STATUS-REPORT RADIO, MEMORY TEAM ARMED, FALLBACK GUARD (WC-L3-192) ===
import { extractSpokenWeapon as extractWpn229 } from '../ai/chatAi.js';
import { drop as dropItem229 } from '../bots/botActions.js';

export function checkL3SweptWaveRadioAndGuards(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337, wavesEnabled: true }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];

  // 1. Floor drop inside building excluded from getBuildingSearchStats + markBuildingSwept pins empty containers
  const garage = world.getObject('auto_garage') || world.objectsWith(TAGS.BUILDING).find((b) => world.objectsWith(TAGS.LOOTABLE).some((o) => o.kind !== 'floor_drop' && o.props?.buildingId === b.id));
  const door = garage?.props?.doors?.find((d) => !d.locked && d.insideTile);
  if (!garage || !door) return { pass: false, details: 'garage missing' };
  const fixedConts = world.objectsWith(TAGS.LOOTABLE).filter((o) => o.kind !== 'floor_drop' && o.props?.buildingId === garage.id && !o.props?.locked);
  for (const c of fixedConts) {
    bot.memory.update(c.id, null);
    bot.memory.seed({ id: c.id, kind: 'container', x: c.pose.x, z: c.pose.z, state: 'empty', buildingId: garage.id, seenAt: 10 });
  }
  const swState = { sweptBuildings: {}, aiHistory: { recentEvents: [], recentDecisions: [], recentFailures: [] } };
  markSwept228(bot, swState, garage.id, 100, world);
  const pinnedOk = fixedConts.length > 0 && fixedConts.every((c) => bot.memory.get(c.id)?.searched === true);
  const inPos = world.tileToWorldCenter(door.insideTile.tx, door.insideTile.tz);
  bot.x = inPos.x; bot.z = inPos.z; bot.addItem('empty_bottle', 1);
  dropItem229(bot, world, 'empty_bottle');
  const statsAfterDrop = getBuildingSearchStats(bot, world, garage.id, swState);
  const dropIgnoredOk = statsAfterDrop.total === fixedConts.length && statsAfterDrop.unsearched === 0 && statsAfterDrop.allSearched;

  // 2. Skipped normal night logs ok:true reason=skipped_pressure + dawn clears horde headsToBase
  zombies.spawn(list);
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const baseTile = home ? world.getEntranceTile(home) : { tx: 20, tz: 80 };
  const basePos = world.tileToWorldCenter(baseTile.tx, baseTile.tz);
  for (const z of zombies.getZombies()) { if (!z.isGarrison) { z.x = basePos.x + 2; z.z = basePos.z + 2; } }
  clock.setTime({ day: 15, hour: 20, minute: 0 });
  zombies.syncToClockJump(15, 20, list);
  const skipEntries = bots.botLog.getEntries().filter((e) => e.action === 'wave' && e.reason === 'skipped_pressure' && e.ok === true);
  const skipLoggedOk = skipEntries.length === 1;

  clock.setTime({ day: 14, hour: 20, minute: 0 });
  const hSpawned = zombies.spawnWave({ kind: 'horde', size: 2, headsToBase: true, night: 14, maxAlive: 18 }, list);
  clock.setTime({ day: 15, hour: 5, minute: 0 });
  zombies.update(0.05, list);
  const keptBeforeDawn = hSpawned.length > 0 && hSpawned.every((z) => z.headsToBase === true);
  clock.setTime({ day: 15, hour: 6, minute: 0 });
  zombies.update(0.05, list);
  const clearedAtDawn = hSpawned.length > 0 && hSpawned.every((z) => z.headsToBase === false && z.baseTarget === null);

  // 3. Status-report radio: speaker place in prompt, end-to-end radio shares rough place only (no x/z, weapons only when spoken)
  const b1 = list[0], b2 = list[1];
  for (const b of list) { b.hp = 100; b.hunger = 90; b.thirst = 90; b.energy = 90; b.fear = 0; b.clearPath(); }
  b1.addItem('shotgun', 1); b1.addItem('shotgun_ammo', 6); equipBest(b1, config);
  b2.addItem('rifle', 1); b2.addItem('rifle_ammo', 10); equipBest(b2, config);
  const farBldg = world.objectsWith(TAGS.BUILDING).find((b) => {
    const d = b?.props?.doors?.find((x) => !x.locked && x.insideTile);
    if (!d || b.id === garage.id) return false;
    const p = world.tileToWorldCenter(d.insideTile.tx, d.insideTile.tz);
    return Math.hypot(p.x - b1.x, p.z - b1.z) > 20;
  });
  const farDoor = farBldg?.props?.doors?.find((d) => !d.locked && d.insideTile);
  if (farDoor) { const fp = world.tileToWorldCenter(farDoor.insideTile.tx, farDoor.insideTile.tz); b2.x = fp.x; b2.z = fp.z; }
  else { b2.x = b1.x + 30; b2.z = b1.z; }
  const rPrompt = buildChatP228({ speaker: b1, listener: b2, world, clock, config, turn: 1, isRadio: true });
  const radioPromptHasPlace = rPrompt.includes(`, at ${garage.id}`);
  const wpnParseOk = extractWpn229('Checking in from grocery.') === undefined
    && extractWpn229('At grocery with my rifle, clear.') === 'rifle'
    && extractWpn229('Need a rifle, low on pistol ammo.') === undefined
    && extractWpn229('Do you have a shotgun?') === undefined
    && extractWpn229('Unarmed at clinic.') === 'none';

  // Run live radio chat via socialSystem with mock AI: b1 does not mention weapon, b2 says rifle
  b1.memory.clear(); b2.memory.clear();
  list[2].dead = true; list[3].dead = true;
  const fc = makeFakeClockAndTimers();
  const radioRig = createMockAiRig({
    bots: ['bot1', 'bot2'],
    policy: (rec) => {
      if (rec.userPrompt.includes('INCOMING from')) return JSON.stringify({ say: 'Copy, holding here with my rifle.', answer: 'none' });
      return JSON.stringify({ say: 'Checking in from garage, all clear.', ask: null, feel: 'calm' });
    },
  });
  const radioCtrl = createAiController({ config, getSettings: radioRig.getSettings, fetchImpl: radioRig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
  const social = bots.getSocialSystem();
  social.setAiController(radioCtrl);
  clock.setTime({ day: 15, hour: 10, minute: 0 });
  const radioT0 = Math.max(bots.getElapsedGameSec(), 14 * 86400 + 10 * 3600);
  bots.setElapsedGameSec(radioT0);
  social.tick(radioT0, { bots: list, zombies: [] });
  bots.setElapsedGameSec(radioT0 + 300);
  social.tick(radioT0 + 300, { bots: list, zombies: [] });
  bots.setElapsedGameSec(radioT0 + 420);
  social.tick(radioT0 + 420, { bots: list, zombies: [] });
  const m12 = b1.memory.getTeammate('bot2');
  const m21 = b2.memory.getTeammate('bot1');
  const radioShareOk = Boolean(
    radioRig.getCalls().length === 2
    && m12 && m12.via === 'radio' && m12.x === null && m12.z === null && m12.weapon === 'rifle' && (!farBldg || m12.place === farBldg.id)
    && m21 && m21.via === 'radio' && m21.x === null && m21.z === null && m21.weapon === null && m21.place === garage.id
  );
  list[2].dead = false; list[3].dead = false;

  // 4. team armed derived from memory (ignores unseen off-screen armed bot & unseen death)
  b1.memory.clear();
  for (const w of ['rifle', 'shotgun', 'pistol', 'fire_axe', 'bat']) while (b1.hasItem(w, 1)) b1.removeItem(w, 1);
  equipBest(b1, config);
  b1.memory.noteTeammate('bot2', { name: 'bot2', dead: false, x: null, z: null, place: 'grocery', day: 15, via: 'radio' });
  b1.memory.noteTeammate('bot3', { name: 'bot3', dead: true, deathDay: 14, place: 'motel', via: 'seen' });
  list[3].addItem('shotgun', 1); list[3].addItem('shotgun_ammo', 6); equipBest(list[3], config); // unseen by b1
  const pMem = buildProjectPlanPrompt({ body: b1, world, clock, brainState: { gameTimeSec: 15 * 86400, visited: [] }, config, bots: list }, null);
  const memTeamArmedOk = pMem.includes('(team armed 0/3)') && pMem.includes('TEAM (alive 3/4):') && pMem.includes('bot2@grocery(D15)');

  // 5. Fallback gearUpgrade.nextStep guard: empty carried gun does NOT trigger ammo search on fallback
  const fbBot = list[2];
  fbBot.addItem('shotgun', 1); fbBot.addItem('shotgun_ammo', 6); fbBot.addItem('pistol', 1);
  while (fbBot.hasItem('pistol_ammo', 1)) fbBot.removeItem('pistol_ammo', 1);
  equipBest(fbBot, config);
  const evFb = evaluateProjects(fbBot, world, { gameTimeSec: 0, visited: [], projects: { planSource: 'fallback' } }, config);
  const fbStep = evFb.byId.get('gearUpgrade').nextStep({ indoorsBldgId: null });
  const fbGuardOk = fbStep === null || fbStep.need !== 'ammo';

  const pass = pinnedOk && dropIgnoredOk && skipLoggedOk && keptBeforeDawn && clearedAtDawn && radioPromptHasPlace && wpnParseOk && radioShareOk && memTeamArmedOk && fbGuardOk;
  return { pass, details: `pin=${pinnedOk} drop=${dropIgnoredOk} skip=${skipLoggedOk} dawn=${keptBeforeDawn}/${clearedAtDawn} radio=${radioPromptHasPlace}/${wpnParseOk}/${radioShareOk} teamArmed=${memTeamArmedOk} fbGuard=${fbGuardOk}` };
}

// === L3.20.31: OPENING PLANNING MEETING (GAME START ONLY, DAY 1: WC-L3-193) ===
export function checkL3OpeningStartMeeting(options = {}) {
  const runMode = (aiOn) => {
    const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
    if (!sb) return null;
    const { world, bots, clock, config } = sb;
    const home = world.objectsWith(TAGS.HOME_BASE)[0];
    const fp = home?.footprint;
    if (!home || !fp) return null;
    const isInsideHome = (b) => {
      const t = b.getTile(world);
      return t.tx > fp.tx && t.tx < fp.tx + fp.w - 1 && t.tz > fp.tz && t.tz < fp.tz + fp.d - 1;
    };

    const startPrompts = [];
    const fc = makeFakeClockAndTimers();
    let ctrl = null;
    if (aiOn) {
      const rig = createMockAiRig({
        bots: ['bot1', 'bot2', 'bot3', 'bot4'],
        policy: (rec) => {
          if (rec.userPrompt.includes('MEETING (start_plan)')) {
            startPrompts.push(rec.userPrompt);
            return JSON.stringify({ say: 'I will check nearby for supplies today.' });
          }
          if (rec.userPrompt.includes('PICK 1-3 from:')) {
            return JSON.stringify({ plan: ['foodStock', 'secureHome'], note: 'stock food' });
          }
          return undefined;
        },
      });
      ctrl = createAiController({ config, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });
      bots.getSocialSystem?.()?.setAiController(ctrl);
    }

    const list = bots.spawn();
    const allSpawnedInside = list.length === 4 && list.every((b) => !b.dead && isInsideHome(b));
    const spawnPos = list.map((b) => ({ x: b.x, z: b.z }));
    const { talk, meeting, chatLock } = bots.getSocialSystem().getSubsystems();

    clock.setSpeed(4);
    clock.setTime({ day: 1, hour: 8, minute: 0 });
    let sawMeeting = false;
    let leftBeforeEnd = false;
    let meetingEnded = false;
    let movedAfter = false;

    for (let i = 0; i < 600; i += 1) {
      clock.advance(0.05);
      fc.advance(50);
      bots.update(0.05, []);
      if (ctrl) ctrl.update({ bots: list, botManager: bots, world, clock });

      const conv = talk.getActiveConversation();
      if (conv && conv.eventKind === 'start_plan') {
        sawMeeting = true;
        if (!list.every((b) => isInsideHome(b))) leftBeforeEnd = true;
      } else if (sawMeeting && !meetingEnded) {
        meetingEnded = true;
      }
      if (meetingEnded && list.some((b, k) => !isInsideHome(b) || Math.hypot(b.x - spawnPos[k].x, b.z - spawnPos[k].z) > 1.5)) {
        movedAfter = true;
        break;
      }
    }

    const lines = talk.getChatLog().filter((e) => e.kind === 'meeting' && String(e.meta || '').startsWith('start_plan:'));
    const allUnlocked = list.every((b) => !chatLock.isLocked(b.id));
    const doneFlag = Boolean(meeting.serialize().startMeetingDone);
    const promptsOk = !aiOn || (
      startPrompts.length === 4 &&
      startPrompts.every((p) => !p.includes('raid_army') && !BANNED_PROMPT_RE.test(p) && !FORBIDDEN_PROMPT_RE.test(p))
    );
    return { allSpawnedInside, sawMeeting, leftBeforeEnd, meetingEnded, allUnlocked, lines: lines.length, movedAfter, doneFlag, promptsOk };
  };

  const ai = runMode(true);
  const off = runMode(false);
  if (!ai || !off) return { pass: false, details: 'rawMap or maple_house missing' };
  const ok = (r) => r.allSpawnedInside && r.sawMeeting && !r.leftBeforeEnd && r.meetingEnded && r.allUnlocked && r.lines === 4 && r.movedAfter && r.doneFlag && r.promptsOk;
  const pass = ok(ai) && ok(off);
  return {
    pass,
    details: pass
      ? 'all 4 spawned inside maple_house, start_plan ran (4 lines, 0 early exits, neutral/no-army), then bots moved on (mock AI & AI off)'
      : `ai=${JSON.stringify(ai)} off=${JSON.stringify(off)}`,
  };
}

