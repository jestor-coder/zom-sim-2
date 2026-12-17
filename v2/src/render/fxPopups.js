// === FX_POPUPS ===
// 3D floating combat/trust popups (🩸 BITTEN!, 💀 +1, 🤝 +25 SAVED!, 💔 BETRAYAL!),
// brief combat muzzle/impact flash bursts, and Day 30 helipad green smoke/flare beacon.
// Rendered inside the Three.js scene so they appear in live view, manual ● Rec, AND Auto-Clip!

import * as THREE from 'three';
import { redact } from '../ai/aiStats.js';

function makePopupSprite(text, colorHex = '#f6e05e') {
  const canvas = document.createElement('canvas');
  canvas.width = 384; canvas.height = 88;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(10, 14, 22, 0.9)';
  ctx.strokeStyle = colorHex; ctx.lineWidth = 5;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(8, 8, 368, 72, 18); else ctx.rect(8, 8, 368, 72);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = colorHex;
  ctx.font = '900 30px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(redact(String(text || '')), 192, 46, 344);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 1, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(2.3, 0.52, 1); sp.renderOrder = 30;
  return { sprite: sp, tex, mat };
}

export function createFxPopups(scene) {
  const group = new THREE.Group();
  group.name = 'fx_popups_group';
  scene.add(group);

  const popups = [], sparks = [], tracers = [];
  const sparkGeo = new THREE.SphereGeometry(0.18, 8, 6);
  let flareGroup = null, flareAge = 0;

  function spawnPopup({ x = 0, y = 2.4, z = 0, text = '', color = '#f6e05e', life = 1.65 } = {}) {
    if (!text) return;
    const obj = makePopupSprite(text, color);
    obj.sprite.position.set(Number(x) || 0, Number(y) || 2.4, Number(z) || 0);
    group.add(obj.sprite);
    popups.push({ ...obj, age: 0, life: Math.max(0.5, Number(life) || 1.65), riseSpeed: 0.72 });
    while (popups.length > 24) {
      const old = popups.shift();
      group.remove(old.sprite); old.tex.dispose(); old.mat.dispose();
    }
  }

  function spawnCombatFlash({ x = 0, y = 1.25, z = 0, color = '#ffd966', scale = 1.0 } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.95 });
    const mesh = new THREE.Mesh(sparkGeo, mat);
    mesh.position.set(Number(x) || 0, Number(y) || 1.25, Number(z) || 0);
    mesh.scale.setScalar(scale);
    group.add(mesh);
    sparks.push({ mesh, mat, age: 0, life: 0.22, baseScale: scale });
    while (sparks.length > 18) {
      const old = sparks.shift();
      group.remove(old.mesh); old.mat.dispose();
    }
  }

  function spawnTracer({ fromX = 0, fromY = 1.32, fromZ = 0, toX = 0, toY = 1.25, toZ = 0, color = '#fef08a', life = 0.14 } = {}) {
    const dx = toX - fromX, dy = toY - fromY, dz = toZ - fromZ, len = Math.hypot(dx, dy, dz);
    if (len < 0.25) return;
    const geo = new THREE.CylinderGeometry(0.025, 0.025, len, 5);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.92, depthWrite: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((fromX + toX) * 0.5, (fromY + toY) * 0.5, (fromZ + toZ) * 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
    group.add(mesh);
    tracers.push({ mesh, geo, mat, age: 0, life: Math.max(0.06, Number(life) || 0.14) });
    while (tracers.length > 16) { const old = tracers.shift(); group.remove(old.mesh); old.geo.dispose(); old.mat.dispose(); }
  }

  function setHelipadFlare(active, pos = null) {
    if (!active || !pos) {
      if (flareGroup) {
        flareGroup.traverse((c) => { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
        group.remove(flareGroup); flareGroup = null;
      }
      return;
    }
    if (!flareGroup) {
      flareGroup = new THREE.Group();
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.75, 11, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x48bb78, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false })
      );
      beam.position.y = 5.5;
      const ringGeo = new THREE.RingGeometry(1.1, 1.55, 24); ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x68d391, transparent: true, opacity: 0.7, side: THREE.DoubleSide }));
      ring.position.y = 0.08;
      flareGroup.add(beam, ring);
      flareGroup.userData = { beam, ring };
      group.add(flareGroup);
    }
    flareGroup.position.set(Number(pos.x) || 0, 0, Number(pos.z) || 0);
  }

  function update(rawDt) {
    const dt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const p = popups[i];
      p.age += dt;
      p.sprite.position.y += p.riseSpeed * dt;
      p.mat.opacity = Math.max(0, Math.min(1, (1 - p.age / p.life) * 1.8));
      if (p.age >= p.life) { group.remove(p.sprite); p.tex.dispose(); p.mat.dispose(); popups.splice(i, 1); }
    }
    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const s = sparks[i];
      s.age += dt;
      const t = s.age / s.life;
      s.mesh.scale.setScalar(s.baseScale * (1 + t * 2.2));
      s.mat.opacity = Math.max(0, 1 - t);
      if (s.age >= s.life) { group.remove(s.mesh); s.mat.dispose(); sparks.splice(i, 1); }
    }
    for (let i = tracers.length - 1; i >= 0; i -= 1) {
      const tr = tracers[i]; tr.age += dt;
      tr.mat.opacity = Math.max(0, 1 - tr.age / tr.life);
      if (tr.age >= tr.life) { group.remove(tr.mesh); tr.geo.dispose(); tr.mat.dispose(); tracers.splice(i, 1); }
    }
    if (flareGroup) {
      flareAge += dt;
      flareGroup.userData.beam.material.opacity = 0.28 * (0.88 + Math.sin(flareAge * 4.5) * 0.16);
      flareGroup.userData.ring.scale.setScalar(1 + Math.sin(flareAge * 3.5) * 0.12);
    }
  }

  function dispose() {
    for (const p of popups) { group.remove(p.sprite); p.tex.dispose(); p.mat.dispose(); }
    for (const s of sparks) { group.remove(s.mesh); s.mat.dispose(); }
    for (const tr of tracers) { group.remove(tr.mesh); tr.geo.dispose(); tr.mat.dispose(); }
    popups.length = 0; sparks.length = 0; tracers.length = 0;
    setHelipadFlare(false, null); sparkGeo.dispose(); scene.remove(group);
  }

  return { spawnPopup, spawnCombatFlash, spawnTracer, setHelipadFlare, update, dispose };
}
