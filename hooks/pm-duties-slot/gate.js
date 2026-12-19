"use strict";
// The gate of a pm-duties slot (#3056 p3 S1-4, S1-5): whether this event is a PM duties delivery, decided only
// from facts that the event's own writes do not change (the detail plan's row table). It reads no assignment
// log and no PML2 record, so a slot never depends on the order of the hooks of one event.
//   gateOf(input, k) -> {timing, epoch?} to print part k, or null to print nothing.

const { readSidecar } = require("../lib/control-sidecar");
const { SESSION_ID_VALID_RE } = require("../workflow-state/state-io/core");
const S = require("../pm-session/schema");
const marks = require("../lib/pm-instructions/delivered-marks");

const EPOCH = "pm-clear-epoch.json";
// /pm-promote is not a slot event: its parts 1..n come from the queue its part 0 enqueued (user decision, detail row 6).
const NAMES = ["pm-init", "resume-session"];
const FROM_RE = /(?:^|\s)--from\s+(\S+)/;

const isSid = (v) => typeof v === "string" && SESSION_ID_VALID_RE.test(v);
const rawOf = (sid) => { try { return require("../workflow-state/state-io").readRawState(sid); } catch (_) { return null; } };

// sessionStart(sid, source): an active PM (written by an earlier event) gets the parts. A PM whose duties moved on
// (pm.successor_session_id set by a hand-over or /clear inherit) is retired: its resume gets none (#3056 p3).
function sessionStart(sid, source) {
  const raw = rawOf(sid);
  if (!S.isActivePm(raw) || raw.pm.successor_session_id) return null;
  return { timing: source === "compact" ? "compaction" : "session-start" };
}

// typed(sid, c): /pm-init by the prompt alone; --from when the origin holds a PM mark.
function typed(sid, c) {
  if (c.name === "pm-init") return { timing: "session-start" };
  const m = FROM_RE.exec(String(c.args || ""));
  return m && isSid(m[1]) && m[1] !== sid && S.hasPmMark(rawOf(m[1])) ? { timing: "session-start" } : null;
}

// afterClear(sid, input, k): the first prompts after a /clear, once per clear epoch and slot. The epoch is recorded
// when the parts go out or when the old sid turns out to hold no PM mark; an unreadable lineage records nothing.
function afterClear(sid, input, k) {
  const epoch = readSidecar(sid, EPOCH);
  if (!epoch || typeof epoch.id !== "string") return null;
  const mine = marks.read(sid, k);
  if (mine && mine.epoch === epoch.id) return null;
  const tp = typeof input.transcript_path === "string" && input.transcript_path ? require("../lib/branch-diff").toWindowsPath(input.transcript_path) : null;
  if (!tp) return null;
  const r = require("../workflow-state/inheritance/lineage").readClearOrigin(tp, sid);
  if (!r.origin) return null;
  if (S.hasPmMark(rawOf(r.origin))) return { timing: "session-start", epoch: epoch.id };
  marks.write(sid, k, { epoch: epoch.id });
  return null;
}

function userPrompt(sid, input, k) {
  const prompt = input.prompt;
  if (typeof prompt !== "string") return null;
  if (require("../lib/peer-address/probe").isProbe(prompt)) return null;
  const c = require("../lib/typed-slash-command").typedSlashCommand(prompt, NAMES);
  if (c) return typed(sid, c);
  return afterClear(sid, input, k);
}

function gateOf(input, k) {
  if (!input || typeof input !== "object") return null;
  const sid = input.session_id;
  if (!isSid(sid)) return null;
  if (input.hook_event_name === "SessionStart") return sessionStart(sid, input.source);
  if (input.hook_event_name === "UserPromptSubmit") return userPrompt(sid, input, k);
  return null;
}

module.exports = { gateOf };
