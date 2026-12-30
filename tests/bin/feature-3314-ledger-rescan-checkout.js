// Tests: bin/check-glossary-ledger-rescan, hooks/workflow-state/glossary-check/ledger-rescan.js
// Tags: TL2, glossary, glossary-drift, concern-ledger, ledger-rescan, worktree, fail-closed, issue-3314, scope:issue-specific, pwsh-not-required
// #3314 S4 decision 2: which checkout the rescan reads, never falling back silently to the directory it
// was started from. Decision 3: an input that cannot be read, or an unapproved Glossary row, is undecided.
// Split from feature-3314-ledger-rescan.js on the time budget, same fixture.
// TL3 gap (what this test does NOT catch): the WORKTREE_OFF approval dialog; the marker it leaves is
// written here. Mitigation: the marker readers are the ones the hooks use.
"use strict";

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  F, TERM, VARIANT, PLAN_FORMATS, REVIEW_FORMATS, VARIANT_ROW, git, stageFile, targetOf, bodyOf, intentWith, scene,
  editState, expectCode, expectUndecided, expectRefused, expectClosed, stage, mark, forEachFormat,
} = require("./feature-3314-ledger-rescan/fixture");

caseBegin("session-worktree-wins-over-the-start-directory", "bin/check-glossary-ledger-rescan");
test("run from the main worktree, the session's own worktree is scanned", () => {
  for (const [tag, opts] of [["cwd", {}], ["field", { cwd: "repo", sessionWorktree: true }]]) {
    const s = scene(`main-${tag}`, "test-review", opts);
    stage(s, VARIANT);
    expectCode(s, 1, `${tag}: the drift of the target branch`, { cwd: s.repo });
    expectRefused(s, `${tag}: accept from the main worktree`, { cwd: s.repo });
    mark(s, "worktree-off");
    expectCode(s, 1, `${tag}: the recorded worktree also wins while enforcement is off`, { cwd: s.repo });
    stage(s, TERM);
    stageFile(s.repo, targetOf(s.format), bodyOf(s.format, VARIANT));
    expectCode(s, 0, `${tag}: a drift that only the start directory has`, { cwd: s.repo });
    expectClosed(s, `${tag}: the branch fixed`, { cwd: s.repo });
  }
});
caseEnd();

caseBegin("moved-or-removed-worktree-is-undecided", "hooks/workflow-state/glossary-check/ledger-rescan.js");
test("a recorded worktree that was moved or removed is never replaced by the start directory", () => {
  for (const format of ["outline-plan", "test-review"]) {
    const s = scene(`lost-${format}`, format, { cwd: "repo", sessionWorktree: true });
    expectCode(s, 0, "the recorded worktree is in place (control)", { cwd: s.repo });
    const moved = `${s.wt}-moved`;
    fs.renameSync(s.wt, moved);
    expectUndecided(s, "the worktree was moved", /worktree/i, { cwd: s.repo });
    expectRefused(s, "the worktree moved", { cwd: s.repo });
    fs.rmSync(moved, { recursive: true, force: true, maxRetries: 5 });
    expectUndecided(s, "the worktree was removed", /worktree/i, { cwd: s.repo });
  }
});
caseEnd();

caseBegin("unreadable-state-is-undecided", "bin/check-glossary-ledger-rescan");
test("a corrupt state file is undecided and accept refuses", () => {
  for (const format of ["outline-plan", "test-review"]) {
    const s = scene(`corrupt-${format}`, format);
    fs.writeFileSync(F.statePath(s.sid), "{ not json");
    expectUndecided(s, "a corrupt state file");
    expectRefused(s, "a corrupt state file");
  }
});
caseEnd();

caseBegin("review-without-a-worktree-needs-enforcement-off", "hooks/workflow-state/glossary-check/ledger-rescan.js");
test("a review session with no worktree is decided only while worktree enforcement is off", () => {
  const off = [
    ["the worktree-off marker", (s) => { mark(s, "worktree-off"); return {}; }],
    ["the workflow-off marker", (s) => { mark(s, "workflow-off"); return {}; }],
    ["ENFORCE_WORKTREE=off", () => ({ ENFORCE_WORKTREE: "off" })],
    ["ENFORCE_WORKTREE_EXCLUDE", (s) => ({ ENFORCE_WORKTREE_EXCLUDE: s.repo })],
  ];
  off.forEach(([label, turnOff], i) => {
    const s = scene(`off-${i}`, "test-review", { cwd: "repo" });
    s.at = s.repo;
    stage(s, TERM);
    expectUndecided(s, `enforcement on, before ${label}`, /worktree/i);
    if (i === 0) assert.match(expectRefused(s, "no worktree recorded").err, /worktree/i, "accept shows the cause");
    const env = turnOff(s);
    const r = expectCode(s, 0, `a clean start directory under ${label}`, { env });
    assert.ok(r.err.includes(path.basename(s.repo)), `${label}: stderr names the checkout used: ${r.err}`);
    stage(s, VARIANT);
    expectCode(s, 1, `a drifting start directory under ${label}`, { env });
    if (i === 0) expectRefused(s, `a drift under ${label}`, { env });
  });
});
caseEnd();

caseBegin("plan-before-the-worktree-uses-the-start-directory", "hooks/workflow-state/glossary-check/ledger-rescan.js");
test("a plan session that never recorded a worktree is decided in the start directory", () => {
  for (const [format, artifact] of [["outline-plan", "outline"], ["detail-plan", "detail"]]) {
    const s = scene(`early-${artifact}`, format, { cwd: "repo", planBody: F.planBody(artifact, VARIANT) });
    s.at = s.repo;
    expectCode(s, 1, "the plan drifts");
    F.writePlan(s.sid, artifact, F.planBody(artifact, TERM));
    expectCode(s, 0, "the plan is fixed");
    expectUndecided(s, "a start directory outside any repository", null, { cwd: F.PLANS_DIR });
    editState(s.sid, (st) => { st.session_worktree = `${s.wt}-elsewhere`; });
    expectUndecided(s, "a recorded worktree that is not there", /worktree/i);
  }
});
caseEnd();

caseBegin("intent-glossary-row-counts-only-when-approved", "hooks/workflow-state/glossary-check/ledger-rescan.js");
test("an approved Glossary row closes the concern; an unapproved one does not", () => {
  for (const format of ["outline-plan", "test-review"]) {
    const planBody = format === "outline-plan" ? F.planBody("outline", VARIANT) : undefined;
    const s = scene(`row-${format}`, format, { planBody });
    if (format === "test-review") stage(s, VARIANT);
    expectCode(s, 1, "no row names the variant");
    F.writePlan(s.sid, "intent", intentWith(VARIANT_ROW));
    expectUndecided(s, "an unapproved row", /CONFIRM_INTENT/);
    assert.match(expectRefused(s, "an unapproved row").err, /--gate/, "accept shows the way out");
    const ok = scene(`rowok-${format}`, format, { planBody, intentBody: intentWith(VARIANT_ROW) });
    if (format === "test-review") stage(ok, VARIANT);
    expectCode(ok, 0, "the row under an approved intent");
    expectClosed(ok, "an approved row");
  }
});
caseEnd();

caseBegin("missing-base-or-unreadable-input-is-undecided", "bin/check-glossary-ledger-rescan");
test("no merge base, a broken index and a missing plan never read as clean", () => {
  forEachFormat(REVIEW_FORMATS, (format, tag) => {
    const s = scene(`base-${tag}`, format);
    stage(s, TERM);
    expectCode(s, 0, "the control");
    const env = { DEFAULT_BRANCHES: "no-such-branch" };
    expectUndecided(s, "no merge base", /git fetch origin/, { env });
    assert.match(expectRefused(s, "no merge base", { env }).err, /git fetch origin/);
    const index = path.resolve(s.wt, git(s.wt, ["rev-parse", "--git-path", "index"]).stdout.trim());
    fs.writeFileSync(index, "not an index");
    expectUndecided(s, "a broken index");
    expectRefused(s, "a broken index");
  });
  forEachFormat(PLAN_FORMATS, (format, artifact) => {
    const s = scene(`noplan-${artifact}`, format);
    fs.rmSync(F.planPath(s.sid, artifact));
    expectUndecided(s, "a missing plan file");
    expectRefused(s, "a missing plan file");
  });
});
caseEnd();
