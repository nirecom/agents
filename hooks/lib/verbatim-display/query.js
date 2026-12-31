"use strict";
// hooks/lib/verbatim-display/query.js — the one answer to "has the user seen the body of this kind?" (#3382).
// none | unreadable (no body) | unshown | undecidable (body, transcript not judgeable) | shown.

const TR = require("../transcript-reader");
const { locateTranscript } = require("../transcript-reader/locate");
const { isShownIn, timeOf } = require("./match");
const REG = require("./registry");

// The start of the current workflow cycle; a registration made before it belongs to an earlier one.
function cycleStart(sid) {
  try {
    const state = require("../../workflow-state/state-io").readState(sid);
    const at = Date.parse(state.steps.workflow_init.updated_at);
    return Number.isFinite(at) ? at : -Infinity;
  } catch (_) {
    return -Infinity;
  }
}

// A CLI has no hook input, so it finds the transcript by sid; null when there is none.
function cliInput(sid) {
  const hit = locateTranscript({ session_id: sid, cwd: process.cwd() });
  return hit ? { session_id: sid, transcript_path: hit.path } : null;
}

// readSince(input, since) -> the turn tail that reaches back to `since` (an ISO time).
function readSince(input, since) {
  return TR.readTurnTail({ input, reachedBy: (e) => timeOf(e) <= Date.parse(since) });
}

const undecidable = (reason) => ({ status: "undecidable", reason });

function judge(sid, kind, entry, input) {
  if (entry.shown_at) return { status: "shown" };
  const from = input || cliInput(sid);
  if (!from) return undecidable("no-input");
  const tail = readSince(from, entry.registered_at);
  if (isShownIn(entry.body, tail.entries, entry.registered_at)) {
    try {
      REG.markShown(sid, kind, entry.id);
    } catch (e) {
      process.stderr.write(`verbatim-display: shown_at not recorded for ${kind}: ${e.message}\n`);
    }
    return { status: "shown" };
  }
  if (tail.entries.length === 0) return undecidable("transcript-unreadable");
  if (tail.undecidable) return undecidable(tail.complete === false ? "transcript-incomplete" : "transcript-not-flushed");
  return { status: "unshown" };
}

// queryDisplay(sid, kind, {input}) -> {status, entry, body, entries, reason?}. input is a hook's stdin object; entry and
// body are the latest registration of the cycle, entries all of them; reason says why the status could not be judged.
function queryDisplay(sid, kind, { input } = {}) {
  const reg = REG.readRegistry(sid, kind);
  if (reg.state !== "ok") {
    const none = { status: reg.state, entry: null, body: null, entries: [] };
    return reg.state === "unreadable" ? { ...none, reason: "registry-unreadable" } : none;
  }
  const start = cycleStart(sid);
  const entries = reg.entries.filter((e) => Date.parse(e.registered_at) >= start);
  const entry = entries[entries.length - 1];
  if (!entry) return { status: "none", entry: null, body: null, entries };
  return { ...judge(sid, kind, entry, input), entry, body: entry.body, entries };
}

module.exports = { queryDisplay, cycleStart, cliInput, readSince };
