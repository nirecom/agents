"use strict";
// The session's accepted review-tests gaps (#3267): one JSON line {kind, row, reason} per gap the
// user accepted. The key is kind + TAB + row, where row is the exact text the gate prints after
// `HIGH=<kind> `, so an accept covers that one row only, never another row of the same kind.

const fs = require("node:fs");
const { flat } = require("./format");

const CONTROL_DIR = "../../../../hooks/workflow-state/state-io/control-dir";
const NAME = "write-tests-accepted-gaps.jsonl";
const keyOf = (kind, row) => kind + "\t" + flat(row);

// controlDirModule() -> the control-dir module, or null in a tree that ships the gate without hooks/.
function controlDirModule() {
  try { return require(CONTROL_DIR); } catch (e) {
    if (e.code === "MODULE_NOT_FOUND" && String(e.message).includes("control-dir")) return null;
    throw e;
  }
}

// acceptedKeys(sid) -> Set of keys; empty when there is no session or no ledger. Empty demotes
// nothing, so every HIGH still stops the Completion.
function acceptedKeys(sid) {
  const keys = new Set();
  const cd = sid ? controlDirModule() : null;
  if (!cd) return keys;
  let text;
  try { text = fs.readFileSync(cd.controlPath(sid, NAME), "utf8"); } catch (e) {
    if (e.code === "ENOENT") return keys;
    throw e;
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const g = JSON.parse(line);
      if (g && typeof g.kind === "string" && typeof g.row === "string") keys.add(keyOf(g.kind, g.row));
    } catch (_) { /* a torn line accepts nothing */ }
  }
  return keys;
}

// recordAccepted(sid, kind, row, reason) -> appends one ledger line.
function recordAccepted(sid, kind, row, reason) {
  fs.appendFileSync(require(CONTROL_DIR).controlPath(sid, NAME, { forWrite: true }), JSON.stringify({ kind, row, reason }) + "\n");
}

// demoteAccepted(lists, keys) -> {kept: lists without accepted entries, accepted: the entries removed}.
function demoteAccepted(lists, keys) {
  const accepted = [];
  const kept = lists.map((list) => list.filter((e) => {
    if (!keys.has(keyOf(e.kind, e.row))) return true;
    accepted.push(e);
    return false;
  }));
  return { kept, accepted };
}

module.exports = { NAME, keyOf, acceptedKeys, recordAccepted, demoteAccepted };
