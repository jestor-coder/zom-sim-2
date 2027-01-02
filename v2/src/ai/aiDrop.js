// === AI_DROP ===
// Pure helper giving AI planning calls visibility into bag contents & safe optional "drop" control.
// Zero extra API cost (piggybacks on existing dawn/event JSON replies). Zero Three/DOM/window.

import { APPROVED_ITEM_SET } from '../world/worldIndex.js';
import { drop } from '../bots/botActions.js';

export function buildBagLine(body, config = null) {
  if (!body || typeof body.getInventory !== 'function') return '';
  const inv = body.getInventory() || [];
  const used = inv.length;
  const maxSlots = Math.max(1, Number(body.maxSlots ?? config?.bots?.maxSlots ?? 8));
  if (!inv.length) return `BAG (0/${maxSlots}): empty`;
  const counts = new Map();
  for (const s of inv) {
    if (!s?.item || !(s.qty > 0)) continue;
    counts.set(s.item, (counts.get(s.item) || 0) + Math.floor(s.qty));
  }
  const parts = [...counts.entries()].map(([id, q]) => `${id}x${q}`);
  return `BAG (${used}/${maxSlots}): ${parts.join(', ')}`;
}

export function sanitizeAiDropList(rawDrop, maxDrops = 6) {
  if (!Array.isArray(rawDrop) || !rawDrop.length) return [];
  const out = [];
  for (const raw of rawDrop) {
    if (typeof raw !== 'string') continue;
    const m = raw.trim().match(/^([a-z0-9_]+?)(?:\s*[x*]\s*(\d+))?$/i);
    if (!m) continue;
    const id = m[1].toLowerCase();
    if (!APPROVED_ITEM_SET.has(id)) continue;
    const qty = Math.max(1, Math.min(6, Number(m[2] || 1)));
    for (let k = 0; k < qty && out.length < maxDrops; k += 1) out.push(id);
    if (out.length >= maxDrops) break;
  }
  return out;
}

// L3.20.47: AI may drop anything it asks for except backpack and the weapon currently in hand.
function getProtectedDropReason(body, itemId) {
  if (!body || !itemId) return 'invalid';
  if (itemId === 'backpack') return 'backpack';
  if (body.heldItem && itemId === body.heldItem && body.countItem(itemId) <= 1) return 'held_weapon';
  return null;
}

export function applySafeAiDrops(body, world, dropIds, botLog = null, config = null) {
  const dropped = [];
  const skipped = [];
  const failureFacts = [];
  if (!body || !world || !Array.isArray(dropIds) || !dropIds.length) return { dropped, skipped, failureFacts };
  for (const rawId of dropIds) {
    const itemId = String(rawId || '').trim();
    if (!itemId || !APPROVED_ITEM_SET.has(itemId) || !body.hasItem(itemId, 1)) {
      skipped.push({ item: itemId, reason: 'missing' });
      failureFacts.push(`drop ${itemId || 'item'} refused (missing)`);
      continue;
    }
    const protReason = getProtectedDropReason(body, itemId);
    if (protReason) {
      skipped.push({ item: itemId, reason: 'protected', detail: protReason });
      failureFacts.push(`drop ${itemId} refused (${protReason})`);
      continue;
    }
    const res = drop(body, world, itemId, null);
    if (botLog) botLog.record(world.getTime?.(), body.id, 'drop', itemId, { ...res, reason: res.ok ? 'ai_drop' : res.reason });
    if (res.ok) dropped.push(itemId);
    else {
      skipped.push({ item: itemId, reason: res.reason || 'failed' });
      failureFacts.push(`drop ${itemId} refused (${res.reason || 'failed'})`);
    }
  }
  return { dropped, skipped, failureFacts };
}
