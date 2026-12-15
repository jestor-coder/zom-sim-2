// === CHAT_UI ===
// Task 7 UI: projected DOM speech bubbles above bots (plus lightweight THREE.Sprite bubbles
// while recording so MP4 canvas capture shows them), 📻 scrollable chat log panel, and
// end-of-day diary card queue. Zero external libraries.

import * as THREE from 'three';
import { redact } from '../ai/aiStats.js';

function ensureChatStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-chat-ui-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-chat-ui-style';
  s.textContent = [
    '.chat-bubble-layer{position:fixed;inset:0;z-index:12;pointer-events:none;overflow:hidden;}',
    '.chat-bubble{position:absolute;transform:translate(-50%,-100%);max-width:210px;padding:4px 8px;border-radius:8px;background:rgba(15,22,30,0.9);border:1px solid rgba(255,255,255,0.28);color:#f7fafc;font-size:11.5px;line-height:1.3;box-shadow:0 3px 10px rgba(0,0,0,0.45);white-space:normal;word-wrap:break-word;}',
    '.chat-bubble.is-shout{border-color:rgba(246,224,94,0.65);color:#fefcbf;font-size:11px;opacity:0.9;}',
    '.chat-bubble.is-spotlight{border-color:#fc8181;box-shadow:0 0 12px rgba(252,129,129,0.5);}',
    '.chat-panel{position:fixed;left:10px;bottom:10px;z-index:22;pointer-events:auto;width:min(360px,calc(100vw - 20px));max-height:46vh;display:flex;flex-direction:column;border-radius:10px;background:rgba(12,18,26,0.92);border:1px solid rgba(255,255,255,0.18);box-shadow:0 8px 24px rgba(0,0,0,0.55);color:#edf2f7;font-size:11.5px;}',
    '.chat-panel[hidden]{display:none;}',
    '.chat-panel-head{display:flex;align-items:center;justify-content:space-between;padding:7px 10px;border-bottom:1px solid rgba(255,255,255,0.12);font-weight:700;}',
    '.chat-panel-list{list-style:none;overflow-y:auto;padding:6px 10px;display:flex;flex-direction:column;gap:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.35;}',
    '.chat-row.is-shout{opacity:0.65;}',
    '.chat-meta{color:#f6e05e;margin-left:4px;}',
    '.diary-card{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:24;pointer-events:auto;width:min(380px,calc(100vw - 28px));padding:10px 12px;border-radius:10px;background:rgba(20,26,38,0.94);border:1px solid rgba(144,205,244,0.55);box-shadow:0 8px 26px rgba(0,0,0,0.6);color:#edf2f7;font-size:12px;line-height:1.4;}',
    '.diary-card[hidden]{display:none;}',
    '.diary-card-head{display:flex;justify-content:space-between;align-items:center;font-weight:700;color:#90cdf4;margin-bottom:4px;}',
    '.diary-card-tom{margin-top:5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#9ae6b4;}',
  ].join('\n');
  document.head.appendChild(s);
}

function makeBubbleSprite(text, isShout) {
  const canvas = document.createElement('canvas');
  canvas.width = 320; canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(15, 22, 30, 0.9)';
  ctx.strokeStyle = isShout ? '#f6e05e' : '#90cdf4';
  ctx.lineWidth = 4;
  ctx.fillRect(4, 4, 312, 88);
  ctx.strokeRect(4, 4, 312, 88);
  ctx.fillStyle = isShout ? '#fefcbf' : '#ffffff';
  ctx.font = 'bold 20px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const words = String(text || '').split(/\s+/);
  const l1 = words.slice(0, 6).join(' ');
  const l2 = words.slice(6, 12).join(' ');
  ctx.fillText(l1, 160, l2 ? 34 : 48, 296);
  if (l2) ctx.fillText(l2, 160, 64, 296);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(2.4, 0.72, 1);
  sp.renderOrder = 25;
  return { sprite: sp, tex, mat };
}

export function createChatUi(rootElement, { scene = null, socialSystem = null, isRecording = null } = {}) {
  ensureChatStyles();
  const bubbleLayer = document.createElement('div');
  bubbleLayer.className = 'chat-bubble-layer';
  rootElement.appendChild(bubbleLayer);

  // 📻 Chat Panel
  const panel = document.createElement('aside');
  panel.className = 'chat-panel';
  panel.hidden = true;
  const pHead = document.createElement('div');
  pHead.className = 'chat-panel-head';
  const pTitle = document.createElement('span');
  pTitle.textContent = '📻 Radio / Chat Log';
  const pClose = document.createElement('button');
  pClose.type = 'button'; pClose.className = 'break-popup-close'; pClose.textContent = '×';
  pClose.addEventListener('click', () => { panel.hidden = true; });
  pHead.append(pTitle, pClose);
  const pList = document.createElement('ul');
  pList.className = 'chat-panel-list';
  panel.append(pHead, pList);
  rootElement.appendChild(panel);

  // End-of-day Diary Card (1 at a time, queued)
  const diaryCard = document.createElement('div');
  diaryCard.className = 'diary-card';
  diaryCard.hidden = true;
  const dHead = document.createElement('div');
  dHead.className = 'diary-card-head';
  const dTitle = document.createElement('span');
  const dClose = document.createElement('button');
  dClose.type = 'button'; dClose.className = 'break-popup-close'; dClose.textContent = '×';
  dHead.append(dTitle, dClose);
  const dText = document.createElement('div');
  const dTom = document.createElement('div');
  dTom.className = 'diary-card-tom';
  diaryCard.append(dHead, dText, dTom);
  rootElement.appendChild(diaryCard);

  const queuesByBot = new Map(); // botId -> [{ text, kind, durationSec, spotlight }]
  const activeBubbleByBot = new Map(); // botId -> { el, rec, leftSec, spObj }
  const diaryQueue = [];
  let activeDiaryLeftSec = 0;
  const projVec = new THREE.Vector3();

  dClose.addEventListener('click', () => { activeDiaryLeftSec = 0; diaryCard.hidden = true; });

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
    const li = document.createElement('li');
    li.className = `chat-row${entry.kind === 'shout' ? ' is-shout' : ''}`;
    const main = document.createElement('span');
    main.textContent = `${entry.stamp} ${entry.speaker} → ${entry.listener}: ${redact(entry.text)}`;
    li.appendChild(main);
    if (entry.meta) {
      const m = document.createElement('span');
      m.className = 'chat-meta';
      m.textContent = `(${redact(entry.meta)})`;
      li.appendChild(m);
    }
    pList.appendChild(li);
    while (pList.children.length > 250) pList.removeChild(pList.firstChild);
    pList.scrollTop = pList.scrollHeight;
  }

  function clearBotBubble(botId) {
    const cur = activeBubbleByBot.get(botId);
    if (!cur) return;
    cur.el.remove();
    if (cur.spObj && scene) {
      scene.remove(cur.spObj.sprite);
      cur.spObj.tex.dispose(); cur.spObj.mat.dispose();
    }
    activeBubbleByBot.delete(botId);
  }

  const unsubs = [];
  if (socialSystem) {
    unsubs.push(socialSystem.onBubble(pushBubble));
    const sub = socialSystem.getSubsystems();
    if (sub?.talk) unsubs.push(sub.talk.onChatLine(appendChatRow));
    if (sub?.diary) unsubs.push(sub.diary.onDiaryEntry(pushDiaryCard));
  }

  function update(rawDt, { bots = [], camera = null, domElement = null } = {}) {
    const dt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
    const recOn = Boolean(typeof isRecording === 'function' && isRecording());
    const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));
    const w = domElement?.clientWidth || window.innerWidth;
    const h = domElement?.clientHeight || window.innerHeight;

    // 1. Advance active bubbles & dequeue next
    for (const botId of [...activeBubbleByBot.keys()]) {
      const cur = activeBubbleByBot.get(botId);
      cur.leftSec -= dt;
      if (cur.leftSec <= 0 || !byId.has(botId)) clearBotBubble(botId);
    }
    for (const [botId, q] of queuesByBot.entries()) {
      if (activeBubbleByBot.has(botId) || !q.length || !byId.has(botId)) continue;
      const next = q.shift();
      const el = document.createElement('div');
      el.className = `chat-bubble${next.kind === 'shout' ? ' is-shout' : ''}${next.spotlight ? ' is-spotlight' : ''}`;
      el.textContent = next.text;
      bubbleLayer.appendChild(el);
      let spObj = null;
      if (scene && recOn) {
        spObj = makeBubbleSprite(next.text, next.kind === 'shout');
        scene.add(spObj.sprite);
      }
      activeBubbleByBot.set(botId, { el, rec: next, leftSec: Number(next.durationSec || 4.5), spObj });
    }

    // 2. Position bubbles above each bot (hide if off-screen or behind camera)
    for (const [botId, cur] of activeBubbleByBot.entries()) {
      const b = byId.get(botId);
      if (!b || !camera) { cur.el.style.display = 'none'; continue; }
      if (cur.spObj) cur.spObj.sprite.position.set(b.x, 2.75, b.z);
      projVec.set(b.x, 2.4, b.z).project(camera);
      const onScreen = projVec.z >= -1 && projVec.z <= 1 && projVec.x >= -1.05 && projVec.x <= 1.05 && projVec.y >= -1.05 && projVec.y <= 1.05;
      if (!onScreen || recOn) {
        cur.el.style.display = 'none';
      } else {
        cur.el.style.display = 'block';
        cur.el.style.left = `${Math.round((projVec.x * 0.5 + 0.5) * w)}px`;
        cur.el.style.top = `${Math.round((-projVec.y * 0.5 + 0.5) * h)}px`;
      }
    }

    // 3. Diary card queue (1 card at a time, ~6s real time)
    if (activeDiaryLeftSec > 0) {
      activeDiaryLeftSec -= dt;
      if (activeDiaryLeftSec <= 0) diaryCard.hidden = true;
    }
    if (activeDiaryLeftSec <= 0 && diaryQueue.length > 0) {
      const d = diaryQueue.shift();
      dTitle.textContent = `📓 ${d.botId} — Day ${d.day} Diary`;
      dText.textContent = `"${d.diary}"`;
      dTom.textContent = d.tomorrow && d.tomorrow !== 'none' ? `Tomorrow: ${d.tomorrow}` : '';
      dTom.hidden = !dTom.textContent;
      diaryCard.hidden = false;
      activeDiaryLeftSec = 6.5;
    }
  }

  return {
    pushBubble, pushDiaryCard, update,
    hasActiveBubble: () => activeBubbleByBot.size > 0 || [...queuesByBot.values()].some((q) => q.length > 0),
    togglePanel: () => { panel.hidden = !panel.hidden; return !panel.hidden; },
    isPanelOpen: () => !panel.hidden,
    dispose: () => {
      for (const u of unsubs) u();
      for (const id of [...activeBubbleByBot.keys()]) clearBotBubble(id);
      bubbleLayer.remove(); panel.remove(); diaryCard.remove();
    },
  };
}

