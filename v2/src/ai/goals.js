// === AI_GOALS ===
// Validates LLM JSON daily project plan replies without ever throwing (L5: legacy goal menu removed).
// Supports optional get_weapon / get_weapon:<placeId> ONLY when included in allowedIds (Fix 2).
// Zero Three.js, zero DOM, zero window.

import { PROJECT_IDS } from '../bots/projects.js';
import { isArmyPlace } from '../bots/weaponChoice.js';
import { sanitizeAiDropList } from './aiDrop.js';

const PROJECT_ID_SET = new Set(PROJECT_IDS);

export function truncateNoteWords(note, maxWords = 15) {
  if (typeof note !== 'string') return '';
  return note.trim().split(/\s+/).filter(Boolean).slice(0, Math.max(1, maxWords)).join(' ');
}

// === VALIDATE_PROJECT_PLAN_REPLY ===
export function validateProjectPlanReply(reply, maxLen = 4, allowedIds = null, curDay = null) {
  try {
    let parsed = null;
    if (typeof reply === 'string') {
      const trimmed = reply.trim();
      if (!trimmed) return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'invalid_json' };
      try { parsed = JSON.parse(trimmed); } catch { return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'invalid_json' }; }
    } else if (reply && typeof reply === 'object' && !Array.isArray(reply)) {
      parsed = reply;
    } else {
      return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'invalid_json' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.plan) || !parsed.plan.length) {
      return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'missing_plan' };
    }
    const validSet = Array.isArray(allowedIds) && allowedIds.length ? new Set(allowedIds) : PROJECT_ID_SET;
    const allowWeaponChoice = validSet.has('get_weapon') || [...validSet].some((v) => String(v).startsWith('get_weapon:'));
    const clean = [];
    let weaponPlaceId = (typeof parsed.weaponPlace === 'string' && parsed.weaponPlace.trim() && !isArmyPlace(parsed.weaponPlace))
      ? parsed.weaponPlace.trim() : null;
    for (const raw of parsed.plan) {
      if (typeof raw !== 'string') return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'invalid_project_id' };
      const id = raw.trim();
      if (allowWeaponChoice && (id === 'get_weapon' || id.startsWith('get_weapon:'))) {
        const subPlace = id.includes(':') ? id.slice(id.indexOf(':') + 1).trim() : '';
        if (subPlace && isArmyPlace(subPlace)) return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: `unknown_project:${id}` };
        if (subPlace) weaponPlaceId = subPlace;
        if (!clean.includes('get_weapon')) clean.push('get_weapon');
        continue;
      }
      const wp = id.match(/^(weapon|localWeapon):([a-z0-9_]+)$/i);
      if (wp && curDay === 1 && /army/i.test(wp[2])) return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'unknown_project:' + id }; // L3.20.12
      if (wp && validSet.has(wp[1].toLowerCase() === 'localweapon' ? 'localWeapon' : 'weapon')) { if (!clean.includes(id)) clean.push(id); continue; }
      if (!validSet.has(id)) return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: `unknown_project:${id}` };
      if (!clean.includes(id)) clean.push(id);
    }
    if (!clean.length) return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'missing_plan' };
    const cap = Math.max(1, Math.min(4, Math.floor(Number(maxLen) || 4)));
    const drop = sanitizeAiDropList(parsed.drop, 4);
    return { ok: true, plan: clean.slice(0, cap), note: truncateNoteWords(parsed.note, 15), weaponPlaceId, drop, reason: 'ok' };
  } catch {
    return { ok: false, plan: null, note: '', weaponPlaceId: null, reason: 'validation_error' };
  }
}
