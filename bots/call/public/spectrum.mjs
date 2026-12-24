// Espectro de audio estilo Rune: barras finas en espejo, monocromo, con el color del bot como acento.
// Fuentes reales: micrófono local y voz del agente (MediaStreamTrack de LiveKit) vía WebAudio.
// El audio NO se conecta a la salida: la reproducción sigue en el <audio> del agente.
//
// Rendimiento (WebKitGTK en Linux iba lento): 30 fps como máximo, DPR limitado a 1.5, rangos de banda y degradado
// en caché, sin reservas de memoria por frame, y las barras se pintan en pocas pasadas (alfa cuantizado) en vez de
// un fill por barra. Con la pestaña oculta no se dibuja nada.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const FRAME_MS = 1000 / 30;
const IDLE_FRAME_MS = 1000 / 15;
const ALPHA_STEPS = 6;
const MIC_COLOR = 'rgb(244,241,238)';
function lighten(hex, amount = 0.55) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((x) => Math.round(x + (255 - x) * amount));
  return `rgb(${c.join(',')})`;
}

export function createSpectrum(canvas, { bars = 44 } = {}) {
  const g = canvas.getContext('2d'); // not desynchronized: Chrome on Windows then paints the transparent canvas black
  const half = Math.ceil(bars / 2);
  const level = new Float32Array(bars);
  const an = { mic: null, agent: null }, src = { mic: null, agent: null };
  const out = { mic: new Float32Array(half), agent: new Float32Array(half) };
  const ranges = { mic: null, agent: null }; // [lo0, hi0, lo1, hi1, …] bin indexes per band, per analyser shape
  const buckets = Array.from({ length: ALPHA_STEPS }, () => []);
  let ac = null, buf = null, mode = 'idle', accent = MIC_COLOR, raf = 0, dpr = 1, last = 0;
  let glow = null, glowKey = '';
  const canRound = typeof g.roundRect === 'function';

  const resize = () => {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    glow = null;
  };
  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

  async function attach(kind, track, read) {
    if (!(kind in an)) return;
    // Providers that expose no MediaStreamTrack (ElevenLabs) hand over a read() that returns frequency bins instead.
    if (!track && typeof read === 'function') {
      detach(kind);
      const bins = read()?.length || 1024;
      an[kind] = { frequencyBinCount: bins, fftSize: bins * 2, context: { sampleRate: 48000 }, getByteFrequencyData: (b) => { const d = read(); if (d) b.set(d.subarray(0, b.length)); } };
      return;
    }
    if (!track) return;
    try {
      ac ??= new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') await ac.resume();
      detach(kind);
      const s = ac.createMediaStreamSource(new MediaStream([track]));
      const a = ac.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0.55;
      s.connect(a); src[kind] = s; an[kind] = a;
    } catch { /* sin WebAudio: se queda la animación de reposo */ }
  }
  function detach(kind) { try { src[kind]?.disconnect(); } catch {} src[kind] = an[kind] = null; ranges[kind] = null; }

  function rangesFor(kind, a) {
    const n = a.frequencyBinCount, hz = a.context.sampleRate / a.fftSize;
    const r = ranges[kind];
    if (r && r.n === n && r.hz === hz) return r.v;
    const v = new Int32Array(half * 2);
    for (let i = 0; i < half; i++) {
      const lo = 90 * Math.pow(7000 / 90, i / half), hi = 90 * Math.pow(7000 / 90, (i + 1) / half);
      v[i * 2] = Math.min(n - 1, Math.floor(lo / hz));
      v[i * 2 + 1] = Math.min(n - 1, Math.max(v[i * 2], Math.ceil(hi / hz)));
    }
    ranges[kind] = { n, hz, v };
    return v;
  }

  // Energía por banda (log, 90 Hz–7 kHz), banda 0 = centro del espectro. Devuelve la media, o -1 sin fuente.
  function bands(kind) {
    const a = an[kind];
    if (!a) return -1;
    const n = a.frequencyBinCount; if (!buf || buf.length < n) buf = new Uint8Array(n);
    a.getByteFrequencyData(buf);
    const v = rangesFor(kind, a), o = out[kind];
    let total = 0;
    for (let i = 0; i < half; i++) {
      let s = 0;
      const lo = v[i * 2], hi = v[i * 2 + 1];
      for (let b = lo; b <= hi; b++) s += buf[b];
      const x = clamp(Math.pow(s / (hi - lo + 1) / 255, 1.35) * 1.5, 0, 1);
      o[i] = x; total += x;
    }
    return total / half;
  }

  function glowFor(W, H, color) {
    const key = W + 'x' + H + color;
    if (glow && glowKey === key) return glow;
    const grad = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.5);
    grad.addColorStop(0, color.replace('rgb', 'rgba').replace(')', ',.5)'));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    glow = grad; glowKey = key;
    return grad;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    // Nothing live (no call audio): the slow idle breathing needs no more than 15 fps.
    const quiet = !an.mic && !an.agent && mode !== 'thinking' && mode !== 'connecting';
    if (document.hidden || now - last < (quiet ? IDLE_FRAME_MS : FRAME_MS)) return;
    last = now;
    const t = now / 1000, W = canvas.width, H = canvas.height;
    const aL = bands('agent'), mL = bands('mic');
    const who = aL >= mL * 0.8 && aL > 0.02 ? 'agent' : mL > 0.02 ? 'mic' : null;
    const live = who ? out[who] : null;
    const per = W / bars, bw = Math.max(2 * dpr, Math.min(5 * dpr, per * 0.42)), cx = (bars - 1) / 2;
    let sum = 0;
    for (const b of buckets) b.length = 0;
    for (let i = 0; i < bars; i++) {
      const d = Math.abs(i - cx), k = Math.min(half - 1, Math.floor(d));
      let target;
      if (live) target = live[k] * (1 - (d / half) * 0.25);
      else if (mode === 'thinking' || mode === 'connecting') target = 0.05 + 0.22 * Math.pow(Math.max(0, Math.sin(t * 3.2 - d * 0.42)), 3);
      else target = 0.035 + 0.025 * (1 + Math.sin(t * 1.4 + i * 0.33)) * (mode === 'idle' ? 1 : 1.6);
      // 30 fps: steps about twice as big as the old 60 fps ones, so the bars react just as fast.
      level[i] += (target - level[i]) * (target > level[i] ? 0.7 : 0.2);
      sum += level[i];
      const edge = 1 - Math.pow(d / (cx + 1), 2) * 0.65;
      const alpha = clamp((0.28 + level[i] * 1.6) * edge, 0.12, 1);
      buckets[Math.min(ALPHA_STEPS - 1, Math.floor(alpha * ALPHA_STEPS))].push(i);
    }
    const color = who === 'mic' ? MIC_COLOR : accent;
    g.clearRect(0, 0, W, H);
    // brillo suave bajo el espectro, proporcional a la energía
    const avg = sum / bars;
    if (avg > 0.02) { g.globalAlpha = clamp(avg * 1.4, 0, 0.35); g.fillStyle = glowFor(W, H, color); g.fillRect(0, 0, W, H); }
    g.fillStyle = color;
    for (let s = 0; s < ALPHA_STEPS; s++) {
      const list = buckets[s];
      if (!list.length) continue;
      g.globalAlpha = (s + 0.5) / ALPHA_STEPS;
      g.beginPath();
      for (const i of list) {
        const h = Math.max(bw, level[i] * H * 0.92), x = i * per + (per - bw) / 2, y = (H - h) / 2;
        if (canRound) g.roundRect(x, y, bw, h, bw / 2); else g.rect(x, y, bw, h);
      }
      g.fill();
    }
    g.globalAlpha = 1;
  }
  raf = requestAnimationFrame(frame);

  return {
    attach, detach,
    setMode(m) { mode = m || 'idle'; },
    setColor(hex) { accent = lighten(hex, 0.5); glow = null; },
    reset() { detach('mic'); detach('agent'); mode = 'idle'; },
    destroy() { cancelAnimationFrame(raf); ro.disconnect(); detach('mic'); detach('agent'); ac?.close?.(); },
  };
}
