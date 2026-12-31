// The dashboard's charts, drawn by the app itself: boxes for the bars, ui.canvas for lines and rings, ui.text for every
// word. No pictures: a plugin has 32 live ones and the bots' faces need them.
const { ui } = require("./dashboard-paper");
const Model = require("./dashboard-model");

// Eight hues in an order whose neighbours stay apart for colour-blind readers, stepped for each surface.
const HUES = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};
const BAR = 20; // the thickest a bar gets
const CHAR = 6.4; // points of a letter at size 11, near enough to choose which labels fit

const C = {};
C.HUES = HUES;
C.hues = (dark) => (dark ? HUES.dark : HUES.light);

const words = (value, key, more) => ui.text(value, { key, size: 11, color: "text-weak", noWrap: true, truncate: true, ...more });
const pinned = (key, left, top, w, h, more, children) => ui.box({ key, pin: { left, top }, w: Math.max(0, w), h: Math.max(0, h), ...more }, children ?? []);
const roomFor = (texts) => Math.max(0, ...texts.map((item) => String(item).length)) * CHAR;

function legend(names, hues) {
  return ui.row({ key: "legend", w: "full", gap: 12, wrap: true, pb: 8 }, names.map((name, i) => ui.row({ key: "l" + String(i), gap: 5, align: "center" }, [
    ui.box({ key: "dot", w: 8, h: 8, radius: 4, fill: hues[i] }),
    words(name, "name"),
  ])));
}

/** The whole chart in words, for a screen reader. */
const told = (data, say) => data.labels.map((_, i) => reading(data, i, say).replace(/\n/g, ", ")).join("; ").slice(0, 2000);

/** What the pointer reads over one label: every series with its value. */
const reading = (data, i, say) => [data.labels[i], ...data.series.map((item) => (item.name ? item.name + ": " : "") + say(item.values[i]))].join("\n");

function bars(data, w, h, hues, say) {
  const count = data.series.length;
  const said = data.series.flatMap((item) => item.values.map(say));
  const end = Math.min(w * 0.3, roomFor(said) + 6);
  const start = Math.min(w * 0.36, roomFor(data.labels) + 8);
  const area = Math.max(20, w - start - end);
  const low = Math.min(0, ...data.series.flatMap((item) => item.values));
  const high = Math.max(0, ...data.series.flatMap((item) => item.values));
  const unit = area / (high - low || 1);
  const least = count === 1 ? 24 : count * 9 + 8;
  const row = Math.max(least, Math.min(count === 1 ? 40 : count * 18 + 12, h / data.labels.length));
  const thick = Math.min(BAR, Math.max(5, (row - 8) / count - 2));
  const zero = start - low * unit;
  const rows = data.labels.map((label, i) => ui.box({ key: "r" + String(i), w, h: row, radius: 4, hover: "surface-hover", help: reading(data, i, say) }, [
    pinned("name", 0, 0, start - 8, row, { center: false }, [ui.row({ key: "in", w: "full", h: "full", align: "center" }, [words(label, "t")])]),
    ...data.series.flatMap((item, k) => {
      const value = item.values[i];
      const top = (row - count * (thick + 2) + 2) / 2 + k * (thick + 2);
      const long = Math.max(value === 0 ? 0 : 2, Math.abs(value) * unit);
      const round = Math.min(4, long);
      return [
        pinned("b" + String(k), value < 0 ? zero - long : zero, top, long, thick, { fill: hues[k], corners: value < 0 ? [round, 0, 0, round] : [0, round, round, 0] }),
        ...(thick >= 11 || count === 1 ? [pinned("v" + String(k), (value < 0 ? zero : zero + long) + 6, top + thick / 2 - 8, end, 16, {}, [words(say(value), "t", { color: "text-base" })])] : []),
      ];
    }),
  ]));
  const tall = row * data.labels.length;
  return ui.col({ key: "bars", w, h, scrollY: tall > h + 1 }, rows);
}

function plot(data, w, h, hues, say, short) {
  const stacked = data.stacked === true;
  const values = stacked ? data.labels.map((_, i) => data.series.reduce((sum, item) => sum + item.values[i], 0)) : data.series.flatMap((item) => item.values);
  const [low, high, step] = Model.scale(values, Math.max(2, Math.min(5, Math.floor(h / 45))));
  const ticks = [];
  for (let value = low; value <= high + step / 2; value += step) {
    ticks.push(Math.abs(value) < step / 1e6 ? 0 : value);
  }
  const left = Math.min(w * 0.25, roomFor(ticks.map(short)) + 8);
  const foot = 20;
  const top = 6;
  const pw = Math.max(20, w - left - 2);
  const ph = Math.max(20, h - foot - top);
  const y = (value) => top + ph - ((value - low) / (high - low)) * ph;
  const n = data.labels.length;
  const band = pw / n;
  const x = (i) => left + band * (i + 0.5);
  const shapes = ticks.map((value) => ({ kind: "line", from: [left, y(value)], to: [w, y(value)], color: value === 0 ? "border-strong" : "border-weak", width: 1 }));
  const marks = [];
  if (stacked) {
    const thick = Math.max(1, Math.min(28, band * 0.66));
    data.labels.forEach((_, i) => {
      let base = y(0);
      const last = data.series.findLastIndex((item) => item.values[i] > 0);
      data.series.forEach((item, k) => {
        const tall = y(0) - y(item.values[i]);
        if (tall > 0) {
          const round = k === last ? Math.min(4, tall, thick / 2) : 0;
          marks.push(pinned("c" + String(k) + ":" + String(i), x(i) - thick / 2, base - tall, thick, Math.max(1, tall - (k === 0 ? 0 : 1.5)), { fill: hues[k], corners: [round, round, 0, 0] }));
        }
        base -= tall;
      });
    });
  } else if (data.kind === "column") {
    const count = data.series.length;
    const thick = Math.max(1, Math.min(24, (band * 0.72) / count - 2));
    data.series.forEach((item, k) => item.values.forEach((value, i) => {
      const tall = Math.max(value === 0 ? 0 : 1, Math.abs(y(value) - y(0)));
      const round = Math.min(4, tall, thick / 2);
      marks.push(pinned("c" + String(k) + ":" + String(i), x(i) - (count * (thick + 2) - 2) / 2 + k * (thick + 2), value < 0 ? y(0) : y(0) - tall, thick, tall,
        { fill: hues[k], corners: value < 0 ? [0, 0, round, round] : [round, round, 0, 0] }));
    }));
  } else {
    data.series.forEach((item, k) => {
      const points = item.values.map((value, i) => [x(i), y(value)]);
      if (data.kind === "area" && n > 1) {
        shapes.push({ kind: "polygon", points: [[x(0), y(0)], ...points, [x(n - 1), y(0)]], fill: hues[k] + "22" });
      }
      if (n > 1) {
        shapes.push({ kind: "polyline", points, color: hues[k], width: 2, cap: "round", join: "round" });
      }
      // Every point while they are few; then only the last one, which is the news.
      points.forEach((point, i) => {
        if (n <= 8 || i === n - 1) {
          shapes.push({ kind: "circle", center: point, radius: 3.5, fill: hues[k], stroke: "surface-1", strokeWidth: 1.5 });
        }
      });
    });
  }
  const every = Math.max(1, Math.ceil((Math.min(90, roomFor(data.labels)) + 8) / band));
  const wide = band * every - 4;
  return ui.box({ key: "plot", w, h }, [
    pinned("canvas", 0, 0, w, h, {}, [ui.canvas({ key: "c", w, h, viewBox: [w, h], shapes })]),
    ...marks,
    ...ticks.map((value, i) => pinned("y" + String(i), 0, y(value) - 8, left - 6, 16, {}, [words(short(value), "t", { size: 10.5, w: "full", textAlign: "end" })])),
    ...data.labels.map((label, i) => (i % every === 0
      ? pinned("x" + String(i), Math.max(0, Math.min(w - wide, x(i) - wide / 2)), h - foot + 4, wide, 16, {}, [words(label, "t", { size: 10.5, w: "full", textAlign: "center" })])
      : null)).filter((node) => node !== null),
    ...data.labels.map((_, i) => pinned("h" + String(i), left + band * i, 0, band, h - foot, { hover: "surface-hover", radius: 3, help: reading(data, i, say) })),
  ]);
}

/** The largest seven, and the rest as one. */
C.parts = (data, other) => {
  const parts = data.labels.map((label, i) => ({ label, value: data.series[0].values[i] }));
  if (parts.length <= 8) {
    return parts;
  }
  const kept = new Set([...parts].sort((a, b) => b.value - a.value).slice(0, 7));
  return [...parts.filter((part) => kept.has(part)), { label: other, value: parts.filter((part) => !kept.has(part)).reduce((sum, part) => sum + part.value, 0) }];
};

function donut(data, w, h, hues, say, other) {
  const parts = C.parts(data, other);
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const beside = w >= 260;
  const size = Math.max(48, Math.min(beside ? w * 0.45 : w, beside ? h : h * 0.55, 220));
  const ring = Math.max(8, size * 0.15);
  const radius = size / 2 - ring / 2 - 1;
  const gap = parts.filter((part) => part.value > 0).length > 1 ? 2.5 / radius : 0;
  let angle = -Math.PI / 2;
  const shapes = total === 0 ? [{ kind: "circle", center: [size / 2, size / 2], radius, stroke: "border-weak", strokeWidth: ring }] : [];
  parts.forEach((part, i) => {
    const turn = total === 0 ? 0 : (part.value / total) * Math.PI * 2;
    if (turn > gap) {
      // As a line: a filled arc is a slice, and the ring must let the card show through.
      const steps = Math.max(2, Math.ceil(turn * 24));
      const from = angle + gap / 2;
      const points = Array.from({ length: steps + 1 }, (_, k) => {
        const a = from + ((turn - gap) * k) / steps;
        return [size / 2 + Math.cos(a) * radius, size / 2 + Math.sin(a) * radius];
      });
      shapes.push({ kind: "polyline", points, color: hues[i], width: ring, cap: "butt", join: "round" });
    }
    angle += turn;
  });
  const picture = ui.box({ key: "ring", w: size, h: size }, [
    ui.canvas({ key: "c", w: size, h: size, viewBox: [size, size], shapes }),
    pinned("total", ring, size / 2 - 11, size - ring * 2, 22, {}, [ui.text(say(total), { key: "t", size: size > 120 ? 16 : 12, weight: "semibold", color: "text-strong", w: "full", textAlign: "center", noWrap: true, truncate: true })]),
  ]);
  const names = ui.col({ key: "names", gap: 5, minW: 0, ...(beside ? { grow: 1, w: 0 } : { w: "full" }) }, parts.map((part, i) => ui.row({ key: "p" + String(i), w: "full", gap: 6, align: "center", help: part.label + ": " + say(part.value) }, [
    ui.box({ key: "dot", w: 8, h: 8, radius: 4, fill: hues[i] }),
    words(part.label, "name", { grow: 1, minW: 0, color: "text-base" }),
    words(total === 0 ? "0%" : String(Math.round((part.value / total) * 100)) + "%", "share"),
  ])));
  const frame = beside ? ui.row : ui.col;
  return frame({ key: "donut", w, h, gap: 14, align: "center", scrollY: !beside }, [picture, names]);
}

/** A chart in exactly `w` by `h` points. `say` writes a value in full, `short` for an axis. */
C.draw = (data, w, h, { dark, say, short, other }) => {
  const hues = C.hues(dark);
  if (data.kind === "donut") {
    return donut(data, w, h, hues, say, other);
  }
  const names = data.series.length > 1 ? data.series.map((item) => item.name) : [];
  const used = names.length === 0 ? 0 : Math.max(1, Math.ceil(names.reduce((sum, name) => sum + name.length * CHAR + 25, 0) / w)) * 26 - 4;
  // Many long names on a narrow card: the chart matters more, and the names are also under the pointer.
  if (h - used < 60) {
    return ui.box({ key: "chart", w, h, role: "img", label: told(data, say) }, [data.kind === "bar" ? bars(data, w, h, hues, say) : plot(data, w, h, hues, say, short)]);
  }
  const body = data.kind === "bar" ? bars(data, w, h - used, hues, say) : plot(data, w, h - used, hues, say, short);
  return ui.col({ key: "chart", w, h, role: "img", label: told(data, say) }, names.length === 0 ? [body] : [legend(names, hues), body]);
};

/** The small line under a number, with no axis: the shape, not the figures. */
C.spark = (values, w, h, color) => {
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map((value, i) => [2 + (i / (values.length - 1)) * (w - 4), h - 3 - ((value - low) / span) * (h - 6)]);
  return ui.canvas({ key: "spark", w, h, viewBox: [w, h], shapes: [
    { kind: "polygon", points: [[2, h], ...points, [w - 2, h]], fill: color + "1f" },
    { kind: "polyline", points, color, width: 2, cap: "round", join: "round" },
  ] });
};

module.exports = C;
