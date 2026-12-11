// === AI_MODAL ===
// 🔑 AI settings modal + localStorage persistence (zombieSim_aiSettings_v1).
// Only this module reads or writes localStorage for AI settings.
// Saved keys are never shown back in full; Test connection & prompt preview run on demand.

import { testConnection } from '../ai/providers.js';
import { redact } from '../ai/aiStats.js';

export const AI_SETTINGS_STORAGE_KEY = 'zombieSim_aiSettings_v1';

const DEFAULT_PROVIDERS = Object.freeze({
  deepseek: { label: 'DeepSeek', defaultModel: 'deepseek-chat', endpoint: 'https://api.deepseek.com/chat/completions' },
  groq: { label: 'Groq', defaultModel: 'llama-3.3-70b-versatile', endpoint: 'https://api.groq.com/openai/v1/chat/completions' },
});

function resolveAiCfg(config) {
  const ai = config?.ai || {};
  const providers = ai.providers && typeof ai.providers === 'object' ? ai.providers : DEFAULT_PROVIDERS;
  const providerKeys = Object.keys(providers);
  const defaultProvider = providers[ai.defaultProvider] ? ai.defaultProvider : (providers.groq ? 'groq' : (providerKeys[0] || 'groq'));
  return {
    storageKey: String(ai.storageKey || AI_SETTINGS_STORAGE_KEY),
    defaultProvider,
    providers,
    defaultBotId: String(ai.defaultBotId || 'bot1'),
  };
}

function getStorageSafe() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch { /* unavailable */ }
  return null;
}

export function hasAiStorage() { return getStorageSafe() !== null; }

export function hasSavedAiSettings(config = null) {
  const store = getStorageSafe();
  if (!store) return false;
  try { return store.getItem(resolveAiCfg(config).storageKey) !== null; } catch { return false; }
}

function normalizeSettings(raw, config = null) {
  const cfg = resolveAiCfg(config);
  const src = raw && typeof raw === 'object' ? raw : {};
  const provider = cfg.providers[src.provider] ? String(src.provider) : cfg.defaultProvider;
  const fallbackModel = String(cfg.providers[provider]?.defaultModel || '');
  const model = typeof src.model === 'string' && src.model.trim() ? src.model.trim() : fallbackModel;
  const apiKey = typeof src.apiKey === 'string' ? src.apiKey.trim() : '';
  const aiBotId = typeof src.aiBotId === 'string' && src.aiBotId.trim() ? src.aiBotId.trim() : cfg.defaultBotId;
  return { enabled: Boolean(src.enabled), provider, model, apiKey, aiBotId };
}

export function getAiSettings(config = null) {
  const cfg = resolveAiCfg(config);
  const store = getStorageSafe();
  if (!store) return normalizeSettings(null, config);
  try {
    const raw = store.getItem(cfg.storageKey);
    return raw ? normalizeSettings(JSON.parse(raw), config) : normalizeSettings(null, config);
  } catch {
    return normalizeSettings(null, config);
  }
}

export function saveAiSettings(next, config = null) {
  const cfg = resolveAiCfg(config);
  const clean = normalizeSettings(next, config);
  const store = getStorageSafe();
  if (store) {
    try { store.setItem(cfg.storageKey, JSON.stringify(clean)); } catch { /* ignore */ }
  }
  return clean;
}

export function clearAiApiKey(config = null) {
  return saveAiSettings({ ...getAiSettings(config), apiKey: '' }, config);
}

export function clearAiSettings(config = null) {
  const store = getStorageSafe();
  if (store) {
    try { store.removeItem(resolveAiCfg(config).storageKey); } catch { /* ignore */ }
  }
}

function maskKeyStatus(apiKey) {
  const k = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!k) return 'No key saved';
  return k.length >= 4 ? `Key saved (••••${k.slice(-4)})` : 'Key saved';
}

function ensureAiModalStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-ai-modal-style')) return;
  const style = document.createElement('style');
  style.id = 'v2-ai-modal-style';
  style.textContent = [
    '.ai-modal{position:fixed;inset:0;z-index:42;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(8,12,18,0.82);}',
    '.ai-modal[hidden]{display:none;}',
    '.ai-card{width:min(440px,100%);max-height:88vh;overflow-y:auto;display:flex;flex-direction:column;gap:9px;padding:14px;border-radius:12px;background:#141d28;border:1px solid rgba(255,255,255,0.18);box-shadow:0 12px 32px rgba(0,0,0,0.6);color:#edf2f7;font-size:13px;}',
    '.ai-head{display:flex;align-items:center;justify-content:space-between;gap:8px;}',
    '.ai-title{font-size:15px;font-weight:700;}',
    '.ai-field{display:flex;flex-direction:column;gap:4px;}',
    '.ai-label{font-size:12px;color:#cbd5e0;font-weight:600;}',
    '.ai-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
    '.ai-input,.ai-select{width:100%;padding:7px 9px;border-radius:6px;border:1px solid rgba(255,255,255,0.22);background:#0d141d;color:#f7fafc;font-size:13px;}',
    '.ai-note{font-size:11.5px;color:#a0aec0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.ai-stats{padding:7px 9px;border-radius:6px;background:#0b1118;border:1px solid rgba(255,255,255,0.12);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#cbd5e0;line-height:1.45;white-space:pre-line;}',
    '.ai-prompt-box{width:100%;min-height:120px;max-height:32vh;overflow:auto;padding:8px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:#0b1118;color:#cbd5e0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;white-space:pre-wrap;word-break:break-word;}',
    '.ai-prompt-box[hidden]{display:none;}',
  ].join('\n');
  document.head.appendChild(style);
}

// === CREATE_AI_MODAL ===
export function createAiModal(rootElement, {
  config = null, getBots = null, onShowPrompt = null,
  onTestConnection = null, getStats = null, onSettingsChanged = null, onStatsSubscribe = null,
} = {}) {
  ensureAiModalStyles();
  const cfg = resolveAiCfg(config);

  const backdrop = document.createElement('div');
  backdrop.className = 'ai-modal';
  backdrop.hidden = true;

  const card = document.createElement('div');
  card.className = 'ai-card';
  card.addEventListener('pointerdown', (e) => e.stopPropagation());

  const head = document.createElement('div');
  head.className = 'ai-head';
  const title = document.createElement('span');
  title.className = 'ai-title';
  title.textContent = '🔑 AI Settings';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'break-popup-close';
  closeBtn.textContent = '×';
  closeBtn.title = 'Close';
  head.append(title, closeBtn);

  const enableRow = document.createElement('label');
  enableRow.className = 'ai-row';
  const enableChk = document.createElement('input');
  enableChk.type = 'checkbox';
  const enableText = document.createElement('span');
  enableText.textContent = 'Enable AI survivor (asks LLM at decision points)';
  enableRow.append(enableChk, enableText);

  const provField = document.createElement('div');
  provField.className = 'ai-field';
  const provLabel = document.createElement('label');
  provLabel.className = 'ai-label';
  provLabel.textContent = 'Provider';
  const provSel = document.createElement('select');
  provSel.className = 'ai-select';
  for (const [key, info] of Object.entries(cfg.providers)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = info?.label || key;
    provSel.appendChild(opt);
  }
  provField.append(provLabel, provSel);

  const modelField = document.createElement('div');
  modelField.className = 'ai-field';
  const modelLabel = document.createElement('label');
  modelLabel.className = 'ai-label';
  modelLabel.textContent = 'Model';
  const modelInput = document.createElement('input');
  modelInput.type = 'text';
  modelInput.className = 'ai-input';
  modelInput.autocomplete = 'off';
  modelInput.spellcheck = false;
  modelField.append(modelLabel, modelInput);

  const botField = document.createElement('div');
  botField.className = 'ai-field';
  const botLabel = document.createElement('label');
  botLabel.className = 'ai-label';
  botLabel.textContent = 'AI Survivor (1 bot)';
  const botSel = document.createElement('select');
  botSel.className = 'ai-select';
  botField.append(botLabel, botSel);

  const keyField = document.createElement('div');
  keyField.className = 'ai-field';
  const keyLabel = document.createElement('label');
  keyLabel.className = 'ai-label';
  keyLabel.textContent = 'API Key';
  const keyInput = document.createElement('input');
  keyInput.type = 'password';
  keyInput.className = 'ai-input';
  keyInput.placeholder = 'Enter new API key (leave blank to keep saved)';
  keyInput.autocomplete = 'off';
  keyInput.spellcheck = false;
  const keyStatus = document.createElement('div');
  keyStatus.className = 'ai-note';
  const keyPrivacy = document.createElement('div');
  keyPrivacy.className = 'ai-note';
  keyPrivacy.textContent = "Key stays in this browser only and is sent only to the chosen provider's official endpoint.";
  keyField.append(keyLabel, keyInput, keyStatus, keyPrivacy);

  const actions = document.createElement('div');
  actions.className = 'ai-row';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'hud-btn is-active';
  saveBtn.textContent = 'Save';
  const testBtn = document.createElement('button');
  testBtn.type = 'button';
  testBtn.className = 'hud-btn';
  testBtn.textContent = 'Test connection';
  const clearKeyBtn = document.createElement('button');
  clearKeyBtn.type = 'button';
  clearKeyBtn.className = 'hud-btn';
  clearKeyBtn.textContent = 'Clear key';
  const showPromptBtn = document.createElement('button');
  showPromptBtn.type = 'button';
  showPromptBtn.className = 'hud-btn';
  showPromptBtn.textContent = 'Show AI prompt';
  actions.append(saveBtn, testBtn, clearKeyBtn, showPromptBtn);

  const msgEl = document.createElement('div');
  msgEl.className = 'ai-note';

  const statsBox = document.createElement('div');
  statsBox.className = 'ai-stats';

  const promptBox = document.createElement('pre');
  promptBox.className = 'ai-prompt-box';
  promptBox.hidden = true;

  card.append(head, enableRow, provField, modelField, botField, keyField, actions, msgEl, statsBox, promptBox);
  backdrop.appendChild(card);
  rootElement.appendChild(backdrop);

  function renderStats() {
    const st = typeof getStats === 'function' ? getStats() : null;
    if (!st) { statsBox.hidden = true; return; }
    statsBox.hidden = false;
    const savedKey = getAiSettings(config).apiKey;
    const line1 = `status:${st.status} | calls:${st.calls} ok:${st.ok} fb:${st.fallbacks} err:${st.errorTotal} test:${st.testCalls}`;
    const line2 = `tokens:${st.promptTokens}+${st.completionTokens} (${st.totalTokens}) | last:${st.lastLatencyMs}ms (${st.lastReason || '-'})`;
    statsBox.textContent = redact(`${line1}\n${line2}`, savedKey);
  }

  function populateBots(selectedId) {
    botSel.innerHTML = '';
    const live = typeof getBots === 'function' ? (getBots() || []) : [];
    const list = live.length
      ? live.map((b) => ({ id: b.id, label: `${b.name} (${b.id})` }))
      : [1, 2, 3, 4].map((n) => ({ id: `bot${n}`, label: `Bot ${n} (bot${n})` }));
    for (const item of list) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.label;
      botSel.appendChild(opt);
    }
    botSel.value = list.some((i) => i.id === selectedId) ? selectedId : list[0].id;
  }

  function syncFromStorage() {
    const cur = getAiSettings(config);
    enableChk.checked = cur.enabled;
    provSel.value = cur.provider;
    modelInput.value = cur.model;
    populateBots(cur.aiBotId);
    keyInput.value = '';
    keyStatus.textContent = maskKeyStatus(cur.apiKey);
    renderStats();
  }

  provSel.addEventListener('change', () => {
    const defModel = cfg.providers[provSel.value]?.defaultModel || '';
    if (defModel) modelInput.value = defModel;
  });

  saveBtn.addEventListener('click', () => {
    const prev = getAiSettings(config);
    const typedKey = keyInput.value.trim();
    const saved = saveAiSettings({
      enabled: enableChk.checked,
      provider: provSel.value,
      model: modelInput.value.trim(),
      apiKey: typedKey || prev.apiKey,
      aiBotId: botSel.value,
    }, config);
    keyInput.value = '';
    keyStatus.textContent = maskKeyStatus(saved.apiKey);
    if (typeof onSettingsChanged === 'function') onSettingsChanged(saved);
    msgEl.textContent = saved.enabled
      ? (saved.apiKey ? 'Saved locally. AI enabled for selected survivor.' : 'Saved locally. Add an API key to activate AI.')
      : 'Saved locally. AI is OFF (rule brain only).';
    renderStats();
  });

  testBtn.addEventListener('click', async () => {
    const saved = getAiSettings(config);
    const typedKey = keyInput.value.trim();
    const useKey = typedKey || saved.apiKey;
    if (!useKey) { msgEl.textContent = 'Enter or save an API key first.'; return; }
    testBtn.disabled = true;
    testBtn.textContent = 'Testing…';
    msgEl.textContent = '';
    const testSettings = {
      enabled: enableChk.checked,
      provider: provSel.value,
      model: modelInput.value.trim() || saved.model,
      apiKey: useKey,
      aiBotId: botSel.value || saved.aiBotId,
    };
    try {
      const res = typeof onTestConnection === 'function'
        ? await onTestConnection(testSettings)
        : await testConnection(testSettings, config);
      msgEl.textContent = redact(res?.message || (res?.ok ? 'OK' : 'Test failed.'), useKey);
    } catch {
      msgEl.textContent = 'Connection test failed.';
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = 'Test connection';
      renderStats();
    }
  });

  clearKeyBtn.addEventListener('click', () => {
    const saved = clearAiApiKey(config);
    keyInput.value = '';
    keyStatus.textContent = maskKeyStatus('');
    if (typeof onSettingsChanged === 'function') onSettingsChanged(saved);
    msgEl.textContent = 'API key cleared.';
    renderStats();
  });

  showPromptBtn.addEventListener('click', () => {
    const cur = getAiSettings(config);
    const activeChoice = { ...cur, aiBotId: botSel.value || cur.aiBotId };
    const text = typeof onShowPrompt === 'function' ? onShowPrompt(activeChoice) : 'Prompt preview unavailable.';
    promptBox.textContent = redact(String(text || ''), cur.apiKey);
    promptBox.hidden = false;
  });

  const unsubStats = typeof onStatsSubscribe === 'function'
    ? onStatsSubscribe(() => { if (!backdrop.hidden) renderStats(); })
    : null;

  function open() {
    syncFromStorage();
    msgEl.textContent = '';
    promptBox.hidden = true;
    backdrop.hidden = false;
  }

  function close() {
    backdrop.hidden = true;
    keyInput.value = '';
  }

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

  return {
    open, close, isOpen: () => !backdrop.hidden,
    dispose: () => { if (unsubStats) unsubStats(); backdrop.remove(); },
  };
}
