// === AI_MODAL ===
// 🔑 AI settings modal + localStorage persistence (zombieSim_aiSettings_v1).
// Only this module reads or writes localStorage for AI settings.
// Saved keys are never shown back in full; Test connection & prompt preview run on demand.

import { testConnection } from '../ai/providers.js';
import { redact } from '../ai/aiStats.js';

export const AI_SETTINGS_STORAGE_KEY = 'zombieSim_aiSettings_v1';

const DEFAULT_PROVIDERS = Object.freeze({
  deepseek: { label: 'DeepSeek', defaultModel: 'deepseek-chat', endpoint: 'https://api.deepseek.com/chat/completions' },
  groq: { label: 'Groq', defaultModel: 'qwen/qwen3.8-27b', endpoint: 'https://api.groq.com/openai/v1/chat/completions' },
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
  onDownloadSave = null, onLoadSaveFile = null, onResumeLastSave = null, onDownloadReplay = null, checkHasSave = null,
} = {}) {
  ensureAiModalStyles();
  const cfg = resolveAiCfg(config);

  const backdrop = document.createElement('div');
  backdrop.className = 'ai-modal';
  backdrop.hidden = true;

  const card = document.createElement('div');
  card.className = 'ai-card';
  card.addEventListener('pointerdown', (e) => e.stopPropagation());

  const mk = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; };
  const head = mk('div', 'ai-head');
  const title = mk('span', 'ai-title', '🔑 AI Settings');
  const closeBtn = mk('button', 'break-popup-close', '×');
  closeBtn.type = 'button'; closeBtn.title = 'Close';
  head.append(title, closeBtn);

  const enableRow = document.createElement('label');
  enableRow.className = 'ai-row';
  const enableChk = document.createElement('input');
  enableChk.type = 'checkbox';
  const enableText = document.createElement('span');
  enableText.textContent = 'Enable AI survivor (asks LLM at decision points)';
  enableRow.append(enableChk, enableText);

  const provField = mk('div', 'ai-field');
  const provSel = mk('select', 'ai-select');
  for (const [key, info] of Object.entries(cfg.providers)) {
    const opt = mk('option', '', info?.label || key); opt.value = key; provSel.appendChild(opt);
  }
  provField.append(mk('label', 'ai-label', 'Provider'), provSel);

  const modelField = mk('div', 'ai-field');
  const modelInput = mk('input', 'ai-input');
  modelInput.type = 'text'; modelInput.autocomplete = 'off'; modelInput.spellcheck = false;
  modelField.append(mk('label', 'ai-label', 'Model'), modelInput);

  const botField = mk('div', 'ai-field');
  const botSel = mk('select', 'ai-select');
  botField.append(mk('label', 'ai-label', 'AI Survivor (1 bot)'), botSel);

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

  const mkBtn = (label, cls = 'hud-btn') => { const b = mk('button', cls, label); b.type = 'button'; return b; };
  const actions = mk('div', 'ai-row');
  const saveBtn = mkBtn('Save', 'hud-btn is-active');
  const testBtn = mkBtn('Test connection');
  const clearKeyBtn = mkBtn('Clear key');
  const showPromptBtn = mkBtn('Show AI prompt');
  actions.append(saveBtn, testBtn, clearKeyBtn, showPromptBtn);

  const msgEl = document.createElement('div');
  msgEl.className = 'ai-note';

  const saveRow = document.createElement('div');
  saveRow.className = 'ai-row';
  const dlSaveBtn = document.createElement('button');
  dlSaveBtn.type = 'button'; dlSaveBtn.className = 'hud-btn'; dlSaveBtn.textContent = 'Download save';
  const loadSaveBtn = document.createElement('button');
  loadSaveBtn.type = 'button'; loadSaveBtn.className = 'hud-btn'; loadSaveBtn.textContent = 'Load save';
  const resumeBtn = document.createElement('button');
  resumeBtn.type = 'button'; resumeBtn.className = 'hud-btn'; resumeBtn.textContent = 'Resume last save';
  const dlReplayBtn = document.createElement('button');
  dlReplayBtn.type = 'button'; dlReplayBtn.className = 'hud-btn'; dlReplayBtn.textContent = 'Download replay log';
  const fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = '.json,application/json'; fileInput.hidden = true;
  if (onDownloadSave) saveRow.appendChild(dlSaveBtn);
  if (onLoadSaveFile) saveRow.appendChild(loadSaveBtn);
  if (onResumeLastSave) saveRow.appendChild(resumeBtn);
  if (onDownloadReplay) saveRow.appendChild(dlReplayBtn);
  saveRow.appendChild(fileInput);

  const statsBox = document.createElement('div');
  statsBox.className = 'ai-stats';

  const promptBox = document.createElement('pre');
  promptBox.className = 'ai-prompt-box';
  promptBox.hidden = true;

  card.append(head, enableRow, provField, modelField, botField, keyField, actions, saveRow, msgEl, statsBox, promptBox);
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

  dlSaveBtn.addEventListener('click', () => {
    const res = typeof onDownloadSave === 'function' ? onDownloadSave() : null;
    msgEl.textContent = res?.message || 'Save downloaded.';
  });

  loadSaveBtn.addEventListener('click', () => { fileInput.value = ''; fileInput.click(); });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f || typeof onLoadSaveFile !== 'function') return;
    try {
      const parsed = JSON.parse(await f.text());
      const res = await onLoadSaveFile(parsed);
      msgEl.textContent = res?.ok ? 'Save loaded.' : `Load failed (${res?.reason || 'invalid'}).`;
      renderStats();
    } catch {
      msgEl.textContent = 'Invalid save JSON file.';
    }
  });

  resumeBtn.addEventListener('click', async () => {
    if (typeof onResumeLastSave !== 'function') return;
    const res = await onResumeLastSave();
    msgEl.textContent = res?.ok ? 'Resumed last saved run.' : (res?.reason === 'no_save' ? 'No saved run found.' : `Resume failed (${res?.reason || 'error'}).`);
    renderStats();
  });

  dlReplayBtn.addEventListener('click', () => {
    const res = typeof onDownloadReplay === 'function' ? onDownloadReplay() : null;
    msgEl.textContent = res?.message || 'Replay log downloaded.';
  });

  async function refreshSaveBtn() {
    if (!onResumeLastSave || typeof checkHasSave !== 'function') return;
    try { resumeBtn.disabled = !(await checkHasSave()); } catch { resumeBtn.disabled = true; }
  }

  function open() {
    syncFromStorage();
    refreshSaveBtn();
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
