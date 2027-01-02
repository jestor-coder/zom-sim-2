// === AI_PROMPT ===
// Builds the neutral, factual per-bot project-plan prompt in fixed ordered sections:
// RULES -> SITUATION -> [DANGER NOW] -> BIG PROBLEMS -> DAILY NEEDS -> WHERE THINGS ARE ->
// [DONE / NOT POSSIBLE NOW] -> YESTERDAY -> [CHANGED] -> PICK.
// Plain facts only (numbers, yes/no, distances). Zero commands, hints, advice, or API keys.
// Zero Three.js, zero DOM, zero window.

import { getGardenStats } from '../world/worldIndex.js';
import { hasUsableWeapon, getWeaponsTable } from '../bots/equip.js';
import { getZombiesForWorld } from '../bots/combat.js';
import { resolveDangerConfig, getFreshZombies } from '../bots/dangerModel.js';
import { resolveValuesConfig } from '../bots/itemValue.js';
import { getPlaceRep } from '../bots/placeRep.js';
import { computeForecast, evaluateProjects, PROJECT_IDS } from '../bots/projects.js';
import { resolveWavesConfig, getNextHordeInfo, getNextSiegeInfo } from '../zombies/waves.js';
import { resolveEndgameConfig, resolveHelipad, getHelipadDistanceFromBase, isAiHelipadAllowed } from '../endgame/helicopter.js';
import { getRadioPromptLine } from '../endgame/radioBroadcasts.js';
import { buildBagLine } from './aiDrop.js';
import { getInfectionHoursLeft } from '../bots/infection.js';
import { getBuildingSearchStats } from '../bots/lookAround.js';
import { resolveWeaponPlaceBuilding } from '../bots/weaponChoice.js';
import { resolveAiDecisionConfig, collectNearbyZombies, filterRecentEvents } from '../bots/aiDecision.js';
import { findIndoorsBuilding, getBuildingDoors } from '../bots/targetFinders.js';
import { TAGS, isClosedDoor, computePerimeterLayout } from '../world/worldIndex.js';
import { findSameBuildingSupply } from '../bots/needCommit.js';
import { buildLivePromptFacts, buildTacticalLiveFacts } from './promptFacts.js';

const WOOD_BLDG_RE = /(?:house|maple_house|hardware|garage|warehouse)/i;
const pad2 = (n) => String(Math.floor(Math.max(0, Number(n) || 0))).padStart(2, '0');
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

export function buildAmmoSummary(body, config) {
  if (!body || typeof body.countItem !== 'function') return '';
  const table = getWeaponsTable(config);
  const parts = [];
  for (const [id, spec] of Object.entries(table)) {
    if (!spec?.ammo || !body.hasItem(id, 1)) continue;
    parts.push(`${id}:${body.countItem(spec.ammo)}`);
  }
  return parts.join(', ');
}

function findNearestMemoryKind(body, kind) {
  if (!body?.memory) return null;
  const list = body.memory.recall(kind, body);
  if (!list.length) return null;
  const e = list[0];
  return { id: e.id, distM: Math.round(Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z)) };
}

function buildDangerNowLine(body, world, nowSec, config, ctxOrObs) {
  const parts = [];
  const dCfg = resolveDangerConfig(config);
  const fresh = body ? getFreshZombies(body, dCfg.exitM, nowSec, dCfg.clockSec) : [];
  if (fresh.length) {
    const z0 = fresh[0];
    const chasing = z0.state === 'CHASE' || z0.state === 'ATTACK' || z0.state === 'BREAK_BARRICADE';
    parts.push(`zombie ${round1(z0.dist)}m ${chasing ? 'chasing' : 'nearby'}${fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ''}`);
  }
  const hp = Math.round(Number(body?.hp ?? ctxOrObs?.hp ?? 100));
  const maxHp = Math.round(Number(body?.maxHp ?? ctxOrObs?.maxHp ?? 100));
  if (hp < maxHp) parts.push(`HP ${hp}/${maxHp}`);
  if (body?.infected) parts.push(`INFECTED ${Math.round(body.infectionProgress || 0)}% (~${getInfectionHoursLeft(body, config)}h left — needs antibiotics)`);
  if (ctxOrObs?.bittenToday) parts.push('bitten today');
  else if (ctxOrObs?.bittenYesterday || String(ctxOrObs?.yesterday || '').includes('bitten=yes')) parts.push('bitten yesterday');
  if (ctxOrObs?.weaponChoiceFact) parts.push(String(ctxOrObs.weaponChoiceFact).trim());
  return parts.length ? `DANGER NOW: ${parts.join('; ')}` : '';
}

function buildFoodWhereSummary(body, world, config, brainState = null) {
  if (!body?.memory) return '';
  const knownConts = [];
  for (const e of body.memory.recall(null, body)) {
    if (!e?.id || e.state === 'empty' || e.state === 'broken' || e.state === 'locked' || !Array.isArray(e.contents)) continue;
    const qty = e.contents.reduce((s, c) => s + (c && c.item === 'food' && c.qty > 0 ? Number(c.qty) : 0), 0);
    if (qty <= 0) continue;
    const obj = world?.getObject?.(e.id);
    if (obj && (!obj.tags?.includes(TAGS.LOOTABLE) || obj.props?.locked === true)) continue;
    const dist = Math.round(Math.hypot((Number(e.x) || 0) - body.x, (Number(e.z) || 0) - body.z));
    knownConts.push({ place: obj?.props?.buildingId || e.buildingId || e.id, qty, dist });
  }
  knownConts.sort((a, b) => a.dist - b.dist);
  const foodBldgs = [];
  for (const b of body.memory.recall('building', body)) {
    if (!b?.id) continue;
    const obj = world?.getObject?.(b.id);
    if (obj && obj.props?.locked === true) continue;
    const rep = b.rep || getPlaceRep(b.id, config, obj);
    if (Number(rep?.food ?? 0) < 0.4) continue;
    const st = world ? getBuildingSearchStats(body, world, b.id, brainState) : null;
    const unswept = st ? (st.unsearched > 0 || !b.swept) : (!b.swept && b.state !== 'swept');
    if (!unswept) continue;
    const dist = Math.round(Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z));
    foodBldgs.push({ id: b.id, dist, st });
  }
  foodBldgs.sort((a, b) => a.dist - b.dist);
  const out = [];
  if (knownConts.length) out.push(`food known: ${knownConts.slice(0, 3).map((c) => `${c.place}(x${c.qty}) ${c.dist}m`).join(', ')}`);
  if (foodBldgs.length) out.push(`food places: ${foodBldgs.slice(0, 2).map((p) => `${p.id} ${p.dist}m${p.st?.total ? ` (${p.st.searched}/${p.st.total} searched)` : ''}`).join(', ')}`);
  return out.join('; ');
}

function buildWhereThingsAre(body, world, homeSec, config, brainState = null) {
  if (!body?.memory) return '';
  const parts = [];
  const wpnPlaces = [];
  const woodDists = [];
  for (const b of body.memory.recall('building', body)) {
    if (!b?.id) continue;
    const dist = Math.round(Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z));
    const rep = b.rep || getPlaceRep(b.id, config);
    const st = world ? getBuildingSearchStats(body, world, b.id, brainState) : null;
    const unswept = st ? (st.unsearched > 0 || !b.swept) : (!b.swept && b.state !== 'swept');
    if (unswept && Number(rep?.weapons ?? 0) >= 0.4) wpnPlaces.push({ id: b.id, dist, st });
    if (!b.swept && b.state !== 'swept' && WOOD_BLDG_RE.test(b.id)) woodDists.push(dist);
  }
  wpnPlaces.sort((a, b) => a.dist - b.dist);
  if (wpnPlaces.length) {
    parts.push(`weapons likely ${wpnPlaces.slice(0, 3).map((p) => `${p.id} ${p.dist}m${p.st?.total ? ` (${p.st.searched}/${p.st.total} searched)` : ''}`).join(', ')}`);
  }
  if (homeSec?.woodNeeded > 0) {
    const trees = body.memory.recall('tree', body).filter((t) => t.state === 'intact');
    if (woodDists.length) {
      woodDists.sort((a, b) => a - b);
      const lo = woodDists[0]; const hi = woodDists[Math.min(3, woodDists.length - 1)];
      parts.push(`wood: houses ${lo === hi ? `${lo}m` : `${lo}-${hi}m`} (need ${homeSec.woodNeeded})`);
    } else if (trees.length) {
      const td = Math.round(Math.hypot((Number(trees[0].x) || 0) - body.x, (Number(trees[0].z) || 0) - body.z));
      parts.push(`wood: trees ${td}m (need ${homeSec.woodNeeded})`);
    }
  }
  const foodWhere = buildFoodWhereSummary(body, world, config, brainState);
  if (foodWhere) parts.push(foodWhere);
  return parts.length ? `WHERE THINGS ARE: ${parts.join('; ')}` : '';
}

// === FOCUS OPTION FACTS (L3.20.10): odds, distance, zombies seen near; facts only ===
const FOCUS_FACTS = [
  { label: 'foodStock/waterStock=nearby houses', type: 'house', odds: 'food 80% water 62% wpn 7%' },
  { label: 'weapon=axe/tools', type: 'gear', odds: 'hardware 71% garage 57% warehouse 82%' },
  { label: 'raid_police/raid_army=guns', type: 'guns', odds: 'police 100% (~4 zombies guard it) army_armoury 100% (~5 zombies guard army_base)', day1: { label: 'raid_police=guns', odds: 'police 100% (~4 zombies guard it)' } },
  { label: 'gearUpgrade=better gear/ammo', type: null, odds: '' },
];
function buildFocusFactsLine(body, world, brainState, day = 2) {
  const seenZ = body.memory ? body.memory.recall('zombie', body).filter((z) => z && z.state !== 'DEAD') : [];
  const houses = world.objectsWith(TAGS.BUILDING).filter((b) => /house/i.test(b.id));
  const parts = FOCUS_FACTS.map((f0) => {
    const f = (day === 1 && f0.day1) ? { ...f0, ...f0.day1 } : f0;
    if (!f.type) return f.label;
    const pool = f.type === 'house' ? houses : [];
    const b = f.type === 'house' ? pool.sort((x, y) => Math.hypot(x.pose.x - body.x, x.pose.z - body.z) - Math.hypot(y.pose.x - body.x, y.pose.z - body.z))[0] : resolveWeaponPlaceBuilding(world, body, f.type, brainState);
    if (!b) return f.label + ': ' + f.odds;
    const dist = Math.round(Math.hypot((Number(b.pose?.x) || 0) - body.x, (Number(b.pose?.z) || 0) - body.z));
    const zc = seenZ.filter((z) => Math.hypot((Number(z.x) || 0) - (Number(b.pose?.x) || 0), (Number(z.z) || 0) - (Number(b.pose?.z) || 0)) <= 20).length;
    return f.label + ': ' + f.odds + ', ' + b.id + ' ' + dist + 'm z' + zc;
  });
  return 'FOCUS FACTS: ' + parts.join('; ');
}
// === L3.20.14 MAIN GOAL + STATUS FACTS (facts only) ===
function buildMainGoalLines(body, world, brainState, fc, config, armed) {
  const ps = brainState?.projects;
  if (!ps || !ps.mainGoal || !body) return [];
  const mg = String(ps.mainGoal);
  let goalTxt = mg;
  if (mg === 'secureHome') {
    const full = makeHomeFactsForPrompt(world, fc, config);
    goalTxt = `protect house ${full.pct}% (doors ${full.doors}, windows ${full.wins}, fence ${full.fencePct}%, fence material ${full.mat})`;
  }
  const water = round1(Number(fc?.waterDays || 0)); const food = round1(Number(fc?.foodDays || 0));
  const out = [`MAIN GOAL: ${goalTxt}. STATUS: ${armed ? 'armed' : 'unarmed'}; water ~${water} day; food ~${food} day.`];
  if (ps.sideTripDoneFact) out.push(`SIDE TRIP: ${String(ps.sideTripDoneFact)}.`);
  return out;
}
function makeHomeFactsForPrompt(world, fc, config) {
  const hs = fc?.homeSec || {};
  const doors = `${Number(hs.doorBarricaded || 0)}/${Number(hs.doorTotal || 0)}`; const wins = `${Number(hs.winBarricaded || 0)}/${Number(hs.winTotal || 0)}`;
  const fencePct = Math.round(Number(hs.fencePct || 0));
  const counts = { wood: 0, concrete: 0, steel: 0 };
  if (world && hs.homeId && typeof world.objectAt === 'function') {
    try {
      const { fences, gates } = computePerimeterLayout(world, hs.homeId);
      for (const pt of [...fences, ...gates]) for (const o of world.objectAt(pt.tx, pt.tz)) {
        if (o.kind === 'fence_segment' && !o.props?.broken) { const m = String(o.props?.material || 'wood'); if (m in counts) counts[m] += 1; }
      }
    } catch { /* ignore */ }
  }
  const built = counts.wood + counts.concrete + counts.steel;
  const mat = built ? Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] : 'none';
  const barTotal = Number(hs.barricadeTotal || 0); const barDone = Number(hs.barricadedCount || 0);
  const upg = built ? (counts.concrete + 2 * counts.steel) / (2 * built) : 0;
  const pct = Math.round(Number(hs.progress || 0) * 100);
  return { pct, doors, wins, fencePct, mat };
}

// === BUILD_PROJECT_PLAN_PROMPT (Task 1: fixed ordered factual sections) ===
export function buildProjectPlanPrompt(ctxOrObs, validProjectIds = null) {
  const isRich = Boolean(ctxOrObs && typeof ctxOrObs === 'object' && ctxOrObs.body && ctxOrObs.world);
  const body = isRich ? ctxOrObs.body : null;
  const world = isRich ? ctxOrObs.world : null;
  const clock = isRich ? ctxOrObs.clock : null;
  const config = isRich ? (ctxOrObs.config || null) : null;
  const brainState = isRich ? (ctxOrObs.brainState || null) : null;
  const ids = Array.isArray(validProjectIds) && validProjectIds.length ? validProjectIds : PROJECT_IDS;

  const tInfo = clock?.getTime?.() || world?.getTime?.() || ctxOrObs?.clock || { day: 1, hour: 6, minute: 0, phase: 'dawn' };
  const day = Math.max(1, Math.floor(Number(tInfo.day ?? 1)));
  const hh = pad2(tInfo.hour ?? 6);
  const mm = pad2(tInfo.minute ?? 0);
  const phase = String(tInfo.phase || (tInfo.isNight ? 'night' : 'day'));
  const nextHordeInfo = getNextHordeInfo(day, config);
  const eCfg = resolveEndgameConfig(config);
  const daysToHeli = Math.max(0, eCfg.day - day);

  const fc = isRich
    ? (ctxOrObs.forecast || computeForecast(body, world, brainState, config))
    : { foodDays: 0, waterDays: 0, homeSec: { doorBarricaded: 0, doorTotal: 0, winBarricaded: 0, winTotal: 0, fencePct: 0, woodNeeded: 0 }, nowSec: 0 };
  const ev = isRich
    ? (ctxOrObs.projectsEval || evaluateProjects(body, world, brainState, config, { forecast: fc, checkFeasibility: true, forAiMenu: true }))
    : null;
  const hs = fc.homeSec || {};

  const botId = body?.id || ctxOrObs?.botId || 'bot1';
  const armed = isRich ? hasUsableWeapon(body, config) : Boolean(ctxOrObs?.heldItem);
  const held = body?.heldItem || ctxOrObs?.heldItem || 'none';
  const ammoStr = buildAmmoSummary(body, config);
  const hunger = Math.round(Number(body?.hunger ?? ctxOrObs?.needs?.hunger ?? 100));
  const thirst = Math.round(Number(body?.thirst ?? ctxOrObs?.needs?.thirst ?? 100));
  const energy = Math.round(Number(body?.energy ?? ctxOrObs?.needs?.energy ?? 100));

  // Team armed count & plain perception/radio TEAM roster line (never reveals hidden live state)
  let teamArmedPart = '';
  let teamLine = '';
  const rawBots = Array.isArray(ctxOrObs?.bots) ? ctxOrObs.bots.filter(Boolean) : [];
  if (rawBots.length && body) {
    const others = rawBots.filter((b) => b.id !== body.id);
    let knownDead = body.dead ? 1 : 0;
    let knownArmed = (!body.dead && armed) ? 1 : 0;
    const entries = [];
    for (const o of others) {
      const mem = body.memory?.getTeammate?.(o.id) || null;
      const nm = (o.name && !/^bot\s*\d+$/i.test(o.name)) ? o.name : o.id;
      if (mem?.dead) {
        knownDead += 1;
        entries.push(`${nm}:dead D${mem.deathDay || '?'}`);
      } else if (mem?.escaped) {
        entries.push(`${nm}:escaped`);
      } else if (mem) {
        if (mem.weapon && mem.weapon !== 'none') knownArmed += 1;
        const wShort = mem.weapon === 'fire_axe' ? 'axe' : mem.weapon;
        entries.push(wShort ? `${nm}@${mem.place}(${wShort},D${mem.day})` : `${nm}@${mem.place}(D${mem.day})`);
      } else {
        entries.push(`${nm}:unseen`);
      }
    }
    const knownAlive = Math.max(0, rawBots.length - knownDead);
    if (knownAlive > 0) teamArmedPart = ` (team armed ${knownArmed}/${knownAlive})`;
    if (rawBots.length > 1) teamLine = `TEAM (alive ${knownAlive}/${rawBots.length}): ${entries.join(', ')}`;
  } else if (rawBots.length) {
    const allBots = rawBots.filter((b) => !b.dead);
    if (allBots.length) {
      const tArmed = allBots.filter((b) => hasUsableWeapon(b, config)).length;
      teamArmedPart = ` (team armed ${tArmed}/${allBots.length})`;
    }
  }

  // Zombies alive & killed (only when known cheaply from world lookup or ctx)
  const worldZ = world ? getZombiesForWorld(world) : [];
  const hasZStats = Number.isFinite(ctxOrObs?.zombiesAlive) || worldZ.length > 0;
  const zAlive = Number.isFinite(ctxOrObs?.zombiesAlive) ? ctxOrObs.zombiesAlive : worldZ.filter((z) => z && !z.dead && z.hp > 0).length;
  const zKilled = Number.isFinite(ctxOrObs?.killsTotal) ? ctxOrObs.killsTotal : worldZ.filter((z) => z && (z.dead || z.hp <= 0)).length;

  const doorPct = hs.doorTotal ? Math.round((Number(hs.doorBarricaded || 0) / hs.doorTotal) * 100) : 0;
  const winPct = hs.winTotal ? Math.round((Number(hs.winBarricaded || 0) / hs.winTotal) * 100) : 0;
  const fencePct = Math.round(Number(hs.fencePct || 0));
  const wCfg = resolveWavesConfig(config);
  const wavePart = day >= wCfg.firstNight ? `wave tonight ${pad2(wCfg.spawnHour)}:00` : `waves start night ${wCfg.firstNight} ${pad2(wCfg.spawnHour)}:00`;

  const bigParts = [
    `${armed ? `armed (${held}${ammoStr ? `, ammo ${ammoStr}` : ''})` : 'NOT armed'}${teamArmedPart}`,
    ...(hasZStats ? [`zombies alive ${zAlive}, killed ${zKilled}`] : []),
    `${hs.doorTotal <= 1 ? 'house door main' : `house door ${doorPct}%`} windows ${winPct}% fence ${fencePct}%`,
    wavePart,
  ];
  const nextSiegeInfo = !nextHordeInfo ? getNextSiegeInfo(day, config) : null;
  const scheduleFacts = [];
  if (nextHordeInfo) scheduleFacts.push(`next horde: night ${nextHordeInfo.night} (in ${nextHordeInfo.inDays} ${nextHordeInfo.inDays === 1 ? 'day' : 'days'}), size ${nextHordeInfo.size}`);
  if (nextSiegeInfo) scheduleFacts.push(`next siege: night ${nextSiegeInfo.night} (in ${nextSiegeInfo.inDays} ${nextSiegeInfo.inDays === 1 ? 'day' : 'days'}), size ${nextSiegeInfo.size}`);
  if (day <= wCfg.siege.lastNight) scheduleFacts.push(`siege: nights ${wCfg.siege.firstNight}-${wCfg.siege.lastNight}, ${wCfg.siege.size} per night`);
  const hrNow = Number.isFinite(tInfo.hourFloat) ? tInfo.hourFloat : Number(tInfo.hour ?? 6);
  const dawnH = Number(config?.time?.dawn ?? 6);
  if (day > eCfg.day - 1 || (day === eCfg.day - 1 && hrNow >= dawnH)) {
    const pad = world ? resolveHelipad(world, config) : null;
    const distBase = world ? getHelipadDistanceFromBase(world, config) : null;
    const padLbl = pad?.label || 'hospital helipad';
    scheduleFacts.push(`helicopter: D${eCfg.day} ${pad2(eCfg.arriveHour)}:00-${pad2(eCfg.departHour)}:00 at ${padLbl}${Number.isFinite(distBase) ? `, ${distBase} m from base` : ''}`);
  }

  // DAILY NEEDS: days carried + carry limit so a full carry does not read as low
  const vc = resolveValuesConfig(config);
  const tRate = Math.max(0.5, Number(config?.needs?.thirstPerGameHour ?? 6)) * 24;
  const hRate = Math.max(0.5, Number(config?.needs?.hungerPerGameHour ?? 2)) * 24;
  const maxWaterCarryDays = round1((Math.max(1, vc.waterCarryMax) * 40) / tRate);
  const maxFoodCarryDays = round1((Math.max(1, Number(config?.bots?.maxStack ?? 10)) * 35) / hRate);
  const nearWater = findNearestMemoryKind(body, 'water_source');
  const nearGarden = findNearestMemoryKind(body, 'garden_plot');
  const gStats = world ? getGardenStats(world, fc.nowSec) : [];
  const ripeGardens = gStats.filter((g) => g.state === 'ripe').length;
  const waterPart = `water ${Number(fc.waterDays || 0)}d carried (max carry ~${maxWaterCarryDays}d)${nearWater ? `, ${nearWater.id} ${nearWater.distM}m` : ''}`;
  const foodPart = `food ${Number(fc.foodDays || 0)}d (max carry ~${maxFoodCarryDays}d)${nearGarden ? `, garden ${nearGarden.distM}m (${ripeGardens}/${gStats.length} ripe)` : ''}`;

  // Menu partition: DONE, NOT POSSIBLE NOW, and PICK (possible + not done; fallback to full list if empty)
  const doneIds = [];
  const impossibleItems = [];
  const pickIds = [];
  for (const id of ids) {
    const p = ev?.byId?.get(id);
    if (!p) { pickIds.push(id); continue; }
    if (p.done) doneIds.push(id);
    else if (p.impossible) impossibleItems.push(`${id} (${p.impossibleReason || 'unavailable'})`);
    else pickIds.push(id);
  }
  const baseMenu0 = pickIds.length ? pickIds : ids;
  const baseMenu = day === 1 ? baseMenu0.filter((x) => x !== 'raid_army') : baseMenu0; // L3.20.12: no army on day 1
  const withHeli = isAiHelipadAllowed(tInfo, config) && !baseMenu.includes('go_helipad') ? [...baseMenu, 'go_helipad'] : baseMenu;
  const menuIds = (ctxOrObs?.weaponChoiceFact
    ? [...withHeli, ctxOrObs.weaponChoicePlace ? `get_weapon:${ctxOrObs.weaponChoicePlace}` : 'get_weapon']
    : withHeli);
  menuIds.sort((a, b) => (a < b ? -1 : (a > b ? 1 : 0)));
  const statusParts = [];
  if (doneIds.length) statusParts.push(`DONE: ${doneIds.join(', ')}`);
  if (impossibleItems.length) statusParts.push(`NOT POSSIBLE NOW: ${impossibleItems.join('; ')}`);

  const aiDecCfg = resolveAiDecisionConfig(config);
  const dangerLine = buildDangerNowLine(body, world, fc.nowSec, config, ctxOrObs);
  const whereLine = buildWhereThingsAre(body, world, hs, config, brainState);
  const yesterdayLine = String(ctxOrObs?.yesterday || 'none');
  const lastNote = String(ctxOrObs?.lastNote ?? brainState?.projects?.aiNote ?? '').trim();
  const diaryIntentionLine = ctxOrObs?.diaryIntentionLine ? String(ctxOrObs.diaryIntentionLine).trim() : '';
  const promiseLine = ctxOrObs?.promiseLine ? String(ctxOrObs.promiseLine).trim() : '';
  const changedFact = ctxOrObs?.changedFact ? String(ctxOrObs.changedFact).trim() : '';

  const bagLine = buildBagLine(body, config);
  const radioLine = getRadioPromptLine(tInfo, config);
  const freshRecentEvents = filterRecentEvents(brainState?.aiHistory?.recentEvents, day, tInfo).slice(-3);
  const liveFactLines = (isRich && body && world)
    ? buildLivePromptFacts({ body, world, clock, brainState, config, bots: rawBots, squadFact: ctxOrObs?.squadFact || null })
    : [];
  const lines = [
    'RULES:',
    `Reply JSON only: {"plan":["id1","id2"],"stance":"cautious|normal|bold","drop":[],"note":"<max 15w>"}. 1-3 PICK ids (optional id:place). Budget: ${aiDecCfg.callsPerBotPerDay}/day/bot.`,
    'Waves 20:00 from night 3 (<=2 nearby). Hordes nights 7, 14, 21. Siege nights 26-29. Helicopter Day 30 06:00-08:00.',
    '',
    `SITUATION (bot=${botId}${body?.name && !/^bot\s*\d+$/i.test(body.name) ? `, name=${body.name}` : ''}, Day ${day}, ${hh}:${mm} - ${phase}, ${daysToHeli} days to helicopter)`,
    ...(radioLine ? [radioLine] : []),
    ...(dangerLine ? [dangerLine] : []),
    `BIG PROBLEMS: ${bigParts.join('; ')}`,
    ...(teamLine ? [teamLine] : []),
    ...scheduleFacts,
    `DAILY NEEDS: ${waterPart}; ${foodPart}; hunger=${hunger} thirst=${thirst} energy=${energy}`,
    ...liveFactLines,
    ...(bagLine ? [bagLine] : []),
    ...(whereLine ? [whereLine] : []),
    ...(world && body ? [buildFocusFactsLine(body, world, brainState, day)] : []),
    ...(statusParts.length ? [statusParts.join(' | ')] : []),
    `YESTERDAY: ${yesterdayLine}${lastNote ? ` | last_note: "${lastNote}"` : ''}`,
    ...(freshRecentEvents.length ? [`RECENT EVENTS: ${freshRecentEvents.join('; ')}`] : []),
    ...(brainState?.aiHistory?.recentFailures?.length ? [`RECENT FAILURES: ${brainState.aiHistory.recentFailures.slice(-3).join('; ')}`] : []),
    ...(diaryIntentionLine ? [diaryIntentionLine] : []),
    ...(promiseLine ? [promiseLine] : []),
    ...(changedFact ? [`CHANGED: ${changedFact}`] : []),
    ...buildMainGoalLines(body, world, brainState, fc, config, armed), // L3.20.14
    `PICK 1-3 from: ${menuIds.join(', ')}`,
  ];
  return lines.join('\n');
}

// === BUILD_TACTICAL_PROMPT (compact, <300w, plain facts & neutral options only, zero hints/commands) ===
export function buildTacticalPrompt({ body, world, clock, brainState, config, trigger, zombies = null, bots = null, squadFact = null } = {}) {
  if (!body || !world || !trigger) return '';
  const tInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0, phase: 'day' };
  const day = Math.max(1, Math.floor(Number(tInfo.day ?? 1)));
  const hh = pad2(tInfo.hour ?? 8), mm = pad2(tInfo.minute ?? 0);
  const phase = String(tInfo.phase || (tInfo.isNight ? 'night' : 'day'));
  const eCfg = resolveEndgameConfig(config);
  const daysToHeli = Math.max(0, eCfg.day - day);
  const nowSec = Number(brainState?.gameTimeSec ?? 0);
  const curTile = body.getTile(world);
  const indoorsRec = trigger.indoorsRec || findIndoorsBuilding(body, world, curTile);
  const bldgId = indoorsRec?.obj?.id || null;
  const zList = Array.isArray(trigger.zombies) ? trigger.zombies : collectNearbyZombies(body, world, nowSec, zombies, config);

  const fp = indoorsRec?.obj?.footprint;
  const isInsideZ = (z) => {
    if (!fp) return false;
    const zt = world.worldToTile(z.x, z.z);
    return zt.tx > fp.tx && zt.tx < fp.tx + fp.w - 1 && zt.tz > fp.tz && zt.tz < fp.tz + fp.d - 1;
  };
  const insideCount = fp ? zList.filter(isInsideZ).length : 0;
  const within5 = zList.filter((z) => z.dist <= 5.0);
  const mid5_15 = zList.filter((z) => z.dist > 5.0 && z.dist <= 15.0);
  const zDesc = (z) => `${round1(z.dist)}m ${(z.state === 'CHASE' || z.state === 'ATTACK' || z.state === 'BREAK_BARRICADE') ? 'chasing' : 'wandering'}`;
  const threatParts = [`${zList.length} total`];
  if (within5.length) threatParts.push(`${within5.length} <=5m (${within5.slice(0, 3).map(zDesc).join(', ')})`);
  if (mid5_15.length) threatParts.push(`${mid5_15.length} at 5-15m (${mid5_15.slice(0, 2).map(zDesc).join(', ')})`);
  if (bldgId) threatParts.push(`${insideCount} inside building`);

  let exitLine = '';
  if (indoorsRec?.obj) {
    const doors = getBuildingDoors(world, indoorsRec.obj);
    const doorSummary = doors.map((d) => `${d.id}(${d.props?.state === 'barricaded' || d.props?.boarded ? 'barricaded' : (d.props?.locked ? 'locked' : (isClosedDoor(d) ? 'closed' : 'open'))})`).join(', ');
    const wins = (indoorsRec.obj.props?.windowIds || []).map((id) => world.getObject(id)).filter((w) => w && !w.props?.boarded && w.props?.state !== 'barricaded').length;
    exitLine = `EXITS: doors [${doorSummary || 'none'}]; unboarded windows=${wins}.`;
  }

  const held = hasUsableWeapon(body, config) ? (body.heldItem || 'armed') : 'none (unarmed)';
  const ammoStr = buildAmmoSummary(body, config);
  const inv = typeof body.getInventory === 'function' ? body.getInventory() : (body.inventory || []);
  const carryStr = inv.map((s) => `${s.item}${s.qty > 1 ? ` x${s.qty}` : ''}`).join(', ') || 'empty';
  let roomStock = '';
  if (bldgId) {
    const found = ['food', 'water_bottle', 'antibiotics'].filter((it) => findSameBuildingSupply(body, world, curTile, bldgId, it, null, brainState));
    if (found.length) roomStock = ` | same-building supplies: ${found.join(', ')}`;
  }

  const placeParts = [];
  if (body.memory) {
    const bList = body.memory.recall('building', body).filter((b) => b?.id && b.id !== bldgId).slice(0, 4);
    for (const b of bList) {
      const dist = Math.round(Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z));
      const st = getBuildingSearchStats(body, world, b.id, brainState);
      placeParts.push(`${b.id} ${dist}m (${st.searched}/${st.total} searched${st.hasAntibiotics ? ', antibiotics seen' : ''})`);
    }
  }

  const hist = brainState?.aiHistory || {};
  const optLines = (trigger.options || []).map((o) => `- ${o.id}: ${o.desc}`);
  const lines = [
    'RULES:',
    'Reply JSON only: {"action":"<id>","target":"<optional_id>","note":"<max 15 words>"}. Pick 1 action from OPTIONS.',
    `GOAL/STAKES: Helicopter lands Day ${eCfg.day} ${pad2(eCfg.arriveHour)}:00-${pad2(eCfg.departHour)}:00; living survivors board and escape, dead survivors do not respawn. Death occurs at HP 0 (bites, hunger 0, or thirst 0) or infection 100% (cured by antibiotics).`,
    '',
    `SITUATION: ${body.id}${body.name && !/^bot\s*\d+$/i.test(body.name) ? ` (${body.name})` : ''}, Day ${day}, ${hh}:${mm} (${phase}), ${daysToHeli} days to helicopter. Location: ${bldgId ? `indoors ${bldgId}` : 'outdoors'}.`,
    `EVENT: ${trigger.triggerKind} (${trigger.fact || 'triggered'}).`,
    ...(exitLine ? [exitLine] : []),
    `THREATS: ${threatParts.join('; ')}.`,
    `BODY: HP ${Math.round(body.hp)}/${Math.round(body.maxHp || 100)}, hunger ${Math.round(body.hunger)}, thirst ${Math.round(body.thirst)}, energy ${Math.round(body.energy)}, infected=${body.infected ? `yes(${Math.round(body.infectionProgress || 0)}%)` : 'no'}.`,
    `GEAR: weapon=${held}${ammoStr ? ` (${ammoStr})` : ''}; bag(${inv.length}/${body.maxSlots || 8}): ${carryStr}${roomStock}.`,
    ...buildTacticalLiveFacts({ body, world, clock, brainState, config, bots, squadFact }),
    ...(() => { const re = filterRecentEvents(hist.recentEvents, day, tInfo).slice(-3); return re.length ? [`RECENT EVENTS: ${re.join('; ')}.`] : []; })(),
    ...(hist.recentDecisions?.length ? [`LAST CHOICES: ${hist.recentDecisions.slice(-3).join('; ')}.`] : []),
    ...(hist.recentFailures?.length ? [`RECENT FAILURES: ${hist.recentFailures.slice(-2).join('; ')}.`] : []),
    ...(placeParts.length ? [`KNOWN PLACES: ${placeParts.join('; ')}.`] : []),
    ...(() => { const fw = buildFoodWhereSummary(body, world, config, brainState); return fw ? [`KNOWN FOOD: ${fw}.`] : []; })(),
    'OPTIONS:',
    ...optLines,
  ];
  return lines.join('\n');
}
