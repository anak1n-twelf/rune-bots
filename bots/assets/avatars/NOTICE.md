# Open Bot Avatar — attribution

The avatars of this plugin are **Open Bot Avatar v0.5.2** by Dominik Scholz:
https://github.com/DominikScholz/open-bot-avatar

License: MIT. The full license text is in `LICENSE` beside this notice.

What is derived from it:

- `oba_rig_<id>.js` and `oba_rigs.js`: the volume of each avatar (slices, eye planes, gaze range), derived from
  the library's own `preparedVolume` (depth 6). The generator used during development is not part of this repository.
- `motion.js`: a JavaScript port of the library's pose model (`motion.ts`, `marks.ts`), checked against the library during
  development for idle, thinking, working, waiting, blocked and done states.
- `frame.js`: a JavaScript port of the frame assembly (`render.ts` slice projection, eye placement, mark placement from
  `effects.ts`, eye shapes from `eyes.ts`), checked against `renderAvatarSvg` for idle, happy, waiting, working and
  done poses.
- `ribbons.js`: a JavaScript port of the ribbons that circle a working or finished bot (`effects.ts`, and their colors from
  `render.ts` and `color.ts`), with the rings closer together and drawn to fit a small picture.
- Not ported: the library's WebGL materials. The materials in
  `avatar.js` (flat, solid, glass, fuzzy, metal) are this plugin's own SVG approximations. The Plush material
  (`oba_plush.js`, `oba_plush_assets.js`) is original too: `tools/oba-plush` grows its fur textures from the rigs.
