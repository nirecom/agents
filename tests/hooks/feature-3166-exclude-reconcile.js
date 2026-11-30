"use strict";
// Tests: hooks/lib/repo-ignore/exclude.js, hooks/lib/worktree-base.js, bin/worktree-ignore-ensure
// Tags: feature-3166, exclude, in-repo-base, pre-registration, reconcile, gitlink, junction, config-dependent, symlink, reconcile-skip, glob-escape, root-anchored, table-driven, per-repo-excludesfile, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: a live /worktree-start (WS-6) is not driven here; the registration functions and the
// CLI run against fixture repos with HOME, AGENTS_MAIN_ROOT and WORKTREE_BASE_DIR pinned. A real
// EnterWorktree (native worktree) is not launched; `git worktree add` leaves git in the same state.
//
// #3166: the in-repo worktree base is registered in <common>/info/exclude before any worktree is
// created (preRegister), and worktrees made by hand are picked up afterwards (reconcile). Only the
// default base and a configured in-repo explicit base count; nothing else is ever written.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166ex-");
const HOME = path.join(SB, "home");
const CONF = path.join(SB, "conf");
fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(CONF, { recursive: true });
const GCFG = path.join(SB, "global.gitconfig");
fs.writeFileSync(GCFG, "");
const PINS = { HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: CONF, XDG_CONFIG_HOME: path.join(HOME, ".config"),
  GIT_CONFIG_GLOBAL: GCFG, GIT_CONFIG_SYSTEM: GCFG };
const SAVED = Object.fromEntries([...Object.keys(PINS), "WORKTREE_BASE_DIR"].map((k) => [k, process.env[k]]));
Object.assign(process.env, PINS);
delete process.env.WORKTREE_BASE_DIR;
after(() => {
  for (const [k, v] of Object.entries(SAVED)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const EX = "hooks/lib/repo-ignore/exclude.js";
const WB = "hooks/lib/worktree-base.js";
const CLI = F.rel("bin/worktree-ignore-ensure");
const SKIP_CODES = new Set(["EPERM", "EACCES", "ENOSYS", "EOPNOTSUPP"]);
const fwd = (p) => p.replace(/\\/g, "/");

function withBase(base, fn) {
  if (base === undefined) delete process.env.WORKTREE_BASE_DIR;
  else process.env.WORKTREE_BASE_DIR = fwd(base);
  try {
    return fn();
  } finally {
    delete process.env.WORKTREE_BASE_DIR;
  }
}

let n = 0;
const repo = (name) => F.makeRepo(path.join(SB, `${name}-${++n}`, "main"));
const common = (main) => path.join(main, ".git");
const excludeFile = (main) => path.join(main, ".git", "info", "exclude");
const lines = (main) => (fs.existsSync(excludeFile(main)) ? fs.readFileSync(excludeFile(main), "utf8").split(/\r?\n/).map((l) => l.trim()) : []);
const count = (main, line) => lines(main).filter((l) => l === line).length;

caseBegin("pre-register-writes-default-base", "hooks/lib/repo-ignore/exclude.js");
test("pre-register-writes-default-base", () => {
  const main = repo("pre");
  fs.rmSync(path.join(main, ".git", "info"), { recursive: true, force: true });
  withBase(undefined, () => F.need(EX, "preRegister")(main, common(main)));
  assert.equal(count(main, ".claude/worktrees/"), 1, `info/ recreated with the line: ${lines(main)}`);
});
caseEnd();

caseBegin("reconcile-picks-up-manual-worktree-under-default-base", "hooks/lib/repo-ignore/exclude.js");
test("reconcile-picks-up-manual-worktree-under-default-base", () => {
  const main = repo("manual");
  F.addWorktree(main, path.join(main, ".claude", "worktrees", "hand"), "feature/hand");
  assert.equal(count(main, ".claude/worktrees/"), 0, "fixture starts unregistered");
  withBase(undefined, () => F.need(EX, "reconcile")(main, common(main)));
  assert.equal(count(main, ".claude/worktrees/"), 1);
  assert.ok(!lines(main).some((l) => l.includes("hand")), "the worktree's own path is not written");
});
caseEnd();

caseBegin("explicit-in-repo-base-registers-its-relative-path", "hooks/lib/repo-ignore/exclude.js");
test("explicit-in-repo-base-registers-its-relative-path", () => {
  const main = repo("explicit");
  const base = path.join(main, "wt");
  withBase(base, () => F.need(EX, "preRegister")(main, common(main)));
  assert.equal(count(main, "/wt/"), 1, `${lines(main)}`);
  const main2 = repo("explicit-rec");
  const base2 = path.join(main2, "wt");
  F.addWorktree(main2, path.join(base2, "x"), "feature/x");
  withBase(base2, () => F.need(EX, "reconcile")(main2, common(main2)));
  assert.equal(count(main2, "/wt/"), 1, `${lines(main2)}`);
  assert.ok(!["wt/x/", "wt/x", "/wt/x/"].some((l) => lines(main2).includes(l)), "only the base is written");
});
caseEnd();

caseBegin("old-default-base-reconciled-after-switch-to-explicit", "hooks/lib/repo-ignore/exclude.js");
test("old-default-base-reconciled-after-switch-to-explicit", () => {
  const main = repo("switch");
  F.addWorktree(main, path.join(main, ".claude", "worktrees", "old"), "feature/old");
  withBase(path.join(main, "wt"), () => F.need(EX, "reconcile")(main, common(main)));
  assert.equal(count(main, ".claude/worktrees/"), 1, `${lines(main)}`);
});
caseEnd();

caseBegin("old-explicit-base-not-written-after-value-change", "hooks/lib/repo-ignore/exclude.js");
test("old-explicit-base-not-written-after-value-change", () => {
  const main = repo("oldexplicit");
  F.addWorktree(main, path.join(main, "old-wt", "a"), "feature/a");
  const reconcile = F.need(EX, "reconcile");
  const before = lines(main);
  withBase(path.join(main, "new-wt"), () => reconcile(main, common(main)));
  assert.deepEqual(lines(main), before, `reconcile writes nothing (no old-wt or new-wt entry): ${lines(main)}`);
});
caseEnd();

caseBegin("worktrees-outside-a-base-get-no-entry", "hooks/lib/repo-ignore/exclude.js");
test("worktrees-outside-a-base-get-no-entry", () => {
  const main = repo("outside");
  F.addWorktree(main, path.join(main, "feature", "one"), "feature/one");
  F.addWorktree(main, path.join(path.dirname(main), "sibling"), "feature/sib");
  const before = lines(main);
  withBase(undefined, () => F.need(EX, "reconcile")(main, common(main)));
  assert.deepEqual(lines(main), before, "reconcile writes nothing for them");
  assert.ok(!lines(main).some((l) => l.includes("feature") || l.includes("sibling")));
});
caseEnd();

caseBegin("ensure-exclude-line-is-idempotent", "hooks/lib/repo-ignore/exclude.js");
test("ensure-exclude-line-is-idempotent", () => {
  const main = repo("idem");
  fs.writeFileSync(excludeFile(main), "# user comment\nuser-pattern\n");
  const ensure = F.need(EX, "ensureExcludeLine");
  assert.equal(ensure(common(main), ".claude/worktrees/"), "added");
  const first = fs.readFileSync(excludeFile(main), "utf8");
  assert.equal(ensure(common(main), ".claude/worktrees/"), "present");
  assert.equal(fs.readFileSync(excludeFile(main), "utf8"), first, "second call writes nothing");
  assert.ok(first.startsWith("# user comment\nuser-pattern\n"), "user lines kept");
  withBase(undefined, () => F.need(EX, "ensureRepo")(main, { allowGit: false }));
  assert.equal(fs.readFileSync(excludeFile(main), "utf8"), first, "ensureRepo on a registered repo writes nothing");
});
caseEnd();

caseBegin("ensure-exclude-line-error-on-unwritable-exclude", "hooks/lib/repo-ignore/exclude.js");
test("ensure-exclude-line-error-on-unwritable-exclude", () => {
  const main = repo("blocked");
  fs.rmSync(excludeFile(main), { force: true });
  fs.mkdirSync(excludeFile(main));
  let r;
  assert.doesNotThrow(() => {
    r = F.need(EX, "ensureExcludeLine")(common(main), ".claude/worktrees/");
  });
  assert.equal(r, "error");
});
caseEnd();

caseBegin("linked-worktree-cwd-writes-common-dir-exclude", "hooks/lib/repo-ignore/exclude.js");
test("linked-worktree-cwd-writes-common-dir-exclude", () => {
  const main = repo("linkedcwd");
  const wt = F.addWorktree(main, path.join(path.dirname(main), "linked"), "feature/linked");
  withBase(undefined, () => F.need(EX, "ensureRepo")(wt, { allowGit: false }));
  assert.equal(count(main, ".claude/worktrees/"), 1, `${lines(main)}`);
  assert.ok(fs.statSync(path.join(wt, ".git")).isFile(), "the linked worktree's .git file is left alone");
});
caseEnd();

caseBegin("hookless-add-all-stages-no-gitlink-after-registration", "hooks/lib/repo-ignore/exclude.js");
test("hookless-add-all-stages-no-gitlink-after-registration", () => {
  const main = repo("addall");
  withBase(undefined, () => F.need(EX, "ensureRepo")(main, { allowGit: false }));
  F.addWorktree(main, path.join(main, ".claude", "worktrees", "n1"), "feature/n1");
  F.git(["-C", main, "add", "-A"]);
  const staged = F.git(["-C", main, "ls-files", "-s"]);
  assert.ok(!/^160000 /m.test(staged), `no gitlink staged: ${staged}`);
});
caseEnd();

caseBegin("redirected-base-is-not-registered", "hooks/lib/repo-ignore/exclude.js");
test("redirected-base-is-not-registered", (t) => {
  const pre = F.need(EX, "preRegister");
  const main = repo("redirect");
  fs.mkdirSync(path.join(main, "src"));
  fs.mkdirSync(path.join(main, ".claude"));
  try {
    fs.symlinkSync(path.join(main, "src"), path.join(main, ".claude", "worktrees"), "junction");
    fs.symlinkSync(path.join(main, "src"), path.join(main, ".wt-link"), "junction");
  } catch (e) {
    if (process.platform === "win32" && SKIP_CODES.has(e.code)) return t.skip(`directory junction unavailable here (${e.code})`);
    throw e;
  }
  withBase(undefined, () => pre(main, common(main)));
  withBase(path.join(main, ".wt-link"), () => pre(main, common(main)));
  assert.ok(!lines(main).some((l) => /^\/?(\.claude\/worktrees|\.wt-link|src)\/?$/.test(l)), `${lines(main)}`);
});
caseEnd();

caseBegin("worktree-base-helpers-follow-the-configured-base", "hooks/lib/worktree-base.js");
test("worktree-base-helpers-follow-the-configured-base", () => {
  const forMain = F.need(WB, "worktreeBaseForMain");
  const under = F.need(WB, "isUnderConfiguredInRepoBase");
  const main = repo("helpers");
  const wt = path.join(main, "wt");
  fs.mkdirSync(path.join(wt, "x"), { recursive: true });
  withBase(undefined, () => {
    assert.ok(F.samePath(forMain(main), path.join(main, ".claude", "worktrees")));
    assert.equal(under(path.join(wt, "x"), main), false, "no explicit base -> false");
  });
  withBase(wt, () => {
    assert.ok(F.samePath(forMain(main), wt));
    assert.equal(under(path.join(wt, "x"), main), true);
    assert.equal(under(wt, main), false, "the base itself is not strictly under it");
    assert.equal(under(path.join(main, "other"), main), false);
  });
  const outside = path.join(SB, "outside-base");
  fs.mkdirSync(path.join(outside, "y"), { recursive: true });
  withBase(outside, () => assert.equal(under(path.join(outside, "y"), main), false, "out-of-repo base -> false"));
});
caseEnd();

caseBegin("file-mode-of-exclude-kept", "hooks/lib/repo-ignore/exclude.js");
test("file-mode-of-exclude-kept", { skip: process.platform === "win32" ? "POSIX mode bits are not kept by NTFS" : false }, () => {
  const main = repo("mode");
  fs.chmodSync(excludeFile(main), 0o600);
  assert.equal(F.need(EX, "ensureExcludeLine")(common(main), ".claude/worktrees/"), "added");
  assert.equal(fs.statSync(excludeFile(main)).mode & 0o777, 0o600);
});
caseEnd();

function cli(args) {
  if (!fs.existsSync(CLI)) throw new Error("NOT YET IMPLEMENTED: bin/worktree-ignore-ensure does not exist");
  const env = Object.assign({}, process.env);
  delete env.WORKTREE_BASE_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  return F.runNode([CLI, ...args], { cwd: SB, env });
}

caseBegin("cli-registers-repo-and-prints-one-line", "bin/worktree-ignore-ensure");
test("cli-registers-repo-and-prints-one-line", () => {
  const main = repo("cli");
  const r = cli(["--repo", fwd(main)]);
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  // S8: global-layer re-apply notices may precede it; the per-repo summary stays one line.
  const summary = r.out.split(/\r?\n/).filter((l) => l && !/re-applied agents-managed block/.test(l));
  assert.equal(summary.length, 1, `one summary line: ${r.out}`);
  assert.match(summary[0], /^worktree-ignore-ensure: .+ \.claude\/worktrees\/:added$/);
  assert.equal(count(main, ".claude/worktrees/"), 1);
});
caseEnd();

caseBegin("cli-non-repo-or-bad-args-warn-and-exit-0", "bin/worktree-ignore-ensure");
test("cli-non-repo-or-bad-args-warn-and-exit-0", () => {
  const plain = path.join(SB, "plain-dir");
  fs.mkdirSync(plain, { recursive: true });
  for (const args of [["--repo", fwd(plain)], [], ["--repo"], ["--bogus"]]) {
    const r = cli(args);
    assert.equal(r.rc, 0, `${JSON.stringify(args)}: rc=${r.rc} err=${r.err}`);
    assert.ok((r.out + r.err).trim() !== "", `${JSON.stringify(args)}: a warning is printed`);
  }
  assert.ok(!fs.existsSync(path.join(plain, ".git")), "nothing created in a non-repo dir");
});
caseEnd();

// Pins today's behavior: without registration a hookless `git add -A` does stage the gitlink.
caseBegin("unregistered-repo-stages-gitlink-baseline", "hooks/lib/repo-ignore/exclude.js");
test("unregistered-repo-stages-gitlink-baseline", () => {
  const main = repo("baseline");
  F.addWorktree(main, path.join(main, ".claude", "worktrees", "b1"), "feature/b1");
  spawnSync("git", ["-C", main, "add", "-A"], { encoding: "utf8", timeout: 30000 });
  assert.match(F.git(["-C", main, "ls-files", "-s"]), /^160000 /m, "fixture reproduces the leak");
});
caseEnd();

// S4: a symlinked info/exclude keeps its link; the line lands in the link target.
caseBegin("symlinked-exclude-keeps-link-and-writes-target", "hooks/lib/repo-ignore/exclude.js");
test("symlinked-exclude-keeps-link-and-writes-target", (t) => {
  const main = repo("symlink");
  const target = path.join(SB, `shared-exclude-${n}`);
  fs.writeFileSync(target, "# shared\n");
  fs.rmSync(excludeFile(main), { force: true });
  try {
    fs.symlinkSync(target, excludeFile(main), "file");
  } catch (e) {
    if (SKIP_CODES.has(e.code)) return t.skip(`symlink unavailable: ${e.code}`);
    throw e;
  }
  F.need(EX, "ensureExcludeLine")(common(main), ".claude/worktrees/");
  assert.ok(fs.lstatSync(excludeFile(main)).isSymbolicLink(), "info/exclude is still a symlink");
  assert.ok(F.samePath(fs.realpathSync(excludeFile(main)), target), "the link still points at the same file");
  const body = fs.readFileSync(target, "utf8").split(/\r?\n/).map((l) => l.trim());
  assert.ok(body.includes("# shared"), "the target's prior content is kept");
  assert.equal(body.filter((l) => l === ".claude/worktrees/").length, 1, `line written to the target: ${body}`);
});
caseEnd();

// S4: a registry entry whose worktree path no longer exists is skipped by reconcile.
caseBegin("reconcile-skips-entry-with-missing-worktree-path", "hooks/lib/repo-ignore/exclude.js");
test("reconcile-skips-entry-with-missing-worktree-path", () => {
  const main = repo("ghost");
  const entry = path.join(common(main), "worktrees", "ghost");
  fs.mkdirSync(entry, { recursive: true });
  const ghostGit = path.join(main, ".claude", "worktrees", "ghost", ".git");
  fs.writeFileSync(path.join(entry, "gitdir"), `${fwd(ghostGit)}\n`);
  assert.ok(!fs.existsSync(path.dirname(ghostGit)), "fixture: the worktree path is missing");
  withBase(undefined, () => F.need(EX, "reconcile")(main, common(main)));
  assert.equal(count(main, ".claude/worktrees/"), 0, `nothing written for a missing path: ${lines(main)}`);
});
caseEnd();

// rc 0 = ignored, 1 = not ignored.
function ignored(main, rel) {
  const r = spawnSync("git", ["-C", main, "check-ignore", "--no-index", "-q", rel], { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0 && r.status !== 1) throw new Error(`check-ignore ${rel}: rc=${r.status} ${r.stderr}`);
  return r.status === 0;
}
function touch(main, rel) {
  fs.mkdirSync(path.dirname(path.join(main, rel)), { recursive: true });
  fs.writeFileSync(path.join(main, rel), "x\n");
}

caseBegin("exclude-pattern-helper-table", "hooks/lib/worktree-base.js");
test("exclude-pattern-helper-table", () => {
  const pattern = F.need(WB, "inRepoBaseExcludePattern");
  const cases = [
    { name: "default-base-unanchored", input: ".claude/worktrees", want: ".claude/worktrees/" },
    { name: "under-default-base-is-not-default", input: ".claude/worktrees/sub", want: "/.claude/worktrees/sub/" },
    { name: "plain-root-anchored", input: "wt", want: "/wt/" },
    { name: "nested-root-anchored", input: "aa/wt", want: "/aa/wt/" },
    { name: "star-escaped", input: "w*t", want: "/w\\*t/" },
    { name: "question-escaped", input: "w?t", want: "/w\\?t/" },
    { name: "bracket-escaped", input: "w[x]", want: "/w\\[x]/" },
    { name: "backslash-escaped", input: "w\\t", want: "/w\\\\t/" },
    { name: "all-mixed", input: "a*/b?[c]\\d", want: "/a\\*/b\\?\\[c]\\\\d/" },
    { name: "empty-null", input: "", want: null },
    { name: "null-null", input: null, want: null },
    { name: "undefined-null", input: undefined, want: null },
    { name: "number-null", input: 42, want: null },
  ];
  for (const { name, input, want } of cases) assert.equal(pattern(input), want, `${name}: ${JSON.stringify(input)}`);
});
caseEnd();

caseBegin("glob-named-explicit-base-gets-escaped-literal-line", "hooks/lib/repo-ignore/exclude.js");
test("glob-named-explicit-base-gets-escaped-literal-line", () => {
  const main = repo("glob");
  for (const rel of ["w[xy]/a", "wx/a", "wy/a"]) touch(main, rel);
  withBase(path.join(main, "w[xy]"), () => F.need(EX, "preRegister")(main, common(main)));
  assert.equal(count(main, "/w\\[xy]/"), 1, `${lines(main)}`);
  assert.ok(!lines(main).includes("/w[xy]/"), "the unescaped glob is not written");
  assert.equal(ignored(main, "w[xy]/a"), true, "the literal base is ignored");
  for (const sib of ["wx/a", "wy/a"]) assert.equal(ignored(main, sib), false, `${sib}: a glob-matching sibling is not ignored`);
});
caseEnd();

caseBegin("explicit-base-line-is-root-anchored", "hooks/lib/repo-ignore/exclude.js");
test("explicit-base-line-is-root-anchored", () => {
  const cases = [
    { name: "single-segment", base: "wt", inside: "wt/x/f", deeper: "sub/wt/x/f", line: "/wt/" },
    { name: "nested", base: "aa/wt", inside: "aa/wt/x/f", deeper: "deep/aa/wt/x/f", line: "/aa/wt/" },
  ];
  for (const { name, base, inside, deeper, line } of cases) {
    const main = repo(`anchor-${name}`);
    touch(main, inside);
    touch(main, deeper);
    withBase(path.join(main, ...base.split("/")), () => F.need(EX, "preRegister")(main, common(main)));
    assert.equal(count(main, line), 1, `${name}: ${lines(main)}`);
    assert.equal(ignored(main, inside), true, `${name}: the base is ignored`);
    assert.equal(ignored(main, deeper), false, `${name}: a same-named deeper dir is not ignored`);
  }
});
caseEnd();

caseBegin("default-base-line-stays-unanchored", "hooks/lib/repo-ignore/exclude.js");
test("default-base-line-stays-unanchored", () => {
  const main = repo("defline");
  withBase(undefined, () => F.need(EX, "preRegister")(main, common(main)));
  assert.equal(count(main, ".claude/worktrees/"), 1, `${lines(main)}`);
  assert.ok(!lines(main).includes("/.claude/worktrees/"), "no anchored variant of the default line");
});
caseEnd();

caseBegin("user-lines-survive-reconciliation", "hooks/lib/repo-ignore/exclude.js");
test("user-lines-survive-reconciliation", () => {
  const main = repo("userlines");
  fs.writeFileSync(excludeFile(main), "# mine\nwt/\nuser-pattern\n");
  const base = path.join(main, "wt");
  F.addWorktree(main, path.join(base, "x"), "feature/ux");
  withBase(base, () => {
    F.need(EX, "preRegister")(main, common(main));
    F.need(EX, "reconcile")(main, common(main));
  });
  for (const l of ["# mine", "wt/", "user-pattern", "/wt/"]) assert.equal(count(main, l), 1, `${l}: ${lines(main)}`);
  assert.ok(fs.readFileSync(excludeFile(main), "utf8").startsWith("# mine\nwt/\nuser-pattern\n"), "user lines kept in place");
});
caseEnd();

// A repo whose local core.excludesFile bypasses the global layer (no agents-managed block there).
function localExcludesRepo(name) {
  const main = repo(name);
  const own = path.join(path.dirname(main), "own-excludes");
  fs.writeFileSync(own, "# no agents-managed block\n");
  F.git(["-C", main, "config", "core.excludesFile", fwd(own)]);
  return main;
}
const noGitlink = (main) => {
  F.git(["-C", main, "add", "-A"]);
  const staged = F.git(["-C", main, "ls-files", "-s"]);
  assert.ok(!/^160000 /m.test(staged), `no gitlink staged: ${staged}`);
};

caseBegin("per-repo-excludesfile-repo-is-covered-by-the-repo-exclude", "hooks/lib/repo-ignore/exclude.js");
test("per-repo-excludesfile-repo-is-covered-by-the-repo-exclude", () => {
  const main = localExcludesRepo("ownex");
  withBase(path.join(main, "wt"), () => F.need(EX, "ensureRepo")(main, { allowGit: false }));
  F.addWorktree(main, path.join(main, ".claude", "worktrees", "d1"), "feature/d1");
  F.addWorktree(main, path.join(main, "wt", "e1"), "feature/e1");
  noGitlink(main);
  for (const [rel, line] of [[".claude/worktrees/d1", ".claude/worktrees/"], ["wt/e1", "/wt/"]]) {
    const v = spawnSync("git", ["-C", main, "check-ignore", "-v", "--no-index", rel], { encoding: "utf8", timeout: 30000 });
    assert.equal(v.status, 0, `${rel} ignored: ${v.stdout}${v.stderr}`);
    assert.match(fwd(v.stdout), /info\/exclude:\d+:/, `${rel}: source is info/exclude: ${v.stdout}`);
    assert.ok(v.stdout.includes(`:${line}\t`), `${rel}: matched by ${line}: ${v.stdout}`);
  }
});
caseEnd();

caseBegin("hookless-add-all-after-explicit-base-registration", "hooks/lib/repo-ignore/exclude.js");
test("hookless-add-all-after-explicit-base-registration", () => {
  const main = repo("addall-explicit");
  withBase(path.join(main, "wt"), () => F.need(EX, "ensureRepo")(main, { allowGit: false }));
  F.addWorktree(main, path.join(main, "wt", "e1"), "feature/e1");
  noGitlink(main);
});
caseEnd();

caseBegin("explicit-base-preregisters-default-line-too", "hooks/lib/repo-ignore/exclude.js");
test("explicit-base-preregisters-default-line-too", (t) => {
  const pre = F.need(EX, "preRegister");
  const inRepo = repo("both");
  withBase(path.join(inRepo, "wt"), () => pre(inRepo, common(inRepo)));
  for (const l of [".claude/worktrees/", "/wt/"]) assert.equal(count(inRepo, l), 1, `(i) ${l}: ${lines(inRepo)}`);
  const out = repo("outside-explicit");
  const outBase = path.join(SB, `outside-wt-${n}`);
  withBase(outBase, () => pre(out, common(out)));
  assert.equal(count(out, ".claude/worktrees/"), 1, `(ii) default line: ${lines(out)}`);
  assert.ok(!lines(out).some((l) => l.includes("outside-wt")), `(ii) no outside path: ${lines(out)}`);
  const red = repo("redirected-default");
  fs.mkdirSync(path.join(red, "src"));
  fs.mkdirSync(path.join(red, ".claude"));
  try {
    fs.symlinkSync(path.join(red, "src"), path.join(red, ".claude", "worktrees"), "junction");
  } catch (e) {
    if (SKIP_CODES.has(e.code)) return t.skip(`directory junction unavailable here (${e.code})`);
    throw e;
  }
  withBase(path.join(red, "wt"), () => pre(red, common(red)));
  assert.equal(count(red, ".claude/worktrees/"), 0, `(iii) redirected default not written: ${lines(red)}`);
  assert.equal(count(red, "/wt/"), 1, `(iii) explicit line still written: ${lines(red)}`);
});
caseEnd();

caseBegin("explicit-base-repo-default-worktree-not-staged-after-preregister", "hooks/lib/repo-ignore/exclude.js");
test("explicit-base-repo-default-worktree-not-staged-after-preregister", () => {
  const main = localExcludesRepo("explicit-default-wt");
  withBase(path.join(main, "wt"), () => F.need(EX, "ensureRepo")(main, { allowGit: false }));
  F.addWorktree(main, path.join(main, ".claude", "worktrees", "m1"), "feature/m1");
  noGitlink(main);
});
caseEnd();
