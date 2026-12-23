"use strict";
// Tests: bin/workflow/lib/run-tests-baseline-evidence/approval.js
// Tags: TL2, run-tests, baseline, scope, digest, in-process, scope:issue-specific, issue-3093
// #3093 S9 / S10 driven directly: which rows the accept records and binds, and staleBinding against the real
// test-diff-scope CLI at the fixture repo's merge base (gate.js reaches the same function through the commit gate).
// The case markers sit in the dispatcher (feature-3093-block-accept.js); each export registers one case's tests.

const assert = require("node:assert");

module.exports = ({ test, X }) => {
  const approval = () => X.F.mod("bin/workflow/lib/run-tests-baseline-evidence/approval.js");
  const D = "d".repeat(64);
  const unrun = (p, scope) => ({ path: p, class: "undetermined", detail: "unrunnable-at-base",
    base_observation: "not-observed", scope, scope_digest: D });

  function rowSets() {
    test("blockRowsOf keeps the block rows, diffBoundAutoRows the scope-made auto rows; proof rows are in neither", () => {
      const entry = { baseline_classification: { entries: [unrun("tests/in.js", "inside"), unrun("tests/out.js", "outside"),
        { path: "tests/pre.js", class: "preexisting", detail: "base-fail", base_observation: "observed", scope: "inside", scope_digest: D }] } };
      const a = approval();
      assert.deepStrictEqual(a.blockRowsOf(entry),
        [{ path: "tests/in.js", class: "undetermined", detail: "unrunnable-at-base", scope: "inside", digest: D }]);
      assert.deepStrictEqual(a.diffBoundAutoRows(entry), [{ path: "tests/out.js", scope: "outside", digest: D }]);
      assert.deepStrictEqual(a.blockRowsOf({}), [], "no classification: no block row");
    });
  }

  function staleBinding() {
    test("staleBinding: holds at the recorded merge base, names the row once its dependency changes", () => {
      const a = approval();
      const r = X.repo();
      const rows = X.classified(r.dir, [{ path: X.T_IN }]).map((x) => ({ path: x.path, scope: x.scope, digest: x.digest }));
      const entry = { completion_basis: X.BLOCK_BASIS, baseline_block_accept: rows };
      assert.strictEqual(a.staleBinding(entry, { repoDir: r.dir }), null, "unchanged scope and digest hold");
      X.commit(r.dir, "in v3", { "lib/in.js": "module.exports = 11;\n" });
      assert.match(String(a.staleBinding(entry, { repoDir: r.dir })), /tests\/t-in\.js/, "the changed row is named");
    });
    test("staleBinding: a block-accept basis without a readable record is stale; a completion with no bound row is not", () => {
      const a = approval();
      const r = X.repo();
      for (const acc of [undefined, "garbage", [], [{ path: X.T_IN, scope: "inside" }]]) {
        const why = a.staleBinding({ completion_basis: X.BLOCK_BASIS, baseline_block_accept: acc }, { repoDir: r.dir });
        assert.match(String(why), /baseline_block_accept/, `record ${JSON.stringify(acc)}: missing or unreadable`);
      }
      assert.strictEqual(a.staleBinding({ completion_basis: "baseline-preexisting" }, { repoDir: r.dir }), null);
    });
  }

  return { rowSets, staleBinding };
};
