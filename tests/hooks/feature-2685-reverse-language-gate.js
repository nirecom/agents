"use strict";
// Tests: hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js, hooks/lib/test-gates/language-match/coverage.js
// Tags: TL2, hooks, pre-commit, test-language-match, scope:issue-specific
// #2685 S7/S8: the reverse language judgment of the language-match gate. Staged code (outside
// tests/, a supported language, not deleted) whose covering tests (file or ancestor-dir token in
// the index's tests/, _archive and lib excluded) all miss its language is HIGH
// TEST_LANGUAGE_UNCOVERED, whether or not a test is staged; WORKFLOW_OFF and a probe error pass.
// TL3 gap (what this test does NOT catch):
// - a real `git commit` through the installed pre-commit hook of a live session
// - the sessionMarkerOff probe reading the live session's state store
// Mitigation: the branch's own commits run the real hook; the marker is pinned in a temp state dir.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2685-rev-"));
const NEUTRAL = path.join(ROOT, "cwd");
const DECOY = path.join(ROOT, "decoy");
fs.mkdirSync(NEUTRAL);
fs.mkdirSync(DECOY);
process.env.AGENTS_MAIN_ROOT = DECOY;
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const { CHECKOUT, bashBody, git, writeRel, make } = require("./feature-2502-language-match-gate/common");
const { mkRepo } = make({ ROOT, NEUTRAL, gitInit });
const RUNNER = path.join(CHECKOUT, "tests", "lib", "precommit-check-runner.js");
const PCD = path.join(CHECKOUT, "hooks", "pre-commit.d");

// lib/foo mixes a bash entry and JS (the #2685 bin/vscode-cc-repair shape).
const CODE = { "lib/foo/run.sh": "echo run\n", "lib/foo/a.js": "module.exports = 1;\n", "lib/foo/x.rb": "puts 1\n" };
const SH = "tests/bin/foo-run.sh";
const JS = "tests/bin/foo-a.js";
const sh = (tests, tags = "scope:common") => bashBody(tags, tests, [["a", tests.split(",")[0].trim()]]);
const js = (tests) => `"use strict";\n// Tests: ${tests}\n// Tags: scope:common\nrequire("../lib/harness");\n`;
const UNCOVERED = "code=TEST_LANGUAGE_UNCOVERED";
const A_JS = "lib/foo/a.js";

// gate(repo, { gate, env }) — the language-match gate (or the whole check when gate is null).
function runGate(repo, { gate = "language-match", env = {} } = {}) {
  const args = [RUNNER, "--cfg", CHECKOUT, "tests-frontmatter", ...(gate ? [gate] : [])];
  const r = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8", env: { ...process.env, ...env }, timeout: 180000 });
  const text = `${r.stdout || ""}\n${r.stderr || ""}`;
  return { rc: r.status, text, stderr: r.stderr || "", show: `rc=${r.status} output=[${text}]` };
}
function stage(repo, files, opts) {
  for (const [rel, body] of Object.entries(files)) writeRel(repo, rel, body);
  git(repo, "add", "-A");
  return runGate(repo, opts);
}
const highLines = (p) => p.text.split(/\r?\n/).filter((l) => l.includes(UNCOVERED));
function uncovered(p, code) {
  assert.strictEqual(p.rc, 1, p.show);
  assert.ok(highLines(p).some((l) => /^HIGH:/.test(l) && l.includes(code)), `a HIGH ${UNCOVERED} line naming ${code}: ${p.show}`);
}
function passes(p) {
  assert.strictEqual(p.rc, 0, p.show);
  assert.deepStrictEqual(highLines(p), [], p.show);
}
const touchA = { [A_JS]: "module.exports = 2;\n" };

caseBegin("r1-mixed-dir-bash-test-js-change-high", "hooks/lib/test-gates/language-match/coverage.js");
test("R1: a.js changed with a staged bash test of lib/foo: forward passes, reverse is HIGH", () => {
  const p = stage(mkRepo(CODE), { ...touchA, [SH]: sh("lib/foo") });
  assert.ok(!p.text.includes("code=TEST_LANGUAGE_MISMATCH"), `forward passes: ${p.show}`);
  uncovered(p, A_JS);
  const line = highLines(p).find((l) => l.includes(A_JS));
  for (const want of ["js", SH, "bash"]) assert.ok(line.includes(want), `the HIGH line names ${want}: ${line}`);
  const tail = p.text.slice(p.text.indexOf(UNCOVERED));
  const ex = tail.indexOf("test-lang-exception");
  const off = tail.indexOf("WORKFLOW_OFF");
  assert.ok(ex !== -1 && off !== -1 && ex < off, `exits: the Tags exemption first, then WORKFLOW_OFF: ${p.show}`);
});
caseEnd();

caseBegin("r2-js-test-added-passes", "hooks/lib/test-gates/language-match/coverage.js");
test("R2: R1 plus a JS test naming lib/foo passes", () => {
  passes(stage(mkRepo(CODE), { ...touchA, [SH]: sh("lib/foo"), [JS]: js("lib/foo") }));
});
caseEnd();

caseBegin("r3-tags-exception-passes", "hooks/lib/test-gates/language-match/coverage.js");
test("R3: the covering bash test declaring test-lang-exception:e2e passes; an invalid value does not exempt", () => {
  passes(stage(mkRepo(CODE), { ...touchA, [SH]: sh("lib/foo", "scope:common, test-lang-exception:e2e") }));
  const repo = mkRepo({ ...CODE, [SH]: sh("lib/foo", "scope:common, test-lang-exception:bogus") });
  uncovered(stage(repo, touchA), A_JS);
});
caseEnd();

caseBegin("r4-workflow-off-passes-with-notice", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("R4: a WORKFLOW_OFF marker of the session passes the reverse stage with a stderr notice", () => {
  const { getSessionStateDir } = require(path.join(CHECKOUT, "hooks", "workflow-state"));
  const sid = "s-2685-rev-off";
  const dir = getSessionStateDir(sid);
  assert.ok(path.resolve(dir).startsWith(path.resolve(process.env.WORKFLOW_STATE_DIR)), `the marker dir is pinned: ${dir}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.workflow-off`), "reason: fixture\n");
  const repo = mkRepo(CODE);
  const p = stage(repo, { ...touchA, [SH]: sh("lib/foo") }, { env: { CLAUDE_CODE_SESSION_ID: sid } });
  passes(p);
  assert.match(p.stderr, /WORKFLOW_OFF|bypass/i, p.show);
  uncovered(runGate(repo), A_JS);
});
caseEnd();

caseBegin("r5-r6-unchanged-committed-test-still-judged", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("R5/R6: with the bash test in HEAD (initial or a later commit), staging a.js alone is HIGH", () => {
  uncovered(stage(mkRepo({ ...CODE, [SH]: sh("lib/foo") }), touchA), A_JS);
  const repo = mkRepo(CODE);
  writeRel(repo, SH, sh("lib/foo"));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "test first");
  uncovered(stage(repo, touchA), A_JS);
});
caseEnd();

caseBegin("r7-r8-non-code-and-covered-language-pass", "hooks/lib/test-gates/language-match/coverage.js");
test("R7/R8: a .md change and a run.sh change (bash-covered) pass", () => {
  passes(stage(mkRepo({ ...CODE, [SH]: sh("lib/foo") }), { "lib/foo/README.md": "# foo\n" }));
  passes(stage(mkRepo({ ...CODE, [SH]: sh("lib/foo") }), { "lib/foo/run.sh": "echo run2\n" }));
});
caseEnd();

caseBegin("r9-frontmatter-gate-blocks-first", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("R9: a staged test without Tests: is blocked by the frontmatter gate before the reverse stage", () => {
  const p = stage(mkRepo(CODE), { ...touchA, [SH]: "#!/usr/bin/env bash\n# Tags: scope:common\necho x\n" }, { gate: null });
  assert.strictEqual(p.rc, 1, p.show);
  assert.match(p.text, /Tests:/, p.show);
  assert.deepStrictEqual(highLines(p), [], p.show);
});
caseEnd();

// gateInProcess(repo, tweak) — the gate called in process; tweak(context) breaks one dependency.
async function gateInProcess(repo, tweak) {
  const { buildContext } = require(path.join(PCD, "context.js"));
  const { createSnapshot } = require(path.join(PCD, "snapshot.js"));
  const { gate } = require(path.join(PCD, "checks", "tests-frontmatter", "language-match-gate.js"));
  const R = require(path.join(CHECKOUT, "hooks", "lib", "test-gates", "registry.js"));
  const context = await buildContext({ cfgDir: CHECKOUT, repoTop: repo, env: process.env, isTTY: false });
  const snapshot = await createSnapshot({ repoTop: repo, env: process.env });
  const files = await snapshot.files();
  for (const f of files) snapshot.content(f);
  snapshot.hasHead();
  const undo = tweak(context);
  try {
    const r = R.withEnv(process.env, () => gate({ context, snapshot, files }));
    return { block: r.block, text: r.messages.map((m) => `${m.stream}: ${m.text}`).join("\n") };
  } finally {
    undo();
  }
}
const WARNED = /^stderr: .*(warn|fail-open|skipped|incomplete|probe)/im;

caseBegin("r10-git-failure-fails-open", "hooks/lib/test-gates/language-match/coverage.js");
test("R10: git failing in the reverse stage warns and passes", async () => {
  const repo = mkRepo({ ...CODE, [SH]: sh("lib/foo") });
  writeRel(repo, A_JS, "module.exports = 2;\n");
  git(repo, "add", "-A");
  const empty = fs.mkdtempSync(path.join(ROOT, "nopath-"));
  const r = await gateInProcess(repo, () => {
    const saved = { PATH: process.env.PATH, Path: process.env.Path };
    process.env.PATH = empty;
    if (saved.Path !== undefined) process.env.Path = empty;
    return () => { process.env.PATH = saved.PATH; if (saved.Path !== undefined) process.env.Path = saved.Path; };
  });
  assert.strictEqual(r.block, false, r.text);
  assert.ok(!r.text.includes(UNCOVERED), r.text);
  assert.match(r.text, WARNED, `a fail-open warning: ${r.text}`);
});
caseEnd();

caseBegin("probe-error-warns-and-passes", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("a sessionMarkerOff probe error (rc 3: cfgDir without the marker modules) warns and passes", async () => {
  const repo = mkRepo({ ...CODE, [SH]: sh("lib/foo") });
  writeRel(repo, A_JS, "module.exports = 2;\n");
  git(repo, "add", "-A");
  const r = await gateInProcess(repo, (ctx) => {
    const real = ctx.cfgDir;
    ctx.cfgDir = DECOY;
    return () => { ctx.cfgDir = real; };
  });
  assert.strictEqual(r.block, false, r.text);
  assert.match(r.text, WARNED, `a probe-error warning: ${r.text}`);
});
caseEnd();

caseBegin("r11-untracked-js-test-not-counted", "hooks/lib/test-gates/language-match/coverage.js");
test("R11: a JS test left untracked does not cover (the gate reads the index)", () => {
  const repo = mkRepo(CODE);
  writeRel(repo, SH, sh("lib/foo"));
  writeRel(repo, A_JS, "module.exports = 2;\n");
  git(repo, "add", "--", SH, A_JS);
  writeRel(repo, JS, js("lib/foo"));
  uncovered(runGate(repo), A_JS);
});
caseEnd();

caseBegin("ancestor-token-covers-excluded-dirs-do-not", "hooks/lib/test-gates/language-match/coverage.js");
test("an ancestor dir token covers; tests in tests/_archive/ and tests/lib/ do not", () => {
  uncovered(stage(mkRepo({ ...CODE, [SH]: sh("lib") }), touchA), A_JS);
  const archived = { "tests/_archive/old.sh": sh("lib/foo"), "tests/lib/fx.sh": sh("lib/foo/a.js") };
  passes(stage(mkRepo({ ...CODE, ...archived }), touchA));
});
caseEnd();

caseBegin("mid-segment-token-does-not-cover", "hooks/lib/test-gates/language-match/coverage.js");
test("tokens matching lib/foo only inside a segment (lib/fo, lib/foo-extra) do not cover lib/foo/a.js", () => {
  // git grep -F lib/foo also hits these tokens; the normalized-token match must drop them.
  const near = { ...CODE, "lib/foo-extra/b.sh": "echo b\n" };
  // Only mid-segment tokens: a.js has no covering test, so the reverse stage does not judge it.
  passes(stage(mkRepo(near), { ...touchA, [SH]: sh("lib/foo-extra, lib/fo") }));
  // A JS test naming lib/foo-extra does not cover a.js either: the bash test alone covers it.
  uncovered(stage(mkRepo(near), { ...touchA, [SH]: sh("lib/foo"), [JS]: js("lib/foo-extra") }), A_JS);
});
caseEnd();

caseBegin("forward-and-reverse-high-together", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("a forward mismatch does not stop the reverse stage: both HIGH lines come out", () => {
  const p = stage(mkRepo(CODE), { ...touchA, [SH]: sh("lib/foo, bin/foo.js") });
  assert.ok(p.text.split(/\r?\n/).some((l) => l.includes("code=TEST_LANGUAGE_MISMATCH") && l.includes("bin/foo.js")), p.show);
  uncovered(p, A_JS);
});
caseEnd();

caseBegin("deleted-and-unsupported-code-not-judged", "hooks/lib/test-gates/language-match/coverage.js");
test("a deleted a.js and a changed x.rb (unsupported) are not judged", () => {
  const repo = mkRepo({ ...CODE, [SH]: sh("lib/foo") });
  git(repo, "rm", "-q", "--", A_JS);
  passes(runGate(repo));
  passes(stage(mkRepo({ ...CODE, [SH]: sh("lib/foo") }), { "lib/foo/x.rb": "puts 2\n" }));
});
caseEnd();

caseBegin("idempotent-rerun", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("running the gate twice on the same index gives the same verdict and HIGH lines", () => {
  const repo = mkRepo({ ...CODE, [SH]: sh("lib/foo") });
  const p1 = stage(repo, touchA);
  const p2 = runGate(repo);
  uncovered(p1, A_JS);
  assert.deepStrictEqual([p2.rc, highLines(p2)], [p1.rc, highLines(p1)], p2.show);
});
caseEnd();
