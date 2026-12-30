// Tests: hooks/workflow-state/plan-impact/fold.js
// Tags: layer:TL1, scope:issue-specific, workflow, plan-impact, state-machine
"use strict";
// #2929: the state of a plan-change group, decided from the event list alone.
// Assumed export: foldPlanImpact(events) -> { state, base, latest, reset_to }, where base and latest
// map each plan step to a sha256 string (absent or null when none).

const assert = require("node:assert");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { need } = require("./feature-2852-reset-allowance/fixture");
const { PLANS, sha, Stream } = require("./feature-2929-plan-impact/stream");

const FOLD = "hooks/workflow-state/plan-impact/fold.js";
const fold = (events) => need(FOLD, "foldPlanImpact")(events);
const versions = (i, o, d) => [i, o, d].map((t) => (t === null ? null : sha(t)));
const flat = (map) => PLANS.map((p) => (map && map[p]) || null);

// want: { state, base: [i, o, d], latest: [i, o, d], reset_to } — texts, not hashes.
function check(name, stream, want) {
  const before = JSON.stringify(stream.events);
  const got = fold(stream.events);
  assert.strictEqual(JSON.stringify(stream.events), before, `${name}: the event list was mutated`);
  assert.deepStrictEqual(
    { state: got.state, base: flat(got.base), latest: flat(got.latest), reset_to: got.reset_to || null },
    { state: want.state, base: versions(...want.base), latest: versions(...want.latest), reset_to: want.reset_to || null },
    name);
}

const V1 = ["i1", "o1", "d1"];
const V2 = ["i2", "o1", "d1"];

// planned() — three confirmed plans and finished downstream work.
const planned = () => new Stream().complete("workflow_init").confirm("clarify_intent", "i1").complete("research")
  .confirm("outline", "o1").confirm("detail", "d1").complete("branching_complete", "write_tests");
const due = () => planned().confirm("clarify_intent", "i2");
const returning = () => due().verdict("agent", "detail");
const returned = () => returning().reset("detail");
// returnedPending() — returned from outline, redone up to detail, then outline changed again while
// detail is complete, so reset_to is detail.
const returnedPending = () => due().verdict("agent", "outline").reset("outline")
  .confirm("outline", "o2").confirm("detail", "d2").confirm("outline", "o3");

const BUILD = { idle: planned, due, returning, returned, "returned+reset_to": returnedPending };
const RP = { base: V1, latest: ["i2", "o3", "d2"] };
const START = {
  idle: { state: "idle", base: V1, latest: V1 },
  due: { state: "due", base: V1, latest: V2 },
  returning: { state: "returning", base: V1, latest: V2, reset_to: "detail" },
  returned: { state: "returned", base: V1, latest: V2 },
  "returned+reset_to": { state: "returned", reset_to: "detail", ...RP },
};
const SAME = null;
const at = (over) => (from) => Object.assign({}, START[from], over);
const closed = (from) => ({ state: "idle", base: START[from].latest, latest: START[from].latest });

// One row per event; one cell per start state. SAME = the start state unchanged.
const MATRIX = [
  { event: "a changed plan is confirmed", run: (s) => s.confirm("clarify_intent", "i3"), cells: {
    idle: at({ state: "due", latest: ["i3", "o1", "d1"] }),
    due: at({ latest: ["i3", "o1", "d1"] }),
    returning: at({ state: "due", latest: ["i3", "o1", "d1"], reset_to: null }),
    returned: at({ latest: ["i3", "o1", "d1"], reset_to: "outline" }),
    "returned+reset_to": at({ latest: ["i3", "o3", "d2"], reset_to: "outline" }),
  } },
  { event: "a plan is edited but not confirmed", run: (s) => s.batch({ kind: "step_annotation", step: "detail", key: "draft", value: "edited", provenance: "observed", origin: "fixture-2929" }), cells: {
    idle: SAME, due: SAME, returning: SAME, returned: SAME, "returned+reset_to": SAME,
  } },
  { event: "a reset to detail", run: (s) => s.reset("detail"), cells: {
    idle: SAME, due: SAME, returning: at({ state: "returned", reset_to: null }), returned: SAME, "returned+reset_to": at({ reset_to: null }),
  } },
  { event: "a reset further upstream, to outline", run: (s) => s.reset("outline"), cells: {
    idle: SAME, due: SAME, returning: at({ state: "returned", reset_to: null }), returned: SAME, "returned+reset_to": at({ reset_to: null }),
  } },
  { event: "a reset further downstream, to write_tests", run: (s) => s.reset("write_tests"), cells: {
    idle: SAME, due: SAME, returning: SAME, returned: SAME, "returned+reset_to": SAME,
  } },
  { event: "an agent none", run: (s) => s.verdict("agent", null), cells: {
    idle: SAME, due: closed, returning: SAME, returned: SAME, "returned+reset_to": SAME,
  } },
  { event: "an agent return", run: (s) => s.verdict("agent", "write_tests"), cells: {
    idle: SAME, due: at({ state: "returning", reset_to: "write_tests" }), returning: SAME, returned: SAME, "returned+reset_to": SAME,
  } },
  { event: "a user none", run: (s) => s.verdict("user", null), cells: {
    idle: SAME, due: closed, returning: closed, returned: closed, "returned+reset_to": closed,
  } },
  { event: "a user return", run: (s) => s.verdict("user", "write_tests"), cells: {
    idle: SAME,
    due: at({ state: "returning", reset_to: "write_tests" }),
    returning: at({ state: "returning", reset_to: "write_tests" }),
    returned: at({ state: "returning", reset_to: "write_tests" }),
    "returned+reset_to": at({ state: "returning", reset_to: "write_tests" }),
  } },
  { event: "a mid downstream step completes", run: (s) => s.complete("write_tests"), cells: {
    idle: SAME, due: SAME, returning: SAME, returned: SAME, "returned+reset_to": SAME,
  } },
  { event: "write_code completes", run: (s) => s.complete("write_code"), cells: {
    idle: SAME, due: SAME, returning: SAME, returned: closed, "returned+reset_to": SAME,
  } },
];

caseBegin("state-event-matrix", "hooks/workflow-state/plan-impact/fold.js");
for (const [name, build] of Object.entries(BUILD)) {
  test(`start state ${name}`, () => check(name, build(), START[name]));
}
for (const row of MATRIX) {
  assert.deepStrictEqual(Object.keys(row.cells), Object.keys(BUILD), `matrix row lacks a state: ${row.event}`);
  for (const [from, cell] of Object.entries(row.cells)) {
    const name = `${from} + ${row.event}`;
    test(name, () => check(name, row.run(BUILD[from]()), cell === SAME ? START[from] : cell(from)));
  }
}
caseEnd();

// While planning nothing downstream is complete: only the base moves.
const early = () => new Stream().complete("workflow_init").confirm("clarify_intent", "i1");
const PLANNING = [
  { name: "no confirmation at all", stream: () => new Stream().complete("workflow_init"), v: [null, null, null] },
  { name: "the first intent", stream: early, v: ["i1", null, null] },
  { name: "intent changed before outline", stream: () => early().confirm("clarify_intent", "i2"), v: ["i2", null, null] },
  { name: "outline changed before detail", stream: () => early().confirm("outline", "o1").confirm("outline", "o2"), v: ["i1", "o2", null] },
  { name: "detail changed before write_tests", stream: () => early().confirm("outline", "o1").confirm("detail", "d1").confirm("detail", "d2"), v: ["i1", "o1", "d2"] },
];

caseBegin("planning-moves-base-only", "hooks/workflow-state/plan-impact/fold.js");
for (const c of PLANNING) {
  test(`planning: ${c.name}`, () => check(c.name, c.stream(), { state: "idle", base: c.v, latest: c.v }));
}
caseEnd();

// The five rows of the outline table.
const OUTLINE = [
  { name: "a: only intent changed", stream: due, want: { state: "due", base: V1, latest: V2 } },
  { name: "b: three plans changed form one group", stream: () => due().confirm("outline", "o2").confirm("detail", "d2"),
    want: { state: "due", base: V1, latest: ["i2", "o2", "d2"] } },
  { name: "c: a change while the verdict is awaited keeps the base", stream: () => due().confirm("clarify_intent", "i3"),
    want: { state: "due", base: V1, latest: ["i3", "o1", "d1"] } },
  { name: "d: a change after the return opens no new judgment", stream: () => returned().confirm("detail", "d2").complete("write_tests").confirm("outline", "o2"),
    want: { state: "returned", base: V1, latest: ["i2", "o2", "d2"], reset_to: "detail" } },
  { name: "e: a change after the group ended starts from the new base", stream: () => returned().confirm("detail", "d2").complete("write_tests", "write_code").confirm("clarify_intent", "i3"),
    want: { state: "due", base: ["i2", "o1", "d2"], latest: ["i3", "o1", "d2"] } },
];

caseBegin("outline-table-rows", "hooks/workflow-state/plan-impact/fold.js");
for (const c of OUTLINE) test(`outline row ${c.name}`, () => check(c.name, c.stream(), c.want));
caseEnd();

const EDGE = [
  { name: "a write_tests reset does not end due", stream: () => due().reset("write_tests").complete("write_tests"), want: START.due },
  { name: "content put back does not end due", stream: () => due().confirm("clarify_intent", "i1"), want: { state: "due", base: V1, latest: V1 } },
  { name: "a repeat of the same content opens nothing", stream: () => planned().confirm("clarify_intent", "i1"), want: START.idle },
  { name: "the write_code a reset rewrites does not close the group", stream: () => returned().reset("run_tests"), want: START.returned },
  { name: "real write_code after such a reset does close it", stream: () => returned().reset("run_tests").reset("write_code").complete("write_code"),
    want: { state: "idle", base: V2, latest: V2 } },
  { name: "a plan with no base only gains one", stream: () => new Stream().complete("workflow_init", "clarify_intent", "outline", "detail", "write_tests").confirm("clarify_intent", "i1"),
    want: { state: "idle", base: ["i1", null, null], latest: ["i1", null, null] } },
  { name: "reset_to skips a skipped plan", stream: () => new Stream().complete("workflow_init").confirm("clarify_intent", "i1").skip("outline")
    .confirm("detail", "d1").complete("write_tests").confirm("clarify_intent", "i2").verdict("agent", "detail")
    .reset("detail", { outline: "skipped" }).confirm("detail", "d2").confirm("clarify_intent", "i3"),
  want: { state: "returned", base: ["i1", null, "d1"], latest: ["i3", null, "d2"], reset_to: "detail" } },
  { name: "a second return replaces the target of the first", stream: () => returning().verdict("user", "outline"),
    want: { state: "returning", base: V1, latest: V2, reset_to: "outline" } },
  { name: "a plan confirmed again without its reset does not clear reset_to",
    stream: () => due().verdict("agent", "outline").reset("outline").confirm("outline", "o2").confirm("detail", "d2")
      .confirm("clarify_intent", "i3").confirm("outline", "o3"),
    want: { state: "returned", base: V1, latest: ["i3", "o3", "d2"], reset_to: "outline" } },
  { name: "the intent changed when only outline is complete", stream: () => early().confirm("outline", "o1").confirm("clarify_intent", "i2"),
    want: { state: "due", base: ["i1", "o1", null], latest: ["i2", "o1", null] } },
  { name: "detail changed when only branching is complete after it", stream: () => early().confirm("outline", "o1").confirm("detail", "d1").complete("branching_complete").confirm("detail", "d2"),
    want: { state: "idle", base: ["i1", "o1", "d2"], latest: ["i1", "o1", "d2"] } },
  { name: "detail changed when write_tests is skipped and only write_code is complete",
    stream: () => early().confirm("outline", "o1").confirm("detail", "d1").complete("branching_complete").skip("write_tests").complete("write_code").confirm("detail", "d2"),
    want: { state: "due", base: V1, latest: ["i1", "o1", "d2"] } },
  { name: "detail changed after the redone write_tests", stream: () => returned().confirm("detail", "d2").complete("write_tests").confirm("detail", "d3"),
    want: { state: "returned", base: V1, latest: ["i2", "o1", "d3"], reset_to: "write_tests" } },
];

caseBegin("group-end-edges", "hooks/workflow-state/plan-impact/fold.js");
for (const c of EDGE) test(`edge: ${c.name}`, () => check(c.name, c.stream(), c.want));
caseEnd();

const EXPLICIT = { idle: false, due: false, returning: true, returned: true, "returned+reset_to": true };
caseBegin("needs-explicit-completion", "hooks/workflow-state/plan-impact/fold.js");
for (const [from, want] of Object.entries(EXPLICIT)) {
  test(`needsExplicitCompletion in ${from}`, () =>
    assert.strictEqual(need(FOLD, "needsExplicitCompletion")(BUILD[from]().events), want, from));
}
caseEnd();
