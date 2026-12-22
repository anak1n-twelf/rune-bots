// Generated from bots/plush_tint.js by bots/tools/oba-plush/build.mjs. Do not edit.
// The felt tint shared by the plush avatars (bloub_plush.js) and the Plush material (oba_plush.js).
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

const GRAY_FROM_RED = [1, 0, 0, 0];

/** @type {Map<string, string>} */
const tints = new Map();

// An SVG <filter> that tints a gray texture to `hex`. `gray` reads another texture's gray level back first
// ([wR, wG, wB, w0], see CHARACTER_GRAY in bloub_plush.js).
T.filter = function filter(id, hex, gray) {
  const w = gray ?? GRAY_FROM_RED;
  const key = id + hex + w.join(",");
  const hit = tints.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const rows = T.tintLines(hex).map(([a, b]) => r4(a * w[0]) + " " + r4(a * w[1]) + " " + r4(a * w[2]) + " 0 " + r4(a * w[3] + b));
  const out = '<filter id="' + id + '" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="'
    + rows.join("  ") + "  0 0 0 1 0" + '"/></filter>';
  if (tints.size > 64) {
    tints.clear();
  }
  tints.set(key, out);
  return out;
};

function r4(value) {
  return Math.round(value * 10000) / 10000;
}

export default T;
