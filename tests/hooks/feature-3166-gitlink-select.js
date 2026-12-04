"use strict";
// Tests: hooks/lib/repo-ignore/gitlink-select.js
// Tags: feature-3166, gitlink, gitmodules, selection, parser, submodule, cat-file, config-list, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: the reader is fed the stdout of a fixture git; a git release that changes the
// cat-file --batch-check or config --null --list output format is caught only on that release.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.

// #3166: the selection rule shared by the pre-commit check and the SessionStart cleanup. A gitlink
// is a leftover only when it lies under .claude/worktrees/ (not the base itself), has mode 160000,
// is not in HEAD and is not a submodule path of the index's .gitmodules. The module only reads git
// output; git's own config parser reads .gitmodules.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166sel-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const MOD = "hooks/lib/repo-ignore/gitlink-select.js";
const need = (name) => F.need(MOD, name);
const OID = "0123456789abcdef0123456789abcdef01234567";
const OID2 = "89abcdef0123456789abcdef0123456789abcdef";
const STAGES_INPUT = ":.gitmodules\n:1:.gitmodules\n:2:.gitmodules\n:3:.gitmodules\n";
const missing = (spec) => `${spec} missing\n`;

// The selection options are given both as a Set and as a predicate, so the case pins the rule and
// not the container the implementation picks.
const setLike = (arr) => {
  const s = new Set(arr);
  const f = (p) => s.has(p);
  return Object.assign(f, { has: (p) => s.has(p), includes: (p) => s.has(p), size: s.size, [Symbol.iterator]: () => s[Symbol.iterator]() });
};
const select = (entries, inHead = [], submodulePaths = []) => [...need("selectLeftoverGitlinks")(entries, {
  inHead: setLike(inHead), submodulePaths: setLike(submodulePaths),
})].sort();
const GL = (p) => ({ path: p, mode: "160000" });

test("the base prefix is .claude/worktrees/ and a plain leftover under it is selected", () => {
  assert.equal(need("WORKTREE_BASE_PREFIX"), ".claude/worktrees/");
  assert.deepEqual(select([GL(".claude/worktrees/wt")]), [".claude/worktrees/wt"]);
});

test("each of the four conditions alone keeps a gitlink out of the selection", () => {
  assert.deepEqual(select([GL("vendor/sub"), GL("x/.claude/worktrees/wt"), GL(".claude/worktreesX/wt")]), [], "outside the base");
  assert.deepEqual(select([{ path: ".claude/worktrees/file.txt", mode: "100644" }, { path: ".claude/worktrees/x.sh", mode: "100755" },
    { path: ".claude/worktrees/ln", mode: "120000" }]), [], "mode is not 160000");
  assert.deepEqual(select([GL(".claude/worktrees/old")], [".claude/worktrees/old"]), [], "HEAD holds the path");
  assert.deepEqual(select([GL(".claude/worktrees/sub")], [], [".claude/worktrees/sub"]), [], "a submodule path");
});

test("the base itself and the base without its slash are not selected", () => {
  assert.deepEqual(select([GL(".claude/worktrees/"), GL(".claude/worktrees")]), []);
});

test("a mixed list selects exactly the entries meeting all four conditions, nested ones included", () => {
  const got = select([
    GL(".claude/worktrees/wt"), GL(".claude/worktrees/a/b"), GL(".claude/worktrees/old"), GL(".claude/worktrees/sub"),
    GL("vendor/sub"), { path: ".claude/worktrees/notes.md", mode: "100644" },
  ], [".claude/worktrees/old"], [".claude/worktrees/sub"]);
  assert.deepEqual(got, [".claude/worktrees/a/b", ".claude/worktrees/wt"]);
});

test("GITMODULES_STAGES_INPUT asks for stage 0 and stages 1 to 3 of .gitmodules", () => {
  assert.equal(need("GITMODULES_STAGES_INPUT"), STAGES_INPUT);
});

// readGitmodulesStages, every branch: [case name, cat-file --batch-check stdout, expected].
const M1 = missing(":1:.gitmodules");
const M2 = missing(":2:.gitmodules");
const M3 = missing(":3:.gitmodules");
const M0 = missing(":.gitmodules");
const STAGE_TABLE = [
  ["blob: stage 0 is a blob, stages 1-3 missing", `${OID} blob 42\n${M1}${M2}${M3}`, { state: "blob", oid: OID }],
  ["absent: all four answers missing", `${M0}${M1}${M2}${M3}`, { state: "absent" }],
  ["unreadable: unmerged (stages 1 and 2, no stage 0)", `${M0}${OID} blob 10\n${OID2} blob 12\n${M3}`, { state: "unreadable" }],
  ["unreadable: stage 3 only", `${M0}${M1}${M2}${OID2} blob 3\n`, { state: "unreadable" }],
  ["unreadable: stage 0 is a tree", `${OID} tree 30\n${M1}${M2}${M3}`, { state: "unreadable" }],
  ["unreadable: empty answer", "", { state: "unreadable" }],
  ["unreadable: not a cat-file answer", "fatal: not a git repository\n", { state: "unreadable" }],
  ["unreadable: truncated answer (one line of four)", `${OID} blob 42\n`, { state: "unreadable" }],
];
for (const [name, out, want] of STAGE_TABLE) {
  test(`readGitmodulesStages ${name}`, () => {
    assert.deepEqual(need("readGitmodulesStages")(out), want);
  });
}

test("gitmodulesConfigArgs(oid) reads the blob with git's parser, no includes, NUL-separated", () => {
  assert.deepEqual(need("gitmodulesConfigArgs")(OID), ["config", `--blob=${OID}`, "--no-includes", "--null", "--list"]);
});

test("submodulePathsFromConfigList collects submodule.<name>.path values only", () => {
  const parse = (s) => [...need("submodulePathsFromConfigList")(s)].sort();
  const rec = (k, v) => (v === undefined ? `${k}\0` : `${k}\n${v}\0`);
  const out = [
    rec("submodule.plain.path", ".claude/worktrees/plain"),
    rec("submodule.plain.url", "https://example.invalid/plain.git"),
    rec("submodule.a.b.path", ".claude/worktrees/dotted"),
    rec("include.path", ".claude/worktrees/included"),
    rec("core.path", ".claude/worktrees/core"),
    rec("submodule.valueless.path"),
    rec("submodule.path", ".claude/worktrees/no-name"),
  ].join("");
  assert.deepEqual(parse(out), [".claude/worktrees/dotted", ".claude/worktrees/plain"]);
  assert.deepEqual(parse(""), [], "empty output");
});

function blobRepo(name, body) {
  const dir = F.makeRepo(path.join(SB, name));
  const r = spawnSync("git", ["-C", dir, "hash-object", "-w", "--stdin"], { input: body, encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  return { dir, oid: r.stdout.trim() };
}

test("the config args and the parser read git's own interpretation of an unusual .gitmodules", () => {
  const body = [
    '[submodule "a.b"]', "\tpath = .claude/worktrees/dotted",
    "[submodule \"Upper\"]", "\tPath = .claude/worktrees/upper",
    "[submodule \"q\"] ; trailing comment", '\tpath = ".claude/worktrees/quoted" ; inline comment',
    '[submodule "cont"]', "\tpath = .claude/worktrees/con\\", "tinued",
    "[include]", "\tpath = .claude/worktrees/included", "",
  ].join("\n");
  const { dir, oid } = blobRepo("unusual", body);
  const r = spawnSync("git", ["-C", dir, ...need("gitmodulesConfigArgs")(oid)], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([...need("submodulePathsFromConfigList")(r.stdout)].sort(),
    [".claude/worktrees/continued", ".claude/worktrees/dotted", ".claude/worktrees/quoted", ".claude/worktrees/upper"]);
});

test("readGitmodulesStages reads a real cat-file answer for a staged, then an absent .gitmodules", () => {
  const dir = F.makeRepo(path.join(SB, "stages"));
  const ask = () => spawnSync("git", ["-C", dir, "cat-file", "--batch-check"], { input: STAGES_INPUT, encoding: "utf8", timeout: 30000 }).stdout;
  assert.deepEqual(need("readGitmodulesStages")(ask()), { state: "absent" });
  fs.writeFileSync(path.join(dir, ".gitmodules"), "[submodule \"s\"]\n\tpath = s\n");
  F.git(["-C", dir, "add", ".gitmodules"]);
  const oid = F.git(["-C", dir, "rev-parse", ":.gitmodules"]).trim();
  assert.deepEqual(need("readGitmodulesStages")(ask()), { state: "blob", oid });
});

// A runGit double: answers in order and records (args, input) of each call.
function fakeGit(answers) {
  const calls = [];
  const run = (args, input) => {
    calls.push({ args, input });
    const a = answers[calls.length - 1] || { status: 128, stdout: "" };
    return { ok: a.status === 0, status: a.status, stdout: a.stdout, stderr: "" };
  };
  return { run, calls };
}
const ABSENT = [":.gitmodules", ":1:.gitmodules", ":2:.gitmodules", ":3:.gitmodules"].map(missing).join("");
const BLOB = `${OID} blob 40\n${missing(":1:.gitmodules")}${missing(":2:.gitmodules")}${missing(":3:.gitmodules")}`;

test("readSubmodulePaths: no .gitmodules is ok with no paths after one git call", () => {
  const g = fakeGit([{ status: 0, stdout: ABSENT }]);
  const r = need("readSubmodulePaths")(g.run);
  assert.equal(r.ok, true);
  assert.deepEqual([...r.paths], []);
  assert.equal(g.calls.length, 1);
  assert.equal(g.calls[0].input, STAGES_INPUT);
  assert.ok(g.calls[0].args.includes("cat-file") && g.calls[0].args.includes("--batch-check"), JSON.stringify(g.calls[0].args));
});

test("readSubmodulePaths: a blob is read with the config args in a second call", () => {
  const list = "submodule.s.path\n.claude/worktrees/s\0submodule.s.url\nx\0";
  const g = fakeGit([{ status: 0, stdout: BLOB }, { status: 0, stdout: list }]);
  const r = need("readSubmodulePaths")(g.run);
  assert.equal(r.ok, true);
  assert.deepEqual([...r.paths], [".claude/worktrees/s"]);
  assert.equal(g.calls.length, 2);
  assert.deepEqual(g.calls[1].args, need("gitmodulesConfigArgs")(OID));
});

test("readSubmodulePaths: unreadable stages, a failed cat-file or a broken blob is not ok", () => {
  const unmerged = `${missing(":.gitmodules")}${OID} blob 10\n${missing(":2:.gitmodules")}${missing(":3:.gitmodules")}`;
  for (const [label, answers, calls] of [
    ["unmerged", [{ status: 0, stdout: unmerged }], 1],
    ["cat-file failed", [{ status: 128, stdout: "" }], 1],
    ["cat-file did not finish", [{ status: null, stdout: "" }], 1],
    ["broken blob", [{ status: 0, stdout: BLOB }, { status: 128, stdout: "" }], 2],
  ]) {
    const g = fakeGit(answers);
    const r = need("readSubmodulePaths")(g.run);
    assert.equal(r.ok, false, label);
    assert.equal(typeof r.reason, "string", `${label}: a reason is given`);
    assert.ok(r.reason.length > 0, `${label}: the reason is not empty`);
    assert.equal(g.calls.length, calls, `${label}: git calls`);
  }
});
