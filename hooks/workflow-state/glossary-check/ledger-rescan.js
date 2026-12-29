"use strict";
// hooks/workflow-state/glossary-check/ledger-rescan.js — whether a [glossary-drift] concern's term
// still drifts in what its ledger's step covers (#3314). Reads the drift check's own inputs and
// scanner, writes nothing. Anything it cannot read is undecided, never "no drift".

const path = require("path");
const { resolveMergeBase } = require("../../lib/branch-diff");
const { normalizeTerm } = require("../../lib/glossary-term");
const { isAppendOnlyRecordPath } = require("../../lib/append-only-record-path");
const { INTENT_UNAPPROVED_CODE, reapprovalText } = require("./intent-approval");
const { RS_STEPS, gitRootOfCwd, loadStepInputs, reviewStepOfFile, stepOfLedgerFormat } = require("./scope");
const { git } = require("./scope/artifact");

const SCAN = path.join(__dirname, "..", "..", "..", "bin", "lib", "glossary-drift");

const undecided = (reason) => ({ verdict: "undecided", reason });
const messageOf = (e) => (e && e.message ? e.message : String(e));

function enforcementLifted(sid, root) {
  const { isWorkflowOff, isWorktreeOff } = require("../../lib/session-markers");
  const { isEnforceWorktreeOn, isRepoExcluded } = require("../../enforce-worktree/config");
  return isWorktreeOff(sid) || isWorkflowOff(sid) || !isEnforceWorktreeOn() || isRepoExcluded(root);
}

// checkoutOf(sid, step, state) -> { repoDir, notice? } | { reason }. The session's own worktree first;
// the start directory only when the session has none to name or runs with enforcement lifted.
function checkoutOf(sid, step, state) {
  const worktree = require("../resolve-worktree-path").resolveSessionWorktreePath(sid);
  if (worktree) return { repoDir: worktree };
  const root = gitRootOfCwd();
  const beforeWorktree = !RS_STEPS.includes(step) && !state.session_worktree;
  if (root && (beforeWorktree || enforcementLifted(sid, root))) return { repoDir: root, notice: `scanned the checkout ${root}` };
  if (!root && beforeWorktree) return { reason: "the start directory is in no git repository; re-run from inside the repository" };
  return {
    reason: `the worktree of session ${sid} cannot be resolved (recorded: ${state.session_worktree || "none"}); enter the worktree again ` +
      "so that it is recorded, or have the user approve WORKTREE_OFF, then re-run",
  };
}

// unstagedFiles(repoDir, step) -> the step's files whose worktree content the index does not hold.
function unstagedFiles(repoDir, step) {
  const list = (args) => git(repoDir, args).toString("utf8").split("\0").filter(Boolean);
  const names = list(["diff", "--name-only", "-z", "--no-renames"]).concat(list(["ls-files", "--others", "--exclude-standard", "-z"]));
  return [...new Set(names)].filter((p) => reviewStepOfFile(p) === step && !isAppendOnlyRecordPath(p)).sort();
}

// reviewBase(repoDir, step) -> { base } | { reason }: the branch's own changes, commits included.
function reviewBase(repoDir, step) {
  const pending = unstagedFiles(repoDir, step);
  if (pending.length > 0) return { reason: `stage or revert the unstaged changes of ${step}, then re-run: ${pending.join(", ")}` };
  const base = resolveMergeBase(repoDir);
  return base ? { base } : { reason: "no merge base with the default branch was found; run git fetch origin, then re-run" };
}

function readStateOf(sid) {
  const { readRawState, readState } = require("../state-io");
  readRawState(sid); // throws on a corrupt file, which readState reads as null
  return readState(sid);
}

function judge({ sid, format, term, rerun }) {
  const step = stepOfLedgerFormat(format);
  if (!step) return undecided(`the format ${format} belongs to no glossary step`);
  const state = readStateOf(sid);
  if (!state) return undecided(`session ${sid} has no state file`);
  const checkout = checkoutOf(sid, step, state);
  if (checkout.reason) return undecided(checkout.reason);
  const done = (result) => Object.assign(result, { notice: checkout.notice });
  const { repoDir } = checkout;
  const range = RS_STEPS.includes(step) ? reviewBase(repoDir, step) : {};
  if (range.reason) return done(undecided(range.reason));
  const loaded = loadStepInputs(sid, step, { repoDir, base: range.base });
  if (!loaded.ok && loaded.error === INTENT_UNAPPROVED_CODE) {
    return done(undecided(`the Glossary section of intent.md is not the approved version (${loaded.detail}); ${reapprovalText(sid, rerun)}`));
  }
  if (!loaded.ok) return done(undecided(`the check inputs cannot be read (${loaded.error}: ${loaded.detail}); fix that cause, then re-run`));
  const norm = normalizeTerm(term);
  const hits = require(SCAN).scanStageInputs(loaded).filter((h) => h.norm === norm);
  return done(hits.length > 0 ? { verdict: "drift", hits } : { verdict: "clean" });
}

// rescanLedgerTerm({ sid, format, term, rerun }) -> { verdict: "clean" } | { verdict: "drift", hits }
// | { verdict: "undecided", reason }, each with an optional notice naming the start directory used.
function rescanLedgerTerm(args) {
  try {
    return judge(args);
  } catch (e) {
    return undecided(`the rescan could not read its inputs (${messageOf(e)}); fix that cause, then re-run`);
  }
}

module.exports = { rescanLedgerTerm };
