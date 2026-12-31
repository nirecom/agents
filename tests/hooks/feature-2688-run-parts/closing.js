"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/record-run.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, scope:issue-specific, issue-3115
// #3115: a failure stays open until a run proves that very test passed. Whether the tree changed
// between the runs (input_version) never decides it.

const fs = require("fs");
const path = require("path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const F = require("../../lib/run-tests-outcome-fixture");
const D = require("./drive");
const R = require("./route");
const { check, eq } = F;

const ROUTES = ["dispatch", "version", "null", "stdout"];
const hit = (p, n) => `worktree-change ${p} tree=/x kind=tracked paths=${n || "a"}.txt`;
const verdictOf = (r) => { const e = F.runTests(r.sid); return [e.status, e.hit_count || 0]; };
const lastPassed = (r) => { const p = D.parts(r.sid) || []; return p.length === 0 ? undefined : p[p.length - 1].passed; };

caseBegin("unrelated-pass-keeps-earlier-failures", "hooks/workflow-run-tests/run-parts.js");
function unrelatedPassKeepsFailures() {
  for (const kind of ROUTES) {
    const r = R.route(kind);
    r.run([r.A, r.B], { fail: [r.A, r.B] });
    r.run([r.C], { pass: [r.C] });
    R.want("A and B failed, only C passed", r, "pending", [r.A, r.B]);
    R.wantOpen("A and B failed, only C passed", r, true);
    r.run([r.A], { pass: [r.A] });
    R.want("then A passed", r, "pending", [r.B]);
    r.run([r.B], { pass: [r.B] });
    R.want("then B passed", r, "complete", []);
    R.wantOpen("then B passed", r, false);
  }
}
caseEnd();

caseBegin("skip-does-not-close-a-failure", "hooks/workflow-run-tests/run-parts.js");
function skipIsNotAPass() {
  for (const kind of ["dispatch", "stdout"]) {
    const r = R.route(kind);
    r.run([r.A], { fail: [r.A] });
    r.run([r.A, r.B], { pass: [r.B], skip: [r.A] });
    R.want("A failed, then SKIP A and PASS B", r, "pending", [r.A]);
    r.run([r.A, r.B], { pass: [r.A], skip: [r.B] });
    R.want("then PASS A and SKIP B", r, "complete", []);
  }
}
caseEnd();

caseBegin("skip-list-count-mismatch-closes-nothing", "hooks/workflow-run-tests/run-parts.js");
function skipListDisagreesClosesNothing() {
  for (const [label, skipped] of [["empty list", []], ["two paths for one SKIP", [D.A, D.B]], ["a path outside the selection", [D.C]], ["no list", undefined]]) {
    const r = R.route("dispatch");
    r.run([r.A], { fail: [r.A] });
    r.run([r.A, r.B], { pass: [r.A], skip: [r.B], o: { skipped } });
    R.want(`SKIP=1 with ${label}`, r, "pending", [r.A]);
  }
}
caseEnd();

// Every count matches its list, so only the overlap says the lists cannot be trusted.
caseBegin("overlapping-lists-close-nothing", "hooks/workflow-run-tests/run-parts.js");
function overlappingListsProveNothing() {
  const { A, B, C } = D;
  const rows = [
    ["B is in FAIL and SKIP", { pass: [A], fail: [B], skip: [C], o: { skipped: [B] } }, [A, B]],
    ["B is in FAIL and UNRUNNABLE", { pass: [A], fail: [B], unrun: [{ path: B, missing: "pwsh" }] }, [A, B]],
    ["B is in SKIP and UNRUNNABLE", { pass: [A], skip: [B], unrun: [{ path: B, missing: "pwsh" }] }, [A]],
  ];
  for (const [label, res, failing] of rows) {
    const r = R.route("dispatch");
    r.run([A], { fail: [A] });
    r.run([A, B, C], res);
    R.want(label, r, "pending", failing);
    check(`${label}: no pass is proven`, () => eq(lastPassed(r), null, "passed of the last part"));
  }
  const ok = R.route("dispatch");
  ok.run([A], { fail: [A] });
  ok.run([A, B, C], { pass: [A], fail: [B], skip: [C] });
  R.want("control: the same counts without an overlap", ok, "pending", [B]);
  check("control: A's pass is proven", () => eq(lastPassed(ok), [A], "passed of the last part"));
}
caseEnd();

caseBegin("later-failure-adds-to-earlier-failure", "hooks/workflow-run-tests/run-parts.js");
function laterFailureAddsUp() {
  for (const kind of ROUTES) {
    const r = R.route(kind);
    const exits = (label, want) => check(`${label} [${kind}]: failing prints each exit unchanged`, () => {
      const out = F.run("bin/workflow/run-tests-baseline-evidence", ["failing", "--session", r.sid]);
      eq([out.status, out.stdout.split("\n").filter((l) => l.startsWith("EXIT\t")).sort()], [0, want.sort()], `[rc, EXIT lines] ${out.stderr}`);
    });
    r.run([r.A], { fail: [r.A], exits: { [r.A]: 124 } });
    r.run([r.B], { fail: [r.B], exits: { [r.B]: 1 } });
    R.want("A failed, then B failed too", r, "pending", [r.A, r.B]);
    exits("A failed with 124, then B with 1", [`EXIT\t124\t${r.A}`, `EXIT\t1\t${r.B}`]);
    if (kind !== "dispatch") continue; // one route is enough here: the merge no longer sees it
    r.run([r.B], { pass: [r.B] });
    exits("then B passed",[`EXIT\t124\t${r.A}`]);
  }
}
caseEnd();

caseBegin("hit-with-id-closes-only-by-its-own-test", "hooks/workflow-run-tests/run-parts.js");
function hitClosesOnlyByItsOwnTest() {
  const r = R.route("version");
  r.run([], { pass: [r.A, r.B, r.C], hits: [hit(r.A)] });
  const holds = (label) => check(`HIT: ${label} leaves A's HIT open`, () => eq(verdictOf(r), ["pending", 1], "[status, hit_count]"));
  r.run([r.C], { pass: [r.C] });
  holds("an unrelated pass");
  r.run([r.A, r.B], { pass: [r.B], skip: [r.A] });
  holds("a SKIP of A");
  r.run([r.A], { pass: [r.A] });
  check("HIT: a run of A without a HIT closes it", () => eq(F.runTests(r.sid).status, "complete", "status"));
}
caseEnd();

// The test ran to its end and changed nothing, so its HIT is gone although it fails.
caseBegin("failing-rerun-without-hit-closes-the-hit", "hooks/workflow-run-tests/record-run.js");
function failureWithoutHitClosesTheHit() {
  const r = R.route("version");
  r.run([], { pass: [r.B, r.C], fail: [r.A], hits: [hit(r.A)] });
  check("HIT and failure of A: precondition", () => eq(verdictOf(r), ["pending", 1], "[status, hit_count]"));
  r.run([r.A], { fail: [r.A] });
  check("A fails again without a HIT: hit_count is 0", () => eq(verdictOf(r), ["pending", 0], "[status, hit_count]"));
  R.want("A fails again without a HIT: only the failure is left", r, "pending", [r.A]);
  r.run([r.A], { pass: [r.A] });
  R.want("then A passed", r, "complete", []);
}
caseEnd();

// The hook keeps at most 20 HIT lines; the 21st is only a number, so no rerun can prove it gone.
caseBegin("unlisted-hit-needs-a-full-run", "hooks/workflow-run-tests/run-parts.js");
function unlistedHitNeedsAFullRun() {
  const names = Array.from({ length: 21 }, (_, i) => `tests/hooks/h${i}.js`);
  const r = R.route("dispatch");
  F.writeFiles(r.cwd, Object.fromEntries(names.map((p) => [p, "\"use strict\";\n"])));
  r.run([], { pass: names, hits: names.map((p) => hit(p)) });
  const listed = (F.runTests(r.sid).hit_summary || []).map((h) => names.find((p) => h.includes(`${p} `))).filter(Boolean);
  check("21 HITs: precondition — 20 are listed", () => eq(listed.length, 20, "listed HITs"));
  r.run(listed, { pass: listed });
  check("21 HITs: rerunning the 20 listed tests stays pending", () => eq(F.runTests(r.sid).status, "pending", "status"));
  R.wantOpen("21 HITs", r, true);
  r.run([], { pass: names });
  check("21 HITs: a full run closes it", () => eq(F.runTests(r.sid).status, "complete", "status"));
}
caseEnd();

caseBegin("deleted-test-file-closes-its-failure", "hooks/workflow-run-tests/run-parts.js");
function deletedFileCloses() {
  const gone = R.route("dispatch");
  gone.run([gone.A, gone.B], { fail: [gone.A, gone.B] });
  fs.rmSync(path.join(gone.cwd, gone.A));
  gone.run([gone.C], { pass: [gone.C] });
  R.want("A was deleted after it failed, C passed", gone, "pending", [gone.B]);

  // The root itself is gone: "the file is missing" proves nothing about the test.
  const noRoot = R.route("dispatch");
  noRoot.run([noRoot.A], { fail: [noRoot.A] });
  const parts = D.parts(noRoot.sid);
  const moved = D.repo();
  fs.rmSync(noRoot.cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  R.place(noRoot.sid, noRoot.cwd, 200, [noRoot.C], { pass: [noRoot.C] });
  check("fixture: the failing part was recorded before the root went away", () => eq(Array.isArray(parts) && fs.existsSync(moved), true, "parts"));
  R.want("the whole root is missing", noRoot, "pending", [noRoot.A]);

  // tests/hooks is now a file, so stat answers ENOTDIR on POSIX; Windows answers ENOENT for it.
  if (process.platform !== "win32") {
    const notDir = R.route("dispatch");
    notDir.run([notDir.A], { fail: [notDir.A] });
    fs.rmSync(path.join(notDir.cwd, "tests", "hooks"), { recursive: true, force: true });
    F.writeFiles(notDir.cwd, { "tests/hooks": "not a directory\n" });
    notDir.run(["tests/other.js"], { pass: ["tests/other.js"] });
    R.want("a stat error other than ENOENT", notDir, "pending", [notDir.A]);
  }
}
caseEnd();

module.exports = {
  unrelatedPassKeepsFailures, skipIsNotAPass, skipListDisagreesClosesNothing, overlappingListsProveNothing, laterFailureAddsUp,
  hitClosesOnlyByItsOwnTest, failureWithoutHitClosesTheHit, unlistedHitNeedsAFullRun, deletedFileCloses,
};
