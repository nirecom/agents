#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/inheritance/apply.js, hooks/workflow-state/inheritance/adopt.js
// Tags: TL2, session-inherit, workflow-state, state-handoff-record, event-stream, regression-2652, scope:issue-specific, dup-group-keep:size-hard-limit, pwsh-not-required, regression-2920, workflow-abort, regression-2941, pm-session, regression-2942, regression-3196
// #2652 S4: adopting (--from) a session-upstream whose state carries state handoff records — the
// records stay generation-local (not copied), the downstream's own records survive (re-)adoption
// and never trip the overwrite guard, and the upstream's records stay readable by sid.
// #2920 S4 / S8-(1): a workflow_aborted event is generation-local too, and adoptState aborts the
// upstream it adopts from (origin adopt-auto), reporting it in session_upstream_aborts.
// New file rather than an append: feature-2304-inheritance-state-copy.js is at 457 lines.
// TL3 gap (what this test does NOT catch):
// - the /resume-session --from CLI end to end; adoptState is called in-process here.

const { after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const fs = require("fs");
const os = require("os");
const path = require("path");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2652c-"));
after(() => {
  restore();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

const { check, eq, show } = require("./feature-2652-state-handoff/check");
const F = require("./feature-2304-inheritance-state-copy/fixture");
const R = require("../lib/state-handoff-record-fixture");
const adopt = F.mod("hooks/workflow-state/inheritance/adopt");
const { hasSelfRecordedStepSettlement } = F.mod("hooks/workflow-state/lifecycle");
const { assertStreamIntegrity } = F.mod("hooks/workflow-state/state-io/projection");

const isRecord = (e) => e && e.kind === "state_handoff_record";
const upRecords = [
  R.record({ cls: "A", at_step: "-", record_key: "up.decision", summary: "UP-RECORD-1", origin: "procedure-point", provenance: "declared" }),
  R.record({ cls: "C", at_step: "write_tests", record_key: "gate:block", summary: "UP-RECORD-2" }),
  R.record({ cls: "D", at_step: "review_tests", record_key: "up.auto", summary: "UP-RECORD-3", origin: "auto-record" }),
];
const own = (summary) => R.record({ cls: "E", at_step: "-", record_key: "down.own", summary, origin: "procedure-point", provenance: "declared" });
function adoptOk(downstream, upstream) {
  const r = adopt.adoptState({ downstreamSid: downstream, upstreamSid: upstream });
  if (!r || r.ok !== true) throw new Error(`adoptState(${downstream} <- ${upstream}) refused: ${show(r && r.error)}`);
  return r;
}

// U1 and U2 are seeded identically; U2 also carries state handoff records at the end of its stream.
F.seedUpstream("u-plain");
F.seedUpstream("u-records");
R.pushEvents("u-records", upRecords);
F.seedDownstream("d-plain");
F.seedDownstream("d-records");
let adoptError = null;
try { adoptOk("d-plain", "u-plain"); adoptOk("d-records", "u-records"); } catch (e) { adoptError = e.message; }
const adopted = () => { if (adoptError) throw new Error(adoptError); return [F.raw("d-plain"), F.raw("d-records")]; };

caseBegin("upstream-records-are-not-copied", "hooks/workflow-state/inheritance/apply.js");
{
  check("S4: control — adopting the record-free upstream works and passes the integrity check", () => {
    const [d1] = adopted();
    assertStreamIntegrity(d1.events);
    eq(d1.upstream_copy_seq, F.pre(d1).length, "upstream_copy_seq");
  });
  check("S4: the downstream carries none of the upstream's state handoff records", () => {
    const [, d2] = adopted();
    eq(d2.events.filter(isRecord).map((e) => e.summary), [], "records in the downstream");
  });
  check("S4: upstream_copy_seq is the last seq of the copied stream without the records", () => {
    const [d1, d2] = adopted();
    // #2920: adoptState appends an adopt-auto workflow_aborted event to the upstream after the copy; it is not part of the copied portion.
    const upNonRecord = F.raw("u-records").events.filter((e) => !isRecord(e) && e.kind !== "workflow_aborted").length;
    eq([d2.upstream_copy_seq, F.pre(d2).length], [upNonRecord, upNonRecord], "boundary / copied events");
    eq(d2.upstream_copy_seq, d1.upstream_copy_seq, "boundary equals the record-free adoption's");
    assertStreamIntegrity(d2.events);
  });
}
caseEnd();

caseBegin("judgments-unchanged-by-exclusion", "hooks/workflow-state/inheritance/adopt.js");
{
  check("S4: hasSelfRecordedStepSettlement and downstreamContextOf match the record-free adoption", () => {
    const [d1, d2] = adopted();
    eq([hasSelfRecordedStepSettlement(d2), adopt.downstreamContextOf(d2)], [hasSelfRecordedStepSettlement(d1), adopt.downstreamContextOf(d1)], "judgments");
  });
}
caseEnd();

caseBegin("downstream-own-records-survive-adoption", "hooks/workflow-state/inheritance/apply.js");
{
  check("S4: a record the downstream wrote before adopting survives adoption and re-adoption", () => {
    F.seedDownstream("d-own-before");
    R.pushEvents("d-own-before", [own("DOWN-BEFORE")]);
    adoptOk("d-own-before", "u-records");
    eq(F.post(F.raw("d-own-before")).filter(isRecord).map((e) => e.summary), ["DOWN-BEFORE"], "after the first adoption");
    adoptOk("d-own-before", "u-records");
    const d = F.raw("d-own-before");
    eq(d.events.filter(isRecord).map((e) => e.summary), ["DOWN-BEFORE"], "after re-adoption");
    assertStreamIntegrity(d.events);
  });
}
caseEnd();

caseBegin("own-records-do-not-trip-overwrite-guard", "hooks/workflow-state/inheritance/adopt.js");
{
  check("S4: control — a downstream-own step settlement after adoption still refuses re-adoption", () => {
    F.seedDownstream("d-own-step");
    adoptOk("d-own-step", "u-plain");
    F.S().markStep("d-own-step", "write_code", "complete");
    eq(adopt.checkOverwriteAllowed(F.raw("d-own-step"), "u-plain").ok, false, "checkOverwriteAllowed ok");
  });
  check("S4: a downstream holding only its own state handoff records may re-adopt, and keeps them", () => {
    F.seedDownstream("d-own-after");
    adoptOk("d-own-after", "u-records");
    R.pushEvents("d-own-after", [own("DOWN-AFTER")]);
    const v = adopt.checkOverwriteAllowed(F.raw("d-own-after"), "u-records");
    eq([v.ok, v.error], [true, null], "checkOverwriteAllowed");
    adoptOk("d-own-after", "u-records");
    eq(F.raw("d-own-after").events.filter(isRecord).map((e) => e.summary), ["DOWN-AFTER"], "records after re-adoption");
  });
}
caseEnd();

// seedInterleaved(sid, withRecords) — an upstream whose ordinary events have records between them
// (withRecords) or not (the control); both sides take the same ordinary steps in the same order.
function seedInterleaved(sid, withRecords) {
  const io = F.S();
  const between = (n) => { if (withRecords) R.pushEvents(sid, [R.record({ cls: "D", at_step: "-", record_key: `mid.${n}`, summary: `MID-RECORD-${n}`, origin: "auto-record" })]); };
  io.writeState(sid, io.createInitialState(sid, F.UP_CTX));
  io.appendEvents(sid, [F.worktreeEvent("/fixture/up-wt", "feature/up")]);
  between(1);
  io.markStep(sid, "workflow_init", "complete");
  between(2);
  io.markStep(sid, "research", "skipped", { skip_reason: "nothing to survey" });
  between(3);
  io.markStep(sid, "write_tests", "complete", { wsid: "wsid-up" });
}
const shapeOf = (e) => [e.kind, e.step, e.status];

caseBegin("copy-boundary-skips-interleaved-records", "hooks/workflow-state/inheritance/apply.js");
{
  seedInterleaved("u-interleave", true);
  seedInterleaved("u-interleave-ctl", false);
  F.seedDownstream("d-interleave");
  F.seedDownstream("d-interleave-ctl");
  let interleaveError = null;
  try { adoptOk("d-interleave-ctl", "u-interleave-ctl"); adoptOk("d-interleave", "u-interleave"); } catch (e) { interleaveError = e.message; }
  const both = () => { if (interleaveError) throw new Error(interleaveError); return [F.raw("d-interleave"), F.raw("d-interleave-ctl")]; };
  check("S4: fixture — the upstream really holds records between its ordinary events", () => {
    const evs = F.raw("u-interleave").events;
    const at = evs.map((e, i) => (isRecord(e) ? i : -1)).filter((i) => i >= 0);
    eq(at.length, 3, "records in the upstream");
    if (!at.every((i) => i > 0 && i < evs.length - 1)) throw new Error(`a record sits at the stream edge: ${show(at)}`);
  });
  check("S4: control — the record-free interleave upstream adopts and passes the integrity check", () => {
    const [, ctl] = both();
    assertStreamIntegrity(ctl.events);
    eq(ctl.upstream_copy_seq, F.pre(ctl).length, "upstream_copy_seq");
  });
  check("S4: the copied stream has no records and its seq runs 1..n without a gap", () => {
    const [d] = both();
    eq(d.events.filter(isRecord).map((e) => e.summary), [], "records in the downstream");
    eq(d.events.map((e) => e.seq), d.events.map((_, i) => i + 1), "seq");
    assertStreamIntegrity(d.events);
  });
  check("S4: upstream_copy_seq points at the copy of the upstream's last ordinary event", () => {
    const [d, ctl] = both();
    const upOrdinary = F.raw("u-interleave").events.filter((e) => !isRecord(e) && e.kind !== "workflow_aborted");
    eq([d.upstream_copy_seq, ctl.upstream_copy_seq], [upOrdinary.length, upOrdinary.length], "boundary / control boundary");
    const atBoundary = d.events.find((e) => e.seq === d.upstream_copy_seq);
    eq(atBoundary && shapeOf(atBoundary), shapeOf(upOrdinary[upOrdinary.length - 1]), "event at upstream_copy_seq");
    eq(F.pre(d).map(shapeOf), F.pre(ctl).map(shapeOf), "copied events against the control");
  });
}
caseEnd();

caseBegin("upstream-records-stay-readable", "hooks/workflow-state/inheritance/adopt.js");
{
  check("S4: after adoption, readStateHandoff(upstream sid) still returns the upstream's records", () => {
    adopted();
    let read;
    try { read = F.mod("hooks/lib/state-handoff-record").readStateHandoff; } catch (e) { throw new Error(`state handoff reader not loadable: ${e.message.split("\n")[0]}`, { cause: e }); }
    if (typeof read !== "function") throw new Error("readStateHandoff is not exported");
    const out = read("u-records");
    eq([out.entries.map((e) => e.summary), out.errors], [["UP-RECORD-1", "UP-RECORD-2", "UP-RECORD-3"], []], "readStateHandoff");
  });
}
caseEnd();

// #2920: the aborted upstreams are built at the stream level (raw event), so the copy is tested
// apart from the writer in workflow-abort.js.
const X = require("./feature-2920-workflow-abort/fixture");
const isAbort = (e) => e && e.kind === "workflow_aborted";
const abortsIn = (sid) => F.raw(sid).events.filter(isAbort);
const kinds = (v) => (v && typeof v[Symbol.iterator] === "function" && typeof v !== "string" ? Array.from(v).sort() : v);

caseBegin("aborted-upstream-copy-contract", "hooks/workflow-state/inheritance/apply.js");
{
  F.seedUpstream("u-aborted");
  X.rawAbort("u-aborted", "abort-sentinel");
  F.seedDownstream("d-from-aborted");
  let firstErr = null;
  let first = null;
  try { first = adoptOk("d-from-aborted", "u-aborted"); } catch (e) { firstErr = e.message; }
  check("#2920 fixture: the upstream holds the abort and reads as aborted", () => {
    eq(abortsIn("u-aborted").length, 1, "workflow_aborted events in the upstream");
    eq(X.abortModule().isWorkflowAborted("u-aborted"), true, "isWorkflowAborted(upstream)");
  });
  check("#2920 fixed 1: adopting from an aborted upstream is ok", () => { if (firstErr) throw new Error(firstErr); });
  check("#2920 fixed 2: the abort does not reach the downstream", () => {
    if (firstErr) throw new Error(firstErr);
    eq(abortsIn("d-from-aborted").length, 0, "workflow_aborted events in the downstream");
    eq(X.abortModule().isWorkflowAborted("d-from-aborted"), false, "isWorkflowAborted(downstream)");
    assertStreamIntegrity(F.raw("d-from-aborted").events);
  });
  check("#2920 fixed 3: re-adopting from the same upstream is ok and leaves the downstream live", () => {
    adoptOk("d-from-aborted", "u-aborted");
    eq(abortsIn("d-from-aborted").length, 0, "workflow_aborted events after re-adoption");
    eq(X.abortModule().isWorkflowAborted("d-from-aborted"), false, "isWorkflowAborted(downstream) after re-adoption");
  });
  check("#2920 handover: the sentinel-aborted upstream names the downstream once; the handover is not copied", () => {
    if (firstErr) throw new Error(firstErr);
    eq(first.session_upstream_aborts.map((a) => [a.sid, !!a.handover, a.recorded]), [["u-aborted", true, true]], "session_upstream_aborts");
    eq(X.handoverEventsOf("u-aborted").map((e) => [e.origin, e.downstream_session_id]), [["adopt-auto", "d-from-aborted"]], "upstream handover events");
    eq(X.abortModule().readWorkflowAbort("u-aborted").downstream_session_id, "d-from-aborted", "projected downstream of the upstream");
    eq(X.handoverEventsOf("d-from-aborted").length, 0, "handover events in the downstream");
  });
}
caseEnd();

caseBegin("carried-kinds-single-source", "hooks/workflow-state/inheritance/adopt.js");
{
  check("#2920 S4: GENERATION_LOCAL_KINDS holds workflow_aborted; CARRIED_DOWNSTREAM_KINDS == CARRIED_RECORD_KINDS", () => {
    const apply = F.mod("hooks/workflow-state/inheritance/apply");
    eq(kinds(apply.GENERATION_LOCAL_KINDS), ["state_handoff_record", "workflow_abort_handover", "workflow_aborted"], "apply.GENERATION_LOCAL_KINDS");
    eq(kinds(apply.CARRIED_DOWNSTREAM_KINDS), ["state_handoff_record"], "apply.CARRIED_DOWNSTREAM_KINDS");
    eq(kinds(adopt.CARRIED_RECORD_KINDS), kinds(apply.CARRIED_DOWNSTREAM_KINDS), "adopt.CARRIED_RECORD_KINDS");
  });
}
caseEnd();

// adoptSoft(downstream, upstream) — adoptState's result, or {error} when it throws or refuses.
function adoptSoft(downstream, upstream) {
  try { return adoptOk(downstream, upstream); } catch (e) { return { error: e.message }; }
}
const recordedTrue = (r) => (Array.isArray(r.session_upstream_aborts) ? r.session_upstream_aborts.filter((a) => a && a.recorded === true).map((a) => a.sid) : null);

caseBegin("adopt-aborts-the-upstream", "hooks/workflow-state/inheritance/adopt.js");
{
  F.seedUpstream("u-auto");
  F.seedDownstream("d-auto");
  const r1 = adoptSoft("d-auto", "u-auto");
  check("S8-(1): adoptState reports the recorded upstream abort in session_upstream_aborts", () => {
    if (r1.error) throw new Error(r1.error);
    if (!Array.isArray(r1.session_upstream_aborts)) throw new Error(`session_upstream_aborts is not an array: ${show(r1.session_upstream_aborts)}`);
    eq(r1.session_upstream_aborts.map((a) => [a.sid, a.recorded]), [["u-auto", true]], "session_upstream_aborts");
  });
  check("S8-(1): the upstream carries one adopt-auto abort naming the downstream", () => {
    eq(abortsIn("u-auto").map((e) => [e.origin, e.downstream_session_id, e.reason]), [["adopt-auto", "d-auto", "adopted by d-auto"]], "upstream abort");
    eq(X.abortModule().isWorkflowAborted("d-auto"), false, "isWorkflowAborted(downstream)");
  });
  const r2 = adoptSoft("d-auto", "u-auto");
  check("S8-(1) idempotency: a second adopt records no second abort", () => {
    if (r2.error) throw new Error(r2.error);
    eq(recordedTrue(r2), [], "session_upstream_aborts recorded:true on the second adopt");
    eq(abortsIn("u-auto").length, 1, "abort events in the upstream after the second adopt");
  });
  F.seedUpstream("u-delivered");
  X.pushStep("u-delivered", "merge_to_main", "complete");
  F.seedDownstream("d-delivered");
  const r3 = adoptSoft("d-delivered", "u-delivered");
  // A delivered upstream is refused by adoptState itself (legacy behavior, passes today); the abort
  // must come after a successful applyInheritance, so a refused adopt records nothing.
  check("S8-(1): a refused adopt (delivered upstream) aborts nothing", () => {
    if (!r3.error || !/delivered/.test(r3.error)) throw new Error(`expected a delivered refusal, got ${show(r3)}`);
    eq(abortsIn("u-delivered").length, 0, "abort events in the delivered upstream");
  });
}
caseEnd();

// failUpstreamWrites(sid, fn) — runs fn while every rename onto <sid>.json throws EIO (the atomic
// state write's last step), so recording the abort on that upstream fails; returns [result, fired].
function failUpstreamWrites(sid, fn) {
  const real = fs.renameSync;
  let fired = 0;
  fs.renameSync = function patched(from, to) {
    if (path.basename(String(to)) === `${sid}.json`) {
      fired += 1;
      throw Object.assign(new Error(`EIO: injected write failure on ${sid}.json`), { code: "EIO" });
    }
    return real.apply(fs, arguments);
  };
  try { return [fn(), fired]; } finally { fs.renameSync = real; }
}

caseBegin("adopt-upstream-record-failure", "hooks/workflow-state/inheritance/adopt.js");
{
  F.seedUpstream("u-wfail");
  F.seedDownstream("d-wfail");
  const upBefore = F.bytes("u-wfail");
  const [r, fired] = failUpstreamWrites("u-wfail", () => adoptSoft("d-wfail", "u-wfail"));
  check("S8-(1) error: an upstream write failure leaves adoptState ok", () => {
    if (r.error) throw new Error(r.error);
    eq(F.raw("d-wfail").upstream_session_id, "u-wfail", "the downstream adopted the upstream");
  });
  check("S8-(1) error: session_upstream_aborts reports recorded:false with a reason", () => {
    if (!Array.isArray(r.session_upstream_aborts)) throw new Error(`session_upstream_aborts is not an array: ${show(r.session_upstream_aborts)}`);
    eq(r.session_upstream_aborts.map((a) => [a.sid, a.recorded]), [["u-wfail", false]], "session_upstream_aborts");
    const reason = r.session_upstream_aborts[0].reason;
    if (typeof reason !== "string" || reason.trim() === "") throw new Error(`no reason: ${show(r.session_upstream_aborts[0])}`);
  });
  check("S8-(1) error: the injection really hit the upstream write, which stays unchanged", () => {
    if (fired === 0) throw new Error("no write onto u-wfail.json was attempted: the failure was never injected");
    eq(F.bytes("u-wfail"), upBefore, "upstream state bytes");
    eq(abortsIn("u-wfail").length, 0, "abort events in the upstream");
  });
}
caseEnd();

// #2941: buildCopy never carries the upstream's `pm` into the clone and keeps the downstream's own,
// so two files never share one current_since (the current generation stays decidable).
const P = require("../lib/pm-state-fixture");
const UP_PM = P.pm({ tag: "PM-adopt", issues: [11], current_since: "2026-10-01T00:00:00.000Z" });
const DOWN_PM = P.pm({ tag: "PM-adopt", issues: [11, 12], current_since: "2026-11-01T00:00:00.000Z", upstream_session_id: "u-pm" });
const withPm = (sid, pm) => { const st = F.raw(sid); st.pm = pm; F.writeRaw(sid, st); };

caseBegin("adopt-keeps-pm-generation-local", "hooks/workflow-state/inheritance/apply.js");
{
  check("#2941: the downstream keeps its own pm; the upstream's pm is not copied over it", () => {
    F.seedUpstream("u-pm");
    withPm("u-pm", UP_PM);
    F.seedDownstream("d-pm-own");
    withPm("d-pm-own", DOWN_PM);
    const r = adoptSoft("d-pm-own", "u-pm");
    if (r.error) throw new Error(r.error);
    eq(F.raw("d-pm-own").pm, DOWN_PM, "downstream pm");
    eq(F.raw("u-pm").pm, UP_PM, "upstream pm (untouched)");
  });
  check("#2941: a downstream without pm stays without one after adopting a PM upstream", () => {
    F.seedUpstream("u-pm2");
    withPm("u-pm2", UP_PM);
    F.seedDownstream("d-pm-none");
    const r = adoptSoft("d-pm-none", "u-pm2");
    if (r.error) throw new Error(r.error);
    eq("pm" in F.raw("d-pm-none"), false, "pm key in the downstream");
  });
}
caseEnd();

// #2942 S14: pending notifications to the PM (workflow state `pm_notifications`, written by
// bin/pm-notify record) travel to the session-downstream, so a later notification point still sends them.
// Assumed shape: an array of {id, point, issue, status, ...}; ids identify one notification.
const note = (id, status) => ({ id, point: "workflow-init", issue: "o/r#2942", status, recorded_at: "2026-11-20T00:00:00.000Z" });
const withNotes = (sid, list) => { const st = F.raw(sid); st.pm_notifications = list; F.writeRaw(sid, st); };
const noteIds = (sid) => (F.raw(sid).pm_notifications || []).map((n) => n.id).sort();

caseBegin("adopt-carries-pm-notifications", "hooks/workflow-state/inheritance/apply.js");
{
  check("#2942: the upstream's pending and undelivered pm_notifications reach the downstream", () => {
    F.seedUpstream("u-notes");
    withNotes("u-notes", [note("n-1", "pending"), note("n-2", "undelivered")]);
    F.seedDownstream("d-notes");
    const r = adoptSoft("d-notes", "u-notes");
    if (r.error) throw new Error(r.error);
    eq(noteIds("d-notes"), ["n-1", "n-2"], "pm_notifications ids in the downstream");
  });
  check("#2942: the downstream's own pm_notifications survive the adoption, each id once", () => {
    F.seedUpstream("u-notes2");
    withNotes("u-notes2", [note("n-3", "pending"), note("n-4", "pending")]);
    F.seedDownstream("d-notes2");
    withNotes("d-notes2", [note("n-4", "pending"), note("n-5", "undelivered")]);
    const r = adoptSoft("d-notes2", "u-notes2");
    if (r.error) throw new Error(r.error);
    eq(noteIds("d-notes2"), ["n-3", "n-4", "n-5"], "pm_notifications ids in the downstream");
  });
}
caseEnd();

// #3196: after the state copy, `cleanup` is always pending in the session-downstream.
const applyMod = F.mod("hooks/workflow-state/inheritance/apply");
const cleanupOf = (sid) => F.S().readState(sid).steps.cleanup;
const ENTRY_STRUCTURE = ["status", "updated_at", "updated_seq"];
const annotationsOf = (entry) => Object.keys(entry).filter((k) => !ENTRY_STRUCTURE.includes(k)).sort();
const cleanupView = (sid) => [cleanupOf(sid).status, annotationsOf(cleanupOf(sid))];
const RESET_VIEW = ["pending", []];
// Annotations besides skip_reason, so a reset that drops only some keys cannot pass.
const EXTRA_NOTES = { wsid: "wsid-cleanup-up", warnings_summary: "up warning", reset_reason: "up reset" };
const NOTED_KEYS = ["reset_reason", "skip_reason", "warnings_summary", "wsid"];
// inheritCleanup(tag, status, annotations, opts) — seeds `u-<tag>` (cleanup at `status`, untouched
// when null), applies the copy onto `d-<tag>` and returns applyInheritance's result.
function inheritCleanup(tag, status, annotations, opts) {
  F.seedUpstream(`u-${tag}`);
  if (status) F.S().markStep(`u-${tag}`, "cleanup", status, { ...EXTRA_NOTES, ...annotations });
  const createdAt = F.seedDownstream(`d-${tag}`);
  return applyMod.applyInheritance(`d-${tag}`, createdAt, `u-${tag}`, opts);
}

caseBegin("inherited-complete-cleanup-returns-to-pending", "hooks/workflow-state/inheritance/apply.js");
{
  check("#3196: full — a complete upstream cleanup lands pending with its annotations cleared and outside both step lists", () => {
    const r = inheritCleanup("cl-done", "complete", { skip_reason: "upstream-cleanup-note" });
    eq(annotationsOf(cleanupOf("u-cl-done")), NOTED_KEYS, "fixture: upstream cleanup annotations");
    eq(cleanupView("d-cl-done"), RESET_VIEW, "cleanup [status, annotation keys]");
    eq(r.reverted_steps, [], "reverted_steps");
    eq(r.inherited_steps.includes("cleanup"), false, "cleanup in inherited_steps");
    eq(r.inherited_steps.includes("write_tests"), true, "control: write_tests in inherited_steps");
    assertStreamIntegrity(F.raw("d-cl-done").events);
  });
}
caseEnd();

caseBegin("inherited-skipped-cleanup-returns-to-pending", "hooks/workflow-state/inheritance/apply.js");
{
  check("#3196: full — a skipped upstream cleanup lands pending and its skip_reason is gone", () => {
    const r = inheritCleanup("cl-skip", "skipped", { skip_reason: "user skipped teardown" });
    eq(cleanupView("d-cl-skip"), RESET_VIEW, "cleanup [status, annotation keys]");
    eq(r.reverted_steps, [], "reverted_steps");
    eq(r.inherited_steps.includes("cleanup"), false, "cleanup in inherited_steps");
  });
}
caseEnd();

caseBegin("inherited-unfinished-cleanup-stays-pending", "hooks/workflow-state/inheritance/apply.js");
{
  for (const [label, tag, status] of [["pending", "cl-pend", null], ["in_progress", "cl-wip", "in_progress"]]) {
    check(`#3196: full — an upstream cleanup left ${label} is pending in the downstream`, () => {
      const r = inheritCleanup(tag, status);
      eq(cleanupView(`d-${tag}`), RESET_VIEW, "cleanup [status, annotation keys]");
      eq(r.reverted_steps, [], "reverted_steps");
      eq(r.inherited_steps.includes("cleanup"), false, "cleanup in inherited_steps");
    });
  }
  check("#3196: full — a pending upstream cleanup still carrying a skip_reason arrives without it", () => {
    F.seedUpstream("u-cl-stale");
    F.S().markStep("u-cl-stale", "cleanup", "skipped", { ...EXTRA_NOTES, skip_reason: "stale teardown note" });
    F.S().markStep("u-cl-stale", "cleanup", "pending");
    eq(cleanupView("u-cl-stale"), ["pending", NOTED_KEYS], "fixture: upstream cleanup");
    const createdAt = F.seedDownstream("d-cl-stale");
    const r = applyMod.applyInheritance("d-cl-stale", createdAt, "u-cl-stale");
    eq(cleanupView("d-cl-stale"), RESET_VIEW, "cleanup [status, annotation keys]");
    eq(r.reverted_steps, [], "reverted_steps");
    assertStreamIntegrity(F.raw("d-cl-stale").events);
  });
}
caseEnd();

caseBegin("degraded-inherited-cleanup-is-pending","hooks/workflow-state/inheritance/apply.js");
{
  for (const [label, tag, status] of [["complete", "cl-deg-done", "complete"], ["skipped", "cl-deg-skip", "skipped"], ["pending", "cl-deg-pend", null]]) {
    check(`#3196: context-independent-only — an upstream cleanup ${label} is pending without a skip_reason`, () => {
      const r = inheritCleanup(tag, status, status ? { skip_reason: "upstream-cleanup-note" } : undefined,
        { granularity: "context-independent-only" });
      eq(r.granularity, "context-independent-only", "granularity");
      // A context revert may add its own inherit_revert_reason; nothing from the upstream may remain.
      const left = annotationsOf(cleanupOf(`d-${tag}`)).filter((k) => k !== "inherit_revert_reason");
      eq([cleanupOf(`d-${tag}`).status, left], RESET_VIEW, "cleanup [status, upstream annotation keys]");
      eq(r.inherited_steps.includes("cleanup"), false, "cleanup in inherited_steps");
    });
  }
}
caseEnd();

caseBegin("cleanup-pending-across-two-generations", "hooks/workflow-state/inheritance/apply.js");
{
  check("#3196: A -> B -> C — cleanup is pending in B and again in C after B settled its own", () => {
    inheritCleanup("cl-gen", "complete");
    eq(cleanupView("d-cl-gen"), RESET_VIEW, "B cleanup");
    const second = F.seedDownstream("c-cl-gen");
    applyMod.applyInheritance("c-cl-gen", second, "d-cl-gen");
    eq(cleanupView("c-cl-gen"), RESET_VIEW, "C cleanup copied from a pending B");
    F.S().markStep("d-cl-gen", "cleanup", "skipped", { ...EXTRA_NOTES, skip_reason: "settled in B" });
    const third = F.seedDownstream("c2-cl-gen");
    applyMod.applyInheritance("c2-cl-gen", third, "d-cl-gen");
    eq(cleanupView("c2-cl-gen"), RESET_VIEW, "C cleanup copied from a B that settled it");
    assertStreamIntegrity(F.raw("c2-cl-gen").events);
  });
}
caseEnd();

caseBegin("cleanup-reset-is-stable-on-reapply", "hooks/workflow-state/inheritance/apply.js");
{
  check("#3196: re-applying the same upstream leaves cleanup pending and the stream intact", () => {
    inheritCleanup("cl-again", "complete");
    applyMod.applyInheritance("d-cl-again", F.raw("d-cl-again").created_at, "u-cl-again");
    eq(cleanupView("d-cl-again"), RESET_VIEW, "cleanup after the second apply");
    eq(F.S().readState("u-cl-again").steps.cleanup.status, "complete", "upstream cleanup untouched");
    assertStreamIntegrity(F.raw("d-cl-again").events);
  });
}
caseEnd();
