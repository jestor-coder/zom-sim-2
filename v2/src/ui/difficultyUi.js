// === DIFFICULTY_UI ===
// Mobile-friendly HUD button (`⚔ Normal`), 5-level difficulty popup, and 2 s non-recorded toast.
// Button sits in the top-right HUD tab strip so it hides alongside the other HUD controls.
// Toast uses its own `.diff-toast` class (excluded from Clean View & canvas recording) and is
// suppressed while recording so it never appears in recorded video.

import { getLevel, getLevelName, getLevels } from '../core/difficulty.js';

const LEVEL_COLORS = Object.freeze({
  1: { border: 'rgba(104,211,145,0.65)', text: '#c6f6d5', bg: 'rgba(39,103,73,0.42)' },
  2: { border: 'rgba(79,209,197,0.62)', text: '#b2f5ea', bg: 'rgba(40,94,97,0.42)' },
  3: { border: 'rgba(255,255,255,0.24)', text: '#edf2f7', bg: 'rgba(10,15,24,0.82)' },
  4: { border: 'rgba(246,173,85,0.72)', text: '#feebc8', bg: 'rgba(156,66,33,0.45)' },
  5: { border: 'rgba(252,129,129,0.78)', text: '#fed7d7', bg: 'rgba(155,44,44,0.52)' },
});

const LEVEL_HINTS = Object.freeze({
  1: '0.5× dmg · gentle waves',
  2: '0.75× dmg · lighter waves',
  3: '1× default balance',
  4: '1.25× dmg · larger waves',
  5: '1.5× dmg · brutal waves',
});

function ensureDifficultyUiStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-diff-ui-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-diff-ui-style';
  s.textContent = [
    '.diff-btn{appearance:none;padding:6px 10px;border-radius:9px;border:1px solid rgba(255,255,255,0.22);background:rgba(10,15,24,0.82);color:#edf2f7;font-size:12px;font-weight:700;cursor:pointer;touch-action:manipulation;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);box-shadow:0 3px 12px rgba(0,0,0,0.42);white-space:nowrap;}',
    '.diff-btn.is-open{background:#d69e2e !important;border-color:#fefcbf !important;color:#0b1118 !important;}',
    '.diff-popup{position:fixed;top:48px;right:10px;z-index:28;pointer-events:auto;width:min(242px,calc(100vw - 20px));padding:10px;border-radius:12px;background:rgba(11,16,26,0.95);border:1px solid rgba(255,255,255,0.2);box-shadow:0 12px 30px rgba(0,0,0,0.72);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#edf2f7;display:flex;flex-direction:column;gap:6px;}',
    '.diff-popup[hidden]{display:none;}',
    '.diff-pop-head{display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#90cdf4;border-bottom:1px solid rgba(255,255,255,0.1);padding-bottom:5px;}',
    '.diff-opt{appearance:none;width:100%;min-height:44px;padding:8px 11px;border-radius:9px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.06);color:#edf2f7;font-size:13px;font-weight:800;cursor:pointer;touch-action:manipulation;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;}',
    '.diff-opt:active{transform:scale(0.98);}',
    '.diff-opt-sub{font-size:10.5px;font-weight:600;color:#a0aec0;white-space:nowrap;}',
    '.diff-opt.is-current{background:#2b6cb0;border-color:#90cdf4;color:#ffffff;box-shadow:0 0 0 1px rgba(144,205,244,0.35);}',
    '.diff-opt.is-current .diff-opt-sub{color:#ebf8ff;}',
    '.diff-toast{position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:35;pointer-events:none;padding:7px 14px;border-radius:999px;background:rgba(11,16,26,0.92);border:1px solid rgba(246,224,94,0.55);color:#fefcbf;font-size:12.5px;font-weight:800;letter-spacing:0.03em;box-shadow:0 8px 22px rgba(0,0,0,0.6);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);white-space:nowrap;}',
    '.diff-toast[hidden]{display:none;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createDifficultyUi(rootElement, {
  tabsWrap = null, config = null, isRecording = null, onSelectLevel = null, onWillOpen = null, onPopupToggle = null,
} = {}) {
  ensureDifficultyUiStyles();

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'diff-btn';
  btn.title = 'Change world difficulty live';

  const popup = document.createElement('aside');
  popup.className = 'diff-popup';
  popup.hidden = true;
  popup.addEventListener('pointerdown', (e) => e.stopPropagation());

  const head = document.createElement('div');
  head.className = 'diff-pop-head';
  const headTitle = document.createElement('span');
  headTitle.textContent = '⚔ Difficulty (Live)';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'break-popup-close';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  head.append(headTitle, closeBtn);
  popup.appendChild(head);

  const optionBtns = new Map();
  for (const lvInfo of getLevels(config)) {
    const ob = document.createElement('button');
    ob.type = 'button';
    ob.className = 'diff-opt';
    ob.dataset.level = String(lvInfo.level);
    const left = document.createElement('span');
    left.textContent = `${lvInfo.level}. ${lvInfo.name}`;
    const right = document.createElement('span');
    right.className = 'diff-opt-sub';
    right.textContent = LEVEL_HINTS[lvInfo.level] || '';
    ob.append(left, right);
    ob.addEventListener('click', (e) => {
      e.stopPropagation();
      const res = typeof onSelectLevel === 'function' ? onSelectLevel(lvInfo.level) : null;
      close();
      sync();
      if (!res || res.changed !== false) showToast(`Difficulty: ${lvInfo.name}`);
    });
    popup.appendChild(ob);
    optionBtns.set(lvInfo.level, ob);
  }

  const toast = document.createElement('div');
  toast.className = 'diff-toast';
  toast.hidden = true;
  let toastTimer = null;
  let recActive = false;

  function isRecNow() {
    return Boolean(recActive || (typeof isRecording === 'function' && isRecording()));
  }

  function hideToast() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toast.hidden = true;
  }

  function showToast(text, durationMs = 2000) {
    if (!text || isRecNow()) { hideToast(); return; }
    toast.textContent = String(text);
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; toastTimer = null; }, durationMs);
  }

  function setRecording(recording) {
    recActive = Boolean(recording);
    if (recActive) hideToast(); // L3.20.45: popup stays usable while recording (DOM is not in the recorded canvas)
  }

  function isOpen() { return !popup.hidden; }

  function close() {
    if (popup.hidden) return;
    popup.hidden = true;
    btn.classList.remove('is-open');
    if (typeof onPopupToggle === 'function') onPopupToggle(false);
  }

  function open() {
    if (typeof onWillOpen === 'function') onWillOpen();
    sync();
    popup.hidden = false;
    btn.classList.add('is-open');
    if (typeof onPopupToggle === 'function') onPopupToggle(true);
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isOpen()) close();
    else open();
  });

  function sync() {
    const lv = getLevel();
    const nm = getLevelName(lv, config);
    const pal = LEVEL_COLORS[lv] || LEVEL_COLORS[3];
    btn.textContent = `⚔ ${nm}`;
    btn.style.borderColor = pal.border;
    btn.style.color = pal.text;
    btn.style.background = pal.bg;
    for (const [k, ob] of optionBtns.entries()) {
      ob.classList.toggle('is-current', k === lv);
    }
  }

  if (tabsWrap) tabsWrap.insertBefore(btn, tabsWrap.firstChild);
  else rootElement.appendChild(btn);
  rootElement.appendChild(popup);
  rootElement.appendChild(toast);
  sync();

  return {
    button: btn,
    open,
    close,
    isOpen,
    sync,
    setRecording,
    showToast,
    hideToast,
    dispose: () => {
      hideToast();
      btn.remove();
      popup.remove();
      toast.remove();
    },
  };
}
