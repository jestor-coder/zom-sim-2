// === VIDEO_FIXER ===
// Pure zero-dependency binary post-processor for MediaRecorder recordings (NO Three.js, Node-runnable):
// 1. Fragmented MP4 (fMP4) -> Standard non-fragmented faststart MP4 (moov at front, exact durations,
//    stts/stsc/stsz/stco/stss keyframe tables, zero-copy mdat subarray slices).
// 2. WebM -> Patches Info Duration (0x4489) + builds an EBML Cues (0x1C53BB6B) seek table for every Cluster.

const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);
const w32 = (b, o, v) => { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; };
const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

function concatU8(parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function makeBox(type, payloadParts) {
  const arr = Array.isArray(payloadParts) ? payloadParts : [payloadParts];
  let size = 8;
  for (const p of arr) size += p.length;
  const out = new Uint8Array(size);
  w32(out, 0, size);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  let off = 8;
  for (const p of arr) { out.set(p, off); off += p.length; }
  return out;
}

function makeFullBox(type, version, flags, payloadParts) {
  const hdr = new Uint8Array([version & 255, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255]);
  return makeBox(type, [hdr, ...(Array.isArray(payloadParts) ? payloadParts : [payloadParts])]);
}

function parseBoxes(bytes, start, end) {
  const out = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = u32(bytes, pos), hdrSize = 8;
    const type = fourcc(bytes, pos + 4);
    if (size === 1) { if (pos + 16 > end) break; size = u64(bytes, pos + 8); hdrSize = 16; }
    else if (size === 0) size = end - pos;
    if (size < hdrSize || pos + size > end) break;
    out.push({ type, start: pos, dataStart: pos + hdrSize, end: pos + size, size });
    pos += size;
  }
  return out;
}

const findBox = (boxes, type) => boxes.find((b) => b.type === type) || null;

function patchDurationInBox(boxBytes, ticks) {
  const out = boxBytes.slice(), ver = out[8], type = fourcc(out, 4);
  if (ver === 1 && out.length >= 36) {
    const off = type === 'tkhd' ? 36 : 32;
    if (off + 8 <= out.length) { w32(out, off, Math.floor(ticks / 4294967296)); w32(out, off + 4, ticks >>> 0); }
  } else if (ver === 0 && out.length >= 28) {
    const off = type === 'tkhd' ? 28 : 24;
    if (off + 4 <= out.length) w32(out, off, Math.min(0xFFFFFFFF, Math.round(ticks)));
  }
  return out;
}

// === REMUX FRAGMENTED MP4 (fMP4) -> STANDARD FASTSTART SEEKABLE MP4 ===
export function remuxFragmentedMp4(bytes, elapsedMs = 0) {
  const top = parseBoxes(bytes, 0, bytes.length);
  const moovBox = findBox(top, 'moov');
  if (!moovBox) return null;

  const moofList = top.filter((b) => b.type === 'moof');
  if (!moofList.length) {
    if (!(elapsedMs > 0)) return null;
    const out = bytes.slice(), mvhd = findBox(parseBoxes(out, moovBox.dataStart, moovBox.end), 'mvhd');
    if (mvhd) {
      const ver = out[mvhd.dataStart], tsOff = mvhd.dataStart + (ver === 1 ? 20 : 12), durOff = tsOff + 4;
      const ts = u32(out, tsOff) || 1000, curDur = ver === 1 ? u64(out, durOff) : u32(out, durOff);
      const exp = Math.max(1, Math.round((elapsedMs / 1000) * ts));
      if (curDur === 0 || Math.abs(curDur / ts - elapsedMs / 1000) > Math.max(2, elapsedMs / 4000)) {
        if (ver === 1) { w32(out, durOff, Math.floor(exp / 4294967296)); w32(out, durOff + 4, exp >>> 0); }
        else w32(out, durOff, exp >>> 0);
        return { parts: [out], remuxed: false, patched: true, durationSec: elapsedMs / 1000 };
      }
    }
    return null;
  }

  const moovKids = parseBoxes(bytes, moovBox.dataStart, moovBox.end);
  const mvhdBox = findBox(moovKids, 'mvhd');
  if (!mvhdBox) return null;
  const mvhdTimescale = u32(bytes, mvhdBox.dataStart + (bytes[mvhdBox.dataStart] === 1 ? 20 : 12)) || 1000;

  const trexByTrack = new Map();
  const mvexBox = findBox(moovKids, 'mvex');
  if (mvexBox) {
    for (const kb of parseBoxes(bytes, mvexBox.dataStart, mvexBox.end)) {
      if (kb.type === 'trex' && kb.size >= 32) {
        const d = kb.dataStart + 4;
        trexByTrack.set(u32(bytes, d), { defaultDur: u32(bytes, d + 8), defaultSize: u32(bytes, d + 12), defaultFlags: u32(bytes, d + 16) });
      }
    }
  }

  const tracks = [], trackById = new Map();
  for (const tb of moovKids) {
    if (tb.type !== 'trak') continue;
    const tKids = parseBoxes(bytes, tb.dataStart, tb.end), tkhd = findBox(tKids, 'tkhd'), mdia = findBox(tKids, 'mdia');
    if (!tkhd || !mdia) continue;
    const trackId = u32(bytes, tkhd.dataStart + (bytes[tkhd.dataStart] === 1 ? 20 : 12));
    const mKids = parseBoxes(bytes, mdia.dataStart, mdia.end);
    const mdhd = findBox(mKids, 'mdhd'), hdlr = findBox(mKids, 'hdlr'), minf = findBox(mKids, 'minf');
    if (!mdhd || !hdlr || !minf) continue;
    const timescale = u32(bytes, mdhd.dataStart + (bytes[mdhd.dataStart] === 1 ? 20 : 12)) || 1000;
    const handlerType = fourcc(bytes, hdlr.dataStart + 8);
    const minfKids = parseBoxes(bytes, minf.dataStart, minf.end), stbl = findBox(minfKids, 'stbl');
    const stsd = stbl ? findBox(parseBoxes(bytes, stbl.dataStart, stbl.end), 'stsd') : null;
    if (!stsd) continue;
    const rec = {
      trackId, timescale, isVideo: handlerType === 'vide',
      tkhdBytes: bytes.subarray(tkhd.start, tkhd.end), mdhdBytes: bytes.subarray(mdhd.start, mdhd.end),
      hdlrBytes: bytes.subarray(hdlr.start, hdlr.end), stsdBytes: bytes.subarray(stsd.start, stsd.end),
      minfOtherBytes: minfKids.filter((x) => x.type !== 'stbl').map((x) => bytes.subarray(x.start, x.end)),
      samples: [], totalDur: 0,
    };
    tracks.push(rec); trackById.set(trackId, rec);
  }
  if (!tracks.length) return null;

  for (let i = 0; i < top.length; i += 1) {
    if (top[i].type !== 'moof') continue;
    const moof = top[i], nextMdat = (i + 1 < top.length && top[i + 1].type === 'mdat') ? top[i + 1] : null;
    for (const traf of parseBoxes(bytes, moof.dataStart, moof.end)) {
      if (traf.type !== 'traf') continue;
      const tk = parseBoxes(bytes, traf.dataStart, traf.end), tfhd = findBox(tk, 'tfhd');
      if (!tfhd) continue;
      const tfFlags = (bytes[tfhd.dataStart + 1] << 16) | (bytes[tfhd.dataStart + 2] << 8) | bytes[tfhd.dataStart + 3];
      let p = tfhd.dataStart + 4;
      const trackId = u32(bytes, p); p += 4;
      const trk = trackById.get(trackId);
      if (!trk) continue;
      const trex = trexByTrack.get(trackId) || { defaultDur: 0, defaultSize: 0, defaultFlags: 0 };
      let baseOff = moof.start;
      if (tfFlags & 0x000001) { baseOff = u64(bytes, p); p += 8; }
      if (tfFlags & 0x000002) p += 4;
      const defDur = (tfFlags & 0x000008) ? (p += 4, u32(bytes, p - 4)) : trex.defaultDur;
      const defSize = (tfFlags & 0x000010) ? (p += 4, u32(bytes, p - 4)) : trex.defaultSize;
      const defFlags = (tfFlags & 0x000020) ? (p += 4, u32(bytes, p - 4)) : trex.defaultFlags;

      for (const trun of tk) {
        if (trun.type !== 'trun') continue;
        const rFlags = (bytes[trun.dataStart + 1] << 16) | (bytes[trun.dataStart + 2] << 8) | bytes[trun.dataStart + 3];
        let rp = trun.dataStart + 4;
        const count = u32(bytes, rp); rp += 4;
        let curOff = nextMdat ? nextMdat.dataStart : baseOff;
        if (rFlags & 0x000001) { curOff = baseOff + ((bytes[rp] << 24) | (bytes[rp + 1] << 16) | (bytes[rp + 2] << 8) | bytes[rp + 3]); rp += 4; }
        const firstFlags = (rFlags & 0x000004) ? (rp += 4, u32(bytes, rp - 4)) : null;
        for (let s = 0; s < count; s += 1) {
          const sDur = (rFlags & 0x000100) ? (rp += 4, u32(bytes, rp - 4)) : defDur;
          const sSize = (rFlags & 0x000200) ? (rp += 4, u32(bytes, rp - 4)) : defSize;
          const sFlags = (rFlags & 0x000400) ? (rp += 4, u32(bytes, rp - 4)) : (s === 0 && firstFlags !== null ? firstFlags : defFlags);
          if (rFlags & 0x000800) rp += 4;
          if (sSize > 0 && curOff >= 0 && curOff + sSize <= bytes.length) {
            trk.samples.push({ dur: sDur || 1, size: sSize, sync: !(sFlags & 0x00010000), srcStart: curOff, fragIdx: i });
            trk.totalDur += (sDur || 1);
          }
          curOff += sSize;
        }
      }
    }
  }

  const validTracks = tracks.filter((t) => t.samples.length > 0);
  if (!validTracks.length) return null;

  for (const trk of validTracks) {
    if (elapsedMs > 500) {
      const durSec = trk.totalDur / trk.timescale, realSec = elapsedMs / 1000;
      if (durSec <= 0.1 || (trk.isVideo && realSec > 5 && durSec < realSec * 0.25)) {
        const avg = Math.max(1, Math.round((realSec * trk.timescale) / trk.samples.length));
        for (const s of trk.samples) s.dur = avg;
        trk.totalDur = avg * trk.samples.length;
      }
    }
  }

  let maxMovieDur = 0;
  const mdatPayloadParts = [];
  let relPayloadOff = 0;
  const fragSet = new Set();
  for (const trk of validTracks) {
    const inMvhd = Math.round((trk.totalDur / trk.timescale) * mvhdTimescale);
    if (inMvhd > maxMovieDur) maxMovieDur = inMvhd;
    trk.chunks = []; trk.byFrag = new Map();
    for (const s of trk.samples) { fragSet.add(s.fragIdx); let arr = trk.byFrag.get(s.fragIdx); if (!arr) { arr = []; trk.byFrag.set(s.fragIdx, arr); } arr.push(s); }
  }
  for (const fId of [...fragSet].sort((a, b) => a - b)) {
    for (const trk of validTracks) {
      const fSamples = trk.byFrag.get(fId);
      if (!fSamples || !fSamples.length) continue;
      trk.chunks.push({ relOff: relPayloadOff, count: fSamples.length });
      for (const s of fSamples) { mdatPayloadParts.push(bytes.subarray(s.srcStart, s.srcStart + s.size)); relPayloadOff += s.size; }
    }
  }

  const ftypOrig = findBox(top, 'ftyp');
  const ftypBytes = ftypOrig ? bytes.subarray(ftypOrig.start, ftypOrig.end)
    : makeBox('ftyp', new Uint8Array([0x69, 0x73, 0x6F, 0x6D, 0, 0, 2, 0, 0x69, 0x73, 0x6F, 0x6D, 0x69, 0x73, 0x6F, 0x32, 0x61, 0x76, 0x63, 0x31, 0x6D, 0x70, 0x34, 0x31]));

  function buildMoov(mdatDataStartOffset) {
    const newMvhd = patchDurationInBox(bytes.subarray(mvhdBox.start, mvhdBox.end), maxMovieDur);
    const trakBoxes = [];
    for (const trk of validTracks) {
      const tkhdOut = patchDurationInBox(trk.tkhdBytes, Math.round((trk.totalDur / trk.timescale) * mvhdTimescale));
      const mdhdOut = patchDurationInBox(trk.mdhdBytes, trk.totalDur);
      const sttsRuns = [];
      for (const s of trk.samples) {
        const last = sttsRuns[sttsRuns.length - 1];
        if (last && last.dur === s.dur) last.count += 1; else sttsRuns.push({ count: 1, dur: s.dur });
      }
      const sttsPay = new Uint8Array(4 + sttsRuns.length * 8); w32(sttsPay, 0, sttsRuns.length);
      sttsRuns.forEach((r, idx) => { w32(sttsPay, 4 + idx * 8, r.count); w32(sttsPay, 8 + idx * 8, r.dur); });
      const stscRuns = [];
      trk.chunks.forEach((ch, idx) => { const prev = stscRuns[stscRuns.length - 1]; if (!prev || prev.count !== ch.count) stscRuns.push({ firstChunk: idx + 1, count: ch.count }); });
      const stscPay = new Uint8Array(4 + stscRuns.length * 12); w32(stscPay, 0, stscRuns.length);
      stscRuns.forEach((r, idx) => { w32(stscPay, 4 + idx * 12, r.firstChunk); w32(stscPay, 8 + idx * 12, r.count); w32(stscPay, 12 + idx * 12, 1); });
      const stszPay = new Uint8Array(8 + trk.samples.length * 4); w32(stszPay, 4, trk.samples.length);
      trk.samples.forEach((s, idx) => w32(stszPay, 8 + idx * 4, s.size));
      const stcoPay = new Uint8Array(4 + trk.chunks.length * 4); w32(stcoPay, 0, trk.chunks.length);
      trk.chunks.forEach((ch, idx) => w32(stcoPay, 4 + idx * 4, mdatDataStartOffset + ch.relOff));
      const stblKids = [trk.stsdBytes, makeFullBox('stts', 0, 0, sttsPay), makeFullBox('stsc', 0, 0, stscPay), makeFullBox('stsz', 0, 0, stszPay), makeFullBox('stco', 0, 0, stcoPay)];
      if (trk.isVideo) {
        const syncNums = []; trk.samples.forEach((s, idx) => { if (s.sync) syncNums.push(idx + 1); });
        if (!syncNums.length) syncNums.push(1);
        const stssPay = new Uint8Array(4 + syncNums.length * 4); w32(stssPay, 0, syncNums.length);
        syncNums.forEach((n, idx) => w32(stssPay, 4 + idx * 4, n));
        stblKids.push(makeFullBox('stss', 0, 0, stssPay));
      }
      trakBoxes.push(makeBox('trak', [tkhdOut, makeBox('mdia', [mdhdOut, trk.hdlrBytes, makeBox('minf', [...trk.minfOtherBytes, makeBox('stbl', stblKids)])])]));
    }
    return makeBox('moov', [newMvhd, ...trakBoxes]);
  }

  const probeMoov = buildMoov(0);
  const mdatHdrSize = (relPayloadOff + 8 > 0xFFFFFFFF) ? 16 : 8;
  const finalMoov = buildMoov(ftypBytes.length + probeMoov.length + mdatHdrSize);
  const mdatHdr = new Uint8Array(mdatHdrSize);
  if (mdatHdrSize === 16) {
    w32(mdatHdr, 0, 1); mdatHdr.set([0x6D, 0x64, 0x61, 0x74], 4);
    const tot = relPayloadOff + 16; w32(mdatHdr, 8, Math.floor(tot / 4294967296)); w32(mdatHdr, 12, tot >>> 0);
  } else { w32(mdatHdr, 0, relPayloadOff + 8); mdatHdr.set([0x6D, 0x64, 0x61, 0x74], 4); }
  return { parts: [ftypBytes, finalMoov, mdatHdr, ...mdatPayloadParts], remuxed: true, patched: true, durationSec: maxMovieDur / mvhdTimescale, trackCount: validTracks.length };
}

// === WEBM DURATION + CUES SEEK-INDEX PATCHER ===
function readVint(b, o, maskLen = true) {
  if (o >= b.length) return null;
  let len = 1, mask = 0x80;
  while (len <= 8 && !(b[o] & mask)) { len += 1; mask >>>= 1; }
  if (len > 8 || o + len > b.length) return null;
  let val = maskLen ? (b[o] & (mask - 1)) : b[o];
  for (let i = 1; i < len; i += 1) val = val * 256 + b[o + i];
  return { val: (maskLen && val === Math.pow(2, 7 * len) - 1) ? -1 : val, len };
}
function encodeVintSize(val) {
  let len = 1; while (len < 8 && val >= Math.pow(2, 7 * len) - 1) len += 1;
  const out = new Uint8Array(len); let v = val;
  for (let i = len - 1; i >= 0; i -= 1) { out[i] = v & 255; v = Math.floor(v / 256); }
  out[0] |= (1 << (8 - len)); return out;
}
function encodeUint(val) {
  if (val <= 0) return new Uint8Array([0]);
  const arr = []; let v = Math.floor(val);
  while (v > 0) { arr.unshift(v & 255); v = Math.floor(v / 256); }
  return new Uint8Array(arr);
}
const ebmlEl = (idBytes, data) => { const p = Array.isArray(data) ? concatU8(data) : data; return concatU8([new Uint8Array(idBytes), encodeVintSize(p.length), p]); };
const encodeFloat64 = (n) => { const buf = new ArrayBuffer(8); new DataView(buf).setFloat64(0, Number(n) || 0, false); return new Uint8Array(buf); };

export function fixWebmSeekable(bytes, elapsedMs = 0) {
  let segOff = -1;
  for (let i = 0; i < Math.min(bytes.length - 12, 128); i += 1) {
    if (bytes[i] === 0x18 && bytes[i + 1] === 0x53 && bytes[i + 2] === 0x80 && bytes[i + 3] === 0x67) { segOff = i; break; }
  }
  if (segOff < 0) return null;
  const segSz = readVint(bytes, segOff + 4, true);
  if (!segSz) return null;
  const segDataStart = segOff + 4 + segSz.len;

  let infoEl = null, maxClusterTc = 0, timecodeScale = 1000000;
  const clusters = [];
  let pos = segDataStart;
  while (pos + 4 < bytes.length) {
    const id = readVint(bytes, pos, false); if (!id) break;
    const sz = readVint(bytes, pos + id.len, true); if (!sz) break;
    const dStart = pos + id.len + sz.len, dEnd = sz.val < 0 ? bytes.length : Math.min(bytes.length, dStart + sz.val);
    if (id.val === 0x1549A966) {
      infoEl = { start: pos, dStart, end: dEnd };
      let ip = dStart;
      while (ip + 2 < dEnd) {
        const iid = readVint(bytes, ip, false); if (!iid) break;
        const isz = readVint(bytes, ip + iid.len, true); if (!isz || isz.val < 0) break;
        const idEnd = Math.min(dEnd, ip + iid.len + isz.len + isz.val);
        if (iid.val === 0x2AD7B1) { let v = 0; for (let k = ip + iid.len + isz.len; k < idEnd; k += 1) v = v * 256 + bytes[k]; if (v > 0) timecodeScale = v; }
        ip = idEnd;
      }
    } else if (id.val === 0x1F43B675) {
      let tc = 0, cp = dStart; const scanEnd = Math.min(dEnd, dStart + 48);
      while (cp + 2 < scanEnd) {
        const cid = readVint(bytes, cp, false); if (!cid) break;
        const csz = readVint(bytes, cp + cid.len, true); if (!csz || csz.val < 0) break;
        if (cid.val === 0xE7) { for (let k = cp + cid.len + csz.len; k < Math.min(scanEnd, cp + cid.len + csz.len + csz.val); k += 1) tc = tc * 256 + bytes[k]; break; }
        cp += cid.len + csz.len + csz.val;
      }
      if (tc > maxClusterTc) maxClusterTc = tc;
      clusters.push({ relPos: pos - segDataStart, tc });
    }
    if (sz.val < 0) break;
    pos = dEnd;
  }
  if (!infoEl) return null;

  const realMs = Math.max(Number(elapsedMs) || 0, Math.round((maxClusterTc * timecodeScale) / 1e6));
  const keptInfoParts = [];
  let ip = infoEl.dStart;
  while (ip + 2 < infoEl.end) {
    const iid = readVint(bytes, ip, false); if (!iid) break;
    const isz = readVint(bytes, ip + iid.len, true); if (!isz || isz.val < 0) break;
    const iEnd = Math.min(infoEl.end, ip + iid.len + isz.len + isz.val);
    if (iid.val !== 0x4489) keptInfoParts.push(bytes.subarray(ip, iEnd));
    ip = iEnd;
  }
  keptInfoParts.push(ebmlEl([0x44, 0x89], encodeFloat64((realMs * 1e6) / timecodeScale)));
  const newInfo = ebmlEl([0x15, 0x49, 0xA9, 0x66], keptInfoParts);
  const infoDelta = newInfo.length - (infoEl.end - infoEl.start);

  const cuePoints = clusters.map((c) => ebmlEl([0xBB], [
    ebmlEl([0xB3], encodeUint(c.tc)),
    ebmlEl([0xB7], [ebmlEl([0xF7], encodeUint(1)), ebmlEl([0xF1], encodeUint(Math.max(0, c.relPos + infoDelta)))]),
  ]));
  const cuesBox = cuePoints.length ? ebmlEl([0x1C, 0x53, 0xBB, 0x6B], cuePoints) : new Uint8Array(0);
  const segBodyLen = (bytes.length - segDataStart) + infoDelta + cuesBox.length;
  const segHdr = new Uint8Array(12); segHdr.set([0x18, 0x53, 0x80, 0x67], 0);
  let sv = segBodyLen; for (let i = 11; i >= 4; i -= 1) { segHdr[i] = sv & 255; sv = Math.floor(sv / 256); }
  segHdr[4] |= 0x01;
  return { parts: [bytes.subarray(0, segOff), segHdr, bytes.subarray(segDataStart, infoEl.start), newInfo, bytes.subarray(infoEl.end), cuesBox], remuxed: false, patched: true, durationSec: realMs / 1000, cuesCount: cuePoints.length };
}

export async function fixRecordedVideoBlob(blob, elapsedMs = 0, mimeType = '') {
  if (!blob || !blob.size || blob.size > 120 * 1024 * 1024) return { blob, mimeType: mimeType || blob?.type || '', fixed: false };
  const mt = String(mimeType || blob.type || '').toLowerCase();
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (mt.includes('mp4') || (bytes.length >= 8 && fourcc(bytes, 4) === 'ftyp')) {
      const res = remuxFragmentedMp4(bytes, elapsedMs);
      if (res && res.parts?.length) return { blob: new Blob(res.parts, { type: 'video/mp4' }), mimeType: 'video/mp4', fixed: true, ...res };
    } else if (mt.includes('webm') || (bytes.length >= 4 && bytes[0] === 0x1A && bytes[1] === 0x45)) {
      const res = fixWebmSeekable(bytes, elapsedMs);
      if (res && res.parts?.length) return { blob: new Blob(res.parts, { type: mt || 'video/webm' }), mimeType: mt || 'video/webm', fixed: true, ...res };
    }
  } catch { /* fallback */ }
  return { blob, mimeType: mimeType || blob.type || '', fixed: false };
}
