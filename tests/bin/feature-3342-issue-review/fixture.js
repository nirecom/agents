"use strict";
// tests/bin/feature-3342-issue-review/fixture.js — shared by the feature-3342 tests that run
// bin/github-issues/issue-review (#3342): survey artifacts, replies, a scripted gh, the CLI itself.
// candidate-relations.sh is the real one; only gh is replaced, so no call leaves this machine.

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeStubGh } = require("../../lib/gh-scripted-stub");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const CLI = path.join(ROOT, "bin", "github-issues", "issue-review");
const REPO = "example/app";
const TITLE = "Parser drops the last row";

const fwd = (p) => p.replace(/\\/g, "/");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "f3342-review-"));
const plans = path.join(tmp, "plans");
fs.mkdirSync(plans);
const gh = makeStubGh(path.join(tmp, "gh"));
const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });

let seq = 0;
const newSid = () => `f3342-review-${++seq}`;
const fileName = (name) => path.join(tmp, `${++seq}-${name}`);
function writeFile(name, text) {
  const file = fileName(name);
  fs.writeFileSync(file, text);
  return fwd(file);
}

const candidate = (number, over) => ({ number, title: `candidate ${number}`, state: "open", body: `body of ${number}`, labels: [],
  relation_status: "resolved", parent_number: null, parent_is_meta: false, has_sub_issues: false, ...over });
const survey = (over) => ({ schema_version: 3, verdict: "none", target: null, children: [], related: [], reason: "Nothing overlaps.",
  same_fix: false, candidates: [candidate(11), candidate(12)], target_repo: REPO, relations_mode: "batched",
  proposal: { title: TITLE, background: "The parser stops one row early.", changes: "- Read up to the last row" }, ...over });
const bulkSurvey = (over) => survey({ verdict: "bulk-sub-of", target: 50, candidates: [], ...over });
const answer = (over) => ({ verdict: "none", target: null, children: [], related: [], reason: "No candidate covers it.",
  worth_filing: true, same_fix: false, severity: "MEDIUM", ...over });

function cli(args, over = {}) {
  const env = { ...process.env, ...gh.env, WORKFLOW_PLANS_DIR: plans, WORKFLOW_STATE_DIR: path.join(tmp, "state"), HOME: tmp, USERPROFILE: tmp, ...over };
  for (const key of ["CLAUDE_CODE_SESSION_ID", "GH_REPO"]) delete env[key];
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env, cwd: tmp, timeout: 90000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
const kvOf = (text) => Object.fromEntries(text.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

// request(artifact, {sid, manifest, env}) -> the request the CLI opened, with the paths it printed.
function request(artifact, { sid = newSid(), manifest, env } = {}) {
  const file = writeFile("survey.json", JSON.stringify(artifact));
  const r = cli(["request", "--artifact", file, "--session", sid, ...(manifest ? ["--manifest", manifest] : [])], env);
  assert.strictEqual(r.code, 0, `issue-review request: ${r.stderr}`);
  const kv = kvOf(r.stdout);
  for (const key of ["REQUEST_ID", "MATERIAL_PATH", "REPLY_PATH"]) assert.ok(kv[key], `issue-review request printed no ${key}=: ${r.stdout}`);
  return { ...r, sid, file, manifest, id: kv.REQUEST_ID, material: kv.MATERIAL_PATH, reply: kv.REPLY_PATH };
}

// settle(req, reply, opts): reply is an object (written with the request id), a string (written as it is)
// or undefined (no file); `out` replaces the new path the final artifact goes to.
// -> the process result, the parsed REVIEW_STATUS line and the final artifact.
function settle(req, reply, { body, reviewer = ["--reviewer-kind", "anthropic", "--model", "sonnet"], extra = [], env, out = fwd(fileName("final.json")) } = {}) {
  if (reply !== undefined) fs.writeFileSync(req.reply, typeof reply === "string" ? reply : JSON.stringify({ request_id: req.id, ...reply }));
  const r = cli(["settle", "--artifact", req.file, "--out", out, "--request-id", req.id, "--reply", req.reply,
    ...(body ? ["--body-file", body] : []), ...(req.manifest ? ["--manifest", req.manifest] : []),
    ...reviewer, "--session-model", "opus", "--session-model-source", "transcript", ...extra], env);
  const [, status, reason] = /^REVIEW_STATUS=(\S+) REASON=(.*)$/m.exec(r.stdout) || [];
  const final = fs.existsSync(out) && fs.statSync(out).isFile() ? JSON.parse(fs.readFileSync(out, "utf8")) : null;
  return { ...r, out, status, reason, final };
}

// The gh of a repository: issues by number, and pull requests. As on GitHub, GraphQL `issue(number:)`
// answers null for a pull request while `gh issue view` still prints it.
function ghIssues({ issues = {}, pulls = [], repo = REPO, view, graphql } = {}) {
  const [owner, name] = repo.split("/");
  const node = ([n, i]) => [`c${n}`, { number: Number(n), state: "OPEN",
    parent: i.parent ? { number: i.parent, state: "OPEN", labels: { nodes: i.meta ? [{ name: "meta" }] : [] } } : null, subIssues: { totalCount: 0 } }];
  const viewOf = (n, i) => ({ match: `^issue view ${n}\\b.*--repo ${repo}( |$)`, stdout: { number: Number(n), title: i.title || `issue ${n}`,
    body: i.body || `text of ${n}`, state: i.state || "OPEN", labels: [], ...i.view } });
  gh.resetCalls();
  gh.setSpec({ rules: [
    graphql || { match: `^api graphql .*owner: *"${owner}", *name: *"${name}"`,
      stdout: { data: { repository: Object.fromEntries(Object.entries(issues).map(node)) }, errors: [{ message: "some numbers have no issue" }] }, exit: 1 },
    ...(view ? [view] : []),
    ...Object.entries(issues).map(([n, i]) => viewOf(n, i)), ...pulls.map((n) => viewOf(n, { title: `pull ${n}` })),
  ], fallback: { stderr: "not found", exit: 1 } });
}

const viewed = () => gh.calls().filter((c) => c.args[0] === "issue" && c.args[1] === "view").map((c) => Number(c.args[2])).sort((a, b) => a - b);

module.exports = { ROOT, CLI, REPO, TITLE, tmp, plans, gh, cleanup, fwd, newSid, writeFile, candidate, survey, bulkSurvey, answer, cli, request, settle, ghIssues, viewed };
