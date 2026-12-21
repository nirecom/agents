#!/usr/bin/env node
// tests/hooks/feature-2935-pr-head-identity.js
// Tests: hooks/lib/forge/merge-state.js
// Tags: TL1, hooks, forge, merge-state, head-sha, identity, scope:issue-specific
// TL3 gap: mergeStateForLocalHead reads a real fixture git repo; the forge answer itself is hand-built
// (no gh / glab). The forge spawns are covered by feature-2935-pr-head-sha.js.
// #2935: the forge answer carries the PR head commit (headSha), the version a release approval is bound
// to; a PR built from another commit than the local HEAD is demoted with headSha null.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert/strict");
const { test, after: afterAll } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2935phi-"));
delete process.env.CLAUDE_CODE_SESSION_ID;
process.chdir(SCRATCH);
afterAll(() => {
  process.chdir(os.tmpdir());
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const ROOT = path.resolve(__dirname, "..", "..");
const MS = require(path.join(ROOT, "hooks/lib/forge/merge-state.js"));
const PF = require("../lib/pr-forge-fixture");

const SHA = "a".repeat(40);
const URL = "https://github.com/example/demo/pull/7";
const NONE_SHAPE = { state: "NONE", number: "", mergeState: "", url: "", headSha: null, error: "" };

caseBegin("forge-answer-head-sha", "hooks/lib/forge/merge-state.js");
test("noneMergeState: the no-PR answer with headSha null, a fresh object every call", () => {
  const a = MS.noneMergeState();
  assert.deepEqual(a, NONE_SHAPE);
  a.state = "OPEN";
  assert.deepEqual(MS.noneMergeState(), NONE_SHAPE, "a caller's mutation leaked into the next answer");
});
test("headShaOf: a non-empty string passes through, anything else is null", () => {
  const cases = [[SHA, SHA], ["ABC", "ABC"], ["", null], [null, null], [undefined, null], [42, null], [{}, null]];
  for (const [oid, want] of cases) assert.equal(MS.headShaOf(oid), want, JSON.stringify(oid));
});
test("unknownMergeState: headSha null and the error kept (or the default)", () => {
  assert.deepEqual(MS.unknownMergeState("gh down"), { state: "UNKNOWN", number: "", mergeState: "", url: "", headSha: null, error: "gh down" });
  assert.equal(MS.unknownMergeState().error, "unknown forge failure");
  assert.equal(MS.unknownMergeState().headSha, null);
});
test("mergeStateForLocalHead: kept on the local HEAD, demoted with headSha null otherwise", () => {
  const repo = PF.makeRepo(path.join(SCRATCH, "repo"));
  const local = PF.head(repo);
  const open = (oid) => ({ state: "OPEN", number: "7", mergeState: "CLEAN", url: URL, headSha: MS.headShaOf(oid), error: "" });
  const same = open(local);
  assert.equal(MS.mergeStateForLocalHead(repo, same, local), same, "an answer on the local HEAD is returned as is");
  const upper = open(local.toUpperCase());
  assert.equal(MS.mergeStateForLocalHead(repo, upper, local.toUpperCase()), upper, "the oid compares case-insensitively");
  assert.deepEqual(MS.mergeStateForLocalHead(repo, open("f".repeat(40)), "f".repeat(40)), NONE_SHAPE, "another commit");
  for (const bad of ["", "not-a-sha", "abc123", null]) {
    const r = MS.mergeStateForLocalHead(repo, open(bad), bad);
    assert.equal(r.state, "UNKNOWN", `oid ${JSON.stringify(bad)}`);
    assert.equal(r.headSha, null, `oid ${JSON.stringify(bad)}`);
    assert.match(r.error, /unreadable/);
  }
  const none = MS.noneMergeState();
  assert.equal(MS.mergeStateForLocalHead(repo, none, "f".repeat(40)), none, "NONE is not compared");
});
caseEnd();
