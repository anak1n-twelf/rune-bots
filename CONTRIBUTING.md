# Contributing

Bots is licensed under the MIT License in `LICENSE`. By submitting a contribution you agree that it may be distributed
under that license, and that you have the rights needed to submit it.

## Changes

- Keep the diff small.
- Plugins are JS only (`init.js`, Psychoscript runtime); there is no `.luau` tree.
- Add every user-facing string to both `bots/locales/en.json` and `bots/locales/es.json`.
- Run `node dev/verify.mjs` (package, manifest, syntax and locales) and `pnpm test` (unit tests); CI runs both.
  The UI and plugin regression tests run with `node --test bots/test/*.test.js` against a host harness; load the plugin
  and look at the app for visual changes.
- After a change to the file or path backends, also run `node dev/test-platform.js` or `sh dev/check.sh` from the
  repository root; it runs those tests and verifies the POSIX markers in the plugin source and the platform list in
  `bots/plugin.toml`. Pass a plugin folder as the first argument to check a different checkout, e.g.
  `sh dev/check.sh path/to/bots`. On Windows, `dev/check.ps1` still loads the plugin in an isolated OpenCode Desktop
  instance.
- Do not commit credentials, session ids, real memory files, or personal absolute paths.
- Do not edit `bots/assets/avatars/LICENSE` or the vendored MIT text in `bots/THIRD_PARTY_NOTICES.md`.
- If you resync `bots/base_prompts.js`, update the commit hash in that file and in `bots/THIRD_PARTY_NOTICES.md` in
  the same change. Record whether the prompt strings stayed unmodified.

## Reports

Use the issue templates for bugs and features. Report vulnerabilities through GitHub Security Advisories, as described
in `SECURITY.md`.
