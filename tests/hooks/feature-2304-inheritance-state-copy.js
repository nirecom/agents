#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/inheritance/apply.js, hooks/workflow-state/state-io/events.js, hooks/workflow-state/state-io.js, hooks/lib/supervisor-state-writer/copy.js, hooks/workflow-state/inheritance/adopt.js, hooks/workflow-state/lifecycle.js, hooks/session-start.js, bin/lib/resume-session/render.js, hooks/lib/supervisor-state-writer/lock.js
// Tags: TL2, session-inherit, workflow-state, supervisor-state, event-stream, regression-2304, scope:issue-specific, pwsh-not-required
// #2304 (#2633 Step 2a): the session downstream receives a verbatim copy of the session upstream's
// state (only session_id / created_at change), bounded by upstream_copy_seq, with the revert events
// appended after the boundary in one write; the supervisor state is copied beside it.
// TL3 gap (what this test does NOT catch):
// - whether a live Claude Code host fires SessionStart and runs this inheritance
//   (C13 spawns hooks/session-start.js directly)
// Closest-to-action mitigation: none automated. `bin/check-verification-gate.sh --files hooks/session-start.js`
// emits no category, so the WORKFLOW_USER_VERIFIED preflight does not ask about this gap.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const { noNewFailures } = require("../lib/case-verdict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2304-"));
after(() => {
  process.stdout.write(`Total: ${passed} passed, ${failed} failed\n`);
  restore();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

const F = require("./feature-2304-inheritance-state-copy/fixture");
const core = F.mod("hooks/workflow-state/state-io/core");
const writes = [];
const realWriteStateLocked = core.writeStateLocked;
core.writeStateLocked = function spiedWriteStateLocked(sid) {
  writes.push(sid);
  return realWriteStateLocked.apply(this, arguments);
};

let passed = 0;
let failed = 0;
function check(name, fn) {
  let why = null;
  try {
    const r = fn();
    if (typeof r === "string") why = r;
  } catch (e) {
    why = e && e.message ? e.message : String(e);
  }
  if (why === null) {
    passed += 1;
    process.stdout.write(`PASS: ${name}\n`);
  } else {
    failed += 1;
    process.stdout.write(`FAIL: ${name} — ${why}\n`);
  }
}
const show = (v) => (v === undefined ? "undefined" : JSON.stringify(v));
function eq(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what || "value"}: want=${show(want)} got=${show(got)}`);
}
const failures = () => failed;
function throwsIt(fn, what) {
  try { fn(); } catch (e) { return e; }
  throw new Error(`${what}: did not throw`);
}
const eventCases = require("./feature-2304-inheritance-state-copy/event-cases");
const T = { F, check, eq, throwsIt, writes };
const apply = () => F.mod("hooks/workflow-state/inheritance/apply");
const DEGRADED = { granularity: "context-independent-only" };
const STEP_FIELDS = ["kind", "step", "status", "key", "value", "provenance", "origin"];
const pick = (e) => STEP_FIELDS.map((k) => (e[k] === undefined ? "" : JSON.stringify(e[k]))).join("|");

caseBegin("verbatim-copy-up-to-the-boundary", "hooks/workflow-state/inheritance/apply.js");
test("verbatim-copy-up-to-the-boundary", () => noNewFailures(failures, () => {
  const up = F.seedUpstream("up-verbatim");
  const createdAt = F.seedDownstream("down-verbatim");
  let res = null;
  check("C1: applyInheritance(down, createdAt, upstreamSid) returns the new contract", () => {
    res = apply().applyInheritance("down-verbatim", createdAt, "up-verbatim");
    eq(res && res.upstream_session_id, "up-verbatim", "upstream_session_id");
    eq(res && res.granularity, "full", "granularity");
    eq(Array.isArray(res && res.inherited_steps), true, "inherited_steps is an array");
    eq(res && res.reverted_steps, [], "reverted_steps");
  });
  const down = F.raw("down-verbatim");
  check("C1: every upstream event is copied byte-for-byte (seq, at, origin, artifact_session_id, wsid)", () => {
    eq(down.upstream_copy_seq, up.events.length, "upstream_copy_seq");
    eq(F.pre(down), up.events, "events up to the boundary");
    const wsid = F.pre(down).find((e) => e.kind === "step_annotation" && e.key === "wsid");
    eq(wsid && [wsid.value, wsid.origin, wsid.provenance], ["wsid-up", "mark-step", "observed"], "wsid annotation");
    const pa = F.pre(down).find((e) => e.kind === "plan_approval");
    eq(pa && pa.artifact_session_id, "up-verbatim", "plan_approval artifact_session_id");
  });
  check("C1: only session_id and created_at change; upstream_session_id is set", () => {
    eq([down.session_id, down.created_at, down.upstream_session_id], ["down-verbatim", createdAt, "up-verbatim"], "identity");
    for (const k of ["closes_issues", "last_pushed_sha", "deliverable_type", "session_start_context"]) eq(down[k], up[k], k);
  });
  check("C1: no event anywhere carries inherited_from", () => {
    eq(down.events.filter((e) => Object.prototype.hasOwnProperty.call(e, "inherited_from")).length, 0, "inherited_from events");
  });
  check("C1: the stream after the copy is still contiguous and passes the integrity check", () => {
    F.mod("hooks/workflow-state/state-io/projection").assertStreamIntegrity(down.events);
  });
  check("C1: the upstream file is left untouched", () => eq(F.raw("up-verbatim"), up, "upstream state"));
}));
caseEnd();

caseBegin("session-start-context-same-and-different", "hooks/workflow-state/inheritance/apply.js");
test("session-start-context-same-and-different", () => noNewFailures(failures, () => {
  check("C2: a downstream context equal to the upstream's keeps the upstream value", () => {
    const up = F.seedUpstream("up-ctx-same");
    const createdAt = F.seedDownstream("down-ctx-same", F.UP_CTX);
    apply().applyInheritance("down-ctx-same", createdAt, "up-ctx-same");
    eq(F.raw("down-ctx-same").session_start_context, up.session_start_context, "session_start_context");
    eq(F.raw("down-ctx-same").upstream_session_id, "up-ctx-same", "upstream_session_id");
  });
  check("C2: a downstream context that differs keeps the downstream value", () => {
    F.seedUpstream("up-ctx-diff");
    const ctx = { cwd: "/fixture/down", git_branch: "main", transcript_path: "/fixture/t/down.jsonl" };
    const createdAt = F.seedDownstream("down-ctx-diff", ctx);
    apply().applyInheritance("down-ctx-diff", createdAt, "up-ctx-diff");
    eq(F.raw("down-ctx-diff").session_start_context, ctx, "session_start_context");
  });
}));
caseEnd();

caseBegin("supervisor-state-copied-or-absent", "hooks/lib/supervisor-state-writer/copy.js");
test("supervisor-state-copied-or-absent", () => noNewFailures(failures, () => {
  check("C3: the upstream supervisor state lands at <downstream>.control with only session_id rewritten", () => {
    F.seedUpstream("up-sup");
    const sup = F.seedSupervisor("up-sup");
    const createdAt = F.seedDownstream("down-sup");
    const res = apply().applyInheritance("down-sup", createdAt, "up-sup");
    eq(res && res.supervisor_state, "copied", "supervisor_state");
    const copied = JSON.parse(fs.readFileSync(F.supervisorPath("down-sup"), "utf8"));
    eq(copied, Object.assign({}, sup, { session_id: "down-sup" }), "downstream supervisor state");
    eq(JSON.parse(fs.readFileSync(F.supervisorPath("up-sup"), "utf8")), sup, "upstream supervisor state");
  });
  check("C3: no upstream supervisor file reports absent and the inheritance still succeeds", () => {
    F.seedUpstream("up-nosup");
    const createdAt = F.seedDownstream("down-nosup");
    const res = apply().applyInheritance("down-nosup", createdAt, "up-nosup");
    eq(res && res.supervisor_state, "absent", "supervisor_state");
    eq(fs.existsSync(F.supervisorPath("down-nosup")), false, "downstream supervisor file created");
    eq(F.raw("down-nosup").upstream_session_id, "up-nosup", "workflow state copied");
  });
  check("C3: copySupervisorState reports absent / copied directly", () => {
    const copy = F.mod("hooks/lib/supervisor-state-writer/copy");
    eq(copy.copySupervisorState("up-direct-none", "down-direct-none"), "absent", "absent");
    F.seedSupervisor("up-direct");
    eq(copy.copySupervisorState("up-direct", "down-direct"), "copied", "copied");
    eq(JSON.parse(fs.readFileSync(F.supervisorPath("down-direct"), "utf8")).session_id, "down-direct", "session_id");
  });
  check("C3: a malformed upstream supervisor file reports failed and the workflow state still lands", () => {
    F.seedUpstream("up-supbad");
    F.seedSupervisor("up-supbad");
    fs.writeFileSync(F.supervisorPath("up-supbad"), "{not json");
    const createdAt = F.seedDownstream("down-supbad");
    const res = apply().applyInheritance("down-supbad", createdAt, "up-supbad");
    eq(res && res.supervisor_state, "failed", "supervisor_state");
    eq(fs.existsSync(F.supervisorPath("down-supbad")), false, "downstream supervisor file created");
    eq([F.raw("down-supbad").upstream_session_id, F.raw("down-supbad").upstream_copy_seq > 0], ["up-supbad", true], "workflow state copied");
  });
  check("C3: re-adopting the same upstream after its supervisor file vanished is allowed, absent, and keeps the earlier copy", () => {
    const adopt = F.mod("hooks/workflow-state/inheritance/adopt");
    F.seedUpstream("up-supgone");
    const sup = F.seedSupervisor("up-supgone");
    F.seedDownstream("down-supgone");
    const first = adopt.adoptState({ downstreamSid: "down-supgone", upstreamSid: "up-supgone" });
    eq(first && first.ok && first.inheritance.supervisor_state, "copied", "first adopt (" + show(first && first.error) + ")");
    fs.rmSync(F.supervisorPath("up-supgone"));
    const again = adopt.adoptState({ downstreamSid: "down-supgone", upstreamSid: "up-supgone" });
    eq(again && again.ok, true, "re-adopt ok (" + show(again && again.error) + ")");
    eq(again.inheritance.supervisor_state, "absent", "supervisor_state");
    eq(JSON.parse(fs.readFileSync(F.supervisorPath("down-supgone"), "utf8")), Object.assign({}, sup, { session_id: "down-supgone" }), "earlier downstream copy");
    // #2920: the upstream gains an adopt-auto workflow_aborted event after the copy; the boundary covers only the events before it.
    eq(F.raw("down-supgone").upstream_copy_seq, F.raw("up-supgone").events.filter((e) => e.kind !== "workflow_aborted").length, "upstream_copy_seq");
  });
  const withAudit = (sid, phase, extra) => {
    F.seedSupervisor(sid);
    const st = JSON.parse(fs.readFileSync(F.supervisorPath(sid), "utf8"));
    Object.assign(st.audit, { audit_phase: phase, audit_run_id: "run-0004", run_seq: 4, ledger: [{ id: "run-0004", outcome: phase === "done" ? "terminal" : "armed", tr_ids: ["TR5"] }] }, extra);
    fs.writeFileSync(F.supervisorPath(sid), JSON.stringify(st, null, 2));
    return st;
  };
  for (const phase of ["pending", "in_progress", "frozen"]) {
    check(`C3: an upstream audit left ${phase} is settled so the downstream can arm its own run`, () => {
      withAudit("up-" + phase, phase, { pending_sub_checks: ["scope-drift"], audit_dispatched_at: "2026-01-01T00:00:00.000Z" });
      eq(F.mod("hooks/lib/supervisor-state-writer/copy").copySupervisorState("up-" + phase, "down-" + phase), "copied", "copied");
      const audit = JSON.parse(fs.readFileSync(F.supervisorPath("down-" + phase), "utf8")).audit;
      eq([audit.audit_phase, audit.pending_sub_checks, audit.audit_dispatched_at], [null, undefined, undefined], "phase and in-flight fields");
      eq([audit.ledger[0].outcome, audit.run_seq], ["superseded", 4], "armed entry superseded, run_seq kept");
    });
  }
  check("C3: a settled upstream audit (done) is carried verbatim", () => {
    const sup = withAudit("up-done", "done", {});
    F.mod("hooks/lib/supervisor-state-writer/copy").copySupervisorState("up-done", "down-done");
    eq(JSON.parse(fs.readFileSync(F.supervisorPath("down-done"), "utf8")), Object.assign({}, sup, { session_id: "down-done" }), "downstream supervisor state");
  });
}));
caseEnd();

caseBegin("downstream-worktree-and-model-carry-forward", "hooks/workflow-state/inheritance/apply.js");
test("downstream-worktree-and-model-carry-forward", () => noNewFailures(failures, () => {
  check("C4: a downstream EnterWorktree recorded before the copy survives it and owns state.cwd", () => {
    F.seedUpstream("up-wt");
    const createdAt = F.seedDownstream("down-wt");
    F.S().appendEvents("down-wt", [F.worktreeEvent("/fixture/down-wt", "feature/down")]);
    apply().applyInheritance("down-wt", createdAt, "up-wt");
    const down = F.raw("down-wt");
    const carried = F.post(down).filter((e) => e.kind === "worktree");
    eq(carried.length, 1, "worktree events after the boundary");
    const st = F.S().readState("down-wt");
    eq([st.cwd, st.git_branch], ["/fixture/down-wt", "feature/down"], "projected cwd/branch");
  });
  check("C4: the downstream session_model is carried forward when the upstream has none", () => {
    F.seedUpstream("up-model");
    const createdAt = F.seedDownstream("down-model");
    F.S().recordSessionModel("down-model", { id: "claude-down", source: "payload" });
    apply().applyInheritance("down-model", createdAt, "up-model");
    eq(F.post(F.raw("down-model")).filter((e) => e.kind === "session_model").length, 1, "session_model after the boundary");
    eq(F.S().readState("down-model").session_model.id, "claude-down", "projected session_model");
  });
  check("C4: the upstream session_model is copied when the downstream has none", () => {
    F.seedUpstream("up-model2", { model: "claude-up" });
    const createdAt = F.seedDownstream("down-model2");
    apply().applyInheritance("down-model2", createdAt, "up-model2");
    eq(F.S().readState("down-model2").session_model.id, "claude-up", "projected session_model");
    eq(F.raw("down-model2").upstream_copy_seq > 0, true, "boundary recorded");
  });
}));
caseEnd();

caseBegin("granularity-full-vs-degraded-reverts", "hooks/workflow-state/inheritance/apply.js");
test("granularity-full-vs-degraded-reverts", () => noNewFailures(failures, () => {
  check("C5: full — cleanup returns to pending after the boundary (#3196) and nothing is reverted", () => {
    F.seedUpstream("up-full", { cleanup: "complete" });
    const createdAt = F.seedDownstream("down-full");
    const res = apply().applyInheritance("down-full", createdAt, "up-full");
    eq(res && res.reverted_steps, [], "reverted_steps");
    const st = F.S().readState("down-full");
    eq([st.steps.cleanup.status, st.steps.cleanup.skip_reason], ["pending", undefined], "cleanup");
    eq(st.steps.write_tests.status, "complete", "write_tests kept");
    const tail = F.post(F.raw("down-full")).filter((e) => e.step === "cleanup").map((e) => e.kind);
    eq(tail, ["step_annotations_cleared", "step_status"], "cleanup reset after the boundary");
  });
  check("C5: degraded — worktree-dependent steps and cleanup go pending with cause context", () => {
    F.seedUpstream("up-deg", { cleanup: "in_progress" });
    const createdAt = F.seedDownstream("down-deg", { cwd: "/fixture/elsewhere", git_branch: "main", transcript_path: null });
    const res = apply().applyInheritance("down-deg", createdAt, "up-deg", DEGRADED);
    eq(res && res.granularity, "context-independent-only", "granularity");
    const byStep = {};
    for (const r of (res && res.reverted_steps) || []) byStep[r && r.step] = r;
    // Existing contract: a degraded revert (planReverts' degraded branch) lists a non-pending cleanup in reverted_steps
    // and inherit_revert_reason. Separate from #3196's post-copy reset to pending, which is not counted as a revert.
    for (const s of ["write_tests", "review_tests", "cleanup"]) {
      eq(byStep[s],{ step: s, cause: "context", code: "worktree-dependent", trigger: null }, "reverted " + s);
    }
    eq(Object.keys(byStep).some((s) => ["workflow_init", "clarify_intent", "research"].includes(s)), false, "plan step reverted");
    const st = F.S().readState("down-deg");
    for (const s of ["write_tests", "review_tests", "cleanup"]) {
      eq([st.steps[s].status, st.steps[s].inherit_revert_reason], ["pending", "context:worktree-dependent"], s);
    }
    eq(st.steps.write_tests.wsid, undefined, "write_tests wsid survived the clear");
    eq([st.steps.clarify_intent.status, st.steps.research.skip_reason], ["complete", "nothing to survey"], "plan steps kept");
  });
  check("C5: degraded — revert events are backfilled session-inherit, in cleared → pending → reason order", () => {
    const tail = F.post(F.raw("down-deg")).filter((e) => e.step === "write_tests");
    eq(tail.map(pick), [
      ["step_annotations_cleared", "", "", "", "", "backfilled", "session-inherit"],
      ["step_status", "", "pending", "", "", "backfilled", "session-inherit"],
      ["step_annotation", "", "", "inherit_revert_reason", "context:worktree-dependent", "backfilled", "session-inherit"],
    ].map((row) => row.map((v, i) => (i === 1 ? JSON.stringify("write_tests") : v === "" ? "" : JSON.stringify(v))).join("|")), "write_tests revert events");
  });
  check("C5: inherit_revert_reason is a known step annotation key", () => {
    eq(F.mod("hooks/workflow-state/state-io/events").STEP_ANNOTATION_KEYS.includes("inherit_revert_reason"), true, "STEP_ANNOTATION_KEYS");
  });
}));
caseEnd();

caseBegin("copied-events-are-not-this-sessions-own-action", "hooks/workflow-state/lifecycle.js");
test("copied-events-are-not-this-sessions-own-action", () => noNewFailures(failures, () => {
  check("C6: isWorkflowStarted is false right after the copy and true after a genuine mark-step", () => {
    F.seedUpstream("up-started");
    const createdAt = F.seedDownstream("down-started");
    apply().applyInheritance("down-started", createdAt, "up-started");
    const down = F.raw("down-started");
    const genuineCopied = F.pre(down).filter((e) => e.kind === "step_status" && e.origin === "mark-step" && e.provenance === "observed");
    eq(genuineCopied.length > 0, true, "copied observed mark-step settlements present");
    const lifecycle = F.mod("hooks/workflow-state/lifecycle");
    eq(lifecycle.isWorkflowStarted("down-started"), false, "started right after the copy");
    F.S().markStep("down-started", "outline", "skipped", { skip_reason: "trivial" });
    eq(lifecycle.isWorkflowStarted("down-started"), true, "started after a genuine mark-step");
  });
}));
caseEnd();

caseBegin("one-write-per-inheritance-and-throw-leaves-bytes", "hooks/workflow-state/inheritance/apply.js");
test("one-write-per-inheritance-and-throw-leaves-bytes", () => noNewFailures(failures, () => {
  check("C7: exactly one writeStateLocked call lands on the downstream per inheritance", () => {
    F.seedUpstream("up-once");
    const createdAt = F.seedDownstream("down-once");
    writes.length = 0;
    apply().applyInheritance("down-once", createdAt, "up-once");
    eq(writes.filter((s) => s === "down-once").length, 1, "downstream writes");
    eq(writes.filter((s) => s === "up-once").length, 0, "upstream writes");
    eq(F.raw("down-once").upstream_copy_seq > 0, true, "copy happened");
  });
  check("C7: a throw while composing the batch leaves the downstream bytes unchanged", () => {
    // A non-pending cleanup keeps the batch non-empty, so composing reaches the patched boundary check (#3196).
    F.seedUpstream("up-throw", { cleanup: "complete" });
    const createdAt = F.seedDownstream("down-throw");
    const before = F.bytes("down-throw");
    const ca = F.mod("hooks/workflow-state/completion-approval");
    const real = ca.completionBoundaryEventsForBatch;
    ca.completionBoundaryEventsForBatch = () => { throw new Error("injected compose failure"); };
    try {
      throwsIt(() => apply().applyInheritance("down-throw", createdAt, "up-throw"), "applyInheritance");
    } finally {
      ca.completionBoundaryEventsForBatch = real;
    }
    eq(F.bytes("down-throw"), before, "downstream bytes");
    apply().applyInheritance("down-throw", createdAt, "up-throw");
    eq(F.raw("down-throw").upstream_copy_seq > 0, true, "positive control: the same call succeeds once unpatched");
  });
}));
caseEnd();

caseBegin("upstream-missing-or-corrupt-refuses", "hooks/workflow-state/inheritance/apply.js");
test("upstream-missing-or-corrupt-refuses", () => noNewFailures(failures, () => {
  const refuses = (label, upSid, prep) => check(`C8: ${label} — throws and writes nothing to the downstream`, () => {
    if (prep) prep(upSid);
    const down = "down-" + upSid;
    const createdAt = F.seedDownstream(down);
    const before = F.bytes(down);
    const supBefore = fs.existsSync(F.supervisorPath(down));
    throwsIt(() => apply().applyInheritance(down, createdAt, upSid), "applyInheritance");
    eq(F.bytes(down), before, "downstream bytes");
    eq(fs.existsSync(F.supervisorPath(down)), supBefore, "downstream supervisor file");
  });
  refuses("missing upstream state file", "up-missing", null);
  refuses("upstream stream with a seq gap", "up-seqgap", (sid) => { F.seedUpstream(sid); F.seedSupervisor(sid); F.corruptSeq(sid); });
  refuses("upstream file that is not JSON", "up-notjson", (sid) => fs.writeFileSync(F.statePath(sid), "{not json"));
  check("C8: an empty upstream stream copies nothing and still records boundary 0", () => {
    F.S().writeState("up-empty", F.S().createInitialState("up-empty", F.UP_CTX));
    const createdAt = F.seedDownstream("down-empty");
    apply().applyInheritance("down-empty", createdAt, "up-empty");
    const down = F.raw("down-empty");
    eq([down.upstream_session_id, down.upstream_copy_seq], ["up-empty", 0], "boundary");
    eq(F.post(down).every((e) => e.origin === "session-inherit"), true, "only revert events follow");
  });
}));
caseEnd();

caseBegin("compose-appended-state-is-pure", "hooks/workflow-state/state-io/events.js");
test("compose-appended-state-is-pure", () => noNewFailures(failures, () => {
  eventCases.compose(T);
}));
caseEnd();

caseBegin("append-events-regression-after-extraction", "hooks/workflow-state/state-io/events.js");
test("append-events-regression-after-extraction", () => noNewFailures(failures, () => {
  eventCases.append(T);
}));
caseEnd();

caseBegin("adopt-state-carries-the-new-contract", "hooks/workflow-state/inheritance/adopt.js");
test("adopt-state-carries-the-new-contract", () => noNewFailures(failures, () => {
  check("C11: adoptState hands back the new contract under inheritance", () => {
    F.seedUpstream("up-adopt");
    F.seedDownstream("down-adopt");
    const r = F.mod("hooks/workflow-state/inheritance/adopt").adoptState({ downstreamSid: "down-adopt", upstreamSid: "up-adopt" });
    eq(r && r.ok, true, "ok (" + show(r && r.error) + ")");
    eq(r.inheritance && [r.inheritance.upstream_session_id, r.inheritance.supervisor_state], ["up-adopt", "absent"], "inheritance");
    // #2920: the upstream gains an adopt-auto workflow_aborted event after the copy; the boundary covers only the events before it.
    eq(F.raw("down-adopt").upstream_copy_seq, F.raw("up-adopt").events.filter((e) => e.kind !== "workflow_aborted").length, "upstream_copy_seq");
  });
}));
caseEnd();

caseBegin("render-describes-reverts-supervisor-and-plan-names", "bin/lib/resume-session/render.js");
test("render-describes-reverts-supervisor-and-plan-names", () => noNewFailures(failures, () => {
  check("C12: renderUpstreamView names each reverted step, the supervisor outcome and the plan artifact owner", () => {
    const text = F.mod("bin/lib/resume-session/render").renderUpstreamView({
      upstream_session_id: "up-render", availability: "state-and-artifacts",
      inherit_result: { ok: true, inheritance: {
        upstream_session_id: "up-render", granularity: "context-independent-only",
        inherited_steps: ["workflow_init", "clarify_intent"],
        reverted_steps: [{ step: "write_tests", cause: "context", code: "worktree-dependent", trigger: null }],
        supervisor_state: "copied",
      } },
      transcript_tail: { available: false, reason: "fixture" },
    });
    eq(/\[object Object\]/.test(text), false, "object leaked into text");
    eq(text.includes("write_tests"), true, "reverted step named");
    eq(text.split("\n").some((l) => /supervisor/i.test(l) && l.includes("copied")), true, "supervisor line");
    eq(text.split("\n").some((l) => /plan artifact/i.test(l) && l.includes("up-render") && l !== "State file and plan artifacts are both present."), true, "plan artifact owner line");
  });
}));
caseEnd();

caseBegin("session-start-corrupt-upstream-unlinks-state", "hooks/session-start.js");
test("session-start-corrupt-upstream-unlinks-state", () => noNewFailures(failures, () => {
  check("C13: a corrupt upstream stream makes session-start delete the new state file and say so on stderr", () => {
    F.seedUpstream("up-ss");
    F.corruptSeq("up-ss");
    const preload = path.join(SCRATCH, "force-upstream.js");
    fs.writeFileSync(preload, "const answer = () => ({ upstream: { session_id: 'up-ss' }, decision: 'inherited', candidateSessionId: 'up-ss', ancestors: [] });\n" +
      ["hooks/workflow-state/inheritance", "hooks/workflow-state"].map((rel) => `require(${JSON.stringify(path.join(F.ROOT, rel))}).resolveInheritanceUpstream = answer;\n`).join(""));
    const home = fs.mkdtempSync(path.join(SCRATCH, "home-"));
    const tbase = fs.mkdtempSync(path.join(SCRATCH, "transcripts-"));
    // #3380: the lineage is decided in a child process, which only NODE_OPTIONS reaches.
    const env = Object.assign({}, process.env, {
      HOME: home, USERPROFILE: home, CLAUDE_TRANSCRIPT_BASE_DIR: tbase, NODE_OPTIONS: `--require ${preload.replace(/\\/g, "/")}`,
    });
    delete env.CLAUDE_CODE_SESSION_ID;
    const run = spawnSync(process.execPath, [path.join(F.ROOT, "hooks/session-start.js")], {
      cwd: home, env, encoding: "utf8", timeout: 60000,
      input: JSON.stringify({ session_id: "down-ss", source: "resume", transcript_path: path.join(tbase, "down-ss.jsonl") }),
    });
    eq(fs.existsSync(F.statePath("down-ss")), false, "downstream state file exists");
    eq(/inheritance failed for down-ss/.test(run.stderr || ""), true, "stderr names the failure (" + show(run.stderr) + ")");
  });
}));
caseEnd();

// ---- #3380: one write from an in-memory start state, and one deadline over both locks ----

const DOWN_CTX = { cwd: "/fixture/down", git_branch: "feature/down", transcript_path: "/fixture/t/down.jsonl" };
const holdStateLock = (sid) => fs.writeFileSync(`${F.statePath(sid)}.lock`,
  JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString(), token: "held" }));
function timed(fn) {
  const t0 = process.hrtime.bigint();
  let error = null;
  let value = null;
  try { value = fn(); } catch (e) { error = e; }
  return { value, error, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

caseBegin("initial-state-option", "hooks/workflow-state/inheritance/apply.js");
test("initial-state-option", () => noNewFailures(failures, () => {
  check("C14: with no state file, initialState supplies the downstream facts and the state is written once", () => {
    F.seedUpstream("up-initial");
    const initial = F.S().createInitialState("down-initial", DOWN_CTX);
    writes.length = 0;
    apply().applyInheritance("down-initial", initial.created_at, "up-initial", { initialState: initial });
    eq(writes, ["down-initial"], "writeStateLocked calls");
    const down = F.raw("down-initial");
    eq([down.session_id, down.created_at, down.upstream_session_id], ["down-initial", initial.created_at, "up-initial"], "identity");
    eq(down.session_start_context, initial.session_start_context, "session_start_context");
  });
  check("C14: a state file on disk wins over initialState", () => {
    F.seedUpstream("up-disk");
    const createdAt = F.seedDownstream("down-disk", DOWN_CTX);
    const other = F.S().createInitialState("down-disk", { ...DOWN_CTX, git_branch: "feature/not-used" });
    apply().applyInheritance("down-disk", createdAt, "up-disk", { initialState: other });
    eq(F.raw("down-disk").session_start_context.git_branch, "feature/down", "git_branch");
  });
  check("C14: a broken upstream with initialState writes no state file", () => {
    F.seedUpstream("up-broken");
    F.corruptSeq("up-broken");
    const initial = F.S().createInitialState("down-broken", DOWN_CTX);
    throwsIt(() => apply().applyInheritance("down-broken", initial.created_at, "up-broken", { initialState: initial }), "corrupt upstream");
    eq(F.bytes("down-broken"), null, "downstream state file");
  });
}));
caseEnd();

caseBegin("inheritance-deadline", "hooks/workflow-state/inheritance/apply.js");
test("inheritance-deadline", () => noNewFailures(failures, () => {
  check("C15: a held state lock ends at deadlineAt and writes nothing", () => {
    F.seedUpstream("up-late");
    const createdAt = F.seedDownstream("down-late");
    const before = F.bytes("down-late");
    holdStateLock("down-late");
    const r = timed(() => apply().applyInheritance("down-late", createdAt, "up-late", { deadlineAt: Date.now() + 200 }));
    eq([r.error && r.error.name, r.ms < 1500], ["StateLockTimeoutError", true], `failure in time (${Math.round(r.ms)} ms)`);
    eq(F.bytes("down-late"), before, "bytes");
  });
  for (const [name, opts, longWait] of [["deadlineAt", () => ({ deadlineAt: Date.now() + 500 }), false], ["no deadlineAt", () => undefined, true]]) {
    check(`C15: a held supervisor lock with ${name} reports "failed" and keeps the inheritance`, () => {
      const [up, down] = [`up-sup-${longWait}`, `down-sup-${longWait}`];
      F.seedUpstream(up);
      F.seedSupervisor(up);
      const createdAt = F.seedDownstream(down);
      fs.mkdirSync(`${F.supervisorPath(down)}.lock`, { recursive: true });
      const r = timed(() => apply().applyInheritance(down, createdAt, up, opts()));
      eq([r.error && r.error.message, r.value && r.value.supervisor_state], [null, "failed"], "outcome");
      eq(r.ms > 1500, longWait, `waited ${Math.round(r.ms)} ms`);
      eq([F.raw(down).upstream_session_id, fs.existsSync(F.supervisorPath(down))], [up, false], "state / supervisor record");
    });
  }
}));
caseEnd();
