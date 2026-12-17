#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/checkout.js, bin/lib/audit-test-debt/update.js, bin/lib/audit-test-debt/pr.js
// Tags: TL2, scope:issue-specific, test-debt, audit, ledger, run-path-normalisation, full-generation
// #2488 commit 3 — the test debt audit: checkout.js's guard before `git clean` (protection test) is here; the
// update.js / pr.js cases live in ./feature-2488-audit-test-debt/update-pr.js. Split from
// ./feature-2488-audit-test-debt.js for its time budget. Each refusal must throw, never run `clean`, and leave
// the untracked canary in place; the one valid linked worktree must be cleaned. Fixtures live in temp dirs.
// TL3 gap: a real forge PR is not observed here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
// Assumed interface: cleanCheckout({target, stateCheckout, repoDir, git}) runs `git clean -fdx` in target only when
// realpath(target) = realpath(stateCheckout), its --git-common-dir is repoDir's, and it is a linked worktree; else it throws.

const restore = isolate();
after(() => { S.cleanup(); restore(); });

function repoWithWorktrees(label) {
  const repo = S.newRepo(label);
  S.commit(repo, { "README": "x\n" }, "init");
  const state = S.tmpDir(`${label}-state`);
  const checkout = path.join(state, "checkout");
  S.sh(repo, "worktree", "add", "-q", "--detach", checkout);
  return { repo, state, checkout };
}
function canary(dir) {
  const f = path.join(dir, "untracked-canary.txt");
  fs.writeFileSync(f, "keep me\n");
  return f;
}
const cleans = (rec) => rec.calls.filter((c) => c.args.includes("clean"));

function refuses(label, { target, stateCheckout, repoDir }) {
  const C = S.lib("checkout");
  const keep = canary(target);
  const git = S.gitRecorder();
  assert.throws(() => C.cleanCheckout({ target, stateCheckout, repoDir, git }), Error, label);
  assert.equal(cleans(git).length, 0, `${label}: git clean ran: ${JSON.stringify(cleans(git))}`);
  assert.ok(fs.existsSync(keep), `${label}: the untracked canary is gone`);
}

caseBegin("checkout-guard-refuses-foreign-targets", "bin/lib/audit-test-debt/checkout.js");
test("checkout guard: a linked worktree other than <state>/checkout is refused", () => {
  const f = repoWithWorktrees("other");
  const other = path.join(S.tmpDir("other-wt"), "wt");
  S.sh(f.repo, "worktree", "add", "-q", "--detach", other);
  refuses("other linked worktree", { target: other, stateCheckout: f.checkout, repoDir: f.repo });
});
test("checkout guard: the main worktree is refused even when it is named as <state>/checkout", () => {
  const f = repoWithWorktrees("main");
  refuses("main worktree", { target: f.repo, stateCheckout: f.repo, repoDir: f.repo });
});
test("checkout guard: a linked worktree of another repo at <state>/checkout is refused", () => {
  const audited = repoWithWorktrees("audited");
  const foreign = repoWithWorktrees("foreign");
  refuses("worktree of another repo", { target: foreign.checkout, stateCheckout: foreign.checkout, repoDir: audited.repo });
});
caseEnd();

caseBegin("checkout-guard-cleans-own-linked-worktree", "bin/lib/audit-test-debt/checkout.js");
test("checkout guard: <state>/checkout, a linked worktree of the audited repo, is cleaned", () => {
  const C = S.lib("checkout");
  const f = repoWithWorktrees("valid");
  const junk = canary(f.checkout);
  const git = S.gitRecorder();
  C.cleanCheckout({ target: f.checkout, stateCheckout: f.checkout, repoDir: f.repo, git });
  assert.ok(cleans(git).length >= 1, "git clean ran");
  assert.equal(fs.existsSync(junk), false, "the untracked file is cleaned");
  assert.ok(fs.existsSync(path.join(f.repo, "README")), "the audited repo's main worktree is untouched");
});
caseEnd();

caseBegin("checkout-prepare-refuses-foreign-worktree", "bin/lib/audit-test-debt/checkout.js");
test("checkout prepare: a linked worktree of another repo at <state>/checkout is refused before checkout -f", () => {
  const C = S.lib("checkout");
  const audited = S.auditedRepo();
  const foreign = repoWithWorktrees("prep-foreign");
  const tracked = path.join(foreign.checkout, "README");
  fs.writeFileSync(tracked, "uncommitted edit\n");
  const git = S.gitRecorder();
  assert.throws(() => C.prepare({ repoDir: audited.repo, stateCheckout: foreign.checkout, git }), /another repository/);
  const forced = git.calls.filter((c) => c.args.includes("checkout") || c.args.includes("clean"));
  assert.equal(forced.length, 0, `checkout/clean ran: ${JSON.stringify(forced)}`);
  assert.equal(fs.readFileSync(tracked, "utf8"), "uncommitted edit\n", "the tracked uncommitted change is kept");
});
caseEnd();

require("./feature-2488-audit-test-debt/update-pr");
require("./feature-2488-audit-test-debt/trailers-pr");
