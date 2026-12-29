// Draws Bloub's WebGL plush coat (packages/core/src/materials/plush) on one canvas, for coat.mjs. The body stands still,
// without its eyes or its floor shadow. `upstream` is the packages/core/src folder of the checkout (an esbuild alias).
import { createPlush } from "upstream/materials/plush/index.js";
import { createPrimitives } from "upstream/webgl/primitives.js";

// The view box of bloub.js in body radii (2 * HALF_VIEWBOX / BODY_RADIUS), so a texture fills it as it is.
const EXTENT = 3.16;
const SAMPLES = 512; // upstream's RADIAL_SAMPLES

// The engine of bloub_core.js keeps 64 radii per shape; a Catmull-Rom curve through them gives upstream's 512.
function resample(radii) {
  const n = radii.length;
  return Array.from({ length: SAMPLES }, (_, i) => {
    const at = (i * n) / SAMPLES;
    const k = Math.floor(at);
    const t = at - k;
    const [a, b, c, d] = [-1, 0, 1, 2].map((step) => radii[(k + step + n) % n]);
    return Math.max(0, b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))));
  });
}

globalThis.createCoat = function createCoat(pixels) {
  const canvas = document.createElement("canvas");
  canvas.width = pixels;
  canvas.height = pixels;
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
  const primitives = createPrimitives(gl);
  const plush = createPlush(gl, primitives);
  // `color` in 0..1 per channel; `size` is the size the avatar is seen at, in CSS pixels: upstream shortens the
  // strands and raises the contrast as it gets smaller.
  return function draw(radii, color, size) {
    primitives.bind();
    gl.viewport(0, 0, pixels, pixels);
    gl.clear(gl.COLOR_BUFFER_BIT);
    plush.drawBody(
      { transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, roll: 0 }, body: { radii: resample(radii) }, eyes: [] },
      { body: color, eyes: [0, 0, 0] }, EXTENT / pixels,
      { size, clock: 0, still: true, contact: null, owner: {}, create: createPlush, settings: "plush", state: "idle", onCleanupError() {} });
    if (gl.getError() !== 0) {
      throw new Error("WebGL error");
    }
    return canvas;
  };
};
