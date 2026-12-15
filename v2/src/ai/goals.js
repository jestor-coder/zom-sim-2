// === AI_GOALS ===
// Validates LLM JSON daily project plan replies without ever throwing (L5: legacy goal menu removed).
// Zero Three.js, zero DOM, zero window.

import { PROJECT_IDS } from '../bots/projects.js';

const PROJECT_ID_SET = new Set(PROJECT_IDS);

export function truncateNoteWords(note, maxWords = 15) {
  if (typeof note !== 'string') return '';
  return note.trim().split(/\s+/).filter(Boolean).slice(0, Math.max(1, maxWords)).join(' ');
}

// === VALIDATE_PROJECT_PLAN_REPLY ===
export function validateProjectPlanReply(reply, maxLen = 4, allowedIds = null) {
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
    const validSet = Array.isArray(allowedIds) && allowedIds.length ? new Set(allowedIds) : PROJECT_ID_SET;
    const clean = [];
    for (const raw of parsed.plan) {
      if (typeof raw !== 'string') return { ok: false, plan: null, note: '', reason: 'invalid_project_id' };
      const id = raw.trim();
      if (!validSet.has(id)) return { ok: false, plan: null, note: '', reason: `unknown_project:${id}` };
      if (!clean.includes(id)) clean.push(id);
    }
    if (!clean.length) return { ok: false, plan: null, note: '', reason: 'missing_plan' };
    const cap = Math.max(1, Math.min(4, Math.floor(Number(maxLen) || 4)));
    return { ok: true, plan: clean.slice(0, cap), note: truncateNoteWords(parsed.note, 15), reason: 'ok' };
  } catch {
    return { ok: false, plan: null, note: '', reason: 'validation_error' };
  }
}
