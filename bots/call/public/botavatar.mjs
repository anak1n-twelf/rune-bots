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
  if (material === "plush" && /^#[0-9a-f]{6}$/i.test(ink)) {
    return Plush.svg(theRig, thePose, t, sizeOf(size), ink);
  }
  drawn += 1;
  return frameSvg(theRig, thePose, t, sizeOf(size), ink, dressFor(material), "av" + String(drawn) + "_");
}

// Every live frame used to be a fresh 50–90 KB SVG turned into a data: URL, 12 times a second: the browser parsed,
// filtered and cached each one, so the renderer gained ~120 MB within a minute and spent most of its CPU there.
// Now each pose is drawn once, as a short loop (LOOP_S seconds) into one canvas strip, and then played back and
// forth from that strip. Back and forth means no seam: the motion simply reverses. Memory is fixed (one strip of
// LOOP_S * FPS frames per pose used) and, once the strip is full, a frame is one drawImage.
const LOOP_S = 3;

function loadSvg(markup) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
    const img = new Image();
    img.decoding = "async";
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("svg frame failed")); };
    img.src = url;
  });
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
  let alive = true;
  el.textContent = "";

  // Still avatars (the bot list): one data: image, as before. Each fibre filter renders right only in its own
  // document (inline, it blew out to white), and ids can't clash with the page.
  if (!canAnimate) {
    const img = document.createElement("img");
    img.alt = "";
    img.width = box;
    img.height = box;
    img.decoding = "async";
    img.draggable = false;
    img.style.display = "block";
    let pose = "idle";
    const draw = () => { if (alive) img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(renderBotAvatar(bot, { size: box, pose, time: 0 })); };
    el.append(img);
    draw();
    return {
      setPose(next) { pose = POSE_STATES[next] ? next : "idle"; draw(); },
      destroy() { alive = false; el.innerHTML = ""; },
    };
  }

  const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
  const px = Math.max(1, Math.round(box * dpr));
  const frames = Math.max(2, Math.round(LOOP_S * FPS));
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  canvas.style.width = box + "px";
  canvas.style.height = box + "px";
  canvas.style.display = "block";
  el.append(canvas);
  const g = canvas.getContext("2d");

  const strips = new Map(); // pose -> { canvas, ready: Uint8Array, filling: boolean }
  let pose = "idle";
  let step = 0; // position on the back-and-forth path, 0 … 2 * (frames - 1) - 1
  let raf = 0;
  let last = 0;
  let started = false;
  let shown = -1;

  const stripOf = (p) => {
    let s = strips.get(p);
    if (!s) {
      const c = document.createElement("canvas");
      c.width = px * frames;
      c.height = px;
      s = { canvas: c, ready: new Uint8Array(frames), busy: false };
      strips.set(p, s);
    }
    return s;
  };

  // Draws one missing frame of the strip (the one asked for first), then returns; called again from the next tick.
  const fill = (s, p, want) => {
    if (s.busy || !alive) return;
    let i = want;
    if (s.ready[i]) {
      i = s.ready.indexOf(0);
      if (i < 0) return;
    }
    s.busy = true;
    loadSvg(renderBotAvatar(bot, { size: box, pose: p, time: i / FPS }))
      .then((img) => {
        if (!alive) return;
        const sg = s.canvas.getContext("2d");
        sg.clearRect(i * px, 0, px, px);
        sg.drawImage(img, i * px, 0, px, px);
        s.ready[i] = 1;
      })
      .catch(() => {})
      .finally(() => { s.busy = false; });
  };

  const frameAt = (k) => (k < frames ? k : 2 * (frames - 1) - k);

  const paint = () => {
    const s = stripOf(pose);
    const want = frameAt(step);
    let i = want;
    if (!s.ready[i]) {
      // Not drawn yet: keep the nearest frame already in the strip so the bot never blanks, and draw the missing one.
      fill(s, pose, want);
      i = -1;
      for (let d = 1; d < frames && i < 0; d++) {
        if (want - d >= 0 && s.ready[want - d]) i = want - d;
        else if (want + d < frames && s.ready[want + d]) i = want + d;
      }
      if (i < 0) return;
    } else if (s.ready.indexOf(0) >= 0) {
      fill(s, pose, want); // fill the rest of the loop in the background, one frame per tick
    }
    if (i === shown) return;
    g.clearRect(0, 0, px, px);
    g.drawImage(s.canvas, i * px, 0, px, px, 0, 0, px, px);
    shown = i;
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
    step = (step + steps) % (2 * (frames - 1));
    last += steps * FRAME_MS;
    paint();
  };

  paint();
  raf = requestAnimationFrame(tick);

  return {
    setPose(next) {
      const p = POSE_STATES[next] ? next : "idle";
      if (p === pose) return;
      pose = p;
      shown = -1;
      paint();
    },
    destroy() {
      alive = false;
      if (raf !== 0 && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(raf);
      }
      raf = 0;
      for (const s of strips.values()) { s.canvas.width = 0; s.canvas.height = 0; }
      strips.clear();
      canvas.width = 0;
      canvas.height = 0;
      el.innerHTML = "";
    },
  };
}
