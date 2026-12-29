// The felt tints of the plush avatars (bloub_plush.js) and of the Plush material (oba_plush.js).
//
// Bloub's tint ramp (src/plush/tint.ts at e712fad) maps each gray level of a body texture to a color. The host's SVG
// renderer has no feComponentTransfer (seen live: tables are ignored) but does run feColorMatrix, so each channel of
// the ramp is fitted with a straight line out = a*gray + b (least squares over the gray levels the felt textures
// use) and written as one color matrix reading the red channel, which equals gray in these textures.

const T = {};

const GRAY_MIDPOINT = 0.55;
const GAMMA = 0.6;
const SHEEN = 0.08;
const FIT_LOW = 0.2;
const FIT_HIGH = 0.95;
const FIT_STEPS = 32;

function lin(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function srgb(c) {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

// The ramp's sRGB value for gray level g (0..1), one per channel.
function ramp(ink, g) {
  const level = (lin(g) / lin(GRAY_MIDPOINT)) ** GAMMA;
  const highlight = SHEEN * Math.max(0, (g - GRAY_MIDPOINT) / (1 - GRAY_MIDPOINT)) ** 2;
  return ink.map((c) => {
    const v = Math.min(1, c * level);
    return srgb(v + (1 - v) * highlight);
  });
}

// [a, b] per channel: the least-squares line through the ramp between FIT_LOW and FIT_HIGH.
T.tintLines = function tintLines(hex) {
  const ink = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const lines = [];
  for (let c = 0; c < 3; c++) {
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let k = 0; k <= FIT_STEPS; k++) {
      const g = FIT_LOW + ((FIT_HIGH - FIT_LOW) * k) / FIT_STEPS;
      const y = ramp(ink, g)[c];
      sx += g;
      sy += y;
      sxx += g * g;
      sxy += g * y;
    }
    const n = FIT_STEPS + 1;
    const a = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    lines.push([a, (sy - a * sx) / n]);
  }
  return lines;
};

// The coats of bloub_coat_assets.js are drawn by Bloub's WebGL plush over a mid gray, so they are dyed as its shader dyes
// (packages/core/src/materials/plush/shaders/lighting.glsl.ts at 362393c, MIT): the gray gives back the light that fell
// on it, and that light on the bot's color gives the pixel. Again as a straight line per channel.
T.COAT_GRAY = 0.5;
const COAT_LOW = 0.26;
const COAT_HIGH = 0.72;
const LUMA = [0.2126, 0.7152, 0.0722];

const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const smooth = (low, high, v) => {
  const t = clamp((v - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};
const rollOff = (delta, span) => (delta * span) / Math.sqrt(Math.max(1e-6, span * span + delta * delta));

function fiberTone(luma, white, light) {
  const center = Math.max(0.06, luma - 0.06 * white ** 4);
  const gain = Math.max(0.24, 0.37 * smooth(-0.06, 0.42, luma));
  const tone = center + rollOff(gain * light, light > 0 ? 0.46 * (1 - center) : center);
  const mid = clamp(tone, 0.12, 0.88);
  return mid + rollOff(tone - mid, 0.12);
}

function dye(color, light) {
  const luma = color[0] * LUMA[0] + color[1] * LUMA[1] + color[2] * LUMA[2];
  const low = Math.min(...color);
  const high = Math.max(...color);
  const weight = smooth(0.6, 1, high - low);
  const tone = fiberTone(luma, low, light * (1 + 0.3 * weight));
  const chroma = 1 + (1.7 + (0.8 - 1.7) * weight) * Math.max(0, luma - tone) * smooth(0.87, 1, high);
  const limit = Math.min(tone / Math.max(luma - low, 1e-6), (1 - tone) / Math.max(high - luma, 1e-6));
  const room = color.reduce((sum, c, i) => sum + LUMA[i] * c * (1 - c), 0);
  const recovery = weight * Math.min(0.95, 0.4 + 3 * room);
  return color.map((c) => {
    const v = tone + (c - luma) * Math.min(chroma, limit);
    const axis = clamp(2 * c - luma - 0.5 * (high + low), -1, 1);
    return v + recovery * (axis + (axis ** 3 - axis) * 0.7) * v * (1 - v);
  });
}

// The light that turns the coat's own gray into gray level g (fiberTone only grows with it).
function lightOf(g) {
  let low = -4;
  let high = 4;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (fiberTone(T.COAT_GRAY, T.COAT_GRAY, mid) < g) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}

/** @type {number[] | null} */
let lights = null;

T.coatLines = function coatLines(hex) {
  const color = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const grays = Array.from({ length: FIT_STEPS + 1 }, (_, k) => COAT_LOW + ((COAT_HIGH - COAT_LOW) * k) / FIT_STEPS);
  lights = lights ?? grays.map(lightOf);
  const dyed = lights.map((light) => dye(color, light));
  return [0, 1, 2].map((c) => line(grays, dyed.map((rgb) => rgb[c])));
};

// [a, b] of the least-squares line b + a*x through the points.
function line(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((sum, x) => sum + x, 0) / n;
  const my = ys.reduce((sum, y) => sum + y, 0) / n;
  let top = 0;
  let under = 0;
  for (let i = 0; i < n; i++) {
    top += (xs[i] - mx) * (ys[i] - my);
    under += (xs[i] - mx) ** 2;
  }
  return [top / under, my - (top / under) * mx];
}

const GRAY_FROM_RED = [1, 0, 0, 0];

/** @type {Map<string, string>} */
const tints = new Map();

// An SVG <filter> that tints a gray texture to `hex`. `gray` reads another texture's gray level back first
// ([wR, wG, wB, w0], see CHARACTER_GRAY in bloub_plush.js).
T.filter = function filter(id, hex, gray) {
  return colorMatrix(id, hex, gray ?? GRAY_FROM_RED, T.tintLines, "");
};

// The same for a coat of bloub_coat_assets.js.
T.coatFilter = function coatFilter(id, hex) {
  return colorMatrix(id, hex, GRAY_FROM_RED, T.coatLines, "coat");
};

function colorMatrix(id, hex, w, lines, kind) {
  const key = kind + id + hex + w.join(",");
  const hit = tints.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const rows = lines(hex).map(([a, b]) => r4(a * w[0]) + " " + r4(a * w[1]) + " " + r4(a * w[2]) + " 0 " + r4(a * w[3] + b));
  const out = '<filter id="' + id + '" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="'
    + rows.join("  ") + "  0 0 0 1 0" + '"/></filter>';
  if (tints.size > 64) {
    tints.clear();
  }
  tints.set(key, out);
  return out;
}

function r4(value) {
  return Math.round(value * 10000) / 10000;
}

module.exports = T;
