// === REPLAN_TRIGGERS ===
// Pure detector for the 6 mid-day AI rethink triggers (facts & numbers only, zero hints/urgency words).
// Feeds the existing aiController.notifyBigEvent door — never sends API requests directly.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { getWeaponsTable } from '../bots/equip.js';
import { computeForecast } from '../bots/projects.js';
import { evaluateWeaponChoiceTrigger } from '../bots/weaponChoice.js';

export const REPLAN_TRIGGER_IDS = Object.freeze([
  'need_low',
  'chased_unsafe',
  'chased_unarmed',
  'key_item',
  'blocked_by_other',
  'forecast_wrong',
  'door_blocked',
]);

const GUN_IDS = ['pistol', 'shotgun', 'rifle'];
const pad2 = (n) => String(Math.floor(Math.max(0, Number(n) || 0))).padStart(2, '0');

function getActivePlanIds(brainState) {
  const ps = brainState?.projects;
  return Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length ? ps.dailyPlan : [];
}

function placeRiskAt(x, z, zombies, nowSec) {
  let score = 0;
  for (const zmb of zombies) {
    if (!zmb || zmb.state === 'DEAD') continue;
    if (Math.hypot((Number(zmb.x) || 0) - x, (Number(zmb.z) || 0) - z) > 25) continue;
    const age = Number.isFinite(nowSec) && Number.isFinite(zmb.seenAt) ? Math.max(0, nowSec - zmb.seenAt) : 0;
    score += age <= 21600 ? 1.0 : (age <= 86400 ? 0.5 : 0.2);
  }
  return Math.min(1, Math.round((score / 3) * 100) / 100);
}

// 1. need_low: runway < 1d food/water, 0 ammo for carried gun, or 0 meds while hurt, and plan omits fixer
function checkNeedLow(body, brainState, forecast, config) {
  const plan = getActivePlanIds(brainState);
  const fc = forecast || {};
  if (Number.isFinite(fc.waterDays) && fc.waterDays < 1.0 && !plan.includes('waterStock')) {
    return { id: 'need_low', reason: 'water_runway_low', fact: `water ${fc.waterDays.toFixed(1)} days left, plan has no waterStock` };
  }
  if (Number.isFinite(fc.foodDays) && fc.foodDays < 1.0 && !plan.includes('foodStock') && !plan.includes('gardenUpkeep')) {
    return { id: 'need_low', reason: 'food_runway_low', fact: `food ${fc.foodDays.toFixed(1)} days left, plan has no foodStock` };
  }
  const table = getWeaponsTable(config);
  for (const gId of GUN_IDS) {
    if (body.hasItem?.(gId, 1) && table[gId]?.ammo && body.countItem(table[gId].ammo) === 0 &&
        !plan.includes('weapon') && !plan.includes('localWeapon') && !plan.includes('gearUpgrade')) {
      return { id: 'need_low', reason: 'gun_ammo_zero', fact: `${gId} rounds=0, plan has no weapon or gearUpgrade` };
    }
  }
  const maxHp = Math.max(1, Number(body.maxHp ?? 100));
  const needMed = Boolean((body.infected && body.countItem('antibiotics') === 0) || (Number(body.hp ?? maxHp) <= maxHp * 0.65 && body.countItem('bandage') === 0 && body.countItem('antibiotics') === 0));
  if (needMed && !plan.includes('gearUpgrade') && !plan.includes('explore')) {
    return { id: 'need_low', reason: 'medicine_zero', fact: `hp ${Math.round(body.hp)}/${maxHp}${body.infected ? ' INFECTED' : ''}, bandage=${body.countItem('bandage')} antibiotics=${body.countItem('antibiotics')}` };
  }
  return null;
}

// 2. chased_unsafe: cornered after shelter wait cap, OR chased/bitten in last game hour AND next plan place risk > 0.5
function checkChasedUnsafe(body, world, brainState, nowSec) {
  if (Number.isFinite(brainState?.corneredAtSec) && (nowSec - brainState.corneredAtSec) <= 3600) {
    return { id: 'chased_unsafe', reason: 'cornered', fact: `cornered in ${brainState.corneredBldgId || 'shelter'}; zombie camping outside` };
  }
  const lastFlee = Number(brainState?.lastFleeGameSec);
  const lastBit = Number(brainState?.lastBittenGameSec);
  const recentChase = (Number.isFinite(lastFlee) && (nowSec - lastFlee) <= 3600) ||
    (Number.isFinite(lastBit) && (nowSec - lastBit) <= 3600);
  if (!recentChase || !body?.memory) return null;

  const plan = getActivePlanIds(brainState);
  const nextProj = plan.find((id) => brainState?.projects?.snapshot?.[id]?.status !== 'done') || plan[0];
  if (!nextProj) return null;

  const zombies = body.memory.recall('zombie', body);
  let targetPlace = null;
  if (nextProj === 'secureHome') {
    targetPlace = body.memory.recall('building', body).find((b) => world?.getObject?.(b.id)?.tags?.includes(TAGS.HOME_BASE)) || null;
  } else if (nextProj === 'gearUpgrade') {
    targetPlace = body.memory.get('police_station') || body.memory.get('army_armoury') || null;
  } else if (brainState?.goal?.targetId) {
    targetPlace = body.memory.get(brainState.goal.targetId);
  }
  if (!targetPlace) return null;

  const risk = placeRiskAt(Number(targetPlace.x) || 0, Number(targetPlace.z) || 0, zombies, nowSec);
  if (risk > 0.5) {
    return { id: 'chased_unsafe', reason: `target_risk_${risk}`, fact: `chased within 1h; ${targetPlace.id} zombie risk=${risk} within 25 m` };
  }
  return null;
}

// 3. key_item: owned gun or antibiotics went 0 -> >0 or >0 -> 0 since last check
function checkKeyItem(body, tracker) {
  const gunsNow = GUN_IDS.reduce((n, id) => n + (body.countItem?.(id) || 0), 0);
  const abxNow = body.countItem?.('antibiotics') || 0;
  const prev = tracker.itemSnap;
  tracker.itemSnap = { guns: gunsNow, abx: abxNow };
  if (!prev) return null;
  if ((prev.guns === 0 && gunsNow > 0) || (prev.guns > 0 && gunsNow === 0)) {
    const dir = gunsNow > 0 ? 'found' : 'lost';
    return { id: 'key_item', reason: `gun_${dir}`, fact: `owned guns changed ${prev.guns}->${gunsNow}` };
  }
  if ((prev.abx === 0 && abxNow > 0) || (prev.abx > 0 && abxNow === 0)) {
    const dir = abxNow > 0 ? 'found' : 'lost';
    return { id: 'key_item', reason: `antibiotics_${dir}`, fact: `owned antibiotics changed ${prev.abx}->${abxNow}` };
  }
  return null;
}

// 4. blocked_by_other: another bot in T1/T2 shares the same scarce target or exit/door
function checkBlockedByOther(body, brainState, ctx) {
  const others = Array.isArray(ctx?.otherBots) ? ctx.otherBots : [];
  const myGoal = ctx?.myGoal || brainState?.goal || null;
  if (!others.length) return null;
  const myTarget = myGoal?.targetId || null;
  const myDoor = myGoal?.doorId || null;
  const myNeedMed = Number(body.hp ?? 100) < Number(body.maxHp ?? 100) && body.countItem('bandage') === 0;

  for (const o of others) {
    if (!o || !o.body || o.body.dead || o.body.id === body.id) continue;
    const og = o.goal;
    if (!og || (og.tier !== 1 && og.tier !== 2)) continue;
    if (myDoor && (og.doorId === myDoor || og.targetId === myDoor)) {
      return { id: 'blocked_by_other', reason: `shared_door_${o.body.id}`, fact: `${o.body.id} in T${og.tier} (${og.name}) at shared door ${myDoor}` };
    }
    if (myTarget && og.targetId && og.targetId === myTarget) {
      return { id: 'blocked_by_other', reason: `shared_target_${o.body.id}`, fact: `${o.body.id} in T${og.tier} (${og.name}) on shared target ${myTarget}` };
    }
    if (myNeedMed && og.name === 'heal') {
      return { id: 'blocked_by_other', reason: `shared_medicine_${o.body.id}`, fact: `${o.body.id} in T${og.tier} (heal) while ${body.id} hp=${Math.round(body.hp)} with 0 bandage` };
    }
  }
  return null;
}

// 5. forecast_wrong: wave arrived earlier than schedule OR planned place became empty/swept in memory
function checkForecastWrong(body, world, brainState, tracker, clock) {
  const ps = brainState?.projects;
  const waveSec = ps?.recentWaveAtSec;
  if (Number.isFinite(waveSec) && waveSec !== tracker.seenWaveSec) {
    tracker.seenWaveSec = waveSec;
    const t = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const day = Math.max(1, Math.floor(Number(t.day ?? 1)));
    const hr = Number(t.hour ?? 8);
    if (day < 3 || (hr >= 6 && hr < 20)) {
      return { id: 'forecast_wrong', reason: 'early_wave', fact: `wave arrived Day ${day} ${pad2(hr)}:${pad2(t.minute ?? 0)}, schedule waves start night 3 20:00` };
    }
  }
  const plan = getActivePlanIds(brainState);
  if (body?.memory && plan.includes('gearUpgrade')) {
    const pol = body.memory.get('police_station');
    if (pol && (pol.swept || pol.state === 'swept' || pol.state === 'empty') && !tracker.seenEmptyPlaces.has('police_station')) {
      tracker.seenEmptyPlaces.add('police_station');
      return { id: 'forecast_wrong', reason: 'planned_place_empty', fact: 'police_station marked swept in memory while gearUpgrade is in plan' };
    }
  }
  const tId = brainState?.goal?.targetId;
  if (tId && body?.memory) {
    const m = body.memory.get(tId);
    if (m && m.state === 'empty' && !tracker.seenEmptyPlaces.has(tId)) {
      tracker.seenEmptyPlaces.add(tId);
      return { id: 'forecast_wrong', reason: 'planned_target_empty', fact: `${tId} marked empty in memory while in plan` };
    }
  }
  return null;
}

// 6. door_blocked: home door/barricade or planned target door is broken/destroyed/blocked
function checkDoorBlocked(body, world, brainState, tracker) {
  if (!world) return null;
  const plan = getActivePlanIds(brainState);
  const checkIds = [];
  if (plan.includes('secureHome')) {
    const home = world.objectsWith?.(TAGS.HOME_BASE)?.[0];
    if (home) {
      for (const id of (home.props?.doorIds || [])) checkIds.push({ id, bldgId: home.id, proj: 'secureHome' });
      for (const id of (home.props?.windowIds || [])) checkIds.push({ id, bldgId: home.id, proj: 'secureHome' });
    }
  }
  if (brainState?.goal?.doorId) checkIds.push({ id: brainState.goal.doorId, bldgId: brainState.goal.targetId || 'target', proj: brainState.projects?.activeId || 'plan' });

  for (const item of checkIds) {
    const obj = world.getObject?.(item.id);
    if (!obj) continue;
    const st = String(obj.props?.state || 'intact');
    const isBad = st === 'broken' || st === 'destroyed' || Boolean(obj.props?.locked) ||
      (obj.kind === 'door' && (st === 'barricaded' || obj.props?.boarded) && item.proj !== 'secureHome');
    const prev = tracker.doorStates.get(item.id);
    tracker.doorStates.set(item.id, `${st}|${obj.props?.locked ? 1 : 0}`);
    if (isBad && prev !== undefined && prev !== `${st}|${obj.props?.locked ? 1 : 0}`) {
      return { id: 'door_blocked', reason: `${obj.kind}_${st}`, fact: `${obj.id} state=${st} on ${item.bldgId} while ${item.proj} is in plan` };
    }
  }
  return null;
}

export function createReplanTracker() {
  return {
    lastCheckMin: -1,
    itemSnap: null,
    seenWaveSec: null,
    seenEmptyPlaces: new Set(),
    doorStates: new Map(),
    skipLoggedHour: {},
  };
}

function logReplanSkipOncePerHour(bs, bLog, tNow, botId, trigId, kind, curHour) {
  if (!bLog) return;
  bs.replanTracker.skipLoggedHour ||= {};
  const k = `${trigId}|${kind}`;
  if (bs.replanTracker.skipLoggedHour[k] === curHour) return;
  bs.replanTracker.skipLoggedHour[k] = curHour;
  bLog.record(tNow, botId, 'replan', `skipped ${trigId} ${kind}`, { ok: true, reason: kind });
}

// === CHECK_REPLAN_TRIGGERS ===
export function checkReplanTriggers(body, world, brainState, forecast, ctx = {}) {
  if (!body || body.dead || !world) return null;
  const nowSec = Number.isFinite(ctx.gameTimeSec) ? ctx.gameTimeSec : Number(brainState?.gameTimeSec ?? 0);
  const tracker = ctx.tracker || createReplanTracker();

  return checkNeedLow(body, brainState, forecast, ctx.config) ||
    checkChasedUnsafe(body, world, brainState, nowSec) ||
    checkKeyItem(body, tracker) ||
    checkBlockedByOther(body, brainState, ctx) ||
    checkForecastWrong(body, world, brainState, tracker, ctx.clock) ||
    checkDoorBlocked(body, world, brainState, tracker) ||
    null;
}

// === POLL_REPLAN_TRIGGERS (~1x per game minute per bot, routes through notifyBigEvent or fallback) ===
export function pollReplanTriggers({
  list, world, botManager, clock, config, botMap, curGameSec, curDay, tNow,
  getBotState, notifyBigEvent, hasFetch, callsPerBotPerDay = 40, replanCooldownSec, triggerIdCooldownSec = 14400,
  zombies = null,
}) {
  if (!Array.isArray(list) || !list.length || !world) return;
  const curMin = Math.floor(curGameSec / 60);
  const curHour = Math.floor(curGameSec / 3600);
  const otherSnapshots = list.map((b) => ({ body: b, goal: typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(b.id) : null }));
  const bLog = botManager?.botLog || null;

  for (const body of list) {
    if (!body || body.dead) continue;
    const bs = getBotState(body.id);
    if (bs.botCallsDay !== curDay) { bs.botCallsDay = curDay; bs.botCallsToday = 0; }
    if (bs.replanTracker.lastCheckMin === curMin) continue;
    bs.replanTracker.lastCheckMin = curMin;
    const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(body.id) : null;
    if (!brain) continue;
    const brainState = typeof brain.serialize === 'function' ? brain.serialize() : { gameTimeSec: curGameSec, visited: [], projects: brain.getProjectsState?.() };
    const bSet = botMap[body.id];
    const botAiOn = Boolean(bSet?.enabled && bSet?.apiKey && hasFetch);

    // Fix 2: chased_unarmed trigger (AI-on bots ONLY; exempt from daily_cap=2, gated by 8h repeatAfterGameSec)
    if (botAiOn && bs.pendingBigEvent !== 'chased_unarmed' && bs.pendingBigEvent !== 'hp_low') { // L3.20.40: don't overwrite a waiting hp_low
      const wcTrig = evaluateWeaponChoiceTrigger(body, world, brainState, config, { zombies, nowSec: curGameSec });
      if (wcTrig) {
        if (bs.botCallsToday >= callsPerBotPerDay) {
          logReplanSkipOncePerHour(bs, bLog, tNow, body.id, wcTrig.id, 'cap', curHour);
        } else {
          bs.triggerLastFiredSec[wcTrig.id] = curGameSec;
          notifyBigEvent(wcTrig.id, body.id, wcTrig.fact, { weaponChoicePlace: wcTrig.placeId });
          if (bLog && bs.replanTracker.skipLoggedHour.wcTrig !== curHour) {
            bs.replanTracker.skipLoggedHour.wcTrig = curHour;
            bLog.record(tNow, body.id, 'replan', `trigger=${wcTrig.id} reason=${wcTrig.reason}`, { ok: true, reason: wcTrig.id });
          }
        }
        continue;
      }
    }

    // L3.20.39: hp_low — one AI rethink when HP first drops to 40 or below (owner ask). Facts only.
    // Skips cooldown and daily cap; re-arms only after HP climbs back above 60.
    if (botAiOn) {
      const hpNow = Math.round(Number(body.hp ?? 100)), hpMax = Math.round(Number(body.maxHp ?? 100));
      if (hpNow > 60) bs.hpLowFired = false;
      else if (hpNow <= 40 && !bs.hpLowFired && !bs.pendingBigEvent && !bs.inFlight) {
        bs.hpLowFired = true;
        const fact = `hp ${hpNow}/${hpMax}`;
        notifyBigEvent('hp_low', body.id, fact);
        if (bLog) bLog.record(tNow, body.id, 'replan', `trigger=hp_low reason=${fact}`, { ok: true, reason: 'hp_low' });
        continue;
      }
    }

    const fc = computeForecast(body, world, brainState, config);
    const trig = checkReplanTriggers(body, world, brainState, fc, {
      gameTimeSec: curGameSec, config, clock, tracker: bs.replanTracker,
      myGoal: typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(body.id) : null,
      otherBots: otherSnapshots,
    });
    if (!trig) continue;

    if (botAiOn && bs.lastDawnPlanDay !== curDay) continue; // dawn plan first; mid-day triggers wait for it
    const lastSame = Number(bs.triggerLastFiredSec[trig.id] ?? -Infinity);
    if ((curGameSec - lastSame) < triggerIdCooldownSec) continue;

    if (!botAiOn) {
      bs.triggerLastFiredSec[trig.id] = curGameSec;
      if (typeof brain.recheckPlan === 'function') brain.recheckPlan();
      if (bLog) bLog.record(tNow, body.id, 'replan', `trigger=${trig.id} reason=${trig.reason}`, { ok: true, reason: 'fallback_replan' });
      continue;
    }
    if (bs.botCallsToday >= callsPerBotPerDay) {
      logReplanSkipOncePerHour(bs, bLog, tNow, body.id, trig.id, 'cap', curHour);
      continue;
    }
    if (bs.pendingBigEvent || (curGameSec - bs.lastMiddayReplanSec) < replanCooldownSec) {
      logReplanSkipOncePerHour(bs, bLog, tNow, body.id, trig.id, 'cooldown', curHour);
      continue;
    }
    bs.triggerLastFiredSec[trig.id] = curGameSec;
    bs.lastMiddayReplanSec = curGameSec;
    notifyBigEvent(trig.id, body.id, trig.fact);
    if (bLog) bLog.record(tNow, body.id, 'replan', `trigger=${trig.id} reason=${trig.reason}`, { ok: true, reason: trig.id });
  }
}

// === BARRICADE_BROKEN THROTTLE (Task 2: <= 1 per bot per night OR <= 1 per 6 game hours, stricter) ===
export const BARRICADE_BROKEN_COOLDOWN_SEC = 6 * 3600;

export function computeNightInfo(tNow, config = null) {
  const dawnH = Number(config?.time?.dawn ?? 6);
  const duskH = Number(config?.time?.dusk ?? 18);
  const day = Math.max(1, Math.floor(Number(tNow?.day ?? 1)));
  const hr = Number.isFinite(tNow?.hourFloat) ? tNow.hourFloat : Number(tNow?.hour ?? 8);
  const isNightWin = Boolean(tNow?.isNight || hr >= duskH || hr < dawnH);
  const nightKey = hr < dawnH ? day - 1 : day;
  return { isNightWin, nightKey, throttleKey: isNightWin ? `N${nightKey}` : `D${day}` };
}

export function isBarricadeThrottled(bs, nowSec, nInfo) {
  if (!bs) return false;
  const within6h = Number.isFinite(bs.lastBarricadeBrokenSec) && (nowSec - bs.lastBarricadeBrokenSec) < BARRICADE_BROKEN_COOLDOWN_SEC;
  const sameNight = Boolean(nInfo?.isNightWin && bs.lastBarricadeBrokenNightKey === nInfo.nightKey);
  return within6h || sameNight;
}


