// === DIARY_MODAL ===
// Scrollable survivor diaries viewer (Latest / Earliest sort + per-bot filter).
// Reads live entries from socialSystem.getSubsystems().diary and updates on new entries.
// Self-styled so index.html stays untouched. Zero external libraries.

import { redact } from '../ai/aiStats.js';

function ensureDiaryStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-diary-modal-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-diary-modal-style';
  s.textContent = [
    '.diary-backdrop{position:fixed;inset:0;z-index:34;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(8,12,18,0.72);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);}',
    '.diary-backdrop[hidden]{display:none;}',
    '.diary-modal{width:min(460px,100%);max-height:82vh;display:flex;flex-direction:column;border-radius:12px;background:#121923;border:1px solid rgba(144,205,244,0.35);box-shadow:0 12px 32px rgba(0,0,0,0.65);color:#edf2f7;overflow:hidden;}',
    '.diary-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,0.12);}',
    '.diary-head-left{display:flex;align-items:center;gap:8px;min-width:0;}',
    '.diary-title{font-size:14px;font-weight:700;color:#90cdf4;}',
    '.diary-count{font-size:11px;padding:2px 6px;border-radius:10px;background:rgba(144,205,244,0.16);color:#bee3f8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.diary-head-right{display:flex;align-items:center;gap:6px;}',
    '.diary-sort-btn{appearance:none;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#edf2f7;font-size:11.5px;font-weight:600;padding:4px 8px;border-radius:6px;cursor:pointer;touch-action:manipulation;}',
    '.diary-sort-btn:hover{background:rgba(255,255,255,0.16);}',
    '.diary-filters{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.02);}',
    '.diary-chip{appearance:none;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.06);color:#cbd5e0;font-size:11.5px;font-weight:600;padding:3px 9px;border-radius:999px;cursor:pointer;touch-action:manipulation;}',
    '.diary-chip.is-active{background:#2b6cb0;border-color:#63b3ed;color:#ffffff;}',
    '.diary-list{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;padding:10px 12px;display:flex;flex-direction:column;gap:8px;}',
    '.diary-empty{text-align:center;color:#a0aec0;font-size:12.5px;padding:28px 14px;line-height:1.45;}',
    '.diary-item{padding:9px 11px;border-radius:9px;background:rgba(255,255,255,0.045);border:1px solid rgba(255,255,255,0.1);display:flex;flex-direction:column;gap:5px;}',
    '.diary-item-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:700;color:#90cdf4;}',
    '.diary-src{font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px;text-transform:uppercase;letter-spacing:0.04em;background:rgba(104,211,145,0.16);color:#9ae6b4;}',
    '.diary-src.is-tpl{background:rgba(255,255,255,0.1);color:#a0aec0;}',
    '.diary-body{font-size:12.5px;line-height:1.45;color:#f7fafc;white-space:normal;word-wrap:break-word;}',
    '.diary-tom{font-size:11px;color:#9ae6b4;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createDiaryModal(rootElement, { socialSystem = null, getBots = null, onToggleChange = null } = {}) {
  ensureDiaryStyles();

  const backdrop = document.createElement('div');
  backdrop.className = 'diary-backdrop';
  backdrop.hidden = true;
  backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());

  const modal = document.createElement('div');
  modal.className = 'diary-modal';
  modal.addEventListener('click', (e) => e.stopPropagation());

  const head = document.createElement('div');
  head.className = 'diary-head';
  const headLeft = document.createElement('div');
  headLeft.className = 'diary-head-left';
  const titleEl = document.createElement('span');
  titleEl.className = 'diary-title';
  titleEl.textContent = '📓 Survivor Diaries';
  const countEl = document.createElement('span');
  countEl.className = 'diary-count';
  countEl.textContent = '0';
  headLeft.append(titleEl, countEl);

  const headRight = document.createElement('div');
  headRight.className = 'diary-head-right';
  const sortBtn = document.createElement('button');
  sortBtn.type = 'button';
  sortBtn.className = 'diary-sort-btn';
  sortBtn.textContent = 'Latest ↓';
  sortBtn.title = 'Switch between Latest first and Earliest first';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'break-popup-close';
  closeBtn.textContent = '×';
  closeBtn.title = 'Close diaries';
  headRight.append(sortBtn, closeBtn);
  head.append(headLeft, headRight);

  const filtersEl = document.createElement('div');
  filtersEl.className = 'diary-filters';

  const listEl = document.createElement('div');
  listEl.className = 'diary-list';

  modal.append(head, filtersEl, listEl);
  backdrop.appendChild(modal);
  rootElement.appendChild(backdrop);

  let newestFirst = true;
  let activeBot = 'all';

  function getDiaryEntries() {
    const sub = typeof socialSystem?.getSubsystems === 'function' ? socialSystem.getSubsystems() : null;
    const raw = typeof sub?.diary?.getEntries === 'function' ? sub.diary.getEntries() : [];
    return Array.isArray(raw) ? raw : [];
  }

  const resolveName = (id) => { const list = typeof getBots === 'function' ? (getBots() || []) : []; return list.find((b) => b && b.id === id)?.name || id; };
  const subNames = (txt) => { let out = String(txt || ''); const list = typeof getBots === 'function' ? (getBots() || []) : []; for (const b of list) if (b?.id && b?.name && b.name !== b.id) out = out.replace(new RegExp(`\\b${b.id}\\b`, 'gi'), b.name); return out; };
  function renderFilters(entries) {
    const botIds = ['all', 'bot1', 'bot2', 'bot3', 'bot4'];
    for (const e of entries) {
      if (e?.botId && !botIds.includes(e.botId)) botIds.push(e.botId);
    }
    filtersEl.innerHTML = '';
    for (const id of botIds) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `diary-chip${activeBot === id ? ' is-active' : ''}`;
      chip.textContent = id === 'all' ? 'All' : resolveName(id);
      chip.addEventListener('click', () => {
        activeBot = id;
        render();
      });
      filtersEl.appendChild(chip);
    }
  }

  function render({ resetScroll = false } = {}) {
    const all = getDiaryEntries();
    renderFilters(all);
    const filtered = activeBot === 'all' ? all : all.filter((e) => e && e.botId === activeBot);
    const ordered = filtered.map((e, idx) => ({ e, idx }));
    ordered.sort((a, b) => {
      const dDiff = (Number(a.e?.day) || 0) - (Number(b.e?.day) || 0);
      const cmp = dDiff !== 0 ? dDiff : (a.idx - b.idx);
      return newestFirst ? -cmp : cmp;
    });

    sortBtn.textContent = newestFirst ? 'Latest ↓' : 'Earliest ↑';
    countEl.textContent = String(filtered.length);
    listEl.innerHTML = '';

    if (!ordered.length) {
      const empty = document.createElement('div');
      empty.className = 'diary-empty';
      empty.textContent = all.length
        ? `No diary entries yet for ${activeBot}.`
        : 'No diary entries yet. Survivors write their diaries around 21:00 or when resting for the night.';
      listEl.appendChild(empty);
      return;
    }

    for (const { e } of ordered) {
      const card = document.createElement('article');
      card.className = 'diary-item';
      const itemHead = document.createElement('div');
      itemHead.className = 'diary-item-head';
      const who = document.createElement('span');
      who.textContent = `Day ${e.day ?? 1} · ${resolveName(e.botId || 'bot')}`;
      const src = document.createElement('span');
      const isAi = e.source === 'ai';
      src.className = `diary-src${isAi ? '' : ' is-tpl'}`;
      src.textContent = isAi ? 'AI' : 'auto';
      itemHead.append(who, src);

      const body = document.createElement('div');
      body.className = 'diary-body';
      body.textContent = `"${redact(subNames(e.diary || ''))}"`;
      card.append(itemHead, body);

      if (e.tomorrow && e.tomorrow !== 'none') {
        const tom = document.createElement('div');
        tom.className = 'diary-tom';
        tom.textContent = `Tomorrow: ${redact(String(e.tomorrow))}`;
        card.appendChild(tom);
      }
      listEl.appendChild(card);
    }
    if (resetScroll) listEl.scrollTop = 0;
  }

  function setOpen(next) {
    const openNow = Boolean(next);
    backdrop.hidden = !openNow;
    if (openNow) render({ resetScroll: true });
    if (typeof onToggleChange === 'function') onToggleChange(openNow);
    return openNow;
  }

  sortBtn.addEventListener('click', () => {
    newestFirst = !newestFirst;
    render({ resetScroll: true });
  });
  closeBtn.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));

  const sub = typeof socialSystem?.getSubsystems === 'function' ? socialSystem.getSubsystems() : null;
  const unsub = typeof sub?.diary?.onDiaryEntry === 'function'
    ? sub.diary.onDiaryEntry(() => { if (!backdrop.hidden) render(); })
    : () => {};

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(backdrop.hidden),
    isOpen: () => !backdrop.hidden,
    refresh: () => { if (!backdrop.hidden) render(); },
    dispose: () => { unsub(); backdrop.remove(); },
  };
}
