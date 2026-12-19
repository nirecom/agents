"use strict";
// Tests: hooks/workflow-mark/review-tests-handler.js, hooks/workflow-state/state-io/review-tests.js
// Tags: TL2, feature-2478, feature-3123, workflow, review-tests, warnings-accepted, refusal-reason, scope:issue-specific, accept-sentinel, table-driven, issue-3193, review-scope-head, recovery, fallback-raw, unreviewed
// #3123 T9 (S5-b): a refused WARNINGS_ACCEPTED whose evidence names a reason (fallback-raw-unowned)
// says that reason and the way forward instead of "nothing to accept"; no evidence at all keeps the
// old message. The fallback-3 acceptance reports "exit 3, fallback ended without a recorded round".
// The #2664 refusal cases and the #2842 unreviewed recoveries (UA-*), moved here from
// feature-2664-review-tests-recovery.js for time, run on tests/lib/review-tests-recovery-fixture.js.
// TL3 gap: a real claude -p session firing the PostToolUse hook for the ACCEPTED sentinel.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2478rr-"));
const CFG = path.join(TMP, "cfg");
fs.mkdirSync(CFG);
fs.writeFileSync(path.join(CFG, ".env"), "");
fs.mkdirSync(path.join(TMP, "transcripts"));
process.env.AGENTS_MAIN_ROOT = CFG;
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.WORKFLOW_SESSION_ID;
delete process.env.REVIEW_SCOPE_HEADER_TARGETS_BASH;
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const STATE = process.env.WORKFLOW_STATE_DIR;
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const A = require("../lib/accept-sentinel-fixture");
const SENTINEL = "WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED";
// #3262: the sentinel carries `step=review_tests kind=review-tests-warnings <text>`, approved by the user
// in the permissions.ask prompt; FREE_TEXT has no step=/kind= and is refused.
const FREE_TEXT = `echo "<<${SENTINEL}: user accepts remaining gaps>>"`;
const ACCEPT_TEXT = "user accepts the remaining review gaps";
const answerCmd = () => A.sentinelLine(SENTINEL, "review_tests", "review-tests-warnings", { text: ACCEPT_TEXT });
const ev =require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));

const git = (dir, ...a) => {
  const r = spawnSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
};
let seq = 0;
// repo(wsid) -> a repo with a staged test + target; wsid names a WORKTREE_NOTES.md Session-ID.
function repo(wsid) {
  const d = path.join(TMP, `repo-${++seq}`).replace(/\\/g, "/");
  gitInit(d);
  git(d, "config", "user.email", "t@example.invalid");
  git(d, "config", "user.name", "T");
  fs.writeFileSync(path.join(d, "README.md"), "seed\n");
  git(d, "add", "README.md");
  git(d, "commit", "-qm", "init");
  for (const [rel, body] of [["tests/x.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js"], ["hooks/impl.js", "impl"]]) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), `${body}\n`);
    git(d, "add", "--", rel);
  }
  if (wsid) fs.writeFileSync(path.join(d, "WORKTREE_NOTES.md"), `# notes\n\nSession-ID: ${wsid}\n`);
  return d;
}
const fp = (d, sid) => ev.computeReviewScopeFingerprint(d, { sessionId: sid }).fingerprint;
// seed(sid) — detail is complete, so its plan is written too (#3143 S6: else detail-unreadable).
function seed(sid) {
  fs.writeFileSync(path.join(PLANS, `${sid}-detail.md`), "# detail\n");
  const steps = {};
  for (const s of ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests", "write_code"]) steps[s] = { status: "complete" };
  steps.review_tests = { status: "in_progress" };
  for (const s of ["run_tests", "review_security", "docs", "review_docs", "user_verification", "cleanup", "pre_final_report_gate", "final_report"]) steps[s] = { status: "pending" };
  fs.writeFileSync(path.join(STATE, `${sid}.json`), JSON.stringify({ version: 1, session_id: sid, steps, closes_issues: [3123] }));
}
function marker(sid, rc, line2) {
  const dir = path.join(STATE, `${sid}.control`);
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, "test-review-terminal.txt");
  fs.writeFileSync(p, `${rc}\n${line2}\n`);
  return p;
}
// fallbackRaw(sid, markerPath) — an APPROVED fallback output newer than the marker.
function fallbackRaw(sid, markerPath) {
  const p = path.join(PLANS, `${sid}-test-review-fallback-raw.md`);
  fs.writeFileSync(p, "<!-- begin-codex-output -->\nAPPROVED\n<!-- end-codex-output -->\n");
  const t = fs.statSync(markerPath).mtimeMs / 1000 + 2;
  fs.utimesSync(p, t, t);
}
function glossary(sid, d) {
  spawnSync(process.execPath, [path.join(ROOT, "bin", "check-glossary-drift"), "--session", sid, "--step", "review_tests", "--record"],
    { cwd: d, env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: d }), encoding: "utf8", timeout: 60000 });
}
// send(sid, d, cmd) -> stdout+stderr of the real workflow-mark.js hook on the ACCEPTED sentinel
// (default: a well-formed accept reason).
function send(sid, d, cmd) {
  glossary(sid, d);
  const command = cmd || answerCmd(sid);
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_PROJECT_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  const input = JSON.stringify({ session_id: sid, tool_name: "Bash", tool_input: { command }, cwd: d });
  const r = spawnSync(process.execPath, [path.join(ROOT, "hooks", "workflow-mark.js")], { input, env, cwd: d, encoding: "utf8", timeout: 60000 });
  assert.ok(!r.error, `hook ran: ${r.error && r.error.message}`);
  return `${r.stdout || ""}${r.stderr || ""}`;
}
const status = (sid) => {
  const s = require(path.join(ROOT, "hooks", "workflow-state")).readState(sid);
  return ((s && s.steps && s.steps.review_tests) || {}).status;
};
let sidSeq = 0;
const sidOf = (tag) => `rr${tag}${++sidSeq}sid`;

caseBegin("unowned-fallback-raw-refusal-names-its-reason", "hooks/workflow-mark/review-tests-handler.js");
test("T9: rc 3 pinned, the only raw under a wsid this session does not own -> refused with fallback-raw-unowned, not 'nothing to accept'", () => {
  const wsid = `${sidOf("w")}wf`;
  const d = repo(wsid);
  const sid = sidOf("u");
  seed(sid);
  const m = marker(sid, "3", fp(d, sid));
  fallbackRaw(wsid, m);
  const out = send(sid, d);
  assert.strictEqual(status(sid), "in_progress", `not recovered (${out})`);
  assert.ok(out.includes("fallback-raw-unowned"), `the refusal names its reason: ${out}`);
  assert.ok(!out.includes("nothing to accept") && !out.includes("nothing to clear"), `not reported as no evidence: ${out}`);
  assert.ok(out.includes("/review-tests"), `the refusal names the way forward (re-review): ${out}`);
  assert.ok(fs.existsSync(m), "the marker is kept (state unchanged)");
});
caseEnd();

caseBegin("no-evidence-keeps-the-nothing-to-accept-message", "hooks/workflow-mark/review-tests-handler.js");
test("T9: in_progress with no marker at all -> the unchanged 'nothing to accept' message", () => {
  const d = repo();
  const sid = sidOf("n");
  seed(sid);
  const out = send(sid, d);
  assert.strictEqual(status(sid), "in_progress", out);
  assert.ok(out.includes("nothing to accept"), `no-evidence keeps its message: ${out}`);
  assert.ok(!out.includes("fallback-raw-unowned"), `no reason is invented: ${out}`);
});
caseEnd();

caseBegin("fallback-3-acceptance-wording", "hooks/workflow-mark/review-tests-handler.js");
test("S5-b: rc 3 with an owned newer raw is accepted as 'exit 3, fallback ended without a recorded round'", () => {
  const d = repo();
  const sid = sidOf("f");
  seed(sid);
  fallbackRaw(sid, marker(sid, "3", fp(d, sid)));
  const out = send(sid, d);
  assert.strictEqual(status(sid), "complete", out);
  assert.ok(out.includes("exit 3, fallback ended without a recorded round"), `the new wording: ${out}`);
  assert.ok(!out.includes("exit 3, NEEDS_REVISION"), `the old wording is gone: ${out}`);
});
caseEnd();

// #3262: each recovering path records the accept reason text; review_tests is not held here, so the
// accept leaves no over-limit mark; a refusal records nothing.
const marks = (sid) => A.overLimitMarks(sid, "review_tests");
const reasonOf = (sid) => {
  const s = require(path.join(ROOT, "hooks", "workflow-state")).readState(sid);
  return ((s && s.steps && s.steps.review_tests) || {}).warnings_accepted_reason;
};
function expectAccepted(sid, label) {
  assert.ok(String(reasonOf(sid) || "").includes(ACCEPT_TEXT), `${label}: the reason keeps the accept text: ${reasonOf(sid)}`);
  assert.deepStrictEqual(marks(sid), [], `${label}: not held, no over-limit mark`);
}

caseBegin("accept-sentinel-recovers", "hooks/workflow-mark/review-tests-handler.js");
test("(b) in_progress fallback evidence: the accept reason completes review_tests", () => {
  const d = repo();
  const sid = sidOf("ab");
  seed(sid);
  fallbackRaw(sid, marker(sid, "3", fp(d, sid)));
  const out = send(sid, d);
  assert.strictEqual(status(sid), "complete", out);
  expectAccepted(sid, "(b)");
});
test("(c) a complete review_tests with warnings: the accept reason clears them", () => {
  const d = repo();
  const sid = sidOf("ac");
  seed(sid);
  const p = path.join(STATE, `${sid}.json`);
  const s = JSON.parse(fs.readFileSync(p, "utf8"));
  s.steps.review_tests = { status: "complete", warnings_summary: "fingerprint=0000000000000000 warnings=2" };
  fs.writeFileSync(p, JSON.stringify(s));
  const out = send(sid, d);
  const st = require(path.join(ROOT, "hooks", "workflow-state")).readState(sid).steps.review_tests;
  assert.ok(!st.warnings_summary, `warnings cleared: ${out}`);
  expectAccepted(sid, "(c)");
});
test("no recovering path (no evidence): nothing recorded", () => {
  const d = repo();
  const sid = sidOf("an");
  seed(sid);
  const out = send(sid, d);
  assert.strictEqual(status(sid), "in_progress", out);
  assert.deepStrictEqual(marks(sid), [], `no over-limit mark: ${out}`);
});
caseEnd();

caseBegin("free-text-and-gate-refusals-keep-state", "hooks/workflow-mark/review-tests-handler.js");
test("a reason without step=/kind= is refused, shows the accept reason form, and keeps state and the #1361 marker", () => {
  const d = repo();
  const sid = sidOf("ft");
  seed(sid);
  const m = marker(sid, "3", fp(d, sid));
  fallbackRaw(sid, m);
  const out = send(sid, d, FREE_TEXT);
  assert.strictEqual(status(sid), "in_progress", out);
  assert.match(out, /step=review_tests kind=review-tests-warnings/, `shows the accept reason form: ${out}`);
  assert.doesNotMatch(out, /accept-approval-dialog/, `no longer points at the dialog CLI: ${out}`);
  assert.ok(fs.existsSync(m), "the marker is kept");
});
test("GATE_REFUSED (retired answer=<seq>, wrong step, wrong kind, over-limit while not held): state and marker unchanged", () => {
  const ROWS = [
    ["retired answer=<seq>", `echo "<<${SENTINEL}: answer=12>>"`],
    ["wrong step", A.sentinelLine(SENTINEL, "run_tests", "review-tests-warnings", { text: ACCEPT_TEXT })],
    ["wrong kind", A.sentinelLine(SENTINEL, "review_tests", "run-tests-unrunnable", { text: ACCEPT_TEXT })],
    ["over-limit while not held", A.sentinelLine(SENTINEL, "review_tests", "review-tests-warnings", { overLimit: true, text: ACCEPT_TEXT })],
  ];
  for (const [label, cmd] of ROWS) {
    const d = repo();
    const sid = sidOf("gr");
    seed(sid);
    const m = marker(sid, "3", fp(d, sid));
    fallbackRaw(sid, m);
    const out = send(sid, d, cmd);
    assert.strictEqual(status(sid), "in_progress", `${label}: ${out}`);
    assert.ok(fs.existsSync(m), `${label}: the #1361 marker is kept`);
    assert.deepStrictEqual(marks(sid), [], `${label}: no over-limit mark`);
    assert.ok(!out.includes("restored to complete"), `${label}: not reported as accepted: ${out}`);
  }
});
caseEnd();

// #3193 D1: the real COMPLETE sentinel records the base head; committing the reviewed tests keeps the
// record fresh (match, not no-tests) because the verify side diffs from that head.
caseBegin("complete-records-head-and-survives-a-commit", "hooks/workflow-mark/review-tests-handler.js");
test("#3193: COMPLETE stores head = HEAD; after a commit the gate still skips on a scope match", () => {
  const d = repo();
  const sid = sidOf("hd");
  seed(sid);
  const head = spawnSync("git", ["-C", d, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  const out = send(sid, d, `echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${fp(d, sid)}>>"`);
  const readRt = () => require(path.join(ROOT, "hooks", "workflow-state")).readState(sid).steps.review_tests;
  assert.strictEqual(readRt().status, "complete", out);
  const rsm = readRt().review_scope_manifest || {};
  assert.strictEqual(rsm.v, 3, `v3 manifest: ${JSON.stringify(rsm)}`);
  assert.strictEqual(rsm.head, head, `the base head is recorded: ${JSON.stringify(rsm)}`);
  git(d, "commit", "-qm", "reviewed tests");
  const fresh = ev.evaluateReviewScopeFreshness(readRt(), ev.computeReviewScopeFingerprint(d, { sessionId: sid, baseHead: rsm.head }));
  assert.strictEqual(fresh.reason, "match", `fresh by a scope match after the commit: ${JSON.stringify(fresh)}`);
  const { checkReviewTests } = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-checker.js"));
  const gate = checkReviewTests("review_tests", readRt(), { repoDir: d, sessionId: sid });
  assert.strictEqual(gate.action, "skip", `the gate passes after the commit: ${JSON.stringify(gate)}`);
});
caseEnd();

// Moved from #2664 (time). repo/seed/fp/status/sidOf above are equivalent to the shared fixture's;
// its marker/fallbackRaw/send take a kind / first line / wsid, so they are used as rtMarker/rtRaw/rtSend.
const R = require("../lib/review-tests-recovery-fixture").make();
after(() => R.cleanup());
const { NOTHING, UNREVIEWED, accept, stage, ctl, put, ownWsid, rawState, reviewTests, recoverySources, approvalTrace,
  selectScope, fpOf, recordManifest, assertRecovered, marker: rtMarker, fallbackRaw: rtRaw, send: rtSend } = R;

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
// #3143 S6: header-map-unavailable is gone with the impl branch; a detail plan edited after the
// recorded review (detail step complete) is the full reason this case reaches.
test("UA-a: full/detail-changed leaves a marker; ACCEPTED -> complete with unreviewed-scope-full source, marker gone", () => {
  const d = repo();
  const sid = sidOf("ua");
  seed(sid);
  const detail = path.join(PLANS, `${sid}-detail.md`);
  fs.writeFileSync(detail, "# Detail\nstep 1\n");
  recordManifest(sid, d);
  fs.writeFileSync(detail, "# Detail\nstep 1 revised\n");
  assert.ok(selectScope(sid, d).includes("REASON=detail-changed"), "fixture reaches detail-changed");
  assert.ok(fs.existsSync(ctl(sid, UNREVIEWED)), "RT-2 wrote the unreviewed marker");
  assert.deepStrictEqual(fs.readFileSync(ctl(sid, UNREVIEWED), "utf8").split(/\r?\n/).slice(0, 2), ["scope-full:detail-changed", fpOf(sid, d)]);
  const out = rtSend(sid, d);
  assertRecovered(sid, out, "unreviewed-scope-full:detail-changed", "UA-a");
  assert.strictEqual(fs.existsSync(ctl(sid, UNREVIEWED)), false, "accepting removes the marker");
});
test("UA-b: the marker does not depend on REASON — no-record and explicit-rereview recover the same way", () => {
  for (const [reason, arrange] of [["no-record", () => {}], ["explicit-rereview", (sid, d) => recordManifest(sid, d)]]) {
    const d = repo();
    const sid = sidOf(`ub${reason.length}`);
    seed(sid);
    arrange(sid, d);
    assert.ok(selectScope(sid, d).includes(reason), `${reason}: fixture reaches the reason`);
    const out = rtSend(sid, d);
    assertRecovered(sid, out, `unreviewed-scope-full:${reason}`, reason);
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
