"use strict";
// The nightly runner's files under resolveLogDir() (#3228 reopen D4): the job log nightly-jobs.jsonl (rotated
// .1 newest .. .3 oldest) and the nightly install marker nightly-install.json {ts, scheduler, node}. Written by
// bin/nightly-jobs (runner rows, --mark-installed, --clear-install-marker); read for existence only by the
// QCD-KPI block, so a missing ledger is told apart as ran / installed-but-never-ran / not installed.

const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_MAX_ROTATED, resolveLogDir } = require("./jsonl-rotating-log");
const { toWindowsPath } = require("./branch-diff");

const LOG_NAME = "nightly-jobs.jsonl";
const MARKER_NAME = "nightly-install.json";

const logPath = () => path.join(toWindowsPath(resolveLogDir()), LOG_NAME);
const markerPath = () => path.join(toWindowsPath(resolveLogDir()), MARKER_NAME);

function logExists() {
  const live = logPath();
  const files = [live];
  for (let i = 1; i <= DEFAULT_MAX_ROTATED; i++) files.push(`${live}.${i}`);
  return files.some((p) => fs.existsSync(p));
}

const markerExists = () => fs.existsSync(markerPath());

// writeMarker({scheduler, node}) — replaces the marker; throws when it cannot be written.
function writeMarker(info) {
  const file = markerPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ts: new Date().toISOString(), scheduler: info.scheduler, node: info.node }) + "\n");
  fs.renameSync(tmp, file);
}

const clearMarker = () => fs.rmSync(markerPath(), { force: true });

module.exports = { LOG_NAME, MARKER_NAME, logPath, markerPath, logExists, markerExists, writeMarker, clearMarker };
