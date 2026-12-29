// Port of the material dressing of rune-bots avatar.js: the geometry and motion are Open Bot Avatar's
// (v0.5.2, Dominik Scholz, MIT); color and material are dressed here at runtime.
// Browser ES module, no dependencies.
//
// A dresser returns [markup, defs]: the body markup and the SVG <defs> it needs. `prefix` namespaces those defs so
// several avatars can live in one document (an inline SVG shares the page's id namespace).

import Finish from "./finish.mjs";

export const MATERIALS = ["flat", "solid", "glass", "metal", "plush", "sticker", "matrix"];

export const PALETTE = [
  "#ff6a1a",
  "#f8a01c",
  "#f2384b",
  "#ec4899",
  "#8b5cf6",
  "#1f7cf2",
  "#14b3a5",
  "#1fbf68",
  "#a8693f",
  "#7a7a7a",
  "#f4f4f4",
  "#2b2b33",
];

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

// Two hex digits of a channel value, or 255 when the text is not hex (Luau tonumber(s, 16) or 255).
function hexByte(text) {
  return /^[0-9a-fA-F]+$/.test(text) ? parseInt(text, 16) : 255;
}

function parseHex(hex) {
  let digits = hex.replace(/#/g, "");
  if (digits.length === 3) {
    digits = digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2];
  }
  const r = hexByte(digits.slice(0, 2));
  const g = hexByte(digits.slice(2, 4));
  const b = hexByte(digits.slice(4, 6));
  return [r, g, b];
}

function hex2(value) {
  return value.toString(16).padStart(2, "0");
}

export function mix(hex, other, amount) {
  const [r1, g1, b1] = parseHex(hex);
  const [r2, g2, b2] = parseHex(other);
  return "#"
    + hex2(clamp(Math.floor(r1 + (r2 - r1) * amount + 0.5), 0, 255))
    + hex2(clamp(Math.floor(g1 + (g2 - g1) * amount + 0.5), 0, 255))
    + hex2(clamp(Math.floor(b1 + (b2 - b1) * amount + 0.5), 0, 255));
}

function withAttrs(use, attrs) {
  return use.slice(0, -2) + " " + attrs + "/>";
}

function dresser(material) {
  return function (uses, fronts, color, levels, prefix = "") {
    const each = (attrs) => {
      const out = [];
      for (const use of fronts) {
        out.push(withAttrs(use, attrs));
      }
      return out.join("");
    };
    if (material === "solid") {
      // Lit from the upper left: each slice keeps its depth (the back ones darker), under one light for the whole body.
      const defs = '<radialGradient id="' + prefix + 'so" gradientUnits="userSpaceOnUse" cx="36" cy="26" r="78">'
        + '<stop offset="0" stop-color="' + mix(color, "#ffffff", 0.34) + '"/>'
        + '<stop offset="0.42" stop-color="' + color + '"/>'
        + '<stop offset="1" stop-color="' + mix(color, "#000000", 0.42) + '"/></radialGradient>';
      const front = '<g fill="url(#' + prefix + 'so)">';
      return [uses.map((use, index) => {
        const t = levels[index] ?? 1;
        return front + use + "</g>" + (t < 1 ? '<g fill="#000000" fill-opacity="' + Math.round(26 * (1 - t)) / 100 + '">' + use + "</g>" : "");
      }).join(""), defs];
    } else if (material === "glass") {
      // Clear tinted glass: thin translucent layers build the volume, the front pane carries a light rim, a soft
      // sheen from the upper left and a caustic glow low on the body.
      const defs = '<linearGradient id="' + prefix + 'gs" x1="0" y1="0" x2="1" y2="1">'
        + '<stop offset="0" stop-color="#ffffff" stop-opacity="0.75"/><stop offset="0.38" stop-color="#ffffff" stop-opacity="0.08"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>'
        + '<radialGradient id="' + prefix + 'gc" cx="0.5" cy="0.92" r="0.6">'
        + '<stop offset="0" stop-color="' + mix(color, "#ffffff", 0.55) + '" stop-opacity="0.7"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></radialGradient>';
      let markup = '<g fill="' + mix(color, "#ffffff", 0.15) + '" fill-opacity="0.16">' + uses.join("") + "</g>";
      markup += each('fill="' + color + '" fill-opacity="0.42"');
      markup += each('fill="url(#' + prefix + 'gc)"');
      markup += each('fill="url(#' + prefix + 'gs)"');
      markup += each('fill="none" stroke="' + mix(color, "#ffffff", 0.7) + '" stroke-width="1.4" stroke-opacity="0.9"');
      return [markup, defs];
    } else if (material === "metal") {
      const defs = '<linearGradient id="' + prefix + 'mt" gradientUnits="userSpaceOnUse" x1="6" y1="6" x2="94" y2="94">'
        + '<stop offset="0" stop-color="' + mix(color, "#ffffff", 0.72) + '"/>'
        + '<stop offset="0.3" stop-color="' + color + '"/>'
        + '<stop offset="0.52" stop-color="' + mix(color, "#000000", 0.5) + '"/>'
        + '<stop offset="0.74" stop-color="' + mix(color, "#ffffff", 0.38) + '"/>'
        + '<stop offset="1" stop-color="' + mix(color, "#000000", 0.35) + '"/></linearGradient>';
      return ['<g fill="url(#' + prefix + 'mt)">' + uses.join("") + "</g>", defs];
    }
    return ['<g fill="' + color + '">' + uses.join("") + "</g>", ""];
  };
}

export const dressers = {};
// Plush is not a dressing of the slices: botavatar.mjs draws it with plush.mjs.
for (const materialName of MATERIALS.filter((name) => name !== "plush")) {
  dressers[materialName] = Finish.STYLES.includes(materialName) ? Finish.dresser(materialName) : dresser(materialName);
}

// The dresser for a material name, falling back to flat (as avatar.js does).
export function dressFor(material) {
  return dressers[material] || dressers.flat;
}
