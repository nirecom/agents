"use strict";
// hooks/confirm-checkpoint/user-verified.js — the USER_VERIFIED check of confirm-checkpoint.js: the
// release dialog opens only for the PR head the Stop hook asked the echo for. Fail-closed: a forge
// failure or any check it cannot complete denies and points at bin/pr-link. A delivery with no PR
// (direct push, bootstrap) and a suspended workflow skip the check. On every path a bug fix also shows
// its reproduction result beside the dialog; one that cannot be read denies unless the workflow is
// suspended (#3229).

const { spawnSync } = require("child_process");

const MEMBER = "user_verification";
const UNREADABLE = "reproduction-unreadable";

function deny(cause, shown) {
  let reason;
  try {
    reason = require("../lib/confirm-continuation").echoDeniedReason(MEMBER, cause, shown || {});
  } catch (_) {
    reason = `[confirm-plan] USER_VERIFIED denied (${cause}): present the release PR again (bin/pr-link --session <sid>) and close the turn.`;
  }
  writeDeny(reason);
}

// denyUnreadable(sid, why) -> never returns: the deny whose exits settle the reproduction, not the PR.
function denyUnreadable(sid, why) {
  recordDenyFinding(sid, UNREADABLE, "the reproduction result must be recorded or waived");
  const exits = [
    `[confirm-plan] USER_VERIFIED denied (${UNREADABLE}): ${why}`,
    "The user would approve this bug fix without seeing how its reproduction ended. Settle it, then ask for the release again:",
    `- Record the post-fix run: \`reproduction-evidence run --session ${sid} --script <path>\`.`,
    "- Or waive it: ask with AskUserQuestion (metadata.source=reproduction-evidence.waive), echo " +
      `<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: <reason>>>, then run \`reproduction-evidence disclose --session ${sid}\`.`,
  ];
  let noExitWorks = true;
  try { noExitWorks = why === require("../lib/reproduction-result").STATE_UNREADABLE; } catch (_) { /* a broken reader fails both exits too */ }
  if (noExitWorks) {
    exits.push("- When the state file cannot be repaired, both exits above fail: run /enforce-workflow-off.");
  }
  let reason = exits.join("\n");
  try { reason = require("../lib/conv-lang").withConvLang(reason); } catch (_) { /* the bare reason still guides */ }
  writeDeny(reason);
}

function writeDeny(reason) {
  process.stdout.write(JSON.stringify({
    decision: "block",
    reason,
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  }));
  process.exit(0);
}

function recordDenyFinding(sid, cause, next) {
  if (!sid) return;
  try {
    require("../lib/supervisor-state-writer").appendFinding(sid, {
      categories: ["workflow"], severity: "notice", reporter: "confirm-checkpoint",
      detail: `confirm-checkpoint: USER_VERIFIED denied (${cause}) — ${next || "the release PR must be presented again"}`,
    });
  } catch (_) { /* the finding is advisory */ }
}

function stagedFiles(cwd) {
  try {
    const r = spawnSync("git", ["-C", cwd, "diff", "--cached", "--name-only"], { encoding: "utf8", timeout: 5000, windowsHide: true });
    if (r.status !== 0) return [];
    return r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch (_) {
    return [];
  }
}

// deliversWithoutPr(sid, cwd) -> true only for a delivery that provably has no PR to present; any
// read failure answers false (the check runs).
function deliversWithoutPr(sid, cwd) {
  try {
    const state = require("../workflow-state/state-io").readState(sid) || {};
    const push = state.steps && state.steps.push_branch;
    return Boolean(push && push.decision === "bootstrap") ||
      require("../workflow-state/session-profile").resolveSessionProfile(state, sid, { repoDir: cwd }).deliveryPath === "direct";
  } catch (_) {
    return false;
  }
}

// emitContext(lines, ctx) -> never returns: the dialog's surrounding text, then exit 0.
function emitContext(lines, ctx) {
  let text = ctx;
  try { text = require("../lib/conv-lang").withConvLang(ctx); } catch (_) { /* the bare context still informs */ }
  process.stdout.write(JSON.stringify({
    systemMessage: lines.join("\n"),
    hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text },
  }));
  process.exit(0);
}

const lineOf = (head) => require("../lib/pr-link").prLine(head.url, head.number, head.headSha);

// settledElsewhere(sid, cwd) -> whether workflow-gate.js lets the echo through; its own refusal
// carries the reason, so this hook stays silent and keeps the state for the echo after it.
function settledElsewhere(sid, cwd) {
  const { action } = require("../workflow-gate/user-verified-audit").judgeUserVerifiedAudit(sid, cwd);
  if (action !== "approve" && action !== "none") return false;
  return require("../workflow-gate/user-verified-pm-review").checkUserVerifiedPmReview(sid, cwd).ok === true;
}

// reproductionOf(sid) -> the result to show beside the dialog; without a session judge() denies on its own.
function reproductionOf(sid) {
  if (!sid) return { kind: "not-required", line: "", why: "" };
  try {
    return require("../lib/reproduction-result").resultOf(sid);
  } catch (_) {
    return { kind: "unreadable", line: "", why: "the reproduction result cannot be read" };
  }
}

function suspended(sid) {
  try {
    return require("../lib/presentation-pending").isSuspended(sid) === true;
  } catch (_) {
    return false;
  }
}

// judge(sid, cwd, result) -> {head} (open the dialog) | {silent: true} | {cause, shown}. The result is
// judged before enterDialog, which spends the one echo the Stop hook asked for.
function judge(sid, cwd, result) {
  if (!sid) return { cause: "unverifiable-session" };
  const head = require("../lib/pr-link").readHead(cwd);
  if (require("../lib/presentation-pending").isSuspended(sid)) return { head: head.ok ? head : null };
  if (!head.ok) return { cause: "unverifiable-head", shown: { reason: head.reason } };
  const shown = { line: lineOf(head) };
  const gate = require("./dialog-gate");
  const unasked = gate.presentedCause(sid, MEMBER, head.headSha);
  if (unasked) return { cause: unasked, shown };
  if (!settledElsewhere(sid, cwd)) return { silent: true };
  if (result && result.kind === "unreadable") return { cause: UNREADABLE };
  const cause = gate.enterDialog(sid, MEMBER, head.headSha);
  return cause ? { cause, shown } : { head };
}

// handleUserVerified({input, sid}) -> never returns: writes the dialog context or the deny and exits.
function handleUserVerified({ input, sid }) {
  const { toWindowsPath } = require("../lib/branch-diff");
  const { resolveInputCwd } = require("../lib/resolve-cwd");
  const cwd = toWindowsPath(resolveInputCwd((input.tool_input && input.tool_input.cwd) || input.cwd));
  // The standalone check comes first: a compound command never reaches the dialog, direct push included.
  try {
    const command = require("../lib/tool-command-text").commandTextOf(input.tool_name, input.tool_input);
    require("./standalone-echo").denyUnlessStandalone(command, "USER_VERIFIED", sid, input.tool_name);
  } catch (_) {
    deny("not-standalone");
  }
  const stagedLines = () => {
    const staged = stagedFiles(cwd);
    return [`[user-verified] staged=${staged.length}`].concat(staged.map((f) => `[user-verified] staged-file=${f}`));
  };
  const result = reproductionOf(sid);
  const emitDialog = (lines, ctx) => (result.kind === "shown"
    ? emitContext(lines.concat([`[user-verified] ${result.line}`]), `${ctx}\nThe post-fix reproduction run of this bug fix ended as:\n${result.line}`)
    : emitContext(lines, ctx));
  if (sid && deliversWithoutPr(sid, cwd)) {
    if (result.kind === "unreadable" && !suspended(sid)) denyUnreadable(sid, result.why);
    emitDialog(stagedLines(), "The release dialog approves a direct push; no PR is presented on this path.");
  }
  let verdict;
  try {
    verdict = judge(sid, cwd, result);
  } catch (_) {
    verdict = { cause: "check-threw" };
  }
  if (verdict.silent) process.exit(0);
  if (verdict.cause === UNREADABLE) denyUnreadable(sid, result.why);
  if (verdict.cause) {
    recordDenyFinding(sid, verdict.cause);
    deny(verdict.cause, verdict.shown);
  }
  const { head } = verdict;
  // Facts only: the dialog itself carries the Allow/Deny choice.
  if (!head) emitDialog(stagedLines(), "The workflow is suspended; the release dialog opens without a PR check.");
  emitDialog(stagedLines().concat([`[user-verified] pr=${head.url} (#${head.number} ${head.headSha.slice(0, 7)})`]),
    `The release dialog shows this PR head:\n${lineOf(head)}`);
}

module.exports = { MEMBER, handleUserVerified, judge, deliversWithoutPr };
