const Utf8 = require("./utf8");
// The bot's settings panel, after Rakazo's right-hand bot panel (apps/web/src/pages/shell/bots/bot-panel.tsx:
// profile, instructions with history, model, tools, knowledge/memory, routines) and OpenBot's agent settings
// (name, description, avatar, instructions, runtime, access, skills, memory with "every chat", routines with history).
// Chat itself stays in OpenCode's main session view.
//
// Port notes: `view:Handler(fn)` is the identity in the typings (plain functions are accepted by every `on*`), so the
// handlers are passed directly. `view` stays in the signatures to match the Luau callers. Render functions are
// synchronous; only handlers that call the request-based Chat functions or Dialog.ConfirmAsync are `async`.

const ui = require("@opencode/ui");
const Fields = require("./fields");
const ConnectionsView = require("./connections-view");
const Model = require("./model");
const Chat = require("./chat");
const Sprite = require("./sprite");
const Avatar = require("./avatar");
const Bloub = require("./bloub");
const Motion = require("./motion");
const Routines = require("./routines");
const Workspace = require("./workspace");
const Wallclock = require("./wallclock");
const SkillsView = require("./skills-view");

let deps = null;

const HEAD = Object.freeze({ w: "full", h: 84, px: 14, gap: 12, align: "center" });
const ROOT = Object.freeze({ grow: 1, h: "full", minH: 0 });
const MUTED = Object.freeze({ size: 11, color: "text-weaker", truncate: true });
const NOTE = Object.freeze({ size: 12, color: "text-weak", wrap: true });

/** The profile fields: what they hold in the record. */
const FIELDS = {
  name: (bot) => bot.name ?? "",
  description: (bot) => bot.description ?? "",
  instructions: (bot) => bot.instructions ?? "",
};
/** Per-bot text of the profile fields when they last followed the record. */
const followed = new Map();
/** Per-bot editors, created once per bot id (the host keeps their text across renders). */
const editors = new Map();
/** Per-bot routine editor state: `{ open, id, kind, weekday, paused, runIn, saving }`. */
const drafts = new Map();
/** Per-bot preview state for the avatar's forced animation state ("" or undefined = live). */
const previewState = new Map();
let modelOptions = null;
let skillsVersion = 0;

/** Seconds on the monotonic clock, as Luau's os.clock() returns them. */
const clock = () => Utf8.clock();

/** Luau `tonumber(x) or fallback`: a number, or a string that reads as one. */
function numberOr(value, fallback) {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (!Number.isNaN(n)) {
      return n;
    }
  }
  return fallback;
}

function init(nextDeps) {
  deps = nextDeps;
}

function editorsFor(bot) {
  const existing = editors.get(bot.id);
  if (existing) {
    follow(bot, existing);
    return existing;
  }
  const make = (text) => Fields.create(deps.ctx, text);
  const set = {
    name: make(FIELDS.name(bot)),
    description: make(FIELDS.description(bot)),
    instructions: make(FIELDS.instructions(bot)),
    memory: make(""),
    profile: make(""),
    search: make(""),
    work: make(""),
    routineName: make(""),
    routinePrompt: make(""),
    routineTime: make("09:00"),
    routineValue: make(""),
    noteName: make(""),
    noteBody: make(""),
    skillSearch: make(""),
    skillName: make(""),
    skillDesc: make(""),
    skillBody: make(""),
    clientId: make(""),
    clientSecret: make(""),
    redirect: make(""),
    redirectHere: make(""),
  };
  editors.set(bot.id, set);
  followed.set(bot.id, Object.fromEntries(Object.entries(FIELDS).map(([name, read]) => [name, read(bot)])));
  return set;
}

// The main bot, a tool or another window can change these too: a field without text of the user's own follows the record.
function follow(bot, ed) {
  const last = followed.get(bot.id);
  for (const [name, read] of Object.entries(FIELDS)) {
    const now = read(bot);
    if (now !== last[name]) {
      if (Model.trim(ed[name].Text()) === Model.trim(last[name])) {
        ed[name].SetText(now);
      }
      last[name] = now;
    }
  }
}

function draftFor(bot) {
  let draft = drafts.get(bot.id);
  if (draft == null) {
    // New routines run as a subagent (Routines.DEFAULT_RUN_IN): a scheduled turn is noise in the bot's own chat.
    draft = { open: false, id: undefined, kind: "weekdays", weekday: "1", paused: false, runIn: Routines.DEFAULT_RUN_IN, saving: false };
    drafts.set(bot.id, draft);
  }
  return draft;
}

// A settings row whose control is too wide for the row's end: the control goes under the title. Title and control
// are one child of the settings list, so its hairlines fall between sections and never between a label and the
// field, grid or chips it names. The control column adds no side padding: the list already pads its children, so
// any here would push the fields, chips and swatches in from the title they belong to.
function wide(id, title, description, control) {
  return [
    ui.col({ key: id + "-group", w: "full", gap: 0 }, [
      ui.settingsRow({ id, title, description }),
      ui.col({ key: id + "-control", pb: 16, w: "full", gap: 8 }, [control]),
    ]),
  ];
}

function flatten(groups) {
  const out = [];
  for (const group of groups) {
    for (const node of group) {
      out.push(node);
    }
  }
  return out;
}

function swatches(view, current, onPick) {
  const items = [];
  for (const hex of Avatar.PALETTE) {
    items.push(
      // The chosen one is a dot inside a ring: a border alone is lost on most of these colours.
      ui.box({
        key: hex,
        w: 26,
        h: 26,
        radius: 13,
        align: "center",
        justify: "center",
        border: (current ?? "").toLowerCase() === hex ? "text-strong" : undefined,
        role: "button",
        focusable: true,
        label: deps.t("config.color") + " " + hex,
        onPress: () => {
          onPick(hex);
        },
      }, [ui.box({ key: "dot", w: 18, h: 18, radius: 9, fill: hex, border: "border-weak" })]),
    );
  }
  // Pulled left by the ring's own room, so the first colour lines up with the title.
  return ui.row({ gap: 4, ml: -4, wrap: true }, items);
}

function chips(options, current, onPick) {
  const items = [];
  for (const material of options) {
    items.push(
      ui.button({
        key: material,
        text: deps.t("material." + material),
        variant: material === current ? "primary" : "neutral",
        onPress: () => {
          onPick(material);
        },
      }),
    );
  }
  return ui.row({ gap: 4, wrap: true }, items);
}

// The avatar picker has one tab per family: Open Bot Avatar rigs and Bloub shapes (bloub.js). The tab follows the
// current avatar until the user switches it; picking inside a tab is what changes the bot. Each picker (a bot's panel,
// the new-bot dialog) is a `scope` with its own tab: `style` is the one the Bloub tab shows while the bot still wears an
// Open Bot Avatar, null to follow the bot's material.
const pickers = new Map();

function pickerOf(scope, current) {
  let picker = pickers.get(scope);
  if (picker === undefined || picker.current !== current) {
    picker = { current, family: Bloub.is(current) ? "bloub" : "oba", style: null };
    pickers.set(scope, picker);
  }
  return picker;
}

function bloubStyle(picker, current, material) {
  if (Bloub.is(current)) {
    return Bloub.style(current);
  }
  return picker.style ?? (Bloub.STYLES.includes(material) ? material : "flat");
}

// The Material row belongs to the tab on screen: the materials of Open Bot Avatar, or the styles of Bloub.
// A Bloub's style is part of its avatar id, so changing it is a pick that keeps the bot's color.
function materialChips(view, scope, current, material, onMaterial, onPick) {
  const picker = pickerOf(scope, current);
  if (picker.family !== "bloub") {
    return chips(Avatar.MATERIALS, material, onMaterial);
  }
  return chips(Bloub.STYLES, bloubStyle(picker, current, material), (style) => {
    if (Bloub.is(current)) {
      onPick(Bloub.withStyle(current, style), true);
      return;
    }
    picker.style = style;
    deps.changed.Fire();
  });
}

function familyTabs(picker) {
  const items = [];
  for (const id of ["oba", "bloub"]) {
    items.push(
      ui.button({
        key: id,
        text: deps.t("avatar.family." + id),
        variant: picker.family === id ? "primary" : "ghost",
        size: "small",
        onPress: () => {
          picker.family = id;
          deps.changed.Fire();
        },
      }),
    );
  }
  return ui.row({ key: "families", w: "full", gap: 4, wrap: true }, items);
}

// The avatars to pick from, as many to a line as the panel has room for: it can be narrower than any fixed row.
function tiles(items) {
  return ui.row({ key: "tiles", w: "full", gap: 2, wrap: true }, items);
}

// Bloub tab: the shapes wearing the chosen expression, then the expressions. Plush adds the six characters before the
// 16 shapes, and "own" (a character's own face) before the 16 expressions. A face change keeps the bot's color
// (onPick's second argument); another shape takes its own default color, as in Open Bot Avatar.
function bloubPicker(current, style, color, onPick) {
  const plush = style === "plush";
  const make = plush ? Bloub.Plush.id : (shape, expression) => Bloub.id(shape, expression, style);
  const bodies = plush ? Bloub.Plush.BODIES : Bloub.SHAPES;
  let body = null;
  let face = plush ? "own" : "neutral";
  if (Bloub.is(current)) {
    const parts = plush ? Bloub.Plush.parse(current) : Bloub.parse(current);
    body = plush ? parts.body : parts.shape;
    face = plush ? parts.face : parts.expression;
  }
  const items = bodies.map((shape) => {
    const id = make(shape, face);
    const selected = shape === body;
    return Sprite.node({
      key: shape,
      avatar: id,
      material: "flat",
      color: selected ? color : Avatar.defaultColor(id),
      state: "idle",
      size: 34,
      t: 0,
      age: 0,
      still: true,
      selected,
      label: Avatar.name(id),
      help: Avatar.name(id),
      onPress: () => {
        // Same as Open Bot Avatar: another shape comes in its own color; the current one keeps the bot's.
        onPick(id, selected);
      },
    });
  });
  const faces = [];
  for (const next of plush ? Bloub.Plush.FACES : Bloub.EXPRESSIONS) {
    faces.push(
      ui.button({
        key: next,
        text: deps.t("bloub.expression." + next),
        variant: body !== null && next === face ? "primary" : "neutral",
        size: "small",
        onPress: () => {
          // A face change keeps the shape, so it keeps the bot's color.
          onPick(make(body ?? bodies[0], next), body !== null);
        },
      }),
    );
  }
  return ui.col({ key: "bloub-" + style, w: "full", gap: 8 }, [
    tiles(items),
    ui.text(deps.t("avatar.expression"), { size: 12, color: "text-weak" }),
    ui.row({ gap: 4, wrap: true }, faces),
  ]);
}

// onPick(id, keepColor): keepColor is true when the pick keeps the bot's color (a face change, or another shape in
// the same Bloub family). The memo keeps the `onPick` it was built with, which belongs to one bot: `scope` names it.
function avatarGrid(view, scope, current, material, color, onPick) {
  const picker = pickerOf(scope, current);
  const style = picker.family === "bloub" ? bloubStyle(picker, current, material) : "";
  const version = [picker.family, style, current, material, color, deps.envVersion()].join("|");
  return Sprite.memo(view, "avatar-grid:" + scope, version, () => gridBody(picker, style, current, material, color, onPick));
}

function gridBody(picker, style, current, material, color, onPick) {
  if (picker.family === "bloub") {
    return ui.col({ w: "full", gap: 8 }, [familyTabs(picker), bloubPicker(current, style, color, onPick)]);
  }
  const items = Array.from(Model.AVATARS, (id) => Sprite.node({
    key: id,
    avatar: id,
    material,
    color: id === current ? color : Avatar.defaultColor(id),
    state: "idle",
    size: 34,
    t: 0,
    age: 0,
    still: true,
    selected: id === current,
    label: Avatar.name(id),
    help: Avatar.name(id),
    onPress: () => {
      onPick(id);
    },
  }));
  return ui.col({ w: "full", gap: 8 }, [familyTabs(picker), tiles(items)]);
}

// A multiline field only takes a press on its own text: the host draws the editor at its content height inside the
// taller frame, so the rest of the box is inert. The box around it takes the press anywhere and puts the keyboard in
// the field, with an I-beam over the whole area. Every multiline field in the plugin goes through here.
function multilineField(view, key, editor, height, placeholder) {
  return ui.box(
    {
      key: key + "-hit",
      w: "full",
      cursor: "text",
      onPress: () => {
        editor.Focus();
      },
    },
    [ui.field({ key, editor, multiline: true, h: height, w: "full", placeholder })],
  );
}

function modelOptionsList() {
  if (modelOptions === null) {
    const list = [{ value: "", label: deps.t("config.model.default") }];
    for (const entry of deps.models.List()) {
      const provider = entry.providerName ?? entry.providerId;
      list.push({
        value: entry.providerId + "/" + entry.modelId,
        label: deps.t("config.model.option", { provider, model: entry.name }),
      });
    }
    modelOptions = list;
  }
  return modelOptions;
}

function permissionOptions() {
  const out = [];
  for (const id of Model.PERMISSIONS) {
    out.push({ value: id, label: deps.t("perm." + id) });
  }
  return out;
}

function options(prefix, ids) {
  const out = [];
  for (const id of ids) {
    out.push({ value: id, label: deps.t(prefix + id) });
  }
  return out;
}

// A destructive action asks twice: the first press arms the button for 4 s, the second runs it. Defined before every
// section that uses it: a function declared further down is not in scope at render time (nil).
const armed = new Map();
// With `icon` it is that icon until the first press, then the button that asks.
function confirmButton(view, key, text, confirm, variant, disabled, run, icon) {
  const ready = armed.has(key) && clock() - armed.get(key) < 4;
  const look = icon != null && !ready ? { icon, label: text, help: text } : { text: ready ? confirm : text };
  const build = icon != null && !ready ? ui.iconButton : ui.button;
  return build({
    key,
    ...look,
    variant: ready ? "danger" : variant,
    disabled,
    onPress: async () => {
      if (armed.has(key) && clock() - armed.get(key) < 4) {
        armed.delete(key);
        await run();
      } else {
        armed.set(key, clock());
        deps.changed.Fire();
        setTimeout(() => {
          deps.changed.Fire();
        }, 4100);
      }
    },
  });
}

// Who leads this bot in the sidebar's Teams layout: the main bot's team, or any other bot's. The main bot leads and
// has no row. Only the sidebar reads it, so it is a plain record field with no file rewrite.
// Pinned bots stay at full size in every sidebar layout. A plain record field, like the team.
function pinRow(bot) {
  return ui.settingsRow(
    { id: "pin", title: deps.t("config.pin"), description: deps.t("config.pin.description") },
    ui.switch({
      key: "pin",
      checked: bot.pinned === true,
      label: deps.t("config.pin"),
      onChange: (event) => {
        deps.updateBot(bot.id, { pinned: event.checked === true ? true : undefined });
      },
    }),
  );
}

function teamRow(bot) {
  if (deps.isMain(bot)) {
    return [pinRow(bot)];
  }
  const options = [{ value: "", label: deps.t("config.team.main") }];
  for (const other of Object.values(deps.getBots() ?? {})) {
    if (other.id !== bot.id && !deps.isMain(other)) {
      options.push({ value: other.id, label: other.name ?? other.id });
    }
  }
  const current = typeof bot.leader === "string" && options.some((option) => option.value === bot.leader) ? bot.leader : "";
  return [
    pinRow(bot),
    ui.settingsRow(
      { id: "team", title: deps.t("config.team"), description: deps.t("config.team.description") },
      ui.select({
        key: "team",
        value: current,
        options,
        onChange: (event) => {
          deps.updateBot(bot.id, { leader: event.value ? event.value : undefined });
        },
      }),
    ),
  ];
}

function chatButton(view, bot) {
  return ui.button({
    text: deps.t(bot.sessionId != null ? "config.openChat" : "chat.start"),
    variant: "primary",
    // openChat makes the chat when the bot has none: the same press both starts and opens it.
    onPress: async () => {
      await deps.openChat(bot);
    },
  });
}

function header(view, bot) {
  return Sprite.memo(view, "panel:head:" + bot.id, deps.version() + "|" + deps.animVersion(), () => headerBody(view, bot));
}

// What the bot is doing goes first; at rest, its own title is worth more than "Ready".
function headline(bot, state) {
  const about = bot.description && bot.description !== bot.name ? bot.description : "";
  if (about === "") {
    return deps.t("status." + state);
  }
  return state === "idle" ? about : deps.t("status." + state) + deps.t("routines.separator") + about;
}

function headerBody(view, bot) {
  const [live, age, blend] = deps.animation(bot);
  const forced = previewState.get(bot.id);
  const state = forced != null && forced !== "" ? forced : live;
  return ui.row(HEAD, [
    Sprite.node({
      key: "preview",
      owner: "panel:" + bot.id,
      avatar: bot.avatarId,
      material: Avatar.material(bot.material),
      color: bot.color,
      state,
      age,
      blend: state === live ? blend : undefined,
      size: 64,
      t: clock(),
      pad: 4,
      label: bot.name,
    }),
    ui.col({ grow: 1, minW: 0, gap: 2 }, [
      ui.text(bot.name, { size: 16, weight: "semibold", color: "text-strong", truncate: true }),
      ui.text(headline(bot, live), {
        ...MUTED,
        // text-weak is readable over a dark wallpaper too.
        color: live === "blocked" ? "status-danger" : live === "waiting" ? "status-warning" : "text-weak",
      }),
    ]),
    deps.call ? callButton(view, bot) : chatButton(view, bot),
  ]);
}

function profile(view, bot, ed) {
  const material = Avatar.material(bot.material);
  const forced = previewState.get(bot.id);
  const previewOptions = [{ value: "", label: deps.t("state.live") }];
  for (const state of Motion.STATES) {
    previewOptions.push({ value: state, label: deps.t("status." + state) });
  }
  const saveName = () => {
    const name = Model.trim(ed.name.Text());
    const description = Model.oneLine(ed.description.Text());
    if (name !== "") {
      deps.saveBot(bot.id, { name, description });
    }
  };
  const pickAvatar = (id, keepColor) => {
    deps.updateBot(bot.id, { avatarId: id, color: keepColor ? bot.color : Avatar.defaultColor(id) });
  };
  return ui.settingsList(
    { title: deps.t("config.identity") },
    flatten([
      wide(
        "name",
        deps.t("config.name"),
        deps.t("config.name.description"),
        ui.col({ gap: 8, w: "full" }, [
          ui.field({ key: "name", editor: ed.name, w: "full", placeholder: deps.t("config.name"), onSubmit: saveName }),
          ui.field({
            key: "description",
            editor: ed.description,
            w: "full",
            placeholder: deps.t("config.description"),
            onSubmit: saveName,
          }),
          ui.row({ justify: "end", w: "full" }, [
            ui.button({
              text: deps.t("config.save"),
              variant: "neutral",
              disabled: Model.trim(ed.name.Text()) === "" || (Model.trim(ed.name.Text()) === (bot.name ?? "") && Model.oneLine(ed.description.Text()) === (bot.description ?? "")),
              onPress: saveName,
            }),
          ]),
        ]),
      ),
      wide(
        "avatar",
        deps.t("config.avatar"),
        deps.t("config.avatar.description"),
        avatarGrid(view, "panel:" + bot.id, bot.avatarId, material, bot.color, pickAvatar),
      ),
      wide(
        "material",
        deps.t("config.material"),
        deps.t("config.material.description"),
        materialChips(view, "panel:" + bot.id, bot.avatarId, material, (next) => {
          deps.updateBot(bot.id, { material: next });
        }, pickAvatar),
      ),
      wide(
        "color",
        deps.t("config.color"),
        undefined,
        swatches(view, bot.color, (hex) => {
          deps.saveBot(bot.id, { color: hex }, true);
        }),
      ),
      [
        ui.settingsRow(
          { id: "preview", title: deps.t("config.preview"), description: deps.t("config.preview.description") },
          ui.select({
            key: "preview",
            value: forced ?? "",
            options: previewOptions,
            onChange: (event) => {
              previewState.set(bot.id, event.value ?? "");
              deps.changed.Fire();
            },
          }),
        ),
      ],
    ]),
  );
}

function behavior(view, bot, ed) {
  const history = [];
  const revisions = bot.history ?? [];
  for (let index = 0; index < revisions.length; index++) {
    const revision = revisions[index];
    if (index < 5) {
      history.push(
        ui.row({ key: "rev" + (index + 1), w: "full", gap: 8, align: "center" }, [
          ui.col({ grow: 1, minW: 0, gap: 0 }, [
            ui.text(Model.preview(revision.text, 70), { size: 12, color: "text-base", truncate: true }),
            ui.text(deps.i18n.Date(revision.at, "monthDayTime"), MUTED),
          ]),
          ui.button({
            text: deps.t("config.restore"),
            variant: "ghost",
            onPress: () => {
              ed.instructions.SetText(revision.text);
            },
          }),
        ]),
      );
    }
  }
  const rows = flatten([
    wide(
      "instructions",
      deps.t("config.instructions"),
      deps.t("config.instructions.editable"),
      ui.col({ gap: 8, w: "full" }, [
        multilineField(view, "instructions", ed.instructions, 160, deps.t("config.instructions.placeholder")),
        ui.row({ w: "full", justify: "end", gap: 6 }, [
          ui.button({
            text: deps.t("config.apply"),
            variant: "primary",
            disabled: Model.trim(ed.instructions.Text()) === Model.trim(bot.instructions ?? ""),
            onPress: () => {
              deps.saveBot(bot.id, { instructions: Model.trim(ed.instructions.Text()) });
            },
          }),
        ]),
      ]),
    ),
    history.length > 0
      ? wide("history", deps.t("config.history"), deps.t("config.history.description"), ui.col({ gap: 6, w: "full" }, history))
      : [],
    [
      ui.settingsRow(
        { id: "base", title: deps.t("config.base"), description: deps.t("config.base.description") },
        ui.select({
          key: "base",
          value: bot.base ?? "build",
          options: [
            { value: "build", label: deps.t("config.base.build") },
            { value: "plan", label: deps.t("config.base.plan") },
          ],
          onChange: (event) => {
            const base = event.value ?? "build";
            const patch = { base };
            if (base === "plan") {
              patch.permission = "readonly";
            } else if (bot.permission === "readonly") {
              patch.permission = "ask";
            }
            deps.saveBot(bot.id, patch);
          },
        }),
      ),
      ...teamRow(bot),
      ui.settingsRow(
        { id: "model", title: deps.t("config.model"), description: deps.t("config.model.description") },
        ui.select({
          key: "model",
          value: bot.model ?? "",
          options: modelOptionsList(),
          onChange: (event) => {
            deps.saveBot(bot.id, { model: event.value ?? "" });
          },
        }),
      ),
      ui.settingsRow(
        { id: "permissions", title: deps.t("config.permissions"), description: deps.t("perm." + (bot.permission ?? "ask") + ".about") },
        ui.select({
          key: "permission",
          value: bot.permission ?? "ask",
          options: permissionOptions(),
          onChange: (event) => {
            deps.saveBot(bot.id, { permission: event.value ?? "ask" });
          },
        }),
      ),
    ],
  ]);
  return ui.settingsList({ title: deps.t("config.behavior") }, rows);
}

let showNewNote = false;
let showNewSkill = false;

function skillsSection(view, bot, ed) {
  const mode = bot.skillsMode ?? "all";
  const rows = [
    ui.settingsRow(
      { id: "skillsMode", title: deps.t("skills.mode"), description: deps.t("skills.mode.description") },
      ui.select({
        key: "skillsMode",
        value: mode,
        options: options("skills.mode.", ["all", "selected"]),
        onChange: (event) => {
          deps.saveBot(bot.id, { skillsMode: event.value ?? "all" });
        },
      }),
    ),
  ];
  // Bot-only skills: unique procedures owned by this bot and bundled with shareable templates.
  const ownSkills = Array.isArray(bot.ownSkills) ? bot.ownSkills : [];
  const ownItems = [];
  for (const s of ownSkills) {
    if (!s || typeof s.id !== "string") {
      continue;
    }
    ownItems.push(
      ui.row({ key: "own-" + s.id, w: "full", gap: 8, align: "center", py: 2 }, [
        ui.col({ grow: 1, minW: 0, gap: 2 }, [
          ui.text(String(s.name ?? s.id), { size: 12, weight: "medium", color: "text-base", wrap: true }),
          ui.text(Model.preview(s.description ?? "", 120), MUTED),
        ]),
        confirmButton(view, "del-" + bot.id + "-" + s.id, deps.t("skills.own.delete"), deps.t("confirm.remove"), "ghost", false, async () => {
          if (typeof deps.removeBotSkill === "function") {
            await deps.removeBotSkill(bot.id, s.id);
          }
        }, "trash"),
      ]),
    );
  }
  if (ownItems.length === 0) {
    ownItems.push(ui.text(deps.t("skills.own.empty"), NOTE));
  }
  const ownControls = [
    ...ownItems,
    ui.row({ key: "ownActions", gap: 6, justify: "end" }, [
      ui.button({
        text: deps.t("skills.own.add"),
        icon: "plus",
        variant: showNewSkill ? "neutral" : "ghost",
        size: "small",
        onPress: () => {
          showNewSkill = !showNewSkill;
          deps.changed.Fire();
        },
      }),
    ]),
  ];
  if (showNewSkill && ed != null) {
    ownControls.push(
      ui.col({ key: "newSkillForm", gap: 6, w: "full" }, [
        ui.field({ key: "skillName", editor: ed.skillName, w: "full", placeholder: deps.t("skills.own.name") }),
        ui.field({ key: "skillDesc", editor: ed.skillDesc, w: "full", placeholder: deps.t("skills.own.desc") }),
        multilineField(view, "skillBody", ed.skillBody, 90, deps.t("skills.own.body")),
        ui.row({ key: "skillSaveRow", gap: 6, justify: "end" }, [
          ui.button({
            text: deps.t("skills.own.save"),
            variant: "primary",
            size: "small",
            onPress: async () => {
              if (typeof deps.createBotSkill === "function") {
                const ok = await deps.createBotSkill(bot.id, {
                  name: ed.skillName.Text(),
                  description: ed.skillDesc.Text(),
                  body: ed.skillBody.Text(),
                });
                if (ok) {
                  ed.skillName.SetText("");
                  ed.skillDesc.SetText("");
                  ed.skillBody.SetText("");
                  showNewSkill = false;
                  skillsVersion += 1;
                  deps.changed.Fire();
                }
              }
            },
          }),
        ]),
      ]),
    );
  }
  rows.push(...wide("ownSkills", deps.t("skills.own.title"), deps.t("skills.own.description"), ui.col({ gap: 6, w: "full" }, ownControls)));
  if (mode === "selected") {
    const [list, err] = Chat.skills(deps, skillsVersion);
    const read = ["/api/skill", "/api/agent"].map((path) => deps.server.Resource(path, skillsVersion)).map(({ status, generation }) => status + ":" + generation).join("|");
    rows.push(...wide("skillList", deps.t("skills.list"), deps.t("skills.list.description"), SkillsView.body(deps, view, bot, ed.skillSearch, list, Chat.skillRules(deps, skillsVersion), err, read)));
  }
  return ui.settingsList({ title: deps.t("skills.title") }, rows);
}

function knowledgeSection(view, bot, ed) {
  const docs = Array.isArray(bot.knowledge) ? bot.knowledge : [];
  const items = [];
  for (const doc of docs) {
    if (!doc || typeof doc.name !== "string") {
      continue;
    }
    const kb = typeof doc.size === "number" && doc.size > 0 ? Math.max(1, Math.round(doc.size / 1024)) + " KB" : "";
    const detail = [kb, doc.summary ?? ""].filter((s) => s !== "").join(" · ");
    items.push(
      ui.row({ key: "doc-" + doc.name, w: "full", gap: 8, align: "center", py: 2 }, [
        ui.col({ grow: 1, minW: 0, gap: 2 }, [
          ui.text(doc.source ?? doc.name, { size: 12, weight: "medium", color: "text-base", wrap: true }),
          detail !== "" ? ui.text(detail, MUTED) : ui.text("", MUTED),
        ]),
        confirmButton(view, "del-" + bot.id + "-" + doc.name, deps.t("knowledge.delete"), deps.t("confirm.remove"), "ghost", false, async () => {
          if (typeof deps.removeKnowledge === "function") {
            await deps.removeKnowledge(bot.id, doc.name);
          }
        }, "trash"),
      ]),
    );
  }
  if (items.length === 0) {
    items.push(ui.text(deps.t("knowledge.empty"), NOTE));
  }
  const controls = [
    ui.row({ key: "kActions", gap: 6 }, [
      ui.button({
        text: deps.t("knowledge.upload"),
        icon: "plus",
        variant: "primary",
        size: "small",
        onPress: () => {
          if (typeof deps.uploadKnowledge === "function") {
            deps.uploadKnowledge(bot.id);
          }
        },
      }),
      ui.button({
        text: deps.t("knowledge.newNote"),
        variant: showNewNote ? "neutral" : "ghost",
        size: "small",
        onPress: () => {
          showNewNote = !showNewNote;
          deps.changed.Fire();
        },
      }),
    ]),
    ...items,
  ];
  if (showNewNote && ed != null) {
    controls.push(
      ui.col({ key: "newNoteForm", gap: 6, w: "full" }, [
        ui.field({ key: "noteName", editor: ed.noteName, w: "full", placeholder: deps.t("knowledge.noteName") }),
        multilineField(view, "noteBody", ed.noteBody, 90, deps.t("knowledge.noteBody")),
        ui.row({ key: "noteSaveRow", gap: 6, justify: "end" }, [
          ui.button({
            text: deps.t("knowledge.saveNote"),
            variant: "primary",
            size: "small",
            onPress: async () => {
              if (typeof deps.addKnowledgeNote === "function") {
                const ok = await deps.addKnowledgeNote(bot.id, ed.noteName.Text(), ed.noteBody.Text());
                if (ok) {
                  ed.noteName.SetText("");
                  ed.noteBody.SetText("");
                  showNewNote = false;
                  deps.changed.Fire();
                }
              }
            },
          }),
        ]),
      ]),
    );
  }
  return ui.settingsList({ title: deps.t("knowledge.title") }, [
    ...wide("knowledgeDocs", deps.t("knowledge.title"), deps.t("knowledge.description"), ui.col({ gap: 8, w: "full" }, controls)),
  ]);
}

function templateSection(bot) {
  return ui.settingsList({ title: deps.t("template.title") }, [
    ui.settingsRow(
      { id: "exportTemplate", title: deps.t("template.export"), description: deps.t("template.description") },
      ui.button({
        text: deps.t("template.export"),
        variant: "neutral",
        onPress: () => {
          if (typeof deps.exportTemplate === "function") {
            deps.exportTemplate(bot.id);
          }
        },
      }),
    ),
  ]);
}

/** Per-bot id of the memory whose text is in the memory field, being corrected. */
const correcting = new Map();

function memoryRows(view, bot, query) {
  const items = [];
  const memories = bot.memories ?? [];
  for (let index = memories.length - 1; index >= 0; index--) {
    const memory = memories[index];
    const haystack = (memory.text + " " + (memory.topic ?? "")).toLowerCase();
    if (query === "" || haystack.indexOf(query) !== -1) {
      const originKey = typeof memory.origin === "string" ? memory.origin : "automatic";
      let origin = deps.t("memory.origin." + originKey);
      if (originKey === "bot" && memory.by != null && memory.by !== false) {
        origin = origin + " (" + memory.by + ")";
      }
      const title = memory.topic && memory.topic !== "" ? memory.topic + ": " + memory.text : memory.text;
      const detail = [
        origin,
        ...(typeof memory.at === "number" ? [deps.i18n.Date(memory.at, "monthDay")] : []),
        // The switch beside it has no words of its own.
        ...(memory.essential ? [deps.t("memory.essential")] : []),
      ].join(deps.t("routines.separator"));
      items.push(
        ui.row({ key: memory.id, w: "full", gap: 8, align: "center", wrap: true, py: 2 }, [
          // In a narrow panel the text keeps its width and the controls go under it.
          ui.col({ grow: 1, minW: 200, gap: 2 }, [
            ui.text(title, { size: 12, color: "text-base", wrap: true }),
            ui.text(detail, MUTED),
          ]),
          ui.row({ key: "controls", gap: 8, align: "center" }, [
          ui.switch({
            key: "essential",
            checked: memory.essential,
            label: deps.t("memory.essential"),
            help: deps.t("memory.essential.help"),
            onChange: (event) => {
              deps.editMemory(bot.id, memory.id, { essential: event.checked === true });
            },
          }),
          ui.iconButton({
            key: "edit-" + memory.id,
            icon: "edit",
            variant: "ghost",
            pressed: correcting.get(bot.id) === memory.id,
            label: deps.t("memory.edit"),
            help: deps.t("memory.edit"),
            onPress: () => {
              const field = editorsFor(bot).memory;
              correcting.set(bot.id, memory.id);
              field.SetText(title);
              field.Focus();
              deps.changed.Fire();
            },
          }),
          ui.button({
            key: "share-" + memory.id,
            text: deps.t("memory.share"),
            help: deps.t("memory.share.help"),
            variant: "ghost",
            size: "small",
            onPress: () => {
              const [saved, reason] = deps.shareMemory(bot.id, memory.id);
              if (!saved && reason != null) {
                memoryFailed(reason);
              }
            },
          }),
          confirmButton(view, "forget-" + bot.id + "-" + memory.id, deps.t("memory.delete"), deps.t("confirm.remove"), "ghost", false, () => {
            deps.editMemory(bot.id, memory.id, undefined);
          }, "trash"),
          ]),
        ]),
      );
    }
  }
  if (items.length === 0) {
    items.push(ui.text(memories.length === 0 ? deps.t("memory.empty") : deps.t("memory.noMatch"), NOTE));
  }
  return ui.col({ gap: 4, w: "full" }, items);
}

// Shown wherever something could not go to the profile or to a memory.
function memoryFailed(reason) {
  const key = reason === "secret" ? "memory.secret" : reason === "full" ? "memory.profile.full" : "memory.pending.failed";
  deps.toast.Show({ title: deps.t("toast.error"), description: deps.t(key), variant: "error" });
}

// What all the bots know about the user: the same list in every bot's Memory tab.
function profileControl(view, ed) {
  const add = () => {
    const text = Model.trim(ed.profile.Text());
    if (text === "") {
      return;
    }
    const [saved, reason] = deps.addProfile(text, "manual");
    if (saved || reason == null) {
      ed.profile.SetText("");
    } else {
      memoryFailed(reason);
    }
  };
  const rows = deps.profile().map((fact) =>
    ui.row({ key: "profile-" + fact.id, w: "full", gap: 8, align: "center", py: 2 }, [
      ui.text(fact.topic != null && fact.topic !== "" ? fact.topic + ": " + fact.text : fact.text, { size: 12, color: "text-base", wrap: true, grow: 1, minW: 0 }),
      confirmButton(view, "profile-forget-" + fact.id, deps.t("memory.delete"), deps.t("confirm.remove"), "ghost", false, () => {
        deps.removeProfile(fact.id);
      }, "trash"),
    ]),
  );
  return ui.col({ gap: 6, w: "full" }, [
    ui.row({ gap: 8, w: "full", align: "center" }, [
      ui.field({ key: "profile", editor: ed.profile, grow: 1, placeholder: deps.t("memory.placeholder"), onSubmit: add }),
      ui.button({ key: "profileAdd", text: deps.t("memory.addButton"), variant: "neutral", onPress: add }),
    ]),
    ...(rows.length > 0 ? rows : [ui.text(deps.t("memory.profile.empty"), NOTE)]),
  ]);
}
// Facts that wait for the user's yes, on top of the memories: their turn used outside tools.
function pendingRows(bot) {
  return (bot.pending ?? []).map((fact) =>
    ui.row({ key: "pending-" + fact.id, w: "full", gap: 8, align: "center", py: 2 }, [
      ui.col({ grow: 1, minW: 0, gap: 2 }, [
        ui.text(fact.topic != null && fact.topic !== "" ? fact.topic + ": " + fact.text : fact.text, { size: 12, color: "text-base", wrap: true }),
        ...(fact.shared === true ? [ui.text(deps.t("memory.profile"), MUTED)] : []),
      ]),
      ui.button({
        key: "keep-" + fact.id,
        text: deps.t("memory.pending.keep"),
        variant: "neutral",
        size: "small",
        onPress: () => {
          const [saved, reason] = deps.resolvePending(bot.id, fact.id, true);
          if (!saved && reason != null) {
            memoryFailed(reason);
          }
        },
      }),
      ui.button({
        key: "drop-" + fact.id,
        text: deps.t("memory.pending.drop"),
        variant: "ghost",
        size: "small",
        onPress: () => {
          deps.resolvePending(bot.id, fact.id, false);
        },
      }),
    ]),
  );
}

function memorySection(view, bot, ed) {
  const query = Model.trim(ed.search.Text()).toLowerCase();
  const memories = bot.memories ?? [];
  // Apart from the fields beside it: a keystroke in one of them builds the section, not up to hundreds of rows.
  const rows = view.Memo("memories:" + bot.id, deps.version() + "|" + query, () => memoryRows(view, bot, query));
  const fixing = memories.find((memory) => memory.id === correcting.get(bot.id));
  const stop = () => {
    correcting.delete(bot.id);
    ed.memory.SetText("");
    deps.changed.Fire();
  };
  const add = async () => {
    const text = Model.trim(ed.memory.Text());
    if (text !== "" && fixing !== undefined) {
      if (Model.looksLikeSecret(text)) {
        memoryFailed("secret");
        return;
      }
      // What the user corrects is theirs from then on: a bot cannot write over it. Its place and "every chat" stay.
      const [topic, body] = Model.splitTopic(text);
      deps.editMemory(bot.id, fixing.id, { text: body, topic, origin: "manual", at: Model.now() });
      stop();
      return;
    }
    if (text !== "") {
      const [, reason] = await deps.addMemory(bot.id, text, "manual");
      if (reason === "secret") {
        deps.toast.Show({ title: deps.t("toast.error"), description: deps.t("memory.secret"), variant: "error" });
      } else {
        ed.memory.SetText("");
      }
    }
  };
  return ui.settingsList(
    { title: deps.t("memory.title") },
    flatten([
      // A question for the user goes first.
      (bot.pending ?? []).length > 0
        ? wide("memoryPending", deps.t("memory.pending"), deps.t("memory.pending.description"), ui.col({ gap: 4, w: "full" }, pendingRows(bot)))
        : [],
      wide("memoryProfile", deps.t("memory.profile"), deps.t("memory.profile.description"), profileControl(view, ed)),
      wide(
        "memoryAdd",
        deps.t(fixing !== undefined ? "memory.edit" : "memory.add"),
        deps.t(fixing !== undefined ? "memory.edit.description" : "memory.add.description"),
        ui.row({ gap: 8, w: "full", align: "center" }, [
          ui.field({ key: "memory", editor: ed.memory, grow: 1, placeholder: deps.t("memory.placeholder"), onSubmit: add }),
          ...(fixing !== undefined ? [ui.button({ key: "memoryCancel", text: deps.t("routines.cancel"), variant: "ghost", onPress: stop })] : []),
          ui.button({ key: "memorySave", text: deps.t(fixing !== undefined ? "config.save" : "memory.addButton"), variant: "neutral", onPress: add }),
        ]),
      ),
      wide(
        "memoryList",
        deps.t("memory.list", { count: memories.length }),
        deps.t("memory.list.description"),
        ui.col({ gap: 6, w: "full" }, [
          ui.field({
            key: "search",
            editor: ed.search,
            variant: "filter",
            icon: "magnifying-glass",
            w: "full",
            placeholder: deps.t("memory.search"),
            clearable: true,
          }),
          rows,
        ]),
      ),
      [
        ui.settingsRow(
          { id: "memoryFile", title: deps.t("memory.file"), description: deps.memoryPath(bot) },
          confirmButton(view, "clear-" + bot.id, deps.t("memory.clear"), deps.t("confirm.clear"), "ghost", memories.length === 0, () => {
            deps.saveBot(bot.id, { memories: [], archive: [] });
          }),
        ),
      ],
    ]),
  );
}

// Open work: what the bot is carrying from one conversation to the next of the same chat. newConversation writes it
// into the record as the handoff brief; this list is where the user keeps it honest.
function openWorkSection(view, bot, ed) {
  const items = bot.openWork ?? [];
  const save = (next) => {
    // Its agent file carries the open work, so the bot only knows about a change once that is written.
    deps.saveBot(bot.id, { openWork: next }, true);
  };
  const rows = [];
  const full = items.length >= Model.OPEN_WORK_LIMIT;
  const add = () => {
    const text = Model.trim(ed.work.Text());
    // Model.OPEN_WORK_LIMIT items: the list also bounds the prompt, so it is a shortlist, not a backlog.
    if (text === "" || items.length >= Model.OPEN_WORK_LIMIT) {
      return;
    }
    ed.work.SetText("");
    const next = [...items];
    next.push({ id: Model.newId("work-"), text, done: false, at: Model.now() });
    save(next);
  };
  rows.push(
    ...wide(
      "openWorkAdd",
      deps.t("config.openWork.add"),
      undefined,
      ui.row({ gap: 8, w: "full", align: "center" }, [
        ui.field({ key: "work", editor: ed.work, grow: 1, placeholder: deps.t("config.openWork.add"), onSubmit: add }),
        ui.button({ text: deps.t("config.openWork.add"), variant: "neutral", disabled: full, onPress: add }),
      ]),
    ),
  );
  for (const item of items) {
    const id = item.id;
    const added = item.at != null ? deps.i18n.Date(item.at, "monthDay") : undefined;
    rows.push(
      ui.row({ key: id, w: "full", gap: 8, align: "center", py: 8 }, [
        ui.checkbox({
          key: "done",
          text: item.text,
          description: added,
          checked: item.done === true,
          grow: 1,
          label: deps.t("config.openWork.done"),
          onChange: (event) => {
            const next = [];
            for (const existing of items) {
              if (existing.id === id) {
                const copy = { ...existing };
                copy.done = event.checked === true;
                next.push(copy);
              } else {
                next.push(existing);
              }
            }
            save(next);
          },
        }),
        ui.iconButton({
          key: "delete",
          icon: "trash",
          variant: "ghost",
          label: deps.t("config.openWork.delete"),
          help: deps.t("config.openWork.delete"),
          onPress: () => {
            const next = [];
            for (const existing of items) {
              if (existing.id !== id) {
                next.push(existing);
              }
            }
            save(next);
          },
        }),
      ]),
    );
  }
  if (items.length === 0) {
    rows.push(ui.row({ key: "empty", w: "full", py: 8 }, [ui.text(deps.t("config.openWork.empty"), NOTE)]));
  }
  return ui.settingsList({ title: deps.t("config.openWork") }, rows);
}

function automationBelongs(automation, bot) {
  if (typeof automation !== "object" || automation === null || bot.sessionId == null) {
    return false;
  }
  // One the plugin made for this bot is its own even when its session is not the bot's any more.
  if (automation.sessionID === bot.sessionId || (bot.routineMeta ?? {})[automation.id] != null) {
    return true;
  }
  const action = automation.action;
  return (
    typeof action === "object" &&
    action !== null &&
    typeof action.to === "object" &&
    action.to !== null &&
    action.to.session === bot.sessionId
  );
}

function scheduleLabel(schedule) {
  const kind = schedule.kind;
  if (kind === "weekly") {
    return deps.t("routines.label.weekly", {
      day: deps.t("weekday." + (schedule.weekday ?? "1")),
      time: schedule.time ?? "",
    });
  } else if (kind === "daily" || kind === "weekdays") {
    return deps.t("routines.label." + kind, { time: schedule.time ?? "" });
  } else if (kind === "hours") {
    return deps.t("routines.label.hours", { count: numberOr(schedule.value, 1) });
  } else if (kind === "once") {
    // Luau string.gsub returns two values; only the string is passed on.
    return deps.t("routines.label.once", { at: (schedule.value ?? "").replace(/T/g, " ") });
  } else if (kind === "raw") {
    return deps.t("routines.label.raw", { value: schedule.value ?? "" });
  }
  return deps.t("routines.label.cron", { cron: schedule.value ?? "" });
}

// A routine's prompt carries a "[Routine: name]" marker so the turns it triggers are not mistaken for user
// interactions. The editor never shows the marker, and saving reuses the one already stored instead of stacking it.
function routinePrompt(name, prompt, mark) {
  if (mark) {
    if (prompt.startsWith("[Routine")) {
      return prompt;
    }
    return "[Routine: " + name + "] " + prompt;
  }
  return prompt.replace(/^\[Routine:[^\]]*\]\s*/, "");
}

function openDraft(bot, ed, automation) {
  const draft = draftFor(bot);
  if (draft.saving) {
    return; // The fields still belong to the routine being saved.
  }
  draft.open = true;
  if (automation == null) {
    draft.id = undefined;
    draft.original = undefined;
    draft.paused = false;
    draft.kind = "weekdays";
    draft.weekday = "1";
    draft.runIn = Routines.DEFAULT_RUN_IN;
    ed.routineName.SetText("");
    ed.routinePrompt.SetText("");
    ed.routineTime.SetText("09:00");
    ed.routineValue.SetText("");
  } else {
    const schedule = Routines.fromTrigger(automation.trigger);
    draft.id = automation.id;
    draft.paused = automation.status === "paused";
    draft.kind = schedule.kind;
    draft.weekday = schedule.weekday ?? "1";
    // routineMeta is where the choice is kept (a host may answer an automation without its action); a routine made
    // before the choice existed falls back to how its action addresses the run.
    const meta = bot.routineMeta ?? {};
    const stored = meta[automation.id];
    const action = automation.action;
    const to = typeof action === "object" && action !== null ? action.to : undefined;
    const fromAction =
      typeof to === "object" && to !== null && typeof to.subagent === "string" ? "subagent" : "chat";
    draft.runIn = stored != null && stored.runIn != null ? Routines.runInOf(stored.runIn) : fromAction;
    // What the editor does not show and an edit must not lose.
    draft.original = { schedule: { ...schedule, time: schedule.time ?? "09:00", weekday: draft.weekday }, trigger: automation.trigger, to };
    ed.routineName.SetText(String(automation.name ?? ""));
    ed.routinePrompt.SetText(
      routinePrompt(
        String(automation.name ?? ""),
        typeof automation.action === "object" && automation.action !== null ? String(automation.action.prompt ?? "") : "",
        false,
      ),
    );
    ed.routineTime.SetText(schedule.time ?? "09:00");
    ed.routineValue.SetText(schedule.value ?? "");
  }
  deps.changed.Fire();
}

// A routine that runs in a subagent addresses the bot's own agent from a child session, so the host accepts it only
// if that agent may be started as one (`mode: all`). The agent file is the plugin's to write and one written before
// this existed still says `primary`, so a subagent routine rewrites it first. An adopted agent keeps its own file.
async function writeAgentForSubagent(bot) {
  if (bot.owned !== true) {
    return true;
  }
  const err = await deps.writeAgent(bot);
  if (err != null) {
    deps.toast.Show({ title: deps.t("toast.error"), description: err, variant: "error" });
    return false;
  }
  deps.refreshAgents();
  return true;
}

// When a schedule being written runs next, in milliseconds, or undefined when only OpenCode can tell (a cron, "every
// N hours", another time zone). `format` is the host's "monthDayTime": it knows this computer's time zone.
function nextRun(schedule, now, format) {
  const ahead = Wallclock.offsetAt(format, now);
  if ((typeof schedule.tz === "string" && schedule.tz !== "") || ahead === undefined) {
    return undefined;
  }
  if (schedule.kind === "once") {
    const wall = Date.parse(Model.trim(schedule.value ?? "").replace(" ", "T") + ":00Z");
    return Number.isNaN(wall) ? undefined : Wallclock.instant(format, wall);
  }
  if (schedule.kind !== "daily" && schedule.kind !== "weekdays" && schedule.kind !== "weekly") {
    return undefined;
  }
  const [hours, minutes] = Model.trim(schedule.time ?? "").split(":").map(Number);
  const today = new Date(now + ahead * 60000);
  for (let day = 0; day <= 7; day++) {
    const wall = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + day, hours, minutes);
    const week = new Date(wall).getUTCDay();
    const fits = schedule.kind === "daily" || (schedule.kind === "weekdays" ? week >= 1 && week <= 5 : String(week) === schedule.weekday);
    if (fits && wall > today.getTime()) {
      return Wallclock.instant(format, wall);
    }
  }
  return undefined;
}

// The line under the schedule: when it runs next, or what is missing, before the user presses Save.
function scheduleHint(schedule, now) {
  if (schedule.kind === "raw") {
    return "";
  }
  const [, reason] = Routines.trigger(schedule);
  if (reason !== undefined) {
    return deps.t("routines.bad." + reason);
  }
  const format = (at) => deps.i18n.Date(at, "monthDayTime");
  const at = nextRun(schedule, now, format);
  if (at === undefined) {
    return schedule.kind === "cron" ? "" : scheduleLabel(schedule);
  }
  if (at <= now) {
    return deps.t("routines.past");
  }
  const day = new Date(at + (Wallclock.offsetAt(format, at) ?? 0) * 60000).getUTCDay();
  return deps.t("routines.next", { at: deps.t("weekday." + day) + ", " + format(at) });
}

function routineEditor(view, bot, ed, directory) {
  const draft = draftFor(bot);
  const kind = draft.kind;
  const scheduleControls = [
    ui.select({
      key: "kind",
      value: kind,
      options: options("routines.kind.", draft.original?.schedule.kind === "raw" ? ["raw", ...Routines.KINDS] : Routines.KINDS),
      onChange: (event) => {
        draft.kind = event.value ?? "daily";
        deps.changed.Fire();
      },
    }),
  ];
  if (kind === "weekly") {
    scheduleControls.push(
      ui.select({
        key: "weekday",
        value: draft.weekday,
        options: options("weekday.", Routines.WEEKDAYS),
        onChange: (event) => {
          draft.weekday = event.value ?? "1";
          deps.changed.Fire();
        },
      }),
    );
  }
  if (kind === "daily" || kind === "weekdays" || kind === "weekly") {
    scheduleControls.push(ui.field({ key: "time", editor: ed.routineTime, w: 80, placeholder: "09:00" }));
  } else if (kind === "raw") {
    scheduleControls.push(ui.text(draft.original?.schedule.value ?? "", { key: "raw", size: 12, color: "text-weak" }));
  } else {
    scheduleControls.push(
      ui.field({
        key: "value",
        editor: ed.routineValue,
        grow: 1,
        placeholder: deps.t("routines.value." + kind),
      }),
    );
  }
  const hint = scheduleHint({ kind, time: ed.routineTime.Text(), weekday: draft.weekday, value: ed.routineValue.Text(), tz: draft.original?.schedule.tz }, Date.now());
  const create = async () => {
    const name = Model.trim(ed.routineName.Text());
    const prompt = Model.trim(ed.routinePrompt.Text());
    if (name === "" || prompt === "") {
      deps.toast.Show({ title: deps.t("toast.error"), description: deps.t("routines.invalid"), variant: "error" });
      return;
    }
    const schedule = { kind, time: ed.routineTime.Text(), weekday: draft.weekday, value: ed.routineValue.Text() };
    const original = draft.id != null ? draft.original : undefined;
    const [trigger, reason] = Routines.edited(schedule, original?.schedule, original?.trigger);
    if (trigger == null) {
      deps.toast.Show({
        title: deps.t("toast.error"),
        description: deps.t("routines.bad." + String(reason)),
        variant: "error",
      });
      return;
    }
    // The file has to be on disk before the host is asked: it refuses a subagent target whose agent is primary-only.
    if (draft.runIn === "subagent" && !(await writeAgentForSubagent(bot))) {
      return;
    }
    let id = draft.id;
    let err;
    if (id != null) {
      // Changed in place, so its runs, its pause and a schedule nobody touched stay.
      let to = { session: bot.sessionId };
      if (draft.runIn === "subagent") {
        to = original?.to?.subagent != null ? original.to : { subagent: bot.agentId };
      }
      const patch = { name, action: { type: "prompt", prompt: routinePrompt(name, prompt, true), to } };
      if (trigger !== original?.trigger) {
        patch.trigger = trigger;
      }
      err = await Chat.updateAutomation(deps, id, patch);
    } else {
      [err, id] = await Chat.createAutomation(
        deps,
        name,
        routinePrompt(name, prompt, true),
        trigger,
        bot.sessionId,
        draft.runIn,
        bot.agentId,
        directory,
      );
    }
    if (err != null) {
      deps.toast.Show({ title: deps.t("toast.error"), description: err, variant: "error" });
      return;
    }
    if (typeof id === "string") {
      // Read now: saving took several requests, and the record may have changed since this was drawn.
      const meta = { ...((deps.getBots()[bot.id] ?? bot).routineMeta ?? {}) };
      // The schedule and where it runs are read back by the editor and by the routine list; the record carries
      // them because a host may answer an automation without its action.
      meta[id] = {
        ...meta[id],
        kind,
        time: schedule.time,
        weekday: schedule.weekday,
        value: kind === "raw" ? original?.schedule.value : schedule.value,
        runIn: draft.runIn,
      };
      deps.updateBot(bot.id, { routineMeta: meta });
      draft.id = id;
    }
    draft.open = false;
    deps.toast.Show({ title: deps.t("routines.saved"), variant: "success" });
    deps.routines.Fire();
    deps.changed.Fire();
  };
  // It takes several requests: another press meanwhile would make a second routine.
  const save = async () => {
    if (draft.saving) {
      return;
    }
    draft.saving = true;
    deps.changed.Fire();
    try {
      await create();
    } catch (e) {
      deps.toast.Show({ title: deps.t("toast.error"), description: e instanceof Error ? e.message : String(e), variant: "error" });
    } finally {
      draft.saving = false;
      deps.changed.Fire();
    }
  };
  return wide(
    "routineEditor",
    deps.t(draft.id != null ? "routines.edit" : "routines.new"),
    deps.t("routines.new.description"),
    ui.col({ gap: 8, w: "full" }, [
      ui.field({ key: "rname", editor: ed.routineName, w: "full", placeholder: deps.t("routines.name") }),
      multilineField(view, "rprompt", ed.routinePrompt, 90, deps.t("routines.prompt")),
      ui.row({ gap: 8, w: "full", align: "center", wrap: true }, scheduleControls),
      ...(hint === "" ? [] : [ui.text(hint, { ...NOTE, key: "hint" })]),
      ui.row({ gap: 8, w: "full", align: "center" }, [
        ui.text(deps.t("routines.runIn"), { size: 12, color: "text-weak" }),
        ui.select({
          key: "runIn",
          value: draft.runIn,
          options: options("routines.runIn.", Routines.RUN_IN),
          onChange: (event) => {
            draft.runIn = Routines.runInOf(event.value);
            deps.changed.Fire();
          },
        }),
      ]),
      ui.text(deps.t("routines.runIn.help"), NOTE),
      ui.row({ gap: 6, w: "full", justify: "end" }, [
        ui.button({
          text: deps.t("routines.cancel"),
          variant: "ghost",
          disabled: draft.saving,
          onPress: () => {
            draft.open = false;
            deps.changed.Fire();
          },
        }),
        ui.button({ text: deps.t("routines.save"), variant: "primary", loading: draft.saving, onPress: save }),
      ]),
    ]),
  );
}

// The last list the server gave for each folder: while a newer one is on its way the tab keeps showing it.
const lastRoutines = new Map();

function routinesOf(bot, props) {
  const session = deps.sessions.Get(bot.sessionId);
  const directory = session != null ? session.directory : props.directory;
  const path = "/api/experimental/automation" + (typeof directory === "string" && directory !== "" ? "?directory=" + deps.server.EncodeUri(directory) : "");
  const version = deps.routinesVersion();
  const resource = deps.server.Resource(path, version);
  return { directory, version, status: resource.status, generation: resource.generation };
}

function routinesSection(view, bot, ed, read) {
  if (bot.sessionId == null) {
    return ui.settingsList({ title: deps.t("config.routines") }, [
      ui.settingsRow({ id: "noSession", title: deps.t("routines.noSession") }),
    ]);
  }
  const directory = read.directory;
  let [automations, err] = Chat.automations(deps, directory, read.version);
  if (read.status !== "loading") {
    if (err == null) {
      lastRoutines.set(directory ?? "", automations);
    }
  } else if (automations.length === 0) {
    automations = lastRoutines.get(directory ?? "") ?? automations;
  }
  const rows = [];
  for (const automation of automations) {
    if (automationBelongs(automation, bot)) {
      const meta = (bot.routineMeta ?? {})[automation.id];
      const schedule = meta != null ? meta : Routines.fromTrigger(automation.trigger);
      const active = automation.status !== "paused" && automation.status !== "done";
      const details = [scheduleLabel(schedule)];
      if (active && typeof automation.nextDueAt === "number") {
        details.push(deps.t("routines.next", { at: deps.i18n.Date(automation.nextDueAt, "monthDayTime") }));
      }
      const runs = numberOr(automation.runCount, 0);
      // The server counts a prompt as done once it is delivered; init.js notes the runs whose answer failed.
      const failed = meta?.seen?.error != null && meta.seen.run === String(automation.lastRunAt ?? automation.runCount ?? "");
      if (runs > 0) {
        const last =
          typeof automation.lastRunAt === "number" ? deps.i18n.Date(automation.lastRunAt, "monthDayTime") : "";
        details.push(
          deps.t("routines.history", {
            count: runs,
            last,
            outcome: deps.t("outcome." + String(failed ? "failed" : (automation.lastOutcome ?? "fired"))),
          }),
        );
      } else {
        details.push(deps.t("routines.neverRan"));
      }
      const prompt =
        typeof automation.action === "object" && automation.action !== null ? String(automation.action.prompt ?? "") : "";
      // The routine's header, its buttons and its last output are one child of the settings list, so
      // its hairlines fall between routines and never between a routine and its own name or buttons.
      const lastOutput = failed ? meta.seen.error : automation.lastOutput;
      const output = typeof lastOutput === "string" && lastOutput !== "";
      const isPrompt = automation.action?.type === undefined || automation.action.type === "prompt";
      const group = [
        ui.settingsRow(
          {
            id: automation.id,
            title: String(automation.name ?? automation.id),
            description: details.join(deps.t("routines.separator")),
          },
          ui.switch({
            key: "active",
            checked: active,
            label: deps.t("routines.active"),
            help: deps.t("routines.active"),
            onChange: async (event) => {
              const actionErr = await Chat.automationAction(
                deps,
                event.checked ? "resume" : "pause",
                automation.id,
              );
              if (actionErr != null) {
                deps.toast.Show({ title: deps.t("toast.error"), description: actionErr, variant: "error" });
              }
              deps.routines.Fire();
            },
          }),
        ),
        ui.row({ key: automation.id + "-actions", pb: output ? 8 : 16, gap: 6, w: "full", wrap: true, align: "center" }, [
          ui.button({
            text: deps.t("routines.runNow"),
            variant: "neutral",
            onPress: async () => {
              // A subagent routine runs through the host's own scheduler, so "Run now" lands in a throwaway child
              // session exactly like a scheduled run, instead of growing the bot's continuous chat.
              // Where it runs: routineMeta first (a host may list an automation without its action), as openDraft does.
              const action = automation.action;
              const to = typeof action === "object" && action !== null ? action.to : undefined;
              const stored = (bot.routineMeta ?? {})[automation.id];
              const runIn =
                stored != null && stored.runIn != null
                  ? Routines.runInOf(stored.runIn)
                  : typeof to === "object" && to !== null && typeof to.subagent === "string"
                    ? "subagent"
                    : "chat";
              // What is not a prompt (code, a command) only the scheduler can run.
              if (runIn === "subagent" || !isPrompt) {
                let runErr = null;
                try {
                  runErr = await Chat.runAutomation(deps, automation.id);
                } catch (e) {
                  runErr = e instanceof Error ? e.message : String(e);
                }
                deps.routines.Fire();
                if (runErr == null) {
                  deps.toast.Show({ title: deps.t("routines.ran", { name: String(automation.name ?? "") }), variant: "success" });
                } else {
                  deps.toast.Show({ title: deps.t("toast.error"), description: runErr, variant: "error" });
                }
                return;
              }
              await deps.runRoutine(bot, String(automation.name ?? ""), routinePrompt(String(automation.name ?? ""), prompt, true));
            },
          }),
          // The editor writes prompts: saving code or a command with it would replace it.
          ...(isPrompt
            ? [
                ui.button({
                  text: deps.t("routines.editButton"),
                  variant: "ghost",
                  onPress: () => {
                    openDraft(bot, ed, automation);
                  },
                }),
              ]
            : []),
          confirmButton(view, "delete-" + automation.id, deps.t("routines.delete"), deps.t("confirm.remove"), "ghost", false, async () => {
            const deleteErr = await Chat.deleteAutomation(deps, automation.id);
            if (deleteErr != null) {
              deps.toast.Show({ title: deps.t("toast.error"), description: deleteErr, variant: "error" });
            }
            deps.routines.Fire();
          }),
        ]),
      ];
      if (output) {
        group.push(
          ui.text(Model.preview(lastOutput, 160), {
            key: automation.id + "-out",
            size: 11,
            color: "text-weaker",
            wrap: true,
            pb: 12,
          }),
        );
      }
      rows.push(ui.col({ key: automation.id + "-group", w: "full", gap: 0 }, group));
    }
  }
  if (rows.length === 0) {
    let message = err ?? deps.t("routines.empty");
    if (typeof err === "string") {
      const lower = err.toLowerCase();
      if (lower.indexOf("disabled") !== -1 || lower.indexOf("403") !== -1 || lower.indexOf("404") !== -1) {
        message = deps.t("routines.disabled");
      }
    }
    rows.push(ui.settingsRow({ id: "empty", title: message, description: deps.t("routines.about") }));
  }
  const draft = draftFor(bot);
  if (draft.open) {
    rows.push(...routineEditor(view, bot, ed, directory));
  } else {
    rows.push(
      ui.row({ key: "add", py: 12, w: "full" }, [
        ui.button({
          text: deps.t("routines.add"),
          icon: "plus",
          variant: "neutral",
          onPress: () => {
            openDraft(bot, ed, undefined);
          },
        }),
      ]),
    );
  }
  return ui.settingsList({ title: deps.t("config.routines") }, rows);
}

function teamSection(view, bot) {
  const main = deps.isMain(bot);
  const talks = bot.canTalk !== false;
  const settings = ui.settingsList({ title: deps.t("team.title") }, [
    ui.settingsRow(
      { id: "main", title: deps.t("team.main"), description: deps.t("team.main.description") },
      ui.switch({
        key: "main",
        checked: main,
        label: deps.t("team.main"),
        disabled: bot.owned !== true,
        onChange: (event) => {
          deps.setMain(event.checked ? bot.id : undefined);
        },
      }),
    ),
    ui.settingsRow(
      { id: "talk", title: deps.t("team.talk"), description: deps.t("team.talk.description") },
      ui.switch({
        key: "talk",
        checked: talks,
        label: deps.t("team.talk"),
        onChange: (event) => {
          deps.saveBot(bot.id, { canTalk: event.checked === true }, true);
        },
      }),
    ),
  ]);
  const rows = [];
  const bots = deps.getBots();
  const nameOf = (id) => {
    if (id == null) {
      return deps.t("team.someone");
    }
    const other = bots[id];
    return other ? other.name : id;
  };
  for (const [index, entry] of deps.activity().entries()) {
    if ((entry.from === bot.id || entry.to === bot.id) && rows.length < 15) {
      rows.push(
        ui.settingsRow({
          id: "act" + (index + 1),
          title: deps.t("team.event." + entry.kind, { from: nameOf(entry.from), to: nameOf(entry.to) }),
          description: deps.i18n.Date(entry.at, "monthDayTime") + deps.t("routines.separator") + entry.text,
        }),
      );
    }
  }
  if (rows.length === 0) {
    rows.push(
      ui.settingsRow({ id: "none", title: deps.t("team.empty"), description: deps.t("team.empty.description") }),
    );
  }
  return [settings, ui.settingsList({ title: deps.t("team.activity") }, rows)];
}

// The green phone beside the bot's name, shown only when the optional call module loaded (it replaces Open chat).
// A real button: the press goes to deps.startCall (init.js), which follows Settings › Bots › "Open calls in"
// (floating window, the bot's panel or the system browser). It used to be an invisible markdown link, which Rune
// handed to the system browser whenever no session was in front, so the call opened in Chrome.
// The green phone (icons/call-green.svg) as a data URL.
const CALL_ICON = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2NCIgaGVpZ2h0PSI2NCIgdmlld0JveD0iMCAwIDY0IDY0Ij48Y2lyY2xlIGN4PSIzMiIgY3k9IjMyIiByPSIzMSIgZmlsbD0iIzIyQzU1RSIvPjxwYXRoIGZpbGw9IiNmZmYiIGQ9Ik0yNS42IDE3LjVjLS45LTEuNC0yLjctMS45LTQuMi0xLjFsLTMuMSAxLjdjLTEuNi45LTIuNiAyLjctMi40IDQuNi42IDYuMyAzLjUgMTIuMyA4LjEgMTYuOSA0LjYgNC42IDEwLjYgNy41IDE2LjkgOC4xIDEuOS4yIDMuNy0uOCA0LjYtMi40bDEuNy0zLjFjLjgtMS41LjMtMy4zLTEuMS00LjJsLTQuOS0zLjFjLTEuMy0uOC0zLS42LTQuMS41bC0xLjYgMS42Yy0zLjYtMS44LTYuNS00LjctOC4zLTguM2wxLjYtMS42YzEuMS0xLjEgMS4zLTIuOC41LTQuMXoiLz48L3N2Zz4=";

const CALL_W = 100;
const CALL_H = 36;
const calling = new Set();

function callButton(view, bot) {
  const label = deps.t("call.start", { name: bot.name });
  const busy = calling.has(bot.id);
  return Sprite.memo(view, "call-btn:" + bot.id, label + "|" + busy + "|" + deps.envVersion(), () => callButtonBody(bot, label, busy));
}

function callButtonBody(bot, label, busy) {
  const icon = Sprite.still(CALL_ICON);
  const iconNode = icon === null
    ? ui.image({ key: "call-img", src: CALL_ICON, w: 32, h: 32, label })
    : ui.image({ key: "call-img", image: icon, w: 32, h: 32, label });
  return ui.box({
    key: "call",
    w: CALL_W,
    h: CALL_H,
    radius: 18,
    fill: "surface-2",
    border: "border-weak",
    clip: true,
    hover: "surface-hover",
    cursor: busy ? "default" : "pointer",
    opacity: busy ? 0.6 : 1,
    role: "button",
    focusable: true,
    label,
    help: label,
    onPress: async () => {
      if (calling.has(bot.id) || typeof deps.startCall !== "function") {
        return;
      }
      calling.add(bot.id);
      deps.changed.Fire();
      try {
        await deps.startCall(bot);
      } finally {
        calling.delete(bot.id);
        deps.changed.Fire();
      }
    },
  }, [
    ui.row({ key: "call-face", w: CALL_W, h: CALL_H, pl: 14, pr: 2, gap: 8, align: "center", justify: "end" }, [
      ui.text(deps.t("call.button"), { size: 13, weight: "semibold", color: "text-strong" }),
      iconNode,
    ]),
  ]);
}

// What the Chat tab shows of the bot's session and its compaction, as plain data: it is also the tab's version. The two
// times are already in the units drawn, so the tab is built when a figure changes and not before.
function chatFacts(bot) {
  const session = bot.sessionId != null ? deps.sessions.Get(bot.sessionId) : undefined;
  const [used, limit] = Chat.contextOf(deps, session);
  // The compaction status and settings are injected by init.js: reading them through guards keeps a host
  // without them on the previous panel instead of throwing during render.
  const found = typeof deps.contextStatus === "function" ? deps.contextStatus(bot) : undefined;
  const status = found !== null && typeof found === "object" ? found : null;
  const now = Date.now() / 1000;
  return {
    held: session != null,
    directory: session != null ? session.directory : "",
    used,
    limit,
    status,
    // Minutes since the last successful compaction.
    ago: status !== null && typeof status.lastOkAt === "number" && status.lastOkAt > 0 ? Math.max(0, Math.floor((now - status.lastOkAt) / 60)) : null,
    // Seconds are rounded up so a pending retry never reads as "in 0s".
    retry: status !== null && typeof status.nextTryAt === "number" && status.nextTryAt > now ? Math.max(0, Math.ceil(status.nextTryAt - now)) : null,
  };
}

function conversation(view, bot, facts) {
  const { used, limit, status } = facts;
  const contextSettings = typeof deps.contextSettings === "function" ? deps.contextSettings() : undefined;
  const settings = typeof contextSettings === "object" && contextSettings !== null ? contextSettings : undefined;
  // The threshold the background check compacts at, shown in k so the row explains when it will act on its own:
  // the policy reports tokens, but a threshold below 1000 can only already be expressed in k.
  const threshold =
    status !== null &&
    typeof status === "object" &&
    typeof status.threshold === "number" &&
    status.threshold > 0
      ? status.threshold
      : 0;
  const at = threshold > 0 ? (threshold >= 1000 ? String(Math.round(threshold / 1000)) + "k" : String(threshold)) : "";
  let contextLine;
  if (used > 0 && limit > 0 && at !== "") {
    contextLine = deps.t("config.context.value2", {
      percent: String(Math.floor((used / limit) * 100)),
      used: String(Math.trunc(used)),
      limit: String(Math.trunc(limit)),
      at,
    });
  } else if (used > 0 && limit === 0 && at !== "") {
    // No known model window, but a fixed threshold still tells the user when compaction will happen.
    contextLine = deps.t("config.context.unknownLimit", {
      used: String(Math.trunc(used)),
      at,
    });
  } else if (used > 0 && limit > 0) {
    contextLine = deps.t("config.context.value", {
      percent: String(Math.floor((used / limit) * 100)),
      used: String(Math.trunc(used)),
      limit: String(Math.trunc(limit)),
    });
  } else {
    contextLine = deps.t("config.context.unknown");
  }
  if (status !== null && typeof status === "object" && status.pending === true) {
    // The host queues a fold for the bot's next turn; say so, or the number would look stuck.
    contextLine = contextLine + deps.t("routines.separator") + deps.t("config.compact.queued");
  }
  if (facts.ago !== null) {
    // The running total goes with it: proof the fold is actually helping.
    contextLine =
      contextLine + deps.t("routines.separator") + deps.t("config.compact.last", { ago: facts.ago, count: status.compactions ?? 0 });
  }
  const rows = [
    ui.settingsRow(
      {
        id: "agent",
        title: deps.t("config.agent", { id: bot.agentId }),
        description: bot.owned === true ? deps.t("config.owned") : deps.t("config.adopted"),
      },
    ),
    ui.settingsRow(
      {
        id: "session",
        title: deps.t("config.session", { id: bot.sessionId ?? "—" }),
        description: deps.t("config.newConversation.description"),
      },
      ui.button({
        text: deps.t("config.newConversation"),
        variant: "neutral",
        onPress: async () => {
          await deps.newConversation(bot);
        },
      }),
    ),
    ui.settingsRow(
      { id: "compact", title: deps.t("config.compact"), description: deps.t("config.compact.description") },
      ui.button({
        key: "compact",
        text: deps.t("config.compact"),
        variant: "neutral",
        disabled: !facts.held,
        onPress: async () => {
          const id = bot.sessionId;
          if (id == null) {
            return;
          }
          const err = await Chat.compact(deps, id);
          if (err != null) {
            deps.toast.Show({ title: deps.t("toast.error"), description: err, variant: "error" });
          } else {
            deps.toast.Show({ title: deps.t("config.compact.done"), variant: "success" });
          }
        },
      }),
    ),
    ui.settingsRow({ id: "context", title: deps.t("config.context"), description: contextLine }),
  ];
  // Global compaction preferences rather than per-bot ones: drawn only when init.js injected the settings and
  // the setter, so a missing setter never leaves a control that cannot save.
  if (settings != null && typeof deps.setContextSetting === "function") {
    if (
      deps.ContextSettings != null &&
      Array.isArray(deps.ContextSettings.COMPACT_AT_OPTIONS) &&
      typeof deps.ContextSettings.optionLabel === "function"
    ) {
      const compactOptions = [];
      for (const value of deps.ContextSettings.COMPACT_AT_OPTIONS) {
        // The select round-trips values as text; fromSelect reads that text back to the stored option.
        compactOptions.push({ value: String(value), label: deps.ContextSettings.optionLabel(value, deps.t) });
      }
      rows.push(
        ui.settingsRow(
          { id: "compactAt", title: deps.t("config.compactAt"), description: deps.t("config.compactAt.description") },
          ui.select({
            key: "compactAt",
            // A stored size that is not one of the options (hand-edited) shows the default instead of a blank control.
            value: deps.ContextSettings.COMPACT_AT_OPTIONS.includes(settings.compactAt)
              ? String(settings.compactAt)
              : String(deps.ContextSettings.DEFAULTS?.compactAt ?? 200000),
            options: compactOptions,
            onChange: (event) => {
              const text = event.value ?? "";
              const value =
                typeof deps.ContextSettings.fromSelect === "function" ? deps.ContextSettings.fromSelect(text) : text;
              if (value !== undefined) {
                deps.setContextSetting("compactAt", value);
              }
            },
          }),
        ),
      );
    }
    rows.push(
      ui.settingsRow(
        {
          id: "idleCompact",
          title: deps.t("config.idleCompact"),
          description: deps.t("config.idleCompact.description"),
        },
        ui.switch({
          key: "idleCompact",
          checked: settings.idleCompact === true,
          label: deps.t("config.idleCompact"),
          onChange: (event) => {
            deps.setContextSetting("idleCompact", event.checked === true);
          },
        }),
      ),
      ui.settingsRow(
        {
          id: "deferPrompt",
          title: deps.t("config.deferPrompt"),
          description: deps.t("config.deferPrompt.description"),
        },
        ui.switch({
          key: "deferPrompt",
          checked: settings.deferPrompt === true,
          label: deps.t("config.deferPrompt"),
          onChange: (event) => {
            deps.setContextSetting("deferPrompt", event.checked === true);
          },
        }),
      ),
    );
  }
  if (
    status !== null &&
    typeof status === "object" &&
    typeof status.lastError === "string" &&
    status.lastError !== ""
  ) {
    // A failed compaction must not be silent: the error is the title, and the next retry (when one is booked)
    // is the description.
    rows.push(
      ui.settingsRow({
        id: "compactFailed",
        title: deps.t("config.compact.failed", { count: status.failures ?? 0, error: status.lastError }),
        description: facts.retry !== null ? deps.t("config.compact.retryIn", { s: facts.retry }) : undefined,
      }),
    );
  }
  if (status !== null && typeof status === "object" && status.suggestFresh) {
    // Folding is not shrinking (or keeps failing): offer the same fresh start as the session row instead of
    // another fold that is unlikely to rescue this chat.
    rows.push(
      ui.settingsRow(
        { id: "freshSuggest", title: deps.t("config.fresh.suggest") },
        ui.button({
          text: deps.t("config.newConversation"),
          variant: "neutral",
          onPress: async () => {
            await deps.newConversation(bot);
          },
        }),
      ),
    );
  }
  const folder = bot.directory;
  if (typeof folder === "string" && folder !== "") {
    rows.push(
      ui.settingsRow(
        { id: "folder", title: deps.t("workspace.path"), description: folder },
        ui.button({
          text: deps.t("workspace.reveal"),
          variant: "ghost",
          onPress: () => {
            deps.system.Reveal(folder);
          },
        }),
      ),
    );
  }
  const sessionDir = facts.directory;
  const placed = typeof folder === "string" && folder !== "" && Workspace.same(sessionDir, folder);
  if (bot.sessionId != null && !placed) {
    rows.push(
      ui.settingsRow(
        { id: "move", title: deps.t("workspace.move"), description: deps.t("workspace.move.description") },
        ui.button({
          text: deps.t("workspace.move"),
          variant: "neutral",
          onPress: async () => {
            await deps.moveChat(bot);
          },
        }),
      ),
    );
  }
  // A removal is irreversible and deletes the agent file too: on 1.14+ the host's confirmation dialog says so
  // once; 1.13 keeps the two-press button. The two-press window is short, so the dialog is the clearer path.
  let removeControl;
  const dialog = deps.ctx.GetService("Dialog");
  if (typeof dialog.ConfirmAsync === "function") {
    removeControl = ui.button({
      key: "remove-" + bot.id,
      text: deps.t("config.remove"),
      variant: "danger",
      onPress: async () => {
        const ok = await dialog.ConfirmAsync({
          title: deps.t("config.remove.title", { name: bot.name }),
          body: deps.t("config.remove.description"),
          confirmLabel: deps.t("config.remove"),
          destructive: true,
        });
        if (ok) {
          await deps.removeBot(bot);
        }
      },
    });
  } else {
    removeControl = confirmButton(view, "remove-" + bot.id, deps.t("config.remove"), deps.t("confirm.remove"), "danger", false, async () => {
      await deps.removeBot(bot);
    });
  }
  rows.push(
    ui.settingsRow(
      { id: "remove", title: deps.t("config.remove"), description: deps.t("config.remove.description") },
      removeControl,
    ),
  );
  return ui.settingsList({ title: deps.t("config.session.title") }, rows);
}

function legacyNotice(view, bot) {
  return ui.settingsList({ title: deps.t("legacy.title") }, [
    ui.settingsRow(
      {
        id: "legacy",
        title: deps.t("legacy.body", { agent: bot.agentId }),
        description: deps.t("legacy.description"),
      },
      ui.button({
        text: deps.t("legacy.action"),
        variant: "primary",
        onPress: async () => {
          await deps.makeEditable(bot);
        },
      }),
    ),
  ]);
}

// The panel's pages, as Rakazo's bot panel views (settings, routines) and OpenBot's agent settings tabs.
const TABS = ["profile", "behavior", "connections", "memory", "routines", "team", "chat", "dashboard"];

let currentTab = "profile";

// The text fields each tab draws: a memo around a field needs its version (view.js editorsVersion).
const TAB_FIELDS = {
  profile: ["name", "description"],
  behavior: ["instructions", "skillSearch", "skillName", "skillDesc", "skillBody"],
  connections: ["redirect"],
  memory: ["profile", "memory", "search", "noteName", "noteBody"],
  routines: ["routineName", "routinePrompt", "routineTime", "routineValue"],
  team: [],
  chat: ["work"],
  dashboard: [],
};

function fieldsVersion(ed, tab) {
  return TAB_FIELDS[tab].map((name) => (typeof ed[name].Version === "function" ? ed[name].Version() : ed[name].Text())).join(",");
}

function forgetBot(id) {
  editors.delete(id);
  followed.delete(id);
  drafts.delete(id);
  previewState.delete(id);
  correcting.delete(id);
}

function render(view, bot, props) {
  const ed = editorsFor(bot);
  if (currentTab === "dashboard" && deps.dashboard?.on() !== true) {
    currentTab = "profile";
  }
  if (currentTab === "dashboard") {
    // It keeps its own cards at rest, one by one.
    return ui.col(ROOT, [header(view, bot), tabsRow(), ui.divider(), ui.box({ key: "own:" + bot.id, w: "full", grow: 1, minH: 0, h: 0 }, [deps.dashboard.own(view, bot, props.width, props.height)])]);
  }
  const version = [deps.version(), currentTab, fieldsVersion(ed, currentTab)];
  // What a tab reads besides the records and its fields goes here, read on every render so the host follows it too.
  let read;
  if (currentTab === "behavior" && bot.owned === true && bot.skillsMode === "selected") {
    const resource = deps.server.Resource("/api/skill", skillsVersion);
    version.push(resource.status, resource.generation);
  } else if (currentTab === "memory") {
    version.push(deps.memoryPath(bot));
  } else if (currentTab === "routines" && bot.sessionId != null) {
    read = routinesOf(bot, props);
    version.push(read.directory, read.version, read.status, read.generation);
  } else if (currentTab === "chat") {
    read = chatFacts(bot);
    version.push(JSON.stringify(read));
  }
  return ui.col(ROOT, [
    header(view, bot),
    // Everything under the header rests between changes; the avatar in the header is what moves.
    Sprite.memo(view, "panel:body:" + bot.id, version.join("|"), () => panelBody(view, bot, ed, read)),
  ]);
}

function tabsRow() {
  const tabs = [];
  for (const id of TABS) {
    if (id === "dashboard" && deps.dashboard?.on() !== true) {
      continue;
    }
    tabs.push(
      ui.button({
        key: id,
        text: deps.t("tab." + id),
        variant: currentTab === id ? "primary" : "ghost",
        size: "small",
        onPress: () => {
          currentTab = id;
          if (id === "routines") {
            deps.routines.Fire();
          } else if (id === "connections") {
            deps.connections.refresh();
          }
          deps.changed.Fire();
        },
      }),
    );
  }
  return ui.row({ key: "tabs", w: "full", px: 12, pb: 8, gap: 4, wrap: true }, tabs);
}

function panelBody(view, bot, ed, read) {
  const sections = [];
  if (bot.owned !== true) {
    sections.push(legacyNotice(view, bot));
  }
  if (currentTab === "profile") {
    sections.push(profile(view, bot, ed));
    if (bot.owned === true) {
      sections.push(templateSection(bot));
    }
  } else if (currentTab === "behavior") {
    if (bot.owned === true) {
      sections.push(behavior(view, bot, ed));
      sections.push(skillsSection(view, bot, ed));
    }
  } else if (currentTab === "connections") {
    if (bot.owned === true) {
      sections.push(...ConnectionsView.section(deps, bot, ed));
    }
  } else if (currentTab === "memory") {
    sections.push(memorySection(view, bot, ed));
    sections.push(knowledgeSection(view, bot, ed));
  } else if (currentTab === "routines") {
    sections.push(routinesSection(view, bot, ed, read));
  } else if (currentTab === "team") {
    sections.push(...teamSection(view, bot));
  } else {
    sections.push(conversation(view, bot, read));
    sections.push(openWorkSection(view, bot, ed));
  }
  return ui.col({ grow: 1, w: "full", minH: 0 }, [
    tabsRow(),
    ui.divider(),
    ui.col({ key: "body", grow: 1, minH: 0, scrollY: true, px: 16, py: 14, gap: 14 }, sections),
  ]);
}

const P = {
  init,
  modelsChanged: () => {
    modelOptions = null;
  },
  nextRun,
  connectDialog: (view) => ConnectionsView.gallery(deps, view, editorsFor),
  wide,
  flatten,
  swatches,
  materialChips,
  avatarGrid,
  multilineField,
  modelOptions: modelOptionsList,
  permissionOptions,
  render,
  forgetBot,
};

module.exports = P;
