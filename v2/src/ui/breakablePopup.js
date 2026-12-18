// === BREAKABLE_POPUP ===
// When the IPs overlay is ON, tapping a window, door, or furniture piece opens a
// compact popup with Break / Barricade / Reset wired directly to world mutators.

import * as THREE from 'three';
import { isBreakableObject } from '../world/worldIndex.js';

function getPickBox(obj) {
  const mb = obj.meshBounds;
  if (mb) {
    return new THREE.Box3(
      new THREE.Vector3(mb.minX - 0.12, Math.max(0, mb.minY), mb.minZ - 0.12),
      new THREE.Vector3(mb.maxX + 0.12, Math.max(0.9, mb.maxY), mb.maxZ + 0.12)
    );
  }
  const bd = obj.bounds || { sizeX: 1.2, sizeY: 1.5, sizeZ: 1.2 };
  const hx = Math.max(0.45, bd.sizeX * 0.5 + 0.12);
  const hz = Math.max(0.45, bd.sizeZ * 0.5 + 0.12);
  return new THREE.Box3(
    new THREE.Vector3(obj.pose.x - hx, 0, obj.pose.z - hz),
    new THREE.Vector3(obj.pose.x + hx, Math.max(0.9, bd.sizeY), obj.pose.z + hz)
  );
}

export function createBreakablePopup(rootElement, domElement, { world, camera = null, getCamera = null, isEnabled }) {
  const popup = document.createElement('div');
  popup.className = 'break-popup';
  popup.hidden = true;

  const topRow = document.createElement('div');
  topRow.className = 'break-popup-head';

  const titleEl = document.createElement('span');
  titleEl.className = 'break-popup-title';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'break-popup-close';
  closeBtn.textContent = '×';

  topRow.appendChild(titleEl);
  topRow.appendChild(closeBtn);
  popup.appendChild(topRow);

  const infoEl = document.createElement('div');
  infoEl.className = 'break-popup-info';
  popup.appendChild(infoEl);

  const btnRow = document.createElement('div');
  btnRow.className = 'break-popup-actions';

  const breakBtn = document.createElement('button');
  breakBtn.type = 'button';
  breakBtn.className = 'hud-btn break-btn-danger';
  breakBtn.textContent = 'Break';

  const barricadeBtn = document.createElement('button');
  barricadeBtn.type = 'button';
  barricadeBtn.className = 'hud-btn';
  barricadeBtn.textContent = 'Barricade';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'hud-btn';
  resetBtn.textContent = 'Reset';

  btnRow.append(breakBtn, barricadeBtn, resetBtn);
  popup.appendChild(btnRow);
  rootElement.appendChild(popup);

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitPoint = new THREE.Vector3();

  let selectedId = null;
  let downPos = null;

  function hide() {
    selectedId = null;
    popup.hidden = true;
  }

  function refreshPopup() {
    if (!selectedId) { hide(); return; }
    const obj = world.getObject(selectedId);
    if (!obj || !isBreakableObject(obj)) { hide(); return; }

    titleEl.textContent = `${obj.name || obj.id} (${obj.kind})`;
    const st = obj.props?.state || 'intact';
    const hp = obj.props?.hp ?? 0;
    const maxHp = obj.props?.maxHp ?? hp;
    const drop = world.getObject(`drop_${obj.id}`);
    const dropNote = drop?.props?.contents?.length
      ? ` · drops: ${drop.props.contents.map((c) => `${c.qty}×${c.item}`).join(', ')}`
      : '';
    infoEl.textContent = `State: ${st} · HP: ${hp}/${maxHp}${dropNote}`;

    barricadeBtn.hidden = obj.kind === 'furniture' || obj.kind === 'fence_segment';
    popup.hidden = false;
  }

  function positionPopup(clientX, clientY) {
    const pad = 12;
    const w = 250;
    const h = 110;
    const left = Math.max(pad, Math.min(window.innerWidth - w - pad, clientX + 12));
    const top = Math.max(60, Math.min(window.innerHeight - h - pad, clientY - 24));
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(top)}px`;
  }

  function pickBreakableAt(clientX, clientY) {
    const rect = domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    const activeCamera = typeof getCamera === 'function' ? getCamera() : camera;
    if (!activeCamera) return null;
    raycaster.setFromCamera(ndc, activeCamera);

    let bestObj = null;
    let bestDist = Infinity;

    for (const obj of world.getObjects()) {
      if (!isBreakableObject(obj)) continue;
      const box = getPickBox(obj);
      const hit = raycaster.ray.intersectBox(box, hitPoint);
      if (!hit) continue;
      const dist = raycaster.ray.origin.distanceTo(hit);
      if (dist < bestDist) {
        bestDist = dist;
        bestObj = obj;
      }
    }
    return bestObj;
  }

  function onPointerDown(e) {
    if (e.button !== 0 || !isEnabled()) return;
    downPos = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }

  function onPointerUp(e) {
    if (!downPos || downPos.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    downPos = null;
    if (moved > 10 || !isEnabled()) return;

    const picked = pickBreakableAt(e.clientX, e.clientY);
    if (!picked) { hide(); return; }
    selectedId = picked.id;
    positionPopup(e.clientX, e.clientY);
    refreshPopup();
  }

  closeBtn.addEventListener('click', hide);
  breakBtn.addEventListener('click', () => {
    if (!selectedId) return;
    world.breakObject(selectedId);
    refreshPopup();
  });
  barricadeBtn.addEventListener('click', () => {
    if (!selectedId) return;
    world.barricade(selectedId);
    refreshPopup();
  });
  resetBtn.addEventListener('click', () => {
    if (!selectedId) return;
    world.resetBreakable(selectedId);
    refreshPopup();
  });

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointerup', onPointerUp);

  function dispose() {
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('pointerup', onPointerUp);
    popup.remove();
  }

  return { hide, refreshPopup, dispose };
}
