#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-gate/review-delta-checker.js, hooks/workflow-state/reentry/exit-applicability.js, hooks/workflow-state/reentry/available-exits.js, hooks/workflow-state/state-io/loop-accept.js, hooks/workflow-state/state-io/review-tests.js
// Tags: TL2, review-baseline, extra-delta, dropped-pending, reentry-exit, commit-gate, issue-2929, scope:issue-specific, pwsh-not-required
// #2929 Step 14 / 15 / 19: judge gains extra-delta-residual (the window's last row is extra-delta with exit 2 / 6)
// and dropped-pending (an unaccepted Dropped that no round can send: budget spent or over_limit), both applicable
// on a complete step; a Dropped a re-run can still send is dropped-resend (not applicable); an unreadable one is
// undeterminable. review-delta-checker blocks the commit on extra-delta-unaccepted, any pending Dropped, or an
// unreadable record, and names the accept sentinel only when the exit applies.
// Assumed: the Dropped record is the control file <format>-review-dropped.json {paths, round, scope, at,
// accepted_at, accept_reason, over_limit}; rows carry schema 3 `scope` and `cap`; judgeExit reads both from disk.
// TL3 gap: the user's approval in the ask dialog and the real loop writing the rows; here they are seeded.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-gate-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const F = require("./feature-2852-reset-allowance/fixture");
const CD = F.mod("hooks/workflow-state/state-io/control-dir.js");
const STORE = F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
const CHECKER = "hooks/workflow-gate/review-delta-checker.js";

let n = 0;
const newSid = (tag) => `f2929-${tag}-${process.pid}-${++n}`;
const tick = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
const ctl = (sid, name) => CD.controlPath(sid, name, { forWrite: true });
// row(format, exit, scope, round) — a schema-3 row written after the session was seeded (inside the window).
const row = (format, exit, scope, round, cap) => ({
  schema_version: 3, format, reentry: 0, reentry_cause: "", round: round || 1, scope, cap: cap || 3,
  fingerprint: "c".repeat(40), verdict: exit === 0 ? "APPROVED" : "NEEDS_REVISION", exit, source: "codex",
  at: new Date().toISOString(),
});
function writeRows(sid, format, list) {
  const file = STORE.files(sid, format, { forWrite: true }).record;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, list.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n");
}
function writeDropped(sid, format, body) {
  const file = ctl(sid, `${format}-review-dropped.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
  return file;
}
const pendingDrop = () => ({ paths: ["src/big.js"], round: 1, scope: "delta", at: new Date().toISOString(), accepted_at: null, accept_reason: null });
const overLimitDrop = () => Object.assign(pendingDrop(), { over_limit: true });
// One approved round (the extra slot is left) and two rounds at a cap of 2 (no round is left).
const withBudget = (format) => [row(format, 0, "full", 1)];
const spentBudget = (format) => [row(format, 1, "full", 1, 2), row(format, 1, "delta", 2, 2)];
const SENTINEL = "WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_detail";

// session(tag) — every step before review_security complete (outline, detail, review_tests included).
function session(tag) {
  const sid = newSid(tag);
  F.seed(sid, F.history("review_security"));
  tick();
  return sid;
}
const exits = () => F.need("hooks/workflow-state/reentry/available-exits.js", "judgeExit");
// A git repo per session: the review_tests exits need a computable manifest.
function repoOf(sid) {
  const repo = path.join(TMP, `repo-${sid}`);
  if (!fs.existsSync(repo)) gitInit(repo);
  return repo;
}
const judged = (sid, step, kind, repo) => exits()({ sid, step, kind, view: F.read(sid), repo: repo || repoOf(sid) });
function gate(sid) {
  const { collectIncompleteSteps } = F.mod("hooks/workflow-gate/commit-gate-steps.js");
  const repo = repoOf(sid);
  return collectIncompleteSteps({ state: F.read(sid), commitSnapshot: null, sessionId: sid, repoDir: repo,
    docsOnly: false, isWip: false, skippable: [] });
}
const statusEvents = (sid, step) => F.raw(sid).events.filter((e) => e.kind === "step_status" && e.step === step);

caseBegin("extra-delta-residual-applies-on-complete", "hooks/workflow-state/reentry/exit-applicability.js");
test("a complete detail whose last row is extra-delta with exit 2 / 6 takes the residual accept", () => {
  for (const exit of [2, 6]) {
    const sid = session(`xd${exit}`);
    writeRows(sid, "detail-plan", [row("detail-plan", 0, "full", 1), row("detail-plan", exit, "extra-delta", 2)]);
    const v = judged(sid, "detail", "review-residual");
    assert.strictEqual(v.applicable, true, `exit ${exit}: applicable on a complete step (got ${v.reason})`);
    assert.strictEqual(v.reason, "extra-delta-residual");
    assert.ok(v.formats.length > 0, "the residual format is named");
  }
});
test("an approved extra-delta row, or a residual on a non-extra-delta row, does not open the exit on a complete step", () => {
  const ok = session("xd0");
  writeRows(ok, "detail-plan", [row("detail-plan", 0, "full", 1), row("detail-plan", 0, "extra-delta", 2)]);
  assert.strictEqual(judged(ok, "detail", "review-residual").applicable, false, "extra-delta exit 0: nothing to accept");
  const full = session("full2");
  writeRows(full, "detail-plan", [row("detail-plan", 2, "full", 1)]);
  assert.strictEqual(judged(full, "detail", "review-residual").reason, "already-complete", "a full-round residual on a complete step keeps the old refusal");
});
test("review_tests and review_security take the same reason through their own exits", () => {
  const rt = session("xd-rt");
  writeRows(rt, "test-review", [row("test-review", 0, "full", 1), row("test-review", 2, "extra-delta", 2)]);
  const v = judged(rt, "review_tests", "review-tests-warnings");
  assert.deepStrictEqual([v.applicable, v.reason], [true, "extra-delta-residual"], "review_tests: WARNINGS_ACCEPTED applies");
  const rs = session("xd-rs");
  F.append(rs, [F.st("review_security", "complete")]);
  writeRows(rs, "security-code", [row("security-code", 0, "full", 1), row("security-code", 6, "extra-delta", 2)]);
  const s = judged(rs, "review_security", "review-residual");
  assert.deepStrictEqual([s.applicable, s.reason], [true, "extra-delta-residual"], "review_security: RESIDUAL_ACCEPTED applies");
});
caseEnd();

caseBegin("dropped-pending-applies-on-complete", "hooks/workflow-state/reentry/exit-applicability.js");
const EXITS = [["detail", "detail-plan", "review-residual"], ["review_tests", "test-review", "review-tests-warnings"]];
const DROPPED_CASES = [
  { name: "approved, the extra slot left", rows: withBudget, body: pendingDrop, want: [false, "dropped-resend"] },
  { name: "a round left under the cap", rows: (f) => [row(f, 1, "full", 1)], body: pendingDrop, want: [false, "dropped-resend"] },
  { name: "the cap spent", rows: spentBudget, body: pendingDrop, want: [true, "dropped-pending"] },
  { name: "the extra slot spent and approved", rows: (f) => [row(f, 0, "full", 1), row(f, 0, "extra-delta", 2)], body: pendingDrop, want: [true, "dropped-pending"] },
  { name: "over the limit with budget left", rows: withBudget, body: overLimitDrop, want: [true, "dropped-pending"] },
];
test("a pending Dropped opens the exit only when no round can send it", () => {
  for (const [step, format, kind] of EXITS) {
    for (const { name, rows, body, want } of DROPPED_CASES) {
      const sid = session(`drop-${step}`);
      writeRows(sid, format, rows(format));
      writeDropped(sid, format, body());
      const v = judged(sid, step, kind);
      assert.deepStrictEqual([v.applicable, v.reason], want, `${step}: ${name}`);
    }
  }
});
test("an accepted Dropped needs no exit", () => {
  const sid = session("drop-acc");
  writeRows(sid, "detail-plan", spentBudget("detail-plan"));
  writeDropped(sid, "detail-plan", Object.assign(pendingDrop(), { accepted_at: new Date().toISOString(), accept_reason: "fixture" }));
  assert.strictEqual(judged(sid, "detail", "review-residual").applicable, false);
});
test("an unreadable Dropped record is undeterminable, never applicable", () => {
  const sid = session("drop-torn");
  writeRows(sid, "detail-plan", [row("detail-plan", 0, "full", 1)]);
  writeDropped(sid, "detail-plan", "{torn");
  const v = judged(sid, "detail", "review-residual");
  assert.deepStrictEqual([v.applicable, v.reason], [false, "undeterminable"]);
});
caseEnd();

caseBegin("review-tests-exits-need-a-manifest", "hooks/workflow-state/reentry/available-exits.js");
test("review_tests offers no accept for extra-delta-residual or dropped-pending when no manifest can be computed", () => {
  const list = F.need("hooks/workflow-state/reentry/available-exits.js", "availableExits");
  const scenes = [
    ["extra-delta-residual", (sid) => writeRows(sid, "test-review", [row("test-review", 0, "full", 1), row("test-review", 2, "extra-delta", 2)])],
    ["dropped-pending", (sid) => { writeRows(sid, "test-review", spentBudget("test-review")); writeDropped(sid, "test-review", pendingDrop()); }],
  ];
  const offered = (sid, repo) => list({ sid, step: "review_tests", view: F.read(sid), repo }).some((x) => /WARNINGS_ACCEPTED/.test(JSON.stringify(x)));
  for (const [reason, arrange] of scenes) {
    const sid = session(`nm-${reason}`);
    arrange(sid);
    assert.strictEqual(judged(sid, "review_tests", "review-tests-warnings").reason, reason, `${reason}: precondition with a repo`);
    assert.strictEqual(offered(sid, repoOf(sid)), true, `${reason}: offered with a repo`);
    const v = judged(sid, "review_tests", "review-tests-warnings", TMP);
    assert.deepStrictEqual([v.applicable, v.reason], [false, "undeterminable"], `${reason}: no manifest`);
    assert.strictEqual(offered(sid, TMP), false, `${reason}: not offered without a manifest`);
  }
});
caseEnd();

caseBegin("delta-checker-blocks-the-commit", "hooks/workflow-gate/review-delta-checker.js");
test("the commit gate blocks a complete step on extra-delta-unaccepted, dropped-pending, or an unreadable record", () => {
  const clean = session("g-clean");
  writeRows(clean, "detail-plan", [row("detail-plan", 0, "full", 1)]);
  assert.ok(!gate(clean).incomplete.includes("detail"), "a clean complete detail passes");
  const scenes = [
    ["extra-delta", (sid) => writeRows(sid, "detail-plan", [row("detail-plan", 0, "full", 1), row("detail-plan", 2, "extra-delta", 2)]), /extra-delta-unaccepted/],
    ["dropped", (sid) => { writeRows(sid, "detail-plan", spentBudget("detail-plan")); writeDropped(sid, "detail-plan", pendingDrop()); }, /dropped-pending/],
    ["torn-dropped", (sid) => { writeRows(sid, "detail-plan", [row("detail-plan", 0, "full", 1)]); writeDropped(sid, "detail-plan", "{torn"); }, /./],
    ["torn-rows", (sid) => writeRows(sid, "detail-plan", ["{torn row"]), /./],
  ];
  for (const [label, arrange, reason] of scenes) {
    const sid = session(`g-${label}`);
    arrange(sid);
    const g = gate(sid);
    assert.ok(g.incomplete.includes("detail"), `${label}: detail blocks the commit (got ${g.incomplete})`);
    assert.match(String(g.incompleteReasons.detail || ""), reason, `${label}: the reason names the cause`);
  }
});
test("a pending Dropped always blocks; the accept sentinel is named only when the exit applies", () => {
  for (const { name, rows, body, want } of DROPPED_CASES) {
    const sid = session("g-hint");
    writeRows(sid, "detail-plan", rows("detail-plan"));
    writeDropped(sid, "detail-plan", body());
    const g = gate(sid);
    assert.ok(g.incomplete.includes("detail"), `${name}: the commit is blocked`);
    assert.strictEqual(String(g.incompleteReasons.detail || "").includes(SENTINEL), want[0], `${name}: sentinel named`);
  }
});
test("the checker reads the baseline store and round-record.js, never the loop implementation", () => {
  const file = path.join(F.ROOT, CHECKER);
  assert.ok(fs.existsSync(file), `${CHECKER} exists`);
  const requires = [...fs.readFileSync(file, "utf8").matchAll(/require\(([^)]*)\)/g)].map((m) => m[1]);
  const bad = requires.filter((r) => /codex-review-loop|run-codex-review-loop/.test(r));
  assert.deepStrictEqual(bad, [], "no loop module is required");
  assert.ok(requires.some((r) => /round-record/.test(r)), "round-record.js is read");
});
caseEnd();

caseBegin("accept-on-complete-clears-the-gate", "hooks/workflow-state/state-io/loop-accept.js");
test("RESIDUAL_ACCEPTED on a complete detail with an extra-delta residual: recorded, still complete, the gate passes", () => {
  const sid = session("acc-xd");
  writeRows(sid, "detail-plan", [row("detail-plan", 0, "full", 1), row("detail-plan", 2, "extra-delta", 2)]);
  const verdict = judged(sid, "detail", "review-residual");
  assert.strictEqual(verdict.applicable, true, `precondition: applicable (got ${verdict.reason})`);
  tick();
  F.need("hooks/workflow-state/state-io/loop-accept.js", "applyResidualAccept")(sid, "detail", "fixture: extra-delta residual accepted", verdict);
  assert.strictEqual(F.read(sid).steps.detail.status, "complete", "detail stays complete");
  assert.ok(F.raw(sid).events.some((e) => e.kind === "review_residual_accept" && e.step === "detail"), "the accept is recorded");
  assert.ok(!gate(sid).incomplete.includes("detail"), "the gate passes after the accept");
  assert.strictEqual(judged(sid, "detail", "review-residual").applicable, false, "the exit no longer applies");
});
test("RESIDUAL_ACCEPTED on a Dropped no round can send records accepted_at and the gate passes", () => {
  for (const { name, rows, body } of DROPPED_CASES.filter((c) => c.want[0])) {
    const sid = session("acc-drop");
    writeRows(sid, "detail-plan", rows("detail-plan"));
    const file = writeDropped(sid, "detail-plan", body());
    const verdict = judged(sid, "detail", "review-residual");
    assert.strictEqual(verdict.applicable, true, `${name}: precondition (got ${verdict.reason})`);
    F.need("hooks/workflow-state/state-io/loop-accept.js", "applyResidualAccept")(sid, "detail", "fixture: dropped paths accepted", verdict);
    assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).accepted_at, `${name}: accepted_at is recorded`);
    assert.ok(!gate(sid).incomplete.includes("detail"), `${name}: the gate passes after the accept`);
  }
});
test("accepting the concerns while a round is left keeps the Dropped pending and the gate blocking", () => {
  const sid = newSid("acc-keep");
  F.seed(sid, F.history("detail"));
  tick();
  writeRows(sid, "detail-plan", [row("detail-plan", 2, "full", 1)]);
  const file = writeDropped(sid, "detail-plan", pendingDrop());
  const verdict = judged(sid, "detail", "review-residual");
  assert.strictEqual(verdict.applicable, true, `precondition: the concerns are acceptable (got ${verdict.reason})`);
  assert.notStrictEqual(verdict.reason, "dropped-pending", "precondition: accepted for its concerns, not for the Dropped");
  const refused = F.need("hooks/workflow-state/state-io/loop-accept.js", "applyResidualAccept")(sid, "detail", "fixture: concerns accepted", verdict);
  assert.strictEqual(refused, null, "the concerns are accepted");
  F.append(sid, [F.st("detail", "complete")]); // the CONFIRM gate's completion
  assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8")).accepted_at, null, "the Dropped is still to be sent");
  const g = gate(sid);
  assert.ok(g.incomplete.includes("detail"), "the gate keeps blocking");
  assert.ok(!String(g.incompleteReasons.detail || "").includes(SENTINEL), "the gate offers the re-run only");
});
caseEnd();

caseBegin("review-tests-accept-adds-no-step-status", "hooks/workflow-state/state-io/review-tests.js");
test("WARNINGS_ACCEPTED on a complete review_tests with an extra-delta residual adds no step_status event", () => {
  const sid = session("acc-rt");
  writeRows(sid, "test-review", [row("test-review", 0, "full", 1), row("test-review", 2, "extra-delta", 2)]);
  const before = statusEvents(sid, "review_tests").length;
  tick();
  const io = F.mod("hooks/workflow-state/state-io");
  const outcome = io.clearReviewTestsWarnings(sid, "fixture: extra-delta warnings accepted", { "tests/f2929.test.js": "a".repeat(40) });
  assert.notStrictEqual(outcome, "nothing-to-clear", "the extra-delta residual is something to clear");
  assert.strictEqual(statusEvents(sid, "review_tests").length, before, "no review_tests step_status event is added");
  assert.strictEqual(F.read(sid).steps.review_tests.status, "complete", "review_tests stays complete");
  assert.strictEqual(judged(sid, "review_tests", "review-tests-warnings").reason === "extra-delta-residual", false, "the exit is spent");
});
test("WARNINGS_ACCEPTED without a manifest is MANIFEST_UNAVAILABLE, writes nothing, and keeps review_delta_due", () => {
  const io = F.mod("hooks/workflow-state/state-io");
  const { deltaDueEvents } = F.mod("hooks/workflow-state/state-io/review-tests-delta.js");
  const { CLEAR_OUTCOME } = F.mod("hooks/workflow-state/state-io/review-tests.js");
  const scenes = [
    ["extra-delta residual", (sid) => writeRows(sid, "test-review", [row("test-review", 0, "full", 1), row("test-review", 2, "extra-delta", 2)])],
    ["pending Dropped", (sid) => { writeRows(sid, "test-review", spentBudget("test-review")); writeDropped(sid, "test-review", pendingDrop()); }],
  ];
  for (const [name, arrange] of scenes) {
    const sid = session("nofiles");
    arrange(sid);
    F.append(sid, deltaDueEvents("write-code-stale", "fixture-2929"));
    const count = F.raw(sid).events.length;
    assert.strictEqual(io.clearReviewTestsWarnings(sid, "fixture accept", null), CLEAR_OUTCOME.MANIFEST_UNAVAILABLE, name);
    assert.strictEqual(F.raw(sid).events.length, count, `${name}: no event is written`);
    assert.ok(F.read(sid).steps.review_tests.review_delta_due, `${name}: review_delta_due stays`);
    const dropped = ctl(sid, "test-review-review-dropped.json");
    if (fs.existsSync(dropped)) assert.strictEqual(JSON.parse(fs.readFileSync(dropped, "utf8")).accepted_at, null, `${name}: not accepted`);
  }
});
caseEnd();
