#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/reentry/reenters.js, hooks/workflow-state/reentry/window.js, hooks/workflow-state/upstream-b/valid.js, bin/lib/review-loop-upstream/review-cycle.js
// Tags: TL2, step-reentry, review-cycle, upstream-b, migration, table-driven, scope:issue-specific, pwsh-not-required, reentry-limit
// #3038 path 3b, JS side (detail S3-5, S3-6, S3-9): the review cycle of a step is derived from the stream
// (1 + its step_reentry events + the events that open its window), never read from <format>-review-cycle.txt.
// Only the step's own window openers move it; isLatestRun compares with it; the CLI prints it and stops
// with exit 2 on an unreadable state; a B record stays valid from list through gate and handler.
// TL3 gap: bin/review-loop-upstream (bash) is covered by tests/bin/feature-3077-auto-a-not-approval.sh.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const T = require("./feature-3038-trusted-skip/fixture");
const G = require("./feature-3170-b-reset-gate/fixture");
const { X, F, E } = T;
after(() => { E.cleanup(); G.E.cleanup(); restore(); });

const cycleOf = (events, step) => F.need("hooks/workflow-state/reentry/reenters.js", "reviewCycleOf")(events, step);
let seq = 0;
const ev = (o) => Object.assign({ seq: ++seq, at: F.isoAt(seq), provenance: "declared", origin: "fixture-3038" }, o);
const reentry = (step) => ev({ kind: "step_reentry", step, cause: "reset", trigger_id: `reset:${seq + 1}` });
const boundary = () => ev({ kind: "cycle_boundary", closed_cycle: 1, reason: "reinit-entry", origin: "cycle-boundary" });
const clear = (step, origin) => ev({ kind: "step_annotations_cleared", step, origin });
const CLI = path.join(F.ROOT, "bin", "lib", "review-loop-upstream", "review-cycle.js");
const cli = (sid, format) => spawnSync(process.execPath, [CLI, "--session", sid, "--format", format],
  { cwd: E.REPO, env: X.childEnv(E), encoding: "utf8", timeout: 30000 });
let n = 0;
const id = (tag) => `toolu_c_${tag}_${++n}`;

caseBegin("cycle-monotonic", "hooks/workflow-state/reentry/reenters.js");
test("reviewCycleOf: 1 + step_reentry (whole stream) + boundaries + own cycle clears; monotonic, no collision after a boundary", () => {
  const events = [];
  const seen = [];
  const step = (label, add, want) => {
    if (add) events.push(add);
    const c = cycleOf(events, "detail");
    assert.strictEqual(c, want, `${label}: ${c}`);
    assert.ok(seen.every((v) => v <= c), `${label}: never goes back`);
    seen.push(c);
  };
  step("empty", null, 1);
  step("a reentry", reentry("detail"), 2);
  step("a reentry of another step", reentry("outline"), 2);
  step("a cycle boundary", boundary(), 3);
  step("a reentry after the boundary (the window restarted)", reentry("detail"), 4);
  step("another step's session-inherit clear", clear("outline", "session-inherit"), 4);
  step("a non-window clear of detail", clear("detail", "workflow-init-downstream-reset"), 4);
  step("detail's own session-inherit clear", clear("detail", "session-inherit"), 5);
  step("detail's own cycle-boundary clear", clear("detail", "cycle-boundary"), 6);
  assert.strictEqual(cycleOf(events, "outline"), 1 + 1 + 2, "outline: its reentry, the boundary and its own clear");
});
caseEnd();

// #2581: the boundary between release parts moves the review cycle and opens a new round range, like any other.
caseBegin("release-part-boundary-moves-the-cycle", "hooks/workflow-state/reentry/reenters.js");
test("a release-part boundary adds 1 to the review cycle of every step and opens the round range", () => {
  const release = (k) => Object.assign(boundary(), { closed_cycle: k, reason: "release-part" });
  const events = [reentry("review_tests"), release(1)];
  assert.deepStrictEqual(["review_tests", "review_security", "detail"].map((s) => cycleOf(events, s)), [3, 2, 2]);
  events.push(release(2));
  assert.deepStrictEqual(["review_tests", "review_security", "detail"].map((s) => cycleOf(events, s)), [4, 3, 3]);
  const window = F.mod("hooks/workflow-state/reentry/window.js").roundWindow(events, "created");
  assert.deepStrictEqual(window, { openSeq: events[2].seq, openAt: events[2].at }, "rounds of an earlier part do not count");
});
caseEnd();

// #3249: the reentry window is gone (opensWindow / reentryWindow removed); the origins that move the
// review cycle are pinned in their own constant so reviewCycleOf keeps the value cycle-monotonic checks.
caseBegin("review-cycle-origins-pinned", "hooks/workflow-state/reentry/constants.js");
test("constants.js pins REVIEW_CYCLE_ORIGINS; window.js no longer exports opensWindow", () => {
  const C = F.mod("hooks/workflow-state/reentry/constants.js");
  assert.deepStrictEqual(C.REVIEW_CYCLE_ORIGINS, ["cycle-boundary", "session-inherit"], "the cycle-moving origins");
  assert.strictEqual(C.WINDOW_ORIGINS, undefined, "WINDOW_ORIGINS is removed");
  const W = F.mod("hooks/workflow-state/reentry/window.js");
  assert.strictEqual(W.opensWindow, undefined, "opensWindow is removed");
  assert.strictEqual(W.reentryWindow, undefined, "reentryWindow is removed");
});
caseEnd();

// #3249: the round range opens at the LAST cycle_boundary only; no other event moves it, and the reentry
// count ignores it.
caseBegin("round-window-last-boundary", "hooks/workflow-state/reentry/window.js");
test("roundWindow: the last cycle_boundary's {seq, at}; none -> stream head; clears never open it; reentriesOf spans boundaries", () => {
  const W = F.mod("hooks/workflow-state/reentry/window.js");
  const at = (n) => F.isoAt(n);
  const b1 = { kind: "cycle_boundary", seq: 1, at: at(1) };
  const b2 = { kind: "cycle_boundary", seq: 2, at: at(2) };
  assert.deepStrictEqual(W.roundWindow([b1, b2], "created"), { openSeq: 2, openAt: at(2) }, "two boundaries: the last one");
  assert.deepStrictEqual(W.roundWindow([b1, { kind: "step_reentry", step: "detail", seq: 2 }], "created"),
    { openSeq: 1, openAt: at(1) }, "a later non-boundary event does not move it");
  assert.deepStrictEqual(W.roundWindow([], "created"), { openSeq: 0, openAt: "created" }, "no boundary: the stream head");
  assert.deepStrictEqual(W.roundWindow(undefined), { openSeq: 0, openAt: null }, "no events, no createdAt");
  assert.deepStrictEqual(W.roundWindow([null, 7, "x", b1], null), { openSeq: 1, openAt: at(1) }, "non-object entries are skipped");
  assert.deepStrictEqual(W.roundWindow([{ kind: "cycle_boundary", seq: "3" }], "c"), { openSeq: 0, openAt: null },
    "a boundary without an integer seq or at: 0 and null");
  const clears = ["session-inherit", "cycle-boundary"].map((origin, i) =>
    ({ kind: "step_annotations_cleared", step: "detail", origin, seq: 3 + i, at: at(3 + i) }));
  assert.deepStrictEqual(W.roundWindow([b1, ...clears], "c"), { openSeq: 1, openAt: at(1) }, "a window-origin clear does not open it");
  const re = (s) => ({ kind: "step_reentry", step: "detail", seq: s });
  assert.strictEqual(W.reentriesOf([re(1), b2, re(3), re(4), { kind: "step_reentry", step: "outline", seq: 5 }], "detail").length, 3,
    "reentriesOf counts the step's reentries on both sides of a boundary");
});
caseEnd();

// atCycle2(tag) — a session at detail whose detail has one reentry (derived cycle 2), with a row (1, 1).
function atCycle2(tag) {
  const sid = G.session(tag, "detail-plan");
  F.append(sid, [X.reentryEv("detail", "reset", `reset:fixture-c2-${++n}`)]);
  G.row(sid, "detail-plan", 1, 1);
  return sid;
}
const RUN2 = { format: "detail-plan", cycle: 2, reentry: 1, round: 1 };

caseBegin("is-latest-run-derived", "hooks/workflow-state/upstream-b/valid.js");
test("isLatestRun(sid, format, run, events) compares with reviewCycleOf, never with the cycle file", () => {
  const V = F.mod("hooks/workflow-state/upstream-b/valid.js");
  const sid = atCycle2("ilr");
  const events = X.events(sid);
  assert.strictEqual(V.isLatestRun(sid, "detail-plan", RUN2, events), true, "derived cycle 2");
  assert.strictEqual(V.isLatestRun(sid, "detail-plan", Object.assign({}, RUN2, { cycle: 1 }), events), false, "cycle 1 is older");
  G.legacyCycleFile(sid, "detail-plan", 1);
  assert.strictEqual(V.isLatestRun(sid, "detail-plan", Object.assign({}, RUN2, { cycle: 1 }), events), false, "a stale file saying 1 is not read");
  assert.strictEqual(V.isLatestRun(sid, "detail-plan", RUN2, events), true, "the derived value still wins");
  assert.strictEqual(V.isLatestRun(sid, "security-plan", Object.assign({}, RUN2, { format: "security-plan" }), events), true,
    "security-plan shares detail's cycle");
});
caseEnd();

caseBegin("cli-prints-cycle", "bin/lib/review-loop-upstream/review-cycle.js");
test("review-cycle.js prints the derived cycle and stops with exit 2 on an unreadable state", () => {
  const sid = atCycle2("cli");
  G.legacyCycleFile(sid, "detail-plan", 7);
  for (const format of ["detail-plan", "security-plan"]) {
    const r = cli(sid, format);
    assert.strictEqual(r.status, 0, `${format}: ${r.stderr}`);
    assert.strictEqual(r.stdout.trim(), "2", `${format}: ${r.stdout}`);
  }
  const outline = cli(sid, "outline-plan");
  assert.strictEqual(outline.status, 0, outline.stderr);
  assert.strictEqual(outline.stdout.trim(), "1", "outline has no reentry");
  const missing = cli("f3038-no-such-session", "detail-plan");
  assert.strictEqual(missing.status, 2, `no state: exit 2, no fallback to 1: ${missing.stdout}${missing.stderr}`);
  assert.strictEqual(missing.stdout.trim(), "", "nothing printed");
  const broken = atCycle2("cli-bad");
  fs.writeFileSync(F.statePath(broken), "{ not json");
  assert.strictEqual(cli(broken, "detail-plan").status, 2, "an unreadable state: exit 2");
});
caseEnd();

caseBegin("b-record-order", "hooks/workflow-state/upstream-b/valid.js");
test("list -> B -> gate -> handler: the record is valid at the gate and the handler, then consumed by the batch", () => {
  const sid = atCycle2("ord");
  const seqB = G.bRecord(sid, RUN2, "C1", "outline");
  const t = id("ord");
  G.expectSkip(sid, "outline", t, "the gate sees the derived cycle");
  G.expectApplied(sid, "outline", t, seqB, "the handler stamps the record");
  F.append(sid, F.completeRange("outline", "detail"));
  G.expectStructural(sid, "outline", id("ord"), "the consumed record no longer skips");
});
caseEnd();

caseBegin("other-step-clear-keeps-b", "hooks/workflow-state/upstream-b/valid.js");
test("another step's window clear keeps the B record; detail's own clear or a boundary invalidates it", () => {
  const keep = atCycle2("keep");
  G.bRecord(keep, RUN2, "C1", "outline");
  F.append(keep, [{ kind: "step_annotations_cleared", step: "outline", provenance: "declared", origin: "session-inherit" }]);
  G.expectSkip(keep, "outline", id("keep"), "outline's clear does not move detail's cycle");
  const own = atCycle2("own");
  G.bRecord(own, RUN2, "C1", "outline");
  F.append(own, [{ kind: "step_annotations_cleared", step: "detail", provenance: "declared", origin: "session-inherit" }]);
  G.expectStructural(own, "outline", id("own"), "detail's own clear moves the cycle to 3");
  const bnd = atCycle2("bnd");
  G.bRecord(bnd, RUN2, "C1", "outline");
  F.append(bnd, [F.cycleBoundary(1)]);
  G.expectStructural(bnd, "outline", id("bnd"), "a cycle boundary moves the cycle");
});
caseEnd();

caseBegin("migration-old-cycle-file", "hooks/workflow-state/upstream-b/valid.js");
test("migration: a B record cut against an old cycle file that disagrees with the derived cycle falls back to the ask", () => {
  const sid = atCycle2("mig");
  G.legacyCycleFile(sid, "detail-plan", 1);
  const run1 = Object.assign({}, RUN2, { cycle: 1 });
  G.bRecord(sid, run1, "C1", "outline");
  G.expectStructural(sid, "outline", id("mig"), "file 1, derived 2: the record is invalid");
});
caseEnd();

// withStatus(view, step, status) — a copy of view whose step carries status; the stream is untouched.
const withStatus = (view, step, status) => {
  const v = JSON.parse(JSON.stringify(view));
  v.steps[step] = Object.assign({}, v.steps[step], { status });
  return v;
};
const reentersFn = (name) => F.need("hooks/workflow-state/reentry/reenters.js", name);

caseBegin("skipped-never-reenters", "hooks/workflow-state/reentry/reenters.js");
test("reentersOnReset: skipped is false even with a current-window row; complete and pending-with-row are true", () => {
  const fn = reentersFn("reentersOnReset");
  const sid = G.session("skp", "detail-plan");
  T.rowNow(sid, "detail-plan", 0, 1);
  const events = X.events(sid);
  const view = F.read(sid);
  assert.strictEqual(fn(sid, events, withStatus(view, "detail", "pending"), "detail"), true, "pending, row in the window: true");
  assert.strictEqual(fn(sid, events, withStatus(view, "detail", "skipped"), "detail"), false,
    "skipped with the same row: false (the row alone made it true before the fix)");
  assert.strictEqual(fn(sid, events, withStatus(view, "write_code", "skipped"), "write_code"), false, "skipped, no format: false");
  assert.deepStrictEqual(reentersFn("stepsReenteringFrom")(sid, events, withStatus(view, "detail", "skipped"), F.idx("outline")),
    ["outline"], "stepsReenteringFrom drops the skipped detail");
  const bare = G.session("skp0", "detail-plan");
  const ev0 = X.events(bare);
  const view0 = F.read(bare);
  assert.strictEqual(fn(bare, ev0, withStatus(view0, "detail", "complete"), "detail"), true, "complete, no row: true");
  assert.strictEqual(fn(bare, ev0, withStatus(view0, "detail", "pending"), "detail"), false, "pending, no row: false");
  assert.strictEqual(fn(bare, ev0, withStatus(view0, "write_code", "pending"), "write_code"), false, "pending, no format: false");
});
caseEnd();
