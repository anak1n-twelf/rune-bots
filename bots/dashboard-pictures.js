// The pictures of the image cards. A card keeps a copy, made small, in this plugin's own folder: the original can go. The
// host reads no file outside the project and gives a pasted picture without its bytes, so the system makes the copy:
// PowerShell on Windows, sips on macOS, ImageMagick on Linux. Paths travel in the environment: they are data only.
const FOLDER = "pictures";
const SIDE = 1400;
const KEEP = 24; // pictures in memory at once
const KINDS = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "avif", "tiff", "tif"];

const WINDOWS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, WindowsBase
$src = $env:FRIDGE_SRC
if (!$src) {
  $files = [Windows.Clipboard]::GetFileDropList()
  if ($files.Count -gt 0) { $src = $files[0] }
}
if ($src) {
  $f = [IO.FileInfo]::new($src)
  if (!$f.Exists) { [Console]::Error.Write('there is no such file'); exit 3 }
  if ($f.Length -gt 64MB) { [Console]::Error.Write('it is larger than 64 MB'); exit 3 }
  $in = [IO.File]::OpenRead($f.FullName)
  try { $img = [Windows.Media.Imaging.BitmapFrame]::Create($in, 'PreservePixelFormat', 'OnLoad') } finally { $in.Dispose() }
  $turn = 0
  try { $turn = @{3=180;6=90;8=270}[[int]$img.Metadata.GetQuery('/app1/ifd/{ushort=274}')] } catch { }
} else {
  $img = [Windows.Clipboard]::GetImage()
  if ($null -eq $img) { [Console]::Error.Write('NOTHING'); exit 4 }
  $img = [Windows.Media.Imaging.FormatConvertedBitmap]::new($img, [Windows.Media.PixelFormats]::Bgr24, $null, 0)
}
$scale = [Math]::Min(1.0, ${SIDE} / [Math]::Max($img.PixelWidth, $img.PixelHeight))
$group = [Windows.Media.TransformGroup]::new()
$group.Children.Add([Windows.Media.ScaleTransform]::new($scale, $scale))
if ($turn) { $group.Children.Add([Windows.Media.RotateTransform]::new($turn)) }
$small = [Windows.Media.Imaging.FormatConvertedBitmap]::new([Windows.Media.Imaging.TransformedBitmap]::new($img, $group), [Windows.Media.PixelFormats]::Bgra32, $null, 0)
$clear = $false
$one = [byte[]]::new(4)
for ($y = 0; $y -lt 16 -and !$clear; $y++) { for ($x = 0; $x -lt 16; $x++) {
  $small.CopyPixels([Windows.Int32Rect]::new([int](($small.PixelWidth - 1) * $x / 15), [int](($small.PixelHeight - 1) * $y / 15), 1, 1), $one, 4, 0)
  if ($one[3] -lt 250) { $clear = $true; break }
} }
if ($clear) { $enc = [Windows.Media.Imaging.PngBitmapEncoder]::new() } else { $enc = [Windows.Media.Imaging.JpegBitmapEncoder]::new(); $enc.QualityLevel = 88 }
$enc.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($small))
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($env:FRIDGE_OUT))
$out = [IO.File]::Create($env:FRIDGE_OUT)
try { $enc.Save($out) } finally { $out.Dispose() }
`;
const UNIX = `
set -e
mkdir -p "$(dirname "$FRIDGE_OUT")"
src="$FRIDGE_SRC"
if [ -z "$src" ]; then
  src="$FRIDGE_OUT.in"
  if [ "$(uname)" = Darwin ]; then
    osascript -e 'set f to open for access (POSIX file (system attribute "FRIDGE_OUT") as text & ".in") with write permission' -e 'write (the clipboard as «class PNGf») to f' -e 'close access f' >/dev/null 2>&1 || true
  else
    wl-paste -t image/png >"$src" 2>/dev/null || xclip -selection clipboard -t image/png -o >"$src" 2>/dev/null || true
  fi
  [ -s "$src" ] || { rm -f "$src"; printf NOTHING >&2; exit 4; }
fi
[ -f "$src" ] || { printf 'there is no such file' >&2; exit 3; }
if [ "$(uname)" = Darwin ]; then
  case "$src" in *.jpg|*.jpeg|*.JPG|*.JPEG|*.heic|*.HEIC) f=jpeg;; *) f=png;; esac
  sips -s format $f -Z ${SIDE} "$src" --out "$FRIDGE_OUT" >/dev/null
elif command -v magick >/dev/null; then magick "$src[0]" -auto-orient -resize '${SIDE}x${SIDE}>' "png:$FRIDGE_OUT"
elif command -v convert >/dev/null; then convert "$src[0]" -auto-orient -resize '${SIDE}x${SIDE}>' "png:$FRIDGE_OUT"
elif [ "$(wc -c <"$src")" -lt 4000000 ]; then cp "$src" "$FRIDGE_OUT"
else printf 'it is large and ImageMagick is not installed to make it smaller' >&2; exit 3; fi
rm -f "$FRIDGE_OUT.in"
`;

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Bytes as text: what crosses from one plugin to another. */
exports.pack = (bytes) => {
  const out = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out.push(LETTERS[n >> 18], LETTERS[(n >> 12) & 63], i + 1 < bytes.length ? LETTERS[(n >> 6) & 63] : "=", i + 2 < bytes.length ? LETTERS[n & 63] : "=");
  }
  return out.join("");
};
exports.unpack = (text) => {
  const size = Math.floor((text.length * 3) / 4) - (text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0);
  const out = new Uint8Array(size);
  const value = new Uint8Array(128);
  [...LETTERS].forEach((letter, i) => { value[letter.charCodeAt(0)] = i; });
  for (let i = 0, at = 0; i < text.length; i += 4) {
    const n = (value[text.charCodeAt(i)] << 18) | (value[text.charCodeAt(i + 1)] << 12) | (value[text.charCodeAt(i + 2)] << 6) | value[text.charCodeAt(i + 3)];
    for (let k = 16; k >= 0 && at < size; k -= 8) {
      out[at] = (n >> k) & 255;
      at += 1;
    }
  }
  return out;
};

/** @param {any} host { ctx, log, changed, disposed, lent?(name): the bytes as text from the plugin that keeps them, "" while they are read } */
exports.create = (host) => {
  const service = (name) => {
    try {
      return host.ctx.GetService(name);
    } catch {
      return null;
    }
  };
  const all = new Map(); // name -> { status: wait | ready | failed, id, used, bytes? }
  let clock = 0;

  function ready(name, bytes) {
    const entry = all.get(name);
    if (entry === undefined) {
      return;
    }
    const id = bytes == null || bytes.length === 0 ? null : service("Images")?.FromEncoded(bytes) ?? null;
    entry.id = id;
    entry.status = id === null ? "failed" : "ready";
    const old = [...all].filter(([, item]) => item.status === "ready").sort((a, b) => a[1].used - b[1].used);
    old.slice(0, Math.max(0, old.length - KEEP)).forEach(([gone, item]) => {
      service("Images")?.Release(item.id);
      all.delete(gone);
    });
  }

  /** { status, id } of a kept picture, read the first time it is asked for. */
  function get(name) {
    let entry = all.get(name);
    if (entry === undefined) {
      entry = { status: "wait", id: null, used: 0 };
      all.set(name, entry);
      if (host.lent === undefined) {
        task.spawn(async () => {
          let bytes = null;
          try {
            bytes = await service("App").ReadDataBytesAsync(FOLDER + "/" + name);
          } catch (error) {
            host.log("picture: " + String(error));
          }
          ready(name, bytes);
          if (!host.disposed()) {
            host.changed.Fire();
          }
        });
      }
    }
    if (host.lent !== undefined && entry.status === "wait") {
      const text = host.lent(name);
      if (typeof text === "string" && text !== "") {
        ready(name, text === "failed" ? null : exports.unpack(text));
      }
    }
    entry.used = clock += 1;
    return entry;
  }

  /** The bytes as text, for the plugin these pictures are lent to. */
  const lending = new Map();
  let lent = 0; // how many are ready to be taken: the other plugin is told when it changes
  function lend(name) {
    if (!lending.has(name)) {
      lending.set(name, "");
      task.spawn(async () => {
        const bytes = await service("App").ReadDataBytesAsync(FOLDER + "/" + name);
        lending.set(name, bytes == null ? "failed" : exports.pack(bytes));
        lent += 1;
        host.changed.Fire();
      });
    }
    const text = lending.get(name);
    if (text !== "") {
      lending.delete(name); // the other plugin has it now
    }
    return text;
  }

  /** Copies a picture, or the one on the clipboard when `path` is "". Its name; throws what went wrong, or "NOTHING". */
  async function take(path) {
    if (path !== "") {
      if (!/^([A-Za-z]:[\\/]|\/(?!\/))/.test(path)) {
        throw new Error("the whole path of a file on this computer is needed, such as C:/Users/ana/photo.png. To show one from the web, download it first");
      }
      if (!KINDS.includes(path.split(".").pop().toLowerCase())) {
        throw new Error("it must be a picture: " + KINDS.join(", "));
      }
    }
    const app = service("App");
    const windows = app.Platform === "windows";
    const name = "p" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36) + ".img";
    const env = { FRIDGE_SRC: path, FRIDGE_OUT: app.PluginDataDir() + "/" + FOLDER + "/" + name };
    const out = await service("Process").RunAsync(windows ? { program: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Sta", "-Command", WINDOWS], env, timeout: 40 } : { program: "/bin/sh", args: ["-c", UNIX], env, timeout: 40 });
    const bytes = await app.ReadDataBytesAsync(FOLDER + "/" + name);
    if (bytes == null || bytes.length === 0) {
      const said = String(out?.stderr ?? out?.error ?? "").trim();
      throw new Error(said === "" ? "it could not be read" : said.slice(0, 200));
    }
    all.set(name, { status: "wait", id: null, used: clock += 1 });
    ready(name, bytes);
    return name;
  }

  /** Deletes the copies no card shows and none could bring back. */
  async function tidy(used) {
    const files = (await service("App")?.ListDataDirAsync?.(FOLDER)) ?? [];
    for (const file of files) {
      const name = file.name ?? file.Name;
      if (typeof name === "string" && /^p[a-z0-9]+\.img/.test(name) && !used().has(name)) {
        await service("App").DeleteDataFileAsync(FOLDER + "/" + name);
      }
    }
  }

  return { get, take, lend, lent: () => lent, tidy, version: (name) => (all.get(name)?.status ?? "") + ":" + String(all.get(name)?.id ?? "") };
};
exports.KINDS = KINDS;
