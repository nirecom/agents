"use strict";
// Fixture of tests/hooks/feature-3166-precommit-gitlink.js and -merge.js (#3166). Holds no case
// markers. Each repo is a foreign repo routed to the 2507 commit template's copy of hooks/, with a
// non-GitHub origin (so the hook stops at repo-visibility and never scans a gitlink's oid as a
// blob) and no ignore layer at all: the worktree base is in no exclude file.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemplate, fwd } = require("../feature-2507-precommit-node/commit-template");

const REPO = path.join(__dirname, "..", "..", "..");
const PCD = path.join(REPO, "hooks", "pre-commit.d");
const CHECK = "checks/worktree-gitlink-unstage.js";
const WT = ".claude/worktrees/wt";
const SHA1 = "1111111111111111111111111111111111111111";
const SHA2 = "2222222222222222222222222222222222222222";
const GIT_DROP = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR",
  "CLAUDE_CODE_SESSION_ID"];

// pinHome(root) — HOME, USERPROFILE, XDG_CONFIG_HOME and both git config files point into <root>, so
// no ignore file or config of the developer applies; returns the function that puts them back.
function pinHome(root) {
  const home = path.join(root, "home");
  const xdg = path.join(root, "xdg");
  for (const d of [home, xdg]) fs.mkdirSync(d, { recursive: true });
  const globalCfg = path.join(root, "global.gitconfig");
  const systemCfg = path.join(root, "system.gitconfig");
  fs.writeFileSync(globalCfg, "");
  fs.writeFileSync(systemCfg, "");
  const pins = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: xdg, GIT_CONFIG_GLOBAL: globalCfg, GIT_CONFIG_SYSTEM: systemCfg };
  const saved = Object.fromEntries(Object.keys(pins).map((k) => [k, process.env[k]]));
  Object.assign(process.env, pins);
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of GIT_DROP) delete env[k];
  return { ...env, ...extra };
}

function makeGitlinkFixture(tmpRoot, gitInit) {
  const X = makeTemplate(tmpRoot, gitInit);
  let seq = 0;
  // quiet(dir, args) — a setup git call with no hook of any kind.
  const quiet = (dir, args, opts) => X.git(dir, ["-c", "core.hooksPath=/dev/null", ...args], opts);
  const repo = (name) => {
    const dir = X.foreign(name, X.T);
    quiet(dir, ["config", "core.autocrlf", "false"]);
    quiet(dir, ["remote", "add", "origin", "https://example.invalid/fixture.git"]);
    return dir;
  };
  // withWorktree(dir) — a live linked worktree at .claude/worktrees/wt, staged by `git add -A`.
  const withWorktree = (dir) => {
    seq += 1;
    quiet(dir, ["worktree", "add", "-q", "-b", `wt-${seq}`, WT]);
    quiet(dir, ["add", "-A"]);
    assert.strictEqual(indexMode(dir, WT), "160000", "fixture: the worktree is staged as a gitlink");
    return dir;
  };
  const cacheGitlink = (dir, p, sha = SHA1) => quiet(dir, ["update-index", "--add", "--cacheinfo", `160000,${sha},${p}`]);
  const commitQuiet = (dir, msg) => quiet(dir, ["commit", "-q", "--no-verify", "-m", msg]);
  const gitEnv = (dir, args, env) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", env: cleanEnv(env), timeout: 60000 });
  // indexMode(dir, p, env) — the stage-0 mode of <p> in the index (env may name GIT_INDEX_FILE), or null.
  const indexMode = (dir, p, env) => {
    const r = gitEnv(dir, ["ls-files", "-s", "--", p], env);
    const line = r.stdout.split(/\r?\n/).find((l) => l.endsWith(`\t${p}`));
    return line ? line.split(" ")[0] : null;
  };
  const headHas = (dir, p) => gitEnv(dir, ["ls-tree", "HEAD", "--", p]).stdout.trim() !== "";
  const headOid = (dir, p) => (gitEnv(dir, ["ls-tree", "HEAD", "--", p]).stdout.split(/\s+/)[2] || null);
  const head = (dir) => gitEnv(dir, ["rev-parse", "HEAD"]).stdout.trim();
  const parents = (dir) => gitEnv(dir, ["rev-list", "--parents", "-n", "1", "HEAD"]).stdout.trim().split(" ").length - 1;
  const commit = (dir, opts = {}) => X.commit(dir, { hookRepo: X.T, ...opts });
  // hooked(dir, args, env) — any git command through the template's hooks, with commit()'s env.
  const hooked = (dir, args, env = {}) => {
    const done = spawnSync("git", args, {
      cwd: dir, encoding: "utf8", timeout: 90000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      env: cleanEnv({ ENFORCE_WORKTREE: "off", AGENTS_MAIN_ROOT: fwd(X.T), GIT_EDITOR: "true",
        CLAUDE_TRANSCRIPT_BASE_DIR: X.tmp("transcripts"), ...env }),
    });
    const stderr = done.stderr || "";
    const markers = stderr.split(/\r?\n/).filter((l) => l.startsWith("pre-commit-section: ")).map((l) => l.slice(20));
    return { status: done.status, signal: done.signal, stdout: done.stdout || "", stderr, markers };
  };
  return { X, T: X.T, tmp: X.tmp, write: X.write, quiet, repo, withWorktree, cacheGitlink, commitQuiet, gitEnv, indexMode,
    headHas, headOid, head, parents, commit, hooked };
}

// The hook's own lines (no section marker) that name <p>.
const about = (r, p) => r.stderr.split(/\r?\n/).filter((l) => !l.startsWith("pre-commit-section: ") && l.includes(p));
const rmHint = (p) => `git rm --cached -q -- ${p}`;
const show = (r) => `status=${r.status} markers=${(r.markers || []).join(",")}\n${String(r.stderr).slice(-1500)}`;

// fresh(rel) — the pre-commit.d module at <rel>, loaded after dropping every cached pre-commit.d module.
function fresh(rel) {
  for (const key of Object.keys(require.cache)) if (key.startsWith(PCD)) delete require.cache[key];
  return require(path.join(PCD, rel));
}

// runCounted(dir, { cfgDir, failOn }) — the check alone over a real snapshot of <dir>; counts every
// support.git call the check makes (the snapshot's own reads are not counted). failOn names a git
// subcommand whose call answers as a failed git. -> { result, calls: [args...] }
async function runCounted(dir, { cfgDir = dir, failOn } = {}) {
  const env = cleanEnv();
  const snapshot = await fresh("snapshot.js").createSnapshot({ repoTop: dir, env });
  const check = fresh(CHECK);
  const support = require(path.join(PCD, "lib", "support.js"));
  const real = support.git;
  const calls = [];
  support.git = function counted(cwd, args, opts) {
    calls.push(args);
    if (failOn && Array.isArray(args) && args.includes(failOn)) return { ok: false, status: 128, stdout: "", stderr: "injected", error: null };
    return real.call(this, cwd, args, opts);
  };
  try {
    const context = { repoTop: dir, cfgDir, env, isTTY: false, isAgentsRepo: false, merge: { state: "not-merging" }, visibility: { kill() {} } };
    const files = await snapshot.files();
    const result = await check.run({ context, snapshot, files });
    return { result, calls };
  } finally {
    support.git = real;
  }
}

const texts = (result) => ((result && result.messages) || []).map((m) => String(m.text)).join("\n");

module.exports = { makeGitlinkFixture, pinHome, about, rmHint, show, runCounted, texts, WT, SHA1, SHA2 };
