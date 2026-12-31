// node --test bots/test/layouts.test.js
// The sidebar layouts of faces (view.js): what every one of them keeps, with and without names, at any size.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, openWindow, bot, find } = require("./support/host");

const FACES = ["awake", "pile", "starters", "recent", "grid", "teams", "spotlight", "orbit", "dock"];
const LISTS = ["chats", "names", "status"];
const fleetOf = (n, more = {}) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["b" + i, bot("b" + i, { createdAt: i + 1, ...more["b" + i] })]));
const open = (layout, bots, prefs, more = {}) => openWindow({
  bots,
  sessions: Object.fromEntries(Object.values(bots).map((b) => [b.sessionId, { id: b.sessionId, status: more.waiting === b.id ? "waiting-question" : undefined }])),
  prefs: { sidebarLayout: layout, sidebarSize: "medium", mainBot: "b0", ...prefs },
  route: more.route,
});
const texts = (tree) => find(tree, (n) => n.type === "text").map((n) => n.text);
const labelled = (tree, id) => find(tree, (n) => typeof n.props.onPress === "function" && String(n.props.label ?? "").split(",")[0] === id.toUpperCase());
const press = (tree, key) => find(tree, (n) => n.props.key === key && typeof n.props.onPress === "function")[0].props.onPress({ kind: "press" });

for (const layout of LISTS) {
  test(layout + ": a waiting bot is in the list however many there are", async () => {
    const h = await open(layout, fleetOf(30), {}, { waiting: "b29" });
    assert.equal(labelled(h.render("slot", "bots", {}), "b29").length, 1);
    h.dispose();
  });
}

for (const layout of FACES) {
  for (const names of [true, false]) {
    for (const size of ["small", "medium", "large"]) {
      const title = [layout, names ? "names" : "no names", size].join(", ");
      test(title + ": one way into All bots, and a waiting bot is in sight and marked however many there are", async () => {
        for (const n of [1, 3, 30]) {
          const last = "b" + String(n - 1);
          const h = await open(layout, fleetOf(n), { sidebarSize: size, sidebarNames: { [layout]: names } }, { waiting: last });
          const tree = h.render("slot", "bots", {});
          assert.equal(find(tree, (node) => node.props.key === "all").length, 1);
          assert.ok(labelled(tree, last).length > 0, "the waiting bot opens from the sidebar");
          const area = find(tree, (node) => node.props.key === "needs-area")[0];
          assert.deepEqual([labelled(area, last).length, find(area, (node) => node.props.key === "needs").length], [1, 1], "listed first, with its mark");
          h.dispose();
        }
      });
    }
  }

  test(layout + ": a pinned bot stays in sight, and Settings previews it with nothing to press", async () => {
    const h = await open(layout, fleetOf(30, { b29: { pinned: true } }));
    assert.ok(labelled(h.render("slot", "bots", {}), "b29").length > 0);
    const preview = find(h.render("settings", "bots", { target: "layout" }), (n) => n.props.key === "preview" && n.type === "col")[0];
    assert.equal(find(preview, (n) => typeof n.props.onPress === "function").length, 0);
    h.dispose();
  });

  test(layout + ": the names switch changes this layout and no other", async () => {
    const h = await open(layout, fleetOf(4), { sidebarNames: { other: true } });
    const toggle = find(h.render("settings", "bots", { target: "layout" }), (n) => n.type === "switch" && n.props.key === "names")[0];
    const shows = () => texts(h.render("slot", "bots", {})).some((text) => text === "B0" || text.includes('"name":"B0"'));
    assert.equal(shows(), toggle.props.checked);
    toggle.props.onChange({ checked: !toggle.props.checked });
    assert.equal(shows(), !toggle.props.checked);
    assert.deepEqual(h.store("prefs").sidebarNames, { other: true, [layout]: !toggle.props.checked });
    h.dispose();
  });
}

test("the lists always show names, so they offer no switch", async () => {
  for (const layout of LISTS) {
    const h = await open(layout, fleetOf(2));
    assert.equal(find(h.render("settings", "bots", { target: "layout" }), (n) => n.props.key === "names").length, 0);
    h.dispose();
  }
});

test("a saved 'cards' layout is the grid with names, until its switch is turned off", async () => {
  const h = await open("cards", fleetOf(3));
  assert.ok(texts(h.render("slot", "bots", {})).includes("B1"));
  const settings = h.render("settings", "bots", { target: "layout" });
  assert.equal(find(settings, (n) => n.type === "select" && n.props.key === "layout")[0].props.value, "grid");
  find(settings, (n) => n.type === "switch" && n.props.key === "names")[0].props.onChange({ checked: false });
  assert.ok(!texts(h.render("slot", "bots", {})).includes("B1"));
  h.dispose();
});

test("teams: the chevron lists the squad with names and gathers it again", async () => {
  const h = await open("teams", fleetOf(4, { b3: { leader: "b1" } }));
  const names = () => texts(h.render("slot", "bots", {}));
  assert.ok(!names().includes("B2"));
  press(h.render("slot", "bots", {}), "toggle");
  assert.ok(names().includes("B2"));
  assert.ok(!names().includes("B3"), "the other team stays closed");
  press(h.render("slot", "bots", {}), "toggle");
  assert.ok(!names().includes("B2"));
  h.dispose();
});

const said = (id, type, text) => ({ id, type, text, time: { created: 1.8e12, completed: 1.8e12 } });
for (const layout of ["awake", "pile"]) {
  test(layout + ": a new message shows in a bubble over its bot until its chat is opened", async () => {
    const bots = fleetOf(6, { b1: { pinned: true }, b2: { pinned: true } });
    const h = await openWindow({
      bots,
      sessions: Object.fromEntries(Object.values(bots).map((b) => [b.sessionId, { id: b.sessionId, messagesVersion: 1 }])),
      prefs: { sidebarLayout: layout, sidebarSize: "medium", mainBot: "b0" },
      messages: { ses_b1: [said("m1", "user", "Hola"), said("m2", "assistant", "Listo")] },
    });
    const bubble = () => find(h.render("slot", "bots", {}), (n) => n.props.key === "bubble");
    await h.run(3.5);
    assert.equal(bubble().length, 0, "what was there at start is not news");
    h.messages.ses_b1.push(said("m3", "assistant", "Otra cosa"));
    h.sessions.ses_b1.messagesVersion = 2;
    await h.run(7); // two reviews: with several bots the first may still be reading the others
    assert.equal(bubble()[0].props.label, "B1, Otra cosa");
    assert.deepEqual(texts(bubble()[0]), ["Otra cosa"]);
    h.messages.ses_b1.push(said("m4", "assistant", "¡Hola, Alain! 👋 Todo en orden"));
    h.sessions.ses_b1.messagesVersion = 3;
    await h.run(7);
    assert.deepEqual(texts(bubble()[0]), ["¡Hola…"], "only its first words: the whole message does not fit");
    assert.ok(bubble()[0].props.help.includes("Todo en orden"), "the tooltip has the rest");
    h.route = { kind: "session", sessionId: "ses_b1" };
    assert.equal(bubble().length, 0);
    h.dispose();
  });
}

test("pile: it opens as a compact list with names, and closes again", async () => {
  const h = await open("pile", fleetOf(8));
  const tree = () => h.render("slot", "bots", {});
  assert.equal(labelled(tree(), "b7").length, 0);
  assert.ok(texts(tree()).includes("+7"));
  press(tree(), "toggle");
  assert.equal(labelled(tree(), "b7").length, 1);
  assert.ok(texts(tree()).includes("B7"));
  press(tree(), "toggle");
  assert.equal(labelled(tree(), "b7").length, 0);
  h.dispose();
});

const bigKeys = (tree) => find(tree, (n) => String(n.props.key).startsWith("big")).flatMap((row) => find(row, (n) => n.props.role === "button" && n.props.key !== "bubble")).map((n) => n.props.label);
const keyed = (tree, key) => find(tree, (n) => n.props.key === key);
const writing = async (layout, prefs, ids) => {
  const bots = fleetOf(8, { b1: { pinned: true }, b2: { pinned: true } });
  const h = await openWindow({
    bots,
    sessions: Object.fromEntries(Object.values(bots).map((b) => [b.sessionId, { id: b.sessionId, messagesVersion: 1 }])),
    prefs: { sidebarLayout: layout, sidebarSize: "medium", mainBot: "b0", ...prefs },
    messages: Object.fromEntries(ids.map((id) => ["ses_" + id, [said(id + "a", "assistant", "Listo")]])),
  });
  await h.run(21);
  ids.forEach((id, i) => {
    h.messages["ses_" + id].push({ ...said(id + "b", "assistant", "Hola " + id), time: { created: 1.8e12 + 1 + i, completed: 1.8e12 + 1 + i } });
    h.sessions["ses_" + id].messagesVersion = 2;
  });
  await h.run(21);
  return h;
};

test("a bot that needs you is in the list on top and not below, except where the layout is built around it", async () => {
  for (const layout of [...LISTS, ...FACES]) {
    const h = await open(layout, fleetOf(8), {}, { waiting: "b0" });
    const tree = h.render("slot", "bots", {});
    assert.ok(texts(keyed(tree, "needs-area")[0]).some((text) => text.includes("needsYou") || text === "Needs you"), layout);
    assert.equal(labelled(tree, "b0").length, ["starters", "recent", "teams", "orbit"].includes(layout) ? 2 : 1, layout);
    h.dispose();
  }
});

test("awake: every small bot that writes comes up with its own bubble until it is read", async () => {
  const h = await writing("awake", {}, ["b6", "b7"]);
  const tree = () => h.render("slot", "bots", {});
  const says = () => keyed(tree(), "bubble").map((n) => n.props.label);
  assert.deepEqual(bigKeys(tree()), ["B0", "B1", "B2", "B7", "B6"]);
  assert.deepEqual(says(), ["B7, Hola b7", "B6, Hola b6"]);
  h.route = { kind: "session", sessionId: "ses_b7" };
  tree();
  h.route = null;
  assert.deepEqual(says(), ["B6, Hola b6"]);
  h.dispose();
});

test("pile: who writes stays in the pile, the newest in front with its bubble; open, each has its own", async () => {
  const h = await writing("pile", {}, ["b6", "b7"]);
  const tree = () => h.render("slot", "bots", {});
  assert.deepEqual(bigKeys(tree()), ["B0", "B1", "B2"]);
  assert.deepEqual(keyed(tree(), "bubble").map((n) => n.props.label), ["B7, Hola b7"]);
  assert.equal(keyed(tree(), "news").length, 1);
  press(tree(), "toggle");
  assert.equal(keyed(tree(), "bubble").length, 2);
  press(tree(), "toggle");
  h.dispose();
});

test("new messages: every layout shows them on their bot, as words, as an icon or not at all", async () => {
  for (const layout of [...LISTS, ...FACES].filter((id) => id !== "chats")) {
    for (const names of [true, false]) {
      const h = await writing(layout, { sidebarNames: { [layout]: names } }, ["b1", "b0"]);
      const count = () => ["bubble", "news"].map((key) => keyed(h.render("slot", "bots", {}), key).length);
      const [bubbles, icons] = count();
      assert.equal(bubbles + icons, 2, layout + " words");
      h.dispose();
      for (const [mode, expected] of [["icon", [0, 2]], ["off", [0, 0]]]) {
        const other = await writing(layout, { sidebarNews: mode, sidebarNames: { [layout]: names } }, ["b1", "b0"]);
        const tree = other.render("slot", "bots", {});
        assert.deepEqual(["bubble", "news"].map((key) => keyed(tree, key).length), expected, layout + " " + mode);
        // Rune draws a folder for an icon it does not have.
        assert.ok(keyed(tree, "news").every((n) => n.children[0].props.name === "speech-bubble" || JSON.stringify(n.children[0]).includes("speech-bubble")));
        other.dispose();
      }
    }
  }
});

test("pile: only the main bot and the pinned ones are big, whoever was used last", async () => {
  const h = await open("pile", fleetOf(8, { b1: { pinned: true } }), { recent: ["b5", "b0"] });
  assert.deepEqual(bigKeys(h.render("slot", "bots", {})), ["B0", "B1"]);
  h.dispose();
});

test("the switch fills the free big places with the last bots used, for its layout only", async () => {
  for (const [layout, on] of [["awake", true], ["pile", false]]) {
    const h = await open(layout, fleetOf(8, { b1: { pinned: true } }), { recent: ["b5"], sidebarFill: { other: true } });
    const big = () => bigKeys(h.render("slot", "bots", {})).length;
    const toggle = find(h.render("settings", "bots", { target: "layout" }), (n) => n.type === "switch" && n.props.key === "fill")[0];
    assert.deepEqual([toggle.props.checked, big()], [on, on ? 3 : 2]);
    toggle.props.onChange({ checked: !on });
    assert.equal(big(), on ? 2 : 3);
    assert.deepEqual(h.store("prefs").sidebarFill, { other: true, [layout]: !on });
    h.dispose();
  }
  const h = await open("grid", fleetOf(3));
  assert.equal(find(h.render("settings", "bots", { target: "layout" }), (n) => n.props.key === "fill").length, 0);
  h.dispose();
});

test("Needs you goes above the big bots or below them, small or large, in every layout", async () => {
  for (const layout of [...LISTS, ...FACES]) {
    for (const place of ["above", "below"]) {
      const h = await open(layout, fleetOf(8, { b1: { pinned: true } }), { sidebarNeedsPlace: place, sidebarNeedsSize: place === "above" ? "small" : "large" }, { waiting: "b7" });
      const tree = h.render("slot", "bots", {});
      const all = find(tree, () => true);
      const area = keyed(tree, "needs-area");
      assert.equal(area.length, 1, layout);
      assert.equal(all.indexOf(area[0]) < all.indexOf(labelled(tree, "b1")[0]), place === "above", layout + " " + place);
      assert.equal(keyed(area[0], "face")[0].props.w, place === "above" ? 36 : 52, layout);
      h.dispose();
    }
    // Nobody else in the fleet: the list is there all the same.
    const h = await open(layout, fleetOf(1), { sidebarNeedsPlace: "below" }, { waiting: "b0" });
    assert.equal(keyed(h.render("slot", "bots", {}), "needs-area").length, 1, layout);
    h.dispose();
  }
});

test("starters: the main bot is the biggest, the pinned ones start, and use moves nobody", async () => {
  const faces = async (prefs) => {
    const h = await open("starters", fleetOf(6, { b4: { pinned: true } }), prefs);
    const tree = h.render("slot", "bots", {});
    const podium = find(tree, (n) => n.props.key === "podium")[0];
    const at = (key) => find(find(podium, (n) => n.props.key === key)[0], (n) => n.props.role === "button")[0].props;
    const bench = find(tree, (n) => String(n.props.key).startsWith("m:")).map((n) => n.props.key);
    h.dispose();
    return { left: at("left").label, lead: at("lead").label, right: at("right").label, bigger: at("lead").w > at("left").w, bench };
  };
  const still = { left: "B4", lead: "B0", right: "B1", bigger: true, bench: ["m:b2", "m:b3", "m:b5"] };
  assert.deepEqual(await faces({}), still);
  assert.deepEqual(await faces({ recent: ["b5", "b3"] }), still);
});

test("latest chats: the last ones used stand beside the main bot", async () => {
  const h = await open("recent", fleetOf(8), { recent: ["b7", "b5", "b0", "b2", "b6"] });
  const chats = find(h.render("slot", "bots", {}), (n) => n.props.key === "chats")[0];
  assert.deepEqual(find(chats, (n) => n.props.role === "button").map((n) => n.props.label), ["B7", "B5", "B2", "B6"]);
  h.dispose();
});

test("a saved 'pack' layout becomes the orbit", async () => {
  const h = await open("pack", fleetOf(3));
  assert.equal(find(h.render("slot", "bots", {}), (n) => n.props.key === "orbit").length, 1);
  h.dispose();
});

test("spotlight: the open chat comes before the main bot, and one that waits is in its own list", async () => {
  const star = async (more) => {
    const h = await open("spotlight", fleetOf(4), {}, more);
    const stage = find(h.render("slot", "bots", {}), (n) => n.props.key === "stage")[0];
    const label = stage.children[0].props.label.split(",")[0];
    h.dispose();
    return label;
  };
  const route = { kind: "session", sessionId: "ses_b2" };
  assert.equal(await star({}), "B0");
  assert.equal(await star({ route }), "B2");
  assert.equal(await star({ route, waiting: "b3" }), "B2");
});

test("only the chat list writes what a bot is about: the others say its name", async () => {
  for (const layout of [...LISTS, ...FACES]) {
    const h = await open(layout, fleetOf(4, { b0: { description: "ABOUT", pinned: true }, b1: { description: "ABOUT", pinned: true } }), { sidebarNames: { [layout]: true } });
    assert.equal(texts(h.render("slot", "bots", {})).some((text) => text.includes("ABOUT")), layout === "chats", layout);
    h.dispose();
  }
});

test("every layout has its name and what it is for in both languages, and the samples are real avatars", () => {
  for (const locale of ["en", "es"]) {
    const strings = JSON.parse(fs.readFileSync(path.join(ROOT, "locales", locale + ".json"), "utf8").replace(/^\uFEFF/, ""));
    for (const layout of [...LISTS, ...FACES]) {
      assert.ok(strings["settings.layout." + layout], locale + " " + layout);
      assert.ok(strings["settings.layout." + layout + ".about"], locale + " " + layout + " about");
    }
  }
  const source = fs.readFileSync(path.join(ROOT, "view.js"), "utf8");
  const samples = JSON.parse(/PREVIEW_AVATARS = (\[[^\]]+\])/.exec(source)[1]);
  assert.deepEqual(samples.filter((id) => !require("../oba_rigs").order.includes(id)), []);
});

for (const layout of [...LISTS, ...FACES]) {
  test(layout + ": a new message of the last bot of many is in sight, and one more than fits puts a dot on the count", async () => {
    const bots = fleetOf(24);
    const h = await openWindow({
      bots,
      sessions: Object.fromEntries(Object.values(bots).map((b) => [b.sessionId, { id: b.sessionId, messagesVersion: 1 }])),
      prefs: { sidebarLayout: layout, sidebarSize: "medium", mainBot: "b0" },
      messages: Object.fromEntries(Object.values(bots).map((b) => [b.sessionId, [said("m1", "assistant", "Listo")]])),
    });
    const write = async (id) => {
      h.messages["ses_" + id].push(said("m2", "assistant", "Hola"));
      h.sessions["ses_" + id].messagesVersion = 2;
    };
    const header = () => keyed(h.render("slot", "bots", {}), "all")[0];
    await h.run(80);
    await write("b23");
    await h.run(80);
    assert.ok(labelled(h.render("slot", "bots", {}), "b23").length > 0);
    assert.equal(keyed(header(), "news").length, 0, "nothing hidden has news");
    Object.keys(bots).forEach(write);
    await h.run(80);
    const hidden = keyed(header(), "n").length;
    assert.equal(keyed(header(), "news").length, hidden);
    assert.equal(header().props.label.includes("settings.news"), hidden === 1);
    h.dispose();
  });
}

test("teams: the count of a squad has a dot when one it leaves out has a new message", async () => {
  const h = await writing("teams", { sidebarNews: "icon" }, ["b3", "b4", "b5", "b6", "b7"]);
  h.setStore("bots", Object.fromEntries(Object.entries(h.store("bots")).map(([id, b]) => [id, { ...b, pinned: undefined }])));
  const squad = () => keyed(h.render("slot", "bots", {}), "squad")[0];
  assert.equal(squad().children.filter((n) => n.props.key === "news").length, 1);
  h.setStore("prefs", { ...h.store("prefs"), sidebarNews: "off" });
  assert.equal(squad().children.filter((n) => n.props.key === "news").length, 0);
  h.dispose();
});

test("the sleeping faces open their eyes in a layout where nobody sleeps", async () => {
  const faces = async (h) => {
    const draw = () => h.render("slot", "bots", {});
    draw();
    await h.run(0.3, draw);
    const face = find(draw(), (n) => n.type === "frame" && n.props.key === "m:b7")[0];
    return h.images.get(find(face, (n) => n.type === "image")[0].props.image).src;
  };
  const h = await open("awake", fleetOf(8));
  const asleep = await faces(h);
  h.setStore("prefs", { ...h.store("prefs"), sidebarLayout: "recent" });
  const after = await faces(h);
  h.dispose();
  const plain = await open("recent", fleetOf(8));
  assert.equal(after, await faces(plain));
  assert.notEqual(after, asleep);
  plain.dispose();
});
