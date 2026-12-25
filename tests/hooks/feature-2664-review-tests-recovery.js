"use strict";
// Tests: hooks/workflow-state/state-io/review-tests.js, hooks/workflow-mark/review-tests-handler.js
// Tags: TL2, workflow, review-tests, warnings-accepted, recovery, fallback-raw, scope:issue-specific, unreviewed, accept-sentinel
// #2664 item 2 — WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED recovers an in_progress review_tests not
// only after a terminal exit (rc 2/6) but also after exit 1/5 (continuing marker) and after an
// exit 3 fallback (any verdict since #3123 D3) — each only while the review scope still matches the
// fingerprint the marker pinned (T-RT1..T-RT10d). The refusal cases and the #2842 unreviewed
// recoveries (UA-*) live in feature-2478-review-tests-unreviewed-recovery.js (moved there for time).
// TL3 gap (what this test does NOT catch):
// - the real run-codex-review-loop.sh writing the markers (tests/skills/feature-2664-review-tests-continuing-marker.sh)
// - a real claude -p session firing the PostToolUse hook for the ACCEPTED sentinel
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const F = require("../lib/review-tests-recovery-fixture").make();
after(() => { restore(); F.cleanup(); });
const { PLANS, repo, fp, seed, marker, fallbackRaw, ownWsid, send, status, recoverySources, approvalTrace, sidOf,
  assertRecovered } = F;

caseBegin("rt-continuing-marker-recovers", "hooks/workflow-state/state-io/review-tests.js");
test("control: terminal rc 6 recovers through this fixture (line 2 is not compared)", () => {
  const d = repo();
  const sid = sidOf("t6");
  seed(sid);
  marker(sid, "terminal", "6", "not-the-fingerprint");
  const out = send(sid, d);
  assert.strictEqual(status(sid), "complete", `restored to complete (${out})`);
});
// #3143 S10: the loop no longer exits 5, but a marker written before that change still carries
// rc 5. It stays accepted as a legacy continuing marker on purpose; it is not in T-RT6's fail-closed set.
for (const rc of ["1", "5"]) {
  test(`T-RT${rc === "1" ? 1 : 2}: continuing rc ${rc} pinned to the current scope -> complete (source continuing-${rc})`, () => {
    const d = repo();
    const sid = sidOf(`c${rc}`);
    seed(sid);
    const m = marker(sid, "continuing", rc, fp(d, sid));
    const out = send(sid, d);
    assert.strictEqual(status(sid), "complete", `restored to complete (${out})`);
    assert.ok(recoverySources(sid).includes(`continuing-${rc}`), `the recovery event records source continuing-${rc}`);
    assert.ok(!fs.existsSync(m), "accepting ends the review: the continuing marker is removed");
  });
}
caseEnd();

caseBegin("rt-fallback-needs-revision-recovers", "hooks/workflow-state/state-io/review-tests.js");
test("T-RT3: terminal rc 3 + a newer fallback-raw whose verdict is NEEDS_REVISION (= WARNINGS) under the wsid -> complete (source fallback-3)", () => {
  const wsid = `${sidOf("w")}wf`;
  const d = repo(wsid);
  const sid = sidOf("f3");
  seed(sid);
  ownWsid(wsid, sid);
  fallbackRaw(wsid, "NEEDS_REVISION", marker(sid, "terminal", "3", fp(d, sid)));
  const out = send(sid, d, wsid);
  assert.strictEqual(status(sid), "complete", `restored to complete (${out})`);
  assert.ok(recoverySources(sid).includes("fallback-3"), "the recovery event records source fallback-3");
});
test("T-RT8: no wsid resolves -> the fallback-raw under the CC session id is used", () => {
  const d = repo();
  const sid = sidOf("f8");
  seed(sid);
  fallbackRaw(sid, "NEEDS_REVISION", marker(sid, "terminal", "3", fp(d, sid)));
  const out = send(sid, d);
  assert.strictEqual(status(sid), "complete", `restored to complete (${out})`);
});
caseEnd();

caseBegin("rt-fallback-any-verdict-recovers", "hooks/workflow-state/state-io/review-tests.js");
test("T-RT4 (#3123 D3): rc 3 pinned with a newer fallback-raw of any content (APPROVED / INPUT_ERROR / empty / garbage) -> complete (source fallback-3)", () => {
  const scenes = [["approved", "APPROVED"], ["inputerror", "INPUT_ERROR tests/x.sh"], ["empty", ""], ["garbage", "LGTM ship it"]];
  for (const [label, first] of scenes) {
    const d = repo();
    const sid = sidOf(`f4${label}`);
    seed(sid);
    fallbackRaw(sid, first, marker(sid, "terminal", "3", fp(d, sid)));
    assertRecovered(sid, send(sid, d), "fallback-3", label);
  }
});
test("T-RT9 (#3123 D3): the first fallback-raw found (owned wsid, APPROVED) is the one used -> complete (source fallback-3)", () => {
  const wsid = `${sidOf("w9")}wf`;
  const d = repo(wsid);
  const sid = sidOf("f9");
  seed(sid);
  ownWsid(wsid, sid);
  const m = marker(sid, "terminal", "3", fp(d, sid));
  fallbackRaw(wsid, "APPROVED", m);
  fallbackRaw(sid, "NEEDS_REVISION", m);
  assertRecovered(sid, send(sid, d, wsid), "fallback-3", "wsid APPROVED");
});
test("T-RT10: a wsid whose context does not record this CC session is another session's — its fallback-raw is not used", () => {
  const wsid = `${sidOf("w10")}wf`;
  const d = repo(wsid);
  const sid = sidOf("f10");
  seed(sid);
  fs.writeFileSync(path.join(PLANS, `${wsid}-context.md`), "# context\n\nsession: some-other-session\n");
  const m = marker(sid, "terminal", "3", fp(d, sid));
  fallbackRaw(wsid, "NEEDS_REVISION", m);
  const out = send(sid, d, wsid);
  assert.strictEqual(status(sid), "in_progress", `foreign NEEDS_REVISION ignored (${out})`);
});
test("T-RT10: with a foreign wsid, the CC-id fallback-raw is judged instead", () => {
  const wsid = `${sidOf("w10b")}wf`;
  const d = repo(wsid);
  const sid = sidOf("f10b");
  seed(sid);
  const m = marker(sid, "terminal", "3", fp(d, sid));
  fallbackRaw(wsid, "APPROVED", m);
  fallbackRaw(sid, "NEEDS_REVISION", m);
  const out = send(sid, d, wsid);
  assert.strictEqual(status(sid), "complete", `restored to complete (${out})`);
});
test("T-RT10c (C1): a foreign wsid whose context holds only a prefix-truncated CC id does not own it -> its fallback-raw is ignored", () => {
  const wsid = `${sidOf("w10c")}wf`;
  const d = repo(wsid);
  const sid = sidOf("f10c");
  seed(sid);
  fs.writeFileSync(path.join(PLANS, `${wsid}-context.md`), `# context\n\nsession: ${sid.slice(0, -2)}\nprefix: ${sid.slice(0, 4)}\n`);
  const m = marker(sid, "terminal", "3", fp(d, sid));
  fallbackRaw(wsid, "NEEDS_REVISION", m);
  const before = approvalTrace(sid);
  const out = send(sid, d, wsid);
  assert.strictEqual(status(sid), "in_progress", `partial id is not ownership (${out})`);
  assert.strictEqual(approvalTrace(sid), before, "no approval event is added");
  assert.strictEqual(recoverySources(sid), "", "no recovery event exists");
});
test("T-RT10d: a foreign wsid whose context holds a longer id or only a quoted mention of the CC id does not own it -> its fallback-raw is ignored", () => {
  const bodies = [
    ["longer", (sid) => `# context\nsession-id: ${sid}-extra\n`],
    ["quoted", (sid) => `# context\n> was session-id: ${sid} earlier\nnote: ${sid}\n`],
  ];
  for (const [label, body] of bodies) {
    const wsid = `${sidOf(`w10d${label}`)}wf`;
    const d = repo(wsid);
    const sid = sidOf(`f10d${label}`);
    seed(sid);
    fs.writeFileSync(path.join(PLANS, `${wsid}-context.md`), body(sid));
    const m = marker(sid, "terminal", "3", fp(d, sid));
    fallbackRaw(wsid, "NEEDS_REVISION", m);
    const before = approvalTrace(sid);
    const out = send(sid, d, wsid);
    assert.strictEqual(status(sid), "in_progress", `${label}: not ownership (${out})`);
    assert.strictEqual(approvalTrace(sid), before, `${label}: no approval event is added`);
    assert.strictEqual(recoverySources(sid), "", `${label}: no recovery event exists`);
  }
});
caseEnd();
