// Bot avatars in the browser: a port of the rune-bots renderer (context/bots/avatar.js, motion.js, frame.js,
// oba_rigs.js and the rigs) to dependency-free ES modules. No Rune services here: the Images service does not exist
// in a browser, so only the pure SVG string path is kept and each frame is drawn inline.
//
// Geometry and motion: Open Bot Avatar v0.5.2, Dominik Scholz, MIT.

import { ORDER, defaultColor, rig } from "./avatar/rigs.mjs";
import { pose as motionPose } from "./avatar/motion.mjs";
import { svg as frameSvg } from "./avatar/frame.mjs";
import { MATERIALS, dressFor } from "./avatar/dress.mjs";
import Plush from "./avatar/plush.mjs";

// The poses the rune-call page asks for, mapped to the states the rigs animate. The rigs have no mouth, so speaking
// uses `working`: its quick beat, squint and darting gaze read as talk, and its work turn (a head swing every few
// seconds) reads as a gesture. Listening holds the `waiting` pose: head tilted, eyes half closed, gaze to the side.
const POSE_STATES = {
  idle: "idle",
  listening: "waiting",
  thinking: "thinking",
  speaking: "working",
};

// Linux (WebKitGTK) pays more per SVG frame: 8 fps there, 12 elsewhere.
const FPS = typeof navigator !== "undefined" && /Linux/.test(navigator.userAgent || "") && !/Android/.test(navigator.userAgent || "") ? 8 : 12;
const FRAME_MS = 1000 / FPS;
const DEFAULT_SIZE = 256;

export const AVATARS = ORDER;
export { MATERIALS, POSE_STATES };

// A fresh id prefix per frame: an inline SVG shares the page's id namespace, so two avatars on one page would
// otherwise paint each other's paths.
let drawn = 0;

function stateOf(pose) {
  return POSE_STATES[pose] || "idle";
}

function secondsOf(time) {
  return typeof time === "number" && Number.isFinite(time) ? time : 0;
}

function sizeOf(size) {
  return typeof size === "number" && size > 0 ? size : DEFAULT_SIZE;
}

function colorOf(color, theRig) {
  return typeof color === "string" && color.trim() !== "" ? color.trim() : defaultColor(theRig.id);
}

function hidden() {
  return typeof document !== "undefined" && document.hidden === true;
}

/**
 * One frame of a bot avatar as an SVG string.
 * @param {{ avatarId?: string, material?: string, color?: string }} bot
 * @param {{ size?: number, pose?: "idle"|"listening"|"thinking"|"speaking", time?: number }} [options]
 * @returns {string} an <svg …> element as markup
 */
export function renderBotAvatar({ avatarId, material, color } = {}, { size = DEFAULT_SIZE, pose = "idle", time = 0 } = {}) {
  const theRig = rig(avatarId);
  const t = secondsOf(time);
  const thePose = motionPose({ seed: theRig.seed, time: t, state: stateOf(pose), mood: "neutral", age: t });
  const ink = colorOf(color, theRig);
  // "fuzzy" is a material of older versions that Plush replaced.
  if ((material === "plush" || material === "fuzzy") && /^#[0-9a-f]{6}$/i.test(ink)) {
    return Plush.svg(theRig, thePose, t, sizeOf(size), ink);
  }
  drawn += 1;
  return frameSvg(theRig, thePose, t, sizeOf(size), ink, dressFor(material), "av" + String(drawn) + "_");
}

/**
 * Draw a bot avatar inside `el` and keep it moving at ~12 fps (paused while the tab is hidden).
 * @param {HTMLElement} el
 * @param {{ avatarId?: string, material?: string, color?: string }} bot
 * @param {{ size?: number, animate?: boolean }} [options]
 * @returns {{ setPose(pose: "idle"|"listening"|"thinking"|"speaking"): void, destroy(): void }}
 */
export function mountAvatar(el, bot, { size = DEFAULT_SIZE, animate = true } = {}) {
  if (!el || typeof el !== "object") {
    return { setPose() {}, destroy() {} };
  }
  const box = sizeOf(size);
  const canAnimate = animate === true && typeof requestAnimationFrame === "function";
  let pose = "idle";
  let time = 0;
  let raf = 0;
  let last = 0;
  let started = false;
  let alive = true;

  // Like rune-bots, each frame is shown as a data: image, not inline SVG: filters render as they do
  // in Rune, and ids can't clash with the page.
  const img = document.createElement("img");
  img.alt = "";
  img.width = box;
  img.height = box;
  img.decoding = "sync";
  img.draggable = false;
  img.style.display = "block";
  el.textContent = "";
  el.append(img);
  const draw = () => {
    if (!alive) {
      return;
    }
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(renderBotAvatar(bot, { size: box, pose, time }));
  };

  const tick = (now) => {
    if (!alive) {
      return;
    }
    raf = requestAnimationFrame(tick);
    if (!started) {
      started = true;
      last = now;
      return;
    }
    if (hidden()) {
      last = now; // paused: no time passes, so the bot does not jump when the tab comes back
      return;
    }
    const elapsed = now - last;
    if (elapsed < FRAME_MS) {
      return;
    }
    const steps = Math.min(4, Math.floor(elapsed / FRAME_MS));
    time += steps / FPS;
    last += steps * FRAME_MS;
    draw();
  };

  draw();
  if (canAnimate) {
    raf = requestAnimationFrame(tick);
  }

  return {
    setPose(next) {
      pose = POSE_STATES[next] ? next : "idle";
      draw();
    },
    destroy() {
      alive = false;
      if (raf !== 0 && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(raf);
      }
      raf = 0;
      el.innerHTML = "";
    },
  };
}
