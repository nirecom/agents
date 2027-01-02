"use strict";
// The job log of the cron jobs (#3383), one JSON row per line: `start` and `end` rows of a job, and `decision` rows.
// Rotated by jsonl-rotating-log; readRows returns the oldest row first. Callers remove credentials from the texts.

const fs = require("node:fs");
const files = require("./files");
const { appendJsonlRotating, withLock } = require("../jsonl-rotating-log");

function append(event, row) {
  // --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
  // deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
  migrateLegacyLog();
  // --- END temporary: nightly-jobs → cron-jobs migration ---
  return appendJsonlRotating(files.logPath(), { ts: new Date().toISOString(), ...row, event });
}

const appendStart = (row) => append("start", row);
const appendEnd = (row) => append("end", row);
const appendDecision = (row) => append("decision", row);

function rowsOf(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (_) { return []; }
  const rows = [];
  for (const line of text.split("\n")) {
    let row = null;
    try { row = JSON.parse(line); } catch (_) { /* empty or cut short */ }
    if (row && typeof row === "object" && !Array.isArray(row)) rows.push(row);
  }
  return rows;
}

// readRows() -> every readable row of every generation.
function readRows() {
  let generations = files.generationsOf(files.logPath()).reverse();
  // --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
  // deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
  generations = [...files.generationsOf(files.legacyLogPath()).reverse(), ...generations];
  // --- END temporary: nightly-jobs → cron-jobs migration ---
  return generations.flatMap(rowsOf);
}

module.exports = { appendStart, appendEnd, appendDecision, readRows };

// --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
// deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
// migrateLegacyLog({rename}) -> {ok, error}: gives each generation of the old log its new name, oldest first, under the
// new log's own lock. One that cannot be renamed keeps its old name, and readRows still reads it.
function migrateLegacyLog(deps = {}) {
  const rename = deps.rename || fs.renameSync;
  const pairs = files.generationsOf(files.legacyLogPath()).map((from, i) => [from, files.generationsOf(files.logPath())[i]]).reverse();
  if (!pairs.some(([from]) => fs.existsSync(from))) return { ok: true, error: null };
  let error = null;
  try {
    withLock(`${files.logPath()}.lock`, {}, () => {
      for (const [from, to] of pairs) {
        try {
          if (fs.existsSync(from) && !fs.existsSync(to)) rename(from, to);
        } catch (e) {
          error = e.code || e.message;
        }
      }
    });
  } catch (e) {
    error = e.code || e.message;
  }
  return { ok: error === null, error };
}
module.exports.migrateLegacyLog = migrateLegacyLog;
// --- END temporary: nightly-jobs → cron-jobs migration ---
