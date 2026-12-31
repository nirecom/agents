"use strict";
// Tests: hooks/workflow-gate/run-tests-approval-checker.js
// Tags: TL2, run-tests, baseline, commit-gate, scope, digest, in-process, scope:issue-specific, issue-3093
// #3093 S10 / S11: the commit gate re-computes scope and digest of the accepted rows and the run's outside rows at
// the current merge base (checkBlockAcceptDigest via collectIncompleteSteps); HEAD itself is never compared.
// The case markers sit in the dispatchers (feature-3093-block-accept.js; changedDeps in
// feature-3093-block-accept-changed-deps.js); each export registers one case's tests.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = ({ test, X }) => {
  // approved(r, paths) -> sid: a failing run of paths classified by the CLI; block rows accepted, outside rows auto.
  function approved(r, paths) {
    const rows = X.classified(r.dir, paths.map((p) => ({ path: p })));
    const run = X.failingRun(rows, { head: X.git(r.dir, "rev-parse", "HEAD") });
    if (rows.some((x) => x.scope !== "outside")) {
      const a = X.accept(run.sid, r.dir);
      assert.strictEqual(a.unapplied, "", `accept: ${a.unapplied}`);
    }
    assert.strictEqual(X.rt(run.sid).status, "complete", `fixture: run_tests complete (record rc=${run.rc} ${run.err})`);
    return run.sid;
  }
  const passes = (sid, dir, docsOnly, label) => {
    const g = X.gate(sid, dir, docsOnly);
    assert.strictEqual(g.blocked, false, `${label}: passes (${g.reason})`);
  };
  const blocks = (sid, dir, docsOnly, label) => {
    const g = X.gate(sid, dir, docsOnly);
    assert.strictEqual(g.blocked, true, `${label}: blocked`);
    assert.match(g.reason, /run-tests/, `${label}: the reason points at re-running /run-tests: ${g.reason}`);
  };

  const groups = {};
  groups.passes = () => test("HEAD moved with deps and scope unchanged, then docs outside the deps changed: the gate passes", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_IN]);
    X.commit(r.dir, "empty");
    passes(sid, r.dir, false, "HEAD moved only");
    X.commit(r.dir, "docs other", { "docs/other.md": "# other v2\n" });
    passes(sid, r.dir, true, "docs outside the inside row's deps");
  });

  groups.changedDeps = () => { test("a dependency of the accepted row changed blocks", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_IN]);
    X.commit(r.dir, "in v3", { "lib/in.js": "module.exports = 11;\n" });
    blocks(sid, r.dir, false, "dep changed");
  });
  test("only a .md in the dependency list changed blocks a docs-only commit", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_IN]);
    X.commit(r.dir, "in-spec", { "docs/in-spec.md": "# in spec v2\n" });
    blocks(sid, r.dir, true, ".md dep, docs-only");
  });
  test("an undeterminable row with a docs change in the diff set blocks a docs-only commit", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_UND]);
    X.commit(r.dir, "notes", { "docs/notes.md": "# notes v3\n" });
    blocks(sid, r.dir, true, "undeterminable + diff-set docs");
  });
  test("an outside row auto-accepted, its dependency changed later, blocks", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_OUT]);
    passes(sid, r.dir, false, "control before the change");
    X.commit(r.dir, "out v3", { "lib/out.js": "module.exports = 21;\n" });
    blocks(sid, r.dir, false, "outside auto dep changed");
  });
  test("block accept and outside auto in one run: changing only the outside row's dependency blocks", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_IN, X.T_OUT]);
    assert.strictEqual(X.rt(sid).completion_basis, X.BLOCK_BASIS);
    X.commit(r.dir, "out v3", { "lib/out.js": "module.exports = 21;\n" });
    blocks(sid, r.dir, false, "mixed, outside dep changed");
  });
  test("an outside exceeds-budget row auto-accepted, its dependency changed later, blocks; undeterminable is not bound", () => {
    // autoExceeds(r, p) -> sid: the exceeds-budget row of p is auto-accepted by record alone, without an accept.
    const autoExceeds = (r, p) => {
      const rows = X.classified(r.dir, [{ path: p, detail: "exceeds-budget", obs: "observed" }]);
      const run = X.failingRun(rows, { head: X.git(r.dir, "rev-parse", "HEAD") });
      const e = X.rt(run.sid);
      assert.deepStrictEqual([e.status, e.completion_basis], ["complete", "baseline-auto-accepted"], `record: ${run.err}`);
      return { sid: run.sid, scope: rows[0].scope };
    };
    const r = X.repo();
    const out = autoExceeds(r, X.T_OUT);
    assert.strictEqual(out.scope, "outside", "fixture: t-out is outside");
    passes(out.sid, r.dir, false, "control before the change");
    X.commit(r.dir, "out v3", { "lib/out.js": "module.exports = 21;\n" });
    blocks(out.sid, r.dir, false, "outside exceeds-budget dep changed");

    const r2 = X.repo();
    const und = autoExceeds(r2, X.T_UND);
    assert.strictEqual(und.scope, "undeterminable", "fixture: t-und is undeterminable");
    X.commit(r2.dir, "notes", { "docs/notes.md": "# notes v3\n" });
    passes(und.sid, r2.dir, false, "undeterminable exceeds-budget");
  }); };

  groups.mergeBaseFlip = () => { test("the merge base moved and an outside auto row became inside (digest unchanged) blocks", () => {
    const r = X.repo({ outOnFeature: true });
    X.git(r.dir, "branch", "-f", "main", r.cx);
    const sid = approved(r, [X.T_OUT]);
    passes(sid, r.dir, false, "control at main=Cx");
    X.git(r.dir, "branch", "-f", "main", r.c0);
    blocks(sid, r.dir, false, "outside -> inside");
  });
  test("the merge base moved and an accepted inside row became outside blocks", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_IN]);
    X.git(r.dir, "branch", "-f", "main", r.c1);
    blocks(sid, r.dir, false, "inside -> outside");
  }); };

  groups.unverifiable = () => { test("a digest that cannot be computed blocks (repo unreadable at the gate; error recorded at the run)", () => {
    const r = X.repo();
    const sid = approved(r, [X.T_IN]);
    const notGit = path.join(X.TMP, `not-git-${process.pid}`);
    fs.mkdirSync(notGit, { recursive: true });
    blocks(sid, notGit, false, "repo unreadable");
    const r2 = X.repo();
    const run = X.failingRun([{ path: X.T_IN, scope: "inside", digest: "error" }], { head: X.git(r2.dir, "rev-parse", "HEAD") });
    X.accept(run.sid, r2.dir);
    const done = X.rt(run.sid).status === "complete";
    assert.ok(!done || X.gate(run.sid, r2.dir, false).blocked, "digest error: refused at accept, or blocked at the gate");
  });
  test("a block-accept basis without a readable baseline_block_accept blocks", () => {
    for (const [label, extra] of [["missing", []], ["unparsable", [X.ann("baseline_block_accept", "garbage")]]]) {
      const r = X.repo();
      const sid = `f3093ba-ann-${label}-${process.pid}`;
      X.F.seed(sid, [...X.F.completeRange("workflow_init", "run_tests"), ...extra, X.ann("completion_basis", X.BLOCK_BASIS),
        { kind: "step_status", step: "run_tests", status: "complete", provenance: "declared", origin: "fixture-3093" }]);
      blocks(sid, r.dir, false, `annotation ${label}`);
    }
  }); };

  groups.legacy = () => test("an old baseline_unobserved_accept state reads, the gate asks for a re-run, and the next run clears it", () => {
    const r = X.repo();
    const sid = `f3093ba-legacy-${process.pid}`;
    X.F.seed(sid, [...X.F.completeRange("workflow_init", "run_tests"),
      X.ann("baseline_unobserved_accept", { reason: "old approval", head: "e".repeat(40), tests: [] }),
      X.ann("completion_basis", "baseline-unobserved-accepted"),
      { kind: "step_status", step: "run_tests", status: "complete", provenance: "declared", origin: "fixture-3093" }]);
    const e = X.rt(sid);
    assert.deepStrictEqual([e.status, e.completion_basis], ["complete", "baseline-unobserved-accepted"], "the old state reads");
    blocks(sid, r.dir, false, "legacy basis");
    const { RUN_TOMBSTONES, recordUnsettled } = X.F.mod("hooks/workflow-run-tests/record-run.js");
    assert.ok("baseline_block_accept" in RUN_TOMBSTONES && "baseline_unobserved_accept" in RUN_TOMBSTONES, "both are tombstoned");
    recordUnsettled({ sessionId: sid, stem: "f3093-next-run", triggerCommand: "bash tests/run-all.sh" });
    const after = X.rt(sid);
    assert.strictEqual(after.baseline_unobserved_accept ?? null, null, "cleared by the next run");
    assert.strictEqual(after.completion_basis ?? null, null, "basis cleared by the next run");
  });

  return groups;
};
