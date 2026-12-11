// === AI_MODAL ===
// Layer 3 Step 1: 🔑 AI settings modal + localStorage persistence ONLY (no network calls).
// Only this module reads or writes localStorage for AI settings (zombieSim_aiSettings_v1).
// Saved keys are never shown back in full; prompt preview runs strictly on demand.

export const AI_SETTINGS_STORAGE_KEY = 'zombieSim_aiSettings_v1';

const DEFAULT_PROVIDERS = Object.freeze({
  deepseek: { label: 'DeepSeek', defaultModel: 'deepseek-chat' },
  groq: { label: 'Groq', defaultModel: 'llama-3.3-70b-versatile' },
});

function resolveAiCfg(config) {
  const ai = config?.ai || {};
  const providers = ai.providers && typeof ai.providers === 'object' ? ai.providers : DEFAULT_PROVIDERS;
  const providerKeys = Object.keys(providers);
  const defaultProvider = providers[ai.defaultProvider] ? ai.defaultProvider : (providerKeys[0] || 'deepseek');
  return {
    storageKey: String(ai.storageKey || AI_SETTINGS_STORAGE_KEY),
    defaultProvider,
    providers,
    defaultBotId: String(ai.defaultBotId || 'bot1'),
  };
}

function getStorageSafe() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Storage unavailable (private mode or headless environment)
  }
  return null;
}

export function hasAiStorage() {
  return getStorageSafe() !== null;
}

export function hasSavedAiSettings(config = null) {
  const store = getStorageSafe();
  if (!store) return false;
  try {
    return store.getItem(resolveAiCfg(config).storageKey) !== null;
  } catch {
    return false;
  }
}

function normalizeSettings(raw, config = null) {
  const cfg = resolveAiCfg(config);
  const src = raw && typeof raw === 'object' ? raw : {};
  const provider = cfg.providers[src.provider] ? String(src.provider) : cfg.defaultProvider;
  const fallbackModel = String(cfg.providers[provider]?.defaultModel || '');
  const model = typeof src.model === 'string' && src.model.trim() ? src.model.trim() : fallbackModel;
  const apiKey = typeof src.apiKey === 'string' ? src.apiKey.trim() : '';
  const aiBotId = typeof src.aiBotId === 'string' && src.aiBotId.trim() ? src.aiBotId.trim() : cfg.defaultBotId;
  return {
    enabled: Boolean(src.enabled),
    provider,
    model,
    apiKey,
    aiBotId,
  };
}

export function getAiSettings(config = null) {
  const cfg = resolveAiCfg(config);
  const store = getStorageSafe();
  if (!store) return normalizeSettings(null, config);
  try {
    const raw = store.getItem(cfg.storageKey);
    if (!raw) return normalizeSettings(null, config);
    const parsed = JSON.parse(raw);
    return normalizeSettings(parsed, config);
  } catch {
    return normalizeSettings(null, config);
  }
}

export function saveAiSettings(next, config = null) {
  const cfg = resolveAiCfg(config);
  const clean = normalizeSettings(next, config);
  const store = getStorageSafe();
  if (store) {
    try {
      store.setItem(cfg.storageKey, JSON.stringify(clean));
    } catch {
      // Ignore quota / security errors cleanly
    }
  }
  return clean;
}

export function clearAiApiKey(config = null) {
  const cur = getAiSettings(config);
  return saveAiSettings({ ...cur, apiKey: '' }, config);
}

export function clearAiSettings(config = null) {
  const cfg = resolveAiCfg(config);
  const store = getStorageSafe();
  if (store) {
    try {
      store.removeItem(cfg.storageKey);
    } catch {
      // Ignore storage errors cleanly
    }
  }
}

function maskKeyStatus(apiKey) {
  const k = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!k) return 'No key saved';
  if (k.length >= 4) return `Key saved (••••${k.slice(-4)})`;
  return 'Key saved';
}

function ensureAiModalStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-ai-modal-style')) return;
  const style = document.createElement('style');
  style.id = 'v2-ai-modal-style';
  style.textContent = [
    '.ai-modal{position:fixed;inset:0;z-index:42;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(8,12,18,0.82);}',
    '.ai-modal[hidden]{display:none;}',
    '.ai-card{width:min(440px,100%);max-height:88vh;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:12px;background:#141d28;border:1px solid rgba(255,255,255,0.18);box-shadow:0 12px 32px rgba(0,0,0,0.6);color:#edf2f7;font-size:13px;}',
    '.ai-head{display:flex;align-items:center;justify-content:space-between;gap:8px;}',
    '.ai-title{font-size:15px;font-weight:700;}',
    '.ai-field{display:flex;flex-direction:column;gap:4px;}',
    '.ai-label{font-size:12px;color:#cbd5e0;font-weight:600;}',
    '.ai-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
    '.ai-input,.ai-select{width:100%;padding:7px 9px;border-radius:6px;border:1px solid rgba(255,255,255,0.22);background:#0d141d;color:#f7fafc;font-size:13px;}',
    '.ai-note{font-size:11.5px;color:#a0aec0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.ai-prompt-box{width:100%;min-height:140px;max-height:36vh;overflow:auto;padding:8px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:#0b1118;color:#cbd5e0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;white-space:pre-wrap;word-break:break-word;}',
    '.ai-prompt-box[hidden]{display:none;}',
  ].join('\n');
  document.head.appendChild(style);
}

// === CREATE_AI_MODAL ===
export function createAiModal(rootElement, { config = null, getBots = null, onShowPrompt = null } = {}) {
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
  title.textContent = '🔑 AI Settings (Local Only)';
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
  enableText.textContent = 'Enable AI survivor (Step 1: no network calls yet)';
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
  keyLabel.textContent = 'API Key (stored only in this browser)';
  const keyInput = document.createElement('input');
  keyInput.type = 'password';
  keyInput.className = 'ai-input';
  keyInput.placeholder = 'Enter new API key (leave blank to keep saved)';
  keyInput.autocomplete = 'off';
  keyInput.spellcheck = false;
  const keyStatus = document.createElement('div');
  keyStatus.className = 'ai-note';
  keyField.append(keyLabel, keyInput, keyStatus);

  const actions = document.createElement('div');
  actions.className = 'ai-row';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'hud-btn is-active';
  saveBtn.textContent = 'Save';
  const clearKeyBtn = document.createElement('button');
  clearKeyBtn.type = 'button';
  clearKeyBtn.className = 'hud-btn';
  clearKeyBtn.textContent = 'Clear key';
  const showPromptBtn = document.createElement('button');
  showPromptBtn.type = 'button';
  showPromptBtn.className = 'hud-btn';
  showPromptBtn.textContent = 'Show AI prompt';
  actions.append(saveBtn, clearKeyBtn, showPromptBtn);

  const msgEl = document.createElement('div');
  msgEl.className = 'ai-note';

  const promptBox = document.createElement('pre');
  promptBox.className = 'ai-prompt-box';
  promptBox.hidden = true;

  card.append(head, enableRow, provField, modelField, botField, keyField, actions, msgEl, promptBox);
  backdrop.appendChild(card);
  rootElement.appendChild(backdrop);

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
    msgEl.textContent = 'Saved locally (no network calls in Step 1).';
  });

  clearKeyBtn.addEventListener('click', () => {
    clearAiApiKey(config);
    keyInput.value = '';
    keyStatus.textContent = maskKeyStatus('');
    msgEl.textContent = 'API key cleared.';
  });

  showPromptBtn.addEventListener('click', () => {
    const cur = getAiSettings(config);
    const activeChoice = { ...cur, aiBotId: botSel.value || cur.aiBotId };
    const text = typeof onShowPrompt === 'function' ? onShowPrompt(activeChoice) : 'Prompt preview unavailable.';
    promptBox.textContent = String(text || '');
    promptBox.hidden = false;
  });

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
    open,
    close,
    isOpen: () => !backdrop.hidden,
    dispose: () => backdrop.remove(),
  };
}
