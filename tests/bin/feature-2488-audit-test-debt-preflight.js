"use strict";
// Tests: bin/lib/audit-test-debt/preflight.js, bin/lib/audit-test-debt/cli.js
// Tags: TL2, scope:issue-specific, audit-test-debt, test-debt, preflight, bash-path, git-https-access, pwsh-not-required, full-generation
// #2488: preflight({git, access, env, spawn, platform}) -> {ok, lines} stops a nightly audit before it fetches: the
// AGENTS_BASH_PATH bash must run, the wrapped git must read access.expectedUrl (a same-length insteadOf beats it),
// and `git ls-remote -q origin HEAD` must reach origin; each failure names its exits. The lib cases inject git/spawn;
// the cli cases run bin/audit-test-debt on a fixture repo (file origin, no forge, no network).
// TL3 gap: a real forge login, a real HTTPS ls-remote and the scheduler's bash are not used here; the detail plan's
// Steps 9 and 10 check them on a real host.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
const { cli, DRY, paths } = require("./feature-2488-audit-test-debt/_cli");

const restore = isolate();
after(() => { restore(); S.cleanup(); });

const preflight = (o) => S.lib("preflight").preflight(o);
const GH_HTTPS = "https://github.com/o/r.git";
const GH_ACCESS = { mode: "forge-https", forge: "github", configArgs: ["-c", `url.${GH_HTTPS}.insteadOf=git@github.com:o/r.git`],
  expectedUrl: GH_HTTPS, reason: "" };
const AS_IS = { mode: "as-is", forge: null, configArgs: [], expectedUrl: null, reason: "unknown host" };

// fakeGit({url, pushUrl, lsRemote}) — answers `remote get-url origin` with url, `remote get-url --push origin` with
// pushUrl (default url), and ls-remote with status lsRemote.
function fakeGit({ url = GH_HTTPS, pushUrl = url, lsRemote = 0 } = {}) {
  const calls = [];
  const fn = (args) => {
    calls.push(args.slice());
    if (args.includes("get-url")) return { status: 0, stdout: `${args.includes("--push") ? pushUrl : url}\n`, stderr: "" };
    if (args.includes("ls-remote")) return lsRemote === 0 ? { status: 0, stdout: "abc\tHEAD\n", stderr: "" }
      : { status: lsRemote, stdout: "", stderr: "fatal: could not read from remote repository" };
    return { status: 0, stdout: "", stderr: "" };
  };
  fn.calls = calls;
  fn.lsRemoted = () => calls.some((a) => a.includes("ls-remote"));
  return fn;
}
// spawnRec(status, uname) — a bash probe that exits <status> and, on 0, prints <uname> for `uname -s`.
function spawnRec(status, uname = "Linux") {
  const calls = [];
  const fn = (cmd, args) => { calls.push([cmd].concat(args || [])); return { status, stdout: status === 0 ? `${uname}\n` : "", stderr: "" }; };
  fn.calls = calls;
  return fn;
}
const text = (r) => (r.lines || []).join("\n");

caseBegin("preflight-failing-bash-names-nightly-jobs-bash", "bin/lib/audit-test-debt/preflight.js");
test("preflight: an AGENTS_BASH_PATH bash that exits 1 fails before ls-remote and names NIGHTLY_JOBS_BASH", () => {
  const git = fakeGit();
  const spawn = spawnRec(1);
  const r = preflight({ git, access: GH_ACCESS, env: { AGENTS_BASH_PATH: process.execPath }, spawn, platform: "linux" });
  assert.equal(r.ok, false, text(r));
  assert.ok(spawn.calls.length >= 1, "the bash was probed");
  assert.match(text(r), /NIGHTLY_JOBS_BASH/);
  assert.equal(git.lsRemoted(), false, "no ls-remote after a failed bash check");
});
caseEnd();

caseBegin("preflight-rival-insteadof-fails-before-ls-remote", "bin/lib/audit-test-debt/preflight.js");
test("preflight: a wrapped git URL other than expectedUrl fails before ls-remote, naming insteadOf and the off switch", () => {
  const git = fakeGit({ url: "ssh://git@rival.example/o/r.git" });
  const r = preflight({ git, access: GH_ACCESS, env: {}, spawn: spawnRec(0), platform: "linux" });
  assert.equal(r.ok, false, text(r));
  assert.match(text(r), /insteadOf/i);
  assert.match(text(r), /AUDIT_TEST_DEBT_FORGE_HTTPS=off/);
  assert.equal(git.lsRemoted(), false, "the URL check comes before ls-remote");
});
test("preflight: a push URL rewritten by a rival insteadOf (fetch URL as expected) also fails before ls-remote", () => {
  const git = fakeGit({ url: GH_HTTPS, pushUrl: "ssh://git@rival.example/o/r.git" });
  const r = preflight({ git, access: GH_ACCESS, env: {}, spawn: spawnRec(0), platform: "linux" });
  assert.equal(r.ok, false, text(r));
  assert.match(text(r), /insteadOf/i);
  assert.match(text(r), /AUDIT_TEST_DEBT_FORGE_HTTPS=off/);
  assert.equal(git.lsRemoted(), false, "the push URL check comes before ls-remote");
});
caseEnd();

caseBegin("preflight-push-all-must-be-expected-url-alone", "bin/lib/audit-test-debt/preflight.js");
const RIVAL = "ssh://git@rival.example/o/r.git";
for (const [label, pushUrl] of [
  ["two push URLs, both expectedUrl", `${GH_HTTPS}\n${GH_HTTPS}`],
  ["two push URLs, expectedUrl and another", `${GH_HTTPS}\n${RIVAL}`],
  ["one push URL other than expectedUrl", RIVAL],
]) {
  test(`preflight: \`remote get-url --push --all\` answering ${label} -> ok:false naming the push URL, no ls-remote`, () => {
    const git = fakeGit({ url: GH_HTTPS, pushUrl });
    const r = preflight({ git, access: GH_ACCESS, env: {}, spawn: spawnRec(0), platform: "linux" });
    assert.equal(r.ok, false, text(r));
    assert.match(text(r), /push URL/);
    assert.ok(git.calls.some((a) => a.includes("--push") && a.includes("--all")), JSON.stringify(git.calls));
    assert.equal(git.lsRemoted(), false, "the push URL check comes before ls-remote");
  });
}
caseEnd();

caseBegin("preflight-win32-bash-must-be-msys", "bin/lib/audit-test-debt/preflight.js");
test("preflight: on win32 an AGENTS_BASH_PATH bash whose uname says Linux (WSL) fails before ls-remote naming NIGHTLY_JOBS_BASH", () => {
  const git = fakeGit();
  const r = preflight({ git, access: GH_ACCESS, env: { AGENTS_BASH_PATH: process.execPath }, spawn: spawnRec(0, "Linux"), platform: "win32" });
  assert.equal(r.ok, false, text(r));
  assert.match(text(r), /NIGHTLY_JOBS_BASH/);
  assert.equal(git.lsRemoted(), false, "no ls-remote after a refused bash");
});
test("preflight: on win32 an AGENTS_BASH_PATH bash whose uname says MINGW64_NT-10.0 passes", () => {
  const r = preflight({ git: fakeGit(), access: GH_ACCESS, env: { AGENTS_BASH_PATH: process.execPath }, spawn: spawnRec(0, "MINGW64_NT-10.0"),
    platform: "win32" });
  assert.equal(r.ok, true, text(r));
});
caseEnd();

caseBegin("preflight-unreachable-origin-names-the-exits", "bin/lib/audit-test-debt/preflight.js");
for (const [forge, login] of [["github", /gh auth login/], ["gitlab", /glab auth login/]]) {
  test(`preflight: a ${forge} origin ls-remote cannot reach fails, naming ${login.source} and the off switch`, () => {
    const url = forge === "github" ? GH_HTTPS : "https://gitlab.com/g/p.git";
    const git = fakeGit({ url, lsRemote: 128 });
    const r = preflight({ git, access: Object.assign({}, GH_ACCESS, { forge, expectedUrl: url }), env: {}, spawn: spawnRec(0), platform: "linux" });
    assert.equal(r.ok, false, text(r));
    assert.ok(git.lsRemoted(), "ls-remote ran");
    assert.match(text(r), login);
    assert.match(text(r), /AUDIT_TEST_DEBT_FORGE_HTTPS=off/);
  });
}
test("preflight: an as-is origin ls-remote cannot reach fails and says it passes through to ssh-agent", () => {
  const git = fakeGit({ url: "git@example.org:a/b.git", lsRemote: 128 });
  const r = preflight({ git, access: AS_IS, env: {}, spawn: spawnRec(0), platform: "linux" });
  assert.equal(r.ok, false, text(r));
  assert.match(text(r), /ssh-agent/);
});
caseEnd();

caseBegin("preflight-passes-when-everything-answers", "bin/lib/audit-test-debt/preflight.js");
test("preflight: no AGENTS_BASH_PATH, the expected URL and a reachable origin pass without probing a bash", () => {
  const git = fakeGit();
  const spawn = spawnRec(0);
  const r = preflight({ git, access: GH_ACCESS, env: {}, spawn, platform: "linux" });
  assert.equal(r.ok, true, text(r));
  assert.ok(git.lsRemoted(), "ls-remote ran");
  assert.equal(spawn.calls.length, 0, "no bash is probed without AGENTS_BASH_PATH");
});
test("preflight: a working AGENTS_BASH_PATH bash and an as-is reachable origin pass", () => {
  const r = preflight({ git: fakeGit({ url: "git@example.org:a/b.git" }), access: AS_IS, env: { AGENTS_BASH_PATH: process.execPath },
    spawn: spawnRec(0), platform: "linux" });
  assert.equal(r.ok, true, text(r));
});
caseEnd();

// cliRun(f, extraEnv) — bin/audit-test-debt --dry-run with extraEnv laid over the CLI env (AGENTS_BASH_PATH /
// NIGHTLY_JOBS_BASH removed first, so only what a case sets applies).
function cliRun(f, extraEnv) {
  const saved = {};
  for (const k of ["AGENTS_BASH_PATH", "NIGHTLY_JOBS_BASH"].concat(Object.keys(extraEnv))) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, extraEnv);
  try {
    return cli(f, DRY);
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

caseBegin("cli-preflight-failure-exits-1-before-fetch", "bin/lib/audit-test-debt/cli.js");
test("cli: an AGENTS_BASH_PATH that does not exist exits 1 naming NIGHTLY_JOBS_BASH, and no checkout is made", () => {
  const f = S.auditedRepo();
  const r = cliRun(f, { AGENTS_BASH_PATH: path.join(f.home, "no-such-bash") });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /NIGHTLY_JOBS_BASH/);
  assert.equal(fs.existsSync(paths(f).checkout), false, "the state checkout is not created");
});
test("cli: an unreachable file origin exits 1 with the preflight's ssh-agent pass-through note, and no checkout is made", () => {
  const f = S.auditedRepo();
  S.sh(f.repo, "remote", "set-url", "origin", path.join(f.home, "no-such-origin.git"));
  const r = cliRun(f, {});
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /ssh-agent/);
  assert.equal(fs.existsSync(paths(f).checkout), false, "the state checkout is not created");
});
caseEnd();

// #3291 D11: --full is parsed, listed in USAGE, and never skips (a complete marker for origin's HEAD is ignored).
caseBegin("cli-full-option-parsed-and-never-skips", "bin/lib/audit-test-debt/cli.js");
test("cli: parseArgs reads --full (default false) next to --dry-run and --force", () => {
  const { parseArgs } = S.lib("cli");
  assert.equal(parseArgs(["--node", "local"]).full, false);
  const o = parseArgs(["--node", "local", "--full", "--dry-run"]);
  assert.equal(o.full, true);
  assert.equal(o.dryRun, true);
  assert.equal(o.force, false, "--full does not turn on --force");
});
test("cli: the usage line names --full", () => {
  const f = S.auditedRepo();
  const r = cli(f, ["--no-such-option"]);
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /\[--full\]/);
});
test("cli: --full audits although origin's HEAD carries a complete marker", () => {
  const f = S.auditedRepo();
  const head = S.sh(f.repo, "rev-parse", "origin/main");
  S.sh(f.repo, "checkout", "-q", "-b", "audit-test-debt/local");
  S.sh(f.repo, "commit", "-q", "--allow-empty", "-m", `marker\n\nAudit-Head: ${head}\nAudit-Complete: yes\nAudit-Not-Run: 0`);
  S.sh(f.repo, "push", "-q", "origin", "audit-test-debt/local");
  S.sh(f.repo, "checkout", "-q", "main");
  const r = cli(f, DRY.concat(["--full"]));
  assert.ok(!r.out.includes(`already audited ${S.short(head)}`), r.out);
  assert.ok(fs.existsSync(paths(f).checkout), `the --full run made its checkout: ${r.out}`);
});
caseEnd();
