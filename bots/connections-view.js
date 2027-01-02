// Connections on screen: a bot's tab lists what is already signed in and what that bot may do with it; the gallery (a
// dialog) is where services are found and connected.
const ui = require("@opencode/ui");
const Fields = require("./fields");
const Connections = require("./connections");
const Logos = require("./connections-logos");
const Sprite = require("./sprite");

const NOTE = { size: 12, color: "text-weak", wrap: true };
// How many of a group the gallery shows before "View all".
const PER_GROUP = 6;

// The gallery's state. It is one dialog, opened for one bot.
let search = null;
let group = "all";
let botId = null;
// The service whose vendor's app keys are being typed.
let form = null;

function logo(service, size) {
  const data = Logos[service.id];
  let picture = ui.text(service.label.slice(0, 1), { key: "letter", size: 15, weight: "semibold", color: "#444444" });
  if (data !== undefined) {
    const src = "data:image/png;base64," + data;
    const image = Sprite.still(src);
    const box = { key: "logo", w: size, h: size };
    picture = image === null ? ui.image({ ...box, src }) : ui.image({ ...box, image });
  }
  // White in both themes: the logos are drawn for it.
  return ui.box({ key: "tile", w: size, h: size, radius: Math.round(size / 4), clip: true, fill: "#FFFFFF", border: "border-weak", align: "center", justify: "center", shrink: false }, [picture]);
}

// `help`: the whole text as a tooltip, for an error that does not fit on the line.
function words(service, main, size, help) {
  return ui.col({ key: "words", grow: 1, minW: 0, gap: 1, help }, [
    ui.text(service.label, { key: "name", size: 13, weight: "medium", color: "text-strong", noWrap: true, truncate: true }),
    ui.text(main, { key: "about", size, color: "text-weak", noWrap: true, truncate: true }),
  ]);
}

const small = (key, text, onPress, variant) => ui.button({ key, text, size: "small", variant, onPress });

// The gallery's rounded buttons and chips. `about`: what it acts on, said by a screen reader after the label.
function pill(key, label, on, onPress, about) {
  return ui.box({
    key, h: 28, px: 12, radius: 14, align: "center", justify: "center", shrink: false,
    fill: on ? "text-strong" : "surface-2", hover: on ? "text-strong" : "surface-3", role: "button", focusable: true, label: about != null ? label + " " + about : label, onPress,
  }, [ui.text(label, { key: "label", size: 12, weight: "medium", color: on ? "bg-base" : "text-strong", noWrap: true })]);
}

// The sign-in of a bot on another machine ends on a page this computer cannot open: its address goes here.
function pasteForm(deps, service, field, inGallery) {
  const { t, connections } = deps;
  const sending = connections.stateOf(service.id).sending === true;
  return ui.col({ key: "paste-" + service.id, w: "full", gap: 12, ...(inGallery ? { px: 16, pt: 16, pb: 20 } : { py: 10 }) }, [
    ui.row({ key: "head", w: "full", gap: 12, align: "center" }, [logo(service, 40), words(service, t("connections.status.browser"), 12)]),
    ui.col({ key: "steps", w: "full", gap: 4 }, [1, 2, 3].map((step) =>
      ui.text(t("connections.paste.step" + step, { name: service.label }), { ...NOTE, key: "step" + step, size: 13, color: "text-base" }))),
    ui.field({ key: "redirect", editor: field, w: "full", label: t("connections.paste.label"), placeholder: "http://127.0.0.1…/callback?code=…" }),
    ui.row({ key: "actions", w: "full", gap: 6, justify: "end" }, [
      small("paste-cancel", t("connections.cancel"), () => {
        field.SetText("");
        connections.cancel(service.id);
      }, "ghost"),
      small("paste-finish", t(sending ? "connections.paste.sending" : "connections.paste.finish"), async () => {
        if (await connections.finish(service.id, field.Text())) {
          field.SetText("");
        }
      }, "primary"),
    ]),
  ]);
}

const pasting = (connections) => Connections.CATALOG.find((service) => connections.stateOf(service.id).paste === true);

// The bot's tab -------------------------------------------------------------------------------------------------------

/** @param {any} deps @param {any} bot @param {any} ed the panel's text fields of this bot */
function section(deps, bot, ed) {
  const { t, connections } = deps;
  if (!connections.available()) {
    return [ui.text(t("connections.remote"), NOTE)];
  }
  const open = ui.button({ key: "open-gallery", icon: "plus", text: t("connections.open"), size: "small", onPress: () => openGallery(deps, bot.id) });
  const services = Connections.CATALOG.filter((service) => connections.stateOf(service.id).status !== "none");
  if (services.length === 0) {
    return [ui.text(t("connections.empty"), NOTE), ui.row({ key: "open-row" }, [open])];
  }
  const waiting = pasting(connections);
  return [
    ui.row({ key: "head", w: "full", justify: "between", align: "center" }, [
      ui.text(t("connections.title"), { key: "title", size: 13, weight: "medium", color: "text-strong" }),
      open,
    ]),
    ...(waiting != null ? [pasteForm(deps, waiting, ed.redirect, false)] : []),
    ui.settingsList({}, services.map((service) => connectedRow(deps, bot, service, ed))),
    ui.text(t(connections.remote() ? "connections.note.remote" : "connections.note"), { ...NOTE, key: "note" }),
    services.some((service) => Connections.level(bot, service.id) === "ask") ? ui.text(t("connections.note.ask"), { ...NOTE, key: "note-ask" }) : null,
  ].filter((node) => node != null);
}

// The name, and under it what this bot may do: the same shape at any width, with the way out at the right.
function connectedRow(deps, bot, service, ed) {
  const { t, connections } = deps;
  const state = connections.stateOf(service.id);
  const waiting = state.status === "starting" || state.status === "browser";
  const lines = [ui.text(service.label, { key: "name", size: 13, weight: "medium", color: "text-strong", noWrap: true, truncate: true })];
  if (state.status !== "ready") {
    lines.push(ui.text(statusText(t, service, state), { key: "status", ...NOTE }));
  }
  if (state.status === "ready" || state.status === "loading") {
    // Pulled left by the select's own padding, so its text lines up with the name.
    lines.push(ui.row({ key: "level", ml: -8, minW: 0 }, [ui.select({
      key: "level-" + service.id,
      shrink: true,
      minW: 0,
      label: service.label,
      value: Connections.level(bot, service.id),
      // A read-only bot cannot be given more than reading.
      options: (bot.permission === "readonly" ? ["off", "read"] : Connections.LEVELS).map((id) => ({ value: id, label: t("connections.level." + id) })),
      onChange: (event) => connections.setLevel(bot, service.id, event.value ?? "off"),
    })]));
  } else if (!waiting) {
    lines.push(ui.row({ key: "again", pt: 4, gap: 6 }, [
      small("connect-" + service.id, t("connections.again"), () => connect(deps, service, bot.id, ed, false)),
      connections.hasKeys(service.client) ? small("keys-" + service.id, t("connections.client.keys"), () => openGallery(deps, bot.id, service), "ghost") : null,
    ]));
  }
  const label = t("connections.disconnect") + " " + service.label;
  return ui.row({ key: "connection-" + service.id, w: "full", gap: 12, py: 10, align: "center" }, [
    logo(service, 36),
    ui.col({ key: "text", grow: 1, w: 0, minW: 0, gap: 1 }, lines),
    waiting
      ? small("cancel-" + service.id, t("connections.cancel"), () => connections.cancel(service.id), "ghost")
      : ui.iconButton({ key: "disconnect-" + service.id, icon: "close-small", label, help: label, variant: "ghost", size: "small", onPress: () => disconnect(deps, service) }),
  ]);
}

// It signs out for every bot, not just this one, so it asks first.
async function disconnect(deps, service) {
  const { t, connections } = deps;
  const sure = await deps.ctx.GetService("Dialog").ConfirmAsync({
    title: t("connections.disconnect.title", { name: service.label }),
    body: t("connections.disconnect.body"),
    destructive: true,
    confirmLabel: t("connections.disconnect"),
    cancelLabel: t("connections.cancel"),
  });
  if (sure !== true || (await connections.disconnect(service.id)) !== "unlisted") {
    return;
  }
  // OpenCode does not list it, so its session cannot be closed from here.
  const force = await deps.ctx.GetService("Dialog").ConfirmAsync({
    title: t("connections.unlisted.title", { name: service.label }),
    body: t("connections.unlisted.body"),
    confirmLabel: t("connections.unlisted.confirm"),
    cancelLabel: t("connections.cancel"),
  });
  if (force === true) {
    await connections.disconnect(service.id, true);
  }
}

function statusText(t, service, state) {
  if (state.status === "none" || state.status === "ready") {
    return t("connections.about." + service.id);
  }
  return t("connections.status." + state.status) + (state.status === "failed" && state.error ? " " + state.error : "");
}

// The gallery ---------------------------------------------------------------------------------------------------------

function openGallery(deps, id, service) {
  botId = id;
  group = "all";
  form = service ?? null;
  editor(deps).SetText("");
  deps.ctx.GetService("Dialog").Open("connect");
}

function editor(deps) {
  if (search === null) {
    search = Fields.create(deps.ctx, "");
  }
  return search;
}

// However it ends, the address pasted for it is not kept in the fields.
async function signIn(deps, service, id, ed, fresh) {
  try {
    return await deps.connections.connect(service.id, id, fresh);
  } finally {
    ed.redirect.SetText("");
    ed.redirectHere.SetText("");
  }
}

async function connect(deps, service, id, ed, inGallery) {
  const done = await signIn(deps, service, id, ed, false);
  if (done !== "client") {
    return;
  }
  // The vendor's app keys are missing: the form lives in the gallery, wherever the press came from.
  if (inGallery) {
    form = service;
    deps.changed.Fire();
  } else {
    openGallery(deps, id, service);
  }
}

/** @param {any} deps @param {any} view @param {(bot: any) => any} editorsFor the panel's text fields of a bot */
function gallery(deps, view, editorsFor) {
  const bot = deps.getBots()[botId];
  if (bot == null) {
    return undefined;
  }
  const field = editor(deps);
  const ed = editorsFor(bot);
  const text = (one) => (typeof one.Version === "function" ? one.Version() : one.Text());
  const waiting = pasting(deps.connections);
  const version = [deps.version(), group, waiting?.id, form?.id, bot.id, text(field), text(ed.clientId), text(ed.clientSecret), text(ed.redirectHere)].join("|");
  return Sprite.memo(view, "connections:gallery", version, () =>
    ui.col({ key: "connect", w: "full", h: "full", minH: 0 }, [
      ui.dialogHeader({ key: "header", pb: 0, title: deps.t("connections.open"), description: deps.t("connections.for", { name: bot.name }) }),
      waiting != null ? pasteForm(deps, waiting, ed.redirectHere, true) : form !== null ? clientForm(deps, bot, ed, form) : galleryBody(deps, bot, field, ed),
    ]));
}

function galleryBody(deps, bot, field, ed) {
  const { t } = deps;
  const query = field.Text().trim().toLowerCase();
  const inGroup = (id) => Connections.GROUPS[id].map(Connections.byId);
  const list = [];
  if (query !== "") {
    // Typing searches everything, whatever group was open.
    const found = Connections.CATALOG.filter((service) => (service.label + " " + t("connections.about." + service.id)).toLowerCase().includes(query));
    list.push(found.length > 0 ? cards(deps, bot, found, ed) : ui.text(t("connections.noMatch"), { key: "none", ...NOTE }));
  } else if (group !== "all") {
    list.push(cards(deps, bot, inGroup(group), ed));
  } else {
    for (const id of Object.keys(Connections.GROUPS)) {
      const services = inGroup(id);
      const more = services.length > PER_GROUP;
      list.push(
        ui.col({ key: "group-" + id, w: "full", gap: 8 }, [
          ui.row({ key: "head", w: "full", justify: "between", align: "center", minH: 24 }, [
            ui.text(t("connections.group." + id), { key: "title", size: 14, weight: "medium", color: "text-strong" }),
            more ? small("all-" + id, t("connections.viewAll"), () => show(deps, id), "ghost") : null,
          ]),
          cards(deps, bot, services.slice(0, PER_GROUP), ed),
        ]),
      );
    }
  }
  return ui.col({ key: "gallery", w: "full", grow: 1, minH: 0, gap: 16, px: 16, pt: 10 }, [
    ui.field({ key: "query", editor: field, w: "full", placeholder: t("connections.search") }),
    ui.row({ key: "groups", w: "full", gap: 6, wrap: true }, ["all", ...Object.keys(Connections.GROUPS)].map((id) =>
      pill("chip-" + id, t(id === "all" ? "connections.all" : "connections.group." + id), query === "" && group === id, () => show(deps, id)))),
    ui.col({ key: "list:" + group, w: "full", grow: 1, minH: 0, scrollY: true, gap: 20, pt: 4, pr: 4, pb: 20 }, list),
  ]);
}

function show(deps, id) {
  group = id;
  editor(deps).SetText("");
  deps.changed.Fire();
}

function cards(deps, bot, services, ed) {
  const rows = [];
  for (let i = 0; i < services.length; i += 2) {
    const pair = [services[i], services[i + 1]].map((service, side) =>
      service != null ? card(deps, bot, service, ed) : ui.box({ key: "gap" + side, grow: 1, w: 0, minW: 0 }));
    rows.push(ui.row({ key: "row-" + services[i].id, w: "full", gap: 24, align: "center" }, pair));
  }
  return ui.col({ key: "cards", w: "full", gap: 6 }, rows);
}

function card(deps, bot, service, ed) {
  const { t, connections } = deps;
  const state = connections.stateOf(service.id);
  let action;
  if (state.status === "starting" || state.status === "browser") {
    action = small("cancel-" + service.id, t("connections.cancel"), () => connections.cancel(service.id), "ghost");
  } else if (state.status === "loading") {
    action = null;
  } else if (state.status === "ready") {
    // Signed in once is signed in for all; this bot still needs to be given it.
    action = Connections.level(bot, service.id) !== "off"
      ? ui.text(t("connections.connected"), { key: "on-" + service.id, size: 12, color: "text-weak", noWrap: true })
      : pill("use-" + service.id, t("connections.use"), false, () => connections.setLevel(bot, service.id, bot.permission === "readonly" ? "read" : "ask"), service.label);
  } else {
    action = pill("connect-" + service.id, t(state.status === "none" ? "connections.connect" : "connections.again"), false, () => connect(deps, service, bot.id, ed, true), service.label);
  }
  const waiting = state.status === "starting" || state.status === "browser";
  return ui.row({ key: "card-" + service.id, grow: 1, w: 0, minW: 0, h: 56, gap: 12, align: "center" }, [
    logo(service, 40),
    words(service, statusText(t, service, state), 12, state.status === "failed" ? statusText(t, service, state) : undefined),
    ui.row({ key: "action", shrink: false, gap: 4, align: "center" }, [
      !waiting && connections.hasKeys(service.client) ? small("keys-" + service.id, t("connections.client.keys"), () => {
        form = service;
        deps.changed.Fire();
      }, "ghost") : null,
      action,
    ]),
  ]);
}

// Google, Slack and GitHub only accept an app the user registers. The button opens the page with what can be filled in
// already filled in; the two keys it gives back go here once.
function clientForm(deps, bot, ed, service) {
  const { t, connections } = deps;
  const kind = service.client;
  const close = () => {
    ed.clientId.SetText("");
    ed.clientSecret.SetText("");
    form = null;
    deps.changed.Fire();
  };
  const saved = connections.hasKeys(kind);
  return ui.col({ key: "client-" + service.id, w: "full", gap: 14, px: 16, pt: 16, pb: 20 }, [
    ui.row({ key: "head", w: "full", gap: 12, align: "center" }, [logo(service, 40), words(service, t("connections.about." + service.id), 12)]),
    ui.text(t("connections.client.steps." + kind), { ...NOTE, size: 13, color: "text-base" }),
    ui.row({ key: "open", justify: "start" }, [small("setup-" + kind, t("connections.client.open." + kind), () => connections.setup(kind))]),
    saved ? ui.text(t("connections.client.saved"), { key: "saved", ...NOTE }) : null,
    ui.field({ key: "clientId", editor: ed.clientId, w: "full", label: t("connections.client.id"), placeholder: t("connections.client.id") }),
    ui.field({ key: "clientSecret", editor: ed.clientSecret, w: "full", secure: true, label: t("connections.client.secret"), placeholder: t("connections.client.secret") }),
    ui.row({ key: "actions", w: "full", gap: 6, justify: "end" }, [
      saved && !connections.keysInUse(kind) ? small("clear", t("connections.client.clear"), async () => {
        if (await connections.clearClient(kind)) {
          close();
        }
      }, "ghost") : null,
      small("close", t("connections.back"), close, "ghost"),
      small("save", t("connections.client.save"), async () => {
        // The keys are shared: the others cannot renew their access with keys they did not sign in with.
        const others = connections.keyUsers(kind).filter((one) => one.id !== service.id);
        if (others.length > 0 && (await deps.ctx.GetService("Dialog").ConfirmAsync({
          title: t("connections.client.replace.title"),
          body: t("connections.client.replace.body", { names: others.map((one) => one.label).join(", "), name: service.label }),
          confirmLabel: t("connections.client.save"),
          cancelLabel: t("connections.cancel"),
        })) !== true) {
          return;
        }
        if (await connections.saveClient(kind, ed.clientId.Text(), ed.clientSecret.Text())) {
          close();
          await signIn(deps, service, bot.id, ed, true);
        }
      }, "primary"),
    ]),
  ]);
}

module.exports = { section, gallery };
