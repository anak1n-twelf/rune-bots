# Bloub in Bots

Bots carries the Bloub avatars (https://github.com/meowsora/bloub) from commit
`e712fad5e593ee1718ea0973622210b90e2ebb28` (the `@meowsora/bloub` 1.0.0 line). Upstream's `LICENSE` states that
everything up to that commit, including the plush code and the original 45 WebP textures, is MIT. Plush work after it
was PolyForm Noncommercial 1.0.0 for a while; upstream commit `aa6b8e4` put the whole project back under MIT. None of
that later plush work is used here. `LICENSE` in this folder is a verbatim copy of upstream's
`LICENSE` at that commit and must not be edited.

Generated files (do not edit; rebuild with the scripts in `tools/bloub-port/` from a checkout at that commit):

- `bloub_core.js`: `src/core` (the flat avatar engine) and the pure plush modules `src/plush/catalogue.ts`,
  `motion.ts` and `slices.ts`, bundled to CommonJS by `build.mjs` (esbuild).
- `bloub_plush_assets.js`: the 45 textures of `src/plush/assets`, downscaled (bodies 256 px, eyes 128 px, ball 64 px)
  and re-encoded as WebP by `textures.py` (Pillow), embedded as base64.

Ported by hand: `finish.js` writes as SVG the Sticker and Matrix materials of `packages/core/src/materials` at commit
`1b73d06` (MIT, same `LICENSE` text). `call/public/avatar/finish.mjs` is generated from it by
`tools/bloub-port/finish.mjs`.

Original to Bots (covered by the root LICENSE): `bloub.js` and `bloub_plush.js`, which write as SVG strings what the
upstream React components (`BloubBot.tsx`, `PlushBot.tsx`, `src/plush/layer.tsx`) draw, and map Bots states onto
Bloub states. The plush tint is an feColorMatrix fitted to upstream's tint ramp (`src/plush/tint.ts`).

Bloub is a React port by MeowSora of Bloub v0.7.0 by Jérémy Perret.
