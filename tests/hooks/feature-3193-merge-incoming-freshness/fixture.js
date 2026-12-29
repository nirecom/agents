"use strict";
// Fixture for tests/hooks/feature-3193-merge-incoming-freshness*.js: a work clone of a bare origin.
// The base commit holds tests/a.sh, tests/b.sh, tests/main-moved.sh and hooks/impl.js. After the clone,
// origin/main moves on: it adds tests/incoming.sh and changes tests/main-moved.sh. The clone sits on
// branch `feature` at the base commit with origin/main fetched. The caller pins the state and plans dirs.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
const { recordedManifest, headOf } = require(path.join(ROOT, "tests", "lib", "review-scope-fixture.js"));
const CLI = path.join(ROOT, "bin", "select-review-scope.js");

const INHERIT = { origin: "session-inherit", provenance: "backfilled" };
const INCOMING = ["tests/incoming.sh", "tests/main-moved.sh"];
const body = (tag) => `#!/usr/bin/env bash\n# Tests: hooks/impl.js\n# ${tag}\n`;

function runGit(repo, args, { allowFail = false } = {}) {
  const r = spawnSync("git", ["-C", repo, "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", timeout: 30000 });
  if (!allowFail && r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
  return r;
}

function configure(repo) {
  for (const kv of [["core.hooksPath", "/dev/null"], ["user.email", "test@example.com"], ["user.name", "Test"], ["core.autocrlf", "false"]]) {
    runGit(repo, ["config", ...kv]);
  }
}

function writeFile(repo, rel, text) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
}

function buildTemplate(dir) {
  const seed = `${dir}/seed`;
  const origin = `${dir}/origin.git`;
  const repo = `${dir}/work`;
  gitInit(seed);
  configure(seed);
  runGit(seed, ["checkout", "-q", "-b", "main"]);
  for (const rel of ["tests/a.sh", "tests/b.sh", "tests/main-moved.sh"]) writeFile(seed, rel, body(`${rel} base`));
  writeFile(seed, "hooks/impl.js", "1;\n");
  runGit(seed, ["add", "-A"]);
  runGit(seed, ["commit", "-q", "-m", "base"]);
  const r = spawnSync("git", ["init", "-q", "--bare", origin], { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`git init --bare: ${r.stderr}`);
  runGit(seed, ["remote", "add", "origin", origin]);
  runGit(seed, ["push", "-q", "origin", "main"]);
  runGit(origin, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  const c = spawnSync("git", ["clone", "-q", "-c", "core.autocrlf=false", "-c", "core.hooksPath=/dev/null", origin, repo], { encoding: "utf8", timeout: 30000 });
  if (c.status !== 0) throw new Error(`git clone: ${c.stderr}`);
  configure(repo);
  writeFile(seed, "tests/incoming.sh", body("incoming from main"));
  writeFile(seed, "tests/main-moved.sh", body("main moved"));
  runGit(seed, ["add", "-A"]);
  runGit(seed, ["commit", "-q", "-m", "main moves on"]);
  runGit(seed, ["push", "-q", "origin", "main"]);
  runGit(repo, ["fetch", "-q", "origin"]);
  runGit(repo, ["checkout", "-q", "-b", "feature"]);
  // The sample hooks are most of the files a copy would carry.
  for (const gitDir of [`${seed}/.git`, origin, `${repo}/.git`]) fs.rmSync(`${gitDir}/hooks`, { recursive: true, force: true });
}

let seq = 0;
// The history is built once and copied per case; the copies differ only in the remote url.
function world(tmp) {
  seq += 1;
  const template = path.join(tmp, "template").replace(/\\/g, "/");
  if (!fs.existsSync(template)) buildTemplate(template);
  const dir = path.join(tmp, `w-${seq}`).replace(/\\/g, "/");
  const sid = `f3193-merge-${seq}`;
  fs.cpSync(template, dir, { recursive: true });
  for (const clone of ["seed", "work"]) {
    const config = `${dir}/${clone}/.git/config`;
    const text = fs.readFileSync(config, "utf8");
    assert.ok(text.includes(`${template}/origin.git`), `fixture: the remote url is in ${config}`);
    fs.writeFileSync(config, text.replaceAll(`${template}/origin.git`, `${dir}/origin.git`));
  }
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  return makeFx(`${dir}/work`, sid, `${dir}/seed`);
}

function makeFx(repo, sid, seed) {
  // advanceMain(edit): one more commit on origin/main, made in the seed clone and fetched here.
  const advanceMain = (edit) => {
    runGit(seed, ["pull", "-q", "--ff-only", "origin", "main"]);
    edit({ dir: seed, write: (rel, text) => writeFile(seed, rel, text), git: (...a) => runGit(seed, a) });
    runGit(seed, ["add", "-A"]);
    runGit(seed, ["commit", "-q", "-m", "main moves again"]);
    runGit(seed, ["push", "-q", "origin", "main"]);
    runGit(repo, ["fetch", "-q", "origin"]);
  };
  const git = (...a) => runGit(repo, a);
  const tryGit = (...a) => runGit(repo, a, { allowFail: true });
  const change = (rel, text) => { writeFile(repo, rel, text); git("add", "--", rel); };
  const head = () => headOf(repo);
  const merging = () => runGit(repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { allowFail: true }).status === 0;
  const isAncestor = (a, b) => runGit(repo, ["merge-base", "--is-ancestor", a, b], { allowFail: true }).status === 0;
  // record(): review_tests complete with the record side's manifest; returns it and the HEAD it was taken at.
  const record = () => {
    const at = head();
    const rec = recordedManifest(sid, repo);
    appendEvents(sid, [
      { kind: "step_annotation", step: "review_tests", key: "review_scope_manifest", value: rec, ...INHERIT },
      { kind: "step_status", step: "review_tests", status: "complete", ...INHERIT },
    ], INHERIT);
    return { rec, at };
  };
  // The plan's precondition: the recorded head is the HEAD the record was taken at, and it lies before
  // the merge (an ancestor of the pre-merge HEAD), so the verify side reaches the merge source.
  const assertRecordedBeforeMerge = ({ rec, at }, preMergeHead) => {
    assert.strictEqual(rec.head, at, `the recorded head is the HEAD at record time: ${JSON.stringify(rec)}`);
    assert.ok(isAncestor(rec.head, preMergeHead), "the recorded head is an ancestor of the pre-merge HEAD");
  };
  const select = () => {
    const res = spawnSync(process.execPath, [CLI, "--session", sid, "--worktree", repo], { encoding: "utf8", timeout: 60000 });
    const lines = String(res.stdout || "").split(/\r?\n/).filter(Boolean);
    const of = (k) => lines.filter((l) => l.startsWith(`${k}\t`)).map((l) => l.slice(k.length + 1));
    const one = (k) => (lines.find((l) => l.startsWith(`${k}=`)) || "").slice(k.length + 1);
    return { status: res.status, stderr: res.stderr, stdout: res.stdout, scope: one("SCOPE"), reason: one("REASON"),
      review: of("REVIEW").map((a) => a.slice(repo.length + 1)), deleted: of("DELETED") };
  };
  const stepStatus = (step) => { const s = stateIo.readState(sid); return ((s && s.steps && s.steps[step]) || {}).status; };
  return { repo, sid, git, tryGit, change, advanceMain, head, merging, isAncestor, record, assertRecordedBeforeMerge, select, stepStatus };
}

// incomingList(r): the path list of a detectIncomingSince / detectMergeIncoming result, sorted.
function incomingList(r) {
  const p = r && (r.paths !== undefined ? r.paths : r);
  return p && typeof p[Symbol.iterator] === "function" ? [...p].sort() : null;
}

module.exports = { world, body, incomingList, INCOMING };
