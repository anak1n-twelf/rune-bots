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
const Fields = require("./fields");
const Model = require("./model");
const Side = require("./dashboard-side");
const Sprite = require("./sprite");
const Avatar = require("./avatar");
// The panel and its connections and skills, loaded the first time one of their parts is on screen.
let panelModule = null;
function Panel() {
  if (panelModule === null) {
    panelModule = require("./panel");
    panelModule.init(deps);
  }
  return panelModule;
}
const Workspace = require("./workspace");
const Lists = require("./lists")({
  deps: () => deps,
  preview: () => preview,
  tile: (view, bot, size, order, master, resting) => (resting ? restingTile : botTile)(view, bot, size, order, master, true),
  act: (fn) => act(fn),
  needsYou: (state) => needsYou(state),
  isBusy: (state) => isBusy(state),
  mark: (state, size) => needsMark(state, size),
  news: (bot) => newsOf(bot),
  bubble: (bot, room) => bubble(bot, room),
  tail: () => tail(),
  newsMark: (bot, size) => newsMark(bot, size),
  spokenRow: (bot, face, node) => spokenRow(bot, face, node),
  byNeed: (bots) => byNeed(bots),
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
    return stillTile(bot, size, master, passive);
  }
  const [state, age, blend] = deps.animation(bot);
  const [avatarId, color] = avatarAndColor(bot);
  const material = bot.material ?? "solid";
  const gaze = deps.gazeFor(bot, order);
  const follow = deps.getPrefs().followPointer !== false;
  const version = [
    bot.name, avatarId, material, color, state,
    gaze ? gaze.x.toFixed(2) + "," + gaze.y.toFixed(2) + "," + gaze.weight.toFixed(1) : "-",
    size, master === true, passive === true, selected(bot), follow, deps.envVersion(), deps.animVersion(),
  ].join("|");
  return Sprite.memo(view, "tile:" + bot.id, version, () => botTileBody(view, bot, size, order, master, state, age, blend, gaze, follow, passive === true));
}

/** How soon a bot's face moves when there are more than can move at once (avatar.js). */
function rankOf(bot, state) {
  return deps.hovered() === bot.id || selected(bot) ? Avatar.RANK.open : state === "idle" ? Avatar.RANK.idle : Avatar.RANK.active;
}

/** Whether this bot's chat is the one open. */
function selected(bot) {
  return !preview && bot.sessionId != null && deps.routedSession() === bot.sessionId;
}

/** The colour of a state written in words: only the two that need the user stand out. */
function stateColor(state) {
  return state === "blocked" ? "status-danger" : state === "waiting" ? "status-warning" : "text-weaker";
}

/** The "!" of a bot that waits for the user: a thick bar and its dot, drawn as shapes so it is as bold in any font. */
function needsBadge(state, size, pin) {
  const w = size >= 60 ? 6 : size >= 40 ? 5 : size >= 28 ? 4 : 3;
  const color = state === "blocked" ? "status-danger" : "status-warning";
  return ui.col({ key: "needs", pin, w, gap: size >= 40 ? 2 : 1, align: "center", help: deps.t("status." + state), label: deps.t("status." + state) }, [
    ui.box({ key: "bar", w, h: Math.round(w * 2.2), radius: w / 2, fill: color }),
    ui.box({ key: "point", w, h: w, radius: w / 2, fill: color }),
  ]);
}

/** That "!" at the top right of a face, beside the head. In a named row the state is written instead. */
function needsMark(state, size) {
  return needsYou(state) ? [needsBadge(state, size, { top: 0, right: size >= 40 ? -1 : -2 })] : [];
}

function botTileBody(view, bot, size, order, master, state, age, blend, gaze, follow, passive) {
  const press = () => {
    deps.pressBot(bot);
  };
  const [avatarId, color] = avatarAndColor(bot);
  const sprite = Sprite.node({
    key: "sprite",
    owner: "side:" + bot.id,
    rank: rankOf(bot, state),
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
  if (!passive) {
    children.push(...needsMark(state, size));
  }
  if (follow) {
    children.push(view.Memo("cells:" + bot.id, "", () => hoverCells(bot.id)));
  }
  // The master bot carries a small star at the tile's top-right, the one mark the sidebar adds. It is pinned (it takes
  // no layout space) and repeats the tile's press, so the corner is still part of the bot.
  // While it waits, the "!" takes that corner.
  if (master && !needsYou(state)) {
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
  // No border and no hover plate: the avatar itself is the row and floats on the sidebar; only the open chat has a plate. The pointer's
  // feedback is the gaze (the eyes follow it) and the tooltip.
  // Fixed to the sprite's own box: the hover grid reaches past it (a negative pin), and an auto-sized frame would
  // grow to the grid and leave a hole in the row around each bot.
  const box = size + 4;
  return ui.frame({
    key: bot.id,
    w: box,
    h: box,
    radius: 10,
    fill: !passive && selected(bot) ? "surface-selected" : undefined,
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
    return stillTile(bot, size, master, true);
  }
  const [state, , blend] = deps.animation(bot);
  if (state !== "idle" || blend != null || deps.hovered() === bot.id) {
    return botTile(view, bot, size, order, master, true);
  }
  const [avatarId, color] = avatarAndColor(bot);
  const version = [bot.name, avatarId, bot.material, color, size, master === true, deps.envVersion()].join("|");
  return Sprite.memo(view, "rest:" + bot.id, version, () => stillTile(bot, size, master, true));
}

/** A tile for the Settings preview: the same box and star, a still avatar, and nothing to press or hover. */
function stillTile(bot, size, master, passive) {
  const [avatarId, color] = avatarAndColor(bot);
  const children = [
    Sprite.node({ key: "sprite", avatar: avatarId, material: bot.material ?? "solid", color, state: "idle", age: 0, size, t: 0, still: true, pad: 2, zoom: 1.1, label: bot.name }),
  ];
  if (master && !needsYou(bot.previewState ?? "idle")) {
    const badge = size >= 60 ? 14 : size <= 32 ? 10 : 12;
    children.push(ui.box({ key: "master", pin: { top: 0, right: 0 }, w: badge, h: badge, align: "center", justify: "center" }, [
      ui.icon("star", { size: badge - 3, color: "text-strong" }),
    ]));
  }
  if (passive === false || passive === undefined) {
    children.push(...needsMark(bot.previewState ?? "idle", size));
  }
  return ui.frame({ key: bot.id, w: size + 4, h: size + 4, help: bot.name, label: bot.name }, children);
}

function sidebar(view, _props) {
  return Sprite.memo(view, "sidebar", [deps.version(), deps.animVersion(), deps.routedSession() ?? "", deps.dashboard?.inSidebar() === true ? Side.key(dashboardSide(deps.dashboard)) : ""].join("|"), () => sidebarBody(view));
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

/** Takes the dashboard's row off the sidebar, and says where to bring it back. */
function hideDashboard() {
  deps.setPref("dashboard", "panel");
  deps.ctx.GetService("Toast").Show({
    title: deps.t("dashboard.hidden"),
    description: deps.t("dashboard.hidden.where"),
    variant: "default",
    actions: [{ label: deps.t("dashboard.undo"), run: () => deps.setPref("dashboard", "on") }],
  });
}

/** The way into it, under the bots in every layout: General and the bots with cards in theirs. Without bots there is none. */
function dashboardSide(dashboard) {
  const mine = dashboard.mine();
  return {
    t: deps.t, count: dashboard.count(), menuKey: "dashboard-menu", open: deps.getPrefs().dashboardFolded !== true,
    items: [
      { id: "general", name: deps.t("dashboard.home"), count: dashboard.general(), press: act(() => dashboard.openMine()), mark: () => ui.icon("fridge", { key: "m", size: 14, color: "text-weaker" }) },
      ...dashboard.keepers().map(({ bot, count }) => ({
        id: bot.id, name: bot.name, count, look: [bot.avatarId, bot.material, bot.color].join(","), press: act(() => dashboard.open(bot)),
        mark: () => ui.box({ key: "m", w: 14, h: 18, center: true, shrink: false }, [dashboard.face(bot)]),
      })),
    ],
    press: act(() => dashboard.open()),
    fold: (open) => deps.setPref("dashboardFolded", !open),
    service: () => deps.ctx.GetService("Menu"),
    waiting: () => dashboard.waiting() + (mine?.waiting() ?? 0),
    update: () => {
      dashboard.update();
      mine?.update();
    },
    addTitle: deps.t("dashboard.menu.new"),
    add: async () => {
      await dashboard.openMine(mine === null ? undefined : "");
      await task.wait(0.4); // the panel has to be there to take the name
      (mine ?? dashboard).add();
    },
    full: () => dashboard.full(),
    hide: hideDashboard,
  };
}

function sidebarBody(view) {
  const list = sortedBots();
  const prefs = deps.getPrefs();
  const size = SIZES[prefs.sidebarSize ?? "medium"] ?? SIZES.medium;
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
  const body = list.length === 0
    ? [ui.text(deps.t("sidebar.title"), { key: "title", size: 11, weight: "semibold", color: "text-weaker", px: 10, pt: 4 }), ui.row({ key: "strip", w: "full", gap: 4, px: 6, pt: 2, align: "center" }, tiles)]
    : layoutBody(view, list, layoutOf(prefs), size, order, fallbackMain);
  return ui.col({ key: "bots", w: "full", gap: 0 }, [
    prefs.followPointer !== false
      ? view.Memo("band", "", bandCells)
      : ui.box({ key: "band", w: 0, h: 0 }),
    ...body,
    ...(deps.dashboard?.inSidebar() !== true ? [] : [Side.draw(dashboardSide(deps.dashboard))]),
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
  const owner = Model.botForSession(deps.getBots(), sessionId);
  if (owner == null) {
    return undefined;
  }
  const bot = Model.botForAgent(deps.getBots(), deps.composerAgent(), owner);
  return Sprite.memo(view, "composer:" + sessionId + ":" + bot.id, version, () => composerStrip(bot, sessionId));
}

// A bot without a chat, chosen in the composer of another bot's chat, whose panel was asked for there: { sessionId, botId }.
let asked = null;

function composerStrip(bot, sessionId) {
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
        asked = bot.sessionId == null ? { sessionId, botId: bot.id } : null;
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
  const strip = ui.row({
    key: "strip",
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
      ui.text(deps.t("status." + state), { key: "state", size: 11, color: stateColor(state), noWrap: true }),
    ]),
    ...buttons,
  ]);
  // Fills are see-through here: over a full-screen panel, whatever the panel draws would show among the bar's words.
  return ui.box({ key: "bot-strip-" + bot.id, w: "full", fill: "bg-base", radius: 8 }, [
    ui.box({ key: "ground", w: "full", fill: "bg-base", radius: 8 }, [strip]),
  ]);
}

/** The bots section's rows for one layout. Shared by the sidebar and by the preview in Settings (`preview` set). */
function layoutBody(view, list, [layout, names], size, order, fallbackMain) {
  const isMaster = (bot) => (!preview && deps.isMain(bot)) || (fallbackMain !== null && bot.id === fallbackMain);
  const isPinned = (bot) => bot.pinned === true;
  // Every layout starts with Lists.header, the one way into All bots: that list is where bots are unpinned and created.
  const openFleet = act(() => {
    deps.ctx.GetService("Dialog").Open("fleet");
  });
  // Who needs the user is listed first, in every layout. It leaves its place below until it is answered, except a bot the
  // layout is built around.
  const needy = list.filter((bot) => needsYou(stateOf(bot)));
  const stays = (bot) => (ANCHORED.includes(layout) && isMaster(bot)) || (layout === "teams" && list.some((other) => other.leader === bot.id));
  const rest = list.filter((bot) => !needy.includes(bot) || stays(bot));
  const draw = Lists.ids.includes(layout) ? Lists[layout] : layout === "grid" && names ? Lists.cards : FACES[layout];
  const face = Math.round(size * (needsSize() === "large" ? 1 : NEEDS_FACE));
  // A bot drawn twice moves only in its own place: its two faces would share one animation.
  const tile = (bot) => (stays(bot) ? stillTile(bot, face, false, true) : botTile(view, bot, face, order, isMaster(bot), true));
  const area = needy.length === 0 ? [] : [Lists.needs(needy, face, tile)];
  // Under the big ones only the layout knows where they end, so it places the list itself.
  const below = needsPlace() === "below" && rest.length > 0;
  const [header, ...rows] = rest.length === 0 ? [Lists.header([], openFleet)] : draw(view, rest, size, order, isMaster, isPinned, openFleet, names, below ? area : []);
  return [header, ...(below ? [] : area), ...rows];
}

/** The list of who needs the user: the size of its faces, and its place above or below the main and the pinned bots. */
const NEEDS_SIZES = ["small", "large"];
const NEEDS_PLACES = ["above", "below"];
function needsSize() {
  const saved = deps.getPrefs().sidebarNeedsSize;
  return NEEDS_SIZES.includes(saved) ? saved : NEEDS_SIZES[0];
}
function needsPlace() {
  const saved = deps.getPrefs().sidebarNeedsPlace;
  return NEEDS_PLACES.includes(saved) ? saved : NEEDS_PLACES[0];
}

// The layouts with the main bot in the middle of everything, and a small face in the list of who needs the user, next to the size of the bots.
const ANCHORED = ["starters", "recent", "teams", "orbit"];
const NEEDS_FACE = 2 / 3;

// ---------------------------------------------------------------------------------------------------------------------
// The preview in Settings: the chosen layout drawn with the user's bots, topped up with sample ones to a fleet of
// PREVIEW_FLEET so the many-bots behaviour shows. Nothing in it reacts: no press, no hover, no animation, so looking
// at it never opens a chat or makes a session.

const PREVIEW_FLEET = 12;
const PREVIEW_AVATARS = ["ghost", "rocket", "bunny", "brain", "star", "cloud", "mug", "sprout", "shield", "witch-hat", "controller", "cat"];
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
      // And some with a message not seen yet.
      previewNews: i === 0 || i === 4 || i === 6 ? { text: deps.t("settings.preview.line"), at: -i } : undefined,
    });
    i += 1;
  }
  return [list, (main ?? list[0]).id];
}

function layoutPreview(view, chosen) {
  const version = [...chosen, newsMode(), needsSize(), needsPlace(), fills(chosen[0]), deps.changed.Version(), deps.dataVersion(), deps.envVersion()].join("|");
  return Sprite.memo(view, "settings:preview", version, () => layoutPreviewBody(view, chosen));
}

function layoutPreviewBody(view, chosen) {
  const prefs = deps.getPrefs();
  const size = SIZES[prefs.sidebarSize ?? "medium"] ?? SIZES.medium;
  const [list, mainId] = previewFleet();
  const order = list.map((bot) => bot.id);
  preview = true;
  let body;
  try {
    body = layoutBody(view, list, chosen, size, order, mainId);
  } finally {
    preview = false;
  }
  return ui.col({ key: "preview", w: 232, gap: 0, pb: 8, radius: 10, fill: "surface-2", border: "border-weak" }, [
    ...body,
  ]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Many bots: the ways to share a narrow sidebar, chosen in Settings (`sidebarLayout`). The ones with names are in lists.js.

// "strip" (one sideways row) was dropped in 0.5.2: it cut bots off at the edge. A saved "strip" falls back to the default.
const LAYOUTS = [...Lists.ids, "awake", "pile", "starters", "recent", "grid", "teams", "spotlight", "orbit", "dock"];
// The layouts of faces, and whether each shows names until the user says otherwise (`sidebarNames`, one answer per layout).
// The lists always show them.
const NAMES = { awake: false, pile: false, starters: false, recent: false, grid: false, teams: true, spotlight: true, orbit: true, dock: false };
const GRID_ROWS = 3;
// Pinned bots (`bot.pinned`, toggled in the full list or in the bot's panel) are the ones the user wants big: every
// layout shows them at full size, ahead of the rest.
const DEFAULT_LAYOUT = "awake";
// Awake and asleep: how many bots stay full size, and how many sleeping heads the bunk shows before "+N".
const AWAKE = 3;
const BUNK_MAX = 14;

// Layouts that are gone, and the one that took their place. "cards" is the grid with names.
const MOVED = { cards: "grid", pack: "orbit" };

/** The layout in use and whether it shows names. */
function layoutOf(prefs) {
  const saved = MOVED[prefs.sidebarLayout] ?? prefs.sidebarLayout;
  const layout = LAYOUTS.includes(saved) ? saved : DEFAULT_LAYOUT;
  return [layout, prefs.sidebarNames?.[layout] ?? (prefs.sidebarLayout === "cards" || NAMES[layout] !== false)];
}

// The layouts that can complete the big ones up to AWAKE with the last bots used, and whether they do until the user says
// otherwise (`sidebarFill`, one answer per layout).
const FILLS = { awake: true, pile: false };
function fills(layout) {
  return deps.getPrefs().sidebarFill?.[layout] ?? FILLS[layout];
}

// Panel-local state of the sidebar (not persisted): the pile and the teams opened.
let pileOpen = false;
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
  const [state, age, blend] = preview ? [bot.previewState ?? "idle", 0, undefined] : deps.animation(bot);
  const awake = !preview && (hovered || isBusy(state) || needsYou(state));
  // Asleep it is a still picture: only its look counts.
  if (!awake && !preview) {
    const [avatarId, color] = avatarAndColor(bot);
    const version = [bot.name, avatarId, bot.material, color, mini, opts.bright === true, opts.asleep === true, newsOf(bot) !== null, selected(bot), pinText(opts.pin), deps.envVersion()].join("|");
    return Sprite.memo(view, "mini:" + bot.id, version, () => faceBody(bot, mini, order, opts, state, age, blend, awake));
  }
  return faceBody(bot, mini, order, opts, state, age, blend, awake);
}

function pinText(pin) {
  return pin === undefined ? "" : String(pin.left) + "," + String(pin.top);
}

function faceBody(bot, mini, order, opts, state, age, blend, awake) {
  const [avatarId, color] = avatarAndColor(bot);
  const children = [
    Sprite.node({
      key: "sprite",
      owner: "mini:" + bot.id,
      rank: rankOf(bot, state),
      avatar: avatarId,
      material: bot.material ?? "solid",
      color,
      state: awake ? state : "idle",
      // Eyes closed.
      mood: !awake && opts.asleep === true ? "happy" : undefined,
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
    children.push(...needsMark(state, mini));
  }
  children.push(...newsMark(bot, mini));
  return ui.frame({
    key: "m:" + bot.id,
    w: mini + 2,
    h: mini + 2,
    radius: 7,
    fill: selected(bot) && opts.plain !== true ? "surface-selected" : undefined,
    opacity: awake || opts.bright === true || needsYou(state) || newsOf(bot) !== null ? 1 : 0.55,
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

/** Rows of equal cells across the whole width, so every row of faces shares the same columns. */
function slots(key, nodes, cols, px, pt, justify) {
  const rows = [];
  for (let i = 0; i < nodes.length; i += cols) {
    const cells = [];
    for (let c = 0; c < cols; c++) {
      cells.push(ui.box({ key: "c" + String(c), grow: 1, w: 0, minW: 0, align: "center", justify }, nodes[i + c] === undefined ? [] : [nodes[i + c]]));
    }
    rows.push(ui.row({ key: key + String(i / cols), w: "full", px, pt, align: "end" }, cells));
  }
  return rows;
}

function stateOf(bot) {
  return preview ? bot.previewState ?? "idle" : deps.statusOf(bot);
}

/** Who needs the user first, then who has a new message, then who works, then the rest in their order: a small group never hides a bot that waits. */
function byNeed(bots) {
  const rank = (bot) => {
    const state = stateOf(bot);
    return needsYou(state) ? 0 : newsOf(bot) !== null ? 1 : isBusy(state) ? 2 : 3;
  };
  return bots.map((bot, index) => ({ bot, index, rank: rank(bot) })).sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.bot);
}

/** A big face, with its message over it and its name under it when the layout shows names. `room` is the width of its place. */
function bigFace(view, bot, size, order, master, names, room) {
  return names ? Lists.card(view, bot, size, order, master, false, { w: "full" }, room) : spoken(bot, size, botTile(view, bot, size, order, master), room);
}

/** One centred line under a face. */
function caption(key, text, more) {
  return ui.row({ key, w: "full", px: 10, justify: "center" }, [
    ui.box({ key: "b", minW: 0 }, [ui.text(text, { key: "t", size: 11, color: "text-weak", noWrap: true, truncate: true, ...more })]),
  ]);
}

/** How a message not seen yet shows: its first words in a bubble, only an icon, or nothing. */
const NEWS = ["words", "icon", "off"];
function newsMode() {
  const saved = deps.getPrefs().sidebarNews;
  return NEWS.includes(saved) ? saved : NEWS[0];
}

/** The last message of a bot when the user has not seen it, or null. One that needs the user has its "!" instead. */
function newsOf(bot) {
  if (newsMode() === "off" || needsYou(stateOf(bot))) {
    return null;
  }
  const line = preview ? bot.previewNews : deps.lastLine(bot);
  return line != null && (preview || line.unread) ? line : null;
}

/** The bots with a message not seen yet, the newest first. */
function writers(bots) {
  return bots.filter((bot) => newsOf(bot) !== null).sort((a, b) => (newsOf(b).at ?? 0) - (newsOf(a).at ?? 0));
}

// The width of the section's rows, to share it between columns.
const ROW_W = 216;
// A letter at the size of a bubble, in the widest font (monospace), and what the bubble has around its text.
const LETTER = 6.2;
const BUBBLE_PAD = 12;
const BUBBLE_MIN = 5;
const BUBBLE_MAX = 18;

/** The first whole words that fit in `max` letters: the text of a bubble does not shrink by itself. An emoji counts as two. */
function brief(text, max) {
  const wide = (part) => Array.from(part).reduce((sum, char) => sum + (char.codePointAt(0) > 0xffff ? 2 : 1), 0);
  const all = text.trim().replace(/\s+/g, " ");
  if (wide(all) <= max) {
    return all;
  }
  let start = "";
  for (const word of all.split(" ")) {
    const next = start === "" ? word : start + " " + word;
    if (wide(next) > max - 1) {
      break;
    }
    start = next;
  }
  if (start === "") {
    for (const char of Array.from(all)) {
      if (wide(start + char) > max - 1) {
        break;
      }
      start += char;
    }
  }
  return start.replace(/[\s.,;:…]+$/, "") + "…";
}

/** The bubble with the first words of a bot's new message, or null when it has none or they do not fit in `room`. */
function bubble(bot, room) {
  const max = Math.min(BUBBLE_MAX, Math.floor((room - BUBBLE_PAD) / LETTER));
  const news = newsOf(bot);
  if (news === null || newsMode() !== "words" || max < BUBBLE_MIN) {
    return null;
  }
  return ui.row({
    key: "bubble", h: 17, px: 5, align: "center", radius: 6, fill: "surface-2", border: "border-weak",
    role: preview ? undefined : "button", focusable: !preview, label: bot.name + ", " + news.text, help: bot.name + ": " + news.text,
    onPress: act(() => {
      deps.pressBot(bot);
    }),
  }, [ui.text(brief(news.text, max), { key: "t", size: 10, color: "text-strong", noWrap: true })]);
}

/** The dot that joins a bubble to the head under it. */
function tail() {
  return ui.box({ key: "tail", w: 5, h: 5, radius: 2.5, fill: "accent" });
}

/** The speech icon on a face with a new message, where no bubble fits or the user wants only icons. At the left: the star and the "!" are at the right. */
function newsMark(bot, size) {
  const side = size >= 40 ? 15 : size >= 28 ? 13 : 11;
  return newsOf(bot) === null ? [] : [ui.box({ key: "news", pin: { top: 0, left: 0 }, w: side, h: side, radius: side / 2, fill: "accent", align: "center", justify: "center" }, [
    ui.icon("speech-bubble", { key: "i", size: side - 4, color: "bg-base" }),
  ])];
}

/** A face with its bubble right over its head, or with the speech icon. */
function spoken(bot, size, face, room) {
  if (newsOf(bot) === null) {
    return face;
  }
  const says = bubble(bot, room);
  return says === null
    ? ui.frame({ key: "n:" + bot.id, w: size + 4, h: size + 4 }, [face, ...newsMark(bot, size)])
    : ui.col({ key: "n:" + bot.id, gap: 1, align: "center" }, [says, tail(), face]);
}

/** A row that starts with a face, with its bubble over that face. */
function spokenRow(bot, face, node) {
  const says = bubble(bot, ROW_W);
  return says === null ? node : ui.col({ key: "n:" + bot.id, w: "full", pt: 2 }, [
    ui.row({ key: "say", w: "full", pl: 6 }, [says]),
    ui.row({ key: "at", w: "full", h: 6, pl: 6 + Math.round(face / 2), align: "end" }, [tail()]),
    node,
  ]);
}

// How many small bots with a message come up at once in Awake and asleep; any others keep the icon below.
const WRITERS_UP = 3;

/** The big ones on top: the main and the pinned ones, then up to `up` small ones that wrote, then others until there are `places`. */
function castOf(list, isMaster, isPinned, up, places) {
  const lead = list.filter((bot) => isMaster(bot) || isPinned(bot));
  const small = byNeed(list.filter((bot) => !lead.includes(bot)));
  const first = writers(small).slice(0, up);
  const big = [...lead, ...first, ...small.filter((bot) => !first.includes(bot)).slice(0, Math.max(0, places - lead.length - first.length))];
  return { big, rest: list.filter((bot) => !big.includes(bot)) };
}

/** Rows of three big faces. */
function bigRows(view, bots, size, order, isMaster, names) {
  return slots("big", bots.map((bot) => bigFace(view, bot, size, order, isMaster(bot), names, ROW_W / 3)), 3, 6, 3);
}

// Awake and asleep: the main bot, the pinned ones and the ones at work stay full size; under a line the rest sleep,
// small and with their eyes closed, and wake under the pointer. A bot that starts working or writes climbs out on its own.
function awakeBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const { big, rest } = castOf(list, isMaster, isPinned, WRITERS_UP, fills("awake") ? AWAKE : 0);
  return [
    Lists.header(byNeed(rest).slice(BUNK_MAX), openAll),
    ...bigRows(view, big, size, order, isMaster, names),
    ...area,
    ...bunk(view, "sidebar.asleep", rest, size, order, { asleep: true }),
  ];
}

// The pile: the big ones, and the rest stacked in one button that opens as a compact list.
const PILE_FACES = 5;
const PILE_ROWS = 12;
function pileBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const { big, rest } = castOf(list, isMaster, isPinned, 0, fills("pile") ? AWAKE : 0);
  const open = pileOpen && !preview && rest.length > 0;
  // Who has something new goes first, the newest at the front with its bubble, so it is not left under the pile.
  const news = writers(rest);
  const first = [...news, ...byNeed(rest).filter((bot) => !news.includes(bot))];
  const kept = first.slice(0, PILE_ROWS);
  const rows = [
    Lists.header(open ? first.slice(PILE_ROWS) : [], openAll),
    ...bigRows(view, big, size, order, isMaster, names),
    ...area,
  ];
  if (rest.length === 0) {
    return rows;
  }
  const face = size >= 60 ? 34 : size <= 32 ? 22 : 28;
  const step = Math.round(face * 0.68);
  const faces = first.slice(0, PILE_FACES);
  const help = deps.t(open ? "sidebar.pile.close" : "sidebar.pile.open");
  const foot = ui.row({
    key: "toggle", w: "full", h: open ? 24 : face + 10, px: 6, gap: 8, align: "center", radius: 8, hover: preview ? undefined : "surface-hover",
    role: preview ? undefined : "button", focusable: !preview, label: help, help,
    onPress: act(() => {
      pileOpen = !open;
      deps.changed.Fire();
    }),
  }, [
    open
      ? ui.text(deps.t("sidebar.others", { n: rest.length }), { key: "t", size: 11, color: "text-weaker", noWrap: true })
      : ui.frame({ key: "pile", w: step * (faces.length - 1) + face + 4, h: face + 4 }, faces.map((bot, i) =>
        ui.box({ key: "p:" + bot.id, pin: { left: i * step, top: 0 }, w: face + 4, h: face + 4 }, [
          restingTile(view, bot, face, order, false),
          ...(i === 0 && newsMode() === "words" ? [] : newsMark(bot, face)),
        ]))),
    ui.box({ key: "gap", grow: 1, minW: 0 }),
    ...(open ? [] : [ui.text("+" + String(rest.length), { key: "n", size: 12, color: "text-weak", noWrap: true })]),
    ui.icon(open ? "chevron-down" : "chevron-right", { key: "i", size: 14, color: "text-weaker" }),
  ]);
  rows.push(ui.col({ key: "foot", w: "full", px: 6, pt: 6 }, [open ? foot : spokenRow(faces[0], face, foot)]));
  if (open) {
    rows.push(ui.col({ key: "list", w: "full", px: 4, gap: 1 }, kept.map((bot) => Lists.nameRow(view, bot, size, order, false))));
  }
  return rows;
}

/** The small faces under a titled line. One that needs the user takes the place of the last ones rather than being left out. */
function bunk(view, title, bots, size, order, opts) {
  if (bots.length === 0) {
    return [];
  }
  const kept = byNeed(bots).slice(0, BUNK_MAX);
  const mini = size >= 60 ? 26 : size <= 32 ? 18 : 22;
  return [
    ui.row({ key: "night", w: "full", px: 10, pt: 6, pb: 2, gap: 8, align: "center" }, [
      ui.text(deps.t(title, { n: bots.length }), { key: "t", size: 11, color: "text-weaker", noWrap: true }),
      ui.box({ key: "line", grow: 1, h: 1, fill: "border-weak" }),
    ]),
    ...slots("bunk", bots.filter((bot) => kept.includes(bot)).map((bot) => miniFace(view, bot, mini, order, opts)), 7, 6, 3),
  ];
}

// How much bigger the main bot is in the layouts that are built around it.
const LEAD = 1.3;

// Starters and bench: the main bot in the middle, bigger, with a starter at each side; the rest on the bench. The pinned
// ones start, then the oldest. Nobody changes place with use or with work, so each bot is always found where it was.
function startersBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const main = list.find(isMaster) ?? list[0];
  const age = (bot) => bot.createdAt ?? Number.MAX_SAFE_INTEGER;
  const others = list.filter((bot) => bot !== main).sort((a, b) => age(a) - age(b));
  const pinned = others.filter(isPinned);
  const starters = [...pinned, ...others.filter((bot) => !isPinned(bot)).slice(0, Math.max(0, 2 - pinned.length))];
  const bench = others.filter((bot) => !starters.includes(bot));
  const lead = Math.round(size * LEAD);
  const side = (key, bot) => ui.box({ key, grow: 1, w: 0, minW: 0, align: "center", justify: "center" }, bot === undefined ? [] : [bigFace(view, bot, size, order, false, names, (ROW_W - lead - 12) / 2)]);
  return [
    Lists.header(byNeed(bench).slice(BUNK_MAX), openAll),
    ui.row({ key: "podium", w: "full", px: 6, pt: 2, align: "end" }, [
      side("left", starters[0]),
      ui.box({ key: "lead", w: lead + 12, align: "center", justify: "center" }, [bigFace(view, main, lead, order, isMaster(main), names, lead + 12)]),
      side("right", starters[1]),
    ]),
    ...slots("starters", starters.slice(2).map((bot) => bigFace(view, bot, size, order, false, names, ROW_W / 3)), 3, 6, 2, "center"),
    ...area,
    ...bunk(view, "sidebar.bench", bench, size, order, { bright: true }),
  ];
}

// Latest chats: the main bot at the left, bigger, and beside it the last ones used; the earlier ones wait below.
const RECENT = 4;
function recentBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const main = list.find(isMaster) ?? list[0];
  const pinned = list.filter((bot) => isPinned(bot) && bot !== main);
  // `list` comes with the last ones used first (sortBots).
  const rest = list.filter((bot) => bot !== main && !pinned.includes(bot));
  const earlier = rest.slice(RECENT);
  const lead = Math.round(size * LEAD);
  const face = Math.round(size * 0.7);
  return [
    Lists.header(byNeed(earlier).slice(BUNK_MAX), openAll),
    ui.row({ key: "latest", w: "full", px: 6, pt: 2, align: "center" }, [
      ui.box({ key: "lead", grow: 1, w: 0, minW: 0, align: "center", justify: "center" }, [bigFace(view, main, lead, order, isMaster(main), names, ROW_W / 2)]),
      ...(rest.length === 0 ? [] : [ui.col({ key: "chats", grow: 1, w: 0, minW: 0 },
        slots("chats", rest.slice(0, RECENT).map((bot) => bigFace(view, bot, face, order, false, names, ROW_W / 4)), 2, 0, 0, "center"))]),
    ]),
    ...slots("pinned", pinned.map((bot) => bigFace(view, bot, size, order, false, names, ROW_W / 3)), Math.min(3, pinned.length), 6, 2, "center"),
    ...area,
    ...bunk(view, "sidebar.earlier", earlier, size, order, {}),
  ];
}

// The grid: pinned bots in a full-size row on top, then everyone else in equal columns, in order of use. The section
// never grows past GRID_ROWS rows. With names it is Lists.cards.
function gridBody(view, list, size, order, isMaster, isPinned, openAll, _names, area) {
  const cols = size <= 32 ? 4 : 3;
  const loose = list.filter((bot) => !isPinned(bot));
  const shown = byNeed(loose).slice(0, cols * GRID_ROWS);
  return [
    Lists.header(loose.filter((bot) => !shown.includes(bot)), openAll),
    ...slots("pinned", list.filter(isPinned).map((bot) => bigFace(view, bot, size, order, isMaster(bot), false, ROW_W / 3)), 3, 6, 2),
    ...area,
    ...slots("grid", loose.filter((bot) => shown.includes(bot)).map((bot) => bigFace(view, bot, Math.round(size * 0.9), order, isMaster(bot), false, ROW_W / cols)), cols, 6, 4),
  ];
}

// Teams: every bot belongs to a leader (its `leader`, set in its panel, or the main bot). Each leader stands beside its
// squad, whose faces open their own chats; the chevron lists the squad with names, hanging from a line.
const SQUAD_MAX = 5;
function teamsBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const ids = new Set(list.map((bot) => bot.id));
  const main = list.find(isMaster) ?? list[0];
  const follows = (bot) => typeof bot.leader === "string" && ids.has(bot.leader) && bot.leader !== bot.id;
  const leaderIds = new Set([main.id, ...list.filter(follows).map((bot) => bot.leader)]);
  const teams = {};
  for (const bot of list) {
    if (!leaderIds.has(bot.id)) {
      const leader = follows(bot) ? bot.leader : main.id;
      (teams[leader] = teams[leader] ?? []).push(bot);
    }
  }
  const mini = size >= 60 ? 24 : size <= 32 ? 16 : 20;
  const bigRow = (bot, under, end) => spokenRow(bot, size, ui.row({ key: "lead:" + bot.id, w: "full", px: 6, pt: 2, gap: 8, align: "center" }, [
    newsMode() === "words" ? botTile(view, bot, size, order, isMaster(bot)) : spoken(bot, size, botTile(view, bot, size, order, isMaster(bot)), 0),
    ui.col({ key: "text", grow: 1, minW: 0, gap: 3 }, [
      ...(names ? [ui.box({ key: "who", w: "full", minW: 0, onPress: act(() => deps.pressBot(bot)) }, [Lists.nameText(bot, { weight: "medium" })])] : []),
      ...under,
    ]),
    ...end,
  ]));
  const rows = [Lists.header([], openAll)];
  for (const leader of list.filter((bot) => leaderIds.has(bot.id))) {
    const members = teams[leader.id] ?? [];
    const squad = byNeed(members.filter((bot) => !isPinned(bot)));
    const open = !preview && openTeams[leader.id] === true && squad.length > 0;
    const shown = squad.length <= SQUAD_MAX ? squad : squad.slice(0, SQUAD_MAX - 1);
    const help = deps.t(open ? "sidebar.team.close" : "sidebar.team.open", { name: leader.name });
    const under = open || squad.length === 0 ? [] : [ui.row({ key: "squad", w: "full", gap: 3, align: "center" }, [
      ...shown.map((bot) => miniFace(view, bot, mini, order, { bright: true })),
      ...(squad.slice(shown.length).some((bot) => newsOf(bot) !== null) ? [Lists.dot("accent", "news")] : []),
      ...(squad.length > shown.length ? [ui.text("+" + String(squad.length - shown.length), { key: "more", size: 11, color: "text-weaker", noWrap: true })] : []),
    ])];
    rows.push(bigRow(leader, under, squad.length === 0 ? [] : [ui.iconButton({
      key: "toggle", icon: open ? "chevron-down" : "chevron-right", label: help, help, variant: "ghost", size: "small",
      onPress: act(() => {
        openTeams[leader.id] = !open;
        deps.changed.Fire();
      }),
    })]));
    if (open) {
      rows.push(ui.frame({ key: "team:" + leader.id, w: "full" }, [
        ui.box({ key: "line", pin: { left: 8 + Math.round(size / 2), top: 2, bottom: 12 }, w: 1, fill: "border-weak" }),
        ui.col({ key: "rows", w: "full", pl: 14 + Math.round(size / 2), pr: 4, gap: 1 }, squad.map((bot) => Lists.nameRow(view, bot, size, order, false))),
      ]));
    }
    // A pinned member stands at full size under its team instead of hiding in the squad.
    rows.push(...members.filter(isPinned).map((bot) => bigRow(bot, [], [])));
  }
  rows.push(...area);
  return rows;
}

// The spotlight: one bot at a time, the one that matters now: the open chat, else who works,
// else the main bot. It stands out by its plate, at the size of any big bot; the rest wait under it.
const AUDIENCE_MAX = 14;
function spotlightBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const star = list.find(selected)
    ?? list.find((bot) => isBusy(stateOf(bot)))
    ?? list.find(isMaster)
    ?? list[0];
  const rest = list.filter((bot) => bot !== star);
  const loose = byNeed(rest.filter((bot) => !isPinned(bot)));
  const shown = loose.slice(0, AUDIENCE_MAX);
  const rows = [
    Lists.header(loose.slice(AUDIENCE_MAX), openAll),
    ui.row({ key: "stage", w: "full", px: 8, pb: 4 }, [names
      ? Lists.leadRow(view, star, size, order, isMaster(star), { border: "border-weak" })
      : ui.row({ key: "plate", w: "full", py: 4, radius: 10, border: "border-weak", align: "center", justify: "center" }, [bigFace(view, star, size, order, isMaster(star), false, ROW_W)])]),
  ];
  const pinned = rest.filter(isPinned);
  rows.push(...slots("pinned", pinned.map((bot) => bigFace(view, bot, size, order, isMaster(bot), names, ROW_W / 3)), Math.min(3, pinned.length), 6, 4));
  rows.push(...area);
  const mini = size >= 60 ? 26 : size <= 32 ? 18 : 22;
  if (shown.length > 0) {
    rows.push(ui.row({ key: "audience", w: "full", px: 8, pt: 6, gap: 5, wrap: true, justify: "center", align: "center" }, shown.map((bot) => miniFace(view, bot, mini, order, { bright: true }))));
  }
  return rows;
}

// The orbit: the main bot in the middle and the others around it on a ring, clockwise from the top: who needs the user,
// who works, then the ones used last.
const ORBIT_MAX = 8;
const FIELD_W = 208;
const ORBIT_SAYS = 80;
function orbitBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const main = list.find(isMaster) ?? list[0];
  const pinned = list.filter((bot) => isPinned(bot) && bot !== main);
  const rest = byNeed(list.filter((bot) => bot !== main && !pinned.includes(bot)));
  const around = rest.slice(0, ORBIT_MAX);
  const mini = Math.round(size * 0.6);
  const ring = Math.round(size * 2.4);
  const height = ring + mini + 4;
  const middle = height / 2;
  const says = bubble(main, ORBIT_SAYS);
  const faces = [ui.box({ key: "lead", pin: { left: (FIELD_W - size - 4) / 2, top: middle - size / 2 - 2 }, w: size + 4, h: size + 4 }, [botTile(view, main, size, order, isMaster(main)), ...(says === null ? newsMark(main, size) : [])])];
  if (says !== null) {
    faces.unshift(ui.col({ key: "says", pin: { left: (FIELD_W - ORBIT_SAYS) / 2, top: middle - size / 2 - 22 }, w: ORBIT_SAYS, gap: 1, align: "center" }, [says, tail()]));
  }
  around.forEach((bot, i) => {
    const angle = (i / around.length) * Math.PI * 2 - Math.PI / 2;
    faces.push(miniFace(view, bot, mini, order, { bright: true, pin: {
      left: Math.round(FIELD_W / 2 + (Math.cos(angle) * ring) / 2 - mini / 2 - 1),
      top: Math.round(middle + (Math.sin(angle) * ring) / 2 - mini / 2 - 1),
    } }));
  });
  if (around.length > 0) {
    // Last of the pinned siblings, so the faces are painted over the ring.
    faces.push(ui.box({ key: "ring", pin: { left: (FIELD_W - ring) / 2, top: middle - ring / 2 }, w: ring, h: ring, radius: ring / 2, border: "border-weak" }));
  }
  return [
    Lists.header(rest.slice(ORBIT_MAX), openAll),
    ...slots("pinned", pinned.map((bot) => bigFace(view, bot, size, order, false, names, ROW_W / 3)), Math.min(3, pinned.length), 6, 2),
    ui.row({ key: "orbit", w: "full", justify: "center" }, [ui.frame({ key: "faces", w: FIELD_W, h: height }, faces)]),
    ...(names ? [caption("name", main.name)] : []),
    ...area,
  ];
}

// The dock: a single line, the layout that takes the least room.
function dockBody(view, list, size, order, isMaster, isPinned, openAll, names, area) {
  const cols = names || size >= 60 ? 4 : size <= 32 ? 6 : 5;
  const first = list.filter((bot) => isMaster(bot) || isPinned(bot));
  const line = [...first, ...byNeed(list.filter((bot) => !first.includes(bot)))].slice(0, Math.max(cols, first.length));
  const face = Math.min(size, names ? 40 : 38);
  return [
    Lists.header(list.filter((bot) => !line.includes(bot)), openAll),
    ...slots("dock", line.map((bot) => bigFace(view, bot, isPinned(bot) ? Math.min(size, 48) : face, order, isMaster(bot), names, ROW_W / Math.min(cols, line.length))), Math.min(cols, line.length), 6, 2),
    ...area,
  ];
}
const FACES = { awake: awakeBody, pile: pileBody, starters: startersBody, recent: recentBody, grid: gridBody, teams: teamsBody, spotlight: spotlightBody, orbit: orbitBody, dock: dockBody };

function newDialog(view, _props) {
  if (draftEditors === null) {
    draftEditors = {
      name: Fields.create(deps.ctx, ""),
      description: Fields.create(deps.ctx, ""),
      instructions: Fields.create(deps.ctx, ""),
      agentId: Fields.create(deps.ctx, ""),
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

// Everything but who the bot is has a default that works and can be changed later in its panel.
let moreOpen = false;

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
  const create = async () => {
    const typedName = Model.trim(editors.name.Text());
    const adoptId = Model.trim(editors.agentId.Text());
    const name = typedName !== "" ? typedName : adoptId;
    if (name === "") {
      deps.toast.Show({ title: deps.t("toast.error"), description: deps.t("new.nameRequired"), variant: "error" });
      editors.name.Focus();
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
      moreOpen = false;
      dialog.Close();
      deps.openChat(made);
    }
  };
  return ui.col({ key: "form", w: "full", gap: 12 }, [
    ui.field({ key: "name", editor: editors.name, w: "full", placeholder: deps.t("config.name"), onSubmit: create }),
    ui.field({ key: "description", editor: editors.description, w: "full", placeholder: deps.t("config.description"), onSubmit: create }),
    Panel().multilineField(view, "instructions", editors.instructions, 96, deps.t("config.instructions.placeholder")),
    Panel().avatarGrid(view, "new", draft.avatar, draft.material, draft.color, pickAvatar),
    ...(moreOpen ? newOptions(view, pickAvatar) : []),
    ui.row({ key: "actions", w: "full", gap: 8, justify: "between", align: "center" }, [
      ui.button({
        key: "more",
        text: deps.t(moreOpen ? "new.less" : "new.more"),
        variant: "ghost",
        onPress: () => {
          moreOpen = !moreOpen;
          deps.changed.Fire();
        },
      }),
      ui.button({
        text: draft.busy ? deps.t("new.creating") : deps.t("new.create"),
        variant: "primary",
        loading: draft.busy,
        onPress: create,
      }),
    ]),
  ]);
}

function newOptions(view, pickAvatar) {
  return [
    Panel().materialChips(view, "new", draft.avatar, draft.material, (material) => {
      draft.material = material;
      deps.changed.Fire();
    }, pickAvatar),
    Panel().swatches(view, draft.color, (hex) => {
      draft.color = hex;
      deps.changed.Fire();
    }),
    ui.settingsList({ key: "options" }, [
      ui.settingsRow({ id: "base", title: deps.t("new.base"), description: deps.t("config.base.description") }, ui.select({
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
      })),
      ui.settingsRow({ id: "permission", title: deps.t("config.permissions"), description: deps.t("perm." + draft.permission + ".about") }, ui.select({
        key: "permission",
        value: draft.permission,
        options: Panel().permissionOptions(),
        onChange: (event) => {
          draft.permission = event.value ?? "ask";
          deps.changed.Fire();
        },
      })),
      ui.settingsRow({ id: "model", title: deps.t("config.model") }, ui.select({
        key: "model",
        value: draft.model,
        options: Panel().modelOptions(),
        onChange: (event) => {
          draft.model = event.value ?? "";
          deps.changed.Fire();
        },
      })),
    ]),
    ui.field({ key: "agentId", editor: draftEditors.agentId, w: "full", placeholder: deps.t("new.agentId.placeholder") }),
  ];
}

// The fleet list: every bot, searchable, one press from its chat. The sidebar is an access strip and stays capped, so
// this is where "all of them" lives — and the only path to a bot the strip does not show.
let fleetEditor = null;

function fleet(view, _props) {
  if (fleetEditor === null) {
    fleetEditor = Fields.create(deps.ctx, "");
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
      ui.text(deps.t("status." + status), { key: "status", size: 11, color: stateColor(status), noWrap: true }),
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
    focusable: true,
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
  // With many bots, the ones that wait for the user come first.
  const all = sortedBots();
  const waits = (bot) => needsYou(deps.statusOf(bot));
  let firstHit = null;
  for (const bot of [...all.filter(waits), ...all.filter((one) => !waits(one))]) {
    const hay = ((bot.name ?? "") + " " + (bot.description ?? "") + " " + (bot.agentId ?? "")).toLowerCase();
    if (query !== "" && hay.indexOf(query) < 0) {
      continue;
    }
    firstHit = firstHit ?? bot;
    rows.push(fleetRow(view, bot));
  }
  if (rows.length === 0) {
    rows.push(ui.text(deps.t("fleet.empty"), { key: "empty", size: 12, color: "text-weak", px: 2, py: 6 }));
  }
  return ui.col({ key: "fleet", w: "full", gap: 10, pad: 14 }, [
    ui.field({ key: "query", editor: fleetEditor, w: "full", placeholder: deps.t("fleet.search"), onSubmit: () => {
      // Enter opens the first match: name, Enter, and you are in its chat.
      if (query !== "" && firstHit !== null) {
        dialog.Close();
        deps.openChat(firstHit);
      }
    } }),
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

// Call settings (optional call/ feature). The call server owns them (in the plugin data folder: callsettings.json and
// .env; standalone without RUNE_CALL_DATA_DIR: call/callsettings.json and call/.env); this page
// only reads and writes them through deps.call. Key values go out once on Save and are never read back: the server
// answers "set / not set" only.
const CALL_PROVIDERS = ["fish", "opencode-local", "opencode", "openai", "elevenlabs", "grok"];
// The voice services and the keys each one takes; the first is the one it cannot work without.
const CALL_SERVICES = [["fish", ["FISH_API_KEY", "FISH_AGENT_ID"]], ["elevenlabs", ["ELEVENLABS_API_KEY", "ELEVENLABS_AGENT_ID"]], ["openai", ["OPENAI_API_KEY"]], ["grok", ["XAI_API_KEY"]]];
const CALL_OPTIONS = ["closeOnHangup", "autoDial", "captions", "openChat"];
// Agent id rows pick from the account's agents by name; the API key row each list depends on.
const CALL_AGENT_ROWS = { FISH_AGENT_ID: "fish", ELEVENLABS_AGENT_ID: "elevenlabs" };
const CALL_AGENT_KEYS = { FISH_API_KEY: "fish", ELEVENLABS_API_KEY: "elevenlabs" };
// agents[provider]: null (not fetched) or { loading, ok, reason, list: [{ id, name }], current }. manual[name]: paste field.
// trying[botId]: a "Try voice" sample is being fetched for that bot.
const callUi = { loading: false, loaded: false, error: null, settings: null, keys: null, openBotId: null, openService: null, instr: {}, instrSaved: {}, keyEditors: {}, busy: {}, agents: {}, manual: {}, trying: {}, playingBot: null, playTimer: null };
// The stored provider is one value; Settings shows it as two choices. "opencode" is Fish's voice with the bot's own
// OpenCode model talking. ElevenLabs and OpenAI only have their own model talking for now.
const CALL_VOICE_PROVIDERS = ["fish", "elevenlabs", "openai", "grok"];
const callVoiceOf = (provider) => (provider === "opencode" || provider === "opencode-local" ? "fish" : provider);

// The providers whose agent rows load on their own when a bot's call settings or a voice service open. Only handlers
// call this: a render never starts a request.
const CALL_AGENT_PROVIDERS = Array.from(new Set(Object.values(CALL_AGENT_ROWS)));
function ensureCallAgents() {
  if (deps.call == null || callUi.settings == null || (callUi.openBotId == null && callUi.openService == null)) {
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
    callUi.instr[bot.id] = Fields.create(deps.ctx, savedInstr);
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
        Panel().multilineField(view, bot.id + ":callInstr", editor, 80, deps.t("call.instructions.placeholder")),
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

/** Green "Set" when configured, muted when not. */
function keyStatus(key, isSet) {
  return ui.row({ key: "status-" + key, gap: 6, align: "center" }, [
    ui.box({ w: 6, h: 6, radius: 3, fill: isSet ? "status-success" : "text-weaker" }),
    ui.text(deps.t(isSet ? "call.keys.set" : "call.keys.notSet"), {
      size: 12,
      weight: isSet ? "medium" : "regular",
      color: isSet ? "status-success" : "text-weaker",
    }),
  ]);
}

function callKeyRow(name) {
  if (callUi.keyEditors[name] == null) {
    callUi.keyEditors[name] = Fields.create(deps.ctx, "");
  }
  const editor = callUi.keyEditors[name];
  const isSet = callUi.keys != null && callUi.keys[name] === true;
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
  const controls = [keyStatus(name, isSet)].concat(isAgent ? agentControls(name, pasteControls, clearButton) : pasteControls);
  return ui.settingsRow({ id: "key-" + name, title: deps.t("call.key." + name) }, ui.col({ gap: 6, w: 320 }, controls));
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
  // One line for each service; its keys show only while it is open.
  const isSetKey = (name) => callUi.keys != null && callUi.keys[name] === true;
  const keyRows = [];
  for (const [service, names] of CALL_SERVICES) {
    const ready = isSetKey(names[0]);
    const open = callUi.openService === service;
    keyRows.push(ui.settingsRow({ id: "service-" + service, title: deps.t("call.voiceProvider." + service) }, ui.row({ gap: 8, align: "center" }, [
      keyStatus("service-" + service, ready),
      ui.button({
        key: "open",
        text: deps.t(open ? "call.keys.close" : ready ? "call.keys.change" : "call.keys.setup"),
        variant: "ghost",
        size: "small",
        onPress: () => {
          callUi.openService = open ? null : service;
          ensureCallAgents();
          deps.changed.Fire();
        },
      }),
    ])));
    if (open) {
      keyRows.push(...names.map(callKeyRow), ui.settingsRow({ id: "keysNote", title: "", description: deps.t("call.keys.note") }));
    }
  }
  const options = callUi.settings.options ?? {};
  const optionRows = CALL_OPTIONS.map((name) => ui.settingsRow({
    id: "opt-" + name,
    title: deps.t("call.option." + name),
    // The others say it all in their title.
    description: name === "autoDial" ? deps.t("call.option.autoDial.description") : undefined,
  }, ui.switch({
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
    ui.settingsList({ title: deps.t("call.keys.title") }, keyRows),
  ];
}

function dockOptions() {
  const layout = deps.dock.layout();
  if (!layout || !deps.dock.running()) return [];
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

// The page's tabs: what is used often first, what is set once last. Each search entry (init.js) opens its own.
const SETTINGS_TABS = ["bots", "sidebar", "calls", "advanced"];
const SETTINGS_TAB_OF = {
  new: "bots", material: "bots",
  layout: "sidebar", dashboard: "sidebar", names: "sidebar", size: "sidebar", follow: "sidebar", composerBot: "sidebar",
  callOpenMode: "calls", callFrame: "calls",
  root: "advanced", remote: "advanced", edgeDock: "advanced", bloodpi: "advanced",
};
let settingsTab = "bots";
let settingsTarget;

function settings(view, props) {
  // `target` is the entry search is revealing: its tab opens once, and the user can leave it.
  const target = props?.target;
  if (target !== settingsTarget) {
    settingsTarget = target;
    settingsTab = SETTINGS_TAB_OF[target] ?? settingsTab;
  }
  if (settingsTab === "calls" && deps.call == null) {
    settingsTab = "bots";
  }
  const editors = [rootEditor, remoteUrlEditor, remoteTokenEditor].concat(Object.values(callUi.keyEditors), Object.values(callUi.instr));
  return Sprite.memo(view, "settings", deps.version() + "|" + settingsTab + "|" + editorsVersion(editors), () => settingsBody(view));
}

function settingsBody(view) {
  const tabs = SETTINGS_TABS.filter((id) => id !== "calls" || deps.call != null).map((id) => ui.button({
    key: id,
    text: deps.t("settings.tab." + id),
    variant: settingsTab === id ? "primary" : "ghost",
    size: "small",
    onPress: () => {
      settingsTab = id;
      if (id === "calls" && !callUi.loaded) {
        loadCall();
      }
      deps.changed.Fire();
    },
  }));
  const sections = { bots: botsTab, sidebar: sidebarTab, calls: callSections, advanced: advancedTab }[settingsTab](view);
  return ui.col({ gap: 14, pad: 16 }, [ui.row({ key: "tabs", w: "full", gap: 4, wrap: true }, tabs), ...sections]);
}

function botsTab(view) {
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
    // Only with the host's confirmation dialog: on 1.13 the two-press remove stays in the bot's panel.
    if (canConfirm) {
      buttons.push(ui.iconButton({
        key: "remove",
        icon: "trash",
        label: deps.t("config.remove") + " " + bot.name,
        help: deps.t("config.remove"),
        variant: "ghost",
        onPress: async () => {
          const ok = await dialog.ConfirmAsync({
            title: deps.t("config.remove.title", { name: bot.name }),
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
        count: (bot.memories ?? []).length,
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
  botRows.push(ui.settingsRow({ id: "material", title: deps.t("settings.material") }, ui.select({
    key: "material",
    value: Avatar.material(prefs.defaultMaterial),
    options: Avatar.MATERIALS.map((id) => ({ value: id, label: deps.t("material." + id) })),
    onChange: (event) => {
      deps.setPref("defaultMaterial", event.value ?? "solid");
      draft.material = event.value ?? "solid";
    },
  })));
  return [ui.settingsList({ title: deps.t("settings.bots") }, botRows), ...(openCallSection != null ? [openCallSection] : [])];
}

function sidebarTab(view) {
  const prefs = deps.getPrefs();
  const [layout, names] = layoutOf(prefs);
  const mode = Model.dashboardMode(prefs);
  return [ui.settingsList({}, [
    ui.settingsRow({ id: "layoutPreview", title: deps.t("settings.preview") }, layoutPreview(view, [layout, names])),
    ui.settingsRow({ id: "layout", title: deps.t("settings.layout"), description: deps.t("settings.layout." + layout + ".about") }, ui.select({
      key: "layout",
      value: layout,
      options: LAYOUTS.map((id) => ({ value: id, label: deps.t("settings.layout." + id) })),
      onChange: (event) => {
        deps.setPref("sidebarLayout", event.value ?? DEFAULT_LAYOUT);
      },
    })),
    ui.settingsRow({ id: "dashboard", title: deps.t("dashboard.title"), description: deps.t("settings.dashboard." + mode + ".about") }, ui.select({
      key: "dashboard",
      value: mode,
      options: ["on", "panel", "off"].map((id) => ({ value: id, label: deps.t("settings.dashboard." + id) })),
      onChange: (event) => {
        deps.setPref("dashboard", event.value ?? "on");
      },
    })),
    ...(NAMES[layout] === undefined ? [] : [ui.settingsRow({ id: "names", title: deps.t("settings.names"), description: deps.t("settings.names.description") }, ui.switch({
      key: "names",
      checked: names,
      label: deps.t("settings.names"),
      onChange: (event) => {
        deps.setPref("sidebarNames", { ...(deps.getPrefs().sidebarNames ?? {}), [layout]: event.checked === true });
      },
    }))]),
    ...(FILLS[layout] === undefined ? [] : [ui.settingsRow({ id: "fill", title: deps.t("settings.fill"), description: deps.t("settings.fill.description") }, ui.switch({
      key: "fill",
      checked: fills(layout),
      label: deps.t("settings.fill"),
      onChange: (event) => {
        deps.setPref("sidebarFill", { ...(deps.getPrefs().sidebarFill ?? {}), [layout]: event.checked === true });
      },
    }))]),
    ui.settingsRow({ id: "needsPlace", title: deps.t("settings.needsPlace"), description: deps.t("settings.needsPlace.description") }, ui.select({
      key: "needsPlace",
      value: needsPlace(),
      options: NEEDS_PLACES.map((id) => ({ value: id, label: deps.t("settings.needsPlace." + id) })),
      onChange: (event) => {
        deps.setPref("sidebarNeedsPlace", event.value ?? NEEDS_PLACES[0]);
      },
    })),
    ui.settingsRow({ id: "needsSize", title: deps.t("settings.needsSize"), description: deps.t("settings.needsSize.description") }, ui.select({
      key: "needsSize",
      value: needsSize(),
      options: NEEDS_SIZES.map((id) => ({ value: id, label: deps.t("settings.size." + id) })),
      onChange: (event) => {
        deps.setPref("sidebarNeedsSize", event.value ?? NEEDS_SIZES[0]);
      },
    })),
    ui.settingsRow({ id: "news", title: deps.t("settings.news"), description: deps.t("settings.news.description") }, ui.select({
      key: "news",
      value: newsMode(),
      options: NEWS.map((id) => ({ value: id, label: deps.t("settings.news." + id) })),
      onChange: (event) => {
        deps.setPref("sidebarNews", event.value ?? NEWS[0]);
      },
    })),
    ui.settingsRow({ id: "size", title: deps.t("settings.size") }, ui.select({
      key: "size",
      value: prefs.sidebarSize ?? "medium",
      options: ["small", "medium", "large"].map((id) => ({ value: id, label: deps.t("settings.size." + id) })),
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
    ui.settingsRow({ id: "composerBot", title: deps.t("settings.composerBot"), description: deps.t("settings.composerBot.description") }, ui.switch({
      key: "composerBot",
      checked: Model.composerBotVisible(prefs),
      label: deps.t("settings.composerBot"),
      onChange: (event) => {
        deps.setPref("composerBot", event.checked === true);
      },
    })),
  ])];
}

// What is set once: other programs, where the bots live, and whose avatars these are.
function advancedTab() {
  const prefs = deps.getPrefs();
  const savedRoot = typeof prefs.botsRoot === "string" ? prefs.botsRoot : "";
  if (rootEditor === null) {
    rootEditor = Fields.create(deps.ctx, savedRoot);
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
    remoteUrlEditor = Fields.create(deps.ctx, savedRemoteUrl);
    remoteTokenEditor = Fields.create(deps.ctx, savedRemoteToken);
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
  return [
    ...(deps.dock ? [ui.settingsList({ title: deps.t("dock.title") }, [
      ui.settingsRow({ id: "edgeDock", title: deps.t("dock.enable"), description: deps.t("dock.description") }, ui.switch({
        key: "edgeDock", label: deps.t("dock.enable"), checked: deps.dock.running(),
        onChange: (event) => deps.dock.toggle(event.checked === true),
      })),
      ...dockOptions(),
    ])] : []),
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
    ui.settingsList({ title: deps.t("settings.files") }, [
      ui.settingsRow({ id: "root", title: deps.t("workspace.title"), description: deps.t("workspace.description") }, ui.col({ gap: 8, w: 320 }, [
        ui.field({ key: "botsRoot", editor: rootEditor, w: "full", placeholder: deps.t("workspace.placeholder"), onSubmit: saveRoot }),
        ui.row({ gap: 6, justify: "end" }, rootButtons),
      ])),
      ui.settingsRow({ id: "remote", title: deps.t("settings.remote.title"), description: deps.t("settings.remote.description") }, ui.col({ gap: 8, w: 320 }, [
        ui.field({ key: "botsRemoteUrl", editor: remoteUrlEditor, w: "full", placeholder: deps.t("settings.remote.urlPlaceholder"), onSubmit: saveRemote }),
        ui.field({ key: "botsRemoteToken", editor: remoteTokenEditor, secure: true, w: "full", placeholder: deps.t("settings.remote.token"), onSubmit: saveRemote }),
        ui.row({ gap: 6, justify: "end" }, [ui.button({ text: deps.t("settings.remote.save"), variant: "neutral", onPress: saveRemote })]),
      ])),
    ]),
    ui.settingsList({ title: deps.t("settings.about") }, [
      ui.settingsRow({ id: "avatars", title: deps.t("settings.avatars"), description: deps.t("settings.avatars.description") }),
    ]),
  ];
}


V.forgetBot = function (id) {
  panelModule?.forgetBot(id); // nothing to forget before it loads
};

/** The bot the panel shows: the one whose chat it stands beside, and the selected one in any other chat. */
function panelBot(sessionId) {
  const chosen = asked !== null && asked.sessionId === sessionId ? deps.getBots()[asked.botId] : null;
  if (chosen != null && chosen.sessionId == null) {
    return chosen;
  }
  return Model.botForSession(deps.getBots(), sessionId) ?? deps.selectedBot();
}

/** The panel before the first bot: what a bot is, and the way to make one. */
function noBots() {
  return ui.col({ key: "no-bots", w: "full", px: 16, py: 60, gap: 10, center: true }, [
    ui.icon("brain", { key: "i", size: 28, color: "text-weaker" }),
    ui.text(deps.t("settings.none"), { key: "t", size: 14, weight: "medium", color: "text-strong" }),
    ui.text(deps.t("new.description"), { key: "d", size: 12, color: "text-weak", wrap: true, maxW: 380, textAlign: "center" }),
    ui.button({ key: "new", icon: "plus", text: deps.t("new.create"), variant: "primary", onPress: () => deps.ctx.GetService("Dialog").Open("new") }),
  ]);
}

V.new = function (nextDeps) {
  deps = nextDeps;
  panelModule?.init(deps);
  deps.models.Changed.Connect(() => panelModule?.modelsChanged());
  draft.material = Avatar.material(deps.getPrefs().defaultMaterial);
  return {
    sidebar,
    composerBefore,
    newDialog,
    fleet,
    connectDialog: (view) => Panel().connectDialog(view),
    panel: (view, props) => {
      const bot = panelBot(props?.sessionId);
      if (bot == null) {
        return noBots();
      }
      return Panel().render(view, bot, props);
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
