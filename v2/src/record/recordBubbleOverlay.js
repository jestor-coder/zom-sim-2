// === RECORD_BUBBLE_OVERLAY ===
// Draws the overhead chat/shout speech bubbles onto recorded frames (Broadcast Rec, Auto-Clip, and the
// Raw 3D Rec mirror canvas), matching the live DOM .chat-bubble look, position and de-overlap.
// The DOM bubbles are HTML, so canvas recording never captured them. Protected recorder.js untouched.


// Copy of chatUi.js resolveBubblePositions (importing chatUi.js would pull in three, which check.html cannot resolve).
function resolveBubblePositions(items = [], { viewportW = 800, viewportH = 400, topSafe = 66, bottomSafe = 76, gap = 8 } = {}) {
  const placed = items.map((it) => {
    const w = Math.max(80, Number(it.w) || 180), h = Math.max(28, Number(it.h) || 52);
    const cx = Math.max(w * 0.5 + 10, Math.min(viewportW - w * 0.5 - 10, Number(it.x) || 0));
    const bottom = Math.max(topSafe + h, Math.min(viewportH - bottomSafe, Number(it.y) || (topSafe + h)));
    return { ...it, w, h, cx, bottom };
  });
  // Sort bottom-most first so newer/lower bubbles anchor near their speaker and others stack cleanly above
  placed.sort((a, b) => (b.bottom - a.bottom) || (a.cx - b.cx));
  for (let i = 0; i < placed.length; i += 1) {
    const cur = placed[i];
    for (let pass = 0; pass < 6; pass += 1) {
      let moved = false;
      for (let j = 0; j < i; j += 1) {
        const prev = placed[j];
        const dx = Math.abs(cur.cx - prev.cx);
        const minX = (cur.w + prev.w) * 0.5 + gap;
        const curTop = cur.bottom - cur.h, prevTop = prev.bottom - prev.h;
        const overlapY = curTop < prev.bottom + gap && cur.bottom > prevTop - gap;
        if (dx < minX && overlapY) {
          const pushedBottom = prevTop - gap;
          if (pushedBottom - cur.h >= topSafe) {
            cur.bottom = pushedBottom;
          } else {
            const dir = cur.cx >= prev.cx ? 1 : -1;
            const tryCx = prev.cx + dir * minX;
            if (tryCx - cur.w * 0.5 >= 10 && tryCx + cur.w * 0.5 <= viewportW - 10) cur.cx = tryCx;
            else cur.cx = Math.max(cur.w * 0.5 + 10, Math.min(viewportW - cur.w * 0.5 - 10, prev.cx - dir * minX));
          }
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  return placed;
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
// Same math as THREE.Vector3.project(camera), without importing three (check.html has no import map).
function projectPoint(x, y, z, camera) {
  if (camera.updateMatrixWorld) camera.updateMatrixWorld();
  if (camera.matrixWorldInverse && camera.matrixWorld) camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  const mul = (e, v) => [e[0] * v[0] + e[4] * v[1] + e[8] * v[2] + e[12] * v[3], e[1] * v[0] + e[5] * v[1] + e[9] * v[2] + e[13] * v[3], e[2] * v[0] + e[6] * v[1] + e[10] * v[2] + e[14] * v[3], e[3] * v[0] + e[7] * v[1] + e[11] * v[2] + e[15] * v[3]];
  let v = mul(camera.matrixWorldInverse.elements, [x, y, z, 1]);
  v = mul(camera.projectionMatrix.elements, v);
  const w = v[3] || 1;
  return { x: v[0] / w, y: v[1] / w, z: v[2] / w };
}

function wrapLines(ctx, text, maxW) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = []; let cur = '';
  for (const wd of words) {
    const t = cur ? `${cur} ${wd}` : wd;
    if (cur && ctx.measureText(t).width > maxW) { lines.push(cur); cur = wd; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
}

// v2.L3.20.7: push bubbles off HUD panels/banners (obstacles = [{x, y, w, h}] in the same px space).
function avoidPass(placed, obstacles, { viewportW = 800, viewportH = 400, topSafe = 66, bottomSafe = 76, gap = 8 } = {}) {
  if (!Array.isArray(obstacles) || !obstacles.length) return placed;
  const rectOf = (p, cx = p.cx, bottom = p.bottom) => ({ l: cx - p.w / 2, t: bottom - p.h, r: cx + p.w / 2, b: bottom });
  const hits = (a, o, g) => a.l < o.x + o.w + g && a.r > o.x - g && a.t < o.y + o.h + g && a.b > o.y - g;
  const hitsObs = (a) => obstacles.some((o) => hits(a, o, 2));
  const hitsBubbles = (cur, rc) => placed.some((p) => p !== cur && hits(rc, { x: p.cx - p.w / 2, y: p.bottom - p.h, w: p.w, h: p.h }, gap - 2));
  for (let pass = 0; pass < 3; pass += 1) {
    let movedAny = false;
    for (const cur of placed) {
      if (!hitsObs(rectOf(cur))) continue;
      const cands = [];
      for (const o of obstacles) {
        cands.push([cur.cx, o.y - gap]);
        cands.push([cur.cx, o.y + o.h + gap + cur.h]);
        cands.push([o.x - gap - cur.w / 2, cur.bottom]);
        cands.push([o.x + o.w + gap + cur.w / 2, cur.bottom]);
      }
      // Fallback grid: nearest free spot anywhere in the safe area
      for (let y = topSafe + cur.h; y <= viewportH - bottomSafe; y += 12) for (let x = cur.w / 2 + 10; x <= viewportW - cur.w / 2 - 10; x += 16) cands.push([x, y]);
      let best = null, bestD = Infinity;
      for (const [cx0, b0] of cands) {
        const cx = Math.max(cur.w / 2 + 10, Math.min(viewportW - cur.w / 2 - 10, cx0));
        const bottom = Math.max(topSafe + cur.h, Math.min(viewportH - bottomSafe, b0));
        const rc = rectOf(cur, cx, bottom);
        if (hitsObs(rc) || hitsBubbles(cur, rc)) continue;
        const d = Math.hypot(cx - cur.cx, bottom - cur.bottom);
        if (d < bestD) { bestD = d; best = { cx, bottom }; }
      }
      if (best) { cur.cx = best.cx; cur.bottom = best.bottom; movedAny = true; }
    }
    if (!movedAny) break;
  }
  return placed;
}

// v2.L3.20.7: first avoid every HUD rect; if a bubble still sits on a key one (radio banner, subtitle,
// top pills), retry against only those key rects, so on small screens bubbles may sit over debug panels
// (bubbles are drawn on top) instead of covering the radio banner.
function avoidHudRects(placed, obstacles, lay = {}) {
  avoidPass(placed, obstacles, lay);
  const hard = (obstacles || []).filter((o) => !o.soft);
  if (hard.length && hard.length < obstacles.length) avoidPass(placed, hard, lay);
  return placed;
}

// bubbles: [{ botId, text, kind, spotlight, name, color }] from chatUi.getActiveBubbles()
export function drawRecordBubbles(ctx, { bubbles = [], bots = [], camera = null, viewW = 0, viewH = 0, hudObstacles = null } = {}) {
  if (!ctx || !camera || !Array.isArray(bubbles) || !bubbles.length) return;
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const vw = viewW || cw, vh = viewH || ch;
  const s = cw / vw; // canvas px per CSS px (device pixel ratio + any compositor downscale)
  const byId = new Map((bots || []).filter(Boolean).map((b) => [b.id, b]));
  ctx.save();
  ctx.scale(s, s);
  const items = [];
  for (const bb of bubbles) {
    const b = byId.get(bb.botId);
    if (!b) continue;
    const projVec = projectPoint(b.x, 2.55, b.z, camera);
    const onScreen = projVec.z >= -1 && projVec.z <= 1 && projVec.x >= -1.05 && projVec.x <= 1.05 && projVec.y >= -1.05 && projVec.y <= 1.05;
    if (!onScreen) continue;
    const shout = bb.kind === 'shout';
    const fs = shout ? 11 : 12;
    ctx.font = `600 ${fs}px ${FONT}`;
    const lines = wrapLines(ctx, bb.text, 230 - 20 - 3);
    let textW = 0; for (const ln of lines) textW = Math.max(textW, ctx.measureText(ln).width);
    ctx.font = `800 10px ${FONT}`;
    const nameW = ctx.measureText(String(bb.name || '').toUpperCase()).width * 1.04;
    const w = Math.min(230, Math.ceil(Math.max(textW, nameW)) + 20 + 3);
    const h = 6 * 2 + 3 + 13 + lines.length * Math.round(fs * 1.3);
    items.push({ bb, shout, fs, lines, w, h, x: (projVec.x * 0.5 + 0.5) * vw, y: (-projVec.y * 0.5 + 0.5) * vh });
  }
  const lay = { viewportW: vw, viewportH: vh, topSafe: 66, bottomSafe: 76, gap: 8 };
  const solved = avoidHudRects(resolveBubblePositions(items, lay), hudObstacles, lay);
  for (const it of solved) {
    const { bb } = it;
    const x = it.cx - it.w / 2, y = it.bottom - it.h;
    const border = it.shout ? 'rgba(246,224,94,0.75)' : (bb.spotlight ? '#fc8181' : (bb.color || '#90cdf4'));
    ctx.save();
    ctx.shadowColor = bb.spotlight ? 'rgba(252,129,129,0.55)' : 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = bb.spotlight ? 14 : 14; ctx.shadowOffsetY = bb.spotlight ? 0 : 4;
    ctx.fillStyle = 'rgba(12,18,28,0.92)';
    roundRectPath(ctx, x, y, it.w, it.h, 12); ctx.fill();
    ctx.restore();
    ctx.lineWidth = 1.5; ctx.strokeStyle = border;
    roundRectPath(ctx, x + 0.75, y + 0.75, it.w - 1.5, it.h - 1.5, 11); ctx.stroke();
    if (it.shout) ctx.globalAlpha = 0.92;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = `800 10px ${FONT}`; ctx.fillStyle = it.shout ? '#f6e05e' : (bb.color || '#90cdf4');
    ctx.fillText(String(bb.name || '').toUpperCase(), it.cx, y + 6 + 1.5);
    ctx.font = `600 ${it.fs}px ${FONT}`; ctx.fillStyle = it.shout ? '#fefcbf' : '#f7fafc';
    it.lines.forEach((ln, i) => ctx.fillText(ln, it.cx, y + 6 + 1.5 + 13 + i * Math.round(it.fs * 1.3), it.w - 23));
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// Mirror canvas for the protected Raw 3D Rec recorder: copies the WebGL frame, then adds bubbles.
export function createRawRecordMirror(sourceCanvas) {
  const canvas = document.createElement('canvas');
  canvas.width = sourceCanvas.width || 640; canvas.height = sourceCanvas.height || 360;
  const ctx = canvas.getContext('2d');
  function draw(opts = {}) {
    if (canvas.width !== sourceCanvas.width || canvas.height !== sourceCanvas.height) { canvas.width = sourceCanvas.width; canvas.height = sourceCanvas.height; }
    ctx.drawImage(sourceCanvas, 0, 0);
    drawRecordBubbles(ctx, opts);
  }
  return { canvas, draw };
}
