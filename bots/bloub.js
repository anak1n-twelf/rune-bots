// Bloub avatars: the flat style of Bloub (meowsora/bloub, MIT; a port of Jérémy Perret's Bloub v0.7.0), drawn as one
// SVG frame at a time like the Open Bot Avatar rigs. The engine in bloub_core.js is generated from Bloub's src/core
// (bots/tools/bloub-port); this file only maps a bot's state onto Bloub's states and writes the SVG the React
// component would. The plush style lives in bloub_plush.js; this module is the one entry point for both: is, valid,
// name, defaultColor and svg route a "plush:" id there.
//
// A flat Bloub avatar id is "bloub:<shape>:<expression>", so every place that already passes an avatar id carries it.

const Core = require("./bloub_core");
const Plush = require("./bloub_plush");

const B = {};

B.PREFIX = "bloub:";
B.SHAPES = Core.SHAPES.map((shape) => shape.id);
B.EXPRESSIONS = Core.EXPRESSIONS.map((expression) => expression.id);

const PAPER = "#f9f9f9";
const BLEND_S = 0.4;
// Degrees of head turn at the edge of the pointer range. Bloub's own follow uses 16/13 around a turned pose; Bots'
// gaze replaces the resting look, so these are wider to give the eyes about the travel Open Bot Avatar's have.
const LOOK_YAW = 34;
const LOOK_PITCH = 28;

// The Bots palette (avatar.js) without white and near-black, one per shape so a fresh pick is not all one color.
const SHAPE_COLORS = ["#1f7cf2", "#f8a01c", "#8b5cf6", "#14b3a5", "#f2384b", "#1fbf68", "#ec4899", "#ff6a1a", "#a8693f", "#7a7a7a"];

B.Plush = Plush;

// A flat Bloub id.
B.isFlat = function isFlat(id) {
  return typeof id === "string" && id.startsWith(B.PREFIX);
};

// Any Bloub id, flat or plush.
B.is = function is(id) {
  return B.isFlat(id) || Plush.is(id);
};

// { shape, expression } of a flat Bloub id, falling back to circle / neutral for parts it does not know.
B.parse = function parse(id) {
  const parts = B.isFlat(id) ? id.slice(B.PREFIX.length).split(":") : [];
  const shape = B.SHAPES.includes(parts[0]) ? parts[0] : "circle";
  const expression = B.EXPRESSIONS.includes(parts[1]) ? parts[1] : "neutral";
  return { shape, expression };
};

B.id = function id(shape, expression) {
  return B.PREFIX + shape + ":" + (expression ?? "neutral");
};

// True for an id whose shape and expression both exist (stored bots and the bots_create tool go through this).
B.valid = function valid(id) {
  if (Plush.is(id)) {
    return Plush.valid(id);
  }
  if (!B.isFlat(id)) {
    return false;
  }
  const parts = id.slice(B.PREFIX.length).split(":");
  return parts.length === 2 && B.SHAPES.includes(parts[0]) && B.EXPRESSIONS.includes(parts[1]);
};

function title(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

// The two styles a Bloub avatar comes in, as the Material row offers them.
B.STYLES = ["flat", "plush"];

B.style = function style(id) {
  return Plush.is(id) ? "plush" : "flat";
};

// The same avatar in the other style, keeping the shape and the expression. A character (Nexo, Vita...) only exists
// in plush: flat, it becomes the shape it is made from.
B.withStyle = function withStyle(id, style) {
  if (B.style(id) === style) {
    return id;
  }
  if (style === "plush") {
    const { shape, expression } = B.parse(id);
    return Plush.id(shape, expression);
  }
  const { body, face } = Plush.parse(id);
  const character = Core.PLUSH_CHARACTER_BY_ID.get(body);
  return B.id(character ? character.shape : body, face === "own" ? "neutral" : face);
};

B.name = function name(id) {
  if (Plush.is(id)) {
    return Plush.name(id);
  }
  const { shape, expression } = B.parse(id);
  return "Bloub " + title(shape) + (expression === "neutral" ? "" : " · " + title(expression));
};

B.defaultColor = function defaultColor(id) {
  if (Plush.is(id)) {
    return Plush.defaultColor(id);
  }
  const at = B.SHAPES.indexOf(B.parse(id).shape);
  return SHAPE_COLORS[Math.max(0, at) % SHAPE_COLORS.length];
};

// Bots states (motion.js) as Bloub states, with the face each one wears. `null` keeps the bot's own expression.
const STATE_MAP = {
  idle: ["idle", null],
  thinking: ["thinking", null],
  working: ["swirl", "attentive"],
  waiting: ["notify", null],
  blocked: ["alert", null],
  done: ["idle", "happy"],
};

function mapped(state, expression) {
  const hit = STATE_MAP[state] ?? STATE_MAP.idle;
  return [hit[0], Core.EXPRESSION_BY_ID.get(hit[1] ?? expression)];
}

function radiiOf(shape) {
  return Core.SHAPE_BY_ID.get(shape).radii;
}

// Mix of two #rrggbb colors, `amount` of the way from a to b (the CSS color-mix the React component uses).
function mix(a, b, amount) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  let out = "#";
  for (let i = 0; i < 3; i++) {
    const v = Math.max(0, Math.min(255, Math.round(pa[i] + (pb[i] - pa[i]) * amount)));
    out += v.toString(16).padStart(2, "0");
  }
  return out;
}

function r4(value) {
  return Math.round(value * 10000) / 10000;
}

function r2(value) {
  return Math.round(value * 100) / 100;
}

// A frame is a pure function of the input, like motion.js: a fresh engine is posed at the state's age, and a blend
// replays the switch from the previous state at the moment it happened.
function sample(id, input) {
  const { shape, expression } = B.parse(id);
  const radii = radiiOf(shape);
  let time = input.time ?? 0;
  let age = input.age ?? 0;
  const [state, face] = mapped(input.state, expression);
  if (time === 0 && age === 0) {
    // A still: Bloub's own recognizable preview moment for the state.
    time = Core.POSES[state] ?? 1;
    age = time;
  }
  const blend = input.blend;
  let engine;
  if (blend && blend.t < 1) {
    const [before, beforeFace] = mapped(blend.state, expression);
    const since = blend.t * BLEND_S;
    engine = new Core.BotEngine(100, before, radii, beforeFace);
    engine.setPoseTime(Math.max(0, (blend.age ?? 0) - since), time - since);
    engine.setState(state, time - since);
    engine.setExpression(face, time - since);
  } else {
    engine = new Core.BotEngine(100, state, radii, face);
    engine.setPoseTime(age, time);
  }
  const gaze = input.gaze;
  if (gaze && (state === "idle" || state === "swirl")) {
    const weight = Math.max(0, Math.min(1, gaze.weight ?? 1));
    engine.setLook({ yaw: gaze.x * LOOK_YAW, pitch: -gaze.y * LOOK_PITCH, mix: weight, spin: 0, wander: 0 }, time, 0);
  }
  return engine.sample(time);
}

// `uid` only matters when several of these SVGs share one document (a preview page); the host decodes each alone.
B.svg = function svg(id, color, input, size, uid) {
  if (Plush.is(id)) {
    return Plush.svg(id, color, input, size, uid);
  }
  const u = uid ?? "";
  const frame = sample(id, input);
  const ink = Core.inkColor(/^#[0-9a-f]{6}$/i.test(color ?? "") ? color : "ink");
  const half = Core.HALF_VIEWBOX;
  const box = -half + " " + -half + " " + half * 2 + " " + half * 2;

  const dots = [];
  for (const dot of frame.dots) {
    const fill = dot.color ?? (dot.depth === undefined ? ink : mix(PAPER, ink, dot.depth));
    const x = r4(dot.x);
    const y = r4(dot.y);
    if (dot.d) {
      dots.push('<path fill="' + fill + '" opacity="' + r4(dot.opacity) + '" d="' + dot.d + '" transform="translate(' + x + " " + y + ") rotate(" + (dot.rot ?? 0) + ") scale(" + Core.BODY_RADIUS + ')"/>');
    } else {
      dots.push('<circle fill="' + fill + '" opacity="' + r4(dot.opacity) + '" cx="' + x + '" cy="' + y + '" r="' + r4(dot.r) + '"/>');
    }
  }
  const dotLayer = "<g>" + dots.join("") + "</g>";

  let defs = '<mask id="m' + u + '" maskUnits="userSpaceOnUse" x="' + -half + '" y="' + -half + '" width="' + half * 2 + '" height="' + half * 2 + '">';
  defs += '<path d="' + frame.bodyPath + '" fill="#fff"/>';
  for (const eye of frame.eyes) {
    defs += '<path d="' + eye.d + '" transform="' + eye.matrix + '" opacity="' + r4(eye.alpha) + '" fill="#000"/>';
  }
  if (frame.notch) {
    defs += '<circle cx="' + r2(frame.notch.x) + '" cy="' + r2(frame.notch.y) + '" r="' + r4(frame.notch.r) + '" fill="#000"/>';
  }
  defs += "</mask>";
  for (const arc of frame.arcs) {
    const stops = arc.grad.stops;
    defs += '<linearGradient id="a' + u + arc.id + '" gradientUnits="userSpaceOnUse" x1="' + arc.grad.x1 + '" y1="' + arc.grad.y1 + '" x2="' + arc.grad.x2 + '" y2="' + arc.grad.y2 + '">';
    for (let i = 0; i < stops.length; i++) {
      defs += '<stop offset="' + (stops.length > 1 ? i / (stops.length - 1) : 0) + '" stop-color="' + stops[i] + '"/>';
    }
    defs += "</linearGradient>";
  }

  const currents = (side) => {
    let out = '<g fill="none" stroke-linecap="round">';
    for (const arc of frame.arcs) {
      out += '<path d="' + arc[side] + '" stroke="url(#a' + u + arc.id + ')" stroke-width="' + arc.width + '" opacity="' + arc.opacity + '"/>';
    }
    return out + "</g>";
  };

  let body = frame.dotsBehind ? dotLayer : "";
  body += '<g opacity="' + frame.bodyAlpha + '"><path d="' + frame.bodyPath + '" fill="' + PAPER + '"/>'
    + '<g mask="url(#m' + u + ')"><rect x="' + -half + '" y="' + -half + '" width="' + half * 2 + '" height="' + half * 2 + '" fill="' + ink + '"/></g></g>';
  body += frame.dotsBehind ? "" : dotLayer;
  if (frame.notif) {
    body += '<circle cx="' + r2(frame.notif.x) + '" cy="' + r2(frame.notif.y) + '" r="' + r4(frame.notif.r) + '" fill="' + Core.NOTIF_BLUE + '"/>';
  }

  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="' + box + '">'
    + "<defs>" + defs + "</defs>" + currents("back") + body + currents("front") + "</svg>";
};

module.exports = B;
