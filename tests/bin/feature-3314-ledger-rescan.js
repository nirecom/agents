// Tests: bin/check-glossary-ledger-rescan, hooks/workflow-state/glossary-check/ledger-rescan.js, hooks/workflow-state/glossary-check/scope/artifact.js, hooks/workflow-state/glossary-check/scope/changed-lines.js
// Tags: TL2, glossary, glossary-drift, concern-ledger, ledger-rescan, fail-closed, issue-3314, scope:issue-specific, pwsh-not-required
// #3314 S4 decision 1 and the exit codes: what the rescan of a tagged concern reads. Decisions 2 (which
// checkout) and 3 (what is undecided) are in feature-3314-ledger-rescan-checkout.js; `accept` on its
// own is in feat-2529-glossary-ledger-tag.sh.
// TL3 gap (what this test does NOT catch): a live reviewer that tags a concern and a live session that
// fixes the text before `accept`. Mitigation: the real CLIs run on real git history here.
"use strict";

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  F, TERM, VARIANT, OTHER_VARIANT, PLAN_FORMATS, REVIEW_FORMATS, git, stageFile, writeFile, commit,
  targetOf, bodyOf, scene, expectCode, expectUndecided, expectRefused, expectClosed, stage, forEachFormat,
} = require("./feature-3314-ledger-rescan/fixture");

caseBegin("review-drift-stays-refused-after-commit-and-unstage", "bin/check-glossary-ledger-rescan");
test("a drift left in the text refuses accept while staged, unstaged and committed", () => forEachFormat(REVIEW_FORMATS, (format, tag) => {
  const s = scene(`left-${tag}`, format);
  stage(s, VARIANT);
  expectCode(s, 1, "a staged drift is found");
  expectRefused(s, "a staged drift");
  git(s.wt, ["rm", "-q", "--cached", "--", targetOf(format)]);
  expectUndecided(s, "an untracked file of the step", /stage/i);
  assert.match(expectRefused(s, "an unstaged drift").err, /stage/i, "accept shows the cause the rescan printed");
  git(s.wt, ["add", "--", targetOf(format)]);
  commit(s.wt, "fixture: drift");
  expectCode(s, 1, "a committed drift is still found");
  expectRefused(s, "a committed drift");
}));
caseEnd();

caseBegin("review-fixed-text-closes", "bin/check-glossary-ledger-rescan");
test("fixing the text closes the concern, whether the drift was staged or committed", () => forEachFormat(REVIEW_FORMATS, (format, tag) => {
  const s = scene(`fixed-${tag}`, format);
  stage(s, VARIANT);
  commit(s.wt, "fixture: drift");
  stage(s, TERM);
  expectCode(s, 0, "a staged fix of a committed drift");
  expectClosed(s, "the text fixed");
  commit(s.wt, "fixture: fix");
  expectCode(s, 0, "the committed fix");
}));
caseEnd();

caseBegin("review-unstaged-change-is-undecided", "hooks/workflow-state/glossary-check/ledger-rescan.js");
test("an unstaged edit or deletion of the step's file is undecided; another step's file does not count", () => forEachFormat(REVIEW_FORMATS, (format, tag) => {
  const s = scene(`dirty-${tag}`, format);
  stage(s, TERM);
  commit(s.wt, "fixture: clean");
  const other = REVIEW_FORMATS.find((f) => f !== format);
  writeFile(s.wt, targetOf(other), bodyOf(other, VARIANT));
  expectCode(s, 0, "an untracked file of the other step");
  writeFile(s.wt, targetOf(format), bodyOf(format, VARIANT));
  expectUndecided(s, "an unstaged edit", /stage/i);
  fs.rmSync(path.join(s.wt, targetOf(format)));
  expectUndecided(s, "an unstaged deletion", /stage/i);
}));
caseEnd();

caseBegin("review-deleted-file-closes", "hooks/workflow-state/glossary-check/ledger-rescan.js");
test("deleting the drifting file closes the concern once staged and once committed; so does no change at all", () => forEachFormat(REVIEW_FORMATS, (format, tag) => {
  const s = scene(`gone-${tag}`, format);
  expectCode(s, 0, "a branch with no change");
  stage(s, VARIANT);
  commit(s.wt, "fixture: drift");
  git(s.wt, ["rm", "-q", "--", targetOf(format)]);
  expectCode(s, 0, "a staged deletion");
  expectClosed(s, "the file deleted");
  commit(s.wt, "fixture: delete");
  expectCode(s, 0, "a committed deletion");
}));
caseEnd();

caseBegin("review-only-the-named-term-counts", "bin/check-glossary-ledger-rescan");
test("a drift of another term does not hold the concern; the term is compared normalized", () => forEachFormat(REVIEW_FORMATS, (format, tag) => {
  const s = scene(`other-${tag}`, format);
  stage(s, OTHER_VARIANT);
  expectCode(s, 1, "the other term itself (control)", { term: "review scope" });
  expectCode(s, 0, "only another term's drift remains");
  expectClosed(s, "only another term's drift left");
  stage(s, VARIANT);
  expectCode(s, 1, "the term spelled another way in --term", { term: "Workflow-Steps" });
}));
caseEnd();

caseBegin("review-branch-diff-is-line-based", "hooks/workflow-state/glossary-check/scope/changed-lines.js");
test("the scan covers the lines changed since the merge base, not the older lines of the file", () => forEachFormat(REVIEW_FORMATS, (format, tag) => {
  const target = targetOf(format);
  const s = scene(`lines-${tag}`, format, {
    onMain: (repo) => { stageFile(repo, target, bodyOf(format, VARIANT)); commit(repo, "fixture: old wording on main"); },
  });
  stageFile(s.wt, target, bodyOf(format, VARIANT) + bodyOf(format, "clean line"));
  expectCode(s, 0, "the old wording sits on a line the branch did not change");
  stageFile(s.wt, target, bodyOf(format, VARIANT) + bodyOf(format, VARIANT));
  commit(s.wt, "fixture: drift on a new line");
  stageFile(s.wt, target, bodyOf(format, VARIANT) + bodyOf(format, VARIANT) + bodyOf(format, "clean line"));
  expectCode(s, 1, "a committed drift behind a later clean staged change of the same file");
}));
caseEnd();

caseBegin("review-append-only-record-is-left-out", "hooks/workflow-state/glossary-check/scope/artifact.js");
test("a spelling left only in an append-only record does not refuse", () => {
  const s = scene("append", "review-security-shared");
  stageFile(s.wt, "docs/changelog/a.js", bodyOf(s.format, VARIANT));
  expectCode(s, 0, "an append-only record, staged");
  commit(s.wt, "fixture: record");
  expectCode(s, 0, "an append-only record, committed");
  expectClosed(s, "the spelling left in an append-only record");
  stageFile(s.wt, "docs/notes/a.js", bodyOf(s.format, VARIANT));
  expectCode(s, 1, "the same text outside the records (control)");
});
caseEnd();

caseBegin("review-merge-incoming-files", "hooks/workflow-state/glossary-check/scope/artifact.js");
test("a merge leaves out main's files; an unreadable or octopus MERGE_HEAD leaves out none", () => forEachFormat(REVIEW_FORMATS, (format, tag) => {
  const target = targetOf(format);
  const s = scene(`merge-${tag}`, format);
  writeFile(s.wt, "README.md", "# Fixture\n\nbranch\n");
  git(s.wt, ["add", "README.md"]);
  commit(s.wt, "fixture: branch");
  stageFile(s.repo, target, bodyOf(format, VARIANT));
  commit(s.repo, "fixture: main");
  git(s.wt, ["-c", "user.email=f@example.invalid", "-c", "user.name=f", "merge", "-q", "--no-ff", "--no-commit", "main"]);
  expectCode(s, 0, "the drift came from main");
  const rel = git(s.wt, ["rev-parse", "--git-path", "MERGE_HEAD"]).stdout.trim();
  const mergeHead = path.resolve(s.wt, rel);
  const oid = fs.readFileSync(mergeHead, "utf8");
  fs.writeFileSync(mergeHead, oid + git(s.repo, ["rev-parse", "main~1"]).stdout);
  expectCode(s, 1, "an octopus merge");
  fs.rmSync(mergeHead);
  fs.mkdirSync(mergeHead);
  expectCode(s, 1, "an unreadable MERGE_HEAD");
  fs.rmdirSync(mergeHead);
  fs.writeFileSync(mergeHead, oid);
  stageFile(s.wt, target.replace(/(\.\w+)$/, "-own$1"), bodyOf(format, VARIANT));
  expectCode(s, 1, "the branch's own drift during the merge");
}));
caseEnd();

caseBegin("plan-approval-range-decides", "hooks/workflow-state/glossary-check/ledger-rescan.js");
test("a plan drift refuses inside the approval range and closes under ## Issues or once fixed", () => forEachFormat(PLAN_FORMATS, (format, artifact) => {
  const clean = F.planBody(artifact, TERM);
  const s = scene(`plan-${artifact}`, format, { planBody: F.planBody(artifact, VARIANT) });
  expectCode(s, 1, "the drift is in the approval range");
  expectRefused(s, "the drift in the approval range");
  F.writePlan(s.sid, artifact, `${clean}\n## Issues\n\n- #1: the ${VARIANT} title\n`);
  expectCode(s, 0, "the spelling is left only under ## Issues");
  expectClosed(s, "the spelling left only under ## Issues");
  F.writePlan(s.sid, artifact, clean);
  writeFile(s.wt, "tests/t.sh", bodyOf("test-review", VARIANT));
  expectCode(s, 0, "the plan is fixed; the git diff is not read", { env: { DEFAULT_BRANCHES: "no-such-branch" } });
}));
caseEnd();

caseBegin("argument-errors-exit-two", "bin/check-glossary-ledger-rescan");
test("a missing, unknown or invalid argument exits 2 with a message", () => {
  const s = scene("args", "test-review");
  const full = { "--session": s.sid, "--format": s.format, "--term": TERM };
  const argsOf = (over) => Object.entries(Object.assign({}, full, over)).filter(([, v]) => v !== null).flat();
  expectCode(s, 0, "the full argument list (control)", { args: argsOf({}) });
  const rows = [
    ["no --session", argsOf({ "--session": null })], ["no --format", argsOf({ "--format": null })],
    ["no --term", argsOf({ "--term": null })], ["an empty --term", argsOf({ "--term": "" })],
    ["a flag without its value", argsOf({ "--term": null }).concat("--term")], ["an unknown flag", argsOf({ "--nope": "x" })],
    ["an unknown format", argsOf({ "--format": "nope" })], ["a format of no glossary step", argsOf({ "--format": "security-plan" })],
    ["a step name as the format", argsOf({ "--format": "review_tests" })],
    ["a session id with a path in it", argsOf({ "--session": "../escape" })],
    ["a session with no state", argsOf({ "--session": "no-such-session" })],
  ];
  for (const [label, args] of rows) expectUndecided(s, label, null, { args });
});
caseEnd();

// Regression: green before and after #3314; the comparison base argument defaults to HEAD.
caseBegin("default-base-is-head-regression", "hooks/workflow-state/glossary-check/scope/changed-lines.js");
test("artifactRS and changedLinesOf without a base argument still compare the index with HEAD", () => {
  const { artifactRS, git: gitRun } = require("../../hooks/workflow-state/glossary-check/scope/artifact");
  const { changedLinesOf } = require("../../hooks/workflow-state/glossary-check/scope/changed-lines");
  const s = scene("head", "test-review");
  stageFile(s.wt, "tests/old.sh", "one\n");
  stageFile(s.wt, "tests/t.sh", "one\n");
  commit(s.wt, "fixture: committed on the branch");
  stageFile(s.wt, "tests/t.sh", "one\ntwo\n");
  const read = artifactRS(s.wt, "review_tests", () => "review_tests");
  const text = JSON.stringify(read, (k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
  assert.ok(text.includes("tests/t.sh") && !text.includes("tests/old.sh"), text);
  const lines = changedLinesOf(gitRun, s.wt);
  assert.deepEqual([...lines.keys()], ["tests/t.sh"]);
  assert.deepEqual([...lines.get("tests/t.sh")], [2]);
});
caseEnd();
