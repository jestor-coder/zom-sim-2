// === RIVALRY_MODAL ===
// Pure buildRivalryData() (node-runnable, zero keys) + mobile-friendly 💞 Rivalries & Trust Web modal
// showing pairwise survivor bonds/rivalries, active promises, and recent drama for episode recaps.

import { redact } from '../ai/aiStats.js';

export function buildRivalryData({ bots = [], memoryBook = null, promises = null, currentDay = 1, apiKeys = '' } = {}) {
  const list = (Array.isArray(bots) ? bots : []).filter(Boolean);
  const byId = new Map(list.map((b) => [b.id, b]));
  const nameOf = (id) => redact(String(byId.get(id)?.name || id || ''), apiKeys);
  const colorOf = (id) => String(byId.get(id)?.color || '#90cdf4');
  const day = Math.max(1, Math.floor(Number(currentDay || 1)));

  const edges = [];
  if (memoryBook && typeof memoryBook.getBook === 'function') {
    for (const b of list) {
      const book = memoryBook.getBook(b.id, day) || {};
      for (const [otherId, info] of Object.entries(book)) {
        if (!otherId || otherId === b.id) continue;
        const trust = Math.round(Number(info?.trust ?? 0));
        const evs = Array.isArray(info?.events) ? info.events : [];
        const latest = evs.length ? redact(String(evs[evs.length - 1].fact || ''), apiKeys) : '';
        const icon = trust >= 25 ? '❤️' : (trust >= 8 ? '🤝' : (trust <= -25 ? '💢' : (trust <= -8 ? '😒' : '😐')));
        edges.push({
          fromId: b.id, fromName: nameOf(b.id), fromColor: colorOf(b.id),
          toId: otherId, toName: nameOf(otherId), toColor: colorOf(otherId),
          trust, label: String(info?.label || 'neutral'), icon, latestFact: latest, eventCount: evs.length,
        });
      }
    }
  }
  edges.sort((a, b) => Math.abs(b.trust) - Math.abs(a.trust));

  const openPromises = [];
  if (promises && typeof promises.getAll === 'function') {
    for (const p of promises.getAll()) {
      if (!p || p.status !== 'open') continue;
      openPromises.push({ fromId: p.fromId, fromName: nameOf(p.fromId), toId: p.toId, toName: nameOf(p.toId), text: redact(String(p.text || ''), apiKeys) });
    }
  }
  return { day, edges, openPromises };
}

function ensureRivalryStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-rivalry-modal-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-rivalry-modal-style';
  s.textContent = [
    '.riv-backdrop{position:fixed;inset:0;z-index:38;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(8,12,18,0.78);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);}',
    '.riv-backdrop[hidden]{display:none;}',
    '.riv-modal{width:min(460px,100%);max-height:84vh;display:flex;flex-direction:column;border-radius:12px;background:#121923;border:1px solid rgba(246,135,179,0.42);box-shadow:0 12px 32px rgba(0,0,0,0.68);color:#edf2f7;overflow:hidden;}',
    '.riv-head{display:flex;align-items:center;justify-content:space-between;padding:10px 13px;border-bottom:1px solid rgba(255,255,255,0.12);}',
    '.riv-title{font-size:14.5px;font-weight:800;color:#fbb6ce;}',
    '.riv-body{flex:1;overflow-y:auto;padding:10px 13px;display:flex;flex-direction:column;gap:8px;}',
    '.riv-sec{font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#90cdf4;margin-top:4px;}',
    '.riv-card{padding:8px 10px;border-radius:9px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);display:flex;flex-direction:column;gap:4px;}',
    '.riv-card.is-ally{border-color:rgba(104,211,145,0.42);background:rgba(104,211,145,0.08);}',
    '.riv-card.is-rival{border-color:rgba(252,129,129,0.48);background:rgba(252,129,129,0.1);}',
    '.riv-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;font-weight:700;}',
    '.riv-name{padding:1px 7px;border-radius:999px;color:#0b1118;font-size:11px;font-weight:800;}',
    '.riv-score{margin-left:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}',
    '.riv-fact{font-size:11.5px;color:#cbd5e0;}',
    '.riv-empty{text-align:center;color:#a0aec0;font-size:12.5px;padding:24px 10px;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createRivalryModal(rootElement, { getBots = null, socialSystem = null, clock = null, onToggleChange = null } = {}) {
  ensureRivalryStyles();
  const backdrop = document.createElement('div');
  backdrop.className = 'riv-backdrop'; backdrop.hidden = true;
  backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());

  const modal = document.createElement('div'); modal.className = 'riv-modal';
  modal.addEventListener('click', (e) => e.stopPropagation());
  const head = document.createElement('div'); head.className = 'riv-head';
  const titleEl = document.createElement('span'); titleEl.className = 'riv-title'; titleEl.textContent = '💞 Alliances & Rivalries';
  const closeBtn = document.createElement('button'); closeBtn.type = 'button'; closeBtn.className = 'break-popup-close'; closeBtn.textContent = '×';
  head.append(titleEl, closeBtn);
  const body = document.createElement('div'); body.className = 'riv-body';
  modal.append(head, body); backdrop.appendChild(modal); rootElement.appendChild(backdrop);

  function render() {
    const bots = typeof getBots === 'function' ? (getBots() || []) : [];
    const sub = socialSystem?.getSubsystems?.() || {};
    const day = Number(clock?.getTime?.()?.day ?? 1);
    const data = buildRivalryData({ bots, memoryBook: sub.memoryBook, promises: sub.promises, currentDay: day });
    titleEl.textContent = `💞 Alliances & Rivalries · Day ${data.day}`;
    body.innerHTML = '';

    if (!data.edges.length && !data.openPromises.length) {
      const empty = document.createElement('div'); empty.className = 'riv-empty';
      empty.textContent = 'No relationship drama yet. Trades, rescues, refusals, and betrayals show up here.';
      body.appendChild(empty); return;
    }

    if (data.edges.length) {
      const sec = document.createElement('div'); sec.className = 'riv-sec'; sec.textContent = 'Pairwise Trust';
      body.appendChild(sec);
      for (const e of data.edges) {
        const card = document.createElement('div');
        card.className = `riv-card${e.trust >= 8 ? ' is-ally' : (e.trust <= -8 ? ' is-rival' : '')}`;
        const row = document.createElement('div'); row.className = 'riv-row';
        const n1 = document.createElement('span'); n1.className = 'riv-name'; n1.style.background = e.fromColor; n1.textContent = e.fromName;
        const arr = document.createElement('span'); arr.textContent = `${e.icon} →`;
        const n2 = document.createElement('span'); n2.className = 'riv-name'; n2.style.background = e.toColor; n2.textContent = e.toName;
        const sc = document.createElement('span'); sc.className = 'riv-score'; sc.textContent = `${e.trust >= 0 ? `+${e.trust}` : e.trust} (${e.label})`;
        row.append(n1, arr, n2, sc); card.appendChild(row);
        if (e.latestFact) { let fTxt = e.latestFact; for (const b of bots) if (b?.id && b?.name && b.name !== b.id) fTxt = fTxt.replace(new RegExp(`\\b${b.id}\\b`, 'gi'), b.name); const ft = document.createElement('div'); ft.className = 'riv-fact'; ft.textContent = `Latest: ${fTxt}`; card.appendChild(ft); }
        body.appendChild(card);
      }
    }

    if (data.openPromises.length) {
      const sec2 = document.createElement('div'); sec2.className = 'riv-sec'; sec2.textContent = 'Active Promises';
      body.appendChild(sec2);
      for (const p of data.openPromises) {
        const card = document.createElement('div'); card.className = 'riv-card';
        const ft = document.createElement('div'); ft.className = 'riv-fact'; ft.textContent = `🤞 ${p.fromName} promised ${p.toName}: ${p.text}`;
        card.appendChild(ft); body.appendChild(card);
      }
    }
  }

  function setOpen(next) {
    const openNow = Boolean(next);
    backdrop.hidden = !openNow;
    if (openNow) render();
    if (onToggleChange) onToggleChange(openNow);
    return openNow;
  }

  closeBtn.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));

  return {
    open: () => setOpen(true), close: () => setOpen(false),
    toggle: () => setOpen(backdrop.hidden), isOpen: () => !backdrop.hidden,
    refresh: () => { if (!backdrop.hidden) render(); },
    dispose: () => backdrop.remove(),
  };
}
