// Regenerates ../../call/public/avatar/finish.mjs, the ES module copy of finish.js for the voice call page.
//   node finish.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const bots = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function convert(source) {
  return "// Generated from bots/finish.js by bots/tools/bloub-port/finish.mjs. Do not edit.\n"
    + source.replace(/\r\n/g, "\n").replace("module.exports = F;", "export default F;");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(bots, "call", "public", "avatar", "finish.mjs"), convert(readFileSync(join(bots, "finish.js"), "utf8")));
}
