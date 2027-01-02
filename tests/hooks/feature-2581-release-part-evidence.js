"use strict";
// Tests: hooks/workflow-gate/review-tests-evidence.js, hooks/workflow-state/reentry/anchor.js
// Tags: feature-2581, release-part, review-evidence, step-reentry, scope:issue-specific, TL2, pwsh-not-required
// #2581: the review evidence and the reentry count cover one release part only.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F } = P;
const SB = F.makeBase("f2581ev-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});
const evidence = require(F.rel("hooks/workflow-gate/review-tests-evidence.js"));
const REPO = F.makeRepo(path.join(SB, "repo"));

// hashWith(sid, text): the detail element of the review scope while the plan reads `text`.
function hashWith(sid, text) {
  fs.writeFileSync(P.planFile(sid), text);
  const m = evidence.computeReviewScopeManifest(REPO, { sessionId: sid });
  assert.ok(m.ok, m.error);
  assert.match(m.detail, /^[0-9a-f]{16}$/);
  return m.detail;
}
const worded = (n, word) => P.planText(P.PARTS, { body: (p) => (p.number === n ? word : `Work of ${p.name}.`) });

caseBegin("plan-hash-ignores-the-other-parts", "hooks/workflow-gate/review-tests-evidence.js");
test("plan-hash-ignores-the-other-parts", () => {
  P.session("ev-hash", { cwd: REPO, parts: P.PARTS, detail: P.planText() });
  const own = (n) => {
    const base = hashWith("ev-hash", P.planText());
    for (const other of [1, 2, 3]) {
      assert.strictEqual(hashWith("ev-hash", worded(other, "Reworded.")) === base, other !== n, `part ${n}, a change under part ${other}`);
    }
    assert.notStrictEqual(hashWith("ev-hash", P.planText().replace("# Detail\n", "# Detail\n\nA shared rule.\n")), base, `part ${n}, a change outside every part`);
    hashWith("ev-hash", P.planText());
  };
  own(1);
  P.nextPart("ev-hash", 1);
  own(2);
});
caseEnd();

caseBegin("plan-hash-is-the-whole-file-without-a-declaration", "hooks/workflow-gate/review-tests-evidence.js");
test("plan-hash-is-the-whole-file-without-a-declaration", () => {
  const whole = (text) => require("node:crypto").createHash("sha256").update(text).digest("hex").slice(0, 16);
  P.session("ev-plain", { cwd: REPO });
  assert.strictEqual(hashWith("ev-plain", P.planText()), whole(P.planText()));
  // Declared, but the plan can no longer be read as parts: every change must make the review stale.
  P.session("ev-broken", { cwd: REPO, parts: P.PARTS });
  const broken = P.planText([P.PARTS[0], P.PARTS[2]]);
  assert.strictEqual(hashWith("ev-broken", broken), whole(broken));
});
caseEnd();

caseBegin("diff-of-part-2-leaves-part-1-out", "hooks/workflow-gate/review-tests-evidence.js");
test("diff-of-part-2-leaves-part-1-out", () => {
  const { computeWorkingTreeDiff } = require(F.rel("hooks/lib/branch-diff.js"));
  const main = F.makeRepo(path.join(SB, "two"));
  const git = (...args) => F.git(["-C", main, ...args]).trim();
  git("branch", "-M", "main");
  const write = (rel) => {
    fs.mkdirSync(path.dirname(path.join(main, rel)), { recursive: true });
    fs.writeFileSync(path.join(main, rel), `${rel}\n`);
    git("add", rel);
  };
  git("checkout", "-q", "-b", "feature/fixture");
  write("tests/one.sh");
  git("commit", "-q", "-m", "part 1");
  git("checkout", "-q", "main");
  git("merge", "-q", "--squash", "feature/fixture");
  git("commit", "-q", "-m", "part 1 (#101)");
  git("checkout", "-q", "-b", "feature/fixture-2");
  write("tests/two.sh");
  P.session("ev-diff", { cwd: main, parts: P.PARTS, detail: P.planText() });
  P.nextPart("ev-diff", 1);
  assert.deepStrictEqual(Object.keys(evidence.computeReviewScopeManifest(main, { sessionId: "ev-diff" }).files), ["tests/two.sh"]);
  assert.deepStrictEqual(computeWorkingTreeDiff(main).changedFiles, ["tests/two.sh"]);
});
caseEnd();

caseBegin("release-part-boundary-restarts-the-reentry-count", "hooks/workflow-state/reentry/anchor.js");
test("release-part-boundary-restarts-the-reentry-count", () => {
  const { anchorOf, countSinceAnchor } = require(F.rel("hooks/workflow-state/reentry/anchor.js"));
  const { reviewCycleOf } = require(F.rel("hooks/workflow-state/reentry/reenters.js"));
  const reentry = (seq, step) => ({ kind: "step_reentry", step, cause: "reset", trigger_id: `t${seq}`, seq });
  const edge = (seq, reason) => ({ kind: "cycle_boundary", closed_cycle: 1, reason, seq });
  const before = [reentry(1, "detail"), reentry(2, "detail"), reentry(3, "review_tests")];
  for (const [reason, left] of [["release-part", 1], ["reinit-entry", 3], ["workflow-init-complete", 3]]) {
    const events = [...before, edge(4, reason), reentry(5, "detail")];
    assert.strictEqual(countSinceAnchor(events, "detail"), left, reason);
    assert.strictEqual(anchorOf(events, "detail"), left === 1 ? events[3] : null, reason);
    assert.strictEqual(countSinceAnchor(events.slice(0, 4), "review_tests"), left === 1 ? 0 : 1, `${reason}: every step restarts`);
    assert.ok(reviewCycleOf(events.slice(0, 4), "detail") > reviewCycleOf(before, "detail"), `${reason}: the review starts a new cycle`);
  }
});
caseEnd();

caseBegin("the-boundary-itself-is-no-reentry", "hooks/workflow-state/reentry/anchor.js");
test("the-boundary-itself-is-no-reentry", () => {
  const { countSinceAnchor } = require(F.rel("hooks/workflow-state/reentry/anchor.js"));
  const closeReleasePart = F.need(P.M.boundary, "closeReleasePart");
  P.session("ev-count", { cwd: REPO, parts: P.PARTS });
  P.release("ev-count", 1);
  assert.strictEqual(closeReleasePart("ev-count").closed, true);
  assert.deepStrictEqual(P.eventsOf("ev-count", "step_reentry"), []);
  for (const step of P.PART_STEPS()) assert.strictEqual(countSinceAnchor(P.rawEvents("ev-count"), step), 0, step);
});
caseEnd();
