// === DEBUG_AGENT_OVERLAY ===
// Optional ?debug=1 agent visuals: survivor view cones, survivor current paths,
// memory pins for the selected survivor, and a compact goal + needs scores readout.
// Off by default (zero-cost no-op unless enabled === true). Throttled for phone FPS.

import * as THREE from 'three';
import { getNeeds } from '../bots/needs.js';

const MAX_PINS = 64;
const PIN_COLOR_ZOMBIE = new THREE.Color('#fc8181');
const PIN_COLOR_WATER = new THREE.Color('#63b3ed');
const PIN_COLOR_LOOT = new THREE.Color('#f6e05e');
const PIN_COLOR_OTHER = new THREE.Color('#68d391');

export function createDebugAgentOverlay(scene, hudRoot, world, config, { enabled = false } = {}) {
  let visible = Boolean(enabled);

  const survCfg = config?.perception?.survivor || { dayM: 40, coneDeg: 120, nightM: 15, flashlightM: 25 };
  const halfConeRad = ((Number(survCfg.coneDeg ?? 120) * 0.5) * Math.PI) / 180;
  const pathY = Number(config?.overlays?.pathYOffset ?? 0.18) + 0.02;

  const root = new THREE.Group();
  root.name = 'debug_agent_overlay';
  root.visible = visible;
  scene.add(root);

  const coneMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#90cdf4'), transparent: true, opacity: 0.6 });
  const pathMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#68e8b8') });
  let coneLines = null;
  let pathLines = null;

  const pinGeo = new THREE.CylinderGeometry(0.14, 0.04, 0.55, 6);
  const pinMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pinInst = new THREE.InstancedMesh(pinGeo, pinMat, MAX_PINS);
  pinInst.count = 0;
  pinInst.frustumCulled = false;
  root.add(pinInst);

  const readout = document.createElement('div');
  readout.className = 'dbg-readout'; readout.style.cssText = 'position:fixed;left:12px;bottom:168px;z-index:14;pointer-events:none;padding:5px 8px;border-radius:7px;background:rgba(12,18,26,0.82);border:1px solid rgba(144,205,244,0.35);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:#e2e8f0;max-width:calc(100vw - 20px);';
  readout.hidden = true;
  if (hudRoot) hudRoot.appendChild(readout);

  const dummy = new THREE.Object3D();
  let accumSec = 1;

  function rebuildLines(ref, verts, mat) {
    if (ref) { ref.geometry.dispose(); root.remove(ref); }
    if (!verts.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const lines = new THREE.LineSegments(geo, mat);
    root.add(lines);
    return lines;
  }

  function setVisible(next) {
    visible = Boolean(next);
    root.visible = visible;
    if (!visible) readout.hidden = true;
    else accumSec = 1;
    return visible;
  }

  function sync(dt, { bots = [], getBotGoal = null, selectedBotId = null, timeInfo = null } = {}) {
    if (!visible) return;
    accumSec += Math.max(0, Number(dt) || 0);
    if (accumSec < 0.16) return;
    accumSec = 0;

    const alive = Array.isArray(bots) ? bots.filter((b) => b && !b.dead) : [];
    if (!alive.length) {
      coneLines = rebuildLines(coneLines, [], coneMat);
      pathLines = rebuildLines(pathLines, [], pathMat);
      pinInst.count = 0;
      readout.hidden = true;
      return;
    }

    const isNight = Boolean(timeInfo?.isNight);
    const coneVerts = [];
    const pathVerts = [];

    for (const b of alive) {
      const hasLight = typeof b.hasItem === 'function' && b.hasItem('flashlight', 1);
      const range = isNight
        ? (hasLight ? Number(survCfg.flashlightM ?? 25) : Number(survCfg.nightM ?? 15))
        : Number(survCfg.dayM ?? 40);
      const visRange = Math.min(range, 24); // keep debug cone crisp & readable on phone screens
      const f = Number(b.facing) || 0;
      const a0 = f - halfConeRad;
      const a1 = f + halfConeRad;
      const cy = 0.28;
      coneVerts.push(b.x, cy, b.z, b.x + Math.sin(a0) * visRange, cy, b.z + Math.cos(a0) * visRange);
      coneVerts.push(b.x, cy, b.z, b.x + Math.sin(a1) * visRange, cy, b.z + Math.cos(a1) * visRange);
      const arcSegs = 5;
      for (let i = 0; i < arcSegs; i += 1) {
        const t0 = a0 + (a1 - a0) * (i / arcSegs);
        const t1 = a0 + (a1 - a0) * ((i + 1) / arcSegs);
        coneVerts.push(
          b.x + Math.sin(t0) * visRange, cy, b.z + Math.cos(t0) * visRange,
          b.x + Math.sin(t1) * visRange, cy, b.z + Math.cos(t1) * visRange
        );
      }

      if (Array.isArray(b.path) && b.pathIndex < b.path.length) {
        let px = b.x; let pz = b.z;
        for (let i = b.pathIndex; i < b.path.length; i += 1) {
          const c = world.tileToWorldCenter(b.path[i].tx, b.path[i].tz);
          pathVerts.push(px, pathY, pz, c.x, pathY, c.z);
          px = c.x; pz = c.z;
        }
      }
    }

    coneLines = rebuildLines(coneLines, coneVerts, coneMat);
    pathLines = rebuildLines(pathLines, pathVerts, pathMat);

    // Selected survivor memory pins & goal/needs readout
    const sel = (selectedBotId && alive.find((b) => b.id === selectedBotId)) || alive[0];
    const memList = sel?.memory ? sel.memory.recall(null, sel).slice(0, MAX_PINS) : [];
    for (let i = 0; i < memList.length; i += 1) {
      const m = memList[i];
      dummy.position.set(m.x, 0.45, m.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pinInst.setMatrixAt(i, dummy.matrix);
      const col = m.kind === 'zombie' ? PIN_COLOR_ZOMBIE
        : (m.kind === 'water_source' ? PIN_COLOR_WATER
          : ((m.state === 'has_loot' || m.state === 'nofood') ? PIN_COLOR_LOOT : PIN_COLOR_OTHER));
      pinInst.setColorAt(i, col);
    }
    pinInst.count = memList.length;
    pinInst.instanceMatrix.needsUpdate = true;
    if (pinInst.instanceColor) pinInst.instanceColor.needsUpdate = true;

    const goal = getBotGoal ? getBotGoal(sel.id) : null;
    const n = getNeeds(sel);
    readout.hidden = false;
    readout.textContent =
      `[${sel.id}] ${goal ? `${goal.name}(${goal.score})` : 'idle'} | H:${n.hunger} T:${n.thirst} E:${n.energy} F:${n.fear} I:${n.injury} | mem:${sel.memory ? sel.memory.count() : 0}`;
  }

  function dispose() {
    if (coneLines) { coneLines.geometry.dispose(); root.remove(coneLines); }
    if (pathLines) { pathLines.geometry.dispose(); root.remove(pathLines); }
    coneMat.dispose();
    pathMat.dispose();
    pinGeo.dispose();
    pinMat.dispose();
    scene.remove(root);
    readout.remove();
  }

  return { sync, setVisible, isVisible: () => visible, dispose };
}

