#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/state-io/loop-accept.js, hooks/workflow-state/state-io/exit6-marker.js, hooks/workflow-state/evidence-resolver.js, hooks/workflow-state/state-io/review-tests.js, hooks/workflow-mark/review-residual-handler.js, hooks/workflow-mark.js
// Tags: TL2, step-reentry, reentry-exit, review-residual, exit6-marker, review-tests-recovery, commit-gate, scope:issue-specific, pwsh-not-required
// #3267 S5 / S6 / S6a: applyResidualAccept(sid, step, reason, verdict) writes review_residual_accept {step,
// formats, reason}; review_security also completes (completion_basis=review-residual-accepted) and passes the
// commit gate; outline / detail stay pending but lose round-number.txt and, after an exit 6 terminal, gain the
// exit6 marker, so hasUnresolvedReviewCycle clears (ledger presence ignored) and the wrapper's exit 9 guard
// releases. clearBranch's 4th branch accepts a reset-cleared pending review_tests with a residual.
// verdict is assumed to be judge()'s result ({applicable, reason, formats, residual}).
// TL3 gap: the user's approval in the permissions.ask dialog; the sentinel runs through workflow-mark.js here.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3267-accept-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const F = require("./feature-2852-reset-allowance/fixture");
const LOOP_ACCEPT = "hooks/workflow-state/state-io/loop-accept.js";
const EXIT6 = "hooks/workflow-state/state-io/exit6-marker.js";
const CD = F.mod("hooks/workflow-state/state-io/control-dir.js");
const STORE = F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
const { hasCompletionEvidence } = F.mod("hooks/workflow-state/evidence-resolver.js");

let n = 0;
const newSid = (tag) => `f3267-${tag}-${process.pid}-${++n}`;
const ctl = (sid, name) => CD.controlPath(sid, name, { forWrite: true });
const later = () => new Date(Date.now() + 60000).toISOString();
const RE = (step) => ({ kind: "step_reentry", step, cause: "reset", trigger_id: "reset:f3267", provenance: "declared", origin: "fixture-3267" });
// writeRows(sid, format, rows) — the step-wide round record, as the wrapper's appendRow leaves it.
function writeRows(sid, format, list) {
  const file = STORE.files(sid, format, { forWrite: true }).record;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, list.map((r) => JSON.stringify(r)).join("\n") + "\n");
}
const row = (format, exit, reentry) => ({
  schema_version: 2, format, reentry: reentry || 0, reentry_cause: reentry ? "reset" : "", round: 2,
  fingerprint: "b".repeat(40), verdict: exit === 0 ? "APPROVED" : "NEEDS_REVISION", exit, source: "codex", at: later(),
});
const verdictOf = (formats) => ({ applicable: true, reason: null, formats, residual: true });
const eventsOf = (sid, kind) => F.raw(sid).events.filter((e) => e.kind === kind);
const writeTerminal = (sid, format, rc, fp, ledger) => fs.writeFileSync(ctl(sid, `${format}-terminal.txt`), `${rc}\n${fp}\n${ledger || ""}\n`);
const writePlan = (sid, suffix) => fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${suffix}.md`), `# ${suffix}\n`);
const apply = () => F.need(LOOP_ACCEPT, "applyResidualAccept");

caseBegin("review-security-completes", "hooks/workflow-state/state-io/loop-accept.js");
test("REVIEW_RESIDUAL_ACCEPTED_review_security: complete with completion_basis, one event, the commit gate passes", () => {
  const sid = newSid("sec");
  F.seed(sid, F.history("review_security"));
  writeRows(sid, "security-code", [row("security-code", 6)]);
  apply()(sid, "review_security", "fixture: residual HIGH accepted by the user", verdictOf(["review-security-shared"]));
  const entry = F.read(sid).steps.review_security;
  assert.strictEqual(entry.status, "complete", "review_security is complete");
  assert.strictEqual(entry.completion_basis, "review-residual-accepted", "completion_basis annotation");
  const acc = eventsOf(sid, "review_residual_accept");
  assert.strictEqual(acc.length, 1, "one review_residual_accept event");
  assert.strictEqual(acc[0].step, "review_security");
  assert.deepStrictEqual(acc[0].formats, ["review-security-shared"], "formats are ledger names");
  assert.match(String(acc[0].reason), /residual HIGH accepted/, "the reason is recorded");
  const { collectIncompleteSteps } = F.mod("hooks/workflow-gate/commit-gate-steps.js");
  // The gate reads the step's diff from a repo (glossary check, commit mode); an empty repo has none to check.
  const repo = path.join(TMP, `repo-${sid}`);
  gitInit(repo);
  const gate = collectIncompleteSteps({ state: F.read(sid), commitSnapshot: null, sessionId: sid, repoDir: repo,
    docsOnly: false, isWip: false, skippable: [] });
  assert.ok(!gate.incomplete.includes("review_security"), `commit gate: review_security settled (got ${gate.incomplete})`);
});
test("the accept batch is atomic: the completion and the accept event land in one seq run", () => {
  const sid = newSid("sec-batch");
  F.seed(sid, F.history("review_security"));
  writeRows(sid, "security-code", [row("security-code", 2)]);
  apply()(sid, "review_security", "fixture: residual accepted", verdictOf(["review-security-shared"]));
  const ev = F.raw(sid).events;
  const acc = ev.find((e) => e.kind === "review_residual_accept");
  const done = ev.find((e) => e.kind === "step_status" && e.step === "review_security" && e.status === "complete");
  assert.ok(acc && done, "both events present");
  assert.ok(Math.abs(acc.seq - done.seq) <= 3, "written in the same batch");
});
// A write that fails on the batch holding one of the two events must leave neither: two separate
// appendEvents calls would keep the first one. Each scene fails on a different event's batch.
test("the accept batch is atomic: a write failing on either event leaves neither the accept nor the complete", () => {
  const EV = F.mod("hooks/workflow-state/state-io/events.js");
  const orig = EV.appendEvents;
  const isAccept = (e) => e && e.kind === "review_residual_accept";
  const isDone = (e) => e && e.kind === "step_status" && e.step === "review_security" && e.status === "complete";
  for (const [label, failOn] of [["fails on the accept event", isAccept], ["fails on the completion", isDone]]) {
    const sid = newSid("sec-fail");
    F.seed(sid, F.history("review_security"));
    writeRows(sid, "security-code", [row("security-code", 6)]);
    const before = F.raw(sid).events.length;
    let calls = 0;
    EV.appendEvents = (s, built, opts) => orig(s, (evs, view) => {
      calls += 1;
      const out = typeof built === "function" ? built(evs, view) : built;
      if ([].concat(out || []).some(failOn)) throw new Error("fixture: the state write fails");
      return out;
    }, opts);
    try {
      assert.throws(() => apply()(sid, "review_security", "fixture: residual accepted", verdictOf(["review-security-shared"])),
        /fixture: the state write fails/, `${label}: the failure surfaces`);
    } finally {
      EV.appendEvents = orig;
    }
    assert.ok(calls >= 1, `${label}: the write went through events.appendEvents`);
    assert.strictEqual(F.raw(sid).events.length, before, `${label}: no event written`);
    assert.strictEqual(eventsOf(sid, "review_residual_accept").length, 0, `${label}: no accept event`);
    assert.notStrictEqual(F.read(sid).steps.review_security.status, "complete", `${label}: review_security not complete`);
  }
});
caseEnd();

// ---- the sentinel through hooks/workflow-mark.js (child process) ----
const MARK = require("../lib/workflow-mark-output");
const AS = require("../lib/accept-sentinel-fixture");
const sentinel = (step, text) => AS.sentinelLine(`WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_${step}`, step, "review-residual", { text });
const mark = (sid, cmd) => MARK.runMark(MARK.bashPayload(cmd, { sid, cwd: TMP }), { cwd: TMP });

caseBegin("sentinel-through-workflow-mark", "hooks/workflow-mark/review-residual-handler.js");
test("REVIEW_RESIDUAL_ACCEPTED_review_security via workflow-mark.js: one accept event, review_security complete", () => {
  const sid = newSid("mark-sec");
  F.seed(sid, F.history("review_security"));
  writeRows(sid, "security-code", [row("security-code", 6)]);
  const r = mark(sid, sentinel("review_security", "fixture: residual HIGH accepted via the hook"));
  assert.doesNotMatch(r.stdout + r.stderr, /no handler for this sentinel|\[NOT APPLIED\]/, `applied: ${r.stdout}${r.stderr}`);
  const acc = eventsOf(sid, "review_residual_accept");
  assert.strictEqual(acc.length, 1, "one review_residual_accept event");
  assert.deepStrictEqual([acc[0].step, acc[0].formats], ["review_security", ["review-security-shared"]]);
  assert.match(String(acc[0].reason), /residual HIGH accepted via the hook/, "the reason text is recorded");
  const entry = F.read(sid).steps.review_security;
  assert.deepStrictEqual([entry.status, entry.completion_basis], ["complete", "review-residual-accepted"]);
});
test("REVIEW_RESIDUAL_ACCEPTED_detail via workflow-mark.js: the accept event, detail stays pending", () => {
  const sid = newSid("mark-detail");
  F.seed(sid, F.history("detail"));
  writePlan(sid, "detail");
  writeRows(sid, "detail-plan", [row("detail-plan", 2)]);
  writeRows(sid, "security-plan", [row("security-plan", 0)]);
  fs.writeFileSync(ctl(sid, "detail-plan-round-number.txt"), "3\n");
  mark(sid, sentinel("detail", "fixture: detail residual accepted via the hook"));
  const acc = eventsOf(sid, "review_residual_accept");
  assert.strictEqual(acc.length, 1, "one review_residual_accept event");
  assert.deepStrictEqual(acc[0].formats, ["detail-plan"]);
  assert.notStrictEqual(F.read(sid).steps.detail.status, "complete", "detail is not completed");
  assert.ok(!fs.existsSync(ctl(sid, "detail-plan-round-number.txt")), "round-number.txt removed");
});
test("a step without a residual: NOT APPLIED on the strong channel, no event, status unchanged", () => {
  const sid = newSid("mark-none");
  F.seed(sid, F.history("review_security"));
  writeRows(sid, "security-code", [row("security-code", 0)]);
  const before = F.raw(sid).events.length;
  const r = mark(sid, sentinel("review_security", "fixture: nothing to accept"));
  const why = MARK.unappliedFailure(r, "review_security");
  assert.strictEqual(why, null, why || "");
  assert.strictEqual(F.raw(sid).events.length, before, "no event written");
  assert.notStrictEqual(F.read(sid).steps.review_security.status, "complete");
});
caseEnd();

caseBegin("plan-steps-stay-pending", "hooks/workflow-state/state-io/loop-accept.js");
test("detail records only the residual formats, stays pending, and loses its round-number file", () => {
  const sid = newSid("detail");
  F.seed(sid, F.history("detail"));
  writePlan(sid, "detail");
  writeRows(sid, "detail-plan", [row("detail-plan", 2)]);
  writeRows(sid, "security-plan", [row("security-plan", 0)]);
  fs.writeFileSync(ctl(sid, "detail-plan-round-number.txt"), "3\n");
  writeTerminal(sid, "detail-plan", 2, "c".repeat(40));
  apply()(sid, "detail", "fixture: detail residual accepted", verdictOf(["detail-plan"]));
  assert.notStrictEqual(F.read(sid).steps.detail.status, "complete", "detail is not completed by the accept");
  const acc = eventsOf(sid, "review_residual_accept");
  assert.strictEqual(acc.length, 1);
  assert.deepStrictEqual(acc[0].formats, ["detail-plan"], "security-plan had no residual and is not recorded");
  assert.ok(!fs.existsSync(ctl(sid, "detail-plan-round-number.txt")), "round-number.txt removed");
  assert.ok(!fs.existsSync(ctl(sid, "detail-plan-exit6-accepted.txt")), "no exit6 marker after an exit 2 terminal");
  assert.strictEqual(hasCompletionEvidence("detail", sid), true, "the review cycle reads resolved (next-step can reach CONFIRM_DETAIL)");
});
test("outline after an exit 6 terminal: the exit6 marker binds to terminal lines 2-3", () => {
  const sid = newSid("outline");
  F.seed(sid, F.history("outline"));
  writePlan(sid, "outline");
  writeRows(sid, "outline-plan", [row("outline-plan", 6)]);
  fs.writeFileSync(ctl(sid, "outline-plan-round-number.txt"), "2\n");
  const fp = "d".repeat(40);
  const ledger = path.join(TMP, "outline-plan-concern-ledger.txt").replace(/\\/g, "/");
  writeTerminal(sid, "outline-plan", 6, fp, ledger);
  apply()(sid, "outline", "fixture: outline residual accepted", verdictOf(["outline-plan"]));
  assert.notStrictEqual(F.read(sid).steps.outline.status, "complete", "outline is not completed by the accept");
  const marker = ctl(sid, "outline-plan-exit6-accepted.txt");
  assert.ok(fs.existsSync(marker), "exit6 marker written");
  const body = fs.readFileSync(marker, "utf8");
  assert.match(body, /^accepted_at=\S+$/m);
  assert.match(body, new RegExp(`^terminal_fp=${fp}$`, "m"));
  assert.ok(body.split(/\r?\n/).includes(`terminal_ledger=${ledger}`), "terminal_ledger copied from line 3");
  assert.strictEqual(hasCompletionEvidence("outline", sid), true, "evidence clears after the accept");
});
caseEnd();

// #3267 S5 (case 4): applyResidualAccept re-judges from the rows it reads inside the lock (the append
// builder); a verdict computed before the lock is never recorded as is.
caseBegin("rejudge-inside-the-lock", "hooks/workflow-state/state-io/loop-accept.js");
test("a stale verdict naming a format with no residual records only the formats the fresh rows support", () => {
  const sid = newSid("stale-detail");
  F.seed(sid, F.history("detail"));
  writePlan(sid, "detail");
  writeRows(sid, "detail-plan", [row("detail-plan", 2)]);
  writeRows(sid, "security-plan", [row("security-plan", 0)]);
  const why = apply()(sid, "detail", "fixture: stale verdict", verdictOf(["detail-plan", "security-plan"]));
  assert.strictEqual(why, null, "applied");
  const acc = eventsOf(sid, "review_residual_accept");
  assert.strictEqual(acc.length, 1, "one accept event");
  assert.deepStrictEqual(acc[0].formats, ["detail-plan"], "security-plan (approved) is not recorded");
});
test("a stale verdict on rows that are all approved records nothing and says why", () => {
  for (const [step, rows, formats] of [
    ["detail", { "detail-plan": [row("detail-plan", 0)], "security-plan": [row("security-plan", 0)] }, ["detail-plan"]],
    ["review_security", { "security-code": [row("security-code", 0)] }, ["review-security-shared"]],
  ]) {
    const sid = newSid(`stale-ok-${step}`);
    F.seed(sid, F.history(step));
    if (step === "detail") writePlan(sid, "detail");
    for (const [format, list] of Object.entries(rows)) writeRows(sid, format, list);
    const before = F.raw(sid).events.length;
    const why = apply()(sid, step, "fixture: stale verdict", verdictOf(formats));
    assert.ok(typeof why === "string" && why.length > 0, `${step}: a refusal reason (got ${JSON.stringify(why)})`);
    assert.strictEqual(F.raw(sid).events.length, before, `${step}: no event written`);
    assert.notStrictEqual(F.read(sid).steps[step].status, "complete", `${step}: not completed`);
  }
});
test("rows that turn approved between the caller's judgment and the lock are read inside the builder", () => {
  const EV = F.mod("hooks/workflow-state/state-io/events.js");
  const orig = EV.appendEvents;
  const sid = newSid("race");
  F.seed(sid, F.history("review_security"));
  writeRows(sid, "security-code", [row("security-code", 6)]);
  let wrapped = 0;
  EV.appendEvents = (s, built, opts) => orig(s, (evs, view) => {
    wrapped += 1;
    // A new approved round lands after the caller judged but before the builder runs.
    writeRows(sid, "security-code", [row("security-code", 6), Object.assign(row("security-code", 0), { round: 3 })]);
    return typeof built === "function" ? built(evs, view) : built;
  }, opts);
  let why;
  try {
    why = apply()(sid, "review_security", "fixture: raced accept", verdictOf(["review-security-shared"]));
  } finally {
    EV.appendEvents = orig;
  }
  assert.ok(wrapped >= 1, "premise: the write went through events.appendEvents");
  assert.ok(typeof why === "string" && why.length > 0, `refused from the fresh rows (got ${JSON.stringify(why)})`);
  assert.strictEqual(eventsOf(sid, "review_residual_accept").length, 0, "no accept event");
  assert.notStrictEqual(F.read(sid).steps.review_security.status, "complete", "review_security not completed");
});
caseEnd();

caseBegin("exit6-marker-module", "hooks/workflow-state/state-io/exit6-marker.js");
test("exit6-marker.js owns the MARKERS table moved from bin/accept-exit6-residual", () => {
  const m = F.need(EXIT6);
  assert.deepStrictEqual(m.MARKERS, {
    "outline-plan": "outline-plan-exit6-accepted.txt",
    "detail-plan": "detail-plan-exit6-accepted.txt",
    "security-plan": "review-plan-security-exit6-accepted.txt",
    "security-code": "security-code-exit6-accepted.txt",
    "test-review": "review-tests-exit6-accepted.txt",
  });
  const src = fs.readFileSync(path.join(F.ROOT, "bin", "accept-exit6-residual"), "utf8");
  assert.match(src, /exit6-marker/, "bin/accept-exit6-residual requires the module");
  assert.doesNotMatch(src, /"outline-plan":\s*"outline-plan-exit6-accepted\.txt"/, "the table is not copied in bin");
});
caseEnd();

caseBegin("unresolved-cycle-marks", "hooks/workflow-state/evidence-resolver.js");
test("hasUnresolvedReviewCycle: round-number or an unaccepted exit 6 terminal; the ledger alone is not a mark", () => {
  const ROWS = [ // [label, setup(sid), evidence]
    ["ledger only", (sid) => fs.writeFileSync(ctl(sid, "outline-plan-concern-ledger.txt"), "# ledger\n"), true],
    ["round-number present", (sid) => fs.writeFileSync(ctl(sid, "outline-plan-round-number.txt"), "2\n"), false],
    ["exit 2 terminal, no round-number", (sid) => writeTerminal(sid, "outline-plan", 2, "e".repeat(40)), true],
    ["exit 6 terminal, no marker", (sid) => writeTerminal(sid, "outline-plan", 6, "e".repeat(40), "L"), false],
    ["exit 6 terminal, matching marker", (sid) => {
      writeTerminal(sid, "outline-plan", 6, "e".repeat(40), "L");
      fs.writeFileSync(ctl(sid, "outline-plan-exit6-accepted.txt"), `accepted_at=x\nreason=r\nterminal_fp=${"e".repeat(40)}\nterminal_ledger=L\n`);
    }, true],
    ["exit 6 terminal, marker of an older terminal", (sid) => {
      writeTerminal(sid, "outline-plan", 6, "e".repeat(40), "L");
      fs.writeFileSync(ctl(sid, "outline-plan-exit6-accepted.txt"), `accepted_at=x\nreason=r\nterminal_fp=${"f".repeat(40)}\nterminal_ledger=L\n`);
    }, false],
  ];
  for (const [label, setup, want] of ROWS) {
    const sid = newSid("cycle");
    F.seed(sid, F.history("outline"));
    writePlan(sid, "outline");
    setup(sid);
    assert.strictEqual(hasCompletionEvidence("outline", sid), want, `${label}: evidence=${want}`);
  }
});
caseEnd();

// The wrapper's terminal guard, sourced as the five wrappers do. rc 0 = released, 9 = held at exit 9.
function checkTerminal(sid, format, marker, currentFp) {
  const lib = path.join(F.ROOT, "bin", "lib", "codex-review-loop", "review-wrapper-control.sh").replace(/\\/g, "/");
  const script = 'source "$1" || exit 70; SESSION_ID="$2"; rwc_resolve "$3" f3267; rwc_check_terminal f3267 "$5" "$4" "$3"';
  return spawnSync("bash", ["-c", script, "f3267", lib, sid, format, marker, currentFp],
    { encoding: "utf8", timeout: 60000, cwd: TMP, env: Object.assign({}, process.env) });
}

caseBegin("exit9-released-after-accept", "hooks/workflow-state/state-io/loop-accept.js");
test("after an exit 6 accept the next review with a changed input is not held at exit 9", () => {
  const sid = newSid("exit9");
  F.seed(sid, F.history("detail"));
  writePlan(sid, "detail");
  writeRows(sid, "detail-plan", [row("detail-plan", 6)]);
  writeTerminal(sid, "detail-plan", 6, "1".repeat(40), "");
  const before = checkTerminal(sid, "detail-plan", "detail-plan-exit6-accepted.txt", "2".repeat(40));
  assert.strictEqual(before.status, 9, `premise: an unaccepted exit 6 holds at exit 9 (stderr: ${before.stderr})`);
  writeTerminal(sid, "detail-plan", 6, "1".repeat(40), "");
  apply()(sid, "detail", "fixture: exit 6 residual accepted", verdictOf(["detail-plan"]));
  const r = checkTerminal(sid, "detail-plan", "detail-plan-exit6-accepted.txt", "2".repeat(40));
  assert.strictEqual(r.status, 0, `the guard releases after the accept (stderr: ${r.stderr})`);
});
caseEnd();

caseBegin("review-tests-reset-pending", "hooks/workflow-state/state-io/review-tests.js");
// A pending review_tests after a reset (its reopen_reason cleared), whose window review left a residual.
function resetPending(tag) {
  const sid = newSid(tag);
  F.seed(sid, F.history("review_tests", ["write_tests", RE("review_tests")]));
  writeRows(sid, "test-review", [row("test-review", 2, 1)]);
  writePlan(sid, "detail"); // detail is complete, so the manifest's detail element needs the plan
  const repo = path.join(TMP, `${sid}-repo`);
  fs.mkdirSync(path.join(repo, "tests"), { recursive: true });
  gitInit(repo);
  fs.writeFileSync(path.join(repo, "tests", "f3267.test.js"), "// fixture test\n");
  spawnSync("git", ["-C", repo, "add", "tests/f3267.test.js"], { encoding: "utf8", timeout: 30000 });
  return { sid, repo };
}
test("Test 2: WARNINGS_ACCEPTED on a reset-cleared pending completes review_tests with the manifest; the gate passes", () => {
  const io = F.mod("hooks/workflow-state/state-io");
  const { computeReviewScopeManifest } = F.mod("hooks/workflow-gate/review-tests-evidence.js");
  const { checkReviewTests } = F.mod("hooks/workflow-gate/review-tests-checker.js");
  const { sid, repo } = resetPending("rt");
  const pre = F.read(sid).steps.review_tests;
  assert.strictEqual(pre.status, "pending", "premise: pending");
  assert.ok(!pre.reopen_reason, "premise: no reopen_reason after the reset");
  const manifest = computeReviewScopeManifest(repo, { sessionId: sid });
  assert.ok(manifest.ok && Object.keys(manifest.files).length === 1, "premise: one staged test in the manifest");
  const outcome = io.clearReviewTestsWarnings(sid, "fixture: residual warnings accepted", manifest);
  assert.notStrictEqual(outcome, "nothing-to-clear", "the 4th branch applies");
  const entry = F.read(sid).steps.review_tests;
  assert.strictEqual(entry.status, "complete", "review_tests complete");
  assert.ok(!entry.warnings_summary, "no warnings left");
  // The projection hands back a frozen view; compare its entries, not its prototype.
  assert.deepStrictEqual({ ...entry.review_scope_manifest.files }, { ...manifest.files }, "the manifest is restored");
  const origin = F.raw(sid).events.filter((e) => e.step === "review_tests" && e.kind === "step_status").pop().origin;
  assert.strictEqual(origin, "accept-residual-review-tests", "written through buildRecoveryEvents");
  const gate = checkReviewTests("review_tests", entry, { docsOnly: false, writeTestsEvidenceBypassed: false, repoDir: repo, sessionId: sid });
  assert.strictEqual(gate.action, "skip", `commit gate: no warnings-pending, manifest fresh (got ${JSON.stringify(gate)})`);
});
test("Test 2 via workflow-mark.js: the WARNINGS_ACCEPTED sentinel on a reset-cleared pending completes review_tests; the gate passes", () => {
  const { computeReviewScopeManifest } = F.mod("hooks/workflow-gate/review-tests-evidence.js");
  const { checkReviewTests } = F.mod("hooks/workflow-gate/review-tests-checker.js");
  const { sid, repo } = resetPending("rt-mark");
  assert.strictEqual(F.read(sid).steps.review_tests.status, "pending", "premise: pending");
  const cmd = AS.sentinelLine("WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED", "review_tests", "review-tests-warnings",
    { text: "fixture: residual warnings accepted via the hook" });
  // The hook resolves the repo from the payload's top-level cwd; the seeded state's cwd is a placeholder.
  const r = MARK.runMark(Object.assign(MARK.bashPayload(cmd, { sid, cwd: repo }), { cwd: F.fwd(repo) }), { cwd: repo });
  assert.doesNotMatch(r.stdout + r.stderr, /\[NOT APPLIED\]|nothing to accept/, `applied: ${r.stdout}${r.stderr}`);
  const entry = F.read(sid).steps.review_tests;
  assert.strictEqual(entry.status, "complete", `review_tests complete (${r.stdout}${r.stderr})`);
  assert.ok(!entry.warnings_summary, "no warnings left");
  assert.match(String(entry.warnings_accepted_reason), /residual warnings accepted via the hook/, "the reason text is recorded");
  const manifest = computeReviewScopeManifest(repo, { sessionId: sid });
  assert.deepStrictEqual({ ...entry.review_scope_manifest.files }, { ...manifest.files }, "the hook recorded the repo's manifest");
  const gate = checkReviewTests("review_tests", entry, { docsOnly: false, writeTestsEvidenceBypassed: false, repoDir: repo, sessionId: sid });
  assert.strictEqual(gate.action, "skip", `commit gate: no warnings-pending, manifest fresh (got ${JSON.stringify(gate)})`);
});
test("without a manifest the 4th branch returns MANIFEST_UNAVAILABLE and writes nothing", () => {
  const io = F.mod("hooks/workflow-state/state-io");
  const { sid } = resetPending("rt-nomf");
  const before = F.raw(sid).events.length;
  const outcome = io.clearReviewTestsWarnings(sid, "fixture: residual warnings accepted", null);
  assert.strictEqual(outcome, "manifest-unavailable");
  assert.strictEqual(F.raw(sid).events.length, before, "no event written");
  assert.strictEqual(F.read(sid).steps.review_tests.status, "pending", "still pending");
});
// Case 1, realistic: the review row was written in reentry 0, before the reset appended step_reentry.
test("a reset-cleared pending whose last review row is of the previous reentry is still accepted (reset residual)", () => {
  const io = F.mod("hooks/workflow-state/state-io");
  const { sid } = resetPending("rt-prev");
  // row()'s `at` lies after the seeded created_at (the window's open); only the reentry is behind the step's.
  writeRows(sid, "test-review", [row("test-review", 2, 0)]);
  const outcome = io.clearReviewTestsWarnings(sid, "fixture: residual warnings accepted", { "tests/f3267.test.js": "a".repeat(40) });
  assert.notStrictEqual(outcome, "nothing-to-clear", "the window's last row (reentry 0) left a residual");
  assert.strictEqual(F.read(sid).steps.review_tests.status, "complete", "review_tests complete");
});
// Case 2a: the backstop lets "evidence-refused" through (like "nothing-to-clear"), so clearBranch reports its
// own outcome and the handler keeps its EVIDENCE_REFUSED message; it never becomes GATE_REFUSED.
// The real evidence is refused too (fallback-raw-unowned, as in feature-2478 T9: rc 3 pinned to the
// fingerprint, the only fallback raw under an ambient wsid this session does not own), so clearBranch
// refuses on its own and writes nothing. judge() is stubbed because with {} it never reaches that refusal
// (an unpinned rc 3 reads stale-evidence).
test("the sentinel backstop passes a judge verdict of evidence-refused through to clearBranch", () => {
  const io = F.mod("hooks/workflow-state/state-io");
  const EA = F.mod("hooks/workflow-state/reentry/exit-applicability.js");
  const { getPlansArtifactPath } = F.mod("hooks/lib/plans-artifact-registry.js");
  const sid = newSid("rt-evref");
  const wsid = `f3267-evref-wsid-${process.pid}`;
  F.seed(sid, F.history("review_tests", [F.st("review_tests", "in_progress")]));
  fs.writeFileSync(ctl(sid, "test-review-terminal.txt"), `3\n${"e".repeat(40)}\n`);
  fs.writeFileSync(getPlansArtifactPath(wsid, "test-review-fallback-raw"), "<!-- begin-codex-output -->\nAPPROVED\n<!-- end-codex-output -->\n");
  const ambient = path.join(TMP, "evref-cwd");
  fs.mkdirSync(ambient, { recursive: true });
  fs.writeFileSync(path.join(ambient, "WORKTREE_NOTES.md"), `# notes\n\nSession-ID: ${wsid}\n`);
  const before = F.raw(sid).events.length;
  const orig = EA.judge;
  const cwd = process.cwd();
  EA.judge = () => ({ applicable: false, reason: "evidence-refused", formats: [], residual: false });
  const opts = { fingerprint: "e".repeat(40), acceptReason: "step=review_tests kind=review-tests-warnings fixture text" };
  let outcome;
  try {
    process.chdir(ambient);
    outcome = io.clearReviewTestsWarnings(sid, null, { "tests/f3267.test.js": "a".repeat(40) }, opts);
  } finally {
    process.chdir(cwd);
    EA.judge = orig;
  }
  assert.strictEqual(opts.gateError, undefined, `no gate error is reported (outcome ${outcome})`);
  assert.strictEqual(outcome, "evidence-refused", "clearBranch's own refusal is the outcome");
  assert.strictEqual(F.raw(sid).events.length, before, "nothing written");
  assert.strictEqual(F.read(sid).steps.review_tests.status, "in_progress", "still in_progress");
});
test("a reset-cleared pending whose window review approved has nothing to clear", () => {
  const io = F.mod("hooks/workflow-state/state-io");
  const { sid } = resetPending("rt-ok");
  writeRows(sid, "test-review", [row("test-review", 0, 1)]);
  const before = F.raw(sid).events.length;
  assert.strictEqual(io.clearReviewTestsWarnings(sid, "fixture", { "tests/x.test.js": "a".repeat(40) }), "nothing-to-clear");
  assert.strictEqual(F.raw(sid).events.length, before, "no event written");
});
caseEnd();
