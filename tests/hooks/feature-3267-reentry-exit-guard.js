#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-gate/reentry-exit-guard.js, hooks/workflow-gate.js
// Tags: TL2, step-reentry, reentry-exit, workflow-gate, pretooluse, accept-sentinel, subprocess, table-driven, scope:issue-specific, pwsh-not-required
// #3267 S7: before the user sees the permission prompt, workflow-gate refuses an accept sentinel whose exit does
// not apply to the step (judge -> applicable:false) or cannot be judged (reason "undeterminable"); the block
// names the exits that do apply. A sentinel that applies, a command that is not an accept sentinel, and a
// sentinel already refused by the form guard (acceptedFormViolation) get null. S9 (ask / deny rows) is not here.
// Assumed interface: deniedExit(toolName, toolInput, sid) -> deny message string | null.
// TL3 gap: the host's permissions.ask prompt is not shown; the hook is spawned with a PreToolUse payload.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3267-guard-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const F = require("./feature-2852-reset-allowance/fixture");
const A = require("../lib/accept-sentinel-fixture");
const GUARD = "hooks/workflow-gate/reentry-exit-guard.js";
const STORE = F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
const denied = () => F.need(GUARD, "deniedExit");

let n = 0;
const newSid = (tag) => `f3267g-${tag}-${process.pid}-${++n}`;
const RE = (step) => ({ kind: "step_reentry", step, cause: "reset", trigger_id: "reset:f3267", provenance: "declared", origin: "fixture-3267" });
const later = () => new Date(Date.now() + 60000).toISOString();
const row = (format, exit) => ({
  schema_version: 2, format, reentry: 0, reentry_cause: "", round: 2, fingerprint: "c".repeat(40),
  verdict: exit === 0 ? "APPROVED" : "NEEDS_REVISION", exit, source: "codex", at: later(),
});
function writeRows(sid, format, list) {
  const file = STORE.files(sid, format, { forWrite: true }).record;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, list.map((r) => JSON.stringify(r)).join("\n") + "\n");
}
const bash = (command) => ({ command, description: "fixture accept sentinel" });
const residualLine = (step, o) => A.sentinelLine(`WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_${step}`, step, "review-residual", o);
const reentryLine = (step, o) => A.sentinelLine(`WORKFLOW_REENTRY_APPROVED_${step}`, step, "reentry-approval", o);

// Seeded sessions: write_tests held (3 reentries, the 3rd re-opened it), write_tests not held, detail with
// a residual (last detail-plan row exit 2), detail with an unreadable record (a directory in its place).
function heldWriteTests() {
  const sid = newSid("held");
  F.seed(sid, F.history("write_tests", [RE("write_tests"), RE("write_tests"), RE("write_tests")]));
  return sid;
}
function freshWriteTests() {
  const sid = newSid("fresh");
  F.seed(sid, F.history("write_tests"));
  return sid;
}
function detailResidual() {
  const sid = newSid("resid");
  F.seed(sid, F.history("detail"));
  writeRows(sid, "detail-plan", [row("detail-plan", 2)]);
  return sid;
}
function detailUnreadable() {
  const sid = newSid("unread");
  F.seed(sid, F.history("detail"));
  fs.mkdirSync(STORE.files(sid, "detail-plan", { forWrite: true }).record, { recursive: true });
  return sid;
}

caseBegin("deny-not-applicable", "hooks/workflow-gate/reentry-exit-guard.js");
test("deniedExit refuses an accept sentinel whose exit does not apply to the step", () => {
  const rows = [
    ["REVIEW_RESIDUAL_ACCEPTED_write_tests (no review-residual exit on write_tests)", freshWriteTests, residualLine("write_tests"), "write_tests"],
    ["REENTRY_APPROVED_write_tests on a step that is not held", freshWriteTests, reentryLine("write_tests"), "write_tests"],
    ["REVIEW_RESIDUAL_ACCEPTED_detail with no residual (last row exit 0)", () => {
      const sid = newSid("clean"); F.seed(sid, F.history("detail")); writeRows(sid, "detail-plan", [row("detail-plan", 0)]); return sid;
    }, residualLine("detail"), "detail"],
    ["over-limit review-residual on a step that is not held", detailResidual, residualLine("detail", { overLimit: true }), "detail"],
  ];
  const misses = [];
  for (const [label, mk, command, step] of rows) {
    const msg = denied()("Bash", bash(command), mk());
    if (typeof msg !== "string" || !msg.trim()) misses.push(`${label}: expected a deny message, got ${JSON.stringify(msg)}`);
    else if (!msg.includes(step)) misses.push(`${label}: the message names the step ${step}: ${msg.slice(0, 160)}`);
  }
  assert.deepStrictEqual(misses, []);
});
caseEnd();

caseBegin("pass-applicable", "hooks/workflow-gate/reentry-exit-guard.js");
test("deniedExit passes (null) an exit that applies, and anything that is not an accept sentinel", () => {
  const rows = [
    ["REENTRY_APPROVED_write_tests while held", heldWriteTests, bash(reentryLine("write_tests"))],
    ["REVIEW_RESIDUAL_ACCEPTED_detail with a residual", detailResidual, bash(residualLine("detail"))],
    ["over-limit review-residual on a held detail", () => {
      const sid = newSid("heldres"); F.seed(sid, F.history("detail", [RE("detail"), RE("detail"), RE("detail")]));
      writeRows(sid, "detail-plan", [Object.assign(row("detail-plan", 2), { reentry: 3, reentry_cause: "reset" })]); return sid;
    }, bash(residualLine("detail", { overLimit: true }))],
    ["a plain command", freshWriteTests, bash("git status")],
    ["a sentinel that is not an accept sentinel", freshWriteTests, bash('echo "<<WORKFLOW_NEXT_STEP_PAUSE: fixture long run>>"')],
    ["a non-command tool", freshWriteTests, { file_path: path.join(TMP, "x.txt"), content: "x" }, "Write"],
    ["a chained accept sentinel (the form guard owns it)", freshWriteTests, bash(`${reentryLine("write_tests")} && git status`)],
  ];
  const misses = [];
  for (const [label, mk, input, tool] of rows) {
    const msg = denied()(tool || "Bash", input, mk());
    if (msg !== null) misses.push(`${label}: expected null, got ${JSON.stringify(String(msg).slice(0, 160))}`);
  }
  assert.deepStrictEqual(misses, []);
});
caseEnd();

// #3267 S2 (case 1): a reset appends step_reentry, so the step's reentry is N+1 while the window's last review
// row still carries reentry N. The judgment reads the window's last row whatever its reentry.
caseBegin("reset-residual-row-of-previous-reentry", "hooks/workflow-gate/reentry-exit-guard.js");
test("deniedExit passes REVIEW_RESIDUAL_ACCEPTED_detail after a reset whose last review (reentry 0) left exit 2", () => {
  const sid = newSid("reset-resid");
  // The review ran in reentry 0 and ended exit 2; the reset then re-opened detail (reentry 1). The rows keep
  // row()'s `at` (after the seeded created_at, where the round window opens): only reentry differs.
  F.seed(sid, F.history("detail", [RE("detail")]));
  writeRows(sid, "detail-plan", [row("detail-plan", 2)]);
  writeRows(sid, "security-plan", [row("security-plan", 0)]);
  const msg = denied()("Bash", bash(residualLine("detail")), sid);
  assert.strictEqual(msg, null, `the residual of the window's last row applies: ${JSON.stringify(String(msg).slice(0, 200))}`);
});
caseEnd();

// #3267 S2b (case 2b): reopened / in-progress recovery / reset residual need the accepted manifest; when it
// cannot be computed (computeAcceptedManifest's resolution: an owned linked worktree, else the session's
// worktree, else the call's cwd) the exit is undeterminable and the guard denies it, listing no
// WARNINGS_ACCEPTED as an exit that applies. Assumed: the guard resolves the repo from toolInput.cwd, else
// process.cwd(), as headOf does.
const gitc = (dir, ...a) => spawnSync("git", ["-C", dir, ...a], { encoding: "utf8", timeout: 30000 });
function testRepo(tag) {
  const repo = path.join(TMP, `repo-${tag}-${++n}`);
  fs.mkdirSync(path.join(repo, "tests"), { recursive: true });
  gitInit(repo);
  fs.writeFileSync(path.join(repo, "tests", "f3267.test.js"), "// fixture test\n");
  gitc(repo, "add", "tests/f3267.test.js");
  return repo;
}
const WARN = "WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED";
const warnLine = () => A.sentinelLine(WARN, "review_tests", "review-tests-warnings", { text: "fixture warnings accepted" });
const ctlPath = (sid, name) => F.mod("hooks/workflow-state/state-io/control-dir.js").controlPath(sid, name, { forWrite: true });
// The three review_tests states that need a manifest. The reset residual row is of the current reentry,
// so this case does not depend on case 1.
const MANIFEST_STATES = [
  ["reopened by write_code", (sid) => F.seed(sid, F.history("review_tests", [F.note("review_tests", "reopen_reason", "write-code-stale")]))],
  ["in_progress after a terminal rc 2", (sid) => {
    F.seed(sid, F.history("review_tests", [F.st("review_tests", "in_progress")]));
    fs.writeFileSync(ctlPath(sid, "test-review-terminal.txt"), `2\n${"e".repeat(40)}\n`);
  }],
  ["reset residual", (sid) => {
    F.seed(sid, F.history("review_tests", [RE("review_tests")]));
    writeRows(sid, "test-review", [Object.assign(row("test-review", 2), { reentry: 1, reentry_cause: "reset" })]);
  }],
];
// atCwd(dir, fn) — runs fn with process.cwd() at dir, so neither toolInput.cwd nor the hook's own cwd is a repo.
function atCwd(dir, fn) {
  const prev = process.cwd();
  process.chdir(dir);
  try { return fn(); } finally { process.chdir(prev); }
}
caseBegin("deny-manifest-undeterminable", "hooks/workflow-gate/reentry-exit-guard.js");
test("deniedExit refuses WARNINGS_ACCEPTED when the accepted manifest cannot be computed (cwd outside any repo)", () => {
  const outside = path.join(TMP, "not-a-repo");
  fs.mkdirSync(outside, { recursive: true });
  const misses = [];
  for (const [label, setup] of MANIFEST_STATES) {
    const sid = newSid("nomf");
    setup(sid);
    const msg = atCwd(outside, () => denied()("Bash", Object.assign(bash(warnLine()), { cwd: F.fwd(outside) }), sid));
    if (typeof msg !== "string" || !msg.trim()) { misses.push(`${label}: expected a deny, got ${JSON.stringify(msg)}`); continue; }
    if (!msg.includes("review_tests")) misses.push(`${label}: the message names review_tests: ${msg.slice(0, 160)}`);
    const exits = msg.split("\n").slice(1).join("\n");
    if (exits.includes(WARN)) misses.push(`${label}: WARNINGS_ACCEPTED is not offered as an applicable exit: ${exits.slice(0, 200)}`);
  }
  assert.deepStrictEqual(misses, []);
});
test("the same states pass (null) when the call's cwd is a repo with a staged test", () => {
  const misses = [];
  for (const [label, setup] of MANIFEST_STATES) {
    const sid = newSid("mf");
    setup(sid);
    const repo = testRepo("mf");
    const msg = atCwd(repo, () => denied()("Bash", Object.assign(bash(warnLine()), { cwd: F.fwd(repo) }), sid));
    if (msg !== null) misses.push(`${label}: expected null, got ${JSON.stringify(String(msg).slice(0, 200))}`);
  }
  assert.deepStrictEqual(misses, []);
});
caseEnd();

// #3267 S7 (case 3): the reason's step= / kind= must name the sentinel's own exit.
caseBegin("deny-reason-names-another-exit", "hooks/workflow-gate/reentry-exit-guard.js");
test("deniedExit refuses a sentinel whose reason names a different step= or kind=", () => {
  const rows = [ // [label, command, word the message names]
    ["REENTRY_APPROVED_write_tests with step=write_code",
      A.sentinelLine("WORKFLOW_REENTRY_APPROVED_write_tests", "write_code", "reentry-approval", { overLimit: true }), "write_code"],
    ["REENTRY_APPROVED_write_tests with kind=review-residual",
      A.sentinelLine("WORKFLOW_REENTRY_APPROVED_write_tests", "write_tests", "review-residual", { overLimit: true }), "review-residual"],
  ];
  const misses = [];
  for (const [label, command, word] of rows) {
    const msg = denied()("Bash", bash(command), heldWriteTests());
    if (typeof msg !== "string" || !msg.trim()) misses.push(`${label}: expected a deny, got ${JSON.stringify(msg)}`);
    else if (!msg.includes(word)) misses.push(`${label}: the message names ${word}: ${msg.slice(0, 200)}`);
  }
  assert.deepStrictEqual(misses, []);
  const ok = denied()("Bash", bash(reentryLine("write_tests", { overLimit: true })), heldWriteTests());
  assert.strictEqual(ok, null, "premise: the matching step= / kind= passes on the held step");
});
caseEnd();

caseBegin("deny-undeterminable", "hooks/workflow-gate/reentry-exit-guard.js");
test("deniedExit refuses when applicability cannot be judged: an unreadable round record or state", () => {
  const msg = denied()("Bash", bash(residualLine("detail")), detailUnreadable());
  assert.ok(typeof msg === "string" && msg.trim(), `an unreadable detail-plan record denies: ${JSON.stringify(msg)}`);
  const broken = newSid("broken");
  F.seed(broken, F.history("detail"));
  fs.writeFileSync(F.statePath(broken), "{ not json", "utf8");
  const msg2 = denied()("Bash", bash(residualLine("detail")), broken);
  assert.ok(typeof msg2 === "string" && msg2.trim(), `an unreadable state denies: ${JSON.stringify(msg2)}`);
});
caseEnd();

// gate(command, sid) -> the hook's JSON decision for one Bash call.
const ENV = { ...process.env, AGENTS_MAIN_ROOT: F.ROOT, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(TMP, "transcripts") };
delete ENV.CLAUDE_CODE_SESSION_ID;
delete ENV.CLAUDECODE;
fs.mkdirSync(ENV.CLAUDE_TRANSCRIPT_BASE_DIR, { recursive: true });
function gate(command, sid) {
  const payload = JSON.stringify({ session_id: sid, hook_event_name: "PreToolUse", cwd: TMP, tool_name: "Bash", tool_input: bash(command) });
  const r = spawnSync(process.execPath, [path.join(F.ROOT, "hooks", "workflow-gate.js")],
    { input: payload, env: ENV, cwd: TMP, encoding: "utf8", timeout: 60000, windowsHide: true });
  assert.ok(!r.error, `workflow-gate spawned: ${r.error && r.error.message}`);
  const raw = String(r.stdout || "").trim();
  let out = null;
  try { out = raw ? JSON.parse(raw) : {}; } catch (_) { out = null; }
  assert.ok(out && typeof out === "object", `workflow-gate wrote one JSON object (rc=${r.status}): ${raw.slice(0, 200)}`);
  return out;
}

caseBegin("gate-hook-in", "hooks/workflow-gate.js");
test("workflow-gate blocks a not-applicable accept sentinel with the guard's message, and not an applicable one", () => {
  const sid = freshWriteTests();
  const command = reentryLine("write_tests");
  const expected = denied()("Bash", bash(command), sid);
  assert.ok(typeof expected === "string" && expected.trim(), "premise: deniedExit denies this call");
  const out = gate(command, sid);
  assert.strictEqual(out.decision, "block", `blocked: ${JSON.stringify(out).slice(0, 200)}`);
  assert.ok(String(out.reason || "").includes(expected.trim().split("\n")[0]), `the block carries the guard's message: ${String(out.reason).slice(0, 200)}`);
  const held = heldWriteTests();
  const ok = gate(command, held);
  const firstLine = expected.trim().split("\n")[0];
  assert.ok(!(ok.decision === "block" && String(ok.reason || "").includes(firstLine)), `an applicable exit is not refused by the guard: ${JSON.stringify(ok).slice(0, 200)}`);
});
caseEnd();
