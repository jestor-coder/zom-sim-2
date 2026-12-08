// === WINDOW_BUILDER ===
// Code-built square window wall segments driven strictly by settings.json -> windows:
// - 4 wall boxes around a square (size x size) opening at sillHeight above floor
// - 4 thin brown frame boxes (frameWidth wide, deeper than wall) flush on opening edges
// - 1 transparent glass pane (intact), glass removed + jagged shards (broken),
//   and 3 planks across the opening (barricaded). Shared by ground and upper floors.

export const WINDOW_FRAME_COLOR = '#6b4423';
export const WINDOW_SHARD_COLOR = '#bee3f8';

export function getWindowSpec(config) {
  const wCfg = config?.windows || {};
  const size = Number(wCfg.size ?? 1.0);
  const sillHeight = Number(wCfg.sillHeight ?? 1.0);
  const frameWidth = Number(wCfg.frameWidth ?? 0.08);
  return {
    size: Number.isFinite(size) && size > 0.2 ? size : 1.0,
    sillHeight: Number.isFinite(sillHeight) && sillHeight >= 0.1 ? sillHeight : 1.0,
    frameWidth: Number.isFinite(frameWidth) && frameWidth > 0.01 ? frameWidth : 0.08,
  };
}

function unionBoxes(boxes) {
  let minX = Infinity; let maxX = -Infinity;
  let minY = Infinity; let maxY = -Infinity;
  let minZ = Infinity; let maxZ = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x - b.sx * 0.5);
    maxX = Math.max(maxX, b.x + b.sx * 0.5);
    minY = Math.min(minY, b.y - b.sy * 0.5);
    maxY = Math.max(maxY, b.y + b.sy * 0.5);
    minZ = Math.min(minZ, b.z - b.sz * 0.5);
    maxZ = Math.max(maxZ, b.z + b.sz * 0.5);
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

// === APPEND_CODE_WINDOW ===
// Emits instanced box descriptors for one window wall segment (ground or upper floor)
// and returns exact world-space openingBox and frameBox for collision & WC-25.
export function appendCodeWindow(buckets, opts) {
  const {
    cx,
    cz,
    yBase = 0,
    facing = 'N',
    tileSizeM = 2.0,
    wallHeightM = 3.0,
    wallT = 0.34,
    winSpec,
    state = 'intact',
    glass = 'intact',
    boarded = false,
  } = opts;

  const isNS = facing === 'N' || facing === 'S';
  const openSize = Math.min(
    winSpec.size,
    tileSizeM - 0.1,
    Math.max(0.2, wallHeightM - winSpec.sillHeight - 0.1)
  );
  const sillH = winSpec.sillHeight;
  const fw = Math.min(winSpec.frameWidth, openSize * 0.25);

  const yBot = yBase + sillH;
  const yTop = yBot + openSize;
  const cy = yBot + openSize * 0.5;
  const topH = Math.max(0.05, wallHeightM - (sillH + openSize));
  const sideW = Math.max(0.05, (tileSizeM - openSize) * 0.5);
  const sideOffset = openSize * 0.5 + sideW * 0.5;

  // 1. Wall segment = 4 boxes around the square opening (same thickness, height & building tint)
  if (buckets.wallBoxes) {
    buckets.wallBoxes.push(
      // Bottom sill wall
      { x: cx, y: yBase + sillH * 0.5, z: cz, sx: isNS ? tileSizeM : wallT, sy: sillH, sz: isNS ? wallT : tileSizeM },
      // Top header wall
      { x: cx, y: yTop + topH * 0.5, z: cz, sx: isNS ? tileSizeM : wallT, sy: topH, sz: isNS ? wallT : tileSizeM },
      // Left pillar
      {
        x: isNS ? cx - sideOffset : cx,
        y: cy,
        z: isNS ? cz : cz - sideOffset,
        sx: isNS ? sideW : wallT,
        sy: openSize,
        sz: isNS ? wallT : sideW,
      },
      // Right pillar
      {
        x: isNS ? cx + sideOffset : cx,
        y: cy,
        z: isNS ? cz : cz + sideOffset,
        sx: isNS ? sideW : wallT,
        sy: openSize,
        sz: isNS ? wallT : sideW,
      }
    );
  }

  // 2. Frame = 4 thin brown boxes (frameWidth wide, deeper than wall) flush on opening edges
  const frameDepth = wallT + 0.06;
  const halfJamb = openSize * 0.5 - fw * 0.5;
  const innerH = Math.max(0.05, openSize - fw * 2);

  const framePieces = [
    // Bottom bar
    { x: cx, y: yBot + fw * 0.5, z: cz, sx: isNS ? openSize : frameDepth, sy: fw, sz: isNS ? frameDepth : openSize },
    // Top bar
    { x: cx, y: yTop - fw * 0.5, z: cz, sx: isNS ? openSize : frameDepth, sy: fw, sz: isNS ? frameDepth : openSize },
    // Left jamb
    {
      x: isNS ? cx - halfJamb : cx,
      y: cy,
      z: isNS ? cz : cz - halfJamb,
      sx: isNS ? fw : frameDepth,
      sy: innerH,
      sz: isNS ? frameDepth : fw,
    },
    // Right jamb
    {
      x: isNS ? cx + halfJamb : cx,
      y: cy,
      z: isNS ? cz : cz + halfJamb,
      sx: isNS ? fw : frameDepth,
      sy: innerH,
      sz: isNS ? frameDepth : fw,
    },
  ];
  if (buckets.frameBoxes) {
    for (const p of framePieces) buckets.frameBoxes.push(p);
  }

  // 3. Glass pane (intact) OR glass removed + shards (broken)
  const isBroken = state === 'broken' || glass === 'broken';
  const innerSpan = Math.max(0.05, openSize - fw * 2);

  if (!isBroken) {
    if (buckets.glassBoxes) {
      buckets.glassBoxes.push({
        x: cx,
        y: cy,
        z: cz,
        sx: isNS ? innerSpan : 0.06,
        sy: innerSpan,
        sz: isNS ? 0.06 : innerSpan,
      });
    }
  } else if (buckets.shardBoxes) {
    // Jagged glass shards remaining along the bottom sill & upper corners
    const shardSpecs = [
      { u: -0.34, v: 0.09, w: 0.16, h: 0.16 },
      { u: -0.10, v: 0.06, w: 0.14, h: 0.11 },
      { u: 0.18, v: 0.08, w: 0.17, h: 0.15 },
      { u: 0.36, v: 0.11, w: 0.12, h: 0.20 },
      { u: -0.35, v: 0.90, w: 0.14, h: 0.14 },
    ];
    for (const sh of shardSpecs) {
      const along = sh.u * innerSpan;
      const sy = yBot + fw + sh.v * innerSpan;
      buckets.shardBoxes.push({
        x: isNS ? cx + along : cx,
        y: sy,
        z: isNS ? cz : cz + along,
        sx: isNS ? sh.w * innerSpan : 0.05,
        sy: sh.h * innerSpan,
        sz: isNS ? 0.05 : sh.w * innerSpan,
      });
    }
  }

  // 4. Barricaded state = 3 wooden planks across the same opening
  if ((state === 'barricaded' || boarded) && buckets.barricadeBoxes) {
    const plankSpan = openSize + 0.14;
    const plankDepth = wallT + 0.12;
    const plankH = Math.min(0.16, openSize * 0.17);
    for (const frac of [0.22, 0.5, 0.78]) {
      buckets.barricadeBoxes.push({
        x: cx,
        y: yBot + openSize * frac,
        z: cz,
        sx: isNS ? plankSpan : plankDepth,
        sy: plankH,
        sz: isNS ? plankDepth : plankSpan,
      });
    }
  }

  const halfX = (isNS ? openSize : wallT) * 0.5;
  const halfZ = (isNS ? wallT : openSize) * 0.5;
  const openingBox = {
    minX: cx - halfX,
    maxX: cx + halfX,
    minY: yBot,
    maxY: yTop,
    minZ: cz - halfZ,
    maxZ: cz + halfZ,
  };
  const frameBox = unionBoxes(framePieces);

  return { openingBox, frameBox };
}
