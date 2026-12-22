// The call window: a browser window of its own, started by the call server. Run with `node call/test/window.test.mjs`.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { findBrowser, pageAddress, openAppWindow } from "../lib/appwindow.mjs";
import { parseApp } from "../public/appwindow.mjs";

const require = createRequire(import.meta.url);
const plugin = require("../plugin.js");

const bot = { id: "b1", name: "Nyx", sessionId: "s1" };

// `parts.opened` is the call server's answer to /api/open-window; `parts.health` counts hang-ups like the real one.
function setup(parts) {
	const state = { posts: [], external: [], commands: [], ends: 0 };
	const services = {
		System: { FreePort: (() => { let n = 4600; return () => n++; })(), OpenExternal: (url) => state.external.push(url) },
		Process: {
			Spawn: () => ({ Id: 1, Running: () => true, Write: () => false, Kill: () => {}, WaitAsync: async () => ({}), Exited: { Connect: () => {} } }),
		},
		Http: {
			FetchAsync: async (spec) => {
				if (spec.url.endsWith("/api/open-window")) {
					state.posts.push(spec);
					return { ok: true, status: 200, json: { opened: parts.opened !== false } };
				}
				return { ok: true, status: 200, json: { ok: true, ends: state.ends, closes: 0 } };
			},
		},
		Commands: { Run: (id) => state.commands.push(id) },
		Toast: { Show: () => {} },
		Windows: parts.windows === false ? null : {
			Displays: () => parts.displays ?? [{ x: 0, y: 0, width: 1920, height: 1080, workX: 0, workY: 0, workWidth: 1920, workHeight: 1040, primary: true }],
			ParentBounds: () => parts.parent ?? { x: 100, y: 100, width: 1200, height: 800 },
		},
	};
	const ctx = {
		GetService(name) {
			if (services[name] != null) {
				return services[name];
			}
			throw new Error("no such service: " + name);
		},
	};
	return { call: plugin.create(ctx, { t: (key) => key, callDir: () => "D:/fake/call" }), state };
}

// The server is asked for one window, centered over Rune's (x 100, y 100, 1200 x 800 -> 400 x 752).
{
	const { call, state } = setup({});
	assert.deepEqual(await call.openWindow(bot), [true, null]);
	assert.equal(state.posts.length, 1);
	assert.equal(state.posts[0].headers["x-rune-call"], "1");
	assert.deepEqual(state.posts[0].json, { bot: "b1", autocall: true, frame: null, x: 500, y: 124, width: 400, height: 752 });
}

// Scaled monitor (3440x1440 at 125 %): physical pixels turned into points.
{
	const { call, state } = setup({
		displays: [{ x: 0, y: 0, width: 3440, height: 1440, workX: 0, workY: 0, workWidth: 3440, workHeight: 1380, primary: true, scale: 1.25 }],
		parent: { x: -8, y: 0, width: 1707, height: 1379, scale: 1.25 },
	});
	await call.openWindow(bot);
	const { x, y, width, height } = state.posts[0].json;
	assert.deepEqual([width, height, x, y], [400, 780, Math.round(-6.4 + (1365.6 - 400) / 2), Math.round((1103.2 - 780) / 2)]);
}

// A phone frame keeps the device's proportions; an unknown one is none. Without Windows the size alone is sent.
{
	const { call, state } = setup({ windows: false });
	await call.openWindow(bot, { frame: "iphone-14-pro" });
	assert.deepEqual(state.posts[0].json, { bot: "b1", autocall: true, frame: "iphone-14-pro", width: Math.round(((780 - 24) * 428) / 868) + 24, height: 780 });
	await call.openWindow(bot, { frame: "nokia-3310" });
	assert.equal(state.posts[1].json.frame, null);
	assert.equal(state.posts[1].json.width, 400);
}

// No browser for it: the caller falls back to an ordinary page in the default browser.
{
	const { call, state } = setup({ opened: false });
	assert.deepEqual(await call.openWindow(bot), [false, "call.window.failed"]);
	assert.equal(await call.openExternal(bot), true);
	assert.match(state.external[0], /\?bot=b1&autocall=1$/);
}

// Hanging up closes Rune's focused browser tab only when the call was in that tab, never for a browser window.
{
	const { call, state } = setup({});
	await call.openWindow(bot);
	await new Promise((r) => setTimeout(r, 1000)); // the watcher has read the first count
	state.ends = 1;
	await new Promise((r) => setTimeout(r, 2200));
	assert.deepEqual(state.commands, [], "a tab of the user's is left alone");
	call.calledInTab();
	state.ends = 2;
	await new Promise((r) => setTimeout(r, 2200));
	assert.deepEqual(state.commands, ["browser.close"]);
}

// The server side: the default browser first, then any installed one; always this server's own address.
{
	const env = { ProgramFiles: "C:\\PF", "ProgramFiles(x86)": "C:\\PF86", LOCALAPPDATA: "C:\\L" };
	const chrome = "C:\\PF\\Google\\Chrome\\Application\\chrome.exe", edge = "C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe";
	const find = (id, have) => findBrowser({ platform: "win32", env, defaultId: () => id, exists: (f) => have.includes(f) });
	assert.equal(find("ChromeHTML", [chrome, edge]), chrome);
	assert.equal(find("MSEdgeHTM", [chrome, edge]), edge);
	assert.equal(find("FirefoxURL", [edge]), edge);
	assert.equal(find("ChromeHTML", []), null);
	assert.equal(findBrowser({ platform: "linux", env: { PATH: "/bin:/usr/bin" }, exists: (f) => f === "/usr/bin/chromium" }), "/usr/bin/chromium");
	const { url } = pageAddress(48787, { bot: "a&b", autocall: true, frame: "../x", x: 1, y: 2, width: 400, height: 780 });
	const u = new URL(url);
	assert.equal(u.origin, "http://127.0.0.1:48787");
	assert.deepEqual([u.searchParams.get("bot"), u.searchParams.get("autocall"), u.searchParams.get("frame"), u.searchParams.get("app")], ["a&b", "1", null, "400,780,1,2"]);
	const runs = [];
	const run = (file, args, opts) => { runs.push({ file, args, opts }); const c = { once: (n, f) => { if (n === "spawn") setImmediate(f); return c; }, unref: () => { c.free = true; } }; runs[0].child = c; return c; };
	assert.equal(await openAppWindow(48787, { bot: "b1", width: 400, height: 780, x: 1, y: 2 }, { browser: chrome, run }), true);
	assert.deepEqual(runs[0].args, ["--app=http://127.0.0.1:48787/?bot=b1&app=400%2C780%2C1%2C2", "--window-size=400,780", "--window-position=1,2"]);
	assert.equal(runs[0].child.free, true, "the window outlives the server");
	assert.equal(await openAppWindow(48787, { bot: "b1" }, { browser: null, run }), false);
	assert.deepEqual(parseApp("?bot=b&app=400,780,1,2"), { size: [400, 780], spot: [1, 2] });
	assert.deepEqual(parseApp("?app=1"), { size: null, spot: null });
	assert.equal(parseApp("?bot=b"), null);
}

// The page side: frame.mjs only accepts the four vendored devices, and each has its Devices.css rules.
{
	const { frameFromUrl } = await import("../public/frame.mjs");
	const fs = await import("node:fs");
	const css = fs.readFileSync(new URL("../public/devices/devices.css", import.meta.url), "utf8");
	assert.match(css, /MIT License/);
	assert.ok(fs.existsSync(new URL("../public/devices/LICENSE", import.meta.url)));
	for (const id of ["iphone-14-pro", "google-pixel-6-pro", "galaxy-s8", "iphone-8"]) {
		assert.match(css, new RegExp("\\.device-" + id + " \\.device-frame"), id);
	}
	assert.doesNotMatch(css, /^\.device \*,?$/m, "upstream's display:block on every descendant is scoped");
	assert.equal(frameFromUrl("?bot=b&frame=galaxy-s8"), "galaxy-s8");
	assert.equal(frameFromUrl("?frame=__proto__"), null);
	assert.equal(frameFromUrl("?bot=b"), null);
}

console.log("OK call/window: one browser window over Rune, frames, fallback, hang-up leaves other tabs alone");
process.exit(0);
