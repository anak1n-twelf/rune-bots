// An animated avatar as a native node: one ui.image whose source is the frame the JS port of Open Bot Avatar draws
// for the bot's state at this moment (avatar.js / frame.js). Icon-only: no text beside it.

const ui = require("@opencode/ui");
const Avatar = require("./avatar");

const S = {};

// Stills built since the last resetPending() that had not landed yet (see panel.js avatarGrid).
let pendingStills = 0;
S.resetPending = () => {
  pendingStills = 0;
};
S.pending = () => pendingStills;

// `args` (see the Luau Args type): key, avatar, material, color, state, size, t, age, blend, gaze, hover, selected,
// onPress, onHover, label, help, pad, still, zoom. `zoom` draws the avatar larger than its box and lets the frame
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
  let image = args.still ? undefined : Avatar.stream(args.avatar, args.material, args.color, input, px, false);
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
      if (!loaded[1]) {
        pendingStills += 1;
      }
    }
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
