"use strict";
// Tests: hooks/lib/block-case-markers/select-runs.js, hooks/lib/block-case-markers/run-checker.js
// Tags: TL1, hooks, case-markers, scope:issue-specific
// #3318: which checks hooks/block-case-markers.js runs for a file's state, in which order and
// with which arguments. TL3 gap: the hook driven by a live edit (mitigation: the registered
// command in tests/hooks/feature-2411-gate-integration.sh).

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const MODULES = path.resolve(__dirname, "..", "..", "hooks", "lib", "block-case-markers");
// Loaded inside each test, so a module that does not load fails its own cases only.
const selectRuns = (...a) => require(path.join(MODULES, "select-runs.js")).selectRuns(...a);
const checkerArgs = (...a) => require(path.join(MODULES, "run-checker.js")).checkerArgs(...a);

const restore = isolate();
const top = fs.mkdtempSync(path.join(os.tmpdir(), "select-runs-"));
after(() => {
  fs.rmSync(top, { recursive: true, force: true });
  restore();
});
// Without .agents.json the case-marker checks apply only where the helper library exists.
fs.mkdirSync(path.join(top, "tests", "lib"), { recursive: true });
fs.writeFileSync(path.join(top, "tests", "lib", "harness.js"), "\n");

const REL = "tests/hooks/feature-1-sample.js";
const state = (head, post = "after\n") => ({ rel: REL, top, head, post });
const on = () => false;
const names = (clis) => clis.map((c) => path.basename(c));
const selected = (r) => r.runs.flatMap((run) => names(run.clis));

caseBegin("new-file-selects-every-check-in-order", "hooks/lib/block-case-markers/select-runs.js");
test("a new file gets the case-marker group, then language match and prose read", () => {
  const r = selectRuns([state(null)], { proseReadOff: on });
  assert.deepStrictEqual(r.runs.map((run) => names(run.clis)), [
    ["check-case-markers.sh", "check-self-impl.sh", "check-test-runner.sh"],
    ["check-test-language-match.sh", "check-prose-read.sh"],
  ]);
  assert.deepStrictEqual(r.notes, []);
  const [markers, language] = r.runs;
  for (const run of r.runs) {
    assert.deepStrictEqual({ rel: run.rel, top: run.top, post: run.post, head: run.head }, state(null));
  }
  assert.strictEqual(markers.entry.id, "js");
  assert.strictEqual(language.entry, null);

  const other = { ...state(null), rel: "tests/hooks/feature-2-sample.js" };
  const two = selectRuns([state(null), other], { proseReadOff: on });
  assert.deepStrictEqual(two.runs.map((run) => [run.rel, run.clis.length]), [[REL, 3], [other.rel, 3], [REL, 2], [other.rel, 2]]);
});
caseEnd();

caseBegin("changed-file-skips-the-case-marker-check", "hooks/lib/block-case-markers/select-runs.js");
test("a changed existing file is not asked for markers", () => {
  const head = Buffer.from("before\n");
  const r = selectRuns([state(head)], { proseReadOff: on });
  assert.deepStrictEqual(selected(r), ["check-self-impl.sh", "check-test-runner.sh", "check-test-language-match.sh", "check-prose-read.sh"]);
  for (const run of r.runs) assert.ok(head.equals(run.head));
});
caseEnd();

caseBegin("unchanged-file-gets-language-match-and-prose-read", "hooks/lib/block-case-markers/select-runs.js");
test("a write of what HEAD has gets language match and prose read only", () => {
  const r = selectRuns([state(Buffer.from("same\n"), "same\n")], { proseReadOff: on });
  assert.deepStrictEqual(selected(r), ["check-test-language-match.sh", "check-prose-read.sh"]);
});
caseEnd();

caseBegin("unreadable-head-selects-nothing", "hooks/lib/block-case-markers/select-runs.js");
test("a file whose HEAD content is unknown gets no check", () => {
  const r = selectRuns([state(undefined)], { proseReadOff: on });
  assert.deepStrictEqual(r, { runs: [], notes: [] });
});
caseEnd();

caseBegin("filtered-paths-never-read-head-or-post", "hooks/lib/block-case-markers/select-runs.js");
test("states under tests/lib/ and tests/_archive/ give no run and read neither head nor post", () => {
  let reads = 0;
  const lazy = (rel) => ({
    rel,
    top,
    get head() {
      reads += 1;
      return null;
    },
    get post() {
      reads += 1;
      return "after\n";
    },
  });
  const names = ["feature-1-x.js", "feature-1-x.sh", "Feature1.Tests.ps1", "test_feature_1.py", "feature-1-x.ts"];
  const dropped = ["tests/lib", "tests/_archive"].flatMap((dir) => names.map((n) => `${dir}/${n}`));
  const r = selectRuns(dropped.map(lazy), { proseReadOff: on });
  assert.deepStrictEqual(r, { runs: [], notes: [] });
  assert.strictEqual(reads, 0);

  selectRuns([lazy(REL)], { proseReadOff: on });
  assert.ok(reads > 0, "the getters count the reads of a kept path");
});
caseEnd();

caseBegin("prose-read-off-drops-the-check-with-one-notice","hooks/lib/block-case-markers/select-runs.js");
test("prose read switched off leaves one notice and is asked once", () => {
  let asked = 0;
  const off = () => {
    asked += 1;
    return true;
  };
  const r = selectRuns([state(null), { ...state(null), rel: "tests/hooks/feature-2-sample.js" }], { proseReadOff: off });
  assert.ok(!selected(r).includes("check-prose-read.sh"));
  assert.ok(selected(r).includes("check-test-language-match.sh"));
  assert.strictEqual(r.notes.length, 1);
  assert.match(r.notes[0], /code=PROSE_READ_BYPASSED$/);
  assert.strictEqual(asked, 1);

  selectRuns([{ ...state(null), rel: "docs/a.md" }], { proseReadOff: off });
  assert.strictEqual(asked, 1);
});
caseEnd();

caseBegin("checker-args-name-the-head-copy-or-the-source-pool", "hooks/lib/block-case-markers/run-checker.js");
test("a head copy goes to --head; without one the pool checks get --source-pool", () => {
  const args = (name, headCopy) => checkerArgs({ cli: `repo/bin/${name}`, rel: REL, tmpFile: "tmp/a.js", headCopy });
  const POOL = ["check-case-markers.sh", "check-self-impl.sh", "check-test-language-match.sh", "check-prose-read.sh"];
  for (const name of [...POOL, "check-test-runner.sh"]) {
    assert.deepStrictEqual(args(name, "tmp/head/a.js"), ["--rel", REL, "--head", "tmp/head/a.js", "tmp/a.js"]);
  }
  for (const name of POOL) {
    assert.deepStrictEqual(args(name, null), ["--rel", REL, "--source-pool", "worktree", "tmp/a.js"]);
  }
  assert.deepStrictEqual(args("check-test-runner.sh", null), ["--rel", REL, "tmp/a.js"]);
});
caseEnd();
