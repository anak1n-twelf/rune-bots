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
const Model = require("./model");
const Chat = require("./chat");
const Sprite = require("./sprite");
const Avatar = require("./avatar");
const Bloub = require("./bloub");
const Motion = require("./motion");
const Routines = require("./routines");
const Workspace = require("./workspace");

let deps = null;

const HEAD = Object.freeze({ w: "full", h: 84, px: 14, gap: 12, align: "center" });
const ROOT = Object.freeze({ grow: 1, h: "full", minH: 0 });
const MUTED = Object.freeze({ size: 11, color: "text-weaker", truncate: true });
const NOTE = Object.freeze({ size: 12, color: "text-weak", wrap: true });

/** Per-bot editors, created once per bot id (the host keeps their text across renders). */
const editors = new Map();
/** Per-bot routine editor state: `{ open, id, kind, weekday, paused, runIn }`. */
const drafts = new Map();
/** Per-bot preview state for the avatar's forced animation state ("" or undefined = live). */
const previewState = new Map();
let modelOptions = null;
const skillsVersion = 0;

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
  deps.models.Changed.Connect(() => {
    modelOptions = null;
  });
}

function editorsFor(bot) {
  const existing = editors.get(bot.id);
  if (existing) {
    return existing;
  }
  const make = (text) => {
    const editor = deps.ctx.CreateEditor(text);
    editor.Changed.Connect(() => {
      deps.changed.Fire();
    });
    return editor;
  };
  const set = {
    name: make(bot.name),
    description: make(bot.description ?? ""),
    instructions: make(bot.instructions ?? ""),
    memory: make(""),
    search: make(""),
    work: make(""),
    routineName: make(""),
    routinePrompt: make(""),
    routineTime: make("09:00"),
    routineValue: make(""),
    noteName: make(""),
    noteBody: make(""),
    skillName: make(""),
    skillDesc: make(""),
    skillBody: make(""),
  };
  editors.set(bot.id, set);
  return set;
}

function draftFor(bot) {
  let draft = drafts.get(bot.id);
  if (draft == null) {
    // New routines run as a subagent (Routines.DEFAULT_RUN_IN): a scheduled turn is noise in the bot's own chat.
    draft = { open: false, id: undefined, kind: "weekdays", weekday: "1", paused: false, runIn: Routines.DEFAULT_RUN_IN };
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
      ui.box({
        key: hex,
        w: 22,
        h: 22,
        radius: 11,
        fill: hex,
        border: (current ?? "").toLowerCase() === hex ? "border-strong" : "border-weak",
        label: hex,
        onPress: () => {
          onPick(hex);
        },
      }),
    );
  }
  return ui.row({ gap: 6, wrap: true }, items);
}

function materialChips(view, current, onPick) {
  const items = [];
  for (const material of Avatar.MATERIALS) {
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
// current avatar until the user switches it; picking inside a tab is what changes the bot.
let pickerFamily = "oba";
let pickerFor = null;

function familyOf(current) {
  if (pickerFor !== current) {
    pickerFor = current;
    pickerFamily = Bloub.Plush.is(current) ? "plush" : Bloub.isFlat(current) ? "bloub" : "oba";
  }
  return pickerFamily;
}

function familyTabs(family) {
  const items = [];
  for (const id of ["oba", "bloub", "plush"]) {
    items.push(
      ui.button({
        key: id,
        text: deps.t("avatar.family." + id),
        variant: family === id ? "primary" : "ghost",
        size: "small",
        onPress: () => {
          pickerFamily = id;
          deps.changed.Fire();
        },
      }),
    );
  }
  return ui.row({ key: "families", gap: 4 }, items);
}

// Bloub tab: the 14 shapes wearing the chosen expression, then the 16 expressions. A face change keeps the bot's
// color (onPick's second argument); another shape takes its own default color, as in Open Bot Avatar.
function bloubPicker(current, color, onPick) {
  const inFamily = Bloub.isFlat(current);
  const { shape, expression } = inFamily ? Bloub.parse(current) : { shape: null, expression: "neutral" };
  const rows = [];
  for (let i = 0; i < Bloub.SHAPES.length; i += 7) {
    const items = [];
    for (let j = i; j < Math.min(i + 7, Bloub.SHAPES.length); j++) {
      const id = Bloub.id(Bloub.SHAPES[j], expression);
      const selected = Bloub.SHAPES[j] === shape;
      items.push(
        Sprite.node({
          key: Bloub.SHAPES[j],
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
        }),
      );
    }
    rows.push(ui.row({ key: "row" + i, gap: 2 }, items));
  }
  const faces = [];
  for (const face of Bloub.EXPRESSIONS) {
    faces.push(
      ui.button({
        key: face,
        text: deps.t("bloub.expression." + face),
        variant: inFamily && face === expression ? "primary" : "neutral",
        size: "small",
        onPress: () => {
          const id = Bloub.id(shape ?? "circle", face);
          // A face change keeps the shape, so it keeps the bot's color.
          onPick(id, inFamily);
        },
      }),
    );
  }
  return ui.col({ key: "bloub", gap: 8 }, [
    ui.col({ gap: 2 }, rows),
    ui.text(deps.t("avatar.expression"), { size: 12, color: "text-weak" }),
    ui.row({ gap: 4, wrap: true }, faces),
  ]);
}

// Plush tab: the six characters and the 14 felt shapes, then the faces, where "own" is a character's own face. Colors
// work as in Open Bot Avatar: every tile shows its own default color, the selected one the bot's color.
function plushPicker(current, color, onPick) {
  const Plush = Bloub.Plush;
  const inFamily = Plush.is(current);
  const { body, face } = inFamily ? Plush.parse(current) : { body: null, face: "own" };
  const rows = [];
  for (let i = 0; i < Plush.BODIES.length; i += 7) {
    const items = [];
    for (let j = i; j < Math.min(i + 7, Plush.BODIES.length); j++) {
      const id = Plush.id(Plush.BODIES[j], face);
      const selected = Plush.BODIES[j] === body;
      items.push(
        Sprite.node({
          key: Plush.BODIES[j],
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
            onPick(id, selected);
          },
        }),
      );
    }
    rows.push(ui.row({ key: "row" + i, gap: 2 }, items));
  }
  const faces = [];
  for (const next of Plush.FACES) {
    faces.push(
      ui.button({
        key: next,
        text: deps.t("bloub.expression." + next),
        variant: inFamily && next === face ? "primary" : "neutral",
        size: "small",
        onPress: () => {
          onPick(Plush.id(body ?? "nexo", next), inFamily);
        },
      }),
    );
  }
  return ui.col({ key: "plush", gap: 8 }, [
    ui.col({ gap: 2 }, rows),
    ui.text(deps.t("avatar.expression"), { size: 12, color: "text-weak" }),
    ui.row({ gap: 4, wrap: true }, faces),
  ]);
}

// A memo hit reuses the nodes of the build that missed; if that build ran while some tile images were still
// decoding, their boxes would stay empty for good. So while the last build had pending stills, every render builds
// again (the image landing re-runs the surface); once all landed, the memo holds.
let gridBuild = 0;
let gridWaiting = false;

// onPick(id, keepColor): keepColor is true when the pick keeps the bot's color (a face change, or another shape in
// the same Bloub family).
function avatarGrid(view, current, material, color, onPick) {
  const family = familyOf(current);
  if (gridWaiting) {
    gridBuild += 1;
  }
  return view.Memo("avatar-grid", `${family}|${current}|${material}|${color}|${gridBuild}`, () => {
    Sprite.resetPending();
    const out = gridBody(family, current, material, color, onPick);
    gridWaiting = Sprite.pending() > 0;
    return out;
  });
}

function gridBody(family, current, material, color, onPick) {
  {
    if (family === "bloub") {
      return ui.col({ gap: 8 }, [familyTabs(family), bloubPicker(current, color, onPick)]);
    }
    if (family === "plush") {
      return ui.col({ gap: 8 }, [familyTabs(family), plushPicker(current, color, onPick)]);
    }
    const rows = [];
    const count = Model.AVATARS.length;
    for (let i = 0; i < count; i += 6) {
      const items = [];
      for (let j = i; j < Math.min(i + 6, count); j++) {
        const id = Model.AVATARS[j];
        items.push(
          Sprite.node({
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
          }),
        );
      }
      rows.push(ui.row({ key: "row" + i, gap: 2 }, items));
    }
    return ui.col({ gap: 8 }, [familyTabs(family), ui.col({ key: "oba", gap: 2 }, rows)]);
  }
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
function confirmButton(view, key, text, confirm, variant, disabled, run) {
  const ready = armed.has(key) && clock() - armed.get(key) < 4;
  return ui.button({
    key,
    text: ready ? confirm : text,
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
  const [live, age, blend] = deps.animation(bot);
  const forced = previewState.get(bot.id);
  const state = forced != null && forced !== "" ? forced : live;
  return ui.row(HEAD, [
    Sprite.node({
      key: "preview",
      avatar: bot.avatarId,
      material: bot.material ?? "solid",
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
      ui.text(
        bot.description && bot.description !== "" && bot.description !== bot.name
          ? bot.description
          : deps.t("status." + live),
        { ...MUTED, color: "text-weak" }, // the bot's own title: readable over a dark wallpaper too
      ),
    ]),
    deps.call ? callButton(view, bot) : chatButton(view, bot),
  ]);
}

function profile(view, bot, ed) {
  const material = bot.material ?? "solid";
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
            ui.button({ text: deps.t("config.save"), variant: "neutral", onPress: saveName }),
          ]),
        ]),
      ),
      wide(
        "avatar",
        deps.t("config.avatar"),
        deps.t("config.avatar.description"),
        avatarGrid(view, bot.avatarId, material, bot.color, (id, keepColor) => {
          deps.updateBot(bot.id, { avatarId: id, color: keepColor ? bot.color : Avatar.defaultColor(id) });
        }),
      ),
      // Bloub avatars are flat by design, so the material row only shows for Open Bot Avatar rigs.
      Avatar.isBloub(bot.avatarId) ? [] : wide(
        "material",
        deps.t("config.material"),
        deps.t("config.material.description"),
        materialChips(view, material, (next) => {
          deps.updateBot(bot.id, { material: next });
        }),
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
        { id: "permissions", title: deps.t("config.permissions"), description: deps.t("config.permissions.description") },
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
        ui.iconButton({
          key: "del-" + s.id,
          icon: "trash",
          variant: "ghost",
          label: deps.t("skills.own.delete"),
          help: deps.t("skills.own.delete"),
          onPress: () => {
            if (typeof deps.removeBotSkill === "function") {
              deps.removeBotSkill(bot.id, s.id);
            }
          },
        }),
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
    const chosen = new Set(bot.skills ?? []);
    const [list, err] = Chat.skills(deps, skillsVersion);
    const items = [];
    for (const skill of list) {
      if (typeof skill === "object" && skill !== null && typeof skill.id === "string") {
        const id = skill.id;
        items.push(
          ui.checkbox({
            key: id,
            text: String(skill.name ?? id),
            description: Model.preview(skill.description, 110),
            checked: chosen.has(id),
            onChange: (event) => {
              const next = [];
              for (const existing of bot.skills ?? []) {
                if (existing !== id) {
                  next.push(existing);
                }
              }
              if (event.checked) {
                next.push(id);
              }
              deps.saveBot(bot.id, { skills: next }, true);
            },
          }),
        );
      }
    }
    if (items.length === 0) {
      items.push(ui.text(err ?? deps.t("skills.none"), NOTE));
    }
    rows.push(...wide("skillList", deps.t("skills.list"), deps.t("skills.list.description"), ui.col({ gap: 8, w: "full" }, items)));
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
          ui.text(doc.name, { size: 12, weight: "medium", color: "text-base", wrap: true }),
          detail !== "" ? ui.text(detail, MUTED) : ui.text("", MUTED),
        ]),
        ui.iconButton({
          key: "del-" + doc.name,
          icon: "trash",
          variant: "ghost",
          label: deps.t("knowledge.delete"),
          help: deps.t("knowledge.delete"),
          onPress: () => {
            if (typeof deps.removeKnowledge === "function") {
              deps.removeKnowledge(bot.id, doc.name);
            }
          },
        }),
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

function memorySection(view, bot, ed) {
  const query = Model.trim(ed.search.Text()).toLowerCase();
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
      const detail = typeof memory.at === "number" ? origin + " | " + deps.i18n.Date(memory.at, "monthDay") : origin;
      items.push(
        ui.row({ key: memory.id, w: "full", gap: 8, align: "center", py: 2 }, [
          ui.col({ grow: 1, minW: 0, gap: 2 }, [
            ui.text(title, { size: 12, color: "text-base", wrap: true }),
            ui.text(detail, MUTED),
          ]),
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
            key: "delete",
            icon: "trash",
            variant: "ghost",
            label: deps.t("memory.delete"),
            help: deps.t("memory.delete"),
            onPress: () => {
              deps.editMemory(bot.id, memory.id, undefined);
            },
          }),
        ]),
      );
    }
  }
  if (items.length === 0) {
    items.push(ui.text(memories.length === 0 ? deps.t("memory.empty") : deps.t("memory.noMatch"), NOTE));
  }
  const add = async () => {
    const text = Model.trim(ed.memory.Text());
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
      wide(
        "memoryAdd",
        deps.t("memory.add"),
        deps.t("memory.add.description"),
        ui.row({ gap: 8, w: "full", align: "center" }, [
          ui.field({ key: "memory", editor: ed.memory, grow: 1, placeholder: deps.t("memory.placeholder"), onSubmit: add }),
          ui.button({ text: deps.t("memory.addButton"), variant: "neutral", onPress: add }),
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
          ui.col({ gap: 4, w: "full" }, items),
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
    deps.updateBot(bot.id, { openWork: next });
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
  if (automation.sessionID === bot.sessionId) {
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
  draft.open = true;
  if (automation == null) {
    draft.id = undefined;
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

function routineEditor(view, bot, ed, directory) {
  const draft = draftFor(bot);
  const kind = draft.kind;
  const scheduleControls = [
    ui.select({
      key: "kind",
      value: kind,
      options: options("routines.kind.", Routines.KINDS),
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
  const save = async () => {
    const name = Model.trim(ed.routineName.Text());
    const prompt = Model.trim(ed.routinePrompt.Text());
    if (name === "" || prompt === "") {
      deps.toast.Show({ title: deps.t("toast.error"), description: deps.t("routines.invalid"), variant: "error" });
      return;
    }
    const schedule = { kind, time: ed.routineTime.Text(), weekday: draft.weekday, value: ed.routineValue.Text() };
    const [trigger, reason] = Routines.trigger(schedule);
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
    // OpenCode automations have no update: an edit replaces the routine. Create the replacement first so a
    // failed create never destroys the original; only then remove the old one, undoing the new one if that fails.
    const oldId = draft.id;
    const [err, id] = await Chat.createAutomation(
      deps,
      name,
      routinePrompt(name, prompt, true),
      trigger,
      bot.sessionId,
      draft.runIn,
      bot.agentId,
      directory,
    );
    if (err != null) {
      deps.toast.Show({ title: deps.t("toast.error"), description: err, variant: "error" });
      return;
    }
    if (typeof id === "string" && oldId != null) {
      const deleteErr = await Chat.deleteAutomation(deps, oldId);
      if (deleteErr != null) {
        await Chat.deleteAutomation(deps, id);
        deps.toast.Show({ title: deps.t("toast.error"), description: deleteErr, variant: "error" });
        return;
      }
    }
    if (typeof id === "string" && draft.paused) {
      await Chat.automationAction(deps, "pause", id);
    }
    if (typeof id === "string") {
      const meta = { ...(bot.routineMeta ?? {}) };
      if (oldId != null) {
        delete meta[oldId];
      }
      // The schedule and where it runs are read back by the editor and by the routine list; the record carries
      // them because a host may answer an automation without its action.
      meta[id] = {
        kind,
        time: schedule.time,
        weekday: schedule.weekday,
        value: schedule.value,
        runIn: draft.runIn,
      };
      deps.updateBot(bot.id, { routineMeta: meta });
      draft.id = id;
    }
    draft.open = false;
    deps.toast.Show({ title: deps.t("routines.saved"), variant: "success" });
    deps.changed.Fire();
  };
  return wide(
    "routineEditor",
    deps.t(draft.id != null ? "routines.edit" : "routines.new"),
    deps.t("routines.new.description"),
    ui.col({ gap: 8, w: "full" }, [
      ui.field({ key: "rname", editor: ed.routineName, w: "full", placeholder: deps.t("routines.name") }),
      multilineField(view, "rprompt", ed.routinePrompt, 90, deps.t("routines.prompt")),
      ui.row({ gap: 8, w: "full", align: "center", wrap: true }, scheduleControls),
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
          onPress: () => {
            draft.open = false;
            deps.changed.Fire();
          },
        }),
        ui.button({ text: deps.t("routines.save"), variant: "primary", onPress: save }),
      ]),
    ]),
  );
}

function routinesSection(view, bot, props, ed) {
  if (bot.sessionId == null) {
    return ui.settingsList({ title: deps.t("config.routines") }, [
      ui.settingsRow({ id: "noSession", title: deps.t("routines.noSession") }),
    ]);
  }
  const session = deps.sessions.Get(bot.sessionId);
  const directory = session != null ? session.directory : props.directory;
  const [automations, err] = Chat.automations(deps, directory, deps.changed.Version());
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
      if (runs > 0) {
        const last =
          typeof automation.lastRunAt === "number" ? deps.i18n.Date(automation.lastRunAt, "monthDayTime") : "";
        details.push(
          deps.t("routines.history", {
            count: runs,
            last,
            outcome: deps.t("outcome." + String(automation.lastOutcome ?? "fired")),
          }),
        );
      } else {
        details.push(deps.t("routines.neverRan"));
      }
      const prompt =
        typeof automation.action === "object" && automation.action !== null ? String(automation.action.prompt ?? "") : "";
      // The routine's header, its buttons and its last output are one child of the settings list, so
      // its hairlines fall between routines and never between a routine and its own name or buttons.
      const output = typeof automation.lastOutput === "string" && automation.lastOutput !== "";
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
              deps.changed.Fire();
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
              if (runIn === "subagent") {
                let runErr = null;
                try {
                  runErr = await Chat.automationAction(deps, "run", automation.id);
                } catch (e) {
                  runErr = e instanceof Error ? e.message : String(e);
                }
                if (runErr == null) {
                  deps.toast.Show({ title: deps.t("routines.ran", { name: String(automation.name ?? "") }), variant: "success" });
                  return;
                }
                // The host would not run it: say so, then fall back to the chat as before.
                deps.toast.Show({ title: deps.t("toast.error"), description: runErr, variant: "error" });
              }
              await deps.runRoutine(bot, String(automation.name ?? ""), routinePrompt(String(automation.name ?? ""), prompt, true));
            },
          }),
          ui.button({
            text: deps.t("routines.editButton"),
            variant: "ghost",
            onPress: () => {
              openDraft(bot, ed, automation);
            },
          }),
          confirmButton(view, "delete-" + automation.id, deps.t("routines.delete"), deps.t("confirm.remove"), "ghost", false, async () => {
            const deleteErr = await Chat.deleteAutomation(deps, automation.id);
            if (deleteErr != null) {
              deps.toast.Show({ title: deps.t("toast.error"), description: deleteErr, variant: "error" });
            }
            deps.changed.Fire();
          }),
        ]),
      ];
      if (output) {
        group.push(
          ui.text(Model.preview(automation.lastOutput, 160), {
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

// The green phone is an image, and a memo hit keeps the image node it was built with: built while the icon was still
// decoding, or after the host evicted it from its shared cache of data-URL images (the avatar stills fill it fast),
// the button showed only its label. So the icon is loaded here every render and the memo rebuilds until it has landed.
let callIconWait = 0;

function callButton(view, bot) {
  const label = deps.t("call.start", { name: bot.name });
  const busy = calling.has(bot.id);
  const icon = Avatar.loadStill(CALL_ICON);
  const iconKey = icon === null ? "src" : icon[1] ? "ready:" + String(icon[0]) : "wait" + String(callIconWait++);
  const iconNode = icon === null
    ? ui.image({ key: "call-img", src: CALL_ICON, w: 32, h: 32, label })
    : ui.image({ key: "call-img", image: icon[0], w: 32, h: 32, label });
  return view.Memo("call-btn:" + bot.id, label + "|" + busy + "|" + iconKey, () => ui.box({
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
  ]));
}

function conversation(view, bot) {
  // Read once, in render, so the row and the host's own session stay in step (Sessions.Get registers the dependency).
  const session = bot.sessionId != null ? deps.sessions.Get(bot.sessionId) : undefined;
  const [used, limit] = Chat.contextOf(deps, session);
  // The compaction status and settings are injected by init.js: reading them through guards keeps a host
  // without them on the previous panel instead of throwing during render.
  const status = typeof deps.contextStatus === "function" ? deps.contextStatus(bot) : undefined;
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
  if (
    status !== null &&
    typeof status === "object" &&
    typeof status.lastOkAt === "number" &&
    status.lastOkAt > 0
  ) {
    // Minutes since the last successful compaction, plus the running total: proof the fold is actually helping.
    const ago = Math.max(0, Math.floor((Date.now() / 1000 - status.lastOkAt) / 60));
    contextLine =
      contextLine + deps.t("routines.separator") + deps.t("config.compact.last", { ago, count: status.compactions ?? 0 });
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
        disabled: session == null,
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
    // is the description. Seconds are rounded up so a pending retry never reads as "in 0s".
    rows.push(
      ui.settingsRow({
        id: "compactFailed",
        title: deps.t("config.compact.failed", { count: status.failures ?? 0, error: status.lastError }),
        description:
          typeof status.nextTryAt === "number" && status.nextTryAt > Date.now() / 1000
            ? deps.t("config.compact.retryIn", {
                s: Math.max(0, Math.ceil(status.nextTryAt - Date.now() / 1000)),
              })
            : undefined,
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
  const sessionDir = session != null ? session.directory : "";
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
          title: deps.t("config.remove"),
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
const TABS = ["profile", "behavior", "memory", "routines", "team", "chat"];

// The call tab is last and only listed when init.js passed the optional call module (call/ loaded and answered).
function tabsFor() {
  return TABS;
}
let currentTab = "profile";

function render(view, bot, props) {
  deps.animVersion();
  const ed = editorsFor(bot);
  const tabs = [];
  for (const id of tabsFor()) {
    tabs.push(
      ui.button({
        key: id,
        text: deps.t("tab." + id),
        variant: currentTab === id ? "primary" : "ghost",
        size: "small",
        onPress: () => {
          currentTab = id;
          deps.changed.Fire();
        },
      }),
    );
  }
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
  } else if (currentTab === "memory") {
    sections.push(knowledgeSection(view, bot, ed));
    sections.push(memorySection(view, bot, ed));
  } else if (currentTab === "routines") {
    sections.push(routinesSection(view, bot, props, ed));
  } else if (currentTab === "team") {
    sections.push(...teamSection(view, bot));
  } else {
    sections.push(conversation(view, bot));
    sections.push(openWorkSection(view, bot, ed));
  }
  const body = ui.col({ grow: 1, scrollY: true, px: 16, py: 14, gap: 14 }, sections);
  return ui.col(ROOT, [
    header(view, bot),
    ui.row({ w: "full", px: 12, pb: 8, gap: 4, wrap: true }, tabs),
    ui.divider(),
    body,
  ]);
}

const P = {
  init,
  wide,
  flatten,
  swatches,
  materialChips,
  avatarGrid,
  multilineField,
  modelOptions: modelOptionsList,
  permissionOptions,
  render,
};

module.exports = P;
