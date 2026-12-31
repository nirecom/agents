"use strict";
// Tests: hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-run-tests/part-merge.js, bin/worker-dispatch/workers/test-runner.js
// Tags: TL2, bin, hooks, worker-dispatch, run-tests, hit-attribution, integration, scope:issue-specific, issue-3115
// A hit run, a clean rerun of the same selection and a clean full run in ONE session, each a real
// dispatch the real hook ingests. A hit without a test id names no test that a partial run could
// select again, so only the full run closes it (#3115). Uses the fixture real-run.js built.

const fs = require("fs");
const path = require("path");
const { check, show, eq, seedPrefix, hook, runTests, errText } = require("./common");
const { FIX, git, dispatch, ready, HIT_TESTS, NOID_PREFIX } = require("./real-run");

const SID = "s-2669-w-seq";
const FIXED = ["tests/bin/hit-guard.sh", "tests/bin/hit-noid.sh"];
const FULL_RUN = [];

function step(tests, seq) {
  const d = dispatch(SID, tests, seq);
  hook(SID, "git status", 0, "");
  return { d, entry: runTests(SID) };
}

function sequence() {
  seedPrefix(SID);
  const hit = step(HIT_TESTS, 1);
  // The header is composed so that this file carries one frontmatter header only.
  for (const f of FIXED) fs.writeFileSync(path.join(FIX, f), `#!/usr/bin/env bash\n# ${"Tests"}: none\n:\nexit 0\n`);
  try {
    return { hit, partial: step(HIT_TESTS, 2), full: step(FULL_RUN, 3) };
  } finally {
    git(["checkout", "--"].concat(FIXED));
  }
}

const noIdHit = (e) => {
  eq(e.hit_count, 1, "hit_count");
  if (!Array.isArray(e.hit_summary) || e.hit_summary.length !== 1 || !String(e.hit_summary[0]).startsWith(NOID_PREFIX)) return `hit_summary: ${show(e.hit_summary)}`;
  return undefined;
};

function hitThenCleanInOneSession() {
  let runs = null;
  let failed = null;
  try { runs = sequence(); } catch (e) { failed = `sequence failed: ${errText(e)}`; }
  const c = (key, name, fn) => check(`sequence: ${name}`, () => failed || ready(runs[key]) || fn(runs[key].entry, runs[key].d));

  c("hit", "the hit run leaves run_tests pending with its one hit", (e) => {
    eq(e.status, "pending", "status");
    return noIdHit(e);
  });
  c("partial", "the clean partial rerun is a pass without hits and closes the failing test", (e, d) => {
    const wr = (d.outcome && d.outcome.worker_result) || {};
    eq([d.outcome && d.outcome.status, (wr.run_contract || {}).executed, wr.hits || []], ["pass", HIT_TESTS.length, []], "outcome status, executed, hits");
    eq([e.outcome_source && e.outcome_source.stem, e.failing_tests || []], ["worker-test-runner-2", []], "outcome_source.stem, failing_tests");
    return undefined;
  });
  c("partial", "the hit without a test id outlives the partial rerun and holds run_tests pending", (e) => {
    eq(e.status, "pending", "status");
    return noIdHit(e);
  });
  c("full", "the clean full run completes run_tests with a pass", (e) => {
    eq([e.status, e.run_outcome], ["complete", "pass"], "status, run_outcome");
    eq(e.outcome_source && e.outcome_source.stem, "worker-test-runner-3", "outcome_source.stem");
    return undefined;
  });
  c("full", "the full run clears hit_count and hit_summary instead of carrying them over", (e) => {
    if ("hit_count" in e) return `hit_count carried over: ${show(e.hit_count)}`;
    if ("hit_summary" in e) return `hit_summary carried over: ${show(e.hit_summary)}`;
    return undefined;
  });
}

module.exports = { hitThenCleanInOneSession };
