"use strict";
// Tests: tests/bin/feature-2929-loop-gaps/gate-cli.js
// Tags: test-infrastructure, issue-2929, dropped-pending, reentry-exit, commit-gate, scope:issue-specific, pwsh-not-required
// The accept side of the #2929 loop-gap shell tests: a state whose <step> is complete, then the real exit judge,
// commit gate and workflow-mark hook over whatever the loop wrote. The caller pins WORKFLOW_STATE_DIR and
// WORKFLOW_PLANS_DIR and has no CLAUDE_CODE_SESSION_ID.
//   gate-cli.js seed   <sid> <step> <repo>   every step up to and including <step> is complete; the session worktree is <repo>
//   gate-cli.js manifest <sid> review_tests <repo>   the manifest a review_tests completion records, so the next input is a delta
//   gate-cli.js exit  <sid> <step> <repo>   "<applicable> <reason>" of the step's accept exit
//   gate-cli.js gate   <sid> <step> <repo>   "blocked" when the commit gate names <step>, else "open"
//   gate-cli.js accept <sid> <step> <repo>   the accept sentinel through hooks/workflow-mark.js: "applied" or its output

const { spawnSync } = require("node:child_process");
const path = require("node:path");
const F = require("../../hooks/feature-2852-reset-allowance/fixture");
const MARK = require("../../lib/workflow-mark-output");
const A = require("../../lib/accept-sentinel-fixture");

const [op, sid, step, repo] = process.argv.slice(2);
const kind = step === "review_tests" ? "review-tests-warnings" : "review-residual";
const sentinel = step === "review_tests" ? "WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED" : `WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_${step}`;

// The commit gate and the accept both refuse review_tests without the glossary-drift record the stage makes.
function glossaryRecord() {
  spawnSync(process.execPath, [path.join(__dirname, "../../../bin/check-glossary-drift"), "--session", sid, "--step", "review_tests", "--record"],
    { cwd: repo, env: { ...process.env, CLAUDE_PROJECT_DIR: repo }, windowsHide: true });
}

const OPS = {
  seed() {
    F.seed(sid, F.history(step).concat(F.completeRange(step, F.STEPS[F.idx(step) + 1])), { cwd: repo });
    return "";
  },
  manifest() {
    const m = F.need("hooks/workflow-gate/review-tests-evidence.js", "computeReviewScopeManifest")(repo, { sessionId: sid });
    if (!m.ok) throw new Error(`manifest: ${m.error}`);
    F.append(sid, [F.note("review_tests", "review_scope_manifest", require("../../lib/review-scope-fixture").manifestOf(m))]);
    glossaryRecord();
    return "";
  },
  exit() {
    const v = F.need("hooks/workflow-state/reentry/available-exits.js", "judgeExit")({ sid, step, kind, view: F.read(sid), repo });
    return `${v.applicable} ${v.reason}`;
  },
  gate() {
    const { collectIncompleteSteps } = F.mod("hooks/workflow-gate/commit-gate-steps.js");
    const g = collectIncompleteSteps({ state: F.read(sid), commitSnapshot: null, sessionId: sid, repoDir: repo,
      docsOnly: false, isWip: false, skippable: [] });
    if (process.env.GATE_DEBUG) process.stderr.write(`${JSON.stringify([g.incomplete, g.incompleteReasons], null, 1)}\n`);
    return g.incomplete.some((s) => (s && s.step ? s.step : s) === step) ? "blocked" : "open";
  },
  accept() {
    if (step === "review_tests") glossaryRecord();
    const r = MARK.runMark(MARK.bashPayload(A.sentinelLine(sentinel, step, kind), { sid, cwd: repo }), { cwd: repo });
    const out = `${r.stdout}${r.stderr}`;
    return r.code === 0 && !out.includes(MARK.PREFIX) && MARK.additionalContextOf(MARK.parseStdout(r.stdout)) !== "" ? "applied" : `rc=${r.code} ${out.slice(0, 400)}`;
  },
};

if (!OPS[op]) {
  process.stdout.write("usage: gate-cli.js seed|manifest|exit|gate|accept <sid> <step> [repo]\n");
  process.exit(op === undefined ? 0 : 2);
}
process.stdout.write(OPS[op]());
