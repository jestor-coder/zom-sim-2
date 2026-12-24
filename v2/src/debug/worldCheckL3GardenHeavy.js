// === WORLD_CHECK_L3_GARDEN_HEAVY ===
// Pure HEAVY Layer 3 Garden + Mock-AI Food Facts check (WC-L3-55): 20 game days headless (4 bots, seed 1337, mock AI).
// Verifies 0 starvation/dehydration deaths, food facts in prompts (0 banned words), outdoor/0-zombie critical_need
// trigger firing with KNOWN FOOD facts, and 0 unknown_action rejections. Zero Three/DOM/window.

import { TAGS, getGardenStats } from '../world/worldIndex.js';
import { createAiController } from '../ai/aiController.js';
import { createFailTraceCollector } from './failTrace.js';
import { makeL3Sandbox, makeFakeClockAndTimers } from './worldCheckL3Step2Heavy.js';
import { createMockAiRig, pickFirstOptionFromPrompt, BANNED_PROMPT_RE } from './mockAiHelper.js';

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

// === WC-L3-55 (HEAVY): 20-DAY MOCK-AI SURVIVAL, FOOD FACTS & CRITICAL_NEED TRIGGER ===
export function checkL3GardenTwentyDaySurvival(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  zombies.spawn(sList);
  const foodStart = countWorldFood(world, sList);
  const fc = makeFakeClockAndTimers();
  const rig = createMockAiRig({
    bots: sList.map((b) => b.id),
    policy: (rec) => {
      if (rec.isTactical) {
        const txt = rec.userPrompt;
        if (txt.includes('EVENT: critical_need')) {
          const opt = txt.includes('- indoor_consume:') ? 'indoor_consume' : (txt.includes('- go_outside_need:') ? 'go_outside_need' : pickFirstOptionFromPrompt(txt));
          return JSON.stringify({ action: opt, target: '', note: 'address need' });
        }
        return JSON.stringify({ action: pickFirstOptionFromPrompt(txt), target: '', note: 'tactical' });
      }
      return JSON.stringify({ plan: ['localWeapon', 'foodStock', 'gardenUpkeep'], note: 'arm and stock food' });
    },
  });
  const aiCfg = { ...(config || {}), ai: { ...(config?.ai || {}), minGapRealSec: 1, tacticalMinGapRealSec: 0 } };
  const ctrl = createAiController({ config: aiCfg, getSettings: rig.getSettings, fetchImpl: rig.fetchImpl, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const gameSecPerCall = 0.05 * 4 * (86400 / dayReal);
  const totalCalls = Math.ceil((20 * 86400) / gameSecPerCall);
  const trace = createFailTraceCollector(config);

  const zeroHungerSec = new Map(sList.map((b) => [b.id, 0]));
  const maxZeroByBot = new Map(sList.map((b) => [b.id, 0]));
  const deaths = []; const starveDeathIds = []; const checkedDead = new Set();

  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    if (i % 4 === 0) {
      fc.advance(2000);
      ctrl.update({ bots: bots.getBots(), botManager: bots, world, clock, gameTimeSec: bots.getElapsedGameSec(), zombies: zombies.getZombies() });
    }
    trace.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id) });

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

  // Probe outdoor 0-zombie critical_need trigger & KNOWN FOOD facts cleanly
  const probeBot = bots.getBots().find((b) => b && !b.dead) || sList[0];
  let critTrigOk = false; let critFoodFactOk = false;
  if (probeBot && !probeBot.dead) {
    const br = bots.getBotBrain(probeBot.id);
    const snap = br.serialize();
    probeBot.hunger = 5;
    br.restore({ ...snap, aiCommitment: null, aiTriggerCooldowns: {} });
    const beforePrompts = rig.getPrompts().length;
    fc.advance(5000);
    clock.setTime({ day: 21, hour: 10, minute: 0 });
    ctrl.update({ bots: [probeBot], botManager: bots, world, clock, gameTimeSec: 21 * 86400 + 36000, zombies: [] });
    const added = rig.getPrompts().slice(beforePrompts);
    const cp = added.find((p) => p.isTactical && p.userPrompt.includes('EVENT: critical_need'));
    critTrigOk = Boolean(cp);
    critFoodFactOk = Boolean(cp && (cp.userPrompt.includes('KNOWN FOOD:') || cp.userPrompt.includes('food known:') || cp.userPrompt.includes('food places:')) && !BANNED_PROMPT_RE.test(cp.userPrompt));
  }

  const allPrompts = rig.getPrompts();
  const hasFoodFacts = allPrompts.some((p) => p.userPrompt.includes('food known:') || p.userPrompt.includes('food places:') || p.userPrompt.includes('KNOWN FOOD:'));
  const bannedCount = allPrompts.filter((p) => BANNED_PROMPT_RE.test(p.userPrompt)).length;
  const unknownRej = ctrl.getDecisionLog().filter((d) => String(d.reason || '').startsWith('unknown_action')).length;

  const allBots = bots.getBots();
  const alive = allBots.filter((b) => !b.dead).length;
  let worstZeroBot = null; let worstZeroSec = 0;
  for (const [id, sec] of maxZeroByBot.entries()) if (sec > worstZeroSec) { worstZeroSec = sec; worstZeroBot = id; }
  const gStats = getGardenStats(world);
  const totalHarvests = gStats.reduce((t, g) => t + g.harvests, 0);
  const foodEaten = Number(bots.botLog.getCounts().eat?.pass || 0);
  const foodLeftKnown = countKnownContainerFood(world, allBots);

  const pass = starveDeathIds.length === 0 && hasFoodFacts && bannedCount === 0 && critTrigOk && critFoodFactOk && unknownRej === 0;
  const details = `20d mock-AI: alive=${alive}/${allBots.length} starve=${starveDeathIds.length} maxZeroH=${(worstZeroSec / 3600).toFixed(1)}h harvests=${totalHarvests} eaten=${foodEaten} known=${foodLeftKnown} foodFacts=${hasFoodFacts} critTrig=${critTrigOk}/${critFoodFactOk} ban=${bannedCount} unkAct=${unknownRej}`;
  if (pass) return { pass, details };
  return {
    pass, details,
    failTrace: trace.buildTrace({
      wcId: 'WC-L3-55', details, world, bots: allBots, zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id), getBotSwitchJournal: (id) => bots.getBotSwitchJournal(id), getBotProjects: (id) => bots.getBotProjects(id),
      botLog: bots.botLog, focusBotIds: starveDeathIds.length ? starveDeathIds.slice(0, 2) : [worstZeroBot || allBots[0]?.id].filter(Boolean),
    }),
  };
}
