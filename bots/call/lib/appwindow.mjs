// Opens the call page in a window of its own: the system's Chromium browser in app mode (no tabs, no address bar).
// A Rune window can't be used for calls: its page lives in a private browser context that never receives the saved
// microphone permission and never asks for it. A real browser asks once and remembers it for this address.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { childEnv } from './childenv.mjs';

const WINDOWS = [
  ['chrome', /^Chrome/i, 'Google/Chrome/Application/chrome.exe'],
  ['edge', /^MSEdge/i, 'Microsoft/Edge/Application/msedge.exe'],
  ['brave', /^Brave/i, 'BraveSoftware/Brave-Browser/Application/brave.exe'],
];
const MAC = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'];
const LINUX = ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'brave-browser', 'chromium', 'chromium-browser'];

function windowsDefault() {
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice', '/v', 'ProgId'], { env: childEnv(), encoding: 'utf8', windowsHide: true, timeout: 3000 });
    return /ProgId\s+REG_SZ\s+(\S+)/.exec(out)?.[1] || '';
  } catch { return ''; }
}

// The browser to use: the default one when it can open app windows, else the first one installed. null: none.
export function findBrowser({ platform = process.platform, env = process.env, exists = existsSync, defaultId = windowsDefault } = {}) {
  if (platform === 'win32') {
    const id = defaultId();
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
    const order = [...WINDOWS].sort((a, b) => Number(b[1].test(id)) - Number(a[1].test(id)));
    for (const [, , rel] of order) for (const root of roots) { const full = path.win32.join(root, rel); if (exists(full)) return full; }
    return null;
  }
  if (platform === 'darwin') {
    for (const name of MAC) { const full = `/Applications/${name}.app/Contents/MacOS/${name}`; if (exists(full)) return full; }
    return null;
  }
  for (const dir of String(env.PATH || '').split(':').filter(Boolean)) for (const name of LINUX) { const full = path.posix.join(dir, name); if (exists(full)) return full; }
  return null;
}

const int = (v, min, max) => (Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : null);

// The page's own address (never one taken from the request) plus what the page needs to place its window: a browser
// that is already running ignores the size flags.
export function pageAddress(port, { bot, autocall, frame, x, y, width, height } = {}) {
  const q = new URLSearchParams({ bot: String(bot ?? '') });
  if (autocall === true) q.set('autocall', '1');
  if (typeof frame === 'string' && /^[a-z0-9-]{1,40}$/.test(frame)) q.set('frame', frame);
  const size = [int(width, 240, 4000), int(height, 240, 4000)], spot = [int(x, -20000, 20000), int(y, -20000, 20000)];
  const placed = !size.includes(null);
  q.set('app', placed ? [...size, ...(spot.includes(null) ? [] : spot)].join(',') : '1');
  return { url: `http://127.0.0.1:${port}/?${q}`, size: placed ? size : null, spot: spot.includes(null) ? null : spot };
}

export function openAppWindow(port, opts, { browser = findBrowser(), run = spawn } = {}) {
  if (!browser) return Promise.resolve(false);
  const { url, size, spot } = pageAddress(port, opts);
  const args = [`--app=${url}`];
  if (size) args.push(`--window-size=${size}`);
  if (spot) args.push(`--window-position=${spot}`);
  return new Promise((done) => {
    let child;
    try { child = run(browser, args, { detached: true, stdio: 'ignore', env: childEnv() }); } catch { done(false); return; }
    child.once('error', () => done(false));
    child.once('spawn', () => { child.unref(); done(true); });
  });
}
