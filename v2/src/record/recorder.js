// === RECORDER ===
// Canvas 30 fps video recorder preferring MP4 (avc1), falling back to seekable WebM
// patched via webmDuration.js. Includes an in-page preview modal with seek bar + download,
// graceful no-MediaRecorder message, and the WC-17 3-second automated self-test.

import { patchWebmDuration } from './webmDuration.js';

const PREFERRED_MIMES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  // Android/desktop Chrome writes fragmented MP4 that phone galleries cut short,
  // so use duration-patched WebM there; iPhone/iPad keep MP4 (Photos can't play WebM).
  const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent);
  const order = isApple ? PREFERRED_MIMES : [...PREFERRED_MIMES.filter((m) => m.includes('webm')), ...PREFERRED_MIMES.filter((m) => m.includes('mp4'))];
  for (const m of order) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function createRecorder(canvas, rootElement, options = {}) {
  const fps = Number(options.fps) || 30;
  const version = options.version || 'v2.L1.0';
  const onStateChange = options.onStateChange || null;

  let mediaRecorder = null;
  let activeStream = null;
  let chunks = [];
  let startTs = 0;
  let recording = false;
  let chosenMime = '';
  let previewUrl = null;

  // === PREVIEW_MODAL ===
  const modal = document.createElement('div');
  modal.className = 'rec-modal';
  modal.hidden = true;

  const card = document.createElement('div');
  card.className = 'rec-card';

  const head = document.createElement('div');
  head.className = 'rec-head';
  const titleEl = document.createElement('span');
  titleEl.className = 'rec-title';
  titleEl.textContent = 'Recording Preview';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'hud-btn';
  closeBtn.textContent = 'Close';
  head.append(titleEl, closeBtn);

  const videoEl = document.createElement('video');
  videoEl.className = 'rec-video';
  videoEl.controls = true;
  videoEl.playsInline = true;
  videoEl.preload = 'metadata';

  const metaEl = document.createElement('div');
  metaEl.className = 'rec-meta';

  const actions = document.createElement('div');
  actions.className = 'rec-actions';
  const dlLink = document.createElement('a');
  dlLink.className = 'hud-btn is-active rec-dl';
  dlLink.textContent = 'Download clip';
  actions.appendChild(dlLink);

  card.append(head, videoEl, metaEl, actions);
  modal.appendChild(card);
  rootElement.appendChild(modal);

  // Toast notice for unsupported MediaRecorder or short status messages
  const toast = document.createElement('div');
  toast.className = 'rec-toast';
  toast.hidden = true;
  rootElement.appendChild(toast);
  let toastTimer = null;

  function showToast(msg, ms = 3500) {
    toast.textContent = msg;
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, ms);
  }

  function closePreview() {
    modal.hidden = true;
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
  }
  closeBtn.addEventListener('click', closePreview);

  function isSupported() {
    return typeof MediaRecorder !== 'undefined' && Boolean(canvas && typeof canvas.captureStream === 'function');
  }

  function showPreview(blob, elapsedMs, mimeType) {
    closePreview();
    previewUrl = URL.createObjectURL(blob);
    videoEl.src = previewUrl;
    const isMp4 = String(mimeType || blob.type || '').toLowerCase().includes('mp4');
    const ext = isMp4 ? 'mp4' : 'webm';
    dlLink.href = previewUrl;
    dlLink.download = `zombie-sim-${version}.${ext}`;
    const kb = Math.round(blob.size / 1024);
    metaEl.textContent = `Duration: ${(elapsedMs / 1000).toFixed(2)}s · ${ext.toUpperCase()} · ${kb} KB`;
    videoEl.onloadedmetadata = () => {
      const d = Number.isFinite(videoEl.duration) ? `${videoEl.duration.toFixed(2)}s` : `${(elapsedMs / 1000).toFixed(2)}s`;
      metaEl.textContent = `Duration: ${d} · ${ext.toUpperCase()} · ${kb} KB · Seek ready`;
    };
    modal.hidden = false;
  }

  function recordBlobInternal(durationLimitMs = null) {
    return new Promise((resolve, reject) => {
      if (!isSupported()) {
        reject(new Error('MediaRecorder or canvas.captureStream is not supported in this browser.'));
        return;
      }
      chosenMime = pickMimeType() || '';
      activeStream = canvas.captureStream(fps);
      chunks = [];
      startTs = performance.now();

      try {
        mediaRecorder = chosenMime
          ? new MediaRecorder(activeStream, { mimeType: chosenMime, videoBitsPerSecond: 3500000 })
          : new MediaRecorder(activeStream);
      } catch (err) {
        activeStream.getTracks().forEach((t) => t.stop());
        activeStream = null;
        reject(err);
        return;
      }

      recording = true;
      if (onStateChange) onStateChange({ recording: true, elapsedSec: 0 });

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      mediaRecorder.onerror = (ev) => {
        recording = false;
        if (onStateChange) onStateChange({ recording: false, elapsedSec: 0 });
        reject(ev.error || new Error('MediaRecorder error'));
      };

      mediaRecorder.onstop = async () => {
        const elapsedMs = Math.max(100, performance.now() - startTs);
        recording = false;
        if (activeStream) {
          activeStream.getTracks().forEach((t) => t.stop());
          activeStream = null;
        }
        if (onStateChange) onStateChange({ recording: false, elapsedSec: elapsedMs / 1000 });

        const mime = mediaRecorder?.mimeType || chosenMime || 'video/webm';
        const rawBlob = new Blob(chunks, { type: mime });
        chunks = [];
        const finalBlob = mime.toLowerCase().includes('mp4')
          ? rawBlob
          : await patchWebmDuration(rawBlob, elapsedMs);
        resolve({ blob: finalBlob, elapsedMs, mimeType: finalBlob.type || mime });
      };

      mediaRecorder.start(250);
      if (Number.isFinite(durationLimitMs) && durationLimitMs > 0) {
        setTimeout(() => {
          if (mediaRecorder && mediaRecorder.state === 'recording') {
            mediaRecorder.stop();
          }
        }, durationLimitMs);
      }
    });
  }

  let activePromise = null;

  function start() {
    if (recording) return false;
    if (!isSupported()) {
      showToast('Recording unavailable: MediaRecorder is not supported on this browser.');
      return false;
    }
    activePromise = recordBlobInternal(null)
      .then(({ blob, elapsedMs, mimeType }) => {
        showPreview(blob, elapsedMs, mimeType);
      })
      .catch((err) => {
        showToast(`Record failed: ${err?.message || String(err)}`);
      })
      .finally(() => { activePromise = null; });
    return true;
  }

  function stop() {
    if (!recording || !mediaRecorder || mediaRecorder.state !== 'recording') return false;
    mediaRecorder.stop();
    return true;
  }

  function toggle() {
    return recording ? stop() : start();
  }

  // === WC-17 IN-GAME RECORDER SELF-TEST (3s clip, finite duration, working seek) ===
  async function runSelfTest(durationMs = 3000) {
    if (!isSupported()) {
      return { pass: false, details: 'MediaRecorder not supported in this browser' };
    }
    if (recording) {
      return { pass: false, details: 'Stop active recording before running WC-17' };
    }
    try {
      const { blob, elapsedMs, mimeType } = await recordBlobInternal(durationMs);
      if (!blob || blob.size === 0) {
        return { pass: false, details: 'Recorded clip is empty (0 bytes)' };
      }

      const url = URL.createObjectURL(blob);
      const probe = document.createElement('video');
      probe.muted = true;
      probe.playsInline = true;
      probe.preload = 'auto';

      const result = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ pass: false, details: 'Video metadata/seek timeout' }), 6000);
        probe.onerror = () => {
          clearTimeout(timer);
          resolve({ pass: false, details: 'Preview <video> decode error' });
        };
        probe.onloadedmetadata = () => {
          const dur = probe.duration;
          if (!Number.isFinite(dur) || dur <= 0.5) {
            clearTimeout(timer);
            resolve({ pass: false, details: `Non-finite or zero duration (${dur})` });
            return;
          }
          const targetSeek = Math.max(0.2, Math.min(dur - 0.1, dur * 0.5));
          probe.onseeked = () => {
            clearTimeout(timer);
            const seekErr = Math.abs(probe.currentTime - targetSeek);
            const ok = seekErr < 1.25 && probe.currentTime > 0.05;
            resolve({
              pass: ok,
              details: ok
                ? `${dur.toFixed(2)}s ${mimeType.split(';')[0]} (${Math.round(blob.size / 1024)} KB), seek->${probe.currentTime.toFixed(2)}s OK`
                : `Seek missed target (${probe.currentTime.toFixed(2)}s vs ${targetSeek.toFixed(2)}s)`,
            });
          };
          probe.currentTime = targetSeek;
        };
        probe.src = url;
        probe.load();
      });

      URL.revokeObjectURL(url);
      return result;
    } catch (err) {
      return { pass: false, details: `EXCEPTION: ${err?.message || String(err)}` };
    }
  }

  return {
    isSupported,
    isRecording: () => recording,
    getElapsedLabel: () => (recording ? formatClock((performance.now() - startTs) / 1000) : '00:00'),
    start,
    stop,
    toggle,
    runSelfTest,
    closePreview,
    dispose: () => {
      stop();
      closePreview();
      modal.remove();
      toast.remove();
    },
  };
}
