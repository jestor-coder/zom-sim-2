// === AI_MODAL ===
// 🔑 Per-bot AI settings modal + localStorage persistence (zombieSim_aiSettings_v1).
// Shape: { bots: { bot1: { enabled, provider, model, apiKey }, ... bot4 } }.
// Old single-object saves migrate cleanly onto the old aiBotId bot.
// Only this module reads or writes localStorage for AI settings. Saved keys are never shown back.

import { testConnection } from '../ai/providers.js';
import { redact } from '../ai/aiStats.js';

export const AI_SETTINGS_STORAGE_KEY = 'zombieSim_aiSettings_v1';
const BOT_IDS = Object.freeze(['bot1', 'bot2', 'bot3', 'bot4']);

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

function normalizeBotEntry(raw, cfg) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const provider = cfg.providers[src.provider] ? String(src.provider) : cfg.defaultProvider;
  const fallbackModel = String(cfg.providers[provider]?.defaultModel || '');
  const model = typeof src.model === 'string' && src.model.trim() ? src.model.trim() : fallbackModel;
  const apiKey = typeof src.apiKey === 'string' ? src.apiKey.trim() : '';
  return { enabled: Boolean(src.enabled), provider, model, apiKey };
}

function normalizeSettings(raw, config = null) {
  const cfg = resolveAiCfg(config);
  const bots = {};
  for (const id of BOT_IDS) bots[id] = normalizeBotEntry(null, cfg);
  if (raw && typeof raw === 'object') {
    if (raw.bots && typeof raw.bots === 'object') {
      for (const [id, entry] of Object.entries(raw.bots)) {
        if (entry && typeof entry === 'object') bots[id] = normalizeBotEntry(entry, cfg);
      }
    } else {
      const legacyId = typeof raw.aiBotId === 'string' && raw.aiBotId.trim() ? raw.aiBotId.trim() : cfg.defaultBotId;
      bots[legacyId] = normalizeBotEntry(raw, cfg);
    }
  }
  const enabled = Object.values(bots).some((b) => b.enabled);
  return { bots, enabled };
}

export function getBotAiSettings(settings, botId = 'bot1', config = null) {
  const norm = normalizeSettings(settings, config);
  const cfg = resolveAiCfg(config);
  return norm.bots[botId] ? { ...norm.bots[botId] } : normalizeBotEntry(null, cfg);
}

export function collectAllApiKeys(settings) {
  const keys = [];
  if (!settings || typeof settings !== 'object') return keys;
  if (typeof settings.apiKey === 'string' && settings.apiKey.trim()) keys.push(settings.apiKey.trim());
  if (settings.bots && typeof settings.bots === 'object') {
    for (const b of Object.values(settings.bots)) {
      if (typeof b?.apiKey === 'string' && b.apiKey.trim()) keys.push(b.apiKey.trim());
    }
  }
  return keys;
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
    try { store.setItem(cfg.storageKey, JSON.stringify({ bots: clean.bots })); } catch { /* ignore */ }
  }
  return clean;
}

export function clearAiApiKey(config = null, botId = null) {
  const cur = getAiSettings(config);
  const bots = {};
  for (const [id, entry] of Object.entries(cur.bots)) {
    bots[id] = (!botId || id === botId) ? { ...entry, apiKey: '' } : { ...entry };
  }
  return saveAiSettings({ bots }, config);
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
  const title = mk('span', 'ai-title', '🔑 Per-Bot AI Settings');
  const closeBtn = mk('button', 'break-popup-close', '×');
  closeBtn.type = 'button'; closeBtn.title = 'Close';
  head.append(title, closeBtn);
  const botField = mk('div', 'ai-field');
  const botSel = mk('select', 'ai-select');
  botField.append(mk('label', 'ai-label', 'Survivor Bot (each bot has its own AI config)'), botSel);
  const enableRow = document.createElement('label');
  enableRow.className = 'ai-row';
  const enableChk = document.createElement('input');
  enableChk.type = 'checkbox';
  const enableText = document.createElement('span');
  enableText.textContent = 'Enable AI daily planning for this bot';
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
  const keyField = mk('div', 'ai-field');
  const keyLabel = mk('label', 'ai-label', 'API Key (for this bot)');
  const keyInput = mk('input', 'ai-input');
  keyInput.type = 'password'; keyInput.placeholder = 'Enter new API key (leave blank to keep saved)';
  keyInput.autocomplete = 'off'; keyInput.spellcheck = false;
  const keyStatus = mk('div', 'ai-note');
  const keyPrivacy = mk('div', 'ai-note', "Keys stay in this browser only and are sent only to the chosen provider's official endpoint.");
  keyField.append(keyLabel, keyInput, keyStatus, keyPrivacy);
  const mkBtn = (label, cls = 'hud-btn') => { const b = mk('button', cls, label); b.type = 'button'; return b; };
  const actions = mk('div', 'ai-row');
  const saveBtn = mkBtn('Save bot', 'hud-btn is-active');
  const testBtn = mkBtn('Test connection');
  const clearKeyBtn = mkBtn('Clear key');
  const showPromptBtn = mkBtn('Show dawn prompt');
  actions.append(saveBtn, testBtn, clearKeyBtn, showPromptBtn);
  const msgEl = mk('div', 'ai-note');
  const saveRow = mk('div', 'ai-row');
  const dlSaveBtn = mkBtn('Download save');
  const loadSaveBtn = mkBtn('Load save');
  const resumeBtn = mkBtn('Resume last save');
  const dlReplayBtn = mkBtn('Download replay log');
  const fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = '.json,application/json'; fileInput.hidden = true;
  if (onDownloadSave) saveRow.appendChild(dlSaveBtn);
  if (onLoadSaveFile) saveRow.appendChild(loadSaveBtn);
  if (onResumeLastSave) saveRow.appendChild(resumeBtn);
  if (onDownloadReplay) saveRow.appendChild(dlReplayBtn);
  saveRow.appendChild(fileInput);
  const statsBox = mk('div', 'ai-stats');
  const promptBox = mk('pre', 'ai-prompt-box');
  promptBox.hidden = true;
  card.append(head, botField, enableRow, provField, modelField, keyField, actions, saveRow, msgEl, statsBox, promptBox);
  backdrop.appendChild(card);
  rootElement.appendChild(backdrop);
  let selectedBotId = cfg.defaultBotId;
  function renderStats() {
    const st = typeof getStats === 'function' ? getStats() : null;
    if (!st) { statsBox.hidden = true; return; }
    statsBox.hidden = false;
    const keys = collectAllApiKeys(getAiSettings(config));
    const line1 = `status:${st.status} | calls:${st.calls} ok:${st.ok} fb:${st.fallbacks} err:${st.errorTotal} test:${st.testCalls}`;
    const line2 = `tokens:${st.promptTokens}+${st.completionTokens} (${st.totalTokens}) | last:${st.lastLatencyMs}ms (${st.lastReason || '-'})`;
    statsBox.textContent = redact(`${line1}\n${line2}`, keys);
  }
  function populateBots(pickId) {
    const cur = getAiSettings(config);
    botSel.innerHTML = '';
    const live = typeof getBots === 'function' ? (getBots() || []) : [];
    const list = live.length
      ? live.map((b) => ({ id: b.id, name: b.name || b.id }))
      : BOT_IDS.map((id, i) => ({ id, name: `Bot ${i + 1}` }));
    for (const item of list) {
      const bCfg = cur.bots[item.id];
      const tag = bCfg?.enabled ? (bCfg.apiKey ? 'ON' : 'ON/no key') : 'fallback';
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = `${item.name} (${item.id}) — ${tag}`;
      botSel.appendChild(opt);
    }
    selectedBotId = list.some((i) => i.id === pickId) ? pickId : list[0].id;
    botSel.value = selectedBotId;
  }
  function loadSelectedBotFields() {
    const bCfg = getBotAiSettings(getAiSettings(config), selectedBotId, config);
    enableChk.checked = bCfg.enabled;
    provSel.value = bCfg.provider;
    modelInput.value = bCfg.model;
    keyInput.value = '';
    keyStatus.textContent = maskKeyStatus(bCfg.apiKey);
    renderStats();
  }
  botSel.addEventListener('change', () => {
    selectedBotId = botSel.value;
    loadSelectedBotFields();
    msgEl.textContent = '';
  });
  provSel.addEventListener('change', () => {
    const defModel = cfg.providers[provSel.value]?.defaultModel || '';
    if (defModel) modelInput.value = defModel;
  });
  saveBtn.addEventListener('click', () => {
    const cur = getAiSettings(config);
    const prevBot = getBotAiSettings(cur, selectedBotId, config);
    const typedKey = keyInput.value.trim();
    const nextBots = {
      ...cur.bots,
      [selectedBotId]: {
        enabled: enableChk.checked,
        provider: provSel.value,
        model: modelInput.value.trim(),
        apiKey: typedKey || prevBot.apiKey,
      },
    };
    const saved = saveAiSettings({ bots: nextBots }, config);
    const savedBot = saved.bots[selectedBotId];
    keyInput.value = '';
    populateBots(selectedBotId);
    keyStatus.textContent = maskKeyStatus(savedBot.apiKey);
    if (typeof onSettingsChanged === 'function') onSettingsChanged(saved);
    msgEl.textContent = savedBot.enabled
      ? (savedBot.apiKey ? `Saved ${selectedBotId}: AI enabled.` : `Saved ${selectedBotId}: add API key to activate.`)
      : `Saved ${selectedBotId}: fallback plan.`;
    renderStats();
  });
  testBtn.addEventListener('click', async () => {
    const savedBot = getBotAiSettings(getAiSettings(config), selectedBotId, config);
    const useKey = keyInput.value.trim() || savedBot.apiKey;
    if (!useKey) { msgEl.textContent = 'Enter or save an API key first.'; return; }
    testBtn.disabled = true; testBtn.textContent = 'Testing…'; msgEl.textContent = '';
    const testSettings = {
      botId: selectedBotId, enabled: enableChk.checked,
      provider: provSel.value, model: modelInput.value.trim() || savedBot.model, apiKey: useKey,
    };
    try {
      const res = typeof onTestConnection === 'function'
        ? await onTestConnection(testSettings)
        : await testConnection(testSettings, config);
      msgEl.textContent = redact(res?.message || (res?.ok ? 'OK' : 'Test failed.'), useKey);
    } catch {
      msgEl.textContent = 'Connection test failed.';
    } finally {
      testBtn.disabled = false; testBtn.textContent = 'Test connection'; renderStats();
    }
  });
  clearKeyBtn.addEventListener('click', () => {
    const saved = clearAiApiKey(config, selectedBotId);
    keyInput.value = '';
    populateBots(selectedBotId);
    keyStatus.textContent = maskKeyStatus('');
    if (typeof onSettingsChanged === 'function') onSettingsChanged(saved);
    msgEl.textContent = `Cleared API key for ${selectedBotId}.`;
    renderStats();
  });
  showPromptBtn.addEventListener('click', () => {
    const cur = getAiSettings(config);
    const text = typeof onShowPrompt === 'function' ? onShowPrompt({ botId: selectedBotId, aiBotId: selectedBotId, settings: cur }) : 'Prompt preview unavailable.';
    promptBox.textContent = redact(String(text || ''), collectAllApiKeys(cur));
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
      const res = await onLoadSaveFile(JSON.parse(await f.text()));
      msgEl.textContent = res?.ok ? 'Save loaded.' : `Load failed (${res?.reason || 'invalid'}).`;
      renderStats();
    } catch { msgEl.textContent = 'Invalid save JSON file.'; }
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
    populateBots(selectedBotId);
    loadSelectedBotFields();
    refreshSaveBtn();
    msgEl.textContent = '';
    promptBox.hidden = true;
    backdrop.hidden = false;
  }
  function close() { backdrop.hidden = true; keyInput.value = ''; }
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  return { open, close, isOpen: () => !backdrop.hidden, dispose: () => { if (unsubStats) unsubStats(); backdrop.remove(); } };
}
