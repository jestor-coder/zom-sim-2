// === AUTO_CLIP_RECORDER ===
// Action-driven automatic highlight video recorder & downloader (separate from protected recorder.js).
// - Priority-prefixed chronological filenames: EPIC- / DRAMA- / CLIP- (or zom- when tier omitted).
// - Category toggles: fights (fights/chases/deaths), chats (chats/meetings), endgame (hordes/breach/heli), loot.
// - Overlay Style toggle: 'broadcast' (Cast Scoreboard Strip + TV Subtitles + Day pill + captions) vs 'raw' (3D + 3D bubbles).
// - Action-driven hold until scene finishes (+ tail, safety cap), seamless scene chaining, false-alarm discard, Wake Lock.

import { redact } from '../ai/aiStats.js';
import { drawBroadcastFrame } from './broadcastCanvas.js';
import { fixRecordedVideoBlob } from './videoFixer.js';

const PRIORITY = Object.freeze({ build: 1, loot: 1, chase: 2, chat: 3, meeting: 3, wave: 4, breach: 4, kill: 5, fight: 5, helicopter: 6, escape: 6, death: 7 });

export function tierForClipKind(kind) {
  const k = String(kind || '').toLowerCase();
  if (k === 'death' || k === 'helicopter' || k === 'escape' || k === 'wave' || k === 'betrayal' || k === 'savedlife') return 'EPIC';
  if (k === 'chat' || k === 'meeting' || k === 'breach') return 'DRAMA';
  return 'CLIP';
}

export function categoryForClipKind(kind) {
  const k = String(kind || '').toLowerCase();
  if (k === 'loot' || k === 'build') return 'loot';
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
    fps: Math.max(24, Math.min(60, Math.floor(Number(a.fps ?? 30)))),
    videoBitsPerSecond: Math.max(1500000, Number(a.videoBitsPerSecond ?? 10000000)),
    tailSec: Math.max(1.0, Number(a.tailSec ?? 2.0)),
    deathTailSec: Math.max(1.5, Number(a.deathTailSec ?? 3.0)),
    lootClipSec: Math.max(3.0, Number(a.lootClipSec ?? 5.5)),
    buildClipSec: Math.max(3.0, Number(a.buildClipSec ?? 6.0)),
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
    if (kind === 'build') return cfg.buildClipSec;
    return cfg.maxFightSec;
  }

  const tailFor = (kind) => (kind === 'death' || kind === 'helicopter' || kind === 'escape' ? cfg.deathTailSec : cfg.tailSec);

  function startScene(kind, { nowMs = 0, timeInfo = null, tag = '', label = '', verified = false } = {}) {
    const normKind = kind === 'kill' ? 'fight' : kind;
    active = {
      kind: normKind, priority: PRIORITY[normKind] || 2, startedMs: nowMs, tailUntilMs: 0, effectiveMaxSec: maxDurFor(normKind),
      minEndMs: kind === 'loot' ? nowMs + cfg.lootClipSec * 1000 : kind === 'build' ? nowMs + cfg.buildClipSec * 1000 : (kind === 'wave' || kind === 'breach' ? nowMs + cfg.waveHoldSec * 1000 : 0),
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
    if (kind === 'death' || kind === 'escape') {
      active.tailUntilMs = Math.max(active.tailUntilMs, nowMs + cfg.deathTailSec * 1000);
      active.effectiveMaxSec = Math.max(Number(active.effectiveMaxSec || 0), ((nowMs - active.startedMs) / 1000) + cfg.deathTailSec + 1.0);
    }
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
    const capSec = Math.max(maxDurFor(active.kind), Number(active.effectiveMaxSec || 0));
    if (elapsedSec >= capSec) {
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
    else if (active.kind === 'loot' || active.kind === 'build') stillGoing = nowMs < active.minEndMs;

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

function pickMime(hasAudio = false) {
  if (typeof MediaRecorder === 'undefined') return null;
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const list = hasAudio
    ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const m of list) if (MediaRecorder.isTypeSupported(m)) return m;
  return '';
}

export function createAutoClipRecorder(sourceCanvas, { config = null, isManualRecording = () => false, getAudioTrack = null, onClipSaved = null, onFinalizingChange = null, onStatusChange = null, onToast = null } = {}) {
  const cfg = resolveAutoClipConfig(config);
  const sm = createAutoClipStateMachine(config);
  let enabled = cfg.enabledByDefault, overlayMode = cfg.overlayMode;
  const frameGapMs = Math.max(14, Math.floor(1000 / cfg.fps) - 2);
  let compCanvas = null, compCtx = null, stream = null, activeRec = null, chunks = [], pendingSave = false, pendingMeta = null, lastDrawMs = 0;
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
    const rawW = Math.max(320, sourceCanvas.width || 640), rawH = Math.max(180, sourceCanvas.height || 360);
    const maxW = Math.max(640, Number(config?.autoClip?.recordMaxWidth ?? 1920)), maxH = Math.max(360, Number(config?.autoClip?.recordMaxHeight ?? 1080));
    const sc = Math.min(1, maxW / rawW, maxH / rawH);
    const w = Math.max(320, Math.round((rawW * sc) / 2) * 2), h = Math.max(180, Math.round((rawH * sc) / 2) * 2);
    if (compCanvas.width !== w || compCanvas.height !== h) { compCanvas.width = w; compCanvas.height = h; }
    if (!stream && typeof compCanvas.captureStream === 'function') stream = compCanvas.captureStream(cfg.fps);
    if (stream && typeof getAudioTrack === 'function') {
      const trk = getAudioTrack();
      if (trk && typeof stream.getAudioTracks === 'function' && !stream.getAudioTracks().includes(trk)) { try { stream.addTrack(trk); } catch { /* ignore */ } }
    }
    return stream;
  }

  function drawComposite(rawDt, opts = {}) {
    if (capTimer > 0) capTimer = Math.max(0, capTimer - rawDt);
    if (!activeRec || activeRec.state !== 'recording') return;
    const tNow = performance.now(); if ((tNow - lastDrawMs) < frameGapMs * 0.5) return; lastDrawMs = tNow;
    if (!ensureComposite() || !compCtx) return;
    const toast = opts.eventToast || (capTimer > 0 ? (capSub ? `${capTitle} · ${capSub}` : capTitle) : '');
    drawBroadcastFrame(compCtx, sourceCanvas, { ...opts, eventToast: toast, config, overlayMode });
  }

  function triggerDownload(blob, meta, mime) {
    if (!blob || !blob.size || typeof document === 'undefined') return;
    const ext = String(mime || blob.type || '').toLowerCase().includes('mp4') ? 'mp4' : 'webm';
    const tier = tierForClipKind(meta?.kind);
    const _n = new Date(), _hms = [_n.getHours(), _n.getMinutes(), _n.getSeconds()].map((v) => String(v).padStart(2, '0')).join('');
    const fname = buildClipFilename({ day: meta?.day, hour: meta?.hour, minute: meta?.minute, kind: meta?.kind, tag: meta?.tag, tier, ext }).replace(/\.(\w+)$/, `-${_hms}.$1`);
    if (onClipSaved) onClipSaved({ filename: fname, source: 'auto', kind: meta?.kind || 'clip', tier, day: meta?.day || 1, stamp: `D${meta?.day || 1}`, durationSec: Math.round(meta?.durationSec || 1), blob });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = fname; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 15000);
    if (onToast) onToast(`📹 Saved ${fname} (${Math.round(meta?.durationSec || 1)}s)`);
  }

  function startMedia(clip) {
    if (activeRec && activeRec.state === 'recording') return;
    const strm = ensureComposite();
    const hasAudio = Boolean(strm && typeof strm.getAudioTracks === 'function' && strm.getAudioTracks().length > 0);
    const mime = pickMime(hasAudio);
    if (mime === null || !strm) return;
    try {
      const recChunks = [], recStartMs = performance.now();
      const rec = mime ? new MediaRecorder(strm, { mimeType: mime, videoBitsPerSecond: cfg.videoBitsPerSecond }) : new MediaRecorder(strm);
      rec._save = false; rec._meta = clip; activeRec = rec;
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
      rec.onerror = () => { if (activeRec === rec) activeRec = null; if (onFinalizingChange) onFinalizingChange(-1); if (onStatusChange) onStatusChange(getStatus()); };
      rec.onstop = async () => {
        const copy = recChunks.slice(), meta = rec._meta, save = rec._save, elapsedMs = Math.max(500, performance.now() - recStartMs);
        if (activeRec === rec) activeRec = null;
        if (save && copy.length) {
          const rawBlob = new Blob(copy, { type: mime || 'video/webm' });
          const fixed = await fixRecordedVideoBlob(rawBlob, elapsedMs, mime || rawBlob.type);
          triggerDownload(fixed.blob, { ...meta, durationSec: Math.max(1, Math.round(elapsedMs / 1000)) }, fixed.mimeType || mime);
        }
        if (onFinalizingChange) onFinalizingChange(-1);
        if (onStatusChange) onStatusChange(getStatus());
      };
      rec.start(1000);
      if (clip?.label) setCaption(clip.label, '', 3.5);
      if (onStatusChange) onStatusChange(getStatus());
    } catch { activeRec = null; }
  }

  function stopMedia(save, clip) {
    const rec = activeRec;
    activeRec = null;
    if (rec && rec.state === 'recording') { rec._save = Boolean(save); if (clip) rec._meta = clip; if (onFinalizingChange) onFinalizingChange(1); try { rec.stop(); } catch { if (onFinalizingChange) onFinalizingChange(-1); } }
    if (onStatusChange) onStatusChange(getStatus());
  }

  function applyResult(res) {
    if (res.action === 'start') startMedia(res.clip);
    else if (res.action === 'extend' && res.clip) { if (activeRec) activeRec._meta = res.clip; if (res.clip.label) setCaption(res.clip.label, '', 3.5); }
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
