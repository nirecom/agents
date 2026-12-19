"use strict";
// hooks/lib/sentinel-patterns/ask-protected.js — SSOT of the ask-protected workflow sentinels (#3262).
// A sentinel listed here carries a human approval: settings.json permissions.ask holds one row per entry
// (askRow), so the user sees an ask prompt before the echo runs. That prompt only fires for the forms the
// row matches — a Bash call whose whole command is the echo — so every other form (a `&&` chain,
// runInTerminal, runCommands, PowerShell, Monitor) is not an accepted emission, and no PreToolUse hook may
// approve one of these sentinels outside a declared release (hooks/lib/ask-protected-guard.js).
// tests/hooks/feature-3262-ask-protected-ssot.js keeps askRow equal to the settings.json rows both ways;
// bin/print-ask-protected-sentinels --settings-ask-rows renders them.

const { isCommandTool, commandListOf } = require("../tool-command-text");

const STANDALONE_BASH = Object.freeze([Object.freeze({ tool: "Bash", shape: "standalone-echo" })]);

// [name, options] — name is the part after `WORKFLOW_`; prefix entries take a step suffix. presents
// names the presentation member the sentinel approves (hooks/lib/presentation-members.js, #2935).
const ROWS = [
  ["USER_VERIFIED", { presents: "user_verification" }],
  ["CLARIFY_INTENT_NOT_NEEDED"],
  ["WRITE_TESTS_NOT_NEEDED", { declaredReleases: [{ id: "confirm-tests-off", hook: "gate-plan-skip-sentinel" }] }],
  ["REVIEW_SECURITY_NOT_NEEDED"],
  ["ENFORCE_WORKTREE_OFF"],
  ["ENFORCE_WORKFLOW_OFF"],
  ["ENFORCE_WORKTREE_OFF_EMERGENCY"],
  ["ENFORCE_WORKFLOW_OFF_EMERGENCY"],
  ["ISSUE_CLOSE_VERIFIED"],
  ["CONFIRM_INTENT", { presents: "intent" }],
  ["CONFIRM_OUTLINE", { presents: "outline" }],
  ["CONFIRM_DETAIL", { presents: "detail" }],
  ["RUN_TESTS_UNRUNNABLE_ACCEPTED", { acceptKind: "run-tests-unrunnable" }],
  ["RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED", { acceptKind: "run-tests-baseline-unobserved" }],
  ["RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED"],
  ["REVIEW_TESTS_WARNINGS_ACCEPTED", { acceptKind: "review-tests-warnings" }],
  ["GLOSSARY_ACCEPTED"],
  ["SUPERVISOR_VERDICT_ACCEPTED"],
  ["ABORT_ACCEPTED"],
  ["CONVENTIONAL_AUDIT_CHOSEN"],
  ["THIS_PR_FINDING_ACCEPTED"],
  ["REENTRY_APPROVED_", { prefix: true, acceptKind: "reentry-approval" }],
  ["REVIEW_RESIDUAL_ACCEPTED_", { prefix: true, acceptKind: "review-residual" }],
  ["HIGH_REJECT_ACCEPTED"],
  ["REPRODUCTION_UNVERIFIED_ACCEPTED"],
];

function entryOf([name, opts = {}]) {
  const prefix = opts.prefix === true;
  const entry = {
    name,
    prefix,
    askRow: `Bash(echo "<<WORKFLOW_${name}${prefix ? "*" : ""}: *>>")`,
    acceptedForms: STANDALONE_BASH,
    declaredReleases: Object.freeze((opts.declaredReleases || []).map((r) => Object.freeze({ ...r }))),
  };
  if (opts.acceptKind) entry.acceptKind = opts.acceptKind;
  if (opts.presents) entry.presents = opts.presents;
  return Object.freeze(entry);
}

const ASK_PROTECTED = Object.freeze(ROWS.map(entryOf));

// An exact name must not be followed by [A-Z0-9_] (ISSUE_CLOSE_VERIFIED_END is another sentinel); a
// prefix name needs a step suffix.
const DETECTORS = ASK_PROTECTED.map((e) => ({
  name: e.name,
  re: new RegExp(`<<WORKFLOW_${e.name}${e.prefix ? "[A-Za-z0-9_]" : "(?![A-Z0-9_])"}`),
}));

// askProtectedNamesIn(text) -> string[] — the ask-protected names the text carries, in SSOT order.
function askProtectedNamesIn(text) {
  if (typeof text !== "string" || text === "") return [];
  return DETECTORS.filter((d) => d.re.test(text)).map((d) => d.name);
}

// commandTextsOf(toolName, toolInput) -> string[] — the shell texts a call runs: the per-element view
// for the command tools, otherwise tool_input.command when it is a non-empty string (PowerShell, Monitor).
function commandTextsOf(toolName, toolInput) {
  if (!toolInput || typeof toolInput !== "object") return [];
  if (isCommandTool(toolName)) return commandListOf(toolName, toolInput);
  return typeof toolInput.command === "string" && toolInput.command !== "" ? [toolInput.command] : [];
}

const namesInCall = (toolName, toolInput) =>
  [...new Set(commandTextsOf(toolName, toolInput).flatMap(askProtectedNamesIn))];

// The whole command is one double-quoted echo of one sentinel — the shape the ask rows match. A bare
// body is a standalone echo too, so its handler reports the malformed form (it changes no state).
const STANDALONE_ECHO_RE = /^echo "<<WORKFLOW_[A-Za-z0-9_]+(?:: [^"\\`$\r\n]*)?>>"$/;
// One echo whose body carries a character the standalone shape refuses (named in the refusal).
const ONE_ECHO_LOOSE_RE = /^echo "<<WORKFLOW_[A-Za-z0-9_]+: [^"]*>>"$/;

// acceptedFormViolation(toolName, toolInput) -> string | null — null when the call carries no
// ask-protected sentinel or is one standalone Bash echo; otherwise the reason it is not accepted.
function acceptedFormViolation(toolName, toolInput) {
  const names = namesInCall(toolName, toolInput);
  if (names.length === 0) return null;
  const label = names.map((n) => `WORKFLOW_${n}`).join(", ");
  if (toolName !== "Bash") {
    return `${label} is ask-protected: it takes effect only as a standalone Bash echo, not through ${toolName}.`;
  }
  const texts = commandTextsOf(toolName, toolInput);
  // Untrimmed: the ask rows match the command as issued, so padding would skip the ask dialog.
  const one = texts.length === 1 && names.length === 1 ? texts[0] : null;
  if (one !== null && !STANDALONE_ECHO_RE.test(one) && ONE_ECHO_LOOSE_RE.test(one)) {
    return `${label} is ask-protected: its reason must not contain a quote, backslash, backtick, $ or line break.`;
  }
  if (one === null || !STANDALONE_ECHO_RE.test(one)) {
    return `${label} is ask-protected: it takes effect only as a standalone Bash echo, never chained or combined with another command, with no leading or trailing whitespace.`;
  }
  return null;
}

// Release preconditions, read at run time. confirm-tests-off: the sentinel door's CONFIRM_TESTS=off.
const RELEASE_CONDITIONS = {
  "confirm-tests-off": () => {
    try {
      return require("../../workflow-state/plan-skip-allowance").isConfirmOffForStepSentinel("write_tests") === true;
    } catch (_) {
      return false;
    }
  },
};

// releaseApplies(id, toolName, toolInput) -> boolean — the call is the accepted form of the one sentinel
// declaring release `id`, and the release's precondition holds now.
function releaseApplies(id, toolName, toolInput) {
  const owner = ASK_PROTECTED.find((e) => e.declaredReleases.some((r) => r.id === id));
  const condition = RELEASE_CONDITIONS[id];
  if (!owner || typeof condition !== "function") return false;
  const names = namesInCall(toolName, toolInput);
  if (names.length !== 1 || names[0] !== owner.name) return false;
  if (acceptedFormViolation(toolName, toolInput) !== null) return false;
  return condition() === true;
}

module.exports = { ASK_PROTECTED, askProtectedNamesIn, commandTextsOf, acceptedFormViolation, releaseApplies };
