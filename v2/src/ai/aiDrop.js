// === AI_DROP ===
// Pure helper giving AI planning calls visibility into bag contents & safe optional "drop" control.
// Zero extra API cost (piggybacks on existing dawn/event JSON replies). Zero Three/DOM/window.

import { APPROVED_ITEM_SET } from '../world/worldIndex.js';
import { WEAPON_ITEM_IDS, ARMOUR_ITEM_IDS, hasUsableWeapon, getWeaponsTable } from '../bots/equip.js';
import { drop } from '../bots/botActions.js';

const WEAPON_SET = new Set(WEAPON_ITEM_IDS);
const ARMOUR_SET = new Set(ARMOUR_ITEM_IDS);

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

export function sanitizeAiDropList(rawDrop, maxDrops = 4) {
  if (!Array.isArray(rawDrop) || !rawDrop.length) return [];
  const out = [];
  for (const raw of rawDrop) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || !APPROVED_ITEM_SET.has(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length >= maxDrops) break;
  }
  return out;
}

function isProtectedDropItem(body, itemId, config) {
  if (!body || !itemId) return true;
  if (itemId === 'backpack') return true;
  if (body.heldItem && itemId === body.heldItem && body.countItem(itemId) <= 1) return true;
  if (WEAPON_SET.has(itemId) && hasUsableWeapon(body, config)) {
    const tbl = getWeaponsTable(config);
    const usableCount = WEAPON_ITEM_IDS.reduce((n, wid) => {
      if (!body.hasItem(wid, 1)) return n;
      const spec = tbl[wid];
      return (!spec?.ammo || body.hasItem(spec.ammo, 1)) ? n + body.countItem(wid) : n;
    }, 0);
    if (usableCount <= 1 && (!tbl[itemId]?.ammo || body.hasItem(tbl[itemId].ammo, 1))) return true;
  }
  if (ARMOUR_SET.has(itemId) && body.countItem(itemId) <= 1) return true;
  if (itemId === 'empty_bottle' && body.countItem('empty_bottle') <= 1) return true;
  if (itemId === 'water_bottle' && Number(body.thirst ?? 100) < 60 && body.countItem('water_bottle') <= 1) return true;
  if (itemId === 'food' && Number(body.hunger ?? 100) < 40 && body.countItem('food') <= 1) return true;
  if (itemId === 'antibiotics' && Number(body.hp ?? 100) < Number(body.maxHp ?? 100)) return true;
  return false;
}

export function applySafeAiDrops(body, world, dropIds, botLog = null, config = null) {
  const dropped = [];
  const skipped = [];
  if (!body || !world || !Array.isArray(dropIds) || !dropIds.length) return { dropped, skipped };
  for (const rawId of dropIds) {
    const itemId = String(rawId || '').trim();
    if (!itemId || !APPROVED_ITEM_SET.has(itemId) || !body.hasItem(itemId, 1)) { skipped.push({ item: itemId, reason: 'missing' }); continue; }
    if (isProtectedDropItem(body, itemId, config)) { skipped.push({ item: itemId, reason: 'protected' }); continue; }
    const res = drop(body, world, itemId, null);
    if (botLog) botLog.record(world.getTime?.(), body.id, 'drop', itemId, { ...res, reason: res.ok ? 'ai_drop' : res.reason });
    if (res.ok) dropped.push(itemId);
    else skipped.push({ item: itemId, reason: res.reason });
  }
  return { dropped, skipped };
}
