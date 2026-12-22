// Runs in a headless browser (see build.mjs): grows the plush fur of one Open Bot Avatar rig over its own volume.
// The rig's cross-sections give a height map; its slope lights the body and combs the hairs. The result is gray
// (alpha outside the body), so the plugin tints it to the bot's color with one feColorMatrix.
/* global rigs, SIZE, QUALITY */
const N = 1024; // drawn at four times the texture size, then scaled down
const VIEW = 112; // the frame's view box: -6 -6 112 112
const K = N / VIEW;
let seed = 7;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h ?? w;
  return c;
}

function blur(source, radius) {
  const r = Math.max(1, Math.round(radius));
  let s = source;
  for (let pass = 0; pass < 3; pass++) {
    for (const [step, line] of [[1, N], [N, 1]]) {
      const d = new Float32Array(N * N);
      for (let l = 0; l < N; l++) {
        const at = (i) => s[l * line + clamp(i, 0, N - 1) * step];
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += at(i);
        for (let i = 0; i < N; i++) {
          d[l * line + i * step] = sum / (2 * r + 1);
          sum += at(i + r + 1) - at(i - r);
        }
      }
      s = d;
    }
  }
  return s;
}

function noise(radius) {
  const n = new Float32Array(N * N);
  for (let i = 0; i < n.length; i++) n[i] = rnd() - 0.5;
  const out = blur(n, radius);
  let sum = 0;
  for (const v of out) sum += v * v;
  const dev = Math.sqrt(sum / out.length);
  return out.map((v) => v / dev);
}

const flowX = noise(13);
const flowY = noise(13);
const tufts = noise(5);
const LIGHT = [-0.36, -0.66, 0.66];

function bake(rig) {
  const height = new Float32Array(N * N);
  const mask = new Float32Array(N * N);
  const slices = rig.parts.flatMap((part) => part.z).filter((s) => s[1] >= 0 || s[2] <= 0).sort((a, b) => a[1] - b[1]);
  const work = canvas(N);
  const wx = work.getContext("2d", { willReadFrequently: true });
  for (const [id, z] of slices) {
    wx.setTransform(1, 0, 0, 1, 0, 0);
    wx.clearRect(0, 0, N, N);
    wx.setTransform(K, 0, 0, K, 6 * K, 6 * K);
    wx.fill(new Path2D(rig.paths[id - 1]));
    const data = wx.getImageData(0, 0, N, N).data;
    const h = Math.max(0, z) * K + 12;
    for (let i = 0; i < N * N; i++) {
      const a = data[i * 4 + 3] / 255;
      if (a > mask[i]) mask[i] = a;
      if (h * a > height[i]) height[i] = h * a;
    }
  }
  const h = blur(height, 9);
  const wide = blur(height, 30);
  const near = blur(mask, 16);

  const c = canvas(N);
  const x = c.getContext("2d");
  x.lineCap = "round";
  const gray = (v) => {
    const g = Math.round(255 * clamp(v, 0.16, 0.97));
    return "rgb(" + g + "," + g + "," + g + ")";
  };

  const hairs = [];
  const top = rig.bounds.minY;
  const tall = rig.bounds.maxY - top;
  for (let k = 0; k < 230000; k++) {
    const px = rnd() * (N - 8) + 4;
    const py = rnd() * (N - 8) + 4;
    const i = (py | 0) * N + (px | 0);
    if (mask[i] < 0.5) continue;
    const gx = (h[i + 2] - h[i - 2]) / 4;
    const gy = (h[i + 2 * N] - h[i - 2 * N]) / 4;
    const l = Math.hypot(gx, gy, 1);
    const nx = -gx / l;
    const ny = -gy / l;
    const nz = 1 / l;
    const edge = clamp((0.86 - near[i]) / 0.36, 0, 1); // 1 at the outline
    const diffuse = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    const crease = clamp((h[i] - wide[i]) / 130, -0.13, 0.06) * (1 - edge);
    const down = clamp((py / K - 6 - top) / tall, 0, 1);
    // Light through the thin fur at the outline: strongest on the lit side.
    const rim = edge * edge * (0.15 + 0.24 * clamp(-ny * 0.9 - nx * 0.4 + 0.2, 0, 1));
    const value = 0.29 + 0.35 * diffuse + crease + rim - 0.09 * down + 0.022 * tufts[i];
    let dx = nx * 2.1 + flowX[i] * 0.4 + (rnd() - 0.5) * 0.35;
    let dy = ny * 2.1 + 0.4 + flowY[i] * 0.4 + (rnd() - 0.5) * 0.35;
    const q = Math.hypot(dx, dy) || 1;
    const length = 27 + 21 * rnd();
    dx *= length / q;
    dy *= length / q;
    // Shingled like real fur: hairs rooted near the outline lie under the ones above them.
    hairs.push([near[i] * 0.6 + nz * 0.2 + rnd() * 0.5, px, py, dx, dy, value, edge]);
  }
  hairs.sort((a, b) => a[0] - b[0]);

  // The hide under the fur, so no gap shows through.
  x.setTransform(K, 0, 0, K, 6 * K, 6 * K);
  x.fillStyle = gray(0.4);
  for (const [id, , inset] of slices) if (inset <= 0) x.fill(new Path2D(rig.paths[id - 1]));
  x.setTransform(1, 0, 0, 1, 0, 0);

  for (const [, px, py, dx, dy, value, edge] of hairs) {
    const v = value + (rnd() - 0.5) * 0.15;
    const bend = (rnd() - 0.5) * 0.35;
    const mx = px + dx * 0.5 - dy * bend;
    const my = py + dy * 0.5 + dx * bend;
    x.globalAlpha = 0.55;
    x.lineWidth = 2.6;
    x.strokeStyle = gray(v - 0.045);
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(mx, my);
    x.stroke();
    x.globalAlpha = 0.62;
    x.lineWidth = 1.8;
    x.strokeStyle = gray(v + 0.05 + 0.06 * edge);
    x.beginPath();
    x.moveTo(mx, my);
    x.lineTo(px + dx, py + dy);
    x.stroke();
  }
  return shrink(c, SIZE, SIZE);
}

function shrink(source, w, h) {
  let c = source;
  while (c.width / 2 >= w) {
    const half = canvas(Math.max(w, c.width / 2), Math.max(h, c.height / 2));
    const hx = half.getContext("2d");
    hx.imageSmoothingQuality = "high";
    hx.drawImage(c, 0, 0, half.width, half.height);
    c = half;
    if (c.width === w) break;
  }
  return c;
}

// The felt eye pad: a dark capsule in the proportions of the rigs' eyes (4 x 11) with a stitched-on shadow around it.
// The pad fills the middle of a 6 x 13 box; oba_plush.js places it with the same numbers.
function eyePad() {
  const s = 32;
  const c = canvas(6 * s, 13 * s);
  const x = c.getContext("2d");
  const pad = new Path2D();
  pad.roundRect(s, s, 4 * s, 11 * s, 2 * s);
  x.save();
  x.shadowColor = "rgba(0,0,0,0.6)";
  x.shadowBlur = 24;
  x.shadowOffsetY = 7;
  x.fillStyle = "#17161a";
  x.fill(pad);
  x.restore();
  x.save();
  x.clip(pad);
  const g = x.createLinearGradient(s, s, 4.6 * s, 12 * s);
  g.addColorStop(0, "#4a4850");
  g.addColorStop(0.3, "#27262b");
  g.addColorStop(1, "#100f12");
  x.fillStyle = g;
  x.fillRect(0, 0, c.width, c.height);
  for (let k = 0; k < 5200; k++) {
    const px = rnd() * c.width;
    const py = rnd() * c.height;
    const a = rnd() * Math.PI * 2;
    x.strokeStyle = rnd() < 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.16)";
    x.lineWidth = 1.6;
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(px + 13 * Math.cos(a), py + 13 * Math.sin(a));
    x.stroke();
  }
  x.lineWidth = 5;
  x.strokeStyle = "rgba(255,255,255,0.10)";
  x.stroke(pad);
  x.restore();
  return shrink(c, 48, 104);
}

// The marks a bot turns into (thinking dots, the exclamation mark) as round volumes in the rigs' own format.
function pill(id, halfW, halfH) {
  const paths = [];
  const z = [];
  for (let k = 0; k < 16; k++) {
    const at = (halfW * k) / 16;
    const inset = halfW - Math.sqrt(halfW * halfW - at * at);
    const r = halfW - inset;
    const hh = halfH - inset;
    paths.push("M" + (50 - r) + " " + (50 - hh + r) + "a" + r + " " + r + " 0 0 1 " + 2 * r + " 0V" + (50 + hh - r) + "a" + r + " " + r + " 0 0 1 " + -2 * r + " 0Z");
    z.push([k + 1, at, inset]);
  }
  return { id, paths, parts: [{ z }], bounds: { minY: 50 - halfH, maxY: 50 + halfH } };
}

const out = {};
const add = (name, c) => {
  out[name] = c.toDataURL("image/webp", QUALITY).split(",")[1];
};
for (const rig of rigs) add(rig.id, bake(rig));
add("ball", bake(pill("ball", 40, 40)));
add("bar", bake(pill("bar", 17.01, 40.5)));
add("eye", eyePad());
document.body.innerHTML = "";
const pre = document.createElement("pre");
pre.id = "out";
pre.textContent = JSON.stringify(out);
document.body.append(pre);
