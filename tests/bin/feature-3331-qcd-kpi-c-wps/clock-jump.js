"use strict";
// Preload (`node -r`) of one tests/bin/feature-3331-qcd-kpi-c-wps.js run. No case markers.
// Moves Date.now ahead by one hour when the first transcript is opened, so a deadline passes in the middle of the
// scan without a wait, and writes the transcripts opened to CLOCK_JUMP_LOG when the process ends.

const fs = require("node:fs");

const realNow = Date.now;
const realWrite = fs.writeFileSync;
const opened = new Set();
const note = (file) => {
  if (!String(file).endsWith(".jsonl") || String(file).includes("qcd-kpi-ledger")) return;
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
