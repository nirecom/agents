"use strict";
// The names the hook's code composed for a session (#3326), newest last, KEEP at most. The hook keeps those it gave in
// its own record (./record.js: composed). Those bin/session-name printed are in
// <WORKFLOW_STATE_DIR>/<sid>.control/issue-title-composed.json {names}, which only that CLI writes and the hook only reads.

const fs = require("fs");
const { withStateLock } = require("../lib/supervisor-state-writer/lock");
const { controlPath } = require("../workflow-state/state-io/control-dir");
const { KEEP, publish } = require("./record");

const COMPOSED_FILE = "issue-title-composed.json";

// addName(list, name) -> a new list with name as its newest entry; no list counts as an empty one.
const addName = (list, name) => [...(list || []).filter((n) => n !== name), name].slice(-KEEP);

// readComposed(sid) -> the names the CLI printed for sid; [] when the file is absent, malformed or unreadable.
function readComposed(sid) {
  try {
    const { names } = JSON.parse(fs.readFileSync(controlPath(sid, COMPOSED_FILE), "utf8"));
    return Array.isArray(names) ? names.filter((n) => typeof n === "string" && n !== "") : [];
  } catch {
    return [];
  }
}

// recordComposed(sid, name) -> whether name was added to the CLI's file; never throws.
function recordComposed(sid, name) {
  try {
    const file = controlPath(sid, COMPOSED_FILE, { forWrite: true });
    return withStateLock(file, () => publish(sid, COMPOSED_FILE, { names: addName(readComposed(sid), name) })) === true;
  } catch {
    return false;
  }
}

module.exports = { COMPOSED_FILE, addName, readComposed, recordComposed };
