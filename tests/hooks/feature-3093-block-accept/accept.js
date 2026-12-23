"use strict";
// Tests: hooks/workflow-mark/run-tests-accept-handler.js
// Tags: TL2, run-tests, baseline, accept-sentinel, in-process, scope:issue-specific, issue-3093
// #3093 S9 / S10 (record) / S11: the generic WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED exit on a failing run whose
// classification leaves only block rows. Scope / digest are given literally here: the handler reads them from the
// recorded classification, it does not compute them (gate.js drives the real test-diff-scope CLI).
// The case markers sit in the dispatcher (feature-3093-block-accept.js); each export registers one case's tests.

const assert = require("node:assert");

module.exports = ({ test, X }) => {
  const D = "d".repeat(64);
  const block = (p) => ({ path: p, scope: "inside", digest: D });
  const exitsOf = (sid) => X.F.need("hooks/workflow-state/reentry/available-exits.js", "availableExits")(
    { sid, step: "run_tests", view: X.F.read(sid) });
  const offered = (sid) => exitsOf(sid).some((l) => l.includes(X.NAME) || l.includes(`kind=${X.KIND}`));
  const refused = (r, sid, label) => {
    assert.strictEqual(r.handled, true, label);
    assert.ok(r.unapplied.length > 0, `${label}: refused aloud (${r.info})`);
    assert.notStrictEqual(X.rt(sid).completion_basis, X.BLOCK_BASIS, `${label}: no block-accept basis`);
  };
  const pendingFail = (sid, extra) => X.F.seed(sid, [...X.F.completeRange("workflow_init", "run_tests"),
    { kind: "step_status", step: "run_tests", status: "pending", provenance: "observed", origin: "run-tests-hook" }, ...extra]);

  function accepts() {
    test("block rows only: the generic exit applies, completes run_tests and records the accepted rows", () => {
      const run = X.failingRun([block("tests/a.js"), { path: "tests/b.js", scope: "undeterminable", digest: "-" }]);
      assert.strictEqual(X.rt(run.sid).status, "pending", `record leaves block rows pending (rc=${run.rc} ${run.err})`);
      assert.ok(offered(run.sid), `guard / guidance offer the exit (shared judge): ${exitsOf(run.sid).join(" | ")}`);
      const r = X.accept(run.sid);
      assert.strictEqual(r.unapplied, "", r.unapplied);
      const e = X.rt(run.sid);
      assert.deepStrictEqual([e.status, e.completion_basis], ["complete", X.BLOCK_BASIS]);
      // readState guards the projection (accessor props on a Proxy prototype); compare a plain copy.
      assert.deepStrictEqual(structuredClone(e.baseline_block_accept), [
        { path: "tests/a.js", class: "undetermined", detail: "unrunnable-at-base", scope: "inside", digest: D },
        { path: "tests/b.js", class: "undetermined", detail: "unrunnable-at-base", scope: "undeterminable", digest: "-" },
      ]);
    });
    // User decision 2026-12-21: only an inside exceeds-budget row is a block row; outside / undeterminable stay auto.
    test("exceeds-budget: inside is a block row the generic exit accepts; outside and undeterminable stay auto", () => {
      const eb = (p, scope) => ({ path: p, detail: "exceeds-budget", scope, digest: D });
      const run = X.failingRun([eb("tests/eb-in.js", "inside")]);
      assert.strictEqual(X.rt(run.sid).status, "pending", `inside: record leaves it pending (rc=${run.rc} ${run.err})`);
      assert.ok(offered(run.sid), `inside: the generic exit is offered: ${exitsOf(run.sid).join(" | ")}`);
      const r = X.accept(run.sid);
      assert.strictEqual(r.unapplied, "", r.unapplied);
      const e = X.rt(run.sid);
      assert.deepStrictEqual([e.status, e.completion_basis], ["complete", X.BLOCK_BASIS]);
      assert.deepStrictEqual(structuredClone(e.baseline_block_accept),
        [{ path: "tests/eb-in.js", class: "undetermined", detail: "exceeds-budget", scope: "inside", digest: D }]);
      for (const scope of ["outside", "undeterminable"]) {
        const a = X.failingRun([eb(`tests/eb-${scope}.js`, scope)]);
        const s = X.rt(a.sid);
        assert.deepStrictEqual([s.status, s.completion_basis], ["complete", "baseline-auto-accepted"],
          `${scope}: auto as before (rc=${a.rc} ${a.err})`);
      }
    });
    // A re-run that keeps failing the same way has no other way out, so a re-run row is a block row too.
    test("re-run rows: the generic exit applies and records each row's path, detail, scope and digest", () => {
      const rows = [block("tests/a.js"),
        { path: "tests/be.js", detail: "budget-exhausted", scope: "inside", digest: D },
        { path: "tests/wt.js", detail: "worktree-create-failed", scope: "undeterminable", digest: "-" },
        { path: "tests/ex.js", detail: "exec-setup-failed", scope: "outside", digest: D },
        { path: "tests/st.js", detail: "state-RUNNING-at-base", scope: "inside", digest: D }];
      const run = X.failingRun(rows);
      assert.strictEqual(X.rt(run.sid).status, "pending", `record leaves re-run rows pending (rc=${run.rc} ${run.err})`);
      assert.ok(offered(run.sid), `the generic exit is offered: ${exitsOf(run.sid).join(" | ")}`);
      const r = X.accept(run.sid);
      assert.strictEqual(r.unapplied, "", r.unapplied);
      const e = X.rt(run.sid);
      assert.deepStrictEqual([e.status, e.completion_basis], ["complete", X.BLOCK_BASIS]);
      assert.deepStrictEqual(structuredClone(e.baseline_block_accept), rows.map((x) => ({ path: x.path, class: "undetermined",
        detail: x.detail || "unrunnable-at-base", scope: x.scope, digest: x.digest })));
    });
    test("the existing unrunnable accept behaves as before", () => {
      const sid = `f3093ba-unrun-${process.pid}`;
      pendingFail(sid, [X.ann("run_outcome", "unrunnable"), X.ann("unrunnable_count", 2), X.ann("unrunnable_runtimes", "pwsh")]);
      const r = X.accept(sid);
      assert.strictEqual(r.unapplied, "", r.unapplied);
      const e = X.rt(sid);
      assert.deepStrictEqual([e.status, e.completion_basis], ["complete", "unrunnable-accepted"]);
      assert.ok(String(e.unrunnable_accept_reason || "").includes(X.TEXT));
    });
  }

  function refusals() {
    // Was "a rerun row left is refused" before re-run rows became block rows: a pending non-block row still refuses.
    test("a re-run row beside a pending non-block row is refused, naming only the non-block row; the exit is not offered", () => {
      const run = X.failingRun([{ path: "tests/rerun.js", detail: "budget-exhausted", scope: "inside", digest: D },
        { path: "tests/broken.js", cls: "broken", detail: "base-pass", obs: "observed" }]);
      assert.ok(!offered(run.sid), "guard / guidance do not offer the exit");
      const r = X.accept(run.sid);
      refused(r, run.sid, "non-block row beside a re-run row");
      assert.match(r.unapplied, /tests\/broken\.js/, "names the non-block row");
      assert.doesNotMatch(r.unapplied, /tests\/rerun\.js/, "the re-run row is not the obstacle");
      assert.strictEqual(X.rt(run.sid).status, "pending");
    });
    test("a pending row that is not a block row is refused and named", () => {
      const run = X.failingRun([block("tests/a.js"), { path: "tests/broken.js", cls: "broken", detail: "base-pass", obs: "observed" }]);
      const r = X.accept(run.sid);
      refused(r, run.sid, "non-block pending row");
      assert.match(r.unapplied, /tests\/broken\.js/, "names the pending row");
    });
    test("a run whose FAIL is a proof row (preexisting) is not completed by the block accept", () => {
      const run = X.failingRun([{ path: "tests/p.js", cls: "preexisting", detail: "base-fail", obs: "observed" }]);
      refused(X.accept(run.sid), run.sid, "proof FAIL");
    });
    test("a failing run without readable evidence (no classification) is refused", () => {
      const sid = `f3093ba-noev-${process.pid}`;
      pendingFail(sid, [X.ann("run_outcome", "fail"), X.ann("failing_tests", ["tests/a.js"]), X.ann("unrunnable_count", 0)]);
      refused(X.accept(sid), sid, "no evidence");
      assert.strictEqual(X.rt(sid).status, "pending");
    });
  }

  return { accepts, refusals };
};
