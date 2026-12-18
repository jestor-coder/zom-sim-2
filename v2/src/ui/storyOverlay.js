// === STORY_OVERLAY ===
// Self-styled Story Mode cinematic overlay ported from v0.9.15 (zero index.html edits):
// - Lower-third caption (subject tag, live 💭 AI thought, action/status line)
// - Day Title Card (fading DAY N + subtitle + optional quote)
// - Pulsing Auto-Clip recording pill & Clean View toggle (hides HUD/panels while keeping 3D bubbles + tiny restore button).

import { redact } from '../ai/aiStats.js';

function ensureStoryStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-story-overlay-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-story-overlay-style';
  s.textContent = [
    '.story-lt{position:fixed;right:12px;bottom:12px;z-index:16;pointer-events:none;max-width:min(310px,calc(48vw));padding:7px 11px;border-radius:9px;background:rgba(10,15,24,0.86);border-left:3.5px solid #f6e05e;box-shadow:0 6px 20px rgba(0,0,0,0.5);color:#edf2f7;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);transition:opacity 0.2s ease;}',
    '.story-lt[hidden]{display:none;}',
    '.story-lt-title{font-size:13px;font-weight:800;letter-spacing:0.03em;color:#fefcbf;line-height:1.25;}',
    '.story-lt-thought{margin-top:3px;font-size:11.5px;font-style:italic;color:#90cdf4;line-height:1.3;}',
    '.story-lt-sub{margin-top:2px;font-size:11.5px;color:#cbd5e0;line-height:1.3;}',
    '.story-day-card{position:fixed;inset:0;z-index:32;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:20px;background:radial-gradient(circle,rgba(8,12,20,0.68) 0%,rgba(8,12,20,0.22) 65%,rgba(8,12,20,0) 100%);opacity:0;transition:opacity 0.45s ease;}',
    '.story-day-card.is-show{opacity:1;}',
    '.story-day-main{font-size:clamp(28px,6vw,46px);font-weight:900;letter-spacing:0.14em;color:#fefcbf;text-shadow:0 4px 20px rgba(0,0,0,0.85);}',
    '.story-day-sub{margin-top:6px;font-size:clamp(13px,2.8vw,18px);font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#90cdf4;text-shadow:0 2px 12px rgba(0,0,0,0.85);}',
    '.story-day-quote{margin-top:10px;max-width:440px;font-size:13px;font-style:italic;color:#e2e8f0;text-shadow:0 2px 10px rgba(0,0,0,0.9);}',
    '.autoclip-pill{position:fixed;left:12px;top:54px;z-index:19;pointer-events:none;display:flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;background:rgba(12,18,26,0.84);border:1px solid rgba(252,129,129,0.6);color:#fed7d7;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:700;}',
    '.autoclip-pill[hidden]{display:none;}',
    '.autoclip-dot{width:7px;height:7px;border-radius:50%;background:#fc8181;box-shadow:0 0 8px #fc8181;}',
    '#hud-root.is-clean-view > :not(.clean-restore-btn):not(.rec-modal):not(.end-backdrop):not(.story-day-card):not(.ev-toast-pill):not(.rec-toast):not(.chat-bubble-layer):not(.chat-subtitle):not(.corner-mon):not(.hud-tl-wrap):not(.ai-thought-card):not(.horde-banner):not(.story-lt):not(.radio-banner){display:none !important;}',
    '.clean-restore-btn{position:fixed;top:10px;right:10px;z-index:52;pointer-events:auto;touch-action:manipulation;padding:5px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.28);background:rgba(12,18,26,0.52);color:#edf2f7;font-size:11.5px;font-weight:700;cursor:pointer;opacity:0.55;transition:opacity 0.15s ease;}',
    '.clean-restore-btn:hover,.clean-restore-btn:active{opacity:1;background:rgba(12,18,26,0.9);}',
    '.clean-restore-btn[hidden]{display:none;}',
    '.radio-banner{position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:26;pointer-events:none;width:min(490px,calc(100vw - 24px));padding:9px 14px;border-radius:11px;background:rgba(12,16,24,0.93);border:1.5px solid rgba(246,224,94,0.8);border-left:5px solid #f6e05e;box-shadow:0 8px 26px rgba(0,0,0,0.68);color:#f7fafc;backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);}',
    '.radio-banner[hidden]{display:none;}',
    '.radio-bn-head{font-size:10.5px;font-weight:900;letter-spacing:0.1em;text-transform:uppercase;color:#f6e05e;margin-bottom:2px;}',
    '.radio-bn-text{font-size:13px;font-weight:700;line-height:1.35;color:#ffffff;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createStoryOverlay(rootElement, { onCleanChange = null } = {}) {
  ensureStoryStyles();

  // Lower-third caption
  const ltEl = document.createElement('div');
  ltEl.className = 'story-lt';
  ltEl.hidden = true;
  const ltTitle = document.createElement('div'); ltTitle.className = 'story-lt-title';
  const ltThought = document.createElement('div'); ltThought.className = 'story-lt-thought';
  const ltSub = document.createElement('div'); ltSub.className = 'story-lt-sub';
  ltEl.append(ltTitle, ltThought, ltSub);
  rootElement.appendChild(ltEl);

  // Day Title Card
  const cardEl = document.createElement('div');
  cardEl.className = 'story-day-card';
  const cardMain = document.createElement('div'); cardMain.className = 'story-day-main';
  const cardSub = document.createElement('div'); cardSub.className = 'story-day-sub';
  const cardQuote = document.createElement('div'); cardQuote.className = 'story-day-quote';
  cardEl.append(cardMain, cardSub, cardQuote);
  rootElement.appendChild(cardEl);

  // Auto-Clip live pill
  const clipPill = document.createElement('div');
  clipPill.className = 'autoclip-pill';
  clipPill.hidden = true;
  const dot = document.createElement('span'); dot.className = 'autoclip-dot';
  const clipText = document.createElement('span');
  clipPill.append(dot, clipText);
  rootElement.appendChild(clipPill);

  // Clean View restore pill
  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'clean-restore-btn';
  restoreBtn.textContent = '🎬 Exit Clean';
  restoreBtn.title = 'Exit Clean View (H or Esc)';
  restoreBtn.hidden = true;
  rootElement.appendChild(restoreBtn);

  const radioEl = document.createElement('div'); radioEl.className = 'radio-banner'; radioEl.hidden = true;
  const radioHead = document.createElement('div'); radioHead.className = 'radio-bn-head';
  const radioText = document.createElement('div'); radioText.className = 'radio-bn-text';
  radioEl.append(radioHead, radioText); rootElement.appendChild(radioEl);
  let cleanView = false;
  let dayCardTimer = 0;
  let radioTimer = 0;
  let lastCapKey = '';

  function setCleanView(next) {
    cleanView = Boolean(next);
    rootElement.classList.toggle('is-clean-view', cleanView);
    restoreBtn.hidden = !cleanView;
    if (onCleanChange) onCleanChange(cleanView);
    return cleanView;
  }
  restoreBtn.addEventListener('click', () => setCleanView(false));

  function showRadioBanner(title, text, durSec = 9.0) {
    radioHead.textContent = `📻 ${redact(String(title || 'EMERGENCY RADIO'))}`;
    radioText.textContent = redact(String(text || ''));
    radioEl.hidden = !radioText.textContent;
    radioTimer = Math.max(3.0, Number(durSec) || 9.0);
  }

  function showDayCard(mainText, subText = 'STORY MODE', quoteText = '') {
    cardMain.textContent = redact(String(mainText || ''));
    cardSub.textContent = redact(String(subText || ''));
    const q = redact(String(quoteText || '').trim());
    cardQuote.textContent = q ? `"${q}"` : '';
    cardQuote.hidden = !q;
    cardEl.classList.add('is-show');
    dayCardTimer = q ? 4.6 : 3.2;
  }

  function update(rawDt, { storyOn = false, caption = null, autoClipStatus = null } = {}) {
    const sDt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
    if (dayCardTimer > 0) { dayCardTimer -= sDt; if (dayCardTimer <= 0) cardEl.classList.remove('is-show'); }
    if (radioTimer > 0) { radioTimer -= sDt; if (radioTimer <= 0) radioEl.hidden = true; }

    const ltKinds = caption?.kind === 'helicopter' || caption?.kind === 'nightBaseWide' || caption?.kind === 'death' || caption?.kind === 'base_break' || caption?.kind === 'wave' || caption?.kind === 'spotlight';
    const showLt = Boolean(storyOn && !cleanView && caption && ltKinds && (caption.title || caption.sub));
    ltEl.hidden = !showLt;
    if (showLt) {
      const t = redact(String(caption.title || ''));
      const th = redact(String(caption.thought || '').trim());
      const sub = redact(String(caption.sub || ''));
      const k = `${t}|${th}|${sub}`;
      if (k !== lastCapKey) {
        lastCapKey = k;
        ltTitle.textContent = t;
        ltThought.textContent = th ? `💭 "${th}"` : '';
        ltThought.hidden = !th;
        ltSub.textContent = sub;
        ltSub.hidden = !sub;
      }
    }

    const recOn = Boolean(autoClipStatus?.recording && !cleanView);
    clipPill.hidden = !recOn;
    if (recOn) {
      clipText.textContent = `AUTO REC · ${(autoClipStatus.kind || 'clip').toUpperCase()} (${autoClipStatus.saved || 0} saved)`;
    }
  }

  return {
    showDayCard,
    showRadioBanner,
    setCleanView,
    toggleCleanView: () => setCleanView(!cleanView),
    isCleanView: () => cleanView,
    update,
    dispose: () => { ltEl.remove(); cardEl.remove(); radioEl.remove(); clipPill.remove(); restoreBtn.remove(); },
  };
}
