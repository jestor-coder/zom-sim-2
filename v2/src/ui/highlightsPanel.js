// === HIGHLIGHTS_PANEL ===
// Mobile-friendly ⭐ Highlights drawer with filter chips (All, Kills, Loot, Deaths, Drama),
// day grouping (newest first), tap-to-jump camera + toast, and Story-cam pause notification.
// Also provides an optional ?fightcam=debug readout badge so main.js stays minimal.
// Self-styled so index.html stays untouched. Zero external libraries.

import { redact } from '../ai/aiStats.js';

const FILTER_CHIPS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'kill', label: 'Kills' },
  { id: 'loot', label: 'Loot' },
  { id: 'death', label: 'Deaths' },
  { id: 'drama', label: 'Drama' },
]);

function ensureHighlightsStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-highlights-panel-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-highlights-panel-style';
  s.textContent = [
    '.hl-backdrop{position:fixed;inset:0;z-index:35;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(8,12,18,0.72);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);}',
    '.hl-backdrop[hidden]{display:none;}',
    '.hl-modal{width:min(460px,100%);max-height:82vh;display:flex;flex-direction:column;border-radius:12px;background:#121923;border:1px solid rgba(246,224,94,0.38);box-shadow:0 12px 32px rgba(0,0,0,0.65);color:#edf2f7;overflow:hidden;}',
    '.hl-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,0.12);}',
    '.hl-head-left{display:flex;align-items:center;gap:8px;min-width:0;}',
    '.hl-title{font-size:14px;font-weight:700;color:#f6e05e;}',
    '.hl-count{font-size:11px;padding:2px 6px;border-radius:10px;background:rgba(246,224,94,0.16);color:#fefcbf;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.hl-filters{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.02);}',
    '.hl-autobar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:7px 12px;border-bottom:1px solid rgba(255,255,255,0.08);background:rgba(246,224,94,0.06);font-size:11.5px;color:#e2e8f0;}',
    '.hl-autobar label{display:flex;align-items:center;gap:5px;cursor:pointer;}',
    '.hl-chip{appearance:none;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.06);color:#cbd5e0;font-size:11.5px;font-weight:600;padding:4px 10px;border-radius:999px;cursor:pointer;touch-action:manipulation;}',
    '.hl-chip.is-active{background:#b7791f;border-color:#f6e05e;color:#ffffff;}',
    '.hl-list{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;padding:10px 12px;display:flex;flex-direction:column;gap:8px;}',
    '.hl-day{font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#90cdf4;margin-top:4px;padding-bottom:2px;border-bottom:1px solid rgba(144,205,244,0.2);}',
    '.hl-row{appearance:none;width:100%;text-align:left;display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);color:#edf2f7;font-size:12px;cursor:pointer;touch-action:manipulation;transition:background 0.12s ease;}',
    '.hl-row:hover,.hl-row:active{background:rgba(246,224,94,0.14);border-color:rgba(246,224,94,0.45);}',
    '.hl-time{flex-shrink:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:#90cdf4;}',
    '.hl-label{flex:1;min-width:0;line-height:1.35;word-wrap:break-word;}',
    '.hl-place{flex-shrink:0;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;color:#a0aec0;padding:1px 6px;border-radius:4px;background:rgba(255,255,255,0.06);}',
    '.hl-empty{text-align:center;color:#a0aec0;font-size:12.5px;padding:28px 14px;line-height:1.45;}',
    '.hl-toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:46;pointer-events:none;padding:8px 14px;border-radius:8px;background:rgba(15,22,30,0.94);border:1px solid rgba(246,224,94,0.65);color:#fefcbf;font-size:12.5px;font-weight:600;max-width:calc(100vw - 24px);text-align:center;}',
    '.hl-toast[hidden]{display:none;}',
    '.fightcam-dbg{position:fixed;left:50%;top:56px;transform:translateX(-50%);z-index:20;pointer-events:none;padding:4px 10px;border-radius:6px;background:rgba(12,18,26,0.84);border:1px solid rgba(252,129,129,0.55);color:#fed7d7;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;white-space:nowrap;}',
    '.fightcam-dbg[hidden]{display:none;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createFightCamDebugBadge(rootElement) {
  ensureHighlightsStyles();
  const el = document.createElement('div');
  el.className = 'fightcam-dbg';
  el.hidden = true;
  rootElement.appendChild(el);
  let lastText = '';
  return {
    update(text) {
      const t = String(text || '');
      if (t === lastText) return;
      lastText = t;
      el.hidden = !t;
      if (t) el.textContent = t;
    },
    dispose: () => el.remove(),
  };
}

export function createHighlightsPanel(rootElement, { highlights = null, autoClip = null, clipVault = null, slowMo = null, onToggleOverlayMode = null, onOpen = null, onToggleChange = null } = {}) {
  ensureHighlightsStyles();

  const backdrop = document.createElement('div');
  backdrop.className = 'hl-backdrop';
  backdrop.hidden = true;
  backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());

  const modal = document.createElement('div');
  modal.className = 'hl-modal';
  modal.addEventListener('click', (e) => e.stopPropagation());

  const head = document.createElement('div');
  head.className = 'hl-head';
  const headLeft = document.createElement('div');
  headLeft.className = 'hl-head-left';
  const titleEl = document.createElement('span');
  titleEl.className = 'hl-title';
  titleEl.textContent = '⭐ Highlights';
  const countEl = document.createElement('span');
  countEl.className = 'hl-count';
  countEl.textContent = '0';
  headLeft.append(titleEl, countEl);

  const dlAllBtn = document.createElement('button');
  dlAllBtn.type = 'button'; dlAllBtn.className = 'hl-chip'; dlAllBtn.textContent = '⬇ All Clips'; dlAllBtn.hidden = true;
  dlAllBtn.addEventListener('click', () => { const n = clipVault ? clipVault.downloadAllAvailable() : 0; showToast(n ? `Downloading ${n} clip${n === 1 ? '' : 's'}...` : 'No recorded clips yet.'); });
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button'; closeBtn.className = 'break-popup-close'; closeBtn.textContent = '×'; closeBtn.title = 'Close highlights';
  const headRight = document.createElement('div'); headRight.style.cssText = 'display:flex;align-items:center;gap:6px;'; headRight.append(dlAllBtn, closeBtn);
  head.append(headLeft, headRight);

  const autoBar = document.createElement('div');
  autoBar.className = 'hl-autobar'; autoBar.hidden = !autoClip;
  const autoBtn = document.createElement('button'); autoBtn.type = 'button'; autoBtn.className = 'hl-chip';
  const ovBtn = document.createElement('button'); ovBtn.type = 'button'; ovBtn.className = 'hl-chip';
  const sloBtn = document.createElement('button'); sloBtn.type = 'button'; sloBtn.className = 'hl-chip'; sloBtn.hidden = !slowMo;
  const autoStat = document.createElement('span'); autoStat.className = 'hl-time';
  const catRow = document.createElement('div'); catRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;width:100%;';
  const catChks = {};
  for (const [key, lbl] of [['fights', 'Fights/Deaths'], ['chats', 'Chats/Drama'], ['endgame', 'Hordes/Heli'], ['loot', 'Weapons']]) {
    const lb = document.createElement('label'); const cb = document.createElement('input'); cb.type = 'checkbox';
    lb.append(cb, document.createTextNode(lbl)); catRow.appendChild(lb); catChks[key] = cb;
    if (autoClip) cb.addEventListener('change', () => autoClip.setCategory(key, cb.checked));
  }
  autoBar.append(autoBtn, ovBtn, sloBtn, autoStat, catRow);
  if (autoClip) {
    autoBtn.addEventListener('click', () => { autoClip.toggle(); render(); });
    ovBtn.addEventListener('click', () => { if (typeof onToggleOverlayMode === 'function') onToggleOverlayMode(); else autoClip.toggleOverlayMode(); render(); });
  }
  if (slowMo) sloBtn.addEventListener('click', () => { slowMo.toggle(); render(); });

  const filtersEl = document.createElement('div');
  filtersEl.className = 'hl-filters';
  const listEl = document.createElement('div');
  listEl.className = 'hl-list';

  modal.append(head, autoBar, filtersEl, listEl);
  backdrop.appendChild(modal);
  rootElement.appendChild(backdrop);

  const toastEl = document.createElement('div');
  toastEl.className = 'hl-toast';
  toastEl.hidden = true;
  rootElement.appendChild(toastEl);
  let toastTimer = null;

  function showToast(text, ms = 2800) {
    toastEl.textContent = redact(String(text || ''));
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
  }

  let activeFilter = 'all';

  function renderFilters() {
    filtersEl.innerHTML = '';
    for (const chip of FILTER_CHIPS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hl-chip${activeFilter === chip.id ? ' is-active' : ''}`;
      btn.textContent = chip.label;
      btn.addEventListener('click', () => { activeFilter = chip.id; render(); });
      filtersEl.appendChild(btn);
    }
  }

  function render() {
    if (autoClip) {
      const st = autoClip.getStatus();
      autoBtn.textContent = st.enabled ? '📹 Auto-Clip: ON' : '📹 Auto-Clip: OFF';
      autoBtn.classList.toggle('is-active', st.enabled);
      ovBtn.textContent = st.overlayMode === 'raw' ? '🎨 Raw 3D' : '📺 Broadcast';
      ovBtn.classList.toggle('is-active', st.overlayMode !== 'raw');
      if (slowMo) { sloBtn.textContent = slowMo.isEnabled() ? '🐢 Slow-Mo: ON' : '🐢 Slow-Mo: OFF'; sloBtn.classList.toggle('is-active', slowMo.isEnabled()); }
      for (const [k, cb] of Object.entries(catChks)) cb.checked = st.categories?.[k] !== false;
      autoStat.textContent = st.recording ? `REC ${st.kind || ''} · ${st.saved} saved` : `${st.saved} saved`;
    }
    renderFilters();
    const clips = clipVault && typeof clipVault.getClips === 'function' ? clipVault.getClips().filter((c) => c.hasBlob && c.blobUrl) : [];
    dlAllBtn.hidden = clips.length === 0;
    dlAllBtn.textContent = `⬇ All (${clips.length})`;
    const items = highlights ? highlights.getEntries({ filter: activeFilter, order: 'newest' }) : [];
    const total = highlights ? highlights.getCount() : 0;
    countEl.textContent = activeFilter === 'all' ? `${clips.length} clips · ${total}` : `${items.length}/${total}`;
    listEl.innerHTML = '';

    if (clips.length) {
      const hdr = document.createElement('div'); hdr.className = 'hl-day'; hdr.textContent = `📹 Recorded Clips — Tap to Download (${clips.length})`;
      listEl.appendChild(hdr);
      for (const c of clips) {
        const row = document.createElement('button'); row.type = 'button'; row.className = 'hl-row';
        const tm = document.createElement('span'); tm.className = 'hl-time'; tm.textContent = `${c.tier || 'CLIP'} ${c.durationSec}s`;
        const lb = document.createElement('span'); lb.className = 'hl-label'; lb.textContent = redact(c.filename);
        const dl = document.createElement('span'); dl.className = 'hl-place'; dl.textContent = `⬇ ${c.sizeKb} KB`;
        row.append(tm, lb, dl);
        row.addEventListener('click', () => { clipVault.downloadClip(c.id); showToast(`⬇ Downloading ${c.filename}`); });
        listEl.appendChild(row);
      }
    }

    if (!items.length && !clips.length) {
      const empty = document.createElement('div'); empty.className = 'hl-empty';
      empty.textContent = 'No clips or highlights yet. Turn Auto-Clip ON to record downloadable highlight videos.';
      listEl.appendChild(empty);
      return;
    }

    const findClipForHighlight = (entry) => {
      if (!clips.length) return null;
      const m = String(entry.gameTime || '').match(/D(\d+)\s+(\d+):(\d+)/);
      const eMin = m ? (Number(m[1]) * 1440 + Number(m[2]) * 60 + Number(m[3])) : (Number(entry.day || 1) * 1440);
      let best = null, bestDiff = Infinity;
      for (const c of clips) {
        const cm = String(c.filename || '').match(/D(\d+)-(\d{2})(\d{2})/);
        const cMin = cm ? (Number(cm[1]) * 1440 + Number(cm[2]) * 60 + Number(cm[3])) : (Number(c.day || 1) * 1440);
        const diff = Math.abs(eMin - cMin);
        if (c.day === entry.day && diff <= 15 && diff < bestDiff) { bestDiff = diff; best = c; }
      }
      return best;
    };

    let currentDay = null;
    for (const entry of items) {
      if (entry.day !== currentDay) { currentDay = entry.day; const dayEl = document.createElement('div'); dayEl.className = 'hl-day'; dayEl.textContent = `Day ${currentDay} Highlights`; listEl.appendChild(dayEl); }
      const matchClip = findClipForHighlight(entry);
      const row = document.createElement('button'); row.type = 'button'; row.className = 'hl-row';
      const timeSpan = document.createElement('span'); timeSpan.className = 'hl-time'; timeSpan.textContent = entry.gameTime;
      const labelSpan = document.createElement('span'); labelSpan.className = 'hl-label'; labelSpan.textContent = redact(entry.label || '');
      const extLbl = matchClip && String(matchClip.filename || '').toLowerCase().endsWith('.mp4') ? 'MP4' : 'WEBM';
      const dlBadge = document.createElement('span'); dlBadge.className = 'hl-place'; dlBadge.textContent = matchClip ? `⬇ ${extLbl}` : (entry.place || 'No clip');
      row.append(timeSpan, labelSpan, dlBadge);
      row.addEventListener('click', () => {
        if (matchClip && clipVault) { clipVault.downloadClip(matchClip.id); showToast(`⬇ Downloading ${matchClip.filename}`); }
        else showToast('No video clip saved for this moment (turn Auto-Clip ON).');
      });
      listEl.appendChild(row);
    }
  }

  function setOpen(next) {
    const openNow = Boolean(next);
    backdrop.hidden = !openNow;
    if (openNow) {
      if (typeof onOpen === 'function') onOpen();
      render();
      listEl.scrollTop = 0;
    }
    if (typeof onToggleChange === 'function') onToggleChange(openNow);
    return openNow;
  }

  closeBtn.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));

  const unsub = highlights && typeof highlights.onChange === 'function'
    ? highlights.onChange(() => { if (!backdrop.hidden) render(); })
    : () => {};

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(backdrop.hidden),
    isOpen: () => !backdrop.hidden,
    refresh: () => { if (!backdrop.hidden) render(); },
    showToast,
    dispose: () => {
      unsub();
      if (toastTimer) clearTimeout(toastTimer);
      backdrop.remove();
      toastEl.remove();
    },
  };
}
