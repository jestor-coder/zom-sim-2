// === HUD (4-CORNER BROADCAST LAYOUT + 3 RETRACTABLE DRAWERS) ===
// Top-Left: Compact DAY · HH:MM + Horde Countdown pill (+ 3 tiny off-screen survivor pills in Follow/Story).
// Top-Right: 3 slim auto-fading retractable tabs (⚙️ Sim, 🎥 Rec, 📖 Story).
// At most 1 drawer opens at a time on the right edge; tapping the 3D map retracts immediately & fades tabs.

import { computeHordeCountdown, buildCastStripRows } from './castStrip.js';
import { createDifficultyUi } from './difficultyUi.js';

export const HUD_DRAWER_GROUPS = Object.freeze(['sim', 'rec', 'story']);

const pad2 = (n) => String(Math.floor(n)).padStart(2, '0');

function ensureRetractHudStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-hud-retract-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-hud-retract-style';
  s.textContent = [
    '.hud-tl-wrap{position:fixed;top:10px;left:10px;z-index:20;pointer-events:none;display:flex;flex-direction:column;align-items:flex-start;gap:5px;}',
    '.hud-tl-pill{display:inline-flex;align-items:center;gap:8px;padding:6px 11px;border-radius:10px;background:rgba(10,15,24,0.84);border:1px solid rgba(255,255,255,0.16);box-shadow:0 4px 16px rgba(0,0,0,0.48);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#f7fafc;font-size:12.5px;font-weight:800;letter-spacing:0.03em;}',
    '.hud-rec-dot{width:8px;height:8px;border-radius:50%;background:#fc8181;box-shadow:0 0 8px #fc8181;display:none;}',
    '.hud-rec-dot.is-on{display:inline-block;}',
    '.hud-cd-tag{font-size:10.5px;font-weight:800;padding:2px 7px;border-radius:6px;background:rgba(236,201,75,0.22);color:#fefcbf;border:1px solid rgba(236,201,75,0.4);}',
    '.hud-cd-tag.is-danger{background:rgba(229,62,62,0.32);color:#fed7d7;border-color:rgba(252,129,129,0.55);}',
    '.hud-cd-tag.is-good{background:rgba(72,187,120,0.26);color:#c6f6d5;border-color:rgba(104,211,145,0.5);}',
    '.hud-mini-cast{display:flex;flex-direction:column;gap:4px;pointer-events:auto;}',
    '.hud-mini-cast[hidden]{display:none;}',
    '.hud-mini-bot{appearance:none;border:1px solid rgba(255,255,255,0.14);background:rgba(10,15,24,0.78);color:#edf2f7;border-radius:999px;padding:3px 9px;display:inline-flex;align-items:center;gap:6px;font-size:10.5px;font-weight:700;cursor:pointer;touch-action:manipulation;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);}',
    '.hud-mini-bot.is-dead{opacity:0.6;color:#a0aec0;}',
    '.hud-mini-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;}',
    '.hud-tr-tabs{position:fixed;top:10px;right:10px;z-index:25;pointer-events:auto;display:flex;align-items:center;gap:6px;transition:opacity 0.25s ease;}',
    '.hud-tr-tabs.is-faded{opacity:0.34;}',
    '.hud-tr-tabs:hover,.hud-tr-tabs.has-open{opacity:1;}',
    '.hud-tab-btn{appearance:none;padding:6px 11px;border-radius:9px;border:1px solid rgba(255,255,255,0.2);background:rgba(10,15,24,0.82);color:#edf2f7;font-size:12px;font-weight:700;cursor:pointer;touch-action:manipulation;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);box-shadow:0 3px 12px rgba(0,0,0,0.42);}',
    '.hud-tab-btn.is-open{background:#d69e2e;border-color:#fefcbf;color:#0b1118;}',
    '.hud-tab-btn.is-rec-live{border-color:#fc8181;color:#fed7d7;}',
    '.hud-drawer{position:fixed;top:48px;right:10px;z-index:24;pointer-events:auto;width:min(266px,calc(100vw - 20px));max-height:calc(100vh - 64px);overflow-y:auto;padding:10px 11px;border-radius:12px;background:rgba(11,16,26,0.93);border:1px solid rgba(255,255,255,0.18);box-shadow:0 12px 30px rgba(0,0,0,0.68);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#edf2f7;display:flex;flex-direction:column;gap:8px;}',
    '.hud-drawer[hidden]{display:none;}',
    '.hud-d-head{display:flex;align-items:center;justify-content:space-between;font-size:11.5px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#90cdf4;border-bottom:1px solid rgba(255,255,255,0.1);padding-bottom:5px;}',
    '.hud-d-sec{font-size:10px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#a0aec0;margin-top:2px;}',
    '.hud-d-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;}',
    '.hud-d-row{display:flex;gap:5px;flex-wrap:wrap;}',
    '.hud-d-btn{appearance:none;padding:7px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.07);color:#f7fafc;font-size:11.5px;font-weight:700;cursor:pointer;touch-action:manipulation;text-align:center;}',
    '.hud-d-btn.is-active{background:#2b6cb0;border-color:#90cdf4;color:#ffffff;}',
    '.hud-d-btn.is-green{background:#276749;border-color:#68d391;color:#ffffff;}',
    '.hud-d-btn.is-red{background:#9b2c2c;border-color:#fc8181;color:#ffffff;}',
    '.hud-d-foot{font-size:10px;color:#718096;text-align:center;padding-top:4px;border-top:1px solid rgba(255,255,255,0.08);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '#hud-root.is-hud-hidden > :not(.hud-tr-tabs):not(.rec-modal):not(.end-backdrop){display:none !important;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createHud(rootElement, options) {
  ensureRetractHudStyles();
  const {
    version, config = null, speeds = [0, 1, 2, 4],
    onSpeedChange, onHome, onRecordToggle, onBroadcastRecToggle, onToggleBots,
    onCycleCamera, onSelectCamera, onOpenAi, onToggleChat, onToggleDiaries,
    onToggleHighlights, onToggleAutoClip, onToggleOverlayMode, onToggleSlowMo,
    onToggleCleanView, onToggleRivalries, onToggleMute, onToggleCutaway,
    onToggleGraphics, onToggleDevDebug, onDownloadLog, onOpenFinale,
    onFullscreenChange, onFullscreenUnsupported, onResumeSave,
    onDifficultyChange, isRecording = null,
  } = options;

  // === 1. TOP-LEFT CLOCK + HORDE COUNTDOWN + OFF-SCREEN MINI CAST ===
  const tlWrap = document.createElement('div'); tlWrap.className = 'hud-tl-wrap';
  const tlPill = document.createElement('div'); tlPill.className = 'hud-tl-pill';
  const recDot = document.createElement('span'); recDot.className = 'hud-rec-dot';
  const timeText = document.createElement('span'); timeText.textContent = 'DAY 1 · 08:00';
  const cdTag = document.createElement('span'); cdTag.className = 'hud-cd-tag'; cdTag.textContent = '⏱ HORDE IN 6D';
  tlPill.append(recDot, timeText, cdTag);
  const miniCast = document.createElement('div'); miniCast.className = 'hud-mini-cast'; miniCast.hidden = true;
  miniCast.addEventListener('pointerdown', (e) => e.stopPropagation());
  tlWrap.append(tlPill, miniCast);
  rootElement.appendChild(tlWrap);

  // === 2. TOP-RIGHT 3 AUTO-FADING RETRACTABLE TABS ===
  const tabsWrap = document.createElement('div'); tabsWrap.className = 'hud-tr-tabs';
  tabsWrap.addEventListener('pointerdown', (e) => e.stopPropagation());
  const tabBtns = {};
  for (const [id, lbl] of [['sim', '⚙️ Sim'], ['rec', '🎥 Rec'], ['story', '📖 Story']]) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'hud-tab-btn'; b.textContent = lbl;
    b.addEventListener('click', (e) => { e.stopPropagation(); toggleDrawer(id); });
    tabsWrap.appendChild(b);
    tabBtns[id] = b;
  }
  rootElement.appendChild(tabsWrap);
  const diffUi = createDifficultyUi(rootElement, {
    tabsWrap, config, isRecording,
    onSelectLevel: (lv) => (typeof onDifficultyChange === 'function' ? onDifficultyChange(lv) : null),
    onWillOpen: () => { if (openDrawerId) closeDrawers(); },
    onPopupToggle: (open) => { tabsWrap.classList.toggle('has-open', open || Boolean(openDrawerId)); if (open) { tabsWrap.classList.remove('is-faded'); if (fadeTimer) clearTimeout(fadeTimer); } else bumpFade(); },
  });

  const mkBtn = (label, handler, cls = 'hud-d-btn') => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = label;
    if (handler) b.addEventListener('click', (e) => { e.stopPropagation(); bumpFade(); handler(); });
    return b;
  };
  const mkDrawer = (id, title) => {
    const d = document.createElement('aside');
    d.className = 'hud-drawer'; d.hidden = true;
    d.addEventListener('pointerdown', (e) => e.stopPropagation());
    const h = document.createElement('div'); h.className = 'hud-d-head';
    const sp = document.createElement('span'); sp.textContent = title;
    const cl = document.createElement('button'); cl.type = 'button'; cl.className = 'break-popup-close'; cl.textContent = '×';
    cl.addEventListener('click', (e) => { e.stopPropagation(); closeDrawers(); });
    h.append(sp, cl); d.appendChild(h);
    rootElement.appendChild(d);
    return d;
  };

  // --- DRAWER 1: SIM ---
  const dSim = mkDrawer('sim', '⚙️ Simulation');
  const spdSec = document.createElement('div'); spdSec.className = 'hud-d-sec'; spdSec.textContent = 'Speed';
  const spdRow = document.createElement('div'); spdRow.className = 'hud-d-row';
  const speedButtons = new Map();
  for (const spd of speeds) {
    const b = mkBtn(spd === 0 ? '❚❚' : `${spd}x`, () => { if (onSpeedChange) onSpeedChange(spd); });
    b.style.flex = '1'; spdRow.appendChild(b); speedButtons.set(spd, b);
  }
  const simGrid = document.createElement('div'); simGrid.className = 'hud-d-grid';
  const botsBtn = mkBtn('Spawn Bots', onToggleBots);
  const aiBtn = mkBtn('🔑 AI & Cast', () => { closeDrawers(); if (onOpenAi) onOpenAi(); });
  const gfxBtn = mkBtn('✨ GFX: High', onToggleGraphics);
  const cutBtn = mkBtn('Roofs', onToggleCutaway);
  const homeBtn = mkBtn('Home View', () => { closeDrawers(); if (onHome) onHome(); });
  const devBtn = mkBtn('Dev Debug: OFF', onToggleDevDebug);
  const logBtn = mkBtn('Download Log', onDownloadLog);
  const isFsOn = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const fullBtn = mkBtn('⛶ Fullscreen', () => {
    const el = document.documentElement;
    const staleFs = isFsOn() && window.innerHeight < (window.screen?.height || 0) * 0.92; // L3.20.23: browser left fullscreen (e.g. download bar) but the flag stuck
    if (staleFs) { const ex = document.exitFullscreen || document.webkitExitFullscreen; Promise.resolve(ex ? ex.call(document) : null).catch(() => {}).finally(() => { const rq = el.requestFullscreen || el.webkitRequestFullscreen; if (rq) Promise.resolve(rq.call(el)).catch(() => {}); }); return; }
    if (isFsOn()) { const ex = document.exitFullscreen || document.webkitExitFullscreen; if (ex) Promise.resolve(ex.call(document)).catch(() => {}); }
    else { const rq = el.requestFullscreen || el.webkitRequestFullscreen; if (rq) Promise.resolve(rq.call(el)).catch(() => { if (onFullscreenUnsupported) onFullscreenUnsupported(); }); else if (onFullscreenUnsupported) onFullscreenUnsupported(); }
  });
  const syncFs = () => { fullBtn.classList.toggle('is-active', isFsOn()); if (onFullscreenChange) onFullscreenChange(isFsOn()); };
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  simGrid.append(botsBtn, aiBtn, gfxBtn, cutBtn, homeBtn, devBtn, fullBtn, logBtn);
  const resumeBtn = mkBtn('Resume Last Save', () => { closeDrawers(); if (onResumeSave) onResumeSave(); }, 'hud-d-btn is-green');
  resumeBtn.hidden = true;
  const aiStatLine = document.createElement('div'); aiStatLine.className = 'hud-d-foot'; aiStatLine.textContent = `${version} · Tap map to retract`;
  dSim.append(spdSec, spdRow, simGrid, resumeBtn, aiStatLine);

  // --- DRAWER 2: REC & CAMERA ---
  const dRec = mkDrawer('rec', '🎥 Camera & Recording');
  const camSec = document.createElement('div'); camSec.className = 'hud-d-sec'; camSec.textContent = 'Camera';
  const camGrid = document.createElement('div'); camGrid.className = 'hud-d-grid';
  const camFreeBtn = mkBtn('Free Cam', () => { if (onSelectCamera) onSelectCamera('free', null); closeDrawers(); });
  const camStoryBtn = mkBtn('🎥 Story', () => { if (onSelectCamera) onSelectCamera('story', null); closeDrawers(); });
  const camBotBtns = [];
  for (let i = 0; i < 4; i += 1) {
    const bid = `bot${i + 1}`;
    const b = mkBtn(`Bot ${i + 1}`, () => { if (onSelectCamera) onSelectCamera('bot', bid); closeDrawers(); });
    camBotBtns.push({ id: bid, btn: b });
  }
  camGrid.append(camFreeBtn, camStoryBtn, ...camBotBtns.map((x) => x.btn));

  const recSec = document.createElement('div'); recSec.className = 'hud-d-sec'; recSec.textContent = 'Recording';
  const bcRecBtn = mkBtn('🔴 Broadcast Rec', onBroadcastRecToggle, 'hud-d-btn is-red');
  const autoClipBtn = mkBtn('📹 Auto-Clip: OFF', onToggleAutoClip);
  const togGrid = document.createElement('div'); togGrid.className = 'hud-d-grid';
  const ovModeBtn = mkBtn('📺 Broadcast HUD', onToggleOverlayMode);
  const sloBtn = mkBtn('🐢 Slow-Mo: ON', onToggleSlowMo);
  const sfxBtn = mkBtn('🔊 SFX: ON', onToggleMute);
  const cleanBtn = mkBtn('🎬 Clean View', () => { closeDrawers(); if (onToggleCleanView) onToggleCleanView(); });
  const rawRecBtn = mkBtn('● Raw 3D Rec', onRecordToggle);
  togGrid.append(ovModeBtn, sloBtn, sfxBtn, cleanBtn);
  const recFoot = document.createElement('div'); recFoot.className = 'hud-d-foot'; recFoot.textContent = 'Tap map to retract';
  dRec.append(camSec, camGrid, recSec, bcRecBtn, autoClipBtn, togGrid, rawRecBtn, recFoot);

  // --- DRAWER 3: STORY ---
  const dStory = mkDrawer('story', '📖 Story & Drama');
  const storyGrid = document.createElement('div'); storyGrid.className = 'hud-d-grid';
  const hlBtn = mkBtn('⭐ Highlights', () => { closeDrawers(); if (onToggleHighlights) onToggleHighlights(); });
  const rivBtn = mkBtn('💞 Rivalries', () => { closeDrawers(); if (onToggleRivalries) onToggleRivalries(); });
  const chatBtn = mkBtn('📻 Drama Feed', () => { closeDrawers(); if (onToggleChat) onToggleChat(); });
  const diaryBtn = mkBtn('📓 Diaries', () => { closeDrawers(); if (onToggleDiaries) onToggleDiaries(); });
  const finaleBtn = mkBtn('🏁 Finale & Exports', () => { closeDrawers(); if (onOpenFinale) onOpenFinale(); }, 'hud-d-btn is-active');
  finaleBtn.style.gridColumn = 'span 2';
  storyGrid.append(hlBtn, rivBtn, chatBtn, diaryBtn, finaleBtn);
  const storyFoot = document.createElement('div'); storyFoot.className = 'hud-d-foot'; storyFoot.textContent = 'Tap map to retract';
  dStory.append(storyGrid, storyFoot);

  const drawers = { sim: dSim, rec: dRec, story: dStory };
  let openDrawerId = null;
  let fadeTimer = null;

  function bumpFade() {
    tabsWrap.classList.remove('is-faded');
    if (fadeTimer) clearTimeout(fadeTimer);
    if (!openDrawerId) {
      fadeTimer = setTimeout(() => { if (!openDrawerId) tabsWrap.classList.add('is-faded'); }, 4000);
    }
  }

  function closeDrawers() {
    openDrawerId = null;
    diffUi.close();
    tabsWrap.classList.remove('has-open');
    for (const id of HUD_DRAWER_GROUPS) {
      drawers[id].hidden = true;
      tabBtns[id].classList.remove('is-open');
    }
    bumpFade();
  }

  function toggleDrawer(id) {
    diffUi.close();
    if (openDrawerId === id) { closeDrawers(); return; }
    openDrawerId = id;
    tabsWrap.classList.add('has-open');
    tabsWrap.classList.remove('is-faded');
    if (fadeTimer) clearTimeout(fadeTimer);
    for (const k of HUD_DRAWER_GROUPS) {
      drawers[k].hidden = k !== id;
      tabBtns[k].classList.toggle('is-open', k === id);
    }
  }

  // Retract immediately whenever user taps the 3D map canvas
  const onDocPointerDown = () => { if (openDrawerId || diffUi.isOpen()) closeDrawers(); };
  if (typeof document !== 'undefined') document.addEventListener('pointerdown', onDocPointerDown);
  bumpFade();

  let lastTimeKey = '', lastMiniKey = '';
  function update(timeInfo, placeName = '') {
    const day = Number(timeInfo?.day ?? 1), hr = pad2(timeInfo?.hour ?? 8), mn = pad2(timeInfo?.minute ?? 0), spd = Number(timeInfo?.speed ?? 1);
    const plc = String(placeName || '').trim().toUpperCase().slice(0, 18);
    const key = `${day}|${hr}|${mn}|${spd}|${plc}`;
    if (key !== lastTimeKey) {
      lastTimeKey = key;
      timeText.textContent = `DAY ${day} · ${hr}:${mn}${plc ? ` · ${plc}` : ''}${spd === 0 ? ' · PAUSED' : (spd > 1 ? ` · ${spd}x` : '')}`;
      const cd = computeHordeCountdown(timeInfo, config);
      cdTag.textContent = cd.text;
      cdTag.className = `hud-cd-tag${cd.tone === 'danger' ? ' is-danger' : (cd.tone === 'good' ? ' is-good' : '')}`;
      for (const [sVal, btn] of speedButtons.entries()) btn.classList.toggle('is-active', sVal === spd);
    }
  }

  function updateOffscreenCast({ bots = [], botLog = null, followedBotId = null, visible = false } = {}) {
    if (!visible || !followedBotId || !bots.length) { miniCast.hidden = true; return; }
    const rows = buildCastStripRows({ bots, botLog, config }).filter((r) => r.id !== followedBotId);
    miniCast.hidden = rows.length === 0;
    const key = rows.map((r) => `${r.id}|${r.name}|${r.hpPct}|${r.statusTag}`).join(';');
    if (key === lastMiniKey) return;
    lastMiniKey = key;
    miniCast.innerHTML = '';
    for (const r of rows) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = `hud-mini-bot${r.status === 'dead' ? ' is-dead' : ''}`;
      const dot = document.createElement('span'); dot.className = 'hud-mini-dot'; dot.style.background = r.status === 'dead' ? '#fc8181' : r.color;
      const txt = document.createElement('span'); txt.textContent = r.status === 'alive' ? `${r.name} ${r.hpPct}%` : `${r.name} ${r.statusTag}`;
      b.append(dot, txt);
      b.addEventListener('click', () => { if (onSelectCamera) onSelectCamera('bot', r.id); });
      miniCast.appendChild(b);
    }
  }

  function setRecordingState(isRawRec, rawElapsed = '00:00', { isBroadcastRec = false, bcElapsed = '00:00', isAutoRec = false } = {}) {
    const anyRec = Boolean(isRawRec || isBroadcastRec || isAutoRec);
    recDot.classList.toggle('is-on', anyRec);
    diffUi.setRecording(anyRec);
    tabBtns.rec.classList.toggle('is-rec-live', anyRec);
    bcRecBtn.textContent = isBroadcastRec ? `■ Stop Rec (${bcElapsed})` : '🔴 Broadcast Rec';
    rawRecBtn.textContent = isRawRec ? `■ Stop Raw (${rawElapsed})` : '● Raw 3D Rec';
    rawRecBtn.classList.toggle('is-red', Boolean(isRawRec));
  }

  function setToggleStates({
    botsOn, cutawayOn, diariesOpen, highlightsOpen, rivalriesOpen, autoClipOn,
    overlayMode, slowMoOn, cleanViewOn, sfxMuted, gfxQuality, devDebugOn, bots = null,
  } = {}) {
    if (typeof botsOn === 'boolean') { botsBtn.classList.toggle('is-green', botsOn); botsBtn.textContent = botsOn ? 'Bots: ON' : 'Spawn Bots'; }
    if (typeof cutawayOn === 'boolean') cutBtn.classList.toggle('is-active', cutawayOn);
    if (typeof diariesOpen === 'boolean') diaryBtn.classList.toggle('is-active', diariesOpen);
    if (typeof rivalriesOpen === 'boolean') rivBtn.classList.toggle('is-active', rivalriesOpen);
    if (typeof highlightsOpen === 'boolean') hlBtn.classList.toggle('is-active', highlightsOpen);
    if (typeof autoClipOn === 'boolean') { autoClipBtn.classList.toggle('is-green', autoClipOn); autoClipBtn.textContent = autoClipOn ? '📹 Auto-Clip: ON' : '📹 Auto-Clip: OFF'; }
    if (overlayMode) { ovModeBtn.textContent = overlayMode === 'raw' ? '🎨 Raw 3D HUD' : '📺 Broadcast HUD'; ovModeBtn.classList.toggle('is-active', overlayMode !== 'raw'); }
    if (typeof slowMoOn === 'boolean') { sloBtn.textContent = slowMoOn ? '🐢 Slow-Mo: ON' : '🐢 Slow-Mo: OFF'; sloBtn.classList.toggle('is-active', slowMoOn); }
    if (typeof cleanViewOn === 'boolean') cleanBtn.classList.toggle('is-active', cleanViewOn);
    if (typeof sfxMuted === 'boolean') { sfxBtn.textContent = sfxMuted ? '🔇 SFX: OFF' : '🔊 SFX: ON'; sfxBtn.classList.toggle('is-active', !sfxMuted); }
    if (gfxQuality) { gfxBtn.textContent = gfxQuality === 'low' ? '✨ GFX: Low' : '✨ GFX: High'; gfxBtn.classList.toggle('is-active', gfxQuality !== 'low'); }
    if (typeof devDebugOn === 'boolean') { devBtn.textContent = devDebugOn ? 'Dev Debug: ON' : 'Dev Debug: OFF'; devBtn.classList.toggle('is-active', devDebugOn); }
    if (Array.isArray(bots)) {
      camBotBtns.forEach(({ id, btn }, idx) => {
        const b = bots.find((o) => o && o.id === id);
        btn.textContent = b ? (b.name || id) : `Bot ${idx + 1}`;
      });
    }
  }

  function setCameraButton({ following = false, story = false, botId = null } = {}) {
    camFreeBtn.classList.toggle('is-active', !following && !story);
    camStoryBtn.classList.toggle('is-active', Boolean(story));
    for (const { id, btn } of camBotBtns) btn.classList.toggle('is-active', Boolean(following && !story && botId === id));
  }

  function setAiStatus({ visible = false, status = 'off', calls = 0, tokens = 0, costLabel = '', text = null } = {}) {
    aiStatLine.textContent = visible ? (text || `${version} · ${calls}c · ${tokens}t${costLabel ? ` · ${costLabel}` : ''}`) : `${version} · Tap map to retract`;
  }

  return {
    element: tlWrap, update, updateOffscreenCast, setRecordingState, setToggleStates,
    setCameraButton, setAiStatus, setResumeAvailable: (avail) => { resumeBtn.hidden = !avail; },
    closeDrawers, isDrawerOpen: () => Boolean(openDrawerId || diffUi.isOpen()), syncDifficulty: () => diffUi.sync(),
    setHudHidden: (v) => rootElement.classList.toggle('is-hud-hidden', Boolean(v)),
    isHudHidden: () => rootElement.classList.contains('is-hud-hidden'),
    dispose: () => {
      if (fadeTimer) clearTimeout(fadeTimer);
      if (typeof document !== 'undefined') { document.removeEventListener('pointerdown', onDocPointerDown); document.removeEventListener('fullscreenchange', syncFs); document.removeEventListener('webkitfullscreenchange', syncFs); }
      diffUi.dispose(); tlWrap.remove(); tabsWrap.remove(); dSim.remove(); dRec.remove(); dStory.remove();
    },
  };
}
