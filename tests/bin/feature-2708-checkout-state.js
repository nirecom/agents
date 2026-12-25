"use strict";
// Tests: bin/sweep-issues/checkout-state.js
// Tags: TL2, bin, sweep-issues, checkout, ls-remote-stub, table-driven, scope:issue-specific
// #2708: checkCheckout decides whether a checkout is the current default branch of the target repo.
// One real fixture repo (plus one linked worktree); only `git ls-remote` is answered by a stub.
// TL3 gap (what this test does NOT catch):
// - the output of a real `git ls-remote --symref origin HEAD` against GitHub, and its real timeout.
// - the default io (bash PATH lookup of git); every case here injects io.run.

const { isolate, gitInit } = require("../lib/harness");
const assert = require("node:assert");
const { test, before, after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2708-checkout-")));
const EMPTY_CONFIG = path.join(TMP, "gitconfig");
fs.writeFileSync(EMPTY_CONFIG, "");
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete process.env[name];
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: EMPTY_CONFIG,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CEILING_DIRECTORIES: TMP,
  GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
});
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const TARGET = "bin/sweep-issues/checkout-state.js";
let mod = null;
let loadError = "";
try {
  mod = require(path.resolve(__dirname, "..", "..", TARGET));
} catch (err) {
  loadError = String(err.message).split("\n")[0];
}
function api(name) {
  if (mod === null) assert.fail(`cannot load ${TARGET}: ${loadError}`);
  assert.strictEqual(typeof mod[name], "function", `${TARGET} exports ${name}`);
  return mod[name];
}

const REPO_ID = "octo/demo";
const ORIGIN = "https://github.com/octo/demo.git";
const REPO = path.join(TMP, "repo");
const LINKED = path.join(TMP, "linked");
const PLAIN = path.join(TMP, "plain");
const NEWER = "f".repeat(40);
const sha = {};

function git(...args) {
  const done = spawnSync("git", ["-C", REPO, ...args], { encoding: "utf8" });
  assert.strictEqual(done.status, 0, `fixture git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
}
const write = (rel, text) => fs.writeFileSync(path.join(REPO, rel), text);

before(() => {
  fs.mkdirSync(PLAIN);
  gitInit(REPO);
  git("remote", "add", "origin", ORIGIN);
  for (const step of ["old", "tip"]) {
    write("tracked.txt", `${step}\n`);
    git("add", "tracked.txt");
    git("commit", "-q", "-m", step);
    sha[step] = git("rev-parse", "HEAD");
  }
  git("checkout", "-q", "-b", "side");
  write("tracked.txt", "side\n");
  git("commit", "-q", "-a", "-m", "side");
  sha.side = git("rev-parse", "HEAD");
  git("worktree", "add", "-q", "--detach", LINKED, sha.tip);
});

// Everything except ls-remote runs for real; a verb that would reach a remote is refused.
const REFUSED = ["fetch", "pull", "push", "clone"];
function makeIo(remote) {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    assert.strictEqual(cmd, "git", "only git is needed for this judgement");
    if (args.includes("ls-remote")) return { status: 0, stdout: "", stderr: "", error: undefined, signal: null, ...remote };
    if (args.some((a) => REFUSED.includes(a))) return { status: 1, stdout: "", stderr: "refused", error: undefined, signal: null };
    return spawnSync(cmd, args, { encoding: "utf8", cwd: opts.cwd, input: opts.input });
  };
  return { io: { run }, calls };
}
const answer = (head, branch = "main") => ({ stdout: `ref: refs/heads/${branch}\tHEAD\n${head}\tHEAD\n` });
const lsRemoteCalls = (calls) => calls.filter((c) => c.args.includes("ls-remote"));

// Puts the fixture into the state a case describes; every case starts from a clean checkout.
function arrange({ at = "tip", branch = "work", origin = ORIGIN, tracking = null, edit = null }) {
  git("reset", "-q", "--hard");
  git("clean", "-fdq");
  git("checkout", "-q", "-B", branch, sha[at]);
  git("config", "--replace-all", "remote.origin.url", origin);
  if (tracking) git("update-ref", "refs/remotes/origin/main", sha[tracking]);
  if (edit) edit();
}

const TIMEOUT = { status: null, stdout: "", signal: "SIGTERM", error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }) };
const dirtyEdit = () => write("tracked.txt", "edited\n");

// `remote` is a function because the commit ids exist only after before().
const cases = [
  { name: "HEAD equals the remote tip", remote: () => answer(sha.tip), want: { ok: true, reason: "", head: "tip", branch: "main" } },
  { name: "untracked file only still satisfies", edit: () => write("untracked.txt", "x\n"), remote: () => answer(sha.tip), want: { ok: true, reason: "", head: "tip", branch: "main" } },
  { name: "default branch is not main", remote: () => answer(sha.tip, "trunk"), want: { ok: true, reason: "", head: "tip", branch: "trunk" } },
  { name: "default branch name holds a slash", remote: () => answer(sha.tip, "release/next"), want: { ok: true, reason: "", head: "tip", branch: "release/next" } },
  { name: "origin in ssh form", origin: "git@github.com:octo/demo.git", remote: () => answer(sha.tip), want: { ok: true, reason: "", head: "tip", branch: "main" } },
  { name: "origin differs in letter case only", origin: "https://github.com/Octo/Demo.git", remote: () => answer(sha.tip), want: { ok: true, reason: "", head: "tip", branch: "main" } },
  { name: "stale local origin/main is ignored when the remote tip matches", tracking: "old", remote: () => answer(sha.tip), want: { ok: true, reason: "", head: "tip", branch: "main" } },
  { name: "local origin/main equals HEAD but the remote moved on", tracking: "tip", remote: () => answer(NEWER), want: { ok: false, reason: "head-mismatch", head: "newer", branch: "main" } },
  { name: "checkout is behind", at: "old", remote: () => answer(sha.tip), want: { ok: false, reason: "head-mismatch", head: "tip", branch: "main" } },
  { name: "commit exists on a branch only", at: "side", remote: () => answer(sha.tip), want: { ok: false, reason: "head-mismatch", head: "tip", branch: "main" } },
  { name: "unstaged edit", edit: dirtyEdit, remote: () => answer(sha.tip), want: { ok: false, reason: "dirty", head: "tip", branch: "main" } },
  { name: "staged edit", edit: () => { dirtyEdit(); git("add", "tracked.txt"); }, remote: () => answer(sha.tip), want: { ok: false, reason: "dirty", head: "tip", branch: "main" } },
  { name: "staged new file", edit: () => { write("added.txt", "x\n"); git("add", "added.txt"); }, remote: () => answer(sha.tip), want: { ok: false, reason: "dirty", head: "tip", branch: "main" } },
  { name: "deleted tracked file", edit: () => fs.rmSync(path.join(REPO, "tracked.txt")), remote: () => answer(sha.tip), want: { ok: false, reason: "dirty", head: "tip", branch: "main" } },
  { name: "ls-remote exits non-zero", remote: () => ({ status: 128, stderr: "fatal: unable to access" }), want: { ok: false, reason: "ls-remote-failed", head: null, branch: null } },
  { name: "ls-remote cannot be started", remote: () => ({ status: null, error: Object.assign(new Error("no git"), { code: "ENOENT" }) }), want: { ok: false, reason: "ls-remote-failed", head: null, branch: null } },
  { name: "ls-remote times out", remote: () => TIMEOUT, want: { ok: false, reason: "ls-remote-timeout", head: null, branch: null } },
  { name: "origin is another repo of the same owner", origin: "https://github.com/octo/other.git", remote: () => answer(sha.tip), want: { ok: false, reason: "origin-mismatch", head: null, branch: null } },
  { name: "origin has the same path on another host", origin: "https://gitlab.com/octo/demo.git", remote: () => answer(sha.tip), want: { ok: false, reason: "origin-mismatch", head: null, branch: null } },
  // Order: each case below breaks two or more conditions; the earliest one in the order is reported.
  { name: "order: origin before ls-remote, head and dirty", at: "old", origin: "https://github.com/octo/other.git", edit: dirtyEdit, remote: () => TIMEOUT, want: { ok: false, reason: "origin-mismatch", head: null, branch: null } },
  { name: "order: ls-remote failure before head and dirty", at: "old", edit: dirtyEdit, remote: () => ({ status: 128 }), want: { ok: false, reason: "ls-remote-failed", head: null, branch: null } },
  { name: "order: ls-remote timeout before head and dirty", at: "old", edit: dirtyEdit, remote: () => TIMEOUT, want: { ok: false, reason: "ls-remote-timeout", head: null, branch: null } },
  { name: "order: head before dirty", at: "old", edit: dirtyEdit, remote: () => answer(sha.tip), want: { ok: false, reason: "head-mismatch", head: "tip", branch: "main" } },
];

for (const { name, remote, want, ...state } of cases) {
  test(`checkCheckout: ${name}`, () => {
    const checkCheckout = api("checkCheckout");
    arrange(state);
    const { io } = makeIo(remote());
    const got = checkCheckout({ repoRoot: REPO, repo: REPO_ID }, io);
    const head = want.head === "newer" ? NEWER : want.head && sha[want.head];
    assert.deepStrictEqual({ ok: got.ok, reason: got.reason, head: got.head, branch: got.branch }, { ...want, head }, name);
  });
}

const notRepositories = [
  { name: "plain directory", dir: () => PLAIN },
  { name: "missing directory", dir: () => path.join(TMP, "missing") },
];
for (const { name, dir } of notRepositories) {
  test(`checkCheckout: not-a-repository comes first: ${name}`, () => {
    const { io } = makeIo(TIMEOUT);
    const got = api("checkCheckout")({ repoRoot: dir(), repo: REPO_ID }, io);
    assert.deepStrictEqual(
      { ok: got.ok, reason: got.reason, head: got.head, branch: got.branch },
      { ok: false, reason: "not-a-repository", head: null, branch: null }, name);
  });
}

test("checkCheckout: a checkout without origin is an origin-mismatch", () => {
  const checkCheckout = api("checkCheckout");
  arrange({});
  git("config", "--unset-all", "remote.origin.url");
  const got = checkCheckout({ repoRoot: REPO, repo: REPO_ID }, makeIo(answer(sha.tip)).io);
  assert.strictEqual(got.ok, false);
  assert.strictEqual(got.reason, "origin-mismatch");
});

test("checkCheckout: the target repo is compared without letter case", () => {
  const checkCheckout = api("checkCheckout");
  arrange({});
  const got = checkCheckout({ repoRoot: REPO, repo: "OCTO/Demo" }, makeIo(answer(sha.tip)).io);
  assert.strictEqual(got.ok, true, got.reason);
});

test("checkCheckout: a successful ls-remote without a head never counts as current", () => {
  const checkCheckout = api("checkCheckout");
  arrange({});
  for (const stdout of ["", "ref: refs/heads/main\tHEAD\n"]) {
    const got = checkCheckout({ repoRoot: REPO, repo: REPO_ID }, makeIo({ stdout }).io);
    assert.strictEqual(got.ok, false, JSON.stringify(stdout));
    assert.strictEqual(got.head, null, JSON.stringify(stdout));
  }
});

test("checkCheckout: a linked worktree is judged on its own HEAD and files", () => {
  const checkCheckout = api("checkCheckout");
  arrange({ at: "old", edit: dirtyEdit });
  const linked = checkCheckout({ repoRoot: LINKED, repo: REPO_ID }, makeIo(answer(sha.tip)).io);
  assert.deepStrictEqual({ ok: linked.ok, reason: linked.reason, head: linked.head }, { ok: true, reason: "", head: sha.tip });
  fs.writeFileSync(path.join(LINKED, "tracked.txt"), "edited\n");
  const edited = checkCheckout({ repoRoot: LINKED, repo: REPO_ID }, makeIo(answer(sha.tip)).io);
  assert.strictEqual(edited.reason, "dirty");
});

test("checkCheckout: repoRoot in POSIX drive form is accepted", () => {
  const checkCheckout = api("checkCheckout");
  arrange({});
  const posix = REPO.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, "/");
  const got = checkCheckout({ repoRoot: posix, repo: REPO_ID }, makeIo(answer(sha.tip)).io);
  assert.strictEqual(got.ok, true, got.reason);
});

test("checkCheckout: asks the remote once, for the symref of HEAD, with a 30 s limit", () => {
  const checkCheckout = api("checkCheckout");
  arrange({});
  const { io, calls } = makeIo(answer(sha.tip));
  assert.strictEqual(checkCheckout({ repoRoot: REPO, repo: REPO_ID }, io).ok, true);
  const asked = lsRemoteCalls(calls);
  assert.strictEqual(asked.length, 1);
  assert.deepStrictEqual(asked[0].args.slice(asked[0].args.indexOf("ls-remote")), ["ls-remote", "--symref", "origin", "HEAD"]);
  assert.strictEqual(asked[0].opts.timeoutMs, 30000);
});

test("checkCheckout: moves no ref and changes no file", () => {
  const checkCheckout = api("checkCheckout");
  arrange({ at: "old", tracking: "old", edit: dirtyEdit });
  const snapshot = () => [git("for-each-ref"), git("rev-parse", "HEAD"), git("symbolic-ref", "HEAD"), git("status", "--porcelain"), git("stash", "list")];
  const earlier = snapshot();
  const { io, calls } = makeIo(answer(NEWER));
  assert.strictEqual(checkCheckout({ repoRoot: REPO, repo: REPO_ID }, io).reason, "head-mismatch");
  assert.deepStrictEqual(snapshot(), earlier);
  assert.ok(!calls.some((c) => c.args.some((a) => REFUSED.includes(a))), "no fetch, pull, push or clone");
});

const REASONS = ["not-a-repository", "origin-mismatch", "ls-remote-failed", "ls-remote-timeout", "head-mismatch", "dirty"];
for (const reason of REASONS) {
  test(`describeCheckout: one or two lines for ${reason}`, () => {
    const text = api("describeCheckout")({ ok: false, reason, head: null, branch: null });
    assert.strictEqual(typeof text, "string", reason);
    const lines = text.trimEnd().split("\n");
    assert.ok(lines.length <= 2 && lines.every((l) => l.trim() !== ""), `${reason}: ${JSON.stringify(text)}`);
  });
}
