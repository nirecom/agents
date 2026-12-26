"use strict";
// Fragment of tests/bin/feature-2708-candidate-store.js: what one arriving result does to the stored
// candidate, the deep dates, the missed count and the round (detail plan, table "when a new result
// arrives"). The cells the plan marks as impossible (a "valid" result for approved / executing /
// partial, which are never surveyed) have no row.

const assert = require("node:assert");
const { test } = require("node:test");
const F = require("./fixture");

const OLD_COMMIT = { sha: "c".repeat(40), at: F.BEFORE };
const NEW_COMMIT = { sha: "d".repeat(40), at: F.AFTER };
const base = F.evidence();
const semantic = (over = {}) => ({ result: { candidate: F.candidate(7, { survey_id: "sv-1", created_at: F.iso(F.NOW), ...over }) }, meta: F.SEMANTIC });
const machine = (over = {}) => ({ result: { candidate: F.tier1(7, { created_at: F.iso(F.NOW), ...over }) }, meta: F.TIER1 });
const valid = { result: { valid: true }, meta: F.SEMANTIC };
const target = { number: 60, overlap: "full", explanation: "same", hash: "target-1" };

// want: "new" = the arriving candidate is stored as pending; "keep" = the stored one is untouched;
// "none" = no candidate is left; "refuse" = nothing at all is written.
const ROWS = [
  { name: "none x candidate", state: null, ...semantic(), want: "new", action: "created" },
  { name: "none x tier-1 candidate", state: null, ...machine(), want: "new", action: "created" },
  { name: "none x valid", state: null, ...valid, want: "none" },
  { name: "pending x candidate", state: "pending", ...semantic({ comment: "new comment" }), want: "new", action: "replaced" },
  { name: "pending x valid", state: "pending", ...valid, want: "none", action: "deleted" },
  { name: "pending x valid from a checkout that is not the current main", state: "pending", ...valid, notMain: true, want: "keep" },
  { name: "pending tier-1 x semantic candidate: the machine verdict stays", state: "pending", make: F.tier1, ...semantic(), want: "keep" },
  { name: "pending semantic x tier-1 candidate: the machine verdict wins", state: "pending", ...machine(), want: "new", action: "replaced" },
  { name: "pending tier-1 x another tier-1 candidate", state: "pending", make: F.tier1, ...machine({ comment: "new comment" }), want: "new", action: "replaced" },
  { name: "pending tier-1 x valid: the machine verdict stays", state: "pending", make: F.tier1, ...valid, want: "keep", action: "kept" },

  { name: "approved x the same candidate", state: "approved", make: F.tier1, ...machine(), want: "keep", action: "kept" },
  { name: "approved x another operation", state: "approved", make: F.tier1, ...machine({ operation: "cancelled" }), want: "new", action: "replaced" },
  { name: "approved x another evidence", state: "approved", make: F.tier1, ...machine({ evidence: { ...F.tier1(7).evidence, children: [{ number: 51, state: "CLOSED" }] } }), want: "new", action: "replaced" },
  { name: "approved x another comment", state: "approved", make: F.tier1, over: { approved_parent: F.PARENT }, ...machine({ comment: "new comment" }), want: "new", action: "replaced" },
  { name: "approved x another fingerprint", state: "approved", make: F.tier1, ...machine({ fingerprint: "fp-2" }), want: "new", action: "replaced" },
  { name: "approved x changed merge target", state: "approved", make: F.tier1, over: { merge_into: target }, ...machine({ merge_into: { ...target, hash: "target-2" } }), want: "new", action: "replaced" },

  { name: "declined x the same candidate", state: "declined", ...semantic(), want: "keep", action: "kept" },
  { name: "declined x another wording", state: "declined", ...semantic({ comment: "new comment", reason: "other words" }), want: "keep", action: "kept" },
  { name: "declined x one more piece of evidence older than the decline", state: "declined", ...semantic({ evidence: F.evidence({ commits: [...base.commits, OLD_COMMIT] }) }), want: "keep", action: "kept" },
  { name: "declined x valid", state: "declined", ...valid, want: "keep", action: "kept" },
  { name: "declined x changed issue", state: "declined", over: { fingerprint: "fp-0" }, ...semantic(), want: "new", action: "replaced" },
  { name: "declined x changed file", state: "declined", ...semantic({ evidence: F.evidence({ files: [{ ...base.files[0], hash: "hash-2" }] }) }), want: "new", action: "replaced" },
  { name: "declined x reopened issue in the evidence", state: "declined", ...semantic({ evidence: F.evidence({ issues: [{ ...base.issues[0], state: "OPEN" }] }) }), want: "new", action: "replaced" },
  { name: "declined x changed merge target", state: "declined", over: { category: "4", operation: "migrated", merge_into: target },
    ...semantic({ category: "4", operation: "migrated", merge_into: { ...target, hash: "target-2" } }), want: "new", action: "replaced" },
  { name: "declined x a commit newer than the decline", state: "declined", ...semantic({ evidence: F.evidence({ commits: [...base.commits, NEW_COMMIT] }) }), want: "new", action: "replaced" },
  { name: "declined x a PR merged after the decline", state: "declined", ...semantic({ evidence: F.evidence({ prs: [...base.prs, { number: 32, state: "MERGED", at: F.AFTER }] }) }), want: "new", action: "replaced" },
  { name: "declined x an issue closed after the decline", state: "declined", ...semantic({ evidence: F.evidence({ issues: [...base.issues, { number: 42, state: "CLOSED", at: F.AFTER }] }) }), want: "new", action: "replaced" },
  { name: "declined x valid after the issue changed", state: "declined", over: { fingerprint: "fp-0" }, ...valid, want: "none", action: "deleted" },
  { name: "declined x valid after the issue changed, not the current main", state: "declined", over: { fingerprint: "fp-0" }, ...valid, notMain: true, want: "keep", action: "kept" },
  { name: "declined x less evidence", state: "declined", ...semantic({ evidence: F.evidence({ files: [], prs: [] }) }), want: "keep", action: "kept" },
  { name: "declined x another merge target", state: "declined", over: { merge_into: target }, ...semantic({ merge_into: { ...target, number: 61, hash: "target-61" } }), want: "keep", action: "kept" },
  ...[
    { what: "PR state", group: "prs", old: base.prs[0], now: { state: "OPEN" } },
    { what: "child state", group: "children", old: { number: 50, state: "CLOSED" }, now: { state: "OPEN" } },
    { what: "test file", group: "tests", old: { path: "tests/x.sh", hash: "hash-1" }, now: { hash: "hash-2" } },
    { what: "path state", group: "paths", old: { path: "bin/y.sh", state: "moved", target: "bin/z.sh" }, now: { state: "missing" } },
    { what: "path target", group: "paths", old: { path: "bin/y.sh", state: "moved", target: "bin/z.sh" }, now: { target: "bin/w.sh" } },
  ].map(({ what, group, old, now }) => ({
    name: `declined x changed ${what}`, state: "declined", over: { evidence: F.evidence({ [group]: [old] }) },
    ...semantic({ evidence: F.evidence({ [group]: [{ ...old, ...now }] }) }), want: "new", action: "replaced",
  })),

  { name: "executing x candidate", state: "executing", make: F.tier1, ...machine({ comment: "new comment" }), want: "refuse" },
  { name: "partial x candidate", state: "partial", make: F.tier1, ...machine({ comment: "new comment" }), want: "refuse" },
];

const pick = (c) => ({ state: c.state, source: c.source, category: c.category, operation: c.operation, comment: c.comment,
  evidence: c.evidence, merge_into: c.merge_into, fingerprint: c.fingerprint });

function table() {
  for (const c of ROWS) {
    test(`new result: ${c.name}`, () => {
      const w = F.single(c.state, { over: c.over, make: c.make, survey: { current_main: !c.notMain } });
      const s = w.open();
      const before = w.bytes();
      const stored = s.candidate(7);
      const out = s.ingestOne(7, "rev-1", c.result, { ...c.meta, current_main: !c.notMain });
      if (c.want === "refuse") {
        F.refused(out, "in-execution", c.name);
        assert.deepStrictEqual(w.bytes(), before, `${c.name}: nothing is written`);
        return;
      }
      F.accepted(out, c.name);
      if (c.action) assert.strictEqual(out.action, c.action, `${c.name}: action`);
      const now = w.open().candidate(7);
      if (c.want === "none") assert.strictEqual(now, null, `${c.name}: no candidate is left`);
      if (c.want === "keep") assert.deepStrictEqual(now, stored, `${c.name}: the stored candidate, its state and its decline are untouched`);
      if (c.want === "new") {
        assert.deepStrictEqual(pick(now), pick(c.result.candidate), `${c.name}: the arriving candidate is stored as pending`);
        assert.strictEqual(now.declined_at, null, `${c.name}: no decline is left`);
        assert.deepStrictEqual([now.owner, now.approved_parent], [null, null], `${c.name}: no approval is left`);
        F.moved(s, 7, out, "rev-1", c.name);
      }
      const r = F.issueRow(w.open(), 7);
      if (c.meta === F.SEMANTIC) {
        assert.deepStrictEqual(r.last_deep, { at: F.iso(F.START), survey_id: "sv-1" }, `${c.name}: the deep date is the survey's start`);
        assert.strictEqual(r.previous_deep_at, F.LAST, `${c.name}: the date before it is kept`);
        assert.strictEqual(r.missed.count, 0, `${c.name}: the missed count starts over`);
      } else {
        assert.deepStrictEqual(F.without(r, "revision"), F.without(F.row(), "revision"),`${c.name}: tier-1 moves no date and no count`);
      }
    });
  }

  test("new result: the same tier-1 candidate again writes nothing and keeps the revision", () => {
    for (const [state, approved_parent] of [["pending", null], ["approved", F.PARENT]]) {
      const w = F.single(state, { make: F.tier1, over: { approved_parent } });
      const before = w.bytes();
      F.accepted(w.open().ingestOne(7, "rev-1", { candidate: F.tier1(7) }, F.TIER1), state);
      assert.deepStrictEqual(w.bytes(), before, `${state}: no file changed`);
      assert.strictEqual(w.open().revision(7), "rev-1", `${state}: same revision`);
    }
  });
}

// The key is checked for absence, in the file and through the store: null or undefined is not absent.
function verificationLevel() {
  const CASES = [
    { name: "tier-1, new", state: null, ...machine(), category: "tier-1", want: [] },
    { name: "tier-1 replacing a semantic candidate", state: "pending", ...machine(), category: "tier-1", want: [] },
    { name: "semantic, new", state: null, ...semantic(), category: "1", want: ["deep"] },
    { name: "semantic replacing a semantic candidate", state: "pending", ...semantic({ comment: "new comment" }), category: "1", want: ["deep"] },
  ];
  for (const c of CASES) {
    test(`verification_level: ${c.name}: ${c.want[0] || "no such key"}, from arrival to a settled run`, () => {
      const w = F.single(c.state);
      const s = w.open();
      const check = (step) => {
        const file = JSON.parse(w.bytes()["candidates/7.json"]);
        for (const [from, got] of [["file", file], ["store", w.open().candidate(7)]]) {
          assert.strictEqual(got.source, c.result.candidate.source, `${c.name}, ${step}, ${from}: source`);
          const level = Object.keys(got).filter((k) => k === "verification_level").map((k) => got[k]);
          assert.deepStrictEqual(level, c.want, `${c.name}, ${step}, ${from}: verification_level`);
        }
      };
      const a = s.ingestOne(7, "rev-1", c.result, c.meta);
      F.accepted(a, c.name);
      check("arrival");
      const { token } = s.present([{ number: 7, category: c.category, revision: a.revision, fingerprint: "fp-1" }]);
      F.accepted(s.decide({ token, category: c.category, approve: [7], decline: [] }), `${c.name}: decide`);
      check("approved");
      const b = s.claim(7);
      F.accepted(b, `${c.name}: claim`);
      check("executing");
      F.accepted(s.settle(7, b.revision, { to: "pending", reason: "guard-refused", step: "" }), `${c.name}: settle`);
      check("settled");
    });
  }
}

// An issue the store has never seen:revision(n) is null and that null is the mark to pass back.
function firstSight() {
  test("new result: the first candidate of an unknown issue, in a store that does not exist yet", () => {
    const w = F.world({ empty: true });
    const s = w.open();
    assert.strictEqual(s.candidate(7), null, "no candidate");
    assert.strictEqual(s.revision(7), null, "no revision");
    const out = s.ingestOne(7, null, { candidate: F.tier1(7) }, F.TIER1);
    F.moved(s, 7, out, null, "first candidate");
    assert.strictEqual(out.action, "created");
    const again = w.open();
    assert.strictEqual(again.candidate(7).state, "pending");
    assert.deepStrictEqual(again.candidates().map((c) => c.number), [7]);
    assert.strictEqual(again.state().created_at, F.iso(F.NOW), "created_at is the io clock");
  });
}

const RESULTS = [
  { kind: "candidate", ...semantic({ comment: "late" }) },
  { kind: "valid", ...valid },
  { kind: "missed", result: { missed: "screened" }, meta: F.SEMANTIC },
];

function missed() {
  for (const state of [null, "pending", "declined"]) {
    test(`missed: counts up, moves no date, touches no candidate (${state || "none"})`, () => {
      const w = F.single(state);
      const s = w.open();
      const stored = s.candidate(7);
      F.moved(s, 7, s.ingestOne(7, "rev-1", { missed: "evidence-missing" }, F.SEMANTIC), "rev-1", "missed");
      const r = F.issueRow(w.open(), 7);
      assert.deepStrictEqual(r.missed, { count: 2, reason: "evidence-missing" });
      assert.deepStrictEqual([r.last_deep, r.previous_deep_at], [{ at: F.LAST, survey_id: "sv-0" }, F.PREV]);
      assert.deepStrictEqual(w.open().candidate(7), stored);
    });
  }
}

// The issue's revision moved after the survey read it: whatever arrives, nothing changes.
function late() {
  const states = ["pending", "approved", "declined", "executing", "partial", null];
  for (const state of states) {
    for (const r of RESULTS) {
      const name = `late ${r.kind} x ${state || "executed, candidate gone"}`;
      test(`revision: ${name}`, () => {
        const w = F.single(state, { issue: { revision: "rev-2" }, round: { id: "rd-1", started_at: F.PREV, targets: [7], done: [] }, survey: { round_id: "rd-1" } });
        const s = w.open();
        const before = w.bytes();
        F.refused(s.ingestOne(7, "rev-1", r.result, r.meta), "revision-changed", name);
        assert.deepStrictEqual(w.bytes(), before, `${name}: candidate, dates, count and round are untouched`);
        assert.strictEqual(w.open().revision(7), "rev-2", `${name}: revision`);
      });
    }
  }
}

function closedOrForeign() {
  for (const r of RESULTS) {
    test(`survey: a ${r.kind} result after the survey is closed is refused`, () => {
      const w = F.single("pending");
      const s = w.open();
      s.closeSurvey("sv-1");
      assert.ok(!("sv-1" in w.open().state().surveys), "the survey is gone");
      const before = w.bytes();
      F.refused(s.ingestOne(7, s.revision(7), r.result, r.meta), "survey-closed", r.kind);
      assert.deepStrictEqual(w.bytes(), before, `${r.kind}: nothing is written`);
    });
    test(`survey: a ${r.kind} result for another session's open survey is refused`, () => {
      const w = F.single("pending");
      const before = w.bytes();
      F.refused(w.open({ session: F.OTHER_SID }).ingestOne(7, "rev-1", r.result, r.meta), "other-session", r.kind);
      assert.deepStrictEqual(w.bytes(), before, `${r.kind}: nothing is written`);
    });
  }
  test("survey: beginSurvey records the survey under its id and leaves the candidates alone", () => {
    const w = F.world({ issues: { 7: F.row() }, candidates: [F.candidate(7)] });
    const s = w.open();
    const stored = s.candidate(7);
    s.beginSurvey({ id: "sv-9", ...F.survey([7]) });
    const saved = w.open().state().surveys["sv-9"];
    assert.ok(saved, "sv-9 is recorded");
    assert.deepStrictEqual(saved.issues, F.survey([7]).issues);
    assert.deepStrictEqual([saved.session, saved.started_at, saved.current_main], [F.SID, F.iso(F.START), true]);
    assert.deepStrictEqual(w.open().candidate(7), stored);
  });
}

function rounds() {
  const cases = [
    { name: "this round's survey, missed", roundId: "rd-1", targets: [7, 8], result: { missed: "screened" }, left: [8] },
    { name: "this round's survey, valid deep", roundId: "rd-1", targets: [7, 8], result: { valid: true }, left: [8] },
    { name: "a survey of the round before", roundId: "rd-0", targets: [7, 8], result: { missed: "screened" }, left: [7, 8] },
    { name: "an issue that is no target", roundId: "rd-1", targets: [8], result: { missed: "screened" }, left: [8] },
  ];
  for (const c of cases) {
    test(`round: ${c.name}`, () => {
      const w = F.single(null, { round: { id: "rd-1", started_at: F.PREV, targets: c.targets, done: [] }, survey: { round_id: c.roundId } });
      F.accepted(w.open().ingestOne(7, "rev-1", c.result, F.SEMANTIC), c.name);
      const r = w.open().state().round;
      assert.strictEqual(r.id, "rd-1", `${c.name}: same round`);
      assert.deepStrictEqual(r.targets.filter((n) => !r.done.includes(n)), c.left, `${c.name}: targets still to do`);
      assert.ok(r.done.every((n) => c.targets.includes(n)), `${c.name}: done holds targets only`);
    });
  }
}

module.exports = { table, verificationLevel, firstSight, missed, late, closedOrForeign, rounds };
