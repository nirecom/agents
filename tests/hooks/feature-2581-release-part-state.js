"use strict";
// Tests: hooks/workflow-state/release-parts.js, hooks/workflow-state/release-parts/record.js, hooks/workflow-state/state-io/release-parts-fold.js, hooks/workflow-state/state-io/events.js, hooks/workflow-state/state-io/projection.js
// Tags: feature-2581, release-part, event-stream, fold, scope:issue-specific, TL1, TL2, pwsh-not-required
// #2581: the release part events, the one fold that reads them, and the judgments every caller shares.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { after, test } = require("node:test");
const P = require("../lib/release-part-fixture");

const restore = isolate();
after(restore);
const { F, io } = P;
const state = (sid) => io().readState(sid);
// judge(sid) -> [current, total, hasUnreleasedParts, hasLaterParts, issueLinkMode]
const judge = (sid) => ["currentPart", "totalParts", "hasUnreleasedParts", "hasLaterParts", "issueLinkMode"]
  .map((name) => F.need(P.M.parts, name)(state(sid)));

caseBegin("no-declaration-is-the-single-release", "hooks/workflow-state/release-parts.js");
test("no-declaration-is-the-single-release", () => {
  P.session("s-none");
  assert.deepStrictEqual(judge("s-none"), [1, 0, false, false, "closes"]);
});
caseEnd();

caseBegin("judgments-follow-a-three-part-release", "hooks/workflow-state/release-parts.js");
test("judgments-follow-a-three-part-release", () => {
  P.session("s-three", { parts: P.PARTS });
  const seen = [judge("s-three")];
  P.release("s-three", 1, { upTo: "merge_to_main" });
  seen.push(judge("s-three"));
  P.settle("s-three", ["cleanup"]);
  P.boundary("s-three");
  seen.push(judge("s-three"));
  P.nextPart("s-three", 2);
  seen.push(judge("s-three"));
  P.release("s-three", 3, { upTo: "merge_to_main" });
  seen.push(judge("s-three"));
  assert.deepStrictEqual(seen, [
    [1, 3, true, true, "refs"],
    [1, 3, true, true, "refs"],
    [2, 3, true, true, "refs"],
    [3, 3, true, false, "closes"],
    [3, 3, false, false, "closes"],
  ]);
});
caseEnd();

caseBegin("declared-zero-cancels-the-split", "hooks/workflow-state/release-parts.js");
test("declared-zero-cancels-the-split", () => {
  P.session("s-zero", { parts: P.PARTS });
  P.append("s-zero", P.declared([]));
  assert.deepStrictEqual(judge("s-zero"), [1, 0, false, false, "closes"]);
});
caseEnd();

caseBegin("end-shrinks-the-total", "hooks/workflow-state/release-parts.js");
test("end-shrinks-the-total", () => {
  for (const [sid, close, mode] of [["s-end-close", true, "closes"], ["s-end-open", false, "refs"]]) {
    P.session(sid, { parts: P.PARTS });
    P.nextPart(sid, 1);
    P.append(sid, P.ended(2, close));
    assert.deepStrictEqual(judge(sid), [2, 2, true, false, mode], sid);
  }
});
caseEnd();

caseBegin("fold-projects-every-event-of-the-release", "hooks/workflow-state/state-io/release-parts-fold.js");
test("fold-projects-every-event-of-the-release", () => {
  const fold = F.need(P.M.fold, "foldReleaseParts");
  P.session("s-fold", { parts: P.PARTS });
  P.append("s-fold", P.setAside(1, 1, "saved"), P.setAside(1, 1, "done"), P.sizeChoice(1));
  P.nextPart("s-fold", 1);
  P.append("s-fold", P.checked(2, P.sha("b")));
  const view = fold(P.rawEvents("s-fold"));
  assert.deepStrictEqual([view.current, view.total, view.main_commit], [2, 3, P.sha("a")]);
  assert.deepStrictEqual(view.parts, P.PARTS);
  assert.deepStrictEqual(view.delivered.map((d) => [d.part, d.env.PR_NUMBER, d.env.MERGE_SHA, d.history_notes]), [[1, "101", P.sha(1), "notes of part 1"]]);
  assert.deepStrictEqual(view.set_aside.map((s) => [s.part, s.attempt, s.status, s.branch, s.commit]), [[1, 1, "done", "feature/fixture-rest-1", P.sha("e")]]);
  assert.deepStrictEqual([view.checked.part, view.checked.main_commit], [2, P.sha("b")]);
  assert.strictEqual(view.ended, null);
  assert.deepStrictEqual(view.size_choices.map((c) => [c.part, c.point, c.max_lines, c.choice]), [[1, "detail", 1200, "split"]]);
  assert.strictEqual(JSON.stringify(state("s-fold").release_parts), JSON.stringify(view),"readState projects the same fold");
});
caseEnd();

caseBegin("projection-is-unchanged-without-a-declaration", "hooks/workflow-state/state-io/projection.js");
test("projection-is-unchanged-without-a-declaration", () => {
  const fold = F.need(P.M.fold, "foldReleaseParts");
  P.session("s-plain");
  assert.strictEqual(fold(P.rawEvents("s-plain")), null);
  assert.ok(!("release_parts" in state("s-plain")));
});
caseEnd();

caseBegin("next-issue-reads-none-of-the-events", "hooks/workflow-state/state-io/release-parts-fold.js");
test("next-issue-reads-none-of-the-events", () => {
  for (const reason of ["reinit-entry", "workflow-init-complete"]) {
    const sid = `s-next-${reason}`;
    P.session(sid, { parts: P.PARTS });
    P.append(sid, P.setAside(1, 1, "done"), P.sizeChoice(1), P.checked(1, P.sha("b")));
    P.nextPart(sid, 1);
    P.append(sid, P.ended(2, false));
    P.boundary(sid, reason);
    assert.ok(!("release_parts" in state(sid)), reason);
    assert.deepStrictEqual(judge(sid), [1, 0, false, false, "closes"], reason);
    P.append(sid, P.declared(P.PARTS.slice(0, 2)));
    assert.deepStrictEqual(judge(sid), [1, 2, true, true, "refs"], `${reason}: a new declaration starts at part 1`);
  }
});
caseEnd();

const without = (event, key) => Object.fromEntries(Object.entries(event).filter(([k]) => k !== key));
const GOOD = {
  release_parts_declared: P.declared(), release_part_delivered: P.delivered(1), release_part_set_aside: P.setAside(1, 1, "saved"),
  release_parts_checked: P.checked(1, P.sha("b")), release_parts_ended: P.ended(1, false, 99), release_size_choice: P.sizeChoice(1, "single"),
};
const BROKEN = [
  ["parts is not a list", { ...GOOD.release_parts_declared, parts: "3" }],
  ["a gap in the numbers", P.declared([P.PARTS[0], P.PARTS[2]])],
  ["a part without files", P.declared([P.part(1, "x", []), P.PARTS[1]])],
  ["no main commit", without(GOOD.release_parts_declared, "main_commit")],
  ["part 0", { ...GOOD.release_part_delivered, part: 0 }],
  ["part as text", { ...GOOD.release_part_delivered, part: "1" }],
  ["no env", without(GOOD.release_part_delivered, "env")],
  ["an env without a merge commit", P.delivered(1, { env: P.envOf(1, { MERGE_SHA: "" }) })],
  ["an unknown set-aside status", { ...GOOD.release_part_set_aside, status: "half" }],
  ["a set-aside without a commit", without(GOOD.release_part_set_aside, "commit")],
  ["a check whose commit is not a sha", { ...GOOD.release_parts_checked, main_commit: "main" }],
  ["a negative total", P.ended(-1)],
  ["close is not a boolean", { ...GOOD.release_parts_ended, close: "yes" }],
  ["an unknown size choice", P.sizeChoice(1, "maybe")],
  ["size lines as text", { ...GOOD.release_size_choice, max_lines: "1200" }],
];

caseBegin("event-error-accepts-good-and-names-broken", "hooks/workflow-state/release-parts/record.js");
test("event-error-accepts-good-and-names-broken", () => {
  const eventError = F.need(P.M.record, "eventError");
  for (const [kind, event] of Object.entries(GOOD)) assert.strictEqual(eventError(event), null, kind);
  for (const [name, event] of BROKEN) {
    const message = eventError(event);
    assert.ok(typeof message === "string" && message.length > 0, `${name} must be refused`);
  }
});
caseEnd();

caseBegin("broken-event-is-refused-and-writes-nothing", "hooks/workflow-state/state-io/events.js");
test("broken-event-is-refused-and-writes-nothing", () => {
  P.session("s-broken");
  for (const event of Object.values(GOOD)) P.append("s-broken", event);
  const before = P.rawEvents("s-broken").length;
  for (const [name, event] of BROKEN) {
    assert.throws(() => P.append("s-broken", event), { name: "InvalidEventError" }, name);
  }
  assert.strictEqual(P.rawEvents("s-broken").length, before);
});
caseEnd();

caseBegin("release-part-is-a-boundary-reason", "hooks/workflow-state/state-io/events.js");
test("release-part-is-a-boundary-reason", () => {
  P.session("s-reason");
  P.append("s-reason", { kind: "cycle_boundary", closed_cycle: 1, reason: "release-part", ...P.DECL });
  assert.strictEqual(P.eventsOf("s-reason", "cycle_boundary").length, 1);
});
caseEnd();
