// === SQUAD_RAIDS ===
// Lightweight shared raid-squad coordinator (one small shared record per active raid squad):
//   { id, targetPlace, projectId, rallyPoint, members, phase: 'rally' -> 'travel' -> 'raid', ... }
// Rally with plain timeout, travel on loose ~8 m leash, then independent loot/fight inside targetPlace.
// Any bot's AI can leave anytime (notifying nearby squadmates as a fact); bots pulled into unrelated
// goals are dropped cleanly. Persists across snapshot save/load via socialSystem.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { isBuildingSwept } from './lookAround.js';
import { isReachable } from './targetFinders.js';
import { isArmyPlaceName, resolveAiPlaceObject } from './aiPlaceTarget.js';
import { splitPlanPlace } from './weaponChoice.js';

export const RAID_PROJECT_IDS = Object.freeze(new Set(['raid_police', 'raid_army', 'gearUpgrade']));
const SQUAD_PLANS = new Set(['squad_rally', 'squad_travel', 'squad_wait', 'gear_enter', 'gear_search', 'look_around', 'break_out']);

export function resolveSquadProjectForPlace(placeId, fallbackProj = 'gearUpgrade') {
  const s = String(placeId || '');
  if (/police/i.test(s)) return 'raid_police';
  if (isArmyPlaceName(s)) return 'raid_army';
  return RAID_PROJECT_IDS.has(fallbackProj) ? fallbackProj : 'gearUpgrade';
}

function findWalkableRallyPoint(world, proposer, bots) {
  if (!world) return { tx: 0, tz: 0, x: 0, z: 0, label: 'rally' };
  const ref = proposer || (Array.isArray(bots) ? bots.find((b) => b && !b.dead) : null);
  const home = world.objectsWith?.(TAGS.HOME_BASE)?.[0] || null;
  let pt = null;
  let label = 'rally';
  if (ref && typeof ref.getTile === 'function') {
    const rt = ref.getTile(world);
    if (rt && world.isWalkable(rt.tx, rt.tz)) { pt = { tx: rt.tx, tz: rt.tz }; label = `${rt.tx},${rt.tz}`; }
  }
  if (!pt && home) {
    const ent = world.getEntranceTile?.(home);
    if (ent && world.isWalkable(ent.tx, ent.tz)) { pt = { tx: ent.tx, tz: ent.tz }; label = home.id; }
  }
  if (!pt) pt = { tx: 1, tz: 1 };
  const c = world.tileToWorldCenter(pt.tx, pt.tz);
  return { tx: pt.tx, tz: pt.tz, x: c.x, z: c.z, label };
}

function resolveTargetEntrance(world, curTile, targetPlace) {
  if (!world || !targetPlace) return null;
  const obj = world.getObject?.(targetPlace);
  if (!obj) return null;
  if (obj.kind === 'building') {
    for (const d of (obj.props?.doors || [])) {
      if (!d) continue;
      const dObj = d.id ? world.getObject(d.id) : null;
      if (dObj && (dObj.props?.state === 'barricaded' || dObj.props?.boarded)) continue;
      const cand = (!d.locked && d.insideTile && world.isWalkable(d.insideTile.tx, d.insideTile.tz))
        ? { tx: d.insideTile.tx, tz: d.insideTile.tz }
        : (d.outsideTile && world.isWalkable(d.outsideTile.tx, d.outsideTile.tz) ? { tx: d.outsideTile.tx, tz: d.outsideTile.tz } : null);
      if (cand && (!curTile || isReachable(world, curTile, cand))) {
        const c = world.tileToWorldCenter(cand.tx, cand.tz);
        return { ip: cand, x: c.x, z: c.z };
      }
    }
    const ent = world.getEntranceTile?.(obj);
    if (ent && world.isWalkable(ent.tx, ent.tz) && (!curTile || isReachable(world, curTile, ent))) {
      const c = world.tileToWorldCenter(ent.tx, ent.tz);
      return { ip: ent, x: c.x, z: c.z };
    }
  }
  return null;
}

function isBotInsidePlace(body, world, placeId) {
  if (!body || !world || !placeId) return false;
  const obj = world.getObject?.(placeId);
  const fp = obj?.footprint;
  if (!fp) return false;
  const t = typeof body.getTile === 'function' ? body.getTile(world) : world.worldToTile(body.x, body.z);
  return Boolean(t && t.tx > fp.tx && t.tx < fp.tx + fp.w - 1 && t.tz > fp.tz && t.tz < fp.tz + fp.d - 1);
}

// === CREATE_SQUAD_RAID_SYSTEM ===
export function createSquadRaidSystem({ world = null, config = null, clock = null, talk = null, onSquadBail = null } = {}) {
  const sCfg = config?.squad || {};
  const defaultRallyTimeoutSec = Math.max(120, Number(sCfg.rallyTimeoutGameSec ?? 1800));
  const defaultLeashM = Math.max(4, Number(sCfg.leashM ?? 8));
  const maxRaidDurationSec = Math.max(1800, Number(sCfg.maxRaidGameSec ?? 21600));
  const squads = [];
  let nextSquadId = 1;

  function getSquadForBot(botId) {
    if (!botId) return null;
    return squads.find((sq) => sq.members.includes(String(botId))) || null;
  }

  function removeSquad(sq) {
    const idx = squads.indexOf(sq);
    if (idx >= 0) squads.splice(idx, 1);
  }

  function leaveSquad(botId, reason = 'left', ctx = {}) {
    const id = String(botId || '');
    const sq = getSquadForBot(id);
    if (!sq) return false;
    sq.members = sq.members.filter((m) => m !== id);
    sq.arrivedIds = (sq.arrivedIds || []).filter((m) => m !== id);
    const bots = Array.isArray(ctx.bots) ? ctx.bots : [];
    const leaver = bots.find((b) => b && b.id === id) || null;
    const leaverName = (leaver?.name && !/^bot\s*\d+$/i.test(leaver.name)) ? leaver.name : id;
    const gameTimeSec = Number(ctx.gameTimeSec ?? 0);
    const remainingIds = [...sq.members];
    if (talk && remainingIds.length > 0) {
      talk.addChatLine({
        timeInfo: clock?.getTime?.() || world?.getTime?.(),
        gameTimeSec, speaker: id, listener: 'all', kind: 'squad',
        text: `${leaverName} left ${sq.targetPlace} squad (${reason})`,
      });
    }
    if (typeof onSquadBail === 'function' && remainingIds.length > 0) {
      onSquadBail({ squad: { ...sq, members: remainingIds }, leaverId: id, leaverName, targetPlace: sq.targetPlace, remainingIds, reason, gameTimeSec, bots });
    }
    if (sq.members.length < 2) removeSquad(sq);
    return true;
  }

  function createSquad({ targetPlace, projectId = null, members = [], proposer = null, bots = [], world: wArg = null, gameTimeSec = 0 } = {}) {
    const w = wArg || world;
    const cleanMembers = [...new Set((Array.isArray(members) ? members : []).map(String).filter(Boolean))];
    if (!w || !targetPlace || cleanMembers.length < 2) return null;
    const curDay = Math.max(1, Math.floor(Number(clock?.getTime?.()?.day ?? w.getTime?.()?.day ?? 1)));
    if (curDay === 1 && isArmyPlaceName(targetPlace)) return null;
    const resolved = resolveAiPlaceObject(w, proposer || bots[0], targetPlace);
    if (!resolved) return null;

    for (const mid of cleanMembers) {
      if (getSquadForBot(mid)) leaveSquad(mid, 'reassigned', { bots, gameTimeSec });
    }
    const proj = resolveSquadProjectForPlace(resolved.id, projectId || 'gearUpgrade');
    const rallyPoint = findWalkableRallyPoint(w, proposer, bots);
    const sq = {
      id: `squad_${nextSquadId++}`,
      targetPlace: resolved.id,
      projectId: proj,
      rallyPoint,
      members: cleanMembers,
      phase: 'rally',
      createdSec: Math.round(Number(gameTimeSec) || 0),
      phaseStartedSec: Math.round(Number(gameTimeSec) || 0),
      rallyTimeoutSec: defaultRallyTimeoutSec,
      leashM: defaultLeashM,
      arrivedIds: [],
      leashWaitStartByBot: {},
    };
    squads.push(sq);
    if (talk) {
      talk.addChatLine({
        timeInfo: clock?.getTime?.() || w.getTime?.(),
        gameTimeSec, speaker: proposer?.id || cleanMembers[0], listener: 'all', kind: 'squad',
        text: `Squad formed for ${sq.targetPlace} (${cleanMembers.join(', ')})`,
      });
    }
    return { ...sq, members: [...sq.members], rallyPoint: { ...sq.rallyPoint } };
  }

  function onBotAiPlanChanged(botId, nextPlanIds, ctx = {}) {
    const sq = getSquadForBot(botId);
    if (!sq || !Array.isArray(nextPlanIds) || !nextPlanIds.length) return false;
    const [topBase, topPlace] = splitPlanPlace(nextPlanIds[0]);
    const keepsSquad = (topPlace && topPlace === sq.targetPlace) ||
      (!topPlace && (topBase === sq.projectId || (sq.projectId === 'raid_police' && topBase === 'gearUpgrade') || (sq.projectId === 'raid_army' && topBase === 'gearUpgrade')));
    if (keepsSquad) return false;
    return leaveSquad(botId, 'ai_left', ctx);
  }

  function isPulledIntoOtherGoal(bot, sq, goal, w) {
    if (!goal) return false;
    const tier = Number(goal.tier);
    if (tier === 2 || tier === 3 || tier === 4) {
      if (goal.plan === 'eat' || goal.plan === 'drink' || goal.plan === 'use_bandage' || goal.plan === 'use_medkit' || goal.plan === 'use_antibiotics') return false;
      if (goal.name === 'drinkWater' || goal.name === 'eatFood' || goal.name === 'heal' || goal.name === 'cureInfection') return false;
      if (goal.buildingId === sq.targetPlace || goal.targetId === sq.targetPlace) return false;
      return true;
    }
    if (tier === 1 && goal.name === 'flee') {
      const refX = sq.phase === 'rally' ? sq.rallyPoint.x : Number(w?.getObject?.(sq.targetPlace)?.pose?.x ?? sq.rallyPoint.x);
      const refZ = sq.phase === 'rally' ? sq.rallyPoint.z : Number(w?.getObject?.(sq.targetPlace)?.pose?.z ?? sq.rallyPoint.z);
      if (Math.hypot(bot.x - refX, bot.z - refZ) > 32 && sq.phase !== 'travel') return true;
      return false;
    }
    if (tier === 5) {
      if (SQUAD_PLANS.has(goal.plan) && (goal.targetId === sq.targetPlace || goal.buildingId === sq.targetPlace || goal.squadId === sq.id || goal.projectId === sq.projectId)) return false;
      if (goal.name === 'waitAiPlan' || goal.plan === 'shelter_wait') return false;
      if (goal.projectId && goal.projectId !== sq.projectId && goal.projectId !== 'gearUpgrade' && goal.aiPickedPlace !== sq.targetPlace) return true;
    }
    return false;
  }

  function tick(gameTimeSec, { bots = [], botManager = null, world: wArg = null } = {}) {
    const w = wArg || world;
    if (!squads.length || !w) return;
    const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));

    for (const sq of [...squads]) {
      for (const mid of [...sq.members]) {
        const b = byId.get(mid);
        if (!b || b.dead || b.escaped || b.hp <= 0) {
          leaveSquad(mid, 'dead', { bots, gameTimeSec });
          continue;
        }
        const goal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(mid) : null;
        if (isPulledIntoOtherGoal(b, sq, goal, w)) {
          leaveSquad(mid, 'pulled_away', { bots, gameTimeSec });
        }
      }
      if (sq.members.length < 2) { removeSquad(sq); continue; }

      const liveMembers = sq.members.map((id) => byId.get(id)).filter(Boolean);
      const tObj = w.getObject?.(sq.targetPlace);
      const tx = Number(tObj?.pose?.x ?? sq.rallyPoint.x);
      const tz = Number(tObj?.pose?.z ?? sq.rallyPoint.z);

      if (sq.phase === 'rally') {
        const allAtRally = liveMembers.every((b) => Math.hypot(b.x - sq.rallyPoint.x, b.z - sq.rallyPoint.z) <= 5.0);
        const timedOut = (gameTimeSec - sq.phaseStartedSec) >= sq.rallyTimeoutSec;
        if (allAtRally || timedOut) {
          sq.phase = 'travel';
          sq.phaseStartedSec = Math.round(gameTimeSec);
          sq.leashWaitStartByBot = {};
        }
      } else if (sq.phase === 'travel') {
        for (const b of liveMembers) {
          const atTarget = isBotInsidePlace(b, w, sq.targetPlace) || Math.hypot(b.x - tx, b.z - tz) <= 8.0;
          if (atTarget && !sq.arrivedIds.includes(b.id)) sq.arrivedIds.push(b.id);
        }
        const allClose = liveMembers.every((b) => isBotInsidePlace(b, w, sq.targetPlace) || Math.hypot(b.x - tx, b.z - tz) <= 14.0);
        const someoneArrivedAndTimed = sq.arrivedIds.length > 0 && (gameTimeSec - sq.phaseStartedSec) >= 600;
        if ((sq.arrivedIds.length > 0 && allClose) || someoneArrivedAndTimed) {
          sq.phase = 'raid';
          sq.phaseStartedSec = Math.round(gameTimeSec);
          sq.leashWaitStartByBot = {};
        }
      } else if (sq.phase === 'raid') {
        const allSwept = liveMembers.every((b) => {
          const br = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(b.id) : null;
          const st = typeof br?.serialize === 'function' ? br.serialize() : null;
          return isBuildingSwept(b, st, sq.targetPlace);
        });
        if (allSwept || (gameTimeSec - sq.phaseStartedSec) >= maxRaidDurationSec) {
          removeSquad(sq);
        }
      }
    }
  }

  function getSquadStepForBot(body, wArg, curTile, state, config, isBlk, bots = []) {
    if (!body) return null;
    const sq = getSquadForBot(body.id);
    if (!sq || sq.phase === 'raid') return null; // In raid phase, members act independently inside targetPlace
    const w = wArg || world;
    if (!w) return null;
    const nowSec = Number(state?.gameTimeSec ?? 0);

    if (sq.phase === 'rally') {
      const distRally = Math.hypot(body.x - sq.rallyPoint.x, body.z - sq.rallyPoint.z);
      if (distRally <= 4.0) {
        return {
          tier: 5, name: 'squadWait', score: 56, need: 'squad_rally', needVal: sq.members.length,
          targetId: sq.targetPlace, ip: null, plan: 'squad_wait',
          projectId: sq.projectId, squadId: sq.id, aiPickedPlace: sq.targetPlace,
        };
      }
      const rIp = { tx: sq.rallyPoint.tx, tz: sq.rallyPoint.tz };
      if (!isReachable(w, curTile, rIp)) return null;
      return {
        tier: 5, name: 'squadRally', score: 56, need: 'squad_rally', needVal: Math.round(distRally),
        targetId: sq.targetPlace, ip: rIp, plan: 'squad_rally',
        projectId: sq.projectId, squadId: sq.id, aiPickedPlace: sq.targetPlace,
      };
    }

    if (sq.phase === 'travel') {
      const ent = resolveTargetEntrance(w, curTile, sq.targetPlace);
      if (!ent) return null;
      const myDist = Math.hypot(body.x - ent.x, body.z - ent.z);
      if (myDist <= 5.0 || isBotInsidePlace(body, w, sq.targetPlace)) {
        if (!sq.arrivedIds.includes(body.id)) sq.arrivedIds.push(body.id);
        return {
          tier: 5, name: 'squadWait', score: 56, need: 'squad_arrive', needVal: sq.members.length,
          targetId: sq.targetPlace, ip: null, plan: 'squad_wait',
          projectId: sq.projectId, squadId: sq.id, aiPickedPlace: sq.targetPlace,
        };
      }

      // Loose ~8 m travel leash: if this bot is > leashM ahead of a trailing squadmate, pause briefly
      const mates = (Array.isArray(bots) ? bots : []).filter((b) => b && !b.dead && !b.escaped && b.id !== body.id && sq.members.includes(b.id));
      let trailingTooFar = false;
      for (const m of mates) {
        const mDist = Math.hypot(m.x - ent.x, m.z - ent.z);
        const gap = Math.hypot(body.x - m.x, body.z - m.z);
        if (mDist > myDist + 2.0 && gap > sq.leashM) { trailingTooFar = true; break; }
      }
      if (trailingTooFar) {
        const wStart = sq.leashWaitStartByBot[body.id];
        if (!Number.isFinite(wStart)) sq.leashWaitStartByBot[body.id] = nowSec;
        if ((nowSec - sq.leashWaitStartByBot[body.id]) < 240) {
          return {
            tier: 5, name: 'squadWait', score: 56, need: 'squad_leash', needVal: Math.round(sq.leashM),
            targetId: sq.targetPlace, ip: null, plan: 'squad_wait',
            projectId: sq.projectId, squadId: sq.id, aiPickedPlace: sq.targetPlace,
          };
        }
      } else {
        delete sq.leashWaitStartByBot[body.id];
      }

      return {
        tier: 5, name: 'squadTravel', score: 56, need: 'squad_travel', needVal: Math.round(myDist),
        targetId: sq.targetPlace, buildingId: sq.targetPlace, ip: ent.ip, plan: 'squad_travel',
        projectId: sq.projectId, squadId: sq.id, aiPickedPlace: sq.targetPlace,
      };
    }
    return null;
  }

  function getSquadPromptFact(botId) {
    const sq = getSquadForBot(botId);
    if (!sq) return 'none';
    return `target=${sq.targetPlace} phase=${sq.phase} members=${sq.members.join(',')} rally=${sq.rallyPoint?.label || '-'}`;
  }

  function serialize() {
    return {
      nextSquadId,
      squads: squads.map((sq) => ({
        id: sq.id, targetPlace: sq.targetPlace, projectId: sq.projectId,
        rallyPoint: { ...sq.rallyPoint }, members: [...sq.members], phase: sq.phase,
        createdSec: sq.createdSec, phaseStartedSec: sq.phaseStartedSec,
        rallyTimeoutSec: sq.rallyTimeoutSec, leashM: sq.leashM,
        arrivedIds: [...(sq.arrivedIds || [])],
      })),
    };
  }

  function restore(data) {
    squads.length = 0;
    if (!data || typeof data !== 'object') return;
    nextSquadId = Math.max(1, Math.floor(Number(data.nextSquadId ?? 1)));
    if (Array.isArray(data.squads)) {
      for (const raw of data.squads) {
        if (!raw || !raw.targetPlace || !Array.isArray(raw.members) || raw.members.length < 2) continue;
        const ph = raw.phase === 'travel' || raw.phase === 'raid' ? raw.phase : 'rally';
        squads.push({
          id: String(raw.id || `squad_${nextSquadId++}`),
          targetPlace: String(raw.targetPlace),
          projectId: String(raw.projectId || resolveSquadProjectForPlace(raw.targetPlace)),
          rallyPoint: raw.rallyPoint ? {
            tx: Number(raw.rallyPoint.tx ?? 0), tz: Number(raw.rallyPoint.tz ?? 0),
            x: Number(raw.rallyPoint.x ?? 0), z: Number(raw.rallyPoint.z ?? 0),
            label: String(raw.rallyPoint.label || 'rally'),
          } : { tx: 0, tz: 0, x: 0, z: 0, label: 'rally' },
          members: raw.members.map(String),
          phase: ph,
          createdSec: Number(raw.createdSec || 0),
          phaseStartedSec: Number(raw.phaseStartedSec || 0),
          rallyTimeoutSec: Math.max(60, Number(raw.rallyTimeoutSec || defaultRallyTimeoutSec)),
          leashM: Math.max(4, Number(raw.leashM || defaultLeashM)),
          arrivedIds: Array.isArray(raw.arrivedIds) ? raw.arrivedIds.map(String) : [],
          leashWaitStartByBot: {},
        });
      }
    }
  }

  return {
    createSquad, leaveSquad, onBotAiPlanChanged, tick,
    getSquadForBot, getSquadStepForBot, getSquadPromptFact,
    getActiveSquads: () => squads.map((sq) => ({ ...sq, members: [...sq.members], rallyPoint: { ...sq.rallyPoint } })),
    serialize, restore,
  };
}
