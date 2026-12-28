// Port of the frame assembly of Open Bot Avatar (render.ts, effects.ts marks, eyes.ts v0.5.2, Dominik Scholz,
// MIT): projects the cross-sections of an avatar's volume for a pose and writes the frame as SVG.
// Browser ES module, no dependencies. Ribbons (the hoops of a working or finished bot) are not drawn;
// everything else follows the library.
//
// Matrices are [a, b, c, d, e, f] (SVG matrix order), 0-based here. Rig data keeps the 1-based path ids of
// the Luau rigs in its slices: slice[0] is the path id, so the path is rig.paths[id - 1].
//
// `prefix` is added to every id this frame defines and to every reference to it: an inline SVG shares one id
// namespace with the whole page, so the stage avatar, the chip avatar and the bot list would otherwise all
// paint with the first avatar's paths. The empty prefix keeps the exact output of the Rune plugin.

import { markParts, noise } from "./motion.mjs";

const EYE_W = 4;
const EYE_H = 11;
const GAZE_X = 1.5;
const GAZE_Y = 1.1;
const HAPPY_HALF = 0.72;
const HAPPY_BASE = 0.1;
const HAPPY_PEAK = 0.42;
const HAPPY_STROKE = 0.6;
const SLICE_SCREEN_GAP_PX = 0.55;
const MARK_FROM = 0.45;
const INK = "#151515";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smooth(u) {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
}

function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function translate(x, y) {
  return [1, 0, 0, 1, x, y];
}

function about(x, y, m) {
  return mul(translate(x, y), mul(m, translate(-x, -y)));
}

function mat(m) {
  return `matrix(${m[0].toFixed(4)} ${m[1].toFixed(4)} ${m[2].toFixed(4)} ${m[3].toFixed(4)} ${m[4].toFixed(2)} ${m[5].toFixed(2)})`;
}

function viewBasis(yaw, pitch) {
  const cY = Math.cos(yaw);
  const cP = Math.cos(pitch);
  return { cY, sY: Math.sin(yaw), cP, sP: Math.sin(pitch), facing: cY * cP };
}

function planeMatrix(v, z, cx, cy) {
  return [
    v.cY, v.sY * v.sP, 0, v.cP,
    cx - v.cY * cx + v.sY * z,
    cy - v.cP * cy - v.sY * v.sP * cx - v.cY * v.sP * z,
  ];
}

function sidePlaneMatrix(v, x0, cx, cy) {
  return [-v.sY, v.cY * v.sP, 0, v.cP, cx + v.cY * (x0 - cx), cy - v.cP * cy + v.sY * v.sP * (x0 - cx)];
}

// Number formatting for the SVG attributes (the Luau fmt: two decimals, "0" for zero).
function fmt(n) {
  const r = Math.floor(n * 100 + 0.5) / 100;
  if (r === 0) {
    return "0";
  }
  return String(r);
}

// Returns [eyeMarkups (two strings), dx, dy].
function eyeMarkup(rig, pose) {
  const s = rig.eyeScale;
  const w = EYE_W * s;
  const h = EYE_H * s;
  const r = rig.range;
  const dx = pose.gazeX * (pose.gazeX >= 0 ? r.right : r.left) * GAZE_X * s;
  const dy = pose.gazeY * (pose.gazeY >= 0 ? r.down : r.up) * GAZE_Y * s;
  const arc = clamp(pose.arc, 0, 1);
  const slit = clamp(pose.slit, 0, 1 - arc);
  const out = [];
  for (let i = 0; i < 2; i++) {
    const spacing = rig.eyes.spacing;
    const ex = rig.eyes.x + (i === 0 ? -spacing / 2 : spacing / 2) + dx;
    const ey = rig.eyes.y + dy;
    const squint = i === 0 ? pose.squintL : pose.squintR;
    const open = Math.max(h * Math.max(0.09, (1 - pose.blink) * (1 - squint * 0.4)), w * 0.55);
    const shift = (h - open) * 0.18;
    const parts = [];
    if (arc < 1) {
      const cy = ey + shift;
      const weight = 1 - arc - slit;
      if (weight > 0) {
        const opacity = weight < 1 ? ` opacity="${weight.toFixed(2)}"` : "";
        parts.push(`<rect x="${fmt(ex - w / 2)}" y="${fmt(cy - open / 2)}" width="${fmt(w)}" height="${fmt(open)}" rx="${fmt(Math.min(w, open) / 2)}" fill="${INK}"${opacity}/>`);
      }
      if (slit > 0) {
        const length = w * 1.9;
        const thick = w * 0.5 * clamp(open / h, 0.3, 1);
        const opacity = slit < 1 ? ` opacity="${slit.toFixed(2)}"` : "";
        parts.push(`<rect x="${fmt(ex - length / 2)}" y="${fmt(cy - thick / 2)}" width="${fmt(length)}" height="${fmt(thick)}" rx="${fmt(thick / 2)}" fill="${INK}" transform="rotate(11.5 ${fmt(ex)} ${fmt(cy)})"${opacity}/>`);
      }
    }
    if (arc > 0) {
      const hw = w * HAPPY_HALF;
      const base = ey + h * HAPPY_BASE;
      const opacity = arc < 1 ? ` opacity="${arc.toFixed(2)}"` : "";
      parts.push(`<path d="M${fmt(ex - hw)} ${fmt(base)}Q${fmt(ex)} ${fmt(ey - h * HAPPY_PEAK)} ${fmt(ex + hw)} ${fmt(base)}" fill="none" stroke="${INK}" stroke-width="${fmt(w * HAPPY_STROKE)}" stroke-linecap="round"${opacity}/>`);
    }
    out.push(parts.join(""));
  }
  return [out, dx, dy];
}

/**
 * Returns the SVG for a frame. `dress(uses, fronts, color, levels, prefix)` returns an array [markup, moreDefs]
 * (the Luau version returned two values). A finish that needs the whole silhouette (finish.js) passes an object whose
 * `whole(frame)` writes the SVG instead.
 */
export function svg(rig, pose, time, size, color, dress, prefix = "") {
  const b = rig.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const v = viewBasis(pose.yaw, pose.pitch);
  const stackZ = Math.abs(v.cY) >= Math.abs(v.sY);
  const rootRot = (pose.roll * Math.PI) / 180;
  const bx = cx;
  const by = b.maxY;
  const root = mul(translate(0, pose.lift), about(bx, by, mul([Math.cos(rootRot), Math.sin(rootRot), -Math.sin(rootRot), Math.cos(rootRot), 0, 0], [pose.sx, 0, 0, pose.sy, 0, 0])));

  // bodyScale: how much of the body is left while it gives way to a mark.
  let markSum = 0.0;
  let grown = false;
  for (const m of pose.marks) {
    markSum += m.weight;
    if (smooth((clamp(m.weight, 0, 1) - MARK_FROM) / (1 - MARK_FROM)) > 0) {
      grown = true;
    }
  }
  const left = (weight) => 1 - smooth(clamp(weight, 0, 1) / 0.55);
  let body = left(markSum);
  if (!grown) {
    body = Math.max(body, left(MARK_FROM));
  }
  const shrink = body > 0 && body < 1 ? about(cx, cy, [body, 0, 0, body, 0, 0]) : null;
  const place = (m) => (shrink ? mul(shrink, m) : m);

  const used = new Set();
  const items = [];
  const sweep = stackZ ? Math.sqrt(v.sY * v.sY + (v.cY * v.sP) ** 2) : 0;
  const insetScale = Math.min(Math.abs(v.cY), Math.abs(v.cP));
  let minShift = 0.0;
  if (size > 0 && stackZ) {
    minShift = sweep > 1e-4 ? (SLICE_SCREEN_GAP_PX * 100) / (size * sweep) : Infinity;
  }
  let order = 0;
  if (body > 0) {
    for (const part of rig.parts) {
      const slices = stackZ ? part.z : part.x;
      const count = slices.length;
      let lastAt = -Infinity;
      for (let jIdx = 0; jIdx < slices.length; jIdx++) {
        const j = jIdx + 1; // 1-based position, as in the Luau source
        const s = slices[jIdx];
        const id = s[0];
        const at = s[1];
        const inset = s[2];
        const visible = !stackZ || inset <= 0 || Math.abs(at) * sweep > inset * insetScale;
        if (!visible) {
          continue;
        }
        let keep = true;
        if (minShift > 0) {
          const essential = (at === 0 && inset === 0) || j === 1 || j === count;
          if (!essential && at - lastAt < minShift) {
            keep = false;
          } else {
            lastAt = at;
          }
        }
        if (keep) {
          order += 1;
          used.add(id);
          const m = stackZ ? planeMatrix(v, at, cx, cy) : sidePlaneMatrix(v, at, cx, cy);
          const depth = stackZ ? v.facing * at : -v.sY * v.cP * at;
          items.push({ depth, order, kind: "slice", idx: id, m: place(m), svg: "", outline: stackZ && at === 0 && inset === 0 });
        }
      }
    }
    // Eyes sort in with the slices by depth (render.ts flatFrameFrom).
    const [eyes, gdx, gdy] = eyeMarkup(rig, pose);
    for (let i = 0; i < 2; i++) {
      const plane = rig.eyePlanes[i];
      const facingEye = v.sP * -plane.dzdy + v.cP * (-v.sY * -plane.dzdx + v.cY);
      if (facingEye > 1e-6) {
        const m = planeMatrix(v, plane.z - plane.x * plane.dzdx - plane.y * plane.dzdy, cx, cy);
        m[0] += v.sY * plane.dzdx;
        m[1] -= v.cY * v.sP * plane.dzdx;
        m[2] += v.sY * plane.dzdy;
        m[3] -= v.cY * v.sP * plane.dzdy;
        const halfW = EYE_W * rig.eyeScale * (pose.arc <= 0 && pose.slit <= 0 ? 0.5 : HAPPY_HALF + 0.5 * HAPPY_STROKE);
        const xDepth = -v.sY * v.cP;
        const ez = plane.z + gdx * plane.dzdx + gdy * plane.dzdy;
        const eyeX = rig.eyes.x + (i === 0 ? -rig.eyes.spacing / 2 : rig.eyes.spacing / 2);
        const depth = stackZ
          ? v.facing * ez + Math.abs(v.facing) * (Math.abs(plane.dzdx) * halfW + Math.abs(plane.dzdy) * EYE_H * rig.eyeScale / 2)
          : xDepth * (eyeX + gdx) + Math.abs(xDepth) * halfW;
        order += 1;
        items.push({ depth: depth + 1e-6, order, kind: "eye", idx: i + 1, m: place(m), svg: eyes[i], outline: false, x: eyeX + gdx, y: rig.eyes.y + gdy });
      }
    }
    items.sort((a, c) => {
      if (a.depth !== c.depth) {
        return a.depth < c.depth ? -1 : 1;
      }
      return a.order - c.order;
    });
  }

  const defs = [];
  for (const idx of used) {
    if (idx > 0) {
      defs.push(`<path id="${prefix}p${idx}" d="${rig.paths[idx - 1]}"/>`);
    }
  }

  const marks = [];
  const unit = clamp(Math.min(b.maxX - b.minX, b.maxY - b.minY), 34, 78);
  const markTime = time + noise(rig.seed, 9) * 10;
  for (const m of pose.marks) {
    const g = smooth((clamp(m.weight, 0, 1) - MARK_FROM) / (1 - MARK_FROM));
    if (g > 0) {
      for (const part of markParts(m.id, unit, markTime)) {
        const px = cx + part.x * g;
        const py = cy + part.y * g;
        const turn = [Math.cos(part.turn), Math.sin(part.turn), -Math.sin(part.turn), Math.cos(part.turn), 0, 0];
        const matrix = mul(about(cx, cy, turn), mul(translate(px, py), [part.scale * g, 0, 0, part.scale * g, 0, 0]));
        marks.push(`<path d="${part.d}" transform="${mat(matrix)}"/>`);
      }
    }
  }

  if (dress.whole) {
    const slices = [];
    const eyes = [];
    for (const it of items) {
      if (it.kind === "slice") {
        slices.push({ use: `<use href="#${prefix}p${it.idx}" transform="${mat(it.m)}"/>`, idx: it.idx, m: it.m, outline: it.outline });
      } else {
        eyes.push({ svg: `<g transform="${mat(it.m)}">${it.svg}</g>`, m: it.m, x: it.x, y: it.y, r: EYE_H * rig.eyeScale / 2 });
      }
    }
    return dress.whole({ rig, slices, eyes, marks: marks.join(""), root: { text: mat(root), matrix: root }, defs: defs.join(""), body, time, size, color, prefix });
  }

  // The slices are dressed as one run; eyes in front of a slice stay in order by closing the run around them.
  const runs = [];
  let extraDefs = "";
  let uses = [];
  let fronts = [];
  let levels = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const it of items) {
    if (it.kind === "slice") {
      lo = Math.min(lo, it.depth);
      hi = Math.max(hi, it.depth);
    }
  }
  const span = hi > lo ? hi - lo : 1;
  const flush = () => {
    if (uses.length > 0) {
      if (fronts.length === 0) {
        fronts.push(uses[uses.length - 1]);
      }
      const [markup, more] = dress(uses, fronts, color, levels, prefix);
      fronts = [];
      levels = [];
      extraDefs += more;
      runs.push(markup);
      uses = [];
    }
  };
  for (const it of items) {
    if (it.kind === "slice") {
      const use = `<use href="#${prefix}p${it.idx}" transform="${mat(it.m)}"/>`;
      uses.push(use);
      // How near the viewer the slice is, 0 (back) to 1 (front): materials shade by it.
      levels.push((it.depth - lo) / span);
      if (it.outline) {
        fronts.push(use);
      }
    } else {
      flush();
      runs.push(`<g transform="${mat(it.m)}">${it.svg}</g>`);
    }
  }
  flush();

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -6 112 112" width="${size}" height="${size}">`
    + `<defs>${defs.join("")}${extraDefs}</defs>`
    + `<g transform="${mat(root)}">${runs.join("")}</g>`
    + `<g fill="${color}">${marks.join("")}</g></svg>`;
}
