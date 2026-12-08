"use strict";
// Shared fixture of ../feature-3170-b-reset-gate.js (#3170 S5). Not a test on its own. The caller runs
// harness isolate() BEFORE requiring this file. A session is seeded at the step a format's review runs
// in, with every CONFIRM_* flag on; B records (upstream_b_choice), review-rounds rows, the step_reentry events
// the review cycle is derived from (#3038) and decisions.tsv rows are written straight into the stream / control dir, so no case depends on the
// B-record writer (S4) to exist.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { withConfirmEnv } = require("../../lib/confirm-env-fixture");
const X = require("../feature-3143-reentry/fixture");

const { F } = X;
const E = X.env("f3170g");
const CFG_ON = E.cfg({ CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on" });
const STRUCTURAL = /confirm-flag-not-off/;
const DIALOG = "codex-review-loop.upstream-inconsistency";
// The step each review format runs in, and the return steps its B can name (b_return_step).
const CURRENT = { "outline-plan": "outline", "detail-plan": "detail", "security-plan": "detail", "test-review": "review_tests" };
const RETURNS = {
  "outline-plan": ["clarify_intent"],
  "detail-plan": ["clarify_intent", "outline"],
  "security-plan": ["clarify_intent", "outline"],
  "test-review": ["clarify_intent", "outline", "detail", "write_tests"],
};

const store = () => F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
const ctlDir = (sid, format) => store().files(sid, format, { forWrite: true }).dir;

// session(tag, format, targets) — a seeded session at CURRENT[format] (past resets to `targets`).
const session = (tag, format, targets) => X.session(`g-${tag}`, CURRENT[format], targets || []);

// row(sid, format, reentry, round, verdict) — one review-rounds row of format.
let runN = 0;
function row(sid, format, reentry, round, verdict) {
  runN += 1;
  const r = {
    schema_version: 2, format, reentry, reentry_cause: reentry ? "reset" : "", round, state_sid: sid, event_seq: 1,
    fingerprint: null, fingerprint_changed: null, verdict: verdict || "NEEDS_REVISION", exit: 0, source: "codex",
    run_id: runN.toString(16).padStart(16, "0"), writer_sid: sid, at: new Date(Date.UTC(2026, 10, 1, 0, 0, runN)).toISOString(),
  };
  fs.appendFileSync(store().files(sid, format, { forWrite: true }).record, JSON.stringify(r) + "\n");
}
// cycle(sid, format, n) — makes the review cycle of format n. #3038 S3-5: the cycle is derived from the
// stream (1 + the step's step_reentry events + the events opening the step's window), never read
// from a cycle file, so the fixture seeds the missing step_reentry events of the format's step.
const STEP = { "outline-plan": "outline", "detail-plan": "detail", "security-plan": "detail", "test-review": "review_tests" };
// The clear origins that move the review cycle (#3249 REVIEW_CYCLE_ORIGINS; the reentry window itself is gone).
const REVIEW_CYCLE_ORIGINS = ["cycle-boundary", "session-inherit"];
let cycN = 0;
function derivedCycle(sid, format) {
  const step = STEP[format];
  return 1 + X.events(sid).filter((e) => (e.kind === "step_reentry" && e.step === step) || e.kind === "cycle_boundary"
    || (e.kind === "step_annotations_cleared" && e.step === step && REVIEW_CYCLE_ORIGINS.includes(e.origin))).length;
}
function cycle(sid, format, n) {
  const have = derivedCycle(sid, format);
  if (n < have) throw new Error(`fixture cycle: ${format} is already at cycle ${have}, cannot seed ${n}`);
  const add = [];
  for (let k = have; k < n; k++) add.push(X.reentryEv(STEP[format], "reset", `reset:fixture-cycle-${++cycN}`));
  if (add.length) F.append(sid, add);
}
// legacyCycleFile(sid, format, n) — the `<format>-review-cycle.txt` an old version wrote; #3038 never reads it.
const legacyCycleFile = (sid, format, n) => fs.writeFileSync(path.join(ctlDir(sid, format), `${format}-review-cycle.txt`), `${n}\n`);

// bRecord(sid, run, id, step, kind) -> seq — appends one upstream_b_choice of run {format, cycle, reentry, round}.
function bRecord(sid, run, id, step, kind) {
  F.append(sid, [{
    kind: "upstream_b_choice", dialog_id: DIALOG, format: run.format,
    review_run: { cycle: run.cycle, reentry: run.reentry, round: run.round }, concern: { kind: kind || "reviewer", id },
    return_step: step, tool_use_id: `toolu_rec_${id}_${runN}`, provenance: "declared", origin: "fixture-3170",
  }]);
  return X.lastSeq(sid, (e) => e.kind === "upstream_b_choice");
}
// runOf(format, over) — the default run: cycle 1, reentry 0, round 2.
const runOf = (format, over) => Object.assign({ format, cycle: 1, reentry: 0, round: 2 }, over || {});
// withRun(sid, run, verdict) — writes the run's row and cycle, so the run is the latest of its format.
function withRun(sid, run, verdict) {
  cycle(sid, run.format, run.cycle);
  row(sid, run.format, run.reentry, run.round, verdict);
}

// consume(sid, seq, target, current) — a past reset to target that consumed record seq, then redone.
function consume(sid, seq, target, current) {
  const ev = F.resetEvents(target, `fixture consume ${seq}`);
  ev[0] = Object.assign({}, ev[0], { upstream_b_seq: seq });
  F.append(sid, ev.concat(F.completeRange(target, current)));
}

const gate = (sid, step, id, cfg) => X.runGate(E, sid, X.bash(X.resetCmd(step), id), { cfg: cfg || CFG_ON });
// handler(sid, step, id, cfg) — the reset handler in-process under cfg (default: every flag on).
function handler(sid, step, id, cfg) {
  const h = F.need("hooks/workflow-mark/reset-handler.js", "handle");
  const out = { messages: [], unapplied: [], fatal: [] };
  const ctx = {
    cmd: X.resetCmd(step), sessionId: sid, repoCwd: E.REPO, toolCwd: E.REPO, toolUseId: id,
    pushMessage: (m) => out.messages.push(String(m)), pushUnapplied: (m) => out.unapplied.push(String(m)),
    signalFatal: (m) => out.fatal.push(String(m)),
  };
  out.handled = withConfirmEnv(cfg || CFG_ON, () => h(ctx));
  return out;
}
const resets = (sid) => X.ofKind(sid, "reset");
const lastReset = (sid) => { const r = resets(sid); return r[r.length - 1]; };

// expectSkip(sid, step, id, label) — the gate allows (the structural ask is skipped).
function expectSkip(sid, step, id, label) {
  const g = gate(sid, step, id);
  assert.strictEqual(g.decision, "allow", `${label}: ${JSON.stringify(g)}`);
  return g;
}
// expectStructural(sid, step, id, label) — the gate keeps the confirm-flag ask.
function expectStructural(sid, step, id, label) {
  const g = gate(sid, step, id);
  assert.strictEqual(g.decision, "ask", `${label}: ${JSON.stringify(g)}`);
  assert.match(g.reason, STRUCTURAL, `${label}: the structural ask`);
  return g;
}
// expectApplied(sid, step, id, seq, label) — the handler applies the reset; seq (or undefined) is upstream_b_seq.
function expectApplied(sid, step, id, seq, label) {
  const before = resets(sid).length;
  const r = handler(sid, step, id);
  assert.deepStrictEqual(r.unapplied, [], `${label}: ${r.unapplied.join("\n")}`);
  assert.strictEqual(resets(sid).length, before + 1, `${label}: one reset event`);
  assert.strictEqual(lastReset(sid).upstream_b_seq, seq, `${label}: upstream_b_seq`);
}

module.exports = {
  X, F, E, CFG_ON, STRUCTURAL, CURRENT, RETURNS, session, row, cycle, derivedCycle, legacyCycleFile, bRecord, runOf, withRun, consume, ctlDir,
  gate, handler, resets, lastReset, expectSkip, expectStructural, expectApplied,
};
