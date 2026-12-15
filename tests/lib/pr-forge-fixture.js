"use strict";
// tests/lib/pr-forge-fixture.js
// Tests: tests/lib/pr-forge-fixture.js
// Tags: test-infrastructure, shared-lib, forge, gh-stub, glab-stub, pr-link, fixture, scope:common
// #2935: a throwaway git repo whose origin is a github.com URL, a scripted gh stand-in that answers
// `gh pr view` for that repo's PR (never the real gh), and a spawn spy that records every child a
// node process starts (to prove no browser is opened). Commits and amends move the local head; the
// stub is re-pointed at the new head with answer(). Requires the caller's isolate() pins first.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { makeStubGh, PRELOAD: GH_PRELOAD } = require("./gh-scripted-stub");

const ROOT = path.resolve(__dirname, "..", "..");
const SPY_PRELOAD = path.join(__dirname, "spawn-spy-preload.js");
const ORIGIN = "https://github.com/example/demo.git";
const PR_NUMBER = 77;
const PR_URL = `https://github.com/example/demo/pull/${PR_NUMBER}`;
const BRANCH = "feature/demo";

function git(dir, args) {
  const r = spawnSync("git", ["-C", dir].concat(args), { encoding: "utf8", timeout: 30000, windowsHide: true });
  if (r.status !== 0) throw new Error(`fixture git ${args.join(" ")} failed: ${r.stderr}`);
  return String(r.stdout || "").trim();
}

// The gitlab.com counterpart: an MR of the same number on a gitlab.com origin (glab stand-in).
const GITLAB_ORIGIN = "https://gitlab.com/example/demo.git";
const MR_URL = `https://gitlab.com/example/demo/-/merge_requests/${PR_NUMBER}`;

let bump = 0;
// makeRepo(dir, origin) -> dir: one commit on BRANCH, origin `origin` (default ORIGIN), git hooks disabled.
function makeRepo(dir, origin) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", BRANCH]);
  git(dir, ["config", "core.hooksPath", "/dev/null"]);
  git(dir, ["config", "user.email", "fixture@example.com"]);
  git(dir, ["config", "user.name", "Fixture"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["remote", "add", "origin", origin || ORIGIN]);
  commit(dir, "initial");
  return dir;
}
const head = (dir) => git(dir, ["rev-parse", "HEAD"]);
// commit(dir, msg) -> the new head: a new commit on top (a review-fix push, R2).
function commit(dir, msg) {
  fs.writeFileSync(path.join(dir, "file.txt"), `change ${++bump}\n`);
  git(dir, ["add", "file.txt"]);
  git(dir, ["commit", "-q", "-m", msg || `change ${bump}`]);
  return head(dir);
}
// amend(dir) -> the new head: the last commit rewritten (a rebase / amend, R3).
function amend(dir) {
  fs.writeFileSync(path.join(dir, "file.txt"), `amended ${++bump}\n`);
  git(dir, ["add", "file.txt"]);
  git(dir, ["commit", "-q", "--amend", "-m", `amended ${bump}`]);
  return head(dir);
}

// prView(oid) -> the gh `pr view --json ...` answer for an open PR whose head is oid.
const prView = (oid, o) => Object.assign({ state: "OPEN", number: PR_NUMBER, mergeStateStatus: "CLEAN", url: PR_URL, headRefOid: oid }, o || {});

// forge(dir) -> {gh, answer(oid), fail(), calls(), envOver(), spyLog, spawns(), browserSpawns()}.
function forge(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const gh = makeStubGh(dir);
  const spyLog = path.join(dir, "spawn-spy.jsonl");
  const answer = (oid, o) => gh.setSpec({ rules: [{ match: "^pr view", stdout: prView(oid, o) }], fallback: { exit: 1, stderr: "unexpected gh call" } });
  const fail = () => gh.setSpec({ rules: [{ match: "^pr view", exit: 1, stderr: "HTTP 502: Bad Gateway (https://api.github.com/graphql)" }] });
  // envOver(preloads) -> the env keys to lay over a child env: gh first on PATH, the gh preload,
  // `preloads` (e.g. the #2729 publish-mode preload) and the spy, all on one NODE_OPTIONS.
  const envOver = (preloads) => ({
    PATH: gh.env.PATH,
    NODE_OPTIONS: [GH_PRELOAD].concat(preloads || [], [SPY_PRELOAD]).map((p) => `--require "${String(p).replace(/\\/g, "/")}"`).join(" "),
    F2940_GH_SPEC: gh.env.F2940_GH_SPEC,
    F2940_GH_LOG: gh.env.F2940_GH_LOG,
    SPAWN_SPY_LOG: spyLog,
  });
  const spawns = () => (fs.existsSync(spyLog)
    ? fs.readFileSync(spyLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { gh, answer, fail, calls: gh.calls, envOver, spyLog, spawns, browserSpawns: () => spawns().filter(isBrowserSpawn) };
}

// mrView(oid) -> the glab `mr view --output json` answer for an open MR whose head commit (sha) is oid.
const mrView = (oid, o) => Object.assign({ state: "opened", iid: PR_NUMBER, web_url: MR_URL, sha: oid, detailed_merge_status: "mergeable" }, o || {});

// glabForge(dir) -> {glab, answer(oid), fail(), calls(), envOver()}: forge() for a gitlab.com origin,
// the glab stand-in answering `glab mr view` from the same scripted stub as gh.
function glabForge(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const glab = makeStubGh(dir, {}, "glab");
  const answer = (oid, o) => glab.setSpec({ rules: [{ match: "^mr view", stdout: mrView(oid, o) }], fallback: { exit: 1, stderr: "unexpected glab call" } });
  const fail = () => glab.setSpec({ rules: [{ match: "^mr view", exit: 1, stderr: "ERROR: 502 Bad Gateway (https://gitlab.com/api/v4)" }] });
  const envOver = () => ({
    PATH: glab.env.PATH,
    NODE_OPTIONS: `--require "${String(GH_PRELOAD).replace(/\\/g, "/")}"`,
    F2940_GH_SPEC: glab.env.F2940_GH_SPEC,
    F2940_GH_LOG: glab.env.F2940_GH_LOG,
  });
  return { glab, answer, fail, calls: glab.calls, envOver };
}

// isBrowserSpawn(rec): a child that opens a URL (an OS opener, or anything but node/git/gh handed an http URL).
const OPENERS = /^(start|open|xdg-open|wslview|explorer(\.exe)?|rundll32(\.exe)?|cmd(\.exe)?|powershell(\.exe)?|pwsh(\.exe)?)$/i;
const TOOLS = /^(node|node\.exe|git|git\.exe|gh|gh\.exe|bash|bash\.exe|sh)$/i;
function isBrowserSpawn(rec) {
  const base = path.basename(String(rec.cmd || "").split(/\s+/)[0] || "").replace(/^"|"$/g, "");
  const all = [String(rec.cmd || "")].concat(rec.args || []).join(" ");
  if (OPENERS.test(base) && /https?:\/\//.test(all)) return true;
  if (/\b(xdg-open|wslview|rundll32|url\.dll)\b|\bstart\s+("[^"]*"\s+)?https?:/i.test(all)) return true;
  return !TOOLS.test(base) && /https?:\/\//.test(all);
}

// withEnv(base, over) -> base with `over` laid on, the PATH key matched case-insensitively (Windows "Path").
function withEnv(base, over) {
  const env = Object.assign({}, base);
  for (const [k, v] of Object.entries(over || {})) {
    for (const key of Object.keys(env)) if (key !== k && key.toUpperCase() === k.toUpperCase()) delete env[key];
    env[k] = v;
  }
  return env;
}

// URL line contract (#2935): `pr: <url> (#<N> <headSha7>)`.
const PR_LINE_RE = /^pr: https:\/\/github\.com\/\S+\/pull\/\d+ \(#\d+ [0-9a-f]{7}\)$/;
const prLine = (oid) => `pr: ${PR_URL} (#${PR_NUMBER} ${oid.slice(0, 7)})`;

module.exports = {
  ROOT, SPY_PRELOAD, ORIGIN, GITLAB_ORIGIN, MR_URL, PR_NUMBER, PR_URL, BRANCH, PR_LINE_RE,
  git, makeRepo, head, commit, amend, prView, mrView, forge, glabForge, isBrowserSpawn, withEnv, prLine,
};
