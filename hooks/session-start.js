#!/usr/bin/env node
"use strict";
// Claude Code SessionStart hook, the first of two (#3380): creates or inherits the workflow state, then prints what
// the session needs from its first turn (session id, recorded step statuses, language, the PM duties of a PM
// session). It starts no child process except the inheritance lookup of a resume / compact without a state file, and
// every lock wait has a deadline, so a slow or failed repair cannot cost the session this output.
// Everything slower is in session-start-followup.js.

const { SESSION_ID_ANNOUNCE_PREFIX } = require("./lib/session-announce");
const { createDeadline } = require("./lib/hook-deadline");
const { getStatePath, recordSessionModel, SESSION_ID_VALID_RE } = require("./workflow-state");
const { readSessionStartInput } = require("./session-start/input");
const { setupState } = require("./session-start/state-setup");
const { recordedStatusLines } = require("./session-start/workflow-status");

// Must equal the settings.json SessionStart timeout (seconds) x 1000.
const HOOK_TIMEOUT_MS = 5000;
const TAIL_RESERVE_MS = 400;
const LOCK_CAP_MS = 500;
// Kept back from every lock wait for assembling and printing the output.
const NOTICE_RESERVE_MS = 1000;
const dl = createDeadline({ hookTimeoutMs: HOOK_TIMEOUT_MS });
const lockSlice = () => dl.sliceMs(LOCK_CAP_MS, NOTICE_RESERVE_MS);

const input = readSessionStartInput("session-start", "session id not recorded");
const sessionId = input.sessionId;

let setup = { stateWriteError: null };
try {
  setup = setupState(input, dl);
} catch (_) { /* fail-open */ }

// Freeze which model drives this session, and with it the verbose-prompt flag. Skipped when the state file was not
// written: appendEvents would create the very file the refusal left out.
if (sessionId && !setup.stateWriteError) {
  try {
    const resolved = require("./lib/model-identity").resolveModelId({ model: input.model });
    const wait = lockSlice();
    if (resolved && wait > 0) recordSessionModel(sessionId, resolved, { deadlineAt: Date.now() + wait });
  } catch (_) { /* fail-open */ }
}

// #2668: whether SessionStart output may carry sessionTitle is unverified, so a resume (or a /clear, #3056) only arms the
// mark with its source; the first UserPromptSubmit gives the name again (user-prompt-submit-issue-title/title.js).
if (sessionId && (input.source === "resume" || input.source === "clear") && !setup.stateWriteError) {
  try {
    if (typeof sessionId === "string" && SESSION_ID_VALID_RE.test(sessionId)) {
      require("./lib/session-name").armResumeMark(sessionId, input.source);
    }
  } catch (_) { /* fail-open */ }
}

const lines = [];
let anchorCount = 0;
if (sessionId) {
  // This line is itself lineage evidence: a compacted / forked transcript copies the attachment forward, which is
  // how readLineageAncestors recovers the ancestor when no forkedFrom row exists.
  lines.push(`${SESSION_ID_ANNOUNCE_PREFIX}${sessionId}`);
  try { lines.push(`State file: ${getStatePath(sessionId)}`); } catch (_) { /* invalid sid: omit the line */ }
  anchorCount = lines.length;
  try {
    lines.push(...require("./session-start/inheritance-notice").buildInheritanceNotice(
      Object.assign({ sessionId, sessionSource: input.source }, setup)));
  } catch (_) { /* fail-open */ }
  if (setup.stateWriteError) {
    lines.push(
      `WARNING: workflow state file could NOT be created for this session — ${setup.stateWriteError}. ` +
      "Workflow step state is not persisted; run /workflow-init to re-establish it."
    );
  }
}
lines.push("", ...recordedStatusLines(sessionId));
try {
  const convLang = require("./lib/conv-lang").getConvLangInjection();
  if (convLang) lines.push(convLang);
} catch (_) { /* fail-open */ }
// The hardening line, only when the model is already known and matched.
try {
  const verbosePrompt = require("./lib/verbose-prompt").getVerbosePromptInjection(sessionId);
  if (verbosePrompt) lines.push(verbosePrompt);
} catch (_) { /* fail-open */ }

let pm = null;
try {
  const D = require("./lib/pm-instructions/delivery");
  const p = D.prepare(sessionId, { deadline: dl, reserveMs: TAIL_RESERVE_MS, cwd: input.cwd, local: true });
  // A PM whose duties could not be assembled is told so; silence would look like a session with no role.
  pm = p.kind === "failed" ? D.fallbackNote(p.reason) : p.face || p.text || null;
} catch (_) { /* fail-open */ }
// #3280: this turn already carries every reinject payload, so the call count restarts here; after /compact the PM
// block is also armed to ride the next turn once (#3056).
try {
  const R = require("./lib/periodic-reinject");
  const lockWaitMs = lockSlice();
  if (lockWaitMs > 0 && input.source === "compact") R.armOnce(sessionId, ["pm"], { lockWaitMs });
  else if (lockWaitMs > 0) R.resetCount(sessionId, { lockWaitMs });
} catch (_) { /* fail-open */ }
try { if (input.source === "clear") require("./pm-session/clear-handover").arm(sessionId); } catch (_) { /* fail-open */ }

const additionalContext = require("./lib/hook-output-budget")
  .finishOutput(lines, anchorCount, pm, sessionId, { split: true, deadlineAt: Date.now() + lockSlice() });
// Claude Code drops a top-level additionalContext without an error: the model gets only this nested form.
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
