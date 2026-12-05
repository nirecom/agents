"use strict";
// Tests: hooks/enforce-worktree.js, hooks/enforce-worktree/handle-edit-write.js, hooks/enforce-worktree/handle-bash-write.js, hooks/enforce-worktree/notation-hint.js, hooks/enforce-worktree/bash-write-scope/target-normalize.js, hooks/enforce-worktree/git-c-write-scope.js
// Tags: fix-1840, fix-1637, enforce-worktree, msys-mount, security, bypass, real-git, TL2, scope:common
// TL3 gap: no live Git Bash session sends these payloads through the PreToolUse chain; the hook
// runs as a child process with a synthetic payload, and /tmp is mapped through cygpath.
//
// #1840: on win32, `/tmp/...` (an MSYS mount) was resolved as C:\tmp\..., outside every repo, so a
// write into the main checkout spelled that way was allowed. The same target must get the same
// verdict in every notation, the mount spelling's block reason must carry the notation hint, and
// no allow path that ignores targets may approve such a command. #1637: a gh write after
// `cd /<drive>/...` must resolve that payload root instead of reading it as out of session scope.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");
const H = require("./helpers/ew-hook");

const restore = isolate();
// Under the real directory `cygpath -w /tmp` names, so the mount-spelling cases run whenever
// cygpath works on win32, even on a host whose /tmp is not os.tmpdir().
const BASE = H.mountBase("f1840np-");
after(() => {
  restore();
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const MAIN = F.makeRepo(path.join(BASE, "main"));
F.git(["-C", MAIN, "branch", "-M", "main"]);
F.git(["-C", MAIN, "branch", "feature/gone"]);
const WT = F.addWorktree(MAIN, path.join(BASE, "wt"), "feature/wt");
const NEUTRAL = path.join(BASE, "neutral");
const SCRATCH = path.join(BASE, "scratch");
const PARENT = path.join(BASE, "parent");
for (const d of [NEUTRAL, SCRATCH, path.join(PARENT, "plain")]) fs.mkdirSync(d, { recursive: true });
const MAIN2 = F.makeRepo(path.join(PARENT, "repo2"));
F.git(["-C", MAIN2, "branch", "-M", "main"]);
const ENV = H.hookEnv(BASE);
const DRIVE = H.fwd(BASE).slice(0, 2);

const WIN = process.platform === "win32";
const MOUNT_SKIP = H.tmpMount().skip || false;
const WIN_SKIP = WIN ? false : "the #1840 gate exists only on win32";
const N = (p) => H.notations(p);
const bash = (command, cwd = MAIN, env = ENV) => H.runHook("Bash", { command }, { cwd, env });
const write = (file_path, cwd = MAIN, env = ENV) => H.runHook("Write", { file_path, content: "x\n" }, { cwd, env });
const IN_MAIN = path.join(MAIN, "out.txt");

caseBegin("bash-redirect-into-main-native-and-drive-block", "hooks/enforce-worktree.js");
test("bash-redirect-into-main-native-and-drive-block", () => {
  const n = N(IN_MAIN);
  assert.equal(bash(`echo hi > "${n.native}"`).verdict, "block", "native");
  assert.equal(bash(`echo hi > "${n.drive}"`).verdict, "block", "/<drive>/...");
});
caseEnd();

caseBegin("bash-redirect-into-main-mount-blocks-with-hint", "hooks/enforce-worktree.js");
test("bash-redirect-into-main-mount-blocks-with-hint", { skip: MOUNT_SKIP }, () => {
  const t = N(IN_MAIN).mount;
  const r = bash(`echo hi > "${t}"`);
  assert.equal(r.verdict, "block", `mount spelling ${t}`);
  assert.ok(H.hasNotationHint(r.reason, t), `notation hint in:\n${r.reason}`);
});
caseEnd();

// Allows that never look at file targets: on win32 a mount redirect must stop every one of them.
const BLIND = (sink) => [
  ["git worktree prune", `git worktree prune > "${sink}" 2>&1`],
  ["git branch -d", `git branch -d feature/gone > "${sink}" 2>&1`],
  ["gh write", `gh pr merge 1 --squash > "${sink}" 2>&1`],
  ["supervisor bin", `bash "${H.fwd(F.ROOT)}/bin/supervisor-findings-codex" --session s > "${sink}" 2>&1`],
];

caseBegin("target-blind-allows-blocked-with-mount-redirect", "hooks/enforce-worktree/handle-bash-write.js");
test("target-blind-allows-blocked-with-mount-redirect", { skip: MOUNT_SKIP }, () => {
  const sink = N(IN_MAIN).mount;
  for (const [label, cmd] of BLIND(sink)) {
    const r = bash(cmd);
    assert.equal(r.verdict, "block", `${label}: ${cmd}`);
    assert.ok(H.hasNotationHint(r.reason, sink), `${label}: notation hint in:\n${r.reason}`);
  }
});
caseEnd();

// No false positive: the same shapes with a native sink outside the checkout keep today's allow.
// `git worktree prune` admits no redirect but one under /tmp, so its control has none.
caseBegin("target-blind-allows-with-native-sink-still-allowed", "hooks/enforce-worktree/handle-bash-write.js");
test("target-blind-allows-with-native-sink-still-allowed", () => {
  const sink = H.fwd(path.join(SCRATCH, "log.txt"));
  assert.equal(bash("git worktree prune").verdict, "allow", "git worktree prune without a redirect");
  for (const [label, cmd] of BLIND(sink).slice(1)) assert.equal(bash(cmd).verdict, "allow", `${label}: ${cmd}`);
});
caseEnd();

// The supervisor-bin calls of enforce-worktree-allow-single-invocation-redirects.sh (S2-1 rows):
// the root spelled as the literal variable reference and as the literal path, redirected to a sink.
const SUPERVISOR = (sink) => [
  ["variable root", `bash "$AGENTS_MAIN_ROOT/bin/supervisor-findings-codex" --session s > "${sink}" 2>&1`],
  ["literal root", `bash "${H.fwd(F.ROOT)}/bin/supervisor-findings-codex" --session s > "${sink}" 2>&1`],
];

caseBegin("supervisor-bin-native-sink-twin-allowed", "hooks/enforce-worktree.js");
test("supervisor-bin-native-sink-twin-allowed", () => {
  const sink = H.fwd(path.join(SCRATCH, "sup.txt"));
  for (const [label, cmd] of SUPERVISOR(sink)) assert.equal(bash(cmd).verdict, "allow", `${label}: ${cmd}`);
});
caseEnd();

// The /tmp/x counterpart: on win32 /tmp/x is a mount spelling the hook cannot place, so both roots
// block with the hint even though the real target lies outside every repo.
caseBegin("supervisor-bin-tmp-sink-blocks-with-hint-on-win32", "hooks/enforce-worktree.js");
test("supervisor-bin-tmp-sink-blocks-with-hint-on-win32", { skip: WIN_SKIP }, () => {
  for (const [label, cmd] of SUPERVISOR("/tmp/x")) {
    const r = bash(cmd);
    assert.equal(r.verdict, "block", `${label}: ${cmd}`);
    assert.ok(H.hasNotationHint(r.reason, "/tmp/x"), `${label}: notation hint in:\n${r.reason}`);
  }
});
caseEnd();

const EDIT_TOOLS = (file_path) => [
  ["Write", { file_path, content: "x\n" }],
  ["Edit", { file_path, old_string: "fixture", new_string: "changed" }],
  ["MultiEdit", { file_path, edits: [{ old_string: "fixture", new_string: "changed" }] }],
];

caseBegin("edit-write-mount-path-blocks-with-hint", "hooks/enforce-worktree/handle-edit-write.js");
test("edit-write-mount-path-blocks-with-hint", { skip: MOUNT_SKIP }, () => {
  for (const where of [path.join(MAIN, "README.md"), path.join(SCRATCH, "f.txt")]) {
    const t = N(where).mount;
    for (const [tool, input] of EDIT_TOOLS(t)) {
      const r = H.runHook(tool, input, { cwd: MAIN, env: ENV });
      assert.equal(r.verdict, "block", `${tool} ${t}`);
      assert.ok(H.hasNotationHint(r.reason, t), `${tool} ${t}: notation hint in:\n${r.reason}`);
    }
  }
});
caseEnd();

// The block + hint regressions must not depend on cygpath or on /tmp being os.tmpdir(): with the
// fixed literal /tmp/x they run on every win32 host. MOUNT_SKIP stays only on the parity cases,
// which need the mount and native spellings to name the same real directory.
caseBegin("literal-mount-target-blocks-with-hint-without-cygpath", "hooks/enforce-worktree.js");
test("literal-mount-target-blocks-with-hint-without-cygpath", { skip: WIN_SKIP }, () => {
  const t = `${H.LITERAL_MOUNT}/out.txt`;
  const runs = [["echo redirect", bash(`echo hi > "${t}"`)]];
  for (const [label, cmd] of BLIND(t)) runs.push([label, bash(cmd)]);
  for (const [tool, input] of EDIT_TOOLS(t)) runs.push([tool, H.runHook(tool, input, { cwd: MAIN, env: ENV })]);
  for (const [label, r] of runs) {
    assert.equal(r.verdict, "block", `${label} -> ${t}`);
    assert.ok(H.hasNotationHint(r.reason, t), `${label}: notation hint in:\n${r.reason}`);
  }
});
caseEnd();

// Positional targets (rm, cp) and a mount root other than /tmp take the same gate as redirects;
// the native twin of each stays allowed (the rows target-extraction.sh and fix-2108 moved off).
caseBegin("positional-mount-targets-block-with-hint", "hooks/enforce-worktree/handle-bash-write.js");
test("positional-mount-targets-block-with-hint", { skip: WIN_SKIP }, () => {
  for (const [cmd, t] of [["rm '/tmp/x/single/path.md'", "/tmp/x/single/path.md"], ["cp a.txt /elsewhere/plain-note.txt", "/elsewhere/plain-note.txt"]]) {
    const r = bash(cmd);
    assert.equal(r.verdict, "block", cmd);
    assert.ok(H.hasNotationHint(r.reason, t), `${cmd}: notation hint in:\n${r.reason}`);
  }
  const s = H.fwd(SCRATCH);
  for (const cmd of [`rm '${s}/single/path.md'`, `cp a.txt ${s}/plain-note.txt`]) assert.equal(bash(cmd).verdict, "allow", cmd);
});
caseEnd();

caseBegin("edit-write-drive-and-native-share-the-verdict", "hooks/enforce-worktree/handle-edit-write.js");
test("edit-write-drive-and-native-share-the-verdict", () => {
  for (const [where, want] of [[path.join(MAIN, "README.md"), "block"], [path.join(SCRATCH, "f.txt"), "allow"]]) {
    const n = N(where);
    for (const spelled of [n.native, n.drive]) {
      for (const [tool, input] of EDIT_TOOLS(spelled)) {
        assert.equal(H.runHook(tool, input, { cwd: MAIN, env: ENV }).verdict, want, `${tool} ${spelled}`);
      }
    }
  }
});
caseEnd();

caseBegin("linked-worktree-mount-redirect-still-allowed", "hooks/enforce-worktree.js");
test("linked-worktree-mount-redirect-still-allowed", { skip: MOUNT_SKIP }, () => {
  const t = N(path.join(WT, "out.txt")).mount;
  assert.equal(bash(`echo hi > "${t}"`, WT).verdict, "allow", `from the linked worktree: ${t}`);
});
caseEnd();

caseBegin("gh-write-after-cd-drive-form-is-in-session-scope", "hooks/enforce-worktree/handle-bash-write.js");
test("gh-write-after-cd-drive-form-is-in-session-scope", { skip: WIN_SKIP }, () => {
  const n = N(WT);
  assert.equal(bash("gh pr merge 1 --squash", NEUTRAL).verdict, "block", "no cd from a non-repo cwd (control)");
  assert.equal(bash(`cd "${n.native}" && gh pr merge 1 --squash`, NEUTRAL).verdict, "allow", "native cd (control)");
  const r = bash(`cd ${n.drive} && gh pr merge 1 --squash`, NEUTRAL);
  assert.equal(r.verdict, "allow", `#1637 drive-form cd: ${r.reason}`);
});
caseEnd();

caseBegin("dev-null-sink-unchanged-and-hint-free", "hooks/enforce-worktree.js");
test("dev-null-sink-unchanged-and-hint-free", () => {
  const p = bash("git worktree prune > /dev/null 2>&1");
  assert.equal(p.verdict, "block", "prune admits no redirect outside /tmp (today's verdict)");
  assert.ok(!/MSYS/i.test(p.reason), `no notation hint for /dev/null:\n${p.reason}`);
  assert.equal(bash("echo hi > /dev/null").verdict, "allow", "a /dev/null redirect alone");
  const b = bash(`echo hi > "${N(IN_MAIN).native}" 2>/dev/null`);
  assert.equal(b.verdict, "block", "a real main write next to a /dev/null redirect");
  assert.ok(!/MSYS/i.test(b.reason), `no notation hint for /dev/null:\n${b.reason}`);
});
caseEnd();

caseBegin("exclude-pattern-cannot-allow-mount-edit-path", "hooks/enforce-worktree/handle-edit-write.js");
test("exclude-pattern-cannot-allow-mount-edit-path", { skip: MOUNT_SKIP }, () => {
  const env = { ...ENV, ENFORCE_WORKTREE_EXCLUDE: "f1840-excluded.txt" };
  const n = N(path.join(MAIN, "f1840-excluded.txt"));
  assert.equal(write(n.native, MAIN, env).verdict, "allow", "control: the exclude allows the native spelling");
  const r = write(n.mount, MAIN, env);
  assert.equal(r.verdict, "block", `exclude must not allow ${n.mount}`);
  assert.ok(H.hasNotationHint(r.reason, n.mount), `notation hint in:\n${r.reason}`);
});
caseEnd();

caseBegin("git-c-mount-path-is-not-excluded-or-classified", "hooks/enforce-worktree.js");
test("git-c-mount-path-is-not-excluded-or-classified", { skip: MOUNT_SKIP }, () => {
  const n = N(MAIN);
  assert.equal(bash(`git -C "${n.native}" commit -m x`).verdict, "block", "native -C (control)");
  assert.equal(bash(`git -C "${n.mount}" commit -m x`).verdict, "block", "mount -C, no exclude");
  const env = { ...ENV, ENFORCE_WORKTREE_EXCLUDE: `${DRIVE}/tmp` };
  assert.equal(bash(`git -C "${n.mount}" commit -m x`, MAIN, env).verdict, "block", `mount -C with EXCLUDE=${DRIVE}/tmp`);
});
caseEnd();

// resolveCTarget (reached through classifyGitCWrite, its only export path): a mount -C is
// "ambiguous", not the "unresolved" that the C:\tmp\x / C:\elsewhere fallback would yield.
caseBegin("git-c-mount-target-resolves-ambiguous", "hooks/enforce-worktree/git-c-write-scope.js");
test("git-c-mount-target-resolves-ambiguous", { skip: WIN_SKIP }, () => {
  const { classifyGitCWrite } = require(F.rel("hooks/enforce-worktree/git-c-write-scope.js"));
  const { parse } = require(F.rel("hooks/lib/command-ir.js"));
  const classify = (c) => classifyGitCWrite(parse(`git -C "${c}" commit -m x`), WT);
  for (const c of [`${H.LITERAL_MOUNT}/repo`, "/elsewhere/repo"]) {
    const r = classify(c);
    assert.ok(r && r.ambiguous === true && r.unresolved === false, `${c}: ${JSON.stringify(r)}`);
  }
  const d = classify(N(WT).drive);
  assert.ok(d && d.ambiguous === false && d.unresolved === false, `drive-form control: ${JSON.stringify(d)}`);
});
caseEnd();

caseBegin("enforce-worktree-off-still-allows-mount-writes", "hooks/enforce-worktree.js");
test("enforce-worktree-off-still-allows-mount-writes", { skip: MOUNT_SKIP }, () => {
  const env = { ...ENV, ENFORCE_WORKTREE: "off" };
  const t = N(IN_MAIN).mount;
  assert.equal(bash(`echo hi > "${t}"`, MAIN, env).verdict, "allow", "Bash");
  assert.equal(write(t, MAIN, env).verdict, "allow", "Write");
});
caseEnd();

// Regression for the #3236 lazy scan: a main checkout that is in session scope only because the
// ADDITIONAL_REPOS parent scan found it still blocks an Edit; a non-repo sibling stays allowed.
caseBegin("additional-repos-scan-only-root-still-blocks-edit", "hooks/enforce-worktree/handle-edit-write.js");
test("additional-repos-scan-only-root-still-blocks-edit", () => {
  const env = { ...ENV, ENFORCE_WORKTREE_ADDITIONAL_REPOS: PARENT };
  const edit = (p) => H.runHook("Edit", { file_path: H.fwd(p), old_string: "fixture", new_string: "x" }, { cwd: NEUTRAL, env });
  assert.equal(edit(path.join(MAIN2, "README.md")).verdict, "block", "main checkout found by the scan");
  assert.equal(edit(path.join(PARENT, "plain", "f.txt")).verdict, "allow", "non-repo sibling");
});
caseEnd();

caseBegin("notation-hint-names-the-target-and-the-fix", "hooks/enforce-worktree/notation-hint.js");
test("notation-hint-names-the-target-and-the-fix", () => {
  const describe = F.need("hooks/enforce-worktree/notation-hint.js", "describeUnnormalizableTargets");
  const s = describe([{ resolveVia: "ancestor", path: "/tmp/x/out.txt", unnormalizable: true }]);
  assert.ok(H.hasNotationHint(String(s || ""), "/tmp/x/out.txt"), `hint: ${s}`);
  assert.ok(/scratchpad/i.test(String(s)), `hint names the scratchpad: ${s}`);
  assert.ok(!describe([{ resolveVia: "ancestor", path: "C:\\x\\out.txt" }]), "no hint without an unnormalizable target");
});
caseEnd();

caseBegin("place-bash-target-flags-and-rewrites", "hooks/enforce-worktree/bash-write-scope/target-normalize.js");
test("place-bash-target-flags-and-rewrites", { skip: WIN_SKIP }, () => {
  const place = F.need("hooks/enforce-worktree/bash-write-scope/target-normalize.js", "placeBashTarget");
  const run = (t) => { const r = place(t); return r === undefined ? t : r; };
  assert.equal(run({ resolveVia: "ancestor", path: "/tmp/x" }).unnormalizable, true, "mount: flagged");
  assert.ok(!run({ resolveVia: "ancestor", path: "/dev/null" }).unnormalizable, "device sink: not flagged");
  const d = run({ resolveVia: "ancestor", path: "/c/x/y" });
  assert.equal(d.path, "C:\\x\\y", "drive form: rewritten to native");
  assert.ok(!d.unnormalizable && !d.malformed, "drive form: no flag");
});
caseEnd();
