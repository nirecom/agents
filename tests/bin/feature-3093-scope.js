#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/test-diff-scope, bin/workflow/lib/test-diff-scope.js, bin/workflow/lib/test-diff-scope
// Tags: TL1, bin, run-tests, baseline, test-diff-scope, scope:issue-specific
// #3093 stage 2: the test-diff-scope CLI decides, per test path, whether the test's dependency
// set meets the branch diff (inside / outside / undeterminable) and digests what it judged.
// Each group runs table-driven cases over tmp fixture repos; parts live in feature-3093-scope/.

const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const js = require("./feature-3093-scope/syntax-js");
const bash = require("./feature-3093-scope/syntax-bash");
const trace = require("./feature-3093-scope/trace-deps");
const diff = require("./feature-3093-scope/diff");

caseBegin("js-static-dependency-in-the-diff-is-inside", "bin/workflow/lib/test-diff-scope.js");
test("js-static-dependency-in-the-diff-is-inside", js.inside);
caseEnd();

caseBegin("js-static-dependencies-off-the-diff-are-outside", "bin/workflow/lib/test-diff-scope.js");
test("js-static-dependencies-off-the-diff-are-outside", js.outside);
caseEnd();

caseBegin("js-dynamic-reference-is-undeterminable", "bin/workflow/lib/test-diff-scope.js");
test("js-dynamic-reference-is-undeterminable", js.undeterminable);
caseEnd();

caseBegin("bash-static-dependency-in-the-diff-is-inside", "bin/workflow/lib/test-diff-scope.js");
test("bash-static-dependency-in-the-diff-is-inside", bash.inside);
caseEnd();

caseBegin("bash-static-dependencies-off-the-diff-are-outside", "bin/workflow/lib/test-diff-scope.js");
test("bash-static-dependencies-off-the-diff-are-outside", bash.outside);
caseEnd();

caseBegin("bash-dynamic-or-unlisted-command-is-undeterminable", "bin/workflow/lib/test-diff-scope.js");
test("bash-dynamic-or-unlisted-command-is-undeterminable", bash.undeterminable);
caseEnd();

caseBegin("bash-cd-target-resolves-relative-reads", "bin/workflow/lib/test-diff-scope.js");
test("bash-cd-target-resolves-relative-reads", bash.cdInside);
caseEnd();

caseBegin("bash-cd-without-a-changed-read-is-outside", "bin/workflow/lib/test-diff-scope.js");
test("bash-cd-without-a-changed-read-is-outside", bash.cdOutside);
caseEnd();

caseBegin("bash-expanded-glob-covers-its-matches", "bin/workflow/lib/test-diff-scope.js");
test("bash-expanded-glob-covers-its-matches", bash.globInside);
caseEnd();

caseBegin("bash-glob-adds-nothing-beyond-its-matches", "bin/workflow/lib/test-diff-scope.js");
test("bash-glob-adds-nothing-beyond-its-matches", bash.globOutside);
caseEnd();

caseBegin("bash-parser-gets-past-loop-array-and-regex-forms", "bin/workflow/lib/test-diff-scope.js");
test("bash-parser-gets-past-loop-array-and-regex-forms", bash.parses);
caseEnd();

caseBegin("bash-trace-takes-only-real-targets", "bin/workflow/lib/test-diff-scope.js");
test("bash-trace-takes-only-real-targets", bash.traced);
caseEnd();

caseBegin("bash-search-over-the-repo-root-errors", "bin/workflow/lib/test-diff-scope.js");
test("bash-search-over-the-repo-root-errors", bash.rootSearches);
caseEnd();

caseBegin("bash-walk-of-the-repo-root-is-undeterminable", "bin/workflow/lib/test-diff-scope.js");
test("bash-walk-of-the-repo-root-is-undeterminable", bash.rootWalks);
caseEnd();

caseBegin("bash-walk-below-the-root-stays-outside", "bin/workflow/lib/test-diff-scope.js");
test("bash-walk-below-the-root-stays-outside", bash.belowRootWalks);
caseEnd();

caseBegin("js-walk-of-the-repo-root-is-undeterminable", "bin/workflow/lib/test-diff-scope.js");
test("js-walk-of-the-repo-root-is-undeterminable", js.rootWalks);
caseEnd();

caseBegin("js-walk-below-the-root-stays-outside", "bin/workflow/lib/test-diff-scope.js");
test("js-walk-below-the-root-stays-outside", js.belowRootWalks);
caseEnd();

caseBegin("js-chdir-target-resolves-relative-reads","bin/workflow/lib/test-diff-scope.js");
test("js-chdir-target-resolves-relative-reads", js.chdirInside);
caseEnd();

caseBegin("js-chdir-without-a-changed-read-is-outside", "bin/workflow/lib/test-diff-scope.js");
test("js-chdir-without-a-changed-read-is-outside", js.chdirOutside);
caseEnd();

caseBegin("js-chdir-to-an-unresolved-value-is-undeterminable", "bin/workflow/lib/test-diff-scope.js");
test("js-chdir-to-an-unresolved-value-is-undeterminable", js.chdirUnresolved);
caseEnd();

caseBegin("trace-follows-md-dir-literal-cycle-and-fixture-dir", "bin/workflow/lib/test-diff-scope.js");
test("trace-follows-md-dir-literal-cycle-and-fixture-dir", trace.inside);
caseEnd();

caseBegin("trace-without-a-changed-dependency-is-outside", "bin/workflow/lib/test-diff-scope.js");
test("trace-without-a-changed-dependency-is-outside", trace.outside);
caseEnd();

caseBegin("trace-fails-closed-on-header-size-kind-and-runner", "bin/workflow/lib/test-diff-scope.js");
test("trace-fails-closed-on-header-size-kind-and-runner", trace.undeterminable);
caseEnd();

caseBegin("untracked-file-is-in-the-diff-set", "bin/workflow/lib/test-diff-scope.js");
test("untracked-file-is-in-the-diff-set", diff.untrackedFileIsInTheDiffSet);
caseEnd();

caseBegin("digest-survives-a-head-only-advance", "bin/workflow/lib/test-diff-scope.js");
test("digest-survives-a-head-only-advance", diff.digestSurvivesAHeadOnlyAdvance);
caseEnd();

caseBegin("digest-follows-content", "bin/workflow/lib/test-diff-scope.js");
test("digest-follows-content", diff.digestFollowsContent);
caseEnd();

caseBegin("git-failure-yields-an-error-digest", "bin/workflow/lib/test-diff-scope.js");
test("git-failure-yields-an-error-digest", diff.gitFailureYieldsError);
caseEnd();

caseBegin("cli-prints-one-row-per-path", "bin/workflow/test-diff-scope");
test("cli-prints-one-row-per-path", diff.oneRowPerPath);
caseEnd();
