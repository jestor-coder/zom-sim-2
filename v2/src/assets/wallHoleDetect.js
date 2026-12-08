// === WALL_HOLE_DETECT ===
// Measures the actual opening (hole) bounding box inside a normalized modular wall piece
// (wallWindow.glb / wallDoorway.glb) by projecting non-glass triangles onto the wall's
// local XY plane. Eliminates fixed frame offsets completely.

import * as THREE from 'three';

const GRID_X = 100;
const GRID_Y = 150;

export const DEFAULT_WINDOW_HOLE = Object.freeze({
  minX: -0.7, maxX: 0.7, minY: 0.9, maxY: 2.15,
  centerX: 0, centerY: 1.525, width: 1.4, height: 1.25,
});

export const DEFAULT_DOOR_HOLE = Object.freeze({
  minX: -0.7, maxX: 0.7, minY: 0, maxY: 2.15,
  centerX: 0, centerY: 1.075, width: 1.4, height: 2.15,
});

function edge2D(ax, ay, bx, by, px, py) {
  return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
}

function rasterTriangleXY(solid, x0, y0, x1, y1, x2, y2, halfW, tileSizeM, wallHeightM) {
  const area = edge2D(x0, y0, x1, y1, x2, y2);
  if (Math.abs(area) < 1e-6) return;

  const toIx = (x) => ((x + halfW) / tileSizeM) * GRID_X;
  const toIy = (y) => (y / wallHeightM) * GRID_Y;

  const minIx = Math.max(0, Math.floor(Math.min(toIx(x0), toIx(x1), toIx(x2))));
  const maxIx = Math.min(GRID_X - 1, Math.ceil(Math.max(toIx(x0), toIx(x1), toIx(x2))));
  const minIy = Math.max(0, Math.floor(Math.min(toIy(y0), toIy(y1), toIy(y2))));
  const maxIy = Math.min(GRID_Y - 1, Math.ceil(Math.max(toIy(y0), toIy(y1), toIy(y2))));

  const sign = area > 0 ? 1 : -1;
  for (let iy = minIy; iy <= maxIy; iy += 1) {
    const py = ((iy + 0.5) / GRID_Y) * wallHeightM;
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      if (solid[iy * GRID_X + ix]) continue;
      const px = -halfW + ((ix + 0.5) / GRID_X) * tileSizeM;
      const e0 = edge2D(x0, y0, x1, y1, px, py) * sign;
      const e1 = edge2D(x1, y1, x2, y2, px, py) * sign;
      const e2 = edge2D(x2, y2, x0, y0, px, py) * sign;
      if (e0 >= -1e-5 && e1 >= -1e-5 && e2 >= -1e-5) {
        solid[iy * GRID_X + ix] = 1;
      }
    }
  }
}

function findEmptyComponents(solid) {
  const visited = new Uint8Array(GRID_X * GRID_Y);
  const comps = [];
  const queue = new Int32Array(GRID_X * GRID_Y);

  for (let iy = 0; iy < GRID_Y; iy += 1) {
    for (let ix = 0; ix < GRID_X; ix += 1) {
      const start = iy * GRID_X + ix;
      if (solid[start] || visited[start]) continue;

      let head = 0;
      let tail = 0;
      queue[tail] = start;
      tail += 1;
      visited[start] = 1;

      let minX = ix; let maxX = ix; let minY = iy; let maxY = iy;
      let touchesLeft = false; let touchesRight = false;
      let touchesTop = false; let touchesBottom = false;

      while (head < tail) {
        const cur = queue[head];
        head += 1;
        const cx = cur % GRID_X;
        const cy = Math.floor(cur / GRID_X);
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        if (cx <= 1) touchesLeft = true;
        if (cx >= GRID_X - 2) touchesRight = true;
        if (cy <= 2) touchesBottom = true;
        if (cy >= GRID_Y - 2) touchesTop = true;

        const nbrs = [
          cx > 0 ? cur - 1 : -1,
          cx + 1 < GRID_X ? cur + 1 : -1,
          cy > 0 ? cur - GRID_X : -1,
          cy + 1 < GRID_Y ? cur + GRID_X : -1,
        ];
        for (const n of nbrs) {
          if (n >= 0 && !solid[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail] = n;
            tail += 1;
          }
        }
      }

      comps.push({
        area: tail, minX, maxX, minY, maxY,
        touchesLeft, touchesRight, touchesTop, touchesBottom,
      });
    }
  }
  return comps;
}

// === DETECT_WALL_HOLE ===
export function detectWallHole(normalizedRoot, kind, { tileSizeM = 2, wallHeightM = 3.0, isGlassFn = null } = {}) {
  const fallback = kind === 'modular_doorway' ? DEFAULT_DOOR_HOLE : DEFAULT_WINDOW_HOLE;
  if (!normalizedRoot) return { ...fallback };

  normalizedRoot.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(normalizedRoot.matrixWorld).invert();
  const halfW = tileSizeM * 0.5;
  const solid = new Uint8Array(GRID_X * GRID_Y);

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const toRoot = new THREE.Matrix4();

  normalizedRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry?.attributes?.position) return;
    if (isGlassFn && isGlassFn(child)) return;
    const pos = child.geometry.attributes.position;
    const idx = child.geometry.index;
    toRoot.multiplyMatrices(rootInv, child.matrixWorld);

    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t += 1) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      v0.fromBufferAttribute(pos, i0).applyMatrix4(toRoot);
      v1.fromBufferAttribute(pos, i1).applyMatrix4(toRoot);
      v2.fromBufferAttribute(pos, i2).applyMatrix4(toRoot);
      rasterTriangleXY(solid, v0.x, v0.y, v1.x, v1.y, v2.x, v2.y, halfW, tileSizeM, wallHeightM);
    }
  });

  const comps = findEmptyComponents(solid);
  let chosen = null;

  if (kind === 'modular_window') {
    // Union of all interior empty components (handles mullions/crossbars splitting the opening)
    const interior = comps.filter((c) => !c.touchesLeft && !c.touchesRight && !c.touchesTop && !c.touchesBottom && c.area >= 12);
    if (interior.length > 0) {
      chosen = {
        minX: Math.min(...interior.map((c) => c.minX)),
        maxX: Math.max(...interior.map((c) => c.maxX)),
        minY: Math.min(...interior.map((c) => c.minY)),
        maxY: Math.max(...interior.map((c) => c.maxY)),
      };
    }
  } else if (kind === 'modular_doorway') {
    // Largest empty component touching bottom edge and bounded on left, right, and top
    const doorCands = comps.filter((c) => !c.touchesLeft && !c.touchesRight && !c.touchesTop && c.touchesBottom && c.area >= 30);
    if (doorCands.length > 0) {
      doorCands.sort((a, b) => b.area - a.area);
      chosen = doorCands[0];
    }
  }

  if (!chosen) return { ...fallback };

  const minX = -halfW + (chosen.minX / GRID_X) * tileSizeM;
  const maxX = -halfW + ((chosen.maxX + 1) / GRID_X) * tileSizeM;
  const minY = kind === 'modular_doorway' ? 0 : (chosen.minY / GRID_Y) * wallHeightM;
  const maxY = ((chosen.maxY + 1) / GRID_Y) * wallHeightM;
  const width = maxX - minX;
  const height = maxY - minY;

  if (width < 0.25 || height < 0.25 || width > tileSizeM * 0.98 || height > wallHeightM * 0.98) {
    return { ...fallback };
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    centerX: (minX + maxX) * 0.5,
    centerY: (minY + maxY) * 0.5,
    width,
    height,
  };
}

// === TRANSFORM_HOLE_TO_WORLD ===
// Rotates local hole bounds into world coordinates matching Three.js rotation.y = rotY.
export function transformHoleToWorld(hole, pose, yBase, rotY, wallT) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const cx = pose.x + hole.centerX * cos;
  const cy = yBase + hole.centerY;
  const cz = pose.z - hole.centerX * sin;
  const isNS = Math.abs(cos) >= Math.abs(sin);
  const spanX = isNS ? hole.width : wallT;
  const spanZ = isNS ? wallT : hole.width;

  return {
    cx,
    cy,
    cz,
    minX: cx - spanX * 0.5,
    maxX: cx + spanX * 0.5,
    minY: yBase + hole.minY,
    maxY: yBase + hole.maxY,
    minZ: cz - spanZ * 0.5,
    maxZ: cz + spanZ * 0.5,
    width: hole.width,
    height: hole.height,
    isNS,
    cos,
    sin,
  };
}
