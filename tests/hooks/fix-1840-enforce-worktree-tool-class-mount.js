"use strict";
// Tests: hooks/enforce-worktree.js, hooks/enforce-worktree/handle-edit-write.js, hooks/enforce-worktree/handle-bash-write.js, hooks/lib/write-tools.js
// Tags: fix-1840, enforce-worktree, msys-mount, security, tool-class, real-git, TL2, scope:common
// TL3 gap: no live editor or terminal tool sends these payloads; the hook runs as a child process
// with the payload shapes hooks/lib/write-tools.js and hooks/lib/tool-command-text.js read.
//
// #1840 over the whole guarded tool class: every edit-write payload key (file_path, path,
// notebook_path, per-entry edits[]) and every command tool (Bash, runInTerminal, runCommands)
// must reject an MSYS mount spelling on win32, even when only one target of a batch uses it.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");
const H = require("./helpers/ew-hook");

const restore = isolate();
const BASE = F.makeBase("f1840tc-");
after(() => {
  restore();
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const MAIN = F.makeRepo(path.join(BASE, "main"));
F.git(["-C", MAIN, "branch", "-M", "main"]);
const SCRATCH = path.join(BASE, "scratch");
fs.mkdirSync(SCRATCH);
const ENV = H.hookEnv(BASE);
const WIN_SKIP = process.platform === "win32" ? false : "the #1840 gate exists only on win32";
const MOUNT = `${H.LITERAL_MOUNT}/out.txt`;
const native = (name) => H.fwd(path.join(SCRATCH, name));
const IN_MAIN = H.fwd(path.join(MAIN, "README.md"));
const run = (tool, input) => H.runHook(tool, input, { cwd: MAIN, env: ENV });

// Edit-write payloads naming their target(s) through each key the class reads.
const EDIT_PAYLOADS = (a, b) => [
  ["editFiles path", "editFiles", { path: a }],
  ["NotebookEdit notebook_path", "NotebookEdit", { notebook_path: a, new_source: "x" }],
  ["MultiEdit edits[] file_path", "MultiEdit", { edits: [{ file_path: b, old_string: "o", new_string: "n" }, { file_path: a, old_string: "o", new_string: "n" }] }],
  ["editFiles edits[] path", "editFiles", { edits: [{ path: b }, { path: a }] }],
];

caseBegin("edit-write-class-native-targets-allowed", "hooks/enforce-worktree/handle-edit-write.js");
test("edit-write-class-native-targets-allowed", () => {
  for (const [label, tool, input] of EDIT_PAYLOADS(native("a.ipynb"), native("b.txt"))) {
    assert.equal(run(tool, input).verdict, "allow", `${label}: all targets native, outside every repo`);
  }
});
caseEnd();

// Wiring control: the same keys reach the main-checkout gate today.
caseBegin("edit-write-class-main-target-blocked", "hooks/enforce-worktree/handle-edit-write.js");
test("edit-write-class-main-target-blocked", () => {
  for (const [label, tool, input] of EDIT_PAYLOADS(IN_MAIN, native("b.txt"))) {
    assert.equal(run(tool, input).verdict, "block", `${label}: one target in the main checkout`);
  }
});
caseEnd();

caseBegin("edit-write-class-mount-target-blocks-with-hint", "hooks/enforce-worktree/handle-edit-write.js");
test("edit-write-class-mount-target-blocks-with-hint", { skip: WIN_SKIP }, () => {
  for (const [label, tool, input] of EDIT_PAYLOADS(MOUNT, native("b.txt"))) {
    const r = run(tool, input);
    assert.equal(r.verdict, "block", `${label}: one mount-spelled target among native ones`);
    assert.ok(H.hasNotationHint(r.reason, MOUNT), `${label}: notation hint in:\n${r.reason}`);
  }
});
caseEnd();

// Command tools: runInTerminal reads .command, runCommands reads each element of .commands[].
const COMMAND_PAYLOADS = (target) => [
  ["runInTerminal", "runInTerminal", { command: `echo hi > "${target}"` }],
  ["runCommands (second element)", "runCommands", { commands: ["echo ok", `echo hi > "${target}"`] }],
];

caseBegin("command-tool-class-native-and-main-unchanged", "hooks/enforce-worktree/handle-bash-write.js");
test("command-tool-class-native-and-main-unchanged", () => {
  for (const [label, tool, input] of COMMAND_PAYLOADS(native("log.txt"))) {
    assert.equal(run(tool, input).verdict, "allow", `${label}: native sink outside every repo`);
  }
  for (const [label, tool, input] of COMMAND_PAYLOADS(H.fwd(path.join(MAIN, "out.txt")))) {
    assert.equal(run(tool, input).verdict, "block", `${label}: native write into the main checkout`);
  }
});
caseEnd();

caseBegin("command-tool-class-mount-sink-blocks-with-hint", "hooks/enforce-worktree/handle-bash-write.js");
test("command-tool-class-mount-sink-blocks-with-hint", { skip: WIN_SKIP }, () => {
  for (const [label, tool, input] of COMMAND_PAYLOADS(MOUNT)) {
    const r = run(tool, input);
    assert.equal(r.verdict, "block", `${label}: mount sink ${MOUNT}`);
    assert.ok(H.hasNotationHint(r.reason, MOUNT), `${label}: notation hint in:\n${r.reason}`);
  }
});
caseEnd();
