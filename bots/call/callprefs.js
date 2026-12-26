"use strict";

// The call feature keeps nothing of its own in Rune's prefs any more. Provider keys and agent ids live in the plugin
// data folder's .env under Rune (standalone: call folder's .env), which call/lib/config.mjs loads when the server starts, and the provider, voice and language a
// call uses are chosen in the call page itself. So there is no key to store, read back or hand to the child, and the
// panel has no form to write one.
//
// The module stays because the internal folder ships it: `read` answers with an empty record whatever an older build
// left under prefs.call, and `write` hands the prefs object back untouched. Nothing here can carry a secret.

function read() {
	return {};
}

function write(prefs) {
	return typeof prefs === "object" && prefs != null ? prefs : {};
}

function publicView() {
	return {};
}

module.exports = { read, write, publicView };
