"use strict";
// Tests: hooks/enforce-worktree/main-worktree-allows/standard.js, hooks/enforce-worktree/bash-write-scope/collect-targets.js, hooks/enforce-worktree/bash-write-scope/exclude-checks.js, hooks/enforce-worktree/bash-write-scope/marker-gate.js, hooks/enforce-worktree/bash-write-scope/scope-checks.js, hooks/enforce-worktree/bash-write-scope/segment-checks.js, hooks/enforce-worktree/bash-write-scope/target-normalize.js, hooks/enforce-worktree/config.js, hooks/enforce-worktree/effective-target/inputs.js, hooks/enforce-worktree/main-worktree-allows/command-shape.js, hooks/enforce-worktree/main-worktree-allows/supervisor-bin.js, hooks/enforce-worktree/main-worktree-allows/worker-dispatch-overlay.js, hooks/enforce-worktree/main-worktree-allows/worker-script.js
// Tags: fix-1840, enforce-worktree, msys-mount, security, unit, TL2, scope:common
// TL3 gap: each helper is called in-process with literal strings; no Git Bash session sends the
// payload, and no file system object is created at a drive-root path such as C:\tmp.
//
// #1840: on win32 an MSYS mount spelling (/tmp/x, /elsewhere/x) cannot be converted to a native
// path. Before the fix each helper below resolved it against the current drive (C:\tmp\x) and
// compared, excluded or placed that guess. Each case pins the mount spelling's new answer next to
// a drive-form control that must keep today's answer.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SAVED = { exclude: process.env.ENFORCE_WORKTREE_EXCLUDE, extra: process.env.ENFORCE_WORKTREE_ADDITIONAL_REPOS };
let BASE = null;
after(() => {
  for (const [k, v] of [["ENFORCE_WORKTREE_EXCLUDE", SAVED.exclude], ["ENFORCE_WORKTREE_ADDITIONAL_REPOS", SAVED.extra]]) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  restore();
  if (BASE) fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const WIN_SKIP = process.platform === "win32" ? false : "the #1840 gate exists only on win32";
const MOUNTS = ["/tmp/x", "/elsewhere/x"];
// The drive the old code resolved a mount spelling against: path.resolve("/tmp/x") on win32.
const DRIVE = path.parse(path.resolve("/")).root.slice(0, 2);

caseBegin("collected-bash-targets-carry-the-placement", "hooks/enforce-worktree/bash-write-scope/collect-targets.js");
test("collected-bash-targets-carry-the-placement", { skip: WIN_SKIP }, () => {
  const { collectBashWriteTargets } = require(F.rel("hooks/enforce-worktree/bash-write-scope/collect-targets.js"));
  for (const m of MOUNTS) {
    const { targets } = collectBashWriteTargets(`cp a.txt ${m}/out.txt`);
    assert.ok(Array.isArray(targets) && targets.some((t) => t.unnormalizable === true), `${m}: ${JSON.stringify(targets)}`);
  }
  const { targets } = collectBashWriteTargets("cp a.txt /c/x/out.txt");
  const t = (targets || []).find((x) => /out\.txt$/.test(x.path));
  assert.ok(t && t.path === "C:\\x\\out.txt" && !t.unnormalizable, `drive form rewritten to native: ${JSON.stringify(targets)}`);
});
caseEnd();

caseBegin("mount-git-c-is-never-repo-excluded", "hooks/enforce-worktree/config.js");
test("mount-git-c-is-never-repo-excluded", { skip: WIN_SKIP }, () => {
  const { isCommandRepoExcluded } = require(F.rel("hooks/enforce-worktree/config.js"));
  const excluded = (c) => isCommandRepoExcluded({ tool_input: { command: `git -C "${c}" commit -m x` } }, process.cwd());
  for (const m of MOUNTS) {
    process.env.ENFORCE_WORKTREE_EXCLUDE = `${DRIVE}/${m.split("/")[1]}`;
    assert.equal(excluded(`${DRIVE}${m}`), true, `control: EXCLUDE=${process.env.ENFORCE_WORKTREE_EXCLUDE} covers ${DRIVE}${m}`);
    assert.equal(excluded(m), false, `${m} must not be read as ${DRIVE}${m}`);
  }
});
caseEnd();

caseBegin("mount-git-c-input-is-unresolvable", "hooks/enforce-worktree/effective-target/inputs.js");
test("mount-git-c-input-is-unresolvable", { skip: WIN_SKIP }, () => {
  const { collectInputs } = require(F.rel("hooks/enforce-worktree/effective-target/inputs.js"));
  const { parse } = require(F.rel("hooks/lib/command-ir.js"));
  const seg = (c) => collectInputs(parse(`git -C "${c}" --git-dir=/c/x/.git commit -m x`), process.cwd(), {}).segments[0];
  for (const m of MOUNTS) {
    const s = seg(m);
    assert.ok(s && /MSYS mount/.test(String(s.unresolvable)), `${m}: ${JSON.stringify(s)}`);
  }
  const d = seg("/c/x");
  assert.ok(d && !d.unresolvable && d.origin === "C:\\x", `drive-form control: ${JSON.stringify(d)}`);
});
caseEnd();

caseBegin("mount-git-c-dir-never-matches-the-repo", "hooks/enforce-worktree/main-worktree-allows/command-shape.js");
test("mount-git-c-dir-never-matches-the-repo", { skip: WIN_SKIP }, () => {
  const { gitCDirIsRepo } = require(F.rel("hooks/enforce-worktree/main-worktree-allows/command-shape.js"));
  // A mount spelling may still equal itself; it must never equal the native path it was guessed as.
  for (const m of MOUNTS) assert.equal(gitCDirIsRepo([m], `${DRIVE}${m.replace(/\//g, "\\")}`), false, `${m} vs ${DRIVE}${m}`);
  assert.equal(gitCDirIsRepo(["/c/x/repo"], "C:\\x\\repo"), true, "drive-form control");
});
caseEnd();

caseBegin("supervisor-bin-mount-path-never-equals-a-native-path", "hooks/enforce-worktree/main-worktree-allows/supervisor-bin.js");
test("supervisor-bin-mount-path-never-equals-a-native-path", { skip: WIN_SKIP }, () => {
  const { comparablePath } = require(F.rel("hooks/enforce-worktree/main-worktree-allows/supervisor-bin.js"));
  for (const m of MOUNTS) {
    const guess = `${DRIVE}${m.replace(/\//g, "\\")}\\bin\\supervisor-findings-codex`;
    assert.notEqual(comparablePath(`${m}/bin/supervisor-findings-codex`, true), comparablePath(guess, true), `${m} vs ${guess}`);
  }
  assert.equal(comparablePath("/c/x/bin/t", true), comparablePath("C:\\x\\bin\\t", true), "drive-form control");
});
caseEnd();

// Worker allows: a temp-dir main checkout with a linked worktree. The mount spelling of a path is
// its native spelling with the drive letter dropped (C:/dir/x -> /dir/x): Git Bash reads that as a
// path under its own install root, while the pre-#1840 code guessed it back to C:\dir\x. Nothing is
// created at a drive root; each mount case changes the spelling of one value and nothing else.
let WK = null;
function workerFixture() {
  if (WK) return WK;
  const H = require("./helpers/ew-hook");
  BASE = F.makeBase("f1840mu-");
  const main = F.makeRepo(path.join(BASE, "main"));
  F.git(["-C", main, "branch", "-M", "main"]);
  const wt = F.addWorktree(main, path.join(BASE, "wt"), "feature/f1840mu");
  const { resolveScriptCheckoutRoot } = require(F.rel("hooks/lib/script-checkout-root.js"));
  const { listStateRoots } = require(F.rel("hooks/workflow-state/state-io/state-root.js"));
  const { WORKER_NAMES } = require(F.rel("hooks/lib/worker-dispatch-registry.js"));
  const root = resolveScriptCheckoutRoot();
  assert.ok(root, "the script checkout root resolves");
  WK = {
    H, main, wt, root: H.fwd(root), worker: WORKER_NAMES[0],
    payload: `${H.fwd(listStateRoots()[0])}/f1840.control/worker-x.json`,
    mount: (p) => H.fwd(p).replace(/^[A-Za-z]:/, ""),
  };
  return WK;
}
// Runs fn with the main checkout as cwd: Lock 3 of the overlay trusts the cwd repo's main worktree.
function inMain(fn) {
  const saved = process.cwd();
  delete process.env.ENFORCE_WORKTREE_ADDITIONAL_REPOS;
  process.chdir(workerFixture().main);
  try { return fn(); } finally { process.chdir(saved); }
}

caseBegin("worker-dispatch-overlay-refuses-mount-spellings", "hooks/enforce-worktree/main-worktree-allows/worker-dispatch-overlay.js");
test("worker-dispatch-overlay-refuses-mount-spellings", { skip: WIN_SKIP }, () => {
  const { matchWorkerDispatchOverlay } = require(F.rel("hooks/enforce-worktree/main-worktree-allows/worker-dispatch-overlay.js"));
  const w = workerFixture();
  const parts = { script: `${w.root}/bin/worker-dispatch.js`, target: w.H.fwd(w.main), payload: w.payload, judged: w.main };
  const match = (p) => matchWorkerDispatchOverlay(`node "${p.script}" ${w.worker} ${p.target} ${p.payload}`, p.judged);
  inMain(() => {
    assert.ok(match(parts), "native control: the canonical dispatch matches");
    for (const k of ["script", "target", "payload", "judged"]) {
      const spelled = { ...parts, [k]: w.mount(parts[k]) };
      assert.equal(match(spelled), null, `${k} spelled ${spelled[k]}`);
    }
  });
});
caseEnd();

caseBegin("worker-script-refuses-a-mount-script-path", "hooks/enforce-worktree/main-worktree-allows/worker-script.js");
test("worker-script-refuses-a-mount-script-path", { skip: WIN_SKIP }, () => {
  const { isAllowedWorkerScriptInvocation } = require(F.rel("hooks/enforce-worktree/main-worktree-allows/worker-script.js"));
  const w = workerFixture();
  const script = `${w.root}/bin/check-unstaged-tracked.sh`;
  inMain(() => {
    assert.equal(isAllowedWorkerScriptInvocation(`bash "${script}"`, w.main), true, "native control");
    assert.equal(isAllowedWorkerScriptInvocation(`bash "${w.mount(script)}"`, w.main), false, w.mount(script));
  });
});
caseEnd();

// A log redirect into the linked worktree: the hook blocks the mount spelling with the hint before
// any allow runs, and keeps allowing the native one.
caseBegin("worker-script-mount-redirect-blocks-at-the-hook", "hooks/enforce-worktree/main-worktree-allows/worker-script.js");
test("worker-script-mount-redirect-blocks-at-the-hook", { skip: WIN_SKIP }, () => {
  const w = workerFixture();
  const env = w.H.hookEnv(BASE);
  const run = (t) => w.H.runHook("Bash", { command: `bash "${w.root}/bin/check-unstaged-tracked.sh" > "${t}"` }, { cwd: w.main, env });
  const native = `${w.H.fwd(w.wt)}/log.txt`;
  assert.equal(run(native).verdict, "allow", `native control: ${native}`);
  const t = w.mount(native);
  const r = run(t);
  assert.equal(r.verdict, "block", t);
  assert.ok(w.H.hasNotationHint(r.reason, t), `notation hint in:\n${r.reason}`);
});
caseEnd();

// The predicate refuses that redirect on its own, so no route that skips the hook-level gate above
// can allow it.
caseBegin("worker-script-predicate-refuses-a-mount-redirect", "hooks/enforce-worktree/main-worktree-allows/worker-script.js");
test("worker-script-predicate-refuses-a-mount-redirect", { skip: WIN_SKIP }, () => {
  const { isAllowedWorkerScriptInvocation } = require(F.rel("hooks/enforce-worktree/main-worktree-allows/worker-script.js"));
  const w = workerFixture();
  const cmd = (t) => `bash "${w.root}/bin/check-unstaged-tracked.sh" > "${t}"`;
  const native = `${w.H.fwd(w.wt)}/log.txt`;
  inMain(() => {
    assert.equal(isAllowedWorkerScriptInvocation(cmd(native), w.main), true, "native control");
    assert.equal(isAllowedWorkerScriptInvocation(cmd(w.mount(native)), w.main), false, w.mount(native));
  });
});
caseEnd();

// Bash-write-scope allow predicates, called directly. Each takes a native path the predicate allows
// and the same path in mount spelling. The pre-#1840 code resolved that spelling back to the native
// path, so the `unnormalizable` flag is the only thing that can turn the answer to false.
const BWS = (f) => require(F.rel(`hooks/enforce-worktree/bash-write-scope/${f}`));
// pair(native) -> [native target, mount target], both as collect-targets places them.
function pair(native) {
  const { placeBashTarget } = BWS("target-normalize.js");
  const w = workerFixture();
  const place = (p) => placeBashTarget({ resolveVia: "ancestor", path: p });
  return [place(w.H.fwd(native)), place(w.mount(native))];
}
function expectAllowOnlyNative(pred, native, label) {
  const [n, m] = pair(native);
  assert.equal(pred([n]), true, `${label} native control: ${n.path}`);
  assert.equal(pred([m]), false, `${label} mount: ${m.path}`);
}

caseBegin("placement-flags-only-the-mount-spelling", "hooks/enforce-worktree/bash-write-scope/target-normalize.js");
test("placement-flags-only-the-mount-spelling", { skip: WIN_SKIP }, () => {
  const { isUnplaceableTarget } = BWS("target-normalize.js");
  workerFixture();
  const [n, m] = pair(path.join(BASE, "outside", "x.txt"));
  assert.equal(isUnplaceableTarget(n), false, `native: ${JSON.stringify(n)}`);
  assert.equal(isUnplaceableTarget(m), true, `mount: ${JSON.stringify(m)}`);
  assert.equal(isUnplaceableTarget({ resolveVia: "ancestor", path: m.path }), false, "only the flag decides, never the spelling");
});
caseEnd();

caseBegin("scope-checks-refuse-mount-targets", "hooks/enforce-worktree/bash-write-scope/scope-checks.js");
test("scope-checks-refuse-mount-targets", { skip: WIN_SKIP }, () => {
  const S = BWS("scope-checks.js");
  const { getWorkflowPlansDir } = require(F.rel("hooks/lib/workflow-plans-dir.js"));
  const os = require("node:os");
  workerFixture();
  expectAllowOnlyNative((t) => S.areAllBashTargetsOutsideSessionScope(t, new Set()), path.join(BASE, "outside", "x.txt"), "outside-session-scope");
  expectAllowOnlyNative(S.areAllBashTargetsUnderPlansDir, path.join(getWorkflowPlansDir(), "f1840", "x.md"), "under-plans-dir");
  // Without SCRATCHPAD the allow root is <tmpdir>/claude; the target is only named, never created.
  const saved = process.env.SCRATCHPAD;
  delete process.env.SCRATCHPAD;
  try {
    expectAllowOnlyNative(S.areAllBashTargetsUnderClaude, path.join(os.tmpdir(), "claude", "f1840mu-none", "x.txt"), "under-claude");
  } finally {
    if (saved !== undefined) process.env.SCRATCHPAD = saved;
  }
});
caseEnd();

caseBegin("workflow-dir-allow-refuses-a-mount-target", "hooks/enforce-worktree/bash-write-scope/marker-gate.js");
test("workflow-dir-allow-refuses-a-mount-target", { skip: WIN_SKIP }, () => {
  const { areAllBashTargetsUnderWorkflowDir } = BWS("marker-gate.js");
  const { listStateRoots } = require(F.rel("hooks/workflow-state/state-io/state-root.js"));
  expectAllowOnlyNative((t) => areAllBashTargetsUnderWorkflowDir(t, {}), path.join(listStateRoots()[0], "f1840", "x.json"), "under-workflow-dir");
});
caseEnd();

caseBegin("exclude-check-refuses-a-mount-target", "hooks/enforce-worktree/bash-write-scope/exclude-checks.js");
test("exclude-check-refuses-a-mount-target", { skip: WIN_SKIP }, () => {
  const { isWriteTargetAllExcluded } = BWS("exclude-checks.js");
  const w = workerFixture();
  const patterns = [`${w.H.fwd(BASE)}/excl`];
  expectAllowOnlyNative((t) => isWriteTargetAllExcluded(`cp a.txt "${t[0].path}"`, t, w.main, patterns), path.join(BASE, "excl", "x.txt"), "write-target-all-excluded");
});
caseEnd();

caseBegin("segment-exclude-refuses-a-mount-target", "hooks/enforce-worktree/bash-write-scope/segment-checks.js");
test("segment-exclude-refuses-a-mount-target", { skip: WIN_SKIP }, () => {
  const { isEverySegmentExcluded } = BWS("segment-checks.js");
  const w = workerFixture();
  const patterns = [`${w.H.fwd(BASE)}/excl`];
  const native = `${w.H.fwd(BASE)}/excl/x.txt`;
  assert.equal(isEverySegmentExcluded(`cp a.txt "${native}"`, w.main, patterns), true, `native control: ${native}`);
  assert.equal(isEverySegmentExcluded(`cp a.txt "${w.mount(native)}"`, w.main, patterns), false, w.mount(native));
});
caseEnd();

const STANDARD = "hooks/enforce-worktree/main-worktree-allows/standard.js";

caseBegin("standard-sanctioned-scripts-refuse-mount-script-paths", "hooks/enforce-worktree/main-worktree-allows/standard.js");
test("standard-sanctioned-scripts-refuse-mount-script-paths", { skip: WIN_SKIP }, () => {
  const S = require(F.rel(STANDARD));
  const w = workerFixture();
  const cases = [
    [S.isAllowedComposeDocAppend, `${w.root}/bin/compose-doc-append-entry`, "compose-doc-append-entry"],
    [S.isAllowedClarifyGuardLoop, `${w.root}/bin/github-issues/clarify-guard-loop.sh`, "clarify-guard-loop.sh"],
  ];
  for (const [pred, script, label] of cases) {
    assert.equal(pred(`bash "${script}"`, w.main), true, `${label} native control: ${script}`);
    assert.equal(pred(`bash "${w.mount(script)}"`, w.main), false, `${label} mount: ${w.mount(script)}`);
  }
});
caseEnd();

// git log --name-only prints repo-relative paths, so a real repo cannot hand this predicate a mount
// spelling. The git calls are therefore stubbed: standard.js alone is re-required while the shared
// limited-child-process export is replaced (its dependencies stay cached with the real function),
// and both the export and the require cache are restored afterwards. Any other call goes to git.
function withStubbedGitLog(logStdout, fn) {
  const lcp = require(F.rel("hooks/lib/limited-child-process.js"));
  const key = require.resolve(F.rel(STANDARD));
  require(key);
  const real = lcp.spawnSync;
  const answers = { "symbolic-ref": "main\n", "rev-parse": "origin/main\n", log: logStdout };
  lcp.spawnSync = (cmd, args, opts) => (cmd === "git" && args[0] in answers
    ? { status: 0, stdout: answers[args[0]], stderr: "" }
    : real(cmd, args, opts));
  delete require.cache[key];
  try {
    return fn(require(key));
  } finally {
    lcp.spawnSync = real;
    delete require.cache[key];
  }
}

caseBegin("push-all-excluded-refuses-a-mount-file", "hooks/enforce-worktree/main-worktree-allows/standard.js");
test("push-all-excluded-refuses-a-mount-file", { skip: WIN_SKIP }, () => {
  const w = workerFixture();
  const patterns = [`${w.H.fwd(BASE)}/excl`];
  const judge = (files) => withStubbedGitLog(`${files.join("\n")}\n`, (S) => S.isAllowedPushAllExcluded("git push", BASE, patterns));
  assert.equal(judge(["excl/a.txt"]), true, "native control: a repo-relative excluded file");
  const mountFile = w.mount(path.join(BASE, "excl", "a.txt"));
  assert.equal(judge(["excl/a.txt", mountFile]), false, `mount: ${mountFile}`);
});
caseEnd();
