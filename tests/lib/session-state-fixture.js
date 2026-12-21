"use strict";
// tests/lib/session-state-fixture.js
// Builds the session state a commit-gate test starts from, so a new gate rule is met here once
// instead of in every suite's own JSON template. The state is returned, never written.
// The step list comes from VALID_STEPS; approvals come from plan-approval-fixture.js, which
// needs WORKFLOW_PLANS_DIR pinned. Glossary check records are bound to the index, so a case adds
// them after staging with glossary_check_record (tests/lib/glossary-check-record.sh).
// CLI: <sid> [--pending] [--step <name>=<status>]... [--omit <name>]... [--cwd <path>]
//      [--branch <name|null>] [--bugfix-signal <value|none>] [--worktree <path>]. Prints the JSON,
//      or exits 1 with an empty stdout. The bash twin is session_state_json in session-state-fixture.sh.
// Without --worktree the state reads as the direct delivery path, which owes no cleanup step.
const path = require("path");
const { injectInto } = require("./plan-approval-fixture");

const ROOT = path.resolve(__dirname, "..", "..");
const { VALID_STEPS, VALID_STATUSES } = require(path.join(ROOT, "hooks/workflow-state/state-io.js"));
const { PLAN_STEP_TABLE } = require(path.join(ROOT, "hooks/workflow-state/plan-step-table.js"));

const CREATED_AT = "2026-04-11T10:00:00.000Z";
const stamp = (index) => new Date(Date.parse(CREATED_AT) + (index + 1) * 30000).toISOString();

function assertStep(name) {
  if (!VALID_STEPS.includes(name)) throw new Error(`unknown step: ${name}`);
}

// buildSessionState({ sid, base, steps, omit, cwd, branch, bugfixSignal, worktree }) -> version 1 state
function buildSessionState(opts) {
  const { sid, base = "complete", steps = {}, omit = [], cwd, branch = "main", bugfixSignal = "not-bugfix", worktree } = opts;
  if (!sid) throw new Error("sid is required");
  if (base !== "complete" && base !== "pending") throw new Error(`unknown base: ${base}`);
  Object.keys(steps).concat(omit).forEach(assertStep);

  const defaultStatus = (step) => {
    if (base === "pending") return "pending";
    return step === "review_tests" ? "skipped" : "complete";
  };
  const state = { version: 1, session_id: sid, git_branch: branch, created_at: CREATED_AT, steps: {} };
  if (cwd) state.cwd = cwd;
  if (worktree) state.session_worktree = worktree;
  VALID_STEPS.forEach((step, index) => {
    if (omit.includes(step)) return;
    const status = steps[step] || defaultStatus(step);
    if (!VALID_STATUSES.includes(status)) throw new Error(`unknown status for ${step}: ${status}`);
    state.steps[step] = { status, updated_at: status === "pending" ? null : stamp(index) };
  });
  if (bugfixSignal !== "none" && state.steps.branching_complete) {
    state.steps.branching_complete.bugfix_signal = bugfixSignal;
  }
  for (const step of Object.keys(PLAN_STEP_TABLE)) {
    if ((state.steps[step] || {}).status === "complete") injectInto(state, sid, step);
  }
  return state;
}

function parseArgs(argv) {
  const [sid, ...rest] = argv;
  if (!sid || sid.startsWith("--")) throw new Error("usage: session-state-fixture.js <sid> [flags]");
  const opts = { sid, steps: {}, omit: [] };
  const queue = rest.slice();
  while (queue.length > 0) {
    const flag = queue.shift();
    if (flag === "--pending") {
      opts.base = "pending";
      continue;
    }
    const value = queue.shift();
    if (value === undefined) throw new Error(`missing value or unknown flag: ${flag}`);
    if (flag === "--step") {
      const eq = value.indexOf("=");
      if (eq < 1) throw new Error(`--step needs <name>=<status>: ${value}`);
      opts.steps[value.slice(0, eq)] = value.slice(eq + 1);
    } else if (flag === "--omit") opts.omit.push(value);
    else if (flag === "--cwd") opts.cwd = value;
    else if (flag === "--worktree") opts.worktree = value;
    else if (flag === "--branch") opts.branch = value === "null" ? null : value;
    else if (flag === "--bugfix-signal") opts.bugfixSignal = value;
    else throw new Error(`unknown flag: ${flag}`);
  }
  return opts;
}

module.exports = { buildSessionState };

if (require.main === module) {
  try {
    const state = buildSessionState(parseArgs(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
  } catch (e) {
    process.stderr.write(`session-state-fixture: ${(e && e.message) || e}\n`);
    process.exitCode = 1;
  }
}
