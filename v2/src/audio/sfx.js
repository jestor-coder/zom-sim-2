// === PROCEDURAL_SFX ===
// Zero-asset Web Audio API synthesizer for combat, danger, radio, trust, hordes, and helicopter.
// Lazy-initializes on first user interaction; safe no-op in Node/headless environments.
// Exposes getAudioTrack() via MediaStreamAudioDestinationNode so Auto-Clip can record SFX too.

export function resolveCinemaConfig(config = null) {
  const c = config?.cinema || {};
  return {
    sfxEnabled: c.sfxEnabled !== false,
    sfxVolume: Math.max(0, Math.min(1, Number(c.sfxVolume ?? 0.45))),
    slowMoEnabled: c.slowMoEnabled !== false,
    slowMoScale: Math.max(0.15, Math.min(0.8, Number(c.slowMoScale ?? 0.35))),
    slowMoSec: Math.max(0.3, Math.min(3.0, Number(c.slowMoSec ?? 1.25))),
  };
}

export function createSfxEngine(config = null) {
  const cfg = resolveCinemaConfig(config);
  let muted = !cfg.sfxEnabled;
  let ctx = null, masterGain = null, streamDest = null, noiseBuf = null;
  const lastPlayedMs = new Map();

  function getAudioCtor() {
    if (typeof globalThis === 'undefined') return null;
    return globalThis.AudioContext || globalThis.webkitAudioContext || null;
  }

  function ensureContext() {
    if (muted) return null;
    const Ctor = getAudioCtor();
    if (!Ctor) return null;
    try {
      if (!ctx) {
        ctx = new Ctor();
        masterGain = ctx.createGain();
        masterGain.gain.value = cfg.sfxVolume;
        masterGain.connect(ctx.destination);
        if (typeof ctx.createMediaStreamDestination === 'function') {
          streamDest = ctx.createMediaStreamDestination();
          masterGain.connect(streamDest);
          // Keep continuous silent PCM flowing into MediaStream so long recordings never desync audio/video clocks
          try {
            const keepOsc = ctx.createOscillator();
            const keepGain = ctx.createGain();
            keepGain.gain.value = 0;
            keepOsc.connect(keepGain); keepGain.connect(streamDest); keepOsc.start();
          } catch { /* ignore */ }
        }
        const sr = ctx.sampleRate || 44100;
        noiseBuf = ctx.createBuffer(1, Math.floor(sr * 0.4), sr);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume().catch(() => {});
      return ctx;
    } catch { return null; }
  }

  function tone(ac, { type = 'sine', f0 = 220, f1 = 110, dur = 0.14, gain = 0.25, delay = 0 } = {}) {
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator(), g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, f0), t0);
    if (f1 && f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.001, gain), t0 + Math.min(0.015, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(masterGain);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  function noise(ac, { dur = 0.12, gain = 0.3, filterType = 'bandpass', freq = 1200, q = 1.2, delay = 0 } = {}) {
    if (!noiseBuf) return;
    const t0 = ac.currentTime + delay;
    const src = ac.createBufferSource(); src.buffer = noiseBuf;
    const flt = ac.createBiquadFilter();
    flt.type = filterType; flt.frequency.setValueAtTime(freq, t0); flt.Q.setValueAtTime(q, t0);
    const g = ac.createGain();
    g.gain.setValueAtTime(Math.max(0.001, gain), t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(masterGain);
    src.start(t0); src.stop(t0 + dur + 0.02);
  }

  function play(kind, opts = {}) {
    if (muted) return false;
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    const cd = Number(opts.cooldownMs ?? (kind === 'gunshot' || kind === 'melee' ? 90 : 220));
    if (now - (lastPlayedMs.get(kind) || -Infinity) < cd) return false;
    lastPlayedMs.set(kind, now);

    const ac = ensureContext();
    if (!ac || !masterGain) return false;
    try {
      if (kind === 'gunshot') {
        const w = String(opts.weapon || 'pistol');
        const freq = w === 'shotgun' ? 680 : (w === 'rifle' ? 1450 : 1100);
        const dur = w === 'shotgun' ? 0.22 : 0.13;
        noise(ac, { dur, gain: w === 'shotgun' ? 0.52 : 0.36, filterType: 'bandpass', freq, q: 0.9 });
        tone(ac, { type: 'triangle', f0: w === 'shotgun' ? 150 : 210, f1: 42, dur: 0.12, gain: 0.34 });
      } else if (kind === 'melee') {
        noise(ac, { dur: 0.08, gain: 0.22, filterType: 'lowpass', freq: 520, q: 1.0 });
        tone(ac, { type: 'sine', f0: 165, f1: 58, dur: 0.11, gain: 0.32 });
      } else if (kind === 'bite') {
        noise(ac, { dur: 0.11, gain: 0.28, filterType: 'bandpass', freq: 800, q: 2.0 });
        tone(ac, { type: 'sawtooth', f0: 145, f1: 72, dur: 0.18, gain: 0.22 });
      } else if (kind === 'kill') {
        tone(ac, { type: 'triangle', f0: 360, f1: 520, dur: 0.11, gain: 0.18 });
        tone(ac, { type: 'sine', f0: 660, f1: 880, dur: 0.14, gain: 0.15, delay: 0.06 });
      } else if (kind === 'breach') {
        noise(ac, { dur: 0.18, gain: 0.38, filterType: 'bandpass', freq: 620, q: 1.4 });
        tone(ac, { type: 'square', f0: 120, f1: 48, dur: 0.16, gain: 0.2 });
      } else if (kind === 'chat') {
        const spk = String(opts.speakerId || '');
        const vp = spk === 'bot1' ? { type: 'triangle', f0: 520, f1: 660, f2: 610 }
          : (spk === 'bot2' ? { type: 'sine', f0: 740, f1: 930, f2: 860 }
          : (spk === 'bot3' ? { type: 'sawtooth', f0: 310, f1: 255, f2: 290 }
          : { type: 'triangle', f0: 390, f1: 510, f2: 460 }));
        tone(ac, { type: vp.type, f0: vp.f0, f1: vp.f1, dur: 0.07, gain: 0.11 });
        tone(ac, { type: 'sine', f0: vp.f1, f1: vp.f2, dur: 0.06, gain: 0.08, delay: 0.06 });
      } else if (kind === 'trust_up') {
        tone(ac, { type: 'triangle', f0: 440, f1: 554, dur: 0.13, gain: 0.18 });
        tone(ac, { type: 'triangle', f0: 554, f1: 659, dur: 0.18, gain: 0.2, delay: 0.1 });
      } else if (kind === 'betrayal') {
        tone(ac, { type: 'sawtooth', f0: 240, f1: 185, dur: 0.22, gain: 0.2 });
        tone(ac, { type: 'sawtooth', f0: 170, f1: 118, dur: 0.28, gain: 0.22, delay: 0.14 });
      } else if (kind === 'horde') {
        tone(ac, { type: 'sawtooth', f0: 92, f1: 54, dur: 0.72, gain: 0.34 });
        tone(ac, { type: 'sine', f0: 62, f1: 38, dur: 0.85, gain: 0.36, delay: 0.05 });
      } else if (kind === 'death') {
        tone(ac, { type: 'sine', f0: 110, f1: 34, dur: 0.8, gain: 0.42 });
        tone(ac, { type: 'triangle', f0: 196, f1: 98, dur: 0.55, gain: 0.22, delay: 0.08 });
      } else if (kind === 'helicopter') {
        for (let i = 0; i < 4; i += 1) noise(ac, { dur: 0.07, gain: 0.22, filterType: 'lowpass', freq: 340, delay: i * 0.11 });
        tone(ac, { type: 'triangle', f0: 523, f1: 784, dur: 0.22, gain: 0.18, delay: 0.15 });
      }
      return true;
    } catch { return false; }
  }

  function setMuted(next) {
    muted = Boolean(next);
    if (masterGain && ctx) {
      try { masterGain.gain.setValueAtTime(muted ? 0 : cfg.sfxVolume, ctx.currentTime); } catch { /* ignore */ }
    }
    if (!muted) ensureContext();
    return muted;
  }

  return {
    play,
    unlock: () => { if (!muted) ensureContext(); },
    setMuted,
    toggleMute: () => setMuted(!muted),
    isMuted: () => muted,
    getAudioTrack: () => {
      if (muted) return null;
      const ac = ensureContext();
      if (!ac || !streamDest?.stream) return null;
      return streamDest.stream.getAudioTracks()[0] || null;
    },
    dispose: () => { if (ctx && typeof ctx.close === 'function') { try { ctx.close(); } catch { /* ignore */ } } ctx = null; },
  };
}
