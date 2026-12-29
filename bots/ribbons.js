// The ribbons that circle a working bot, and the cage of them around a finished one. Port of Open Bot Avatar
// (effects.ts, render.ts, color.ts v0.5.2, Dominik Scholz, MIT). Differences, for a face of 30 to 60 pixels: the rings
// sit closer together (LADDER), the whole drawing draws back a little while they are out so they fit in the picture,
// and the body's reach is measured from the points of its outline.
//
// Units are Open Bot Avatar's: a body about 80 across in a 100 x 100 box. `sweep` is how far the turn has gone.

const Motion = require("./motion");

const R = {};

const UNIT = 80 / 228.541;
const RIM_MARGIN = 2;
const HOOP_TILT = 0.386;
const HOOP_ROLL = 0.157;
const HOOP_JITTER = 0.24;
const HOOP_TILT_JITTER = 0.08;
const LADDER = 24; // 38 upstream
const ARC = [2.2, 3.4];
const FOLLOW = [0.74, 0.94];
const DRIFT = [0.5, 1.1];
const WIDEN = 2.5;
const START = 0.18;
const SIZE_FEW = [8, 10.5];
const SIZE_FOUR = [6.6, 8.6];
const SIZE_MANY = [5.6, 7.4];
const WORK_LANES = [3, 5];
const BRUSH = 1.7 * 1.98;
const FAR = 0.72;
const GROW_S = 0.34;
const STAGGER = [0.055, 0.105];
const SWEEP_RATE = [6.3, 15];
const LANES = 3;
const HOOPS = 3;
const SAMPLES = 24;
const STRETCH = 6;
const SLIVER = 0.02;
const CAP = 7;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (u) => { const x = clamp(u, 0, 1); return x * x * (3 - 2 * x); };
const mix = (range, u) => range[0] + (range[1] - range[0]) * u;
const f = (v) => String(Math.round(v * 100) / 100);

function hoopRolls(seed) {
  return Array.from({ length: HOOPS }, (_, i) => HOOP_ROLL + (i * Math.PI) / HOOPS + (Motion.noise(seed, 450 + i) - 0.5) * HOOP_JITTER);
}

// How far the outline reaches from the center along a hoop's own direction, either way.
function reachAt(points, cx, cy, angle) {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  let far = 0;
  for (const [x, y] of points) {
    far = Math.max(far, Math.abs((x - cx) * ux + (y - cy) * uy));
  }
  return far;
}

/** Where the hoops of a body stand: its center and the ring of a working turn and of a celebration. */
R.rim = function rim(points, cx, cy, seed) {
  const reach = hoopRolls(seed).map((angle) => reachAt(points, cx, cy, angle) + RIM_MARGIN);
  return { cx, cy, work: reach[0], cage: Math.max(...reach) };
};

// ---- Colors: steps along a ramp of the body's own color, in OKLCH.

const RAMP_LIGHT = 0.09;
const RAMP_HUE = 14;
const RAMP_RANGE = [0.36, 0.9];
const WARM = 100;
const GRADIENT_LIGHT = 0.13;
const GRADIENT_HUE = 25;
const GRADIENT_STOPS = 5;
const NEUTRAL = 0.04;
const NEUTRAL_TINT = 0.025;
const BAND_SHADES = [[0, 1, 2], [2, 0, 3], [1, 2, 0]];

const toLinear = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const fromLinear = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function toOklch(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), h < 0 ? h + 360 : h];
}

function oklchLinear(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function oklch(L, C, h) {
  const fits = (c) => oklchLinear(L, c, h).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let lo = 0;
  let hi = C;
  if (!fits(hi)) {
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    hi = lo;
  }
  return oklchLinear(L, hi, h).map(fromLinear);
}

function turnToward(h, to, by) {
  const d = ((to - h + 540) % 360) - 180;
  return (h + Math.sign(d) * Math.min(Math.abs(d), by) + 360) % 360;
}

const palettes = new Map();
function palette(color, seed) {
  const key = color + "|" + seed;
  const hit = palettes.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const valid = /^#[0-9a-f]{6}$/i.test(color ?? "") ? color : "#7a7a7a";
  const [light, chroma, hue] = toOklch([1, 3, 5].map((i) => parseInt(valid.slice(i, i + 2), 16)));
  const neutral = chroma < NEUTRAL;
  const base = neutral ? (130 + Motion.noise(seed, 500) * 310) % 360 : hue;
  const c = neutral ? NEUTRAL_TINT : Math.max(chroma, 0.17);
  const from = clamp(light, RAMP_RANGE[0], RAMP_RANGE[1]);
  const steps = [];
  for (let k = 1; steps.length < 5 && k < 10; k++) {
    for (const step of [k, -k]) {
      const l = from + step * RAMP_LIGHT;
      if (steps.length < 5 && l >= RAMP_RANGE[0] - 1e-9 && l <= RAMP_RANGE[1] + 1e-9) {
        steps.push(step);
      }
    }
  }
  while (steps.length < 5) {
    steps.push(steps[steps.length - 1] ?? 1);
  }
  const shades = steps.map((step) => {
    const l = from + step * RAMP_LIGHT;
    const away = step > 0 ? 1 : -1;
    const to = away > 0 ? WARM : WARM + 180;
    const h = turnToward(base, to, RAMP_HUE * Math.abs(step));
    const run = Array.from({ length: GRADIENT_STOPS }, (_, n) => {
      const t = n / (GRADIENT_STOPS - 1);
      return oklch(clamp(l + away * GRADIENT_LIGHT * t, 0.26, 0.9), c, turnToward(h, to, GRADIENT_HUE * t));
    });
    return { step, run };
  });
  const out = BAND_SHADES.flatMap((pick) => pick.map((n) => shades[n]).sort((x, y) => y.step - x.step).map(({ run }) => run));
  if (palettes.size >= 64) {
    palettes.clear();
  }
  palettes.set(key, out);
  return out;
}

function runAt(run, t) {
  const x = clamp(t, 0, 1) * (run.length - 1);
  const n = Math.min(Math.floor(x), run.length - 2);
  return "#" + run[n].map((v, i) => Math.round(clamp(v + (run[n + 1][i] - v) * (x - n), 0, 255)).toString(16).padStart(2, "0")).join("");
}

// ---- Geometry

/** The ribbons at one moment as filled outlines, split where one passes from behind the body to in front of it. */
R.pieces = function pieces(rim, seed, presence, sweep, cage) {
  const k = clamp(presence, 0, 1);
  const more = cage >= 0.5 ? 1 : 0;
  if (k <= 0.01) {
    return [];
  }
  const { cx, cy } = rim;
  const rolls = hoopRolls(seed);
  const dir = sweep < 0 ? -1 : 1;
  const since = Math.abs(sweep) / mix(SWEEP_RATE, more);
  const out = [];
  for (let i = 0; i < (more ? HOOPS : 1); i++) {
    const tilt = HOOP_TILT + (Motion.noise(seed, 460 + i) - 0.5) * HOOP_TILT_JITTER;
    const flat = Math.sin(tilt);
    const depth = Math.cos(tilt);
    const cr = Math.cos(rolls[i]);
    const sr = Math.sin(rolls[i]);
    const ring = more ? rim.cage : rim.work;
    const lanes = more ? LANES : Math.round(mix(WORK_LANES, Motion.noise(seed, 47)));
    for (let l = 0; l < lanes; l++) {
      const n = (m) => Motion.noise(seed, 500 + (i * LANES + l) * 11 + m);
      const at = (more ? l * HOOPS + i : l) * mix(STAGGER, n(7));
      const life = since - at;
      if (life <= 0) {
        continue;
      }
      const before = Math.abs(sweep) * (at / since);
      const r = ring + (l * LADDER * UNIT) / (lanes - 1) + mix([0, WIDEN], n(2)) * UNIT * life;
      const travel = (Math.abs(sweep) - before) * mix(FOLLOW, n(3)) + mix(DRIFT, n(4)) * life;
      const head = dir * (before + travel - START * n(5));
      const ret = 1 - clamp(k * 1.25, 0, 1);
      const length = Math.min(mix(ARC, n(6)), travel) * (1 - ret * ret * (3 - 2 * ret));
      if (length <= 0.02) {
        continue;
      }
      const size = mix(more ? SIZE_MANY : lanes <= 3 ? SIZE_FEW : lanes === 4 ? SIZE_FOUR : SIZE_MANY, n(8));
      let full = size * BRUSH * UNIT * (FAR + (1 - FAR) * clamp(Math.cos(head) * depth, 0, 1)) * smooth(life / GROW_S) * (1 - 0.72 * ret * ret);
      const lamAt = (u) => head - dir * length * (1 - u);
      // Sampled evenly, plus exactly where it changes layer and a sliver either side.
      const ss = Array.from({ length: SAMPLES + 1 }, (_, j) => j / SAMPLES);
      const lo = Math.min(head, head - dir * length);
      const hi = Math.max(head, head - dir * length);
      for (let side = Math.ceil((lo - Math.PI / 2) / Math.PI); Math.PI / 2 + side * Math.PI < hi; side++) {
        const u = 1 - (head - (Math.PI / 2 + side * Math.PI)) / (dir * length);
        for (const d of [-SLIVER / length, 0, SLIVER / length]) {
          if (u + d > 0 && u + d < 1) {
            ss.push(u + d);
          }
        }
      }
      ss.sort((x, y) => x - y);
      const near = ss.map((u) => Math.cos(lamAt(u) + dir * 1e-6) > 0);
      const mid = [];
      const halfs = [];
      const norm = [];
      const bend = [];
      for (const u of ss) {
        const sn = Math.sin(lamAt(u));
        const c = Math.cos(lamAt(u));
        const nx = sn * flat;
        const ny = -c;
        const nl = Math.hypot(nx, ny) || 1;
        const y = ny * flat;
        mid.push([cx + r * (sn * cr - y * sr), cy + r * (sn * sr + y * cr)]);
        norm.push([(nx * cr - ny * sr) / nl, (nx * sr + ny * cr) / nl]);
        halfs.push(0.5 + 0.5 * u);
        bend.push((r * (c * c + flat * flat * sn * sn) ** 1.5) / flat);
      }
      const last = ss.length - 1;
      let onScreen = 0;
      for (let j = 1; j <= last; j++) {
        onScreen += Math.hypot(mid[j][0] - mid[j - 1][0], mid[j][1] - mid[j - 1][1]);
      }
      full = Math.min(full, 0.34 * onScreen);
      for (let j = 0; j <= last; j++) {
        halfs[j] = Math.min(halfs[j] * (full / 2), 0.9 * bend[j]);
      }
      const side = (j, sign) => [mid[j][0] + sign * norm[j][0] * halfs[j], mid[j][1] + sign * norm[j][1] * halfs[j]];
      const cap = (j, ahead) => {
        const o = ahead ? mid[j - 1] : mid[j + 1];
        const sign = ahead ? 1 : -1;
        const tx = sign * (mid[j][0] - o[0]);
        const ty = sign * (mid[j][1] - o[1]);
        const tl = Math.hypot(tx, ty) || 1;
        const pts = [];
        for (let c = 1; c < CAP; c++) {
          const t = (Math.PI * c) / CAP;
          const e = sign * Math.cos(t) * halfs[j];
          const g = (sign * Math.sin(t) * halfs[j]) / tl;
          pts.push([mid[j][0] + norm[j][0] * e + tx * g, mid[j][1] + norm[j][1] * e + ty * g]);
        }
        return pts;
      };
      // Each run on one side, at most a stretch long, is a piece; pieces overlap by a sample so no seam shows.
      let from = 0;
      for (let j = 1; j <= last; j++) {
        const turns = j < last && near[j] !== near[from];
        if (j < last && !turns && j - from < STRETCH) {
          continue;
        }
        const behind = !near[from];
        const end = j < last && (!turns || behind) ? j + 1 : j;
        const start = from > 0 && behind && near[from - 1] ? from - 1 : from;
        const pts = [];
        for (let q = start; q <= end; q++) {
          pts.push(side(q, 1));
        }
        if (end === last) {
          pts.push(...cap(last, true));
        }
        for (let q = end; q >= start; q--) {
          pts.push(side(q, -1));
        }
        if (start === 0) {
          pts.push(...cap(0, false));
        }
        out.push({ points: pts, front: near[from], ribbon: i * LANES + l, along: [ss[from], ss[j]], from: mid[from], to: mid[j] });
        from = j;
      }
    }
  }
  return out;
};

// How far the outermost ribbon gets from the center.
function reachOf(rim, cage) {
  return (cage >= 0.5 ? rim.cage : rim.work) + (LADDER + WIDEN * 2) * UNIT + (mix(cage >= 0.5 ? SIZE_MANY : SIZE_FEW, 1) * BRUSH * UNIT) / 2;
}

/**
 * Puts the ribbons of `pose` into a finished frame: behind and in front of everything it draws. `view` is the picture:
 * { half: what shows from its center, x, y: its center, unit: its units per Open Bot Avatar unit }.
 */
R.wrap = function wrap(svg, pose, rim, seed, color, view) {
  if (!(pose.ribbons > 0.01)) {
    return svg;
  }
  const { x, y, half, unit } = view;
  const list = R.pieces({ ...rim, cy: rim.cy + pose.lift }, seed, pose.ribbons, pose.sweep, pose.cage);
  const hues = palette(color, seed);
  let defs = "";
  const sides = { back: "", front: "" };
  list.forEach((piece, i) => {
    const run = hues[piece.ribbon];
    const [s0, s1] = piece.along;
    const stops = [s0, (s0 + s1) / 2, s1].map((t) => runAt(run, t));
    const long = Math.hypot(piece.to[0] - piece.from[0], piece.to[1] - piece.from[1]) > 0.01;
    if (long) {
      defs += '<linearGradient id="rb' + i + '" gradientUnits="userSpaceOnUse" x1="' + f(piece.from[0]) + '" y1="' + f(piece.from[1]) + '" x2="' + f(piece.to[0]) + '" y2="' + f(piece.to[1]) + '">'
        + stops.map((stop, n) => '<stop offset="' + n / 2 + '" stop-color="' + stop + '"/>').join("") + "</linearGradient>";
    }
    sides[piece.front ? "front" : "back"] += '<path d="M' + piece.points.map((p) => f(p[0]) + " " + f(p[1])).join("L") + 'Z" fill="' + (long ? "url(#rb" + i + ")" : stops[1]) + '"/>';
  });
  const off = Math.max(Math.abs(rim.cx - x / unit), Math.abs(rim.cy - y / unit));
  const fit = Math.min(1, half / unit / (reachOf(rim, pose.cage) + off));
  const scale = 1 - (1 - fit) * smooth(pose.ribbons);
  const layer = (markup) => (unit === 1 ? markup : '<g transform="scale(' + unit.toFixed(5) + ')">' + markup + "</g>");
  const open = svg.indexOf(">") + 1;
  const close = svg.lastIndexOf("</svg>");
  return svg.slice(0, open) + "<defs>" + defs + '</defs><g transform="translate(' + f(x * (1 - scale)) + " " + f(y * (1 - scale)) + ") scale(" + scale.toFixed(4) + ')">'
    + layer(sides.back) + svg.slice(open, close) + layer(sides.front) + "</g></svg>";
};

module.exports = R;
