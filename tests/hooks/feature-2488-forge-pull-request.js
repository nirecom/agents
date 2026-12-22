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
// forgeSpawn(answer) -> recorder: git passes through to real git; gh / glab are answered by answer(cmd, args, opts).
function forgeSpawn(answer) {
  const fn = (cmd, args, opts) => {
    const c = { cmd, args: args || [], opts: opts || {} };
    fn.calls.push(c);
    return base(c) === "git" ? realSpawn(cmd, args, Object.assign({ encoding: "utf8" }, opts)) : answer(base(c), c.args, c.opts);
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
  assert.strictEqual(c.opts.cwd, repo, "gh takes the target repository from its cwd");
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
  assert.match(argv(c), /--hostname gitlab\.com(\s|$)/);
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
  for (const re of [/^glab api /, /--hostname gitlab\.com(\s|$)/, /projects\/g%2Fp\/merge_requests/, /state=opened/, /source_branch=audit-test-debt(\/|%2F)local/]) assert.match(q, re);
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

// --- #3229: the PR body of the current branch, read and updated for the disclosure line ---
const HOSTS = { github: ["hooks/lib/forge/github.js", "codehostGithub"], gitlab: ["hooks/lib/forge/gitlab.js", "codehostGitlab"],
  stub: ["hooks/lib/forge/stub.js", "codehostStub"] };
function hostFn(kind, name) {
  const [rel, key] = HOSTS[kind];
  const f = mod(rel)[key][name];
  if (typeof f !== "function") throw new Error(`NOT YET IMPLEMENTED: ${key}.${name}`);
  return f;
}
const readBody = (kind, repo, sp) => hostFn(kind, "pullRequestBodyForBranch")(repo, OPTS(sp));
const writeBody = (kind, repo, number, text, sp) => hostFn(kind, "updatePullRequestBody")(repo, number, text, OPTS(sp));
const ok = (v) => ({ status: 0, stdout: typeof v === "string" ? v : JSON.stringify(v), stderr: "" });
// isError(r, label): the third result, and only that one, with a reason a person can read.
function isError(r, label) {
  assert.ok(r && typeof r.error === "string" && r.error.length > 0, `${label}: ${JSON.stringify(r)}`);
  assert.ok(!r.none && !r.pr && !r.ok, `${label}: one result only: ${JSON.stringify(r)}`);
}
function onBranch(label, url, branch) {
  const dir = forgeRepo(label, url);
  realSpawn("git", ["symbolic-ref", "HEAD", `refs/heads/${branch}`], { cwd: dir });
  return dir;
}
const GL_URL = "https://gitlab.com/g/p.git";
const BRANCH = "fix/3229-body";
const MR = (o) => Object.assign({ iid: 7, state: "opened", description: "body text\n", updated_at: "2026-12-01T00:00:00Z",
  source_branch: BRANCH, web_url: "https://gitlab.com/g/p/-/merge_requests/7" }, o);
const isOpenQuery = (args) => /state=opened/.test(args.join(" "));
const BODY = "## Summary\n\n- Unverified reproduction: \"no\" $(touch pwned) ; `x`\n\u65E5\u672C\u8A9E\n";
// MRs of another branch, newer than every MR of BRANCH: a query that drops source_branch picks these up.
const OTHER_OPEN = MR({ iid: 20, source_branch: "other", description: "other open", updated_at: "2026-12-21T00:00:00Z" });
const otherDone = (state) => MR({ iid: 9, state, source_branch: "other", description: "other done", updated_at: "2026-12-20T00:00:00Z" });
// gitlabAnswer(rows) -> the MR list of gitlab.com g/p: like GitLab, it narrows by branch and state, orders by
// updated_at, and cuts the page only as the query asks; another host, project or endpoint is a 404.
const gitlabAnswer = (rows) => (cmd, args) => {
  const q = args.join(" ");
  const param = (k) => { const m = new RegExp(`(?:^|[?&\\s])${k}=([^&\\s]+)`).exec(q); return m ? decodeURIComponent(m[1]) : null; };
  const host = args.includes("--hostname") ? args[args.indexOf("--hostname") + 1] : "gitlab.com";
  if (cmd !== "glab" || args[0] !== "api" || host !== "gitlab.com" || !args.some((a) => /^\/?projects\/g%2Fp\/merge_requests(\?|$)/.test(a))) {
    return { status: 1, stdout: "", stderr: "404 Not Found" };
  }
  const [branch, state, order] = [param("source_branch"), param("state"), param("order_by")];
  const found = rows.filter((r) => (!branch || r.source_branch === branch) && (!state || state === "all" || r.state === state));
  if (order === "updated_at") found.sort((a, b) => b.updated_at.localeCompare(a.updated_at) * (param("sort") === "asc" ? -1 : 1));
  return ok(found.slice(0, Number(param("per_page")) || 20));
};
// ghView(repo, pr) -> `gh pr view`: the PR of the branch checked out in cwd, with the requested fields only;
// another cwd, --repo or a selector other than BRANCH names another PR (99).
const ghView = (repo, pr) => (_c, args, opts) => {
  const sel = args[2] && !args[2].startsWith("-") ? args[2] : BRANCH;
  const own = opts.cwd === repo && sel === BRANCH && !args.includes("--repo") && !args.includes("-R");
  const from = own ? pr : { state: "OPEN", body: "another PR", number: 99 };
  const fields = String(args[args.indexOf("--json") + 1]).split(",");
  return ok(Object.fromEntries(fields.filter((f) => f in from).map((f) => [f, from[f]])));
};

caseBegin("github-pr-body-read-and-update", "hooks/lib/forge/github-pr.js");
test("PR7 github pullRequestBodyForBranch: the PR as gh states it, none without a PR, error otherwise", () => {
  const repo = onBranch("gh-body", "https://github.com/o/r.git", BRANCH);
  for (const state of ["OPEN", "CLOSED", "MERGED"]) {
    const sp = forgeSpawn(ghView(repo, { state, body: "b\n", number: 12 }));
    assert.deepStrictEqual(readBody("github", repo, sp), { pr: { state, body: "b\n", number: 12 } }, state);
    assert.deepStrictEqual([base(sp.forge()[0]), ...sp.forge()[0].args.slice(0, 2)], ["gh", "pr", "view"]);
    assert.strictEqual(sp.forge()[0].opts.cwd, repo);
    noShell(sp);
  }
  for (const msg of ['no pull requests found for branch "x"', 'no open pull requests found for branch "x"']) {
    assert.deepStrictEqual(readBody("github", repo, forgeSpawn(() => ({ status: 1, stdout: "", stderr: msg }))), { none: true }, msg);
  }
  for (const [label, answer] of [["auth failure", () => ({ status: 1, stdout: "", stderr: "HTTP 401" })],
    ["not JSON", () => ok("{oops")], ["spawn error", () => ({ error: new Error("ENOENT"), status: null, stdout: "" })],
    ["body not a string", () => ok({ state: "OPEN", body: 5, number: 12 })],
    ["throwing spawn", () => { throw new Error("boom"); }]]) isError(readBody("github", repo, forgeSpawn(answer)), label);
});
test("PR7 github updatePullRequestBody: gh pr edit reads the body from stdin; a failure is an error", () => {
  const repo = forgeRepo("gh-edit", "https://github.com/o/r.git");
  const sp = forgeSpawn(() => ok("https://github.com/o/r/pull/12\n"));
  assert.deepStrictEqual(writeBody("github", repo, 12, BODY, sp), { ok: true });
  const [c, extra] = sp.forge();
  assert.strictEqual(extra, undefined, "one call");
  assert.deepStrictEqual([base(c), ...c.args], ["gh", "pr", "edit", "12", "--body-file", "-"]);
  assert.strictEqual(c.opts.cwd, repo, "PR 12 of this repository, not of the caller's cwd");
  assert.strictEqual(String(c.opts.input), BODY, "the body goes to stdin");
  noShell(sp);
  isError(writeBody("github", repo, 12, BODY, forgeSpawn(() => ({ status: 1, stdout: "", stderr: "denied" }))), "edit failed");
  isError(writeBody("github", repo, 12, BODY, forgeSpawn(() => { throw new Error("boom"); })), "throwing spawn");
});
caseEnd();

caseBegin("gitlab-mr-body-read", "hooks/lib/forge/gitlab-pr.js");
test("PR8 gitlab pullRequestBodyForBranch: one open MR of the current branch, state in gh's words", () => {
  const repo = onBranch("gl-body", GL_URL, BRANCH);
  const done = MR({ iid: 6, state: "merged", description: "done", updated_at: "2026-12-10T00:00:00Z" });
  const sp = forgeSpawn(gitlabAnswer([OTHER_OPEN, done, MR()]));
  assert.deepStrictEqual(readBody("gitlab", repo, sp), { pr: { state: "OPEN", body: "body text\n", number: 7 } });
  const q = argv(sp.forge()[0]);
  for (const re of [/^glab api /, /--hostname gitlab\.com/, /projects\/g%2Fp\/merge_requests/, /state=opened/, /source_branch=fix(\/|%2F)3229-body/]) assert.match(q, re);
  assert.ok(!/--method|-X /.test(q), `a read only: ${q}`);
  noShell(sp);
  assert.deepStrictEqual(readBody("gitlab", repo, forgeSpawn(gitlabAnswer([OTHER_OPEN, MR({ description: null })]))), { pr: { state: "OPEN", body: "", number: 7 } }, "null description");
});
test("PR8 gitlab: no open MR -> the last updated closed / merged one; none at all -> none", () => {
  const repo = onBranch("gl-closed", GL_URL, BRANCH);
  const old = MR({ iid: 3, state: "closed", description: "old", updated_at: "2026-11-01T00:00:00Z" });
  const late = (state) => MR({ iid: 5, state, description: "late", updated_at: "2026-12-05T00:00:00Z" });
  for (const [state, want] of [["closed", "CLOSED"], ["merged", "MERGED"]]) {
    for (const rows of [[old, late(state)], [late(state), old]]) {
      const sp = forgeSpawn(gitlabAnswer([otherDone(state), OTHER_OPEN, ...rows]));
      assert.deepStrictEqual(readBody("gitlab", repo, sp), { pr: { state: want, body: "late", number: 5 } }, state);
    }
  }
  assert.deepStrictEqual(readBody("gitlab", repo, forgeSpawn(gitlabAnswer([]))), { none: true });
  assert.deepStrictEqual(readBody("gitlab", repo, forgeSpawn(gitlabAnswer([OTHER_OPEN, otherDone("closed"), otherDone("merged")]))),
    { none: true }, "MRs of another branch only");
});
test("PR8 gitlab: two open MRs, an unusable answer, a glab failure -> error", () => {
  const repo = onBranch("gl-errors", GL_URL, BRANCH);
  for (const [label, answer] of [["two open MRs", gitlabAnswer([MR(), MR({ iid: 8 })])], ["description a number", () => ok([MR({ description: 5 })])],
    ["not JSON", () => ok("[oops")], ["an object, not a list", () => ok({ message: "404" })],
    ["glab failed", () => ({ status: 1, stdout: "[]", stderr: "401 Unauthorized" })],
    ["second read failed", (_c, args) => (isOpenQuery(args) ? ok([]) : { status: 1, stdout: "", stderr: "502" })],
    ["glab missing", () => ({ error: new Error("ENOENT"), status: null, stdout: "" })],
    ["throwing spawn", () => { throw new Error("boom"); }]]) isError(readBody("gitlab", repo, forgeSpawn(answer)), label);
});
test("PR8 gitlab: a detached HEAD or an origin that is not GitLab -> error with 0 glab calls", () => {
  const detached = onBranch("gl-detached", GL_URL, BRANCH);
  const id = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  realSpawn("git", [...id, "commit", "-q", "--allow-empty", "--no-verify", "-m", "c"], { cwd: detached });
  realSpawn("git", ["checkout", "-q", "--detach"], { cwd: detached });
  for (const [label, repo] of [["detached", detached], ["github origin", onBranch("gl-body-gh", "https://github.com/o/r.git", BRANCH)]]) {
    const sp = forgeSpawn(() => ok([MR()]));
    isError(readBody("gitlab", repo, sp), label);
    assert.deepStrictEqual(sp.forge(), [], `${label}: glab ran`);
  }
});
caseEnd();

caseBegin("gitlab-mr-body-update", "hooks/lib/forge/gitlab-pr.js");
test("PR9 gitlab updatePullRequestBody: PUT with the description on stdin, never in argv", () => {
  const repo = onBranch("gl-put", GL_URL, BRANCH);
  const sp = forgeSpawn(() => ok(MR({ description: BODY })));
  assert.deepStrictEqual(writeBody("gitlab", repo, 7, BODY, sp), { ok: true });
  const [c, extra] = sp.forge();
  assert.strictEqual(extra, undefined, "one call");
  const q = argv(c);
  for (const re of [/^glab api /, /--hostname gitlab\.com/, /--method PUT/, /--input -/, /projects\/g%2Fp\/merge_requests\/7(\s|$)/]) assert.match(q, re);
  assert.ok(!/Unverified reproduction|pwned/.test(q), `the body is not in argv: ${q}`);
  assert.deepStrictEqual(JSON.parse(String(c.opts.input)), { description: BODY });
  noShell(sp);
});
test("PR9 gitlab updatePullRequestBody: any answer but the same iid is an error", () => {
  const repo = onBranch("gl-put-bad", GL_URL, BRANCH);
  for (const [label, answer] of [["another iid", () => ok(MR({ iid: 8 }))], ["no iid", () => ok({})], ["not JSON", () => ok("oops")],
    ["glab failed", () => ({ status: 1, stdout: JSON.stringify(MR()), stderr: "403" })],
    ["throwing spawn", () => { throw new Error("boom"); }]]) isError(writeBody("gitlab", repo, 7, BODY, forgeSpawn(answer)), label);
});
caseEnd();

caseBegin("stub-pr-body-functions-answer-error", "hooks/lib/forge/stub.js");
test("PR10 stub pullRequestBodyForBranch and updatePullRequestBody -> error, 0 spawns", () => {
  const [repo, sp] = [forgeRepo("stub-body", "https://example.org/a/b.git"), forgeSpawn(() => ok("x"))];
  isError(readBody("stub", repo, sp), "read");
  isError(writeBody("stub", repo, 1, "b", sp), "update");
  assert.strictEqual(sp.calls.length, 0);
});
caseEnd();
