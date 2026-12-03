"use strict";
// tests/hooks/feature-2488-forge-pull-request.js
// Tests: hooks/lib/forge/github-pr.js, hooks/lib/forge/gitlab-pr.js, hooks/lib/forge/github.js, hooks/lib/forge/gitlab.js, hooks/lib/forge/stub.js, hooks/lib/forge-router.js
// Tags: TL1, scope:issue-specific, forge, pull-request, test-debt
// #2488: codehost descriptors gain PR creation and the open-PR lookup used by bin/audit-test-debt.
// Interface: createPullRequest(repoDir, {branch, base, title, body}, opts) and openPullRequestForBranch(repoDir,
// branch, opts) -> {number, url} | null, never throwing; opts.spawnSync replaces every child process.
// TL3 gap: the real gh / glab binaries and a live GitHub or GitLab host are not observed (every forge spawn
// here is an injected recorder; only git runs for real, against a throwaway fixture repo).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");
const { spawnSync: realSpawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const ROOT = path.resolve(__dirname, "..", "..");
const mod = (rel) => require(path.join(ROOT, rel));

// Neutral environment: the global .env layer reads AGENTS_MAIN_ROOT/.env, so point it at an empty
// fixture; drop every GitLab host variable and the project dir so only what a case sets applies.
const ENV_KEYS = ["AGENTS_MAIN_ROOT", "CLAUDE_PROJECT_DIR", "GITLAB_HOSTNAME", "GITLAB_SSH_HOSTNAME"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const savedCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-pr-"));
const neutral = path.join(tmp, "neutral");
fs.mkdirSync(neutral);
fs.mkdirSync(path.join(tmp, "agents-stub"));
fs.writeFileSync(path.join(tmp, "agents-stub", ".env"), "");
process.env.AGENTS_MAIN_ROOT = path.join(tmp, "agents-stub");
for (const k of ENV_KEYS.slice(1)) delete process.env[k];
process.chdir(neutral);
after(() => {
  process.chdir(savedCwd);
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  fs.rmSync(tmp, { recursive: true, force: true });
  restore();
});

const argv = (c) => (c ? `${c.cmd} ${(c.args || []).join(" ")}` : "<none>");
const OPTS = (sp) => ({ timeoutMs: 3000, spawnSync: sp });
const base = (c) => path.basename(String(c.cmd)).replace(/\.exe$/i, "");
const NASTY = { title: 'audit: "pin" $(touch pwned) ; `x` && y', body: "line1\n$HOME | rm -rf /\n" };
function forgeRepo(label, url) {
  const dir = path.join(tmp, `pr-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const a of [["init", "-q"], ["config", "core.hooksPath", "/dev/null"], ["remote", "add", "origin", url]]) realSpawn("git", a, { cwd: dir });
  return dir;
}
// forgeSpawn(answer) -> recorder: git passes through to real git; gh / glab are answered by answer(cmd, args).
function forgeSpawn(answer) {
  const fn = (cmd, args, opts) => {
    const c = { cmd, args: args || [], opts: opts || {} };
    fn.calls.push(c);
    return base(c) === "git" ? realSpawn(cmd, args, Object.assign({ encoding: "utf8" }, opts)) : answer(base(c), c.args);
  };
  fn.calls = [];
  fn.forge = () => fn.calls.filter((c) => base(c) !== "git");
  return fn;
}
function noShell(sp) {
  for (const c of sp.calls) {
    assert.ok(!["bash", "sh", "cmd", "pwsh", "powershell"].includes(base(c)), `shell spawned: ${argv(c)}`);
    assert.ok(!c.args.includes("-c") || base(c) === "git", `-c in ${argv(c)}`);
    assert.notStrictEqual(c.opts.shell, true, `shell option in ${argv(c)}`);
  }
}
const REQ = { branch: "audit-test-debt/local", base: "main", title: NASTY.title, body: NASTY.body };
const hasArg = (c, key, v) => c.args.includes(v) || c.args.includes(`${key}=${v}`);
// Requests that miss a required value: each must answer null before any spawn.
const BAD_REQS = [["no request", null], ["empty branch", { ...REQ, branch: "" }], ["no base", { ...REQ, base: undefined }],
  ["non-string title", { ...REQ, title: 7 }]];

caseBegin("every-codehost-has-pr-create-and-open-lookup", "hooks/lib/forge-router.js");
test("PR1 every FORGE_DESCRIPTORS codehost and the stub codehost have both PR functions", () => {
  const { FORGE_DESCRIPTORS } = mod("hooks/lib/forge-router.js");
  const hosts = Object.entries(FORGE_DESCRIPTORS).filter(([, d]) => d.codehost).map(([t, d]) => [t, d.codehost]);
  for (const [t, h] of hosts.concat([["stub", mod("hooks/lib/forge/stub.js").codehostStub]])) {
    assert.strictEqual(typeof h.createPullRequest, "function", `${t}.createPullRequest`);
    assert.strictEqual(typeof h.openPullRequestForBranch, "function", `${t}.openPullRequestForBranch`);
  }
});
caseEnd();

caseBegin("github-pr-create-and-open-lookup", "hooks/lib/forge/github.js");
test("PR2 github createPullRequest: gh pr create, each value a separate arg, URL parsed", () => {
  const { codehostGithub } = mod("hooks/lib/forge/github.js");
  const repo = forgeRepo("gh-create", "https://github.com/o/r.git");
  const sp = forgeSpawn(() => ({ status: 0, stdout: "https://github.com/o/r/pull/42\n", stderr: "" }));
  const r = codehostGithub.createPullRequest(repo, REQ, OPTS(sp));
  const [c, extra] = sp.forge();
  assert.strictEqual(extra, undefined, sp.forge().map(argv).join(" | "));
  assert.deepStrictEqual([base(c), c.args[0], c.args[1]], ["gh", "pr", "create"]);
  for (const [flag, v] of [["--head", REQ.branch], ["--base", "main"], ["--title", NASTY.title], ["--body", NASTY.body]]) {
    assert.strictEqual(c.args[c.args.indexOf(flag) + 1], v, `${flag} in ${argv(c)}`);
  }
  noShell(sp);
  assert.deepStrictEqual(r, { number: 42, url: "https://github.com/o/r/pull/42" });
});
test("PR2 github openPullRequestForBranch: gh pr list --head <b> --state open; [] and a failure -> null", () => {
  const { codehostGithub } = mod("hooks/lib/forge/github.js");
  const repo = forgeRepo("gh-open", "https://github.com/o/r.git");
  const sp = forgeSpawn(() => ({ status: 0, stdout: JSON.stringify([{ number: 5, url: "https://github.com/o/r/pull/5" }]) }));
  assert.deepStrictEqual(codehostGithub.openPullRequestForBranch(repo, REQ.branch, OPTS(sp)), { number: 5, url: "https://github.com/o/r/pull/5" });
  const [c] = sp.forge();
  assert.deepStrictEqual([base(c), c.args[0], c.args[1]], ["gh", "pr", "list"]);
  assert.strictEqual(c.args[c.args.indexOf("--head") + 1], REQ.branch, argv(c));
  assert.strictEqual(c.args[c.args.indexOf("--state") + 1], "open", argv(c));
  noShell(sp);
  assert.strictEqual(codehostGithub.openPullRequestForBranch(repo, REQ.branch, OPTS(forgeSpawn(() => ({ status: 0, stdout: "[]" })))), null);
  assert.strictEqual(codehostGithub.openPullRequestForBranch(repo, REQ.branch, OPTS(forgeSpawn(() => ({ status: 1, stdout: "" })))), null);
  assert.strictEqual(codehostGithub.createPullRequest(repo, REQ, OPTS(forgeSpawn(() => ({ status: 1, stdout: "" })))), null);
});
caseEnd();

caseBegin("gitlab-mr-create-and-open-lookup", "hooks/lib/forge/gitlab.js");
test("PR3 gitlab createPullRequest: glab api merge_requests, -f key=value args, {iid, web_url} parsed", () => {
  const { codehostGitlab } = mod("hooks/lib/forge/gitlab.js");
  const repo = forgeRepo("gl-create", "https://gitlab.com/g/p.git");
  const sp = forgeSpawn(() => ({ status: 0, stdout: JSON.stringify({ iid: 7, web_url: "https://gitlab.com/g/p/-/merge_requests/7" }) }));
  const r = codehostGitlab.createPullRequest(repo, REQ, OPTS(sp));
  const [c, extra] = sp.forge();
  assert.strictEqual(extra, undefined, sp.forge().map(argv).join(" | "));
  assert.deepStrictEqual([base(c), c.args[0]], ["glab", "api"]);
  assert.ok(c.args.some((a) => /^projects\/g%2Fp\/merge_requests$/.test(a)), argv(c));
  for (const [k, v] of [["source_branch", REQ.branch], ["target_branch", "main"], ["title", NASTY.title], ["description", NASTY.body]]) {
    assert.ok(hasArg(c, k, v), `${k} in ${argv(c)}`);
  }
  noShell(sp);
  assert.deepStrictEqual(r, { number: 7, url: "https://gitlab.com/g/p/-/merge_requests/7" });
});
test("PR3 gitlab openPullRequestForBranch: state=opened and source_branch=<b>; [] and a failure -> null", () => {
  const { codehostGitlab } = mod("hooks/lib/forge/gitlab.js");
  const repo = forgeRepo("gl-open", "https://gitlab.com/g/p.git");
  const sp = forgeSpawn(() => ({ status: 0, stdout: JSON.stringify([{ iid: 3, web_url: "https://gitlab.com/g/p/-/merge_requests/3" }]) }));
  assert.deepStrictEqual(codehostGitlab.openPullRequestForBranch(repo, REQ.branch, OPTS(sp)), { number: 3, url: "https://gitlab.com/g/p/-/merge_requests/3" });
  const q = sp.forge().map(argv).join(" ");
  for (const re of [/^glab api /, /state=opened/, /source_branch=audit-test-debt(\/|%2F)local/]) assert.match(q, re);
  noShell(sp);
  assert.strictEqual(codehostGitlab.openPullRequestForBranch(repo, REQ.branch, OPTS(forgeSpawn(() => ({ status: 0, stdout: "[]" })))), null);
  assert.strictEqual(codehostGitlab.openPullRequestForBranch(repo, REQ.branch, OPTS(forgeSpawn(() => ({ status: 1, stdout: "" })))), null);
  assert.strictEqual(codehostGitlab.createPullRequest(repo, REQ, OPTS(forgeSpawn(() => ({ status: 1, stdout: "{}" })))), null);
});
caseEnd();

caseBegin("stub-codehost-pr-functions-answer-null-without-spawning", "hooks/lib/forge/stub.js");
test("PR4 stub createPullRequest and openPullRequestForBranch -> null, 0 spawns", () => {
  const { codehostStub } = mod("hooks/lib/forge/stub.js");
  const [repo, sp] = [forgeRepo("stub", "https://example.org/a/b.git"), forgeSpawn(() => ({ status: 0, stdout: "x" }))];
  assert.strictEqual(codehostStub.createPullRequest(repo, REQ, OPTS(sp)), null);
  assert.strictEqual(codehostStub.openPullRequestForBranch(repo, REQ.branch, OPTS(sp)), null);
  assert.strictEqual(sp.calls.length, 0);
});
caseEnd();

caseBegin("github-pr-module-rejects-bad-input-and-output", "hooks/lib/forge/github-pr.js");
test("PR5 github-pr: a request missing branch/base/title or an empty branch answers null with 0 spawns", () => {
  const G = mod("hooks/lib/forge/github-pr.js");
  for (const [label, req] of BAD_REQS) {
    const sp = forgeSpawn(() => ({ status: 0, stdout: "https://github.com/o/r/pull/1\n" }));
    assert.strictEqual(G.createPullRequest(neutral, req, OPTS(sp)), null, label);
    assert.strictEqual(sp.calls.length, 0, `${label}: spawned ${sp.calls.map(argv).join(" | ")}`);
  }
  for (const b of ["", null, 3]) {
    const sp = forgeSpawn(() => ({ status: 0, stdout: "[]" }));
    assert.strictEqual(G.openPullRequestForBranch(neutral, b, OPTS(sp)), null, String(b));
    assert.strictEqual(sp.calls.length, 0, String(b));
  }
});
test("PR5 github-pr: gh output without a /pull/<n> URL, a bad list item, bad JSON, or a spawn error -> null", () => {
  const G = mod("hooks/lib/forge/github-pr.js");
  const create = (answer) => G.createPullRequest(neutral, REQ, OPTS(forgeSpawn(answer)));
  const open = (answer) => G.openPullRequestForBranch(neutral, REQ.branch, OPTS(forgeSpawn(answer)));
  assert.strictEqual(create(() => ({ status: 0, stdout: "created\nhttps://github.com/o/r/issues/4\n" })), null);
  assert.strictEqual(create(() => ({ status: 0, stdout: "https://github.com/o/r/pull/0\n" })), null);
  assert.strictEqual(create(() => ({ error: new Error("spawn ENOENT"), status: null, stdout: "" })), null);
  assert.deepStrictEqual(create(() => ({ status: 0, stdout: "Creating...\nhttps://github.com/o/r/pull/9\n" })),
    { number: 9, url: "https://github.com/o/r/pull/9" }, "the last line holds the URL");
  assert.strictEqual(open(() => ({ status: 0, stdout: "{not json" })), null);
  assert.strictEqual(open(() => ({ status: 0, stdout: JSON.stringify([{ number: "5", url: "u" }]) })), null);
  assert.strictEqual(open(() => ({ status: 0, stdout: JSON.stringify([{ number: 5, url: "" }]) })), null);
  assert.strictEqual(open(() => ({ status: 0, stdout: JSON.stringify({ number: 5, url: "u" }) })), null);
  assert.strictEqual(open(() => { throw new Error("boom"); }), null, "a throwing spawn never escapes");
});
test("PR5 github-pr: gh runs in repoDir with the caller's timeout, 30 s when none or invalid", () => {
  const G = mod("hooks/lib/forge/github-pr.js");
  for (const [t, want] of [[1234, 1234], [undefined, 30000], [-5, 30000], ["x", 30000]]) {
    const sp = forgeSpawn(() => ({ status: 0, stdout: "[]" }));
    G.openPullRequestForBranch(neutral, REQ.branch, { timeoutMs: t, spawnSync: sp });
    const [c] = sp.forge();
    assert.strictEqual(c.opts.cwd, neutral, argv(c));
    assert.strictEqual(c.opts.timeout, want, `timeoutMs=${t}`);
    noShell(sp);
  }
});
caseEnd();

caseBegin("gitlab-pr-module-rejects-bad-target-and-answer", "hooks/lib/forge/gitlab-pr.js");
test("PR6 gitlab-pr: a request missing a value answers null before git or glab runs", () => {
  const L = mod("hooks/lib/forge/gitlab-pr.js");
  const repo = forgeRepo("gl-bad-req", "https://gitlab.com/g/p.git");
  for (const [label, req] of BAD_REQS) {
    const sp = forgeSpawn(() => ({ status: 0, stdout: "{}" }));
    assert.strictEqual(L.createPullRequest(repo, req, OPTS(sp)), null, label);
    assert.strictEqual(sp.calls.length, 0, `${label}: spawned ${sp.calls.map(argv).join(" | ")}`);
  }
  const sp = forgeSpawn(() => ({ status: 0, stdout: "[]" }));
  assert.strictEqual(L.openPullRequestForBranch(repo, "", OPTS(sp)), null);
  assert.strictEqual(sp.calls.length, 0);
});
test("PR6 gitlab-pr: an origin that is not GitLab, a missing origin, or a .. project never reaches glab", () => {
  const L = mod("hooks/lib/forge/gitlab-pr.js");
  const noOrigin = path.join(tmp, "pr-gl-no-origin");
  fs.mkdirSync(noOrigin);
  realSpawn("git", ["init", "-q"], { cwd: noOrigin });
  const repos = [forgeRepo("gl-github", "https://github.com/o/r.git"), noOrigin, forgeRepo("gl-dotdot", "https://gitlab.com/g/../p.git")];
  for (const repo of repos) {
    const sp = forgeSpawn(() => ({ status: 0, stdout: JSON.stringify({ iid: 1, web_url: "u" }) }));
    assert.strictEqual(L.createPullRequest(repo, REQ, OPTS(sp)), null, repo);
    assert.strictEqual(L.openPullRequestForBranch(repo, REQ.branch, OPTS(sp)), null, repo);
    assert.deepStrictEqual(sp.forge(), [], `${path.basename(repo)}: glab ran: ${sp.forge().map(argv).join(" | ")}`);
  }
});
test("PR6 gitlab-pr: an answer without a positive iid and a web_url, or non-JSON, answers null", () => {
  const L = mod("hooks/lib/forge/gitlab-pr.js");
  const repo = forgeRepo("gl-bad-answer", "https://gitlab.com/g/p.git");
  const create = (stdout) => L.createPullRequest(repo, REQ, OPTS(forgeSpawn(() => ({ status: 0, stdout }))));
  const open = (stdout) => L.openPullRequestForBranch(repo, REQ.branch, OPTS(forgeSpawn(() => ({ status: 0, stdout }))));
  for (const bad of [JSON.stringify({ iid: 0, web_url: "u" }), JSON.stringify({ iid: 2 }), JSON.stringify([{ iid: 2, web_url: "u" }]), "not json", ""]) {
    assert.strictEqual(create(bad), null, bad);
  }
  for (const bad of [JSON.stringify({ iid: 2, web_url: "u" }), JSON.stringify([{ iid: -1, web_url: "u" }]), "not json"]) {
    assert.strictEqual(open(bad), null, bad);
  }
  assert.deepStrictEqual(create(JSON.stringify({ iid: "8", web_url: "https://gitlab.com/g/p/-/merge_requests/8" })),
    { number: 8, url: "https://gitlab.com/g/p/-/merge_requests/8" }, "a numeric-string iid is read as its number");
});
caseEnd();
