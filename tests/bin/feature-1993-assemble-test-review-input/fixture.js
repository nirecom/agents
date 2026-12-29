"use strict";
// Fixture shared by tests/bin/feature-1993-assemble-test-review-input.js and its -delta.js sibling. Each entry
// runs isolate() before any case, so the state modules are required lazily and resolve the pinned WORKFLOW_STATE_DIR.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const CLI = path.join(ROOT, "bin", "assemble-test-review-input.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f1993-atri-"));
const cleanup = () => fs.rmSync(TMP, { recursive: true, force: true });

const H_TARGETS = "## Review targets";
const H_DELETED = "## Deleted tests (paths only, do not Read)";
const H_INVENTORY = "## Test inventory (paths only)";

function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `fixture: git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
}
function write(repo, rel, body) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), body);
}
// writeMany(repo) -> the 6 staged test paths, sorted: a list of more than 300 characters. The names are long
// because the tool starts git for each path.
function writeMany(repo) {
  const paths = Array.from({ length: 6 }, (_, i) => `tests/many-${i}-${"x".repeat(50)}.sh`);
  for (const p of paths) write(repo, p, "echo x\n");
  git(repo, "add", "tests");
  return paths;
}
let seq = 0;
const templates = new Map();
// repo(files) — main holds README.md plus <files> (rel -> body); HEAD is feature/x, no own commits. A copy of
// the repo first made for the same <files>: a copy starts no git.
function repo(files = {}) {
  const key = JSON.stringify(files);
  if (!templates.has(key)) templates.set(key, newRepo(path.join(TMP, `template${templates.size}`), files));
  seq += 1;
  const dir = path.join(TMP, `r${seq}`);
  fs.cpSync(templates.get(key), dir, { recursive: true, preserveTimestamps: true });
  return dir;
}
function newRepo(dir, files) {
  fs.mkdirSync(dir);
  gitInit(dir);
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "checkout", "-q", "-b", "main");
  write(dir, "README.md", "readme\n");
  for (const [rel, body] of Object.entries(files)) write(dir, rel, body);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "initial");
  git(dir, "checkout", "-q", "-b", "feature/x");
  return dir;
}
// run(dir, env) — a fresh session id and output path; a stale output is planted first so every
// stop can be checked for "no old input left behind".
function run(dir, env = {}, sid = `f1993-atri-${seq}`, cli = CLI) {
  assert.ok(fs.existsSync(cli), `bin/assemble-test-review-input.js is not implemented yet (${cli})`);
  const out = path.join(TMP, `${sid}-test-review.md`);
  fs.writeFileSync(out, "STALE INPUT\n");
  const res = spawnSync(process.execPath, [cli, "--session", sid, "--worktree", dir, "--output", out], {
    cwd: dir, encoding: "utf8", timeout: 60000,
    env: { ...process.env, DEFAULT_BRANCHES: "main", REVIEW_TESTS_FULL_SCAN: "", ...env },
  });
  const text = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : null;
  return { res, out, text };
}
// runLimited(dir, chars, sid) — run() by a copy of the tool whose own code-point limit is <chars>: the tool reads
// the limit beside itself, and a list longer than the real one needs thousands of files.
const CHAR_MARGIN = 262144;
let copy = null;
function runLimited(dir, chars, sid) {
  if (!copy) {
    copy = path.join(TMP, "limited");
    for (const d of ["bin", "hooks"]) fs.cpSync(path.join(ROOT, d), path.join(copy, d), { recursive: true });
  }
  const guard = path.join(copy, "bin", "lib", "cli-exec-guard.sh");
  const src = fs.readFileSync(guard, "utf8");
  const body = src.replace(/^CODEX_INPUT_CHAR_LIMIT=\d+/m, `CODEX_INPUT_CHAR_LIMIT=${CHAR_MARGIN + chars}`);
  assert.ok(body.includes(`CODEX_INPUT_CHAR_LIMIT=${CHAR_MARGIN + chars}`), "fixture: the limit is set in the copy");
  fs.writeFileSync(guard, body);
  return run(dir, {}, sid, path.join(copy, "bin", "assemble-test-review-input.js"));
}
// section(text, heading) — the body between <heading> and the next "## " heading.
function section(text, heading) {
  const i = text.indexOf(heading);
  assert.ok(i >= 0, `missing section ${heading}`);
  const rest = text.slice(i + heading.length);
  const j = rest.search(/^## /m);
  return j < 0 ? rest : rest.slice(0, j);
}
function assertStopped(r, rc) {
  assert.strictEqual(r.res.status, rc, `rc ${r.res.status}, want ${rc}: ${r.res.stderr}`);
  assert.strictEqual(r.text, null, "the output file must not exist after a stop (stale input removed)");
}
const assertWritten = (r) => assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
const linesOn = (text, rel) => text.split("\n").filter((l) => l.includes(rel));
// assertListed(text, rel, {lines, bytes, state}) — one line of Review targets holds the path and its size;
// the sizes are free-standing numbers, state is "added" or "modified".
function assertListed(text, rel, { lines, bytes, state }) {
  const at = linesOn(section(text, H_TARGETS), rel);
  assert.strictEqual(at.length, 1, `${rel} is on one line: ${JSON.stringify(at)}`);
  const rest = at[0].replace(rel, "");
  assert.deepStrictEqual((rest.match(/\d+/g) || []).map(Number).sort((a, b) => a - b), [lines, bytes].sort((a, b) => a - b), at[0]);
  assert.deepStrictEqual(rest.match(/\b(added|modified)\b/g), [state], at[0]);
}

const stateIo = () => require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
const appendEvents = (...a) => require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js")).appendEvents(...a);
const seedState = (sid) => stateIo().writeState(sid, stateIo().createInitialState(sid, { cwd: "." }));

// recordReview(dir, sid, edit) — a session whose review_tests recorded the current index; edit(files)
// may rewrite the recorded oids (a path -> oid map) before the manifest is stored.
function recordReview(dir, sid, edit) {
  const { computeReviewScopeManifest } = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
  seedState(sid);
  const m = computeReviewScopeManifest(dir, { sessionId: sid });
  assert.strictEqual(m.ok, true, `fixture: manifest ${JSON.stringify(m)}`);
  const files = edit ? edit({ ...m.files }) : m.files;
  appendEvents(sid, [{
    kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
    value: require("../../lib/review-scope-fixture").manifestOf({ ...m, files }), provenance: "observed", origin: "review-tests-complete",
  }]);
}
const control = (sid, name) => require(path.join(ROOT, "hooks", "workflow-state", "state-io", "control-dir.js")).controlPath(sid, name);

// recordRef(dir, sid, files) — the review-baseline record refs/agents-review/<sid>/test-review:
// a commit whose tree holds each rel -> blob(body) of <files> (detail Step 1 layout, built with plain git).
function recordRef(dir, sid, files) {
  const env = { ...process.env, GIT_INDEX_FILE: path.join(TMP, `${sid}.ref-index`) };
  const g = (...args) => {
    const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", env });
    assert.strictEqual(r.status, 0, `fixture: git ${args.join(" ")} failed: ${r.stderr}`);
    return r.stdout.trim();
  };
  const entries = Object.entries(files).flatMap(([rel, body]) => {
    const oid = spawnSync("git", ["-C", dir, "hash-object", "-w", "--stdin"], { input: body, encoding: "utf8" }).stdout.trim();
    return ["--cacheinfo", `100644,${oid},${rel}`];
  });
  g("update-index", "--add", ...entries);
  const commit = g("commit-tree", g("write-tree"), "-m", "review-baseline record");
  g("update-ref", `refs/agents-review/${sid}/test-review`, commit);
}

module.exports = {
  ROOT, CLI, TMP, H_TARGETS, H_DELETED, H_INVENTORY, CHAR_MARGIN, cleanup, git, write, writeMany, repo, run, runLimited, section, assertStopped,
  assertWritten, linesOn, assertListed, stateIo, appendEvents, seedState, recordReview, control, recordRef,
};
