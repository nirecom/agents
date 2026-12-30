"use strict";
// The face of this directory to bin/lib/codex-launch.sh; prints key=value lines.
//   cli.js check                       state=ok | state=limited, reset_at=<ISO>, text=<line>
//   cli.js classify <prompt> <stderr>  class=<class>; for usage-limit also text=<line>, and reset_at=<ISO> once recorded
// Exit: 0 printed; 1 an input file cannot be read; 2 usage error.

const fs = require("fs");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { classify } = require("./classify");
const { parseResetAt } = require("./reset-time");
const { readLimit, writeLimit } = require("./limit-record");
const { limitText } = require("./limit-text");

const limitLines = (resetAt) => [...(resetAt ? [`reset_at=${resetAt.toISOString()}`] : []), `text=${limitText(resetAt)}`];

function check() {
  const resetAt = readLimit(new Date());
  return resetAt ? ["state=limited", ...limitLines(resetAt)] : ["state=ok"];
}

function record(text) {
  const now = new Date();
  const resetAt = parseResetAt(text, now);
  try {
    return resetAt && writeLimit(resetAt, now);
  } catch {
    return null; // an unrecorded time promises a recovery nobody would wait for
  }
}

function classifyFiles(promptPath, stderrPath) {
  const read = (p) => fs.readFileSync(toWindowsPath(p), "utf8");
  const found = classify(read(stderrPath), read(promptPath));
  const head = `class=${found.class}`;
  return found.class === "usage-limit" ? [head, ...limitLines(record(found.text))] : [head];
}

function main(argv) {
  if (argv[0] === "check" && argv.length === 1) return check();
  if (argv[0] === "classify" && argv.length === 3) return classifyFiles(argv[1], argv[2]);
  process.stderr.write("usage: cli.js check | classify <prompt-file> <stderr-file>\n");
  process.exit(2);
}

try {
  process.stdout.write(main(process.argv.slice(2)).map((l) => `${l}\n`).join(""));
} catch (e) {
  process.stderr.write(`codex-launch: ${(e && e.message) || e}\n`);
  process.exit(1);
}
