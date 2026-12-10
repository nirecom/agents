"use strict";
// Tests: bin/lib/audit-test-debt/origin-access.js
// Tags: TL2, scope:issue-specific, audit-test-debt, test-debt, git-https-access, insteadof, credential-helper, pwsh-not-required
// #2488: the audit's own git reaches origin over HTTPS with the forge CLI's credential helper (real git; no network:
// only `remote get-url` and `credential fill` run). Assumed: resolveOriginAccess({repoDir, git}) -> {mode, forge,
// configArgs (a git argv prefix of -c pairs), expectedUrl, reason}; withOriginAccess(git, access) -> git(args, {cwd, env}).
// Each case runs a driver child: GIT_CONFIG_GLOBAL fixture, GIT_CONFIG_NOSYSTEM=1, a stub AGENTS_MAIN_ROOT .env.
// TL3 gap: a real `gh` / `glab` login, a real fetch over HTTPS and the scheduler's env are not used here; the detail
// plan's Steps 9 and 10 check them on a real host.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atd-origin-")));
const GIT_KEYS = ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"];
const savedGit = Object.fromEntries(GIT_KEYS.map((k) => [k, process.env[k]]));
fs.writeFileSync(path.join(TMP, "empty.gitconfig"), "");
process.env.GIT_CONFIG_GLOBAL = path.join(TMP, "empty.gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
after(() => {
  for (const k of GIT_KEYS) { if (savedGit[k] === undefined) delete process.env[k]; else process.env[k] = savedGit[k]; }
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

const ROOT = path.resolve(__dirname, "..", "..");
const MOD = path.join(ROOT, "bin", "lib", "audit-test-debt", "origin-access.js");
const fwd = (p) => p.replace(/\\/g, "/");
const GH_SSH = "git@github.com:o/r.git";
const GH_HTTPS = "https://github.com/o/r.git";

const DRIVER = `"use strict";
const { spawnSync } = require("node:child_process");
const [mod, repo, fill] = process.argv.slice(2);
const calls = [];
function git(args, opts = {}) {
  calls.push({ args: args.slice(), env: opts.env || null });
  const r = spawnSync("git", args, { cwd: opts.cwd, env: Object.assign({}, process.env, opts.env || {}), encoding: "utf8" });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || String(r.error || "") };
}
const m = require(mod);
const access = m.resolveOriginAccess({ repoDir: repo, git });
const wrapped = m.withOriginAccess(git, access);
const out = (g, args) => g(args, { cwd: repo }).stdout.trim();
const n0 = calls.length;
const res = { access, fetch: out(wrapped, ["remote", "get-url", "origin"]), push: out(wrapped, ["remote", "get-url", "--push", "origin"]),
  pushAll: out(wrapped, ["remote", "get-url", "--push", "--all", "origin"]) };
res.wrappedCalls = calls.slice(n0);
res.plainFetch = out(git, ["remote", "get-url", "origin"]);
res.plainCall = calls[calls.length - 1];
if (fill === "fill") {
  const host = new URL(access.expectedUrl).host;
  const r = spawnSync("git", (access.configArgs || []).concat(["credential", "fill"]),
    { cwd: repo, input: "protocol=https\\nhost=" + host + "\\n\\n", encoding: "utf8", env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: "0" }) });
  res.fill = { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
process.stdout.write(JSON.stringify(res));
`;
fs.writeFileSync(path.join(TMP, "driver.js"), DRIVER);

// Fake credential helpers on PATH: `gh` (the forge CLI) and `globalhelper` (the user's global helper); both log argv.
const BIN = path.join(TMP, "bin");
const LOG = path.join(TMP, "helpers.log");
fs.mkdirSync(BIN);
const helper = (name, pass) => fs.writeFileSync(path.join(BIN, name),
  `#!/bin/sh\necho "${name} $*" >> '${fwd(LOG)}'\ncat >/dev/null\necho username=fixture\necho password=${pass}\n`, { mode: 0o755 });
helper("gh", "fake-gh-token");
helper("globalhelper", "global-token");

let seq = 0;
// fixture({origin, pushurl (one URL or a list), globalCfg, agentsEnv, localEnv}) -> {repo, env}: a repo with that origin, a global
// gitconfig, a stub agents .env and an optional project .env.local; env is the driver child's env.
function fixture({ origin, pushurl, globalCfg = "", agentsEnv = "", localEnv = null }) {
  seq += 1;
  const dir = path.join(TMP, `c${seq}`);
  const repo = path.join(dir, "repo");
  fs.mkdirSync(path.join(dir, "agents"), { recursive: true });
  fs.writeFileSync(path.join(dir, "agents", ".env"), agentsEnv);
  fs.writeFileSync(path.join(dir, "global.gitconfig"), globalCfg);
  gitInit(repo);
  const g = (...a) => assert.equal(spawnSync("git", ["-C", repo].concat(a), { encoding: "utf8" }).status, 0, a.join(" "));
  g("remote", "add", "origin", origin);
  for (const p of [].concat(pushurl || [])) g("config", "--add", "remote.origin.pushurl", p);
  if (localEnv !== null) fs.writeFileSync(require(path.join(ROOT, "hooks", "lib", "local-env.js")).localEnvPathFor(repo), localEnv);
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: path.join(dir, "agents"),
    GIT_CONFIG_GLOBAL: path.join(dir, "global.gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
    GIT_CEILING_DIRECTORIES: dir });
  for (const k of ["AGENTS_BASH_PATH", "NIGHTLY_JOBS_BASH", "CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "GITLAB_HOSTNAME",
    "GITLAB_SSH_HOSTNAME", "AUDIT_TEST_DEBT_FORGE_HTTPS", "GIT_ASKPASS", "SSH_ASKPASS"]) delete env[k];
  const key = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
  env[key] = `${BIN}${path.delimiter}${env[key] || ""}`;
  return { repo, env };
}
function drive(f, fill) {
  const r = spawnSync(process.execPath, [path.join(TMP, "driver.js"), MOD, f.repo].concat(fill ? ["fill"] : []),
    { cwd: f.repo, env: f.env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, `driver: ${r.stdout}${r.stderr}${r.error || ""}`);
  return JSON.parse(r.stdout);
}

const SHORT_RULES = `[url "ssh://git@github.com/"]\n\tinsteadOf = git@github.com:\n\tpushInsteadOf = git@github.com:\n` +
  `[url "git@github.com:"]\n\tinsteadOf = gh:\n`;

caseBegin("wrapped-git-reads-https-over-short-prefix-rules", "bin/lib/audit-test-debt/origin-access.js");
test("origin-access: the wrapped git's fetch and push URL are HTTPS though global short-prefix insteadOf rules exist", () => {
  const r = drive(fixture({ origin: GH_SSH, globalCfg: SHORT_RULES }));
  assert.equal(r.access.mode, "forge-https", JSON.stringify(r.access));
  assert.equal(r.access.forge, "github");
  assert.equal(r.access.expectedUrl, GH_HTTPS);
  assert.equal(r.fetch, GH_HTTPS);
  assert.equal(r.push, GH_HTTPS);
  for (const c of r.wrappedCalls) {
    assert.deepEqual(c.args.slice(0, r.access.configArgs.length), r.access.configArgs, "configArgs lead every wrapped call");
    assert.equal(c.env && c.env.GIT_TERMINAL_PROMPT, "0", "the wrapped git never prompts");
  }
});
caseEnd();

caseBegin("same-length-global-insteadof-beats-the-wrapper", "bin/lib/audit-test-debt/origin-access.js");
test("origin-access: a global insteadOf keyed by the whole origin URL wins over the wrapper (the premise preflight checks)", () => {
  const rival = "ssh://git@rival.example/o/r.git";
  const r = drive(fixture({ origin: GH_SSH, globalCfg: `[url "${rival}"]\n\tinsteadOf = ${GH_SSH}\n` }));
  assert.equal(r.access.expectedUrl, GH_HTTPS, JSON.stringify(r.access));
  assert.equal(r.fetch, rival, "the first-read rule of the same length wins");
  assert.notEqual(r.fetch, r.access.expectedUrl);
});
caseEnd();

caseBegin("credential-fill-asks-gh-not-the-global-helper", "bin/lib/audit-test-debt/origin-access.js");
test("origin-access: credential fill under configArgs runs `gh auth git-credential get`, never the global helper", () => {
  fs.writeFileSync(LOG, "");
  const r = drive(fixture({ origin: GH_SSH, globalCfg: "[credential]\n\thelper = !globalhelper\n" }), true);
  const log = fs.readFileSync(LOG, "utf8");
  assert.equal(r.fill.status, 0, `${r.fill.stderr}\n${log}`);
  assert.match(r.fill.stdout, /^password=fake-gh-token$/m, r.fill.stdout);
  assert.match(log, /^gh auth git-credential get$/m, log);
  assert.doesNotMatch(log, /globalhelper/, log);
});
caseEnd();

caseBegin("separate-pushurl-is-rewritten-too", "bin/lib/audit-test-debt/origin-access.js");
test("origin-access: a pushurl different from the fetch URL is rewritten to HTTPS as well", () => {
  const r = drive(fixture({ origin: GH_SSH, pushurl: "ssh://git@ssh.github.com:443/o/r.git" }));
  assert.equal(r.fetch, GH_HTTPS);
  assert.equal(r.push, GH_HTTPS, JSON.stringify(r.access));
});
caseEnd();

// Resetting a multi-valued key with an empty `-c key=` needs git >= 2.46; an older git skips the multi-pushurl test.
const GIT_VER = (/(\d+)\.(\d+)/.exec(spawnSync("git", ["--version"], { encoding: "utf8" }).stdout || "") || [0, 0, 0]).slice(1).map(Number);
const GIT_246 = GIT_VER[0] > 2 || (GIT_VER[0] === 2 && GIT_VER[1] >= 46);
const resetsPushurl = (a) => a.configArgs.some((s) => /^remote\.origin\.pushurl=/.test(s));

caseBegin("several-pushurls-collapse-to-one-https-url", "bin/lib/audit-test-debt/origin-access.js");
test("origin-access: two pushurls -> `remote get-url --push --all` gives expectedUrl alone, on one line",
  { skip: GIT_246 ? false : `git ${GIT_VER.join(".")} < 2.46 cannot reset remote.origin.pushurl with -c` }, () => {
    const r = drive(fixture({ origin: GH_SSH, pushurl: ["ssh://git@ssh.github.com:443/o/r.git", "ssh://git@github.com/o/r.git"] }));
    assert.equal(r.access.mode, "forge-https", JSON.stringify(r.access));
    assert.ok(resetsPushurl(r.access), JSON.stringify(r.access.configArgs));
    assert.equal(r.pushAll, GH_HTTPS, JSON.stringify(r.access.configArgs));
    assert.equal(r.fetch, GH_HTTPS);
  });
for (const [label, pushurl] of [["no pushurl", undefined], ["one pushurl", "ssh://git@ssh.github.com:443/o/r.git"]]) {
  test(`origin-access: ${label} -> configArgs never touch remote.origin.pushurl`, () => {
    const r = drive(fixture({ origin: GH_SSH, pushurl }));
    assert.equal(r.access.mode, "forge-https", JSON.stringify(r.access));
    assert.equal(resetsPushurl(r.access), false, JSON.stringify(r.access.configArgs));
    assert.equal(r.pushAll, GH_HTTPS);
  });
}
caseEnd();

caseBegin("gitlab-hosts-from-project-env-local-only", "bin/lib/audit-test-debt/origin-access.js");
test("origin-access: GITLAB_HOSTNAME / GITLAB_SSH_HOSTNAME only in the project .env.local still give the web host URL", () => {
  const r = drive(fixture({ origin: "git@ssh.corp.example:grp/p.git",
    localEnv: "GITLAB_HOSTNAME=git.corp.example\nGITLAB_SSH_HOSTNAME=ssh.corp.example\n" }));
  assert.equal(r.access.mode, "forge-https", JSON.stringify(r.access));
  assert.equal(r.access.forge, "gitlab");
  assert.equal(r.fetch, "https://git.corp.example/grp/p.git");
  assert.equal(r.push, "https://git.corp.example/grp/p.git");
});
caseEnd();

caseBegin("forge-https-off-and-unknown-host-pass-through", "bin/lib/audit-test-debt/origin-access.js");
for (const [label, opts, url] of [
  ["AUDIT_TEST_DEBT_FORGE_HTTPS=off in .env", { origin: GH_SSH, agentsEnv: "AUDIT_TEST_DEBT_FORGE_HTTPS=off\n" }, GH_SSH],
  ["an unknown host", { origin: "git@example.org:a/b.git" }, "git@example.org:a/b.git"],
]) {
  test(`origin-access: ${label} -> as-is, no configArgs, the URL unchanged`, () => {
    const r = drive(fixture(opts));
    assert.equal(r.access.mode, "as-is", JSON.stringify(r.access));
    assert.deepEqual(r.access.configArgs, []);
    assert.equal(r.fetch, url);
    assert.equal(r.push, url);
  });
}
caseEnd();

caseBegin("unwrapped-git-gets-nothing", "bin/lib/audit-test-debt/origin-access.js");
test("origin-access: the git passed in is left as it was — its own calls carry no -c and read the SSH origin", () => {
  const r = drive(fixture({ origin: GH_SSH }));
  assert.equal(r.fetch, GH_HTTPS, JSON.stringify(r.access));
  assert.equal(r.plainFetch, GH_SSH);
  assert.deepEqual(r.plainCall, { args: ["remote", "get-url", "origin"], env: null });
});
caseEnd();
