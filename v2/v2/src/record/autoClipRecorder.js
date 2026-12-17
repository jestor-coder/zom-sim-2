// === AUTO_CLIP_RECORDER ===
// Action-driven automatic highlight video recorder & downloader (separate from protected recorder.js).
// - Priority-prefixed chronological filenames: EPIC- / DRAMA- / CLIP- (or zom- when tier omitted).
// - Category toggles: fights (fights/chases/deaths), chats (chats/meetings), endgame (hordes/breach/heli), loot.
// - Overlay Style toggle: 'broadcast' (Cast Scoreboard Strip + TV Subtitles + Day pill + captions) vs 'raw' (3D + 3D bubbles).
// - Action-driven hold until scene finishes (+ tail, safety cap), seamless scene chaining, false-alarm discard, Wake Lock.

import { redact } from '../ai/aiStats.js';
import { buildCastStripRows } from '../ui/castStrip.js';

const PRIORITY = Object.freeze({ loot: 1, chase: 2, chat: 3, meeting: 3, wave: 4, breach: 4, fight: 5, helicopter: 6, escape: 6, death: 7 });

export function tierForClipKind(kind) {
  const k = String(kind || '').toLowerCase();
  if (k === 'death' || k === 'helicopter' || k === 'escape' || k === 'wave' || k === 'betrayal' || k === 'savedlife') return 'EPIC';
  if (k === 'chat' || k === 'meeting' || k === 'breach') return 'DRAMA';
  return 'CLIP';
}

export function categoryForClipKind(kind) {
  const k = String(kind || '').toLowerCase();
  if (k === 'loot') return 'loot';
  if (k === 'chat' || k === 'meeting') return 'chats';
  if (k === 'wave' || k === 'breach' || k === 'helicopter' || k === 'escape') return 'endgame';
  return 'fights';
}

export function resolveAutoClipConfig(config = null) {
  const a = config?.autoClip || {};
  return {
    enabledByDefault: Boolean(a.enabledByDefault ?? false),
    includeLoot: a.includeLoot !== false,
    overlayMode: a.overlayMode === 'raw' ? 'raw' : 'broadcast',
    fps: Math.max(15, Math.min(30, Math.floor(Number(a.fps ?? 24)))),
    videoBitsPerSecond: Math.max(1500000, Number(a.videoBitsPerSecond ?? 3500000)),
    tailSec: Math.max(1.0, Number(a.tailSec ?? 2.0)),
    deathTailSec: Math.max(1.5, Number(a.deathTailSec ?? 3.0)),
    lootClipSec: Math.max(3.0, Number(a.lootClipSec ?? 5.5)),
    waveHoldSec: Math.max(5.0, Number(a.waveHoldSec ?? 10.0)),
    minValidChaseSec: Math.max(1.0, Number(a.minValidChaseSec ?? 2.0)),
    maxFightSec: Math.max(10, Number(a.maxFightSec ?? 45)),
    maxChatSec: Math.max(10, Number(a.maxChatSec ?? 60)),
    maxWaveSec: Math.max(10, Number(a.maxWaveSec ?? 30)),
    maxHeliSec: Math.max(10, Number(a.maxHeliSec ?? 45)),
    maxDeathSec: Math.max(6, Number(a.maxDeathSec ?? 15)),
  };
}

export function buildClipFilename({ day = 1, hour = 8, minute = 0, kind = 'clip', tag = '', ext = 'webm', tier = null, apiKeys = '' } = {}) {
  const dd = String(Math.max(1, Math.floor(Number(day) || 1))).padStart(2, '0');
  const hh = String(Math.max(0, Math.floor(Number(hour) || 0))).padStart(2, '0');
  const mm = String(Math.max(0, Math.floor(Number(minute) || 0))).padStart(2, '0');
  const clean = (s) => redact(String(s || ''), apiKeys).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26);
  const k = clean(kind) || 'clip', t = clean(tag);
  const pre = tier ? String(tier).toUpperCase().replace(/[^A-Z0-9]/g, '') : 'zom';
  return `${pre}-D${dd}-${hh}${mm}-${k}${t ? `-${t}` : ''}.${ext}`;
}

export function createAutoClipStateMachine(config = null) {
  const cfg = resolveAutoClipConfig(config);
  let state = 'idle', active = null, totalSaved = 0, totalDiscarded = 0;
  const categories = { fights: true, chats: true, endgame: true, loot: cfg.includeLoot };

  function isAllowed(kind, includeLootOverride = null) {
    const cat = categoryForClipKind(kind);
    if (cat === 'loot' && includeLootOverride !== null) return Boolean(includeLootOverride);
    return categories[cat] !== false;
  }

  function maxDurFor(kind) {
    if (kind === 'chat' || kind === 'meeting') return cfg.maxChatSec;
    if (kind === 'wave' || kind === 'breach') return cfg.maxWaveSec;
    if (kind === 'helicopter' || kind === 'escape') return cfg.maxHeliSec;
    if (kind === 'death') return cfg.maxDeathSec;
    if (kind === 'loot') return cfg.lootClipSec;
    return cfg.maxFightSec;
  }

  const tailFor = (kind) => (kind === 'death' || kind === 'helicopter' || kind === 'escape' ? cfg.deathTailSec : cfg.tailSec);

  function startScene(kind, { nowMs = 0, timeInfo = null, tag = '', label = '', verified = false } = {}) {
    active = {
      kind, priority: PRIORITY[kind] || 2, startedMs: nowMs, tailUntilMs: 0,
      minEndMs: kind === 'loot' ? nowMs + cfg.lootClipSec * 1000 : (kind === 'wave' || kind === 'breach' ? nowMs + cfg.waveHoldSec * 1000 : 0),
      day: Number(timeInfo?.day ?? 1), hour: Number(timeInfo?.hour ?? 8), minute: Number(timeInfo?.minute ?? 0),
      tag: String(tag || ''), label: redact(String(label || kind)), verified: Boolean(verified || kind !== 'chase'),
    };
    state = 'recording';
    return { action: 'start', clip: { ...active } };
  }

  function noteEvent(kind, { nowMs = 0, timeInfo = null, tag = '', label = '', includeLoot = null } = {}) {
    if (!isAllowed(kind, includeLoot)) return { action: 'none' };
    const prio = PRIORITY[kind] || 2;
    if (state === 'idle') return startScene(kind, { nowMs, timeInfo, tag, label, verified: kind !== 'chase' });
    if (kind === 'kill' || kind === 'fight' || kind === 'death' || kind === 'escape') active.verified = true;
    if (prio >= active.priority) {
      active.kind = kind === 'kill' ? 'fight' : kind;
      active.priority = Math.max(active.priority, prio);
      if (tag) active.tag = String(tag);
      if (label) active.label = redact(String(label));
    }
    if (kind === 'wave' || kind === 'breach') active.minEndMs = Math.max(active.minEndMs, nowMs + cfg.waveHoldSec * 1000);
    if (kind === 'death') active.tailUntilMs = Math.max(active.tailUntilMs, nowMs + cfg.deathTailSec * 1000);
    state = 'recording';
    return { action: 'extend', clip: { ...active } };
  }

  function tick({
    nowMs = 0, timeInfo = null, manualRecording = false, enabled = true,
    fightActive = false, chaseActive = false, chatActive = false, isDialogueSpeaking = false,
    heliActive = false, subjectTag = '',
  } = {}) {
    if (!enabled || manualRecording) {
      if (state !== 'idle' && active) {
        const fin = { ...active, durationSec: Math.max(0.1, (nowMs - active.startedMs) / 1000) };
        const shouldSave = fin.verified || fin.durationSec >= cfg.minValidChaseSec;
        state = 'idle'; active = null;
        if (shouldSave) { totalSaved += 1; return { action: 'save', clip: fin }; }
        totalDiscarded += 1; return { action: 'discard', clip: fin };
      }
      return { action: 'none' };
    }

    if (state === 'idle') {
      if (fightActive && categories.fights) return startScene('fight', { nowMs, timeInfo, tag: subjectTag, label: `Fight (${subjectTag || 'survivor'})`, verified: true });
      if (chaseActive && categories.fights) return startScene('chase', { nowMs, timeInfo, tag: subjectTag, label: `Chase (${subjectTag || 'survivor'})`, verified: false });
      if (chatActive && categories.chats) return startScene('chat', { nowMs, timeInfo, tag: subjectTag, label: `Chat (${subjectTag || 'survivors'})`, verified: true });
      return { action: 'none' };
    }

    if (fightActive && active.priority < PRIORITY.fight) {
      active.kind = 'fight'; active.priority = PRIORITY.fight; active.verified = true;
      if (subjectTag) active.tag = subjectTag;
      state = 'recording';
    } else if (fightActive) active.verified = true;

    const elapsedSec = (nowMs - active.startedMs) / 1000;
    if (elapsedSec >= maxDurFor(active.kind)) {
      const fin = { ...active, durationSec: elapsedSec, reason: 'max_cap' };
      state = 'idle'; active = null; totalSaved += 1;
      return { action: 'save', clip: fin };
    }

    let stillGoing = false;
    if (active.kind === 'fight') stillGoing = fightActive || chaseActive;
    else if (active.kind === 'chase') stillGoing = chaseActive || fightActive;
    else if (active.kind === 'chat' || active.kind === 'meeting') stillGoing = chatActive || isDialogueSpeaking || fightActive;
    else if (active.kind === 'wave' || active.kind === 'breach') stillGoing = fightActive || nowMs < active.minEndMs;
    else if (active.kind === 'helicopter' || active.kind === 'escape') stillGoing = heliActive || fightActive || nowMs < active.minEndMs;
    else if (active.kind === 'loot') stillGoing = nowMs < active.minEndMs;

    if (stillGoing) { state = 'recording'; active.tailUntilMs = 0; return { action: 'hold', clip: { ...active } }; }
    if (active.kind === 'chase' && !active.verified && elapsedSec < cfg.minValidChaseSec) {
      const drop = { ...active, durationSec: elapsedSec, reason: 'false_alarm' };
      state = 'idle'; active = null; totalDiscarded += 1;
      return { action: 'discard', clip: drop };
    }
    if (state === 'recording') {
      state = 'tail';
      active.tailUntilMs = Math.max(active.tailUntilMs, nowMs + tailFor(active.kind) * 1000);
      return { action: 'tail', clip: { ...active } };
    }
    if (nowMs >= active.tailUntilMs) {
      const fin = { ...active, durationSec: elapsedSec, reason: 'action_done' };
      state = 'idle'; active = null; totalSaved += 1;
      return { action: 'save', clip: fin };
    }
    return { action: 'tail', clip: { ...active } };
  }

  function finalizeNow(nowMs = 0) {
    if (state === 'idle' || !active) return { action: 'none' };
    const fin = { ...active, durationSec: Math.max(0.1, (nowMs - active.startedMs) / 1000), reason: 'run_end' };
    const save = fin.verified || fin.durationSec >= cfg.minValidChaseSec;
    state = 'idle'; active = null;
    if (save) { totalSaved += 1; return { action: 'save', clip: fin }; }
    totalDiscarded += 1; return { action: 'discard', clip: fin };
  }

  return {
    noteEvent, tick, finalizeNow,
    setCategory: (cat, val) => { if (Object.prototype.hasOwnProperty.call(categories, cat)) categories[cat] = Boolean(val); },
    getCategories: () => ({ ...categories }),
    getState: () => ({ state, active: active ? { ...active } : null, totalSaved, totalDiscarded, categories: { ...categories } }),
  };
}

function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const m of ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

export function createAutoClipRecorder(sourceCanvas, { config = null, isManualRecording = () => false, getAudioTrack = null, onStatusChange = null, onToast = null } = {}) {
  const cfg = resolveAutoClipConfig(config);
  const sm = createAutoClipStateMachine(config);
  let enabled = cfg.enabledByDefault, overlayMode = cfg.overlayMode;
  let compCanvas = null, compCtx = null, stream = null, activeRec = null, chunks = [], pendingSave = false, pendingMeta = null;
  let wakeLock = null, capTitle = '', capSub = '', capTimer = 0;

  function setCaption(title, sub = '', durSec = 3.8) {
    capTitle = redact(String(title || '')).slice(0, 72);
    capSub = redact(String(sub || '')).slice(0, 96);
    capTimer = durSec;
  }

  async function requestWakeLock() {
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request || !enabled) return;
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* optional */ }
  }
  async function releaseWakeLock() {
    if (!wakeLock) return;
    try { await wakeLock.release(); } catch { /* ignore */ }
    wakeLock = null;
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && enabled) requestWakeLock(); });
  }

  function ensureComposite() {
    if (!sourceCanvas || typeof document === 'undefined') return null;
    if (!compCanvas) { compCanvas = document.createElement('canvas'); compCtx = compCanvas.getContext('2d'); }
    const w = Math.max(320, sourceCanvas.width || 640), h = Math.max(180, sourceCanvas.height || 360);
    if (compCanvas.width !== w || compCanvas.height !== h) { compCanvas.width = w; compCanvas.height = h; }
    if (!stream && typeof compCanvas.captureStream === 'function') stream = compCanvas.captureStream(cfg.fps);
    if (stream && typeof getAudioTrack === 'function') {
      const trk = getAudioTrack();
      if (trk && typeof stream.getAudioTracks === 'function' && !stream.getAudioTracks().includes(trk)) { try { stream.addTrack(trk); } catch { /* ignore */ } }
    }
    return stream;
  }

  function drawComposite(rawDt, { timeInfo = null, bots = [], botLog = null, activeSubtitle = null } = {}) {
    if (capTimer > 0) capTimer = Math.max(0, capTimer - rawDt);
    if (!activeRec || activeRec.state !== 'recording') return;
    if (!ensureComposite() || !compCtx) return;
    const w = compCanvas.width, h = compCanvas.height;
    compCtx.drawImage(sourceCanvas, 0, 0, w, h);
    if (overlayMode === 'raw') return;

    const day = Number(timeInfo?.day ?? 1), hh = String(Math.floor(Number(timeInfo?.hour ?? 8))).padStart(2, '0'), mm = String(Math.floor(Number(timeInfo?.minute ?? 0))).padStart(2, '0');
    const clockStr = `Day ${day} · ${hh}:${mm}`, fs = Math.max(12, Math.round(h * 0.025));
    compCtx.save();
    compCtx.font = `700 ${fs}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;

    const tw = compCtx.measureText(clockStr).width, pillW = Math.round(tw + 22), pillH = Math.round(fs + 12);
    compCtx.fillStyle = 'rgba(10,14,24,0.78)';
    compCtx.beginPath(); if (compCtx.roundRect) compCtx.roundRect(12, 10, pillW, pillH, pillH * 0.5); else compCtx.rect(12, 10, pillW, pillH); compCtx.fill();
    compCtx.fillStyle = '#f4f7fc'; compCtx.textAlign = 'left'; compCtx.textBaseline = 'middle';
    compCtx.fillText(clockStr, 23, 10 + pillH * 0.5);

    const rows = buildCastStripRows({ bots, botLog });
    let rx = w - 12;
    const cFs = Math.max(11, Math.round(h * 0.021));
    compCtx.font = `700 ${cFs}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const r = rows[i];
      const lbl = r.status === 'alive' ? `${r.name} ${r.weaponIcon}${r.kills}` : `${r.name} ${r.statusTag}`;
      const cw = Math.round(compCtx.measureText(lbl).width + 20);
      rx -= cw; if (rx < pillW + 20) break;
      compCtx.fillStyle = r.status === 'dead' ? 'rgba(20,24,32,0.58)' : 'rgba(10,14,24,0.8)';
      compCtx.fillRect(rx, 10, cw, pillH);
      compCtx.fillStyle = r.color; compCtx.fillRect(rx, 10, 4, pillH);
      compCtx.fillStyle = r.status === 'dead' ? '#a0aec0' : '#f7fafc';
      compCtx.fillText(lbl, rx + 9, 10 + pillH * 0.5);
      if (r.status === 'alive') {
        compCtx.fillStyle = r.hpPct <= 30 ? '#fc8181' : (r.hpPct <= 60 ? '#f6e05e' : '#68d391');
        compCtx.fillRect(rx + 4, 10 + pillH - 3, Math.round(((cw - 4) * r.hpPct) / 100), 3);
      }
      rx -= 6;
    }

    if (activeSubtitle && activeSubtitle.text) {
      const sTitle = activeSubtitle.listenerName ? `${activeSubtitle.speakerName} → ${activeSubtitle.listenerName}` : activeSubtitle.speakerName;
      const tFs = Math.max(12, Math.round(h * 0.024)), mFs = Math.max(14, Math.round(h * 0.03));
      compCtx.font = `700 ${mFs}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;
      const bw = Math.min(w - 36, Math.max(compCtx.measureText(activeSubtitle.text).width + 36, 240));
      const bh = Math.round(tFs + mFs + 24), bx = Math.round((w - bw) * 0.5), by = h - bh - 16;
      compCtx.fillStyle = 'rgba(8,12,20,0.88)'; compCtx.fillRect(bx, by, bw, bh);
      compCtx.fillStyle = activeSubtitle.color || '#90cdf4'; compCtx.fillRect(bx, by, 5, bh);
      compCtx.font = `800 ${tFs}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;
      compCtx.fillStyle = activeSubtitle.color || '#90cdf4'; compCtx.textBaseline = 'top';
      compCtx.fillText(`${sTitle.toUpperCase()}${activeSubtitle.pill ? `  [${activeSubtitle.pill.text}]` : ''}`, bx + 14, by + 7, bw - 22);
      compCtx.font = `600 ${mFs}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;
      compCtx.fillStyle = '#ffffff';
      compCtx.fillText(activeSubtitle.text, bx + 14, by + 10 + tFs, bw - 22);
    } else if (capTimer > 0 && (capTitle || capSub)) {
      compCtx.globalAlpha = Math.max(0, Math.min(1, capTimer < 0.7 ? capTimer / 0.7 : 1));
      const tFs = Math.max(13, Math.round(h * 0.026)), sFs = Math.max(11, Math.round(h * 0.021));
      compCtx.font = `800 ${tFs}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;
      const bw = Math.min(w - 32, Math.max(compCtx.measureText(capTitle).width, compCtx.measureText(capSub).width) + 28);
      const bh = capSub ? Math.round(tFs + sFs + 20) : Math.round(tFs + 16), bx = 18, by = h - bh - 18;
      compCtx.fillStyle = 'rgba(10,14,24,0.8)'; compCtx.fillRect(bx, by, bw, bh);
      compCtx.fillStyle = '#f6e05e'; compCtx.fillRect(bx, by, 4, bh);
      compCtx.fillStyle = '#fefcbf'; compCtx.textBaseline = 'top'; compCtx.fillText(capTitle, bx + 12, by + 7, bw - 20);
      if (capSub) { compCtx.font = `600 ${sFs}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`; compCtx.fillStyle = '#edf2f7'; compCtx.fillText(capSub, bx + 12, by + 9 + tFs, bw - 20); }
    }
    compCtx.restore();
  }

  function triggerDownload(blob, meta, mime) {
    if (!blob || !blob.size || typeof document === 'undefined') return;
    const ext = String(mime || blob.type || '').toLowerCase().includes('mp4') ? 'mp4' : 'webm';
    const fname = buildClipFilename({ day: meta?.day, hour: meta?.hour, minute: meta?.minute, kind: meta?.kind, tag: meta?.tag, tier: tierForClipKind(meta?.kind), ext });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = fname; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2500);
    if (onToast) onToast(`📹 Saved ${fname} (${Math.round(meta?.durationSec || 1)}s)`);
  }

  function startMedia(clip) {
    if (activeRec && activeRec.state === 'recording') return;
    const mime = pickMime(), strm = ensureComposite();
    if (mime === null || !strm) return;
    try {
      chunks = []; pendingSave = false; pendingMeta = clip;
      const rec = mime ? new MediaRecorder(strm, { mimeType: mime, videoBitsPerSecond: cfg.videoBitsPerSecond }) : new MediaRecorder(strm);
      activeRec = rec;
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      rec.onstop = () => {
        const copy = chunks.slice(), meta = pendingMeta, save = pendingSave;
        chunks = []; activeRec = null; pendingMeta = null; pendingSave = false;
        if (save && copy.length) triggerDownload(new Blob(copy, { type: mime || 'video/webm' }), meta, mime);
        if (onStatusChange) onStatusChange(getStatus());
      };
      rec.start(500);
      if (clip?.label) setCaption(clip.label, '', 3.5);
      if (onStatusChange) onStatusChange(getStatus());
    } catch { activeRec = null; }
  }

  function stopMedia(save, clip) {
    pendingSave = Boolean(save);
    if (clip) pendingMeta = clip;
    if (activeRec && activeRec.state === 'recording') { try { activeRec.stop(); } catch { activeRec = null; } }
    if (onStatusChange) onStatusChange(getStatus());
  }

  function applyResult(res) {
    if (res.action === 'start') startMedia(res.clip);
    else if (res.action === 'extend' && res.clip) { pendingMeta = res.clip; if (res.clip.label) setCaption(res.clip.label, '', 3.5); }
    else if (res.action === 'save') stopMedia(true, res.clip);
    else if (res.action === 'discard') stopMedia(false, res.clip);
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    if (enabled) { requestWakeLock(); if (onToast) onToast('📹 Auto-Clip ON (Wake Lock active — allow multiple downloads if Chrome asks)'); }
    else { releaseWakeLock(); applyResult(sm.finalizeNow(performance.now())); }
    if (onStatusChange) onStatusChange(getStatus());
    return enabled;
  }

  function getStatus() {
    const s = sm.getState();
    return { enabled, overlayMode, categories: s.categories, includeLoot: s.categories.loot, recording: Boolean(activeRec && activeRec.state === 'recording'), state: s.state, kind: s.active?.kind || null, label: s.active?.label || '', saved: s.totalSaved, discarded: s.totalDiscarded };
  }

  return {
    setEnabled, toggle: () => setEnabled(!enabled), isEnabled: () => enabled,
    setOverlayMode: (m) => { overlayMode = m === 'raw' ? 'raw' : 'broadcast'; if (onStatusChange) onStatusChange(getStatus()); },
    toggleOverlayMode: () => { overlayMode = overlayMode === 'raw' ? 'broadcast' : 'raw'; if (onStatusChange) onStatusChange(getStatus()); return overlayMode; },
    isRecordingRaw: () => Boolean(activeRec && activeRec.state === 'recording' && overlayMode === 'raw'),
    setCategory: (cat, v) => { sm.setCategory(cat, v); if (onStatusChange) onStatusChange(getStatus()); },
    setIncludeLoot: (v) => { sm.setCategory('loot', v); if (onStatusChange) onStatusChange(getStatus()); },
    getIncludeLoot: () => sm.getCategories().loot,
    setCaption,
    noteEvent: (kind, opts = {}) => { if (!enabled || isManualRecording()) return; applyResult(sm.noteEvent(kind, opts)); },
    update: (rawDt, opts = {}) => { applyResult(sm.tick({ ...opts, enabled, manualRecording: isManualRecording() })); drawComposite(rawDt, opts); },
    finalizeOnRunEnd: (nowMs = performance.now()) => applyResult(sm.finalizeNow(nowMs)),
    getStatus,
    dispose: () => { releaseWakeLock(); stopMedia(false, null); },
  };
}
