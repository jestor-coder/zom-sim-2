// === BOT_LOG ===
// Pure action logger and per-action pass/fail counter for test bots.
// Zero Three.js, zero DOM, zero window. Never logs any API keys.

import { analyzeBotLog, formatAnomalySection, formatActionFailsSection } from './anomalyDetector.js';
import { formatFailTracesFromReport } from '../debug/failTrace.js';
import { formatGardensSection } from '../world/gardens.js';
import { formatSummaryLine } from '../core/difficulty.js';

export const TRACKED_ACTIONS = Object.freeze([
  'moveTo',
  'openDoor',
  'closeDoor',
  'breakDoor',
  'barricadeDoor',
  'breakWindow',
  'barricadeWindow',
  'climbWindow',
  'chopTree',
  'fillWater',
  'searchContainer',
  'pickUp',
  'drop',
  'eat',
  'drink',
  'useBandage',
  'rest',
  'attack',
  'buildFence',
  'upgradeFence',
  'harvestGarden',
  'tendGarden',
  'unpin',
]);

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

export function formatClockStamp(timeInfo) {
  if (!timeInfo) return 'D1 08:00';
  return `D${timeInfo.day ?? 1} ${pad2(timeInfo.hour ?? 8)}:${pad2(timeInfo.minute ?? 0)}`;
}

export function createBotLog(maxEntries = 1000, config = null) {
  const entries = [];
  const archivedLines = []; // v2.L3.20.17: lines pushed out of the 1000-entry ring, kept for the Download Log
  let skippedMoveFails = 0;
  let skippedPinDiag = 0;
  const counts = {};
  const latestByBot = new Map();
  const latestActionByBot = new Map();
  const animInfo = new Map();
  const lastFailKeyByBot = new Map();
  let seqCounter = 0;
  let moveFailLogged = 0;
  const moveFailLogMax = Math.max(10, Math.floor(Number(config?.debug?.moveFailLogMax ?? 80)));
  const pinDiagMax = Math.max(1, Math.floor(Number(config?.debug?.pinDiagMax ?? 20)));
  let pinDiagCount = 0;
  const moveFailStats = { byReason: {}, byTarget: {} };
  const actionFailStats = {};
  const failEvents = [];
  const planHistory = [];
  const combatStats = { killsByBot: {}, shotsFired: 0, shotsHit: 0, ammoUsed: 0, deaths: 0 };

  function resetCounts() {
    for (const act of TRACKED_ACTIONS) {
      counts[act] = { pass: 0, fail: 0 };
    }
  }
  resetCounts();

  function setAnimInfo(botId, model, clipCount, anim = null, oneShot = null) {
    const key = String(botId);
    const prev = animInfo.get(key);
    animInfo.set(key, {
      botId: key,
      model: String(model || prev?.model || 'unknown'),
      clips: Math.max(0, Math.floor(Number(clipCount ?? prev?.clips) || 0)),
      anim: anim !== null ? String(anim) : (prev?.anim || 'idle'),
      oneShot: oneShot !== null ? Boolean(oneShot) : Boolean(prev?.oneShot),
    });
  }

  function setAnimState(botId, anim, oneShot = false) {
    const key = String(botId);
    const prev = animInfo.get(key) || { botId: key, model: 'unknown', clips: 0 };
    animInfo.set(key, { ...prev, anim: String(anim || 'idle'), oneShot: Boolean(oneShot) });
  }

  function getAnimInfo() {
    return [...animInfo.values()].map((e) => ({ ...e }));
  }

  function record(timeInfo, botId, action, target, result) {
    const ok = Boolean(result?.ok);
    const reason = String(result?.reason || (ok ? 'ok' : 'failed'));
    const stamp = formatClockStamp(timeInfo);
    const targetStr = target ? String(target) : '-';
    const outcome = ok ? 'ok' : `FAIL ${reason}`;
    let line;
    if (action === 'vault') {
      line = `[${stamp}] vault ${botId} ${targetStr} -> ${outcome}`;
    } else if (action === 'need') {
      line = `[${stamp}] need ${botId} ${targetStr}`;
    } else if (action === 'goal') {
      line = `[${stamp}] goal ${botId} ${targetStr}`;
    } else if (action === 'zombie') {
      line = `[${stamp}] zombie ${botId} ${targetStr}`;
    } else if (action === 'bite') {
      line = `[${stamp}] bite ${botId} ${targetStr}`;
    } else if (action === 'death') {
      line = `[${stamp}] death ${botId} ${targetStr}`;
    } else if (action === 'noise') {
      line = `[${stamp}] noise ${targetStr}`;
    } else if (action === 'attack') {
      line = `[${stamp}] attack ${botId} ${targetStr}`;
    } else if (action === 'kill') {
      line = `[${stamp}] kill ${botId} ${targetStr}`;
    } else if (action === 'equip') {
      line = `[${stamp}] equip ${botId} ${targetStr}`;
    } else if (action === 'cam') {
      line = `[${stamp}] cam ${targetStr}`;
    } else if (action === 'stuck') {
      line = `[${stamp}] stuck ${botId} ${targetStr} (${reason})`;
    } else if (action === 'pinDiag') {
      line = `[${stamp}] pinDiag ${botId} ${result?.detail || targetStr}`;
    } else if (action === 'plan') {
      line = `[plan] ${botId} ${targetStr}`;
    } else if (action === 'plan_skip') {
      line = `[${stamp}] ${botId} plan_skip ${targetStr}`;
    } else if (action === 'commit') {
      line = `[commit] ${botId} ${targetStr}`;
    } else if (action === 'replan') {
      line = `[replan] ${botId} ${targetStr}`;
    } else if (action === 'review') {
      line = `[review] ${botId} ${targetStr}`;
    } else if (action === 'wave') {
      line = `[wave] ${targetStr}`;
    } else if (action === 'danger') {
      line = `[danger] ${botId} ${targetStr}`;
    } else if (action === 'avoid') {
      line = `[avoid] ${botId} ${targetStr}`;
    } else if (action === 'chat_lock') {
      line = `[${stamp}] chat_lock ${botId} ${targetStr}`;
    } else if (action === 'chat_resume') {
      line = `[${stamp}] chat_resume ${botId} ${targetStr}`;
    } else if (action === 'need_commit') {
      line = `[${stamp}] need_commit ${botId} ${targetStr}`;
    } else if (action === 'escape') {
      line = `[escape] ${targetStr}`;
    } else if (action === 'difficulty') {
      line = targetStr;
    } else if (action === 'heli_gun') {
      line = '[' + stamp + '] ' + targetStr;
    } else if (action === 'door_wait') {
      line = `[${stamp}] door_wait ${botId} ${targetStr}`;
    } else if (action === 'moveTo' && !ok) {
      const tId = String(result?.targetId || targetStr);
      const fromStr = result?.fromTile ? `(${result.fromTile.tx},${result.fromTile.tz})` : '';
      const toStr = result?.toTile ? `(${result.toTile.tx},${result.toTile.tz})` : '';
      const pathStr = fromStr && toStr ? ` ${fromStr}->${toStr}` : (toStr ? ` ->${toStr}` : '');
      const tierTag = Number.isFinite(result?.tier) ? `[T${result.tier}]` : '';
      const goalStr = result?.goal ? ` goal=${result.goal}${tierTag}` : '';
      line = `[${stamp}] ${botId} moveTo FAIL ${tId}${pathStr} reason=${reason}${goalStr}`;
    } else {
      line = `[${stamp}] ${botId} ${action} ${targetStr} -> ${outcome}`;
    }

    if (action === 'attack' && ok) {
      if (result?.isGun) {
        combatStats.shotsFired += 1;
        if (result?.didHit) combatStats.shotsHit += 1;
        combatStats.ammoUsed += Number(result?.ammoUsed || 0);
      }
    } else if (action === 'kill' && ok) {
      combatStats.killsByBot[botId] = (combatStats.killsByBot[botId] || 0) + 1;
    } else if (action === 'death' && ok) {
      combatStats.deaths += 1;
    }

    if (action === 'plan' || action === 'review' || action === 'replan') { planHistory.push(line); if (planHistory.length > 24) planHistory.shift(); }
    if (action !== 'need' && action !== 'goal' && action !== 'zombie' && action !== 'bite' && action !== 'plan' && action !== 'plan_skip' && action !== 'commit' && action !== 'replan' && action !== 'review' && action !== 'wave' && action !== 'danger' && action !== 'avoid' && action !== 'chat_lock' && action !== 'chat_resume' && action !== 'need_commit' && action !== 'escape' && action !== 'difficulty' && action !== 'door_wait' &&
        action !== 'death' && action !== 'noise' && action !== 'kill' && action !== 'equip' && action !== 'cam' && action !== 'stuck' && action !== 'pinDiag') {
      if (!counts[action]) counts[action] = { pass: 0, fail: 0 };
      if (ok) counts[action].pass += 1;
      else counts[action].fail += 1;
    }

    const moveTargetKey = (action === 'moveTo' && !ok) ? String(result?.targetId || targetStr) : null;
    if (!ok && action !== 'need' && action !== 'goal' && action !== 'zombie' && action !== 'noise' && action !== 'stuck' && action !== 'pinDiag' && action !== 'plan' && action !== 'plan_skip' && action !== 'commit' && action !== 'replan' && action !== 'review' && action !== 'wave' && action !== 'danger' && action !== 'avoid' && action !== 'need_commit' && action !== 'escape' && action !== 'difficulty' && action !== 'door_wait') {
      if (!actionFailStats[action]) actionFailStats[action] = { byReason: {}, byTarget: {} };
      const tKey = String(result?.targetId || targetStr);
      actionFailStats[action].byReason[reason] = (actionFailStats[action].byReason[reason] || 0) + 1;
      actionFailStats[action].byTarget[tKey] = (actionFailStats[action].byTarget[tKey] || 0) + 1;
    }
    if (action === 'moveTo' && !ok) {
      moveFailStats.byReason[reason] = (moveFailStats.byReason[reason] || 0) + 1;
      moveFailStats.byTarget[moveTargetKey] = (moveFailStats.byTarget[moveTargetKey] || 0) + 1;
    }
    if (action === 'stuck' || (action === 'moveTo' && !ok) || (action === 'death' && result?.deathDiag) || (action === 'pinDiag' && pinDiagCount < pinDiagMax)) {
      if (action === 'pinDiag') pinDiagCount += 1;
      failEvents.push({
        time: stamp, botId: String(botId), action: String(action), target: targetStr,
        targetId: String(result?.targetId || targetStr), fromTile: result?.fromTile || null, toTile: result?.toTile || null,
        reason, goal: result?.goal || null, tier: Number.isFinite(result?.tier) ? Number(result.tier) : null, step: result?.step || null, gameTimeSec: Number.isFinite(result?.gameTimeSec) ? Number(result.gameTimeSec) : null, line: result?.deathDiag || line,
      });
      if (failEvents.length > 140) failEvents.shift();
    }
    seqCounter += 1;
    const entry = {
      seq: seqCounter, time: stamp, botId: String(botId), action: String(action),
      target: targetStr, ...(moveTargetKey ? { targetId: moveTargetKey } : {}), ok, reason, line,
    };
    const failSig = !ok ? `${action}|${moveTargetKey || targetStr}|${reason}` : '';
    const overMoveCap = (action === 'moveTo' && !ok && moveFailLogged >= moveFailLogMax) || (action === 'pinDiag' && pinDiagCount > pinDiagMax);
    const skipDupLine = overMoveCap || (!ok && lastFailKeyByBot.get(entry.botId) === failSig && action !== 'stuck' && action !== 'moveTo');
    if (!ok) lastFailKeyByBot.set(entry.botId, failSig);
    else if (action !== 'need' && action !== 'goal' && action !== 'noise') lastFailKeyByBot.delete(entry.botId);
    if (!skipDupLine) { if (action === 'moveTo' && !ok) moveFailLogged += 1; entries.push(entry); }
    else if (overMoveCap && action === 'moveTo') skippedMoveFails += 1;
    else if (overMoveCap && action === 'pinDiag') skippedPinDiag += 1;
    latestByBot.set(entry.botId, entry);
    if (entry.action !== 'moveTo' && entry.action !== 'vault' && entry.action !== 'need' && entry.action !== 'goal' && entry.action !== 'rest' && entry.action !== 'zombie' && entry.action !== 'bite' && entry.action !== 'death' && entry.action !== 'noise' && entry.action !== 'kill' && entry.action !== 'equip' && entry.action !== 'cam' && entry.action !== 'attack' && entry.action !== 'plan' && entry.action !== 'plan_skip' && entry.action !== 'commit' && entry.action !== 'replan' && entry.action !== 'review' && entry.action !== 'wave' && entry.action !== 'chat_lock' && entry.action !== 'chat_resume' && entry.action !== 'need_commit' && entry.action !== 'escape' && entry.action !== 'difficulty' && entry.action !== 'door_wait') {
      latestActionByBot.set(entry.botId, entry);
    }
    if (entries.length > maxEntries) archivedLines.push(entries.shift().line);
    return entry;
  }

  function getCounts() {
    const out = {};
    for (const [k, v] of Object.entries(counts)) {
      out[k] = { pass: v.pass, fail: v.fail };
    }
    return out;
  }

  function getEntries(limit = null) {
    const src = Number.isFinite(limit) && limit > 0 ? entries.slice(-limit) : entries;
    return src.map((e) => ({ ...e }));
  }

  function getBotEntries(botId, limit = 5) {
    const list = entries.filter((e) => e.botId === botId);
    const sliced = Number.isFinite(limit) && limit > 0 ? list.slice(-limit) : list;
    return sliced.map((e) => ({ ...e }));
  }

  function getLatestForBot(botId) {
    return latestByBot.get(String(botId)) || null;
  }

  function getLatestActionForBot(botId) {
    return latestActionByBot.get(String(botId)) || null;
  }

  function getTotals() {
    let pass = 0;
    let fail = 0;
    for (const v of Object.values(counts)) {
      pass += v.pass;
      fail += v.fail;
    }
    return { pass, fail, total: pass + fail };
  }

  function formatDownloadLog(meta = {}) {
    const version = meta.version || 'v2.L3.19.0';
    const seed = meta.seed ?? '-';
    const mapId = meta.mapId || 'town';
    const date = meta.date || new Date().toISOString();
    const totals = getTotals();

    const allLogLines = archivedLines.concat(entries.map((e) => e.line));
    const stampOf = (ln) => { const m = /\bD(\d+) (\d{2}:\d{2})\b/.exec(ln); return m ? `D${m[1]} ${m[2]}` : null; };
    let firstStamp = null; let lastStamp = null;
    for (const ln of allLogLines) { const st = stampOf(ln); if (st) { if (!firstStamp) firstStamp = st; lastStamp = st; } }
    const droppedParts = [];
    if (skippedPinDiag) droppedParts.push(`${skippedPinDiag} pinDiag lines after the pinDiagMax=${pinDiagMax} cap`);
    if (skippedMoveFails) droppedParts.push(`${skippedMoveFails} repeated moveTo FAIL lines after the moveFailLogMax=${moveFailLogMax} cap`);
    const coverageLine = `Log coverage: ${firstStamp || '-'} → ${lastStamp || '-'} (${allLogLines.length} lines, ${droppedParts.length ? 'dropped: ' + droppedParts.join('; ') : 'nothing dropped'})`;
    const lines = [
      `Zombie Sim Bot Test Log — ${version}`,
      coverageLine,
      `Map: ${mapId} | Seed: ${seed} | Date: ${date}`,
      `Totals: ${totals.pass} ok / ${totals.fail} FAIL (${totals.total} attempts)`,
      meta.difficultySummaryLine || formatSummaryLine(),
    ];
    if (meta.clutterStats) {
      const cs = meta.clutterStats;
      lines.push(`clutter density=${cs.density} instances=${cs.instances} wrecks=${cs.wrecks}`);
    }
    if (animInfo.size > 0) {
      lines.push('', '--- Animations ---');
      for (const rec of animInfo.values()) {
        lines.push(`anim ${rec.botId} ${rec.model} clips=${rec.clips} anim=${rec.anim || 'idle'} oneShot=${rec.oneShot ? 'yes' : 'no'}`);
      }
    }
    if (meta.zombieStats) {
      const zs = meta.zombieStats;
      lines.push('', '--- Zombies ---');
      lines.push(`alive: ${zs.alive} / ${zs.total} | waves: ${Number(zs.wavesSpawned || 0)}`);
      const ft = zs.firstThreat;
      lines.push(`firstThreat: ${ft ? `${ft.time} ${ft.botId} saw ${ft.zombieId}${Number.isFinite(ft.distM) ? ` (${ft.distM}m)` : ''}` : 'none'}`);
      lines.push(`lastZombieDead: ${zs.lastZombieDead || 'none yet'}`);
      for (const zd of (zs.details || [])) {
        const endStr = zd.dead ? `killed ${zd.killedStamp || '?'} by ${zd.killedBy || 'unknown'}` : `alive (${zd.state || 'WANDER'})`;
        lines.push(`  ${zd.id} (wave ${zd.wave ?? 0}) spawned ${zd.spawnedStamp || 'D1 08:00'} | ${endStr}`);
      }
      const stParts = Object.entries(zs.stateTimeSec || {}).map(([k, v]) => `${k}=${Number(v).toFixed(1)}s`);
      if (stParts.length) lines.push(`stateTime: ${stParts.join(' ')}`);
    }
    const killParts = Object.entries(combatStats.killsByBot).map(([k, v]) => `${k}=${v}`);
    lines.push('', '--- Combat ---');
    lines.push(`kills: ${killParts.length ? killParts.join(' ') : 'none'}`);
    lines.push(`shots: ${combatStats.shotsFired} fired / ${combatStats.shotsHit} hit | ammoUsed: ${combatStats.ammoUsed} | deaths: ${combatStats.deaths}`);
    const analysis = analyzeBotLog(entries, counts, combatStats, moveFailStats, actionFailStats);
    lines.push('', ...formatAnomalySection(analysis));
    if (meta.aiDebugText) lines.push('', String(meta.aiDebugText));
    if (meta.socialLogText) lines.push('', String(meta.socialLogText));
    if (meta.storyCamText) lines.push('', String(meta.storyCamText));
    if (meta.endLogText) lines.push('', String(meta.endLogText));
    lines.push('', '--- Per-Action Pass / Fail ---');
    for (const [act, c] of Object.entries(counts)) {
      lines.push(`${act.padEnd(16, ' ')}  ok:${String(c.pass).padStart(4, ' ')}  FAIL:${String(c.fail).padStart(4, ' ')}`);
    }
    const gardenLines = formatGardensSection(meta.gardenStats);
    if (gardenLines.length) lines.push('', ...gardenLines);
    if ((Array.isArray(meta.projectsLines) && meta.projectsLines.length) || planHistory.length) {
      lines.push('', '--- Projects ---');
      if (Array.isArray(meta.projectsLines)) lines.push(...meta.projectsLines);
      if (planHistory.length) { lines.push('recent plan/review:'); for (const pl of planHistory.slice(-20)) lines.push(`  ${pl}`); }
    }
    const actFailLines = formatActionFailsSection(actionFailStats, counts);
    if (actFailLines.length) lines.push('', ...actFailLines);
    const failTraceLines = formatFailTracesFromReport(meta.worldCheckReport, meta.config);
    if (failTraceLines.length) lines.push('', ...failTraceLines);
    lines.push('', '--- Log Lines ---');
    for (const ln of allLogLines) lines.push(ln);
    return lines.join('\n') + '\n';
  }

  function getCombatStats() {
    return {
      killsByBot: { ...combatStats.killsByBot },
      shotsFired: combatStats.shotsFired,
      shotsHit: combatStats.shotsHit,
      ammoUsed: combatStats.ammoUsed,
      deaths: combatStats.deaths,
    };
  }

  function getAnalysis() {
    return analyzeBotLog(entries, counts, combatStats, moveFailStats, actionFailStats);
  }

  function clear() {
    entries.length = 0;
    archivedLines.length = 0;
    skippedMoveFails = 0;
    skippedPinDiag = 0;
    lastFailKeyByBot.clear();
    moveFailLogged = 0;
    pinDiagCount = 0;
    moveFailStats.byReason = {};
    moveFailStats.byTarget = {};
    for (const k of Object.keys(actionFailStats)) delete actionFailStats[k];
    failEvents.length = 0;
    planHistory.length = 0;
    combatStats.killsByBot = {};
    combatStats.shotsFired = 0;
    combatStats.shotsHit = 0;
    combatStats.ammoUsed = 0;
    combatStats.deaths = 0;
    latestByBot.clear();
    latestActionByBot.clear();
    resetCounts();
  }

  return {
    record,
    setAnimInfo,
    setAnimState,
    getAnimInfo,
    getCounts,
    getEntries,
    getFailureEntries: () => failEvents.map((e) => ({ ...e })),
    getPlanHistory: () => [...planHistory],
    getBotEntries,
    getLatestForBot,
    getLatestActionForBot,
    getTotals,
    getCombatStats,
    getAnalysis,
    formatDownloadLog,
    clear,
  };
}

