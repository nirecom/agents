"use strict";
// Learning why something is designed as it is (#3331): start -> files -> log -> history -> archive, ending as soon as it is clear.
const { step } = require("./lib/core");

const LOOKS = {
  files: "Look at the current files (Read/Grep/Glob).",
  log: "Look at `git log`.",
  history: "Grep docs/history.md for the keywords, then read the surrounding context.",
  archive: "Read docs/history/index.md, then the specific archive file it points at.",
};
const ORDER = Object.keys(LOOKS);
const look = (c, at) => c.go(at, [step(LOOKS[at]), step("Grep for keywords before reading a full file.")]);

const points = { start: { run: (c) => look(c, ORDER[0]) } };
ORDER.forEach((at, i) => {
  points[at] = {
    results: ["clear", "unclear"], resultNote: "clear when the answer is found, else unclear",
    run(c) {
      if (c.result === "clear") return c.done();
      return ORDER[i + 1] ? look(c, ORDER[i + 1]) : c.halt("stop", "the reason was found in none of the files, git log, docs/history.md and its archives; say so instead of guessing");
    },
  };
});

module.exports = { points };
