// === AI_OBSERVE ===
// Builds a compact perception + memory observation for ONE survivor.
// STRICT RULE: reads ONLY body state, clock, and body.memory (never world.objectsWith / map lists).
// Zero Three.js, zero DOM, zero window.

import { getNeeds } from '../bots/needs.js';
import { findIndoorsBuilding } from '../bots/needsTargets.js';
import { resolveValuesConfig } from '../bots/itemValue.js';
import { getPlaceRep, buildValuesSummaryLine } from '../bots/placeRep.js';
import { buildProjectsSummary } from '../bots/projects.js';

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

// === BUILD_OBSERVATION ===
export function buildObservation(body, world, clock, config = null, opts = null) {
  if (!body) return null;

  const maxRemembered = Math.max(1, Math.floor(Number(config?.ai?.maxRemembered ?? 20)));
  const maxNoises = Math.max(1, Math.floor(Number(config?.ai?.maxNoises ?? 5)));

  const tile = typeof body.getTile === 'function' && world
    ? body.getTile(world)
    : (world && typeof world.worldToTile === 'function' ? world.worldToTile(body.x, body.z) : { tx: 0, tz: 0 });

  const indoorsRec = world && body.memory ? findIndoorsBuilding(body, world, tile) : null;

  const timeInfo = (clock && typeof clock.getTime === 'function')
    ? clock.getTime()
    : (world && typeof world.getTime === 'function' ? world.getTime() : null);

  const day = Number(timeInfo?.day ?? 1);
  const hour = Number(timeInfo?.hour ?? 8);
  const minute = Number(timeInfo?.minute ?? 0);
  const phase = String(timeInfo?.phase || (timeInfo?.isNight ? 'night' : 'day'));

  const origin = { x: Number(body.x) || 0, z: Number(body.z) || 0 };
  const recalledObjects = body.memory ? body.memory.recall(null, origin) : [];
  const vc = resolveValuesConfig(config);
  const isFoodCont = (e) => e && e.kind !== 'furniture' && e.kind !== 'building' && e.kind !== 'door' &&
    e.kind !== 'window' && e.kind !== 'tree' && e.kind !== 'stump' && e.kind !== 'zombie' && e.kind !== 'water_source' &&
    e.state !== 'empty' && e.state !== 'nofood' && e.state !== 'broken' && e.state !== 'locked' && !e.searched;
  const foodRepOf = (e) => {
    const bRep = e.buildingId ? getPlaceRep(e.buildingId, config) : {};
    let r = e.kind === 'vehicle' ? 0.15 : Number(bRep.food ?? 0.25);
    if (e.kind === 'fridge') r += 0.35;
    else if (e.kind === 'cupboard' || e.kind === 'shelf') r += 0.15;
    return r;
  };
  const topFoods = recalledObjects
    .filter(isFoodCont)
    .map((e) => ({ e, rank: (foodRepOf(e) * vc.foodRepWeight + 1) / (Math.hypot((Number(e.x) || 0) - origin.x, (Number(e.z) || 0) - origin.z) + 6) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, vc.foodMenuTopK)
    .map((x) => x.e);
  const chosen = recalledObjects.slice(0, maxRemembered);
  const chosenIds = new Set(chosen.map((e) => e.id));
  for (const fe of topFoods) {
    if (chosenIds.has(fe.id)) continue;
    if (chosen.length >= maxRemembered) {
      const dropIdx = [...chosen].reverse().findIndex((x) => !isFoodCont(x) && x.kind !== 'zombie' && x.kind !== 'tree');
      if (dropIdx >= 0) {
        const idx = chosen.length - 1 - dropIdx;
        chosenIds.delete(chosen[idx].id);
        chosen.splice(idx, 1);
      } else break;
    }
    chosen.push(fe);
    chosenIds.add(fe.id);
  }
  const remembered = chosen.map((e) => ({
    id: String(e.id),
    kind: String(e.kind || 'object'),
    state: String(e.state || 'unknown'),
    distM: round1(Math.hypot((Number(e.x) || 0) - origin.x, (Number(e.z) || 0) - origin.z)),
    seenAt: Math.round(Number(e.seenAt) || 0),
    ...(e.buildingId ? { buildingId: String(e.buildingId) } : {}),
    ...(e.lootable !== undefined ? { lootable: Boolean(e.lootable) } : {}),
    ...(e.searched !== undefined ? { searched: Boolean(e.searched) } : {}),
  }));

  const recalledNoises = body.memory ? body.memory.recall('noise', origin) : [];
  const noises = recalledNoises.slice(0, maxNoises).map((n) => ({
    source: String(n.source || 'unknown'),
    distM: round1(Math.hypot((Number(n.x) || 0) - origin.x, (Number(n.z) || 0) - origin.z)),
    heardAt: Math.round(Number(n.heardAt) || 0),
  }));

  const goalSrc = opts?.currentGoal ?? body.currentGoal ?? null;
  const currentGoal = goalSrc && goalSrc.name
    ? { name: String(goalSrc.name), targetId: goalSrc.targetId ? String(goalSrc.targetId) : null }
    : (body.currentAction?.type
      ? { name: String(body.currentAction.type), targetId: body.currentAction.targetId ? String(body.currentAction.targetId) : null }
      : null);

  const inventory = typeof body.getInventory === 'function'
    ? body.getInventory()
    : (Array.isArray(body.inventory) ? body.inventory.map((s) => ({ item: s.item, qty: s.qty })) : []);

  return {
    botId: String(body.id || 'bot1'),
    name: String(body.name || body.id || 'Bot 1'),
    tile: { tx: tile.tx, tz: tile.tz },
    hp: Math.round(Number(body.hp ?? 100)),
    maxHp: Math.round(Number(body.maxHp ?? 100)),
    needs: getNeeds(body),
    inventory,
    heldItem: body.heldItem ? String(body.heldItem) : null,
    indoors: Boolean(indoorsRec),
    indoorsBuildingId: indoorsRec?.id ? String(indoorsRec.id) : null,
    currentGoal,
    clock: {
      day,
      hour,
      minute,
      time: `${pad2(hour)}:${pad2(minute)}`,
      phase,
      isNight: Boolean(timeInfo?.isNight ?? phase === 'night'),
    },
    valuesSummary: buildValuesSummaryLine(body, world, clock, config),
    projectsSummary: opts?.projectsSummary || (world ? buildProjectsSummary(body, world, opts?.brainState || null, config).aiLine : ''),
    remembered,
    noises,
  };
}
