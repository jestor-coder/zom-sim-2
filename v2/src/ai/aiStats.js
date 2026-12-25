// === AI_STATS ===
// Pure AI counters, 1-line-per-call compact log (hard cap 500), capped event log with
// per-decision needs context, key redaction, LAST 3 FULL SENT PROMPTS history, and == AI DEBUG == formatter.
// Zero Three.js, zero DOM, zero window. Never stores or outputs any API key.

export const AI_ERROR_BUCKETS = Object.freeze([
  'auth_failed', 'out_of_credits', 'rate_limited', 'timeout',
  'network_error', 'empty_reply', 'bad_json', 'not_in_menu', 'http_other',
]);

const KEY_PREFIX_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{6,}|gs' + 'k_[A-Za-z0-9_-]{6,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'g');
const BEARER_RE = /Bearer\s+[A-Za-z0-9._-]{6,}/gi;
const CALL_LOG_HARD_CAP = 500;

// === REDACT ===
export function redact(text, apiKey = '') {
  let out = String(text ?? '');
  const keys = Array.isArray(apiKey) ? apiKey : [apiKey];
  for (const raw of keys) {
    const k = typeof raw === 'string' ? raw.trim() : '';
    if (k.length >= 4) out = out.split(k).join('[REDACTED]');
  }
  return out.replace(BEARER_RE, 'Bearer [REDACTED]').replace(KEY_PREFIX_RE, '[REDACTED]');
}

export function mapErrorBucket(reason) {
  const r = String(reason || '');
  if (r === 'auth_failed' || r === 'out_of_credits' || r === 'rate_limited' || r === 'timeout' || r === 'network_error' || r === 'empty_reply') return r;
  if (r === 'bad_json' || r === 'invalid_json' || r === 'reply_must_be_object') return 'bad_json';
  if (
    r === 'not_in_menu' || r === 'missing_goal' || r === 'invalid_target_id' ||
    r === 'validation_error' || r === 'empty_menu' || r === 'resolve_failed' ||
    r.startsWith('unknown_goal:') || r.startsWith('goal_not_in_menu:') ||
    r.startsWith('target_not_in_menu:') || r.startsWith('missing_target_for:') || r === 'missing_plan' || r === 'invalid_project_id' || r.startsWith('unknown_project:') || r === 'missing_action' || r.startsWith('unknown_action:')
  ) return 'not_in_menu';
  return 'http_other';
}

// === SUMMARIZE_OBSERVATION_NEEDS ===
export function summarizeObservationNeeds(obs) {
  if (!obs || typeof obs !== 'object') return '';
  const n = obs.needs || {};
  const ranked = [
    { name: 'thirst', val: Math.round(Number(n.thirst ?? 100)), urg: 100 - Number(n.thirst ?? 100) },
    { name: 'hunger', val: Math.round(Number(n.hunger ?? 100)), urg: 100 - Number(n.hunger ?? 100) },
    { name: 'energy', val: Math.round(Number(n.energy ?? 100)), urg: 100 - Number(n.energy ?? 100) },
    { name: 'fear', val: Math.round(Number(n.fear ?? 0)), urg: Number(n.fear ?? 0) },
    { name: 'injury', val: Math.round(Number(n.injury ?? 0)), urg: Number(n.injury ?? 0) },
  ].sort((a, b) => b.urg - a.urg);
  const top3 = ranked.slice(0, 3).map((x) => `${x.name} ${x.val}`).join(', ');
  const rem = Array.isArray(obs.remembered) ? obs.remembered : [];
  let minThreat = Infinity;
  for (const r of rem) {
    if (r && r.kind === 'zombie' && r.state !== 'DEAD' && Number.isFinite(r.distM)) {
      if (r.distM < minThreat) minThreat = r.distM;
    }
  }
  const threatStr = Number.isFinite(minThreat) ? `${minThreat.toFixed(1)}m` : 'none';
  const prevStr = obs.currentGoal?.name || 'none';
  return `needs=[${top3}] hp=${Math.round(Number(obs.hp ?? 100))} wpn=${obs.heldItem || 'none'} indoors=${obs.indoors ? 'yes' : 'no'} threat=${threatStr} prev=${prevStr}`;
}

function capChars(text, maxChars) {
  const s = String(text ?? '');
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(0, maxChars - 16))}...[truncated]`;
}

// === CREATE_AI_STATS ===
export function createAiStats(config = null) {
  const logMax = Math.max(5, Math.min(CALL_LOG_HARD_CAP, Math.floor(Number(config?.ai?.logMax ?? 500))));
  const promptMaxChars = Math.max(100, Math.floor(Number(config?.debug?.aiPromptMaxChars ?? 3000)));
  const promptHistoryMax = Math.max(1, Math.floor(Number(config?.debug?.aiPromptHistoryMax ?? 3)));
  const errors = {};
  for (const k of AI_ERROR_BUCKETS) errors[k] = 0;

  const state = {
    calls: 0, ok: 0, fallbacks: 0, errors,
    promptTokens: 0, completionTokens: 0, testCalls: 0,
    lastLatencyMs: 0, lastReason: '', status: 'off',
    everEnabled: false, changeSeq: 0,
  };
  const logs = [];
  const callLines = [];
  const promptHistory = [];
  // v2.L3.20.17: full-run copies for the Download Log (logs/callLines above stay capped for the UI/snapshot)
  const allLogs = [];
  const allCallLines = [];
  const dayFirstPrompts = [];
  const dayFirstSeen = new Set();
  const touch = () => { state.changeSeq += 1; };

  function addLog(kind, stamp, botId, detail, apiKey = '') {
    const line = `[${stamp || 'D1 08:00'}] ${kind} ${botId || '-'} ${redact(detail, apiKey)}`.trim();
    logs.push(redact(line, apiKey));
    allLogs.push(logs[logs.length - 1]);
    if (logs.length > logMax) logs.shift();
    touch();
  }

  function pushCallLine(stamp, botId, trigger, planStr, pt, ct, lat, statusText, apiKey = '') {
    const line = `[${stamp || 'D1 08:00'}] ${botId || '-'} ${trigger || 'plan'} plan=${redact(planStr || '-', apiKey)} tok=${pt}/${ct} ${lat}ms ${redact(statusText, apiKey)}`;
    callLines.push(redact(line, apiKey));
    allCallLines.push(callLines[callLines.length - 1]);
    if (callLines.length > CALL_LOG_HARD_CAP) callLines.shift();
  }

  function setStatus(nextStatus) {
    const s = String(nextStatus || 'off');
    if (state.status !== s) { state.status = s; touch(); }
  }

  function markEverEnabled() {
    if (!state.everEnabled) { state.everEnabled = true; touch(); }
  }

  function addUsage(usage, latencyMs) {
    state.promptTokens += Math.max(0, Math.floor(Number(usage?.promptTokens ?? 0)));
    state.completionTokens += Math.max(0, Math.floor(Number(usage?.completionTokens ?? 0)));
    if (Number.isFinite(latencyMs)) state.lastLatencyMs = Math.max(0, Math.round(latencyMs));
  }

  function recordPromptSent(stamp, botId, trigger, promptText, apiKey = '') {
    const rec = {
      stamp: String(stamp || 'D1 08:00'),
      botId: String(botId || '-'),
      trigger: String(trigger || 'decision'),
      prompt: capChars(redact(promptText, apiKey), promptMaxChars),
      reply: '(pending)',
    };
    promptHistory.push(rec);
    if (promptHistory.length > promptHistoryMax) promptHistory.shift();
    const dayBotKey = (rec.stamp.match(/^D\d+/) || ['D1'])[0] + '|' + rec.botId;
    if (!dayFirstSeen.has(dayBotKey)) { dayFirstSeen.add(dayBotKey); dayFirstPrompts.push(rec); }
    touch();
    return rec;
  }

  function recordPromptReply(rec, replyText, apiKey = '') {
    if (!rec) return;
    rec.reply = capChars(redact(replyText, apiKey), promptMaxChars);
    touch();
  }

  function recordSent(stamp, botId, trigger, apiKey = '', needsCtx = '') {
    state.calls += 1;
    state.status = 'waiting';
    const ctxSuffix = needsCtx ? ` | ${needsCtx}` : '';
    addLog('SENT', stamp, botId, `trigger=${trigger || 'decision'}${ctxSuffix}`, apiKey);
  }

  function recordOk(stamp, botId, goal, targetId, res, apiKey = '', needsCtx = '', trigger = '') {
    state.ok += 1;
    addUsage(res?.usage, res?.latencyMs);
    state.lastReason = 'ok';
    const pt = Math.max(0, Math.floor(Number(res?.usage?.promptTokens ?? 0)));
    const ct = Math.max(0, Math.floor(Number(res?.usage?.completionTokens ?? 0)));
    const lat = Math.max(0, Math.round(Number(res?.latencyMs ?? 0)));
    const ctxSuffix = needsCtx ? ` | ${needsCtx}` : '';
    pushCallLine(stamp, botId, trigger || goal, targetId || '-', pt, ct, lat, 'ok', apiKey);
    addLog('REPLY', stamp, botId, `goal=${goal}${targetId ? `(${targetId})` : ''} tok=${pt}+${ct} ${lat}ms${ctxSuffix}`, apiKey);
  }

  function recordFallback(stamp, botId, reason, res = null, apiKey = '', needsCtx = '', trigger = '') {
    const bucket = mapErrorBucket(reason);
    state.fallbacks += 1;
    state.errors[bucket] = (state.errors[bucket] || 0) + 1;
    if (res) addUsage(res.usage, res.latencyMs);
    state.lastReason = redact(String(reason || bucket), apiKey);
    const pt = Math.max(0, Math.floor(Number(res?.usage?.promptTokens ?? 0)));
    const ct = Math.max(0, Math.floor(Number(res?.usage?.completionTokens ?? 0)));
    const lat = res && Number.isFinite(res.latencyMs) ? Math.max(0, Math.round(res.latencyMs)) : 0;
    const latStr = res && Number.isFinite(res.latencyMs) ? ` ${lat}ms` : '';
    const ctxSuffix = needsCtx ? ` | ${needsCtx}` : '';
    pushCallLine(stamp, botId, trigger || 'plan', '-', pt, ct, lat, `error:${state.lastReason}`, apiKey);
    addLog('FALLBACK', stamp, botId, `reason=${state.lastReason}${latStr}${ctxSuffix}`, apiKey);
  }

  function recordTestCall(res, apiKey = '') {
    state.testCalls += 1;
    addUsage(res?.usage, res?.latencyMs);
    state.lastReason = redact(String(res?.reason || (res?.ok ? 'ok' : 'error')), apiKey);
    if (!res?.ok && res?.reason && res.reason !== 'no_api_key') {
      const bucket = mapErrorBucket(res.reason);
      state.errors[bucket] = (state.errors[bucket] || 0) + 1;
    }
    const lat = Math.max(0, Math.round(Number(res?.latencyMs ?? 0)));
    const tok = Math.max(0, Math.floor(Number(res?.tokens ?? 0)));
    addLog('TEST', '-', 'modal', `${res?.ok ? 'ok' : `fail:${state.lastReason}`} tok=${tok} ${lat}ms`, apiKey);
  }

  function getSnapshot() {
    const errCopy = {};
    let errorTotal = 0;
    for (const k of AI_ERROR_BUCKETS) {
      errCopy[k] = state.errors[k] || 0;
      errorTotal += errCopy[k];
    }
    return {
      calls: state.calls, ok: state.ok, fallbacks: state.fallbacks,
      errors: errCopy, errorTotal,
      promptTokens: state.promptTokens, completionTokens: state.completionTokens,
      totalTokens: state.promptTokens + state.completionTokens,
      testCalls: state.testCalls, lastLatencyMs: state.lastLatencyMs,
      lastReason: state.lastReason, status: state.status,
      everEnabled: state.everEnabled, changeSeq: state.changeSeq,
      logs: [...logs],
      callLines: [...callLines],
      promptHistory: promptHistory.map((p) => ({ ...p })),
    };
  }

  function formatAiDebug(settings = null, cfg = null) {
    const cap = Math.max(20, Math.floor(Number(cfg?.debug?.aiDebugMaxLines ?? config?.debug?.aiDebugMaxLines ?? 600)));
    const charCap = Math.max(100, Math.floor(Number(cfg?.debug?.aiPromptMaxChars ?? promptMaxChars)));
    const s = settings || {};
    const botMap = s.bots && typeof s.bots === 'object' ? s.bots : null;
    const allKeys = [];
    if (typeof s.apiKey === 'string' && s.apiKey.trim()) allKeys.push(s.apiKey.trim());
    if (botMap) for (const b of Object.values(botMap)) if (typeof b?.apiKey === 'string' && b.apiKey.trim()) allKeys.push(b.apiKey.trim());
    const anyEnabled = botMap ? Object.values(botMap).some((b) => Boolean(b?.enabled)) : Boolean(s.enabled);
    if (!state.everEnabled && !anyEnabled && state.calls === 0 && state.testCalls === 0 && logs.length === 0) {
      return '== AI DEBUG == enabled: no (never enabled)\n== LAST 3 FULL SENT PROMPTS == none (AI never used)';
    }
    const snap = getSnapshot();
    const errParts = AI_ERROR_BUCKETS.map((k) => `${k}=${snap.errors[k]}`);
    const headerLine = botMap
      ? `enabled: ${anyEnabled ? 'yes' : 'no'} | bots: ${Object.entries(botMap).map(([id, b]) => `${id}=${b?.enabled ? 'on' : 'off'}(${b?.provider || '-'}/${b?.model || '-'},key:${b?.apiKey ? 'yes' : 'no'})`).join(' ')} | key saved: ${allKeys.length > 0 ? 'yes' : 'no'}`
      : `enabled: ${s.enabled ? 'yes' : 'no'} | provider: ${s.provider || '-'} | model: ${s.model || '-'} | aiBotId: ${s.aiBotId || '-'} | key saved: ${allKeys.length > 0 ? 'yes' : 'no'}`;
    const debugLines = [
      '== AI DEBUG ==',
      headerLine,
      `status: ${snap.status} | calls: ${snap.calls} | ok: ${snap.ok} | fallbacks: ${snap.fallbacks} | testCalls: ${snap.testCalls} | tokens: ${snap.promptTokens}+${snap.completionTokens}=${snap.totalTokens} | lastLatencyMs: ${snap.lastLatencyMs} | lastReason: ${snap.lastReason || '-'}`,
      `errors: ${errParts.join(' ')}`,
      ...(allCallLines.length ? [`== AI CALLS (${allCallLines.length}) ==`, ...allCallLines.map((ln) => `  ${ln}`)] : []),
      ...(allLogs.length ? [`== AI EVENTS (${allLogs.length}) ==`] : []),
      ...allLogs.map((ln) => `  ${ln}`),
    ];
    void cap;
    const cappedDebug = debugLines;

    const promptLines = [];
    if (!snap.promptHistory.length) {
      promptLines.push('== LAST 3 FULL SENT PROMPTS == none');
    } else {
      promptLines.push(`== LAST 3 FULL SENT PROMPTS (${snap.promptHistory.length}) ==`);
      snap.promptHistory.forEach((rec, i) => {
        promptLines.push(`--- Prompt #${i + 1} [${rec.stamp}] ${rec.botId} (${rec.trigger}) ---`);
        promptLines.push(capChars(rec.prompt, charCap));
        promptLines.push(`--- Reply #${i + 1} ---`);
        promptLines.push(capChars(rec.reply, charCap));
      });
    }

    if (dayFirstPrompts.length) {
      promptLines.push('', `== FIRST FULL PROMPT PER BOT PER DAY (${dayFirstPrompts.length}) ==`);
      dayFirstPrompts.forEach((rec) => {
        promptLines.push(`--- [${rec.stamp}] ${rec.botId} (${rec.trigger}) ---`);
        promptLines.push(capChars(rec.prompt, charCap));
        promptLines.push('--- Reply ---');
        promptLines.push(capChars(rec.reply, charCap));
      });
    }

    return redact([...cappedDebug, '', ...promptLines].join('\n'), allKeys);
  }

  return {
    addLog, setStatus, markEverEnabled, recordSent, recordOk, recordFallback,
    recordPromptSent, recordPromptReply, recordTestCall,
    getSnapshot, getChangeSeq: () => state.changeSeq, formatAiDebug,
  };
}

