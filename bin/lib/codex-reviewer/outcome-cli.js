"use strict";
// bin/lib/codex-reviewer/outcome-cli.js — the command line of mcp-outcome.js for bin/lib/codex-reviewer.sh.
//   classify <work-dir> <prompt> <reply> <stderr> <read-log>  prints status=, kind=, reason=, unread= and unsafe=, one line each
//   without-prompt <prompt> <stderr>                          prints the stderr without the prompt codex repeats in it
// <work-dir> holds files.z and deleted.z (git ls-files -z before the launch) and, for a full test review, must-read.
// codex-reviewer.sh passes every path in its native form.
const fs = require("node:fs");
const path = require("node:path");
const { classifyOutcome, listed, unreadLine, unsafeTargets, withoutPrompt } = require("./mcp-outcome");

const read = (file) => fs.readFileSync(file,"utf8");
function readOrNull(file) {
  try { return read(file); } catch { return null; }
}

function filesBefore(workDir) {
  const [all, deleted] = ["files.z", "deleted.z"].map((name) => readOrNull(path.join(workDir, name)));
  if (all === null || deleted === null) return null;
  const gone = new Set(deleted.split("\0"));
  return all.split("\0").filter((f) => f !== "" && !gone.has(f));
}

const mustRead = (workDir) => (readOrNull(path.join(workDir, "must-read")) || "").split(/\r?\n/)
  .filter((l) => l.startsWith("must_read=")).map((l) => l.slice("must_read=".length));

function classify(workDir, prompt, reply, stderr, readLog) {
  const got = classifyOutcome({
    prompt: read(prompt), reply: read(reply), stderr: read(stderr), readLog: readOrNull(readLog),
    filesBefore: filesBefore(workDir), mustRead: mustRead(workDir),
  });
  const unread = got.unread || [];
  return [
    `status=${got.status}`, `kind=${got.kind || ""}`, `reason=${got.reason || ""}`,
    `unread=${unreadLine(unread)}`, `unsafe=${listed(unsafeTargets(unread))}`, "",
  ].join("\n");
}

const COMMANDS = { classify, "without-prompt": (prompt, stderr) => withoutPrompt(read(stderr), read(prompt)) };

const [command, ...args] = process.argv.slice(2);
process.stdout.write(COMMANDS[command](...args));
