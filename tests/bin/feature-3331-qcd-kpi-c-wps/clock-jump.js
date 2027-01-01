"use strict";
// Preload (`node -r`) of one tests/bin/feature-3331-qcd-kpi-c-wps.js run. No case markers.
// Moves Date.now ahead by one hour when the first transcript is opened, so a deadline passes in the middle of the
// scan without a wait, and writes the transcripts opened to CLOCK_JUMP_LOG when the process ends.
// Only a .jsonl under CLAUDE_TRANSCRIPT_BASE_DIR is a transcript: the ledger and the cron jobs log are read before the
// deadline is set, and a jump there would move the deadline too.

const fs = require("node:fs");
const path = require("node:path");

// comparable(p) -> p absolute with the separators of this OS, in lower case on Windows.
const comparable = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
const BASE = comparable(process.env.CLAUDE_TRANSCRIPT_BASE_DIR) + path.sep;

const realNow = Date.now;
const realWrite = fs.writeFileSync;
const opened = new Set();
const note = (file) => {
  if (!String(file).endsWith(".jsonl") || !comparable(String(file)).startsWith(BASE)) return;
  opened.add(String(file));
  Date.now = () => realNow() + 3600000;
};
const spy = (owner, name) => {
  const real = owner[name];
  owner[name] = function (file, ...rest) {
    note(file);
    return real.call(this, file, ...rest);
  };
};
for (const name of ["readFileSync", "openSync", "createReadStream", "readFile", "open"]) spy(fs, name);
for (const name of ["readFile", "open"]) spy(fs.promises, name);
process.on("exit", () => realWrite(process.env.CLOCK_JUMP_LOG, JSON.stringify([...opened])));
