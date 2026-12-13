// === FAIL_TRACE ===
// Lightweight hourly trace collector & Download Log formatter for failed World Checks.
// Adds nothing to PASS output, stops hourly lines after death (single "dead since" line),
// enforces per-check (failTraceMaxLinesPerCheck=120) and total (failTraceMaxLines=400) caps,
// supports tier-switch journals and pinDiag lines, and never includes API keys. Zero Three/DOM/window.

import { getNeeds } from '../bots/needs.js';

const pad2 = (n) => String(Math.floor(n)).padStart(2, '0');
const fmtTime = (t) => (!t ? 'D1 08:00' : `D${t.day ?? 1} ${pad2(t.hour ?? 8)}:${pad2(t.minute ?? 0)}`);
const fmtInv = (inv) => (!Array.isArray(inv) || !inv.length ? 'empty' : inv.map((s) => `${s.item}x${s.qty}`).join(','));

// === CREATE_FAIL_TRACE_COLLECTOR ===
export function createFailTraceCollector(config = null) {
  const sampleEverySec = Math.max(60, Number(config?.debug?.failTraceSampleEveryGameSec ?? 3600));
  const lastLogsLimit = Math.max(5, Math.floor(Number(config?.debug?.failTraceLastLogs ?? 30)));
  const maxSamplesPerAgent = 96;
  const botSamples = new Map();
  const botDeadSince = new Map();
  const zombieSamples = new Map();
  let lastSampleIdx = -1;

  function pushSample(map, id, rec) {
    let arr = map.get(id);
    if (!arr) { arr = []; map.set(id, arr); }
    arr.push(rec);
    if (arr.length > maxSamplesPerAgent) arr.shift();
  }

  function sampleIfDue(elapsedGameSec, { world, clock, bots = [], zombies = [], getBotGoal = null } = {}) {
    const idx = Math.floor((Number(elapsedGameSec) || 0) / sampleEverySec);
    if (idx <= lastSampleIdx) return false;
    lastSampleIdx = idx;
    const stamp = fmtTime(clock?.getTime?.() || world?.getTime?.());

    for (const b of bots) {
      if (!b) continue;
      if (b.dead) {
        if (!botDeadSince.has(b.id)) botDeadSince.set(b.id, { time: stamp, cause: b.deathCause || 'unknown' });
        continue; // FIX 2a: stop printing hourly lines after death
      }
      const t = world ? b.getTile(world) : { tx: 0, tz: 0 };
      const g = typeof getBotGoal === 'function' ? getBotGoal(b.id) : null;
      pushSample(botSamples, b.id, {
        time: stamp, tile: `${t.tx},${t.tz}`,
        hp: Math.round(Number(b.hp ?? 0)), hunger: Math.round(Number(b.hunger ?? 0)),
        thirst: Math.round(Number(b.thirst ?? 0)), energy: Math.round(Number(b.energy ?? 0)),
        fear: Math.round(Number(b.fear ?? 0)),
        goal: g?.name || 'idle', tier: Number.isFinite(g?.tier) ? Number(g.tier) : null, targetId: g?.targetId || '-',
      });
    }

    for (const z of zombies) {
      if (!z || z.dead) continue;
      const t = world ? z.getTile(world) : { tx: 0, tz: 0 };
      pushSample(zombieSamples, z.id, {
        time: stamp, tile: `${t.tx},${t.tz}`, hp: Math.round(Number(z.hp ?? 0)),
        state: String(z.state || 'WANDER'), targetId: String(z.targetId || z.targetLabel || '-'),
      });
    }
    return true;
  }

  function buildTrace({
    wcId, details = '', world = null, bots = [], zombies = [], getBotGoal = null,
    getBotSwitchJournal = null, getBotProjects = null, botLog = null, focusBotIds = null, focusZombieIds = null, extraLines = [],
  } = {}) {
    const pickBots = Array.isArray(focusBotIds) && focusBotIds.length
      ? bots.filter((b) => b && focusBotIds.includes(b.id))
      : bots.filter(Boolean);
    const pickZombies = Array.isArray(focusZombieIds) && focusZombieIds.length
      ? zombies.filter((z) => z && focusZombieIds.includes(z.id)) : [];

    const botEntries = pickBots.map((b) => {
      const g = typeof getBotGoal === 'function' ? getBotGoal(b.id) : null;
      const t = world ? b.getTile(world) : { tx: 0, tz: 0 };
      const step = b.dead ? 'dead'
        : (b.currentAction?.resting ? 'resting'
          : (b.currentAction?.hiding ? 'hiding'
            : (b.currentAction?.sheltering ? 'sheltering' : (b.currentAction?.type || 'idle'))));
      const rawLogs = botLog ? botLog.getBotEntries(b.id, lastLogsLimit) : [];
      const deadInfo = b.dead ? (botDeadSince.get(b.id) || { time: 'unknown', cause: b.deathCause || 'unknown' }) : null;
      const swJournal = typeof getBotSwitchJournal === 'function' ? (getBotSwitchJournal(b.id) || []).slice(-30) : [];
      const projSum = typeof getBotProjects === 'function' ? getBotProjects(b.id) : null;
      return {
        id: b.id, tile: `${t.tx},${t.tz}`, hp: Math.round(Number(b.hp ?? 0)), maxHp: Math.round(Number(b.maxHp ?? 100)),
        dead: Boolean(b.dead), deadSince: deadInfo, deathDiagLine: b.deathDiagLine || null,
        needs: getNeeds(b), inventory: typeof b.getInventory === 'function' ? b.getInventory() : [],
        goal: g?.name || 'idle', tier: Number.isFinite(g?.tier) ? Number(g.tier) : null, targetId: g?.targetId || '-', step,
        samples: (botSamples.get(b.id) || []).map((s) => ({ ...s })),
        switchJournal: swJournal.map((j) => ({ ...j })),
        projectsLine: projSum?.logLines?.[0] || null,
        logs: rawLogs.map((e) => ({ time: e.time, action: e.action, target: e.target, ok: e.ok, reason: e.reason })),
      };
    });

    const zombieEntries = pickZombies.map((z) => {
      const t = world ? z.getTile(world) : { tx: 0, tz: 0 };
      const rawLogs = botLog ? botLog.getBotEntries(z.id, lastLogsLimit) : [];
      return {
        id: z.id, tile: `${t.tx},${t.tz}`, hp: Math.round(Number(z.hp ?? 0)), maxHp: Math.round(Number(z.maxHp ?? 100)),
        dead: Boolean(z.dead), state: String(z.state || 'WANDER'), targetId: String(z.targetId || z.targetLabel || '-'),
        samples: (zombieSamples.get(z.id) || []).map((s) => ({ ...s })),
        logs: rawLogs.map((e) => ({ time: e.time, action: e.action, target: e.target, ok: e.ok, reason: e.reason })),
      };
    });

    const rawFailEvents = botLog
      ? (typeof botLog.getFailureEntries === 'function'
        ? botLog.getFailureEntries()
        : botLog.getEntries().filter((e) => e && (e.action === 'stuck' || e.action === 'pinDiag' || (e.action === 'moveTo' && !e.ok))))
      : [];
    const failureLines = rawFailEvents.slice(-lastLogsLimit).map((e) => {
      if ((e.action === 'pinDiag' || e.action === 'death') && e.line) return e.line;
      const fromS = e.fromTile ? `(${e.fromTile.tx},${e.fromTile.tz})` : '';
      const toS = e.toTile ? `(${e.toTile.tx},${e.toTile.tz})` : '';
      const pathS = fromS && toS ? ` ${fromS}->${toS}` : (e.target ? ` ${e.target}` : '');
      const tTag = Number.isFinite(e.tier) ? `[T${e.tier}]` : '';
      return `[${e.time}] ${e.botId} ${e.action}${pathS} reason=${e.reason}${e.goal ? ` goal=${e.goal}${tTag}` : ''}${e.step ? ` step=${e.step}` : ''}`;
    });

    return {
      wcId: String(wcId || 'WC'), details: String(details || ''),
      bots: botEntries, zombies: zombieEntries, failureLines,
      extraLines: Array.isArray(extraLines) ? extraLines.map(String) : [],
    };
  }

  return { sampleIfDue, buildTrace };
}

// === FORMAT_FAIL_TRACE ===
export function formatFailTrace(wcResult, config = null, perCheckCap = null) {
  if (!wcResult || wcResult.pass || wcResult.skipped) return [];
  const cfgTotal = Math.max(20, Math.floor(Number(config?.debug?.failTraceMaxLines ?? 400)));
  const maxLines = Number.isFinite(perCheckCap) ? Math.max(15, Math.floor(perCheckCap)) : cfgTotal;
  const lines = [`== FAIL TRACE ${wcResult.id} ==`, `details: ${wcResult.details || ''}`];
  const tr = wcResult.failTrace;
  if (tr && typeof tr === 'object') {
    for (const ex of (tr.extraLines || [])) lines.push(String(ex));
    if (tr.failureLines?.length) {
      lines.push(`failure lines (${tr.failureLines.length}):`);
      for (const fl of tr.failureLines) lines.push(`  ${fl}`);
    }
    for (const b of (tr.bots || [])) {
      const n = b.needs || {};
      const bTier = Number.isFinite(b.tier) ? `[T${b.tier}]` : '';
      lines.push(
        `bot ${b.id} tile=(${b.tile}) hp=${b.hp}/${b.maxHp}${b.dead ? ' DEAD' : ''} goal=${b.goal}${bTier}(${b.targetId}) step=${b.step}`,
        `  needs: H=${n.hunger ?? 0} T=${n.thirst ?? 0} E=${n.energy ?? 0} F=${n.fear ?? 0} Inj=${n.injury ?? 0} | inv: ${fmtInv(b.inventory)}`
      );
      if (b.deathDiagLine) lines.push(`  ${b.deathDiagLine}`);
      else if (b.deadSince) lines.push(`  dead since ${b.deadSince.time} (${b.deadSince.cause})`);
      if (b.projectsLine) lines.push(`  projects: ${b.projectsLine.trim()}`);
      if (b.switchJournal?.length) {
        lines.push(`  tier-switch journal (${b.switchJournal.length}):`);
        for (const j of b.switchJournal) lines.push(`    ${j.time} T${j.from}->T${j.to} ${j.name}/${j.plan} ${j.why}`);
      }
      if (b.samples?.length) {
        const tail = b.samples.slice(-18);
        lines.push(`  hourly (${tail.length}/${b.samples.length}):`);
        for (const s of tail) {
          const sTier = Number.isFinite(s.tier) ? `[T${s.tier}]` : '';
          lines.push(`    ${s.time} (${s.tile}) HP=${s.hp} H=${s.hunger} T=${s.thirst} E=${s.energy} F=${s.fear} goal=${s.goal}${sTier} target=${s.targetId}`);
        }
      }
      if (b.logs?.length) {
        lines.push(`  lastLogs (${b.logs.length}):`);
        for (const l of b.logs) lines.push(`    [${l.time}] ${l.action} ${l.target} -> ${l.ok ? 'ok' : `FAIL ${l.reason}`}`);
      }
    }
    for (const z of (tr.zombies || [])) {
      lines.push(`zombie ${z.id} tile=(${z.tile}) hp=${z.hp}/${z.maxHp}${z.dead ? ' DEAD' : ''} state=${z.state} target=${z.targetId}`);
      if (z.samples?.length) {
        lines.push(`  hourly (${z.samples.length}):`);
        for (const s of z.samples) lines.push(`    ${s.time} (${s.tile}) hp=${s.hp} state=${s.state} target=${s.targetId}`);
      }
      if (z.logs?.length) {
        lines.push(`  lastLogs (${z.logs.length}):`);
        for (const l of z.logs) lines.push(`    [${l.time}] ${l.action} ${l.target} -> ${l.ok ? 'ok' : `FAIL ${l.reason}`}`);
      }
    }
  }
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines - 1);
    cut.push(`... (truncated to ${maxLines} lines)`);
    return cut;
  }
  return lines;
}

// === FORMAT_FAIL_TRACES_FROM_REPORT ===
export function formatFailTracesFromReport(report, config = null) {
  if (!report || !Array.isArray(report.results)) return [];
  const failed = report.results.filter((r) => r && !r.pass && !r.skipped);
  if (!failed.length) return [];
  const totalCap = Math.max(20, Math.floor(Number(config?.debug?.failTraceMaxLines ?? report.failTraceMaxLines ?? 400)));
  const perCheckCfg = Math.max(20, Math.floor(Number(config?.debug?.failTraceMaxLinesPerCheck ?? report.failTraceMaxLinesPerCheck ?? 120)));
  const perCheck = failed.length > 1 ? Math.min(perCheckCfg, Math.max(24, Math.floor(totalCap / failed.length))) : Math.min(totalCap, perCheckCfg);
  const all = [];
  for (const r of failed) {
    const remaining = totalCap - all.length - (all.length ? 1 : 0);
    if (remaining <= 2) break;
    const block = formatFailTrace(r, config || { debug: { failTraceMaxLines: totalCap } }, Math.min(perCheck, remaining));
    if (all.length && block.length) all.push('');
    all.push(...block);
  }
  if (all.length > totalCap) {
    const cut = all.slice(0, totalCap - 1);
    cut.push(`... (truncated to ${totalCap} lines)`);
    return cut;
  }
  return all;
}
