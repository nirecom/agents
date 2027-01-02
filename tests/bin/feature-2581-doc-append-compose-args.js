"use strict";
// Tests: bin/worker-dispatch/workers/doc-append.js
// Tags: TL2, bin, worker-dispatch, doc-append, compose, argv, table-driven, scope:issue-specific, pwsh-not-required
// #2581: the doc-append payload carries `issue`, `all_issues`, `prior_prs` and `changelog_only` to compose-doc-append-entry,
// and a payload without them builds the same argv as before.
// TL3 gap (what this test does NOT catch):
// - a real dispatcher round trip that appends to a GitHub repository.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const restore = isolate();
after(restore);

const REPO = path.join(__dirname, "..", "..");
const { workers } = require(path.join(REPO, "hooks", "lib", "worker-dispatch-registry.js"));
const { buildArgs } = require(path.join(REPO, "bin", "worker-dispatch", "workers", "doc-append.js"));

const SHA = "cccccccc3333333333333333333333333333cccc";
const PRIOR = "301:aaaaaaaa1111111111111111111111111111aaaa,302:bbbbbbbb2222222222222222222222222222bbbb";
const ctx = { entry: workers["doc-append"], anchors: { scriptCheckoutRoot: REPO } };
const compose = (over) => ({
  mode: "compose", notes_path: "notes-dir/WORKTREE_NOTES.md", branch: "feature/2581-x", pr_number: "303",
  merge_commit: SHA, pr_title: "a title", closes_issues_count: 2, ...over,
});
// The script path differs per checkout, so it is checked once and left out of the argv comparison.
function argvOf(payload) {
  const { command, args } = buildArgs(payload, ctx);
  assert.strictEqual(command, "bash");
  assert.match(args[0].replace(/\\/g, "/"), /\/bin\/compose-doc-append-entry$/);
  return args.slice(1);
}
const HEAD = ["--notes", "notes-dir/WORKTREE_NOTES.md", "--branch", "feature/2581-x"];
const TAIL = ["--merge-commit", SHA, "--background", "a title", "--closes-issues-count", "2"];

caseBegin("compose-argv-unchanged-without-new-fields", "bin/worker-dispatch/workers/doc-append.js");
test("without the new fields the compose argv and its order are as before", () => {
  const ROWS = [
    ["normal", {}, [...HEAD, "--pr", "303", ...TAIL]],
    ["bootstrap", { bootstrap: true }, [...HEAD, "--bootstrap", ...TAIL]],
    ["test gap", { test_gap: "no such case" }, [...HEAD, "--pr", "303", ...TAIL, "--test-gap", "no such case"]],
    ["changelog_only false", { changelog_only: false }, [...HEAD, "--pr", "303", ...TAIL]],
    ["no count", { closes_issues_count: undefined }, [...HEAD, "--pr", "303", ...TAIL.slice(0, -1), "0"]],
  ];
  for (const [name, over, want] of ROWS) assert.deepStrictEqual(argvOf(compose(over)), want, name);
});
caseEnd();

caseBegin("compose-argv-carries-new-fields","bin/worker-dispatch/workers/doc-append.js");
test("each new field adds exactly its own option and value", () => {
  const ROWS = [
    ["issue", { issue: "#4" }, { "--issue": "#4" }],
    ["repo-qualified issue", { issue: "o/r#4" }, { "--issue": "o/r#4" }],
    ["prior_prs", { prior_prs: PRIOR }, { "--prior-prs": PRIOR }],
    ["all_issues", { all_issues: "#5,o/r#4" }, { "--all-issues": "#5,o/r#4" }],
    ["all three, with a test gap", { issue: "#4", all_issues: "#5,#4", prior_prs: PRIOR, test_gap: "gap" },
      { "--issue": "#4", "--all-issues": "#5,#4", "--prior-prs": PRIOR }],
    // null: an option without a value.
    ["changelog_only", { changelog_only: true }, { "--changelog": null }],
    ["changelog_only on a bootstrap", { changelog_only: true, bootstrap: true }, { "--changelog": null }],
    ["changelog_only, with the others", { changelog_only: true, issue: "#4", prior_prs: PRIOR, test_gap: "gap" },
      { "--changelog": null, "--issue": "#4", "--prior-prs": PRIOR }],
  ];
  for (const [name, over, added] of ROWS) {
    const argv = argvOf(compose(over));
    const rest = argv.slice();
    for (const [option, value] of Object.entries(added)) {
      const at = rest.indexOf(option);
      assert.notStrictEqual(at, -1, `${name}: ${option} is passed (${argv.join(" ")})`);
      if (value !== null) assert.strictEqual(rest[at + 1], value, `${name}: value of ${option}`);
      rest.splice(at, value === null ? 1 : 2);
    }
    const plain = { ...over };
    delete plain.issue;
    delete plain.all_issues;
    delete plain.prior_prs;
    delete plain.changelog_only;
    assert.deepStrictEqual(rest, argvOf(compose(plain)), `${name}: the other arguments are unchanged`);
  }
});
caseEnd();
