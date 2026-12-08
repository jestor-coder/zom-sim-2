// === MP4 REMUX (fragmented -> normal MP4) ===
// Chrome records fragmented MP4 (moof/mdat pieces). Android galleries can't seek in
// that without an index, so this rebuilds one normal MP4: ftyp + moov (full sample
// tables incl. keyframe list) + one mdat. Video-only (canvas capture has no audio).
// Returns null if the file isn't what we expect; caller then falls back.

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

function readBoxes(dv, start, end) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(dv.getUint8(p + 4), dv.getUint8(p + 5), dv.getUint8(p + 6), dv.getUint8(p + 7));
    let header = 8;
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); header = 16; }
    if (size === 0) size = end - p;
    if (size < header || p + size > end) break;
    out.push({ type, start: p, size, body: p + header, end: p + size });
    p += size;
  }
  return out;
}

function box(type, ...parts) {
  const len = parts.reduce((n, x) => n + x.length, 8);
  const out = new Uint8Array(len);
  new DataView(out.buffer).setUint32(0, len);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let o = 8;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

function u32s(values) {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setUint32(i * 4, v >>> 0));
  return out;
}

function fullBox(type, values) { return box(type, u32s([0, ...values])); }

export async function remuxFragmentedMp4(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const dv = new DataView(buf.buffer);
  const top = readBoxes(dv, 0, buf.length);
  const ftyp = top.find((b) => b.type === 'ftyp');
  const moov = top.find((b) => b.type === 'moov');
  if (!ftyp || !moov || !top.some((b) => b.type === 'moof')) return null;

  const traks = readBoxes(dv, moov.body, moov.end).filter((b) => b.type === 'trak');
  if (traks.length !== 1) return null;

  // trex defaults
  let defDur = 0, defSize = 0, defFlags = 0;
  const mvex = readBoxes(dv, moov.body, moov.end).find((b) => b.type === 'mvex');
  const trex = mvex && readBoxes(dv, mvex.body, mvex.end).find((b) => b.type === 'trex');
  if (trex) { defDur = dv.getUint32(trex.body + 12); defSize = dv.getUint32(trex.body + 16); defFlags = dv.getUint32(trex.body + 20); }

  // === COLLECT SAMPLES FROM EVERY moof/traf/trun ===
  const samples = []; // {off, size, dur, key, cto}
  for (const moof of top.filter((b) => b.type === 'moof')) {
    for (const traf of readBoxes(dv, moof.body, moof.end).filter((b) => b.type === 'traf')) {
      const kids = readBoxes(dv, traf.body, traf.end);
      const tfhd = kids.find((b) => b.type === 'tfhd');
      if (!tfhd) return null;
      const tf = dv.getUint32(tfhd.body) & 0xffffff;
      let q = tfhd.body + 8;
      let base = moof.start;
      if (tf & 0x1) { base = Number(dv.getBigUint64(q)); q += 8; }
      if (tf & 0x2) q += 4;
      let tDur = defDur, tSize = defSize, tFlags = defFlags;
      if (tf & 0x8) { tDur = dv.getUint32(q); q += 4; }
      if (tf & 0x10) { tSize = dv.getUint32(q); q += 4; }
      if (tf & 0x20) { tFlags = dv.getUint32(q); q += 4; }
      let next = base;
      for (const trun of kids.filter((b) => b.type === 'trun')) {
        const ver = dv.getUint8(trun.body);
        const fl = dv.getUint32(trun.body) & 0xffffff;
        const count = dv.getUint32(trun.body + 4);
        let r = trun.body + 8;
        let off = next;
        if (fl & 0x1) { off = base + dv.getInt32(r); r += 4; }
        let firstFlags = null;
        if (fl & 0x4) { firstFlags = dv.getUint32(r); r += 4; }
        for (let i = 0; i < count; i++) {
          let dur = tDur, size = tSize, flags = tFlags, cto = 0;
          if (fl & 0x100) { dur = dv.getUint32(r); r += 4; }
          if (fl & 0x200) { size = dv.getUint32(r); r += 4; }
          if (fl & 0x400) { flags = dv.getUint32(r); r += 4; }
          else if (i === 0 && firstFlags !== null) flags = firstFlags;
          if (fl & 0x800) { cto = ver === 0 ? dv.getUint32(r) : dv.getInt32(r); r += 4; }
          if (off + size > buf.length) return null;
          samples.push({ off, size, dur, key: !(flags & 0x10000), cto });
          off += size;
        }
        next = off;
      }
    }
  }
  if (!samples.length) return null;

  // === SAMPLE TABLES ===
  const n = samples.length;
  const sttsRuns = [];
  for (const s of samples) {
    const last = sttsRuns[sttsRuns.length - 1];
    if (last && last[1] === s.dur) last[0]++; else sttsRuns.push([1, s.dur]);
  }
  const keys = [];
  samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
  const hasCto = samples.some((s) => s.cto !== 0);
  const mediaDur = samples.reduce((t, s) => t + s.dur, 0);

  const makeStbl = (stsd, chunkOffset) => {
    const parts = [
      stsd,
      fullBox('stts', [sttsRuns.length, ...sttsRuns.flat()]),
      fullBox('stss', [keys.length, ...keys]),
      fullBox('stsc', [1, 1, n, 1]),
      fullBox('stsz', [0, n, ...samples.map((s) => s.size)]),
      fullBox('stco', [1, chunkOffset]),
    ];
    if (hasCto) parts.push(box('ctts', u32s([0x01000000, n, ...samples.flatMap((s) => [1, s.cto])])));
    return box('stbl', ...parts);
  };

  // Media timescale (mdhd) and movie timescale (mvhd) for durations
  let mediaScale = 1000, movieScale = 1000;
  const mvhd = readBoxes(dv, moov.body, moov.end).find((b) => b.type === 'mvhd');
  if (!mvhd) return null;
  movieScale = dv.getUint32(mvhd.body + (dv.getUint8(mvhd.body) === 1 ? 20 : 12));

  // Rebuild moov: drop mvex, replace stbl, fix durations in copies.
  const rebuild = (b, chunkOffset) => {
    if (b.type === 'stbl') {
      const stsd = readBoxes(dv, b.body, b.end).find((k) => k.type === 'stsd');
      return makeStbl(buf.slice(stsd.start, stsd.end), chunkOffset);
    }
    if (!CONTAINERS.has(b.type)) {
      const copy = buf.slice(b.start, b.end);
      const cdv = new DataView(copy.buffer);
      const h = b.body - b.start;
      const v1 = copy[h] === 1;
      if (b.type === 'mdhd') {
        mediaScale = cdv.getUint32(h + (v1 ? 20 : 12));
        if (v1) cdv.setBigUint64(h + 24, BigInt(mediaDur)); else cdv.setUint32(h + 16, mediaDur);
      }
      return copy;
    }
    const kids = readBoxes(dv, b.body, b.end).filter((k) => k.type !== 'mvex');
    // mdhd must be read before tkhd/mvhd durations are set, so process mdia first.
    const order = [...kids].sort((x, y) => (y.type === 'mdia') - (x.type === 'mdia'));
    const built = new Map(order.map((k) => [k, rebuild(k, chunkOffset)]));
    const movieDur = Math.round((mediaDur / mediaScale) * movieScale);
    for (const k of kids) {
      if (k.type !== 'mvhd' && k.type !== 'tkhd') continue;
      const copy = built.get(k);
      const cdv = new DataView(copy.buffer);
      const h = k.body - k.start;
      const v1 = copy[h] === 1;
      const offs = k.type === 'mvhd' ? (v1 ? 24 : 16) : (v1 ? 28 : 20);
      if (v1) cdv.setBigUint64(h + offs, BigInt(movieDur)); else cdv.setUint32(h + offs, movieDur);
    }
    return box(b.type, ...kids.map((k) => built.get(k)));
  };

  const ftypBytes = buf.slice(ftyp.start, ftyp.end);
  const moovSize = rebuild(moov, 0).length;
  const dataStart = ftypBytes.length + moovSize + 8;
  const newMoov = rebuild(moov, dataStart);
  const mdat = new Uint8Array(samples.reduce((t, s) => t + s.size, 0));
  let o = 0;
  for (const s of samples) { mdat.set(buf.subarray(s.off, s.off + s.size), o); o += s.size; }
  return new Blob([ftypBytes, newMoov, box('mdat', mdat)], { type: blob.type || 'video/mp4' });
}
