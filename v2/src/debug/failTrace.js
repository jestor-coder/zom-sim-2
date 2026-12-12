// === FAIL_TRACE ===
// Lightweight hourly trace collector & Download Log formatter for failed World Checks.
// Adds nothing to PASS output, caps total lines at settings.debug.failTraceMaxLines (400),
// and never includes API keys or saved browser storage data. Zero Three.js, zero DOM, zero window.

import { getNeeds } from '../bots/needs.js';

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function fmtTime(t) {
  if (!t) return 'D1 08:00';
  return `D${t.day ?? 1} ${pad2(t.hour ?? 8)}:${pad2(t.minute ?? 0)}`;
}

function fmtInv(inv) {
  if (!Array.isArray(inv) || !inv.length) return 'empty';
  return inv.map((s) => `${s.item}x${s.qty}`).join(',');
}

// === CREATE_FAIL_TRACE_COLLECTOR ===
export function createFailTraceCollector(config = null) {
  const sampleEverySec = Math.max(60, Number(config?.debug?.failTraceSampleEveryGameSec ?? 3600));
  const lastLogsLimit = Math.max(5, Math.floor(Number(config?.debug?.failTraceLastLogs ?? 30)));
  const maxSamplesPerAgent = 96;
  const botSamples = new Map();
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
      const t = world ? b.getTile(world) : { tx: 0, tz: 0 };
      const g = typeof getBotGoal === 'function' ? getBotGoal(b.id) : null;
      pushSample(botSamples, b.id, {
        time: stamp,
        tile: `${t.tx},${t.tz}`,
        hp: Math.round(Number(b.hp ?? 0)),
        hunger: Math.round(Number(b.hunger ?? 0)),
        thirst: Math.round(Number(b.thirst ?? 0)),
        energy: Math.round(Number(b.energy ?? 0)),
        fear: Math.round(Number(b.fear ?? 0)),
        goal: g?.name || 'idle',
        tier: Number.isFinite(g?.tier) ? Number(g.tier) : null,
        targetId: g?.targetId || '-',
      });
    }

    for (const z of zombies) {
      if (!z) continue;
      const t = world ? z.getTile(world) : { tx: 0, tz: 0 };
      pushSample(zombieSamples, z.id, {
        time: stamp,
        tile: `${t.tx},${t.tz}`,
        hp: Math.round(Number(z.hp ?? 0)),
        state: String(z.state || 'WANDER'),
        targetId: String(z.targetId || z.targetLabel || '-'),
      });
    }
    return true;
  }

  function buildTrace({
    wcId,
    details = '',
    world = null,
    bots = [],
    zombies = [],
    getBotGoal = null,
    botLog = null,
    focusBotIds = null,
    focusZombieIds = null,
    extraLines = [],
  } = {}) {
    const pickBots = Array.isArray(focusBotIds) && focusBotIds.length
      ? bots.filter((b) => b && focusBotIds.includes(b.id))
      : bots.filter(Boolean);
    const pickZombies = Array.isArray(focusZombieIds) && focusZombieIds.length
      ? zombies.filter((z) => z && focusZombieIds.includes(z.id))
      : [];

    const botEntries = pickBots.map((b) => {
      const g = typeof getBotGoal === 'function' ? getBotGoal(b.id) : null;
      const t = world ? b.getTile(world) : { tx: 0, tz: 0 };
      const step = b.dead
        ? 'dead'
        : (b.currentAction?.resting ? 'resting'
          : (b.currentAction?.hiding ? 'hiding' : (b.currentAction?.type || 'idle')));
      const rawLogs = botLog ? botLog.getBotEntries(b.id, lastLogsLimit) : [];
      return {
        id: b.id,
        tile: `${t.tx},${t.tz}`,
        hp: Math.round(Number(b.hp ?? 0)),
        maxHp: Math.round(Number(b.maxHp ?? 100)),
        dead: Boolean(b.dead),
        needs: getNeeds(b),
        inventory: typeof b.getInventory === 'function' ? b.getInventory() : [],
        goal: g?.name || 'idle',
        tier: Number.isFinite(g?.tier) ? Number(g.tier) : null,
        targetId: g?.targetId || '-',
        step,
        samples: (botSamples.get(b.id) || []).map((s) => ({ ...s })),
        logs: rawLogs.map((e) => ({
          time: e.time,
          action: e.action,
          target: e.target,
          ok: e.ok,
          reason: e.reason,
        })),
      };
    });

    const zombieEntries = pickZombies.map((z) => {
      const t = world ? z.getTile(world) : { tx: 0, tz: 0 };
      const rawLogs = botLog ? botLog.getBotEntries(z.id, lastLogsLimit) : [];
      return {
        id: z.id,
        tile: `${t.tx},${t.tz}`,
        hp: Math.round(Number(z.hp ?? 0)),
        maxHp: Math.round(Number(z.maxHp ?? 100)),
        dead: Boolean(z.dead),
        state: String(z.state || 'WANDER'),
        targetId: String(z.targetId || z.targetLabel || '-'),
        samples: (zombieSamples.get(z.id) || []).map((s) => ({ ...s })),
        logs: rawLogs.map((e) => ({
          time: e.time,
          action: e.action,
          target: e.target,
          ok: e.ok,
          reason: e.reason,
        })),
      };
    });

    const rawFailEvents = botLog
      ? (typeof botLog.getFailureEntries === 'function'
        ? botLog.getFailureEntries()
        : botLog.getEntries().filter((e) => e && (e.action === 'stuck' || (e.action === 'moveTo' && !e.ok))))
      : [];
    const failureLines = rawFailEvents.slice(-lastLogsLimit).map((e) => {
      const fromS = e.fromTile ? `(${e.fromTile.tx},${e.fromTile.tz})` : '';
      const toS = e.toTile ? `(${e.toTile.tx},${e.toTile.tz})` : '';
      const pathS = fromS && toS ? ` ${fromS}->${toS}` : (e.target ? ` ${e.target}` : '');
      const tTag = Number.isFinite(e.tier) ? `[T${e.tier}]` : '';
      const gS = e.goal ? ` goal=${e.goal}${tTag}` : '';
      const stS = e.step ? ` step=${e.step}` : '';
      return `[${e.time}] ${e.botId} ${e.action}${pathS} reason=${e.reason}${gS}${stS}`;
    });

    return {
      wcId: String(wcId || 'WC'),
      details: String(details || ''),
      bots: botEntries,
      zombies: zombieEntries,
      failureLines,
      extraLines: Array.isArray(extraLines) ? extraLines.map(String) : [],
    };
  }

  return { sampleIfDue, buildTrace };
}

// === FORMAT_FAIL_TRACE ===
export function formatFailTrace(wcResult, config = null) {
  if (!wcResult || wcResult.pass || wcResult.skipped) return [];
  const maxLines = Math.max(20, Math.floor(Number(config?.debug?.failTraceMaxLines ?? 400)));
  const lines = [
    `== FAIL TRACE ${wcResult.id} ==`,
    `details: ${wcResult.details || ''}`,
  ];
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
      if (b.samples?.length) {
        lines.push(`  hourly (${b.samples.length}):`);
        for (const s of b.samples) {
          const sTier = Number.isFinite(s.tier) ? `[T${s.tier}]` : '';
          const hpPart = Number.isFinite(s.hp) ? ` HP=${s.hp}` : '';
          lines.push(`    ${s.time} (${s.tile})${hpPart} H=${s.hunger} T=${s.thirst} E=${s.energy} F=${s.fear} goal=${s.goal}${sTier} target=${s.targetId}`);
        }
      }
      if (b.logs?.length) {
        lines.push(`  lastLogs (${b.logs.length}):`);
        for (const l of b.logs) {
          lines.push(`    [${l.time}] ${l.action} ${l.target} -> ${l.ok ? 'ok' : `FAIL ${l.reason}`}`);
        }
      }
    }
    for (const z of (tr.zombies || [])) {
      lines.push(`zombie ${z.id} tile=(${z.tile}) hp=${z.hp}/${z.maxHp}${z.dead ? ' DEAD' : ''} state=${z.state} target=${z.targetId}`);
      if (z.samples?.length) {
        lines.push(`  hourly (${z.samples.length}):`);
        for (const s of z.samples) {
          lines.push(`    ${s.time} (${s.tile}) hp=${s.hp} state=${s.state} target=${s.targetId}`);
        }
      }
      if (z.logs?.length) {
        lines.push(`  lastLogs (${z.logs.length}):`);
        for (const l of z.logs) {
          lines.push(`    [${l.time}] ${l.action} ${l.target} -> ${l.ok ? 'ok' : `FAIL ${l.reason}`}`);
        }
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
  const cap = Math.max(20, Math.floor(Number(config?.debug?.failTraceMaxLines ?? report.failTraceMaxLines ?? 400)));
  const all = [];
  for (const r of failed) {
    const block = formatFailTrace(r, config || { debug: { failTraceMaxLines: cap } });
    if (all.length && block.length) all.push('');
    all.push(...block);
    if (all.length >= cap) break;
  }
  if (all.length > cap) {
    const cut = all.slice(0, cap - 1);
    cut.push(`... (truncated to ${cap} lines)`);
    return cut;
  }
  return all;
}
