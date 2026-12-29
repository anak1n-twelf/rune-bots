// Port of the pose model of Open Bot Avatar (motion.ts, marks.ts v0.5.2, Dominik Scholz, MIT).
// A pose is a pure function of (seed, time, state, mood, gaze): any frame reproduces exactly.
//
// Pose shape: { yaw, pitch, roll, lift, sx, sy, gazeX, gazeY, blink, squintL, squintR, arc, slit,
//               ribbons, cage, sweep, marks: [{ id, weight }] }
// Input shape: { seed, time, state, mood?, age?, gaze?: { x, y, weight }, blend?: { state, mood, age, t } }

const M = {};

M.STATES = ["idle", "thinking", "working", "waiting", "blocked", "done"];

M.BASE_YAW = -0.3;
M.BASE_PITCH = 0.2;
const LOOK_YAW = 0.32;
const LOOK_PITCH = 0.18;
const LOOK_EYES = 0.7;
const TAU = Math.PI * 2;

// Lua's % is a floored modulo (the result takes the sign of the divisor). JS % keeps the dividend's sign.
function lmod(a, b) {
  return a - b * Math.floor(a / b);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function smooth(u) {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
}

function mix(a, b, k) {
  return a + (b - a) * k;
}

// 32-bit multiply (Lua imul), exact for the operands used here.
function imul(a, b) {
  a = lmod(a, 4294967296);
  b = lmod(b, 4294967296);
  const ah = Math.floor(a / 65536);
  const al = a % 65536;
  return (al * b + ((ah * b) % 65536) * 65536) % 4294967296;
}

// Hash noise in [0, 1). Same bit mixing as the Luau bit32 version.
function noise(seed, n) {
  let h = (seed ^ imul(Math.floor(n), 0x9e3779b1)) >>> 0;
  h = imul((h ^ (h >>> 16)) >>> 0, 0x85ebca6b);
  h = imul((h ^ (h >>> 13)) >>> 0, 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

M.noise = noise;

// UTF-8 bytes of a string, to match Lua's string.byte over the raw bytes.
function utf8Bytes(s) {
  const out = [];
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    } else if (c < 0x10000) {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    } else {
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
  }
  return out;
}

// FNV-1a hash of a string.
M.hash = function hash(s) {
  let h = 2166136261;
  for (const byte of utf8Bytes(s)) {
    h = imul((h ^ byte) >>> 0, 16777619);
  }
  return h;
};

function blinkAt(seed, t) {
  const SLOT = 4.2;
  const DUR = 0.19;
  const slot = Math.floor(t / SLOT);
  let closure = 0.0;
  for (const s of [slot - 1, slot]) {
    const start = s * SLOT + 0.5 + noise(seed, s * 2) * 2.9;
    const starts = [start];
    if (noise(seed, s * 2 + 1) > 0.8) {
      starts.push(start + 0.34);
    }
    for (const b of starts) {
      const u = (t - b) / DUR;
      if (u > 0 && u < 1) {
        closure = Math.max(closure, Math.sin(Math.PI * u));
      }
    }
  }
  return closure;
}

function wanderAt(seed, t) {
  const SLOT = 1.9;
  const s = Math.floor(t / SLOT);
  const target = (k) => {
    if (noise(seed, 1000 + k * 3) < 0.4) {
      return [0, 0];
    }
    return [(noise(seed, 1001 + k * 3) * 2 - 1) * 0.6, (noise(seed, 1002 + k * 3) * 2 - 1) * 0.35];
  };
  const [ax, ay] = target(s - 1);
  const [bx, by] = target(s);
  const e = smooth((t - s * SLOT) / 0.16);
  return [ax + (bx - ax) * e, ay + (by - ay) * e];
}

function dartAt(seed, t) {
  const SLOT = 0.62;
  const s = Math.floor(t / SLOT);
  const target = (k) => [(noise(seed, 2001 + k * 3) * 2 - 1) * 0.8, 0.1 + noise(seed, 2002 + k * 3) * 0.5];
  const [ax, ay] = target(s - 1);
  const [bx, by] = target(s);
  const e = smooth((t - s * SLOT) / 0.12);
  return [mix(ax, bx, e), mix(ay, by, e)];
}

const WORK_FIRST_S = 1.2;
const WORK_FIRST_JITTER_S = 1.2;
// 7.5 and 1.5 upstream, which is a page with one big bot: in the sidebar the turn is what says it is busy.
const WORK_GAP_S = 3.2;
const WORK_JITTER_S = 0.8;
const WORK_TURN_S = 1.5;
const WORK_EASE = 6.2;

// How far into a work turn the bot is, or null between turns. (0 is a valid value: check with !== null.)
function workTurn(seed, age) {
  const first = WORK_FIRST_S + WORK_FIRST_JITTER_S * noise(seed, 41);
  if (age < first) {
    return null;
  }
  const n = Math.floor((age - first) / WORK_GAP_S);
  for (const k of [n, n - 1]) {
    if (k >= 0) {
      const start = first + k * WORK_GAP_S + (k !== 0 ? WORK_JITTER_S * noise(seed, 60 + k) : 0);
      if (age >= start && age < start + WORK_TURN_S) {
        return age - start;
      }
    }
  }
  return null;
}

function near(angle) {
  return angle - TAU * Math.floor(angle / TAU + 0.5);
}

const DONE_TURN_S = 3.87;
const DONE_CYCLE_S = 6.2;
const DONE_SWEEPS = 9;
const DONE_DRAW_IN_S = 0.5;
const CELEBRATION_END_S = 3.79;
const CELEBRATION_SPEED = (DONE_SWEEPS * TAU + 0.5) / 2.4625;

function celebration(t) {
  const v = CELEBRATION_SPEED;
  if (t <= 0) {
    return 0;
  }
  if (t < 0.24) {
    return -0.25 * (1 - Math.cos((Math.PI * t) / 0.24));
  }
  if (t < 0.54) {
    return -0.5 + (v * (t - 0.24) ** 2) / 0.6;
  }
  if (t < 2.54) {
    return -0.5 + v * (t - 0.39);
  }
  if (t < CELEBRATION_END_S) {
    return -0.5 + v * 2.15 + (1.25 * v * (1 - (1 - (t - 2.54) / 1.25) ** 4)) / 4;
  }
  return DONE_SWEEPS * TAU;
}

function copy(p) {
  return { ...p };
}

// ctx: { seed, time, t, age, mood, sway, base }
function wave(ctx, period, phase) {
  return Math.sin((TAU * ctx.t) / period + (phase ?? 0));
}

function rest(ctx, pace) {
  const pose = copy(ctx.base);
  const t = ctx.t;
  pose.yaw += 0.07 * ctx.sway * wave(ctx, 6.1 * pace);
  pose.pitch += 0.04 * ctx.sway * wave(ctx, 4.7 * pace, 1);
  pose.roll = 1.6 * wave(ctx, 5.3 * pace, 2);
  pose.lift = -0.45 * (1 - Math.cos((TAU * t) / (3.4 * pace)));
  const breath = wave(ctx, 3.4 * pace, -Math.PI / 2);
  pose.sy = 1 + 0.012 * breath;
  pose.sx = 1 - 0.008 * breath;
  pose.blink = blinkAt(ctx.seed, t);
  [pose.gazeX, pose.gazeY] = wanderAt(ctx.seed, t);
  return pose;
}

function statePose(input) {
  const seed = input.seed;
  const state = input.state;
  const mood = input.mood ?? "neutral";
  const t = input.time + noise(seed, 7) * 10;
  const gaze = input.gaze;
  const weight = gaze ? clamp(gaze.weight, 0, 1) : 0;
  const base = {
    yaw: M.BASE_YAW, pitch: M.BASE_PITCH, roll: 0, lift: 0, sx: 1, sy: 1,
    gazeX: 0, gazeY: 0, blink: 0, squintL: 0, squintR: 0,
    arc: mood === "happy" ? 1 : 0, slit: 0, ribbons: 0, cage: 0, sweep: 0, marks: [],
  };
  const ctx = { seed, time: input.time, t, age: input.age, mood, sway: 1 - 0.7 * weight, base };
  let pose;
  if (state === "thinking") {
    pose = copy(base);
    pose.yaw += 0.12 + 0.05 * ctx.sway * wave(ctx, 7.3);
    pose.pitch += 0.08;
    pose.roll = -5 + 1.4 * wave(ctx, 4.1);
    pose.lift = -0.5 * (1 - Math.cos((TAU * t) / 5.2));
    pose.gazeX = 0.55 + 0.3 * wave(ctx, 5.6);
    pose.gazeY = -0.8;
    pose.squintL = 0.22;
    pose.squintR = 0.32 + 0.1 * wave(ctx, 3.1);
    pose.blink = blinkAt(seed, t * 0.7);
    pose.marks = [{ id: "dots", weight: 1 }];
  } else if (state === "working") {
    pose = copy(base);
    const beat = wave(ctx, 0.7);
    pose.yaw += 0.08 * ctx.sway * wave(ctx, 2.3, 0.4);
    pose.pitch -= 0.05;
    pose.roll = 3 + 0.6 * beat;
    pose.lift = -0.3 * (0.5 + 0.5 * beat);
    pose.sy = 0.99 - 0.008 * beat;
    pose.sx = 1.005 + 0.005 * beat;
    pose.squintL = 0.25;
    pose.squintR = 0.25;
    [pose.gazeX, pose.gazeY] = dartAt(seed, t);
    pose.blink = blinkAt(seed, t * 1.3);
    const age = Math.max(0, input.age ?? input.time);
    const into = workTurn(seed, age);
    if (into !== null) {
      const e = WORK_EASE * into;
      const turn = TAU * (1 - (1 + e) * Math.exp(-e));
      const swell = Math.sin(turn / 2);
      pose.ribbons = clamp(into / 0.16, 0, 1) * clamp((WORK_TURN_S - into) / 0.5, 0, 1);
      pose.sweep = turn;
      pose.yaw += 0.22 * swell;
      pose.roll += 3 * swell;
      pose.lift -= 1.2 * swell;
      pose.gazeX = clamp(pose.gazeX * (1 - swell) - 0.85 * Math.sin(turn), -1, 1);
      pose.gazeY = pose.gazeY * (1 - swell) - 0.3 * swell;
    }
  } else if (state === "waiting") {
    pose = copy(base);
    const p = lmod(t, 6.5) / 6.5;
    const sigh = Math.sin(TAU * clamp(p / 0.33, 0, 1));
    pose.yaw += 0.04 * ctx.sway * wave(ctx, 7.4);
    pose.pitch += 0.02 + 0.03 * sigh;
    pose.roll = 7 + 1.2 * wave(ctx, 6.4, 2);
    pose.lift = -0.3 * (1 - Math.cos((TAU * t) / 6.5));
    pose.sy = 1 + 0.025 * sigh;
    pose.sx = 1 - 0.012 * sigh;
    pose.gazeX = 0.5 + 0.15 * wave(ctx, 8.2);
    pose.gazeY = 0.1;
    pose.slit = 1 - base.arc;
    pose.blink = blinkAt(seed, t * 0.6);
  } else if (state === "blocked") {
    pose = copy(base);
    pose.sy = 1.02;
    pose.sx = 0.99;
    pose.marks = [{ id: "bang", weight: 1 }];
  } else if (state === "done") {
    pose = rest(ctx, 1.25);
    const age = Math.max(0, input.age ?? DONE_TURN_S);
    const length = DONE_CYCLE_S * (1 + 0.15 * noise(seed, 31));
    const cycle = Math.floor(age / length);
    const since = age - cycle * length;
    if (since < DONE_TURN_S) {
      const swell = Math.sin((Math.PI * since) / DONE_TURN_S);
      const way = lmod(cycle, 2) === 1 ? -1 : 1;
      const sweep = celebration(since) * way;
      pose.yaw += near(sweep / 3);
      pose.lift -= 2.2 * swell;
      pose.sy += 0.04 * swell;
      pose.ribbons = clamp(since / 0.1, 0, 1) * clamp((DONE_TURN_S - since) / DONE_DRAW_IN_S, 0, 1);
      pose.cage = 1;
      pose.sweep = way * Math.max(0, celebration(since));
    }
  } else {
    if (mood !== "happy") {
      pose = rest(ctx, 1);
    } else {
      pose = copy(base);
      const period = 0.92;
      const p = lmod(lmod(t, period) + period, period) / period;
      const air = 4 * p * (1 - p);
      const land = clamp(1 - Math.min(p, 1 - p) / 0.12, 0, 1);
      pose.lift = -3.2 * air;
      pose.sy = 1 - 0.09 * land + 0.03 * air;
      pose.sx = 1 + 0.07 * land - 0.015 * air;
      pose.roll = 4.5 * wave(ctx, period * 2);
      pose.yaw += 0.1 * wave(ctx, period * 2, 0.6);
    }
  }

  if (gaze && weight > 0) {
    const follow = weight * (1 - pose.arc);
    pose.gazeX = mix(pose.gazeX, gaze.x * LOOK_EYES, follow);
    pose.gazeY = mix(pose.gazeY, gaze.y * LOOK_EYES, follow);
    pose.yaw += weight * (gaze.x * LOOK_YAW - M.BASE_YAW);
    pose.pitch += weight * (-gaze.y * LOOK_PITCH - M.BASE_PITCH / 2);
  }
  return pose;
}

function blendMarks(a, b, k) {
  const ids = new Set();
  for (const m of a) ids.add(m.id);
  for (const m of b) ids.add(m.id);
  const weight = (list, id) => {
    for (const m of list) {
      if (m.id === id) {
        return m.weight;
      }
    }
    return 0;
  };
  const out = [];
  for (const id of ids) {
    const w = mix(weight(a, id), weight(b, id), k);
    if (w > 0) {
      out.push({ id, weight: w });
    }
  }
  out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return out;
}

function blendPoses(a, b, t) {
  const k = clamp(t, 0, 1);
  const both = a.ribbons > 0 && b.ribbons > 0;
  return {
    yaw: mix(a.yaw, b.yaw, k), pitch: mix(a.pitch, b.pitch, k), roll: mix(a.roll, b.roll, k), lift: mix(a.lift, b.lift, k),
    sx: mix(a.sx, b.sx, k), sy: mix(a.sy, b.sy, k), gazeX: mix(a.gazeX, b.gazeX, k), gazeY: mix(a.gazeY, b.gazeY, k),
    blink: mix(a.blink, b.blink, k), squintL: mix(a.squintL, b.squintL, k), squintR: mix(a.squintR, b.squintR, k),
    arc: mix(a.arc, b.arc, k), slit: mix(a.slit, b.slit, k),
    ribbons: mix(a.ribbons, b.ribbons, k),
    cage: both ? mix(a.cage, b.cage, k) : a.ribbons > 0 ? a.cage : b.cage,
    sweep: both ? mix(a.sweep, b.sweep, k) : a.ribbons > 0 ? a.sweep : b.sweep,
    marks: blendMarks(a.marks, b.marks, k),
  };
}

// computePose: the state's pose, eased from the previous state's while input.blend.t < 1.
M.pose = function pose(input) {
  const current = statePose(input);
  const blend = input.blend;
  if (!blend || blend.t >= 1) {
    return current;
  }
  const age = blend.state === input.state ? input.age : blend.age;
  const before = statePose({ seed: input.seed, time: input.time, state: blend.state, mood: blend.mood, age, gaze: input.gaze });
  return blendPoses(before, current, blend.t);
};

// Marks (marks.ts): the parts of the thinking dots and the blocked exclamation, in the body's mark unit.
function f2(n) {
  return n.toFixed(2);
}

function circle(r) {
  return `M${f2(r)} 0A${f2(r)} ${f2(r)} 0 1 1 ${f2(-r)} 0A${f2(r)} ${f2(r)} 0 1 1 ${f2(r)} 0Z`;
}

function capsule(w, h) {
  const r = w / 2;
  const y = h / 2 - r;
  return `M${f2(-r)} ${f2(-y)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(r)} ${f2(-y)}L${f2(r)} ${f2(y)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(-r)} ${f2(y)}Z`;
}

// Each part: { shape, d, x, y, turn, scale }
M.markParts = function markParts(id, unit, time) {
  const u = unit;
  const t = time;
  if (id === "bang") {
    const barW = 0.21 * u;
    const barH = 0.5 * u;
    const dot = 0.115 * u;
    const gap = 0.1 * u;
    const total = barH + gap + 2 * dot;
    const p = lmod(t, 2.6) / 2.6;
    const alarm = p < 0.3 ? p / 0.3 : 1;
    const jump = Math.sin(Math.PI * alarm);
    const turn = 0.2 * Math.sin(TAU * 3 * alarm) * (1 - alarm);
    const lift = -0.09 * u * jump;
    const barY = -total / 2 + barH / 2;
    const dotY = total / 2 - dot;
    return [
      { shape: "bar", d: capsule(barW, barH), x: 0, y: barY + lift, turn, scale: 1 },
      { shape: "dot", d: circle(dot), x: 0, y: dotY + lift * 0.45, turn, scale: 1 },
    ];
  }
  const r = 0.1 * u;
  const step = 0.31 * u;
  const parts = [];
  for (let i = 0; i <= 2; i++) {
    const p = lmod(t - i * 0.17, 1.25) / 1.25;
    const hop = p < 0.4 ? Math.sin(Math.PI * (p / 0.4)) : 0;
    parts.push({ shape: "dot3", d: circle(r), x: (i - 1) * step, y: -0.16 * u * hop, turn: 0, scale: 1 + 0.12 * hop });
  }
  return parts;
};

module.exports = M;
