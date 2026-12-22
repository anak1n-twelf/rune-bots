// Near-black avatar colours are drawn light enough to stand out; every other colour is left as it is.
const assert = require("node:assert/strict");
const Avatar = require("../avatar.js");

assert.equal(Avatar.legible("#2b2b33"), "#4e4e55");
assert.equal(Avatar.legible("#000000"), "#555555");
for (const color of Avatar.PALETTE.filter((c) => c !== "#2b2b33")) {
	assert.equal(Avatar.legible(color), color);
}
console.log("OK avatar colours");
