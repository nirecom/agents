"use strict";
// Tests: hooks/lib/test-gates/tl3-declared-settings.js, hooks/lib/test-gates/tl3-declared-settings/js.js, hooks/lib/test-gates/tl3-declared-settings/shell.js, hooks/pre-commit.d/checks/tests-frontmatter/tl3-declared-settings-gate.js, hooks/pre-commit.d/checks/tests-frontmatter.js
// Tags: TL2, hooks, pre-commit, tl3-support, tl3-select, settings-registration, scope:issue-specific
// #3333: a TL3 test that reads the checkout's settings.json must name it in its `Tests:` header, or the
// diff-based selection never picks it. Judged over fixture commits through the shipped check.
// TL3 gap (what this test does NOT catch):
// - a real `git commit` in a live session firing the installed pre-commit hook
// Mitigation: precommit-check-runner.js drives the shipped orchestrator and check over a real index.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3333-declared-"));
const NEUTRAL = path.join(TMP, "cwd");
const DECOY = path.join(TMP, "decoy");
const EMPTY = path.join(TMP, "transcripts");
for (const d of [NEUTRAL, DECOY, EMPTY]) fs.mkdirSync(d);
process.env.AGENTS_MAIN_ROOT = DECOY;
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const P = require("./feature-1452-prose-read-gate/fixtures");
const X = require("./feature-3333-tl3-declared-settings/fixtures");
const { CHECKOUT, git, writeRel, stage } = P;
const { mkRepo } = P.make({ ROOT: TMP, NEUTRAL, gitInit });
const { pc } = P.makeIo({ NEUTRAL, EMPTY });

const commit = (files, head) => {
  const repo = mkRepo(head);
  stage(repo, files);
  return repo;
};
const check = (repo, env) => pc(repo, null, env);
// namedTests(text) — the TL3 test files the HIGH lines name, sorted, once each.
const namedTests = (text) => [...new Set(text.split(/\r?\n/).filter((l) => /^HIGH:/.test(l))
  .flatMap((l) => l.match(/tests\/[\w-]+\/TL3-[\w-]+\.(?:sh|js)\b/g) || []))].sort();
const entries = (rows) => rows.map((r) => r.entry).sort();
const passes = (p) => {
  assert.strictEqual(p.rc, 0, p.show);
  assert.ok(!/^HIGH:/m.test(p.text), p.show);
};
const blocksOnly = (p, want) => {
  assert.strictEqual(p.rc, 1, p.show);
  assert.deepStrictEqual(namedTests(p.text), want, p.show);
};

const FORGE = X.CHECKOUT_READS.find((r) => r.name === "forge-target");
const OFF = X.CHECKOUT_READS.find((r) => r.name === "record-off");

caseBegin("undeclared-checkout-settings-read-blocks", "hooks/lib/test-gates/tl3-declared-settings.js");
test("every reference form of the six real files, and F.rel, blocks without the declaration and passes with it", () => {
  blocksOnly(check(commit(X.filesOf(X.CHECKOUT_READS))), entries(X.CHECKOUT_READS));
  passes(check(commit(X.filesOf(X.CHECKOUT_READS, { declared: true }))));
});
caseEnd();

caseBegin("undecidable-settings-read-needs-the-declaration", "hooks/lib/test-gates/tl3-declared-settings.js");
test("a settings.json read whose base is neither checkout nor fixture blocks until declared", () => {
  blocksOnly(check(commit(X.filesOf(X.UNDECIDABLE_READS))), entries(X.UNDECIDABLE_READS));
  passes(check(commit(X.filesOf(X.UNDECIDABLE_READS, { declared: true }))));
});
caseEnd();

caseBegin("fixture-settings-and-second-hop-are-not-judged", "hooks/lib/test-gates/tl3-declared-settings.js");
test("fixture settings, temp directories, prose and a file two hops away pass; the undeclared read beside them blocks", () => {
  passes(check(commit(X.filesOf(X.EXEMPT))));
  blocksOnly(check(commit(X.filesOf([...X.EXEMPT, FORGE]))), [FORGE.entry]);
});
test("a test that is not a TL3 test needs no declaration", () => {
  const plain = { "tests/hooks/feature-9-plain.sh": X.shBody(FORGE.lines) };
  passes(check(commit(plain)));
  blocksOnly(check(commit({ ...plain, ...X.filesOf([FORGE]) })), [FORGE.entry]);
});
caseEnd();

caseBegin("another-files-local-variable-does-not-decide", "hooks/lib/test-gates/tl3-declared-settings/shell.js");
test("a fixture settings.json under a local passes although a sourced file has an unsettled local of that name", () => {
  passes(check(commit(X.filesOf([X.LOCAL_IN_FIXTURE]))));
});
test("a driver called through a local is followed although another file has an unsettled local of that name", () => {
  blocksOnly(check(commit(X.filesOf([X.LOCAL_CALLS_DRIVER]))), [X.LOCAL_CALLS_DRIVER.entry]);
  passes(check(commit(X.filesOf([X.LOCAL_CALLS_DRIVER], { declared: true }))));
});
caseEnd();

caseBegin("always-select-needs-a-reason", "hooks/lib/test-gates/tl3-declared-settings.js");
test("`TL3-select: always` without a reason blocks in both languages; with a reason it passes", () => {
  const REASON = " always — needs the nightly host";
  const without = {
    "tests/hooks/TL3-hook-sel-bare.sh": X.shBody([], { select: " always" }),
    "tests/hooks/TL3-hook-sel-dash.sh": X.shBody([], { select: " always — " }),
    "tests/hooks/TL3-hook-sel-bare.js": X.jsBody([], { select: " always" }),
  };
  const withReason = {
    "tests/hooks/TL3-hook-sel-reason.sh": X.shBody([], { select: REASON }),
    "tests/hooks/TL3-hook-sel-reason.js": X.jsBody([], { select: REASON }),
  };
  const p = check(commit({ ...without, ...withReason }));
  blocksOnly(p, Object.keys(without).sort());
  assert.match(p.text, /TL3-select: always/, `the message shows the header to fix: ${p.show}`);
  passes(check(commit(withReason)));
});
caseEnd();

caseBegin("block-message-names-the-header-and-the-exit", "hooks/pre-commit.d/checks/tests-frontmatter/tl3-declared-settings-gate.js");
test("the block tells which header to extend with settings.json and names the WORKFLOW_OFF exit", () => {
  const p = check(commit(X.filesOf([FORGE])));
  assert.strictEqual(p.rc, 1, p.show);
  for (const w of ["Tests:", "settings.json", ...P.EXIT_WORDS]) assert.ok(p.text.includes(w), `the output carries ${w}: ${p.show}`);
});
caseEnd();

caseBegin("workflow-off-passes-with-notice", "hooks/pre-commit.d/checks/tests-frontmatter/tl3-declared-settings-gate.js");
test("the session's WORKFLOW_OFF passes with a notice; WORKTREE_OFF and another session still block", () => {
  const repo = commit(X.filesOf([FORGE]));
  P.marker("s-3333-off", "workflow-off");
  P.marker("s-3333-wt", "worktree-off");
  const off = check(repo, { CLAUDE_CODE_SESSION_ID: "s-3333-off" });
  passes(off);
  assert.match(off.stderr, /WORKFLOW_OFF/, off.show);
  blocksOnly(check(repo, { CLAUDE_CODE_SESSION_ID: "s-3333-wt" }), [FORGE.entry]);
  blocksOnly(check(repo), [FORGE.entry]);
});
caseEnd();

caseBegin("staged-content-decides", "hooks/pre-commit.d/checks/tests-frontmatter/tl3-declared-settings-gate.js");
test("removing the declaration from a committed test blocks, whatever the working tree says", () => {
  const declared = X.filesOf([FORGE], { declared: true });
  const repo = commit(X.filesOf([FORGE]), declared);
  writeRel(repo, FORGE.entry, declared[FORGE.entry]);
  blocksOnly(check(repo), [FORGE.entry]);
});
test("a read added in a dedicated-directory file alone blocks and names the TL3 test to declare it in", () => {
  const [frag] = Object.keys(OFF.extra);
  const head = { ...X.filesOf([OFF]), [frag]: "echo nothing\n" };
  blocksOnly(check(commit({ [frag]: X.NODE_EVAL_FRAGMENT }, head)), [OFF.entry]);
});
caseEnd();

// The whole tree: this checkout's tests/ go into a fixture index as new files, plus one undeclared
// control that calls the real driver, so an unread tree cannot look clean.
caseBegin("whole-tree-has-no-undeclared-settings-read", "hooks/pre-commit.d/checks/tests-frontmatter/tl3-declared-settings-gate.js");
test("over every test of this checkout only the planted control is undeclared", async () => {
  const PCD = path.join(CHECKOUT, "hooks", "pre-commit.d");
  const { gate } = require(path.join(PCD, "checks", "tests-frontmatter", "tl3-declared-settings-gate.js"));
  const repo = mkRepo();
  // The checkout is only read: the command guard refuses a git write that reaches outside the run root.
  const listed = git(CHECKOUT, "-c", "core.fsmonitor=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "tests/*.sh", "tests/*.js", ":!tests/_archive");
  for (const rel of listed.split("\0").filter(Boolean)) {
    const src = path.join(CHECKOUT, rel);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.copyFileSync(src, path.join(repo, rel));
  }
  // A host's core.fsmonitor marks mkRepo's stub harness.sh unchanged, so add would keep the stub in the index.
  git(repo, "-c", "core.fsmonitor=false", "-c", "core.autocrlf=false", "add", "-f", "--", "tests/*.sh", "tests/*.js");
  assert.strictEqual(git(repo, "show", ":tests/lib/harness.sh"), fs.readFileSync(path.join(CHECKOUT, "tests/lib/harness.sh"), "utf8"), "the index holds the real harness.sh");
  const control = "tests/hooks/TL3-hook-planted-control.sh";
  const driver = "tests/hooks/feature-2170-capture-echo-guard/real-hook-entry.js";
  writeRel(repo, control, X.shBody(X.callDriver(driver)));
  git(repo, "add", "--", control);
  const { buildContext } = require(path.join(PCD, "context.js"));
  const { createSnapshot } = require(path.join(PCD, "snapshot.js"));
  const R = require(path.join(CHECKOUT, "hooks", "lib", "test-gates", "registry.js"));
  const context = await buildContext({ cfgDir: CHECKOUT, repoTop: repo, env: process.env, isTTY: false });
  const snapshot = await createSnapshot({ repoTop: repo, env: process.env });
  const files = await snapshot.files();
  const r = await R.withEnv(process.env, () => gate({ context, snapshot, files }));
  const text = r.messages.map((m) => m.text).join("\n");
  assert.deepStrictEqual(namedTests(text), [control], `undeclared TL3 tests of this checkout:\n${text}`);
});
caseEnd();
