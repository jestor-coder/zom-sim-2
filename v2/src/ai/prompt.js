// === AI_PROMPT ===
// Builds the neutral, factual Dawn project-plan prompt (and keeps legacy buildPrompt unused).
// Contains NO API key, NO browser storage data, and NO hints/advice/urgency words.
// Zero Three.js, zero DOM, zero window.

import { TAGS, getGardenStats } from '../world/worldIndex.js';
import { WEAPON_ITEM_IDS, getWeaponsTable } from '../bots/equip.js';
import { computeForecast, evaluateProjects, PROJECT_IDS } from '../bots/projects.js';

const HORDE_NIGHTS = [7, 14, 21];
const pad2 = (n) => String(Math.floor(Math.max(0, Number(n) || 0))).padStart(2, '0');

// Legacy MENU prompt kept unused for compatibility
export function buildPrompt(observation, menu) {
  const obs = observation || {};
  const list = Array.isArray(menu) ? menu : [];
  const clk = obs.clock || { day: 1, time: '08:00', phase: 'day' };
  const n = obs.needs || {};
  const invStr = Array.isArray(obs.inventory) && obs.inventory.length
    ? obs.inventory.map((s) => `${s.item}x${s.qty}`).join(', ')
    : 'empty';
  const goalStr = obs.currentGoal
    ? `${obs.currentGoal.name}${obs.currentGoal.targetId ? `(${obs.currentGoal.targetId})` : ''}`
    : 'none';
  const lines = [
    'RULES:',
    '- Pick ONE high-level goal from MENU below.',
    '- Reply with JSON only: {"goal":"<goal>","targetId":"<id or null>"}',
    '- Use only facts from OBSERVATION and exact entries from MENU.',
    '',
    'OBSERVATION:',
    `survivor: ${obs.name || obs.botId || 'bot1'} (${obs.botId || 'bot1'}) | Day ${clk.day} ${clk.time} (${clk.phase})`,
    `pos: tile(${obs.tile?.tx ?? 0},${obs.tile?.tz ?? 0}) | indoors: ${obs.indoors ? 'yes' : 'no'} | goal: ${goalStr}`,
    `hp: ${obs.hp ?? 100}/${obs.maxHp ?? 100} | hunger:${n.hunger ?? 0} thirst:${n.thirst ?? 0} energy:${n.energy ?? 0} fear:${n.fear ?? 0} injury:${n.injury ?? 0}`,
    `held: ${obs.heldItem || 'none'} | inv: ${invStr}`,
    ...(obs.valuesSummary ? [String(obs.valuesSummary)] : []),
    ...(obs.projectsSummary ? [String(obs.projectsSummary)] : []),
  ];
  const rem = Array.isArray(obs.remembered) ? obs.remembered : [];
  lines.push(`remembered (${rem.length}):`);
  if (!rem.length) lines.push('  (none)');
  else for (const r of rem) lines.push(`  - ${r.id} [${r.kind}:${r.state}] ${r.distM}m`);
  const noises = Array.isArray(obs.noises) ? obs.noises : [];
  if (noises.length) {
    lines.push(`noises (${noises.length}):`);
    for (const ns of noises) lines.push(`  - ${ns.source} ${ns.distM}m`);
  }
  lines.push('', `MENU (${list.length}):`);
  for (const m of list) lines.push(`  ${JSON.stringify({ goal: m.goal, targetId: m.targetId ?? null })}`);
  return lines.join('\n');
}

function computePlaceRisk(placeX, placeZ, zombies, nowSec) {
  let score = 0;
  for (const z of zombies) {
    if (!z || z.state === 'DEAD') continue;
    const d = Math.hypot((Number(z.x) || 0) - placeX, (Number(z.z) || 0) - placeZ);
    if (d > 25) continue;
    const age = Number.isFinite(nowSec) && Number.isFinite(z.seenAt) ? Math.max(0, nowSec - z.seenAt) : 0;
    score += age <= 21600 ? 1.0 : (age <= 86400 ? 0.5 : 0.2);
  }
  return Math.min(1, Math.round((score / 3) * 100) / 100);
}

function buildAmmoSummary(body, config) {
  if (!body || typeof body.countItem !== 'function') return '0';
  const table = getWeaponsTable(config);
  const parts = [];
  for (const [id, spec] of Object.entries(table)) {
    if (!spec?.ammo || !body.hasItem(id, 1)) continue;
    parts.push(`${id}:${body.countItem(spec.ammo)}`);
  }
  return parts.length ? parts.join(', ') : '0';
}

function collectKnownPlaces(body, world, nowSec) {
  const seen = new Set();
  const list = [];
  const zombies = body?.memory ? body.memory.recall('zombie', body) : [];
  if (body?.memory) {
    for (const b of body.memory.recall('building', body)) {
      if (!b?.id || seen.has(b.id)) continue;
      seen.add(b.id);
      const distM = Math.round(Math.hypot((Number(b.x) || 0) - (Number(body.x) || 0), (Number(b.z) || 0) - (Number(body.z) || 0)));
      const risk = computePlaceRisk(Number(b.x) || 0, Number(b.z) || 0, zombies, nowSec);
      list.push({ id: b.id, distM, risk });
    }
  }
  if (world && typeof world.objectsWith === 'function') {
    for (const lz of world.objectsWith(TAGS.LANDING_ZONE)) {
      if (!lz?.id || seen.has(lz.id) || !lz.pose) continue;
      seen.add(lz.id);
      const distM = Math.round(Math.hypot((Number(lz.pose.x) || 0) - (Number(body?.x) || 0), (Number(lz.pose.z) || 0) - (Number(body?.z) || 0)));
      const risk = computePlaceRisk(Number(lz.pose.x) || 0, Number(lz.pose.z) || 0, zombies, nowSec);
      list.push({ id: lz.id, distM, risk });
    }
  }
  list.sort((a, b) => a.distM - b.distM);
  return list;
}

// === BUILD_PROJECT_PLAN_PROMPT (8 neutral factual sections, zero hints/urgency words) ===
export function buildProjectPlanPrompt(ctxOrObs, validProjectIds = null) {
  const isRich = Boolean(ctxOrObs && typeof ctxOrObs === 'object' && ctxOrObs.body && ctxOrObs.world);
  const body = isRich ? ctxOrObs.body : null;
  const world = isRich ? ctxOrObs.world : null;
  const clock = isRich ? ctxOrObs.clock : null;
  const config = isRich ? (ctxOrObs.config || null) : null;
  const brainState = isRich ? (ctxOrObs.brainState || null) : null;
  const ids = Array.isArray(validProjectIds) && validProjectIds.length ? validProjectIds : PROJECT_IDS;

  const tInfo = clock?.getTime?.() || world?.getTime?.() || ctxOrObs?.clock || { day: 1, hour: 6, minute: 0 };
  const day = Math.max(1, Math.floor(Number(tInfo.day ?? 1)));
  const hh = pad2(tInfo.hour ?? 6);
  const mm = pad2(tInfo.minute ?? 0);
  const nextHorde = HORDE_NIGHTS.find((n) => n >= day);
  const daysToHorde = nextHorde !== undefined ? Math.max(0, nextHorde - day) : 0;
  const daysToHeli = Math.max(0, 30 - day);

  const fc = isRich
    ? (ctxOrObs.forecast || computeForecast(body, world, brainState, config))
    : { foodDays: 0, waterDays: 0, homeSec: { doorBarricaded: 0, doorTotal: 0, barricadeTotal: 0, barricadedCount: 0, fencePct: 0 }, nowSec: 0 };
  const ev = isRich ? (ctxOrObs.projectsEval || evaluateProjects(body, world, brainState, config, { forecast: fc })) : null;
  const hs = fc.homeSec || {};

  const hp = Math.round(Number(body?.hp ?? ctxOrObs?.hp ?? 100));
  const maxHp = Math.round(Number(body?.maxHp ?? ctxOrObs?.maxHp ?? 100));
  const hunger = Math.round(Number(body?.hunger ?? ctxOrObs?.needs?.hunger ?? 100));
  const thirst = Math.round(Number(body?.thirst ?? ctxOrObs?.needs?.thirst ?? 100));
  const energy = Math.round(Number(body?.energy ?? ctxOrObs?.needs?.energy ?? 100));
  const held = body?.heldItem || ctxOrObs?.heldItem || 'none';
  const inv = body && typeof body.getInventory === 'function' ? body.getInventory() : (Array.isArray(ctxOrObs?.inventory) ? ctxOrObs.inventory : []);
  const invStr = inv.length ? inv.map((s) => `${s.item}:${s.qty}`).join(', ') : 'none';
  const weaponsOwned = inv.filter((s) => WEAPON_ITEM_IDS.includes(s.item)).map((s) => s.item);
  const weaponsStr = weaponsOwned.length ? weaponsOwned.join(', ') : 'none';

  const doorPct = hs.doorTotal ? Math.round((Number(hs.doorBarricaded || 0) / hs.doorTotal) * 100) : 0;
  const barPct = hs.barricadeTotal ? Math.round((Number(hs.barricadedCount || 0) / hs.barricadeTotal) * 100) : 0;
  const fencePct = Math.round(Number(hs.fencePct || 0));
  const gStats = world ? getGardenStats(world, fc.nowSec) : [];
  const ripeGardens = gStats.filter((g) => g.state === 'ripe').length;

  const places = isRich ? collectKnownPlaces(body, world, fc.nowSec) : [];
  const projectLines = ids.map((id) => {
    const p = ev?.byId?.get(id);
    if (!p) return `  ${id}: 0% open`;
    return `  ${id}: ${Math.round(p.progress() * 100)}% ${p.done ? 'done' : 'open'}`;
  });

  const yesterdayLine = String(ctxOrObs?.yesterday || 'none');
  const lastNote = String(ctxOrObs?.lastNote ?? brainState?.projects?.aiNote ?? '').trim();

  const lines = [
    'RULES:',
    'Reply JSON only: {"plan":["id1","id2","id3"],"note":"<max 15 words>"}',
    'IDs only from PROJECTS, 1-4 ids. Plan runs in the order given.',
    'Max 3 calls per bot per game day (dawn + big events).',
    '',
    'SCHEDULE:',
    'Zombie waves at 20:00 starting night 3, only when alive zombies near base <= 2.',
    'Hordes on nights 7, 14, 21. Siege on nights 26-29.',
    'Helicopter arrives Day 30 06:00; boarding closes Day 30 08:00.',
    `Today is Day ${day}, hour ${hh}:${mm}; ${daysToHorde} days to the next horde; ${daysToHeli} days to the helicopter.`,
    '',
    'RUNWAY:',
    `food_days=${Number(fc.foodDays || 0)} | water_days=${Number(fc.waterDays || 0)} | ammo=${buildAmmoSummary(body, config)}`,
    '',
    'STATE:',
    `bot=${body?.id || ctxOrObs?.botId || 'bot1'} | hp=${hp}/${maxHp} | hunger=${hunger} thirst=${thirst} energy=${energy} | held=${held}`,
    `inventory: ${invStr}`,
    `base: door_pct=${doorPct} fence_pct=${fencePct} barricade_pct=${barPct} garden_plots=${ripeGardens}/${gStats.length}`,
    `weapons: ${weaponsStr}`,
    '',
    'PLACES:',
    ...(places.length ? places.map((p) => `  ${p.id} | ${p.distM} m | ${p.risk}`) : ['  (none)']),
    '',
    'PROJECTS:',
    ...projectLines,
    '',
    'YESTERDAY:',
    yesterdayLine,
    '',
    'YOUR_LAST_NOTE:',
    lastNote,
    ...(ctxOrObs?.changedFact ? ['', 'CHANGED:', String(ctxOrObs.changedFact).trim()] : []),
  ];
  return lines.join('\n');
}
