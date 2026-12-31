"use strict";
// The result files of bin/aws-scan under AWS_STATE_DIR (#3331): reuse of a recent one, and saving.
const fs = require("fs");
const path = require("path");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { ScanError } = require("./aws");

const REUSE_MS = 4 * 3600 * 1000;

function openDir(value) {
  const dir = path.resolve(toWindowsPath(value));
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    throw new ScanError(`AWS_STATE_DIR cannot be created (${e.code})`);
  }
  return dir;
}

const fileOf = ({ dir, verb, now }, ext) => path.join(dir, `${verb}-${now.toISOString().slice(0, 10).replace(/-/g, "")}.${ext}`);

// recentScreen(target) -> the screen lines of a complete result of the same UTC day, profile and region, or null.
function recentScreen(target) {
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(fileOf(target, "json"), "utf8"));
  } catch {
    return null;
  }
  const age = target.now - Date.parse(saved?.scannedAt);
  const usable = age >= 0 && age < REUSE_MS && saved.complete === true && Array.isArray(saved.screen)
    && saved.profile === target.profile && saved.region === target.region && fs.existsSync(fileOf(target, "md"));
  return usable ? saved.screen : null;
}

function writeWhole(file, text) {
  const partial = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(partial, text, { mode: 0o600 });
  fs.renameSync(partial, file);
}

// save(): the JSON comes last, since it alone makes the result reusable. A refusal stays reusable; a failed call does not.
function save(target, { data, summary, screen }, failures) {
  const { verb, profile, region, now } = target;
  const complete = !failures.some((f) => f.status === "failed");
  writeWhole(fileOf(target, "md"), `${summary.join("\n")}\n`);
  writeWhole(fileOf(target, "json"), `${JSON.stringify({ verb, scannedAt: now.toISOString(), profile, region, complete, screen, ...data, failures }, null, 2)}\n`);
}

module.exports = { openDir, recentScreen, save };
