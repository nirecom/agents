"use strict";
// Tests: hooks/workflow-mark/review-tests-handler.js, hooks/workflow-state/state-io/review-tests.js
// Tags: TL2, feature-2478, feature-2664, feature-2842, workflow, review-tests, warnings-accepted, scope:issue-specific, accept-sentinel, recovery, fallback-raw, unreviewed, wsid
// The #2664 refusal cases and the #2842 unreviewed recoveries (UA-*) of WARNINGS_ACCEPTED, on
// tests/lib/review-tests-recovery-fixture.js. Split from feature-2478-review-tests-refusal-reason.js for
// the test-time budget; the #3123 refusal-reason cases are feature-2478-review-tests-refusal-accept.js.
// TL3 gap: a real claude -p session firing the PostToolUse hook for the ACCEPTED sentinel.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.REVIEW_SCOPE_HEADER_TARGETS_BASH;
const R = require("../lib/review-tests-recovery-fixture").make();
after(() => { R.cleanup(); restore(); });
const { STATE, PLANS, NOTHING, UNREVIEWED, accept, stage, ctl, put, ownWsid, rawState, reviewTests, recoverySources, approvalTrace,
  selectScope, recordManifest, assertRecovered, repo, seed, fp, status, sidOf, marker: rtMarker, fallbackRaw: rtRaw, send: rtSend } = R;

caseBegin("rt-accept-replay-is-inert", "hooks/workflow-state/state-io/review-tests.js");
test("T-RT11 (C2): re-sending the ACCEPTED sentinel after a recovery changes neither state nor events and revives no marker", () => {
  const scenes = [
    ["fallback-3", (sid, d, wsid) => rtRaw(wsid, "NEEDS_REVISION", rtMarker(sid, "terminal", "3", fp(d, sid)))],
    ["continuing-1", (sid, d) => rtMarker(sid, "continuing", "1", fp(d, sid))],
  ];
  for (const [label, arrange] of scenes) {
    const wsid = `${sidOf("w11")}wf`;
    const d = repo(wsid);
    const sid = sidOf(`r11${label.replace(/\W/g, "")}`);
    seed(sid);
    ownWsid(wsid, sid);
    arrange(sid, d, wsid);
    const cmd = accept(sid); // the replay re-sends this same sentinel
    const out1 = rtSend(sid, d, wsid, { cmd });
    assert.strictEqual(status(sid), "complete", `${label}: recovered (${out1})`);
    const [after1, after1RT] = [rawState(sid), reviewTests(sid)];
    const out2 = rtSend(sid, d, wsid, { cmd });
    assert.strictEqual(status(sid), "complete", `${label}: still complete (${out2})`);
    // rtSend() re-records the glossary_check itself (test helper), so those events are not the hook's.
    const hookEvents = (s) => (s.events || []).filter((e) => e && e.origin !== "check-glossary-drift");
    const hookRT = (rt) => { const { glossary_check: _g, ...rest } = rt; return JSON.parse(JSON.stringify(rest)); };
    assert.deepStrictEqual(hookEvents(rawState(sid)), hookEvents(after1), `${label}: no event added by the replay`);
    assert.deepStrictEqual(hookRT(reviewTests(sid)), hookRT(after1RT), `${label}: review_tests unchanged`);
    for (const k of ["continuing", "terminal"]) {
      assert.ok(!fs.existsSync(path.join(STATE, `${sid}.control`, `test-review-${k}.txt`)), `${label}: no ${k} marker revived`);
    }
  }
});
caseEnd();

caseBegin("rt-refusal-writes-nothing", "hooks/workflow-state/state-io/review-tests.js");
// #3123 D3: the raw's verdict refuses nothing any more; a moved scope (with or without a raw) still does.
test("T-RT12 (C3): a stale rc 3 marker writes no approval reason and no recovery event", () => {
  const scenes = [["stale-with-raw", "NEEDS_REVISION"], ["stale-approved-raw", "APPROVED"], ["stale-no-raw", null]];
  for (const [label, first] of scenes) {
    const d = repo();
    const sid = sidOf(`x12${label.replace(/\W/g, "")}`);
    seed(sid);
    const m = rtMarker(sid, "terminal", "3", fp(d, sid));
    if (first !== null) rtRaw(sid, first, m);
    stage(d, "tests/x.sh", "echo x changed after the review");
    const before = approvalTrace(sid);
    const out = rtSend(sid, d);
    assert.strictEqual(status(sid), "in_progress", `${label}: not recovered (${out})`);
    assert.strictEqual(approvalTrace(sid), before, `${label}: no approval reason / recovery event written`);
    assert.strictEqual(reviewTests(sid).warnings_accepted_reason == null, true, `${label}: no acceptance reason`);
    assert.strictEqual(recoverySources(sid), "", `${label}: no recovery event`);
  }
});
caseEnd();

caseBegin("rt-continuing-manifest-unavailable", "hooks/workflow-mark/review-tests-handler.js");
test("T-RT5: continuing rc 1 with no computable manifest -> MANIFEST_UNAVAILABLE, marker kept", () => {
  const d = repo();
  const sid = sidOf("c5");
  seed(sid);
  const m = rtMarker(sid, "continuing", "1", fp(d, sid));
  const out = rtSend(sid, path.join(R.TMP, "nogit").replace(/\\/g, "/"));
  assert.strictEqual(status(sid), "in_progress");
  assert.ok(out.includes("manifest unavailable"), `says manifest unavailable: ${out}`);
  assert.ok(fs.existsSync(m), "the continuing marker is kept for a retry");
});
caseEnd();

caseBegin("rt-continuing-other-rc-stays-in-progress", "hooks/workflow-state/state-io/review-tests.js");
test("T-RT6: continuing marker rc 7 / empty / abc -> in_progress (fail-closed)", () => {
  for (const rc of ["7", "", "abc"]) {
    const d = repo();
    const sid = sidOf(`c6${rc || "empty"}`);
    seed(sid);
    rtMarker(sid, "continuing", rc, fp(d, sid));
    const out = rtSend(sid, d);
    assert.strictEqual(status(sid), "in_progress", `rc=[${rc}] not recovered (${out})`);
  }
});
caseEnd();

caseBegin("rt-stale-evidence-refused", "hooks/workflow-mark/review-tests-handler.js");
test("T-RT7 / UA-c / UA-g2: the scope moved after the marker (or line 2 is empty) -> STALE_EVIDENCE: in_progress, marker kept", () => {
  const scenes = [
    ["continuing-moved", "continuing", "1", true, false],
    ["fallback-moved", "terminal", "3", true, true],
    ["continuing-empty-line2", "continuing", "1", false, false],
    ["UA-c unreviewed-moved", "unreviewed", "scope-full:no-record", true, false],
    ["UA-g2 terminal3-empty-line2", "terminal", "3", false, false],
  ];
  for (const [label, kind, rc, pin, withFallback] of scenes) {
    const d = repo();
    const sid = sidOf(`s7${kind}`);
    seed(sid);
    const m = rtMarker(sid, kind, rc, pin ? fp(d, sid) : "");
    if (withFallback) rtRaw(sid, "NEEDS_REVISION", m);
    if (pin) stage(d, "tests/x.sh", "echo x changed after the review");
    const out = rtSend(sid, d);
    assert.strictEqual(status(sid), "in_progress", `${label}: not recovered (${out})`);
    assert.ok(fs.existsSync(m), `${label}: the marker is kept so the next review can re-judge`);
    assert.ok(!out.includes(NOTHING) && out.includes("/review-tests"), `${label}: tells the user to re-run /review-tests: ${out}`);
  }
});
caseEnd();

caseBegin("ua-scope-full-marker-accepted", "hooks/workflow-state/state-io/review-tests.js");
// #2929: the detail plan is not a scope input (detail-changed is gone) and RT-2 writes no scope-full:
// marker; the over-limit:<scope> recovery that replaces it is feature-2929-unreviewed-over-limit.js.
test("UA-a: a detail edit after the record reads a delta of the changed test, leaves no marker, and gives ACCEPTED nothing", () => {
  const d = repo();
  const sid = sidOf("ua");
  seed(sid);
  const detail = path.join(PLANS, `${sid}-detail.md`);
  fs.writeFileSync(detail, "# Detail\nstep 1\n");
  recordManifest(sid, d);
  fs.writeFileSync(detail, "# Detail\nstep 1 revised\n");
  stage(d, "tests/x.sh", "echo x changed after the review");
  const sel = selectScope(sid, d);
  assert.match(sel, /^SCOPE=delta$/m, `a delta, not full: ${sel}`);
  assert.match(sel, /^REASON=tests-only$/m, `no detail-changed reason: ${sel}`);
  assert.match(sel, /^REVIEW\t.*tests\/x\.sh$/m, `the changed test is reviewed: ${sel}`);
  assert.strictEqual(fs.existsSync(ctl(sid, UNREVIEWED)), false, "RT-2 writes no unreviewed marker");
  const out = rtSend(sid, d);
  assert.strictEqual(status(sid), "in_progress", `no marker, nothing recovered: ${out}`);
  assert.ok(!String(recoverySources(sid)).includes("unreviewed-scope-full:"), `no scope-full recovery: ${recoverySources(sid)}`);
});
test("UA-b: no record reads full, a recorded unchanged scope reads unchanged; neither leaves a marker", () => {
  for (const [scope, reason, arrange] of [["full", "no-record", () => {}], ["unchanged", "no-change", (sid, d) => recordManifest(sid, d)]]) {
    const d = repo();
    const sid = sidOf(`ub${reason.length}`);
    seed(sid);
    arrange(sid, d);
    const sel = selectScope(sid, d);
    assert.match(sel, new RegExp(`^SCOPE=${scope}$`, "m"), `${reason}: ${sel}`);
    assert.match(sel, new RegExp(`^REASON=${reason}$`, "m"), `${reason}: ${sel}`);
    assert.strictEqual(fs.existsSync(ctl(sid, UNREVIEWED)), false, `${reason}: RT-2 writes no unreviewed marker`);
  }
});
test("UA-e: an accepted COMPLETE sentinel removes the unreviewed marker", () => {
  const d = repo();
  const sid = sidOf("ue");
  seed(sid);
  rtMarker(sid, "unreviewed", "scope-full:no-record", fp(d, sid));
  const out = rtSend(sid, d, null, { cmd: `echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${fp(d, sid)}>>"` });
  assert.strictEqual(status(sid), "complete", out);
  assert.strictEqual(fs.existsSync(ctl(sid, UNREVIEWED)), false, "COMPLETE clears the marker");
});
caseEnd();

caseBegin("ua-terminal-3-without-fallback", "hooks/workflow-state/state-io/review-tests.js");
// A newer raw is fallback-3 (T-RT3, T-RT4, T-RT8); a fallback that never ran is unreviewed-terminal-3.
test("UA-g: rc 3 pinned with the fallback-raw missing or older than the marker -> complete (source unreviewed-terminal-3)", () => {
  for (const [label, offset] of [["missing", null], ["older", -60]]) {
    const d = repo();
    const sid = sidOf(`ug${label}`);
    seed(sid);
    const m = rtMarker(sid, "terminal", "3", fp(d, sid));
    if (offset !== null) rtRaw(sid, "NEEDS_REVISION", m, offset);
    assertRecovered(sid, rtSend(sid, d), "unreviewed-terminal-3", label);
  }
});
test("UA-h: terminal rc 2 with an empty line 2 is still accepted on line 1 alone", () => {
  const d = repo();
  const sid = sidOf("uh");
  seed(sid);
  rtMarker(sid, "terminal", "2", "");
  const out = rtSend(sid, d);
  assert.strictEqual(status(sid), "complete", out);
});
caseEnd();

caseBegin("ua-wsid-markers", "hooks/workflow-state/state-io/review-tests.js");
test("UA-i: markers only under an owned ambient wsid are judged and removed (terminal 3, continuing 1)", () => {
  for (const [kind, rc, source] of [["terminal", "3", "unreviewed-terminal-3"], ["continuing", "1", "continuing"]]) {
    const wsid = `${sidOf("uiw")}wf`;
    const d = repo(wsid);
    const sid = sidOf(`ui${kind}`);
    seed(sid);
    ownWsid(wsid, sid);
    const m = rtMarker(wsid, kind, rc, fp(d, sid));
    const out = rtSend(sid, d, wsid);
    assertRecovered(sid, out, source, `wsid ${kind}`);
    assert.strictEqual(fs.existsSync(m), false, `wsid ${kind}: the wsid-side marker is removed`);
  }
});
test("UA-j: a wsid owned by another CC session, with no pointer, is not read — nothing to accept, marker kept", () => {
  const wsid = `${sidOf("ujw")}wf`;
  const d = repo(wsid);
  const sid = sidOf("uj");
  seed(sid);
  ownWsid(wsid, "some-other-session");
  const m = rtMarker(wsid, "terminal", "3", fp(d, sid));
  const out = rtSend(sid, d, wsid);
  assert.strictEqual(status(sid), "in_progress", out);
  assert.ok(out.includes(NOTHING) && out.includes("unreviewed"), `nothing-to-accept names the unreviewed evidence: ${out}`);
  assert.ok(fs.existsSync(m), "the foreign marker is kept");
});
test("UA-k: wsid != CC sid, ambient wsid = CC sid -> the CC-side pointer reaches the wsid terminal; an invalid pointer is ignored", () => {
  for (const [label, pointer, want] of [["pointer", null, "complete"], ["bad-pointer", "../x", "in_progress"]]) {
    const wsid = `${sidOf("ukw")}wf`;
    const d = repo();
    const sid = sidOf(`uk${label}`);
    seed(sid);
    fs.writeFileSync(path.join(PLANS, `${sid}-intent.md`), "# intent\n");
    const m = rtMarker(wsid, "terminal", "3", fp(d, sid));
    put(sid, "test-review-wsid.txt", `${pointer === null ? wsid : pointer}\n`);
    const out = rtSend(sid, d, null, { ccSid: sid });
    assert.strictEqual(status(sid), want, `${label}: ${out}`);
    if (want === "complete") {
      assert.ok(recoverySources(sid).includes("unreviewed-terminal-3"), `${label}: ${recoverySources(sid)}`);
      assert.strictEqual(fs.existsSync(m), false, `${label}: the wsid terminal is removed`);
    } else {
      assert.ok(out.includes(NOTHING), `${label}: nothing to accept: ${out}`);
      assert.ok(fs.existsSync(m), `${label}: the marker is kept (fail-closed)`);
    }
  }
});
caseEnd();
