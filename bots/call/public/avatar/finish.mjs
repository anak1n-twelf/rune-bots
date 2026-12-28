// Generated from bots/finish.js by bots/tools/bloub-port/finish.mjs. Do not edit.
// The Sticker and Matrix finishes, for both avatar families (Bloub in bloub.js, Open Bot Avatar in avatar.js). They
// follow the WebGL materials of Bloub (meowsora/bloub 1b73d06, packages/core/src/materials, MIT): same colors,
// proportions and light, written as plain SVG because the host shows each frame as an SVG image. Only paths, masks and
// linear gradients are used: no filters, no patterns. The halftone print of the sticker is left out: upstream fades it
// away at the sizes Bots draws.
//
// call/public/avatar/finish.mjs is generated from this file (tools/bloub-port/finish.mjs).
//
// A scene is { size, box, extent, cx, cy, radius, time, color, pieces, badge, back, front, defs }: the viewBox side `extent` from
// `box`, the center and radius of the body, and the pieces to draw. A piece is one silhouette:
// { shape, seams, opacity, eyes, eyeSpots, points, lit, foldLeft }: `shape` is markup without paint (it inherits it from
// the group around it), `seams(width)` mask content that is white where an outline shows (without it, the outline of
// `shape`), `eyes(color)` the markup of the eyes, `eyeSpots` their { x, y, r }, `points` the outline as [x, y] pairs,
// `lit` a mark that glows whole in Matrix, and `foldLeft` lifts the lower left corner instead of the right one. Only a
// piece with eyes has a folded corner and stars.

const F = {};

F.STYLES = ["sticker", "matrix"];

const TAU = Math.PI * 2;

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function ease(value, from, to) {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function rgb(hex) {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0x7a7a7a;
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function hex(color) {
  return "#" + color.map((v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0")).join("");
}

function n(value) {
  return String(Math.round(value * 100) / 100);
}

// How many numbers each path command takes.
const ARGS = { M: 2, L: 2, T: 2, H: 1, V: 1, Q: 4, S: 4, C: 6, A: 7, Z: 0 };

// The outline of a path as [x, y] pairs: where each segment ends, and the middle of the curves.
F.pathPoints = function pathPoints(d) {
  const out = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let controlX = 0;
  let controlY = 0;
  let last = "";
  for (const [, letter, text] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const command = letter.toUpperCase();
    const size = ARGS[command];
    if (command === "Z") {
      x = startX;
      y = startY;
      last = command;
      continue;
    }
    // The two flags of an arc may be written glued to the next number.
    const number = "(-?(?:\\d+\\.?\\d*|\\.\\d+))[\\s,]*";
    const spaced = command === "A" ? text.replace(new RegExp(number + number + number + "([01])[\\s,]*([01])[\\s,]*", "g"), "$1 $2 $3 $4 $5 ") : text;
    const values = (spaced.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
    for (let i = 0; i + size <= values.length; i += size) {
      const baseX = letter === command ? 0 : x;
      const baseY = letter === command ? 0 : y;
      const fromX = x;
      const fromY = y;
      if (command === "H") {
        x = baseX + values[i];
      } else if (command === "V") {
        y = baseY + values[i];
      } else {
        x = baseX + values[i + size - 2];
        y = baseY + values[i + size - 1];
      }
      if (command === "Q" || command === "T") {
        if (command === "Q") {
          controlX = baseX + values[i];
          controlY = baseY + values[i + 1];
        } else {
          const smooth = last === "Q" || last === "T";
          controlX = smooth ? 2 * fromX - controlX : fromX;
          controlY = smooth ? 2 * fromY - controlY : fromY;
        }
        out.push([(fromX + 2 * controlX + x) / 4, (fromY + 2 * controlY + y) / 4]);
      } else if (command === "C") {
        out.push([(fromX + 3 * (2 * baseX + values[i] + values[i + 2]) + x) / 8, (fromY + 3 * (2 * baseY + values[i + 1] + values[i + 3]) + y) / 8]);
      } else if (command === "M" && i === 0) {
        startX = x;
        startY = y;
      }
      out.push([x, y]);
      last = command;
    }
  }
  return out;
};

function gradient(id, x1, y1, x2, y2, stops) {
  let out = '<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="' + n(x1) + '" y1="' + n(y1) + '" x2="' + n(x2) + '" y2="' + n(y2) + '">';
  for (const [offset, color, opacity] of stops) {
    out += '<stop offset="' + Math.round(offset * 1000) / 1000 + '" stop-color="' + color + '"' + (opacity === undefined ? "" : ' stop-opacity="' + n(opacity) + '"') + "/>";
  }
  return out + "</linearGradient>";
}

// A gradient along `axis` (in body radii from the center) between the values `from` and `to` of dot(p, axis).
function sweep(scene, id, axis, from, to, stops) {
  const k = scene.radius / (axis[0] ** 2 + axis[1] ** 2);
  return gradient(id, scene.cx + axis[0] * from * k, scene.cy + axis[1] * from * k, scene.cx + axis[0] * to * k, scene.cy + axis[1] * to * k, stops);
}

function area(scene) {
  const [x, y] = scene.box;
  return ' x="' + n(x) + '" y="' + n(y) + '" width="' + n(scene.extent) + '" height="' + n(scene.extent) + '"';
}

function mask(scene, id, content) {
  return '<mask id="' + id + '" maskUnits="userSpaceOnUse"' + area(scene) + ">" + content + "</mask>";
}

// The outlines inside a piece, in one paint: the visible edges of its parts, or the edge of its only one.
function traced(scene, id, piece, color, opacity, width) {
  if (piece.seams === undefined) {
    return ["", '<g fill="none" stroke="' + color + '" stroke-opacity="' + opacity + '" stroke-width="' + n(width) + '">' + piece.shape + "</g>"];
  }
  return [mask(scene, id, piece.seams(width)), "<rect" + area(scene) + ' fill="' + color + '" fill-opacity="' + opacity + '" mask="url(#' + id + ')"/>'];
}

function filled(shape, color, stroke) {
  return '<g fill="' + color + '"' + (stroke ? ' stroke="' + color + '" stroke-width="' + n(stroke) + '" stroke-linejoin="round"' : "") + ">" + shape + "</g>";
}

// The colored currents a working Bloub spins around itself, behind or in front of the body.
function currents(list, u) {
  let out = "";
  for (const arc of list ?? []) {
    if (arc.d !== "") {
      out += '<path d="' + arc.d + '" stroke="url(#' + u + "a" + arc.id + ')" stroke-width="' + n(arc.width) + '" opacity="' + n(arc.opacity) + '"/>';
    }
  }
  return out === "" ? "" : '<g fill="none" stroke-linecap="round">' + out + "</g>";
}

function document(scene, scale, u, defs, body) {
  for (const { id, grad } of scene.back ?? []) {
    defs += gradient(u + "a" + id, grad.x1, grad.y1, grad.x2, grad.y2, grad.stops.map((color, i) => [i / Math.max(1, grad.stops.length - 1), color]));
  }
  const place = "translate(" + n(scene.cx * (1 - scale)) + " " + n(scene.cy * (1 - scale)) + ") scale(" + scale + ")";
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + scene.size + '" height="' + scene.size + '" viewBox="' + n(scene.box[0]) + " " + n(scene.box[1]) + " " + n(scene.extent) + " " + n(scene.extent) + '">'
    + "<defs>" + (scene.defs ?? "") + defs + "</defs>" + currents(scene.back, u) + '<g transform="' + place + '">' + body + "</g>" + currents(scene.front, u) + "</svg>";
}

function group(piece, markup) {
  return piece.opacity === undefined || piece.opacity >= 1 ? markup : '<g opacity="' + n(piece.opacity) + '">' + markup + "</g>";
}

// ---- Sticker: an iridescent print on white die-cut stock, with one corner lifted.

const STICKER_SCALE = 0.923;
const INK = "#1a1332";
const SHADOW = "#1c103c";
const PAPER = 0.103;
const FOLD = 0.185;
const FOLD_CLEARANCE = 0.09;
const FOLD_ANGLE = (35 * Math.PI) / 180;
const WHITE = [1, 1, 1];
// The rainbow of the foil: [color, where it starts to come in, where it is full].
const FOIL = [
  [[0.78, 0.68, 1], 0.015, 0.32],
  [[0.53, 0.84, 1], 0.23, 0.51],
  [[0.51, 1, 0.87], 0.43, 0.69],
  [[1, 0.9, 0.63], 0.615, 0.86],
  [[1, 0.62, 0.75], 0.78, 1],
];
const HUE_SWEEP = 0.6;
const SPECTRUM = [0.39, 0.29];
const SHINE = [0.92, 0.39];
// [center, width, strength] of the light bands across the foil.
const GLINTS = [[0, 0.037, 0.81], [-0.147, 0.101, 0.64], [0.54, 0.019, 0.38], [0.66, 0.17, 0.47]];
const GLOSS = 0.36;
// [degrees, part of the way to the edge, size].
const STARS = [[219, 0.713, 0.093], [235, 0.759, 0.041], [111, 0.7, 0.072]];

// The chosen color leads: it fills the sheet, its hue only leans to the neighbors at the ends, and the rainbow is a hint.
// (Upstream mixes 19 to 40% white into it and turns the hue by 64 degrees, which made orange, amber and red look alike.)
function foil(color, t) {
  let rainbow = [1, 0.53, 0.77];
  for (const [next, from, to] of FOIL) {
    rainbow = mix(rainbow, next, ease(t, from, to));
  }
  const high = Math.max(...color);
  const low = Math.min(...color);
  const value = (high + low) / 2;
  // White stays an open rainbow; gray and black show it as a sheen over their own tone.
  const open = ease(value, 0.3, 0.95);
  const middle = (rainbow[0] + rainbow[1] + rainbow[2]) / 3;
  const vivid = rainbow.map((v) => clamp(middle + (v - middle) * lerp(2.6, 1, open), 0, 1));
  // Black stays black: a darker sheet, and the rainbow only as a faint reflection.
  const black = 1 - ease(value, 0.18, 0.42);
  const base = color.map((v) => v * lerp(1, 0.5, black));
  const metal = mix(base, mix(vivid, WHITE, value * 0.14 * open), lerp(lerp(0.42, 0.8, open), 0.13, black));
  const phase = (t - 0.5) * HUE_SWEEP;
  const gray = (color[0] + color[1] + color[2]) / 3;
  const k = 1 / Math.sqrt(3);
  const cross = [k * (color[2] - color[1]), k * (color[0] - color[2]), k * (color[1] - color[0])];
  const pigment = color.map((v, i) => clamp(gray + (v - gray) * Math.cos(phase) + cross[i] * Math.sin(phase), 0, 1));
  const dye = mix(pigment, WHITE, 0.05 + 0.05 * Math.cos(TAU * t));
  return mix(metal, mix(dye, rainbow, 0.08), ease(high - low, 0, 0.16));
}

function foilGradient(scene, id, shift) {
  const stops = [];
  for (let i = 0; i <= 12; i++) {
    stops.push([i / 12, hex(foil(rgb(scene.color), i / 12 - 0.095 * shift))]);
  }
  return sweep(scene, id, SPECTRUM, -0.5, 0.5, stops);
}

function glossGradient(scene, id, shift) {
  const from = -1.3;
  const to = 1.3;
  const middle = 0.54 * shift - 0.42;
  const color = rgb(scene.color);
  const high = Math.max(...color);
  const low = Math.min(...color);
  const gloss = GLOSS * lerp(1, 0.6, (1 - ease((high + low) / 2, 0.18, 0.42)) * (1 - ease(high - low, 0, 0.16)));
  const at = new Set([from, to]);
  for (const [center, width] of GLINTS) {
    for (const step of [-2, -1, -0.5, 0, 0.5, 1, 2]) {
      const x = center + width * step + middle;
      if (x > from && x < to) {
        at.add(x);
      }
    }
  }
  const stops = [];
  for (const x of Array.from(at).sort((a, b) => a - b)) {
    let light = 0;
    for (const [center, width, strength] of GLINTS) {
      light += strength * Math.exp(-(((x - middle - center) / width) ** 2));
    }
    stops.push([(x - from) / (to - from), "#ffffff", clamp(gloss * light, 0, 1)]);
  }
  return sweep(scene, id, SHINE, from, to, stops);
}

// Where the corner folds: the distance of the crease from the center along the fold's normal, clear of the eyes.
function creaseOf(scene, piece, foldX, foldY) {
  let reach = 0;
  for (const [x, y] of piece.points) {
    reach = Math.max(reach, (x - scene.cx) * foldX + (y - scene.cy) * foldY);
  }
  let face = 0;
  for (const spot of piece.eyeSpots) {
    face = Math.max(face, (spot.x - scene.cx) * foldX + (spot.y - scene.cy) * foldY + spot.r);
  }
  const edge = reach + PAPER * scene.radius;
  const depth = (FOLD + 0.012 * Math.sin(scene.time * 1.6)) * Math.min(scene.radius, reach);
  return Math.max(edge - depth, (edge + face + FOLD_CLEARANCE * scene.radius) / 2);
}

function starMarkup(scene, piece) {
  const R = scene.radius;
  const pixel = scene.extent / scene.size;
  let out = "";
  for (const [degrees, part, part2] of STARS) {
    const angle = ((piece.foldLeft ? 180 - degrees : degrees) * Math.PI) / 180;
    const r = part2 * R * (1 + 0.075 * Math.sin(2.15 * scene.time + degrees));
    const fade = ease(r / pixel, 1.5, 4);
    if (fade <= 0.05) {
      continue;
    }
    let edge = 0;
    for (const [px, py] of piece.points) {
      const turn = Math.atan2(py - scene.cy, px - scene.cx) - angle;
      if (Math.cos(turn) > 0.985) {
        edge = Math.max(edge, Math.hypot(px - scene.cx, py - scene.cy));
      }
    }
    const x = scene.cx + Math.cos(angle) * part * (edge || R * 0.9);
    const y = scene.cy + Math.sin(angle) * part * (edge || R * 0.9);
    if (piece.eyeSpots.some((spot) => Math.hypot(spot.x - x, spot.y - y) < spot.r + r)) {
      continue;
    }
    const c = r * 0.18;
    const h = r * 1.18;
    out += '<path d="M' + n(x) + " " + n(y - h) + "Q" + n(x + c) + " " + n(y - c) + " " + n(x + r) + " " + n(y) + "Q" + n(x + c) + " " + n(y + c) + " " + n(x) + " " + n(y + h)
      + "Q" + n(x - c) + " " + n(y + c) + " " + n(x - r) + " " + n(y) + "Q" + n(x - c) + " " + n(y - c) + " " + n(x) + " " + n(y - h) + 'Z" opacity="' + n(fade) + '"/>';
  }
  return out === "" ? "" : '<g fill="#ffffff" stroke="' + INK + '" stroke-width="' + n(0.022 * R) + '" stroke-linejoin="round">' + out + "</g>";
}

function sticker(scene, u) {
  const R = scene.radius;
  const pixel = scene.extent / scene.size;
  const paper = PAPER * R;
  const line = Math.max(0.027 * R, Math.min(paper / 2, 0.64 * pixel));
  const shift = Math.sin(scene.time * 1.08);
  // Dark eyes would vanish on a dark sheet: there they are printed in white.
  const [red, green, blue] = rgb(scene.color);
  const eyeInk = 0.2126 * red + 0.7152 * green + 0.0722 * blue < 0.25 ? "#ffffff" : INK;
  let defs = foilGradient(scene, u + "foil", shift) + glossGradient(scene, u + "gloss", shift);
  let out = "";
  scene.pieces.forEach((piece, i) => {
    const { shape } = piece;
    const print = u + "print" + i;
    const fold = piece.eyes !== undefined;
    defs += mask(scene, print, filled(shape, "#ffffff"));
    const [seamDefs, seams] = traced(scene, u + "seam" + i, piece, "#ffffff", 0.4, 0.05 * R);
    defs += seamDefs;
    let shadow = '<g opacity="0.22">' + filled('<g transform="translate(0 ' + n(0.045 * R) + ')">' + shape + "</g>", SHADOW, 2 * paper + 0.05 * R) + "</g>";
    let sheet = filled(shape, "#ffffff", 2 * paper) + filled(shape, INK, 2 * line)
      + '<g mask="url(#' + print + ')"><rect' + area(scene) + ' fill="url(#' + u + 'foil)"/><rect' + area(scene) + ' fill="url(#' + u + 'gloss)"/>'
      + seams
      + (fold ? starMarkup(scene, piece) : "") + "</g>";
    if (fold) {
      const turn = piece.foldLeft ? Math.PI - FOLD_ANGLE : FOLD_ANGLE;
      const foldX = Math.cos(turn);
      const foldY = Math.sin(turn);
      const crease = creaseOf(scene, piece, foldX, foldY);
      const far = scene.extent * 2;
      const half = '<rect x="' + n(crease) + '" y="' + n(-far) + '" width="' + n(far) + '" height="' + n(far * 2) + '" fill="#000000" transform="translate(' + n(scene.cx) + " " + n(scene.cy) + ') rotate(' + n((turn * 180) / Math.PI) + ')"/>';
      defs += mask(scene, u + "cut" + i, "<rect" + area(scene) + ' fill="#ffffff"/>' + half) + mask(scene, u + "sheet" + i, filled(shape, "#ffffff", 2 * paper) + half);
      // The lifted corner is the sheet mirrored across the crease; the sheet's own mask keeps the part that lands on it.
      const at = crease + scene.cx * foldX + scene.cy * foldY;
      const mirror = [1 - 2 * foldX * foldX, -2 * foldX * foldY, -2 * foldX * foldY, 1 - 2 * foldY * foldY];
      const flip = '<g transform="matrix(' + mirror.map((v) => v.toFixed(4)).join(" ") + " " + n(2 * at * foldX) + " " + n(2 * at * foldY) + ')">' + shape + "</g>";
      const back = mix([0.81, 0.78, 1], rgb(scene.color).map((v) => clamp(v + 0.32, 0, 1)), 0.19);
      const x = scene.cx + crease * foldX;
      const y = scene.cy + crease * foldY;
      const depth = 0.2 * R;
      // The mask of the flap lives in the sheet's space, so its paint is a rect with the flap as the mask.
      defs += gradient(u + "back" + i, x, y, x - depth * foldX, y - depth * foldY, [[0, hex(mix(back, [0.11, 0.063, 0.235], 0.28))], [0.18, hex(back)], [0.5, "#ffffff"], [1, hex(mix(back, WHITE, 0.45))]])
        + mask(scene, u + "flap" + i, filled(flip, "#ffffff", 2 * paper));
      sheet += piece.eyes(eyeInk) + '<g opacity="0.13">' + filled(flip, SHADOW, 2 * paper + 0.13 * R) + "</g>" + '<g opacity="0.16">' + filled(flip, SHADOW, 2 * paper + 0.06 * R) + "</g>"
        + '<rect' + area(scene) + ' fill="url(#' + u + "back" + i + ')" mask="url(#' + u + "flap" + i + ')"/>';
      sheet = '<g mask="url(#' + u + "sheet" + i + ')">' + sheet + "</g>";
      shadow = '<g mask="url(#' + u + "cut" + i + ')">' + shadow + "</g>";
    }
    out += group(piece, shadow + sheet);
  });
  if (scene.badge) {
    const { x, y, r, color } = scene.badge;
    out += '<circle cx="' + n(x) + '" cy="' + n(y) + '" r="' + n(r) + '" fill="' + color + '" stroke="#ffffff" stroke-width="' + n(0.07 * R) + '"/>';
  }
  return document(scene, STICKER_SCALE, u, defs, out);
}

// ---- Matrix: a graphite LED display in a metal rim; the eyes and the marks are its lit diodes.

const MATRIX_SCALE = 0.972;
const RIM = 0.034;
const GRAPHITE = [0.034, 0.037, 0.066];
const METAL = [0.43, 0.44, 0.52];
const COOL_WHITE = [0.69, 0.84, 1];
const ICE = [0.32, 0.73, 1];
const DIODE = 0.342;

// The light of a pigment: dark hues stay luminous, black and white become cool and ice blue diodes.
function emission(color) {
  const peak = Math.max(...color);
  const low = Math.min(...color);
  const value = (peak + low) / 2;
  const spread = peak - low;
  const ink = 1 - ease(spread, 0, 0.045);
  const black = ink * (1 - ease(value, 0, 0.34));
  const white = ink * ease(value, 0.66, 1);
  const silver = (1 - black - white) * lerp(0.66, 0.92, value);
  const chroma = ease(spread, 0, 0.08);
  const gain = peak === 0 ? 0 : lerp(0.68, 1, peak) / peak;
  const pastel = low * (1 - ease(spread, 0, 0.16));
  return color.map((v, i) => lerp(COOL_WHITE[i] * black + ICE[i] * white + silver, v * gain - (peak - v) * pastel, chroma));
}

function matrix(scene, u) {
  const R = scene.radius;
  const pixel = scene.extent / scene.size;
  const color = rgb(scene.color);
  const light = emission(color);
  const tint = light.map((v) => v * lerp(0.4, 1, Math.max(...color)));
  const pitch = Math.hypot((2 / 56) * R, (2.3 * pixel) / MATRIX_SCALE);
  // How much the lit shapes break into diodes: at small sizes they stay whole, so the face reads.
  const detail = ease(R / pitch, 6, 16) * ease(pitch / pixel, 1.4, 3.1);
  const peak = Math.max(...light);
  const hot = hex(mix(light, [peak, peak, peak], 0.6));
  const glow = hex(light);
  const metal = METAL.map((v, i) => v + 0.15 * tint[i]);
  const shade = (gain) => hex(metal.map((v) => v * gain));

  // Each row of diodes is one dashed line with round caps: a dot per dash.
  const cells = Math.ceil(scene.extent / 2 / pitch);
  let rows = "";
  for (let i = -cells; i <= cells; i++) {
    rows += "M" + n(scene.cx - cells * pitch) + " " + n(scene.cy + i * pitch) + "h" + n(2 * cells * pitch + 0.02);
  }
  const dash = 0.01;
  let defs = '<path id="' + u + 'leds" d="' + rows + '" fill="none" stroke-linecap="round" stroke-width="' + n(2 * DIODE * pitch) + '" stroke-dasharray="' + dash + " " + (pitch - dash).toFixed(4) + '"/>'
    + sweep(scene, u + "rim", [0.52, 0.85], -1, 1, [[0, shade(1.55)], [0.25, shade(0.95)], [0.55, shade(0.5)], [1, shade(0.95)]])
    + sweep(scene, u + "glass", [0.32, 0.95], -1.1, 1.1, [[0, "#ffffff", 0.12], [0.3, "#ffffff", 0.04], [0.5, "#ffffff", 0], [1, "#ffffff", 0.03]]);
  const panel = hex(GRAPHITE.map((v, i) => v + 0.064 * tint[i]));
  const dormant = hex(GRAPHITE.map((v, i) => v + 0.045 + 0.13 * tint[i]));
  const side = hex(GRAPHITE.map((v, i) => v + 0.048 * tint[i]));
  let out = "";
  scene.pieces.forEach((piece, i) => {
    const { shape } = piece;
    const face = u + "face" + i;
    const [seamDefs, seams] = traced(scene, u + "seam" + i, piece, "#000000", 0.3, 0.09 * R);
    defs += mask(scene, face, filled(shape, "#ffffff")) + seamDefs;
    let markup = '<g opacity="0.16">' + filled('<g transform="translate(0 ' + n(0.03 * R) + ')">' + shape + "</g>", "#000000", (2 * RIM + 0.07) * R) + "</g>"
      + filled('<g transform="translate(0 ' + n(0.027 * R) + ')">' + shape + "</g>", side, 2 * RIM * R)
      + filled(shape, "url(#" + u + "rim)", 2 * RIM * R)
      + '<g mask="url(#' + face + ')"><rect' + area(scene) + ' fill="' + panel + '"/><use href="#' + u + 'leds" stroke="' + dormant + '"/>'
      + seams
      + "<rect" + area(scene) + ' fill="url(#' + u + 'glass)"/></g>';
    const lit = piece.lit ? (paint) => filled(shape, paint) : piece.eyes;
    if (lit !== undefined) {
      const lamp = u + "lamp" + i;
      const halo = (width, opacity) => '<g opacity="' + opacity + '"><g stroke="' + glow + '" stroke-width="' + n(width * R) + '" stroke-linejoin="round">' + lit(glow) + "</g></g>";
      defs += mask(scene, lamp, lit("#ffffff"));
      markup += '<g mask="url(#' + face + ')">' + halo(0.2, 0.1) + halo(0.1, 0.16) + "</g>"
        + '<g opacity="' + n(1 - 0.62 * detail) + '">' + lit(hex(mix(rgb(hot), light, detail))) + "</g>";
      if (detail > 0.05) {
        markup += '<g mask="url(#' + lamp + ')"><use href="#' + u + 'leds" stroke="' + hot + '" opacity="' + n(detail) + '"/></g>';
      }
    }
    out += group(piece, markup);
  });
  if (scene.badge) {
    const { x, y, r, color: blue } = scene.badge;
    const spot = '<circle cx="' + n(x) + '" cy="' + n(y) + '" r="';
    out += spot + n(r + 0.05 * R) + '" fill="' + panel + '" stroke="' + shade(0.95) + '" stroke-width="' + n(RIM * R) + '"/>' + spot + n(r) + '" fill="' + blue + '"/>';
  }
  return document(scene, MATRIX_SCALE, u, defs, out);
}

/** One frame of a scene as an SVG string. `prefix` namespaces its ids when several share a document. */
F.svg = function svg(style, scene, prefix) {
  return (style === "matrix" ? matrix : sticker)(scene, prefix ?? "");
};

// The rigs with a tail or a handle at the lower right, where the fold would cut it in two.
const FOLD_LEFT = new Set(["Cat", "Mug"]);

// The outline points of a rig's paths, parsed once.
const outlines = new WeakMap();
function outlineOf(rig, idx) {
  let paths = outlines.get(rig);
  if (paths === undefined) {
    paths = [];
    outlines.set(rig, paths);
  }
  paths[idx] ??= F.pathPoints(rig.paths[idx - 1]);
  return paths[idx];
}

/**
 * An Open Bot Avatar frame in one of these finishes. frame.js calls it with the projected frame instead of dressing
 * the slices one by one: { rig, slices, eyes, marks, matrix, root, defs, body, time, size, color, prefix }.
 */
F.dresser = function dresser(style) {
  return {
    whole(frame) {
      const { rig, root, body } = frame;
      const b = rig.bounds;
      const inRoot = (markup) => '<g transform="' + root.text + '">' + markup + "</g>";
      const place = (m, x, y) => {
        const px = m[0] * x + m[2] * y + m[4];
        const py = m[1] * x + m[3] * y + m[5];
        const r = root.matrix;
        return [r[0] * px + r[2] * py + r[4], r[1] * px + r[3] * py + r[5]];
      };
      const pieces = [];
      if (frame.slices.length > 0) {
        const points = [];
        const outlined = frame.slices.some((slice) => slice.outline);
        for (const slice of frame.slices) {
          if (slice.outline || !outlined) {
            for (const [x, y] of outlineOf(rig, slice.idx)) {
              points.push(place(slice.m, x, y));
            }
          }
        }
        pieces.push({
          shape: inRoot(frame.slices.map((slice) => slice.use).join("")),
          // Back to front: each part hides the edges of the ones behind it.
          seams: (width) => inRoot('<g fill="#000000" stroke="#ffffff" stroke-width="' + n(width) + '">'
            + frame.slices.map((slice) => slice.outline || !outlined ? slice.use : slice.use.slice(0, -2) + ' stroke="none"/>').join("") + "</g>"),
          foldLeft: FOLD_LEFT.has(rig.name),
          points,
          // While a mark takes over the body shrinks to nothing: no fold on it.
          eyes: frame.eyes.length > 0 ? (color) => inRoot(frame.eyes.map((eye) => eye.svg.replace(/#151515/g, color)).join("")) : undefined,
          eyeSpots: frame.eyes.map((eye) => {
            const [x, y] = place(eye.m, eye.x, eye.y);
            return { x, y, r: eye.r * body };
          }),
        });
      }
      if (frame.marks !== "") {
        pieces.push({ shape: frame.marks, lit: true });
      }
      return F.svg(style, {
        size: frame.size,
        box: [-6, -6],
        extent: 112,
        cx: (b.minX + b.maxX) / 2,
        cy: (b.minY + b.maxY) / 2,
        radius: Math.min(b.maxX - b.minX, b.maxY - b.minY) / 2,
        time: frame.time,
        color: frame.color,
        defs: frame.defs,
        pieces,
      }, frame.prefix);
    },
  };
};

export default F;
