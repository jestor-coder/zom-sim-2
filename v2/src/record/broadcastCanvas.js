// === BROADCAST_CANVAS ===
// Shared 2D Broadcast Compositor used by BOTH Auto-Clip Highlights AND Manual 🔴 Broadcast Rec!
// Burns the exact 4-corner YouTube broadcast layout onto video frames (zero clutter, zero top-right tabs):
// - Top-Left: ● REC · DAY N · HH:MM + Horde countdown (+ 3 tiny off-screen survivor pills in single-bot view)
// - Bottom-Left: Smart Corner Monitor (Team Cast Monitor in Overview, Single-Survivor Monitor in Follow/Story)
// - Bottom-Center-Right: Broadcast Subtitle Bar (strictly offset past bottom-left monitor -> 0 overlap!)
// - Bottom-Right: Fading kill/drama event pill.
// Never touches protected recorder.js / mp4Remux.js / mp4Duration.js.

import { redact } from '../ai/aiStats.js';
import { computeHordeCountdown, buildCastStripRows, buildSingleBotMonitorData } from '../ui/castStrip.js';
import { fixRecordedVideoBlob } from './videoFixer.js';
import { drawRecordBubbles } from './recordBubbleOverlay.js';

function roundRectFill(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

export function buildManualRecFilename({ day = 1, hour = 8, minute = 0, tag = 'broadcast', ext = 'webm', apiKeys = '' } = {}) {
  const dd = String(Math.max(1, Math.floor(Number(day) || 1))).padStart(2, '0');
  const hh = String(Math.max(0, Math.floor(Number(hour) || 0))).padStart(2, '0');
  const mm = String(Math.max(0, Math.floor(Number(minute) || 0))).padStart(2, '0');
  const clean = redact(String(tag || 'broadcast'), apiKeys).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 22) || 'broadcast';
  return `REC-D${dd}-${hh}${mm}-${clean}.${ext}`;
}

export function drawBroadcastFrame(ctx, sourceCanvas, {
  timeInfo = null, bots = [], botManager = null, socialSystem = null, aiSettings = null,
  followedBot = null, placeName = '', activeSubtitle = null, radioBanner = null, eventToast = '', config = null, overlayMode = 'broadcast',
} = {}) {
  if (!ctx || !sourceCanvas) return;
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  const bOpts = arguments[2] || {};
  const drawBubblesLast = (obs) => { const k = ctx.canvas.width / (bOpts.viewW || ctx.canvas.width); drawRecordBubbles(ctx, { ...bOpts, hudObstacles: obs.map((o) => ({ x: o[0] / k, y: o[1] / k, w: o[2] / k, h: o[3] / k })) }); };
  if (overlayMode === 'raw') { drawBubblesLast([]); return; }
  const obs = []; // overlay rects (canvas px) that bubbles must avoid

  const sc = Math.max(0.75, Math.min(1.45, h / 540));
  const pad = Math.round(14 * sc);
  const fontBase = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';
  ctx.save();

  // 1. TOP-LEFT: REC + DAY · HH:MM + HORDE COUNTDOWN
  const day = Number(timeInfo?.day ?? 1);
  const hh = String(Math.floor(Number(timeInfo?.hour ?? 8))).padStart(2, '0');
  const mm = String(Math.floor(Number(timeInfo?.minute ?? 0))).padStart(2, '0');
  const plc = String(placeName || '').trim().toUpperCase().slice(0, 18);
  const clockStr = `DAY ${day} · ${hh}:${mm}${plc ? ` · ${plc}` : ''}`;
  const cd = computeHordeCountdown(timeInfo, config);
  const topFs = Math.round(14 * sc), tagFs = Math.round(11 * sc), topH = Math.round(32 * sc);

  ctx.font = `800 ${topFs}px ${fontBase}`;
  const clkW = ctx.measureText(clockStr).width;
  ctx.font = `800 ${tagFs}px ${fontBase}`;
  const cdW = ctx.measureText(cd.text).width + Math.round(14 * sc);
  const topW = Math.round(clkW + cdW + 46 * sc);

  ctx.fillStyle = 'rgba(10,15,24,0.84)';
  roundRectFill(ctx, pad, pad, topW, topH, Math.round(9 * sc));
  obs.push([pad, pad, topW, topH]);
  ctx.fillStyle = '#fc8181';
  ctx.beginPath(); ctx.arc(pad + Math.round(14 * sc), pad + topH * 0.5, Math.round(4.5 * sc), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f7fafc'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.font = `800 ${topFs}px ${fontBase}`;
  ctx.fillText(clockStr, pad + Math.round(25 * sc), pad + topH * 0.5);

  const cdX = pad + Math.round(34 * sc + clkW);
  ctx.fillStyle = cd.tone === 'danger' ? 'rgba(229,62,62,0.34)' : (cd.tone === 'good' ? 'rgba(72,187,120,0.28)' : 'rgba(236,201,75,0.24)');
  roundRectFill(ctx, cdX, pad + Math.round(5 * sc), cdW, topH - Math.round(10 * sc), Math.round(6 * sc));
  ctx.fillStyle = cd.tone === 'danger' ? '#fed7d7' : (cd.tone === 'good' ? '#c6f6d5' : '#fefcbf');
  ctx.font = `800 ${tagFs}px ${fontBase}`;
  ctx.fillText(cd.text, cdX + Math.round(7 * sc), pad + topH * 0.5);

  // Off-screen survivor mini pills under top-left clock when following a single bot
  const castRows = buildCastStripRows({ bots, botLog: botManager?.botLog, config });
  if (followedBot && castRows.length > 1) {
    let oy = pad + topH + Math.round(7 * sc);
    const oFs = Math.round(11 * sc), oH = Math.round(21 * sc);
    ctx.font = `700 ${oFs}px ${fontBase}`;
    for (const r of castRows) {
      if (r.id === followedBot.id) continue;
      const lbl = r.status === 'alive' ? `${r.name} ${r.hpPct}%` : `${r.name} ${r.statusTag}`;
      const ow = Math.round(ctx.measureText(lbl).width + 26 * sc);
      ctx.fillStyle = 'rgba(10,15,24,0.78)';
      roundRectFill(ctx, pad, oy, ow, oH, Math.round(10 * sc));
      obs.push([pad, oy, ow, oH]);
      ctx.fillStyle = r.status === 'dead' ? '#fc8181' : r.color;
      ctx.beginPath(); ctx.arc(pad + Math.round(10 * sc), oy + oH * 0.5, Math.round(3.8 * sc), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = r.status === 'dead' ? '#a0aec0' : '#edf2f7';
      ctx.fillText(lbl, pad + Math.round(18 * sc), oy + oH * 0.5);
      oy += oH + Math.round(4 * sc);
    }
  }

  // 2. BOTTOM-LEFT: SMART MONITOR (SINGLE-SURVIVOR OR TEAM CAST)
  let monRightX = pad;
  if (followedBot) {
    const sd = buildSingleBotMonitorData({ bot: followedBot, bots, botManager, socialSystem, aiSettings, currentDay: day, config });
    if (sd) {
      const extraBars = Math.max(0, (sd.bars?.length || 5) - 5);
      const mw = Math.round(228 * sc), mh = Math.round(((sd.thought ? 174 : 156) + extraBars * 14 + 12) * sc); // L3.20.38: +12 for model name
      const mx = pad, my = h - pad - mh;
      monRightX = mx + mw + Math.round(12 * sc);
      ctx.fillStyle = 'rgba(10,15,24,0.88)'; roundRectFill(ctx, mx, my, mw, mh, Math.round(10 * sc));
      obs.push([mx, my, mw, mh]);
      ctx.fillStyle = sd.color; ctx.fillRect(mx, my + Math.round(6 * sc), Math.round(4 * sc), mh - Math.round(12 * sc));

      ctx.font = `900 ${Math.round(13.5 * sc)}px ${fontBase}`; ctx.fillStyle = sd.color; ctx.textBaseline = 'top';
      ctx.fillText(sd.name.toUpperCase(), mx + Math.round(12 * sc), my + Math.round(9 * sc), mw - Math.round(78 * sc));
      ctx.font = `800 ${Math.round(10.5 * sc)}px ${fontBase}`; ctx.fillStyle = '#fefcbf'; ctx.textAlign = 'right';
      ctx.fillText(`💀 ${sd.kills} KILLS`, mx + mw - Math.round(10 * sc), my + Math.round(11 * sc));
      ctx.textAlign = 'left';
      ctx.font = `700 ${Math.round(9.5 * sc)}px ${fontBase}`; ctx.fillStyle = '#a0aec0';
      ctx.fillText(sd.modelBadge === 'BOT' ? 'no AI (fallback)' : sd.modelBadge, mx + Math.round(12 * sc), my + Math.round(26 * sc), mw - Math.round(24 * sc));

      let by = my + Math.round(44 * sc);
      const barX = mx + Math.round(52 * sc), barW = mw - Math.round(92 * sc), barH = Math.round(6 * sc);
      ctx.font = `700 ${Math.round(10 * sc)}px ${fontBase}`;
      for (const br of sd.bars) {
        ctx.fillStyle = '#cbd5e0'; ctx.fillText(br.label, mx + Math.round(12 * sc), by - Math.round(2 * sc));
        ctx.fillStyle = 'rgba(255,255,255,0.16)'; roundRectFill(ctx, barX, by + Math.round(1 * sc), barW, barH, Math.round(3 * sc));
        ctx.fillStyle = br.color; roundRectFill(ctx, barX, by + Math.round(1 * sc), Math.round((barW * br.pct) / 100), barH, Math.round(3 * sc));
        ctx.fillStyle = '#edf2f7'; ctx.textAlign = 'right';
        ctx.fillText(`${br.pct}%`, mx + mw - Math.round(10 * sc), by - Math.round(2 * sc));
        ctx.textAlign = 'left';
        by += Math.round(14 * sc);
      }

      ctx.font = `700 ${Math.round(11 * sc)}px ${fontBase}`; ctx.fillStyle = '#f7fafc';
      ctx.fillText(`🎯 ${sd.goalLabel}`, mx + Math.round(12 * sc), by + Math.round(2 * sc), mw - Math.round(20 * sc));
      by += Math.round(16 * sc);
      if (sd.thought) {
        ctx.font = `italic 600 ${Math.round(10.5 * sc)}px ${fontBase}`; ctx.fillStyle = '#90cdf4';
        ctx.fillText(`"${sd.thought}"`, mx + Math.round(12 * sc), by, mw - Math.round(20 * sc));
        by += Math.round(16 * sc);
      }
      ctx.font = `700 ${Math.round(10.5 * sc)}px ${fontBase}`; ctx.fillStyle = '#e2e8f0';
      const bondStr = sd.bonds.map((b) => `${b.icon}${b.name} ${b.trust > 0 ? `+${b.trust}` : b.trust}`).join(' · ');
      ctx.fillText(`${sd.gear.join(' ')}${bondStr ? `  |  ${bondStr}` : ''}`, mx + Math.round(12 * sc), my + mh - Math.round(19 * sc), mw - Math.round(20 * sc));
    }
  } else if (castRows.length) {
    const mw = Math.round(205 * sc), rowH = Math.round(28 * sc), mh = castRows.length * rowH + Math.round(12 * sc);
    const mx = pad, my = h - pad - mh;
    monRightX = mx + mw + Math.round(12 * sc);
    ctx.fillStyle = 'rgba(10,15,24,0.84)'; roundRectFill(ctx, mx, my, mw, mh, Math.round(10 * sc));
    obs.push([mx, my, mw, mh]);
    castRows.forEach((r, idx) => {
      const ry = my + Math.round(6 * sc) + idx * rowH;
      ctx.fillStyle = r.color; ctx.fillRect(mx + Math.round(6 * sc), ry + Math.round(4 * sc), Math.round(3.5 * sc), rowH - Math.round(8 * sc));
      ctx.font = `800 ${Math.round(11 * sc)}px ${fontBase}`; ctx.fillStyle = r.status === 'dead' ? '#a0aec0' : '#f7fafc'; ctx.textBaseline = 'top';
      ctx.fillText(r.name.toUpperCase(), mx + Math.round(14 * sc), ry + Math.round(3 * sc), mw - Math.round(74 * sc));
      const bw = mw - Math.round(84 * sc);
      ctx.fillStyle = 'rgba(255,255,255,0.16)'; roundRectFill(ctx, mx + Math.round(14 * sc), ry + Math.round(18 * sc), bw, Math.round(4.5 * sc), 2);
      ctx.fillStyle = r.hpPct <= 30 ? '#fc8181' : (r.hpPct <= 60 ? '#f6e05e' : '#68d391');
      roundRectFill(ctx, mx + Math.round(14 * sc), ry + Math.round(18 * sc), Math.round((bw * r.hpPct) / 100), Math.round(4.5 * sc), 2);
      ctx.textAlign = 'right'; ctx.fillStyle = '#edf2f7';
      ctx.fillText(r.status === 'alive' ? `${r.weaponIcon} ${r.kills}` : r.statusTag, mx + mw - Math.round(9 * sc), ry + Math.round(7 * sc));
      ctx.textAlign = 'left';
    });
  }

  // 2b. TOP-CENTER: EMERGENCY RADIO BANNER (when active)
  if (radioBanner && radioBanner.text) {
    const rW = Math.min(w - pad * 2, Math.round(470 * sc)), rX = Math.round((w - rW) * 0.5), rY = pad + topH + Math.round(8 * sc);
    const rH = Math.round(48 * sc);
    ctx.fillStyle = 'rgba(12,16,24,0.92)'; roundRectFill(ctx, rX, rY, rW, rH, Math.round(9 * sc));
    obs.push([rX, rY, rW, rH]);
    ctx.fillStyle = '#f6e05e'; ctx.fillRect(rX, rY + Math.round(4 * sc), Math.round(5 * sc), rH - Math.round(8 * sc));
    ctx.font = `900 ${Math.round(10 * sc)}px ${fontBase}`; ctx.fillStyle = '#f6e05e'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(`📻 ${String(radioBanner.title || 'EMERGENCY RADIO').toUpperCase()}`, rX + Math.round(12 * sc), rY + Math.round(7 * sc), rW - Math.round(20 * sc));
    ctx.font = `700 ${Math.round(12 * sc)}px ${fontBase}`; ctx.fillStyle = '#ffffff';
    ctx.fillText(String(radioBanner.text), rX + Math.round(12 * sc), rY + Math.round(23 * sc), rW - Math.round(20 * sc));
  }

  // 3. BOTTOM-CENTER-RIGHT: BROADCAST SUBTITLE BAR (strictly clear of bottom-left monitor!)
  if (activeSubtitle && activeSubtitle.text) {
    const sTitle = activeSubtitle.listenerName ? `${activeSubtitle.speakerName} → ${activeSubtitle.listenerName}` : activeSubtitle.speakerName;
    const tFs = Math.round(11.5 * sc), mFs = Math.round(14 * sc);
    ctx.font = `700 ${mFs}px ${fontBase}`;
    const availW = Math.max(180, w - monRightX - pad);
    const bw = Math.min(availW, Math.max(Math.round(230 * sc), Math.round(ctx.measureText(activeSubtitle.text).width + 36 * sc)));
    const bh = Math.round(tFs + mFs + 22 * sc);
    const bx = Math.max(monRightX, Math.round((w - bw) * 0.5)), by = h - pad - bh;
    ctx.fillStyle = 'rgba(8,12,20,0.9)'; roundRectFill(ctx, bx, by, bw, bh, Math.round(9 * sc));
    obs.push([bx, by, bw, bh]);
    ctx.fillStyle = activeSubtitle.color || '#90cdf4'; ctx.fillRect(bx, by + Math.round(4 * sc), Math.round(4.5 * sc), bh - Math.round(8 * sc));
    ctx.font = `800 ${tFs}px ${fontBase}`; ctx.fillStyle = activeSubtitle.color || '#90cdf4'; ctx.textBaseline = 'top';
    ctx.fillText(`${sTitle.toUpperCase()}${activeSubtitle.pill ? `  [${activeSubtitle.pill.text}]` : ''}`, bx + Math.round(12 * sc), by + Math.round(7 * sc), bw - Math.round(20 * sc));
    ctx.font = `600 ${mFs}px ${fontBase}`; ctx.fillStyle = '#ffffff';
    ctx.fillText(activeSubtitle.text, bx + Math.round(12 * sc), by + Math.round(10 * sc) + tFs, bw - Math.round(20 * sc));
  } else if (eventToast) {
    // 4. BOTTOM-RIGHT: Fading event pill when subtitle is quiet
    const eFs = Math.round(12 * sc);
    ctx.font = `700 ${eFs}px ${fontBase}`;
    const ew = Math.min(w - monRightX - pad, Math.round(ctx.measureText(eventToast).width + 26 * sc));
    const eh = Math.round(30 * sc), ex = w - pad - ew, ey = h - pad - eh;
    ctx.fillStyle = 'rgba(10,15,24,0.86)'; roundRectFill(ctx, ex, ey, ew, eh, Math.round(9 * sc));
    obs.push([ex, ey, ew, eh]);
    ctx.fillStyle = '#fefcbf'; ctx.textBaseline = 'middle';
    ctx.fillText(eventToast, ex + Math.round(13 * sc), ey + eh * 0.5, ew - Math.round(20 * sc));
  }
  ctx.restore();
  drawBubblesLast(obs); // overhead chat bubbles on top, avoiding the broadcast overlay boxes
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

// === MANUAL 🔴 BROADCAST REC RECORDER (uses shared broadcast compositor, untouched recorder.js) ===
export function createManualBroadcastRecorder(sourceCanvas, { config = null, getAudioTrack = null, onClipSaved = null, onFinalizingChange = null, onStateChange = null, onToast = null, getTimeInfo = null } = {}) {
  const fps = Math.max(24, Math.min(60, Math.floor(Number(config?.autoClip?.fps ?? 30))));
  const frameGapMs = Math.max(14, Math.floor(1000 / fps) - 2);
  const bps = Math.max(2500000, Number(config?.autoClip?.videoBitsPerSecond ?? 10000000));
  let compCanvas = null, compCtx = null, stream = null, rec = null, chunks = [], startMs = 0, lastDrawMs = 0, metaTime = null, overlayMode = 'broadcast';
  let splitTimer = null, splitting = false; // auto-split: save a part every N min so a crash never loses the whole run

  function ensureStream() {
    if (!sourceCanvas || typeof document === 'undefined') return null;
    if (!compCanvas) { compCanvas = document.createElement('canvas'); compCtx = compCanvas.getContext('2d'); }
    const rawW = Math.max(320, sourceCanvas.width || 640), rawH = Math.max(180, sourceCanvas.height || 360);
    const maxW = Math.max(640, Number(config?.autoClip?.recordMaxWidth ?? 1920)), maxH = Math.max(360, Number(config?.autoClip?.recordMaxHeight ?? 1080));
    const sc = Math.min(1, maxW / rawW, maxH / rawH);
    const w = Math.max(320, Math.round((rawW * sc) / 2) * 2), h = Math.max(180, Math.round((rawH * sc) / 2) * 2);
    if (compCanvas.width !== w || compCanvas.height !== h) { compCanvas.width = w; compCanvas.height = h; }
    if (!stream && typeof compCanvas.captureStream === 'function') stream = compCanvas.captureStream(fps);
    if (stream && typeof getAudioTrack === 'function') {
      const trk = getAudioTrack();
      if (trk && typeof stream.getAudioTracks === 'function' && !stream.getAudioTracks().includes(trk)) { try { stream.addTrack(trk); } catch { /* ignore */ } }
    }
    return stream;
  }

  function start(timeInfo = null) {
    if (rec && rec.state === 'recording') return true;
    const strm = ensureStream();
    const hasAudio = Boolean(strm && typeof strm.getAudioTracks === 'function' && strm.getAudioTracks().length > 0);
    const mime = pickMime(hasAudio);
    if (mime === null || !strm) { if (onToast) onToast('Broadcast recording not supported in this browser.'); return false; }
    try {
      const myChunks = []; chunks = myChunks; startMs = performance.now(); metaTime = timeInfo || { day: 1, hour: 8, minute: 0 };
      const mr = mime ? new MediaRecorder(strm, { mimeType: mime, videoBitsPerSecond: bps }) : new MediaRecorder(strm);
      rec = mr;
      mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) myChunks.push(e.data); };
      mr.onerror = () => { chunks = []; rec = null; if (onFinalizingChange) onFinalizingChange(-1); if (onStateChange) onStateChange(false); };
      mr.onstop = async () => {
        const partStartMs = mr._startMs || startMs, tInfo = mr._meta || metaTime;
        const copy = myChunks.slice(), elapsedMs = Math.max(500, performance.now() - partStartMs), durSec = Math.max(1, Math.round(elapsedMs / 1000));
        if (rec === mr) { chunks = []; rec = null; }
        const wasSplit = mr._split === true;
        if (copy.length && typeof document !== 'undefined') {
          const rawBlob = new Blob(copy, { type: mime || 'video/webm' });
          const fixed = await fixRecordedVideoBlob(rawBlob, elapsedMs, mime || rawBlob.type);
          const blob = fixed.blob, finalMime = fixed.mimeType || mime || blob.type;
          const ext = String(finalMime).toLowerCase().includes('mp4') ? 'mp4' : 'webm';
          const fname = buildManualRecFilename({ day: tInfo?.day, hour: tInfo?.hour, minute: tInfo?.minute, tag: `${overlayMode === 'raw' ? 'raw' : 'broadcast'}-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}`, ext }); // L3.20.23: unique name so Chrome doesn't ask 'download again?'
          if (onClipSaved) onClipSaved({ filename: fname, source: 'manual', kind: 'broadcast', tier: 'REC', day: tInfo?.day || 1, stamp: `D${tInfo?.day || 1}`, durationSec: durSec, blob });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a'); a.href = url; a.download = fname; a.style.display = 'none';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 15000);
          if (onToast) onToast(`🔴 Saved ${fname} (${durSec}s${fixed.fixed ? ', seekable' : ''})`);
        }
        if (wasSplit) return;
        if (onFinalizingChange) onFinalizingChange(-1);
        if (onStateChange) onStateChange(false);
      };
      mr._startMs = startMs; mr._meta = metaTime;
      mr.start(1000);
      if (onStateChange) onStateChange(true);
      if (onToast) onToast(splitting ? '🔴 Next part recording' : '🔴 Broadcast Recording started (stats & chat included)');
      splitting = false;
      const splitMin = Number(config?.autoClip?.broadcastSplitMin ?? 10);
      if (splitTimer) clearTimeout(splitTimer);
      splitTimer = splitMin > 0 ? setTimeout(() => { if (rec === mr && mr.state === 'recording') { mr._split = true; splitting = true; try { mr.stop(); } catch { /* ignore */ } rec = null; if (!start(typeof getTimeInfo === 'function' ? getTimeInfo() : metaTime) && onStateChange) onStateChange(false); } }, splitMin * 60000) : null;
      return true;
    } catch { rec = null; return false; }
  }

  function stop() {
    if (splitTimer) { clearTimeout(splitTimer); splitTimer = null; }
    if (rec && rec.state === 'recording') { if (onFinalizingChange) onFinalizingChange(1); try { rec.stop(); } catch { rec = null; if (onFinalizingChange) onFinalizingChange(-1); } }
  }

  return {
    start, stop,
    toggle: (timeInfo) => ((rec && rec.state === 'recording') ? (stop(), false) : start(timeInfo)),
    isRecording: () => Boolean(rec && rec.state === 'recording'),
    isRecordingRaw: () => Boolean(rec && rec.state === 'recording' && overlayMode === 'raw'),
    setOverlayMode: (m) => { overlayMode = m === 'raw' ? 'raw' : 'broadcast'; },
    getElapsedLabel: () => {
      if (!rec || rec.state !== 'recording') return '00:00';
      const s = Math.max(0, Math.floor((performance.now() - startMs) / 1000));
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    },
    drawFrame: (opts = {}) => { if (!rec || rec.state !== 'recording') return; const t = performance.now(); if ((t - lastDrawMs) < frameGapMs * 0.5) return; lastDrawMs = t; if (ensureStream() && compCtx) drawBroadcastFrame(compCtx, sourceCanvas, { config, ...opts, overlayMode }); },
    dispose: () => stop(),
  };
}
