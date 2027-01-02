#!/usr/bin/env node
"use strict";
// /commit-push as directives (#3331). Every call takes --session <sid>.
//   --at start [--result wip] | outcome --result <status of the commit-push worker>
// It runs the Phase 1 pre-flight itself; the PM contact, the dispatch and the advance it only prints.

const F = require("../../../bin/lib/skill-driver/frame");
const R = require("../../../bin/lib/skill-driver/release");
const { issueLinkMode } = require("../../../hooks/workflow-state/release-parts");
const { isMainWorktree } = require("../../../hooks/workflow-state/resolve-worktree-path");
const { getClosesIssues } = require("../../../hooks/workflow-state/session-facts");

const { step, run, tool, need, stop, blocked } = F;
const NON_GITHUB = "bin/detect-non-github.sh";
const PHASE1 = "bin/github-issues/check-phase1-complete.sh";
const PROCEDURE = "bin/procedure-steps";
const ADVANCE = run(tool("bin/workflow/next-step", "--advance", "--step", "push_branch", "--complete", "--next"));
const PR_NUMBER = step("Write `PR #<N>` only, never the PR URL.");
const LANDED = {
  pushed: [],
  up_to_date: [],
  pr_created: [PR_NUMBER],
  pr_reused: [PR_NUMBER],
  bootstrap_pending: [step('Surface "Remote has no default branch yet (new repo) — `/merge-to-main` pushes the first commit as `main`."')],
};
const NOT_LANDED = ["branch_mismatch", "staging_incomplete", "staging_check_failed", "commit_timeout", "gate_blocked", "push_failed", "conflict", "this_pr_open"];

function issuesOf(c) {
  try {
    return getClosesIssues(c.sid, { plansDir: c.plansDir });
  } catch (e) {
    return blocked(`closes_issues cannot be read: ${e.message}`);
  }
}

// Every issue must have run /issue-close-stage before a commit. GH_REPO points gh at the repo of an
// `owner/repo#N` entry; its bare number would name another issue here.
function phase1(c, worktree) {
  if (isMainWorktree(worktree)) return;
  const issues = issuesOf(c);
  if (issues.length === 0 || c.cli(NON_GITHUB, ["Phase 1 pre-flight"], { cwd: worktree }).code !== 0) return;
  for (const { number, repo } of issues) {
    const r = c.cli(PHASE1, [number], { cwd: worktree, env: repo ? { GH_REPO: repo } : {} });
    if (r.code !== 0) {
      stop(`${F.whyOf(PHASE1, r)}. Run /issue-close-stage ${number} from the linked worktree${repo ? ` of ${repo}` : ""}, then re-run /commit-push`);
    }
  }
}

function start(c) {
  const git = F.exec("git", ["rev-parse", "--show-toplevel"]);
  need(git.code === 0 && git.out.trim(), "the current directory is not in a git checkout");
  c.save({ phase: "none" });
  const refs = issueLinkMode(R.partsState(c)) === "refs" ? issuesOf(c) : [];
  if (refs.length === 0) phase1(c, git.out.trim());
  c.save({ phase: "dispatched" });
  const wip = c.result === "wip";
  const dispatch = tool(PROCEDURE, "commit-push-dispatch", { "--at": "start", "--session": c.sid, "--result": "push_branch" });
  return c.answer("run", [
    wip && step("WIP: commit by hand only with `git -c workflow.wip=1 commit -m \"...\"` (`--amend` works too); never store that signal in a config file."),
    wip && step("WIP: skip review-code-codex; only user_verification is waived, so satisfy the run_tests, review_security and docs gates."),
    step("Stage each file you intend to commit."),
    refs.length > 0 && step(`This PR is one release part and leaves the issue open: in the payload, pass refs_issues ${JSON.stringify(refs)} and an empty closes_issues.`),
    run(tool(PROCEDURE, "pm-pre-pr-contact", { "--at": "start", "--session": c.sid, "--result": "pre-pr" })),
    step("Follow what that procedure prints until it ends; on its stop or blocked, stop here."),
    !wip && step('Under a WORKFLOW_OFF or WORKTREE_OFF session marker, add --input <scratchpad file holding {"wip": true}> to the next line.'),
    wip ? step(`Write {"wip": true} to a scratchpad file, then run: ${dispatch} --input <that file>`) : run(dispatch),
    step("Follow what that procedure prints until it ends or stops."),
    c.then("outcome", "--result <the worker's status>"),
  ]);
}

function outcome(c) {
  need(c.load().phase === "dispatched", "the last --at start did not reach the dispatch; begin again at --at start");
  if (NOT_LANDED.includes(c.result)) stop(`the commit-push worker ended with ${c.result}; push_branch stays open, and never force-push`);
  return c.answer("run", [LANDED[c.result], ADVANCE, step("Follow the ACTION that next-step prints.")]);
}

F.runDriver({
  name: "commit-push",
  file: "skills/commit-push/scripts/commit-push-driver.js",
  points: {
    start: { results: ["wip"], optional: true, run: start },
    outcome: { results: [...Object.keys(LANDED), ...NOT_LANDED], run: outcome },
  },
}, process.argv.slice(2));
