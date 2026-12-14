#!/usr/bin/env node
// tests/bin/feature-2935-pr-head-sha.js
// Tests: bin/workflow/pr-state, hooks/lib/forge/github.js, hooks/lib/forge/gitlab.js, hooks/lib/forge/stub.js
// Tags: TL2, bin, forge, pr-state, head-sha, user-verified, glab-stub, scope:issue-specific
// TL3 gap: gh and glab are scripted stand-ins (tests/lib/gh-scripted-stub.js); not covered: the
// real gh's headRefOid and the real glab's MR `sha` field over the forge APIs.
// #2935 S9: the forge's one-query PR read returns the PR head SHA (headSha) and `pr-state
// --merge-state` prints it as PR_HEAD_SHA=; the stub forge answers headSha null; a forge failure
// leaves PR_HEAD_SHA empty. USER_VERIFIED compares this SHA with its receipt (S10).
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert/strict");
const { test, after: afterAll } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2935sha-"));
afterAll(() => {
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const PF = require("../lib/pr-forge-fixture");
const REPO = PF.makeRepo(path.join(SCRATCH, "repo"));
const FG = PF.forge(path.join(SCRATCH, "forge"));
const env = () => PF.withEnv(process.env, Object.assign(FG.envOver(), { CLAUDE_CODE_SESSION_ID: "" }));

// The gitlab.com side: its own repo and the glab stand-in (the same scripted stub as gh).
const GL_REPO = PF.makeRepo(path.join(SCRATCH, "gl-repo"), PF.GITLAB_ORIGIN);
const GL = PF.glabForge(path.join(SCRATCH, "glab"));
const glEnv = () => PF.withEnv(process.env, Object.assign(GL.envOver(), { CLAUDE_CODE_SESSION_ID: "", GITLAB_HOSTNAME: "" }));

// mergeState(repo, childEnv) -> the forge answer read in a child (the stand-in is on that child's PATH).
function mergeState(repo, childEnv) {
  const at = repo || REPO;
  const code = `const m=require(${JSON.stringify(path.join(PF.ROOT, "hooks/lib/forge/merge-state.js"))});` +
    `process.stdout.write(JSON.stringify(m.mergeStateForBranch(process.argv[1],{timeoutMs:20000})))`;
  const r = spawnSync(process.execPath, ["-e", code, at], { env: (childEnv || env)(), encoding: "utf8", timeout: 60000, cwd: at });
  assert.equal(r.status, 0, `child failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
}
// prState() -> {rc, out, kv}: bin/workflow/pr-state --merge-state run in the fixture repo.
function prState() {
  const r = spawnSync(process.execPath, [path.join(PF.ROOT, "bin/workflow/pr-state"), "--repo", REPO, "--merge-state"],
    { env: env(), encoding: "utf8", timeout: 60000, cwd: REPO });
  const kv = {};
  for (const l of String(r.stdout || "").split(/\r?\n/)) { const i = l.indexOf("="); if (i > 0) kv[l.slice(0, i)] = l.slice(i + 1); }
  return { rc: r.status, out: r.stdout, err: r.stderr, kv };
}

caseBegin("forge-returns-head-sha", "hooks/lib/forge/github.js");
test("github mergeStateForBranch returns headSha = the PR's headRefOid, in one gh call", () => {
  const oid = PF.head(REPO);
  FG.answer(oid);
  FG.gh.resetCalls();
  const ms = mergeState();
  assert.equal(ms.state, "OPEN", `fixture: the PR reads open: ${JSON.stringify(ms)}`);
  assert.equal(ms.headSha, oid, `headSha: ${JSON.stringify(ms)}`);
  assert.equal(ms.number, String(PF.PR_NUMBER));
  assert.equal(ms.url, PF.PR_URL);
  assert.equal(FG.calls().length, 1, `one gh call: ${JSON.stringify(FG.calls())}`);
});
test("a gh failure answers UNKNOWN with no head SHA (the caller fails closed)", () => {
  FG.fail();
  const ms = mergeState();
  assert.equal(ms.state, "UNKNOWN");
  assert.ok(ms.headSha === null || ms.headSha === undefined || ms.headSha === "", `no head SHA on failure: ${JSON.stringify(ms)}`);
});
caseEnd();

caseBegin("gitlab-forge-returns-head-sha", "hooks/lib/forge/gitlab.js");
test("gitlab mergeStateForBranch returns headSha = the MR's sha, in one glab call", () => {
  const oid = PF.head(GL_REPO);
  GL.answer(oid);
  GL.glab.resetCalls();
  const ms = mergeState(GL_REPO, glEnv);
  assert.equal(ms.state, "OPEN", `fixture: the MR reads open through glab: ${JSON.stringify(ms)}`);
  assert.equal(ms.number, String(PF.PR_NUMBER), JSON.stringify(ms));
  assert.equal(ms.url, PF.MR_URL, JSON.stringify(ms));
  assert.equal(ms.headSha, oid, `headSha: ${JSON.stringify(ms)}`);
  assert.equal(GL.calls().length, 1, `one glab call: ${JSON.stringify(GL.calls())}`);
});
test("a glab failure answers UNKNOWN with no head SHA (the caller fails closed)", () => {
  GL.fail();
  GL.glab.resetCalls();
  const ms = mergeState(GL_REPO, glEnv);
  assert.equal(GL.calls().length, 1, `fixture: glab was asked: ${JSON.stringify(GL.calls())}`);
  assert.equal(ms.state, "UNKNOWN", JSON.stringify(ms));
  assert.ok(ms.headSha === null || ms.headSha === undefined || ms.headSha === "", `no head SHA on failure: ${JSON.stringify(ms)}`);
});
caseEnd();

caseBegin("stub-forge-head-sha-null", "hooks/lib/forge/stub.js");
test("the stub forge answers headSha null", () => {
  const { codehostStub } = require(path.join(PF.ROOT, "hooks/lib/forge/stub.js"));
  const ms = codehostStub.mergeStateForBranch(REPO);
  assert.ok(Object.prototype.hasOwnProperty.call(ms, "headSha"), `headSha key present: ${JSON.stringify(ms)}`);
  assert.equal(ms.headSha, null);
});
caseEnd();

caseBegin("pr-state-prints-head-sha", "bin/workflow/pr-state");
test("pr-state --merge-state prints PR_HEAD_SHA=<head> beside the existing lines", () => {
  const oid = PF.head(REPO);
  FG.answer(oid);
  const r = prState();
  assert.equal(r.rc, 0, r.err);
  assert.equal(r.kv.PR_STATE, "OPEN", r.out);
  assert.equal(r.kv.PR_URL, PF.PR_URL, r.out);
  assert.equal(r.kv.PR_HEAD_SHA, oid, `PR_HEAD_SHA line: ${r.out}`);
});
test("pr-state --merge-state on a gh failure prints an empty PR_HEAD_SHA and exits 0", () => {
  FG.fail();
  const r = prState();
  assert.equal(r.rc, 0, r.err);
  assert.equal(r.kv.PR_STATE, "UNKNOWN", r.out);
  assert.ok(Object.prototype.hasOwnProperty.call(r.kv, "PR_HEAD_SHA"), `PR_HEAD_SHA line present: ${r.out}`);
  assert.equal(r.kv.PR_HEAD_SHA, "", r.out);
});
caseEnd();
