#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/git-for-windows-locate.js, hooks/lib/cygpath-locate.js
// Tags: TL1, scope:issue-specific, hooks, git-for-windows, git-bash, cygpath, nightly-jobs, test-debt, pwsh-not-required
// #2488 (scheduler start): hooks/lib/git-for-windows-locate.js names the Git for Windows roots in order —
// CLAUDE_CODE_GIT_BASH_PATH, then <root>\cmd\git.exe on PATH, then %ProgramFiles%\Git — and resolveGitBash picks
// the first <root>\bin\bash.exe that exists (null off win32). cygpath-locate.js moves onto those roots and must
// keep its four-step order (override, cygpath.exe on PATH, cmd\git.exe, ProgramFiles). Every probe injects env,
// platform and existsSync, so no real Git install decides the verdict.
// TL3 gap: a real Git for Windows install (per-user %LOCALAPPDATA%\Programs\Git, scoop, a portable copy) is not
// probed; the nightly task's real resolution is checked by hand in the detail plan's Steps 9 and 10.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const restore = isolate();
after(() => restore());

const ROOT = path.resolve(__dirname, "..", "..");
const w = path.win32;
const loc = () => require(path.join(ROOT, "hooks", "lib", "git-for-windows-locate.js"));
const cyg = () => require(path.join(ROOT, "hooks", "lib", "cygpath-locate.js"));

// norm(p) — a Windows path compared without case or separator differences.
const norm = (p) => (p === null || p === undefined ? p : String(p).replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase());
// fsOf(paths) — an existsSync that answers true only for <paths> (compared through norm).
function fsOf(paths) {
  const set = new Set(paths.map(norm));
  return (p) => set.has(norm(p));
}

const OVR = "D:\\ovr\\Git";
const CMD = "E:\\tools\\Git";
const PF = "C:\\Program Files";
const PFGIT = w.join(PF, "Git");
const bashOf = (root) => w.join(root, "bin", "bash.exe");
const cygOf = (root) => w.join(root, "usr", "bin", "cygpath.exe");
const env = (extra) => Object.assign({ PATH: `C:\\Windows\\System32;${w.join(CMD, "cmd")}`, ProgramFiles: PF }, extra);

caseBegin("roots-in-order-override-cmd-program-files", "hooks/lib/git-for-windows-locate.js");
test("gitForWindowsRoots: override, then <root>\\cmd\\git.exe on PATH, then %ProgramFiles%\\Git", () => {
  const existsSync = fsOf([bashOf(OVR), w.join(CMD, "cmd", "git.exe"), bashOf(CMD), bashOf(PFGIT)]);
  const roots = loc().gitForWindowsRoots({ env: env({ CLAUDE_CODE_GIT_BASH_PATH: bashOf(OVR) }), existsSync });
  assert.ok(Array.isArray(roots), `roots must be an array, got ${JSON.stringify(roots)}`);
  assert.deepEqual(roots.map((r) => norm(r.root)), [OVR, CMD, PFGIT].map(norm));
  for (const r of roots) assert.equal(typeof r.source, "string", `each root names its source: ${JSON.stringify(r)}`);
});
test("gitForWindowsRoots: a usr\\bin\\bash.exe override names the same root as bin\\bash.exe", () => {
  const existsSync = fsOf([w.join(OVR, "usr", "bin", "bash.exe")]);
  const roots = loc().gitForWindowsRoots({ env: { CLAUDE_CODE_GIT_BASH_PATH: w.join(OVR, "usr", "bin", "bash.exe") }, existsSync });
  assert.equal(norm(roots[0] && roots[0].root), norm(OVR));
});
test("gitForWindowsRoots: a PATH entry ending in cmd without git.exe in it is no root", () => {
  const roots = loc().gitForWindowsRoots({ env: env({}), existsSync: fsOf([]) });
  assert.equal(roots.some((r) => norm(r.root) === norm(CMD)), false, JSON.stringify(roots));
});
caseEnd();

caseBegin("resolve-git-bash-first-existing-candidate", "hooks/lib/git-for-windows-locate.js");
test("resolveGitBash: the override's bin\\bash.exe wins when it exists", () => {
  const existsSync = fsOf([bashOf(OVR), w.join(CMD, "cmd", "git.exe"), bashOf(CMD), bashOf(PFGIT)]);
  const got = loc().resolveGitBash({ env: env({ CLAUDE_CODE_GIT_BASH_PATH: bashOf(OVR) }), platform: "win32", existsSync });
  assert.equal(norm(got), norm(bashOf(OVR)));
});
test("resolveGitBash: a missing override is skipped for <root>\\cmd\\git.exe's bin\\bash.exe", () => {
  const existsSync = fsOf([w.join(CMD, "cmd", "git.exe"), bashOf(CMD), bashOf(PFGIT)]);
  const got = loc().resolveGitBash({ env: env({ CLAUDE_CODE_GIT_BASH_PATH: bashOf(OVR) }), platform: "win32", existsSync });
  assert.equal(norm(got), norm(bashOf(CMD)));
});
test("resolveGitBash: a cmd root without bin\\bash.exe falls through to %ProgramFiles%\\Git", () => {
  const existsSync = fsOf([w.join(CMD, "cmd", "git.exe"), bashOf(PFGIT)]);
  const got = loc().resolveGitBash({ env: env({}), platform: "win32", existsSync });
  assert.equal(norm(got), norm(bashOf(PFGIT)));
});
test("resolveGitBash: nothing exists -> null", () => {
  assert.equal(loc().resolveGitBash({ env: env({}), platform: "win32", existsSync: fsOf([]) }), null);
});
test("resolveGitBash: never the System32 bash (WSL) even when it is first on PATH", () => {
  const existsSync = fsOf(["C:\\Windows\\System32\\bash.exe", w.join(CMD, "cmd", "git.exe"), bashOf(CMD)]);
  const got = loc().resolveGitBash({ env: env({}), platform: "win32", existsSync });
  assert.equal(norm(got), norm(bashOf(CMD)));
});
caseEnd();

caseBegin("resolve-git-bash-null-off-win32", "hooks/lib/git-for-windows-locate.js");
test("resolveGitBash: linux and darwin give null even when every candidate exists", () => {
  const existsSync = () => true;
  for (const platform of ["linux", "darwin"]) {
    assert.equal(loc().resolveGitBash({ env: env({ CLAUDE_CODE_GIT_BASH_PATH: bashOf(OVR) }), platform, existsSync }), null, platform);
  }
});
caseEnd();

// The regression below passes on today's cygpath-locate.js and must still pass once it sits on the roots above.
caseBegin("resolve-cygpath-keeps-its-four-step-order", "hooks/lib/cygpath-locate.js");
test("resolveCygpath: a bin\\bash.exe override -> <root>\\usr\\bin\\cygpath.exe, ahead of every other candidate", () => {
  const extraDir = "F:\\msys\\usr\\bin";
  const existsSync = fsOf([cygOf(OVR), w.join(extraDir, "cygpath.exe"), w.join(CMD, "cmd", "git.exe"), cygOf(CMD), cygOf(PFGIT)]);
  const e = env({ CLAUDE_CODE_GIT_BASH_PATH: bashOf(OVR), PATH: `${extraDir};${w.join(CMD, "cmd")}` });
  assert.equal(norm(cyg().resolveCygpath({ env: e, platform: "win32", existsSync })), norm(cygOf(OVR)));
});
test("resolveCygpath: a usr\\bin\\bash.exe override -> the cygpath.exe beside it", () => {
  const existsSync = fsOf([cygOf(OVR), cygOf(PFGIT)]);
  const e = env({ CLAUDE_CODE_GIT_BASH_PATH: w.join(OVR, "usr", "bin", "bash.exe") });
  assert.equal(norm(cyg().resolveCygpath({ env: e, platform: "win32", existsSync })), norm(cygOf(OVR)));
});
test("resolveCygpath: no override -> cygpath.exe on PATH beats <root>\\cmd\\git.exe and ProgramFiles", () => {
  const extraDir = "F:\\msys\\usr\\bin";
  const existsSync = fsOf([w.join(extraDir, "cygpath.exe"), w.join(CMD, "cmd", "git.exe"), cygOf(CMD), cygOf(PFGIT)]);
  const e = env({ PATH: `${w.join(CMD, "cmd")};${extraDir}` });
  assert.equal(norm(cyg().resolveCygpath({ env: e, platform: "win32", existsSync })), norm(w.join(extraDir, "cygpath.exe")));
});
test("resolveCygpath: then <root>\\cmd\\git.exe's usr\\bin\\cygpath.exe, read from Path when PATH is absent", () => {
  const existsSync = fsOf([w.join(CMD, "cmd", "git.exe"), cygOf(CMD), cygOf(PFGIT)]);
  const e = { Path: `C:\\Windows\\System32;${w.join(CMD, "cmd")}`, ProgramFiles: PF };
  assert.equal(norm(cyg().resolveCygpath({ env: e, platform: "win32", existsSync })), norm(cygOf(CMD)));
});
test("resolveCygpath: then %ProgramFiles%\\Git; a missing override is skipped", () => {
  const existsSync = fsOf([cygOf(PFGIT)]);
  const e = env({ CLAUDE_CODE_GIT_BASH_PATH: bashOf(OVR) });
  assert.equal(norm(cyg().resolveCygpath({ env: e, platform: "win32", existsSync })), norm(cygOf(PFGIT)));
});
test("resolveCygpath: nothing exists -> null; not win32 -> null", () => {
  assert.equal(cyg().resolveCygpath({ env: env({}), platform: "win32", existsSync: fsOf([]) }), null);
  assert.equal(cyg().resolveCygpath({ env: env({}), platform: "linux", existsSync: () => true }), null);
});
caseEnd();
