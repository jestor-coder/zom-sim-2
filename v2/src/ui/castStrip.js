// === CAST_STRIP ===
// Razor-thin broadcast scoreboard strip along the top showing all 4 survivors:
// Name · mini HP bar · weapon icon (👊/🏏/🪓/🔫) · kill count · 💀/🚁 status.
// Pure buildCastStripRows() is node-runnable and reused by Auto-Clip Broadcast composite.

import { redact } from '../ai/aiStats.js';

export function computeCriticalBadgeIcons(bot, config = null) {
  if (!bot || bot.dead || bot.escaped) return '';
  const crit = Number(config?.needs?.criticalAt ?? 10);
  const lowHp = Number(config?.brain?.fleeHp ?? 35);
  let icons = '';
  if (Number(bot.thirst ?? 100) <= crit) icons += '💧';
  if (Number(bot.hunger ?? 100) <= crit) icons += '🍖';
  if (Number(bot.hp ?? 100) <= lowHp) icons += '🩸';
  if (Number(bot.fear ?? 0) >= 70 || bot.running) icons += '😱';
  return icons.slice(0, 4);
}

export function createSlowMoController(config = null) {
  const c = config?.cinema || {};
  let enabled = c.slowMoEnabled !== false;
  const targetScale = Math.max(0.15, Math.min(0.8, Number(c.slowMoScale ?? 0.35)));
  const defaultDur = Math.max(0.3, Math.min(3.0, Number(c.slowMoSec ?? 1.25)));
  let timerSec = 0, scale = 1.0;
  return {
    setEnabled: (v) => { enabled = Boolean(v); if (!enabled) { timerSec = 0; scale = 1.0; } return enabled; },
    toggle: () => { enabled = !enabled; if (!enabled) { timerSec = 0; scale = 1.0; } return enabled; },
    isEnabled: () => enabled,
    trigger: (storyOn = true, durSec = defaultDur) => {
      if (!enabled || !storyOn) return false;
      timerSec = Math.max(timerSec, Number(durSec) || defaultDur);
      scale = targetScale;
      return true;
    },
    step: (rawDt, storyOn = true) => {
      if (!enabled || !storyOn) { timerSec = 0; scale = 1.0; return 1.0; }
      const dt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
      if (timerSec > 0) { timerSec = Math.max(0, timerSec - dt); scale = targetScale; }
      else if (scale < 0.999) { scale = Math.min(1.0, scale + dt * 2.2); }
      return scale;
    },
    getScale: () => scale,
    isActive: () => timerSec > 0 || scale < 0.99,
  };
}

export function weaponIconFor(itemId) {
  const id = String(itemId || '').toLowerCase();
  if (!id || id === 'none' || id === 'fists') return '👊';
  if (id === 'fire_axe') return '🪓';
  if (id === 'bat') return '🏏';
  if (id === 'grenade') return '💣';
  if (id === 'pistol' || id === 'shotgun' || id === 'rifle') return '🔫';
  return '🗡️';
}

export function buildCastStripRows({ bots = [], botLog = null, apiKeys = '' } = {}) {
  const killsByBot = botLog?.getCombatStats?.()?.killsByBot || {};
  return (Array.isArray(bots) ? bots : []).filter(Boolean).slice(0, 4).map((b) => {
    const maxHp = Math.max(1, Number(b.maxHp ?? 100));
    const hp = Math.max(0, Math.round(Number(b.hp ?? 0)));
    const hpPct = b.dead ? 0 : Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100)));
    const kills = Math.max(0, Math.floor(Number(killsByBot[b.id] || 0)));
    const status = b.escaped ? 'escaped' : (b.dead ? 'dead' : 'alive');
    const statusTag = b.escaped ? `🚁 D${b.escapedDay || 30}` : (b.dead ? `💀 D${b.deathDay || '?'}` : `${hpPct}%`);
    return {
      id: String(b.id),
      name: redact(String(b.name || b.id), apiKeys).slice(0, 14),
      color: String(b.color || '#7aa7ff'),
      hp, maxHp, hpPct,
      weapon: String(b.heldItem || 'fists'),
      weaponIcon: weaponIconFor(b.heldItem),
      kills, status, statusTag,
    };
  });
}

function ensureCastStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-cast-strip-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-cast-strip-style';
  s.textContent = [
    '.cast-strip{position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:14;pointer-events:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 20px);}',
    '.cast-strip[hidden]{display:none;}',
    '.cast-pill{display:flex;align-items:center;gap:6px;padding:3px 8px;border-radius:999px;background:rgba(10,15,24,0.82);border:1px solid rgba(255,255,255,0.16);border-left:3.5px solid var(--c-col,#7aa7ff);color:#f7fafc;font-size:11px;font-weight:700;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);box-shadow:0 3px 10px rgba(0,0,0,0.4);}',
    '.cast-pill.is-dead{opacity:0.52;filter:grayscale(0.85);}',
    '.cast-pill.is-escaped{border-color:rgba(104,211,145,0.65);background:rgba(16,42,32,0.86);}',
    '.cast-hp-bg{width:34px;height:5px;border-radius:999px;background:rgba(255,255,255,0.18);overflow:hidden;}',
    '.cast-hp-fill{height:100%;border-radius:999px;background:#68d391;}',
    '.cast-hp-fill.is-mid{background:#f6e05e;}',
    '.cast-hp-fill.is-low{background:#fc8181;}',
    '.cast-meta{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:#cbd5e0;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createCastStrip(rootElement, { botManager = null, isRecording = null } = {}) {
  ensureCastStyles();
  const wrap = document.createElement('div');
  wrap.className = 'cast-strip'; wrap.hidden = true;
  rootElement.appendChild(wrap);

  let lastKey = '';
  function update(force = false) {
    const recOn = Boolean(typeof isRecording === 'function' && isRecording());
    const spawned = Boolean(botManager && botManager.isSpawned());
    if (recOn || !spawned) { wrap.hidden = true; return; }
    const rows = buildCastStripRows({ bots: botManager.getBots(), botLog: botManager.botLog });
    wrap.hidden = rows.length === 0;
    const key = rows.map((r) => `${r.id}|${r.name}|${r.color}|${r.hpPct}|${r.weaponIcon}|${r.kills}|${r.statusTag}`).join(';');
    if (!force && key === lastKey) return;
    lastKey = key;
    wrap.innerHTML = '';
    for (const r of rows) {
      const pill = document.createElement('div');
      pill.className = `cast-pill${r.status === 'dead' ? ' is-dead' : (r.status === 'escaped' ? ' is-escaped' : '')}`;
      pill.style.setProperty('--c-col', r.color);
      const nameEl = document.createElement('span'); nameEl.textContent = r.name;
      pill.appendChild(nameEl);
      if (r.status === 'alive') {
        const bg = document.createElement('span'); bg.className = 'cast-hp-bg';
        const fill = document.createElement('span');
        fill.className = `cast-hp-fill${r.hpPct <= 30 ? ' is-low' : (r.hpPct <= 60 ? ' is-mid' : '')}`;
        fill.style.width = `${r.hpPct}%`; bg.appendChild(fill); pill.appendChild(bg);
        const meta = document.createElement('span'); meta.className = 'cast-meta'; meta.textContent = `${r.weaponIcon} ⚔️${r.kills}`;
        pill.appendChild(meta);
      } else {
        const meta = document.createElement('span'); meta.className = 'cast-meta'; meta.textContent = `${r.statusTag} · ⚔️${r.kills}`;
        pill.appendChild(meta);
      }
      wrap.appendChild(pill);
    }
  }
  return { element: wrap, update, dispose: () => wrap.remove() };
}
