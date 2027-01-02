"use strict";
// Child of tests/hooks/feature-3383-pm-requests.js (#3383): runs one PM command and stops dead (exit 42) at argv.at:
// "request" = the pending request is written, the PM record is not; "record" = the PM record is written, the rename is
// not; "rename" = the request is renamed. Exit 43 = the command ended without reaching that point. No case markers.
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

require("./quarantine").install(cp);
const { tree, sid, prompt, cwd, at } = JSON.parse(process.argv[2]);
const io = require(path.join(tree, "hooks", "workflow-state", "state-io"));
const enqueue = require(path.join(tree, "hooks", "lib", "cron-jobs", "enqueue.js"));
const dir = path.join(os.homedir(), ".agents", "cron-jobs", "requests");
const pending = () => fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith(".pending.json"));

const write = io.updateTopLevel;
const guardedWrite = (...args) => {
  const waiting = pending();
  if (waiting && at === "request") process.exit(42);
  const out = write(...args);
  if (waiting && at === "record") process.exit(42);
  return out;
};
io.updateTopLevel = guardedWrite;
const commit = enqueue.commitPending;
enqueue.commitPending = (...args) => {
  const out = commit(...args);
  if (at === "rename") process.exit(42);
  return out;
};

const { runPmWriter } = require(path.join(tree, "hooks", "pm-session", "writer.js"));
const r = runPmWriter({ session_id: sid, hook_event_name: "UserPromptSubmit", prompt, cwd }, { now: () => Date.now(), updateTopLevel: guardedWrite });
process.stdout.write(JSON.stringify(r));
process.exitCode = 43;
