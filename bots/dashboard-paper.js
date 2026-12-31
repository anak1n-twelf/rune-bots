// `ui` for what may be drawn on paper. The page's colours are the theme's, and on a dark theme they are white: inside `ink`
// the same drawing comes out in dark ink, whatever the theme is, and the app's own buttons and Markdown, which take no
// colour, are drawn here. Outside it this is the host's `ui` as it is.
const ui = require("@opencode/ui");

let ink = null;

/** The app's colours on paper. */
const INK = {
  "text-strong": "#1f1c17", "text-base": "#38332a", "text-weak": "#6a6252", "text-weaker": "#978d78", "text-on-accent": "#ffffff",
  "surface-1": "#00000008", "surface-2": "#0000000f", "surface-3": "#0000001f", "surface-hover": "#0000000f", "surface-selected": "#00000014",
  "bg-base": "#fffdf7", "border-weak": "#0000001f", "border-base": "#00000033", accent: "#2459c9",
  "status-success": "#1c7a41", "status-success-bg": "#1c7a4122", "status-danger": "#b8292f", "status-danger-bg": "#b8292f1f",
  "status-warning": "#9a5b00", "status-warning-bg": "#9a5b0022",
};
const COLOURED = new Set(["color", "fill", "border", "hover", "press", "stroke", "placeholder", "hoverGroupColor"]);
const FIRST = new Set(["text", "icon", "rich"]); // what these say goes before their props

function inked(value) {
  if (Array.isArray(value)) {
    return value.map(inked);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, COLOURED.has(key) && typeof item === "string" ? INK[item] ?? item : key === "shapes" || key === "gradient" || key === "stops" ? inked(item) : item]));
}

/** `**a** b `c` [d](e)` as the pieces of a rich text. */
function pieces(line) {
  const out = [];
  let last = 0;
  for (const match of line.matchAll(/\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|`([^`]+)`|\[([^\]]+)\]\((https?:[^)\s]+)\)/g)) {
    out.push({ text: line.slice(last, match.index) });
    out.push(match[1] ?? match[2] ? { text: match[1] ?? match[2], bold: true } : match[3] ? { text: match[3], italic: true } : match[4] ? { text: match[4], mono: true } : { text: match[5], href: match[6], underline: true });
    last = match.index + match[0].length;
  }
  out.push({ text: line.slice(last) });
  return out.filter((piece) => piece.text !== "");
}

/** Markdown in ink: headings, lists, quotes and paragraphs. */
function markdown({ key, source, size = 13, open }) {
  const lines = [];
  for (const raw of String(source).split("\n")) {
    const line = raw.trim();
    if (line === "" || /^(```|[-*_]{3,}$|\|[-: |]+\|$)/.test(line)) {
      continue;
    }
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    const item = /^([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
    const words = head?.[2] ?? item?.[3] ?? line.replace(/^>\s?/, "").replace(/^\||\|$/g, "").replace(/\s*\|\s*/g, "  ·  ");
    const text = exports.ui.rich(pieces(words), { key: "t", size: head ? size + Math.max(1, 5 - head[1].length) : size, weight: head ? "semibold" : "regular", color: head ? "text-strong" : "text-base", wrap: true, w: "full", selectable: true,
      onLink: open === undefined ? undefined : (event) => open(event.href) });
    const mark = item === null ? null : item[2] !== undefined ? (item[2] === " " ? "☐" : "☑") : /\d/.test(item[1]) ? item[1] : "•";
    lines.push(mark === null ? exports.ui.box({ key: "l" + String(lines.length), w: "full", pt: head && lines.length > 0 ? 4 : 0 }, [text])
      : exports.ui.row({ key: "l" + String(lines.length), w: "full", gap: 7, align: "start", pl: raw.startsWith("  ") ? 16 : 0 }, [exports.ui.text(mark, { key: "m", size, color: "text-weak" }), exports.ui.box({ key: "b", grow: 1, w: 0, minW: 0 }, [text])]));
  }
  return exports.ui.col({ key, w: "full", gap: 5 }, lines);
}

const OWN = {
  markdown,
  divider: ({ key }) => ui.box({ key, w: "full", h: 1, fill: INK["border-base"] }),
  iconButton: ({ key, icon, label, help, onPress, menuTrigger, revealOnHover, disabled }) => ui.box({ key, w: 24, h: 24, center: true, radius: 6, shrink: false, hover: INK["surface-selected"], role: "button", focusable: true, label, help, onPress, menuTrigger, revealOnHover, disabled },
    [ui.icon(icon, { key: "i", size: 15, color: INK["text-weak"] })]),
  button: ({ key, text, help, onPress, menuTrigger, disabled, variant }) => ui.box({ key, h: 26, px: 10, center: true, radius: 7, shrink: false, fill: variant === "primary" ? INK["text-strong"] : INK["surface-3"], hover: variant === "primary" ? INK["text-base"] : INK["border-base"], role: "button", focusable: true, label: text, help, onPress, menuTrigger, disabled, opacity: disabled ? 0.5 : undefined },
    [ui.text(text, { key: "t", size: 12, weight: "medium", color: variant === "primary" ? "#fffdf7" : INK["text-strong"], noWrap: true })]),
};

// Those the page uses. The app's JavaScript has no Proxy.
const NAMES = ["box", "button", "canvas", "col", "divider", "embed", "field", "icon", "iconButton", "image", "markdown", "rich", "row", "spacer", "tabs", "text"];
exports.ui = Object.fromEntries(NAMES.map((name) => [name, (...args) => {
  if (ink === null) {
    return ui[name](...args);
  }
  if (OWN[name] !== undefined) {
    return OWN[name](args[0] ?? {});
  }
  const at = FIRST.has(name) ? 1 : 0;
  return ui[name](...args.map((arg, i) => (i === at || (name === "rich" && i === 0) ? inked(arg) : arg)));
}]));

/** What `draw` builds comes out in ink; with false, as the theme says. */
exports.ink = (on, draw) => {
  const before = ink;
  ink = on ? INK : null;
  try {
    return draw();
  } finally {
    ink = before;
  }
};
exports.on = () => ink !== null;
exports.INK = INK;
