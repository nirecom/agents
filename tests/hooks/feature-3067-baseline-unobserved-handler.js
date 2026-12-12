#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-mark/run-tests-baseline-unobserved-handler.js, hooks/lib/sentinel-patterns.js, hooks/workflow-mark.js, hooks/workflow-state/state-io/events.js, hooks/workflow-run-tests/record-run.js, hooks/lib/run-tests-completion-note.js, settings.json
// Tags: TL2, hooks, run-tests, baseline, approval, sentinel, workflow-mark, workflow-state, scope:issue-specific, step-reentry, reentry-limit, accept-answer
// #3067 step 3: WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED completes a run_tests whose only
// blockers are approvable rows, bound to the fixture repo's HEAD; every other state is refused.
// TL3 gap (what this test does NOT catch):
// - The user answering the settings.json ask prompt for the sentinel in a live session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

// Fixture isolation: pin the state / plans dirs to temp and unset the session ID before any hook loads.
const restore = isolate();
const F = require("../lib/baseline-unobserved-fixture");
const { runMark, bashPayload, unappliedFailure, infoFailure } = require("../lib/workflow-mark-output");
process.env.RUN_ALL_CACHE_DIR = path.join(F.TMP, "cache");
fs.mkdirSync(process.env.RUN_ALL_CACHE_DIR);
after(() => { restore(); F.cleanup(); });

const mod = (rel) => require(path.join(F.ROOT, rel));
const REASON = "base worktree could not start the test";
const A = ["tests/bin/a.sh", "undetermined", "unrunnable-at-base"];
const B = ["tests/bin/b.sh", "undetermined", "ambiguous-exit-142"];
const P = ["tests/bin/p.sh", "preexisting", "base-fail"];
const M = ["tests/bin/m.sh", "undetermined", "missing-at-base", "not-run"];
const asTest = ([p, c, d]) => ({ path: p, class: c, detail: d });
const pick = (e) => ({ status: e.status, completion_basis: e.completion_basis ?? null,
  run_outcome: e.run_outcome ?? null, accept: e.baseline_unobserved_accept ?? null });

// #3249: the reason is the consumed answer's display text, and the answer is consumed exactly once.
function assertApproved(id, head, tests, label, ans) {
  const e = F.runTests(id);
  assert.equal(e.status, "complete", `${label}: status`);
  assert.equal(e.completion_basis, F.BASIS, `${label}: completion_basis`);
  assert.equal(e.run_outcome, "pass", `${label}: run_outcome`);
  const acc = e.baseline_unobserved_accept || {};
  assert.equal(acc.reason, ans.display, `${label}: accept.reason is the answer's display`);
  assert.equal(acc.head, head, `${label}: accept.head`);
  assert.deepEqual(structuredClone(acc.tests), tests, `${label}: accept.tests are the approvable rows only`);
  const used = F.usedAnswers(id);
  assert.deepEqual(used.map((u) => [u.answer_seq, u.step, u.accept, u.over_limit]),
    [[ans.seq, "run_tests", F.ACCEPT_KIND, false]], `${label}: one accept_answer_used for the answer`);
}

// approve(label, extra) — a pending state of A, B, P bound to a fresh repo's HEAD, then the sentinel
// naming a freshly seeded answer.
function approve(label, extra = {}) {
  const repo = F.repo(label);
  const head = F.headOf(repo);
  const id = F.sid(label);
  F.seedPending(id, Object.assign({ rows: [A, B, P], head }, extra));
  const ans = F.answer(id);
  return { repo, head, id, ans, res: F.handle(id, ans.cmd, repo) };
}

caseBegin("approve-approvable-rows", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("approve-approvable-rows", () => {
  const { head, id, ans, res } = approve("normal");
  assert.equal(res.handled, true, "the handler claims the sentinel");
  assert.equal(res.unapplied, "", "nothing refused");
  assertApproved(id, head, [asTest(A), asTest(B)], "normal", ans);
  assert.match(res.info, /RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED/, "info names the sentinel");
});
caseEnd();

// The classification `record` really writes (with --head) is the one the handler accepts.
const cli = F.cli;

caseBegin("approve-after-real-record", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("approve-after-real-record", () => {
  const repo = F.repo("cli");
  const head = F.headOf(repo);
  const id = F.sid("cli");
  F.seedPending(id, { rows: [A], classification: false });
  const seq = (/^SEQ=(\S+)/m.exec(cli(["failing", "--session", id]).out) || [])[1];
  assert.ok(seq, "failing printed SEQ=");
  const file = path.join(F.TMP, `${id}.tsv`);
  fs.writeFileSync(file, `${A.join("\t")}\t0\t[]\tnot-observed\t1\n`);
  const rec = cli(["record", "--session", id, "--seq", seq, "--classification", file, "--head", head]);
  assert.equal(rec.rc, 1, `record leaves the approvable row pending (stderr=${rec.err})`);
  const ans = F.answer(id);
  const res = F.handle(id, ans.cmd, repo);
  assert.equal(res.unapplied, "", "nothing refused");
  assertApproved(id, head, [asTest(A)], "after real record", ans);
});
caseEnd();

// [name, seed overrides, sentinel reason, refusal pattern, repoCwd]; the classification head is
// always the fixture repo's HEAD; repoCwd "non-git" hands the handler a dir with no HEAD to read.
// Reason ANSWER names a valid freshly seeded answer, so the state check (approvalRejection) refuses;
// any other reason is the retired free-text form, refused before any state check (#3249).
const ANSWER = Symbol("answer");
const FREE_TEXT = /accept-approval-dialog/;
const REFUSALS = [
  ["mixed-with-missing", { rows: [A, M] }, ANSWER, /rejected/],
  ["legacy-without-head", { head: undefined }, ANSWER, /rejected/],
  ["no-classification", { classification: false }, ANSWER, /rejected/],
  ["cover-gap", { failing: [A[0], B[0], P[0], "tests/bin/extra.sh"] }, ANSWER, /rejected/],
  ["unrunnable-count-1", { unrunnable: 1 }, ANSWER, /UNRUNNABLE/],
  ["unrunnable-count-null", { unrunnable: null }, ANSWER, /unrunnable_count/],
  ["already-complete", { status: "complete" }, ANSWER, /rejected/],
  ["head-unreadable", {}, ANSWER, /rejected|HEAD/, "non-git"],
  ["unsettled-dispatch", { unsettledDispatch: true }, ANSWER, /has not settled/],
  ["outcome-source-mismatch", { outcomeSource: { stem: "worker-test-runner", outcome_sha256: "0".repeat(64) } }, ANSWER, /outcome source/],
  ["unattributed-hits", { hits: 2 }, ANSWER, /HITS>0/],
  ["no-approvable-row", { rows: [P] }, ANSWER, /awaiting an approval/],
  ["free-text-reason", {}, REASON, FREE_TEXT],
  ["free-text-three-chars", {}, "abc", FREE_TEXT],
  ["free-text-short", {}, "ab", FREE_TEXT],
  ["answer-not-a-number", {}, "answer=x1", FREE_TEXT],
];

caseBegin("refusals-leave-state-unchanged", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("refusals-leave-state-unchanged", () => {
  for (const [name, extra, reason, pattern, cwd] of REFUSALS) {
    const repo = F.repo(name);
    const id = F.sid(name);
    F.seedPending(id, Object.assign({ rows: [A, B, P], head: F.headOf(repo) }, extra));
    const cmd = reason === ANSWER ? F.answer(id).cmd : F.sentinel(reason);
    const before = pick(F.runTests(id));
    const res = F.handle(id, cmd, cwd === "non-git" ? F.nonGitDir() : repo);
    assert.equal(res.handled, true, `${name}: handled`);
    assert.match(res.unapplied, pattern, `${name}: refused aloud (info=${res.info})`);
    assert.deepEqual(pick(F.runTests(id)), before, `${name}: state unchanged`);
    assert.notEqual(F.runTests(id).completion_basis, F.BASIS, `${name}: no approval basis`);
    assert.equal(F.usedAnswers(id).length, 0, `${name}: no answer consumed`);
  }
});
caseEnd();

// #3249 S4-3: the gate runs before approvalRejection, so a bad answer on a state the state check
// would also refuse is refused for the answer; a held run_tests needs an over-limit answer.
// holdRunTests(id) — three run_tests reentries put the step at the reentry limit (control-checked).
function holdRunTests(id) {
  F.appendEvents(id, [1, 2, 3].map((i) => ({ kind: "step_reentry", step: "run_tests", cause: "reset",
    trigger_id: `reset:fx-3067-${id}-${i}`, provenance: "declared", origin: "fixture-3067" })));
  const events = require("../lib/accept-answer-fixture").eventsOf(id);
  assert.equal(mod("hooks/workflow-state/reentry").isReentryHeld(events, "run_tests"), true, `control: ${id} is held`);
}
caseBegin("accept-gate-before-state-check", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("accept-gate-before-state-check", () => {
  const cases = [ // [name, seed overrides, answer opts or a raw seq, held]
    ["held-plain-answer", {}, {}, true],
    ["unknown-seq", { unsettledDispatch: true }, 999, false],
    ["other-accept-kind", { unsettledDispatch: true }, { accept: "run-tests-unrunnable" }, false],
  ];
  for (const [name, extra, o, held] of cases) {
    const repo = F.repo(name);
    const id = F.sid(name);
    F.seedPending(id, Object.assign({ rows: [A], head: F.headOf(repo) }, extra));
    if (held) holdRunTests(id);
    const cmd = typeof o === "number" ? `echo "<<${F.SENTINEL_NAME}: answer=${o}>>"` : F.answer(id, o).cmd;
    const before = pick(F.runTests(id));
    const res = F.handle(id, cmd, repo);
    assert.notEqual(res.unapplied, "", `${name}: refused (info=${res.info})`);
    assert.doesNotMatch(res.unapplied, /has not settled/, `${name}: the gate answers before the state check`);
    assert.deepEqual(pick(F.runTests(id)), before, `${name}: state unchanged`);
    assert.equal(F.usedAnswers(id).length, 0, `${name}: nothing consumed`);
  }
});
caseEnd();

// A consumed answer cannot be named twice; a held run_tests passes once with an over-limit answer.
caseBegin("answer-consumed-once-and-over-limit", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("answer-consumed-once-and-over-limit", () => {
  const AA = require("../lib/accept-answer-fixture");
  const repo = F.repo("consumed");
  const id = F.sid("consumed");
  F.seedPending(id, { rows: [A, B, P], head: F.headOf(repo) });
  const ans = F.answer(id);
  AA.appendRaw(id, [AA.usedEvent(ans.seq, { step: "run_tests", accept: F.ACCEPT_KIND })]);
  const before = pick(F.runTests(id));
  const again = F.handle(id, ans.cmd, repo);
  assert.notEqual(again.unapplied, "", `a consumed answer is refused (info=${again.info})`);
  assert.deepEqual(pick(F.runTests(id)), before, "consumed: state unchanged");
  assert.equal(F.usedAnswers(id).length, 1, "still one use");
  const held = F.repo("held");
  const hid = F.sid("held");
  F.seedPending(hid, { rows: [A], head: F.headOf(held) });
  holdRunTests(hid);
  const over = F.answer(hid, { overLimit: true });
  const res = F.handle(hid, over.cmd, held);
  assert.equal(res.unapplied, "", `an over-limit answer passes once (info=${res.info})`);
  assert.equal(F.runTests(hid).completion_basis, F.BASIS, "held: approved");
  assert.deepEqual(F.usedAnswers(hid).map((u) => u.over_limit), [true], "held: the use is over-limit");
});
caseEnd();

caseBegin("refuse-head-moved-after-record", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("refuse-head-moved-after-record", () => {
  const repo = F.repo("moved");
  const h0 = F.headOf(repo);
  const id = F.sid("moved");
  F.seedPending(id, { rows: [A], head: h0 });
  const h1 = F.commit(repo, "src2.txt");
  assert.notEqual(h1, h0, "control: the fixture commit moved HEAD");
  const before = pick(F.runTests(id));
  const res = F.handle(id, F.answer(id).cmd, repo);
  assert.match(res.unapplied, /rejected/, `refused (info=${res.info})`);
  assert.match(res.unapplied, /bin\/run-tests-baseline/, "names the re-run");
  assert.deepEqual(pick(F.runTests(id)), before, "state unchanged");
});
caseEnd();

// The Bash call's cwd (toolCwd) wins over the resolved session cwd (repoCwd).
caseBegin("tool-cwd-wins-over-repo-cwd", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("tool-cwd-wins-over-repo-cwd", () => {
  const repo = F.repo("toolcwd");
  const head = F.headOf(repo);
  const id = F.sid("toolcwd");
  F.seedPending(id, { rows: [A], head });
  const ans = F.answer(id);
  const bad = F.handle(id, ans.cmd, repo, F.nonGitDir());
  assert.match(bad.unapplied, /HEAD of the session's worktree cannot be read/, `toolCwd non-git refuses despite a valid repoCwd (info=${bad.info})`);
  assert.notEqual(F.runTests(id).completion_basis, F.BASIS, "no approval from the losing repoCwd");
  const ok = F.handle(id, ans.cmd, F.nonGitDir(), repo);
  assert.equal(ok.unapplied, "", `toolCwd repo approves despite a non-git repoCwd; the refused answer was not consumed (info=${ok.info})`);
  assertApproved(id, head, [asTest(A)], "toolCwd", ans);
});
caseEnd();

// #3101 C9 2: a missing or empty tool_input.cwd falls back to repoCwd; an MSYS drive path (/c/...)
// is normalized before HEAD is read (a non-git repoCwd proves the toolCwd was the one used).
const msys = (p) => (/^[A-Za-z]:\//.test(p) ? `/${p[0].toLowerCase()}${p.slice(2)}` : p);

caseBegin("tool-cwd-fallback-and-msys", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("tool-cwd-fallback-and-msys", () => {
  for (const [name, toolCwd, repoSide] of [["undefined", undefined, true], ["empty", "", true], ["msys", "msys", false]]) {
    const repo = F.repo(`cwd-${name}`);
    const head = F.headOf(repo);
    const id = F.sid(`cwd-${name}`);
    F.seedPending(id, { rows: [A], head });
    const ans = F.answer(id);
    const res = F.handle(id, ans.cmd, repoSide ? repo : F.nonGitDir(), toolCwd === "msys" ? msys(repo) : toolCwd);
    assert.equal(res.unapplied, "", `${name}: nothing refused (info=${res.info})`);
    assertApproved(id, head, [asTest(A)], `toolCwd ${name}`, ans);
  }
});
caseEnd();

caseBegin("refuse-without-session","hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("refuse-without-session", () => {
  const res = F.handle(null, F.sentinel("answer=1"), F.TMP);
  assert.equal(res.handled, true, "handled");
  assert.match(res.unapplied, /session/i, "refused for the missing session");
});
caseEnd();

caseBegin("new-run-tombstones-the-approval", "hooks/workflow-run-tests/record-run.js");
test("new-run-tombstones-the-approval", () => {
  const { id } = approve("tomb");
  assert.equal(F.runTests(id).completion_basis, F.BASIS, "precondition: approved");
  const { parseContractLine } = mod("hooks/lib/run-contract.js");
  mod("hooks/workflow-run-tests/record-run.js").recordRun({
    sessionId: id, exitCode: 1, triggerCommand: "bash tests/run-all.sh", failingTests: [A[0]], hitSummary: [],
    outcomeInput: { attributed: true, contract: parseContractLine("RUN_CONTRACT: PASS=0 FAIL=1 SKIP=0 EXECUTED=1 UNRUNNABLE=0 TIMEOUT=0") },
  });
  const e = F.runTests(id);
  assert.equal(e.baseline_unobserved_accept ?? null, null, "baseline_unobserved_accept cleared");
  assert.equal(e.completion_basis ?? null, null, "completion_basis cleared");
  assert.notEqual(e.status, "complete", "the new failing run is not complete");
});
caseEnd();

caseBegin("annotation-key-registered", "hooks/workflow-state/state-io/events.js");
test("annotation-key-registered", () => {
  const { STEP_ANNOTATION_KEYS } = mod("hooks/workflow-state/state-io/events.js");
  const i = STEP_ANNOTATION_KEYS.indexOf("baseline_unobserved_accept");
  assert.ok(i >= 0, "baseline_unobserved_accept is in STEP_ANNOTATION_KEYS");
  assert.equal(STEP_ANNOTATION_KEYS[i - 1], "baseline_note", "it follows baseline_note");
});
caseEnd();

caseBegin("completion-note-discloses-the-approval", "hooks/lib/run-tests-completion-note.js");
test("completion-note-discloses-the-approval", () => {
  const note = mod("hooks/lib/run-tests-completion-note.js");
  assert.equal(note.BASELINE_UNOBSERVED_BASIS, F.BASIS, "basis constant exported");
  const { id, ans } = approve("note");
  const line = String(note.completionNote(F.runTests(id)));
  assert.ok(line.startsWith("- Unverified tests: 2 failing test(s) accepted by the user without a base observation (details: "), line);
  assert.ok(line.endsWith("; reason: `" + ans.display + "`)"), `ends with the answer's display: ${line}`);
  for (const d of [A[2], B[2]]) assert.ok(line.includes(d), `names ${d}: ${line}`);
  assert.ok(!line.includes(P[2]) && !line.includes("\n"), `one line, no proof row: ${line}`);
});
caseEnd();

caseBegin("completion-note-adds-the-auto-line", "hooks/lib/run-tests-completion-note.js");
test("completion-note-adds-the-auto-line", () => {
  const { completionNote } = mod("hooks/lib/run-tests-completion-note.js");
  const auto = ["tests/bin/c.sh", "undetermined", "skip-at-base"];
  const entries = [A, auto, P].map(([p, c, d]) => ({ path: p, class: c, detail: d, new_lines: { count: 0, head: [] } }));
  const lines = String(completionNote({ status: "complete", completion_basis: F.BASIS,
    baseline_classification: { base: "f".repeat(40), head: "e".repeat(40), entries },
    baseline_unobserved_accept: { reason: REASON, head: "e".repeat(40), tests: [asTest(A)] } })).split("\n");
  assert.equal(lines.length, 2, `two lines: ${lines.join(" | ")}`);
  assert.match(lines[0], /^- Unverified tests: 1 failing test\(s\) accepted by the user without a base observation \(details: unrunnable-at-base;/);
  assert.match(lines[1], /^- Unverified tests: 1 failing test\(s\) auto-accepted without baseline proof \(causes: skip-at-base;/);
});
caseEnd();

const MALFORMED = [
  ["paren", `echo "<<${F.SENTINEL_NAME}: base (worktree) failed>>"`],
  ["semicolon", `echo "<<${F.SENTINEL_NAME}: base; worktree failed>>"`],
  ["pipe", `echo "<<${F.SENTINEL_NAME}: base | worktree failed>>"`],
  ["amp", `echo "<<${F.SENTINEL_NAME}: base & worktree failed>>"`],
  ["backtick", `echo "<<${F.SENTINEL_NAME}: base \`worktree\` failed>>"`],
  ["no-reason", `echo "<<${F.SENTINEL_NAME}>>"`],
  ["gt", `echo "<<${F.SENTINEL_NAME}: base > worktree failed>>"`],
];
// Not the sentinel at all: chained after a valid one, or a longer name sharing its prefix.
const NOT_THE_SENTINEL = [
  ["chained", `${F.sentinel(REASON)} && echo done`],
  ["name-prefix", `echo "<<${F.SENTINEL_NAME}X: ${REASON}>>"`],
];

caseBegin("sentinel-patterns", "hooks/lib/sentinel-patterns.js");
test("sentinel-patterns", () => {
  const sp = mod("hooks/lib/sentinel-patterns.js");
  const DQ = sp.RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ;
  const LIKE = sp.RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_LOOKSLIKE_RE;
  assert.ok(DQ instanceof RegExp && LIKE instanceof RegExp, "both patterns exported");
  const good = F.sentinel(REASON);
  assert.equal(DQ.exec(good)[1], REASON, "DQ captures the reason");
  assert.equal(sp.isSentinel(good), true, "isSentinel");
  assert.equal(sp.isStrictSentinel(good), true, "isStrictSentinel");
  for (const [name, cmd] of MALFORMED) {
    assert.equal(DQ.test(cmd), false, `${name}: not the strict form`);
    assert.equal(LIKE.test(cmd), true, `${name}: looks like the sentinel`);
  }
  assert.equal(DQ.test('echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: pwsh missing>>"'), false, "not the UNRUNNABLE sentinel");
  for (const [name, cmd] of NOT_THE_SENTINEL) {
    assert.equal(DQ.test(cmd), false, `${name}: DQ misses`);
    assert.equal(LIKE.test(cmd), false, `${name}: LIKE misses`);
    assert.equal(F.handle(F.sid(name), cmd, F.TMP).handled, false, `${name}: left unhandled`);
  }
});
caseEnd();

caseBegin("malformed-sentinel-is-refused-aloud", "hooks/workflow-mark/run-tests-baseline-unobserved-handler.js");
test("malformed-sentinel-is-refused-aloud", () => {
  const id = F.sid("malformed");
  for (const [name, cmd] of MALFORMED) {
    const res = F.handle(id, cmd, F.TMP);
    assert.equal(res.handled, true, `${name}: handled`);
    assert.match(res.unapplied, new RegExp(`malformed ${F.SENTINEL_NAME}`), `${name}: advisory refusal`);
  }
  assert.equal(F.handle(id, 'echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: pwsh missing>>"', F.TMP).handled, false,
    "another sentinel is left to its own handler");
});
caseEnd();

caseBegin("workflow-mark-dispatches-the-sentinel", "hooks/workflow-mark.js");
test("workflow-mark-dispatches-the-sentinel", () => {
  const repo = F.repo("hook");
  const head = F.headOf(repo);
  const id = F.sid("hook");
  F.seedPending(id, { rows: [A], head });
  const ans = F.answer(id);
  const r = runMark(bashPayload(ans.cmd, { sid: id, cwd: repo }), { cwd: repo });
  assert.doesNotMatch(r.stdout + r.stderr, /no handler for this sentinel/, "a handler is registered");
  assertApproved(id, head, [asTest(A)], "via workflow-mark.js", ans);
});
caseEnd();

// Through workflow-mark.js: tool_input.cwd wins over the session cwd (repoCwd); an absent or empty one falls
// back to it. The state records the seeding process's cwd and resolveRepoCwd prefers it to the hook's process
// cwd, so the seed runs from the same repo the hook is spawned in (no top-level cwd, no CLAUDE_PROJECT_DIR).
function seedFrom(dir, id, o) {
  const prev = process.cwd();
  process.chdir(dir);
  try { F.seedPending(id, o); } finally { process.chdir(prev); }
}
const MARK_CWD = [
  ["tool-cwd-matching", "match", "other", true],
  ["tool-cwd-other", "other", "match", false],
  ["tool-cwd-absent", undefined, "match", true],
  ["tool-cwd-empty", "", "match", true],
];

caseBegin("workflow-mark-cwd-priority-and-fallback", "hooks/workflow-mark.js");
test("workflow-mark-cwd-priority-and-fallback", () => {
  for (const [name, toolSide, procSide, approved] of MARK_CWD) {
    const dirs = { match: F.repo(`${name}-match`), other: F.repo(`${name}-other`) };
    const head = F.headOf(dirs.match);
    assert.notEqual(F.commit(dirs.other, "other.txt"), head, `${name}: control: the two repos have different HEADs`);
    const id = F.sid(name);
    seedFrom(dirs[procSide], id, { rows: [A], head });
    assert.equal(String(F.readState(id).cwd || "").replace(/\\/g, "/").toLowerCase(), dirs[procSide].toLowerCase(),
      `${name}: control: the session cwd is the process-cwd repo`);
    const ans = F.answer(id);
    const before = pick(F.runTests(id));
    const payload = bashPayload(ans.cmd, { sid: id });
    if (toolSide !== undefined) payload.tool_input.cwd = toolSide === "" ? "" : dirs[toolSide];
    const r = runMark(payload, { cwd: dirs[procSide], env: { CLAUDE_PROJECT_DIR: undefined } });
    if (approved) {
      assert.equal(infoFailure(r, /RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED/), null, `${name}: approval message`);
      assertApproved(id, head, [asTest(A)], `workflow-mark ${name}`, ans);
    } else {
      assert.equal(unappliedFailure(r, /rejected/), null, `${name}: refused aloud`);
      assert.deepEqual(pick(F.runTests(id)), before, `${name}: state unchanged`);
      assert.notEqual(F.runTests(id).completion_basis, F.BASIS, `${name}: no approval basis`);
    }
  }
});
caseEnd();

caseBegin("settings-asks-for-the-sentinel", "settings.json");
test("settings-asks-for-the-sentinel", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  const ask = (settings.permissions && settings.permissions.ask) || [];
  assert.ok(ask.includes(`Bash(echo "<<${F.SENTINEL_NAME}: *>>")`), "permissions.ask carries the sentinel rule");
  const allow = (settings.permissions && settings.permissions.allow) || [];
  assert.ok(!allow.some((r) => r.includes(F.SENTINEL_NAME)), "the sentinel is never auto-allowed");
});
caseEnd();

// #3143 S8: <<WORKFLOW_REENTRY_APPROVED_<step>: reason>> is wired the same three ways (pattern,
// workflow-mark dispatch, settings.json ask). Its pattern export name is located by shape.
const RA = (step, reason) => `echo "<<WORKFLOW_REENTRY_APPROVED_${step}: ${reason}>>"`;
const RA_CASES = [ // [name, command, strict match expected]
  ["valid", RA("run_tests", REASON), true],
  ["valid-answer-form", RA("run_tests", "answer=12"), true],
  ["valid-plan-step", RA("outline", "abc"), true],
  ["step-upper-case", RA("RUN_TESTS", REASON), false],
  ["step-empty", RA("", REASON), false],
  ["step-hyphen", RA("run-tests", REASON), false],
  ["reason-gt", RA("run_tests", "retry > now"), false],
  ["reason-two-chars", RA("run_tests", "ab"), false],
  ["reason-none", 'echo "<<WORKFLOW_REENTRY_APPROVED_run_tests>>"', false],
  ["chained", `${RA("run_tests", REASON)} && echo done`, false],
];

caseBegin("reentry-approved-sentinel-patterns", "hooks/lib/sentinel-patterns.js");
test("reentry-approved-sentinel-patterns", () => {
  const sp = mod("hooks/lib/sentinel-patterns.js");
  const name = Object.keys(sp).find((k) => k.includes("REENTRY_APPROVED") && /(^|_)RE(_|$)/.test(k) && k.includes("DQ"));
  assert.ok(name && sp[name] instanceof RegExp, `a REENTRY_APPROVED DQ pattern is exported (exports: ${Object.keys(sp).join(",")})`);
  for (const [label, cmd, ok] of RA_CASES) {
    assert.equal(sp[name].test(cmd), ok, `${label}: ${name} ${ok ? "matches" : "misses"} ${cmd}`);
    assert.equal(sp.isStrictSentinel(cmd), ok, `${label}: isStrictSentinel`);
  }
  assert.equal(sp.isSentinel(RA("run_tests", REASON)), true, "isSentinel");
});
caseEnd();

caseBegin("workflow-mark-dispatches-reentry-approved", "hooks/workflow-mark.js");
test("workflow-mark-dispatches-reentry-approved", () => {
  const X = require("./feature-3143-reentry/fixture");
  const E = X.env("f3067ra");
  try {
    const sid = X.session("ra", "run_tests", []);
    X.F.append(sid, [1, 2, 3].map((i) => X.reentryEv("run_tests", "reset", `reset:fx-ra-${i}`)));
    assert.equal(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), true, "fixture: run_tests is held");
    // #3249: the reason names an over-limit human answer; its display text is the recorded reason.
    const AA = require("../lib/accept-answer-fixture");
    const seq = AA.seedAnswer(sid, { step: "run_tests", accept: "reentry-approval", overLimit: true });
    const r = runMark(bashPayload(RA("run_tests", `answer=${seq}`), { sid, cwd: E.REPO }), { cwd: E.REPO, env: X.childEnv(E) });
    assert.doesNotMatch(r.stdout + r.stderr, /no handler for this sentinel/, "a handler is registered");
    const rec = X.ofKind(sid, "reentry_approval", "run_tests");
    assert.equal(rec.length, 1, `one reentry_approval via workflow-mark.js: ${JSON.stringify(rec)} rc=${r.code} ${r.stdout}${r.stderr}`);
    assert.equal(rec[0].reason, AA.display(seq, AA.question("run_tests", "reentry-approval", true)), "the answer's display is recorded");
    assert.equal(rec[0].answer_seq, seq, "answer_seq is recorded");
    assert.equal(X.reentry("isReentryHeld")(X.events(sid), "run_tests"), false, "the hold is released");
  } finally { E.cleanup(); }
});
caseEnd();

caseBegin("settings-asks-for-reentry-approved", "settings.json");
test("settings-asks-for-reentry-approved", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  const p = settings.permissions || {};
  assert.ok((p.ask || []).includes('Bash(echo "<<WORKFLOW_REENTRY_APPROVED_*: *>>")'), "permissions.ask carries the rule");
  assert.ok(!(p.allow || []).some((r) => r.includes("WORKFLOW_REENTRY_APPROVED")), "never auto-allowed");
});
caseEnd();
