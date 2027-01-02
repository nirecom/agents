#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/reentry/anchor.js, hooks/workflow-state/reentry/count.js, hooks/workflow-state/reentry/index.js
// Tags: TL1, step-reentry, reentry-limit, reentry-anchor, pure-function, table-driven, legacy-stream, scope:issue-specific, pwsh-not-required
// #3267 S1: the reentry limit counts from the step's anchor. anchorOf(events, step) is the max-seq event of
// the step among (i) reentry_approval, (ii) a step_reentry approved by the reset gate, (iii) an over_limit
// event of a known accept kind (a legacy accept_answer_used included, accept_answer excluded).
// countSinceAnchor counts the step_reentry events after it; isReentryHeld = countSinceAnchor >= 3 and
// limitSteps uses countSinceAnchor + 1 >= 3. countReentries (the whole stream) does not change.
// T10: the review_tests events of a real legacy stream (seq / kind / major fields only) are recounted
// under the new rule with no migration.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const F = require("./feature-2852-reset-allowance/fixture");
const ANCHOR = "hooks/workflow-state/reentry/anchor.js";
const COUNT = "hooks/workflow-state/reentry/count.js";
const anchorFn = (name) => F.need(ANCHOR, name);
const countFn = (name) => F.need(COUNT, name);

const STEP = "detail";
const RE = (step, extra) => Object.assign({ kind: "step_reentry", step: step || STEP, cause: "reset", trigger_id: "reset:f3267",
  provenance: "declared", origin: "fixture-3267" }, extra || {});
const GATED = (step) => RE(step, { approved_by: "reset-gate", ask_seq: 1 });
const APPROVAL = (step) => ({ kind: "reentry_approval", step: step || STEP, reason: "step=detail kind=reentry-approval over-limit ok",
  over_limit: true, accept: "reentry-approval", provenance: "declared", origin: "reentry-approval-sentinel" });
// MARKED(accept, kind) — a #3262 over-limit mark on a handler's last event.
const MARKED = (accept, kind, step) => ({ kind: kind || "step_status", step: step || STEP, status: "complete", over_limit: true,
  accept, provenance: "declared", origin: "fixture-3267" });
const LEGACY = (kind, overLimit, accept) => ({ kind, step: STEP, accept: accept || "review-tests-warnings", over_limit: overLimit,
  provenance: "declared", origin: "fixture-legacy" });
const stream = (list) => list.map((e, i) => Object.assign({ at: F.isoAt(i) }, e, { seq: i + 1 }));
const three = (step) => [RE(step), RE(step), RE(step)];

caseBegin("held-at-third-and-restarts-from-approval", "hooks/workflow-state/reentry/count.js");
test("comment 2 Test 1: the 3rd reentry holds; after REENTRY_APPROVED the count restarts and the next 3rd holds again", () => {
  const held = countFn("isReentryHeld");
  const since = anchorFn("countSinceAnchor");
  assert.strictEqual(held(stream([RE(), RE()]), STEP), false, "2 reentries: not held");
  assert.strictEqual(held(stream(three()), STEP), true, "the 3rd reentry holds");
  const base = [...three(), APPROVAL()];
  assert.strictEqual(held(stream(base), STEP), false, "the approval releases the hold");
  assert.strictEqual(since(stream(base), STEP), 0, "the count restarts from 0");
  for (let k = 1; k <= 3; k++) {
    const ev = stream([...base, ...Array.from({ length: k }, () => RE())]);
    assert.strictEqual(since(ev, STEP), k, `${k} after the approval`);
    assert.strictEqual(held(ev, STEP), k >= 3, `${k} after the approval: held=${k >= 3}`);
  }
  const again = [...base, ...three(), APPROVAL()];
  assert.strictEqual(held(stream(again), STEP), false, "a second approval releases the second hold");
  assert.strictEqual(held(stream([...again, ...three()]), STEP), true, "and a third hold follows 3 more reentries");
});
caseEnd();

caseBegin("anchor-kinds", "hooks/workflow-state/reentry/anchor.js");
test("reset-gate approval and an over-limit accept of each known kind are anchors; anchorOf returns the max-seq one", () => {
  const anchorOf = anchorFn("anchorOf");
  const since = anchorFn("countSinceAnchor");
  const held = countFn("isReentryHeld");
  const ROWS = [ // [label, anchor events]
    ["reentry_approval", [APPROVAL()]],
    ["reset-gate approved step_reentry", [GATED()]],
    ["over-limit review-tests-warnings mark", [MARKED("review-tests-warnings")]],
    ["over-limit run-tests-unrunnable mark", [MARKED("run-tests-unrunnable")]],
    ["over-limit review-residual mark (review_residual_accept)", [MARKED("review-residual", "review_residual_accept")]],
    ["legacy over-limit accept_answer_used", [LEGACY("accept_answer", true), LEGACY("accept_answer_used", true)]],
  ];
  for (const [label, anchor] of ROWS) {
    const ev = stream([...three(), ...anchor, RE()]);
    const a = anchorOf(ev, STEP);
    const want = ev[ev.length - 2];
    assert.ok(a && a.seq === want.seq, `${label}: anchorOf is the anchor event (seq ${want.seq}): ${JSON.stringify(a)}`);
    assert.strictEqual(since(ev, STEP), 1, `${label}: 1 reentry after the anchor`);
    assert.strictEqual(held(stream([...three(), ...anchor]), STEP), false, `${label}: releases the hold`);
    assert.strictEqual(held(stream([...three(), ...anchor, ...three()]), STEP), true, `${label}: 3 after it hold again`);
  }
  const many = stream([APPROVAL(), RE(), GATED(), RE(), MARKED("review-tests-warnings"), RE(), RE()]);
  assert.strictEqual(anchorOf(many, STEP).seq, 5, "the latest anchor wins");
  assert.strictEqual(since(many, STEP), 2);
  assert.strictEqual(anchorOf(stream(three()), STEP), null, "no anchor: null");
  assert.strictEqual(since(stream(three()), STEP), 3, "no anchor: counted from the stream head");
});
caseEnd();

// #2581: the boundary between release parts carries no step, so it is the anchor of every step.
caseBegin("release-part-boundary-anchor", "hooks/workflow-state/reentry/anchor.js");
test("a release-part cycle_boundary restarts the count of every step; the limit of 3 stays", () => {
  const anchorOf = anchorFn("anchorOf");
  const since = anchorFn("countSinceAnchor");
  const held = countFn("isReentryHeld");
  const RELEASE = (k) => Object.assign(F.cycleBoundary(k), { reason: "release-part" });
  for (const step of [STEP, "write_code", "review_tests"]) {
    const ev = stream([...three(step), RELEASE(1), RE(step)]);
    const a = anchorOf(ev, step);
    assert.ok(a && a.seq === 4, `${step}: the boundary is the anchor: ${JSON.stringify(a)}`);
    assert.strictEqual(since(ev, step), 1, step);
    assert.strictEqual(held(stream([...three(step), RELEASE(1)]), step), false, `${step}: the next part starts unheld`);
    assert.strictEqual(held(stream([...three(step), RELEASE(1), ...three(step)]), step), true, `${step}: 3 in one part hold again`);
  }
  const later = stream([RELEASE(1), RE(), APPROVAL(), RE(), RELEASE(2), RE(), F.cycleBoundary(3), RE()]);
  assert.strictEqual(anchorOf(later, STEP).seq, 5, "the latest anchor wins; a reinit boundary after it is none");
  assert.strictEqual(since(later, STEP), 2);
});
caseEnd();

caseBegin("not-anchors","hooks/workflow-state/reentry/anchor.js");
test("cycle_boundary, init, inherit, under-limit accepts, a lone accept_answer, unknown kinds and other steps are not anchors", () => {
  const { INHERIT_ORIGIN } = F.mod("hooks/workflow-state/inheritance/apply.js");
  const anchorOf = anchorFn("anchorOf");
  const held = countFn("isReentryHeld");
  const ROWS = [
    ["cycle_boundary (#3249)", [F.cycleBoundary(1)]],
    ["init: workflow_init re-complete and the step reset to pending", [F.st("workflow_init", "complete"), F.st(STEP, "pending", "workflow-init")]],
    ["inherit: session-inherit clear", [{ kind: "step_annotations_cleared", step: STEP, provenance: "backfilled", origin: INHERIT_ORIGIN }]],
    ["under-limit mark (over_limit false)", [Object.assign(MARKED("review-tests-warnings"), { over_limit: false })]],
    ["accept without over_limit", [{ kind: "step_status", step: STEP, status: "complete", accept: "review-tests-warnings", provenance: "declared", origin: "x" }]],
    ["legacy under-limit accept_answer_used", [LEGACY("accept_answer", false), LEGACY("accept_answer_used", false)]],
    ["lone over-limit accept_answer", [LEGACY("accept_answer", true)]],
    ["over_limit of an unknown accept kind", [MARKED("not-an-accept-kind")]],
    ["unapproved step_reentry with approved_by of another value", [RE(STEP, { approved_by: "someone-else" })]],
    ["another step's approval", [APPROVAL("outline")]],
    ["another step's reset-gate reentry", [GATED("outline")]],
    ["another step's over-limit mark", [MARKED("review-tests-warnings", "step_status", "outline")]],
  ];
  for (const [label, mid] of ROWS) {
    const ev = stream([RE(), RE(), ...mid, RE()]);
    assert.strictEqual(anchorOf(ev, STEP), null, `${label}: no anchor`);
    assert.strictEqual(held(ev, STEP), true, `${label}: the count runs over it, so the 3rd reentry holds`);
  }
});
caseEnd();

caseBegin("count-reentries-unchanged", "hooks/workflow-state/reentry/count.js");
test("countReentries still counts every step_reentry of the step over the whole stream, anchors ignored", () => {
  const count = countFn("countReentries");
  const ev = stream([...three(), APPROVAL(), RE(), GATED(), RE(), F.cycleBoundary(1), RE("outline")]);
  assert.strictEqual(count(ev, STEP), 6, "every step_reentry of the step, the gated one included");
  assert.strictEqual(count(ev, "outline"), 1);
  assert.strictEqual(anchorFn("countSinceAnchor")(ev, STEP), 1, "the count since the anchor differs");
});
test("the reentry index re-exports anchorOf and countSinceAnchor", () => {
  const idx = F.need("hooks/workflow-state/reentry");
  assert.strictEqual(idx.anchorOf, anchorFn("anchorOf"));
  assert.strictEqual(idx.countSinceAnchor, anchorFn("countSinceAnchor"));
});
caseEnd();

const CUR = "review_security";
let n = 0;
// limitSession(extra) — a session at review_security whose write_code / run_tests are complete, plus extra.
function limitSession(extra) {
  const sid = `f3267a-limit-${++n}`;
  F.seed(sid, [...F.completeRange("workflow_init", CUR), ...extra]);
  return sid;
}
caseBegin("limit-steps-from-anchor", "hooks/workflow-state/reentry/count.js");
test("limitSteps takes a step when countSinceAnchor + 1 >= 3: 2 since the anchor counts, 1 does not", () => {
  const limitSteps = countFn("limitSteps");
  const at = (extra) => {
    const sid = limitSession(extra);
    const st = F.read(sid);
    return limitSteps(st, st.events || F.raw(sid).events, "write_code", sid).filter((s) => s === "write_code");
  };
  assert.deepStrictEqual(at([RE("write_code"), RE("write_code")]), ["write_code"], "no anchor, 2 reentries: this reset is the 3rd");
  assert.deepStrictEqual(at([RE("write_code"), RE("write_code"), GATED("write_code")]), [], "0 since a reset-gate anchor");
  assert.deepStrictEqual(at([...three("write_code"), APPROVAL("write_code"), RE("write_code")]), [], "1 since an approval");
  assert.deepStrictEqual(at([...three("write_code"), APPROVAL("write_code"), RE("write_code"), RE("write_code")]), ["write_code"],
    "2 since the approval: this reset is the 3rd");
  assert.deepStrictEqual(at([RE("write_code"), RE("write_code"), F.cycleBoundary(1)]), ["write_code"], "a cycle_boundary does not restart");
});
caseEnd();

// ---- T10: the legacy stream (review_tests of a real session; seq / kind / major fields only) ----
const RT = "review_tests";
const WARN = "review-tests-warnings";
const ev = (seq, kind, o) => Object.assign({ seq, kind, step: RT, at: F.isoAt(seq) }, o);
const LEGACY_STREAM = Object.freeze([
  ev(84, "accept_answer", { accept: WARN, over_limit: false }),
  ev(90, "accept_answer_used", { accept: WARN, over_limit: false, answer_seq: 84 }),
  ev(475, "step_reentry", { cause: "reset", origin: "reset-sentinel", trigger_id: "reset:442" }),
  ev(508, "accept_answer", { accept: WARN, over_limit: false }),
  ev(514, "accept_answer_used", { accept: WARN, over_limit: false, answer_seq: 508 }),
  ev(816, "step_reentry", { cause: "reset", origin: "reset-sentinel", trigger_id: "reset:773" }),
  ev(1053, "accept_answer", { accept: WARN, over_limit: false }),
  ev(1059, "accept_answer_used", { accept: WARN, over_limit: false, answer_seq: 1053 }),
  ev(1075, "step_reentry", { cause: "stale-test-review", origin: "write-code-scope-drift", trigger_id: "review_tests-complete:1046" }),
  ev(1076, "accept_answer", { accept: "reentry-approval", over_limit: true }),
  ev(1077, "reentry_approval", { answer_seq: 1076, origin: "reentry-approval-sentinel", reason: "answer#1076: fixture" }),
  ev(1078, "accept_answer_used", { accept: "reentry-approval", over_limit: true, answer_seq: 1076 }),
  ev(2752, "step_reentry", { cause: "reset", origin: "reset-sentinel", trigger_id: "reset:2718", approved_by: "reset-gate", ask_seq: 2717 }),
  ev(2784, "step_reentry", { cause: "stale-test-review", origin: "write-code-scope-drift", trigger_id: "review_tests-complete:2768" }),
]);
// The pre-#3267 rules, restated as the premise this fixture is pinned to (count.js / accept-gate.js before
// #3267): held = whole-stream count >= 3 and no approval of the latest reentry; overLimitUses = over_limit
// events of a known accept kind (accept_answer excluded) plus reset-gate approvals over the whole stream.
const OLD_ACCEPT_KINDS = ["review-tests-warnings", "run-tests-unrunnable", "run-tests-baseline-unobserved", "reentry-approval"];
function oldHeld(list, step) {
  const re = list.filter((e) => e.kind === "step_reentry" && e.step === step);
  if (re.length < 3) return false;
  const last = re[re.length - 1];
  if (last.approved_by) return false;
  return !list.some((e) => e.kind === "reentry_approval" && e.step === step && e.seq > last.seq);
}
const oldOverLimitUses = (list, step) => list.filter((e) => e.step === step && (
  (e.over_limit === true && e.kind !== "accept_answer" && OLD_ACCEPT_KINDS.includes(e.accept))
  || (e.kind === "step_reentry" && e.approved_by === "reset-gate"))).length;

caseBegin("legacy-stream-recount", "hooks/workflow-state/reentry/anchor.js");
test("premise: under the pre-#3267 rules the legacy stream is held with 2 over-limit uses (1078 and 2752)", () => {
  const list = [...LEGACY_STREAM];
  assert.strictEqual(oldHeld(list, RT), true, "old rule: held");
  assert.strictEqual(oldOverLimitUses(list, RT), 2, "old rule: 2 over-limit uses");
  const gate = F.mod("hooks/workflow-state/reentry/accept-gate.js");
  if (typeof gate.overLimitUses === "function") {
    assert.strictEqual(gate.overLimitUses(list, RT), 2, "the shipped overLimitUses agrees with the premise while it exists");
  }
});
test("new rule: the anchor is 2752 (reset gate), 1 reentry after it, so review_tests is not held", () => {
  const list = [...LEGACY_STREAM];
  const a = anchorFn("anchorOf")(list, RT);
  assert.ok(a && a.seq === 2752, `anchor 2752: ${JSON.stringify(a)}`);
  assert.strictEqual(anchorFn("countSinceAnchor")(list, RT), 1);
  assert.strictEqual(countFn("isReentryHeld")(list, RT), false);
  assert.strictEqual(countFn("countReentries")(list, RT), 5, "the whole-stream count is unchanged");
});
test("cut at seq 1075: the under-limit use at 1059 is no anchor, so 3 reentries hold", () => {
  const cut = LEGACY_STREAM.filter((e) => e.seq <= 1075);
  assert.strictEqual(anchorFn("anchorOf")(cut, RT), null, "1059 (over_limit false) is not an anchor");
  assert.strictEqual(anchorFn("countSinceAnchor")(cut, RT), 3);
  assert.strictEqual(countFn("isReentryHeld")(cut, RT), true);
});
test("after 2784, one under-limit accept_answer_used and 2 reentries make 3 since 2752: held", () => {
  const more = [...LEGACY_STREAM,
    ev(2790, "accept_answer_used", { accept: WARN, over_limit: false, answer_seq: 2789 }),
    ev(2791, "step_reentry", { cause: "reset", origin: "reset-sentinel", trigger_id: "reset:2790" }),
    ev(2792, "step_reentry", { cause: "reset", origin: "reset-sentinel", trigger_id: "reset:2791" })];
  assert.strictEqual(anchorFn("anchorOf")(more, RT).seq, 2752, "the under-limit use is no anchor");
  assert.strictEqual(anchorFn("countSinceAnchor")(more, RT), 3);
  assert.strictEqual(countFn("isReentryHeld")(more, RT), true);
});
caseEnd();
