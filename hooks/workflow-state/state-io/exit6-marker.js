"use strict";
// hooks/workflow-state/state-io/exit6-marker.js — the exit-6 residual-HIGH accept marker (#3267, moved from
// bin/accept-exit6-residual). The marker binds to the current exit-6 terminal (<format>-terminal.txt
// lines 2-3), so it never outlives that terminal; the wrapper guard (_rwc_exit6_cleared) and
// hasUnresolvedReviewCycle compare the same two values. Writers: bin/accept-exit6-residual and the
// review-residual accept (loop-accept.js).

const fs = require("fs");
const CD = require("./control-dir");

const MARKERS = Object.freeze({
  "outline-plan": "outline-plan-exit6-accepted.txt",
  "detail-plan": "detail-plan-exit6-accepted.txt",
  "security-plan": "review-plan-security-exit6-accepted.txt",
  "security-code": "security-code-exit6-accepted.txt",
  "test-review": "review-tests-exit6-accepted.txt",
});

// readLines(file) -> string[] | null (null when the file does not exist; other errors throw).
function readLines(file) {
  try {
    return fs.readFileSync(file, "utf8").split(/\r?\n/);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function markerValue(lines, key) {
  const hit = (lines || []).find((l) => l.startsWith(`${key}=`));
  return hit === undefined ? null : hit.slice(key.length + 1);
}

// terminalOf(sid, format) -> {rc, fp, ledger} of <format>-terminal.txt, or null when there is none.
function terminalOf(sid, format) {
  const lines = readLines(CD.controlPath(sid, `${format}-terminal.txt`));
  if (!lines) return null;
  return { rc: lines[0] || "", fp: lines[1] || "", ledger: lines[2] || "" };
}

const markerBody = (reason, terminal) =>
  `accepted_at=${new Date().toISOString()}\nreason=${reason}\nterminal_fp=${terminal.fp}\nterminal_ledger=${terminal.ledger}\n`;

// markerMatches(lines, terminal) -> the marker binds to this terminal (lines 2 and 3).
const markerMatches = (lines, terminal) =>
  !!lines && markerValue(lines, "terminal_fp") === terminal.fp && markerValue(lines, "terminal_ledger") === terminal.ledger;

// isExit6Accepted(sid, format) -> true when the exit-6 terminal of format has a matching marker.
function isExit6Accepted(sid, format) {
  const t = terminalOf(sid, format);
  if (!t || t.rc !== "6" || !MARKERS[format]) return false;
  return markerMatches(readLines(CD.controlPath(sid, MARKERS[format])), t);
}

// writeExit6Marker(sid, format, reason) -> "accepted" | "already" | "replaced"; throws {code} when the
// format has no marker (2) or the terminal is not an exit 6 (2). reason is one line.
function writeExit6Marker(sid, format, reason) {
  const marker = MARKERS[format];
  if (!marker) throw Object.assign(new Error(`unknown format ${JSON.stringify(format)}`), { code: 2 });
  const file = CD.controlPath(sid, marker, { forWrite: true });
  const terminalFile = CD.controlPath(sid, `${format}-terminal.txt`);
  const t = terminalOf(sid, format);
  if (!t) throw Object.assign(new Error(`no exit-6 terminal for ${format} (${terminalFile}); there is no residual to accept`), { code: 2 });
  if (t.rc !== "6") {
    throw Object.assign(new Error(`the ${format} terminal ended with exit ${t.rc || "?"}, not 6; there is no residual to accept`), { code: 2 });
  }
  const body = markerBody(reason, t);
  try {
    fs.writeFileSync(file, body, { flag: "wx" });
    return "accepted";
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  if (markerMatches(readLines(file), t)) return "already";
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw err;
  }
  return "replaced";
}

module.exports = { MARKERS, terminalOf, isExit6Accepted, writeExit6Marker, markerValue };
