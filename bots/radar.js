// Soft Radar, the spinner OpenCode shows while an AI works (busy tabs, subagents, tool cards): a 5x5 dot grid whose lit
// head sweeps clockwise around each square ring and leaves a fading trail, with the centre dot steady. Ported from
// anomalyco/opencode, packages/ui/src/components/spinner-radar.ts (MIT, see THIRD_PARTY_NOTICES.md). The plugin API has
// no node for it: `ui.loader` is the app's other spinner, a ring for loading that is not AI work.
//
// Upstream masks one element with an animated PNG. Here the dots are vector shapes on `ui.canvas`, one canvas per
// brightness, because a theme color takes no opacity of its own inside a canvas.

const ui = require("@opencode/ui");

const LOOP_S = 1.8;
const DIM = 0.2;
// The bots' animation clock runs at 12 Hz, so a loop has this many frames.
const FRAMES = Math.round(LOOP_S * 12);

const FADE = [1, 0.987, 0.934, 0.812, 0.599, 0.384, 0.238, 0.143, 0.081, 0.041, 0.017, 0.004, 0];
const TRAIL = [...FADE.map((level, index) => [index * 4, 0.55 * level]), [100, 0]];

const frac = (value) => value - Math.floor(value);

function levelAt(stops, percent) {
  const next = stops.findIndex(([at]) => at >= percent);
  if (next <= 0) {
    return stops[0][1];
  }
  const [p0, l0] = stops[next - 1];
  const [p1, l1] = stops[next];
  return l0 + ((l1 - l0) * (percent - p0)) / (p1 - p0 || 1);
}

// One dot's level through the loop, 0% being the moment the head passes it. It is lit while it is the dot nearest the
// head, then the trail takes over. `behind` and `ahead` are the percent of the loop to its neighbours on its ring.
function headStops(behind, ahead) {
  const edge = 1.5;
  const off = ahead / 2 + edge;
  const on = 100 - behind / 2;
  return [
    [0, 1],
    [ahead / 2, 1],
    [off, levelAt(TRAIL, off)],
    ...TRAIL.filter(([percent]) => percent > off && percent < on - edge),
    [on - edge, 0],
    [on, 1],
    [100, 1],
  ];
}

const DOTS = (() => {
  const placed = Array.from({ length: 25 }, (_, index) => {
    const gx = (index % 5) - 2;
    const gy = Math.floor(index / 5) - 2;
    return { gx, gy, ring: Math.max(Math.abs(gx), Math.abs(gy)), at: frac(Math.atan2(gx, -gy) / (2 * Math.PI)) };
  });
  return placed.map((dot) => {
    const others = placed.filter((other) => other !== dot && other.ring === dot.ring);
    const stops = dot.ring === 0
      ? null
      : headStops(Math.min(...others.map((other) => frac(dot.at - other.at))) * 100, Math.min(...others.map((other) => frac(other.at - dot.at))) * 100);
    // In a 16-unit square: dots of 2 units, 3 apart.
    return { x: 7 + dot.gx * 3, y: 7 + dot.gy * 3, at: dot.at, stops };
  });
})();

/** One dot's opacity (0.2 to 1) at loop phase 0 to 1. */
function opacity(dot, phase) {
  return DIM + (1 - DIM) * (dot.stops === null ? TRAIL[0][1] : levelAt(dot.stops, frac(phase - dot.at) * 100));
}

// The shapes of each frame by size, grouped by brightness in steps of a tenth.
const cache = new Map();
function layers(size, frame) {
  const key = size + ":" + frame;
  let list = cache.get(key);
  if (list === undefined) {
    const unit = size / 16;
    const byLevel = new Map();
    for (const dot of DOTS) {
      const level = Math.round(opacity(dot, frame / FRAMES) * 10);
      const shape = { kind: "rect", rect: [dot.x * unit, dot.y * unit, 2 * unit, 2 * unit], radius: 0.48 * unit, fill: "text-strong" };
      byLevel.set(level, [...(byLevel.get(level) ?? []), shape]);
    }
    list = [...byLevel].sort((a, b) => a[0] - b[0]).map(([level, shapes]) => ({ level, shapes }));
    cache.set(key, list);
  }
  return list;
}

/** The spinner at `time` seconds. Every spinner drawn at the same time shows the same frame. */
function node(props, size, time) {
  const frame = Math.floor(frac(time / LOOP_S) * FRAMES);
  return ui.box({ ...props, w: size, h: size }, layers(size, frame).map(({ level, shapes }) =>
    ui.canvas({ key: "l" + level, pin: { left: 0, top: 0 }, w: size, h: size, opacity: level / 10, shapes })));
}

module.exports = { node, DOTS, opacity, FRAMES };
