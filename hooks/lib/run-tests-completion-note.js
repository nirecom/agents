"use strict";
// The one line a run_tests completed without proof leaves in the Final Report and the PR body:
// UNRUNNABLE accept (#2501 D5-7), baseline auto-accept (#2688) or the user's accept of block
// rows (#3093). Read from the run_tests
// annotations only (CPR-SSOT); a later run tombstones them, so a session whose final run was
// green prints nothing. baseline-preexisting (a proof, not an accept) is not disclosed; new
// failure lines a baseline saw (#2956) are, whatever the basis.

const path = require("path");
const { autoCause } = require(path.join(__dirname, "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence", "disposition"));

const UNRUNNABLE_ACCEPT_BASIS = "unrunnable-accepted";
const BASELINE_AUTO_BASIS = "baseline-auto-accepted";
const BASELINE_BLOCK_ACCEPT_BASIS = "baseline-block-accepted";
// Written by the pre-#2688 user grant and the #3067 approval; only read here, never written again.
const BASELINE_UNOBSERVED_BASIS = "baseline-unobserved-accepted";
const LEGACY_USER_BASIS = "baseline-user-accepted";
const PROVEN_CLASSES = ["preexisting", "preexisting-inherited"];

function oneLine(v) {
  return String(v).replace(/[\r\n]+/g, " ").slice(0, 200);
}

function unrunnableLine(entry) {
  const count = Number.isInteger(entry.unrunnable_count) ? entry.unrunnable_count : "?";
  const runtimes = entry.unrunnable_runtimes ? oneLine(entry.unrunnable_runtimes) : "unknown";
  const reason = entry.unrunnable_accept_reason ? oneLine(entry.unrunnable_accept_reason) : "(none)";
  return `- Unverified tests: ${count} UNRUNNABLE accepted (missing runtimes: ${runtimes}; reason: ${reason})`;
}

// Every classified entry without a pre-existing proof was auto-accepted (record refuses otherwise),
// except the paths the user approved (#3067), which `approved` excludes.
function autoLine(entry, approved = new Set()) {
  const entries = (entry.baseline_classification && Array.isArray(entry.baseline_classification.entries))
    ? entry.baseline_classification.entries : [];
  const auto = entries.filter((e) => e && !PROVEN_CLASSES.includes(e.class) && !approved.has(e.path));
  if (approved.size > 0 && auto.length === 0) return null;
  const causes = [...new Set(auto.filter((e) => e.detail).map(autoCause))].join(", ") || "unknown";
  const note = typeof entry.baseline_note === "string" && entry.baseline_note !== "" ? `\`${oneLine(entry.baseline_note).replace(/`/g, "'")}\`` : "(none)"; // code span: no markdown, no @mention notice
  return `- Unverified tests: ${auto.length} failing test(s) auto-accepted without baseline proof ` +
    `(causes: ${oneLine(causes)}; note: ${note})`;
}

const LEGACY_LINE = "- Unverified tests: failing tests accepted by the user before #2688 (legacy grant; details not re-read)";

// The rows the user accepted (#3093 block rows; #3067 rows in a legacy state), then the run's auto rows.
function acceptedLines(entry, rows, reasonText, what) {
  const tests = Array.isArray(rows) ? rows.filter((t) => t && typeof t === "object") : [];
  const details = [...new Set(tests.map((t) => t.detail).filter(Boolean))].join(", ") || "unknown";
  const reason = typeof reasonText === "string" && reasonText !== "" ? oneLine(reasonText).replace(/`/g, "'") : "(none)";
  const line = `- Unverified tests: ${tests.length} failing test(s) accepted by the user ${what} ` +
    `(details: ${oneLine(details)}; reason: \`${reason}\`)`;
  return [line, autoLine(entry, new Set(tests.map((t) => t.path)))];
}

function legacyUnobservedLines(entry) {
  const acc = entry.baseline_unobserved_accept && typeof entry.baseline_unobserved_accept === "object"
    ? entry.baseline_unobserved_accept : {};
  return acceptedLines(entry, acc.tests, acc.reason, "without a base observation");
}

// basisLine(entry) — the disclosure lines of the completion basis (possibly empty).
function basisLine(entry) {
  if (entry.completion_basis === UNRUNNABLE_ACCEPT_BASIS) return [unrunnableLine(entry)];
  if (entry.completion_basis === BASELINE_AUTO_BASIS) return [autoLine(entry)];
  if (entry.completion_basis === BASELINE_BLOCK_ACCEPT_BASIS) {
    return acceptedLines(entry, entry.baseline_block_accept, entry.unrunnable_accept_reason, "with no base comparison");
  }
  if (entry.completion_basis === BASELINE_UNOBSERVED_BASIS) return legacyUnobservedLines(entry);
  if (entry.completion_basis === LEGACY_USER_BASIS) return [LEGACY_LINE];
  return [];
}

// #2956 S9: new failure lines a baseline record saw, kept past later runs (not a RUN_TOMBSTONE),
// so they are disclosed whatever basis completed the step. One line per path.
function newLinesLines(entry) {
  const seen = entry.baseline_new_lines_seen;
  if (!seen || typeof seen !== "object" || Array.isArray(seen)) return [];
  return Object.keys(seen).sort().filter((p) => seen[p] && typeof seen[p] === "object").map((p) => {
    const s = seen[p];
    const head = Array.isArray(s.head) ? s.head.map(String).join("; ") : "";
    return oneLine(`- Baseline new failure lines: ${p} (${s.count} new lines, ${s.class}: ${head})`);
  });
}

// completionNote(entry) — the lines for a run_tests entry, or null when nothing needs disclosing.
function completionNote(entry) {
  if (!entry || entry.status !== "complete") return null;
  const lines = basisLine(entry).filter((l) => l !== null).concat(newLinesLines(entry));
  return lines.length === 0 ? null : lines.join("\n");
}

// #3229 S9: a waived reproduction run (WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED) is disclosed in the same shape;
// no later run_tests or reproduction run removes it.
const REPRODUCTION_WAIVER_STEP = "write_code";
const REPRODUCTION_WAIVER_KEY = "reproduction_waiver";

// reproductionWaiverReason(state) — the recorded waiver reason, or null.
function reproductionWaiverReason(state) {
  const entry = state && state.steps && state.steps[REPRODUCTION_WAIVER_STEP];
  const v = entry ? entry[REPRODUCTION_WAIVER_KEY] : null;
  const reason = v && typeof v === "object" ? v.reason : v;
  return typeof reason === "string" && reason.trim() !== "" ? oneLine(reason.trim()) : null;
}

function reproductionLine(reason) {
  return `- Unverified reproduction: ${oneLine(reason)}`;
}

// readCompletionNote(sessionId) — the same lines from the session's state; null on any error.
function readCompletionNote(sessionId) {
  try {
    const { readState } = require(path.join(__dirname, "..", "workflow-state", "state-io"));
    const state = readState(sessionId);
    const lines = [completionNote(state && state.steps && state.steps.run_tests)];
    const reason = reproductionWaiverReason(state);
    if (reason !== null) lines.push(reproductionLine(reason));
    const present = lines.filter((l) => l !== null);
    return present.length === 0 ? null : present.join("\n");
  } catch {
    return null;
  }
}

module.exports = {
  UNRUNNABLE_ACCEPT_BASIS, BASELINE_AUTO_BASIS, BASELINE_BLOCK_ACCEPT_BASIS, BASELINE_UNOBSERVED_BASIS, REPRODUCTION_WAIVER_STEP,
  REPRODUCTION_WAIVER_KEY, completionNote, readCompletionNote, reproductionWaiverReason, reproductionLine,
};
