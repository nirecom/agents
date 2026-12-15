"use strict";
// hooks/confirm-checkpoint/user-verified.js — the USER_VERIFIED check of confirm-checkpoint.js
// (#2935 S10): the release dialog is reached only on a receipt formed from a PR presentation
// (bin/pr-link's record, converted by the Stop hook) whose head SHA is the PR head now. Order: the
// receipt (one recovery try when absent) -> the current head (one forge read) -> the match -> spend
// then consume -> the dialog's own record (writer user-verified-dialog, spent) -> the context.
// Fail-closed: a forge failure or any check it cannot complete denies and points at bin/pr-link; an
// explicit user approval does not override a head mismatch. The staged summary and the `pr=` line
// moved here from the retired show-user-verified-context.js, so recording and checking share one process.
// Exception: a direct-push delivery has no PR, so it gets the staged context without the PR check
// (after the standalone-echo check, which every delivery passes first).

const { spawnSync } = require("child_process");

const MEMBER = "user_verification";
const STEP = "user_verification";

function deny(cause) {
  let reason;
  try {
    reason = require("../lib/confirm-continuation").presentAgainReason(MEMBER, cause);
  } catch (_) {
    reason = `[confirm-plan] USER_VERIFIED denied (${cause}): present the release PR again (bin/pr-link --session <sid>) and close the turn.`;
  }
  process.stdout.write(JSON.stringify({
    decision: "block",
    reason,
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  }));
  process.exit(0);
}

function recordDenyFinding(sid, cause) {
  if (!sid) return;
  try {
    require("../lib/supervisor-state-writer").appendFinding(sid, {
      categories: ["workflow"], severity: "notice", reporter: "confirm-checkpoint",
      detail: `confirm-checkpoint: USER_VERIFIED denied (${cause}) — the release PR must be presented again`,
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

// readReceiptOnce(sid, input) -> {ok, receipt} | {ok:false, reason}: an absent receipt is recovered
// from the unspent bin/pr-link record once (recoverPending, #2935 b1).
function readReceiptOnce(sid, input) {
  const PR = require("../lib/presentation-receipt");
  let read = PR.readReceipt(sid, STEP);
  if (!read.ok && read.reason === "absent") {
    const rec = require("./receipt-recovery").recoverReceipt({ sid, step: STEP, member: MEMBER, input });
    if (rec.written) read = PR.readReceipt(sid, STEP);
  }
  if (!read.ok && read.reason === "unreadable") PR.discardReceipt(sid, STEP);
  return read;
}

// isDirectDelivery(sid, cwd) -> true only when the session provably delivers by direct push (no PR to
// present). The named exception to the PR check; any read failure answers false (the check runs).
function isDirectDelivery(sid, cwd) {
  try {
    const state = require("../workflow-state/state-io").readState(sid) || {};
    return require("../workflow-state/session-profile").resolveSessionProfile(state, sid, { repoDir: cwd }).deliveryPath === "direct";
  } catch (_) {
    return false;
  }
}

// emitContext(systemMessage, ctx) -> never returns: the dialog's surrounding text, then exit 0.
function emitContext(lines, ctx) {
  let text = ctx;
  try { text = require("../lib/conv-lang").withConvLang(ctx); } catch (_) { /* the bare context still informs */ }
  process.stdout.write(JSON.stringify({
    systemMessage: lines.join("\n"),
    hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text },
  }));
  process.exit(0);
}

// judge(sid, input, cwd) -> {pass:true, receipt, head} | {pass:false, cause}.
function judge(sid, input, cwd) {
  if (!sid) return { pass: false, cause: "unverifiable-session" };
  const read = readReceiptOnce(sid, input);
  if (!read.ok) return { pass: false, cause: read.reason === "unreadable" ? "unreadable-receipt" : "no-receipt" };
  const head = require("../lib/pr-link").readHead(cwd);
  if (!head.ok) return { pass: false, cause: "unverifiable-head" };
  const m = require("../lib/presentation-receipt").matchReceipt(read.receipt, { identity: { headSha: head.headSha } });
  return m.ok ? { pass: true, receipt: read.receipt, head } : { pass: false, cause: m.cause };
}

// handleUserVerified({input, sid}) -> never returns: writes the dialog context or the deny and exits.
function handleUserVerified({ input, sid }) {
  const { toWindowsPath } = require("../lib/branch-diff");
  const { resolveInputCwd } = require("../lib/resolve-cwd");
  const cwd = toWindowsPath(resolveInputCwd((input.tool_input && input.tool_input.cwd) || input.cwd));
  const stagedLines = (staged) => [`[user-verified] staged=${staged.length}`].concat(staged.map((f) => `[user-verified] staged-file=${f}`));
  // The standalone check comes first: a compound command never reaches the dialog, direct push included.
  try {
    const command = require("../lib/tool-command-text").commandTextOf(input.tool_name, input.tool_input);
    require("./standalone-echo").denyUnlessStandalone(command, "USER_VERIFIED", sid, input.tool_name);
  } catch (_) {
    deny("not-standalone");
  }
  if (sid && isDirectDelivery(sid, cwd)) {
    emitContext(stagedLines(stagedFiles(cwd)), "The release dialog approves a direct push; no PR is presented on this path.");
  }
  let verdict;
  try {
    verdict = judge(sid, input, cwd);
  } catch (_) {
    verdict = { pass: false, cause: "check-threw" };
  }
  if (!verdict.pass) {
    recordDenyFinding(sid, verdict.cause);
    deny(verdict.cause);
  }
  const PR = require("../lib/presentation-receipt");
  const PREC = require("../lib/presentation-record");
  const PRL = require("../lib/pr-link");
  const { head, receipt } = verdict;
  // The presentation is spent before its receipt is consumed, so a failed spend leaves no record a
  // later recovery could form the receipt from again (fail closed).
  let spent;
  try { spent = PREC.spendBeforeConsume(sid, MEMBER, receipt.recordId); } catch (_) { spent = false; }
  if (!spent) {
    recordDenyFinding(sid, "spend-failed");
    deny("spend-failed");
  }
  // The receipt admits one dialog: after a Deny there, the PR is presented again.
  if (!PR.consumeReceipt(sid, STEP)) {
    recordDenyFinding(sid, "no-receipt");
    deny("no-receipt");
  }
  PREC.writeRecord(sid, MEMBER, {
    link: { url: head.url, number: head.number }, identity: { headSha: head.headSha }, writer: "user-verified-dialog", awaitsSentinel: false,
    spentAt: new Date().toISOString(),
  });
  const line = PRL.prLine(head.url, head.number, head.headSha);
  // Facts only (#2731): the dialog itself carries the Allow/Deny choice.
  const lines = stagedLines(stagedFiles(cwd)).concat([`[user-verified] pr=${head.url} (#${head.number} ${head.headSha.slice(0, 7)})`]);
  emitContext(lines, `The release dialog shows this PR head; it was presented as:\n${line}`);
}

module.exports = { MEMBER, handleUserVerified, judge, isDirectDelivery };
