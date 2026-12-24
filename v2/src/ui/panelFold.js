// v2.L3.20.8: fold bulky panels behind a small labelled pill (like the World Check Hide badge).
// Choice remembered per panel in localStorage; phone-size screens start folded.
export const FOLD_CSS = '.fold-pill{position:fixed;z-index:21;pointer-events:auto;padding:4px 10px;border-radius:999px;background:rgba(12,18,26,0.86);border:1px solid rgba(255,255,255,0.2);color:#e2e8f0;font-size:11px;font-weight:800;letter-spacing:0.03em;cursor:pointer;box-shadow:0 3px 10px rgba(0,0,0,0.4);white-space:nowrap;}.fold-pill[hidden]{display:none;}';

export function isPhoneScreen() {
  return typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) <= 500;
}

export function readFolded(key) {
  try { const v = localStorage.getItem('zomFold_' + key); if (v === '1') return true; if (v === '0') return false; } catch { /* storage unavailable */ }
  return isPhoneScreen();
}

export function writeFolded(key, folded) {
  try { localStorage.setItem('zomFold_' + key, folded ? '1' : '0'); } catch { /* storage unavailable */ }
}

export function makeFoldPill(rootElement, className, label, css, onClick) {
  if (!document.getElementById('v2-fold-style')) { const s = document.createElement('style'); s.id = 'v2-fold-style'; s.textContent = FOLD_CSS; document.head.appendChild(s); }
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'fold-pill ' + className;
  pill.textContent = label;
  pill.title = 'Open ' + label;
  pill.style.cssText = css;
  pill.hidden = true;
  pill.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  rootElement.appendChild(pill);
  return pill;
}
