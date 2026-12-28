const Utf8 = require("./utf8");
// The Bots UI: the icon-only animated bots in the left sidebar, the new-bot dialog and the settings page.
// The per-bot settings panel is panel.js. Chat lives in the main OpenCode session view (Layout:OpenSession).
//
// The host draws every surface again after any code of the plugin runs, so each one is a memo (Sprite.memo) whose version
// carries all it reads: `deps.version()` (records, prefs, view state, bot states, language, theme and models), the
// animation frame where an avatar moves, and the text fields in it. A memo keeps the handlers of the build that made it:
// they pass a bot on by id or let init.js look its record up again.
//
// `view.Handler(fn)` is an identity helper in the Rune typings (plain functions may be passed directly), so the
// handlers here are plain functions. The `view` object is still passed through to the panel helpers.

const ui = require("@opencode/ui");
const Model = require("./model");
const Sprite = require("./sprite");
const Radar = require("./radar");
const Avatar = require("./avatar");
const Bloub = require("./bloub");
const Panel = require("./panel");
const Workspace = require("./workspace");
const Lists = require("./lists")({
  deps: () => deps,
  preview: () => preview,
  tile: (view, bot, size, order, master, resting) => (resting ? restingTile : botTile)(view, bot, size, order, master, true),
  act: (fn) => act(fn),
  needsYou: (state) => needsYou(state),
  isBusy: (state) => isBusy(state),
});

const V = {};

let deps = null;

const HEAD = Object.freeze({ w: "full", h: 52, px: 12, gap: 10, align: "center" });
const ROOT = Object.freeze({ grow: 1, h: "full", minH: 0 });

// Icon-only tiles: the avatar is the whole target, so it runs larger than a normal sidebar icon. The numbers are the
// avatar's own size; the tile adds a 2-point pad for the pointer's sake (the tile has no plate of its own).
const SIZES = { small: 32, medium: 48, large: 60 };

const draft = { avatar: "cat", material: "solid", color: "#f8a01c", model: "", permission: "ask", base: "build", busy: false };
let draftEditors = null; // { name, description, instructions } editors, created on first render
let rootEditor = null;
let rootEditorSavedRoot = null;
let remoteUrlEditor = null;
let remoteTokenEditor = null;
let remoteTokenSaved = "";

// Host clock for the animation time (the Luau used os.clock()).
function clockNow() {
  return Utf8.clock();
}

// The version of the text fields a memo holds: a field in it shows and takes text only while this is part of its version.
function editorsVersion(editors) {
  return editors.map((editor) => (editor != null && typeof editor.Version === "function" ? editor.Version() : "")).join(",");
}

function compareValues(x, y) {
  return x < y ? -1 : x > y ? 1 : 0;
}

function folderPicker() {
  let workspace;
  try {
    workspace = deps.ctx.GetService("Workspace");
  } catch (e) {
    return false;
  }
  if (workspace == null) {
    return false;
  }
  return typeof workspace.PickDirectoryAsync === "function";
}

// The order the sidebar and the fleet list read in: the main bot first, then the ones used most recently, then
// oldest first. A capped section hides the tail, so what it hides has to be what the user is least likely to want;
// "newest last" would hide a bot the moment it is created.
let sorted = { version: null, list: [] };
function sortedBots() {
  // Asked for on every frame of the sidebar, and it only moves with the records and the prefs.
  const version = String(deps.changed.Version()) + "|" + deps.dataVersion();
  if (sorted.version !== version) {
    sorted = { version, list: sortBots() };
  }
  return sorted.list.slice();
}

function sortBots() {
  const list = [];
  // getBots() is a map keyed by bot id (Luau pairs), not an array.
  for (const bot of Object.values(deps.getBots() ?? {})) {
    list.push(bot);
  }
  const recent = Model.toList(deps.getPrefs().recent);
  // A recency list is a small array; a bot that never opened ranks after every one that did.
  const rank = (id) => {
    const at = recent.indexOf(id);
    return at < 0 ? recent.length : at;
  };
  list.sort((a, b) => {
    const aMain = deps.isMain(a) ? 0 : 1;
    const bMain = deps.isMain(b) ? 0 : 1;
    if (aMain !== bMain) {
      return aMain - bMain;
    }
    const aRank = rank(a.id);
    const bRank = rank(b.id);
    if (aRank !== bRank) {
      return aRank - bRank;
    }
    const aAt = a.createdAt ?? 0;
    const bAt = b.createdAt ?? 0;
    if (aAt !== bAt) {
      return compareValues(aAt, bAt);
    }
    const aName = a.name ?? a.id ?? "";
    const bName = b.name ?? b.id ?? "";
    if (aName !== bName) {
      return compareValues(aName, bName);
    }
    return compareValues(a.id ?? "", b.id ?? "");
  });
  return list;
}

// Older or hand-edited records may lack the look fields: fall back to the same rig and palette the new-bot dialog uses.
// Returns [avatarId, color].
function avatarAndColor(bot) {
  const avatarId = bot.avatarId ?? "cat";
  return [avatarId, bot.color ?? Avatar.defaultColor(avatarId)];
}

// One bot: the animated avatar and nothing else (name in the tooltip). A grid of hover cells over it lets the eyes
// follow the pointer, since Rune reports only enter and leave. The grid reaches past the tile (a negative pin, no layout
// space) so the bot notices the pointer in the space around it, not only on its own pixels. Press opens its session.
const CELLS_X = [-1, -0.5, 0, 0.5, 1];
const CELLS_Y = [-1, 0, 1];

function hoverCells(botId) {
  const rows = [];
  for (const gy of CELLS_Y) {
    const cells = [];
    for (const gx of CELLS_X) {
      cells.push(ui.box({
        key: String(gx) + ":" + String(gy),
        grow: 1,
        h: "full",
        onHover: (event) => {
          if (event.entered) {
            // Looking down tips the view below the body, where the stacked slices show their backs: keep it shallow.
            deps.setHover(botId, gx, gy > 0 ? 0.3 : gy * 0.8);
          } else {
            deps.clearHover(botId);
          }
        },
      }));
    }
    rows.push(ui.row({ key: "r" + String(gy), grow: 1, w: "full" }, cells));
  }
  return ui.col({ key: "cells", pin: { left: 0, right: 0, top: 0, bottom: 0 } }, rows);
}

// `passive` is the face inside a named row (lists.js): the row takes the press, the focus and the tooltip.
function botTile(view, bot, size, order, master, passive) {
  if (preview) {
    return stillTile(bot, size, master);
  }
  const [state, age, blend] = deps.animation(bot);
  const [avatarId, color] = avatarAndColor(bot);
  const material = bot.material ?? "solid";
  const gaze = deps.gazeFor(bot, order);
  const follow = deps.getPrefs().followPointer !== false;
  const version = [
    bot.name, avatarId, material, color, state,
    gaze ? gaze.x.toFixed(2) + "," + gaze.y.toFixed(2) + "," + gaze.weight.toFixed(1) : "-",
    size, master === true, passive === true, follow, deps.envVersion(), deps.animVersion(),
  ].join("|");
  return Sprite.memo(view, "tile:" + bot.id, version, () => botTileBody(view, bot, size, order, master, state, age, blend, gaze, follow, passive === true));
}

function botTileBody(view, bot, size, order, master, state, age, blend, gaze, follow, passive) {
  const press = () => {
    deps.pressBot(bot);
  };
  const [avatarId, color] = avatarAndColor(bot);
  const sprite = Sprite.node({
    key: "sprite",
    owner: "side:" + bot.id,
    avatar: avatarId,
    material: bot.material ?? "solid",
    color,
    state,
    age,
    blend,
    gaze,
    size,
    t: clockNow(),
    pad: 2,
    // Fill the tile with the art: the drawing floats in a margin of its own inside the SVG, which reads as empty
    // space under the bot. Drawing 1.1x and clipping that margin fixes it without touching a pose.
    zoom: 1.1,
    label: bot.name,
  });
  const children = [sprite];
  // The avatar's own working pose is intentionally subtle: OpenCode's activity spinner makes busy visible at sidebar
  // sizes without changing the vendored Open Bot Avatar motion.
  if (state === "thinking" || state === "working") {
    const spinner = size >= 60 ? 18 : size < 28 ? 10 : size <= 32 ? 12 : 16;
    children.push(Radar.node({ key: "busy", pin: { bottom: 0, right: 0 }, help: deps.t("status." + state) }, spinner, clockNow()));
  }
  if (follow) {
    children.push(view.Memo("cells:" + bot.id, "", () => hoverCells(bot.id)));
  }
  // The master bot carries a small star at the tile's top-right, the one mark the sidebar adds. It is pinned (it takes
  // no layout space) and repeats the tile's press, so the corner is still part of the bot.
  if (master) {
    const badge = size >= 60 ? 14 : size <= 32 ? 10 : 12;
    children.push(ui.box({
      key: "master",
      pin: { top: 0, right: 0 },
      w: badge,
      h: badge,
      align: "center",
      justify: "center",
      onPress: passive ? undefined : press,
      help: deps.t("team.main"),
      label: deps.t("team.main"),
    }, [ui.icon("star", { size: badge - 3, color: "text-strong" })]));
  }
  // No fill, no border and no hover plate: the avatar itself is the row and floats on the sidebar. The pointer's
  // feedback is the gaze (the eyes follow it) and the tooltip.
  // Fixed to the sprite's own box: the hover grid reaches past it (a negative pin), and an auto-sized frame would
  // grow to the grid and leave a hole in the row around each bot.
  const box = size + 4;
  return ui.frame({
    key: bot.id,
    w: box,
    h: box,
    help: passive ? undefined : bot.name,
    label: bot.name,
    role: passive ? undefined : "button",
    focusable: !passive,
    onPress: passive ? undefined : press,
    onHover: passive ? undefined : (event) => {
      if (!event.entered) {
        deps.setHover(null);
      } else if (!follow) {
        deps.setHover(bot.id, 0, 0);
      }
    },
  }, children);
}

// A face in a list of names: a still picture while its bot rests, the live tile when it works, waits, has just finished
// or the pointer is on its row. A long list animated whole would go past the images Rune keeps alive for a plugin.
// It would also cost a frame per bot, all the time.
function restingTile(view, bot, size, order, master) {
  if (preview) {
    return stillTile(bot, size, master);
  }
  const [state, , blend] = deps.animation(bot);
  if (state !== "idle" || blend != null || deps.hovered() === bot.id) {
    return botTile(view, bot, size, order, master, true);
  }
  const [avatarId, color] = avatarAndColor(bot);
  const version = [bot.name, avatarId, bot.material, color, size, master === true, deps.envVersion()].join("|");
  return Sprite.memo(view, "rest:" + bot.id, version, () => stillTile(bot, size, master));
}

/** A tile for the Settings preview: the same box and star, a still avatar, and nothing to press or hover. */
function stillTile(bot, size, master) {
  const [avatarId, color] = avatarAndColor(bot);
  const children = [
    Sprite.node({ key: "sprite", avatar: avatarId, material: bot.material ?? "solid", color, state: "idle", age: 0, size, t: 0, still: true, pad: 2, zoom: 1.1, label: bot.name }),
  ];
  if (master) {
    const badge = size >= 60 ? 14 : size <= 32 ? 10 : 12;
    children.push(ui.box({ key: "master", pin: { top: 0, right: 0 }, w: badge, h: badge, align: "center", justify: "center" }, [
      ui.icon("star", { size: badge - 3, color: "text-strong" }),
    ]));
  }
  return ui.frame({ key: bot.id, w: size + 4, h: size + 4, help: bot.name, label: bot.name }, children);
}

function sidebar(view, _props) {
  return Sprite.memo(view, "sidebar", [deps.version(), deps.animVersion(), deps.routedSession() ?? ""].join("|"), () => sidebarBody(view));
}

// The eyes follow the pointer across the whole bots section, not only on a tile: one grid behind everything,
// pinned to the section (it takes no room of its own), so the spaces around and between the bots count too.
function bandCells() {
  const bandRows = [];
  for (const gy of CELLS_Y) {
    const cells = [];
    for (const gx of CELLS_X) {
      const key = "b" + String(gx) + ":" + String(gy);
      cells.push(ui.box({
        key,
        grow: 1,
        h: "full",
        onHover: (event) => {
          if (event.entered) {
            deps.setBand(gx, gy > 0 ? 0.3 : gy * 0.7, key);
          } else {
            deps.setBand(null, null, key);
          }
        },
      }));
    }
    bandRows.push(ui.row({ key: "br" + String(gy), grow: 1, w: "full" }, cells));
  }
  return ui.col({ key: "band", pin: { left: 0, right: 0, top: 0, bottom: 0 } }, bandRows);
}

function sidebarBody(view) {
  const list = sortedBots();
  const prefs = deps.getPrefs();
  const size = SIZES[prefs.sidebarSize ?? "medium"] ?? SIZES.medium;
  const gap = size >= 60 ? 6 : 4;
  const dialog = deps.ctx.GetService("Dialog");
  const order = [];
  for (const bot of list) {
    order.push(bot.id);
  }
  const tiles = [];
  // A fleet with no explicit main (or freshly recreated bots) still has a face for the role: the oldest bot wears
  // the star until the Team tab names another one.
  const mainId = prefs.mainBot;
  const fallbackMain = mainId == null && list.length > 0 ? list[0].id : null;
  if (list.length === 0) {
    tiles.push(ui.button({
      key: "add",
      icon: "plus",
      text: deps.t("sidebar.add"),
      variant: "ghost",
      onPress: () => {
        dialog.Open("new");
      },
    }));
  }
  const layout = LAYOUTS.includes(prefs.sidebarLayout) ? prefs.sidebarLayout : DEFAULT_LAYOUT;
  const body = list.length === 0
    ? [ui.row({ key: "strip", w: "full", gap: 4, px: 6, pt: 2, align: "center" }, tiles)]
    : layoutBody(view, list, layout, size, gap, order, fallbackMain);
  return ui.col({ key: "bots", w: "full", gap: 0 }, [
    prefs.followPointer !== false
      ? view.Memo("band", "", bandCells)
      : ui.box({ key: "band", w: 0, h: 0 }),
    ui.text(deps.t("sidebar.title"), { key: "title", size: 11, weight: "semibold", color: "text-weaker", px: 10, pt: 4 }),
    ...body,
  ]);
}

// Compact strip above the composer when the active session is a bot's chat (slot composer.before, contract 1.22).
// props.draft is ignored on purpose: a draft composer has no sessionId, so the strip renders nothing there. Only a
// session owned by a bot in the store shows the face, name, live state and the panel/call actions.
function composerBefore(view, props) {
  const version = deps.version();
  if (!Model.composerBotVisible(deps.getPrefs())) {
    return undefined;
  }
  const sessionId = props != null && typeof props.sessionId === "string" ? props.sessionId : "";
  if (sessionId === "") {
    return undefined;
  }
  const bot = Model.botForSession(deps.getBots(), sessionId);
  if (bot == null) {
    return undefined;
  }
  return Sprite.memo(view, "composer:" + sessionId, version, () => composerStrip(bot));
}

function composerStrip(bot) {
  const state = deps.statusOf(bot);
  const [avatarId, color] = avatarAndColor(bot);
  const buttons = [
    ui.button({
      key: "panel",
      text: deps.t("composer.bot.panel"),
      icon: "brain",
      variant: "ghost",
      size: "small",
      onPress: () => {
        if (typeof deps.openBotPanel === "function") {
          deps.openBotPanel(bot);
        }
      },
    }),
  ];
  if (typeof deps.askCall === "function") {
    buttons.push(ui.button({
      key: "call",
      text: deps.t("composer.bot.call"),
      icon: "phone-call",
      variant: "ghost",
      size: "small",
      onPress: () => {
        if (typeof deps.startCall === "function") {
          deps.startCall(bot);
        } else {
          deps.askCall(bot);
        }
      },
    }));
  }
  return ui.row({
    key: "bot-strip-" + bot.id,
    w: "full",
    gap: 8,
    px: 10,
    py: 4,
    align: "center",
    fill: "surface-1",
    border: "border-weak",
    radius: 8,
  }, [
    ui.row({ key: "who", grow: 1, minW: 0, gap: 6, align: "center" }, [
      Sprite.node({
        key: "face",
        avatar: avatarId,
        material: bot.material ?? "solid",
        color,
        state,
        age: 0,
        size: 24,
        t: 0,
        still: true,
        label: bot.name,
      }),
      ui.text(bot.name, { key: "name", size: 12, weight: "semibold", color: "text-strong", noWrap: true, truncate: true }),
      ui.text(deps.t("status." + state), { key: "state", size: 11, color: "text-weaker", noWrap: true }),
    ]),
    ...buttons,
  ]);
}

/** The bots section's rows for one layout. Shared by the sidebar and by the preview in Settings (`preview` set). */
function layoutBody(view, list, layout, size, gap, order, fallbackMain) {
  const isMaster = (bot) => (!preview && deps.isMain(bot)) || (fallbackMain !== null && bot.id === fallbackMain);
  const isPinned = (bot) => bot.pinned === true;
  const openFleet = act(() => {
    deps.ctx.GetService("Dialog").Open("fleet");
  });
  const allChip = () => ui.iconButton({
    key: "all",
    icon: "chevron-right",
    label: deps.t("fleet.title"),
    help: deps.t("fleet.title"),
    variant: "ghost",
    size: "small",
    onPress: openFleet,
  });
  // Every layout keeps exactly one way into All bots (the chevron, or the grid's last cell), whatever is pinned: that
  // list is where bots are unpinned and created.
  if (Lists.ids.includes(layout)) {
    return Lists[layout](view, list, size, order, isMaster, isPinned, openFleet);
  } else if (layout === "grid") {
    return gridBody(view, list, size, gap, order, isMaster, isPinned, openFleet);
  } else if (layout === "pack") {
    return packBody(view, list, size, gap, order, isMaster, isPinned, allChip);
  } else if (layout === "teams") {
    return teamsBody(view, list, size, gap, order, isMaster, isPinned, allChip);
  }
  return awakeBody(view, list, size, gap, order, isMaster, isPinned, allChip);
}

// ---------------------------------------------------------------------------------------------------------------------
// The preview in Settings: the chosen layout drawn with the user's bots, topped up with sample ones to a fleet of
// PREVIEW_FLEET so the many-bots behaviour shows. Nothing in it reacts: no press, no hover, no animation, so looking
// at it never opens a chat or makes a session.

const PREVIEW_FLEET = 12;
const PREVIEW_AVATARS = ["ghost", "rocket", "bunny", "brain", "star", "cloud", "mug", "sprout", "shield", "witch_hat", "controller", "cat"];
let preview = false;

/** A handler, or nothing while drawing the preview. */
function act(fn) {
  return preview ? undefined : fn;
}

function previewFleet() {
  const list = sortedBots().slice(0, PREVIEW_FLEET);
  // The star goes to the main bot when it is among those shown, to the first bot otherwise.
  const main = list.find((bot) => deps.isMain(bot)) ?? null;
  // Two samples pinned when the user has pinned none, so the preview shows what a pin does; never the first bot, which
  // already wears the star.
  let pins = list.some((bot) => bot.pinned === true) ? 2 : 0;
  let i = 0;
  while (list.length < PREVIEW_FLEET) {
    const pin = list.length > 0 && pins < 2;
    if (pin) {
      pins += 1;
    }
    list.push({
      id: "preview-" + String(i),
      name: deps.t("settings.preview.sample", { n: i + 1 }),
      avatarId: PREVIEW_AVATARS[i % PREVIEW_AVATARS.length],
      material: "solid",
      description: deps.t("settings.preview.line"),
      // One that waits and one at work, so the layouts that show states have some to show.
      previewState: i === 2 ? "waiting" : i === 3 ? "working" : undefined,
      pinned: pin ? true : undefined,
    });
    i += 1;
  }
  return [list, (main ?? list[0]).id];
}

function layoutPreview(view, layout) {
  const version = [layout, deps.changed.Version(), deps.dataVersion(), deps.envVersion()].join("|");
  return Sprite.memo(view, "settings:preview", version, () => layoutPreviewBody(view, layout));
}

function layoutPreviewBody(view, layout) {
  const prefs = deps.getPrefs();
  const size = SIZES[prefs.sidebarSize ?? "medium"] ?? SIZES.medium;
  const gap = size >= 60 ? 6 : 4;
  const [list, mainId] = previewFleet();
  const order = list.map((bot) => bot.id);
  preview = true;
  let body;
  try {
    body = layoutBody(view, list, layout, size, gap, order, mainId);
  } finally {
    preview = false;
  }
  return ui.col({ key: "preview", w: 232, gap: 0, pb: 8, radius: 10, fill: "surface-2", border: "border-weak" }, [
    ui.text(deps.t("sidebar.title"), { key: "title", size: 11, weight: "semibold", color: "text-weaker", px: 10, pt: 6 }),
    ...body,
  ]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Many bots: the ways to share a narrow sidebar, chosen in Settings (`sidebarLayout`). The ones with names are in lists.js.

// "strip" (one sideways row) was dropped in 0.5.2: it cut bots off at the edge. A saved "strip" falls back to the default.
const LAYOUTS = [...Lists.ids, "awake", "grid", "pack", "teams"];
// The grid: at most GRID_COLS by GRID_ROWS cells of tiles a little smaller than the row's; past that the last cell is a
// "+N" that opens the full list.
const GRID_COLS = 3;
const GRID_ROWS = 3;
// Pinned bots (`bot.pinned`, toggled in the full list or in the bot's panel) are the ones the user wants big: every
// layout shows them at full size, ahead of the rest.
const DEFAULT_LAYOUT = "awake";
// Awake and asleep: how many bots stay full size, and how many sleeping heads the bunk shows before "+N".
const AWAKE = 3;
const BUNK_MAX = 14;
// The pack and the teams: how many faces a closed stack shows.
const STACK_MAX = 4;

// Panel-local state of the sidebar (not persisted): the pack spread out, the teams opened.
let packOpen = false;
const openTeams = {};

function needsYou(state) {
  return state === "waiting" || state === "blocked";
}
function isBusy(state) {
  return state === "thinking" || state === "working";
}

/** A small face: still and dimmed while it sleeps, awake (animated, full opacity) under the pointer or while busy. */
function miniFace(view, bot, mini, order, opts) {
  const hovered = !preview && deps.hovered() === bot.id;
  const [state, age, blend] = preview ? ["idle", 0, undefined] : deps.animation(bot);
  const awake = hovered || isBusy(state) || needsYou(state) || opts.awake === true;
  // Asleep it is a still picture: only its look counts.
  if (!awake && !preview) {
    const [avatarId, color] = avatarAndColor(bot);
    const version = [bot.name, avatarId, bot.material, color, mini, opts.bright === true, deps.envVersion()].join("|");
    return Sprite.memo(view, "mini:" + (opts.keyPrefix ?? "m:") + bot.id, version, () => faceBody(bot, mini, order, opts, state, age, blend, awake));
  }
  return faceBody(bot, mini, order, opts, state, age, blend, awake);
}

function faceBody(bot, mini, order, opts, state, age, blend, awake) {
  const [avatarId, color] = avatarAndColor(bot);
  const children = [
    Sprite.node({
      key: "sprite",
      owner: "mini:" + bot.id,
      avatar: avatarId,
      material: bot.material ?? "solid",
      color,
      state: awake ? state : "idle",
      age: awake ? age : 0,
      blend: awake ? blend : undefined,
      gaze: awake ? deps.gazeFor(bot, order) : undefined,
      size: mini,
      t: awake ? clockNow() : 0,
      still: !awake,
      pad: 1,
      zoom: 1.1,
      label: bot.name,
    }),
  ];
  if (needsYou(state)) {
    children.push(ui.box({ key: "needs", pin: { top: 0, right: 0 }, w: 6, h: 6, radius: 3, fill: "status-warning" }));
  }
  return ui.frame({
    key: (opts.keyPrefix ?? "m:") + bot.id,
    w: mini + 2,
    h: mini + 2,
    opacity: awake || opts.bright === true ? 1 : 0.55,
    help: bot.name,
    label: bot.name,
    pin: opts.pin,
    role: preview ? undefined : "button",
    focusable: !preview,
    onPress: act(() => {
      deps.pressBot(bot);
    }),
    onHover: act((event) => {
      if (event.entered) {
        deps.setHover(bot.id, 0, 0);
      } else {
        deps.setHover(null);
      }
    }),
  }, children);
}

/** Faces overlapped like a hand of cards, the first on top. Pressing the stack runs `onPress`. */
function stack(view, bots, mini, owner, key, help, onPress) {
  const shown = bots.slice(0, STACK_MAX);
  const version = [mini, help, bots.length, deps.envVersion()];
  for (const bot of shown) {
    version.push(bot.id, bot.name, bot.material, ...avatarAndColor(bot));
  }
  return Sprite.memo(view, (preview ? "preview:" : "") + "stack:" + owner, version.join("|"), () => stackBody(bots, shown, mini, key, help, onPress));
}

function stackBody(bots, shown, mini, key, help, onPress) {
  const step = Math.round(mini * 0.7);
  const w = mini + 2 + step * Math.max(0, shown.length - 1);
  const faces = [];
  // The host paints earlier pinned siblings over later ones, so the first face goes first to sit on top.
  for (let i = 0; i < shown.length; i++) {
    const bot = shown[i];
    const [avatarId, color] = avatarAndColor(bot);
    faces.push(ui.box({ key: "f:" + bot.id, pin: { left: i * step, top: 0 }, w: mini + 2, h: mini + 2, radius: (mini + 2) / 2, fill: "surface-1" }, [
      Sprite.node({ key: "sprite", avatar: avatarId, material: bot.material ?? "solid", color, state: "idle", age: 0, size: mini, t: 0, still: true, pad: 1, zoom: 1.1, label: bot.name }),
    ]));
  }
  // A frame, not a box: pinned children sit relative to the nearest frame.
  const parts = [ui.frame({ key: "faces", w, h: mini + 2 }, faces)];
  if (bots.length > shown.length) {
    parts.push(ui.text("+" + String(bots.length - shown.length), { key: "more", size: 11, color: "text-weak", noWrap: true }));
  }
  return ui.row({ key, gap: 4, align: "center", radius: 6, hover: preview ? undefined : "surface-hover", px: 2, role: "button", label: help, help, onPress: act(onPress) }, parts);
}

// Awake and asleep: the main bot, the ones that need you and the ones at work stay full size; the rest sleep in a bunk
// of small still heads that wake under the pointer. Nothing scrolls and the section's height barely moves: a bot that
// starts working climbs out of the bunk on its own.
function awakeBody(view, list, size, gap, order, isMaster, isPinned, allChip) {
  const rank = (bot) => {
    if (isMaster(bot) || isPinned(bot)) {
      return 0;
    }
    const state = preview ? "idle" : deps.statusOf(bot);
    return needsYou(state) ? 1 : isBusy(state) ? 2 : 3;
  };
  const ranked = list.map((bot, index) => ({ bot, index, rank: rank(bot) }));
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  // Pinned bots never sleep, even past AWAKE; the row wraps when they outnumber its width.
  const keep = Math.max(AWAKE, ranked.filter((entry) => entry.rank === 0).length);
  const awake = ranked.slice(0, keep).map((entry) => entry.bot);
  const awakeIds = new Set(awake.map((bot) => bot.id));
  const sleepers = list.filter((bot) => !awakeIds.has(bot.id));
  const awakeTiles = awake.map((bot) => botTile(view, bot, size, order, isMaster(bot)));
  // With nobody asleep (everyone pinned, or a small fleet) the chevron moves up to the end of the awake row.
  if (sleepers.length === 0) {
    awakeTiles.push(allChip());
  }
  const rows = [ui.row({ key: "awake", w: "full", gap, px: 6, pt: 2, wrap: true, align: "center" }, awakeTiles)];
  if (sleepers.length > 0) {
    const mini = size >= 60 ? 22 : size <= 32 ? 16 : 18;
    const heads = sleepers.slice(0, BUNK_MAX).map((bot) => miniFace(view, bot, mini, order, {}));
    if (sleepers.length > BUNK_MAX) {
      heads.push(ui.text("+" + String(sleepers.length - BUNK_MAX), { key: "more", size: 11, color: "text-weak", noWrap: true }));
    }
    rows.push(ui.row({ key: "bunk", w: "full", px: 8, pt: 4, pb: 2, gap: 6, align: "center" }, [
      ui.row({ key: "heads", grow: 1, minW: 0, gap: 3, wrap: true, align: "center" }, heads),
      allChip(),
    ]));
  }
  return rows;
}

// The grid: pinned bots in a full-size row on top, then everyone else in at most GRID_COLS x GRID_ROWS slightly smaller
// cells, in order of use. The last cell always opens All bots: "+N" when bots are left out, a chevron otherwise (also
// when every bot is pinned, so the list that unpins them stays one press away). The section never scrolls and never
// grows past three rows.
function gridBody(view, list, size, gap, order, isMaster, isPinned, openAll) {
  const rows = [];
  const pinned = list.filter(isPinned);
  const loose = list.filter((bot) => !isPinned(bot));
  const pinnedTiles = pinned.map((bot) => botTile(view, bot, size, order, isMaster(bot)));
  const cell = Math.round(size * 0.8);
  const room = GRID_COLS * GRID_ROWS;
  const shown = loose.length >= room ? loose.slice(0, room - 1) : loose;
  const cells = shown.map((bot) => botTile(view, bot, cell, order, isMaster(bot)));
  const more = loose.length - shown.length;
  const help = deps.t("fleet.title");
  cells.push(ui.box({
    key: "more",
    w: cell + 4,
    h: cell + 4,
    radius: 8,
    fill: more > 0 ? (preview ? "surface-1" : "surface-2") : undefined,
    hover: preview ? undefined : "surface-hover",
    align: "center",
    justify: "center",
    role: "button",
    label: help,
    help,
    onPress: openAll,
  }, [more > 0
    ? ui.text("+" + String(more), { key: "n", size: 12, weight: "semibold", color: "text-weak", noWrap: true })
    : ui.icon("chevron-right", { key: "n", size: 16, color: "text-weak" })]));
  // Everyone pinned: the chevron closes the pinned row rather than sitting on a row of its own.
  if (loose.length === 0 && pinned.length > 0) {
    pinnedTiles.push(cells.pop());
  }
  if (pinned.length > 0) {
    rows.push(ui.row({ key: "pinned", w: "full", gap, px: 6, pt: 2, wrap: true, align: "center" }, pinnedTiles));
  }
  for (let i = 0; i < cells.length; i += GRID_COLS) {
    rows.push(ui.row({ key: "grid" + String(i / GRID_COLS), w: "full", gap, px: 6, pt: 2, align: "center" }, cells.slice(i, i + GRID_COLS)));
  }
  return rows;
}

// The pack: the main bot (and any pinned bot) at full size and everyone else in one stack of faces. Pressing the stack
// spreads the pack into a full row (scrolling sideways); the chevron gathers it again.
function packBody(view, list, size, gap, order, isMaster, isPinned, allChip) {
  let leads = list.filter((bot) => isMaster(bot) || isPinned(bot));
  if (leads.length === 0) {
    leads = [list[0]];
  }
  const leadIds = new Set(leads.map((bot) => bot.id));
  const rest = list.filter((bot) => !leadIds.has(bot.id));
  // One lead shares its row with the pack; several (pinned bots) get a wrapped row of their own above it, so the pack
  // is never pushed off the sidebar's edge.
  const rows = [];
  const leadTiles = leads.map((bot) => botTile(view, bot, size, order, isMaster(bot)));
  let strip = leadTiles;
  if (leads.length > 1) {
    // Everyone pinned is the one case with no rest: the chevron into All bots closes this same row, so it must be
    // added before the row is placed. A node can only be placed once, so the row is built here and never rebuilt.
    if (rest.length === 0) {
      leadTiles.push(allChip());
    }
    rows.push(ui.row({ key: "leads", w: "full", gap, px: 6, pt: 2, wrap: true, align: "center" }, leadTiles));
    strip = [];
  }
  if (rest.length > 0) {
    if (packOpen && !preview) {
      strip.push(ui.row({ key: "spread", grow: 1, minW: 0, gap, align: "center", scrollX: true }, rest.map((bot) => botTile(view, bot, size, order, isMaster(bot)))));
      strip.push(ui.iconButton({
        key: "gather",
        icon: "chevron-left",
        label: deps.t("sidebar.pack.close"),
        help: deps.t("sidebar.pack.close"),
        variant: "ghost",
        size: "small",
        onPress: () => {
          packOpen = false;
          deps.changed.Fire();
        },
      }));
    } else {
      const mini = Math.round(size * 0.72);
      strip.push(stack(view, rest, mini, "pack", "pack", deps.t("sidebar.pack.open"), () => {
        packOpen = true;
        deps.changed.Fire();
      }));
      strip.push(ui.spacer());
      strip.push(allChip());
    }
  } else if (leads.length === 1) {
    strip.push(ui.spacer());
    strip.push(allChip());
  }
  if (strip.length > 0) {
    rows.push(ui.row({ key: "strip", w: "full", gap, px: 6, pt: 2, align: "center" }, strip));
  }
  return rows;
}

// Teams: every bot belongs to a leader (its `leader`, set in its panel, or the main bot). Each leader is a row with
// its squad as a small stack; pressing the stack opens the team under it.
function teamsBody(view, list, size, gap, order, isMaster, isPinned, allChip) {
  const byId = {};
  for (const bot of list) {
    byId[bot.id] = bot;
  }
  const master = list.find(isMaster) ?? list[0];
  const leaderIds = new Set([master.id]);
  for (const bot of list) {
    if (typeof bot.leader === "string" && byId[bot.leader] != null && bot.leader !== bot.id) {
      leaderIds.add(bot.leader);
    }
  }
  const teams = {};
  for (const bot of list) {
    if (leaderIds.has(bot.id)) {
      continue;
    }
    const leader = typeof bot.leader === "string" && leaderIds.has(bot.leader) ? bot.leader : master.id;
    (teams[leader] = teams[leader] ?? []).push(bot);
  }
  const mini = size >= 60 ? 24 : size <= 32 ? 16 : 20;
  const rows = [];
  for (const leader of list.filter((bot) => leaderIds.has(bot.id))) {
    // A pinned member stands at full size beside its leader instead of hiding in the squad's stack.
    const members = teams[leader.id] ?? [];
    const squad = members.filter((bot) => !isPinned(bot));
    const open = !preview && openTeams[leader.id] === true && squad.length > 0;
    const parts = [botTile(view, leader, size, order, isMaster(leader))];
    for (const bot of members.filter(isPinned)) {
      parts.push(botTile(view, bot, size, order, isMaster(bot)));
    }
    if (squad.length > 0) {
      const help = deps.t(open ? "sidebar.team.close" : "sidebar.team.open", { name: leader.name });
      const toggle = () => {
        openTeams[leader.id] = !open;
        deps.changed.Fire();
      };
      parts.push(open
        ? ui.iconButton({ key: "close", icon: "chevron-down", label: help, help, variant: "ghost", size: "small", onPress: toggle })
        : stack(view, squad, mini, "team:" + leader.id, "squad", help, toggle));
    }
    // The first team's row ends with the chevron into All bots.
    if (rows.length === 0) {
      parts.push(ui.spacer());
      parts.push(allChip());
    }
    rows.push(ui.row({ key: "lead:" + leader.id, w: "full", gap, px: 6, pt: 2, wrap: true, align: "center" }, parts));
    if (open) {
      rows.push(ui.row({ key: "team:" + leader.id, w: "full", pl: 18, pr: 6, pt: 2, gap: 4, wrap: true, align: "center" },
        squad.map((bot) => miniFace(view, bot, Math.round(size * 0.66), order, { keyPrefix: "t:", bright: true }))));
    }
  }
  return rows;
}

function newDialog(view, _props) {
  if (draftEditors === null) {
    draftEditors = {
      name: deps.ctx.CreateEditor(""),
      description: deps.ctx.CreateEditor(""),
      instructions: deps.ctx.CreateEditor(""),
      agentId: deps.ctx.CreateEditor(""),
    };
  }
  const face = [draft.avatar, draft.material, draft.color, deps.envVersion(), deps.animVersion()].join("|");
  return ui.col({ gap: 12, pad: 18 }, [
    ui.row({ gap: 14, align: "center" }, [
      Sprite.memo(view, "new:face", face, () =>
        Sprite.node({ key: "preview", owner: "new", avatar: draft.avatar, material: draft.material, color: draft.color, state: "idle", age: 0, size: 64, t: clockNow(), pad: 4 })),
      ui.col({ grow: 1, gap: 4 }, [
        ui.text(deps.t("new.title"), { size: 15, weight: "semibold", color: "text-strong" }),
        ui.text(deps.t("new.description"), { size: 12, color: "text-weak", wrap: true }),
      ]),
    ]),
    Sprite.memo(view, "new:form", deps.version() + "|" + editorsVersion(Object.values(draftEditors)), () => newForm(view)),
  ]);
}

function newForm(view) {
  const editors = draftEditors;
  const dialog = deps.ctx.GetService("Dialog");
  const pickAvatar = (id, keepColor) => {
    draft.avatar = id;
    if (!keepColor) {
      draft.color = Avatar.defaultColor(id);
    }
    deps.changed.Fire();
  };
  return ui.col({ key: "form", w: "full", gap: 12 }, [
    ui.field({ key: "name", editor: editors.name, placeholder: deps.t("config.name") }),
    ui.field({ key: "description", editor: editors.description, placeholder: deps.t("config.description") }),
    ui.field({ key: "agentId", editor: editors.agentId, placeholder: deps.t("new.agentId.placeholder") }),
    Panel.multilineField(view, "instructions", editors.instructions, 96, deps.t("config.instructions.placeholder")),
    Panel.avatarGrid(view, "new", draft.avatar, draft.material, draft.color, pickAvatar),
    Panel.materialChips(view, "new", draft.avatar, draft.material, (material) => {
      draft.material = material;
      deps.changed.Fire();
    }, pickAvatar),
    Panel.swatches(view, draft.color, (hex) => {
      draft.color = hex;
      deps.changed.Fire();
    }),
    ui.row({ gap: 8, align: "center" }, [
      ui.text(deps.t("new.base"), { size: 12, color: "text-weak" }),
      ui.select({
        key: "base",
        value: draft.base,
        options: [
          { value: "build", label: deps.t("new.base.build") },
          { value: "plan", label: deps.t("new.base.plan") },
        ],
        onChange: (event) => {
          const previous = draft.base;
          draft.base = event.value ?? "build";
          if (draft.base === "plan") {
            draft.permission = "readonly";
          } else if (previous === "plan" && draft.permission === "readonly") {
            draft.permission = "ask";
          }
          deps.changed.Fire();
        },
      }),
      ui.select({
        key: "model",
        value: draft.model,
        options: Panel.modelOptions(),
        grow: 1,
        onChange: (event) => {
          draft.model = event.value ?? "";
          deps.changed.Fire();
        },
      }),
      ui.select({
        key: "permission",
        value: draft.permission,
        options: Panel.permissionOptions(),
        onChange: (event) => {
          draft.permission = event.value ?? "ask";
          deps.changed.Fire();
        },
      }),
    ]),
    ui.row({ gap: 8, justify: "end" }, [
      ui.button({
        text: draft.busy ? deps.t("new.creating") : deps.t("new.create"),
        variant: "primary",
        loading: draft.busy,
        onPress: async () => {
          const typedName = Model.trim(editors.name.Text());
          const adoptId = Model.trim(editors.agentId.Text());
          const name = typedName !== "" ? typedName : adoptId;
          if (name === "") {
            deps.toast.Show({ title: deps.t("toast.error"), description: deps.t("new.nameRequired"), variant: "error" });
            return;
          }
          if (draft.busy) {
            return;
          }
          draft.busy = true;
          deps.changed.Fire();
          let made = null;
          try {
            made = await deps.createBot({
              name,
              agentId: adoptId !== "" ? adoptId : undefined,
              description: Model.oneLine(editors.description.Text()),
              instructions: Model.trim(editors.instructions.Text()),
              model: draft.model,
              permission: draft.permission,
              base: draft.base,
              avatarId: draft.avatar,
              color: draft.color,
              material: draft.material,
            });
          } catch (e) {
            deps.toast.Show({ title: deps.t("toast.error"), description: e != null && e.message != null ? String(e.message) : String(e), variant: "error" });
          } finally {
            draft.busy = false;
            deps.changed.Fire();
          }
          if (made != null) {
            editors.name.SetText("");
            editors.description.SetText("");
            editors.instructions.SetText("");
            editors.agentId.SetText("");
            dialog.Close();
            deps.openChat(made);
          }
        },
      }),
    ]),
  ]);
}

// The fleet list: every bot, searchable, one press from its chat. The sidebar is an access strip and stays capped, so
// this is where "all of them" lives — and the only path to a bot the strip does not show.
let fleetEditor = null;

function fleet(view, _props) {
  if (fleetEditor === null) {
    fleetEditor = deps.ctx.CreateEditor("");
  }
  return Sprite.memo(view, "fleet", deps.version() + "|" + editorsVersion([fleetEditor]), () => fleetBody(view));
}

// One row of the list. Its version is what it draws, so typing in the search or a bot changing state builds the rows
// concerned only.
function fleetRow(view, bot) {
  const [avatarId, color] = avatarAndColor(bot);
  const version = [bot.name, avatarId, bot.material, color, deps.statusOf(bot), deps.isMain(bot), bot.pinned === true, deps.envVersion()].join("|");
  return Sprite.memo(view, "fleet:" + bot.id, version, () => fleetRowBody(bot));
}

function fleetRowBody(bot) {
  const status = deps.statusOf(bot);
  const [faceAvatar, faceColor] = avatarAndColor(bot);
  const children = [
    Sprite.node({ key: "face", avatar: faceAvatar, material: bot.material ?? "solid", color: faceColor, state: "idle", age: 0, size: 30, t: 0, still: true, label: bot.name }),
    ui.col({ key: "text", grow: 1, gap: 1, minW: 0 }, [
      ui.text(bot.name, { key: "name", size: 13, weight: "medium", color: "text-strong", noWrap: true, truncate: true }),
      ui.text(deps.t("status." + status), { key: "status", size: 11, color: "text-weaker", noWrap: true }),
    ]),
  ];
  if (deps.isMain(bot)) {
    children.push(ui.icon("star", { key: "main", size: 12, color: "text-weak" }));
  }
  // The pin sits beside the row, not inside it: pressing it must not also open the bot's chat. It is a toggle that
  // shows its state: a faint outline pin while loose, a filled, strong, pressed pin while pinned.
  const pinned = bot.pinned === true;
  const pinHelp = deps.t(pinned ? "fleet.unpin" : "fleet.pin");
  const pinButton = ui.iconButton({
    key: "pin",
    icon: pinned ? "pin-filled" : "pin",
    color: pinned ? "text-strong" : "text-weaker",
    pressed: pinned,
    label: pinHelp,
    help: pinHelp,
    variant: "ghost",
    size: "small",
    onPress: () => {
      deps.updateBot(bot.id, { pinned: pinned ? undefined : true });
    },
  });
  return ui.row({ key: bot.id, w: "full", gap: 2, align: "center" }, [ui.row({
    key: "open",
    grow: 1,
    minW: 0,
    h: 44,
    px: 8,
    gap: 10,
    align: "center",
    radius: 8,
    hover: "surface-2",
    role: "button",
    label: bot.name,
    onPress: () => {
      deps.ctx.GetService("Dialog").Close();
      deps.openChat(bot);
    },
  }, children), pinButton]);
}

function fleetBody(view) {
  const query = Model.trim(fleetEditor.Text()).toLowerCase();
  const dialog = deps.ctx.GetService("Dialog");
  const rows = [];
  for (const bot of sortedBots()) {
    const hay = ((bot.name ?? "") + " " + (bot.description ?? "") + " " + (bot.agentId ?? "")).toLowerCase();
    if (query !== "" && hay.indexOf(query) < 0) {
      continue;
    }
    rows.push(fleetRow(view, bot));
  }
  if (rows.length === 0) {
    rows.push(ui.text(deps.t("fleet.empty"), { key: "empty", size: 12, color: "text-weak", px: 2, py: 6 }));
  }
  return ui.col({ key: "fleet", w: "full", gap: 10, pad: 14 }, [
    ui.field({ key: "query", editor: fleetEditor, w: "full", placeholder: deps.t("fleet.search") }),
    ui.col({ key: "list", w: "full", maxH: 360, minH: 0, scrollY: true, gap: 1 }, rows),
    // The strip no longer carries a plus: creating a bot is the one rare action, and it belongs at the end of the list
    // of bots rather than in the section's eyebrow.
    ui.row({ key: "foot", w: "full", justify: "end" }, [
      ui.button({
        key: "new",
        icon: "plus",
        text: deps.t("sidebar.add"),
        variant: "ghost",
        onPress: () => {
          dialog.Close();
          dialog.Open("new");
        },
      }),
    ]),
  ]);
}

function gallery() {
  const rows = [];
  const avatars = Model.AVATARS;
  for (let i = 0; i < avatars.length; i += 8) {
    const items = [];
    for (let j = i; j <= Math.min(i + 7, avatars.length - 1); j++) {
      const id = avatars[j];
      items.push(Sprite.node({ key: id, avatar: id, material: "solid", color: Avatar.defaultColor(id), state: "idle", age: 0, size: 36, t: 0, still: true, label: Avatar.name(id), help: Avatar.name(id) }));
    }
    rows.push(ui.row({ key: "row" + String(i + 1), gap: 2 }, items));
  }
  // Bloub shapes, each with a different expression so the gallery shows the range.
  const bloub = Bloub.SHAPES.map((shape, i) => Bloub.id(shape, Bloub.EXPRESSIONS[i % Bloub.EXPRESSIONS.length]));
  for (let i = 0; i < bloub.length; i += 8) {
    const items = [];
    for (let j = i; j <= Math.min(i + 7, bloub.length - 1); j++) {
      const id = bloub[j];
      items.push(Sprite.node({ key: id, avatar: id, material: "flat", color: Avatar.defaultColor(id), state: "idle", age: 0, size: 36, t: 0, still: true, label: Avatar.name(id), help: Avatar.name(id) }));
    }
    rows.push(ui.row({ key: "bloub" + String(i + 1), gap: 2 }, items));
  }
  // Plush characters and felt shapes.
  const plush = Bloub.Plush.BODIES.map((body) => Bloub.Plush.id(body, "own"));
  for (let i = 0; i < plush.length; i += 8) {
    const items = [];
    for (let j = i; j <= Math.min(i + 7, plush.length - 1); j++) {
      const id = plush[j];
      items.push(Sprite.node({ key: id, avatar: id, material: "flat", color: Avatar.defaultColor(id), state: "idle", age: 0, size: 36, t: 0, still: true, label: Avatar.name(id), help: Avatar.name(id) }));
    }
    rows.push(ui.row({ key: "plush" + String(i + 1), gap: 2 }, items));
  }
  // The Sticker and Matrix finishes, one row each.
  for (const style of ["sticker", "matrix"]) {
    rows.push(ui.row({ key: style, gap: 2 }, Bloub.SHAPES.slice(-8).map((shape, i) => {
      const id = Bloub.id(shape, Bloub.EXPRESSIONS[i % Bloub.EXPRESSIONS.length], style);
      return Sprite.node({ key: id, avatar: id, material: "flat", color: Avatar.defaultColor(id), state: "idle", age: 0, size: 36, t: 0, still: true, label: Avatar.name(id), help: Avatar.name(id) });
    })));
  }
  return ui.col({ gap: 2 }, rows);
}

// Call settings (optional call/ feature). The call server owns them (in the plugin data folder: callsettings.json and
// .env; standalone without RUNE_CALL_DATA_DIR: call/callsettings.json and call/.env); this page
// only reads and writes them through deps.call. Key values go out once on Save and are never read back: the server
// answers "set / not set" only.
const CALL_PROVIDERS = ["fish", "opencode-local", "opencode", "openai", "elevenlabs", "grok"];
const CALL_KEYS = ["FISH_API_KEY", "FISH_AGENT_ID", "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "ELEVENLABS_AGENT_ID", "XAI_API_KEY"];
const CALL_OPTIONS = ["closeOnHangup", "autoDial", "captions", "openChat"];
// Agent id rows pick from the account's agents by name; the API key row each list depends on.
const CALL_AGENT_ROWS = { FISH_AGENT_ID: "fish", ELEVENLABS_AGENT_ID: "elevenlabs" };
const CALL_AGENT_KEYS = { FISH_API_KEY: "fish", ELEVENLABS_API_KEY: "elevenlabs" };
// agents[provider]: null (not fetched) or { loading, ok, reason, list: [{ id, name }], current }. manual[name]: paste field.
// trying[botId]: a "Try voice" sample is being fetched for that bot.
const callUi = { loading: false, loaded: false, error: null, settings: null, keys: null, openBotId: null, instr: {}, instrSaved: {}, keyEditors: {}, busy: {}, agents: {}, manual: {}, trying: {}, playingBot: null, playTimer: null };
// The stored provider is one value; Settings shows it as two choices. "opencode" is Fish's voice with the bot's own
// OpenCode model talking. ElevenLabs and OpenAI only have their own model talking for now.
const CALL_VOICE_PROVIDERS = ["fish", "elevenlabs", "openai", "grok"];
const callVoiceOf = (provider) => (provider === "opencode" || provider === "opencode-local" ? "fish" : provider);

// The providers whose agent rows load on their own when a bot's call settings open. Only handlers call this: a render
// never starts a request.
const CALL_AGENT_PROVIDERS = Array.from(new Set(Object.values(CALL_AGENT_ROWS)));
function ensureCallAgents() {
  if (deps.call == null || callUi.openBotId == null || callUi.settings == null) {
    return;
  }
  for (const provider of CALL_AGENT_PROVIDERS) {
    if (callUi.agents[provider] == null) {
      loadAgents(provider);
    }
  }
}

function callToast(description) {
  deps.toast.Show({ title: deps.t("toast.error"), description, variant: "error" });
}

async function loadCall() {
  if (deps.call == null || callUi.loading) {
    return;
  }
  callUi.loading = true;
  let settingsJson = null;
  let why = null;
  let keysJson = null;
  try {
    [settingsJson, why] = await deps.call.getSettings();
    if (settingsJson != null) {
      [keysJson] = await deps.call.getKeys();
    }
  } catch (e) {
    why = e != null && e.message != null ? String(e.message) : String(e);
  } finally {
    callUi.loading = false;
    callUi.loaded = true;
  }
  callUi.error = settingsJson == null ? why : null;
  if (settingsJson != null) {
    callUi.settings = settingsJson;
    // Sync instruction editors with server changes without discarding unsaved user edits.
    const botsMap = settingsJson.bots ?? {};
    for (const [botId, editor] of Object.entries(callUi.instr)) {
      if (editor == null) {
        continue;
      }
      const fresh = typeof (botsMap[botId] && botsMap[botId].instructions) === "string" ? botsMap[botId].instructions : "";
      const prev = callUi.instrSaved[botId] ?? "";
      if (editor.Text() === prev && fresh !== prev) {
        editor.SetText(fresh);
      }
      callUi.instrSaved[botId] = fresh;
    }
  }
  if (keysJson != null && keysJson.keys != null) {
    callUi.keys = keysJson.keys;
  }
  deps.changed.Fire();
  ensureCallAgents();
}

// One fetch per provider until the user presses refresh or saves that provider's key: no loops.
async function loadAgents(provider) {
  const cur = callUi.agents[provider];
  if (cur != null && cur.loading) {
    return;
  }
  callUi.agents[provider] = { loading: true, ok: false, reason: null, list: [], current: cur != null ? cur.current : null };
  deps.changed.Fire();
  let json = null;
  let why = null;
  try {
    if (typeof deps.call.getAgents === "function") {
      [json, why] = await deps.call.getAgents(provider);
    }
  } catch (e) {
    why = e != null && e.message != null ? String(e.message) : String(e);
  }
  const state = { loading: false, ok: false, reason: null, list: [], current: null };
  if (json == null) {
    state.reason = why ?? deps.t("call.agents.failed", { reason: "?" });
  } else {
    state.current = typeof json.current === "string" && json.current !== "" ? json.current : null;
    if (json.ok === true && Array.isArray(json.agents)) {
      state.list = json.agents
        .filter((a) => a != null && typeof a.id === "string" && a.id !== "")
        .map((a) => ({ id: a.id, name: typeof a.name === "string" && a.name !== "" ? a.name : a.id }));
      state.ok = state.list.length > 0;
      state.reason = state.ok ? null : deps.t("call.agents.none");
    } else {
      state.reason = json.reason === "no key"
        ? deps.t("call.agents.noKey")
        : deps.t("call.agents.failed", { reason: typeof json.reason === "string" ? json.reason : "?" });
    }
  }
  callUi.agents[provider] = state;
  deps.changed.Fire();
}

async function saveCall(patch) {
  // Optimistically merge options/bot fields so selects and switches respond immediately.
  if (callUi.settings != null && patch != null) {
    if (patch.options != null) {
      callUi.settings.options = Object.assign({}, callUi.settings.options ?? {}, patch.options);
    }
    if (patch.bots != null) {
      const nextBots = Object.assign({}, callUi.settings.bots ?? {});
      for (const [id, fields] of Object.entries(patch.bots)) {
        nextBots[id] = Object.assign({}, nextBots[id] ?? {}, fields);
        if (typeof fields.instructions === "string") {
          callUi.instrSaved[id] = fields.instructions;
        }
      }
      callUi.settings.bots = nextBots;
    }
    deps.changed.Fire();
  }
  let json = null;
  let why = null;
  try {
    [json, why] = await deps.call.saveSettings(patch);
  } catch (e) {
    why = e != null && e.message != null ? String(e.message) : String(e);
  }
  if (json == null) {
    callToast(why);
  } else if (callUi.settings != null) {
    callUi.settings.options = json.options;
    callUi.settings.bots = json.bots;
  }
  deps.changed.Fire();
}

async function saveKey(name, value) {
  callUi.busy[name] = true;
  deps.changed.Fire();
  let json = null;
  let why = null;
  try {
    [json, why] = await deps.call.saveKeys({ [name]: value });
  } catch (e) {
    why = e != null && e.message != null ? String(e.message) : String(e);
  } finally {
    callUi.busy[name] = false;
  }
  if (json == null) {
    callToast(why);
  } else {
    callUi.keys = json.keys;
    if (callUi.keyEditors[name] != null) {
      callUi.keyEditors[name].SetText("");
    }
    const agentState = callUi.agents[CALL_AGENT_ROWS[name]];
    if (agentState != null) {
      agentState.current = value;
    }
    if (CALL_AGENT_KEYS[name] != null) {
      callUi.agents[CALL_AGENT_KEYS[name]] = null; // a new key may list other agents: fetched again on the next render
    }
    deps.toast.Show({ title: deps.t("call.keys.title"), description: deps.t(value == null ? "call.keys.cleared" : "call.keys.saved", { name }), variant: "success" });
    // Providers may have changed availability.
    try {
      const [fresh] = await deps.call.getSettings();
      if (fresh != null) {
        callUi.settings = fresh;
      }
    } catch (e) {
      // Keep the current settings if the refresh fails.
    }
  }
  ensureCallAgents();
  deps.changed.Fire();
}

// Rune plugins have no audio API: the call server fetches the sample and plays it on this computer.
// Pressing again while playing stops the sample immediately.
async function stopTryVoice() {
  if (callUi.playTimer != null) {
    clearTimeout(callUi.playTimer);
    callUi.playTimer = null;
  }
  callUi.playingBot = null;
  callUi.trying = {};
  deps.changed.Fire();
  if (typeof deps.call.stopVoicePreview === "function") {
    try {
      await deps.call.stopVoicePreview();
    } catch (e) {
      // Best effort stop.
    }
  }
}

async function tryVoice(bot, voiceProvider, voiceId) {
  if (callUi.playingBot === bot.id || callUi.trying[bot.id] === true) {
    await stopTryVoice();
    return;
  }
  if (callUi.playTimer != null) {
    clearTimeout(callUi.playTimer);
    callUi.playTimer = null;
  }
  callUi.playingBot = null;
  callUi.trying[bot.id] = true;
  deps.changed.Fire();
  let json = null;
  let why = null;
  try {
    [json, why] = await deps.call.previewVoice(voiceProvider, voiceId, bot.id);
  } catch (e) {
    why = e != null && e.message != null ? String(e.message) : String(e);
  } finally {
    callUi.trying[bot.id] = false;
  }
  if (json == null) {
    callToast(why);
  } else if (json.ok !== true) {
    callToast(deps.t("call.voice.try.failed", { reason: typeof json.reason === "string" ? json.reason : "?" }));
  } else {
    callUi.playingBot = bot.id;
    // Server caps preview playback at 30 s; reset the button icon once it finishes.
    callUi.playTimer = setTimeout(() => {
      if (callUi.playingBot === bot.id) {
        callUi.playingBot = null;
        callUi.playTimer = null;
        deps.changed.Fire();
      }
    }, 30500);
  }
  deps.changed.Fire();
}

function callBotSection(view, bot) {
  const stored = (callUi.settings.bots ?? {})[bot.id] ?? {};
  const catalog = callUi.settings.catalog ?? {};
  const rawProvider = CALL_PROVIDERS.includes(stored.provider) ? stored.provider : "fish";
  const voiceProvider = callVoiceOf(rawProvider);
  const available = catalog.providers ?? {};
  const voicesOf = (p) => ((catalog.voices ?? {})[p] ?? []).filter((v) => v != null && typeof v.id === "string");
  const voices = voicesOf(voiceProvider); // "opencode" speaks with Fish's voices
  // The voice model is picked per voice provider: "Provider default" or one of its models.
  const voiceModelsOf = (p) => ((catalog.voiceModels ?? {})[p] ?? []).filter((m) => m != null);
  const voiceModels = voiceModelsOf(voiceProvider);
  const voice = voices.find((v) => v.id === stored.voiceId);
  const lang = voice != null ? voice.lang : stored.lang === "en" ? "en" : "es";
  const set = (patch) => saveCall({ bots: { [bot.id]: patch } });
  const savedInstr = typeof stored.instructions === "string" ? stored.instructions : "";
  if (callUi.instr[bot.id] == null) {
    callUi.instr[bot.id] = deps.ctx.CreateEditor(savedInstr);
    callUi.instrSaved[bot.id] = savedInstr;
  }
  const editor = callUi.instr[bot.id];
  const noKey = (id) => (available[id] === false ? " " + deps.t("call.provider.noKey") : "");
  const voiceProviderOptions = CALL_VOICE_PROVIDERS.map((id) => ({ value: id, label: deps.t("call.voiceProvider." + id) + noKey(id) }));
  const pickVoiceProvider = (next) => {
    const id = CALL_VOICE_PROVIDERS.includes(next) ? next : "fish";
    const patch = { provider: id };
    // ElevenLabs offers fewer voices: keep the voice when the new provider has it, else its first voice in this language.
    const list = voicesOf(id);
    if (stored.voiceId && !list.some((v) => v.id === stored.voiceId)) {
      const first = list.find((v) => v.lang === lang);
      patch.voiceId = first != null ? first.id : "";
    }
    // The voice model belongs to its provider: a model the new provider doesn't have goes back to its default.
    if (stored.voiceModel && !voiceModelsOf(id).some((m) => (typeof m === "string" ? m : m.id) === stored.voiceModel)) {
      patch.voiceModel = "";
    }
    set(patch);
  };
  const voiceOptions = [{ value: "", label: deps.t("call.voice.default") }];
  for (const v of voices) {
    if (v.lang === lang) {
      voiceOptions.push({ value: v.id, label: v.name + (typeof v.desc === "string" ? " · " + v.desc : "") });
    }
  }
  const VOICE_MODEL_LABELS = {
    eleven_v4_turbo: "v4 Turbo",
    eleven_v4: "v4",
    eleven_v3_conversational: "v3 Conversational",
    eleven_flash_v2_5: "Flash v2.5",
    eleven_turbo_v2_5: "Turbo v2.5",
    eleven_multilingual_v2: "Multilingual v2",
    "gpt-realtime-2.1": "Realtime 2.1",
    "gpt-realtime-2.1-mini": "Realtime 2.1 mini",
    "gpt-realtime-1.5": "Realtime 1.5",
    "gpt-realtime-mini": "Realtime mini",
    "gpt-live-1.1": "Live 1.1",
    "gpt-live-1": "Live 1",
  };
  const VOICE_MODEL_DEFAULT = { fish: "s3-pro", elevenlabs: "Agent", openai: "Realtime 2.1", grok: "grok-voice-3.0" };
  const defaultHint = VOICE_MODEL_DEFAULT[voiceProvider];
  const voiceModelOptions = [{ value: "", label: defaultHint ? `${deps.t("call.voiceModel.default")} (${defaultHint})` : deps.t("call.voiceModel.default") }];
  for (const m of voiceModels) {
    const id = typeof m === "string" ? m : typeof m.id === "string" ? m.id : "";
    if (id !== "" && !voiceModelOptions.some((o) => o.value === id)) {
      const rawLabel = typeof m === "string" ? m : typeof m.name === "string" && m.name !== "" ? m.name : id;
      voiceModelOptions.push({ value: id, label: VOICE_MODEL_LABELS[id] ?? rawLabel });
    }
  }
  if (typeof stored.voiceModel === "string" && stored.voiceModel !== "" && !voiceModelOptions.some((o) => o.value === stored.voiceModel)) {
    voiceModelOptions.push({ value: stored.voiceModel, label: VOICE_MODEL_LABELS[stored.voiceModel] ?? stored.voiceModel });
  }
  const modelOptions = [{ value: "", label: deps.t("call.model.default") }];
  for (const m of catalog.models ?? []) {
    if (typeof m === "string") {
      modelOptions.push({ value: m, label: m });
    }
  }
  if (typeof stored.model === "string" && stored.model !== "" && !modelOptions.some((o) => o.value === stored.model)) {
    modelOptions.push({ value: stored.model, label: stored.model });
  }
  const voiceSelect = ui.select({ key: bot.id + ":voice", value: voice != null ? voice.id : "", options: voiceOptions, onChange: (event) => set({ voiceId: event.value ?? "" }) });
  const trying = callUi.trying[bot.id] === true;
  const playing = callUi.playingBot === bot.id;
  // "Default voice" plays the voice the call would pick for this bot (the server knows it).
  // Pressing again while loading/playing stops the sample immediately.
  const voiceControl = typeof deps.call.previewVoice === "function"
    ? ui.row({ gap: 6, align: "center" }, [
        voiceSelect,
        ui.iconButton({
          key: bot.id + ":tryVoice",
          icon: playing ? "stop" : "play",
          label: deps.t(playing ? "call.voice.try.stop" : trying ? "call.voice.try.loading" : "call.voice.try"),
          help: deps.t(playing ? "call.voice.try.stop" : trying ? "call.voice.try.loading" : "call.voice.try"),
          variant: playing ? "neutral" : "ghost",
          size: "small",
          disabled: !playing && !trying && available[voiceProvider] === false,
          onPress: () => tryVoice(bot, voiceProvider, voice != null ? voice.id : ""),
        }),
      ])
    : voiceSelect;

  // Each setting gets its own native ui.settingsRow inside a dedicated settingsList for this bot:
  // keeps titles, descriptions, dividers and right-aligned controls aligned with Rune's Settings chrome.
  return ui.settingsList({ title: deps.t("call.settings.botTitle", { name: bot.name }) }, [
    ui.settingsRow(
      { id: bot.id + "-call-voiceProvider", title: deps.t("call.voiceProvider"), description: deps.t("call.brain." + voiceProvider) },
      ui.select({ key: bot.id + ":voiceProvider", value: voiceProvider, options: voiceProviderOptions, onChange: (event) => pickVoiceProvider(event.value) }),
    ),
    ui.settingsRow(
      { id: bot.id + "-call-lang", title: deps.t("call.language") },
      ui.select({
        key: bot.id + ":lang",
        value: lang,
        options: [{ value: "es", label: deps.t("call.language.es") }, { value: "en", label: deps.t("call.language.en") }],
        onChange: (event) => {
          // The voice decides the language on the call: switching language picks that language's first voice.
          const next = event.value === "en" ? "en" : "es";
          const first = voices.find((v) => v.lang === next);
          set({ lang: next, voiceId: first != null ? first.id : "" });
        },
      }),
    ),
    ui.settingsRow({ id: bot.id + "-call-voice", title: deps.t("call.voice.which") }, voiceControl),
    ui.settingsRow(
      { id: bot.id + "-call-voiceModel", title: deps.t("call.voiceModel") },
      ui.select({
        key: bot.id + ":voiceModel",
        value: stored.voiceModel ?? "",
        options: voiceModelOptions,
        onChange: (event) => set({ voiceModel: event.value ?? "" }),
      }),
    ),
    ui.settingsRow(
      { id: bot.id + "-call-model", title: deps.t("call.model") },
      ui.select({ key: bot.id + ":model", value: stored.model ?? "", options: modelOptions, onChange: (event) => set({ model: event.value ?? "" }) }),
    ),
    ui.settingsRow(
      { id: bot.id + "-call-instr", title: deps.t("call.instructions"), description: deps.t("call.instructions.placeholder") },
      ui.col({ gap: 6, w: 320 }, [
        Panel.multilineField(view, bot.id + ":callInstr", editor, 80, deps.t("call.instructions.placeholder")),
        ui.row({ key: bot.id + ":instrButtons", gap: 6, justify: "end" }, [
          ui.button({
            text: deps.t("call.instructions.reset"),
            variant: "ghost",
            size: "small",
            onPress: () => {
              editor.SetText("");
              set({ instructions: "" });
            },
          }),
          ui.button({ text: deps.t("call.instructions.save"), variant: "neutral", size: "small", onPress: () => set({ instructions: editor.Text() }) }),
        ]),
      ]),
    ),
  ]);
}

// An agent id row: a dropdown of the account's agents by name. The paste field stays as the fallback when the list
// can't be had (no key, an error, no agents) and behind "Enter id manually".
function agentControls(name, pasteControls, clearButton) {
  const provider = CALL_AGENT_ROWS[name];
  const state = callUi.agents[provider];
  // No entry yet means its load has not been started by ensureCallAgents (a handler starts it); show it as loading.
  const loading = state == null || state.loading;
  const refresh = ui.iconButton({
    key: "refresh",
    icon: "refresh",
    label: deps.t("call.agents.refresh"),
    help: deps.t("call.agents.refresh"),
    variant: "ghost",
    size: "small",
    disabled: loading,
    onPress: () => loadAgents(provider),
  });
  const manual = callUi.manual[name] === true;
  const toggle = (on) => {
    callUi.manual[name] = on;
    deps.changed.Fire();
  };
  const status = (text) => ui.row({ key: "status", gap: 6, align: "center" }, [ui.text(text, { size: 12, color: "text-weak", grow: 1 }), refresh]);
  if (loading) {
    return [status(deps.t("call.agents.loading"))].concat(pasteControls);
  }
  if (!state.ok) {
    return [status(state.reason ?? "")].concat(pasteControls);
  }
  if (manual) {
    return pasteControls.concat([
      ui.row({ key: "mode", gap: 6, justify: "end" }, [ui.button({ key: "list", text: deps.t("call.agents.pick"), variant: "ghost", size: "small", onPress: () => toggle(false) })]),
    ]);
  }
  const current = state.current;
  const options = state.list.map((a) => ({ value: a.id, label: a.name }));
  if (current != null && !options.some((o) => o.value === current)) {
    options.unshift({ value: current, label: deps.t("call.agents.unknown", { id: current.slice(0, 4) + "\u2026" }) });
  }
  return [
    ui.row({ key: "pick", gap: 6, align: "center" }, [
      ui.select({
        key: "agent-" + name,
        value: current ?? "",
        placeholder: deps.t("call.agents.choose"),
        options,
        grow: 1,
        disabled: callUi.busy[name] === true,
        onChange: (event) => {
          if (typeof event.value === "string" && event.value !== "" && event.value !== current) {
            saveKey(name, event.value);
          }
        },
      }),
      refresh,
    ]),
    ui.row({ key: "buttons", gap: 6, justify: "end" }, [
      ui.button({ key: "manual", text: deps.t("call.agents.manual"), variant: "ghost", size: "small", onPress: () => toggle(true) }),
      clearButton(),
    ]),
  ];
}

function callSections() {
  if (deps.call == null) {
    return [];
  }
  if (!callUi.loaded) {
    return [ui.settingsList({ title: deps.t("call.keys.title") }, [ui.settingsRow({ id: "callLoading", title: deps.t("call.settings.loading") })])];
  }
  if (callUi.settings == null) {
    return [ui.settingsList({ title: deps.t("call.keys.title") }, [ui.settingsRow({ id: "callError", title: deps.t("call.settings.unavailable"), description: callUi.error ?? "" }, ui.button({
      text: deps.t("call.embed.retry"),
      variant: "neutral",
      onPress: () => {
        callUi.loaded = false;
        callUi.agents = {};
        loadCall();
      },
    }))])];
  }
  const keyRows = [];
  let setCount = 0;
  for (const name of CALL_KEYS) {
    if (callUi.keyEditors[name] == null) {
      callUi.keyEditors[name] = deps.ctx.CreateEditor("");
    }
    const editor = callUi.keyEditors[name];
    const isSet = callUi.keys != null && callUi.keys[name] === true;
    if (isSet) {
      setCount += 1;
    }
    const save = () => {
      const value = Model.trim(editor.Text());
      if (value !== "") {
        saveKey(name, value);
      }
    };
    const isAgent = CALL_AGENT_ROWS[name] != null;
    // A factory: Rune places a node only once, and the agent rows show Clear both in the paste row and the list row.
    const clearButton = () => ui.button({ key: "clear", text: deps.t("call.keys.clear"), variant: "ghost", size: "small", disabled: !isSet || callUi.busy[name] === true, onPress: () => saveKey(name, null) });
    const pasteControls = [
      ui.field({ key: "key-" + name, editor, secure: true, w: "full", placeholder: deps.t(isAgent ? "call.agents.placeholder" : "call.keys.placeholder"), onSubmit: save }),
      ui.row({ key: "buttons", gap: 6, justify: "end" }, [
        clearButton(),
        ui.button({ key: "save", text: deps.t("call.keys.save"), variant: "contrast", size: "small", loading: callUi.busy[name] === true, onPress: save }),
      ]),
    ];
    // Native semantic status line: green "Set" when configured, muted when unset.
    const statusLine = ui.row({ key: "status-" + name, gap: 6, align: "center" }, [
      ui.box({ w: 6, h: 6, radius: 3, fill: isSet ? "status-success" : "text-weaker" }),
      ui.text(deps.t(isSet ? "call.keys.set" : "call.keys.notSet"), {
        size: 12,
        weight: isSet ? "medium" : "regular",
        color: isSet ? "status-success" : "text-weaker",
      }),
    ]);
    const controls = [statusLine].concat(isAgent ? agentControls(name, pasteControls, clearButton) : pasteControls);
    keyRows.push(ui.settingsRow({
      id: "key-" + name,
      title: deps.t("call.key." + name),
      description: name,
    }, ui.col({ gap: 6, w: 320 }, controls)));
  }
  const options = callUi.settings.options ?? {};
  const optionRows = CALL_OPTIONS.map((name) => ui.settingsRow({ id: "opt-" + name, title: deps.t("call.option." + name), description: deps.t("call.option." + name + ".description") }, ui.switch({
    key: "opt-" + name,
    checked: options[name] === true,
    label: deps.t("call.option." + name),
    onChange: (event) => saveCall({ options: { [name]: event.checked === true } }),
  })));
  // Where calls open: a Bots pref (not a call-server option), so it applies at once and needs no server.
  const modeValue = typeof deps.callMode === "function" ? deps.callMode() : "window";
  const modeRow = ui.settingsRow({
    id: "callOpenMode",
    title: deps.t("call.openMode"),
    description: deps.t("call.openMode.description"),
  }, ui.select({
    key: "callOpenMode",
    value: modeValue,
    options: ["window", "panel", "browser"].map((id) => ({ value: id, label: deps.t("call.openMode." + id) })),
    onChange: (event) => {
      deps.setPref("callOpenMode", event.value ?? "window");
    },
  }));
  const frameValue = typeof deps.getPref === "function" ? deps.getPref("callFrame") ?? "none" : "none";
  const frameRow = ui.settingsRow({
    id: "callFrame",
    title: deps.t("call.frame"),
    description: deps.t("call.frame.description"),
  }, ui.select({
    key: "callFrame",
    value: frameValue,
    options: ["none", "iphone-14-pro", "google-pixel-6-pro", "galaxy-s8", "iphone-8"].map((id) => ({ value: id, label: deps.t("call.frame." + id) })),
    onChange: (event) => {
      deps.setPref("callFrame", event.value ?? "none");
    },
  }));
  return [
    ui.settingsList({ title: deps.t("call.options.title") }, [modeRow, frameRow].concat(optionRows)),
    ui.settingsList(
      { title: deps.t("call.keys.titleCount", { set: setCount, total: CALL_KEYS.length }) },
      [ui.settingsRow({ id: "keysNote", title: deps.t("call.keys.note") })].concat(keyRows),
    ),
  ];
}

function dockOptions() {
  const layout = deps.dock.layout();
  if (!layout) return [];
  const row = (key, labels) => ui.settingsRow({ id: "dock-" + key, title: deps.t("dock." + key) },
    ui.row({ gap: 4 }, labels.map((label, i) => ui.button({
      text: deps.t("dock." + label), variant: layout[key] === i ? "contrast" : "ghost",
      onPress: () => deps.dock.configure(key, i),
    }))));
  return [
    row("size", ["xs", "small", "medium", "large"]),
    row("edge", ["right", "left", "top"]),
    row("align", layout.edge === 2 ? ["left", "center", "right"] : ["top", "center", "bottom"]),
    ui.settingsRow({ id: "dock-startup", title: deps.t("dock.startup") }, ui.switch({
      key: "dock-startup", label: deps.t("dock.startup"), checked: layout.startup === true,
      onChange: event => deps.dock.configure("startup", event.checked ? 1 : 0),
    })),
  ];
}

function settings(view, _props) {
  const editors = [rootEditor, remoteUrlEditor, remoteTokenEditor].concat(Object.values(callUi.keyEditors), Object.values(callUi.instr));
  return Sprite.memo(view, "settings", deps.version() + "|" + editorsVersion(editors), () => settingsBody(view));
}

function settingsBody(view) {
  const prefs = deps.getPrefs();
  const list = sortedBots();
  const dialog = deps.ctx.GetService("Dialog");
  const canConfirm = typeof dialog.ConfirmAsync === "function";
  const botRows = [];
  let openCallSection = null;
  for (const bot of list) {
    const status = deps.statusOf(bot);
    const [faceAvatar, faceColor] = avatarAndColor(bot);
    const buttons = [
      Sprite.node({ key: "face", avatar: faceAvatar, material: bot.material ?? "solid", color: faceColor, state: "idle", age: 0, size: 30, t: 0, still: true, label: bot.name }),
    ];
    // The panel keeps its two-press remove on 1.13; here the host's own confirmation dialog is clear enough to
    // ask once, and this row is where the user went looking for it.
    if (canConfirm) {
      buttons.push(ui.button({
        text: deps.t("config.remove"),
        variant: "danger",
        onPress: async () => {
          const ok = await dialog.ConfirmAsync({
            title: deps.t("config.remove"),
            body: deps.t("config.remove.description"),
            confirmLabel: deps.t("config.remove"),
            destructive: true,
          });
          if (ok) {
            if (callUi.openBotId === bot.id) {
              callUi.openBotId = null;
            }
            await deps.removeBot(bot);
          }
        },
      }));
    }
    // Single-open accordion: only one bot's call settings can be open at a time so the page stays unambiguous.
    const callReady = deps.call != null && callUi.settings != null;
    if (callReady) {
      const open = callUi.openBotId === bot.id;
      const storedCall = (callUi.settings.bots ?? {})[bot.id] ?? {};
      const storedProv = CALL_PROVIDERS.includes(storedCall.provider) ? storedCall.provider : "fish";
      const voiceProvLabel = deps.t("call.voiceProvider." + callVoiceOf(storedProv));
      buttons.splice(
        1,
        0,
        ui.text(voiceProvLabel, { key: "voiceProv", size: 11, color: "text-weak" }),
        ui.button({
          text: deps.t(open ? "call.settings.hide" : "call.settings.toggle"),
          variant: open ? "primary" : "ghost",
          icon: "phone-call",
          onPress: () => {
            const nextId = open ? null : bot.id;
            if (callUi.playingBot != null && callUi.playingBot !== nextId) {
              stopTryVoice();
            }
            callUi.openBotId = nextId;
            deps.changed.Fire();
            if (nextId != null) {
              loadCall(); // pick up changes made in the call page since the last read
              ensureCallAgents();
            }
          },
        }),
      );
    }
    botRows.push(ui.settingsRow({
      id: bot.id,
      title: bot.name,
      description: deps.t("settings.botLine", {
        status: deps.t("status." + status),
        memories: (bot.memories ?? []).length,
        agent: bot.agentId,
      }),
    }, ui.row({ gap: 6, align: "center" }, buttons)));
    if (callReady && callUi.openBotId === bot.id) {
      openCallSection = callBotSection(view, bot);
    }
  }
  if (botRows.length === 0) {
    botRows.push(ui.settingsRow({ id: "none", title: deps.t("settings.none") }));
  }
  botRows.push(ui.settingsRow({ id: "new", title: deps.t("new.title"), description: deps.t("new.description") }, ui.row({ gap: 6 }, [
    ui.button({
      text: deps.t("template.import"),
      variant: "neutral",
      onPress: async () => {
        if (typeof deps.importTemplate === "function") {
          await deps.importTemplate();
        }
      },
    }),
    ui.button({
      text: deps.t("new.create"),
      variant: "primary",
      onPress: () => {
        deps.ctx.GetService("Dialog").Open("new");
      },
    }),
  ])));
  const sizeOptions = [];
  for (const id of ["small", "medium", "large"]) {
    sizeOptions.push({ value: id, label: deps.t("settings.size." + id) });
  }
  const materialOptions = [];
  for (const id of Avatar.MATERIALS) {
    materialOptions.push({ value: id, label: deps.t("material." + id) });
  }
  const savedRoot = typeof prefs.botsRoot === "string" ? prefs.botsRoot : "";
  if (rootEditor === null) {
    rootEditor = deps.ctx.CreateEditor(savedRoot);
    rootEditorSavedRoot = savedRoot;
  } else if (savedRoot !== rootEditorSavedRoot) {
    // The saved value changed elsewhere (e.g. prepareFolder stored the companion
    // default root): follow it. An emptied field stays empty, so clearing the
    // folder to save it unset is actually possible.
    rootEditor.SetText(savedRoot);
    rootEditorSavedRoot = savedRoot;
  }
  const savedRemoteUrl = typeof prefs.botsRemoteUrl === "string" ? prefs.botsRemoteUrl : "";
  const savedRemoteToken = deps.remoteToken();
  if (remoteUrlEditor === null) {
    remoteUrlEditor = deps.ctx.CreateEditor(savedRemoteUrl);
    remoteTokenEditor = deps.ctx.CreateEditor(savedRemoteToken);
    remoteTokenSaved = savedRemoteToken;
  } else if (savedRemoteToken !== remoteTokenSaved) {
    // The keyring answered after this page was first drawn, or the token was saved: follow it, unless the user is typing
    // another one.
    if (remoteTokenEditor.Text() === remoteTokenSaved) {
      remoteTokenEditor.SetText(savedRemoteToken);
    }
    remoteTokenSaved = savedRemoteToken;
  }
  const saveRemote = async () => {
    if (typeof deps.setRemoteBots === "function") {
      await deps.setRemoteBots(remoteUrlEditor.Text(), remoteTokenEditor.Text());
    }
  };
  const saveRoot = async () => {
    const path = Model.trim(rootEditor.Text());
    if ((await deps.setBotsRoot(path)) && path !== "") {
      rootEditor.SetText(Workspace.trim(path));
    }
  };
  const rootButtons = [
    ui.button({ text: deps.t("workspace.save"), variant: "neutral", onPress: saveRoot }),
  ];
  if (folderPicker()) {
    rootButtons.unshift(ui.button({
      text: deps.t("workspace.browse"),
      variant: "ghost",
      onPress: async () => {
        const path = await deps.pickDirectory();
        if (typeof path === "string" && (await deps.setBotsRoot(path))) {
          rootEditor.SetText(path);
        }
      },
    }));
  }
  return ui.col({ gap: 14, pad: 16 }, [
    ...(deps.dock ? [ui.settingsList({ title: deps.t("dock.title") }, [
      ui.settingsRow({ id: "edgeDock", title: deps.t("dock.enable"), description: deps.t("dock.description") }, ui.switch({
        key: "edgeDock", label: deps.t("dock.enable"), checked: deps.dock.running(),
        onChange: (event) => deps.dock.toggle(event.checked === true),
      })),
      ...dockOptions(),
    ])] : []),
    ui.settingsList({ title: deps.t("settings.bots") }, botRows),
    ...(openCallSection != null ? [openCallSection] : []),
    ui.settingsList({ title: deps.t("workspace.title") }, [
      ui.settingsRow({ id: "root", title: deps.t("workspace.title"), description: deps.t("workspace.description") }, ui.col({ gap: 8, w: 320 }, [
        ui.field({ key: "botsRoot", editor: rootEditor, w: "full", placeholder: deps.t("workspace.placeholder"), onSubmit: saveRoot }),
        ui.row({ gap: 6, justify: "end" }, rootButtons),
      ])),
    ]),
    ui.settingsList({ title: deps.t("settings.remote.title") }, [
      ui.settingsRow({ id: "remote", title: deps.t("settings.remote.title"), description: deps.t("settings.remote.description") }, ui.col({ gap: 8, w: 320 }, [
        ui.field({ key: "botsRemoteUrl", editor: remoteUrlEditor, w: "full", placeholder: deps.t("settings.remote.urlPlaceholder"), onSubmit: saveRemote }),
        ui.field({ key: "botsRemoteToken", editor: remoteTokenEditor, secure: true, w: "full", placeholder: deps.t("settings.remote.token"), onSubmit: saveRemote }),
        ui.row({ gap: 6, justify: "end" }, [ui.button({ text: deps.t("settings.remote.save"), variant: "neutral", onPress: saveRemote })]),
      ])),
    ]),
    ui.settingsList({ title: deps.t("settings.appearance") }, [
      ui.settingsRow({ id: "layout", title: deps.t("settings.layout"), description: deps.t("settings.layout.description") }, ui.select({
        key: "layout",
        value: LAYOUTS.includes(prefs.sidebarLayout) ? prefs.sidebarLayout : DEFAULT_LAYOUT,
        options: LAYOUTS.map((id) => ({ value: id, label: deps.t("settings.layout." + id) })),
        onChange: (event) => {
          deps.setPref("sidebarLayout", event.value ?? DEFAULT_LAYOUT);
        },
      })),
      ui.settingsRow(
        { id: "layoutPreview", title: deps.t("settings.preview"), description: deps.t("settings.preview.description", { n: PREVIEW_FLEET }) },
        layoutPreview(view, LAYOUTS.includes(prefs.sidebarLayout) ? prefs.sidebarLayout : DEFAULT_LAYOUT),
      ),
      ui.settingsRow({ id: "size", title: deps.t("settings.size"), description: deps.t("settings.size.description") }, ui.select({
        key: "size",
        value: prefs.sidebarSize ?? "medium",
        options: sizeOptions,
        onChange: (event) => {
          deps.setPref("sidebarSize", event.value ?? "medium");
        },
      })),
      ui.settingsRow({ id: "follow", title: deps.t("settings.follow"), description: deps.t("settings.follow.description") }, ui.switch({
        key: "follow",
        checked: prefs.followPointer !== false,
        label: deps.t("settings.follow"),
        onChange: (event) => {
          deps.setPref("followPointer", event.checked === true);
        },
      })),
      ui.settingsRow({ id: "material", title: deps.t("settings.material"), description: deps.t("settings.material.description") }, ui.select({
        key: "material",
        value: prefs.defaultMaterial ?? "solid",
        options: materialOptions,
        onChange: (event) => {
          deps.setPref("defaultMaterial", event.value ?? "solid");
          draft.material = event.value ?? "solid";
        },
      })),
    ]),
    ui.settingsList({ title: deps.t("settings.composer") }, [
      ui.settingsRow({ id: "composerBot", title: deps.t("settings.composerBot"), description: deps.t("settings.composerBot.description") }, ui.switch({
        key: "composerBot",
        checked: Model.composerBotVisible(prefs),
        label: deps.t("settings.composerBot"),
        onChange: (event) => {
          deps.setPref("composerBot", event.checked === true);
        },
      })),
    ]),
    // BloodPi is a separate project: its switch shows only where it has been set, so nobody else sees it.
    ...(prefs.bloodpi !== undefined ? [ui.settingsList({ title: deps.t("bloodpi.title") }, [
      ui.settingsRow({ id: "bloodpi", title: deps.t("bloodpi.send"), description: deps.t("bloodpi.description") }, ui.switch({
        key: "bloodpi",
        checked: prefs.bloodpi === true,
        label: deps.t("bloodpi.send"),
        onChange: (event) => {
          const on = event.checked === true;
          deps.setPref("bloodpi", on);
          if (deps.bloodpiChanged) {
            deps.bloodpiChanged(on);
          }
        },
      })),
    ])] : []),
    ui.settingsList({ title: deps.t("settings.avatars") }, [
      ui.settingsRow({ id: "gallery", title: deps.t("settings.avatars"), description: deps.t("settings.avatars.description") }, Sprite.memo(view, "settings:gallery", String(deps.envVersion()), gallery)),
    ]),
    ...callSections(),
  ]);
}

V.forgetBot = function (id) {
  Panel.forgetBot(id);
};

V.new = function (nextDeps) {
  deps = nextDeps;
  Panel.init(deps);
  draft.material = deps.getPrefs().defaultMaterial ?? "solid";
  return {
    sidebar,
    composerBefore,
    newDialog,
    fleet,
    connectDialog: Panel.connectDialog,
    panel: (view, props) => {
      const bot = deps.selectedBot();
      if (bot == null) {
        return undefined;
      }
      return Panel.render(view, bot, props);
    },
    settings,
    // The route is reported outside render (setup and App.RouteChanged): opening Settings › Bots starts the one call
    // settings read, so a render never schedules one.
    // Rune names a plugin's page "<plugin id>.<page id>" (bots.bots, seen on 2.6.7), not by the page id alone.
    whenRoute: (route) => {
      const page = route != null && route.kind === "settings" ? route.settingsPage : null;
      if ((page === deps.ctx.id + ".bots" || page === "bots") && deps.call != null && !callUi.loaded && !callUi.loading) {
        loadCall();
      }
    },
  };
};

module.exports = V;
