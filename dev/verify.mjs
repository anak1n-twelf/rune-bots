#!/usr/bin/env node
// Dependency-free release check for an OpenCode Desktop GUI plugin package.
// It never launches OpenCode and touches no OpenCode data.
//
//   node dev/verify.mjs
//
// 1. package.json points ./gui-experimental at a plugin.toml, and both carry the same version.
// 2. The manifest targets contract 1.22 or later and its entry file exists.
// 3. Every .js/.mjs/.cjs file in the plugin folder parses (node --check).
// 4. Every locale file is valid JSON with exactly the keys of locales/en.json.
// 5. Bundled font files are reported as a warning: the host theme supplies the font.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, extname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const target = pkg.exports?.["./gui-experimental"];
if (typeof target !== "string" || !target.endsWith("plugin.toml")) fail(`package.json: exports["./gui-experimental"] must name a plugin.toml (got ${JSON.stringify(target)})`);
const manifestPath = join(root, target ?? "plugin.toml");
if (!existsSync(manifestPath)) {
	console.error(`verify: ${relative(root, manifestPath)} does not exist`);
	process.exit(1);
}
const pluginDir = dirname(manifestPath);
const toml = readFileSync(manifestPath, "utf8");
const field = (name) => toml.match(new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, "m"))?.[1];

const version = field("version");
if (version !== pkg.version) fail(`version mismatch: package.json ${pkg.version} vs plugin.toml ${version}`);
const contract = field("contract") ?? "";
const [major, minor] = contract.split(".").map(Number);
if (!(major > 1 || (major === 1 && minor >= 22))) fail(`plugin.toml: contract "${contract}" is older than 1.22`);
for (const [name, file] of [["entry", field("entry") ?? "init.js"], ["app", field("app")]]) {
	if (file && !existsSync(join(pluginDir, file))) fail(`plugin.toml: ${name} "${file}" not found`);
}

const skip = new Set(["node_modules", ".git", "test", "tests"]);
const walk = (dir, out = []) => {
	for (const name of readdirSync(dir)) {
		if (skip.has(name)) continue;
		const full = join(dir, name);
		if (statSync(full).isDirectory()) walk(full, out);
		else out.push(full);
	}
	return out;
};
const files = walk(pluginDir);

for (const file of files.filter((f) => [".js", ".mjs", ".cjs"].includes(extname(f)))) {
	const res = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
	if (res.status !== 0) fail(`syntax: ${relative(root, file)}\n${(res.stderr || "").trim().split("\n").slice(0, 4).join("\n")}`);
}

const flatten = (obj, prefix = "", out = new Set()) => {
	for (const [k, v] of Object.entries(obj)) {
		const key = prefix ? `${prefix}.${k}` : k;
		if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
		else out.add(key);
	}
	return out;
};
const localeDir = join(pluginDir, "locales");
if (existsSync(localeDir)) {
	const read = (name) => {
		try {
			return flatten(JSON.parse(readFileSync(join(localeDir, name), "utf8")));
		} catch (err) {
			fail(`locales/${name}: ${err.message}`);
			return new Set();
		}
	};
	const base = read("en.json");
	for (const name of readdirSync(localeDir).filter((n) => n.endsWith(".json") && n !== "en.json")) {
		const keys = read(name);
		const missing = [...base].filter((k) => !keys.has(k));
		const extra = [...keys].filter((k) => !base.has(k));
		if (missing.length) fail(`locales/${name}: missing ${missing.length} key(s): ${missing.slice(0, 8).join(", ")}`);
		if (extra.length) fail(`locales/${name}: ${extra.length} key(s) not in en.json: ${extra.slice(0, 8).join(", ")}`);
	}
}

const fonts = files.filter((f) => [".ttf", ".otf", ".woff", ".woff2"].includes(extname(f).toLowerCase()));
if (fonts.length) {
	warn(`bundled fonts (the host supplies the font): ${fonts.map((f) => relative(root, f)).join(", ")}`);
}

if (warnings.length) console.warn(`verify: ${warnings.length} warning(s)\n- ${warnings.join("\n- ")}`);
if (errors.length) {
	console.error(`verify: ${errors.length} problem(s)\n- ${errors.join("\n- ")}`);
	process.exit(1);
}
console.log(`verify: ok (${pkg.name} ${pkg.version}, contract ${contract}, ${files.length} files)`);
