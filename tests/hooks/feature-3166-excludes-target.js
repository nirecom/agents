"use strict";
// Tests: hooks/lib/repo-ignore/excludes-target.js, hooks/lib/repo-ignore/global-layer.js, bin/global-ignore-apply
// Tags: feature-3166, gitignore, core-excludesfile, global-layer, config-scope, fail-open, record, unset, default-parent, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: git reads only fixture GIT_CONFIG_GLOBAL / GIT_CONFIG_SYSTEM files and a temp HOME /
// XDG_CONFIG_HOME; the developer's real git config and ~/.config/git/ignore are never read or written.
//
// #3166: the global layer applies the managed block to the default ignore file, then to the
// recorded core.excludesFile target, then resolves the target again outside any repo (only
// system/global scope counts) and records it. File work happens before any git spawn.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166et-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const ET = "hooks/lib/repo-ignore/excludes-target.js";
const GL = "hooks/lib/repo-ignore/global-layer.js";
const CLI = F.rel("bin/global-ignore-apply");
const MARK = "# --- BEGIN agents-managed ---";
const fwd = (p) => p.replace(/\\/g, "/");
const { createDeadline } = require(F.rel("hooks/lib/hook-deadline.js"));
const SYSTEM_CFG = path.join(SB, "system.gitconfig");
fs.writeFileSync(SYSTEM_CFG, "");

const ENV_KEYS = ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0", "WORKFLOW_STATE_DIR", "PATH", "WORKTREE_BASE_DIR"];

// fixture(name) — a home, an XDG dir with git/, a state root and an empty global config.
let n = 0;
function fixture(name) {
  const root = path.join(SB, `${name}-${++n}`);
  const fx = { root, home: path.join(root, "home"), xdg: path.join(root, "xdg"), state: path.join(root, "state"),
    globalCfg: path.join(root, "global.gitconfig") };
  for (const d of [fx.home, path.join(fx.xdg, "git"), fx.state]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(fx.globalCfg, "");
  fx.defaultFile = path.join(fx.xdg, "git", "ignore");
  fx.record = path.join(fx.state, "global-ignore", "excludes-target.txt");
  fx.setTarget = (value) => fs.writeFileSync(fx.globalCfg, `[core]\n\texcludesFile = ${fwd(value)}\n`);
  return fx;
}

function withEnv(vars, fn) {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const k of ENV_KEYS) if (k in vars) {
      if (vars[k] === undefined) delete process.env[k];
      else process.env[k] = vars[k];
    }
    return fn();
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const fxEnv = (fx, extra = {}) => Object.assign({
  HOME: fx.home, USERPROFILE: fx.home, XDG_CONFIG_HOME: fx.xdg, GIT_CONFIG_GLOBAL: fx.globalCfg,
  GIT_CONFIG_SYSTEM: SYSTEM_CFG, GIT_CONFIG_PARAMETERS: undefined, GIT_CONFIG_COUNT: undefined,
  WORKFLOW_STATE_DIR: fx.state, WORKTREE_BASE_DIR: undefined,
}, extra);

function layer(fx, { gitSliceMs = 10000, env = {} } = {}) {
  const applyGlobalLayer = F.need(GL, "applyGlobalLayer");
  const deadline = createDeadline({ hookTimeoutMs: 600000, uptimeSec: () => 0 });
  return withEnv(fxEnv(fx, env), () => applyGlobalLayer({ deadline, gitSliceMs }));
}

const hasBlock = (f) => fs.existsSync(f) && fs.statSync(f).isFile() && fs.readFileSync(f, "utf8").includes(MARK);
const recorded = (fx) => (fs.existsSync(fx.record) ? fs.readFileSync(fx.record, "utf8").trim() : null);
const touch = (f, body = "user\n") => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
  return f;
};

caseBegin("tilde-value-expands-to-home", "hooks/lib/repo-ignore/excludes-target.js");
test("tilde-value-expands-to-home", () => {
  const fx = fixture("tilde");
  const target = touch(path.join(fx.home, "my-ignore"));
  fs.writeFileSync(fx.globalCfg, "[core]\n\texcludesFile = ~/my-ignore\n");
  layer(fx);
  assert.ok(hasBlock(fx.defaultFile), "default file applied");
  assert.ok(hasBlock(target), "~/my-ignore resolved under HOME and applied");
  assert.ok(F.samePath(recorded(fx), target), `record=${recorded(fx)}`);
});
caseEnd();

caseBegin("relative-value-is-not-applied", "hooks/lib/repo-ignore/excludes-target.js");
test("relative-value-is-not-applied", () => {
  const fx = fixture("rel");
  fs.writeFileSync(fx.globalCfg, "[core]\n\texcludesFile = rel-ignore\n");
  const r = layer(fx);
  assert.ok(hasBlock(fx.defaultFile), "default file applied");
  for (const dir of [path.join(fx.state, "global-ignore"), process.cwd(), fx.home]) {
    assert.ok(!fs.existsSync(path.join(dir, "rel-ignore")), `no rel-ignore created in ${dir}`);
  }
  assert.ok(!recorded(fx), `relative value not recorded: ${recorded(fx)}`);
  assert.match(JSON.stringify(r), /relative/, "the resolve result names the relative value");
});
caseEnd();

caseBegin("missing-target-created-only-when-parent-exists", "hooks/lib/repo-ignore/global-layer.js");
test("missing-target-created-only-when-parent-exists", () => {
  const fx = fixture("missing");
  const target = path.join(fx.root, "exists-dir", "ignore");
  fs.mkdirSync(path.dirname(target));
  fx.setTarget(target);
  layer(fx);
  assert.ok(hasBlock(target), "target created under its existing parent");
  const fx2 = fixture("noparent");
  const orphan = path.join(fx2.root, "no-such-dir", "ignore");
  fx2.setTarget(orphan);
  layer(fx2);
  assert.ok(!fs.existsSync(path.dirname(orphan)), "a missing parent is not created");
  assert.ok(hasBlock(fx2.defaultFile), "default file still applied");
});
caseEnd();

caseBegin("unwritable-target-does-not-stop-default-apply", "hooks/lib/repo-ignore/global-layer.js");
test("unwritable-target-does-not-stop-default-apply", () => {
  const fx = fixture("unwritable");
  const target = path.join(fx.root, "target-is-dir");
  fs.mkdirSync(target);
  fx.setTarget(target);
  assert.doesNotThrow(() => layer(fx));
  assert.ok(hasBlock(fx.defaultFile), "default file applied");
  assert.ok(fs.statSync(target).isDirectory(), "the directory is left as it was");
});
caseEnd();

caseBegin("includeif-gitdir-value-is-not-taken", "hooks/lib/repo-ignore/excludes-target.js");
test("includeif-gitdir-value-is-not-taken", () => {
  const fx = fixture("includeif");
  const target = touch(path.join(fx.root, "inc-target"));
  const inc = path.join(fx.root, "inc.gitconfig");
  fs.writeFileSync(inc, `[core]\n\texcludesFile = ${fwd(target)}\n`);
  fs.writeFileSync(fx.globalCfg, `[includeIf "gitdir:**"]\n\tpath = ${fwd(inc)}\n`);
  layer(fx);
  assert.ok(hasBlock(fx.defaultFile));
  assert.equal(fs.readFileSync(target, "utf8"), "user\n", "a repo-conditional value is not applied");
  assert.ok(!recorded(fx), `not recorded: ${recorded(fx)}`);
});
caseEnd();

caseBegin("command-scope-values-are-not-taken", "hooks/lib/repo-ignore/excludes-target.js");
test("command-scope-values-are-not-taken", () => {
  const fx = fixture("cmdscope");
  const viaParams = touch(path.join(fx.root, "params-target"));
  const viaCount = touch(path.join(fx.root, "count-target"));
  layer(fx, { env: { GIT_CONFIG_PARAMETERS: `'core.excludesFile=${fwd(viaParams)}'` } });
  layer(fx, { env: { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.excludesFile", GIT_CONFIG_VALUE_0: fwd(viaCount) } });
  assert.equal(fs.readFileSync(viaParams, "utf8"), "user\n", "GIT_CONFIG_PARAMETERS value not applied");
  assert.equal(fs.readFileSync(viaCount, "utf8"), "user\n", "GIT_CONFIG_COUNT value not applied");
  assert.ok(!recorded(fx), `not recorded: ${recorded(fx)}`);
});
caseEnd();

caseBegin("ancestor-repo-local-value-is-not-taken", "hooks/lib/repo-ignore/excludes-target.js");
test("ancestor-repo-local-value-is-not-taken", () => {
  const fx = fixture("ancestor");
  const repo = F.makeRepo(path.join(fx.root, "repo"));
  const target = touch(path.join(fx.root, "local-target"));
  F.git(["-C", repo, "config", "core.excludesFile", fwd(target)]);
  const state = path.join(repo, "state");
  fs.mkdirSync(state);
  layer(Object.assign(fx, { state, record: path.join(state, "global-ignore", "excludes-target.txt") }));
  assert.ok(hasBlock(fx.defaultFile));
  assert.equal(fs.readFileSync(target, "utf8"), "user\n", "the ancestor repo's local value is not applied");
  assert.ok(!recorded(fx), `not recorded: ${recorded(fx)}`);
});
caseEnd();

caseBegin("recorded-target-applied-even-when-git-fails", "hooks/lib/repo-ignore/global-layer.js");
test("recorded-target-applied-even-when-git-fails", () => {
  const fx = fixture("record");
  const target = touch(path.join(fx.root, "recorded-target"));
  touch(fx.record, `${target}\n`);
  const emptyBin = path.join(fx.root, "empty-bin");
  fs.mkdirSync(emptyBin);
  assert.doesNotThrow(() => layer(fx, { env: { PATH: emptyBin } }));
  assert.ok(hasBlock(fx.defaultFile), "default file applied");
  assert.ok(hasBlock(target), "recorded target applied before (failed) resolve");
  assert.ok(F.samePath(recorded(fx), target), "a failed resolve keeps the record");
});
caseEnd();

caseBegin("missing-recorded-target-is-not-created", "hooks/lib/repo-ignore/global-layer.js");
test("missing-recorded-target-is-not-created", () => {
  const fx = fixture("recgone");
  const gone = path.join(fx.root, "gone-target");
  touch(fx.record, `${gone}\n`);
  layer(fx, { gitSliceMs: 0 });
  assert.ok(hasBlock(fx.defaultFile));
  assert.ok(!fs.existsSync(gone), "a recorded target that no longer exists is not created");
});
caseEnd();

caseBegin("changed-value-applies-new-target-and-updates-record", "hooks/lib/repo-ignore/global-layer.js");
test("changed-value-applies-new-target-and-updates-record", () => {
  const fx = fixture("change");
  const a = touch(path.join(fx.root, "a-ignore"));
  const b = touch(path.join(fx.root, "b-ignore"));
  fx.setTarget(a);
  layer(fx);
  assert.ok(hasBlock(a));
  assert.ok(F.samePath(recorded(fx), a));
  fx.setTarget(b);
  layer(fx);
  assert.ok(hasBlock(b), "new target applied");
  assert.ok(F.samePath(recorded(fx), b), `record updated: ${recorded(fx)}`);
});
caseEnd();

caseBegin("zero-git-slice-skips-resolve", "hooks/lib/repo-ignore/global-layer.js");
test("zero-git-slice-skips-resolve", () => {
  const fx = fixture("zeroslice");
  const target = touch(path.join(fx.root, "t-ignore"));
  fx.setTarget(target);
  const r = layer(fx, { gitSliceMs: 0 });
  assert.ok(hasBlock(fx.defaultFile), "file work still done");
  assert.equal(fs.readFileSync(target, "utf8"), "user\n", "no resolve, so the configured target is untouched");
  assert.match(JSON.stringify(r), /skipped/);
});
caseEnd();

caseBegin("default-path-follows-xdg-then-home", "hooks/lib/repo-ignore/excludes-target.js");
test("default-path-follows-xdg-then-home", () => {
  const fn = F.need(ET, "defaultGlobalIgnorePath");
  const xdg = path.join(SB, "xdg-abs");
  const home = path.join(SB, "home-abs");
  const at = (vars) => withEnv(vars, () => fn());
  assert.ok(F.samePath(at({ XDG_CONFIG_HOME: xdg, HOME: home }), path.join(xdg, "git", "ignore")), "absolute XDG wins");
  assert.ok(F.samePath(at({ XDG_CONFIG_HOME: "rel-xdg", HOME: home }), path.join(home, ".config", "git", "ignore")), "relative XDG ignored");
  assert.ok(F.samePath(at({ XDG_CONFIG_HOME: "", HOME: home }), path.join(home, ".config", "git", "ignore")), "empty XDG ignored");
  assert.ok(F.samePath(at({ XDG_CONFIG_HOME: undefined, HOME: undefined }), path.join(os.homedir(), ".config", "git", "ignore")),
    "no HOME falls back to os.homedir()");
});
caseEnd();

// cli(fx) — bin/global-ignore-apply as a child process with the fixture env.
function cli(fx) {
  if (!fs.existsSync(CLI)) throw new Error("NOT YET IMPLEMENTED: bin/global-ignore-apply does not exist");
  const env = Object.assign({}, process.env);
  for (const [k, v] of Object.entries(fxEnv(fx))) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return F.runNode([CLI], { cwd: fx.root, env });
}

caseBegin("cli-exits-1-on-corrupt-default-file", "bin/global-ignore-apply");
test("cli-exits-1-on-corrupt-default-file", () => {
  const fx = fixture("clicorrupt");
  touch(fx.defaultFile, `${MARK}\nno-end\n`);
  const r = cli(fx);
  assert.equal(r.rc, 1, `rc=${r.rc} out=${r.out} err=${r.err}`);
  assert.equal(fs.readFileSync(fx.defaultFile, "utf8"), `${MARK}\nno-end\n`, "corrupt file left as it was");
});
caseEnd();

caseBegin("cli-exits-1-on-default-file-error", "bin/global-ignore-apply");
test("cli-exits-1-on-default-file-error", () => {
  const fx = fixture("clierror");
  fs.mkdirSync(fx.defaultFile);
  const r = cli(fx);
  assert.equal(r.rc, 1, `rc=${r.rc} out=${r.out} err=${r.err}`);
});
caseEnd();

caseBegin("cli-target-only-failure-warns-and-exits-0", "bin/global-ignore-apply");
test("cli-target-only-failure-warns-and-exits-0", () => {
  const fx = fixture("clitarget");
  const target = path.join(fx.root, "target-dir");
  fs.mkdirSync(target);
  fx.setTarget(target);
  const r = cli(fx);
  assert.equal(r.rc, 0, `rc=${r.rc} out=${r.out} err=${r.err}`);
  assert.ok(hasBlock(fx.defaultFile));
  assert.ok((r.out + r.err).includes(fwd(target)) || (r.out + r.err).includes(target), `warning names the target: ${r.out}${r.err}`);
});
caseEnd();

caseBegin("cli-success-prints-a-line-per-file", "bin/global-ignore-apply");
test("cli-success-prints-a-line-per-file", () => {
  const fx = fixture("cliok");
  const target = touch(path.join(fx.root, "ok-target"));
  fx.setTarget(target);
  const r = cli(fx);
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.ok(hasBlock(fx.defaultFile) && hasBlock(target));
  const lines = r.out.split(/\r?\n/).filter(Boolean);
  assert.ok(lines.length >= 2, `one line per file: ${r.out}`);
});
caseEnd();

const recordedRaw = (fx) => (fs.existsSync(fx.record) ? fs.readFileSync(fx.record, "utf8") : null);

caseBegin("unset-value-empties-record-and-old-target-is-not-reapplied", "hooks/lib/repo-ignore/global-layer.js");
test("unset-value-empties-record-and-old-target-is-not-reapplied", () => {
  const fx = fixture("unset");
  const a = touch(path.join(fx.root, "a-ignore"));
  fx.setTarget(a);
  layer(fx);
  assert.ok(F.samePath(recorded(fx), a), `fixture: a recorded: ${recorded(fx)}`);
  fs.writeFileSync(fx.globalCfg, "");
  const r = layer(fx);
  assert.match(JSON.stringify(r.resolve), /none/, `unset resolves to no target: ${JSON.stringify(r.resolve)}`);
  assert.equal((recordedRaw(fx) || "x").trim(), "", `record emptied after the unset: ${JSON.stringify(recordedRaw(fx))}`);
  fs.writeFileSync(a, "user\n");
  layer(fx);
  assert.equal(fs.readFileSync(a, "utf8"), "user\n", "the old target is not re-applied on the next run");
});
caseEnd();

// stubGit(stdout, fn) — runs fn while every spawnSync of git answers `git config` with stdout, exit 0.
function stubGit(stdout, fn) {
  const cp = require("node:child_process");
  const orig = cp.spawnSync;
  cp.spawnSync = function (file, args, ...rest) {
    if (/(^|[\\/])git(\.exe)?$/.test(String(file)) && Array.isArray(args) && args.includes("config")) {
      return { pid: 0, status: 0, signal: null, stdout, stderr: "", output: [null, stdout, ""] };
    }
    return orig.call(this, file, args, ...rest);
  };
  try {
    return fn();
  } finally {
    cp.spawnSync = orig;
  }
}

caseBegin("non-system-global-scope-fails-and-keeps-record", "hooks/lib/repo-ignore/excludes-target.js");
test("non-system-global-scope-fails-and-keeps-record", () => {
  for (const scope of ["local", "worktree", "command"]) {
    const fx = fixture(`scope-${scope}`);
    const a = touch(path.join(fx.root, "a-ignore"));
    const other = touch(path.join(fx.root, "other-ignore"));
    touch(fx.record, `${a}\n`);
    const r = stubGit(`${scope}\t${fwd(other)}\n`, () => layer(fx));
    assert.match(JSON.stringify(r.resolve), /fail/, `${scope}: resolve fails: ${JSON.stringify(r.resolve)}`);
    assert.ok(F.samePath(recorded(fx), a), `${scope}: record kept: ${JSON.stringify(recordedRaw(fx))}`);
    assert.equal(fs.readFileSync(other, "utf8"), "user\n", `${scope}: the ${scope} value is not applied`);
  }
});
caseEnd();

caseBegin("dot-git-in-work-dir-fails-and-keeps-record", "hooks/lib/repo-ignore/excludes-target.js");
test("dot-git-in-work-dir-fails-and-keeps-record", () => {
  const fx = fixture("dotgit");
  const a = touch(path.join(fx.root, "a-ignore"));
  const b = touch(path.join(fx.root, "b-ignore"));
  touch(fx.record, `${a}\n`);
  fx.setTarget(b);
  fs.mkdirSync(path.join(fx.state, "global-ignore", ".git"), { recursive: true });
  const r = layer(fx);
  assert.match(JSON.stringify(r.resolve), /fail/, `a .git in the work dir fails the resolve: ${JSON.stringify(r.resolve)}`);
  assert.ok(F.samePath(recorded(fx), a), `record kept: ${JSON.stringify(recordedRaw(fx))}`);
  assert.equal(fs.readFileSync(b, "utf8"), "user\n", "the configured value is not applied");
  assert.ok(hasBlock(a), "the recorded target is still applied before the resolve");
});
caseEnd();

// The default file's parent is created by the global layer; the core.excludesFile target and the
// recorded target never get a parent created (see missing-target-created-only-when-parent-exists).
caseBegin("missing-default-parent-is-created-and-cli-exits-0", "bin/global-ignore-apply");
test("missing-default-parent-is-created-and-cli-exits-0", () => {
  const fx = fixture("defparent");
  fs.rmSync(path.dirname(fx.defaultFile), { recursive: true, force: true });
  const orphanTarget = path.join(fx.root, "no-target-dir", "ignore");
  const orphanRecord = path.join(fx.root, "no-record-dir", "ignore");
  fx.setTarget(orphanTarget);
  touch(fx.record, `${orphanRecord}\n`);
  assert.ok(!fs.existsSync(path.dirname(fx.defaultFile)), "fixture: the default parent is missing");
  const r = cli(fx);
  assert.equal(r.rc, 0, `rc=${r.rc} out=${r.out} err=${r.err}`);
  assert.ok(hasBlock(fx.defaultFile), "the default parent and the file with the block are created");
  assert.ok(!fs.existsSync(path.dirname(orphanTarget)), "the configured target's parent is not created");
  assert.ok(!fs.existsSync(path.dirname(orphanRecord)), "the recorded target's parent is not created");
});
caseEnd();

// Configured and recorded target are the same path and the file is gone: a run whose resolve
// succeeds recreates it (missing-recorded-target-is-not-created covers the skipped resolve).
caseBegin("same-configured-and-recorded-missing-target-recreated-on-resolve", "hooks/lib/repo-ignore/global-layer.js");
test("same-configured-and-recorded-missing-target-recreated-on-resolve", () => {
  const fx = fixture("samegone");
  const target = path.join(fx.root, "same-ignore");
  fx.setTarget(target);
  touch(fx.record, `${target}\n`);
  assert.ok(!fs.existsSync(target), "fixture: the target file is gone");
  const r = layer(fx);
  assert.ok(hasBlock(target), `the target is recreated with the block: ${JSON.stringify(r)}`);
  assert.ok(F.samePath(recorded(fx), target), `record kept: ${JSON.stringify(recordedRaw(fx))}`);
});
caseEnd();

// With core.excludesFile set git reads only that file, not the default one: the real git of the
// same fixture env must ignore the base and keep a plain worktree add out of `git add -A`.
caseBegin("configured-target-is-what-real-git-ignores-in-an-unregistered-repo", "hooks/lib/repo-ignore/global-layer.js");
test("configured-target-is-what-real-git-ignores-in-an-unregistered-repo", () => {
  const fx = fixture("realgit");
  const target = touch(path.join(fx.root, "conf-ignore"));
  fx.setTarget(target);
  const main = F.makeRepo(path.join(fx.root, "repo"));
  F.git(["-C", main, "config", "--unset", "core.excludesFile"]); // gitInit's local value would shadow the global one
  const excl = path.join(main, ".git", "info", "exclude");
  assert.ok(!fs.existsSync(excl) || !fs.readFileSync(excl, "utf8").includes(".claude/worktrees"), "fixture: repo exclude unregistered");
  layer(fx);
  withEnv(fxEnv(fx), () => {
    const ci = require("node:child_process").spawnSync("git", ["-C", main, "check-ignore", "-q", "--no-index", ".claude/worktrees/x"],
      { encoding: "utf8", timeout: 60000 });
    assert.equal(ci.status, 0, `real git ignores .claude/worktrees/x via the configured target: ${ci.stderr}`);
    F.git(["-C", main, "worktree", "add", "-q", "-b", "wt-x", path.join(main, ".claude", "worktrees", "x")]);
    F.git(["-C", main, "add", "-A"]);
    const staged = F.git(["-C", main, "ls-files", "-s"]).split(/\r?\n/).filter((l) => l.startsWith("160000"));
    assert.deepEqual(staged, [], "no gitlink staged by git add -A");
  });
});
caseEnd();

// The record is written through writeAtomic and keeps the file mode it already had.
caseBegin("record-file-mode-kept", "hooks/lib/repo-ignore/excludes-target.js");
test("record-file-mode-kept", { skip: process.platform === "win32" ? "POSIX mode bits are not kept by NTFS" : false }, () => {
  const fx = fixture("recmode");
  const a = touch(path.join(fx.root, "a-ignore"));
  fs.mkdirSync(path.dirname(fx.record), { recursive: true });
  fs.writeFileSync(fx.record, `${fwd(path.join(fx.root, "old-ignore"))}\n`);
  fs.chmodSync(fx.record, 0o600);
  fx.setTarget(a);
  layer(fx);
  assert.ok(F.samePath(recorded(fx), a), `record rewritten: ${recorded(fx)}`);
  assert.equal(fs.statSync(fx.record).mode & 0o777, 0o600);
});
caseEnd();
