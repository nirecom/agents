"use strict";
// Creates or inherits the session's workflow state at SessionStart (#3380). Which upstream to inherit is decided by
// ./inherit-child.js (read-only); this process is the only writer and writes the state file at most once, so a
// killed hook leaves either no state or a whole one. An inheritance that runs out of time falls back to the
// initial state plus a notice; a broken upstream writes nothing (#1133/#1148).

const path = require("path");
const { spawnSync } = require("child_process");
const { createInitialState, writeState, readState } = require("../workflow-state");
const { withStateLock, StateLockTimeoutError } = require("../workflow-state/state-io/state-lock");
const { applyInheritance } = require("../workflow-state/inheritance/apply");
const { startContext } = require("./input");

const CHILD = path.join(__dirname, "inherit-child.js");
const CHILD_CAP_MS = 2000;
const CHILD_RESERVE_MS = 1500;
const LOCK_CAP_MS = 500;
const NOTICE_RESERVE_MS = 1000;
const CONTINUATION_SOURCES = Object.freeze(["resume", "compact"]);

const messageOf = (e) => (e && e.message) || String(e);
const isLockTimeout = (e) => e instanceof StateLockTimeoutError || Boolean(e && e.name === "StateLockTimeoutError");

function note(text) {
  try { process.stderr.write(`session-start: ${text}\n`); } catch (_) { /* fail-open */ }
}

// askChild(request, dl) -> the child's verdict, or null when it ran out of time or failed.
function askChild(request, dl) {
  const timeout = dl.sliceMs(CHILD_CAP_MS, CHILD_RESERVE_MS);
  if (timeout <= 0) return null;
  try {
    const r = spawnSync(process.execPath, [CHILD], {
      input: JSON.stringify(request), encoding: "utf8", timeout, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    });
    if (r.error || r.status !== 0) return null;
    const v = JSON.parse(r.stdout);
    return v && typeof v === "object" ? v : null;
  } catch (_) {
    return null;
  }
}

// writeInitial(sid, initial, dl) -> null, or the reason the state file could not be written. A state another
// process wrote in the meantime wins.
function writeInitial(sid, initial, dl) {
  const wait = dl.sliceMs(LOCK_CAP_MS, NOTICE_RESERVE_MS);
  try {
    if (wait <= 0) throw new Error("no time left to write it");
    withStateLock(sid, () => {
      if (!readState(sid)) writeState(sid, initial);
    }, { deadlineAt: Date.now() + wait });
    return null;
  } catch (e) {
    note(`writeState failed for ${sid}: ${messageOf(e)}`);
    return messageOf(e);
  }
}

// inherit(sid, initial, verdict, dl) -> {result} | {timedOut: true} | {error}.
function inherit(sid, initial, verdict, dl) {
  const wait = dl.sliceMs(LOCK_CAP_MS, NOTICE_RESERVE_MS);
  if (wait <= 0) return { timedOut: true };
  try {
    return { result: applyInheritance(sid, initial.created_at, verdict.upstreamSid, {
      granularity: verdict.granularity, initialState: initial, deadlineAt: Date.now() + wait,
    }) };
  } catch (e) {
    note(`inheritance failed for ${sid}: ${messageOf(e)}`);
    return isLockTimeout(e) ? { timedOut: true } : { error: messageOf(e) };
  }
}

// setupState(input, dl) -> {stateWriteError, inheritedFromSessionId, inheritanceResult, inheritDecision,
// inheritCandidateSid} — the fields buildInheritanceNotice takes, plus the write failure.
function setupState(input, dl) {
  const out = { stateWriteError: null, inheritedFromSessionId: null, inheritanceResult: null, inheritDecision: null, inheritCandidateSid: null };
  const sid = input.sessionId;
  if (!sid || readState(sid)) return out;

  const ctx = Object.assign(startContext(), { transcript_path: input.transcriptPath });
  const initial = createInitialState(sid, ctx);

  if (CONTINUATION_SOURCES.includes(input.source) && !input.agentId) {
    const verdict = askChild({ sessionId: sid, source: input.source, transcriptPath: input.transcriptPath, ctx, agentId: input.agentId }, dl);
    out.inheritDecision = verdict ? verdict.decision : "timed-out";
    out.inheritCandidateSid = verdict ? verdict.candidateSessionId : null;
    if (verdict && verdict.upstreamSid) {
      const r = inherit(sid, initial, verdict, dl);
      if (r.result) {
        out.inheritanceResult = r.result;
        out.inheritedFromSessionId = verdict.upstreamSid;
        return out;
      }
      if (r.error) {
        out.stateWriteError = r.error;
        return out;
      }
      out.inheritDecision = "timed-out";
      out.inheritCandidateSid = verdict.upstreamSid;
    }
  }
  out.stateWriteError = writeInitial(sid, initial, dl);
  return out;
}

module.exports = { setupState };
