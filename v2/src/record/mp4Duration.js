// === MP4 DURATION PATCH ===
// Chrome's MediaRecorder writes fragmented MP4 with duration 0 in the header,
// so phone galleries show a wrong total time. This writes the real duration into
// mvhd / tkhd / mdhd and adds an mvex>mehd box. Fragments use moof-relative offsets,
// so growing moov is safe. On any parse problem the original blob is returned.

function boxes(dv, start, end) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(dv.getUint8(p + 4), dv.getUint8(p + 5), dv.getUint8(p + 6), dv.getUint8(p + 7));
    let header = 8;
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); header = 16; }
    if (size === 0) size = end - p;
    if (size < header || p + size > end) break;
    out.push({ type, start: p, size, body: p + header });
    p += size;
  }
  return out;
}

function setDur(dv, box, v0Off, v1Off, value) {
  const version = dv.getUint8(box.body);
  if (version === 1) dv.setBigUint64(box.body + v1Off, BigInt(value));
  else dv.setUint32(box.body + v0Off, Math.min(value, 0xffffffff));
}

export async function patchMp4Duration(blob, durationMs) {
  try {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer);
    const moov = boxes(dv, 0, buf.length).find((b) => b.type === 'moov');
    if (!moov) return blob;
    const kids = boxes(dv, moov.body, moov.start + moov.size);
    const mvhd = kids.find((b) => b.type === 'mvhd');
    if (!mvhd) return blob;
    const v1 = dv.getUint8(mvhd.body) === 1;
    const movieScale = dv.getUint32(mvhd.body + (v1 ? 20 : 12));
    const movieDur = Math.round((durationMs / 1000) * movieScale);
    setDur(dv, mvhd, 16, 24, movieDur);
    for (const trak of kids.filter((b) => b.type === 'trak')) {
      const tk = boxes(dv, trak.body, trak.start + trak.size);
      const tkhd = tk.find((b) => b.type === 'tkhd');
      if (tkhd) setDur(dv, tkhd, 20, 28, movieDur);
      const mdia = tk.find((b) => b.type === 'mdia');
      if (!mdia) continue;
      const mdhd = boxes(dv, mdia.body, mdia.start + mdia.size).find((b) => b.type === 'mdhd');
      if (!mdhd) continue;
      const mv1 = dv.getUint8(mdhd.body) === 1;
      const scale = dv.getUint32(mdhd.body + (mv1 ? 20 : 12));
      setDur(dv, mdhd, 16, 24, Math.round((durationMs / 1000) * scale));
    }
    // Add mehd (fragment duration) inside mvex if missing.
    const mvex = kids.find((b) => b.type === 'mvex');
    if (!mvex) return new Blob([buf], { type: blob.type });
    const mehd = boxes(dv, mvex.body, mvex.start + mvex.size).find((b) => b.type === 'mehd');
    if (mehd) { setDur(dv, mehd, 4, 4, movieDur); return new Blob([buf], { type: blob.type }); }
    if (moov.body - moov.start !== 8 || mvex.body - mvex.start !== 8) return new Blob([buf], { type: blob.type });
    const add = new Uint8Array(16);
    const adv = new DataView(add.buffer);
    adv.setUint32(0, 16);
    add.set([109, 101, 104, 100], 4); // 'mehd'
    adv.setUint32(8, 0); // version 0, flags 0
    adv.setUint32(12, Math.min(movieDur, 0xffffffff));
    dv.setUint32(moov.start, moov.size + 16);
    dv.setUint32(mvex.start, mvex.size + 16);
    const at = mvex.body;
    return new Blob([buf.subarray(0, at), add, buf.subarray(at)], { type: blob.type });
  } catch (err) {
    return blob;
  }
}
