// === MOCK_AI_HELPER (TEST-ONLY) ===
// Deterministic mock AI rig for headless World Checks. NEVER imported by runtime src/ai or src/bots.
// Uses a non-key sentinel ('test-mock') so zero API key patterns ever appear in code or logs.

export const TEST_MOCK_SENTINEL = 'test-mock';
export const BANNED_PROMPT_RE = /\b(?:you should|should|must|urgent)\b/i;

function syncThen(value) {
  return {
    __isSyncDeferred: true,
    then(onFulfilled) {
      const next = typeof onFulfilled === 'function' ? onFulfilled(value) : value;
      return next && typeof next.then === 'function' ? next : syncThen(next);
    },
    catch() { return syncThen(value); },
  };
}

export function pickFirstOptionFromPrompt(userPrompt) {
  const txt = String(userPrompt || '');
  const idx = txt.indexOf('OPTIONS:');
  if (idx < 0) return 'switch_project';
  const m = txt.slice(idx).match(/\n-\s*([a-z_]+)\s*:/);
  return m ? m[1] : 'switch_project';
}

export const DEFAULT_TACTICAL_PREF = Object.freeze([
  'indoor_consume', 'go_outside_need', 'escape_exit', 'sprint_building',
  'flee_away', 'rest_indoors', 'stay_hidden', 'switch_project',
]);

export function pickOptionByPreference(userPrompt, preferredIds = DEFAULT_TACTICAL_PREF) {
  const txt = String(userPrompt || '');
  const idx = txt.indexOf('OPTIONS:');
  if (idx < 0) return 'switch_project';
  const offered = [];
  const re = /\n-\s*([a-z_]+)\s*:/g;
  const tail = txt.slice(idx);
  let m;
  while ((m = re.exec(tail)) !== null) offered.push(m[1]);
  if (!offered.length) return 'switch_project';
  const offeredSet = new Set(offered);
  for (const id of (Array.isArray(preferredIds) ? preferredIds : DEFAULT_TACTICAL_PREF)) {
    if (offeredSet.has(id)) return id;
  }
  return offered[0];
}

export function makeTestMockResp({ ok = true, status = 200, content = '{}', promptTokens = 120, completionTokens = 24, headers = {} } = {}) {
  const hdrs = { get: (k) => headers[k] ?? headers[String(k || '').toLowerCase()] ?? null };
  const body = { choices: [{ message: { content } }], usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens } };
  return syncThen({ ok, status, headers: hdrs, json: () => syncThen(body), text: () => syncThen(JSON.stringify(body)) });
}

export function createMockAiRig({
  bots = ['bot1', 'bot2', 'bot3', 'bot4'],
  provider = 'deepseek',
  model = 'deepseek-chat',
  policy = null,
} = {}) {
  const prompts = [];
  const calls = [];
  const botSettings = {};
  for (const id of bots) botSettings[id] = { enabled: true, provider, model, apiKey: TEST_MOCK_SENTINEL };
  const settings = { bots: botSettings };

  const fetchImpl = (url, init = {}) => {
    let parsed = {};
    try { parsed = JSON.parse(String(init?.body || '{}')); } catch { parsed = {}; }
    const msgs = Array.isArray(parsed.messages) ? parsed.messages : [];
    const systemPrompt = String(msgs[0]?.content || '');
    const userPrompt = String(msgs[1]?.content || '');
    const isTactical = userPrompt.includes('OPTIONS:') && !userPrompt.includes('TOMORROW OPTIONS:');
    const botMatch = userPrompt.match(/(?:SITUATION:\s*(bot\d+)|bot=(bot\d+))/);
    const botId = botMatch ? (botMatch[1] || botMatch[2]) : 'bot1';
    prompts.push({ botId, isTactical, systemPrompt, userPrompt });
    const rec = { botId, isTactical, url: String(url || ''), userPrompt, systemPrompt };
    calls.push(rec);

    if (typeof policy === 'function') {
      const out = policy(rec, calls.length);
      if (out && typeof out.then === 'function') return out;
      if (out && typeof out === 'object' && ('content' in out || 'ok' in out)) return makeTestMockResp(out);
      if (typeof out === 'string') return makeTestMockResp({ content: out });
    }
    const defaultContent = isTactical
      ? JSON.stringify({ action: pickOptionByPreference(userPrompt), target: '', note: 'default option' })
      : '{"plan":["localWeapon","secureHome"],"note":"arm and secure"}';
    return makeTestMockResp({ content: defaultContent });
  };

  return {
    getSettings: () => settings,
    fetchImpl,
    getCalls: () => calls.slice(),
    getPrompts: () => prompts.slice(),
    reset: () => { prompts.length = 0; calls.length = 0; },
  };
}

export function createTestSyncDeferred() {
  let settled = false;
  let val = null;
  const cbs = [];
  const p = {
    __isSyncDeferred: true,
    then(fn) {
      if (settled) { const out = fn(val); return out && typeof out.then === 'function' ? out : syncThen(out); }
      cbs.push(fn);
      return p;
    },
    catch() { return p; },
    resolve(v) {
      if (settled) return;
      settled = true; val = v;
      for (const fn of cbs.splice(0)) fn(v);
    },
  };
  return p;
}
