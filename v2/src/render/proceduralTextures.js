// === PROCEDURAL_TEXTURES ===
// Zero-asset procedural HTML5 canvas textures & bump maps for stylized sunlit low-poly visuals:
// - Mottled grass, dirt footpath, grained asphalt + curbs, and helipad terrain texture
// - Crisp 256x256 horizontal clapboard house siding (beveled grooves + subtle wood/paint grain + bumpMap)
// - Crisp 256x256 architectural grooved masonry/plaster for town/civic/commercial walls (+ bumpMap)
// - Lighter weathered roof shingles (+ bumpMap) & textured flat gravel roofs
// - Metric planar UV projector (applyPlanarWallUVs) so grooves align across ALL wall pieces seamlessly.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

const TILE_PX = 24;

function hash2d(x, y) {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function shadeHex(hex, delta) {
  const c = new THREE.Color(hex || '#888888');
  c.r = Math.max(0, Math.min(1, c.r + delta));
  c.g = Math.max(0, Math.min(1, c.g + delta));
  c.b = Math.max(0, Math.min(1, c.b + delta));
  return `#${c.getHexString()}`;
}

export function buildRichTerrainTexture(world, colors) {
  const { size } = world.getMapInfo();
  const grid = world.getTerrainGrid();
  const canvas = document.createElement('canvas');
  canvas.width = size * TILE_PX;
  canvas.height = size * TILE_PX;
  const ctx = canvas.getContext('2d');

  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      const kind = grid[tz][tx];
      const baseHex = colors.terrain[kind] || colors.terrain.lawn || '#6a9955';
      const n = hash2d(tx, tz);
      const px = tx * TILE_PX, pz = tz * TILE_PX;

      if (kind === 'lawn' || kind === 'yard' || kind === 'park' || kind === 'forest' || kind === 'forest_edge') {
        ctx.fillStyle = shadeHex(baseHex, (n - 0.5) * 0.065);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        for (let k = 0; k < 4; k += 1) {
          const rx = hash2d(tx * 7 + k, tz * 13 + k), rz = hash2d(tx * 11 + k, tz * 5 + k);
          ctx.fillStyle = k % 2 === 0 ? 'rgba(255,248,196,0.065)' : 'rgba(24,52,22,0.08)';
          ctx.fillRect(px + Math.floor(rx * (TILE_PX - 5)), pz + Math.floor(rz * (TILE_PX - 5)), 5, 4);
        }
      } else if (kind === 'road') {
        ctx.fillStyle = shadeHex(baseHex, (n - 0.5) * 0.03);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        for (let k = 0; k < 5; k += 1) {
          const rx = hash2d(tx * 17 + k, tz * 19 + k), rz = hash2d(tx * 23 + k, tz * 7 + k);
          ctx.fillStyle = k % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.09)';
          ctx.fillRect(px + Math.floor(rx * TILE_PX), pz + Math.floor(rz * TILE_PX), 2, 2);
        }
      } else if (kind === 'sidewalk' || kind === 'plaza' || kind === 'parking' || kind === 'park_lot') {
        ctx.fillStyle = shadeHex(baseHex, (n - 0.5) * 0.04);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, pz + 0.5, TILE_PX - 1, TILE_PX - 1);
      } else if (kind === 'dirt' || kind === 'path') {
        ctx.fillStyle = shadeHex(baseHex, (n - 0.5) * 0.06);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        ctx.fillStyle = 'rgba(92,64,40,0.12)';
        ctx.fillRect(px + 3, pz + 4, 6, 4); ctx.fillRect(px + 13, pz + 14, 5, 4);
      } else if (kind === 'water') {
        // L3.20.34: water tiles get park grass; the round pond is painted on top (paintRoundPonds)
        const parkHex = colors.terrain.park || colors.terrain.lawn || '#6a9955';
        ctx.fillStyle = shadeHex(parkHex, (n - 0.5) * 0.065); ctx.fillRect(px, pz, TILE_PX, TILE_PX);
      } else {
        ctx.fillStyle = baseHex; ctx.fillRect(px, pz, TILE_PX, TILE_PX);
      }
    }
  }

  paintHouseFootpaths(ctx, world, grid, size);
  paintRoundPonds(ctx, world, colors);

  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      if (grid[tz][tx] !== 'road') continue;
      const px = tx * TILE_PX, pz = tz * TILE_PX;
      const e = tx + 1 < size && grid[tz][tx + 1] === 'road', w = tx > 0 && grid[tz][tx - 1] === 'road';
      const s = tz + 1 < size && grid[tz + 1][tx] === 'road', n = tz > 0 && grid[tz - 1][tx] === 'road';
      ctx.fillStyle = 'rgba(218, 222, 226, 0.42)';
      if (!n) ctx.fillRect(px, pz, TILE_PX, 2);
      if (!s) ctx.fillRect(px, pz + TILE_PX - 2, TILE_PX, 2);
      if (!w) ctx.fillRect(px, pz, 2, TILE_PX);
      if (!e) ctx.fillRect(px + TILE_PX - 2, pz, 2, TILE_PX);
      ctx.fillStyle = colors.terrain.roadDash || '#ecc94b';
      if ((e || w) && s && !n && tx % 2 === 0) ctx.fillRect(px + 3, pz + TILE_PX - 2, TILE_PX - 6, 3);
      if ((n || s) && e && !w && tz % 2 === 0) ctx.fillRect(px + TILE_PX - 2, pz + 3, 3, TILE_PX - 6);
    }
  }

  for (const pad of world.objectsWith(TAGS.LANDING_ZONE)) {
    const { tx, tz, w, d } = pad.footprint;
    const cx = (tx + w * 0.5) * TILE_PX, cz = (tz + d * 0.5) * TILE_PX;
    const r = Math.min(w, d) * TILE_PX * 0.42;
    ctx.fillStyle = colors.terrain.padRing || '#d2d2d7';
    ctx.beginPath(); ctx.arc(cx, cz, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ecc94b'; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = colors.terrain.padMark || '#20242c'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = colors.terrain.padMark || '#20242c';
    ctx.font = `900 ${Math.round(r * 1.1)}px sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(pad.props?.label || 'H', cx, cz + 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  return texture;
}

// === L3.20.34: DIRT FOOTPATHS (house door -> sidewalk/road), visual only ===
const PATH_STOP_TERRAIN = new Set(['sidewalk', 'road', 'park_lot', 'pad']);
const FACING_VEC = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
function paintHouseFootpaths(ctx, world, grid, size) {
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    if (!/house/i.test(String(b.id))) continue;
    const ip = b.interactionPoints?.enter;
    const v = ip && FACING_VEC[ip.facing];
    if (!v) continue;
    const dx = -v[0], dz = -v[1]; // walk away from the door
    let x = ip.tx, z = ip.tz;
    const tiles = [];
    for (let k = 0; k < 12; k += 1) {
      if (x < 0 || z < 0 || x >= size || z >= size) break;
      const t = grid[z][x];
      if (PATH_STOP_TERRAIN.has(t)) break;
      if (t === 'water' || t === 'jungle') { tiles.length = 0; break; }
      tiles.push({ x, z }); x += dx; z += dz;
    }
    for (const { x: tx, z: tz } of tiles) {
      const cx = (tx + 0.5) * TILE_PX, cz = (tz + 0.5) * TILE_PX;
      const wob = (hash2d(tx * 3, tz * 5) - 0.5) * TILE_PX * 0.07;
      const hw = TILE_PX * 0.34;
      const ox = dx === 0 ? wob : 0, oz = dz === 0 ? wob : 0;
      ctx.fillStyle = 'rgba(120,92,62,0.55)';
      if (dx === 0) ctx.fillRect(cx - hw - 2 + ox, tz * TILE_PX, (hw + 2) * 2, TILE_PX);
      else ctx.fillRect(tx * TILE_PX, cz - hw - 2 + oz, TILE_PX, (hw + 2) * 2);
      ctx.fillStyle = '#9a7650';
      if (dx === 0) ctx.fillRect(cx - hw + ox, tz * TILE_PX, hw * 2, TILE_PX);
      else ctx.fillRect(tx * TILE_PX, cz - hw + oz, TILE_PX, hw * 2);
      ctx.fillStyle = 'rgba(70,50,30,0.22)';
      for (let k = 0; k < 3; k += 1) {
        const r1 = hash2d(tx * 13 + k, tz * 7 + k), r2 = hash2d(tx * 5 + k, tz * 17 + k);
        ctx.fillRect(cx - hw + ox + r1 * (hw * 2 - 3), tz * TILE_PX + r2 * (TILE_PX - 3) + (dz === 0 ? oz + cz - tz * TILE_PX - TILE_PX * 0.5 : 0), 3, 2);
      }
    }
  }
}

// === L3.20.34: ROUND POND WITH MUD EDGE (visual only; collision stays tile-based) ===
function paintRoundPonds(ctx, world, colors) {
  for (const p of world.objectsWith(TAGS.POND)) {
    const fp = p.footprint;
    if (!fp) continue;
    const cx = (fp.tx + fp.w * 0.5) * TILE_PX, cz = (fp.tz + fp.d * 0.5) * TILE_PX;
    const r = Math.min(fp.w, fp.d) * TILE_PX * 0.5;
    const mudR = r + TILE_PX * 0.75;
    ctx.fillStyle = '#6b5236';
    ctx.beginPath(); ctx.arc(cx, cz, mudR, 0, Math.PI * 2); ctx.fill();
    for (let k = 0; k < 40; k += 1) {
      const a = hash2d(k * 7, 3) * Math.PI * 2, rr = r + hash2d(k * 11, 5) * (mudR - r);
      ctx.fillStyle = k % 2 ? 'rgba(40,28,16,0.35)' : 'rgba(150,120,80,0.35)';
      ctx.fillRect(cx + Math.cos(a) * rr - 2, cz + Math.sin(a) * rr - 2, 4, 3);
    }
    const g = ctx.createRadialGradient(cx, cz, r * 0.1, cx, cz, r);
    g.addColorStop(0, '#24506b'); g.addColorStop(0.75, '#3a7ca0'); g.addColorStop(1, colors.terrain.water || '#5aa0dc');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cz, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx - r * 0.2, cz - r * 0.25, r * 0.45, Math.PI * 1.1, Math.PI * 1.6); ctx.stroke();
  }
}

const cachedTextures = new Map();

function makeRepeatingTexture(key, drawFn, { size = 256, repeatX = 1, repeatY = 1, isColor = true } = {}) {
  if (cachedTextures.has(key)) return cachedTextures.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  drawFn(canvas.getContext('2d'), size, size);
  const tex = new THREE.CanvasTexture(canvas);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  cachedTextures.set(key, tex);
  return tex;
}

// Horizontal wooden clapboard siding with crisp shadow grooves, subtle wood grain & staggered seams
export function getSidingTexture() {
  return makeRepeatingTexture('house_siding_v2', (ctx, w, h) => {
    ctx.fillStyle = '#f6f6f6'; ctx.fillRect(0, 0, w, h);
    const rows = 10, rh = h / rows;
    for (let i = 0; i < rows; i += 1) {
      const y = i * rh;
      const baseTone = 240 + Math.floor((hash2d(i * 3, 11) - 0.5) * 16);
      const grad = ctx.createLinearGradient(0, y, 0, y + rh);
      grad.addColorStop(0, `rgb(${Math.min(255, baseTone + 10)},${Math.min(255, baseTone + 10)},${Math.min(255, baseTone + 10)})`);
      grad.addColorStop(0.14, `rgb(${baseTone},${baseTone},${baseTone})`);
      grad.addColorStop(0.82, `rgb(${baseTone - 12},${baseTone - 12},${baseTone - 12})`);
      grad.addColorStop(1, `rgb(${baseTone - 44},${baseTone - 44},${baseTone - 44})`);
      ctx.fillStyle = grad; ctx.fillRect(0, y, w, rh);

      // Fine horizontal wood grain streaks & paint speckle
      for (let g = 0; g < 18; g += 1) {
        const gx = Math.floor(hash2d(i * 19 + g, 3) * w);
        const gy = y + 3 + Math.floor(hash2d(i * 7 + g, 17) * (rh - 7));
        const gw = 14 + Math.floor(hash2d(g, i * 13) * 34);
        ctx.fillStyle = g % 2 === 0 ? 'rgba(0,0,0,0.045)' : 'rgba(255,255,255,0.08)';
        ctx.fillRect(gx, gy, gw, 1.5);
      }

      // Subtle staggered vertical plank butt joint
      const seamX = Math.floor(hash2d(i, 41) * (w - 24)) + 12;
      ctx.fillStyle = 'rgba(0,0,0,0.13)'; ctx.fillRect(seamX, y + 1, 1.5, rh - 3);
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(seamX + 1.5, y + 1, 1, rh - 3);

      // Crisp sunlit top bevel + distinct dark clapboard shadow groove
      ctx.fillStyle = 'rgba(255,255,255,0.34)'; ctx.fillRect(0, y, w, 1.5);
      ctx.fillStyle = 'rgba(0,0,0,0.34)'; ctx.fillRect(0, y + rh - 2.4, w, 2.4);
    }
  }, { size: 256, repeatX: 1, repeatY: 1, isColor: true });
}

export function getSidingBumpTexture() {
  return makeRepeatingTexture('house_siding_bump_v2', (ctx, w, h) => {
    ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, w, h);
    const rows = 10, rh = h / rows;
    for (let i = 0; i < rows; i += 1) {
      const y = i * rh;
      const grad = ctx.createLinearGradient(0, y, 0, y + rh);
      grad.addColorStop(0, '#c8c8c8');
      grad.addColorStop(0.84, '#f2f2f2');
      grad.addColorStop(0.92, '#404040');
      grad.addColorStop(1, '#181818');
      ctx.fillStyle = grad; ctx.fillRect(0, y, w, rh);
    }
  }, { size: 256, repeatX: 1, repeatY: 1, isColor: false });
}

// Architectural grooved paneling + subtle staggered masonry joints & stucco grain for town buildings
export function getTownWallTexture() {
  return makeRepeatingTexture('town_wall_grooved_v2', (ctx, w, h) => {
    ctx.fillStyle = '#d4d4d4'; ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 4, rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r += 1) {
      const y = r * rh, off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c += 1) {
        const shade = 238 + Math.floor((hash2d(c + 5, r + 9) - 0.5) * 18);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(c * cw + off + 1.5, y + 1, cw - 3, rh - 3);
      }
      // Fine plaster/concrete grain
      for (let k = 0; k < 24; k += 1) {
        const gx = Math.floor(hash2d(r * 29 + k, 5) * w);
        const gy = y + 2 + Math.floor(hash2d(r * 13 + k, 23) * (rh - 5));
        ctx.fillStyle = k % 2 === 0 ? 'rgba(0,0,0,0.055)' : 'rgba(255,255,255,0.09)';
        ctx.fillRect(gx, gy, 3, 2);
      }
      // Crisp horizontal architectural groove
      ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fillRect(0, y, w, 1.5);
      ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(0, y + rh - 2.2, w, 2.2);
    }
  }, { size: 256, repeatX: 1, repeatY: 1, isColor: true });
}

export function getTownWallBumpTexture() {
  return makeRepeatingTexture('town_wall_bump_v2', (ctx, w, h) => {
    ctx.fillStyle = '#d8d8d8'; ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 4, rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r += 1) {
      const y = r * rh, off = (r % 2) * (cw * 0.5);
      ctx.fillStyle = '#242424'; ctx.fillRect(0, y + rh - 2.5, w, 2.5);
      for (let c = -1; c <= cols; c += 1) {
        ctx.fillStyle = '#484848'; ctx.fillRect(c * cw + off, y, 2, rh);
      }
    }
  }, { size: 256, repeatX: 1, repeatY: 1, isColor: false });
}

// Keep alias export for backwards compatibility
export const getBrickTexture = getTownWallTexture;

// Brighter, softer weathered shingle texture (preserves lighter roof palette without darkening it)
export function getShingleTexture() {
  return makeRepeatingTexture('roof_shingle_v2', (ctx, w, h) => {
    ctx.fillStyle = '#dedede'; ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 6, rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r += 1) {
      const y = r * rh, off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c += 1) {
        const shade = 240 + Math.floor((hash2d(c + 13, r * 3) - 0.5) * 22);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(c * cw + off + 1, y + 1, cw - 2, rh - 2);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(0, y, w, 1.5);
      ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.fillRect(0, y + rh - 2, w, 2);
    }
  }, { size: 256, repeatX: 2, repeatY: 2, isColor: true });
}

export function getShingleBumpTexture() {
  return makeRepeatingTexture('roof_shingle_bump_v2', (ctx, w, h) => {
    ctx.fillStyle = '#d4d4d4'; ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 6, rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r += 1) {
      const y = r * rh, off = (r % 2) * (cw * 0.5);
      ctx.fillStyle = '#383838'; ctx.fillRect(0, y + rh - 2, w, 2);
      for (let c = -1; c <= cols; c += 1) { ctx.fillStyle = '#606060'; ctx.fillRect(c * cw + off, y, 1.5, rh); }
    }
  }, { size: 256, repeatX: 2, repeatY: 2, isColor: false });
}

export function getFlatRoofTexture() {
  return makeRepeatingTexture('flat_roof_gravel_v2', (ctx, w, h) => {
    ctx.fillStyle = '#ececec'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i += 1) {
      const gx = Math.floor(hash2d(i * 3, 7) * w), gy = Math.floor(hash2d(i * 11, 19) * h);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.14)';
      ctx.fillRect(gx, gy, 3, 3);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.1)'; ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.beginPath(); ctx.moveTo(0, h * 0.5); ctx.lineTo(w, h * 0.5); ctx.stroke();
  }, { size: 256, repeatX: 2, repeatY: 2, isColor: true });
}

// Projects exact metric planar UVs onto cloned modular wall geometry so grooves align seamlessly across all walls
export function applyPlanarWallUVs(srcGeo, localMatrix, tileW = 2.0, tileH = 3.0) {
  const geo = srcGeo.clone();
  const pos = geo.attributes.position;
  if (!pos) return geo;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const nMat = new THREE.Matrix3().getNormalMatrix(localMatrix);
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i).applyMatrix4(localMatrix);
    if (nrm) n.fromBufferAttribute(nrm, i).applyMatrix3(nMat).normalize();
    else n.set(0, 0, 1);
    if (Math.abs(n.y) > 0.72) { uvs[i * 2] = v.x / tileW; uvs[i * 2 + 1] = v.z / tileW; }
    else if (Math.abs(n.x) > Math.abs(n.z)) { uvs[i * 2] = v.z / tileW; uvs[i * 2 + 1] = v.y / tileH; }
    else { uvs[i * 2] = v.x / tileW; uvs[i * 2 + 1] = v.y / tileH; }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

export function getContactShadowTexture() {
  if (cachedTextures.has('contact_shadow')) return cachedTextures.get('contact_shadow');
  const canvas = document.createElement('canvas');
  canvas.width = 64; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(8, 12, 18, 0.52)');
  g.addColorStop(0.55, 'rgba(8, 12, 18, 0.24)');
  g.addColorStop(1, 'rgba(8, 12, 18, 0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  cachedTextures.set('contact_shadow', tex);
  return tex;
}
