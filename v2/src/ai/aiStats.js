// === AI_STATS ===
// Pure AI counters, capped event log, key redaction, and == AI DEBUG == formatter.
// Zero Three.js, zero DOM, zero window. Never stores or outputs any API key.

export const AI_ERROR_BUCKETS = Object.freeze([
  'auth_failed', 'out_of_credits', 'rate_limited', 'timeout',
  'network_error', 'empty_reply', 'bad_json', 'not_in_menu', 'http_other',
]);

const KEY_PREFIX_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{6,}|gs' + 'k_[A-Za-z0-9_-]{6,})', 'g');
const BEARER_RE = /Bearer\s+[A-Za-z0-9._-]{6,}/gi;

// === REDACT ===
export function redact(text, apiKey = '') {
  let out = String(text ?? '');
  const k = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (k.length >= 4) out = out.split(k).join('[REDACTED]');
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
    r.startsWith('target_not_in_menu:') || r.startsWith('missing_target_for:')
  ) return 'not_in_menu';
  return 'http_other';
}

// === CREATE_AI_STATS ===
export function createAiStats(config = null) {
  const logMax = Math.max(5, Math.floor(Number(config?.ai?.logMax ?? 40)));
  const errors = {};
  for (const k of AI_ERROR_BUCKETS) errors[k] = 0;

  const state = {
    calls: 0, ok: 0, fallbacks: 0, errors,
    promptTokens: 0, completionTokens: 0, testCalls: 0,
    lastLatencyMs: 0, lastReason: '', status: 'off',
    everEnabled: false, changeSeq: 0,
  };
  const logs = [];
  const touch = () => { state.changeSeq += 1; };

  function addLog(kind, stamp, botId, detail, apiKey = '') {
    const line = `[${stamp || 'D1 08:00'}] ${kind} ${botId || '-'} ${redact(detail, apiKey)}`.trim();
    logs.push(redact(line, apiKey));
    if (logs.length > logMax) logs.shift();
    touch();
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

  function recordSent(stamp, botId, trigger, apiKey = '') {
    state.calls += 1;
    state.status = 'waiting';
    addLog('SENT', stamp, botId, `trigger=${trigger || 'decision'}`, apiKey);
  }

  function recordOk(stamp, botId, goal, targetId, res, apiKey = '') {
    state.ok += 1;
    addUsage(res?.usage, res?.latencyMs);
    state.lastReason = 'ok';
    const pt = Math.max(0, Math.floor(Number(res?.usage?.promptTokens ?? 0)));
    const ct = Math.max(0, Math.floor(Number(res?.usage?.completionTokens ?? 0)));
    const lat = Math.max(0, Math.round(Number(res?.latencyMs ?? 0)));
    addLog('REPLY', stamp, botId, `goal=${goal}${targetId ? `(${targetId})` : ''} tok=${pt}+${ct} ${lat}ms`, apiKey);
  }

  function recordFallback(stamp, botId, reason, res = null, apiKey = '') {
    const bucket = mapErrorBucket(reason);
    state.fallbacks += 1;
    state.errors[bucket] = (state.errors[bucket] || 0) + 1;
    if (res) addUsage(res.usage, res.latencyMs);
    state.lastReason = redact(String(reason || bucket), apiKey);
    const lat = res && Number.isFinite(res.latencyMs) ? ` ${Math.round(res.latencyMs)}ms` : '';
    addLog('FALLBACK', stamp, botId, `reason=${state.lastReason}${lat}`, apiKey);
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
    };
  }

  function formatAiDebug(settings = null, cfg = null) {
    const cap = Math.max(10, Math.floor(Number(cfg?.debug?.aiDebugMaxLines ?? config?.debug?.aiDebugMaxLines ?? 80)));
    const s = settings || {};
    const key = typeof s.apiKey === 'string' ? s.apiKey.trim() : '';
    if (!state.everEnabled && !s.enabled && state.calls === 0 && state.testCalls === 0 && logs.length === 0) {
      return '== AI DEBUG == enabled: no (never enabled)';
    }
    const snap = getSnapshot();
    const errParts = AI_ERROR_BUCKETS.map((k) => `${k}=${snap.errors[k]}`);
    const lines = [
      '== AI DEBUG ==',
      `enabled: ${s.enabled ? 'yes' : 'no'} | provider: ${s.provider || '-'} | model: ${s.model || '-'} | aiBotId: ${s.aiBotId || '-'} | key saved: ${key.length > 0 ? 'yes' : 'no'}`,
      `status: ${snap.status} | calls: ${snap.calls} | ok: ${snap.ok} | fallbacks: ${snap.fallbacks} | testCalls: ${snap.testCalls} | tokens: ${snap.promptTokens}+${snap.completionTokens}=${snap.totalTokens} | lastLatencyMs: ${snap.lastLatencyMs} | lastReason: ${snap.lastReason || '-'}`,
      `errors: ${errParts.join(' ')}`,
      ...snap.logs.map((ln) => `  ${ln}`),
    ];
    const capped = lines.length > cap ? [...lines.slice(0, cap - 1), `... (truncated to ${cap} lines)`] : lines;
    return redact(capped.join('\n'), key);
  }

  return {
    addLog, setStatus, markEverEnabled, recordSent, recordOk, recordFallback,
    recordTestCall, getSnapshot, getChangeSeq: () => state.changeSeq, formatAiDebug,
  };
}
