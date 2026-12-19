"use strict";
// hooks/workflow-gate/reentry-exit-guard.js — PreToolUse pre-check of an accept sentinel (#3267 S7). An exit
// that does not apply to the step, or whose applicability cannot be judged, is refused here, before the
// permissions.ask dialog, with the exits that do apply. The handlers re-check the same predicates inside
// their state lock (the backstop). Only the ask-protected names that carry an acceptKind are judged; a call
// acceptedFormViolation refuses is left to that guard.

const { spawnSync } = require("child_process");
const { acceptedFormViolation, commandTextsOf } = require("../lib/sentinel-patterns/ask-protected");
const { normalizeCwd } = require("../lib/path-normalize");

const ECHO_RE = /^echo "<<WORKFLOW_([A-Za-z0-9_]+)(?:: ([^"]*))?>>"$/;

// The Bash call's cwd, else the hook's own: the repo the baseline HEAD and the accepted manifest come from.
const repoOf = (toolInput) => normalizeCwd(toolInput && toolInput.cwd) || process.cwd();

function headOf(dir) {
  const r = spawnSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", "HEAD"],
    { encoding: "utf8", timeout: 2000, windowsHide: true });
  const out = r.status === 0 ? String(r.stdout || "").trim() : "";
  return out === "" ? null : out;
}

// deniedExit(toolName, toolInput, sid) -> the refusal message, or null when the call passes this guard.
function deniedExit(toolName, toolInput, sid) {
  if (toolName !== "Bash" || acceptedFormViolation(toolName, toolInput) !== null) return null;
  const texts = commandTextsOf(toolName, toolInput);
  const m = texts.length === 1 ? ECHO_RE.exec(texts[0]) : null;
  if (!m || !sid) return null;
  const { exitOfName, judgeExit, availableExits, exitsText } = require("../workflow-state/reentry/available-exits");
  const exit = exitOfName(m[1]);
  if (!exit || !exit.step) return null;
  const { parseAcceptReason, reasonText } = require("../workflow-state/reentry");
  // A malformed reason passes: the handler reports it and writes nothing.
  const parsed = parseAcceptReason(m[2]);
  if (parsed === null) return null;
  if (parsed.step !== exit.step || parsed.kind !== exit.kind) {
    return `workflow-gate: WORKFLOW_${m[1]} does not apply — its reason names step=${parsed.step} kind=${parsed.kind}, ` +
      `but this sentinel is the exit step=${exit.step} kind=${exit.kind}; write the sentinel's own step= and kind=.`;
  }
  const { readState } = require("../workflow-state/state-io");
  let view;
  try { view = readState(sid); } catch { view = null; }
  const repo = repoOf(toolInput);
  const head = exit.kind === "run-tests-baseline-unobserved" ? headOf(repo) : null;
  const o = { sid, step: exit.step, kind: exit.kind, overLimit: parsed.overLimit, view, head, repo };
  const verdict = judgeExit(o);
  if (verdict.applicable) return null;
  const why = view ? reasonText(verdict.reason) : "the workflow state of this session cannot be read";
  return `workflow-gate: WORKFLOW_${m[1]} does not apply to ${exit.step} now — ${why}.\n` +
    exitsText(availableExits(o));
}

module.exports = { deniedExit };
