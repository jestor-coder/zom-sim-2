// === AI_PROVIDERS ===
// OpenAI-compatible chat completions caller for DeepSeek, Groq & OpenRouter ONLY (hard endpoint allowlist).
// API key is sent ONLY in Authorization header, never in URL, body, logs, or error text.
// Zero Three.js, zero DOM, zero window.

export const OFFICIAL_ENDPOINTS = Object.freeze({
  deepseek: 'https://api.deepseek.com/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
});

export const ALLOWED_ENDPOINTS = Object.freeze([
  OFFICIAL_ENDPOINTS.deepseek,
  OFFICIAL_ENDPOINTS.groq,
  OFFICIAL_ENDPOINTS.openrouter,
]);

const ALLOWED_ENDPOINT_SET = new Set(ALLOWED_ENDPOINTS);
const DEFAULT_SYSTEM_RULES =
  'You pick ONE high-level survival goal from MENU. Reply with a single JSON object {"goal":"...","targetId":"..." or null} and nothing else.';

function makeSyncThenable(value) {
  const t = {
    then(onFulfilled) {
      if (typeof onFulfilled !== 'function') return t;
      try {
        const next = onFulfilled(value);
        return next && typeof next.then === 'function' ? next : makeSyncThenable(next);
      } catch (err) { return Promise.reject(err); }
    },
    catch() { return t; },
    finally(cb) { if (typeof cb === 'function') cb(); return t; },
  };
  return t;
}

export function createSyncDeferred() {
  let settled = false; let isErr = false; let val;
  const listeners = [];
  const d = {
    then(onOk, onErr) {
      const next = createSyncDeferred();
      const run = () => {
        try {
          if (isErr) {
            if (typeof onErr === 'function') next.resolve(onErr(val));
            else next.reject(val);
          } else {
            next.resolve(typeof onOk === 'function' ? onOk(val) : val);
          }
        } catch (err) { next.reject(err); }
      };
      if (settled) run(); else listeners.push(run);
      return next;
    },
    catch(onErr) { return d.then(null, onErr); },
    resolve(v) { if (!settled) { settled = true; val = v; listeners.splice(0).forEach((fn) => fn()); } },
    reject(e) { if (!settled) { settled = true; isErr = true; val = e; listeners.splice(0).forEach((fn) => fn()); } },
    __isSyncDeferred: true,
  };
  return d;
}

function makeAbortPair() {
  if (typeof AbortController !== 'undefined') return new AbortController();
  const listeners = [];
  const signal = { aborted: false, addEventListener(ev, fn) { if (ev === 'abort' && typeof fn === 'function') listeners.push(fn); } };
  return {
    signal,
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      listeners.splice(0).forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    },
  };
}

function parseRetryAfterSec(headers) {
  if (!headers) return null;
  let raw = null;
  if (typeof headers.get === 'function') raw = headers.get('retry-after') ?? headers.get('Retry-After');
  else if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === 'retry-after') { raw = v; break; }
  }
  const n = raw !== null && raw !== undefined ? Number(String(raw).trim()) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : null;
}

function makeResult({ ok = false, text = '', promptTokens = 0, completionTokens = 0, status = 0, reason = 'error', latencyMs = 0, retryAfterSec = null }) {
  return {
    ok: Boolean(ok),
    text: String(text || ''),
    usage: {
      promptTokens: Math.max(0, Math.floor(Number(promptTokens) || 0)),
      completionTokens: Math.max(0, Math.floor(Number(completionTokens) || 0)),
    },
    status: Number(status) || 0,
    reason: String(reason || (ok ? 'ok' : 'error')),
    latencyMs: Math.max(0, Math.round(Number(latencyMs) || 0)),
    retryAfterSec: Number.isFinite(retryAfterSec) ? Number(retryAfterSec) : null,
  };
}

export function formatProviderErrorMessage(reason) {
  const r = String(reason || '');
  if (r === 'ok') return 'OK';
  if (r === 'no_api_key') return 'Enter or save an API key first.';
  if (r === 'auth_failed') return 'Key rejected (401/403).';
  if (r === 'out_of_credits') return 'Out of credits (402).';
  if (r === 'rate_limited') return 'Rate limited (429), try later.';
  if (r === 'timeout') return 'Request timed out.';
  if (r === 'network_error') return 'Network or CORS error.';
  if (r === 'endpoint_not_allowed') return 'Provider endpoint not allowed.';
  if (r === 'empty_reply') return 'Empty reply from provider.';
  if (r.startsWith('http_')) return `Provider HTTP error (${r.slice(5)}).`;
  return `Provider error (${r || 'unknown'}).`;
}

// === CALL_PROVIDER ===
export function callProvider({
  provider, model, apiKey, prompt, config = null, fetchImpl, timeoutMs,
  maxTokens, temperature, jsonMode, systemPrompt, endpoint: explicitEndpoint,
  nowMs, setTimer, clearTimer,
} = {}) {
  const clockNow = typeof nowMs === 'function' ? nowMs : () => Date.now();
  const startMs = clockNow();
  const latency = () => Math.max(0, clockNow() - startMs);

  const aiCfg = config?.ai || {};
  const provKey = String(provider || aiCfg.defaultProvider || 'groq');
  const provCfg = aiCfg.providers?.[provKey] || {};
  const endpoint = String(explicitEndpoint ?? provCfg.endpoint ?? OFFICIAL_ENDPOINTS[provKey] ?? '').trim();

  // HARD ALLOWLIST: refuse any host outside the two official endpoints
  if (!ALLOWED_ENDPOINT_SET.has(endpoint)) {
    return makeSyncThenable(makeResult({ ok: false, reason: 'endpoint_not_allowed' }));
  }

  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) return makeSyncThenable(makeResult({ ok: false, reason: 'no_api_key' }));

  const fetchFn = fetchImpl !== undefined
    ? fetchImpl
    : (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (typeof fetchFn !== 'function') return makeSyncThenable(makeResult({ ok: false, reason: 'network_error' }));

  const useModel = String(model || provCfg.defaultModel || (provKey === 'deepseek' ? 'deepseek-chat' : (provKey === 'openrouter' ? 'anthropic/claude-haiku-5.5' : 'qwen/qwen3.8-27b')));
  const payload = {
    model: useModel,
    messages: [
      { role: 'system', content: String(systemPrompt || DEFAULT_SYSTEM_RULES) },
      { role: 'user', content: String(prompt || '') },
    ],
    temperature: Number.isFinite(temperature) ? Number(temperature) : Number(aiCfg.temperature ?? 0.2),
    max_tokens: Math.max(1, Math.floor(Number(maxTokens ?? aiCfg.maxTokens ?? 80))),
  };
  if (jsonMode !== undefined ? Boolean(jsonMode) : (aiCfg.jsonMode !== false)) {
    payload.response_format = { type: 'json_object' };
  }
  if ((provKey === 'groq' || endpoint === OFFICIAL_ENDPOINTS.groq) && /qwen3/i.test(useModel)) {
    payload.reasoning_effort = 'none';
  }
  if (provKey === 'openrouter' || endpoint === OFFICIAL_ENDPOINTS.openrouter) {
    // L3.20.18: 'minimal' is not a supported effort for Claude/GPT mini, so they thought at default effort and used the whole
    // max_tokens budget on hidden reasoning (content null, finish_reason length). Models that can turn thinking off get 'none'.
    payload.reasoning = { effort: /claude|openai|gpt|deepseek-v4-pro/i.test(useModel) ? 'none' : 'minimal', exclude: true };
    // L3.20.33: models where thinking can't be turned off (Sonnet/Opus 5.6) get 'low' effort + room for the reasoning
    if (/claude-(?:sonnet|opus)-5\.6/i.test(useModel)) { payload.reasoning = { effort: 'low', exclude: true }; payload.max_tokens += 600; }
  }

  const abortCtrl = makeAbortPair();
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  if (provKey === 'openrouter' || endpoint === OFFICIAL_ENDPOINTS.openrouter) {
    headers['HTTP-Referer'] = (typeof globalThis !== 'undefined' && globalThis.location?.origin && globalThis.location.origin !== 'null') ? globalThis.location.origin : 'https://jestor-coder.github.io/zom-sim-2/';
    headers['X-Title'] = 'Zombie Sim v2';
  }
  const fetchInit = { method: 'POST', headers, body: JSON.stringify(payload), signal: abortCtrl.signal };
  const useTimeoutMs = Math.max(1, Number(timeoutMs ?? aiCfg.timeoutMs ?? 15000));
  const sched = typeof setTimer === 'function' ? setTimer : (fn, ms) => setTimeout(fn, ms);
  const unsched = typeof clearTimer === 'function' ? clearTimer : (id) => clearTimeout(id);

  function parseJsonBody(data, status) {
    if (!data || typeof data !== 'object') return makeResult({ ok: false, status, reason: 'empty_reply', latencyMs: latency() });
    const content = data?.choices?.[0]?.message?.content;
    // L3.20.18: some providers return content as an array of text parts
    const text = typeof content === 'string' ? content.trim() : (Array.isArray(content) ? content.map((p) => (typeof p === 'string' ? p : (typeof p?.text === 'string' ? p.text : ''))).join('').trim() : '');
    const promptTokens = Number(data?.usage?.prompt_tokens ?? 0);
    const completionTokens = Number(data?.usage?.completion_tokens ?? 0);
    if (!text) return makeResult({ ok: false, status, promptTokens, completionTokens, reason: 'empty_reply', latencyMs: latency() });
    return makeResult({ ok: true, text, promptTokens, completionTokens, status, reason: 'ok', latencyMs: latency() });
  }

  function handleResponse(resp) {
    if (!resp || typeof resp !== 'object') return makeResult({ ok: false, reason: 'empty_reply', latencyMs: latency() });
    const status = Number(resp.status ?? (resp.ok ? 200 : 0));
    if (status === 401 || status === 403) return makeResult({ ok: false, status, reason: 'auth_failed', latencyMs: latency() });
    if (status === 402) return makeResult({ ok: false, status, reason: 'out_of_credits', latencyMs: latency() });
    if (status === 429) return makeResult({ ok: false, status, reason: 'rate_limited', latencyMs: latency(), retryAfterSec: parseRetryAfterSec(resp.headers) });
    if (!resp.ok || status < 200 || status >= 300) return makeResult({ ok: false, status, reason: status > 0 ? `http_${status}` : 'network_error', latencyMs: latency() });
    if (typeof resp.json !== 'function') return makeResult({ ok: false, status, reason: 'empty_reply', latencyMs: latency() });
    let body;
    try { body = resp.json(); } catch { return makeResult({ ok: false, status, reason: 'empty_reply', latencyMs: latency() }); }
    if (body && typeof body.then === 'function') {
      return body.then((d) => parseJsonBody(d, status), () => makeResult({ ok: false, status, reason: 'empty_reply', latencyMs: latency() }));
    }
    return parseJsonBody(body, status);
  }

  let rawOut;
  try { rawOut = fetchFn(endpoint, fetchInit); }
  catch (err) {
    const isAbort = Boolean(abortCtrl.signal.aborted || err?.name === 'AbortError');
    return makeSyncThenable(makeResult({ ok: false, reason: isAbort ? 'timeout' : 'network_error', latencyMs: latency() }));
  }

  if (!rawOut || typeof rawOut.then !== 'function') {
    const res = handleResponse(rawOut);
    return res && typeof res.then === 'function' ? res : makeSyncThenable(res);
  }

  let settled = false;
  let timerId = null;
  const finishWith = (resolveFn, result) => {
    if (settled) return;
    settled = true;
    if (timerId !== null) { try { unsched(timerId); } catch { /* ignore */ } timerId = null; }
    resolveFn(result);
  };
  const wire = (resolveFn) => {
    timerId = sched(() => {
      if (settled) return;
      try { abortCtrl.abort(); } catch { /* ignore */ }
      finishWith(resolveFn, makeResult({ ok: false, reason: 'timeout', latencyMs: latency() }));
    }, useTimeoutMs);
    rawOut.then(
      (resp) => {
        if (settled) return;
        const parsed = handleResponse(resp);
        if (parsed && typeof parsed.then === 'function') {
          parsed.then((r) => finishWith(resolveFn, r), () => finishWith(resolveFn, makeResult({ ok: false, reason: 'empty_reply', latencyMs: latency() })));
        } else finishWith(resolveFn, parsed);
      },
      (err) => {
        const isAbort = Boolean(abortCtrl.signal.aborted || err?.name === 'AbortError');
        finishWith(resolveFn, makeResult({ ok: false, reason: isAbort ? 'timeout' : 'network_error', latencyMs: latency() }));
      }
    );
  };

  if (rawOut.__isSyncDeferred) {
    const outDef = createSyncDeferred();
    wire((r) => outDef.resolve(r));
    return outDef;
  }
  return new Promise((resolve) => wire(resolve));
}

// === TEST_CONNECTION ===
export function testConnection(settings, config = null, fetchImpl, opts = {}) {
  const s = settings || {};
  const key = typeof s.apiKey === 'string' ? s.apiKey.trim() : '';
  if (!key) {
    return makeSyncThenable({
      ok: false, reason: 'no_api_key', status: 0,
      message: formatProviderErrorMessage('no_api_key'),
      latencyMs: 0, tokens: 0, usage: { promptTokens: 0, completionTokens: 0 },
    });
  }
  return callProvider({
    provider: s.provider, model: s.model, apiKey: key,
    prompt: 'Reply with OK', systemPrompt: 'Reply with OK.',
    maxTokens: 200, temperature: 0, jsonMode: false,
    config, fetchImpl, timeoutMs: opts.timeoutMs,
    nowMs: opts.nowMs, setTimer: opts.setTimer, clearTimer: opts.clearTimer,
  }).then((res) => {
    const tokens = (res.usage?.promptTokens || 0) + (res.usage?.completionTokens || 0);
    return {
      ok: res.ok, reason: res.reason, status: res.status,
      message: res.ok ? `OK (${res.latencyMs}ms, ${tokens} tok)` : formatProviderErrorMessage(res.reason),
      latencyMs: res.latencyMs, tokens, usage: res.usage,
    };
  });
}
