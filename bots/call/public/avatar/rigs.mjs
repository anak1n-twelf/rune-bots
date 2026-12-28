// Rig registry for the browser avatar renderer: the same ids, names, colors and geometry as rune-bots
// (Open Bot Avatar v0.5.2 rigs by Dominik Scholz, MIT). Each rig is its own module so a page can cache them.
import controller from "./rigs/controller.mjs";
import barbell from "./rigs/barbell.mjs";
import mug from "./rigs/mug.mjs";
import lightbulb from "./rigs/lightbulb.mjs";
import chat from "./rigs/chat.mjs";
import sprout from "./rigs/sprout.mjs";
import wateringCan from "./rigs/watering-can.mjs";
import book from "./rigs/book.mjs";
import brain from "./rigs/brain.mjs";
import bull from "./rigs/bull.mjs";
import bunny from "./rigs/bunny.mjs";
import camera from "./rigs/camera.mjs";
import cat from "./rigs/cat.mjs";
import cloud from "./rigs/cloud.mjs";
import egg from "./rigs/egg.mjs";
import ghost from "./rigs/ghost.mjs";
import magnifier from "./rigs/magnifier.mjs";
import paintBrush from "./rigs/paint-brush.mjs";
import palette from "./rigs/palette.mjs";
import rocket from "./rigs/rocket.mjs";
import shield from "./rigs/shield.mjs";
import star from "./rigs/star.mjs";
import witchHat from "./rigs/witch-hat.mjs";

// The order of oba_rigs.js: the picker shows avatars in this order.
export const ORDER = [
  "controller", "barbell", "mug", "lightbulb", "chat", "sprout", "watering-can", "book", "brain", "bull", "bunny",
  "camera", "cat", "cloud", "egg", "ghost", "magnifier", "paint-brush", "palette", "rocket", "shield", "star",
  "witch-hat",
];

export const RIGS = {
  "controller": controller,
  "barbell": barbell,
  "mug": mug,
  "lightbulb": lightbulb,
  "chat": chat,
  "sprout": sprout,
  "watering-can": wateringCan,
  "book": book,
  "brain": brain,
  "bull": bull,
  "bunny": bunny,
  "camera": camera,
  "cat": cat,
  "cloud": cloud,
  "egg": egg,
  "ghost": ghost,
  "magnifier": magnifier,
  "paint-brush": paintBrush,
  "palette": palette,
  "rocket": rocket,
  "shield": shield,
  "star": star,
  "witch-hat": witchHat,
};

// The rig of an avatar id, or the cat (as avatar.js does for an id it does not know).
export function rig(avatarId) {
  const found = typeof avatarId === "string" ? RIGS[avatarId] : undefined;
  return found || RIGS.cat;
}

export function defaultColor(avatarId) {
  return rig(avatarId).color;
}

