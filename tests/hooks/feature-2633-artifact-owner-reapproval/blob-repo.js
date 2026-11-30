"use strict";
// Temp-repo helpers for ./code-blob-cases.js: a repo on a feature branch off main, so the
// code side (computeInputVersion) has a merge base. Requires the caller's isolate() first.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const FP = path.join(ROOT, "hooks/lib/diff-fingerprint");
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), "f3170-blob-"));
let seq = 0;

function git(dir, ...args) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return String(r.stdout || "").trim();
}

function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["core.autocrlf", "false"], ["core.safecrlf", "false"],
    ["commit.gpgsign", "false"], ["user.email", "t@example.invalid"], ["user.name", "tester"]]) git(dir, "config", k, v);
}

// repo(files) -> dir: files committed on main, then a feature branch checked out.
function repo(files) {
  const d = path.join(BASE, `repo-${++seq}`);
  initRepo(d);
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), body);
  }
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "seed");
  git(d, "checkout", "-q", "-b", "feature/blob");
  return d;
}

// nestedRepo(dir) -> a repo with one commit at dir; commit(dir, tag) adds another commit there.
function nestedRepo(dir) {
  initRepo(dir);
  commit(dir, "c1");
  return dir;
}
function commit(dir, tag) {
  fs.writeFileSync(path.join(dir, "n.txt"), `${tag}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", tag);
}

const write = (d, rel, body) => fs.writeFileSync(path.join(d, rel), body);
const version = (d) => require(FP).computeInputVersion(d);
const cleanup = () => fs.rmSync(BASE, { recursive: true, force: true });

// planKey(sid, names) / freshness(cwd, sid) -> the plan side over WORKFLOW_PLANS_DIR.
const planKey = (sid, names) => require(FP).computeArtifactKey(process.env.WORKFLOW_PLANS_DIR, sid, names);
const freshness = (cwd, sid) => require(FP).computeFreshnessKey(cwd, process.env.WORKFLOW_PLANS_DIR, sid);
const writePlan = (sid, name) => fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${name}.md`), `# ${name}\nbody\n`);

// writeSteps(sid, steps) -> a workflow state file holding step_status events for the plan session.
function writeSteps(sid, steps) {
  const at = new Date().toISOString();
  const events = Object.entries(steps).map(([step, status], i) => ({ kind: "step_status", step, status, at, provenance: "observed", origin: "test-fixture", seq: i + 1 }));
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), JSON.stringify({
    version: 2, session_id: sid, created_at: at, session_start_context: { cwd: process.cwd(), git_branch: "feature/blob" }, workflow_type: "wf-code", events,
  }));
}
const writeCorrupt = (sid) => fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), "{ not json");
const newSid = () => crypto.randomUUID();

module.exports = { BASE, git, repo, nestedRepo, commit, write, version, cleanup, planKey, freshness, writePlan, writeSteps, writeCorrupt, newSid };
