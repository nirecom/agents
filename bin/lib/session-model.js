"use strict";
// Which model family a session runs on, and the family that reviews its issue filings (#3342).
// The transcript comes first: the record of the session start does not follow a later model change.
//   sessionModelOf(sid) -> {family: "opus"|"sonnet"|"haiku"|"unknown", source: "transcript"|"session-start"|"unknown"}
//   reviewerModelFor(family) -> "sonnet" for an opus session, else "opus"

const path = require("path");
const HOOKS = path.join(__dirname, "..", "..", "hooks");
const { readTurnTail } = require(path.join(HOOKS, "lib", "transcript-reader"));
const { locateTranscript } = require(path.join(HOOKS, "lib", "transcript-reader", "locate"));
const { readState } = require(path.join(HOOKS, "workflow-state"));

const SYNTHETIC = "<synthetic>";

function familyOf(model) {
  const hit = /(?:^|-)(opus|sonnet|haiku)(?:-|$)/.exec(model);
  return hit ? hit[1] : "unknown";
}

// answeredModel(entry) -> the model that wrote an answer of the session itself, or "".
function answeredModel(entry) {
  if (!entry || entry.type !== "assistant" || entry.isSidechain === true) return "";
  const model = entry.message && entry.message.model;
  return typeof model === "string" && model !== SYNTHETIC ? model : "";
}

function transcriptModel(sid) {
  const at = locateTranscript({ session_id: sid, cwd: process.cwd() });
  if (!at) return "";
  const tail = readTurnTail({ input: { session_id: sid, transcript_path: at.path }, reachedBy: (e) => answeredModel(e) !== "" });
  return tail.entries.map(answeredModel).filter(Boolean).pop() || "";
}

function startModel(sid) {
  const state = readState(sid);
  const id = state && state.session_model && state.session_model.id;
  return typeof id === "string" ? id : "";
}

function sessionModelOf(sid) {
  for (const [source, read] of [["transcript", transcriptModel], ["session-start", startModel]]) {
    let model = "";
    try { model = read(sid); } catch { /* an unreadable source is skipped; the next one answers */ }
    if (model) return { family: familyOf(model), source };
  }
  return { family: "unknown", source: "unknown" };
}

const reviewerModelFor = (family) => (family === "opus" ? "sonnet" : "opus");

module.exports = { sessionModelOf, reviewerModelFor };
