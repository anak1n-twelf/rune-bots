// The call page in its own browser window (?app=width,height,x,y; see ../lib/appwindow.mjs): places the window once and
// closes it when the call is over. Nothing here runs in Rune's panel or in an ordinary browser tab.
export function parseApp(search) {
  const value = new URLSearchParams(search).get('app');
  if (value == null) return null;
  const n = value.split(',').map(Number);
  const ok = n.length >= 2 && n.every(Number.isFinite);
  return { size: ok ? [n[0], n[1]] : null, spot: ok && n.length === 4 ? [n[2], n[3]] : null };
}

const app = typeof location === 'undefined' ? null : parseApp(location.search);
export const inAppWindow = app != null;
export function closeAppWindow() { if (inAppWindow) window.close(); }

// One call at a time: a new call window takes over, the previous one hangs up and closes.
export function onlyOne(hangUp) {
  if (!inAppWindow || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel('rune-call-window');
  channel.onmessage = async (e) => {
    if (e.data !== 'opened') return;
    channel.close();
    try { await hangUp(); } finally { window.close(); }
  };
  channel.postMessage('opened');
}

if (app != null) {
  // The page draws a 400 px phone with side columns on wide screens: fill the window instead, unless it has a frame.
  if (!new URLSearchParams(location.search).has('frame')) {
    const style = document.createElement('style');
    style.textContent = 'body{display:block!important}.phone{width:100vw!important;height:100dvh!important;border-radius:0!important;box-shadow:none!important}';
    document.head.appendChild(style);
  }
  try {
    if (app.size) window.resizeTo(...app.size);
    if (app.spot) window.moveTo(...app.spot);
  } catch { /* the browser keeps its own size */ }
}
