"use strict";
// Holds or fails the rename that puts companion-precheck.json in place. Two ways in, so the test does
// not care how the worker renames: `node --require` patches fs, and the mv stand-in runs it as a script.
// Env: RENAME_MODE hang|fail, CASE_DIR (note: renamed, with the PID that was in it; the file
// `release` ends a hang).

const fs = require("node:fs");
const path = require("node:path");

function hit() {
  const dir = process.env.CASE_DIR;
  fs.appendFileSync(path.join(dir, "renamed"), `${process.pid}\n`);
  const cell = new Int32Array(new SharedArrayBuffer(4));
  // 40 s, well past the check: a hang that ends by itself would look like a stopped one.
  for (let i = 0; process.env.RENAME_MODE === "hang" && i < 400&& !fs.existsSync(path.join(dir, "release")); i++) {
    Atomics.wait(cell, 0, 0, 100);
  }
  throw new Error("rename-shim: the rename did not happen");
}

if (require.main === module) {
  try { hit(); } catch { process.exit(1); }
}
const isRecord = (to) => path.basename(String(to)) === "companion-precheck.json";
const { renameSync, rename } = fs;
const renameAsync = fs.promises.rename;
fs.renameSync = (from, to) => (isRecord(to) ? hit() : renameSync(from, to));
fs.rename = (from, to, cb) => {
  if (!isRecord(to)) { rename(from, to, cb); return; }
  try { hit(); } catch (e) { cb(e); }
};
fs.promises.rename = async (from, to) => (isRecord(to) ? hit() : renameAsync(from, to));
