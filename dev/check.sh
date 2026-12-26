#!/bin/sh
# Dependency-free POSIX check for the Bots plugin: run the platform tests and verify that the JS source and the
# manifest carry the Linux backend. It never launches Rune and touches no Rune data.
#
#   sh dev/check.sh               # check the local bots/ folder
#   sh dev/check.sh path/to/bots  # check a different plugin folder
set -eu

script_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
repo_dir=$(dirname "$script_dir")
plugin_dir=${1:-"$repo_dir/bots"}

if [ ! -f "$plugin_dir/plugin.toml" ]; then
	echo "dev/check.sh: no plugin.toml under $plugin_dir" >&2
	exit 1
fi

fail() {
	echo "dev/check.sh: $*" >&2
	exit 1
}

require() {
	grep -F "$2" "$1" >/dev/null || fail "$1 is missing: $2"
}

# 0. Root package.json for `opencode plugin add`: name, version match, export target and files list.
node - "$repo_dir" "$plugin_dir" <<'NODE'
const fs = require("fs"), path = require("path");
const root = process.argv[2], pluginDir = process.argv[3];
const fail = (m) => { console.error("dev/check.sh: " + m); process.exit(1); };
let pkg;
try { pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")); } catch (e) { fail("package.json: " + e.message); }
if (pkg.name !== "rune-bots") fail("package.json name must be rune-bots (got " + JSON.stringify(pkg.name) + ")");
if (pkg.type === "module") fail("package.json must not set type module: the GUI files are CommonJS");
if (typeof pkg.description !== "string" || pkg.description.trim() === "") fail("package.json has no description");
if (pkg.license !== "MIT") fail("package.json license must be MIT");
if (!pkg.repository || typeof pkg.repository.url !== "string" || !pkg.repository.url.includes("anak1n-twelf/rune-bots")) fail("package.json repository must point at anak1n-twelf/rune-bots");
const toml = fs.readFileSync(path.join(pluginDir, "plugin.toml"), "utf8");
const ver = (/^version = "([^"]+)"/m.exec(toml) || [])[1];
if (!ver) fail("plugin.toml has no version");
if (pkg.version !== ver) fail("package.json version " + pkg.version + " differs from plugin.toml " + ver);
const exp = pkg.exports || {};
if (Object.prototype.hasOwnProperty.call(exp, ".")) fail("package.json exports[\".\"] is only for a server part, and Bots has none");
const target = exp["./gui-experimental"];
if (typeof target !== "string" || !target) fail("package.json exports[\"./gui-experimental\"] is missing");
if (!fs.existsSync(path.resolve(root, target))) fail("package.json exports[\"./gui-experimental\"] target is missing: " + target);
if (path.basename(target) !== "plugin.toml") fail("package.json ./gui-experimental does not point to plugin.toml");
if (path.resolve(root, target) !== path.resolve(pluginDir, "plugin.toml")) fail("package.json ./gui-experimental does not point at this plugin's plugin.toml");
const callPlugin = fs.readFileSync(path.join(pluginDir, "call", "plugin.js"), "utf8");
const pv = (/const PLUGIN_VERSION = "([^"]+)";/.exec(callPlugin) || [])[1];
if (pv !== ver) fail("call/plugin.js PLUGIN_VERSION " + pv + " differs from plugin.toml " + ver);
if (!Array.isArray(pkg.files) || pkg.files.length === 0) fail("package.json has no files list");
for (const entry of pkg.files) {
  if (typeof entry !== "string" || entry === "") fail("package.json files has an empty entry");
  if (!entry.includes("*") && !fs.existsSync(path.join(root, entry))) fail("package.json files entry is missing: " + entry);
}
NODE

# 1. Behavioural tests (the runner always uses the repository's own bots/ tree).
node "$script_dir/test-platform.js"

# 2. Manifest: exactly Windows and Linux, never macOS.
require "$plugin_dir/plugin.toml" 'os = ["windows", "linux"]'
if grep -iF 'macos' "$plugin_dir/plugin.toml" >/dev/null; then
	fail "plugin.toml must not declare macOS"
fi

# 3. The file backend, path helpers and startup wiring are mirrored in both trees.
for ext in js; do
	file="$plugin_dir/agentfile.$ext"
	[ -f "$file" ] || fail "missing $file"
	for marker in setPlatform configDir POSIX_GUARD POSIX_WRITE POSIX_WRITE_AGENT POSIX_REMOVE POSIX_HOME POSIX_CONFIG XDG_CONFIG_HOME '[ -L ' 'base64 -d'; do
		require "$file" "$marker"
	done
done

for ext in js; do
	file="$plugin_dir/workspace.$ext"
	[ -f "$file" ] || fail "missing $file"
	for marker in setPlatform AgentFile.platform AgentFile.home ENSURE_POSIX BOT_DIR 'mkdir -p'; do
		require "$file" "$marker"
	done
done

for ext in js; do
	file="$plugin_dir/init.$ext"
	[ -f "$file" ] || fail "missing $file"
	for marker in 'GetService("App")' '.Platform' 'AgentFile.setPlatform' 'Workspace.setPlatform'; do
		require "$file" "$marker"
	done
done

echo "dev/check.sh: OK ($plugin_dir)"
