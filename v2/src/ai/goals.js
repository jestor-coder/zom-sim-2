// === AI_GOALS ===
// Builds the valid-goal menu strictly from a survivor's observation (perception + memory only),
// and validates LLM JSON goal replies without ever throwing.
// Zero Three.js, zero DOM, zero window.

import { resolveValuesConfig } from '../bots/itemValue.js';
import { getPlaceRep } from '../bots/placeRep.js';
import { PROJECT_IDS } from '../bots/projects.js';

export const VALID_GOAL_NAMES = Object.freeze([
  'drinkWater',
  'eatFood',
  'gatherWood',
  'explore',
  'rest',
  'gearUp',
  'flee',
  'hide',
  'fight',
  'buildFence',
]);

const VALID_GOAL_SET = new Set(VALID_GOAL_NAMES);

const CONTAINER_KINDS = new Set([
  'fridge',
  'cupboard',
  'shelf',
  'crate',
  'locker',
  'weapon_locker',
  'weapon_rack',
  'ammo_crate',
  'medical_cabinet',
  'wardrobe',
  'team_stash',
  'vehicle',
  'floor_drop',
  'container',
]);

function countInv(inv, itemId) {
  if (!Array.isArray(inv)) return 0;
  let total = 0;
  for (const s of inv) if (s && s.item === itemId) total += Number(s.qty) || 0;
  return total;
}

// === BUILD_GOAL_MENU ===
export function buildGoalMenu(observation, config = null) {
  if (!observation || typeof observation !== 'object') return [];

  const inv = Array.isArray(observation.inventory) ? observation.inventory : [];
  const remembered = Array.isArray(observation.remembered) ? observation.remembered : [];
  const rememberedIds = new Set(remembered.map((e) => String(e.id)));
  const fenceWood = Math.max(1, Math.floor(Number(config?.fence?.woodPerSegment ?? 4)));

  const menu = [];
  const seen = new Set();
  const pushItem = (goal, targetId = null) => {
    const tid = targetId === null || targetId === undefined ? null : String(targetId);
    if (tid !== null && !rememberedIds.has(tid)) return;
    const key = `${goal}|${tid ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    menu.push({ goal, targetId: tid });
  };

  if (countInv(inv, 'water_bottle') >= 1) pushItem('drinkWater', null);
  if (countInv(inv, 'empty_bottle') >= 1) {
    for (const e of remembered) {
      if (e.kind === 'water_source' && e.state !== 'broken' && e.state !== 'empty') {
        pushItem('drinkWater', e.id);
      }
    }
  }

  const isContainerEntry = (e) => CONTAINER_KINDS.has(e.kind) || (e.kind === 'furniture' && Boolean(e.lootable));
  const vc = resolveValuesConfig(config);
  if (countInv(inv, 'food') >= 1) pushItem('eatFood', null);
  const foodCands = [];
  for (const e of remembered) {
    if (!isContainerEntry(e)) continue;
    if (e.state === 'empty' || e.state === 'nofood' || e.state === 'broken' || e.state === 'locked') continue;
    if (e.searched) continue;
    const bRep = e.buildingId ? getPlaceRep(e.buildingId, config) : {};
    let rep = e.kind === 'vehicle' ? 0.15 : Number(bRep.food ?? 0.25);
    if (e.kind === 'fridge') rep += 0.35;
    else if (e.kind === 'cupboard' || e.kind === 'shelf') rep += 0.15;
    const dist = Number.isFinite(e.distM) ? e.distM : 20;
    foodCands.push({ id: e.id, rank: (rep * vc.foodRepWeight + 1) / (dist + 6) });
  }
  foodCands.sort((a, b) => b.rank - a.rank);
  for (const fc of foodCands.slice(0, vc.foodMenuTopK)) pushItem('eatFood', fc.id);

  for (const e of remembered) {
    if (e.kind === 'tree' && e.state === 'intact') pushItem('gatherWood', e.id);
  }

  // Gear/loot finders keep treating 'nofood' containers as having loot
  for (const e of remembered) {
    if (isContainerEntry(e) && e.state !== 'empty' && e.state !== 'broken' && e.state !== 'locked') {
      pushItem('gearUp', e.id);
    }
  }

  if (observation.indoors) {
    const inId = observation.indoorsBuildingId && rememberedIds.has(observation.indoorsBuildingId)
      ? observation.indoorsBuildingId
      : null;
    pushItem('rest', inId);
  }
  for (const e of remembered) {
    if (e.kind === 'door' && e.state !== 'locked' && e.state !== 'barricaded') pushItem('rest', e.id);
    else if (e.kind === 'building' && e.state !== 'locked') pushItem('rest', e.id);
  }

  const liveZombies = remembered.filter((e) => e.kind === 'zombie' && e.state !== 'DEAD');
  for (const z of liveZombies) pushItem('fight', z.id);

  const hasFear = Number(observation.needs?.fear ?? 0) > 0;
  if (liveZombies.length > 0 || hasFear) {
    pushItem('flee', null);
    for (const e of remembered) {
      if (e.kind === 'door' && e.state !== 'locked' && e.state !== 'barricaded') pushItem('flee', e.id);
      else if (e.kind === 'building' && e.state !== 'locked') pushItem('flee', e.id);
    }
  }
  if (observation.indoors) {
    const inId = observation.indoorsBuildingId && rememberedIds.has(observation.indoorsBuildingId)
      ? observation.indoorsBuildingId
      : null;
    pushItem('hide', inId);
  }

  if (countInv(inv, 'wood') >= fenceWood) {
    for (const e of remembered) {
      if (e.kind === 'building') pushItem('buildFence', e.id);
    }
  }

  pushItem('explore', null);

  return menu;
}

// === VALIDATE_GOAL_REPLY ===
export function validateGoalReply(reply, menu) {
  try {
    if (!Array.isArray(menu) || menu.length === 0) {
      return { ok: false, goal: null, targetId: null, reason: 'empty_menu' };
    }

    let parsed = null;
    if (typeof reply === 'string') {
      const trimmed = reply.trim();
      if (!trimmed) return { ok: false, goal: null, targetId: null, reason: 'invalid_json' };
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return { ok: false, goal: null, targetId: null, reason: 'invalid_json' };
      }
    } else if (reply && typeof reply === 'object' && !Array.isArray(reply)) {
      parsed = reply;
    } else {
      return { ok: false, goal: null, targetId: null, reason: 'invalid_json' };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, goal: null, targetId: null, reason: 'reply_must_be_object' };
    }

    if (typeof parsed.goal !== 'string' || !parsed.goal.trim()) {
      return { ok: false, goal: null, targetId: null, reason: 'missing_goal' };
    }
    const goal = parsed.goal.trim();
    if (!VALID_GOAL_SET.has(goal)) {
      return { ok: false, goal: null, targetId: null, reason: `unknown_goal:${goal}` };
    }

    const matching = menu.filter((m) => m && m.goal === goal);
    if (matching.length === 0) {
      return { ok: false, goal: null, targetId: null, reason: `goal_not_in_menu:${goal}` };
    }

    let targetId = parsed.targetId;
    if (targetId === undefined || targetId === '') targetId = null;
    if (targetId !== null && typeof targetId !== 'string') {
      return { ok: false, goal: null, targetId: null, reason: 'invalid_target_id' };
    }

    if (targetId === null) {
      if (matching.some((m) => m.targetId === null)) {
        return { ok: true, goal, targetId: null, reason: 'ok' };
      }
      return { ok: false, goal: null, targetId: null, reason: `missing_target_for:${goal}` };
    }

    if (matching.some((m) => m.targetId === targetId)) {
      return { ok: true, goal, targetId, reason: 'ok' };
    }
    return { ok: false, goal: null, targetId: null, reason: `target_not_in_menu:${targetId}` };
  } catch {
    return { ok: false, goal: null, targetId: null, reason: 'validation_error' };
  }
}

const PROJECT_ID_SET = new Set(PROJECT_IDS);

export function truncateNoteWords(note, maxWords = 15) {
  if (typeof note !== 'string') return '';
  return note.trim().split(/\s+/).filter(Boolean).slice(0, Math.max(1, maxWords)).join(' ');
}

// === VALIDATE_PROJECT_PLAN_REPLY ===
export function validateProjectPlanReply(reply, maxLen = 4) {
  try {
    let parsed = null;
    if (typeof reply === 'string') {
      const trimmed = reply.trim();
      if (!trimmed) return { ok: false, plan: null, note: '', reason: 'invalid_json' };
      try { parsed = JSON.parse(trimmed); } catch { return { ok: false, plan: null, note: '', reason: 'invalid_json' }; }
    } else if (reply && typeof reply === 'object' && !Array.isArray(reply)) {
      parsed = reply;
    } else {
      return { ok: false, plan: null, note: '', reason: 'invalid_json' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.plan) || !parsed.plan.length) {
      return { ok: false, plan: null, note: '', reason: 'missing_plan' };
    }
    const clean = [];
    for (const raw of parsed.plan) {
      if (typeof raw !== 'string') return { ok: false, plan: null, note: '', reason: 'invalid_project_id' };
      const id = raw.trim();
      if (!PROJECT_ID_SET.has(id)) return { ok: false, plan: null, note: '', reason: `unknown_project:${id}` };
      if (!clean.includes(id)) clean.push(id);
    }
    if (!clean.length) return { ok: false, plan: null, note: '', reason: 'missing_plan' };
    const cap = Math.max(1, Math.min(4, Math.floor(Number(maxLen) || 4)));
    return { ok: true, plan: clean.slice(0, cap), note: truncateNoteWords(parsed.note, 15), reason: 'ok' };
  } catch {
    return { ok: false, plan: null, note: '', reason: 'validation_error' };
  }
}
