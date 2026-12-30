"use strict";
// hooks/lib/verbatim-display/owed.js — what the registrations of a session still ask of this Stop (#3382):
// the bodies the user has not seen, and the procedures to resume once a body was shown.

const { markOf, marksIn, isReadable } = require("../stop-block-count");
const { isAfter } = require("./match");
const { queryDisplay, readSince } = require("./query");
const { registeredKinds, REPORT_KIND, FINDINGS_KIND } = require("./registry");

const SESSION_CLOSE = { command: "/session-close", steps: ["pre_final_report_gate", "final_report"] };
const RESUME = { [REPORT_KIND]: SESSION_CLOSE, [FINDINGS_KIND]: SESSION_CLOSE };
const SETTLED = ["complete", "skipped"];

const resumeMarkOf = (entry) => markOf("display-resume", entry.id);

function hasOpenStep(sid, steps) {
  const state = require("../../workflow-state/state-io").readState(sid);
  return Boolean(state && state.steps) && steps.some((s) => !SETTLED.includes((state.steps[s] || {}).status));
}

function needsResume(sid, { kind, status, entry }, input) {
  if (status !== "shown" || !RESUME[kind] || !hasOpenStep(sid, RESUME[kind].steps)) return false;
  const tail = readSince(input, entry.registered_at);
  if (!isReadable(tail)) return false;
  return !marksIn(tail.entries.filter((e) => isAfter(e, entry.registered_at))).has(resumeMarkOf(entry));
}

// owedOf(sid, input) -> {displays, unshown, resume}; displays holds every registered kind with its query answer.
// A resume is owed only once nothing is left unshown.
function owedOf(sid, input) {
  const displays = registeredKinds(sid).map((kind) => ({ kind, ...queryDisplay(sid, kind, { input }) }));
  const unshown = displays.filter((d) => d.status === "unshown");
  const resume = unshown.length > 0 ? [] : displays.filter((d) => needsResume(sid, d, input))
    .map((d) => ({ command: RESUME[d.kind].command, mark: resumeMarkOf(d.entry) }));
  return { displays, unshown, resume };
}

module.exports = { owedOf };
