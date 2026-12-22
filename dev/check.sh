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
