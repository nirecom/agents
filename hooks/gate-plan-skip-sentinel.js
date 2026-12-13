#!/usr/bin/env node
"use strict";
const { readHookInput } = require("./lib/read-stdin");
try { require("./lib/load-env").loadDefaultEnv(); } catch (_e) { /* fail-open */ }
const { OUTLINE_NOT_NEEDED_RE_DQ, DETAIL_NOT_NEEDED_RE_DQ, WRITE_TESTS_NOT_NEEDED_RE_DQ } =
  require("./lib/sentinel-patterns");
// #2256 S5-a2: Bash/runInTerminal/runCommands normalization (SSOT: hooks/lib/tool-command-text.js).
// The NOT_NEEDED regexes are ^...$ anchored, so each element must be matched on its own —
// a sentinel in a later runCommands element never survives the joined text.
const { isCommandTool, commandListOf } = require("./lib/tool-command-text");

// #1286: recorded-verdict allow-gate. Fail-open on any import error.
let resolveSessionId = null;
try {
  ({ resolveSessionId } = require("./workflow-state"));
} catch (_e) { /* fail-open */ }

// #1644: the allow rule itself lives in plan-skip-allowance.js, shared with the
// CLI door (bin/workflow --advance --status skipped). Only the WORDING of the
// allow reason belongs to this hook. Fail-open: an unimportable module simply
// never promotes to allow, exactly as before.
let hasRecordedSkipJudgment = null;
let isConfirmOffForStepSentinel = null;
try {
  ({ hasRecordedSkipJudgment, isConfirmOffForStepSentinel } =
    require("./workflow-state/plan-skip-allowance"));
} catch (_e) { /* fail-open */ }

function passThrough() { console.log("{}"); process.exit(0); }

// #3262: allow goes through the guarded builder. ctx.release names the declared release
// (hooks/lib/sentinel-patterns/ask-protected.js); without it, or outside its accepted form,
// an ask-protected sentinel yields none and the permissions.ask prompt still shows.
const output = require("./lib/permission-decision-output");
function allow(ctx, reason) {
  console.log(JSON.stringify(output.allow(ctx, reason)));
  process.exit(0);
}

function hasRecord(sid, step) {
  return !!sid && typeof hasRecordedSkipJudgment === "function"
    && hasRecordedSkipJudgment(sid, step) === true;
}

function isOff(step) {
  return typeof isConfirmOffForStepSentinel === "function"
    && isConfirmOffForStepSentinel(step) === true;
}

const r = readHookInput();
if (r.kind !== "ok") passThrough();
const input = r.input;
if (!input || !isCommandTool(input.tool_name)) passThrough();
// Per-element view: the anchored NOT_NEEDED regexes must be tested against each
// command on its own. anyElement(re) is true when any single element matches.
const elements = commandListOf(input.tool_name, input.tool_input)
  .map((e) => e.trim())
  .filter(Boolean);
if (elements.length === 0) passThrough();
const anyElement = (re) => elements.some((e) => re.test(e));

// Resolve session id fail-safe for the recorded-verdict check.
// Priority: WORKFLOW_SESSION_ID env var → resolveSessionId chain.
let resolvedSessionId = null;
try {
  const wsid = process.env.WORKFLOW_SESSION_ID;
  if (wsid && /^[A-Za-z0-9_-]+$/.test(wsid.trim())) {
    resolvedSessionId = wsid.trim();
  } else if (typeof resolveSessionId === "function") {
    resolvedSessionId = resolveSessionId({ sessionIdFromInput: input.session_id }) || null;
  }
} catch (_) { resolvedSessionId = null; }

// #1286: allow when a valid recorded verdict exists OR legacy CONFIRM_*=off.
// This read only lifts the ask prompt and takes no lock; the judgment is re-read under the
// skip owner lock when the skip is recorded (workflow-mark/not-needed-handlers.js).
if (anyElement(OUTLINE_NOT_NEEDED_RE_DQ)) {
  if (hasRecord(resolvedSessionId, "outline"))
    allow({ input }, "recorded-verdict: outline skip_judgment orchestrator+all_conditions_met — outline skip auto-approved.");
  if (isOff("outline"))
    allow({ input }, "CONFIRM_OUTLINE=off — outline skip auto-approved.");
}
if (anyElement(DETAIL_NOT_NEEDED_RE_DQ)) {
  if (hasRecord(resolvedSessionId, "detail"))
    allow({ input }, "recorded-verdict: detail skip_judgment orchestrator+all_conditions_met — detail skip auto-approved.");
  if (isOff("detail"))
    allow({ input }, "CONFIRM_DETAIL=off — detail skip auto-approved.");
}
if (anyElement(WRITE_TESTS_NOT_NEEDED_RE_DQ) && isOff("write_tests"))
  allow({ input, release: "confirm-tests-off" }, "CONFIRM_TESTS=off — write-tests skip auto-approved.");

passThrough();
