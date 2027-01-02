// === AI_GOALS ===
// Validates LLM JSON daily project plan replies without ever throwing (L5: legacy goal menu removed).
// Supports <project>:<placeId> for scavenging/raiding projects (L3.20.42), get_weapon:<placeId>,
// and optional risk stance ("cautious"|"normal"|"bold"). Zero Three.js, zero DOM, zero window.

import { PROJECT_IDS } from '../bots/projects.js';
import { isArmyPlace } from '../bots/weaponChoice.js';
import { PLACE_PICK_PROJECTS, isArmyPlaceName, normalizeRiskStance } from '../bots/aiPlaceTarget.js';
import { sanitizeAiDropList } from './aiDrop.js';

const PROJECT_ID_SET = new Set(PROJECT_IDS);
const PROJECT_ID_BY_LOWER = new Map(PROJECT_IDS.map((id) => [id.toLowerCase(), id]));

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
      if (!trimmed) return { ok: false, plan: null, stance: null, note: '', weaponPlaceId: null, reason: 'invalid_json' };
      try { parsed = JSON.parse(trimmed); } catch { return { ok: false, plan: null, stance: null, note: '', weaponPlaceId: null, reason: 'invalid_json' }; }
    } else if (reply && typeof reply === 'object' && !Array.isArray(reply)) {
      parsed = reply;
    } else {
      return { ok: false, plan: null, stance: null, note: '', weaponPlaceId: null, reason: 'invalid_json' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.plan) || !parsed.plan.length) {
      return { ok: false, plan: null, stance: null, note: '', weaponPlaceId: null, reason: 'missing_plan' };
    }
    const validSet = Array.isArray(allowedIds) && allowedIds.length ? new Set(allowedIds) : PROJECT_ID_SET;
    const validByLower = new Map([...validSet].map((v) => [String(v).toLowerCase(), String(v)]));
    const allowWeaponChoice = validSet.has('get_weapon') || [...validSet].some((v) => String(v).startsWith('get_weapon:'));
    const clean = [];
    const dropped = [];
    let weaponPlaceId = (typeof parsed.weaponPlace === 'string' && parsed.weaponPlace.trim() && !isArmyPlace(parsed.weaponPlace))
      ? parsed.weaponPlace.trim() : null;
    for (const raw of parsed.plan) {
      if (typeof raw !== 'string') { dropped.push(String(raw)); continue; }
      const id = raw.trim();
      if (!id) continue;
      const lowerId = id.toLowerCase();
      if (allowWeaponChoice && (lowerId === 'get_weapon' || lowerId.startsWith('get_weapon:'))) {
        const subPlace = id.includes(':') ? id.slice(id.indexOf(':') + 1).trim() : '';
        if (subPlace && isArmyPlace(subPlace)) { dropped.push(id); continue; }
        if (subPlace) weaponPlaceId = subPlace;
        if (!clean.includes('get_weapon')) clean.push('get_weapon');
        continue;
      }
      // L3.20.42 / L3.20.46 / L3.20.47: <project>:<place> for place-pick projects; strip :place for other valid projects; drop bad entries & keep valid ones (Day-1 army excluded)
      const pm = id.match(/^([a-z_]+):([a-z0-9_]+)$/i);
      if (pm) {
        const rawBase = pm[1];
        const normBase = validByLower.get(rawBase.toLowerCase()) || PROJECT_ID_BY_LOWER.get(rawBase.toLowerCase()) || rawBase;
        const subPlace = pm[2];
        if (curDay === 1 && (normBase === 'raid_army' || isArmyPlaceName(subPlace))) {
          dropped.push(id);
          continue;
        }
        if (PLACE_PICK_PROJECTS.has(normBase) && validSet.has(normBase)) {
          const canon = `${normBase}:${subPlace}`;
          if (!clean.includes(canon)) clean.push(canon);
          continue;
        }
        if (validSet.has(normBase)) {
          if (!clean.includes(normBase)) clean.push(normBase);
          continue;
        }
        dropped.push(id);
        continue;
      }
      const canonId = validByLower.get(lowerId) || null;
      if (!canonId || !validSet.has(canonId) || (curDay === 1 && canonId === 'raid_army')) {
        dropped.push(id);
        continue;
      }
      if (!clean.includes(canonId)) clean.push(canonId);
    }
    if (!clean.length) return { ok: false, plan: null, stance: null, note: '', weaponPlaceId: null, dropped, reason: dropped.length ? `unknown_project:${dropped[0]}` : 'missing_plan' };
    const cap = Math.max(1, Math.min(4, Math.floor(Number(maxLen) || 4)));
    const drop = sanitizeAiDropList(parsed.drop, 4);
    const stance = normalizeRiskStance(parsed.stance);
    return { ok: true, plan: clean.slice(0, cap), stance, note: truncateNoteWords(parsed.note, 15), weaponPlaceId, drop, dropped, reason: 'ok' };
  } catch {
    return { ok: false, plan: null, stance: null, note: '', weaponPlaceId: null, reason: 'validation_error' };
  }
}
