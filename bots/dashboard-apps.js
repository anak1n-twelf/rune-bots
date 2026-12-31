// Free cards: a page the bot programs, in the app's own web engine. This half makes and closes those pages, hands them
// their values and theme, and hears what they say. dashboard-view.js puts them on their card.
//
// The bot's code runs in a sandboxed frame without an origin, inside a page of ours that alone can talk to the app. The
// policy of that page holds for the frame and for wherever it tries to go, so nothing leaves the card but through the
// hosts the user allowed for it.
const ui = require("@opencode/ui");
const M = require("./dashboard-model");
const Charts = require("./dashboard-charts");

const QUIET_S = 0.4; // a page that saves at every key is written once it rests
const TRIAL_S = 25; // the engine takes up to 17 seconds the first time, and a page well under one after that
const GONE_S = 2;
const MAX_ERRORS = 5;

const COLORS = {
  text: "text-base", strong: "text-strong", muted: "text-weak", faint: "text-weaker", surface: "surface-2", surface2: "surface-3",
  border: "border-weak", accent: "accent", good: "status-success", warn: "status-warning", bad: "status-danger",
};

/** What the page may do, with `hosts` the ones the user allowed. */
function policy(hosts) {
  const from = hosts.map((host) => " https://" + host).join("");
  return [
    "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "font-src data:" + from, "img-src data: blob:" + from, "media-src data: blob:" + from,
    "connect-src " + (from === "" ? "'none'" : from.trim()), "frame-src blob:", "form-action 'none'", "base-uri 'none'", "webrtc 'block'",
  ].join("; ");
}

// Inside the frame, before the bot's code: `card`, the theme's variables, and what went wrong.
const INNER = `(start => {
  const up = m => parent.postMessage(m, "*");
  const watchers = [];
  const say = value => { try { return value instanceof Error ? value.message : typeof value === "string" ? value : JSON.stringify(value); } catch { return String(value); } };
  const fail = text => up({ type: "error", text: String(text).slice(0, 400) });
  const run = fn => { try { fn(card); } catch (e) { fail(e && e.stack ? e.message + " " + (String(e.stack).split("\\n")[1] || "").trim() : e); } };
  const paint = theme => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(theme.colors)) root.style.setProperty("--" + name, value);
    root.style.colorScheme = theme.dark ? "dark" : "light";
  };
  // A frame inside this one would end the app's web engine.
  const create = document.createElement;
  document.createElement = function (name, ...more) {
    if (/^(iframe|frame|object|embed)$/i.test(name)) throw new Error("Frames do not work inside a card: " + name + ".");
    return create.call(this, name, ...more);
  };
  const card = {
    values: start.values, saved: start.saved, theme: start.theme,
    onChange(fn) { watchers.push(fn); run(fn); },
    save(value) { card.saved = value === undefined ? null : JSON.parse(JSON.stringify(value)); up({ type: "save", value: card.saved }); },
    ask(text) { up({ type: "ask", text: String(text) }); },
    open(url) { up({ type: "open", url: String(url) }); },
  };
  window.card = card;
  paint(start.theme);
  addEventListener("message", e => {
    if (e.source !== parent || !e.data) return;
    if (e.data.theme) { card.theme = e.data.theme; paint(card.theme); }
    if ("values" in e.data) card.values = e.data.values;
    watchers.forEach(run);
  });
  addEventListener("error", e => {
    if (e.target && e.target !== window) return; // a file that did not load says why as a violation, or shows
    fail(e.message + (e.lineno ? " (line " + Math.max(1, e.lineno - start.lines) + ")" : ""));
  }, true);
  addEventListener("unhandledrejection", e => fail(say(e.reason)));
  document.addEventListener("securitypolicyviolation", e => fail("Blocked: " + (e.blockedURI || e.violatedDirective) + " (" + e.effectiveDirective + "). Put scripts, styles and images inside the html; name in hosts the hosts it reads from."));
  const error = console.error;
  console.error = (...all) => { error(...all); fail(all.map(say).join(" ")); };
  addEventListener("click", e => {
    const link = e.target.closest && e.target.closest("a[href]");
    if (link && /^https?:/.test(link.href)) { e.preventDefault(); card.open(link.href); }
  });
  addEventListener("load", () => setTimeout(() => {
    const body = document.body, root = document.documentElement;
    up({ type: "loaded", empty: !body || (body.innerText.trim() === "" && !body.querySelector("canvas,svg,img,video")), w: root.scrollWidth, h: root.scrollHeight, vw: innerWidth, vh: innerHeight });
  }, 150));
})`;

const STYLE = "*{box-sizing:border-box}html,body{height:100%}body{margin:0;display:flow-root;font:13px/1.45 var(--font);color:var(--text);background:var(--bg);overflow:auto}"
  + "h1,h2,h3{color:var(--strong);margin:0 0 .5em;font-weight:600}h1{font-size:18px}h2{font-size:15px}h3{font-size:13px}a{color:var(--accent)}"
  + "button,input,select,textarea{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:7px;padding:5px 10px}button{cursor:pointer}button:hover{background:var(--surface2)}"
  + "::-webkit-scrollbar{width:8px;height:8px}::-webkit-scrollbar-thumb{background:var(--border);border-radius:4px}";

// Around the frame: ours. It passes on what the card says, and lets it write or open a link only right after a press.
const OUTER = `(() => {
  const INNER = __INNER__, STYLE = __STYLE__;
  let frame = null;
  // The app hears nothing from a page that is not on screen, so what matters is also left where it can ask for it.
  const said = window.cardSaid = [];
  const tell = m => {
    if (m.type !== "ready" || said.length === 0) said.push(m.type === "save" ? { type: "save" } : m);
    if (said.length > 40) said.shift();
    try { window.opencode && window.opencode.postMessage(m); } catch {}
  };
  const inline = value => JSON.stringify(value === undefined ? null : value).replace(/</g, "\\\\u003c").replace(/\\u2028/g, "\\\\u2028").replace(/\\u2029/g, "\\\\u2029");
  const beat = setInterval(() => frame === null && tell({ type: "ready" }), 200);
  tell({ type: "ready" });
  addEventListener("message", e => {
    const m = e.data;
    if (frame === null || e.source !== frame.contentWindow || m === null || typeof m !== "object") return;
    if ((m.type === "ask" || m.type === "open") && !(navigator.userActivation && navigator.userActivation.isActive)) {
      tell({ type: "error", text: "card." + m.type + " only works right after the user presses something in the card." });
      return;
    }
    tell(m);
  });
  addEventListener("opencode:message", e => {
    const m = e.detail;
    if (!m) return;
    if (m.type === "load") {
      clearInterval(beat);
      const next = document.createElement("iframe");
      next.setAttribute("sandbox", "allow-scripts allow-forms");
      const head = "<!doctype html><meta charset=utf-8><meta http-equiv=Content-Security-Policy content=\\"frame-src 'none'; child-src 'none'; object-src 'none'\\"><style>" + STYLE + "</style><script>" + INNER + "(";
      const start = { values: m.values, saved: m.saved, theme: m.theme, lines: 0 };
      start.lines = (head + inline(start)).split("\\n").length - 1;
      // A blob, not srcdoc: a sandboxed srcdoc inside an embed ends the app's whole web engine (seen on 158.0.7).
      const url = URL.createObjectURL(new Blob([head + inline(start) + ")<\\/script>" + m.html], { type: "text/html" }));
      next.onload = () => URL.revokeObjectURL(url);
      next.src = url;
      if (frame) frame.remove();
      said.length = 0;
      frame = next;
      document.body.append(next);
    } else if (frame) {
      frame.contentWindow.postMessage(m, "*");
    }
  });
})();`;

const literal = (text) => JSON.stringify(text).replace(/<\//g, "<\\/");
const page = (hosts) => "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"" + policy(hosts) + "\">"
  + "<style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style></head><body><script>"
  // Functions as replacements: the texts hold "$".
  + OUTER.replace("__INNER__", () => literal(INNER)).replace("__STYLE__", () => literal(STYLE)) + "</script></body></html>";

/**
 * @param {any} host { ctx, t, changed, disposed, theme, isDark, card(id), save(id, value), ask(id, text), open(url), log }
 */
module.exports = function createApps(host) {
  const live = new Map(); // card id -> its page
  const wanted = new Map(); // view -> the ids it last drew
  let embeds = null;
  let staged = 0; // when the chat last offered its place to the pages on trial
  try {
    embeds = host.ctx.GetService("Embeds");
  } catch {
    // Without web pages in this version the card says so.
  }
  const able = () => {
    try {
      return embeds !== null && embeds.Available() !== false;
    } catch {
      return false;
    }
  };
  const allowed = (card) => (card.data.hosts ?? []).filter((name) => (card.allowed ?? []).includes(name));

  function theme() {
    const color = (token) => {
      try {
        return host.theme.Resolve(token);
      } catch {
        return host.isDark() ? "#dddddd" : "#222222";
      }
    };
    const colors = Object.fromEntries(Object.entries(COLORS).map(([name, token]) => [name, color(token)]));
    colors.bg = color(host.isDark() ? "surface-1" : "bg-base");
    Charts.hues(host.isDark()).forEach((hue, i) => {
      colors["c" + String(i + 1)] = hue;
    });
    let font = "system-ui";
    try {
      font = JSON.stringify(host.theme.Font("sans")) + ", system-ui";
    } catch {
      // The system's.
    }
    return { dark: host.isDark(), colors: { ...colors, font: font + ", sans-serif" } };
  }

  const post = (item, message) => {
    try {
      embeds.PostMessage(item.embed, message);
    } catch (error) {
      host.log("dashboard card: " + String(error));
    }
  };

  function drop(id) {
    const item = live.get(id);
    if (item === undefined) {
      return;
    }
    keep(id, item);
    live.delete(id);
    item.closed = true;
    if (item.embed !== null) {
      try {
        embeds.Close(item.embed);
      } catch {
        // Closed already.
      }
    }
  }

  /** Writes what the page asked to keep, if it is still waiting. */
  function keep(id, item) {
    if (item.waiting) {
      item.waiting = false;
      host.save(id, item.saved);
    }
  }

  async function make(id, item, hosts) {
    let embed = null;
    try {
      embed = await embeds.CreateAsync({ html: page(hosts), title: host.card(id)?.title ?? "", backgroundColor: host.isDark() ? "surface-1" : "bg-base", width: 480, height: 360 });
    } catch (error) {
      host.log("dashboard card: " + String(error));
    }
    if (item.closed) {
      if (embed) {
        embeds.Close(embed);
      }
      return;
    }
    item.embed = embed || null;
    item.failed = item.embed === null;
    host.changed.Fire();
  }

  /** The page of a card, made if there is none and brought up to date with what the card holds now. */
  function get(card) {
    const hosts = allowed(card);
    let item = live.get(card.id);
    if (item !== undefined && item.hosts !== hosts.join(" ")) {
      drop(card.id);
      item = undefined;
    }
    if (item === undefined) {
      item = { id: card.id, trying: false, embed: null, hosts: hosts.join(" "), ready: false, loaded: null, failed: false, closed: false, html: null, updated: 0, look: "", errors: [], saved: undefined, waiting: false, asked: 0, opened: 0, sent: 0 };
      live.set(card.id, item);
      task.spawn(() => make(card.id, item, hosts));
    }
    sync(card, item);
    return item;
  }

  function sync(card, item) {
    if (!item.ready) {
      return;
    }
    const now = theme();
    const look = JSON.stringify(now);
    const values = card.data.values ?? null;
    if (item.html !== card.data.html) {
      item.html = card.data.html;
      item.errors = [];
      item.loaded = null;
      item.sent = Date.now();
      post(item, { type: "load", html: card.data.html, values, saved: item.saved === undefined ? card.saved ?? null : item.saved, theme: now });
    } else if (item.updated !== card.updated || item.look !== look) {
      item.errors = item.updated === card.updated ? item.errors : [];
      post(item, { type: "change", values, theme: now });
    }
    item.updated = card.updated;
    item.look = look;
  }

  function hear(embed, message) {
    const found = [...live.entries()].find(([, item]) => item.embed === embed);
    const m = M.plain(message);
    if (found === undefined || m === null || typeof m !== "object") {
      return;
    }
    const [id, item] = found;
    const card = host.card(id);
    if (card === undefined) {
      return;
    }
    if (m.type === "ready") {
      // Said until the page is given its card, and again if it was reloaded and holds nothing.
      if (item.ready && Date.now() - item.sent < 1000) {
        return;
      }
      item.ready = true;
      item.html = null;
      sync(card, item);
    } else if (m.type === "loaded") {
      item.loaded = m;
      host.changed.Fire();
    } else if (m.type === "error") {
      const text = String(m.text ?? "").slice(0, 400);
      // Not a mistake: the user has not allowed that host yet, and the card says so.
      if (text.startsWith("Blocked: ") && (card.data.hosts ?? []).some((name) => !(card.allowed ?? []).includes(name) && text.includes("//" + name + "/"))) {
        return;
      }
      if (item.errors.length < MAX_ERRORS && !item.errors.includes(text)) {
        item.errors.push(text);
        host.changed.Fire();
      }
    } else if (m.type === "save") {
      const long = JSON.stringify(m.value ?? null).length;
      if (long > M.MAX_SAVED) {
        hear(embed, { type: "error", text: "card.save: " + String(long) + " characters, the limit is " + String(M.MAX_SAVED) + "." });
        return;
      }
      item.saved = m.value ?? null;
      if (!item.waiting) {
        item.waiting = true;
        task.delay(QUIET_S, () => {
          if (!host.disposed()) {
            keep(id, item);
          }
        });
      }
    } else if (m.type === "ask") {
      const text = String(m.text ?? "").trim().slice(0, 4000);
      // One press, one message.
      if (text !== "" && Date.now() - item.asked > 1500) {
        item.asked = Date.now();
        host.ask(id, text);
      }
    } else if (m.type === "open" && /^https?:\/\/\S+$/.test(String(m.url)) && Date.now() - item.opened > 1500) {
      item.opened = Date.now();
      host.open(String(m.url));
    }
  }

  /** Asks a page what it said: one that is not on screen runs, but nobody brings its messages. */
  async function listen(item) {
    if (item.embed === null) {
      return;
    }
    try {
      // A page that is busy or went astray answers late or never.
      const answer = await Promise.race([embeds.EvalAsync(item.embed, "JSON.stringify(window.cardSaid ?? [])"), task.wait(1).then(() => "[]")]);
      const said = M.plain(JSON.parse(answer));
      for (const message of Array.isArray(said) ? said : []) {
        if (["ready", "loaded", "error"].includes(message.type)) {
          hear(item.embed, message);
        }
      }
    } catch {
      // Not loaded yet.
    }
  }

  if (embeds !== null) {
    try {
      embeds.Message.Connect(hear);
      embeds.Changed.Connect((embed) => {
        const found = [...live.entries()].find(([, item]) => item.embed === embed);
        if (found !== undefined && ["error", "closed", "unavailable"].includes(embeds.State(embed).status)) {
          found[1].failed = true;
          host.changed.Fire();
        }
      });
    } catch (error) {
      host.log("dashboard card: " + String(error));
      embeds = null; // a page nobody hears would stay blank
    }
  }

  const inUse = (id) => [...wanted.values()].some((ids) => ids.has(id));

  return {
    able, get, page,
    allowed: (card) => allowed(card).length === (card.data.hosts ?? []).length,
    errors: (id) => live.get(id)?.errors ?? [],
    version(card) {
      const item = live.get(card.id);
      return [able() ? 1 : 0, (card.allowed ?? []).join(" "), item === undefined ? "" : [item.embed, item.failed ? 1 : 0, item.errors.length].join(":")].join("/");
    },
    /** A view drew these. The pages no view shows are closed a moment later; what they saved is kept. */
    shown(view, ids) {
      wanted.set(view, new Set(ids));
      if ([...live.keys()].some((id) => !inUse(id))) {
        task.delay(GONE_S, () => {
          for (const [id, item] of [...live.entries()]) {
            if (!inUse(id) && !item.trying) {
              drop(id);
            }
          }
        });
      }
    },
    has: (view, id) => wanted.get(view)?.has(id) === true,
    reload(id) {
      drop(id);
      host.changed.Fire();
    },
    /** Runs a card that was just written and says what went wrong, for the bot that wrote it. */
    async trial(id) {
      const card = host.card(id);
      if (card === undefined) {
        return "";
      }
      if (!able()) {
        return "this OpenCode cannot show web pages, so the user sees a notice instead of the card";
      }
      const item = get(card);
      item.trying = true;
      staged = 0;
      host.changed.Fire();
      const until = Date.now() + TRIAL_S * 1000;
      // With neither a chat nor the page on screen there is nowhere to run it: no use waiting.
      const nowhere = Date.now() + 3000;
      while (Date.now() < until && (host.onScreen(id) || staged > 0 || Date.now() < nowhere) && !item.failed && !item.closed && (item.loaded === null || item.html !== host.card(id)?.data.html)) {
        await listen(item);
        await task.wait(0.15);
      }
      if (item.loaded !== null) {
        await task.wait(0.6); // what fails right after it loads
        await listen(item);
      }
      item.trying = false;
      host.changed.Fire();
      const said = [];
      if (item.errors.length > 0) {
        said.push("ERRORS while running: " + item.errors.join(" | "));
      }
      if (item.loaded?.empty === true) {
        said.push("the page is empty after loading");
      } else if (item.loaded === null) {
        said.push("not run yet; read the card later to see its errors");
      } else if (item.errors.length === 0) {
        said.push("ran without errors");
      }
      if (!this.allowed(card)) {
        said.push("the user has to press Allow on the card before it reads from " + card.data.hosts.join(", "));
      }
      if (!inUse(id)) {
        drop(id);
      }
      return said.join("; ");
    },
    /** The pages on trial that no page of cards shows: a web page only starts once it is drawn, if only behind one point. */
    stage() {
      const waiting = [...live.values()].filter((item) => item.trying && item.embed !== null && !host.onScreen(item.id));
      staged = Date.now();
      return waiting.length === 0 ? undefined : ui.box({ key: "stage", w: 1, h: 1, clip: true, opacity: 0 }, waiting.map((item) => ui.embed({ key: item.embed, embed: item.embed, w: 480, h: 360, pin: { left: 0, top: 0 } })));
    },
    drop,
  };
};
