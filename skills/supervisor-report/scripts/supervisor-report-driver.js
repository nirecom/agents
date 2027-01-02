#!/usr/bin/env node
"use strict";
// /supervisor-report in one call (#3331). Unlike the other drivers, it writes the record itself.
//   record [--session <sid>] --input <file: {categories, severity, detail, reporter}, each a string>
// The Session-ID of WORKTREE_NOTES.md comes before --session, and --session before CLAUDE_CODE_SESSION_ID;
// a Session-ID that names an ancestor of the running session stands for the running session (#3197).

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");
const { isSession } = require("../../../bin/workflow/lib/directive-args");
const { CATEGORIES, SEVERITY_VALUES } = require("../../../hooks/lib/supervisor-state-schema");
const { resolveSessionId } = require("../../../hooks/workflow-state/session-id");
const { ownerOfNotes } = require("../../../hooks/lib/notes-session-owner");

const { need, stop, oneLine } = F;
const CLI = "bin/supervisor-report";
const FIELDS = ["categories", "severity", "detail", "reporter"];

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const harmless = (text) => text.replace(/\s+/g, " ").replace(/[`$\\"\u0000-\u001f\u007f-\u009f]/g, "").replace(/ +/g, " ").trim();

function notedSession() {
  const top = F.exec("git", ["rev-parse", "--show-toplevel"]);
  let notes;
  try {
    notes = fs.readFileSync(`${(top.code === 0 && top.out.trim()) || "."}/WORKTREE_NOTES.md`, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return undefined;
    return stop(`WORKTREE_NOTES.md cannot be read: ${e.message}`);
  }
  return (/^Session-ID:[ \t]*(\S+)[ \t]*$/m.exec(notes) || [])[1];
}

function record(c) {
  const input = c.json(`{${FIELDS.join(", ")}}`);
  need(FIELDS.every((k) => typeof input[k] === "string"), `each of ${FIELDS.join(", ")} must be a string`);
  const categories = input.categories.split(",").map((v) => v.trim());
  need(categories.every((v) => CATEGORIES.includes(v)), `categories takes ${CATEGORIES.join(", ")}`);
  need(SEVERITY_VALUES.includes(input.severity), `severity takes ${SEVERITY_VALUES.join(", ")}`);
  const [detail, reporter] = [harmless(input.detail), harmless(input.reporter)];
  need(detail && reporter, "detail or reporter is empty once the unsafe characters are removed");
  const current = [c.sid, resolveSessionId()].find((v) => v && isSession(v));
  const sid = [ownerOfNotes(notedSession(), current), current].find((v) => v && isSession(v));
  need(sid, "no session id could be resolved, so nothing was recorded");
  const r = c.cli(CLI, ["--categories", categories.join(","), "--severity", input.severity, "--detail", detail, "--reporter", reporter, "--session-id", sid]);
  if (r.code !== 0) stop(`the observation was not recorded: ${oneLine(F.whyOf(CLI, r))}`);
  return c.answer("done");
}

F.runDriver({
  name: "supervisor-report",
  file: "skills/supervisor-report/scripts/supervisor-report-driver.js",
  check: () => null,
  points: { record: { input: "text", run: record } },
}, process.argv.slice(2));
