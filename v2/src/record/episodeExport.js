// === EPISODE_EXPORT ===
// Pure creator-workflow utilities (NO Three.js, Node-runnable, zero API keys):
// - estimateApiSpendUsd(): live estimated $ spend from token counters + selected models
// - buildDiariesExportText(): clean day-by-day survivor diaries bundle (.md) with custom AI names
// - buildEpisodeScriptMarkdown(): day-by-day YouTube script matching events, quotes & clip filenames
// - createSessionClipVault(): tracks all session recordings & keeps latest finalizing blobs for re-download.

import { redact } from '../ai/aiStats.js';

const MODEL_RATES_PER_1M = Object.freeze([
  { match: 'opus', inUsd: 15.0, outUsd: 75.0 },
  { match: 'sonnet', inUsd: 3.0, outUsd: 15.0 },
  { match: 'haiku', inUsd: 0.25, outUsd: 1.25 },
  { match: 'gemini-2.5-pro', inUsd: 1.25, outUsd: 10.0 },
  { match: 'gemini', inUsd: 0.30, outUsd: 2.50 },
  { match: 'grok-4', inUsd: 2.0, outUsd: 6.0 },
  { match: 'grok', inUsd: 0.30, outUsd: 0.50 },
  { match: 'deepseek', inUsd: 0.27, outUsd: 1.10 },
  { match: 'qwen', inUsd: 0.15, outUsd: 0.45 },
  { match: 'llama', inUsd: 0.10, outUsd: 0.30 },
]);

function rateForModel(modelName) {
  const m = String(modelName || '').toLowerCase();
  for (const r of MODEL_RATES_PER_1M) if (m.includes(r.match)) return r;
  return { inUsd: 0.50, outUsd: 1.50 };
}

export function estimateApiSpendUsd({ stats = null, aiSettings = null } = {}) {
  const promptTok = Math.max(0, Number(stats?.promptTokens ?? 0));
  const compTok = Math.max(0, Number(stats?.completionTokens ?? 0));
  const totalTok = Math.max(promptTok + compTok, Number(stats?.totalTokens ?? 0));
  const pTok = promptTok || Math.round(totalTok * 0.85);
  const cTok = compTok || Math.max(0, totalTok - pTok);

  const botCfgs = aiSettings?.bots && typeof aiSettings.bots === 'object'
    ? Object.values(aiSettings.bots).filter((b) => b && b.enabled)
    : [];
  let inRate = 0.35, outRate = 1.40;
  if (botCfgs.length) {
    let sumIn = 0, sumOut = 0;
    for (const b of botCfgs) {
      const r = rateForModel(b.model || b.provider);
      sumIn += r.inUsd; sumOut += r.outUsd;
    }
    inRate = sumIn / botCfgs.length;
    outRate = sumOut / botCfgs.length;
  }
  const usd = (pTok / 1e6) * inRate + (cTok / 1e6) * outRate;
  const label = usd < 0.005 ? '~$0.00' : `~$${usd.toFixed(2)}`;
  return { usd, label, promptTokens: pTok, completionTokens: cTok, totalTokens: totalTok, calls: Math.max(0, Number(stats?.calls ?? 0)) };
}

function replaceBotIdsWithNames(text, nameMap) {
  let out = String(text || '');
  for (const [id, name] of nameMap.entries()) {
    if (!id || !name || id === name) continue;
    out = out.replace(new RegExp(`\\b${id}\\b`, 'gi'), name);
  }
  return out;
}

function extractDiaryEntries(socialSystem) {
  const d = socialSystem?.getSubsystems?.()?.diary || null;
  if (!d) return [];
  if (typeof d.getEntries === 'function') {
    const arr = d.getEntries();
    if (Array.isArray(arr) && arr.length) return arr;
  }
  if (typeof d.serialize === 'function') {
    const ser = d.serialize();
    if (Array.isArray(ser?.entries) && ser.entries.length) return ser.entries;
    if (Array.isArray(ser?.list) && ser.list.length) return ser.list;
  }
  return [];
}

export function buildDiariesExportText({ bots = [], socialSystem = null, apiKeys = '' } = {}) {
  const nameMap = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b.name || b.id]));
  const entries = extractDiaryEntries(socialSystem);
  const lines = ['# Survivor Nightly Diaries', ''];

  if (entries.length) {
    const byDay = new Map();
    for (const e of entries) {
      const day = Math.max(1, Math.floor(Number(e?.day ?? 1)));
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(e);
    }
    for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
      lines.push(`## Day ${day}`);
      for (const e of byDay.get(day)) {
        const who = nameMap.get(e.botId) || e.botId || 'Survivor';
        const body = replaceBotIdsWithNames(e.diary || e.text || '', nameMap).trim();
        const tom = e.tomorrow && e.tomorrow !== 'none' ? ` *(Tomorrow: ${e.tomorrow})*` : '';
        lines.push(`- **${who}:** "${body}"${tom}`);
      }
      lines.push('');
    }
  } else {
    const d = socialSystem?.getSubsystems?.()?.diary || null;
    const rawLines = typeof d?.formatDiarySection === 'function' ? d.formatDiarySection() : [];
    if (rawLines.length > 1) {
      for (const ln of rawLines) lines.push(replaceBotIdsWithNames(ln, nameMap));
    } else {
      lines.push('_(No nightly diaries recorded yet — diaries are written at 21:00 each day.)_');
    }
  }
  return redact(lines.join('\n'), apiKeys);
}

export function buildEpisodeScriptMarkdown({
  endData = null, highlights = null, bots = [], socialSystem = null,
  clipHistory = [], aiStats = null, aiSettings = null, apiKeys = '',
} = {}) {
  const nameMap = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b.name || b.id]));
  const spend = estimateApiSpendUsd({ stats: aiStats, aiSettings });
  const t = endData?.totals || {};
  const lines = [
    `# ${endData?.title || 'AI Zombie Survival — Episode Script'}`,
    '',
    `**Days:** ${t.daysSurvived ?? 1} | **Total Kills:** ${t.totalKills ?? 0} | **Hordes:** ${t.hordesSurvived ?? 0} | **AI Calls:** ${spend.calls} (${spend.label})`,
    '',
    '## Cast Results',
  ];

  for (const r of (endData?.rows || [])) {
    const ai = aiSettings?.bots?.[r.id];
    const mdl = ai?.enabled && ai?.model ? ` [${ai.model}]` : '';
    lines.push(`- **${r.name}**${mdl}: ${r.statusLabel} · ${r.kills} kills · Weapon: ${r.weapon}`);
  }

  if (Array.isArray(endData?.superlatives) && endData.superlatives.length) {
    lines.push('', '## Episode Awards');
    for (const a of endData.superlatives) lines.push(`- ${a.icon} **${a.title}:** ${a.winner} (${a.detail})`);
  }

  const hlList = typeof highlights?.getEntries === 'function' ? highlights.getEntries() : (Array.isArray(highlights) ? highlights : []);
  const diaryList = extractDiaryEntries(socialSystem);
  const clips = Array.isArray(clipHistory) ? clipHistory : [];

  const days = new Set();
  for (const h of hlList) if (Number.isFinite(h?.day)) days.add(h.day);
  for (const d of diaryList) if (Number.isFinite(d?.day)) days.add(d.day);
  for (const c of clips) if (Number.isFinite(c?.day)) days.add(c.day);
  const sortedDays = [...days].sort((a, b) => a - b);

  lines.push('', '## Day-by-Day Storyboard & Matching Clips');
  if (!sortedDays.length) {
    lines.push('_(No highlights or clips captured yet.)_');
  } else {
    for (const day of sortedDays) {
      lines.push('', `### Day ${day}`);
      const dayClips = clips.filter((c) => c.day === day).reverse();
      const dayHls = hlList.filter((h) => h.day === day).reverse();
      for (const h of dayHls) {
        const lbl = replaceBotIdsWithNames(h.label || '', nameMap);
        const plc = h.place ? ` @ ${h.place}` : '';
        lines.push(`- **[${h.gameTime || `D${day}`}]** ${lbl}${plc}`);
      }
      for (const c of dayClips) {
        lines.push(`- 🎬 **Clip:** \`${c.filename}\` (${c.durationSec}s · ${c.tier || c.source})`);
      }
      const dayDiaries = diaryList.filter((d) => d.day === day);
      for (const d of dayDiaries) {
        const who = nameMap.get(d.botId) || d.botId;
        lines.push(`- 📓 **${who} Diary:** "${replaceBotIdsWithNames(d.diary || '', nameMap)}"`);
      }
    }
  }

  if (clips.length) {
    lines.push('', '## All Session Recordings');
    for (const c of [...clips].reverse()) lines.push(`- \`${c.filename}\` — ${c.stamp || `D${c.day}`} (${c.durationSec}s, ${c.sizeKb} KB)`);
  }

  return redact(lines.join('\n'), apiKeys);
}

export function triggerTextDownload(filename, textContent, mimeType = 'text/markdown;charset=utf-8') {
  if (typeof document === 'undefined') return false;
  const blob = new Blob([String(textContent || '')], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 15000);
  return true;
}

export function createSessionClipVault({ maxKeepBlobs = 6, maxKeepManualBlobs = 2, maxTotalBytes = 120 * 1024 * 1024, onChange = null } = {}) {
  const cap = Math.max(1, Math.floor(Number(maxKeepBlobs) || 6));
  const manualCap = Math.max(1, Math.floor(Number(maxKeepManualBlobs) || 2));
  const byteCapKb = Math.max(4096, Math.round(Number(maxTotalBytes || 120 * 1024 * 1024) / 1024));
  const items = [];
  let seq = 1, finalizingCount = 0;

  function emit() { if (typeof onChange === 'function') { try { onChange(); } catch { /* ignore */ } } }

  function recordSavedClip({ filename = 'clip.webm', source = 'auto', kind = 'clip', tier = 'CLIP', day = 1, stamp = '', durationSec = 1, blob = null } = {}) {
    const hasBlob = Boolean(blob && blob.size > 0);
    const sizeKb = hasBlob ? Math.max(1, Math.round(blob.size / 1024)) : 0;
    let blobUrl = null;
    if (hasBlob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined' && blob instanceof Blob) {
      try { blobUrl = URL.createObjectURL(blob); } catch { blobUrl = null; }
    }
    const rec = {
      id: `clip_${seq++}`, filename: String(filename), source: String(source), kind: String(kind), tier: String(tier),
      day: Math.max(1, Math.floor(Number(day) || 1)), stamp: String(stamp || `D${day}`),
      durationSec: Math.max(1, Math.round(Number(durationSec) || 1)), sizeKb, hasBlob, blobUrl,
    };
    items.unshift(rec);
    let keptAuto = 0, keptManual = 0, keptKb = 0;
    for (const it of items) {
      if (!it.hasBlob) continue;
      const isMan = it.source === 'manual';
      const over = isMan ? (++keptManual > manualCap) : (++keptAuto > cap);
      const overMem = keptKb > 0 && (keptKb + it.sizeKb) > byteCapKb;
      if (over || overMem || (keptAuto + keptManual) > (cap + manualCap)) {
        if (it.blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(it.blobUrl);
        it.blobUrl = null; it.hasBlob = false;
      } else keptKb += it.sizeKb;
    }
    if (items.length > 200) items.pop();
    emit();
    return { ...rec };
  }

  function downloadClip(id) {
    const it = items.find((c) => c.id === id);
    if (!it || !it.blobUrl || typeof document === 'undefined') return false;
    const a = document.createElement('a'); a.href = it.blobUrl; a.download = it.filename; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    return true;
  }

  function downloadAllAvailable() {
    const ready = items.filter((c) => c.hasBlob && c.blobUrl);
    ready.forEach((c, idx) => setTimeout(() => downloadClip(c.id), idx * 350));
    return ready.length;
  }

  function markFinalizing(delta) {
    finalizingCount = Math.max(0, finalizingCount + (Number(delta) || 0));
    emit();
  }

  return {
    recordSavedClip, downloadClip, downloadAllAvailable, markFinalizing,
    isFinalizing: () => finalizingCount > 0,
    getClips: () => items.map((c) => ({ ...c })),
    dispose: () => {
      for (const it of items) {
        if (it.blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(it.blobUrl);
        it.blobUrl = null; it.hasBlob = false;
      }
    },
  };
}
