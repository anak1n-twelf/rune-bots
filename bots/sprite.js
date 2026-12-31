// An animated avatar as a native node: one ui.image whose source is the frame the JS port of Open Bot Avatar draws
// for the bot's state at this moment (avatar.js / frame.js). Icon-only: no text beside it.

const ui = require("@opencode/ui");
const Avatar = require("./avatar");

const S = {};

// What each memoized subtree drew when it was last built: its image ids, how they stood then, and its animation streams.
/** @type {Map<string, {images: any[], streams: string[], drew: string, turn: number}>} */
const held = new Map();
// Memo keys carry bot ids, so deleted bots leave entries behind; past this the map starts over (one extra build each).
const MAX_HELD = 400;
let gather = null;
let turns = 0;

/** Where each image stands: decoded, failed, or not there (yet, or any more). */
function standing(images) {
  let out = "";
  for (const id of images) {
    const status = Avatar.imageStatus(id);
    out += status === "loaded" ? "1" : status === "failed" ? "x" : "0";
  }
  return out;
}

// `view.Memo` for a subtree with avatars in it. A memo hit reuses the nodes of the last build, so a build that ran
// while an image was decoding, or whose image the host evicted since, would keep an empty box: when an image of that
// build no longer stands as it did then, a new turn makes the version another one. It also tells avatar.js which animated
// sprites are on screen. `key` must be unique across every surface, so it starts with the surface's name.
S.memo = function memo(view, key, version, build) {
  const last = held.get(key);
  const turn = last !== undefined && standing(last.images) === last.drew ? last.turn : (turns += 1);
  if (last !== undefined) {
    for (const streamKey of last.streams) {
      Avatar.touch(streamKey);
    }
  }
  const node = view.Memo(key, version + "|" + String(turn), () => {
    const outer = gather;
    const mine = { images: [], streams: [], drew: "", turn };
    gather = mine;
    try {
      return build();
    } finally {
      gather = outer;
      if (held.size >= MAX_HELD) {
        held.clear();
      }
      mine.drew = standing(mine.images);
      held.set(key, mine);
    }
  });
  // A memo inside another: the outer one shows these images too.
  const own = gather !== null ? held.get(key) : undefined;
  if (own !== undefined) {
    gather.images.push(...own.images);
    gather.streams.push(...own.streams);
  }
  return node;
};

// A still image by its data URL, or null without the image service. Loaded here, a memo around it follows it as it does
// the avatars'.
S.still = function still(src) {
  const loaded = Avatar.loadStill(src);
  if (loaded === null) {
    return null;
  }
  if (gather !== null) {
    gather.images.push(loaded[0]);
  }
  return loaded[0];
};

// `args` (see the Luau Args type): key, avatar, material, color, state, mood, size, t, age, blend, gaze, hover, selected,
// onPress, onHover, label, help, pad, still, owner, rank, zoom. `owner` names an animated sprite (surface and bot, avatar.js
// stream) and `rank` says how soon it moves when there are many (Avatar.RANK; without it, among the first). `zoom` draws the avatar larger than its box and lets the frame
// clip the transparent margin around it: keep it at or under 1.2 so no pose or mark is cut.
function node(args) {
  const pad = args.pad ?? 3;
  const box = args.size + pad * 2;
  const draw = args.zoom !== undefined && args.zoom !== null ? Math.max(1, Math.floor(args.size * args.zoom + 0.5)) : args.size;
  const gaze = args.gaze ?? (args.hover ? { x: 0, y: 0.1, weight: 1 } : undefined);
  const px = Math.ceil(draw * 2);
  const input = {
    seed: 0,
    time: args.still ? 0 : args.t,
    state: args.state,
    mood: args.mood,
    age: args.age,
    gaze,
    blend: args.blend,
  };
  // Stills go through Avatar.frame as a data URL: the host stores those source-keyed (deduped by content hash)
  // on a separate budget, outside the per-plugin VM image cap that evicts FromSvg ids beyond 32 live images.
  // Animated sprites keep the decoded-id stream, where a shown frame can serve while the next one decodes.
  let src = args.still
    ? Avatar.frame(args.avatar, args.material, args.color, input, px)
    : undefined;
  let image = args.still ? undefined : Avatar.stream(args.avatar, args.material, args.color, input, px, args.owner, args.rank);
  if (!args.still && gather !== null) {
    gather.streams.push(Avatar.streamKey(args.owner, args.avatar, args.material, args.color, px));
  }
  if (!args.still && (image === undefined || image === null)) {
    // No animated frame has landed yet for this avatar (just picked, or the first render): show its still pose
    // rather than an empty box until the stream catches up.
    src = Avatar.frame(args.avatar, args.material, args.color, { seed: 0, time: 0, state: args.state, age: 0 }, px);
  }
  if (src !== undefined && src !== null) {
    const loaded = Avatar.loadStill(src);
    if (loaded !== null) {
      image = loaded[0];
      src = undefined;
    }
  }
  if (gather !== null && image !== undefined && image !== null) {
    gather.images.push(image);
  }
  return ui.frame({
    key: args.key,
    w: box,
    h: box,
    center: true,
    clip: args.zoom !== undefined && args.zoom !== null,
    radius: 8,
    fill: args.selected ? "surface-3" : undefined,
    selected: args.selected ? true : undefined,
    border: args.selected ? "border-strong" : undefined,
    borderWidth: args.selected ? 2 : undefined,
    hover: args.onPress ? "surface-hover" : undefined,
    press: args.onPress ? "surface-press" : undefined,
    role: args.onPress ? "button" : undefined,
    focusable: args.onPress ? true : undefined,
    onPress: args.onPress,
    onHover: args.onHover,
    label: args.label,
    help: args.help,
  }, [
    src !== undefined && src !== null
      ? ui.image({ key: "body", src, w: draw, h: draw, label: args.label })
      : image !== undefined && image !== null
        ? ui.image({ key: "body", image, w: draw, h: draw, label: args.label })
        : ui.box({ key: "body", w: draw, h: draw }),
  ]);
}

S.node = node;

module.exports = S;
