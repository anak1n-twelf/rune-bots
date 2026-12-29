# Third-party notices

Bots is MIT licensed (see `LICENSE`). It bundles or derives from the following work.

## OpenCode base prompts — MIT

`base_prompts.js` vendors the prompt bases from
[anomalyco/opencode](https://github.com/anomalyco/opencode),
`packages/opencode/src/session/prompt/*.txt`, at commit
`9976269ab1accfc9f9dc98a4a688c516934de422`. OpenCode picks them by model, and this plugin only uses them when a
bot declares a base (`build` or `plan`).

```
MIT License

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The prompt strings in `base_prompts.js` are a snapshot of those files at that commit, wrapped in a JavaScript object.
Bots does not re-fetch them. Keep this MIT text with every copy. Confirm the copyright line against that commit's
LICENSE before each release.

"OpenCode" and "OpenCode Rune" are names of their respective projects. This notice is attribution. It is not an
endorsement, and it does not grant any trademark right.

## Open Bot Avatar — MIT

The avatars, their rigs and the JavaScript motion/frame ports derive from
**Open Bot Avatar v0.5.2** by Dominik Scholz,
https://github.com/DominikScholz/open-bot-avatar (MIT). The full license text is in
`assets/avatars/LICENSE` and the exact derivation is listed in `assets/avatars/NOTICE.md`.

`assets/avatars/LICENSE` is a verbatim copy of the upstream MIT license (Copyright (c) 2026 Dominik Scholz) and must
not be edited. The rigs, `motion.js` and `frame.js` are modified ports from TypeScript (via the former Luau tree). Ribbons and WebGL
materials were not ported. The SVG materials in `avatar.js` are original to Bots and are covered only by the root
LICENSE.

## Bloub — MIT

The Bloub avatar families (flat and plush) come from **Bloub** by Jérémy Perret and MeowSora,
https://github.com/meowsora/bloub (MIT), commit `e712fad5e593ee1718ea0973622210b90e2ebb28`. `bloub_core.js` (engine and
plush motion) and `bloub_plush_assets.js` (the characters' original textures, downscaled) are generated from it; the full license text is in `assets/bloub/LICENSE` (verbatim, do not
edit) and the derivation in `assets/bloub/NOTICE.md`. Upstream's plush was PolyForm
Noncommercial for a day and is MIT again since commit `aa6b8e4`; from commit `362393c` (MIT) come the plush coats in
`bloub_coat_assets.js`, drawn by its WebGL material, their dye in `plush_tint.js`, and the Spark and Flower shapes. `finish.js` ports the Sticker and Matrix materials from commit `1b73d06` (MIT) to SVG. `bloub.js` and
`bloub_plush.js` are original to Bots.

## Voice libraries — Apache-2.0 and MIT

The call page bundles `livekit-client` 2.26.2 (with `@livekit/protocol`, `@livekit/mutex` and `@bufbuild/protobuf`,
Apache-2.0) and `@elevenlabs/client` 0.16.0 (MIT) unchanged in `call/public/vendor/`. The full licence texts,
provenance and SHA-256 hashes are in `call/public/vendor/LICENSES.txt` and `call/public/vendor/README.md`.

## OpenCode activity spinner — MIT

`radar.js` is a modified port of `packages/ui/src/components/spinner-radar.ts` from
[anomalyco/opencode](https://github.com/anomalyco/opencode), at commit `5ee699e77986a317d5207afd95ee94e52e25810f`. The
same license as the base prompts above applies (Copyright (c) 2025 opencode).

## Service logos

`connections-logos.js` holds the logos shown in the Connections gallery, redrawn at 96 px. They are trademarks of their
owners, used only to name each service; no affiliation or endorsement is implied. The files came from:

- **svgl** by Pablo Hdez, https://github.com/pheralb/svgl (MIT, `assets/logos/LICENSE`): ahrefs, apollo, atlassian, attio, calcom, calendar, canva, clickup, cloudflare, cloudinary, datadog, drive, dropbox, figma, github, gitlab, gmail, granola, huggingface, linear, neon, netlify, notion, posthog, prisma, railway, replicate, sentry, sheets, slack, supabase, todoist, vercel, webflow.
- **Simple Icons**, https://simpleicons.org (CC0-1.0): airtable, buildkite, clickhouse, docs, intercom, miro, mixpanel, wix, zapier.
- The service's own site icon: agentmail, nightmail, amplitude, circleback, clay, close, composio, elevenlabs, fireflies, gamma, hex, higgsfield, highlevel, klaviyo, mobbin, monday, semrush.

## OpenCode Rune

The plugin runs on the OpenCode Rune host; no host code is bundled here. Its JavaScript API is the
current host contract surface.
