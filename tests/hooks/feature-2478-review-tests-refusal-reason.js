"use strict";
// Tests: hooks/workflow-mark/review-tests-handler.js, hooks/workflow-state/state-io/review-tests.js
// Tags: TL2, feature-2478, feature-3123, workflow, review-tests, warnings-accepted, refusal-reason, scope:issue-specific, accept-answer, table-driven
// #3123 T9 (S5-b): a refused WARNINGS_ACCEPTED whose evidence names a reason (fallback-raw-unowned)
// says that reason and the way forward instead of "nothing to accept"; no evidence at all keeps the
// old message. The fallback-3 acceptance reports "exit 3, fallback ended without a recorded round".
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
const A = require("../lib/accept-answer-fixture");
const SENTINEL = "WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED";
// #3249: the sentinel names a human accept-dialog answer; FREE_TEXT is the retired form.
const FREE_TEXT = `echo "<<${SENTINEL}: user accepts remaining gaps>>"`;
const answerCmd = (sid) => A.sentinelLine(SENTINEL, A.seedAnswer(sid, { step: "review_tests", accept: "review-tests-warnings" }));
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
// (default: a freshly seeded answer named as answer=<seq>).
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

// #3249 S4-2: the acceptance names a human accept-dialog answer. Each recovering path consumes it once
// (accept_answer_used) and records the display text as the reason; a refusal consumes nothing.
const used = (sid) => A.ofKind(sid, "accept_answer_used");
const reasonOf = (sid) => {
  const s = require(path.join(ROOT, "hooks", "workflow-state")).readState(sid);
  return ((s && s.steps && s.steps.review_tests) || {}).warnings_accepted_reason;
};
function expectConsumedOnce(sid, label) {
  const u = used(sid);
  assert.strictEqual(u.length, 1, `${label}: one accept_answer_used: ${JSON.stringify(u)}`);
  const answer = A.ofKind(sid, "accept_answer").find((e) => e.seq === u[0].answer_seq);
  assert.ok(answer, `${label}: the used event names the seeded answer`);
  assert.deepStrictEqual([u[0].step, u[0].accept], ["review_tests", "review-tests-warnings"], label);
  assert.strictEqual(reasonOf(sid), A.display(answer.seq, answer.question), `${label}: the reason is the display text`);
}

caseBegin("accept-answer-consumed-once", "hooks/workflow-mark/review-tests-handler.js");
test("(b) in_progress fallback evidence: answer=<seq> completes review_tests and consumes the answer once", () => {
  const d = repo();
  const sid = sidOf("ab");
  seed(sid);
  fallbackRaw(sid, marker(sid, "3", fp(d, sid)));
  const out = send(sid, d);
  assert.strictEqual(status(sid), "complete", out);
  expectConsumedOnce(sid, "(b)");
});
test("(c) a complete review_tests with warnings: answer=<seq> clears them and consumes the answer once", () => {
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
  expectConsumedOnce(sid, "(c)");
});
test("no recovering path (no evidence): the answer is not consumed", () => {
  const d = repo();
  const sid = sidOf("an");
  seed(sid);
  const out = send(sid, d);
  assert.strictEqual(status(sid), "in_progress", out);
  assert.deepStrictEqual(used(sid), [], `nothing consumed: ${out}`);
});
caseEnd();

caseBegin("free-text-and-gate-refusals-keep-state", "hooks/workflow-mark/review-tests-handler.js");
test("the retired free-text reason is refused, points at bin/accept-approval-dialog, and keeps state and the #1361 marker", () => {
  const d = repo();
  const sid = sidOf("ft");
  seed(sid);
  const m = marker(sid, "3", fp(d, sid));
  fallbackRaw(sid, m);
  const out = send(sid, d, FREE_TEXT);
  assert.strictEqual(status(sid), "in_progress", out);
  assert.match(out, /accept-approval-dialog/, `names the dialog CLI: ${out}`);
  assert.match(out, /answer=/, `names the new form: ${out}`);
  assert.ok(fs.existsSync(m), "the marker is kept");
});
test("GATE_REFUSED (unknown seq, another accept kind, a consumed answer): state, marker and answers unchanged", () => {
  const ROWS = [
    ["unknown seq", () => A.sentinelLine(SENTINEL, 999)],
    ["another accept kind", (sid) => A.sentinelLine(SENTINEL, A.seedAnswer(sid, { step: "run_tests", accept: "run-tests-unrunnable" }))],
    ["a consumed answer", (sid) => {
      const seq = A.seedAnswer(sid, { step: "review_tests", accept: "review-tests-warnings" });
      A.appendRaw(sid, [A.usedEvent(seq, { step: "review_tests", accept: "review-tests-warnings" })]);
      return A.sentinelLine(SENTINEL, seq);
    }],
  ];
  for (const [label, cmdOf] of ROWS) {
    const d = repo();
    const sid = sidOf("gr");
    seed(sid);
    const m = marker(sid, "3", fp(d, sid));
    fallbackRaw(sid, m);
    const cmd = cmdOf(sid);
    const usedBefore = used(sid).length;
    const out = send(sid, d, cmd);
    assert.strictEqual(status(sid), "in_progress", `${label}: ${out}`);
    assert.ok(fs.existsSync(m), `${label}: the #1361 marker is kept`);
    assert.strictEqual(used(sid).length, usedBefore, `${label}: nothing consumed`);
    assert.ok(!out.includes("restored to complete"), `${label}: not reported as accepted: ${out}`);
  }
});
caseEnd();
