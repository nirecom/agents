"use strict";
// Tests: hooks/lib/repo-ignore/tracked-target.js, hooks/lib/repo-ignore/global-layer.js, hooks/session-start/repo-ignore-repair.js, bin/worktree-ignore-ensure, bin/global-ignore-apply
// Tags: feature-3166, global-ignore, tracked, dotfiles, junction, symlink, excludes-file, recorded, notice, deadline, undetermined, session-start, cli, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: the dotfiles-role repo is a fixture linked under a pinned XDG_CONFIG_HOME; a developer's
// real dotfiles checkout, its own git config (fsmonitor, hooks) and a real session start are not
// exercised.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.

// #3166: when a global ignore file the agents-managed block is written to lies in a git repo (a
// dotfiles checkout) and differs from that repo's HEAD, each caller says so in one extra line that
// names the file and the repo; the existing notice lines stay as they are.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166tt-");
const HOME = path.join(SB, "home");
const CONF = path.join(SB, "conf");
const TBASE = path.join(SB, "transcripts");
const GLOBAL_CFG = path.join(SB, "global.gitconfig");
const SYSTEM_CFG = path.join(SB, "system.gitconfig");
for (const d of [HOME, CONF, TBASE]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(SYSTEM_CFG, "");
const PINS = { HOME, USERPROFILE: HOME, XDG_CONFIG_HOME: path.join(SB, "xdg-unused"), AGENTS_MAIN_ROOT: CONF,
  GIT_CONFIG_GLOBAL: GLOBAL_CFG, GIT_CONFIG_SYSTEM: SYSTEM_CFG, CLAUDE_TRANSCRIPT_BASE_DIR: TBASE };
const SAVED = Object.fromEntries(Object.keys(PINS).map((k) => [k, process.env[k]]));
Object.assign(process.env, PINS);
after(() => {
  for (const [k, v] of Object.entries(SAVED)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  restore();
  fs.rmSync(SB, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const REPAIR = "hooks/session-start/repo-ignore-repair.js";
const TRACKED = "hooks/lib/repo-ignore/tracked-target.js";
const { createDeadline } = require(F.rel("hooks/lib/hook-deadline.js"));
const roomy = () => createDeadline({ hookTimeoutMs: 600000, uptimeSec: () => 0 });
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// One tracked notice: <prefix><rel> in the repo at <root> differs from HEAD (...); commit it in that repo
const dirtyLine = (prefix, relRe) => new RegExp(
  `^${esc(prefix)}${relRe} in the repo at (.+) differs from HEAD \\(agents-managed block of the global ignore\\); commit it in that repo$`);
const IN_REPO = / in the repo at /;
const EXISTING = /^repo-ignore: re-applied agents-managed block to (.+)$/;

let n = 0;
// scenario(name) — a fresh XDG_CONFIG_HOME, an empty global config, no record, a dotfiles-role repo
// and a work repo for the cwd. Returns their paths.
function scenario(name) {
  n += 1;
  const root = path.join(SB, `${name}-${n}`);
  const xdg = path.join(root, "xdg");
  fs.mkdirSync(xdg, { recursive: true });
  process.env.XDG_CONFIG_HOME = xdg;
  fs.writeFileSync(GLOBAL_CFG, "");
  fs.rmSync(path.join(process.env.WORKFLOW_STATE_DIR, "global-ignore"), { recursive: true, force: true });
  const dot = F.makeRepo(path.join(root, "dotfiles"));
  const work = F.makeRepo(path.join(root, "work"));
  return { root, xdg, dot, work };
}

// commitIn(repo, files) — writes <files> (rel -> body) and commits them in <repo>.
function commitIn(repo, files) {
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), body);
  }
  F.git(["-C", repo, "add", "--", ...Object.keys(files)], repo);
  F.git(["-C", repo, "commit", "-q", "--no-verify", "-m", "dotfiles"], repo);
}

// linkXdgGit(s) — XDG_CONFIG_HOME/git is a directory link to <dot>/git (a junction on Windows).
function linkXdgGit(s) {
  fs.symlinkSync(path.join(s.dot, "git"), path.join(s.xdg, "git"), process.platform === "win32" ? "junction" : "dir");
}

const repair = (s) => F.need(REPAIR, "runRepoIgnoreRepair")({ cwd: s.work, deadline: roomy() });
const cli = (bin, args, s) => F.runNode([F.rel(bin), ...args], { cwd: s.work, env: Object.assign({}, process.env), timeout: 60000 });
const outLines = (r) => r.out.split(/\r?\n/).filter(Boolean);

// expectOneDirty(lines, prefix, relRe, root) — exactly one tracked notice, naming <root>.
function expectOneDirty(lines, prefix, relRe, root) {
  const re = dirtyLine(prefix, relRe);
  const hits = lines.filter((l) => re.test(l));
  assert.equal(hits.length, 1, `one tracked notice ${re}:\n${lines.join("\n")}`);
  assert.ok(F.samePath(re.exec(hits[0])[1], root), `names the repo ${root}: ${hits[0]}`);
}

function defaultRoleScenario(name) {
  const s = scenario(name);
  commitIn(s.dot, { "git/ignore": "user-line\n" });
  linkXdgGit(s);
  return s;
}

caseBegin("default-role-through-a-linked-parent-dir-notice-per-caller", "hooks/lib/repo-ignore/tracked-target.js");
test("repair-says-the-default-file-differs-from-head-on-a-separate-line", () => {
  const s = defaultRoleScenario("rep");
  const lines = repair(s);
  assert.ok(lines.some((l) => EXISTING.test(l)), `the existing notice is still there:\n${lines.join("\n")}`);
  expectOneDirty(lines, "repo-ignore: ", "git[\\\\/]ignore", s.dot);
  assert.ok(lines.filter((l) => EXISTING.test(l)).every((l) => !IN_REPO.test(l)), "the existing line is unchanged");
});

test("worktree-ignore-ensure-says-it-on-stdout", () => {
  const s = defaultRoleScenario("wie");
  const r = cli("bin/worktree-ignore-ensure", ["--repo", s.work], s);
  assert.equal(r.rc, 0, r.err);
  expectOneDirty(outLines(r), "worktree-ignore-ensure: ", "git[\\\\/]ignore", s.dot);
  assert.ok(outLines(r).some((l) => /re-applied agents-managed block to .+ \((created|updated|appended)\)$/.test(l)), r.out);
});

test("global-ignore-apply-says-it-with-the-role-and-keeps-rc-0", () => {
  const s = defaultRoleScenario("gia");
  const r = cli("bin/global-ignore-apply", [], s);
  assert.equal(r.rc, 0, `the notice does not change the exit code\n${r.err}`);
  expectOneDirty(outLines(r), "global-ignore-apply: default ", "git[\\\\/]ignore", s.dot);
  assert.ok(outLines(r).some((l) => /^global-ignore-apply: default .+: (created|updated|appended)( \(.*\))?$/.test(l)), r.out);
});
caseEnd();

caseBegin("repeat-runs-notice-until-committed", "hooks/session-start/repo-ignore-repair.js");
test("a-second-unchanged-run-still-notices-and-a-commit-in-that-repo-silences-it", () => {
  const s = defaultRoleScenario("again");
  expectOneDirty(repair(s), "repo-ignore: ", "git[\\\\/]ignore", s.dot);
  const second = repair(s);
  assert.ok(!second.some((l) => EXISTING.test(l)), `the block is unchanged this time:\n${second.join("\n")}`);
  expectOneDirty(second, "repo-ignore: ", "git[\\\\/]ignore", s.dot);
  F.git(["-C", s.dot, "commit", "-q", "--no-verify", "-am", "take the block"], s.dot);
  const third = repair(s);
  assert.deepEqual(third.filter((l) => IN_REPO.test(l)), [], `nothing once committed:\n${third.join("\n")}`);
});
caseEnd();

caseBegin("recorded-and-excludes-file-roles-notice", "hooks/lib/repo-ignore/global-layer.js");
test("the-recorded-target-inside-a-repo-is-noticed", () => {
  const s = scenario("rec");
  commitIn(s.dot, { "recorded.ignore": "user-line\n" });
  const dir = path.join(process.env.WORKFLOW_STATE_DIR, "global-ignore");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "excludes-target.txt"), `${path.join(s.dot, "recorded.ignore")}\n`);
  expectOneDirty(repair(s), "repo-ignore: ", "recorded\\.ignore", s.dot);
});

test("the-core-excludes-file-target-inside-a-repo-is-noticed", () => {
  const s = scenario("exc");
  commitIn(s.dot, { "excl.ignore": "user-line\n" });
  fs.writeFileSync(GLOBAL_CFG, `[core]\n\texcludesFile = ${path.join(s.dot, "excl.ignore").replace(/\\/g, "/")}\n`);
  const r = cli("bin/global-ignore-apply", [], s);
  assert.equal(r.rc, 0, r.err);
  expectOneDirty(outLines(r), "global-ignore-apply: excludesFile ", "excl\\.ignore", s.dot);
  assert.deepEqual(outLines(r).filter((l) => l.startsWith("global-ignore-apply: default ") && IN_REPO.test(l)), [],
    "the default file is outside any repo");
});

// threeRoles(name) — default (through the linked git/ dir), recorded and core.excludesFile targets,
// all three committed in the same dotfiles-role repo.
function threeRoles(name) {
  const s = scenario(name);
  commitIn(s.dot, { "git/ignore": "user-line\n", "recorded.ignore": "user-line\n", "excl.ignore": "user-line\n" });
  linkXdgGit(s);
  const dir = path.join(process.env.WORKFLOW_STATE_DIR, "global-ignore");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "excludes-target.txt"), `${path.join(s.dot, "recorded.ignore")}\n`);
  fs.writeFileSync(GLOBAL_CFG, `[core]\n\texcludesFile = ${path.join(s.dot, "excl.ignore").replace(/\\/g, "/")}\n`);
  return s;
}

test("three-targets-in-one-repo-each-get-their-own-notice-line-from-repair", () => {
  const s = threeRoles("three-rep");
  const lines = repair(s);
  assert.equal(lines.filter((l) => EXISTING.test(l)).length, 3, `fixture: all three were written:\n${lines.join("\n")}`);
  expectOneDirty(lines, "repo-ignore: ", "git[\\\\/]ignore", s.dot);
  expectOneDirty(lines, "repo-ignore: ", "recorded\\.ignore", s.dot);
  expectOneDirty(lines, "repo-ignore: ", "excl\\.ignore", s.dot);
  assert.equal(lines.filter((l) => IN_REPO.test(l)).length, 3, `one line per file, no more:\n${lines.join("\n")}`);
});

test("three-targets-in-one-repo-each-get-their-own-role-line-from-global-ignore-apply", () => {
  const s = threeRoles("three-gia");
  const r = cli("bin/global-ignore-apply", [], s);
  assert.equal(r.rc, 0, r.err);
  expectOneDirty(outLines(r), "global-ignore-apply: default ", "git[\\\\/]ignore", s.dot);
  expectOneDirty(outLines(r), "global-ignore-apply: recorded ", "recorded\\.ignore", s.dot);
  expectOneDirty(outLines(r), "global-ignore-apply: excludesFile ", "excl\\.ignore", s.dot);
});
caseEnd();

// One undetermined notice from a caller: <prefix><path> lies in the repo at <root>; it may need ...
function expectOneUndetermined(lines, prefix, root) {
  const re = new RegExp(`^${esc(prefix)}(.+) lies in the repo at (.+); it may need a commit there \\(tracked state not confirmed: (.+)\\)$`);
  const hits = lines.filter((l) => re.test(l));
  assert.equal(hits.length, 1, `one undetermined notice ${re}:\n${lines.join("\n")}`);
  const m = re.exec(hits[0]);
  assert.ok(F.samePath(m[2], root), `names the repo ${root}: ${hits[0]}`);
  assert.ok(/ignore$/.test(m[1]), `names the file: ${hits[0]}`);
  assert.deepEqual(lines.filter((l) => / differs from HEAD /.test(l)), [], "no dirty claim it could not confirm");
}

caseBegin("callers-say-undetermined-when-git-times-out-or-fails", "hooks/session-start/repo-ignore-repair.js");
test("session-start-repair-with-no-time-left-says-the-state-was-not-confirmed", () => {
  const s = defaultRoleScenario("late");
  const spent = createDeadline({ hookTimeoutMs: 5000, uptimeSec: () => 60 });
  assert.equal(spent.sliceMs(800), 0, "fixture: no git slice is left");
  const lines = F.need(REPAIR, "runRepoIgnoreRepair")({ cwd: s.work, deadline: spent });
  assert.ok(lines.some((l) => EXISTING.test(l)), `the file work still ran:\n${lines.join("\n")}`);
  expectOneUndetermined(lines, "repo-ignore: ", s.dot);
});

test("global-ignore-apply-says-undetermined-when-git-status-fails-and-keeps-rc-0", () => {
  const s = defaultRoleScenario("gitfail");
  fs.writeFileSync(path.join(s.dot, ".git", "index"), "not an index\n");
  const probe = require("node:child_process").spawnSync("git", ["-C", s.dot, "status", "--porcelain=v2"], { encoding: "utf8", timeout: 30000 });
  assert.notEqual(probe.status, 0, "fixture: git status fails in that repo");
  const r = cli("bin/global-ignore-apply", [], s);
  assert.equal(r.rc, 0, `the notice does not change the exit code\n${r.err}`);
  expectOneUndetermined(outLines(r), "global-ignore-apply: default ", s.dot);
});
caseEnd();

caseBegin("no-notice-outside-a-repo-untracked-or-ignored", "hooks/lib/repo-ignore/tracked-target.js");
test("a-target-outside-any-repo-says-nothing", () => {
  const s = scenario("out");
  const lines = repair(s);
  assert.ok(lines.some((l) => EXISTING.test(l)), "fixture: the block was written");
  assert.deepEqual(lines.filter((l) => IN_REPO.test(l)), [], lines.join("\n"));
});

test("an-untracked-file-in-a-repo-says-nothing", () => {
  const s = scenario("untr");
  fs.mkdirSync(path.join(s.dot, "git"), { recursive: true });
  linkXdgGit(s);
  const lines = repair(s);
  assert.ok(lines.some((l) => EXISTING.test(l)), "fixture: the block was written");
  assert.deepEqual(lines.filter((l) => IN_REPO.test(l)), [], lines.join("\n"));
});

test("an-ignored-file-in-a-repo-says-nothing", () => {
  const s = scenario("ign");
  commitIn(s.dot, { ".gitignore": "git/ignore\n", "git/keep": "k\n" });
  linkXdgGit(s);
  const lines = repair(s);
  assert.ok(lines.some((l) => EXISTING.test(l)), "fixture: the block was written");
  assert.deepEqual(lines.filter((l) => IN_REPO.test(l)), [], lines.join("\n"));
});
caseEnd();

caseBegin("zero-git-slice-is-undetermined", "hooks/lib/repo-ignore/tracked-target.js");
test("with-no-time-for-git-the-notice-says-the-state-was-not-confirmed", () => {
  const s = defaultRoleScenario("undet");
  const trackedNotice = F.need(TRACKED, "trackedNotice");
  const { applyGlobalLayer } = require(F.rel("hooks/lib/repo-ignore/global-layer.js"));
  const g = applyGlobalLayer({ deadline: roomy(), trackedCapMs: 0 });
  const def = g.files.find((f) => f.role === "default");
  assert.ok(def, JSON.stringify(g.files));
  const text = trackedNotice(def);
  const m = /^(.+) lies in the repo at (.+); it may need a commit there \(tracked state not confirmed: (.+)\)$/.exec(String(text));
  assert.ok(m, `undetermined notice: ${text}`);
  assert.ok(F.samePath(m[2], s.dot), `names the repo: ${text}`);
  assert.ok(/ignore$/.test(m[1]), `names the file: ${text}`);
});

test("tracked-notice-is-null-for-clean-untracked-and-out-of-repo-entries", () => {
  const trackedNotice = F.need(TRACKED, "trackedNotice");
  const s = scenario("clean");
  commitIn(s.dot, { "git/ignore": "user-line\n" });
  linkXdgGit(s);
  repair(s);
  F.git(["-C", s.dot, "commit", "-q", "--no-verify", "-am", "take the block"], s.dot);
  const { applyGlobalLayer } = require(F.rel("hooks/lib/repo-ignore/global-layer.js"));
  const g = applyGlobalLayer({ deadline: roomy() });
  for (const f of g.files) assert.equal(trackedNotice(f), null, JSON.stringify(f));
});
caseEnd();
