// === CHAT_UI ===
// Audience-grade dialogue & radio presentation:
// 1. Live Broadcast Subtitle Bar (bottom-center, auto-hides when quiet, speaker color + outcome pill).
// 2. Crisp 512x160 3D WebGL speech bubbles (shown in manual ● Rec & Raw Clean clips, spawns even mid-bubble!).
// 3. Redesigned 📻 Drama Feed (colored speaker pills, highlight cards for trades/refusals, routine-shout filter).
// 4. End-of-day Diary Card queue (keeps 60-word diaries intact). Zero external libraries.

import * as THREE from 'three';
import { redact } from '../ai/aiStats.js';

function ensureChatStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-chat-ui-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-chat-ui-style';
  s.textContent = [
    '.chat-bubble-layer{position:fixed;inset:0;z-index:27;pointer-events:none;overflow:hidden;}',
    '.chat-bubble{position:absolute;transform:translate(-50%,-100%);max-width:230px;padding:6px 10px;border-radius:12px;background:rgba(12,18,28,0.92);border:1.5px solid var(--spk-color,#90cdf4);color:#f7fafc;font-size:12px;font-weight:600;line-height:1.3;box-shadow:0 4px 14px rgba(0,0,0,0.55);white-space:normal;word-wrap:break-word;}',
    '.chat-bubble-spk{display:block;font-size:10px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;color:var(--spk-color,#90cdf4);margin-bottom:2px;}',
    '.chat-bubble.is-shout{border-color:rgba(246,224,94,0.75);color:#fefcbf;font-size:11px;opacity:0.92;}',
    '.chat-bubble.is-spotlight{border-color:#fc8181;box-shadow:0 0 14px rgba(252,129,129,0.55);}',
    '.chat-subtitle{position:fixed;left:clamp(260px,56%,calc(100vw - 260px));bottom:12px;transform:translateX(-50%);z-index:27;pointer-events:none;max-width:min(440px,calc(100vw - 276px));padding:8px 13px;border-radius:10px;background:rgba(8,12,20,0.88);border-left:4px solid var(--spk-color,#90cdf4);box-shadow:0 8px 26px rgba(0,0,0,0.62);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);color:#f7fafc;text-align:left;}',
    '@media (max-width:600px){.chat-subtitle{left:auto;right:10px;transform:none;max-width:calc(52vw - 14px);}}',
    '.chat-subtitle[hidden]{display:none;}',
    '.chat-sub-head{display:flex;align-items:center;gap:8px;margin-bottom:3px;font-size:11.5px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;color:var(--spk-color,#90cdf4);}',
    '.chat-sub-pill{padding:1px 7px;border-radius:999px;font-size:10px;font-weight:800;background:rgba(246,224,94,0.2);color:#fefcbf;border:1px solid rgba(246,224,94,0.45);}',
    '.chat-sub-pill.is-bad{background:rgba(252,129,129,0.2);color:#fed7d7;border-color:rgba(252,129,129,0.55);}',
    '.chat-sub-pill.is-good{background:rgba(104,211,145,0.2);color:#c6f6d5;border-color:rgba(104,211,145,0.55);}',
    '.chat-sub-text{font-size:14px;font-weight:600;line-height:1.35;color:#ffffff;}',
    '.chat-panel{position:fixed;left:10px;bottom:10px;z-index:22;pointer-events:auto;width:min(380px,calc(100vw - 20px));max-height:50vh;display:flex;flex-direction:column;border-radius:12px;background:rgba(12,18,28,0.93);border:1px solid rgba(255,255,255,0.18);box-shadow:0 10px 28px rgba(0,0,0,0.6);color:#edf2f7;font-size:12px;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);}',
    '.chat-panel[hidden]{display:none;}',
    '.chat-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border-bottom:1px solid rgba(255,255,255,0.12);font-weight:700;}',
    '.chat-panel-filter{display:flex;align-items:center;gap:5px;font-size:11px;font-weight:600;color:#cbd5e0;cursor:pointer;}',
    '.chat-panel-list{list-style:none;overflow-y:auto;padding:8px 10px;display:flex;flex-direction:column;gap:7px;margin:0;}',
    '.chat-card{padding:7px 9px;border-radius:9px;background:rgba(255,255,255,0.05);border-left:3px solid var(--spk-color,#90cdf4);display:flex;flex-direction:column;gap:3px;}',
    '.chat-card.is-shout{opacity:0.72;border-left-color:#ecc94b;padding:5px 8px;}',
    '.chat-card.is-drama{background:rgba(246,224,94,0.1);border-left-color:#f6e05e;}',
    '.chat-card.is-refuse{background:rgba(252,129,129,0.11);border-left-color:#fc8181;}',
    '.chat-card-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:10.5px;}',
    '.chat-spk-badge{padding:1px 6px;border-radius:999px;font-weight:800;color:#0b1118;background:var(--spk-color,#90cdf4);}',
    '.chat-arrow{color:#a0aec0;font-weight:700;}',
    '.chat-ts{margin-left:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#718096;font-size:10px;}',
    '.chat-msg{font-size:12.5px;line-height:1.35;color:#f7fafc;font-weight:500;}',
    '.diary-card{position:fixed;left:50%;bottom:88px;transform:translateX(-50%);z-index:24;pointer-events:auto;width:min(400px,calc(100vw - 28px));padding:11px 14px;border-radius:12px;background:rgba(16,22,34,0.95);border:1px solid rgba(144,205,244,0.55);box-shadow:0 10px 28px rgba(0,0,0,0.65);color:#edf2f7;font-size:12.5px;line-height:1.45;}',
    '.diary-card[hidden]{display:none;}',
    '.diary-card-head{display:flex;justify-content:space-between;align-items:center;font-weight:700;color:#90cdf4;margin-bottom:5px;}',
    '.diary-card-tom{margin-top:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#9ae6b4;}',
  ].join('\n');
  document.head.appendChild(s);
}

function wrapCanvasLines(ctx, text, maxW, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width <= maxW || !cur) { cur = test; }
    else { lines.push(cur); cur = w; if (lines.length >= maxLines - 1) break; }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

function makeBubbleSprite(text, { isShout = false, speakerName = '', colorHex = '#90cdf4' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 160;
  const ctx = canvas.getContext('2d');
  const border = isShout ? '#f6e05e' : (colorHex || '#90cdf4');
  ctx.fillStyle = 'rgba(10, 15, 24, 0.93)';
  ctx.strokeStyle = border; ctx.lineWidth = 6;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(10, 10, 492, 126, 22); else ctx.rect(10, 10, 492, 126);
  ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(238, 134); ctx.lineTo(256, 154); ctx.lineTo(274, 134); ctx.closePath();
  ctx.fill(); ctx.stroke();

  let topY = 44;
  if (speakerName) {
    ctx.fillStyle = border;
    ctx.font = '800 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(speakerName.toUpperCase(), 256, 34, 456);
    topY = 72;
  }
  ctx.fillStyle = isShout ? '#fefcbf' : '#ffffff';
  ctx.font = '700 27px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const lines = wrapCanvasLines(ctx, text, 452, speakerName ? 2 : 3);
  const startY = topY + (lines.length === 1 ? 16 : 0);
  lines.forEach((ln, idx) => ctx.fillText(ln, 256, startY + idx * 34, 456));

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(3.2, 1.0, 1); sp.renderOrder = 26;
  return { sprite: sp, tex, mat };
}

function classifyMetaPill(meta) {
  const m = String(meta || '').trim();
  if (!m || m.toLowerCase() === 'none') return null;
  const low = m.toLowerCase();
  if (low.includes('refus') || /\bno\b/.test(low) || low.includes('reject') || low.includes('failed')) return { text: `❌ ${m}`, tone: 'bad' };
  if (low.includes('gave') || low.includes('accept') || low.includes('yes') || low.includes('promis') || low.includes('saved')) return { text: `🤝 ${m}`, tone: 'good' };
  return { text: `⚡ ${m}`, tone: 'neutral' };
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

const HUD_OBSTACLE_SEL = '.hud-tl-wrap, .hud-tr-tabs, .hud-drawer, .radio-banner, .strat-hud, .corner-mon, .bot-panel, .chat-panel, .chat-subtitle, .diary-card, .story-lt, .ev-toast-pill, .horde-banner, .ai-thought-card, .autoclip-pill, .dbg-readout';
function collectHudObstacles() {
  const out = [];
  if (typeof document === 'undefined') return out;
  for (const el of document.querySelectorAll(HUD_OBSTACLE_SEL)) {
    const cs = getComputedStyle(el);
    if (el.hidden || cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < window.innerHeight) out.push({ x: r.left, y: r.top, w: r.width, h: r.height, soft: Boolean(el.closest('.strat-hud, .bot-panel, .dbg-readout, .debug-panel')) });
  }
  return out;
}

// Pure 2D AABB de-overlap solver for projected speech bubbles (exported for World Checks)
export function resolveBubblePositions(items = [], { viewportW = 800, viewportH = 400, topSafe = 66, bottomSafe = 76, gap = 8 } = {}) {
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

export function createChatUi(rootElement, { scene = null, socialSystem = null, isRecording = null, getBots = null } = {}) {
  ensureChatStyles();
  const bubbleLayer = document.createElement('div');
  bubbleLayer.className = 'chat-bubble-layer';
  rootElement.appendChild(bubbleLayer);

  const subBar = document.createElement('div'); subBar.className = 'chat-subtitle'; subBar.hidden = true;
  const subHead = document.createElement('div'); subHead.className = 'chat-sub-head';
  const subSpk = document.createElement('span');
  const subPill = document.createElement('span'); subPill.className = 'chat-sub-pill'; subPill.hidden = true;
  subHead.append(subSpk, subPill);
  const subText = document.createElement('div'); subText.className = 'chat-sub-text';
  subBar.append(subHead, subText);
  rootElement.appendChild(subBar);

  const panel = document.createElement('aside'); panel.className = 'chat-panel'; panel.hidden = true;
  const pHead = document.createElement('div'); pHead.className = 'chat-panel-head';
  const pTitle = document.createElement('span'); pTitle.textContent = '📻 Live Drama Feed';
  const filterWrap = document.createElement('label'); filterWrap.className = 'chat-panel-filter';
  const hideShoutsChk = document.createElement('input'); hideShoutsChk.type = 'checkbox'; hideShoutsChk.checked = true;
  filterWrap.append(hideShoutsChk, document.createTextNode('Hide routine shouts'));
  const pClose = document.createElement('button');
  pClose.type = 'button'; pClose.className = 'break-popup-close'; pClose.textContent = '×';
  pClose.addEventListener('click', () => { panel.hidden = true; });
  pHead.append(pTitle, filterWrap, pClose);
  const pList = document.createElement('ul'); pList.className = 'chat-panel-list';
  panel.append(pHead, pList);
  rootElement.appendChild(panel);

  const diaryCard = document.createElement('div'); diaryCard.className = 'diary-card'; diaryCard.hidden = true;
  const dHead = document.createElement('div'); dHead.className = 'diary-card-head';
  const dTitle = document.createElement('span');
  const dClose = document.createElement('button'); dClose.type = 'button'; dClose.className = 'break-popup-close'; dClose.textContent = '×';
  dHead.append(dTitle, dClose);
  const dText = document.createElement('div');
  const dTom = document.createElement('div'); dTom.className = 'diary-card-tom';
  diaryCard.append(dHead, dText, dTom);
  rootElement.appendChild(diaryCard);

  const queuesByBot = new Map(), activeBubbleByBot = new Map(), recentRows = [], diaryQueue = [];
  let activeDiaryLeftSec = 0, activeSubtitle = null;
  const projVec = new THREE.Vector3();

  dClose.addEventListener('click', () => { activeDiaryLeftSec = 0; diaryCard.hidden = true; });

  function resolveBotInfo(botId, botsArr = null) {
    const list = Array.isArray(botsArr) ? botsArr : (typeof getBots === 'function' ? (getBots() || []) : []);
    const b = list.find((o) => o && o.id === botId);
    if (b) return { name: b.name || b.id, color: b.color || '#90cdf4' };
    return { name: botId === 'all' ? 'All' : (botId === 'radio' ? 'Radio' : String(botId || '')), color: botId === 'radio' ? '#f6e05e' : '#90cdf4' };
  }

  function renderFeedList() {
    pList.innerHTML = '';
    const hideShouts = hideShoutsChk.checked;
    for (const entry of recentRows) {
      if (hideShouts && entry.kind === 'shout' && !entry.meta && entry.speaker !== 'radio') continue;
      const spk = resolveBotInfo(entry.speaker), lst = resolveBotInfo(entry.listener), pill = classifyMetaPill(entry.meta);
      const li = document.createElement('li');
      li.className = `chat-card${entry.kind === 'shout' ? ' is-shout' : ''}${pill?.tone === 'bad' ? ' is-refuse' : (pill ? ' is-drama' : '')}`;
      li.style.setProperty('--spk-color', spk.color);

      const top = document.createElement('div'); top.className = 'chat-card-top';
      const badge = document.createElement('span'); badge.className = 'chat-spk-badge'; badge.textContent = spk.name;
      const arr = document.createElement('span'); arr.className = 'chat-arrow'; arr.textContent = entry.listener && entry.listener !== 'all' ? `→ ${lst.name}` : '· broadcast';
      top.append(badge, arr);
      if (pill) {
        const pl = document.createElement('span');
        pl.className = `chat-sub-pill${pill.tone === 'bad' ? ' is-bad' : (pill.tone === 'good' ? ' is-good' : '')}`;
        pl.textContent = pill.text; top.appendChild(pl);
      }
      const ts = document.createElement('span'); ts.className = 'chat-ts'; ts.textContent = entry.stamp;
      top.appendChild(ts);

      const msg = document.createElement('div'); msg.className = 'chat-msg'; msg.textContent = redact(entry.text);
      li.append(top, msg); pList.appendChild(li);
    }
    pList.scrollTop = pList.scrollHeight;
  }
  hideShoutsChk.addEventListener('change', renderFeedList);

  function pushBubble(rec) {
    if (!rec || !rec.botId || !rec.text) return;
    const id = String(rec.botId);
    if (!queuesByBot.has(id)) queuesByBot.set(id, []);
    const q = queuesByBot.get(id);
    if (q.length < 4) q.push({ ...rec, text: redact(rec.text) });
  }

  function pushDiaryCard(entry) {
    if (!entry || !entry.diary) return;
    diaryQueue.push({ ...entry, diary: redact(entry.diary) });
  }

  function appendChatRow(entry) {
    recentRows.push({ ...entry, text: redact(entry.text || ''), meta: entry.meta ? redact(entry.meta) : '' });
    while (recentRows.length > 200) recentRows.shift();
    if (!panel.hidden) renderFeedList();
    if (entry.speaker !== 'radio' && (entry.kind !== 'shout' || (entry.meta && String(entry.meta).toLowerCase() !== 'none'))) {
      const spk = resolveBotInfo(entry.speaker);
      const lst = entry.listener && entry.listener !== 'all' ? resolveBotInfo(entry.listener) : null;
      activeSubtitle = {
        speakerId: entry.speaker, speakerName: spk.name, listenerName: lst ? lst.name : '',
        color: spk.color, text: redact(entry.text || ''), pill: classifyMetaPill(entry.meta),
        leftSec: entry.kind === 'shout' ? 4.2 : 5.2,
      };
    }
  }

  function clearBotBubble(botId) {
    const cur = activeBubbleByBot.get(botId);
    if (!cur) return;
    cur.el.remove();
    if (cur.spObj && scene) { scene.remove(cur.spObj.sprite); cur.spObj.tex.dispose(); cur.spObj.mat.dispose(); }
    activeBubbleByBot.delete(botId);
  }

  const unsubs = [];
  if (socialSystem) {
    unsubs.push(socialSystem.onBubble(pushBubble));
    const sub = socialSystem.getSubsystems();
    if (sub?.talk) unsubs.push(sub.talk.onChatLine(appendChatRow));
    if (sub?.diary) unsubs.push(sub.diary.onDiaryEntry(pushDiaryCard));
  }

  function update(rawDt, { bots = [], camera = null, domElement = null, show3dBubbles = null } = {}) {
    const dt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
    const recOn = show3dBubbles !== null ? Boolean(show3dBubbles) : Boolean(typeof isRecording === 'function' && isRecording());
    const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));
    const w = domElement?.clientWidth || window.innerWidth;
    const h = domElement?.clientHeight || window.innerHeight;

    for (const botId of [...activeBubbleByBot.keys()]) {
      const cur = activeBubbleByBot.get(botId);
      cur.leftSec -= dt;
      if (cur.leftSec <= 0 || !byId.has(botId)) clearBotBubble(botId);
    }
    for (const [botId, q] of queuesByBot.entries()) {
      if (activeBubbleByBot.has(botId) || !q.length || !byId.has(botId)) continue;
      const next = q.shift(), bInfo = resolveBotInfo(botId, bots);
      const el = document.createElement('div');
      el.className = `chat-bubble${next.kind === 'shout' ? ' is-shout' : ''}${next.spotlight ? ' is-spotlight' : ''}`;
      el.style.setProperty('--spk-color', bInfo.color);
      const spkTag = document.createElement('span'); spkTag.className = 'chat-bubble-spk'; spkTag.textContent = bInfo.name;
      el.append(spkTag, document.createTextNode(next.text));
      bubbleLayer.appendChild(el);
      let spObj = null;
      if (scene && recOn) {
        spObj = makeBubbleSprite(next.text, { isShout: next.kind === 'shout', speakerName: bInfo.name, colorHex: bInfo.color });
        scene.add(spObj.sprite);
      }
      activeBubbleByBot.set(botId, { el, rec: next, leftSec: Number(next.durationSec || 4.5), spObj, bInfo });
    }

    const domCandidates = [];
    const placed3d = [];
    for (const [botId, cur] of activeBubbleByBot.entries()) {
      const b = byId.get(botId);
      if (!b || !camera) { cur.el.style.display = 'none'; continue; }
      if (scene && recOn && !cur.spObj) {
        const bInfo = resolveBotInfo(botId, bots);
        cur.spObj = makeBubbleSprite(cur.rec.text, { isShout: cur.rec.kind === 'shout', speakerName: bInfo.name, colorHex: bInfo.color });
        scene.add(cur.spObj.sprite);
      } else if (!recOn && cur.spObj && scene) {
        scene.remove(cur.spObj.sprite); cur.spObj.tex.dispose(); cur.spObj.mat.dispose(); cur.spObj = null;
      }
      if (cur.spObj) {
        let y3 = 2.95;
        for (const p3 of placed3d) if (Math.hypot(b.x - p3.x, b.z - p3.z) < 3.5 && Math.abs(y3 - p3.y) < 0.95) y3 = p3.y + 1.05;
        cur.spObj.sprite.position.set(b.x, y3, b.z);
        placed3d.push({ x: b.x, y: y3, z: b.z });
      }
      projVec.set(b.x, 2.55, b.z).project(camera);
      const onScreen = projVec.z >= -1 && projVec.z <= 1 && projVec.x >= -1.05 && projVec.x <= 1.05 && projVec.y >= -1.05 && projVec.y <= 1.05;
      if (!onScreen || recOn) { cur.el.style.display = 'none'; continue; }
      cur.el.style.display = 'block';
      domCandidates.push({ cur, x: (projVec.x * 0.5 + 0.5) * w, y: (-projVec.y * 0.5 + 0.5) * h, w: cur.el.offsetWidth || 190, h: cur.el.offsetHeight || 54 });
    }
    if (domCandidates.length) {
      const lay = { viewportW: w, viewportH: h, topSafe: 66, bottomSafe: 76, gap: 8 };
      const solved = avoidHudRects(resolveBubblePositions(domCandidates, lay), collectHudObstacles(), lay);
      for (const s of solved) { s.cur.el.style.left = `${Math.round(s.cx)}px`; s.cur.el.style.top = `${Math.round(s.bottom)}px`; }
    }

    if (activeSubtitle) { activeSubtitle.leftSec -= dt; if (activeSubtitle.leftSec <= 0) activeSubtitle = null; }
    const showSub = Boolean(activeSubtitle && !recOn);
    subBar.hidden = !showSub;
    if (showSub) {
      subBar.style.setProperty('--spk-color', activeSubtitle.color);
      subSpk.textContent = activeSubtitle.listenerName ? `${activeSubtitle.speakerName} → ${activeSubtitle.listenerName}` : activeSubtitle.speakerName;
      subText.textContent = activeSubtitle.text;
      if (activeSubtitle.pill) {
        subPill.hidden = false; subPill.textContent = activeSubtitle.pill.text;
        subPill.className = `chat-sub-pill${activeSubtitle.pill.tone === 'bad' ? ' is-bad' : (activeSubtitle.pill.tone === 'good' ? ' is-good' : '')}`;
      } else subPill.hidden = true;
    }

    if (activeDiaryLeftSec > 0) { activeDiaryLeftSec -= dt; if (activeDiaryLeftSec <= 0) diaryCard.hidden = true; }
    if (activeDiaryLeftSec <= 0 && diaryQueue.length > 0) {
      const d = diaryQueue.shift(), bInfo = resolveBotInfo(d.botId, bots);
      let dBody = String(d.diary || '');
      for (const ob of (Array.isArray(bots) ? bots : [])) if (ob?.id && ob?.name && ob.name !== ob.id) dBody = dBody.replace(new RegExp(`\\b${ob.id}\\b`, 'gi'), ob.name);
      dTitle.textContent = `📓 ${bInfo.name} — Day ${d.day} Diary`;
      dText.textContent = `"${dBody}"`;
      dTom.textContent = d.tomorrow && d.tomorrow !== 'none' ? `Tomorrow: ${d.tomorrow}` : '';
      dTom.hidden = !dTom.textContent; diaryCard.hidden = false; activeDiaryLeftSec = 6.5;
    }
  }

  return {
    pushBubble, pushDiaryCard, update,
    getActiveBubbles: () => [...activeBubbleByBot.entries()].map(([botId, cur]) => ({ botId, text: cur.rec?.text || '', kind: cur.rec?.kind || 'chat', spotlight: Boolean(cur.rec?.spotlight), name: cur.bInfo?.name || botId, color: cur.bInfo?.color || '#90cdf4' })),
    getActiveSubtitle: () => (activeSubtitle ? { ...activeSubtitle, pill: activeSubtitle.pill ? { ...activeSubtitle.pill } : null } : null),
    hasActiveBubble: () => [...activeBubbleByBot.values()].some((b) => b.rec?.kind !== 'shout') || [...queuesByBot.values()].some((q) => q.some((x) => x.kind !== 'shout')) || Boolean(activeSubtitle && activeSubtitle.speakerId !== 'radio'),
    togglePanel: () => { panel.hidden = !panel.hidden; if (!panel.hidden) renderFeedList(); return !panel.hidden; },
    refreshFeed: () => { if (!panel.hidden) renderFeedList(); },
    isPanelOpen: () => !panel.hidden,
    dispose: () => { for (const u of unsubs) u(); for (const id of [...activeBubbleByBot.keys()]) clearBotBubble(id); bubbleLayer.remove(); subBar.remove(); panel.remove(); diaryCard.remove(); },
  };
}
