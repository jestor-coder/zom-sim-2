// === PROCEDURAL_TEXTURES ===
// Zero-asset procedural HTML5 canvas textures for stylized sunlit low-poly visuals:
// - High-detail mottled grass, dirt footpath, grained asphalt + curbs, and helipad terrain texture
// - Horizontal wooden clapboard house siding, town brick/plaster, and overlapping roof shingles
// - Soft radial contact-shadow disc texture for grounding survivors & zombies on all quality levels.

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

  // 1. Base tiles with natural multi-tone variation & subtle surface grain
  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      const kind = grid[tz][tx];
      const baseHex = colors.terrain[kind] || colors.terrain.lawn || '#6a9955';
      const n = hash2d(tx, tz);
      const px = tx * TILE_PX, pz = tz * TILE_PX;

      if (kind === 'lawn' || kind === 'park' || kind === 'forest') {
        const tone = (n - 0.5) * 0.065;
        ctx.fillStyle = shadeHex(baseHex, tone);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        // Subtle sunlit grass mottling patches
        for (let k = 0; k < 4; k += 1) {
          const rx = hash2d(tx * 7 + k, tz * 13 + k);
          const rz = hash2d(tx * 11 + k, tz * 5 + k);
          ctx.fillStyle = k % 2 === 0 ? 'rgba(255,248,196,0.065)' : 'rgba(24,52,22,0.08)';
          ctx.fillRect(px + Math.floor(rx * (TILE_PX - 5)), pz + Math.floor(rz * (TILE_PX - 5)), 5, 4);
        }
      } else if (kind === 'road') {
        ctx.fillStyle = shadeHex(baseHex, (n - 0.5) * 0.03);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        // Subtle asphalt grain + tiny cracks
        for (let k = 0; k < 5; k += 1) {
          const rx = hash2d(tx * 17 + k, tz * 19 + k);
          const rz = hash2d(tx * 23 + k, tz * 7 + k);
          ctx.fillStyle = k % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.09)';
          ctx.fillRect(px + Math.floor(rx * TILE_PX), pz + Math.floor(rz * TILE_PX), 2, 2);
        }
      } else if (kind === 'sidewalk' || kind === 'plaza' || kind === 'parking') {
        ctx.fillStyle = shadeHex(baseHex, (n - 0.5) * 0.04);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        ctx.strokeStyle = 'rgba(0,0,0,0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, pz + 0.5, TILE_PX - 1, TILE_PX - 1);
      } else if (kind === 'dirt' || kind === 'path') {
        ctx.fillStyle = shadeHex(baseHex, (n - 0.5) * 0.06);
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
        ctx.fillStyle = 'rgba(92,64,40,0.12)';
        ctx.fillRect(px + 3, pz + 4, 6, 4);
        ctx.fillRect(px + 13, pz + 14, 5, 4);
      } else {
        ctx.fillStyle = baseHex;
        ctx.fillRect(px, pz, TILE_PX, TILE_PX);
      }
    }
  }

  // 2. Concrete curbs along road edges + crisp road center dashes
  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      if (grid[tz][tx] !== 'road') continue;
      const px = tx * TILE_PX, pz = tz * TILE_PX;
      const e = tx + 1 < size && grid[tz][tx + 1] === 'road';
      const w = tx > 0 && grid[tz][tx - 1] === 'road';
      const s = tz + 1 < size && grid[tz + 1][tx] === 'road';
      const n = tz > 0 && grid[tz - 1][tx] === 'road';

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

  // 3. Crisp helipad markings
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

const cachedTextures = new Map();

function makeRepeatingTexture(key, drawFn, repeatX = 2, repeatY = 2) {
  if (cachedTextures.has(key)) return cachedTextures.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 128;
  drawFn(canvas.getContext('2d'), 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  cachedTextures.set(key, tex);
  return tex;
}

export function getSidingTexture() {
  return makeRepeatingTexture('house_siding', (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    const rows = 8, rh = h / rows;
    for (let i = 0; i < rows; i += 1) {
      const y = i * rh;
      const grad = ctx.createLinearGradient(0, y, 0, y + rh);
      grad.addColorStop(0, '#fcfcfc');
      grad.addColorStop(0.84, '#efefef');
      grad.addColorStop(1, '#c8c8c8');
      ctx.fillStyle = grad;
      ctx.fillRect(0, y, w, rh);
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(0, y + rh - 1.5, w, 1.5);
    }
  }, 1, 1);
}

export function getBrickTexture() {
  return makeRepeatingTexture('town_brick', (ctx, w, h) => {
    ctx.fillStyle = '#dcdcdc'; ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 4, rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r += 1) {
      const off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c += 1) {
        const shade = 232 + Math.floor((hash2d(c + 5, r + 9) - 0.5) * 28);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(c * cw + off + 1, r * rh + 1, cw - 2, rh - 2);
      }
    }
  }, 1, 1);
}

export function getShingleTexture() {
  return makeRepeatingTexture('roof_shingle', (ctx, w, h) => {
    ctx.fillStyle = '#cccccc'; ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 6, rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r += 1) {
      const off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c += 1) {
        const shade = 225 + Math.floor((hash2d(c + 13, r * 3) - 0.5) * 34);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(c * cw + off + 1, r * rh + 1, cw - 2, rh - 2);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(0, (r + 1) * rh - 2, w, 2);
    }
  }, 2, 2);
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
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  cachedTextures.set('contact_shadow', tex);
  return tex;
}
