// === CINEMA_HUB ===
// Coordinates live Cinema & Juice presentation without bloating main.js:
// - Polls botLog by seq for attacks/kills/deaths/escapes -> 3D fxPopups + procedural SFX + Story slow-mo
// - Listens to social spotlights & chats -> trust popups (🤝 SAVED, 💔 BETRAYAL, 💊 REFUSED) + SFX
// - Flashes AI Strategy Thought cards (💭 CLAUDE: "...") on dawn plans & event replans
// - Shows pulsing red Horde/Siege warning banners & Day 30 helipad green extraction flare.

import { redact } from '../ai/aiStats.js';
import { createSlowMoController } from './castStrip.js';

function ensureCinemaStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-cinema-hub-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-cinema-hub-style';
  s.textContent = [
    '.ai-thought-card{position:fixed;left:14px;top:92px;z-index:18;pointer-events:none;max-width:min(350px,calc(100vw - 28px));padding:8px 12px;border-radius:10px;background:rgba(12,18,30,0.88);border-left:4px solid var(--th-col,#90cdf4);box-shadow:0 8px 22px rgba(0,0,0,0.55);color:#f7fafc;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);}',
    '.ai-thought-card[hidden]{display:none;}',
    '.ai-thought-head{font-size:10.5px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;color:var(--th-col,#90cdf4);margin-bottom:2px;}',
    '.ai-thought-body{font-size:12.5px;font-style:italic;line-height:1.35;color:#edf2f7;}',
    '.horde-banner{position:fixed;left:50%;top:96px;transform:translateX(-50%);z-index:26;pointer-events:none;padding:8px 18px;border-radius:10px;background:linear-gradient(90deg,rgba(155,44,44,0.92),rgba(197,48,48,0.92));border:1.5px solid #feb2b2;color:#fff5f5;font-size:13.5px;font-weight:900;letter-spacing:0.08em;text-transform:uppercase;box-shadow:0 0 24px rgba(245,101,101,0.55);text-align:center;}',
    '.horde-banner[hidden]{display:none;}',
    '.ev-toast-pill{position:fixed;right:12px;bottom:84px;z-index:17;pointer-events:none;max-width:min(320px,calc(48vw));padding:7px 12px;border-radius:10px;background:rgba(10,15,24,0.88);border:1px solid rgba(255,255,255,0.16);box-shadow:0 6px 20px rgba(0,0,0,0.55);color:#fefcbf;font-size:12px;font-weight:700;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);}',
    '.ev-toast-pill[hidden]{display:none;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createCinemaHub(rootElement, {
  config = null, botManager = null, socialSys = null, sfx = null, fxPopups = null,
  autoClip = null, storyCam = null, helicopter = null, events = null, isHomeOrOccupied = null,
} = {}) {
  ensureCinemaStyles();
  const slowMo = createSlowMoController(config);

  const thoughtEl = document.createElement('div'); thoughtEl.className = 'ai-thought-card'; thoughtEl.hidden = true;
  const thoughtHead = document.createElement('div'); thoughtHead.className = 'ai-thought-head';
  const thoughtBody = document.createElement('div'); thoughtBody.className = 'ai-thought-body';
  thoughtEl.append(thoughtHead, thoughtBody);
  rootElement.appendChild(thoughtEl);

  const bannerEl = document.createElement('div'); bannerEl.className = 'horde-banner'; bannerEl.hidden = true;
  rootElement.appendChild(bannerEl);
  const evPill = document.createElement('div'); evPill.className = 'ev-toast-pill'; evPill.hidden = true;
  rootElement.appendChild(evPill);

  let thoughtTimer = 0, bannerTimer = 0, evTimer = 0, evText = '', lastLogSeq = 0;
  const unsubs = [];

  const findBot = (id) => botManager?.getBot?.(id) || null;

  function showThought(botId, noteText, apiKeys = '') {
    const clean = redact(String(noteText || '').trim(), apiKeys);
    if (!clean) return;
    const b = findBot(botId), name = b?.name || botId || 'AI';
    thoughtEl.style.setProperty('--th-col', b?.color || '#90cdf4');
    thoughtHead.textContent = `💭 ${name} PLAN`;
    thoughtBody.textContent = `"${clean}"`;
    thoughtEl.hidden = false; thoughtTimer = 4.6;
    if (autoClip) autoClip.setCaption(`💭 ${name}`, `"${clean}"`, 3.6);
  }

  function showBanner(text, durSec = 4.2) {
    bannerEl.textContent = redact(String(text || ''));
    bannerEl.hidden = false; bannerTimer = durSec;
  }
  function showEventPill(text, durSec = 3.2) {
    evText = redact(String(text || '').trim());
    if (!evText) return;
    evPill.textContent = evText; evPill.hidden = false; evTimer = durSec;
  }

  if (socialSys) {
    unsubs.push(socialSys.onSpotlight((m) => {
      if (!m || !m.kind) return;
      const b = findBot(m.botIds?.[0]), pos = b ? { x: b.x, z: b.z } : null;
      if (m.kind === 'savedLife') { if (pos && fxPopups) fxPopups.spawnPopup({ ...pos, text: '🤝 +25 SAVED!', color: '#68d391' }); if (sfx) sfx.play('trust_up'); }
      else if (m.kind === 'betrayal') { if (pos && fxPopups) fxPopups.spawnPopup({ ...pos, text: '💔 BETRAYAL!', color: '#fc8181' }); if (sfx) sfx.play('betrayal'); }
      else if (m.kind === 'refusedAntibiotics') { if (pos && fxPopups) fxPopups.spawnPopup({ ...pos, text: '💊 REFUSED MEDS!', color: '#f6ad55' }); if (sfx) sfx.play('betrayal'); }
      else if (m.kind === 'infected') { if (pos && fxPopups) fxPopups.spawnPopup({ ...pos, text: '☣️ INFECTED!', color: '#48bb78', life: 2.2 }); if (sfx) sfx.play('bite'); }
      else if (m.kind === 'bigPromiseKept') { if (pos && fxPopups) fxPopups.spawnPopup({ ...pos, text: '🤝 PROMISE KEPT!', color: '#68d391' }); if (sfx) sfx.play('trust_up'); }
    }));
    const talk = socialSys.getSubsystems?.()?.talk;
    if (talk && typeof talk.onChatLine === 'function') {
      unsubs.push(talk.onChatLine((line) => {
        if (!line) return;
        if (line.kind !== 'shout' && sfx) sfx.play('chat', { speakerId: line.speaker, cooldownMs: 500 });
        const b = findBot(line.speaker);
        if (b && line.meta && fxPopups) {
          const low = String(line.meta).toLowerCase();
          if (low.includes('refus')) { fxPopups.spawnPopup({ x: b.x, z: b.z, text: '❌ REFUSED', color: '#fc8181' }); if (sfx) sfx.play('betrayal', { cooldownMs: 600 }); }
          else if (!low.includes('failed') && (low.includes('gave') || low.includes('accept'))) { fxPopups.spawnPopup({ x: b.x, z: b.z, text: '🤝 SHARED', color: '#68d391' }); if (sfx) sfx.play('trust_up', { cooldownMs: 600 }); }
        }
      }));
    }
  }

  if (events && typeof events.on === 'function') {
    unsubs.push(events.on('wave:spawned', (ev) => {
      const k = String(ev?.kind || 'wave').toUpperCase();
      if (k === 'HORDE' || k === 'SIEGE') showBanner(`⚠️ ${k} INCOMING!`, 4.8);
      if (sfx) sfx.play('horde');
    }));
    unsubs.push(events.on('world:changed', (ev) => {
      const isBar = ev?.kind === 'door' || ev?.kind === 'window' || ev?.kind === 'fence_segment';
      if (((ev?.type === 'breakObject' && isBar) || (ev?.type === 'setBoarded' && ev?.boarded === false)) && (typeof isHomeOrOccupied !== 'function' || isHomeOrOccupied(ev))) {
        if (sfx) sfx.play('breach');
      }
    }));
    unsubs.push(events.on('endgame:helicopter_landed', () => {
      showBanner('🚁 EXTRACTION HELICOPTER LANDED!', 5.0);
      if (sfx) sfx.play('helicopter');
    }));
  }

  function onAiDecision(rec, apiKeys = '') {
    if (!rec || !rec.botId) return;
    const note = rec.note || rec.aiNote || '';
    if (note && (rec.goal === 'projectPlan' || rec.kind === 'plan' || rec.kind === 'dawn' || rec.kind === 'event' || rec.kind === 'replan')) showThought(rec.botId, note, apiKeys);
  }

  function update(rawDt, { bots = [], zombies = [] } = {}) {
    const dt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
    if (thoughtTimer > 0) { thoughtTimer -= dt; if (thoughtTimer <= 0) thoughtEl.hidden = true; }
    if (bannerTimer > 0) { bannerTimer -= dt; if (bannerTimer <= 0) bannerEl.hidden = true; }
    if (evTimer > 0) { evTimer -= dt; if (evTimer <= 0) { evPill.hidden = true; evText = ''; } }

    const logObj = botManager?.botLog;
    if (logObj && typeof logObj.getEntries === 'function') {
      const rows = logObj.getEntries();
      const maxSeq = rows.length ? Number(rows[rows.length - 1]?.seq || 0) : 0;
      if (maxSeq < lastLogSeq) lastLogSeq = 0;
      for (const e of rows) {
        if (!e || e.seq <= lastLogSeq) continue;
        lastLogSeq = e.seq;
        if (!e.ok) continue;
        const b = findBot(e.botId), storyOn = Boolean(storyCam?.isEnabled?.());
        if (e.action === 'bite') {
          const vb = findBot(String(e.target || '').split(/\s+/)[0]);
          if (vb && fxPopups) {
            fxPopups.spawnPopup({ x: vb.x, z: vb.z, text: '🩸 BITTEN!', color: '#fc8181' });
            fxPopups.spawnCombatFlash({ x: vb.x, y: 1.15, z: vb.z, color: '#f56565', scale: 1.15 });
          }
          if (sfx) sfx.play('bite');
        } else if (e.action === 'attack') {
          const wpn = String(e.target || '').split(/\s+/)[1] || b?.heldItem || 'fists';
          const isGren = wpn === 'grenade', isGun = wpn === 'pistol' || wpn === 'shotgun' || wpn === 'rifle';
          if (sfx) sfx.play(isGren ? 'breach' : (isGun ? 'gunshot' : 'melee'), { weapon: wpn });
          if (b && fxPopups) {
            const fx = b.x + Math.sin(b.facing || 0) * 0.65, fz = b.z + Math.cos(b.facing || 0) * 0.65;
            if (isGren) { const tid = String(e.target || '').split(/\s+/)[0], tz = (Array.isArray(zombies) ? zombies : []).find((z) => z && z.id === tid); const bx = tz ? tz.x : fx, bz = tz ? tz.z : fz; fxPopups.spawnCombatFlash({ x: bx, y: 1.2, z: bz, color: '#f6ad55', scale: 3.4 }); fxPopups.spawnPopup({ x: bx, z: bz, text: '💥 BOOM!', color: '#f6ad55', life: 1.9 }); }
            else fxPopups.spawnCombatFlash({ x: fx, y: 1.3, z: fz, color: isGun ? '#fef08a' : '#e2e8f0', scale: isGun ? 1.2 : 0.85 });
            if (isGun && typeof fxPopups.spawnTracer === 'function') {
              const tid = String(e.target || '').split(/\s+/)[0];
              const tz = (Array.isArray(zombies) ? zombies : []).find((z) => z && z.id === tid) || null;
              const tx = tz ? tz.x : (b.x + Math.sin(b.facing || 0) * 9), tzz = tz ? tz.z : (b.z + Math.cos(b.facing || 0) * 9);
              fxPopups.spawnTracer({ fromX: fx, fromY: 1.3, fromZ: fz, toX: tx, toY: 1.15, toZ: tzz, color: wpn === 'rifle' ? '#90cdf4' : '#fef08a' });
            }
          }
        } else if (e.action === 'kill') {
          if (b && fxPopups) fxPopups.spawnPopup({ x: b.x, z: b.z, text: '💀 +1 KILL', color: '#f6e05e' });
          showEventPill(`💀 ${b?.name || e.botId} eliminated a Zombie`);
          if (sfx) sfx.play('kill');
          if (b && b.hp <= 45) slowMo.trigger(storyOn, 1.0);
        } else if (e.action === 'death') {
          const isTurn = String(e.target || '') === 'turned';
          if (!isTurn && b && fxPopups) fxPopups.spawnPopup({ x: b.x, z: b.z, text: `💀 ${b.name || b.id} FELL`, color: '#fc8181', life: 2.3 });
          showEventPill(isTurn ? `🧟 ${b?.name || e.botId} turned into a zombie!` : `💀 ${b?.name || e.botId} was killed!`, 4.5);
          if (sfx) sfx.play('death');
          slowMo.trigger(storyOn, 1.35);
        } else if (e.action === 'escape') {
          if (b && fxPopups) fxPopups.spawnPopup({ x: b.x, z: b.z, text: '🚁 ESCAPED!', color: '#68d391', life: 2.2 });
          if (sfx) sfx.play('helicopter');
        }
      }
    }

    if (fxPopups && helicopter) {
      const hs = helicopter.getState();
      fxPopups.setHelipadFlare(hs?.status === 'landed', hs?.helipad || hs?.pos || null);
    }
    return slowMo.step(rawDt, Boolean(storyCam?.isEnabled?.()));
  }

  return {
    slowMo, showThought, showBanner, showEventPill, getEventToast: () => (evTimer > 0 ? evText : ''), onAiDecision, update,
    dispose: () => { for (const u of unsubs) u(); thoughtEl.remove(); bannerEl.remove(); evPill.remove(); },
  };
}
