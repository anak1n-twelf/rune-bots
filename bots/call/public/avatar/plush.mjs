// Generated from bots/oba_plush.js by bots/tools/oba-plush/build.mjs. Do not edit.
// The Plush material of the Open Bot Avatar rigs. The other materials dress the rig's cross-sections (frame.js); fur
// can't be drawn that way (the host's SVG renderer has no feTurbulence), so here the body is a fur texture grown over
// the rig's volume (tools/oba-plush), tinted to the bot's color, and only the eyes are drawn apart.
//
// It takes the same pose as frame.js. The texture shows the front, so the body never turns its back: a turn narrows
// it a little and slides the eyes over the volume, and the full spins of a finished bot read as a wiggle.

import { noise, markParts } from "./motion.mjs";
import Assets from "./plush_assets.mjs";

const Motion = { noise, markParts };
import Tint from "./plush_tint.mjs";

const P = {};

const EYE_W = 4;
const EYE_H = 11;
// The eye texture is a 6 x 13 box around the 4 x 11 pad, so its soft shadow fits.
const PAD_W = 6 / 4;
const PAD_H = 13 / 11;
const GAZE_X = 1.5;
const GAZE_Y = 1.1;
const TURN = 0.75; // the widest turn, in radians
const NARROW = 0.5; // how much of a flat card's foreshortening the round body shows
const MARK_FROM = 0.45;
const MARK_HALF = 40; // half the height of the ball and bar textures' shapes (tools/oba-plush/bake.js, pill)
const INK = "#1c1b20";

let assets = null;
function asset(name) {
  if (assets === null) {
    assets = Assets;
  }
  return "data:image/webp;base64," + assets[name];
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smooth(u) {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
}

function n(value) {
  return String(Math.round(value * 1000) / 1000);
}

function around(x, y, transform) {
  return "translate(" + n(x) + " " + n(y) + ") " + transform + " translate(" + n(-x) + " " + n(-y) + ")";
}

function pad(x, y, w, h, extra) {
  return '<use href="#eye" transform="translate(' + n(x) + " " + n(y) + ")" + (extra ?? "") + " scale(" + n(w * PAD_W) + " " + n(h * PAD_H) + ')"';
}

function faded(weight) {
  return weight < 1 ? ' opacity="' + n(weight) + '"' : "";
}

// One eye, drawn around its own center: open pad, half-closed slit and happy arc, cross-faded like frame.js does.
function eye(scale, pose, squint) {
  const w = EYE_W * scale;
  const h = EYE_H * scale;
  const arc = clamp(pose.arc, 0, 1);
  const slit = clamp(pose.slit, 0, 1 - arc);
  const open = Math.max(h * Math.max(0.09, (1 - pose.blink) * (1 - squint * 0.4)), w * 0.55);
  const shift = (h - open) * 0.18;
  const weight = 1 - arc - slit;
  let out = "";
  if (weight > 0) {
    out += pad(0, shift, w, open) + faded(weight) + "/>";
  }
  if (slit > 0) {
    // The same pad lying down.
    const thick = w * 0.6 * clamp(open / h, 0.3, 1);
    out += pad(0, shift, thick, w * 2, " rotate(101.5)") + faded(slit) + "/>";
  }
  if (arc > 0) {
    const hw = w * 0.72;
    const d = "M" + n(-hw) + " " + n(h * 0.1) + "Q0 " + n(-h * 0.42) + " " + n(hw) + " " + n(h * 0.1);
    out += "<g" + faded(arc) + ' fill="none" stroke-linecap="round"><path d="' + d + '" stroke="#000000" stroke-opacity="0.28" stroke-width="'
      + n(w * 0.85) + '" transform="translate(0 0.5)"/><path d="' + d + '" stroke="' + INK + '" stroke-width="' + n(w * 0.6) + '"/></g>';
  }
  return out;
}

/** One frame as an SVG string. */
P.svg = function svg(rig, pose, time, size, color) {
  const b = rig.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const yaw = TURN * Math.sin(pose.yaw);
  const pitch = clamp(pose.pitch, -TURN, TURN);

  // While a mark (thinking dots, exclamation) takes over, the body gives way to it as in frame.js.
  let markSum = 0;
  let grown = false;
  const growth = (weight) => smooth((clamp(weight, 0, 1) - MARK_FROM) / (1 - MARK_FROM));
  for (const m of pose.marks) {
    markSum += m.weight;
    grown = grown || growth(m.weight) > 0;
  }
  const left = (weight) => 1 - smooth(clamp(weight, 0, 1) / 0.55);
  const body = grown ? left(markSum) : Math.max(left(markSum), left(MARK_FROM));

  let defs = Tint.filter("fur", color);
  let out = "";
  if (body > 0) {
    const sx = body * (1 - NARROW * (1 - Math.cos(yaw)));
    const sy = body * (1 - NARROW * (1 - Math.cos(pitch)));
    defs += '<image id="eye" href="' + asset("eye") + '" x="-0.5" y="-0.5" width="1" height="1" preserveAspectRatio="none"/>';
    out += '<g transform="' + around(cx, b.maxY, "translate(0 " + n(pose.lift) + ") rotate(" + n(pose.roll) + ") scale(" + n(pose.sx) + " " + n(pose.sy) + ")") + '">'
      + '<g transform="' + around(cx, cy, "scale(" + n(sx) + " " + n(sy) + ")") + '">'
      + '<image href="' + asset(rig.id) + '" x="-6" y="-6" width="112" height="112" filter="url(#fur)"/>';
    const s = rig.eyeScale;
    const r = rig.range;
    const gx = pose.gazeX * (pose.gazeX >= 0 ? r.right : r.left) * GAZE_X * s;
    const gy = pose.gazeY * (pose.gazeY >= 0 ? r.down : r.up) * GAZE_Y * s;
    for (let i = 0; i < 2; i++) {
      const x = rig.eyes.x + (i === 0 ? -0.5 : 0.5) * rig.eyes.spacing;
      const z = rig.eyePlanes[i].z;
      const ex = cx + (x + gx - cx) * Math.cos(yaw) + z * Math.sin(yaw);
      const ey = cy + (rig.eyes.y + gy - cy) * Math.cos(pitch) - z * Math.sin(pitch) * Math.cos(yaw);
      out += '<g transform="translate(' + n(ex) + " " + n(ey) + ") scale(" + n(Math.cos(yaw)) + ' 1)">' + eye(s, pose, i === 0 ? pose.squintL : pose.squintR) + "</g>";
    }
    out += "</g></g>";
  }

  const unit = clamp(Math.min(b.maxX - b.minX, b.maxY - b.minY), 34, 78);
  const markTime = time + Motion.noise(rig.seed, 9) * 10;
  const used = new Set();
  let marks = "";
  for (const m of pose.marks) {
    const g = growth(m.weight);
    if (g <= 0) {
      continue;
    }
    for (const part of Motion.markParts(m.id, unit, markTime)) {
      const texture = part.shape === "bar" ? "bar" : "ball";
      used.add(texture);
      const half = part.shape === "bar" ? 0.25 * unit * (MARK_HALF / 40.5) : part.shape === "dot" ? 0.115 * unit : 0.1 * unit;
      const scale = (part.scale * g * half) / MARK_HALF;
      marks += '<use href="#' + texture + '" transform="translate(' + n(cx) + " " + n(cy) + ") rotate(" + n((part.turn * 180) / Math.PI) + ") translate("
        + n(part.x * g) + " " + n(part.y * g) + ") scale(" + (Math.round(scale * 100000) / 100000) + ')"/>';
    }
  }
  for (const texture of used) {
    defs += '<image id="' + texture + '" href="' + asset(texture) + '" x="-56" y="-56" width="112" height="112"/>';
  }
  if (marks !== "") {
    out += '<g filter="url(#fur)">' + marks + "</g>";
  }

  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -6 112 112" width="' + size + '" height="' + size + '"><defs>' + defs + "</defs>" + out + "</svg>";
};

export default P;
