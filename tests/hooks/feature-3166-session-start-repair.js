"use strict";
// Tests: hooks/session-start-followup.js, hooks/session-start.js, hooks/session-start/repo-ignore-repair.js
// Tags: feature-3166, session-start, repair, deadline, fail-open, step-order, report, recheck, timeout, gitlink,gitignore, exclude, created-notice, corrupt-notice, output-shape, issue-3056, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: the SessionStart hook runs as a child process with a fixture payload; a real Claude
// Code session start (its own 5s hook timeout and payload) is not exercised.
//
// #3166: SessionStart repairs the ignore layers on every session: the cwd repo's exclude and the
// agents-managed block in the global ignore file. The file work runs even when no time is left for
// git, a stale block is announced in one line, and a throwing repair never fails the hook.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { contextOf } = require("../lib/hook-context");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166ss-");
const HOME = path.join(SB, "home");
const XDG = path.join(SB, "xdg");
const CONF = path.join(SB, "conf");
const TBASE = path.join(SB, "transcripts");
const GLOBAL_CFG = path.join(SB, "global.gitconfig");
const SYSTEM_CFG = path.join(SB, "system.gitconfig");
for (const d of [HOME, path.join(XDG, "git"), CONF, TBASE]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(GLOBAL_CFG, "");
fs.writeFileSync(SYSTEM_CFG, "");
const PINS = { HOME, USERPROFILE: HOME, XDG_CONFIG_HOME: XDG, AGENTS_MAIN_ROOT: CONF, GIT_CONFIG_GLOBAL: GLOBAL_CFG,
  GIT_CONFIG_SYSTEM: SYSTEM_CFG, CLAUDE_TRANSCRIPT_BASE_DIR: TBASE };
const SAVED = Object.fromEntries(Object.keys(PINS).concat("WORKTREE_BASE_DIR").map((k) => [k, process.env[k]]));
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

// #3380: the repair runs in the second of the two SessionStart hooks.
const HOOK = F.rel("hooks/session-start-followup.js");
const REPAIR = "hooks/session-start/repo-ignore-repair.js";
const DEFAULT_IGNORE = path.join(XDG, "git", "ignore");
const BEGIN = "# --- BEGIN agents-managed ---";
const END = "# --- END agents-managed ---";
const NOTICE = /^repo-ignore: re-applied agents-managed block to (.+)$/;
const { createDeadline } = require(F.rel("hooks/lib/hook-deadline.js"));

let n = 0;
const repo = (name) => F.makeRepo(path.join(SB, `${name}-${++n}`, "main"));
const excludeHas = (main, line) => {
  const f = path.join(main, ".git", "info", "exclude");
  return fs.existsSync(f) && fs.readFileSync(f, "utf8").split(/\r?\n/).some((l) => l.trim() === line);
};
const writeStale = () => fs.writeFileSync(DEFAULT_IGNORE, ["user-line", "", BEGIN, "stale-line", END, ""].join("\n"));
const blockIsCurrent = () => {
  const body = fs.readFileSync(DEFAULT_IGNORE, "utf8");
  return body.includes(".claude/worktrees/") && !body.includes("stale-line") && body.includes("user-line");
};

// runHook(argv, cwd, input) — one hook process with no inherited session id; returns {rc, out, err}.
function runHook(argv, cwd, input) {
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  return F.runNode(argv, { cwd, env, timeout: 60000, input });
}
// hook(cwd, preload) — one SessionStart run; returns rc, stderr and the additionalContext lines.
function hook(cwd, preload) {
  const argv = preload ? ["-r", preload, HOOK] : [HOOK];
  const r = runHook(argv, cwd, JSON.stringify({ session_id: `test-3166-${++n}`, cwd }));
  let nested;
  try { nested = JSON.parse(r.out).hookSpecificOutput?.additionalContext; } catch (_) { nested = null; }
  // The second hook may have nothing to say: "" is a valid context, null is a missing or misplaced one.
  const ctx = typeof nested === "string" ? contextOf(HOOK, "SessionStart", r.out) : null;
  return Object.assign(r, { ctx, lines: ctx === null ? [] : ctx.split("\n") });
}

function writePreload(name, body) {
  const p = path.join(SB, `${name}.js`);
  fs.writeFileSync(p, body);
  return p;
}

caseBegin("session-start-repairs-exclude-and-stale-block-with-one-notice", "hooks/session-start/repo-ignore-repair.js");
test("session-start-repairs-exclude-and-stale-block-with-one-notice", () => {
  const main = repo("child");
  writeStale();
  const r = hook(main);
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.ok(r.ctx !== null, `stdout is additionalContext JSON: ${r.out}`);
  assert.ok(excludeHas(main, ".claude/worktrees/"), "cwd repo exclude registered");
  assert.ok(blockIsCurrent(), "stale block re-applied, user line kept");
  const notices = r.lines.map((l) => NOTICE.exec(l)).filter(Boolean);
  assert.equal(notices.length, 1, `exactly one notice: ${JSON.stringify(r.lines.filter((l) => l.startsWith("repo-ignore")))}`);
  assert.ok(F.samePath(notices[0][1], DEFAULT_IGNORE), `notice names ${notices[0][1]}`);
  const again = hook(main);
  assert.ok(again.ctx !== null, `second run has a context: ${again.out}`);
  assert.equal(again.lines.filter((l) => NOTICE.test(l)).length, 0, "nothing changed -> no notice");
});
caseEnd();

caseBegin("file-repair-completes-when-no-time-is-left", "hooks/session-start-followup.js");
test("file-repair-completes-when-no-time-is-left", () => {
  const main = repo("late");
  writeStale();
  // Burn the hook's own 5s budget before it runs, so every slice is 0.
  const burn = writePreload("burn", "const end = Date.now() + 4500; while (Date.now() < end) {}\n");
  const r = hook(main, burn);
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.ok(excludeHas(main, ".claude/worktrees/"), "exclude written without a git slice");
  assert.ok(blockIsCurrent(), "default block applied without a git slice");
});
caseEnd();

caseBegin("throwing-repair-step-keeps-the-hook-successful", "hooks/session-start-followup.js");
test("throwing-repair-step-keeps-the-hook-successful", () => {
  const main = repo("throw");
  const marker = path.join(SB, `called-${n}`);
  const preload = writePreload("throwing", [
    "const Module = require('module');",
    "const orig = Module._load;",
    "Module._load = function (request, ...rest) {",
    "  const m = orig.call(this, request, ...rest);",
    "  if (!/repo-ignore-repair(\\.js)?$/.test(request)) return m;",
    "  return Object.assign({}, m, { runRepoIgnoreRepair() {",
    `    require('fs').writeFileSync(${JSON.stringify(marker)}, 'x');`,
    "    throw new Error('injected repair failure');",
    "  } });",
    "};",
    "",
  ].join("\n"));
  const r = hook(main, preload);
  assert.ok(fs.existsSync(marker), "session-start called runRepoIgnoreRepair");
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.ok(r.ctx !== null, `valid additionalContext JSON output: ${r.out}`);
});
caseEnd();

// A later step that never returns (the host kills the hook there): pm-inbox's pmInboxLines exits
// the process, so only the work done before it counts. The repair must already be finished.
caseBegin("repair-runs-before-a-later-step-that-kills-the-hook", "hooks/session-start-followup.js");
test("repair-runs-before-a-later-step-that-kills-the-hook", () => {
  const main = repo("order");
  writeStale();
  const marker = path.join(SB, `pm-inbox-reached-${n}`);
  const preload = writePreload("exit-at-pm-inbox", [
    "const Module = require('module');",
    "const orig = Module._load;",
    "Module._load = function (request, ...rest) {",
    "  if (!/session-start[\\\\/]pm-inbox(\\.js)?$/.test(request)) return orig.call(this, request, ...rest);",
    "  return { pmInboxLines() {",
    `    require('fs').writeFileSync(${JSON.stringify(marker)}, 'x');`,
    "    process.exit(0);",
    "  } };",
    "};",
    "",
  ].join("\n"));
  const r = hook(main, preload);
  assert.ok(fs.existsSync(marker), `fixture: session-start reached pmInboxLines: rc=${r.rc} err=${r.err}`);
  assert.ok(excludeHas(main, ".claude/worktrees/"), "exclude registered before pm-inbox ran");
  assert.ok(blockIsCurrent(), "stale global block re-applied before pm-inbox ran");
});
caseEnd();

caseBegin("zero-deadline-in-process-still-does-file-work","hooks/session-start/repo-ignore-repair.js");
test("zero-deadline-in-process-still-does-file-work", () => {
  const run = F.need(REPAIR, "runRepoIgnoreRepair");
  const main = repo("inproc");
  writeStale();
  let out;
  assert.doesNotThrow(() => {
    out = run({ cwd: main, deadline: createDeadline({ hookTimeoutMs: 0, uptimeSec: () => 0 }) });
  });
  assert.ok(Array.isArray(out), `returns lines: ${JSON.stringify(out)}`);
  assert.ok(excludeHas(main, ".claude/worktrees/"));
  assert.ok(blockIsCurrent());
});
caseEnd();

const SHA = "1234567890123456789012345678901234567890";
function repoWithLeakedGitlink(name) {
  const main = repo(name);
  fs.writeFileSync(path.join(main, ".git", "info", "exclude"), ".claude/worktrees/\n");
  F.git(["-C", main, "update-index", "--add", "--cacheinfo", `160000,${SHA},.claude/worktrees/leak`]);
  return main;
}
const indexHasLeak = (main) => F.git(["-C", main, "ls-files", "-s", "--", ".claude/worktrees/leak"]).trim() !== "";

caseBegin("repair-unstages-leaked-gitlink-with-time-left", "hooks/session-start/repo-ignore-repair.js");
test("repair-unstages-leaked-gitlink-with-time-left", () => {
  const run = F.need(REPAIR, "runRepoIgnoreRepair");
  const main = repoWithLeakedGitlink("leak");
  const out = run({ cwd: main, deadline: createDeadline({ hookTimeoutMs: 600000, uptimeSec: () => 0 }) });
  assert.ok(!indexHasLeak(main), "leaked gitlink removed");
  assert.ok(out.some((l) => /^repo-ignore: unstaged 1 leftover gitlink\(s\)$/.test(l)), JSON.stringify(out));
});
caseEnd();

caseBegin("unresolvable-main-removes-nothing", "hooks/session-start/repo-ignore-repair.js");
test("unresolvable-main-removes-nothing", () => {
  const run = F.need(REPAIR, "runRepoIgnoreRepair");
  const main = repoWithLeakedGitlink("bare");
  F.git(["-C", main, "config", "core.bare", "true"]);
  assert.doesNotThrow(() => run({ cwd: main, deadline: createDeadline({ hookTimeoutMs: 600000, uptimeSec: () => 0 }) }));
  F.git(["-C", main, "config", "core.bare", "false"]);
  assert.ok(indexHasLeak(main), "a common dir that is not an accepted main worktree is left alone");
});
caseEnd();

// repair(cwd) — one in-process run with a roomy deadline; returns the context lines.
const roomy = () => createDeadline({ hookTimeoutMs: 600000, uptimeSec: () => 0 });
const repair = (cwd) => F.need(REPAIR, "runRepoIgnoreRepair")({ cwd, deadline: roomy() });
// The words after the `repo-ignore:` prefix of every line that is not a block re-apply notice.
const reports = (out) => out.filter((l) => !NOTICE.test(l)).map((l) => l.replace(/^repo-ignore:\s*/, ""));
const isGit = (file) => /(^|[\\/])git(\.exe)?$/.test(String(file));

// withSpawn(answer, fn) — fn runs while answer(args, opts) may replace a git spawnSync (null = real git).
function withSpawn(answer, fn) {
  const cp = require("node:child_process");
  const orig = cp.spawnSync;
  cp.spawnSync = function (file, args, opts, ...rest) {
    const r = isGit(file) && Array.isArray(args) ? answer(args, opts || {}, orig) : null;
    return r || orig.call(this, file, args, opts, ...rest);
  };
  try {
    return fn();
  } finally {
    cp.spawnSync = orig;
  }
}
const ok = (stdout = "", status = 0) => ({ pid: 0, status, signal: null, stdout, stderr: "", output: [null, stdout, ""] });

caseBegin("index-lock-skip-is-reported-in-one-line", "hooks/session-start/repo-ignore-repair.js");
test("index-lock-skip-is-reported-in-one-line", () => {
  const main = repoWithLeakedGitlink("lockrep");
  fs.writeFileSync(path.join(main, ".git", "index.lock"), "");
  const out = repair(main);
  fs.rmSync(path.join(main, ".git", "index.lock"), { force: true });
  assert.ok(indexHasLeak(main), "nothing removed under the lock");
  assert.equal(reports(out).filter((l) => /lock/i.test(l)).length, 1, `one lock line: ${JSON.stringify(out)}`);
});
caseEnd();

caseBegin("committed-gitlink-count-is-reported-in-one-line", "hooks/session-start/repo-ignore-repair.js");
test("committed-gitlink-count-is-reported-in-one-line", () => {
  const main = repoWithLeakedGitlink("commitrep");
  F.git(["-C", main, "commit", "-q", "--no-verify", "-m", "commit the gitlink"]);
  const out = repair(main);
  assert.ok(indexHasLeak(main), "committed gitlink kept");
  const hit = reports(out).filter((l) => /commit/i.test(l));
  assert.equal(hit.length, 1, `one committed line: ${JSON.stringify(out)}`);
  assert.match(hit[0], /\b1\b/, `the line carries the count: ${hit[0]}`);
  assert.equal(hit[0], "kept 1 gitlink(s) under .claude/worktrees/ at paths HEAD has committed", "S6 wording");
});
caseEnd();

caseBegin("not-ignored-gitlink-is-reported-in-one-line", "hooks/session-start/repo-ignore-repair.js");
test("not-ignored-gitlink-is-reported-in-one-line", () => {
  // The root .gitignore negates the base and outranks info/exclude, so the gitlink stays unignored.
  const main = repo("unignrep");
  fs.writeFileSync(path.join(main, ".gitignore"), "!.claude/worktrees/\n");
  F.git(["-C", main, "update-index", "--add", "--cacheinfo", `160000,${SHA},.claude/worktrees/leak`]);
  process.env.WORKTREE_BASE_DIR = path.join(main, "wt").replace(/\\/g, "/");
  let out;
  try {
    out = repair(main);
  } finally {
    delete process.env.WORKTREE_BASE_DIR;
  }
  assert.ok(excludeHas(main, ".claude/worktrees/") && excludeHas(main, "/wt/"), "S4: default and /wt/ both registered");
  assert.ok(indexHasLeak(main), "an unignored gitlink is kept");
  assert.equal(reports(out).filter((l) => /ignor/i.test(l)).length, 1, `one not-ignored line: ${JSON.stringify(out)}`);
});
caseEnd();

caseBegin("relative-excludes-target-is-reported-in-one-line", "hooks/session-start/repo-ignore-repair.js");
test("relative-excludes-target-is-reported-in-one-line", () => {
  const main = repo("relrep");
  fs.writeFileSync(GLOBAL_CFG, "[core]\n\texcludesFile = rel-ignore\n");
  let out;
  try {
    out = repair(main);
  } finally {
    fs.writeFileSync(GLOBAL_CFG, "");
  }
  assert.equal(reports(out).filter((l) => /relative/i.test(l)).length, 1, `one relative line: ${JSON.stringify(out)}`);
});
caseEnd();

caseBegin("no-change-and-no-anomaly-prints-nothing", "hooks/session-start/repo-ignore-repair.js");
test("no-change-and-no-anomaly-prints-nothing", () => {
  const main = repo("quiet");
  repair(main);
  assert.deepEqual(repair(main), [], "a second run over a settled repo prints nothing");
});
caseEnd();

// S6 step 7: the removal "succeeds" but a re-check disagrees -> exactly one line says so.
caseBegin("failed-recheck-is-reported-in-one-line", "hooks/session-start/repo-ignore-repair.js");
test("failed-recheck-is-reported-in-one-line", () => {
  const checks = [
    // The re-check is the plain (index-aware) check-ignore; the pre-filter runs with --no-index.
    ["plain check-ignore says not ignored", (a) => (a.includes("check-ignore") && !a.includes("--no-index") ? ok("", 1) : null)],
    ["update-index left the entry", (a) => (a.includes("update-index") ? ok() : null)],
  ];
  for (const [label, answer] of checks) {
    const main = repoWithLeakedGitlink("recheck");
    const out = withSpawn(answer, () => repair(main));
    const hit = reports(out).filter((l) => /gitlink/i.test(l));
    assert.equal(hit.length, 1, `${label}: one gitlink line: ${JSON.stringify(out)}`);
    assert.match(hit[0], /verif|confirm|mismatch|still|remain|not ignored/i, `${label}: the line reports the mismatch: ${hit[0]}`);
  }
});
caseEnd();

// Every git call hangs until its timeout: the plan caps the resolve at 1.2s and the whole gitlink
// cleanup at 1.5s, whatever the hook deadline leaves, so the repair ends well inside both.
caseBegin("slow-git-is-cut-at-the-plan-caps", "hooks/session-start/repo-ignore-repair.js");
test("slow-git-is-cut-at-the-plan-caps", () => {
  const main = repoWithLeakedGitlink("slowgit");
  const seen = [];
  const hang = (args, opts, orig) => {
    seen.push({ sub: args.find((a) => !a.startsWith("-") && a !== main) || args[0], timeout: opts.timeout });
    return orig(process.execPath, ["-e", "setTimeout(() => {}, 4000)"], { timeout: opts.timeout === undefined ? 4000 : opts.timeout });
  };
  const t0 = Date.now();
  withSpawn(hang, () => repair(main));
  const ms = Date.now() - t0;
  assert.ok(seen.length > 0, "fixture: git was spawned");
  for (const s of seen) assert.ok(s.timeout !== undefined && s.timeout <= 1500, `git ${s.sub} capped: ${JSON.stringify(seen)}`);
  const cfg = seen.filter((s) => s.sub === "config");
  for (const s of cfg) assert.ok(s.timeout <= 1200, `the resolve is capped at 1.2s: ${JSON.stringify(cfg)}`);
  assert.ok(ms < 4000, `repair ended within the caps: ${ms}ms ${JSON.stringify(seen)}`);
  assert.ok(indexHasLeak(main), "a timed-out cleanup removes nothing");
});
caseEnd();

// GIT_DIR / GIT_WORK_TREE name another repo: the fs-only lookup answers null, so the repair takes
// the git path (ensureRepo allowGit: true, then cleanupGitlinks); both must act on the cwd repo.
caseBegin("repo-env-pointing-elsewhere-repairs-the-cwd-repo-only", "hooks/session-start/repo-ignore-repair.js");
test("repo-env-pointing-elsewhere-repairs-the-cwd-repo-only", () => {
  const main = repo("envcwd");
  const other = repo("envother");
  for (const r of [main, other]) F.git(["-C", r, "update-index", "--add", "--cacheinfo", `160000,${SHA},.claude/worktrees/leak`]);
  const otherExclude = path.join(other, ".git", "info", "exclude");
  const otherBefore = fs.existsSync(otherExclude) ? fs.readFileSync(otherExclude, "utf8") : null;
  const otherIndex = F.git(["-C", other, "ls-files", "-s"]);
  const byFs = F.need("hooks/lib/main-worktree.js", "mainWorktreeOfByFs");
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
  let fsAnswer;
  let out;
  try {
    process.env.GIT_DIR = path.join(other, ".git");
    process.env.GIT_WORK_TREE = other;
    fsAnswer = byFs(main);
    out = repair(main);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  assert.equal(fsAnswer, null, "fixture: the repo env forces the git path");
  assert.ok(excludeHas(main, ".claude/worktrees/"), `cwd repo exclude registered: ${JSON.stringify(out)}`);
  assert.ok(!indexHasLeak(main), `cwd repo leaked gitlink unstaged via git: ${JSON.stringify(out)}`);
  const otherAfter = fs.existsSync(otherExclude) ? fs.readFileSync(otherExclude, "utf8") : null;
  assert.equal(otherAfter, otherBefore, "the env-named repo's exclude is untouched");
  assert.equal(F.git(["-C", other, "ls-files", "-s"]), otherIndex, "the env-named repo's index is untouched");
});
caseEnd();

// S6 step 7: the removal ran, then the re-check ls-files timed out -> an unverified unstage line.
caseBegin("recheck-timeout-is-reported-as-unverified-unstage", "hooks/session-start/repo-ignore-repair.js");
test("recheck-timeout-is-reported-as-unverified-unstage", () => {
  const main = repoWithLeakedGitlink("recheckto");
  const timedOut = { pid: 0, status: null, signal: "SIGTERM", stdout: "", stderr: "", output: [null, "", ""],
    error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }) };
  let removedRan = false;
  const answer = (args) => {
    if (args.includes("update-index")) removedRan = true;
    return removedRan && args.includes("ls-files") ? timedOut : null;
  };
  const out = withSpawn(answer, () => repair(main));
  assert.ok(removedRan, "fixture: update-index ran");
  assert.ok(!indexHasLeak(main), "the gitlink is removed");
  const hit = out.filter((l) => /gitlink/i.test(l));
  assert.deepEqual(hit, ["repo-ignore: unstaged 1 leftover gitlink(s) (verification incomplete: re-check did not finish)"]);
});
caseEnd();

caseBegin("created-global-file-is-reported-at-session-start", "hooks/session-start/repo-ignore-repair.js");
test("created-global-file-is-reported-at-session-start", () => {
  const main = repo("created");
  fs.rmSync(DEFAULT_IGNORE, { force: true });
  const notices = repair(main).map((l) => NOTICE.exec(l)).filter(Boolean);
  assert.ok(fs.existsSync(DEFAULT_IGNORE) && blockIsCurrentOrNew(), "the default file is created with the block");
  assert.equal(notices.length, 1, `one notice for the created file: ${JSON.stringify(notices)}`);
  assert.ok(F.samePath(notices[0][1], DEFAULT_IGNORE), `notice names ${notices[0][1]}`);
  assert.equal(repair(main).filter((l) => NOTICE.test(l)).length, 0, "second run: no notice");
});
caseEnd();
function blockIsCurrentOrNew() {
  const body = fs.readFileSync(DEFAULT_IGNORE, "utf8");
  return body.includes(BEGIN) && body.includes(".claude/worktrees/") && body.includes(END);
}

// #3056: Claude Code hands the model only the nested SessionStart form; a top-level additionalContext is dropped silently.
const payload = (cwd, over) => JSON.stringify(Object.assign({ session_id: `test-3166-${++n}`, hook_event_name: "SessionStart", cwd }, over));
const SHAPE_ROWS = [
  ...["startup", "resume", "compact", "clear"].map((source) => [`source ${source}`, (cwd) => payload(cwd, { source })]),
  ["no session_id", (cwd) => payload(cwd, { session_id: undefined, source: "startup" })],
  ["malformed stdin", () => "NOT JSON"],
];
caseBegin("stdout-is-one-nested-session-start-context-object", "hooks/session-start.js");
for (const [rel, label, input] of ["hooks/session-start.js", "hooks/session-start-followup.js"].flatMap((h) => SHAPE_ROWS.map((row) => [h, ...row]))) {
  test(`stdout-is-one-nested-session-start-context-object: ${rel}: ${label}`, () => {
    const cwd = repo("shape");
    const r = runHook([F.rel(rel)], cwd, input(cwd));
    assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
    const out = JSON.parse(r.out);
    assert.ok(!Object.hasOwn(out, "additionalContext"), `no top-level additionalContext: ${r.out.slice(0, 200)}`);
    assert.equal(out.hookSpecificOutput?.hookEventName, "SessionStart");
    assert.equal(typeof out.hookSpecificOutput.additionalContext, "string");
    // Only the first hook always has something to say.
    if (rel === "hooks/session-start.js") assert.notEqual(out.hookSpecificOutput.additionalContext.trim(), "");
  });
}
caseEnd();

// Last case: it points the global core.excludesFile at a directory; finally restores the pins.
caseBegin("corrupt-and-unwritable-targets-are-reported-at-session-start", "hooks/session-start/repo-ignore-repair.js");
test("corrupt-and-unwritable-targets-are-reported-at-session-start", () => {
  const main = repo("corrupt");
  const corrupt = `${BEGIN}\nno-end\n`;
  fs.writeFileSync(DEFAULT_IGNORE, corrupt);
  const dirTarget = path.join(SB, "excludes-dir");
  fs.mkdirSync(dirTarget, { recursive: true });
  fs.writeFileSync(GLOBAL_CFG, `[core]\n\texcludesFile = ${dirTarget.replace(/\\/g, "/")}\n`);
  let out;
  try {
    out = repair(main);
  } finally {
    fs.writeFileSync(GLOBAL_CFG, "");
    fs.rmSync(path.join(process.env.WORKFLOW_STATE_DIR, "global-ignore"), { recursive: true, force: true });
  }
  const failed = out.filter((l) => /^repo-ignore: could not apply agents-managed block to /.test(l));
  assert.equal(failed.length, 2, `one line per file: ${JSON.stringify(out)}`);
  const of = (p) => failed.filter((l) => F.samePath(l.replace(/^repo-ignore: could not apply agents-managed block to /, "").replace(/ \(.*\)$/, ""), p));
  assert.equal(of(DEFAULT_IGNORE).length, 1, `default file named: ${JSON.stringify(failed)}`);
  assert.match(of(DEFAULT_IGNORE)[0], / \(corrupt: .+\)$/);
  assert.equal(of(dirTarget).length, 1, `directory target named: ${JSON.stringify(failed)}`);
  assert.match(of(dirTarget)[0], / \(error: .+\)$/);
  assert.equal(fs.readFileSync(DEFAULT_IGNORE, "utf8"), corrupt, "corrupt file left unchanged");
  assert.ok(fs.statSync(dirTarget).isDirectory() && fs.readdirSync(dirTarget).length === 0, "directory target unchanged");
});
caseEnd();
