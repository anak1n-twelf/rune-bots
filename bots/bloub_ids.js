// The names of what bloub_core.js draws, so a list or a check of an id does not load its engine: that took a fifth of the
// plugin's start. test/startup.test.js compares them with the engine's.
module.exports = {
  SHAPES: [
    "circle", "pebble", "squircle", "capsule", "triangle", "hexagon", "cloud", "droplet",
    "square", "diamond", "pentagon", "ghost", "jellyfish", "octopus", "spark", "flower",
  ],
  EXPRESSIONS: [
    "neutral", "attentive", "surprised", "excited", "happy", "laughing", "angry", "sad",
    "scared", "wary", "confused", "curious", "proud", "shy", "unimpressed", "sleepy",
  ],
  CHARACTERS: ["nexo", "vita", "cloe", "malu", "yoshi", "fred"],
  BODY_RADIUS: 100,
  HALF_VIEWBOX: 158,
};
