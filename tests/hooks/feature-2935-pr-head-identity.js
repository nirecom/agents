#!/usr/bin/env node
// tests/hooks/feature-2935-pr-head-identity.js
// Tests: hooks/lib/forge/merge-state.js, hooks/lib/presentation-receipt/match.js
// Tags: TL1, hooks, forge, merge-state, head-sha, presentation-receipt, receipt-match, identity, scope:issue-specific
// TL3 gap: mergeStateForLocalHead reads a real fixture git repo; the forge answer itself is hand-built
// (no gh / glab). The forge spawns are covered by feature-2935-pr-head-sha.js.
// #2935: the forge answer carries the PR head commit (headSha), which the release receipt records as
// its identity; a PR built from another commit than the local HEAD is demoted with headSha null. A
// receipt matches only on the identity shown (content for a plan, head for a PR).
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
const M = require(path.join(ROOT, "hooks/lib/presentation-receipt/match.js"));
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

caseBegin("receipt-identity-match", "hooks/lib/presentation-receipt/match.js");
test("identityValue: content wins over head, the head is lowercased, nothing reads as empty", () => {
  const cases = [
    { name: "content", id: { contentSha: "c1" }, want: "content:c1" },
    { name: "head lowercased", id: { headSha: "ABCDEF" }, want: "head:abcdef" },
    { name: "content over head", id: { contentSha: "c1", headSha: SHA }, want: "content:c1" },
    { name: "empty content falls to head", id: { contentSha: "", headSha: SHA }, want: `head:${SHA}` },
    { name: "empty", id: {}, want: "" },
    { name: "null", id: null, want: "" },
    { name: "non-string", id: { headSha: 42 }, want: "" },
  ];
  for (const { name, id, want } of cases) assert.equal(M.identityValue(id), want, name);
});
test("validLink: url only as http(s); path only as the plan's own path; a PR has no path link", () => {
  const plan = path.join(SCRATCH, "plan.md");
  const cases = [
    { name: "https url", link: { kind: "url", value: URL }, abs: null, want: true },
    { name: "http url", link: { kind: "url", value: "http://x.invalid/a" }, abs: null, want: true },
    { name: "ftp url", link: { kind: "url", value: "ftp://x.invalid/a" }, abs: null, want: false },
    { name: "plan's own path", link: { kind: "path", value: plan }, abs: plan, want: true },
    { name: "another path", link: { kind: "path", value: path.join(SCRATCH, "other.md") }, abs: plan, want: false },
    { name: "path for a PR", link: { kind: "path", value: plan }, abs: null, want: false },
    { name: "unknown kind", link: { kind: "file", value: plan }, abs: plan, want: false },
    { name: "empty value", link: { kind: "url", value: "" }, abs: null, want: false },
    { name: "no link", link: null, abs: null, want: false },
  ];
  for (const { name, link, abs, want } of cases) assert.equal(M.validLink(link, abs), want, name);
});
test("wellFormed: recordId, identity, anchorUuid and writtenAt are required; a PR needs a url link", () => {
  const plan = path.join(SCRATCH, "plan.md");
  const pr = { recordId: "r1", identity: { headSha: SHA }, link: { kind: "url", value: URL }, anchorUuid: "", writtenAt: "t" };
  const pl = { recordId: "r1", identity: { contentSha: "c1" }, absPath: plan, link: { kind: "path", value: plan }, anchorUuid: "u", writtenAt: "t" };
  const without = (o, k) => { const c = Object.assign({}, o); delete c[k]; return c; };
  assert.equal(M.wellFormed(pr, false), true, "PR receipt");
  assert.equal(M.wellFormed(pl, true), true, "plan receipt");
  for (const k of ["recordId", "identity", "anchorUuid", "writtenAt"]) {
    assert.equal(M.wellFormed(without(pr, k), false), false, `PR without ${k}`);
    assert.equal(M.wellFormed(without(pl, k), true), false, `plan without ${k}`);
  }
  assert.equal(M.wellFormed(Object.assign({}, pr, { identity: {} }), false), false, "an empty identity");
  assert.equal(M.wellFormed(Object.assign({}, pr, { link: { kind: "path", value: plan } }), false), false, "PR with a path link");
  assert.equal(M.wellFormed(without(pl, "absPath"), true), false, "plan without absPath");
  for (const bad of [null, [], "r"]) assert.equal(M.wellFormed(bad, false), false, JSON.stringify(bad));
});
test("matchReceipt: a PR receipt matches on its head only; a plan on path, link, then content", () => {
  const plan = path.join(SCRATCH, "plan.md");
  const prR = { recordId: "r1", identity: { headSha: SHA }, link: { kind: "url", value: URL } };
  const plR = { recordId: "r2", identity: { contentSha: "c1" }, absPath: plan, link: { kind: "url", value: URL } };
  const cases = [
    { name: "PR same head", r: prR, c: { identity: { headSha: SHA } }, want: { ok: true } },
    { name: "PR head case-insensitive", r: prR, c: { identity: { headSha: SHA.toUpperCase() } }, want: { ok: true } },
    { name: "PR moved head", r: prR, c: { identity: { headSha: "b".repeat(40) } }, want: { ok: false, cause: "content" } },
    { name: "PR no current head", r: prR, c: { identity: {} }, want: { ok: false, cause: "content" } },
    { name: "PR head vs content", r: prR, c: { contentSha: SHA }, want: { ok: false, cause: "content" } },
    { name: "receipt without identity", r: { recordId: "r" }, c: { identity: { headSha: SHA } }, want: { ok: false, cause: "content" } },
    { name: "plan matches", r: plR, c: { absPath: plan, link: { kind: "url", value: URL }, contentSha: "c1" }, want: { ok: true } },
    { name: "plan other path", r: plR, c: { absPath: path.join(SCRATCH, "x.md"), link: plR.link, contentSha: "c1" }, want: { ok: false, cause: "path" } },
    { name: "plan other link", r: plR, c: { absPath: plan, link: { kind: "url", value: `${URL}9` }, contentSha: "c1" }, want: { ok: false, cause: "link" } },
    { name: "plan edited", r: plR, c: { absPath: plan, link: plR.link, contentSha: "c2" }, want: { ok: false, cause: "content" } },
    { name: "plan identity object wins", r: plR, c: { absPath: plan, link: plR.link, identity: { contentSha: "c1" }, contentSha: "c2" }, want: { ok: true } },
    { name: "nothing", r: null, c: null, want: { ok: false, cause: "content" } },
  ];
  for (const { name, r, c, want } of cases) assert.deepEqual(M.matchReceipt(r, c), want, name);
});
caseEnd();
