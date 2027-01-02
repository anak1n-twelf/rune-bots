// Bloub plush avatars: the textured style of Bloub (meowsora/bloub), from commit e712fad (MIT). The motion comes from
// Bloub's own plush modules, bundled into bloub_core.js; this file writes, as one SVG string per frame, what the
// upstream React PlushBot + PlushLayer draw. Differences, all for the host's SVG renderer and the plugin runtime:
// - textures are downscaled copies embedded as data URLs (bloub_plush_assets.js), loaded on first use;
// - the shapes wear the fur of Bloub's later WebGL plush (362393c, MIT again), drawn once over a gray body
//   (bloub_coat_assets.js, tools/bloub-port/coat.mjs) and dyed here with an feColorMatrix; the characters keep their
//   painted textures, recolored the same way;
// - eye slices are drawn with normal blending (upstream uses plus-lighter) and body switches are a cut, no flip.
//
// A plush avatar id is "plush:<body>:<face>": <body> is a character (nexo, vita, cloe, malu, yoshi, fred) or a
// shape, <face> an expression or "own" (the character's own face; neutral for a shape).

const Ids = require("./bloub_ids");
// The engine, loaded by the first avatar drawn.
let engineModule = null;
const Core = () => (engineModule ??= require("./bloub_core"));
const Tint = require("./plush_tint");
const Motion = require("./motion");
const Ribbons = require("./ribbons");

const P = {};

P.PREFIX = "plush:";
P.CHARACTERS = Ids.CHARACTERS.slice();
P.SHAPES = Ids.SHAPES.slice();
P.BODIES = P.CHARACTERS.concat(P.SHAPES);
P.FACES = ["own"].concat(Ids.EXPRESSIONS);

const R = Ids.BODY_RADIUS;
const HALF = Ids.HALF_VIEWBOX;
const BLEND_S = 0.4;
// Degrees of head turn at the edge of the pointer range. Bloub's own follow uses 16/13 around a turned pose; Bots'
// gaze replaces the resting look, so these are wider to give the eyes about the travel Open Bot Avatar's have.
const LOOK_YAW = 34;
const LOOK_PITCH = 28;
const BALL_SIZE = 0.8;
const SHAPE_COLORS = ["#1f7cf2", "#f8a01c", "#8b5cf6", "#14b3a5", "#f2384b", "#1fbf68", "#ec4899", "#ff6a1a", "#a8693f", "#7a7a7a"];

let assets = null;
let coats = null;
function asset(file) {
  if (file.startsWith("shape-")) {
    coats = coats ?? require("./bloub_coat_assets");
    return "data:image/webp;base64," + coats[file].data;
  }
  if (assets === null) {
    assets = require("./bloub_plush_assets");
  }
  const hit = assets[file];
  return hit ? "data:image/webp;base64," + hit.data : "";
}

P.tintLines = Tint.tintLines;

P.is = function is(id) {
  return typeof id === "string" && id.startsWith(P.PREFIX);
};

P.parse = function parse(id) {
  const parts = P.is(id) ? id.slice(P.PREFIX.length).split(":") : [];
  const body = P.BODIES.includes(parts[0]) ? parts[0] : "nexo";
  const face = P.FACES.includes(parts[1]) ? parts[1] : "own";
  return { body, face };
};

P.id = function id(body, face) {
  return P.PREFIX + body + ":" + (face ?? "own");
};

P.valid = function valid(id) {
  if (!P.is(id)) {
    return false;
  }
  const parts = id.slice(P.PREFIX.length).split(":");
  return parts.length === 2 && P.BODIES.includes(parts[0]) && P.FACES.includes(parts[1]);
};

P.isCharacter = function isCharacter(id) {
  return P.CHARACTERS.includes(P.parse(id).body);
};

function title(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

P.name = function name(id) {
  const { body, face } = P.parse(id);
  const who = P.CHARACTERS.includes(body) ? title(body) : "Plush " + title(body);
  return who + (face === "own" || face === "neutral" ? "" : " · " + title(face));
};

// A character's default color is the Bots palette color nearest its painted ink: drawn in that color it shows its
// own textures untouched, and any other color recolors it (see CHARACTER_GRAY). A shape takes a palette color.
const CHARACTER_COLORS = { nexo: "#ff6a1a", vita: "#1fbf68", cloe: "#ec4899", malu: "#8b5cf6", yoshi: "#f2384b", fred: "#f8a01c" };

P.defaultColor = function defaultColor(id) {
  const { body } = P.parse(id);
  if (CHARACTER_COLORS[body] !== undefined) {
    return CHARACTER_COLORS[body];
  }
  return SHAPE_COLORS[Math.max(0, P.SHAPES.indexOf(body)) % SHAPE_COLORS.length];
};

// Bots states (motion.js) as plush states.
const STATE_MAP = { idle: "idle", thinking: "thinking", working: "wide", waiting: "notify", blocked: "failed", done: "wink" };

function plushState(state) {
  return STATE_MAP[state] ?? "idle";
}

// A character's body texture is painted in its ink, not gray. To recolor it, its gray level is read back first:
// g = wR*R + wG*G + wB*B + w0, least-squares fitted per character over the opaque pixels of its texture against
// Bloub's ramp for its ink (tools/bloub-port; RMS error 0.015-0.057). The tint line then runs on that g, so one
// color matrix does both: out = a*g + b.
const CHARACTER_GRAY = {
  nexo: [0.4661, 0.9103, 0.0855, -0.1657],
  vita: [0.5091, 0.6235, 0.5183, -0.2272],
  cloe: [0.1283, 0.2883, 1.1547, -0.191],
  malu: [0.7719, 0.499, 0.1655, -0.2022],
  yoshi: [0.6225, 0.9436, 0.4297, -0.3523],
  fred: [0.6401, 0.3519, 0.5361, -0.3668],
};
const tintFilter = Tint.filter;

function r4(value) {
  return Math.round(value * 10000) / 10000;
}

function r2(value) {
  return Math.round(value * 100) / 100;
}

function faceFor(pstate, base, chosen) {
  return Core().faceOf(pstate, base) ?? chosen;
}

// One frame of the engine plus what the plush layer needs, as a pure function of the input (see bloub.js).
function sample(id, input) {
  const { body, face } = P.parse(id);
  const character = Core().PLUSH_CHARACTER_BY_ID.get(body);
  const shape = character ? character.shape : body;
  const radii = Core().SHAPE_BY_ID.get(shape).radii;
  const base = character ? character.face : Core().EXPRESSION_BY_ID.get("neutral");
  const chosen = face === "own" ? base : Core().EXPRESSION_BY_ID.get(face);
  let time = input.time ?? 0;
  let age = input.age ?? 0;
  const pstate = plushState(input.state);
  if (time === 0 && age === 0) {
    // A still: settle past the state's entrance (and the failed shake) so the picker shows the resting pose.
    time = 2;
    age = 2;
  }
  const blend = input.blend && input.blend.t < 1 ? input.blend : null;
  let engine;
  let previous = pstate;
  if (blend) {
    previous = plushState(blend.state);
    const since = blend.t * BLEND_S;
    engine = new (Core().BotEngine)(100, Core().engineState(previous), radii, faceFor(previous, base, chosen));
    engine.setPoseTime(Math.max(0, (blend.age ?? 0) - since), time - since);
    engine.setState(Core().engineState(pstate), time - since);
    engine.setExpression(faceFor(pstate, base, chosen), time - since);
  } else {
    engine = new (Core().BotEngine)(100, Core().engineState(pstate), radii, faceFor(pstate, base, chosen));
    engine.setPoseTime(age, time);
  }
  const gaze = input.gaze;
  if (gaze && pstate === "idle") {
    const weight = Math.max(0, Math.min(1, gaze.weight ?? 1));
    engine.setLook({ yaw: gaze.x * LOOK_YAW, pitch: -gaze.y * LOOK_PITCH, mix: weight, spin: 0, wander: 0 }, time, 0);
  } else {
    // PlushBot's gaze script: glide from the previous state's look into this one (with the failed head shake).
    engine.setLook(Core().enter(Core().lookOf(previous), pstate)(age), time, 0);
  }
  const pads0 = character ? character.pads : [Core().GENERIC_PAD, Core().GENERIC_PAD];
  const pads = pstate === "failed" ? Core().failedPads(pads0, base) : pads0;
  const dots = pstate === "thinking" ? Core().dotsToggle(Core().NO_DOTS, true, time - age, "thinking") : Core().NO_DOTS;
  return { frame: engine.sample(time), character, shape, pads, dots, time };
}

// Upstream's Eye (src/plush/layer.tsx): the felt pad sliced so only its middle strip stretches, under a soft eyelid
// mask while blinking. Images are declared once in <defs> and placed with <use>.
function eyeMarkup(eye, pad, uid, defs) {
  const m = eye.coefficients;
  const capsule = Core().restCapsule(m, eye.open, eye.rest, eye.w, eye.h);
  const w = r4(capsule.w);
  const h = r4(capsule.h);
  if (w <= 0 || h <= 0) {
    return "";
  }
  const pieces = Core().padPieces(pad, w, h);
  const axes = Core().unsquash(m, eye.open);
  const correction = axes ? ' transform="matrix(' + axes.map(r4).join(",") + ',0,0)"' : "";
  const lid = Core().lidMask(m, eye.open, eye.rest, { x: w / 2, y: h / 2 }, Core().padExtent(pieces));
  const ox = r4(pad.dx * R);
  const oy = r4(pad.dy * R);
  const cx = r4(ox + (lid ? lid.x : 0));
  const cy = r4(oy + (lid ? lid.y : 0));
  const transform = "translate(" + ox + "," + oy + ") " + eye.matrix;
  const lidId = uid + "lid" + eye.side;

  const used = new Set();
  let slices = "";
  for (const s of pieces) {
    const file = pad.images[s.src];
    const ref = uid + "img-" + file.replace(/[^a-z0-9]/gi, "");
    if (!used.has(ref)) {
      used.add(ref);
      defs.add(ref, '<image id="' + ref + '" href="' + asset(file) + '" width="1" height="1" preserveAspectRatio="none"/>');
    }
    slices += '<svg x="' + s.x + '" y="' + s.y + '" width="' + s.w + '" height="' + s.h + '" viewBox="' + s.viewBox + '" preserveAspectRatio="none"><use href="#' + ref + '"/></svg>';
  }
  if (lid) {
    let bands = "";
    for (const band of lid.bands) {
      bands += '<rect x="' + -r4(band.w) + '" y="' + -r4(band.h) + '" width="' + 2 * r4(band.w) + '" height="' + 2 * r4(band.h) + '" rx="' + r4(band.r) + '" fill="#fff" fill-opacity="' + band.alpha + '"/>';
    }
    defs.add(lidId, '<mask id="' + lidId + '"><g transform="translate(' + cx + "," + cy + ") scale(1," + r4(lid.s) + ") translate(" + -cx + "," + -cy + ')"><g transform="' + transform + '"><g' + correction + ">" + bands + "</g></g></g></mask>");
  }
  return "<g" + (lid ? ' mask="url(#' + lidId + ')"' : "") + '><g transform="' + transform + '" opacity="' + r4(eye.alpha) + '"><g' + correction + ">" + slices + "</g></g></g>";
}

P.svg = function svg(id, color, input, size, uid) {
  const u = uid ?? "";
  const { frame, character, shape, pads, dots, time } = sample(id, input);
  const valid = /^#[0-9a-f]{6}$/i.test(color ?? "");
  // A character in its own default color keeps its painted textures; in any other color it is recolored.
  const recolor = character !== undefined && character !== null && valid && color.toLowerCase() !== CHARACTER_COLORS[character.id];
  const ink = character && !recolor ? character.ink : Core().inkColor(valid ? color : "ink").toLowerCase();
  const defsMap = new Map();
  const defs = { add: (key, markup) => defsMap.set(key, markup) };

  const bodyFile = character ? character.body : Core().shapeBody(shape);
  let layer = '<g opacity="' + frame.bodyAlpha + '">';
  const tinted = !character || recolor;
  if (tinted) {
    defs.add("tint", character ? tintFilter(u + "tint", ink, CHARACTER_GRAY[character.id]) : Tint.coatFilter(u + "tint", ink));
  }
  layer += '<image href="' + asset(bodyFile) + '" x="' + -HALF + '" y="' + -HALF + '" width="' + HALF * 2 + '" height="' + HALF * 2 + '"'
    + (tinted ? ' filter="url(#' + u + 'tint)"' : "") + "/>";
  for (const eye of frame.eyes) {
    layer += eyeMarkup(eye, pads[eye.side], u, defs);
  }
  layer += "</g>";

  const balls = [];
  for (const dot of Core().thinkingDots(dots, time)) {
    balls.push([dot.x * R, dot.y * R, dot.r * R, dot.opacity, "dot"]);
  }
  if (frame.notif) {
    balls.push([frame.notif.x, frame.notif.y, frame.notif.r, undefined, "notif"]);
  }
  // Upstream's Ball: the felt ball texture tinted to the body ink (thinking dots) or the badge blue.
  for (const [x, y, r, opacity, kind] of balls) {
    const filterId = u + kind;
    defs.add(kind, tintFilter(filterId, kind === "notif" ? Core().NOTIF_BLUE : ink));
    defs.add("ball", '<image id="' + u + 'ball" href="' + asset(Core().BALL) + '" width="1" height="1"/>');
    const radius = r / BALL_SIZE;
    layer += '<g filter="url(#' + filterId + ')"' + (opacity === undefined ? "" : ' opacity="' + r4(opacity) + '"') + '>'
      + '<use href="#' + u + 'ball" transform="translate(' + r2(x - radius) + "," + r2(y - radius) + ") scale(" + r4(2 * radius) + ')"/></g>';
  }

  const drawn = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="' + -HALF + " " + -HALF + " " + HALF * 2 + " " + HALF * 2 + '">'
    + "<defs>" + Array.from(defsMap.values()).join("") + "</defs>" + layer + "</svg>";
  // The plush states have no motion of their own for a bot at work: it wears the ribbons of the other avatars.
  if (input.state !== "working" && input.state !== "done" && !input.blend) {
    return drawn;
  }
  const seed = Motion.hash(id);
  const pose = Motion.pose({ seed, time: input.time ?? 0, state: input.state ?? "idle", age: input.age ?? 0, blend: input.blend });
  return Ribbons.wrap(drawn, { ...pose, lift: 0 }, Ribbons.rim(ROUND, 0, 0, seed), seed, valid ? color : P.defaultColor(id), VIEW);
};

// The body as a circle 80 across, in Open Bot Avatar's units.
const ROUND = Array.from({ length: 24 }, (_, i) => [40 * Math.cos((i * Math.PI) / 12), 40 * Math.sin((i * Math.PI) / 12)]);
const VIEW = { x: 0, y: 0, half: HALF / 1.12, unit: R / 40 };

module.exports = P;
