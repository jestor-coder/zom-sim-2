// === WEBM_DURATION ===
// Patches WebM EBML Segment -> Info -> Duration so MediaRecorder WebM clips have a real,
// finite, seekable duration in mobile galleries and <video> players (fixes 00:00 bug).

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;

function readVintId(bytes, offset) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let mask = 0x80;
  let len = 1;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 4 || offset + len > bytes.length) return null;
  let id = 0;
  for (let i = 0; i < len; i += 1) {
    id = (id * 256) + bytes[offset + i];
  }
  return { id, len };
}

function readVintSize(bytes, offset) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 8 || offset + len > bytes.length) return null;
  let value = first & (mask - 1);
  let allOnes = value === (mask - 1);
  for (let i = 1; i < len; i += 1) {
    const b = bytes[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value, len, unknown: allOnes };
}

function encodeVintSize(value, width) {
  const out = new Uint8Array(width);
  let v = Math.floor(value);
  for (let i = width - 1; i >= 0; i -= 1) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  out[0] |= (0x80 >> (width - 1));
  return out;
}

function minVintWidth(value) {
  for (let w = 1; w <= 8; w += 1) {
    const maxVal = Math.pow(2, 7 * w) - 2;
    if (value <= maxVal) return w;
  }
  return 8;
}

function readUintBE(bytes, offset, len) {
  let v = 0;
  for (let i = 0; i < len; i += 1) v = v * 256 + bytes[offset + i];
  return v;
}

function writeFloatBE(bytes, offset, len, num) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, len);
  if (len === 4) view.setFloat32(0, num, false);
  else if (len === 8) view.setFloat64(0, num, false);
}

// === PATCH_WEBM_BUFFER ===
export function patchWebmBuffer(inputBytes, durationMs) {
  if (!(inputBytes instanceof Uint8Array) || inputBytes.length < 16) return inputBytes;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return inputBytes;

  const bytes = new Uint8Array(inputBytes);
  const head = readVintId(bytes, 0);
  if (!head || head.id !== ID_EBML) return inputBytes;
  const headSize = readVintSize(bytes, head.len);
  if (!headSize || headSize.unknown) return inputBytes;

  // Locate Segment
  const segOffset = head.len + headSize.len + headSize.value;
  const segId = readVintId(bytes, segOffset);
  if (!segId || segId.id !== ID_SEGMENT) return inputBytes;
  const segSizeOffset = segOffset + segId.len;
  const segSize = readVintSize(bytes, segSizeOffset);
  if (!segSize) return inputBytes;

  const segDataStart = segSizeOffset + segSize.len;
  const segDataEnd = segSize.unknown ? bytes.length : Math.min(bytes.length, segDataStart + segSize.value);

  // Scan top-level Segment children for Info (0x1549A966)
  let pos = segDataStart;
  let infoOffset = -1;
  let infoSizeOffset = -1;
  let infoSize = null;

  while (pos < segDataEnd) {
    const elId = readVintId(bytes, pos);
    if (!elId) break;
    const elSize = readVintSize(bytes, pos + elId.len);
    if (!elSize) break;
    if (elId.id === ID_INFO) {
      infoOffset = pos;
      infoSizeOffset = pos + elId.len;
      infoSize = elSize;
      break;
    }
    if (elSize.unknown) break;
    pos += elId.len + elSize.len + elSize.value;
  }

  if (infoOffset === -1 || !infoSize || infoSize.unknown) return inputBytes;

  const infoDataStart = infoSizeOffset + infoSize.len;
  const infoDataEnd = Math.min(bytes.length, infoDataStart + infoSize.value);

  // Scan Info children for TimecodeScale & existing Duration
  let timecodeScale = 1000000;
  let durDataOffset = -1;
  let durDataLen = 0;

  let ipos = infoDataStart;
  while (ipos < infoDataEnd) {
    const cid = readVintId(bytes, ipos);
    if (!cid) break;
    const csz = readVintSize(bytes, ipos + cid.len);
    if (!csz || csz.unknown) break;
    const cData = ipos + cid.len + csz.len;
    if (cid.id === ID_TIMECODE_SCALE && csz.value > 0 && csz.value <= 8) {
      timecodeScale = readUintBE(bytes, cData, csz.value) || 1000000;
    } else if (cid.id === ID_DURATION && (csz.value === 4 || csz.value === 8)) {
      durDataOffset = cData;
      durDataLen = csz.value;
    }
    ipos = cData + csz.value;
  }

  const scaledDuration = durationMs * (1000000 / timecodeScale);

  // Case A: Duration element already present — overwrite in place
  if (durDataOffset !== -1) {
    writeFloatBE(bytes, durDataOffset, durDataLen, scaledDuration);
    return bytes;
  }

  // Case B: Insert 11-byte Duration element [0x44, 0x89, 0x88, ...float64 BE] at end of Info
  const durEl = new Uint8Array(11);
  durEl[0] = 0x44;
  durEl[1] = 0x89;
  durEl[2] = 0x88; // VINT size = 8
  writeFloatBE(durEl, 3, 8, scaledDuration);

  const newInfoPayloadSize = infoSize.value + durEl.length;
  const newInfoSizeWidth = Math.max(infoSize.len, minVintWidth(newInfoPayloadSize));
  const encodedInfoSize = encodeVintSize(newInfoPayloadSize, newInfoSizeWidth);
  const sizeGrowth = (newInfoSizeWidth - infoSize.len) + durEl.length;

  const out = new Uint8Array(bytes.length + sizeGrowth);
  let w = 0;
  out.set(bytes.subarray(0, infoSizeOffset), w);
  w += infoSizeOffset;
  out.set(encodedInfoSize, w);
  w += encodedInfoSize.length;
  out.set(bytes.subarray(infoDataStart, infoDataEnd), w);
  w += (infoDataEnd - infoDataStart);
  out.set(durEl, w);
  w += durEl.length;
  out.set(bytes.subarray(infoDataEnd), w);

  // If Segment had a finite VINT size, bump it by sizeGrowth
  if (!segSize.unknown) {
    const nextSegVal = segSize.value + sizeGrowth;
    if (minVintWidth(nextSegVal) <= segSize.len) {
      out.set(encodeVintSize(nextSegVal, segSize.len), segSizeOffset);
    }
  }

  return out;
}

// === PATCH_WEBM_DURATION ===
export async function patchWebmDuration(blob, durationMs) {
  if (!blob) return blob;
  const mime = String(blob.type || '').toLowerCase();
  if (mime.includes('mp4')) return blob;
  try {
    const ab = await blob.arrayBuffer();
    const patched = patchWebmBuffer(new Uint8Array(ab), durationMs);
    return new Blob([patched], { type: blob.type || 'video/webm' });
  } catch {
    return blob;
  }
}
